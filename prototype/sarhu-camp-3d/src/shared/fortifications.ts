/** Shared fort queries retained for callers and synthetic formations. Both playable maps are open ground. */
import type { Faction, ScenarioId, Vec2 } from './contracts';
import {
  sarhuHunRiverCenterZ,
  sarhuIsDeepWater,
  sarhuIsInFord,
  sarhuSuziRiverCenterX,
} from './sarhuTerrain';

export type FortificationKind =
  | 'earth_palisade'
  | 'watchtower'
  | 'earthwork_redoubt'
  | 'gatehouse';

export interface RampartSlot {
  x: number;
  z: number;
  yOffset: number;
  facing: number;
  fortId: string;
  coverCos: number;
}

export interface WallSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  thickness: number;
  height: number;
  isGate?: boolean;
  fortId: string;
}

export interface FortificationDef {
  id: string;
  name: string;
  scenario: ScenarioId;
  faction: Faction;
  kind: FortificationKind;
  center: Vec2;
  radius: number;
  wallHeight: number;
  facing: number;
  maxHp: number;
  rampPoints: Vec2[];
  wallSegments: WallSegment[];
  rampartSlots: RampartSlot[];
  description: string;
}

export interface FortificationRuntimeState {
  id: string;
  hp: number;
  maxHp: number;
  gateBreached: boolean;
  garrisonSquadIds: string[];
  garrisonUnitCount: number;
  ownerFaction: Faction;
}

export interface WallCollisionResult {
  x: number;
  z: number;
  collided: boolean;
  hitGateFortId: string | null;
}

const EPS = 1e-6;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function distPointToSegmentSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { distSq: number; cx: number; cz: number; t: number } {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq <= EPS) {
    const dx = px - ax;
    const dz = pz - az;
    return { distSq: dx * dx + dz * dz, cx: ax, cz: az, t: 0 };
  }
  const t = clamp01(((px - ax) * abx + (pz - az) * abz) / lenSq);
  const cx = ax + abx * t;
  const cz = az + abz * t;
  const dx = px - cx;
  const dz = pz - cz;
  return { distSq: dx * dx + dz * dz, cx, cz, t };
}

const FORTIFICATIONS: Record<ScenarioId, readonly FortificationDef[]> = { sarhu: [], training: [] };

function getList(scenario: ScenarioId): readonly FortificationDef[] {
  return FORTIFICATIONS[scenario];
}

export function getFortificationsForScenario(scenario: ScenarioId): FortificationDef[] {
  return getList(scenario).slice();
}

export function findFortificationAt(
  scenario: ScenarioId,
  x: number,
  z: number,
  extraRadius = 0,
): FortificationDef | null {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const list = getList(scenario);
  let best: FortificationDef | null = null;
  let bestDistSq = Infinity;

  for (let i = 0; i < list.length; i++) {
    const fort = list[i];
    const dx = x - fort.center.x;
    const dz = z - fort.center.z;
    const centerDistSq = dx * dx + dz * dz;
    const maxR = fort.radius + extraRadius;
    let hit = centerDistSq <= maxR * maxR;
    let scoreSq = centerDistSq;

    if (!hit || fort.wallSegments.length > 0) {
      for (let s = 0; s < fort.wallSegments.length; s++) {
        const seg = fort.wallSegments[s];
        const res = distPointToSegmentSq(x, z, seg.ax, seg.az, seg.bx, seg.bz);
        const segMax = seg.thickness * 0.5 + 3.2 + extraRadius;
        if (res.distSq <= segMax * segMax) {
          hit = true;
          if (res.distSq < scoreSq) scoreSq = res.distSq;
        }
      }
    }

    if (hit && scoreSq < bestDistSq) {
      bestDistSq = scoreSq;
      best = fort;
    }
  }

  return best;
}

