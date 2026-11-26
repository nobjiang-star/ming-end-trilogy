/**
 * 1619 萨尔浒之战（西路杜松军）· 360x360 浑河—苏子河真实 Y 形交汇版共享契约（ADR-021 / ADR-022 / ADR-023）
 * 严格依据《第一关战术图：西路杜松军作战与爆发点》精校水系方位：
 *  - 浑河主干自东北（+X,-Z）流向正西/西南（-X），苏子河自东南（+X,+Z）流向西北汇入浑河；
 *  - 三大板块：西侧抚顺关来路与河滩滞留重车、西南萨尔浒山大营、正东浑南苏北两河夹角半岛「界藩山·吉林崖」；
 *  - 严格区分【史实】/【推论】/【合理复原】/【玩法改编】；
 *  - 辽东边军使用「车营、步营、骑营」，严禁京师三大营/乌真超哈/关宁铁骑/红夷大炮/清中后期辫发与马铠。
 */

export type Faction = 'ming' | 'laterjin';

/** 战场剧本模式：萨尔浒第一关 / 独立演武训练场 */
export type ScenarioId = 'sarhu' | 'training';

/** 七类实战步骑兵种 */
export type UnitType =
  | 'ming_spearman'
  | 'ming_shield_guard'
  | 'ming_matchlock'
  | 'ming_cavalry'
  | 'laterjin_archer'
  | 'laterjin_heavy_melee'
  | 'laterjin_cavalry';

export function isCavalryUnit(unitType: UnitType): boolean {
  return unitType === 'ming_cavalry' || unitType === 'laterjin_cavalry';
}

export function isMingUnit(unitType: UnitType): boolean {
  return (
    unitType === 'ming_spearman' ||
    unitType === 'ming_shield_guard' ||
    unitType === 'ming_matchlock' ||
    unitType === 'ming_cavalry'
  );
}

/** 网页版自适应性能档位 */
export type PerformanceTier = 'smooth' | 'standard' | 'ultra';

/** 士气与秩序状态 */
export type OrderState = 'STEADY' | 'SHAKEN' | 'WAVERING' | 'ROUTED';

/** 编队级战术指令（ADR-023 解除 S 键冲突，补全 ATTACK 集火与 CHARGE 冲锋） */
export type SquadCommand =
  | 'HOLD_FORMATION'
  | 'MOVE'
  | 'ATTACK'
  | 'CHARGE'
  | 'STOP'
  | 'WITHDRAW';

/** 主动阵法样式：常规横阵 / 密盾拒骑阵 / 疏散抗箭阵 / 步兵四面圆阵·骑兵楔形冲阵 */
export type FormationShape = 'line' | 'dense' | 'loose' | 'special';

/** 地形三大自然河岸分区 */
export type MapRegion = 'north_hun' | 'sw_camp' | 'east_peninsula';

/** 单兵/单骑表现动画状态 */
export type SoldierAnimState =
  | 'idle'
  | 'march'
  | 'brace'
  | 'melee'
  | 'aim'
  | 'fire'
  | 'reload'
  | 'charge'
  | 'rout'
  | 'dead'
  | 'hit_stagger'
  | 'draw_saber';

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
  inFord: boolean;
  speedRatio: number;
  hitRecoil: number; // 0..1 受击后仰硬直
  /** 0=主武器(后金持弓/明军主械), 1=副武器(后金腰刀) */
  weaponState?: 0 | 1;
  /** 0=常规攻击, 1=重击/冲锋, 2=拒马/格挡, 3=拔刀/装填过渡 */
  attackVariant?: number;
  /** 上身相对马体/下身朝向偏转角（弧度，>0 为马体左侧射界） */
  upperYawRad?: number;
  /** 受击高光闪边标志 */
  hitFlash?: boolean;
}

/** 战术态势位掩码（零分配导出给 HUD 世界旗牌与选中卡显性提示） */
export const TACTICAL_FLAG = {
  BRACED: 1 << 0,
  SHIELD_SCREEN: 1 << 1,
  HIGH_GROUND: 1 << 2,
  WAGON_COVER: 1 << 3,
  FLANKED: 1 << 4,
  WIND_PENALTY: 1 << 5,
  NIGHT_TORCH: 1 << 6,
  FATIGUED: 1 << 7,
  CAV_QUIVER_LOW: 1 << 8,
  ATTACK_MOVE: 1 << 9,
} as const;

export interface SquadSnapshot {
  id: string;
  name: string;
  faction: Faction;
  unitType: UnitType;
  isCavalry: boolean;
  command: SquadCommand;
  formationShape: FormationShape;
  customCols: number | null;
  attackTargetSquadId: string | null;
  fireAtWill: boolean;
  chargeReadyRatio: number; // 0..1 骑兵冲锋蓄势进度
  orderState: OrderState;
  morale: number; // 0..100
  fatigue: number; // 0..1 疲劳度
  cohesion: number; // 0..1
  quiverRatio: number; // 0..1 后金弓步/旗骑箭囊余量
  tacticalFlags: number; // TACTICAL_FLAG 位掩码
  waypoints: Vec2[]; // Shift+右键路径点队列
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
  inFord: boolean;
  onWithdrawalPath: boolean;
  volleyReady: number; // 0..1 火绳鸟铳装填进度
  isVanguardPlayer: boolean;
}

export type DispatchTheater = 'player' | 'distant-jilin';

