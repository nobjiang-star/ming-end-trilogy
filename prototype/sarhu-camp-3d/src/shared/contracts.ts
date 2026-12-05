/**
 * 1619 萨尔浒之战（西路杜松军）· 960x960 浑河—苏子河真实 Y 形交汇版共享契约（阶段 1）
 * 严格依据《第一关战术图：西路杜松军作战与爆发点》及《第一关大地图纵深与 30 分钟节奏重做方案》：
 *  - 浑河主干自东北（+X,-Z）流向正西/西南（-X），苏子河自东南（+X,+Z）流向西北汇入浑河；
 *  - 第一关 sarhu 使用 512×512 同源烘焙高度图与步/骑双通行掩码（src/shared/sarhuTerrain.ts）；
 *  - 训练场 training 维持原小图（TRAINING_WORLD）与原程序化地形，不随第一关放大；
 *  - 严格区分【史实】/【推论】/【合理复原】/【玩法改编】；
 *  - 辽东边军使用「车营、步营、骑营」，严禁京师三大营、乌真超哈、清中后期发式与重装马铠，且不设重型西洋火炮。
 */
import { TRAINING_ASSEMBLY, type TrainingPosture } from './trainingRoster';
import {
  CAVALRY_MAX_SLOPE_DEG,
  CLIFF_ROCK_SLOPE,
  CLIFF_ROCK_SLOPE_DEG,
  COMBAT_MAIN_SLOPE,
  COMBAT_MAIN_SLOPE_DEG,
  INFANTRY_MAX_SLOPE_DEG,
  MAX_CAVALRY_SLOPE,
  MAX_INFANTRY_SLOPE,
  PASS_MASK,
  SARHU_CORRIDOR_SEGMENTS,
  SARHU_OPENING_CONFIG,
  SARHU_TERRAIN_GRID_SIZE,
  SARHU_WORLD_CONFIG,
  getMaxTraversableSlope,
  getSarhuBakedTerrain,
  isMidSlopeForUnit,
  sarhuHunRiverCenterZ,
  sarhuHunRiverHalfWidth,
  sarhuHunSignedDist,
  sarhuIsDeepWater,
  sarhuIsInFord,
  sarhuOpeningLateral960,
  sarhuOpeningPoint960,
  sarhuOpeningT960,
  sarhuRiverSignedDist,
  sarhuSuziRiverCenterX,
  sarhuSuziRiverHalfWidth,
  sarhuSuziSignedDist,
  type SarhuCorridorSegment,
  type SarhuCorridorSegmentId,
} from './sarhuTerrain';

export {
  CAVALRY_MAX_SLOPE_DEG,
  CLIFF_ROCK_SLOPE,
  CLIFF_ROCK_SLOPE_DEG,
  COMBAT_MAIN_SLOPE,
  COMBAT_MAIN_SLOPE_DEG,
  INFANTRY_MAX_SLOPE_DEG,
  MAX_CAVALRY_SLOPE,
  MAX_INFANTRY_SLOPE,
  PASS_MASK,
  SARHU_CORRIDOR_SEGMENTS,
  SARHU_TERRAIN_GRID_SIZE,
  getMaxTraversableSlope,
  getSarhuBakedTerrain,
  isMidSlopeForUnit,
  type SarhuCorridorSegment,
  type SarhuCorridorSegmentId,
};

export type Faction = 'ming' | 'laterjin';

/** 战场剧本模式：萨尔浒第一关 / 独立演武训练场 */
export type ScenarioId = 'sarhu' | 'training';

/** 演武训练场分幕实战教学编号 */
export type TrainingDrillId =
  | 'basics'
  | 'drill_shield_spear'
  | 'drill_fire_archer'
  | 'drill_cavalry'
  | 'drill_wagon_artillery'
  | 'final_assault';