export function getFortificationWallElevation(
  scenario: ScenarioId,
  x: number,
  z: number,
  fortId?: string,
): number {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
  const list = getList(scenario);

  for (let i = 0; i < list.length; i++) {
    const fort = list[i];
    if (fortId && fort.id !== fortId) continue;

    const dx = x - fort.center.x;
    const dz = z - fort.center.z;
    if (dx * dx + dz * dz > (fort.radius + 10) * (fort.radius + 10)) continue;

    // 1. 优先匹配距离最近的城墙战位（马道栈桥/敌台平台）
    let bestSlotDistSq = Infinity;
    let bestSlotY = 0;
    for (let k = 0; k < fort.rampartSlots.length; k++) {
      const slot = fort.rampartSlots[k];
      const sdx = x - slot.x;
      const sdz = z - slot.z;
      const dSq = sdx * sdx + sdz * sdz;
      if (dSq < bestSlotDistSq) {
        bestSlotDistSq = dSq;
        bestSlotY = slot.yOffset;
      }
    }

    const slotRadius = fortId ? 2.6 : 1.75;
    if (bestSlotDistSq <= slotRadius * slotRadius) {
      return bestSlotY;
    }

    // 2. 若已明确隶属该堡垒（正在攀登马道或横向跑位），沿马道坡度平滑过渡高程
    if (fortId) {
      let bestRampY = 0;
      for (let r = 0; r < fort.rampPoints.length; r++) {
        const rp = fort.rampPoints[r];
        // 找离该马道入口最近的城墙战位作为坡顶
        let topSlot: RampartSlot | null = null;
        let topDistSq = Infinity;
        for (let k = 0; k < fort.rampartSlots.length; k++) {
          const sl = fort.rampartSlots[k];
          const dSq = (sl.x - rp.x) * (sl.x - rp.x) + (sl.z - rp.z) * (sl.z - rp.z);
          if (dSq < topDistSq) {
            topDistSq = dSq;
            topSlot = sl;
          }
        }
        if (!topSlot) continue;
        const proj = distPointToSegmentSq(x, z, rp.x, rp.z, topSlot.x, topSlot.z);
        if (proj.distSq <= 2.6 * 2.6) {
          const h = topSlot.yOffset * proj.t;
          if (h > bestRampY) bestRampY = h;
        }
      }
      if (bestRampY > 0.01) return bestRampY;

      // 敌台内部平台完整承托
      if (fort.kind === 'watchtower' && dx * dx + dz * dz <= 6.2 * 6.2) {
        return fort.wallHeight;
      }
    }
  }

  return 0;
}

export function resolveWallCollision(
  scenario: ScenarioId,
  x: number,
  z: number,
  radius: number,
  breachedFortIds?: ReadonlySet<string>,
  allowGate = false,
): WallCollisionResult {
  if (!Number.isFinite(x) || !Number.isFinite(z)) {
    return { x: 0, z: 0, collided: false, hitGateFortId: null };
  }
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 0.3;
  const list = getList(scenario);
  let curX = x;
  let curZ = z;
  let collided = false;
  let hitGateFortId: string | null = null;

  for (let pass = 0; pass < 2; pass++) {
    let passChanged = false;
    for (let i = 0; i < list.length; i++) {
      const fort = list[i];
      const fdx = curX - fort.center.x;
      const fdz = curZ - fort.center.z;
      const bound = fort.radius + safeRadius + 8;
      if (fdx * fdx + fdz * fdz > bound * bound) continue;

      const breached = breachedFortIds ? breachedFortIds.has(fort.id) : false;

      for (let s = 0; s < fort.wallSegments.length; s++) {
        const seg = fort.wallSegments[s];
        if (seg.isGate && (breached || allowGate)) continue;

        const { distSq, cx, cz } = distPointToSegmentSq(
          curX,
          curZ,
          seg.ax,
          seg.az,
          seg.bx,
          seg.bz,
        );
        const minDist = seg.thickness * 0.5 + safeRadius;
        if (distSq < minDist * minDist) {
          collided = true;
          passChanged = true;
          if (seg.isGate && !hitGateFortId) {
            hitGateFortId = fort.id;
          }
          let dx = curX - cx;
          let dz = curZ - cz;
          let dist = Math.hypot(dx, dz);
          if (dist <= 1e-5) {
            const sdx = seg.bx - seg.ax;
            const sdz = seg.bz - seg.az;
            const sLen = Math.hypot(sdx, sdz) || 1;
            // 退化重合时沿段法向朝远离营垒中心的一侧推开
            let nx = -sdz / sLen;
            let nz = sdx / sLen;
            if ((cx - fort.center.x) * nx + (cz - fort.center.z) * nz < 0) {
              nx = -nx;
              nz = -nz;
            }
            dx = nx;
            dz = nz;
            dist = 1;
          }
          const push = minDist + 0.015;
          curX = cx + (dx / dist) * push;
          curZ = cz + (dz / dist) * push;
        }
      }
    }
    if (!passChanged) break;
  }

  return { x: curX, z: curZ, collided, hitGateFortId };
}

/**
 * 为任意规模编队（30~390+ 人）分配无重叠、无 NaN 的城墙与墙后预备队战位：
 *  - 人数 <= 主城墙槽位数时，按均匀步长铺开至全段女墙避免扎堆；
 *  - 人数 > 主城墙槽位数时，占满全部城墙槽位后，其余士兵自动沿各自战位背后向地面/坡道后排分层列阵（yOffset=0，绝不悬空）。
 */