export interface DispatchReport {
  id: string;
  timeSec: number;
  tag: string;
  title: string;
  body: string;
  urgent?: boolean;
  /** HUD 分层：玩家当前所在 vs 远方吉林崖战报（禁止读成传送） */
  theater?: DispatchTheater;
}

export type BattleOutcome =
  | 'ONGOING'
  | 'TRAINING_VICTORY'
  | 'TACTICAL_BREAKTHROUGH'
  | 'EVACUATED_PARTIAL'
  | 'OVERRUN';

export interface TacticalObjective {
  id: string;
  title: string;
  detail: string;
  status: 'active' | 'done' | 'failed';
  progressText: string;
}

export type BattleRating = '甲' | '乙' | '丙';

export interface BattleEvent {
  type:
    | 'matchlock_volley'
    | 'arrow_volley'
    | 'melee_clash'
    | 'cavalry_charge'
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
  unitType?: UnitType;
  weaponState?: 0 | 1;
  blocked?: boolean;
  heavyHit?: boolean;
  facing?: number;
}

export interface SimulationState {
  scenario: ScenarioId;
  trainingCampCapture: number; // 0..1 训练场东侧木寨占领进度
  timeSec: number;
  paused: boolean;
  outcome: BattleOutcome;
  evacuatedSoldiers: number;
  evacuatedSquads: number;
  mingAlive: number;
  mingInitial: number;
  halfCrossingAlive: number;
  halfCrossingInitial: number;
  jinAlive: number;
  jinInitial: number;
  jinKills: number;
  waveIndex: number;
  battleStage: number; // 2=仰攻吉林崖与二旗惊变, 3=二旗反扑固守, 4=狂风起沙与入夜明兵举火, 5=六旗合围河口死战
  jilinReinforcementTriggered: boolean;
  openingAmbushTriggered: boolean;
  objectiveText: string;
  windSandIntensity: number; // 0..1 狂风黄沙
  nightTorchIntensity: number; // 0..1 入夜「明兵举火」
  scaleRatio: number; // 0.25 (流畅 600) | 0.5 (千人 1200) | 1.0 (大战 2400)
  objectives: TacticalObjective[];
  battleRating: BattleRating;
  squads: SquadSnapshot[];
  soldiers: SoldierSnapshot[];
  reports: DispatchReport[];
  events: BattleEvent[];
}

/**
 * 1619 年三月初一西路杜松军真实两河半岛地理常量（ADR-023，对照《第一关战术图》）
 * -X 为西（抚顺关来向），+X 为东（吉林崖/赫图阿拉方向），-Z 为北（界藩山北麓），+Z 为南（萨尔浒山/苏子河上源）
 */
export const WORLD = {
  size: 360,
  half: 180,
  waterLevel: -3.8,

  // 0. 正中两河浮冰交汇口 & 西来抚顺关入口
  confluenceCenter: { x: -4, z: -10 },
  fushunGateCenter: { x: -154, z: 18 },

  // 1. 西南板块：抚顺关至交汇口西岸滞留重型车营与大将军炮/大型佛郎机炮 (-50, 14)
  strandedWagonsCenter: { x: -50, z: 14 },

  // 2. 西南高地：萨尔浒山大营 (-34, 102)
  campCenter: { x: -34, z: 102 },
  campRadius: 28,

  // 3. 正东两河夹角半岛：杜松千人先锋列阵台地 (44, -4) & 界藩山吉林崖要塞 (108, -28)
  vanguardCenter: { x: 44, z: -4 },
  outpostCenter: { x: 44, z: -4 },
  jilinCliffCenter: { x: 108, z: -28 },
  jilinCliffRadius: 36,
  eastReinforcePass: { x: 156, z: -22 },
  northPassCenter: { x: 36, z: -118 },

  // 4. 三处跨河宽阔涉渡浅滩（均严格坐落于河道中心线）
  suziConfluenceFord: { x: 14, z: 14, radius: 17.5 },
  suziSouthFord: { x: 57, z: 66, radius: 17.5 },
  hunNorthFord: { x: 36, z: -34, radius: 16.5 },

  // 兼容旧代码读取点位
  northFordZ: -34,
  northFordHalfLen: 15.0,
  southFordZ: 66,
  southFordHalfLen: 15.0,
  hunWestRiverZ: -11,

  // 5. 西向退避通路 & 西南撤离域【玩法改编】
  evacZone: { x: -144, z: 58, radius: 18 },
  withdrawalWaypoints: [
    { x: 26, z: 6 },
    { x: 14, z: 14 },
    { x: -24, z: 18 },
    { x: -84, z: 32 },
    { x: -136, z: 54 },
  ] as Vec2[],

  fushunNorthRoad: [
    { x: -154, z: 18 },
    { x: -102, z: 22 },
    { x: -50, z: 14 },
    { x: -12, z: 14 },
    { x: 14, z: 14 },
  ] as Vec2[],

  fushunSouthRoad: [
    { x: -102, z: 22 },
    { x: -72, z: 56 },
    { x: -46, z: 86 },
  ] as Vec2[],

  palisadeArcs: [
    { startAngle: -2.45, endAngle: -1.18, radius: 27.2 },
    { startAngle: -0.72, endAngle: 0.34, radius: 28.0 },
    { startAngle: 0.78, endAngle: 1.82, radius: 27.0 },
  ],
};

