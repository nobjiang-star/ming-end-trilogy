import {
  WORLD,
  isOnWithdrawalPath,
  type Faction,
  type OrderState,
  type SquadCommand,
  type UnitType,
  type Vec2,
} from '../shared/contracts';

/** 编队槽位（世界 XZ 平面坐标 + 行列索引） */
export interface FormationSlot {
  x: number;
  z: number;
  rank: number;
  file: number;
}

/** 单兵局部避让所需的最小只读视图 */
export interface SeparationBody {
  id: string;
  x: number;
  z: number;
  alive: boolean;
  faction: Faction;
  inMelee: boolean;
}

/** 留营木栅缺口引导点（北东主口、东南侧口、西南撤离口） */
export interface GatePoint {
  name: 'nne' | 'ese' | 'sw';
  angle: number;
  inner: Vec2;
  outer: Vec2;
  center: Vec2;
}

const WORLD_MARGIN = 4.5;
const PALISADE_HALF_THICKNESS = 1.2;

/** 留营木栅三大缺口，供编队与单兵绕过木栅弧段 */
export const CAMP_GATES: readonly GatePoint[] = (() => {
  const cx = WORLD.campCenter.x;
  const cz = WORLD.campCenter.z;
  const makeGate = (name: GatePoint['name'], angle: number, rMid: number): GatePoint => {
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    return {
      name,
      angle,
      inner: { x: cx + (rMid - 5.0) * ca, z: cz + (rMid - 5.0) * sa },
      center: { x: cx + rMid * ca, z: cz + rMid * sa },
      outer: { x: cx + (rMid + 5.5) * ca, z: cz + (rMid + 5.5) * sa },
    };
  };
  return [
    // Arc1(-2.45..-1.32) 与 Arc2(-0.92..0.25) 之间的北东主营口
    makeGate('nne', -1.12, 20.8),
    // Arc2(-0.92..0.25) 与 Arc3(0.65..1.72) 之间的东偏南侧口
    makeGate('ese', 0.45, 20.7),
    // 西南撤离开口（朝向 withdrawalWaypoints）
    makeGate('sw', 2.356, 20.5),
  ];
})();

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** 将角度归一到 (-PI, PI] */
export function normalizeAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

/** 有符号最短角差（to - from），结果位于 (-PI, PI] */
export function angleDiff(from: number, to: number): number {
  return normalizeAngle(to - from);
}

/** 以最大角速度步进平滑转向 */
export function lerpAngle(from: number, to: number, maxStep: number): number {
  const diff = angleDiff(from, to);
  if (Math.abs(diff) <= maxStep) return normalizeAngle(to);
  return normalizeAngle(from + Math.sign(diff) * maxStep);
}

/** 将坐标限制在可通行世界边界内 */
export function clampToWorld(x: number, z: number): Vec2 {
  const lim = WORLD.half - WORLD_MARGIN;
  return {
    x: clamp(x, -lim, lim),
    z: clamp(z, -lim, lim),
  };
}