export function computeRampartAssignments(
  fort: FortificationDef,
  count: number,
): RampartSlot[] {
  const n = Math.floor(count);
  if (!Number.isFinite(n) || n <= 0 || fort.rampartSlots.length === 0) {
    return [];
  }

  const baseSlots = fort.rampartSlots;
  const totalBase = baseSlots.length;
  const out: RampartSlot[] = new Array(n);

  if (n <= totalBase) {
    // 前排优先（偶数/前半段优先取决于各堡垒构造顺序；按 coverCos 高者优先再均匀散布）
    const ordered = baseSlots
      .slice()
      .sort((a, b) => b.coverCos - a.coverCos);
    // 将高掩体前排中前 n 个按原始索引或空间顺序均匀采样
    const frontPoolCount = Math.min(
      totalBase,
      Math.max(n, Math.ceil(totalBase * 0.55)),
    );
    const pool = ordered.slice(0, frontPoolCount);
    const step = pool.length / n;
    for (let i = 0; i < n; i++) {
      const idx = Math.min(pool.length - 1, Math.floor(i * step));
      out[i] = { ...pool[idx] };
    }
    return out;
  }

  // 先铺满所有主城墙战位
  for (let i = 0; i < totalBase; i++) {
    out[i] = { ...baseSlots[i] };
  }

  // 溢出兵员在城墙内侧脚下（yOffset = 0）排成错位预备队纵列
  for (let i = totalBase; i < n; i++) {
    const extra = i - totalBase;
    const baseIdx = extra % totalBase;
    const tier = Math.floor(extra / totalBase) + 1;
    const ref = baseSlots[baseIdx];
    const fwdX = Math.sin(ref.facing);
    const fwdZ = Math.cos(ref.facing);
    const rightX = Math.cos(ref.facing);
    const rightZ = -Math.sin(ref.facing);

    // 根据堡垒类型向城墙内侧地面安全后退
    const backOffset =
      fort.kind === 'watchtower'
        ? 4.6 + (tier - 1) * 1.45
        : 3.4 + (tier - 1) * 1.45;
    const lateralStagger = ((tier % 2 === 0 ? 1 : -1) * 0.42);

    out[i] = {
      x: ref.x - fwdX * backOffset + rightX * lateralStagger,
      z: ref.z - fwdZ * backOffset + rightZ * lateralStagger,
      yOffset: 0,
      facing: ref.facing,
      fortId: fort.id,
      coverCos: Math.max(0.25, ref.coverCos * 0.45),
    };
  }

  return out;
}

function getSarhuBankRegion(x: number, z: number): 'north_hun' | 'sw_camp' | 'east_peninsula' {
  if (z < sarhuHunRiverCenterZ(x)) return 'north_hun';
  if (x < sarhuSuziRiverCenterX(z)) return 'sw_camp';
  return 'east_peninsula';
}

/**
 * S3 路径渡河检测纯函数：判断从 (fromX, fromZ) 行军至 (toX, toZ) 是否必须跨越浅滩/深水或跨岸。
 * 训练场无水系，恒返回 false；第一关同时检查起终点河岸分区与沿线采样点。
 */
export function doesPathCrossRiver(
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  scenario: ScenarioId = 'sarhu',
): boolean {
  if (scenario === 'training') return false;
  if (!Number.isFinite(fromX) || !Number.isFinite(fromZ) || !Number.isFinite(toX) || !Number.isFinite(toZ)) {
    return false;
  }
  if (getSarhuBankRegion(fromX, fromZ) !== getSarhuBankRegion(toX, toZ)) {
    return true;
  }
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-3) return false;
  const steps = Math.max(8, Math.min(64, Math.ceil(dist / 6.0)));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const px = fromX + dx * t;
    const pz = fromZ + dz * t;
    if (sarhuIsInFord(px, pz) || sarhuIsDeepWater(px, pz)) {
      return true;
    }
  }
  return false;
}

export interface GarrisonFortSelection {
  fort: FortificationDef;
  crossesRiver: boolean;
}

/**
 * S3 登墙守垒择垒纯函数：优先选择同岸无需渡河的友军营垒，对需渡河/跨浅滩候选施加大额惩罚，
 * 仅当同岸无合适友军营垒时才选对岸并标记 crossesRiver = true。
 */
export function selectBestFriendlyFortForGarrison(
  scenario: ScenarioId,
  fromX: number,
  fromZ: number,
  fortStates?: readonly FortificationRuntimeState[],
  candidateForts?: readonly FortificationDef[],
): GarrisonFortSelection | null {
  const friendlyForts = (candidateForts ?? getList(scenario)).filter((f) => f.faction === 'ming');
  if (friendlyForts.length === 0) return null;

  let bestFort: FortificationDef | null = null;
  let bestCrossesRiver = false;
  let bestScore = Infinity;

  for (let i = 0; i < friendlyForts.length; i++) {
    const candidate = friendlyForts[i];
    const rt = fortStates?.find((fs) => fs.id === candidate.id);
    const breachedPenalty = rt?.gateBreached ? 90 : 0;
    const crossesRiver = doesPathCrossRiver(
      fromX,
      fromZ,
      candidate.center.x,
      candidate.center.z,
      scenario,
    );
    // 【游戏平衡初值】，非史实测量值：跨河/浅滩惩罚 650m，确保同岸任意友军营垒严格优先于对岸
    const riverPenalty = crossesRiver ? 650 : 0;
    const score =
      Math.hypot(candidate.center.x - fromX, candidate.center.z - fromZ) +
      breachedPenalty +
      riverPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestFort = candidate;
      bestCrossesRiver = crossesRiver;
    }
  }

  return bestFort ? { fort: bestFort, crossesRiver: bestCrossesRiver } : null;
}