/** 十类实战步骑炮兵种（车营火炮目前仅投放于演武训练场；辽东轻骑投放于第一关先锋翼） */
export type UnitType =
  | 'ming_spearman'
  | 'ming_shield_guard'
  | 'ming_matchlock'
  | 'ming_archer'
  | 'ming_cavalry'
  | 'ming_liaodong_cavalry'
  | 'ming_wagon_artillery'
  | 'laterjin_archer'
  | 'laterjin_heavy_melee'
  | 'laterjin_cavalry';

export function isCavalryUnit(unitType: UnitType): boolean {
  return (
    unitType === 'ming_cavalry' ||
    unitType === 'ming_liaodong_cavalry' ||
    unitType === 'laterjin_cavalry'
  );
}

export function isArtilleryUnit(unitType: UnitType): boolean {
  return unitType === 'ming_wagon_artillery';
}

export function isMingUnit(unitType: UnitType): boolean {
  return (
    unitType === 'ming_spearman' ||
    unitType === 'ming_shield_guard' ||
    unitType === 'ming_matchlock' ||
    unitType === 'ming_archer' ||
    unitType === 'ming_cavalry' ||
    unitType === 'ming_liaodong_cavalry' ||
    unitType === 'ming_wagon_artillery'
  );
}

/** 营级射界状态（4Hz 评估）【游戏改编】 */
export type SquadLosState = 'CLEAR' | 'PARTIAL' | 'OBSTRUCTED';

/** 营级前排掩护状态（4Hz 评估）【游戏改编】 */
export type SquadScreenState = 'SCREENED' | 'EXPOSED';

/** 远程发射模式（鸟铳支持 RANK_FIRE/SALVO_FIRE 切换，步弓只读 ARC_FIRE）【游戏改编】 */
export type RangedFireMode = 'RANK_FIRE' | 'SALVO_FIRE' | 'ARC_FIRE' | 'NONE';

/** 网页版自适应性能档位 */
export type PerformanceTier = 'smooth' | 'standard' | 'ultra' | 'grand7000';

/** 士气与秩序状态 */
export type OrderState = 'STEADY' | 'SHAKEN' | 'WAVERING' | 'ROUTED';

/** 编队级战术指令（ADR-023 解除 S 键冲突，补全 ATTACK 集火、CHARGE 冲锋与 GARRISON 登墙守垒） */
export type SquadCommand =
  | 'HOLD_FORMATION'
  | 'MOVE'
  | 'ATTACK'
  | 'CHARGE'
  | 'STOP'
  | 'WITHDRAW'
  | 'GARRISON';

/** 主动阵法样式：常规横阵 / 密盾拒骑阵 / 疏散抗箭阵 / 步兵四面圆阵·骑兵锋矢冲阵 */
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
  /** 是否立于营墙马道/敌台之上 */
  onWall?: boolean;
  /** 当前脚下营墙高程偏移（m） */
  wallElevation?: number;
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
  ON_RAMPART: 1 << 10,
  FORT_COVER: 1 << 11,
  GATE_SYNERGY: 1 << 12,
  FORD_VULNERABLE: 1 << 13,
  FOREST_COVER: 1 << 14,
  LOS_OBSTRUCTED: 1 << 15,
  EXPOSED_ALERT: 1 << 16,
  SCREENED_COVER: 1 << 17,
} as const;

export const TACTICAL_FLAGS = TACTICAL_FLAG;

export interface SquadSnapshot {
  trainingPosture?: TrainingPosture;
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
  volleyReady: number; // 0..1 鸟铳装填/步弓齐发就绪进度
  losState: SquadLosState; // 营级射界状态（CLEAR / PARTIAL / OBSTRUCTED）
  screenState: SquadScreenState; // 营级前排掩护状态（SCREENED / EXPOSED）
  fireMode: RangedFireMode; // 远程发射模式（RANK_FIRE / SALVO_FIRE / ARC_FIRE / NONE）
  isVanguardPlayer: boolean;
  /** 战役先遣混编队 ID；同队盾/枪/铳子队共享，点选任一分队即选整队 */
  companyId?: string | null;
  /** 演武当前课目是否可点选该队；战役恒为 true */
  isDrillSelectable?: boolean;
  /** 外围非受控散兵/溃兵/友军哨营 */
  isAmbient?: boolean;
  /** 当前驻防或登墙的营垒 ID */
  garrisonFortId?: string | null;
  /** 明军进入 WAVERING 后的操作提示窗倒计时（秒，P0 初版待测） */
  waveringHintTimer?: number;
}