/**
 * 【玩法改编】第一关开局进军轴：苏子河交汇浅滩 → 东半岛台地。
 * 只服务先行军 + 后继纵深的开局可读性，不是 1619 年站位复原。
 */
const SARHU_OPENING_AXIS_LEN = Math.hypot(
  WORLD.vanguardCenter.x - WORLD.suziConfluenceFord.x,
  WORLD.vanguardCenter.z - WORLD.suziConfluenceFord.z,
);

export const SARHU_OPENING = {
  axisX: (WORLD.vanguardCenter.x - WORLD.suziConfluenceFord.x) / SARHU_OPENING_AXIS_LEN,
  axisZ: (WORLD.vanguardCenter.z - WORLD.suziConfluenceFord.z) / SARHU_OPENING_AXIS_LEN,
  perpX: -((WORLD.vanguardCenter.z - WORLD.suziConfluenceFord.z) / SARHU_OPENING_AXIS_LEN),
  perpZ: (WORLD.vanguardCenter.x - WORLD.suziConfluenceFord.x) / SARHU_OPENING_AXIS_LEN,
  facing: Math.atan2(
    WORLD.vanguardCenter.x - WORLD.suziConfluenceFord.x,
    WORLD.vanguardCenter.z - WORLD.suziConfluenceFord.z,
  ),
  ambushTimeSec: 22,
  ambushLineT: 62,
  jilinApproachT: 68,
  approachHalfWidth: 22,
  frontShieldT: 50,
  frontSpearT: 44,
  rearSpearT: 14,
  rearFireT: 8,
  rearCavT: 5,
} as const;

export function sarhuOpeningPoint(t: number, lateral = 0): Vec2 {
  const ford = WORLD.suziConfluenceFord;
  return {
    x: ford.x + t * SARHU_OPENING.axisX + lateral * SARHU_OPENING.perpX,
    z: ford.z + t * SARHU_OPENING.axisZ + lateral * SARHU_OPENING.perpZ,
  };
}

export function sarhuOpeningT(x: number, z: number): number {
  return (
    (x - WORLD.suziConfluenceFord.x) * SARHU_OPENING.axisX +
    (z - WORLD.suziConfluenceFord.z) * SARHU_OPENING.axisZ
  );
}

export function sarhuOpeningLateral(x: number, z: number): number {
  return (
    (x - WORLD.suziConfluenceFord.x) * SARHU_OPENING.perpX +
    (z - WORLD.suziConfluenceFord.z) * SARHU_OPENING.perpZ
  );
}

export function isOnVanguardApproach(x: number, z: number): boolean {
  if (activeScenario === 'training') return false;
  const t = sarhuOpeningT(x, z);
  if (t < -6 || t > 70) return false;
  return Math.abs(sarhuOpeningLateral(x, z)) <= SARHU_OPENING.approachHalfWidth + 6;
}

function vanguardApproachBlend(x: number, z: number): number {
  if (activeScenario === 'training') return 0;
  const t = sarhuOpeningT(x, z);
  const lat = Math.abs(sarhuOpeningLateral(x, z));
  const along = smoothStep(-4, 6, t) * (1 - smoothStep(64, 74, t));
  const across =
    1 -
    smoothStep(
      SARHU_OPENING.approachHalfWidth,
      SARHU_OPENING.approachHalfWidth + 10,
      lat,
    );
  return clamp01(along * across);
}

/**
 * 独立新手训练场「辽东演武校场 · 攻寨教学」（与萨尔浒大战场完全隔离）
 */
export const TRAINING_WORLD = {
  playableHalfX: 100,
  playableHalfZ: 78,
  minimapHalf: 100,
  mingBaseCenter: { x: -58, z: 0 },
  mingSpawnCenter: { x: -26, z: 0 },
  enemyCampCenter: { x: 52, z: 0 },
  enemyCampRadius: 28,
  captureRadius: 24,
  // 四面合围木寨壁（ADR-045）：宽阔西正门(±2.80, ~18.7m)、南北侧门(±1.57±0.18)与东后门(±0.22)
  enemyCampPalisadeArcs: [
    { startAngle: -2.80, endAngle: -1.75, radius: 28 },
    { startAngle: -1.39, endAngle: -0.22, radius: 28 },
    { startAngle: 0.22, endAngle: 1.39, radius: 28 },
    { startAngle: 1.75, endAngle: 2.80, radius: 28 },
  ],
  drillRoad: [
    { x: -56, z: 0 },
    { x: -16, z: 0 },
    { x: 16, z: 0 },
    { x: 50, z: 0 },
  ] as Vec2[],
};

let activeScenario: ScenarioId = 'sarhu';

export function getActiveScenario(): ScenarioId {
  return activeScenario;
}

export function setActiveScenario(scenario: ScenarioId): void {
  if (activeScenario !== scenario) {
    activeScenario = scenario;
    lutReady = false;
  }
}

export function getActiveCampCenter(): Vec2 {
  return activeScenario === 'training' ? TRAINING_WORLD.enemyCampCenter : WORLD.campCenter;
}

export function getActiveCampRadius(): number {
  return activeScenario === 'training' ? TRAINING_WORLD.enemyCampRadius : WORLD.campRadius;
}

export function getActivePalisadeArcs(): readonly {
  startAngle: number;
  endAngle: number;
  radius: number;
}[] {
  return activeScenario === 'training'
    ? TRAINING_WORLD.enemyCampPalisadeArcs
    : WORLD.palisadeArcs;
}

