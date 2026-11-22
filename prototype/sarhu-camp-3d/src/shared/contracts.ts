/**
 * 1619 萨尔浒山留营受攻 · 3D 交战 Demo 共享契约（ADR-017）
 * 注：空间尺寸与数值均为【玩法改编】灰盒配置，不代表史实编制或实测地理尺度。
 */

export type Faction = 'ming' | 'laterjin';

/** 首张切片严格限定三类步兵占位（ADR-009 / ADR-017） */
export type UnitType = 'ming_spearman' | 'ming_matchlock' | 'laterjin_archer';

/** 士气与秩序状态（可直观从画面与 UI 读出，不依赖隐藏数字表） */
export type OrderState = 'STEADY' | 'SHAKEN' | 'WAVERING' | 'ROUTED';

/** 编队级指令 */
export type SquadCommand = 'HOLD_FORMATION' | 'MOVE' | 'STOP' | 'WITHDRAW';

/** 单兵表现动画状态 */
export type SoldierAnimState =
  | 'idle'
  | 'march'
  | 'brace'
  | 'melee'
  | 'aim'
  | 'fire'
  | 'reload'
  | 'rout'
  | 'dead';

export interface Vec2 {
  x: number;
  z: number;
}

export interface SoldierSnapshot {
  id: string;
  squadId: string;
  faction: Faction;
  unitType: UnitType;
  x: number;
  y: number;
  z: number;
  facing: number; // radians, 0 = +Z, atan2(dx, dz)
  alive: boolean;
  hpRatio: number; // 0..1
  anim: SoldierAnimState;
  animTime: number;
  inMelee: boolean;
  slope: number;
  inForest: boolean;
}

export interface SquadSnapshot {
  id: string;
  name: string;
  faction: Faction;
  unitType: UnitType;
  command: SquadCommand;
  orderState: OrderState;
  morale: number; // 0..100 内部量，HUD 用状态标签与三段色条表达
  cohesion: number; // 0..1 队形紧密度
  aliveCount: number;
  initialCount: number;
  centerX: number;
  centerY: number;
  centerZ: number;
  targetX: number;
  targetZ: number;
  facing: number;
  selected: boolean;
  evacuated: boolean;
  inCamp: boolean;
  inForest: boolean;
  onWithdrawalPath: boolean;
  volleyReady: number; // 0..1 火绳枪装填进度（仅 ming_matchlock 有意义）
}

export interface DispatchReport {
  id: string;
  timeSec: number;
  tag: '史实背景' | '战报' | '玩法改编';
  title: string;
  body: string;
  urgent?: boolean;
}

export type BattleOutcome = 'ONGOING' | 'EVACUATED_PARTIAL' | 'OVERRUN';

export interface BattleEvent {
  type:
    | 'matchlock_volley'
    | 'arrow_volley'
    | 'melee_clash'
    | 'soldier_down'
    | 'order_changed'
    | 'command_issued'
    | 'squad_evacuated'
    | 'report_added';
  x: number;
  y: number;
  z: number;
  targetX?: number;
  targetY?: number;
  targetZ?: number;
  faction?: Faction;
  command?: SquadCommand;
  orderState?: OrderState;
  count?: number;
  squadId?: string;
}

export interface SimulationState {
  timeSec: number;
  paused: boolean;
  outcome: BattleOutcome;
  evacuatedSoldiers: number;
  evacuatedSquads: number;
  mingAlive: number;
  mingInitial: number;
  jinAlive: number;
  jinInitial: number;
  waveIndex: number;
  squads: SquadSnapshot[];
  soldiers: SoldierSnapshot[];
  reports: DispatchReport[];
  events: BattleEvent[]; // 每帧消费的瞬态事件
}

/** 世界与场景常量（玩法灰盒比例，非史实测绘） */
export const WORLD = {
  size: 140,
  half: 70,
  campCenter: { x: -16, z: 14 },
  campRadius: 21,
  evacZone: { x: -55, z: 51, radius: 11.5 },
  withdrawalWaypoints: [
    { x: -24, z: 22 },
    { x: -34, z: 32 },
    { x: -45, z: 42 },
    { x: -55, z: 51 },
  ] as Vec2[],
  /** 留营木栅弧段与缺口配置（避免过度规整的对称营寨） */
  palisadeArcs: [
    // 北侧主栅（留东偏北缺口与西偏南撤离口）
    { startAngle: -2.45, endAngle: -1.32, radius: 20.5 },
    { startAngle: -0.92, endAngle: 0.25, radius: 21.2 },
    { startAngle: 0.65, endAngle: 1.72, radius: 20.2 },
  ],
};

/** 确定性平滑哈希与值噪声（渲染地形与模拟逻辑共享，确保脚底零悬空） */
function hash2(ix: number, iz: number): number {
  const s = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function smoothNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x: number, z: number): number {
  let v = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    v += amp * (smoothNoise(x * freq, z * freq) * 2 - 1);
    freq *= 2.05;
    amp *= 0.48;
  }
  return v;
}