/** 战役 HUD/热键：把同 companyId 的盾/枪/铳子队合成一张队卡。 */
export function aggregateVanguardCompanies(squads: readonly SquadSnapshot[]): SquadSnapshot[] {
  const groups = new Map<string, SquadSnapshot[]>();
  const order: string[] = [];
  const leftovers: SquadSnapshot[] = [];
  for (const sq of squads) {
    if (!sq.companyId) {
      leftovers.push(sq);
      continue;
    }
    if (!groups.has(sq.companyId)) {
      groups.set(sq.companyId, []);
      order.push(sq.companyId);
    }
    groups.get(sq.companyId)!.push(sq);
  }
  const cards: SquadSnapshot[] = order.map((companyId) => {
    const members = groups.get(companyId)!;
    const primary =
      members.find((m) => m.unitType === 'ming_shield_guard') ??
      members.find((m) => m.unitType === 'ming_spearman') ??
      members[0];
    const aliveMembers = members.filter((m) => m.aliveCount > 0 && !m.evacuated);
    const selected =
      aliveMembers.length > 0
        ? aliveMembers.every((m) => m.selected)
        : members.every((m) => m.selected);
    let cx = 0;
    let cz = 0;
    let weight = 0;
    for (const m of members) {
      if (m.aliveCount <= 0) continue;
      cx += m.centerX * m.aliveCount;
      cz += m.centerZ * m.aliveCount;
      weight += m.aliveCount;
    }
    if (weight <= 0) {
      cx = primary.centerX;
      cz = primary.centerZ;
    } else {
      cx /= weight;
      cz /= weight;
    }
    return {
      ...primary,
      id: companyId,
      name: primary.name,
      unitType: 'ming_shield_guard',
      aliveCount: members.reduce((n, m) => n + m.aliveCount, 0),
      initialCount: members.reduce((n, m) => n + m.initialCount, 0),
      selected,
      companyId,
      centerX: cx,
      centerZ: cz,
      inFord: members.some((m) => m.inFord),
      evacuated: members.every((m) => m.evacuated),
      orderState: members.some((m) => m.aliveCount > 0 && !m.evacuated && m.orderState === 'ROUTED')
        ? 'ROUTED'
        : members.some((m) => m.aliveCount > 0 && !m.evacuated && m.orderState === 'WAVERING')
          ? 'WAVERING'
          : primary.orderState,
      waveringHintTimer: Math.max(0, ...members.map((m) => m.waveringHintTimer ?? 0)),
    };
  });
  return cards.length > 0 ? [...cards, ...leftovers] : [...leftovers];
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

export type CapturePointOwner = 'neutral' | 'ming' | 'laterjin';

export interface CapturePointState {
  id: string;
  fortId: string;
  name: string;
  shortLabel: string;
  x: number;
  z: number;
  radius: number;
  owner: CapturePointOwner;
  /** 0..1 明军控制进度 */
  progress: number;
  contested: boolean;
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
    | 'cannon_fire'
    | 'cannon_impact'
    | 'melee_clash'
    | 'cavalry_charge'
    | 'soldier_down'
    | 'order_changed'
    | 'command_issued'
    | 'rally_drum'
    | 'squad_evacuated'
    | 'report_added'
    | 'story_cutscene';
  x: number;
  y: number;
  z: number;
  targetX?: number;
  targetY?: number;
  targetZ?: number;
  faction?: Faction;
  command?: SquadCommand;
  targetFortId?: string;
  orderState?: OrderState;
  count?: number;
  squadId?: string;
  unitType?: UnitType;
  weaponState?: 0 | 1;
  blocked?: boolean;
  heavyHit?: boolean;
  facing?: number;
  /** 步弓高抛曲射弧高（m，供 vfx.ts 复用箭池渲染高抛弧线，+0 DC） */
  arcHeight?: number;
  /** 远程发射模式（供 vfx.ts 区分分层轮放错峰硝烟、齐射烟墙或炮弹/霰弹） */
  fireMode?: RangedFireMode;
  /** 分层轮放当前开火班次索引（0=前排 / 1=中排 / 2=后排） */
  rankIndex?: number;
  /** 炮弹落点溅射半径（m） */
  splashRadius?: number;
  /** 第一关过场动画 ID（ADR-054） */
  cutsceneId?: import('./level1Campaign').Level1CutsceneId;
}

export interface SimulationState {
  scenario: ScenarioId;
  fieldGuideIndex?: number; // Current marked objective, omitted after completion.
  trainingCampCapture: number; // 0..1 训练场东侧会操集结进度
  trainingDrillId?: TrainingDrillId | null;
  trainingDrillCleared?: boolean;
  trainingDrillFailed?: boolean;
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
  /** S2 长期零交战/残敌滞留浅滩提醒文案（无僵持时为 null） */
  stalemateWarning?: string | null;
  squads: SquadSnapshot[];
  soldiers: SoldierSnapshot[];
  fortifications?: FortificationRuntimeState[];
  capturePoints?: CapturePointState[];
  campaignAct?: number;
  /** 第一关千总「擂鼓稳阵」全局冷却剩余秒数（仅 sarhu 有效，training 恒 0） */
  rallyDrumCd?: number;
  reports: DispatchReport[];
  events: BattleEvent[];
}

export type WorldSnapshot = SimulationState;

/**
 * 1619 年三月初一西路杜松军真实两河半岛地理常量（960m×960m 阶段 1 统一配置）
 * -X 为西（抚顺关来向），+X 为东（东半岛/吉林崖方向），-Z 为北（浑河北麓），+Z 为南（萨尔浒山/苏子河上源）
 */
export const WORLD = SARHU_WORLD_CONFIG;

/**
 * 【玩法改编】第一关 960m 开局进军轴：苏子河交汇浅滩 → 东半岛中段溪谷方向。
 * 只服务先行军 + 后继纵深的开局可读性，不是 1619 年站位复原。
 */
export const SARHU_OPENING = SARHU_OPENING_CONFIG;

export function sarhuOpeningPoint(t: number, lateral = 0): Vec2 {
  return sarhuOpeningPoint960(t, lateral);
}

export function sarhuOpeningT(x: number, z: number): number {
  return sarhuOpeningT960(x, z);
}

export function sarhuOpeningLateral(x: number, z: number): number {
  return sarhuOpeningLateral960(x, z);
}

export function isOnVanguardApproach(x: number, z: number): boolean {
  if (activeScenario === 'training') return false;
  const t = sarhuOpeningT(x, z);
  if (t < 18 || t > 188) return false;
  return Math.abs(sarhuOpeningLateral(x, z)) <= SARHU_OPENING.approachHalfWidth + 14;
}

/**
 * 独立新手训练场「辽东演武校场 · 千总会操」（与萨尔浒大战场完全隔离）
 */
export const TRAINING_WORLD = {
  playableHalfX: 100,
  playableHalfZ: 78,
  minimapHalf: 100,
  mingBaseCenter: { x: -85, z: 0 },
  mingSpawnCenter: { x: -38, z: 0 },
  enemyCampCenter: TRAINING_ASSEMBLY,
  enemyCampRadius: 28,
  captureRadius: 24,
  enemyCampPalisadeArcs: [] as readonly { startAngle: number; endAngle: number; radius: number }[],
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
// 浑河（东北—西南主干）× 苏子河（东南—西北支流）真实 Y 形两河交汇水系（960m 同源）
// ============================================================================

export function sampleHunRiverCenterZ(x: number): number {
  return sarhuHunRiverCenterZ(x);
}

export function sampleHunRiverHalfWidth(x: number): number {
  return sarhuHunRiverHalfWidth(x);
}

export function sampleHunSignedDist(x: number, z: number): number {
  return sarhuHunSignedDist(x, z);
}

export function sampleSuziRiverCenterX(z: number): number {
  return sarhuSuziRiverCenterX(z);
}

export function sampleSuziRiverHalfWidth(z: number): number {
  return sarhuSuziRiverHalfWidth(z);
}

export function sampleSuziSignedDist(x: number, z: number): number {
  return sarhuSuziSignedDist(x, z);
}

export function sampleRiverSignedDist(x: number, z: number): number {
  if (activeScenario === 'training') return 999;
  return sarhuRiverSignedDist(x, z);
}

export function getMapRegion(x: number, z: number): MapRegion {
  if (activeScenario === 'training') return 'east_peninsula';
  if (z < sampleHunRiverCenterZ(x)) return 'north_hun';
  if (x < sampleSuziRiverCenterX(z)) return 'sw_camp';
  return 'east_peninsula';
}

export function getConfluenceFordCenter(): Vec2 {
  return {
    x: WORLD.suziConfluenceFord.x,
    z: WORLD.suziConfluenceFord.z,
  };
}

export function getSouthSuziFordCenter(): Vec2 {
  return {
    x: WORLD.suziSouthFord.x,
    z: WORLD.suziSouthFord.z,
  };
}

export function getHunNorthFordCenter(): Vec2 {
  return {
    x: WORLD.hunNorthFord.x,
    z: WORLD.hunNorthFord.z,
  };
}

export function isInRiverFord(x: number, z: number): boolean {
  if (activeScenario === 'training') return false;
  return sarhuIsInFord(x, z);
}

/** 三处浅滩 radius+16m 及开局涉渡带：残冰视觉应归零，不改变涉渡判定。 */
export function isCampaignResidualIceSuppressed(x: number, z: number): boolean {
  if (activeScenario === 'training') return false;
  const fords = [WORLD.suziConfluenceFord, WORLD.suziSouthFord, WORLD.hunNorthFord];
  for (let i = 0; i < fords.length; i++) {
    const f = fords[i];
    if (Math.hypot(x - f.x, z - f.z) <= f.radius + 16) return true;
  }
  const ford = WORLD.suziConfluenceFord;
  const facing = 1.55;
  const fwdX = Math.sin(facing);
  const fwdZ = Math.cos(facing);
  const originX = ford.x - 70 * fwdX;
  const originZ = ford.z - 70 * fwdZ;
  const along = (x - originX) * fwdX + (z - originZ) * fwdZ;
  const lat = (x - originX) * Math.cos(facing) + (z - originZ) * -Math.sin(facing);
  return along >= -8 && along <= 70 + ford.radius && Math.abs(lat) <= 22;
}

export function isDeepWater(x: number, z: number): boolean {
  if (activeScenario === 'training') return false;
  return sarhuIsDeepWater(x, z);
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
// 训练场原小图 721x721 (0.5m 精度) 程序化地形 LUT（严禁放大或改动训练场地形）
// 第一关 sarhu 直接委托给 512x512 烘焙高度图与步/骑双通行掩码（SarhuBakedTerrain）
// ============================================================================

const TRAINING_LUT_SIZE = 721;
const TRAINING_LUT_MIN = -180;
const TRAINING_LUT_STEP = 0.5;
const TRAINING_LUT_INV_STEP = 2.0;

const trainingHeightLut = new Float32Array(TRAINING_LUT_SIZE * TRAINING_LUT_SIZE);
const trainingNormalXLut = new Float32Array(TRAINING_LUT_SIZE * TRAINING_LUT_SIZE);
const trainingNormalYLut = new Float32Array(TRAINING_LUT_SIZE * TRAINING_LUT_SIZE);
const trainingNormalZLut = new Float32Array(TRAINING_LUT_SIZE * TRAINING_LUT_SIZE);
const trainingSlopeLut = new Float32Array(TRAINING_LUT_SIZE * TRAINING_LUT_SIZE);
let trainingLutReady = false;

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

function ensureTrainingTerrainLut(): void {
  if (trainingLutReady) return;
  for (let iz = 0; iz < TRAINING_LUT_SIZE; iz++) {
    const z = TRAINING_LUT_MIN + iz * TRAINING_LUT_STEP;
    const rowOffset = iz * TRAINING_LUT_SIZE;
    for (let ix = 0; ix < TRAINING_LUT_SIZE; ix++) {
      const x = TRAINING_LUT_MIN + ix * TRAINING_LUT_STEP;
      trainingHeightLut[rowOffset + ix] = sampleTerrainHeightProceduralTraining(x, z);
    }
  }
  for (let iz = 0; iz < TRAINING_LUT_SIZE; iz++) {
    const izD = iz > 0 ? iz - 1 : 0;
    const izU = iz < TRAINING_LUT_SIZE - 1 ? iz + 1 : TRAINING_LUT_SIZE - 1;
    const row = iz * TRAINING_LUT_SIZE;
    const rowD = izD * TRAINING_LUT_SIZE;
    const rowU = izU * TRAINING_LUT_SIZE;
    for (let ix = 0; ix < TRAINING_LUT_SIZE; ix++) {
      const ixL = ix > 0 ? ix - 1 : 0;
      const ixR = ix < TRAINING_LUT_SIZE - 1 ? ix + 1 : TRAINING_LUT_SIZE - 1;
      const hL = trainingHeightLut[row + ixL];
      const hR = trainingHeightLut[row + ixR];
      const hD = trainingHeightLut[rowD + ix];
      const hU = trainingHeightLut[rowU + ix];
      const nx = hL - hR;
      const ny = 2.0 * TRAINING_LUT_STEP;
      const nz = hD - hU;
      const len = Math.hypot(nx, ny, nz) || 1;
      trainingNormalXLut[row + ix] = nx / len;
      trainingNormalYLut[row + ix] = ny / len;
      trainingNormalZLut[row + ix] = nz / len;

      const gx = (hR - hL) * (0.5 * TRAINING_LUT_INV_STEP);
      const gz = (hU - hD) * (0.5 * TRAINING_LUT_INV_STEP);
      trainingSlopeLut[row + ix] = Math.hypot(gx, gz);
    }
  }
  trainingLutReady = true;
}

/** O(1) 双线性高程采样：sarhu 走 512×512 同源烘焙高度图；training 走原训练场函数 */
export function sampleTerrainHeight(x: number, z: number): number {
  if (Number.isNaN(x) || Number.isNaN(z)) return 0;
  if (activeScenario === 'sarhu') {
    return getSarhuBakedTerrain().sampleHeight(x, z);
  }
  if (!trainingLutReady) ensureTrainingTerrainLut();

  let fx = (x - TRAINING_LUT_MIN) * TRAINING_LUT_INV_STEP;
  let fz = (z - TRAINING_LUT_MIN) * TRAINING_LUT_INV_STEP;
  let ix = fx | 0;
  let iz = fz | 0;

  if (fx < 0) {
    ix = 0;
    fx = 0;
  } else if (ix >= TRAINING_LUT_SIZE - 1) {
    ix = TRAINING_LUT_SIZE - 2;
    fx = 1;
  } else {
    fx -= ix;
  }

  if (fz < 0) {
    iz = 0;
    fz = 0;
  } else if (iz >= TRAINING_LUT_SIZE - 1) {
    iz = TRAINING_LUT_SIZE - 2;
    fz = 1;
  } else {
    fz -= iz;
  }

  const idx00 = iz * TRAINING_LUT_SIZE + ix;
  const idx10 = idx00 + TRAINING_LUT_SIZE;
  const h0 =
    trainingHeightLut[idx00] + (trainingHeightLut[idx00 + 1] - trainingHeightLut[idx00]) * fx;
  const h1 =
    trainingHeightLut[idx10] + (trainingHeightLut[idx10 + 1] - trainingHeightLut[idx10]) * fx;
  return h0 + (h1 - h0) * fz;
}

export function sampleTerrainNormalInto(
  x: number,
  z: number,
  out: { x: number; y: number; z: number },
): void {
  if (activeScenario === 'sarhu') {
    getSarhuBakedTerrain().sampleNormalInto(x, z, out);
    return;
  }
  if (!trainingLutReady) ensureTrainingTerrainLut();
  const ix = clampRange(Math.round((x - TRAINING_LUT_MIN) * TRAINING_LUT_INV_STEP), 0, TRAINING_LUT_SIZE - 1);
  const iz = clampRange(Math.round((z - TRAINING_LUT_MIN) * TRAINING_LUT_INV_STEP), 0, TRAINING_LUT_SIZE - 1);
  const idx = iz * TRAINING_LUT_SIZE + ix;
  out.x = trainingNormalXLut[idx];
  out.y = trainingNormalYLut[idx];
  out.z = trainingNormalZLut[idx];
}

export function sampleTerrainNormal(x: number, z: number): { x: number; y: number; z: number } {
  const out = { x: 0, y: 1, z: 0 };
  sampleTerrainNormalInto(x, z, out);
  return out;
}

export function sampleTerrainSlope(x: number, z: number): number {
  if (activeScenario === 'sarhu') {
    return getSarhuBakedTerrain().sampleSlope(x, z);
  }
  if (!trainingLutReady) ensureTrainingTerrainLut();
  const ix = clampRange(Math.round((x - TRAINING_LUT_MIN) * TRAINING_LUT_INV_STEP), 0, TRAINING_LUT_SIZE - 1);
  const iz = clampRange(Math.round((z - TRAINING_LUT_MIN) * TRAINING_LUT_INV_STEP), 0, TRAINING_LUT_SIZE - 1);
  return trainingSlopeLut[iz * TRAINING_LUT_SIZE + ix];
}

export function sampleTerrainPassMask(x: number, z: number): number {
  if (activeScenario === 'sarhu') {
    return getSarhuBakedTerrain().samplePassMask(x, z);
  }
  const slope = sampleTerrainSlope(x, z);
  let mask = 0;
  if (slope <= MAX_INFANTRY_SLOPE) {
    mask |= PASS_MASK.INFANTRY;
    if (slope > COMBAT_MAIN_SLOPE) mask |= PASS_MASK.MID_SLOPE_INF;
  }
  if (slope <= MAX_CAVALRY_SLOPE) {
    mask |= PASS_MASK.CAVALRY;
    if (slope > COMBAT_MAIN_SLOPE) mask |= PASS_MASK.MID_SLOPE_CAV;
  }
  if (slope >= CLIFF_ROCK_SLOPE) mask |= PASS_MASK.CLIFF_ROCK;
  return mask;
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

  if (riverDist < 4.0) return 0;
  // ≥32° 崖壁强制露岩，严禁积雪盖白混淆可通行性
  if (slope >= CLIFF_ROCK_SLOPE) return 0;

  const rockExpose = smoothStep(MAX_CAVALRY_SLOPE, CLIFF_ROCK_SLOPE, slope);
  const elevFactor = smoothStep(WORLD.waterLevel + 2.5, 16.0, y);
  const driftNoise = smoothNoise(x * 0.018 + 7.3, z * 0.018 - 4.1);
  let snow =
    clamp01(0.32 + elevFactor * 0.46 + (driftNoise - 0.5) * 0.24) * (1 - rockExpose * 0.92);

  const dCamp = Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z);
  if (dCamp < WORLD.campRadius * 1.25) {
    const campMud = (1 - smoothStep(14, WORLD.campRadius * 1.05, dCamp)) * 0.78;
    snow *= 1 - campMud;
  }

  const dVan = Math.hypot(x - WORLD.vanguardCenter.x, z - WORLD.vanguardCenter.z);
  if (dVan < 95) {
    const vanMud = (1 - smoothStep(26, 88, dVan)) * 0.52;
    snow *= 1 - vanMud;
  }
  if (isOnVanguardApproach(x, z)) {
    snow *= 0.45;
  }

  if (
    distToPath(x, z, WORLD.fushunNorthRoad) < 12 ||
    distToPath(x, z, WORLD.fushunSouthRoad) < 12
  ) {
    snow *= 0.3;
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

  if (sampleRiverSignedDist(x, z) < 14.0) return false;
  if (sampleTerrainSlope(x, z) > MAX_INFANTRY_SLOPE) return false;

  const dCamp = Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z);
  if (dCamp < WORLD.campRadius + 16) return false;

  const dVan = Math.hypot(x - WORLD.vanguardCenter.x, z - WORLD.vanguardCenter.z);
  if (dVan < 88) return false;
  if (isOnVanguardApproach(x, z)) return false;

  const dWagon = Math.hypot(x - WORLD.strandedWagonsCenter.x, z - WORLD.strandedWagonsCenter.z);
  if (dWagon < 32) return false;

  if (
    distToPath(x, z, WORLD.fushunNorthRoad) < 16 ||
    distToPath(x, z, WORLD.fushunSouthRoad) < 16
  ) {
    return false;
  }

  const n = fbm(x * 0.015 + 1.9, z * 0.015 - 2.4);
  const outerRing = Math.abs(x) > 340 || Math.abs(z) > 250;
  const midFlankWoods = x > 130 && x < 340 && Math.abs(z) > 105 && Math.abs(z) < 280 && n > -0.05;
  const southBankWoods = x < -80 && z > 150 && dCamp > WORLD.campRadius + 16 && n > -0.04;

  return (outerRing && n > -0.15) || midFlankWoods || southBankWoods;
}

export function isInCampZone(x: number, z: number): boolean {
  if (activeScenario === 'sarhu') return false;
  const c = getActiveCampCenter();
  const r = getActiveCampRadius();
  const dx = x - c.x;
  const dz = z - c.z;
  return dx * dx + dz * dz <= r * r;
}

export function isOnWithdrawalPath(x: number, z: number): boolean {
  if (activeScenario === 'training') return false;
  return distToPath(x, z, WORLD.withdrawalWaypoints) <= 16.0;
}

export function pushOutOfRiver(x: number, z: number, margin = 4.5): Vec2 {
  const hunS = sampleHunSignedDist(x, z);
  const suziS = sampleSuziSignedDist(x, z);
  if (hunS <= suziS) {
    const hunZ = sampleHunRiverCenterZ(x);
    const halfW = sampleHunRiverHalfWidth(x) + margin;
    const slopeCos = x > WORLD.confluenceCenter.x ? 0.8944 : 0.9995;
    const sign = z < hunZ ? -1 : 1;
    return { x, z: hunZ + sign * (halfW / slopeCos) };
  }
  const suziX = sampleSuziRiverCenterX(z);
  const halfW = sampleSuziRiverHalfWidth(z) + margin;
  const sign = x < suziX ? -1 : 1;
  return { x: suziX + sign * (halfW / 0.8384), z };
}

export function clampToPlayableTerrain(x: number, z: number, margin = 14): Vec2 {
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
    const pushed = pushOutOfRiver(cx, cz, 4.5);
    cx = clampRange(pushed.x, -half, half);
    cz = clampRange(pushed.z, -half, half);
  }
  return { x: cx, z: cz };
}