// ============================================================================
// 基础数学工具 & 确定性地形噪声
// ============================================================================

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampRange(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothStep(a: number, b: number, x: number): number {
  if (Math.abs(b - a) < 1e-5) return x >= b ? 1 : 0;
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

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

function ridgedFbm(x: number, z: number): number {
  let v = 0;
  let amp = 0.52;
  let freq = 1;
  let weight = 1;
  for (let i = 0; i < 4; i++) {
    const n = smoothNoise(x * freq, z * freq) * 2 - 1;
    let r = 1 - Math.abs(n);
    r = r * r * weight;
    weight = clamp01(r * 1.45);
    v += r * amp;
    freq *= 2.08;
    amp *= 0.5;
  }
  return v;
}

function gaussianHill(
  x: number,
  z: number,
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  height: number,
): number {
  const dx = (x - cx) / rx;
  const dz = (z - cz) / rz;
  return height * Math.exp(-0.5 * (dx * dx + dz * dz));
}

export function distToPath(x: number, z: number, pts: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lenSq = abx * abx + abz * abz || 1;
    const t = clamp01(((x - a.x) * abx + (z - a.z) * abz) / lenSq);
    const px = a.x + abx * t;
    const pz = a.z + abz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) best = d;
  }
  return best;
}

// ============================================================================
// 浑河（东北—西南主干）× 苏子河（东南—西北支流）真实 Y 形两河交汇水系
// ============================================================================

export function sampleHunRiverCenterZ(x: number): number {
  const neRise = Math.max(0, x + 4) * -0.76;
  return -11 + neRise + 6.5 * Math.sin(x * 0.024 + 0.4) + 3.2 * Math.cos(x * 0.048 - 0.5);
}

export function sampleHunRiverHalfWidth(x: number): number {
  return 12.5 + 2.0 * Math.sin(x * 0.026 + 0.8);
}

export function sampleHunSignedDist(x: number, z: number): number {
  const centerZ = sampleHunRiverCenterZ(x);
  const slopeCos = x > -4 ? 0.796 : 1.0;
  return Math.abs(z - centerZ) * slopeCos - sampleHunRiverHalfWidth(x);
}

export function sampleSuziRiverCenterX(z: number): number {
  return -4 + Math.max(0, z + 10) * 0.74 + 5.2 * Math.sin(z * 0.032 - 0.4);
}

export function sampleSuziRiverHalfWidth(z: number): number {
  return 10.5 + 1.5 * Math.cos(z * 0.03);
}

export function sampleSuziSignedDist(x: number, z: number): number {
  if (z < -18) return 999;
  const centerX = sampleSuziRiverCenterX(z);
  const rawDist = Math.abs(x - centerX) * 0.804 - sampleSuziRiverHalfWidth(z);
  const joinFade = smoothStep(-18, -4, z);
  return lerp(999, rawDist, joinFade);
}

export function sampleRiverSignedDist(x: number, z: number): number {
  if (activeScenario === 'training') return 999;
  return Math.min(sampleHunSignedDist(x, z), sampleSuziSignedDist(x, z));
}

export function getMapRegion(x: number, z: number): MapRegion {
  if (activeScenario === 'training') return 'east_peninsula';
  if (z < sampleHunRiverCenterZ(x)) return 'north_hun';
  if (x < sampleSuziRiverCenterX(z)) return 'sw_camp';
  return 'east_peninsula';
}

export function getConfluenceFordCenter(): Vec2 {
  return {
    x: sampleSuziRiverCenterX(WORLD.suziConfluenceFord.z),
    z: WORLD.suziConfluenceFord.z,
  };
}

export function getSouthSuziFordCenter(): Vec2 {
  return {
    x: sampleSuziRiverCenterX(WORLD.suziSouthFord.z),
    z: WORLD.suziSouthFord.z,
  };
}

export function getHunNorthFordCenter(): Vec2 {
  return {
    x: WORLD.hunNorthFord.x,
    z: sampleHunRiverCenterZ(WORLD.hunNorthFord.x),
  };
}

export function isInRiverFord(x: number, z: number): boolean {
  if (activeScenario === 'training') return false;
  if (sampleRiverSignedDist(x, z) > 6.5) return false;
  const c1 = getConfluenceFordCenter();
  if (Math.hypot(x - c1.x, z - c1.z) <= WORLD.suziConfluenceFord.radius) return true;
  const c2 = getSouthSuziFordCenter();
  if (Math.hypot(x - c2.x, z - c2.z) <= WORLD.suziSouthFord.radius) return true;
  const c3 = getHunNorthFordCenter();
  if (Math.hypot(x - c3.x, z - c3.z) <= WORLD.hunNorthFord.radius) return true;
  return false;
}

export function isDeepWater(x: number, z: number): boolean {
  if (activeScenario === 'training') return false;
  if (sampleRiverSignedDist(x, z) >= -0.25) return false;
  return !isInRiverFord(x, z);
}

export function isOnJilinCliff(x: number, z: number): boolean {
  if (activeScenario === 'training') return false;
  const dx = x - WORLD.jilinCliffCenter.x;
  const dz = z - WORLD.jilinCliffCenter.z;
  return dx * dx + dz * dz <= WORLD.jilinCliffRadius * WORLD.jilinCliffRadius;
}