/** 确定性微小扰动（避免阵型过于机械，同时可完全复现） */
function slotJitter(index: number, seed: number): number {
  const s = Math.sin(index * 19.37 + seed * 73.13) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

/** 判定极角是否落入木栅弧段角度范围（含边缘微余量） */
function isAngleInArc(angle: number, startAngle: number, endAngle: number, padRad: number): boolean {
  const a = normalizeAngle(angle);
  return a >= startAngle - padRad && a <= endAngle + padRad;
}

/** 检测某点是否接触木栅弧段 */
export function isBlockedByPalisade(x: number, z: number, extraMargin = 0): boolean {
  const dx = x - WORLD.campCenter.x;
  const dz = z - WORLD.campCenter.z;
  const r = Math.hypot(dx, dz);
  if (r < 15 || r > 26) return false;
  const angle = Math.atan2(dz, dx);
  const thick = PALISADE_HALF_THICKNESS + extraMargin;
  for (const arc of WORLD.palisadeArcs) {
    if (Math.abs(r - arc.radius) <= thick && isAngleInArc(angle, arc.startAngle, arc.endAngle, 0.02)) {
      return true;
    }
  }
  return false;
}

/**
 * 木栅轻阻挡与滑动推出：
 * 若单兵尝试穿透木栅弧段，则将其沿径向平滑推回原先一侧，
 * 同时允许沿木栅切向滑动寻找营口缺口，避免卡死。
 */
export function resolvePalisadeCollision(
  x: number,
  z: number,
  prevX: number,
  prevZ: number,
  extraMargin = 0.25,
): Vec2 {
  const cx = WORLD.campCenter.x;
  const cz = WORLD.campCenter.z;
  const dx = x - cx;
  const dz = z - cz;
  const r = Math.hypot(dx, dz);
  if (r < 14 || r > 27 || r < 0.001) {
    return clampToWorld(x, z);
  }
  const angle = Math.atan2(dz, dx);
  const thick = PALISADE_HALF_THICKNESS + extraMargin;

  for (const arc of WORLD.palisadeArcs) {
    if (Math.abs(r - arc.radius) <= thick && isAngleInArc(angle, arc.startAngle, arc.endAngle, 0.015)) {
      const prevR = Math.hypot(prevX - cx, prevZ - cz);
      const pushInside = prevR < arc.radius;
      const targetR = pushInside ? arc.radius - thick - 0.05 : arc.radius + thick + 0.05;
      const nx = dx / r;
      const nz = dz / r;
      return clampToWorld(cx + nx * targetR, cz + nz * targetR);
    }
  }
  return clampToWorld(x, z);
}

/** 若槽位或目标点恰好落在木栅实体上，则就近微调到栅内或栅外 */
export function nudgeOutOfPalisade(x: number, z: number, extraMargin = 0.6): Vec2 {
  const cx = WORLD.campCenter.x;
  const cz = WORLD.campCenter.z;
  const dx = x - cx;
  const dz = z - cz;
  const r = Math.hypot(dx, dz);
  if (r < 14 || r > 27 || r < 0.001) return clampToWorld(x, z);
  const angle = Math.atan2(dz, dx);
  const thick = PALISADE_HALF_THICKNESS + extraMargin;

  for (const arc of WORLD.palisadeArcs) {
    if (Math.abs(r - arc.radius) <= thick && isAngleInArc(angle, arc.startAngle, arc.endAngle, 0.03)) {
      const targetR = r < arc.radius ? arc.radius - thick - 0.4 : arc.radius + thick + 0.4;
      return clampToWorld(cx + (dx / r) * targetR, cz + (dz / r) * targetR);
    }
  }
  return clampToWorld(x, z);
}

/**
 * 木栅缺口引导转向：
 * 当起点与终点分别位于营内与营外（跨越木栅半径环），且连线穿经木栅弧段而非缺口时，
 * 自动返回一个经过最近营口缺口的中间引导点，让交战自然围绕留营营口与坡面展开。
 */
export function steerAroundPalisade(
  fromX: number,
  fromZ: number,
  targetX: number,
  targetZ: number,
): Vec2 {
  const cx = WORLD.campCenter.x;
  const cz = WORLD.campCenter.z;
  const fromR = Math.hypot(fromX - cx, fromZ - cz);
  const targetR = Math.hypot(targetX - cx, targetZ - cz);
  const ringR = 20.6;

  const fromInside = fromR < ringR - 0.5;
  const targetInside = targetR < ringR - 0.5;

  // 起点终点在同一侧，检查中点是否擦碰木栅
  if (fromInside === targetInside) {
    const midX = (fromX + targetX) * 0.5;
    const midZ = (fromZ + targetZ) * 0.5;
    if (!isBlockedByPalisade(midX, midZ, 0.8)) {
      return { x: targetX, z: targetZ };
    }
  }

  // 采样连线是否穿越木栅弧段
  let blocked = false;
  const samples = 6;
  for (let i = 1; i < samples; i++) {
    const t = i / samples;
    const sx = fromX + (targetX - fromX) * t;
    const sz = fromZ + (targetZ - fromZ) * t;
    if (isBlockedByPalisade(sx, sz, 0.7)) {
      blocked = true;
      break;
    }
  }
  if (!blocked) {
    return { x: targetX, z: targetZ };
  }

  // 选取总路径最短的营口缺口作为中继点
  let bestGate = CAMP_GATES[0];
  let bestCost = Infinity;
  for (const gate of CAMP_GATES) {
    const cost =
      Math.hypot(gate.center.x - fromX, gate.center.z - fromZ) +
      Math.hypot(targetX - gate.center.x, targetZ - gate.center.z);
    if (cost < bestCost) {
      bestCost = cost;
      bestGate = gate;
    }
  }

  const distToGate = Math.hypot(bestGate.center.x - fromX, bestGate.center.z - fromZ);
  if (distToGate > 4.2) {
    // 若尚未接近营口，先对准己方一侧的营口入口
    const entry = fromInside ? bestGate.inner : bestGate.outer;
    const distToEntry = Math.hypot(entry.x - fromX, entry.z - fromZ);
    return distToEntry > 2.8 ? entry : bestGate.center;
  }

  // 已在营口附近，直接穿向另一侧出口
  return fromInside ? bestGate.outer : bestGate.inner;
}

/**
 * 地形坡度与林缘移速系数：
 * - 陡坡显著降低移动速度
 * - 林缘使编队行进略缓（后金步兵对林缘略具适应优势）
 * - 撤离坡道提供轻微通行加成
 */
export function computeTerrainSpeedFactor(
  x: number,
  z: number,
  slope: number,
  inForest: boolean,
  faction: Faction,
): number {
  const slopePenalty = Math.max(0, slope - 0.11) * 1.35;
  const slopeFactor = clamp(1 - slopePenalty, 0.54, 1.0);
  const forestFactor = inForest ? (faction === 'laterjin' ? 0.9 : 0.8) : 1.0;
  const pathBonus = isOnWithdrawalPath(x, z) && !inForest ? 1.06 : 1.0;
  return clamp(slopeFactor * forestFactor * pathBonus, 0.46, 1.08);
}

/**
 * 编队松散度系数：
 * - 「保持编队」时队形收紧（抗冲击、正面拒敌更密实）
 * - 撤离、林缘、陡坡、动摇/溃散时队形自然松散，符合地形可读性要求
 */
export function computeFormationLooseness(
  command: SquadCommand,
  orderState: OrderState,
  slope: number,
  inForest: boolean,
): number {
  let factor = 1.0;
  if (command === 'HOLD_FORMATION') factor *= 0.84;
  else if (command === 'WITHDRAW') factor *= 1.15;

  if (orderState === 'SHAKEN') factor += 0.12;
  else if (orderState === 'WAVERING') factor += 0.28;
  else if (orderState === 'ROUTED') factor += 0.65;

  if (inForest) factor += 0.18;
  if (slope > 0.2) factor += Math.min(0.22, (slope - 0.2) * 0.9);

  return clamp(factor, 0.78, 2.05);
}

export interface FormationParams {
  count: number;
  centerX: number;
  centerZ: number;
  facing: number;
  unitType: UnitType;
  command: SquadCommand;
  orderState: OrderState;
  slope: number;
  inForest: boolean;
}

/**
 * 计算编队内各单兵的目标槽位：
 * - 明军长兵：横阵/紧凑双排或三排拒敌阵；撤离时收窄为纵队适应撤离通路
 * - 明军火器：双排齐射横线，列距略宽以保证射界；撤离时收窄
 * - 后金弓箭兼近战：较松散的林缘散兵双排弧线，冲锋时略微收束
 */
export function computeFormationSlots(params: FormationParams): FormationSlot[] {
  const { count, centerX, centerZ, facing, unitType, command, orderState, slope, inForest } = params;
  if (count <= 0) return [];

  const looseness = computeFormationLooseness(command, orderState, slope, inForest);

  let maxCols: number;
  let baseColSpacing: number;
  let baseRowSpacing: number;
  let crescentCurve = 0;

  if (unitType === 'ming_spearman') {
    if (command === 'WITHDRAW') {
      maxCols = 4;
      baseColSpacing = 1.5;
      baseRowSpacing = 1.55;
    } else if (command === 'HOLD_FORMATION') {
      // 紧凑三排/双排拒敌方横阵
      maxCols = count >= 14 ? 6 : Math.min(5, count);
      baseColSpacing = 1.48;
      baseRowSpacing = 1.45;
    } else {
      // 常规双排横阵
      maxCols = count >= 12 ? 7 : Math.min(6, count);
      baseColSpacing = 1.62;
      baseRowSpacing = 1.6;
    }
  } else if (unitType === 'ming_matchlock') {
    if (command === 'WITHDRAW') {
      maxCols = 3;
      baseColSpacing = 1.6;
      baseRowSpacing = 1.65;
    } else {
      // 双排齐射横阵（8人即 4×2）
      maxCols = Math.min(4, count);
      baseColSpacing = 1.88;
      baseRowSpacing = 1.72;
    }
  } else {
    // laterjin_archer：略松散的双排弓箭散兵线，略带弧形包抄感
    if (command === 'HOLD_FORMATION') {
      maxCols = Math.min(6, count);
      baseColSpacing = 1.68;
      baseRowSpacing = 1.62;
      crescentCurve = 0.08;
    } else {
      maxCols = count >= 12 ? 7 : Math.min(6, count);
      baseColSpacing = 1.92;
      baseRowSpacing = 1.82;
      crescentCurve = 0.14;
    }
  }

  const colSpacing = baseColSpacing * looseness;
  const rowSpacing = baseRowSpacing * looseness;
  const numRows = Math.ceil(count / maxCols);

  const fwdX = Math.sin(facing);
  const fwdZ = Math.cos(facing);
  const rightX = Math.cos(facing);
  const rightZ = -Math.sin(facing);

  const jitterAmp =
    orderState === 'ROUTED'
      ? 0.55
      : orderState === 'WAVERING'
        ? 0.3
        : inForest
          ? 0.22
          : command === 'HOLD_FORMATION'
            ? 0.06
            : 0.12;

  const slots: FormationSlot[] = [];
  let idx = 0;

  for (let rank = 0; rank < numRows; rank++) {
    const remaining = count - idx;
    const colsInRank = Math.min(maxCols, remaining);
    const rankForwardOffset = ((numRows - 1) * 0.5 - rank) * rowSpacing;

    for (let file = 0; file < colsInRank; file++) {
      const lateralNorm = file - (colsInRank - 1) * 0.5;
      const lateralOffset = lateralNorm * colSpacing;
      // 弓箭编队两翼微向前包抄的浅弧度
      const curveForward = crescentCurve * (lateralNorm * lateralNorm) * 0.16;

      const jLat = slotJitter(idx, 1) * jitterAmp;
      const jFwd = slotJitter(idx, 2) * jitterAmp;

      const rawX =
        centerX + rightX * (lateralOffset + jLat) + fwdX * (rankForwardOffset + curveForward + jFwd);
      const rawZ =
        centerZ + rightZ * (lateralOffset + jLat) + fwdZ * (rankForwardOffset + curveForward + jFwd);

      const safe = nudgeOutOfPalisade(rawX, rawZ, 0.35);
      slots.push({
        x: safe.x,
        z: safe.z,
        rank,
        file,
      });
      idx++;
    }
  }

  return slots;
}

/**
 * 多队同时下达移动指令时，按朝向的横向轴自动错开目标点，防止编队叠成一团。
 * 同时按各队原始横向投影排序，避免行军路线相互交叉打结。
 */
export function computeMultiSquadTargets(
  squadCenters: Vec2[],
  destX: number,
  destZ: number,
  explicitFacing?: number,
): Array<{ x: number; z: number; facing: number }> {
  const n = squadCenters.length;
  if (n === 0) return [];

  let avgX = 0;
  let avgZ = 0;
  for (const c of squadCenters) {
    avgX += c.x;
    avgZ += c.z;
  }
  avgX /= n;
  avgZ /= n;

  const dx = destX - avgX;
  const dz = destZ - avgZ;
  const dist = Math.hypot(dx, dz);
  const facing =
    explicitFacing !== undefined
      ? normalizeAngle(explicitFacing)
      : dist > 0.8
        ? Math.atan2(dx, dz)
        : 0;

  if (n === 1) {
    const safe = nudgeOutOfPalisade(destX, destZ, 1.0);
    return [{ x: safe.x, z: safe.z, facing }];
  }

  const rightX = Math.cos(facing);
  const rightZ = -Math.sin(facing);

  // 依据各编队当前在横向轴上的投影顺序分配左右槽位，减少交叉
  const order = squadCenters
    .map((c, index) => ({
      index,
      proj: (c.x - avgX) * rightX + (c.z - avgZ) * rightZ,
    }))
    .sort((a, b) => a.proj - b.proj);

  const onPath = isOnWithdrawalPath(destX, destZ);
  const lateralStep = onPath ? 7.0 : 11.0;

  const results: Array<{ x: number; z: number; facing: number }> = new Array(n);
  for (let slot = 0; slot < n; slot++) {
    const offset = (slot - (n - 1) * 0.5) * lateralStep;
    const safe = nudgeOutOfPalisade(destX + rightX * offset, destZ + rightZ * offset, 1.0);
    results[order[slot].index] = {
      x: safe.x,
      z: safe.z,
      facing,
    };
  }
  return results;
}

/**
 * 单兵局部避让（Separation）力计算：
 * 防止同队与敌我单兵重叠堆叠，并附带轻微切向偏转以打破正面对顶卡死。
 */
export function computeSeparationForce(
  self: SeparationBody,
  all: readonly SeparationBody[],
  allyRadius = 1.28,
  enemyRadius = 1.05,
): Vec2 {
  let fx = 0;
  let fz = 0;

  for (let i = 0; i < all.length; i++) {
    const other = all[i];
    if (!other.alive || other.id === self.id) continue;

    const dx = self.x - other.x;
    const dz = self.z - other.z;
    const minDist = other.faction === self.faction ? allyRadius : enemyRadius;
    if (Math.abs(dx) >= minDist || Math.abs(dz) >= minDist) continue;

    const distSq = dx * dx + dz * dz;
    if (distSq >= minDist * minDist) continue;

    if (distSq < 0.0004) {
      // 极近完全重合时的确定性分离方向
      const hash = self.id < other.id ? 1 : -1;
      fx += hash * 1.4;
      fz += -hash * 0.8;
      continue;
    }

    const dist = Math.sqrt(distSq);
    const overlap = (minDist - dist) / minDist;
    const nx = dx / dist;
    const nz = dz / dist;
    const weight = other.faction === self.faction ? 2.6 : self.inMelee ? 1.55 : 2.1;

    fx += nx * overlap * weight;
    fz += nz * overlap * weight;

    // 轻微切向让路，防止队列迎头堵塞
    if (other.faction === self.faction && overlap > 0.35) {
      const sign = self.id < other.id ? 1 : -1;
      fx += -nz * overlap * 0.38 * sign;
      fz += nx * overlap * 0.38 * sign;
    }
  }

  const mag = Math.hypot(fx, fz);
  const maxForce = 3.6;
  if (mag > maxForce) {
    fx = (fx / mag) * maxForce;
    fz = (fz / mag) * maxForce;
  }
  return { x: fx, z: fz };
}

/** 计算编队紧密度（0..1，越接近 1 表示单兵越紧贴队列槽位） */
export function computeSquadCohesion(
  soldiers: ReadonlyArray<{ x: number; z: number; slotX: number; slotZ: number; alive: boolean }>,
): number {
  let alive = 0;
  let totalDist = 0;
  for (let i = 0; i < soldiers.length; i++) {
    const s = soldiers[i];
    if (!s.alive) continue;
    alive++;
    totalDist += Math.hypot(s.x - s.slotX, s.z - s.slotZ);
  }
  if (alive === 0) return 0;
  const avgDist = totalDist / alive;
  return clamp(1 - avgDist / 7.5, 0.08, 1.0);
}