/** 到折线段集合的最短距离 */
export function distToPath(x: number, z: number, pts: Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i].x;
    const az = pts[i].z;
    const bx = pts[i + 1].x;
    const bz = pts[i + 1].z;
    const abx = bx - ax;
    const abz = bz - az;
    const lenSq = abx * abx + abz * abz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * abx + (z - az) * abz) / lenSq));
    const px = ax + abx * t;
    const pz = az + abz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) best = d;
  }
  return best;
}

/**
 * 确定性萨尔浒山留营地形高度函数（单位：世界米）
 * - 西南偏中 (-16, 14) 为留营缓高地平台（海拔约 5.8）
 * - 东北与北侧坡面缓降至敌军林缘
 * - 西南方向沿撤离通路形成可通行的山脊林间坡道
 * - 东南/极东边缘向古河谷下切（无现代水库岸线）
 */
export function sampleTerrainHeight(x: number, z: number): number {
  // 主山丘（留营高地）
  const dCamp = Math.hypot((x - WORLD.campCenter.x) * 0.92, (z - WORLD.campCenter.z) * 1.05);
  const campPlateau = 6.2 * Math.exp(-(dCamp * dCamp) / (2 * 27 * 27));
  // 留营中心略微平整便于列阵与搭帐
  const flatFactor = Math.exp(-(dCamp * dCamp) / (2 * 14 * 14));

  // 西北侧次山脊（衬托山地纵深与视线遮挡）
  const dRidgeNW = Math.hypot((x + 36) * 0.75, (z + 24) * 1.1);
  const ridgeNW = 7.4 * Math.exp(-(dRidgeNW * dRidgeNW) / (2 * 22 * 22));

  // 北东方向坡地起伏（后金林缘高坡）
  const dHillNE = Math.hypot((x - 34) * 0.85, (z + 32) * 0.95);
  const hillNE = 4.6 * Math.exp(-(dHillNE * dHillNE) / (2 * 24 * 24));

  // 东南角古河谷方向下切（暗示远处谷地）
  const valleyDist = Math.max(0, (x - 28) * 0.65 + (z - 16) * 0.55);
  const valleyDrop = -3.8 * (1 - Math.exp(-(valleyDist * valleyDist) / (2 * 26 * 26)));

  // 撤离通路略微压平为山间坡道
  const dWithdraw = distToPath(x, z, WORLD.withdrawalWaypoints);
  const pathBlend = Math.exp(-(dWithdraw * dWithdraw) / (2 * 5.2 * 5.2));

  // 自然土石微起伏
  const detail = fbm(x * 0.045 + 3.1, z * 0.045 - 1.7) * 1.65 * (1 - 0.55 * flatFactor);
  const micro = fbm(x * 0.14 - 7.2, z * 0.14 + 4.4) * 0.32 * (1 - 0.65 * pathBlend);

  const raw = campPlateau + ridgeNW + hillNE + valleyDrop + detail + micro;
  // 坡道轻度平滑
  const smoothTarget = 3.2 + (campPlateau * 0.45);
  return raw * (1 - 0.28 * pathBlend) + smoothTarget * (0.28 * pathBlend);
}

/** 采样坡度（0 = 平地, ~0.4+ = 陡坡） */
export function sampleTerrainSlope(x: number, z: number): number {
  const eps = 0.8;
  const hx = (sampleTerrainHeight(x + eps, z) - sampleTerrainHeight(x - eps, z)) / (2 * eps);
  const hz = (sampleTerrainHeight(x, z + eps) - sampleTerrainHeight(x, z - eps)) / (2 * eps);
  return Math.hypot(hx, hz);
}

/** 采样地表法线 */
export function sampleTerrainNormal(x: number, z: number): { x: number; y: number; z: number } {
  const eps = 0.6;
  const hx = (sampleTerrainHeight(x + eps, z) - sampleTerrainHeight(x - eps, z)) / (2 * eps);
  const hz = (sampleTerrainHeight(x, z + eps) - sampleTerrainHeight(x, z - eps)) / (2 * eps);
  const len = Math.hypot(-hx, 1, -hz) || 1;
  return { x: -hx / len, y: 1 / len, z: -hz / len };
}

/** 判定是否在疏落林缘区域（影响移速、队形紧密度与远程遮蔽） */
export function isInForestZone(x: number, z: number): boolean {
  // 东北部主林缘（后金来袭方向）
  if (x > 6 && z < -6 && Math.hypot(x - 28, z + 26) < 30) return true;
  // 正北林缘
  if (x > -24 && x < 16 && z < -18 && z > -54) return true;
  // 西南撤离坡道两侧稀疏林缘
  const dPath = distToPath(x, z, WORLD.withdrawalWaypoints);
  if (x < -28 && z > 18 && dPath > 5.5 && dPath < 19) return true;
  return false;
}

/** 判定是否在留营营界内 */
export function isInCampZone(x: number, z: number): boolean {
  return Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z) <= WORLD.campRadius;
}

/** 判定是否在撤离通路或出口区 */
export function isOnWithdrawalPath(x: number, z: number): boolean {
  return (
    distToPath(x, z, WORLD.withdrawalWaypoints) <= 6.8 ||
    Math.hypot(x - WORLD.evacZone.x, z - WORLD.evacZone.z) <= WORLD.evacZone.radius
  );
}