// Legacy compatibility helpers for callers/props
export function sampleRiverCenterX(z: number): number {
  return sampleSuziRiverCenterX(z);
}
export function sampleRiverHalfWidth(z: number): number {
  return sampleSuziRiverHalfWidth(z);
}
export function sampleHunWestRiverCenterZ(x: number): number {
  return sampleHunRiverCenterZ(x);
}
export function sampleHunWestRiverHalfWidth(x: number): number {
  return sampleHunRiverHalfWidth(x);
}
export function getNorthFordCenter(): Vec2 {
  return getConfluenceFordCenter();
}
export function getSouthFordCenter(): Vec2 {
  return getSouthSuziFordCenter();
}

// ============================================================================
// 721x721 (0.5m 精度) 静态预计算高程/法线/坡度 LUT（零逐帧三角函数运算）
// ============================================================================

const LUT_SIZE = 721;
const LUT_MIN = -180;
const LUT_STEP = 0.5;
const LUT_INV_STEP = 2.0;

const heightLut = new Float32Array(LUT_SIZE * LUT_SIZE);
const normalXLut = new Float32Array(LUT_SIZE * LUT_SIZE);
const normalYLut = new Float32Array(LUT_SIZE * LUT_SIZE);
const normalZLut = new Float32Array(LUT_SIZE * LUT_SIZE);
const slopeLut = new Float32Array(LUT_SIZE * LUT_SIZE);
let lutReady = false;
let lutScenario: ScenarioId | null = null;

function fordPlateau(x: number, z: number, cx: number, cz: number, radius: number): number {
  const d = Math.hypot(x - cx, z - cz);
  return 1 - smoothStep(radius * 0.96, radius * 1.48, d);
}

function computeFordBlend(x: number, z: number): number {
  const c1 = getConfluenceFordCenter();
  const f1 = fordPlateau(x, z, c1.x, c1.z, WORLD.suziConfluenceFord.radius);
  const c2 = getSouthSuziFordCenter();
  const f2 = fordPlateau(x, z, c2.x, c2.z, WORLD.suziSouthFord.radius);
  const c3 = getHunNorthFordCenter();
  const f3 = fordPlateau(x, z, c3.x, c3.z, WORLD.hunNorthFord.radius);
  return clamp01(Math.max(f1, f2, f3));
}

function sampleTerrainHeightProcedural(x: number, z: number): number {
  // 板块 1：西南 · 萨尔浒山高地大营 (-34, 102)
  const dxCamp = x - WORLD.campCenter.x;
  const dzCamp = z - WORLD.campCenter.z;
  const dCampSq = dxCamp * dxCamp + dzCamp * dzCamp;
  const sarhuMtnPlateau = 13.8 * Math.exp(-dCampSq / (2 * 40 * 40));
  const sarhuMtnFlat = Math.exp(-dCampSq / (2 * 23 * 23));
  const sarhuSouthRidge = gaussianHill(x, z, -82, 146, 54, 34, 27);

  // 板块 2：正西 · 抚顺关来路与河西滞留重车岸滩
  const fushunWestBench = gaussianHill(x, z, -124, 24, 48, 42, 6.2);

  // 板块 3：正东两河夹角半岛 · 杜松千人先锋列阵开阔台地 (44, -4)
  // 加宽加平台地，使先行军能横排展开（不放大整张 360 世界）
  const dxVan = x - WORLD.vanguardCenter.x;
  const dzVan = z - WORLD.vanguardCenter.z;
  const dVanSq = dxVan * dxVan + dzVan * dzVan;
  const vanguardTerrace = 4.4 * Math.exp(-dVanSq / (2 * 68 * 56));
  const vanguardFlat = Math.exp(-dVanSq / (2 * 52 * 44));

  // 板块 4：正东夹角半岛东北 · 界藩山吉林崖险要高地 (108, -28) 与可仰攻西南缓坡脊
  const jilinCliffMain = gaussianHill(
    x,
    z,
    WORLD.jilinCliffCenter.x,
    WORLD.jilinCliffCenter.z,
    38,
    34,
    25.5,
  );
  // 突击脊略东移、略降，给台地与后金前哨之间留出开局空地
  const jilinAssaultSpur = gaussianHill(x, z, 92, -22, 22, 18, 8.0);
  const jilinRearRidge = gaussianHill(x, z, 150, -56, 36, 38, 32);

  // 外围辽东群山环抱（浑河北山 / 西北 / 东南赫图阿拉方向）
  const ridgeNW = gaussianHill(x, z, -138, -118, 52, 44, 33);
  const ridgeN = gaussianHill(x, z, -36, -128, 50, 38, 30);
  const ridgeNE = gaussianHill(x, z, 64, -138, 44, 36, 29);
  const eastSouthRidge = gaussianHill(x, z, 144, 86, 42, 46, 29);
  const southEastPass = gaussianHill(x, z, 114, 144, 44, 36, 28);

  const mountainMass =
    sarhuSouthRidge +
    jilinCliffMain +
    jilinAssaultSpur +
    jilinRearRidge +
    ridgeNW +
    ridgeN +
    ridgeNE +
    eastSouthRidge +
    southEastPass;

  const ridgeGain = clamp01((mountainMass - 4) / 16);
  const ridgeDetail = ridgedFbm(x * 0.025 + 1.4, z * 0.025 - 2.3) * (2.2 + mountainMass * 0.21);

  // 正东援军与北口通道下切
  const dEastPassSq =
    (x - WORLD.eastReinforcePass.x) * (x - WORLD.eastReinforcePass.x) * 0.45 +
    (z - WORLD.eastReinforcePass.z) * (z - WORLD.eastReinforcePass.z);
  const eastPassClear = Math.exp(-dEastPassSq / (2 * 24 * 24));

  const macroUndul =
    fbm(x * 0.019 + 4.2, z * 0.019 - 3.1) *
    2.6 *
    (1 - 0.72 * vanguardFlat) *
    (1 - 0.68 * sarhuMtnFlat);
  const microDetail = fbm(x * 0.085 - 2.8, z * 0.085 + 5.7) * 0.42 * (1 - 0.75 * vanguardFlat);

  let landY =
    2.5 +
    sarhuMtnPlateau +
    fushunWestBench +
    vanguardTerrace +
    mountainMass * (1 - 0.45 * eastPassClear) +
    ridgeDetail * ridgeGain +
    macroUndul +
    microDetail;

  // 萨尔浒山西南大营顶部平台 (~14.2m)
  landY = lerp(landY, 14.2, sarhuMtnFlat * 0.76);
  // 杜松先锋半岛列阵台地 (~6.6m)，加宽加平以便横排展开
  landY = lerp(landY, 6.6, vanguardFlat * 0.72);

  const fordFactor = computeFordBlend(x, z);

  // 1. 浑河（东北—西南主干）下切
  const hunSigned = sampleHunSignedDist(x, z);
  const hunBankPad = 16.0;
  if (hunSigned < hunBankPad) {
    const deepBedY = WORLD.waterLevel - 3.2;
    const fordBedY = WORLD.waterLevel - 0.24 + smoothNoise(x * 0.55 + 3.1, z * 0.55 - 1.7) * 0.26;
    const targetBedY = lerp(deepBedY, fordBedY, fordFactor);
    const bankEdgeY = lerp(WORLD.waterLevel - 0.35, WORLD.waterLevel + 0.34, fordFactor);

    if (hunSigned <= 0) {
      const chT = smoothStep(-4.0, 0, hunSigned);
      landY = Math.min(landY, lerp(targetBedY, bankEdgeY, chT));
    } else {
      const linT = clamp01(hunSigned / hunBankPad);
      const slopeT = lerp(linT, smoothStep(0, 1, linT), 0.45);
      landY = lerp(bankEdgeY, landY, slopeT);
    }
  }

  // 2. 苏子河（东南—西北支流）下切
  const suziSigned = sampleSuziSignedDist(x, z);
  const suziBankPad = 16.0;
  if (suziSigned < suziBankPad) {
    const deepBedY = WORLD.waterLevel - 3.0;
    const fordBedY = WORLD.waterLevel - 0.24 + smoothNoise(x * 0.52 - 1.4, z * 0.52 + 2.6) * 0.26;
    const targetBedY = lerp(deepBedY, fordBedY, fordFactor);
    const bankEdgeY = lerp(WORLD.waterLevel - 0.32, WORLD.waterLevel + 0.34, fordFactor);

    if (suziSigned <= 0) {
      const chT = smoothStep(-3.8, 0, suziSigned);
      landY = Math.min(landY, lerp(targetBedY, bankEdgeY, chT));
    } else {
      const linT = clamp01(suziSigned / suziBankPad);
      const slopeT = lerp(linT, smoothStep(0, 1, linT), 0.45);
      landY = lerp(bankEdgeY, landY, slopeT);
    }
  }

  // 浅滩 → 台地进军道局部整平（避开河道，不填河）
  const approachBlend = vanguardApproachBlend(x, z);
  if (approachBlend > 0.02 && sampleRiverSignedDist(x, z) > 2.0) {
    landY = lerp(landY, 6.15, approachBlend * 0.8);
  }

  return landY;
}

function sampleTerrainHeightProceduralTraining(x: number, z: number): number {
  const baseFlat = 4.0;
  const westPlatform = gaussianHill(
    x,
    z,
    TRAINING_WORLD.mingBaseCenter.x,
    TRAINING_WORLD.mingBaseCenter.z,
    18,
    22,
    1.15,
  );
  const eastCampPlateau = gaussianHill(
    x,
    z,
    TRAINING_WORLD.enemyCampCenter.x,
    TRAINING_WORLD.enemyCampCenter.z,
    32,
    32,
    1.45,
  );

  const ringX = smoothStep(92, 130, Math.abs(x));
  const ringZ = smoothStep(72, 112, Math.abs(z));
  const outerRing = clamp01(Math.max(ringX, ringZ));

  const macroGround = fbm(x * 0.022 + 2.1, z * 0.022 - 1.4) * (0.18 + outerRing * 2.2);
  const rimHills =
    outerRing * (15.5 + ridgedFbm(x * 0.026 - 1.2, z * 0.026 + 3.1) * 9.5);

  return baseFlat + westPlatform + eastCampPlateau + macroGround + rimHills;
}

function ensureTerrainLut(): void {
  if (lutReady && lutScenario === activeScenario) return;
  const sampler =
    activeScenario === 'training'
      ? sampleTerrainHeightProceduralTraining
      : sampleTerrainHeightProcedural;
  for (let iz = 0; iz < LUT_SIZE; iz++) {
    const z = LUT_MIN + iz * LUT_STEP;
    const rowOffset = iz * LUT_SIZE;
    for (let ix = 0; ix < LUT_SIZE; ix++) {
      const x = LUT_MIN + ix * LUT_STEP;
      heightLut[rowOffset + ix] = sampler(x, z);
    }
  }
  for (let iz = 0; iz < LUT_SIZE; iz++) {
    const izD = iz > 0 ? iz - 1 : 0;
    const izU = iz < LUT_SIZE - 1 ? iz + 1 : LUT_SIZE - 1;
    const row = iz * LUT_SIZE;
    const rowD = izD * LUT_SIZE;
    const rowU = izU * LUT_SIZE;
    for (let ix = 0; ix < LUT_SIZE; ix++) {
      const ixL = ix > 0 ? ix - 1 : 0;
      const ixR = ix < LUT_SIZE - 1 ? ix + 1 : LUT_SIZE - 1;
      const hL = heightLut[row + ixL];
      const hR = heightLut[row + ixR];
      const hD = heightLut[rowD + ix];
      const hU = heightLut[rowU + ix];
      const nx = hL - hR;
      const ny = 2.0 * LUT_STEP;
      const nz = hD - hU;
      const len = Math.hypot(nx, ny, nz) || 1;
      normalXLut[row + ix] = nx / len;
      normalYLut[row + ix] = ny / len;
      normalZLut[row + ix] = nz / len;

      const gx = (hR - hL) * (0.5 * LUT_INV_STEP);
      const gz = (hU - hD) * (0.5 * LUT_INV_STEP);
      slopeLut[row + ix] = Math.hypot(gx, gz);
    }
  }
  lutReady = true;
  lutScenario = activeScenario;
}

/** O(1) 双线性 LUT 高程采样 */
export function sampleTerrainHeight(x: number, z: number): number {
  if (!lutReady || lutScenario !== activeScenario) ensureTerrainLut();
  if (Number.isNaN(x) || Number.isNaN(z)) return 0;

  let fx = (x - LUT_MIN) * LUT_INV_STEP;
  let fz = (z - LUT_MIN) * LUT_INV_STEP;
  let ix = fx | 0;
  let iz = fz | 0;

  if (fx < 0) {
    ix = 0;
    fx = 0;
  } else if (ix >= LUT_SIZE - 1) {
    ix = LUT_SIZE - 2;
    fx = 1;
  } else {
    fx -= ix;
  }

  if (fz < 0) {
    iz = 0;
    fz = 0;
  } else if (iz >= LUT_SIZE - 1) {
    iz = LUT_SIZE - 2;
    fz = 1;
  } else {
    fz -= iz;
  }

  const idx00 = iz * LUT_SIZE + ix;
  const idx10 = idx00 + LUT_SIZE;
  const h0 = heightLut[idx00] + (heightLut[idx00 + 1] - heightLut[idx00]) * fx;
  const h1 = heightLut[idx10] + (heightLut[idx10 + 1] - heightLut[idx10]) * fx;
  return h0 + (h1 - h0) * fz;
}

export function sampleTerrainNormalInto(
  x: number,
  z: number,
  out: { x: number; y: number; z: number },
): void {
  if (!lutReady || lutScenario !== activeScenario) ensureTerrainLut();
  const ix = clampRange(Math.round((x - LUT_MIN) * LUT_INV_STEP), 0, LUT_SIZE - 1);
  const iz = clampRange(Math.round((z - LUT_MIN) * LUT_INV_STEP), 0, LUT_SIZE - 1);
  const idx = iz * LUT_SIZE + ix;
  out.x = normalXLut[idx];
  out.y = normalYLut[idx];
  out.z = normalZLut[idx];
}

export function sampleTerrainNormal(x: number, z: number): { x: number; y: number; z: number } {
  const out = { x: 0, y: 1, z: 0 };
  sampleTerrainNormalInto(x, z, out);
  return out;
}

export function sampleTerrainSlope(x: number, z: number): number {
  if (!lutReady || lutScenario !== activeScenario) ensureTerrainLut();
  const ix = clampRange(Math.round((x - LUT_MIN) * LUT_INV_STEP), 0, LUT_SIZE - 1);
  const iz = clampRange(Math.round((z - LUT_MIN) * LUT_INV_STEP), 0, LUT_SIZE - 1);
  return slopeLut[iz * LUT_SIZE + ix];
}

/**
 * 初春残雪与融雪泥地分布【审美复原变体·玩法改编】
 */
export function sampleSnowMask(x: number, z: number): number {
  if (activeScenario === 'training') {
    if (Math.abs(x) <= 84 && Math.abs(z) <= 62) return 0;
    const y = sampleTerrainHeight(x, z);
    if (y <= 6.2) return 0;
    const drift = smoothNoise(x * 0.05 + 3.1, z * 0.05 - 2.4);
    return clamp01(((y - 6.2) / 11.0) * (0.45 + drift * 0.42));
  }

  const y = sampleTerrainHeight(x, z);
  const slope = sampleTerrainSlope(x, z);
  const riverDist = sampleRiverSignedDist(x, z);

  if (riverDist < 2.2) return 0;

  const rockExpose = smoothStep(0.42, 0.76, slope);
  const elevFactor = smoothStep(WORLD.waterLevel + 1.2, 9.5, y);
  const driftNoise = smoothNoise(x * 0.045 + 7.3, z * 0.045 - 4.1);
  let snow =
    clamp01(0.45 + elevFactor * 0.42 + (driftNoise - 0.5) * 0.25) * (1 - rockExpose * 0.85);

  const dCamp = Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z);
  if (dCamp < WORLD.campRadius * 1.15) {
    const campMud = (1 - smoothStep(10, WORLD.campRadius * 0.92, dCamp)) * 0.76;
    snow *= 1 - campMud;
  }

  const dVan = Math.hypot(x - WORLD.vanguardCenter.x, z - WORLD.vanguardCenter.z);
  if (dVan < 64) {
    const vanMud = (1 - smoothStep(16, 58, dVan)) * 0.58;
    snow *= 1 - vanMud;
  }
  if (isOnVanguardApproach(x, z)) {
    snow *= 0.42;
  }

  if (distToPath(x, z, WORLD.fushunNorthRoad) < 8 || distToPath(x, z, WORLD.fushunSouthRoad) < 8) {
    snow *= 0.28;
  }

  return clamp01(snow);
}

export const sampleSnowWeight = sampleSnowMask;

// ============================================================================
// 战区语义区域判定
// ============================================================================

export function isInForestZone(x: number, z: number): boolean {
  if (activeScenario === 'training') {
    if (isInCampZone(x, z)) return false;
    const dWestBase = Math.hypot(
      x - TRAINING_WORLD.mingBaseCenter.x,
      z - TRAINING_WORLD.mingBaseCenter.z,
    );
    if (dWestBase < 24) return false;
    if (distToPath(x, z, TRAINING_WORLD.drillRoad) < 12) return false;
    const outer = Math.abs(x) > 86 || Math.abs(z) > 62;
    if (!outer) return false;
    return fbm(x * 0.032 + 1.9, z * 0.032 - 2.4) > -0.15;
  }

  if (sampleRiverSignedDist(x, z) < 7.0) return false;

  const dCamp = Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z);
  if (dCamp < WORLD.campRadius + 10) return false;

  const dVan = Math.hypot(x - WORLD.vanguardCenter.x, z - WORLD.vanguardCenter.z);
  if (dVan < 56) return false;
  if (isOnVanguardApproach(x, z)) return false;

  const dWagon = Math.hypot(x - WORLD.strandedWagonsCenter.x, z - WORLD.strandedWagonsCenter.z);
  if (dWagon < 22) return false;

  if (distToPath(x, z, WORLD.fushunNorthRoad) < 10 || distToPath(x, z, WORLD.fushunSouthRoad) < 10) {
    return false;
  }

  const n = fbm(x * 0.032 + 1.9, z * 0.032 - 2.4);
  const outerRing = Math.abs(x) > 102 || Math.abs(z) > 106;
  const jilinSlopeWoods = x > 80 && z > -92 && z < 48 && n > -0.1;
  const southBankWoods = x < 24 && z > 52 && dCamp > WORLD.campRadius + 10 && n > -0.06;

  return (outerRing && n > -0.2) || jilinSlopeWoods || southBankWoods;
}

export function isInCampZone(x: number, z: number): boolean {
  const c = getActiveCampCenter();
  const r = getActiveCampRadius();
  const dx = x - c.x;
  const dz = z - c.z;
  return dx * dx + dz * dz <= r * r;
}

export function isInWagonCover(x: number, z: number): boolean {
  if (activeScenario !== 'sarhu') return false;
  const dx = x - WORLD.strandedWagonsCenter.x;
  const dz = z - WORLD.strandedWagonsCenter.z;
  return dx * dx + dz * dz <= 18.0 * 18.0;
}

export function isOnWithdrawalPath(x: number, z: number): boolean {
  if (activeScenario === 'training') return false;
  return distToPath(x, z, WORLD.withdrawalWaypoints) <= 10.5;
}

export function pushOutOfRiver(x: number, z: number, margin = 3.2): Vec2 {
  const hunS = sampleHunSignedDist(x, z);
  const suziS = sampleSuziSignedDist(x, z);
  if (hunS <= suziS) {
    const hunZ = sampleHunRiverCenterZ(x);
    const halfW = sampleHunRiverHalfWidth(x) + margin;
    const slopeCos = x > -4 ? 0.796 : 1.0;
    const sign = z < hunZ ? -1 : 1;
    return { x, z: hunZ + sign * (halfW / slopeCos) };
  }
  const suziX = sampleSuziRiverCenterX(z);
  const halfW = sampleSuziRiverHalfWidth(z) + margin;
  const sign = x < suziX ? -1 : 1;
  return { x: suziX + sign * (halfW / 0.804), z };
}

export function clampToPlayableTerrain(x: number, z: number, margin = 12): Vec2 {
  if (activeScenario === 'training') {
    const hx = Math.max(24, TRAINING_WORLD.playableHalfX - Math.min(margin, 8));
    const hz = Math.max(24, TRAINING_WORLD.playableHalfZ - Math.min(margin, 8));
    return {
      x: clampRange(x, -hx, hx),
      z: clampRange(z, -hz, hz),
    };
  }
  const half = WORLD.half - margin;
  let cx = clampRange(x, -half, half);
  let cz = clampRange(z, -half, half);

  if (isDeepWater(cx, cz)) {
    const pushed = pushOutOfRiver(cx, cz, 3.2);
    cx = clampRange(pushed.x, -half, half);
    cz = clampRange(pushed.z, -half, half);
  }
  return { x: cx, z: cz };
}
