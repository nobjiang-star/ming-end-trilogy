/**
 * 1619 萨尔浒之战（西路杜松军）· 360x360 浑河血战 WebGL2 推广版共享契约（ADR-021 / ADR-022）
 * 严格区分【史实】/【推论】/【合理复原】/【玩法改编】；
 * 辽东边军使用「车营、步营、骑营」，严禁京师三大营/乌真超哈/关宁铁骑/清中后期辫发与马铠。
 */

export type Faction = 'ming' | 'laterjin';

/** 七类实战步骑兵种（ADR-021 邮箱史料考据：明军车/步/骑三营 vs 后金八旗骑射与巴牙喇重甲护军） */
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

/** 网页版自适应性能档位：流畅(1200人) / 标准(2400人) / 极清(2400人+全阴影) */
export type PerformanceTier = 'smooth' | 'standard' | 'ultra';

/** 士气与秩序状态（HUD 以状态标签与三段色条清晰表达） */
export type OrderState = 'STEADY' | 'SHAKEN' | 'WAVERING' | 'ROUTED';

/** 编队级指令 */
export type SquadCommand = 'HOLD_FORMATION' | 'MOVE' | 'STOP' | 'WITHDRAW';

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
  inFord: boolean;
  speedRatio: number;
}

export interface SquadSnapshot {
  id: string;
  name: string;
  faction: Faction;
  unitType: UnitType;
  isCavalry: boolean;
  command: SquadCommand;
  orderState: OrderState;
  morale: number; // 0..100
  cohesion: number; // 0..1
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
  isVanguardPlayer: boolean; // true = 玩家可指挥的北岸千人先锋编队；false = 河中半渡主力或南岸萨尔浒山友军
}

export interface DispatchReport {
  id: string;
  timeSec: number;
  tag: string;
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
}

export interface SimulationState {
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
  battleStage: number; // 2=强渡半渡受袭, 3=吉林崖受阻与六旗扑萨尔浒, 4=狂风黄沙与入夜举火, 5=六旗合围死战
  windSandIntensity: number; // 0..1 阶段四午后狂风起沙
  nightTorchIntensity: number; // 0..1 阶段四/五入夜「明兵举火」
  scaleRatio: number; // 0.5 (流畅 1200人) | 1.0 (标准/极清 2400人)
  squads: SquadSnapshot[];
  soldiers: SoldierSnapshot[];
  reports: DispatchReport[];
  events: BattleEvent[];
}

/**
 * 1619 年三月初一西路杜松军真实地理三大板块空间常量（ADR-021，360x360）
 * -X 为西（抚顺关来向），+X 为东（界藩/赫图阿拉方向），-Z 为北（界藩山吉林崖方向），+Z 为南（萨尔浒山方向）
 */
export const WORLD = {
  size: 360,
  half: 180,
  waterLevel: -3.8,

  // 1. 浑河南岸 · 萨尔浒山大营高地 (-68, 92)
  campCenter: { x: -68, z: 92 },
  campRadius: 30,

  // 2. 河西岸 · 滞留未渡的重型车营与火炮辎重阵地 (-58, -48)
  strandedWagonsCenter: { x: -58, z: -48 },

  // 3. 苏子河北/东岸 · 杜松千人先锋已渡河列阵台地中心 (48, -14)
  vanguardCenter: { x: 48, z: -14 },
  outpostCenter: { x: 36, z: -22 },

  // 4. 苏子河东北岸 · 界藩山吉林崖高地要塞 (132, -64)
  jilinCliffCenter: { x: 132, z: -64 },
  jilinCliffRadius: 38,

  // 5. 浑河—苏子河双浅滩渡口 + 浑河西流主干道
  northFordZ: -52,
  northFordHalfLen: 14.5,
  southFordZ: 54,
  southFordHalfLen: 14.5,
  hunWestRiverZ: 22,

  // 6. 北山隘口 & 西南撤离域
  northPassCenter: { x: 18, z: -142 },
  evacZone: { x: -142, z: 132, radius: 18 },

  withdrawalWaypoints: [
    { x: 28, z: -24 },
    { x: 8, z: -46 },
    { x: -12, z: -52 },
    { x: -42, z: -52 },
  ] as Vec2[],

  palisadeArcs: [
    { startAngle: -2.45, endAngle: -1.18, radius: 29.2 },
    { startAngle: -0.72, endAngle: 0.34, radius: 30.0 },
    { startAngle: 0.78, endAngle: 1.82, radius: 29.0 },
  ],
};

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
// 浑河—苏子河 Y/T 形两河交汇水系与双浅滩渡口
// ============================================================================

export function sampleRiverCenterX(z: number): number {
  return -10 + 14 * Math.sin(z * 0.0175 + 0.35) + 6 * Math.cos(z * 0.038 - 0.6);
}

export function sampleRiverHalfWidth(z: number): number {
  let baseW = 13.5 + 2.2 * Math.sin(z * 0.029);
  if (z < -124) {
    const narrowT = smoothStep(-124, -160, z);
    baseW = lerp(baseW, 6.0, narrowT);
  }
  return baseW;
}

export function sampleHunWestRiverCenterZ(x: number): number {
  return WORLD.hunWestRiverZ + 9.5 * Math.sin(x * 0.024 + 0.4);
}

export function sampleHunWestRiverHalfWidth(x: number): number {
  return 11.5 + 1.8 * Math.cos(x * 0.032);
}

export function sampleHunWestBranchSignedDist(x: number, z: number): number {
  const mainCenterX = sampleRiverCenterX(z);
  if (x > mainCenterX + 4) return 999;
  const westBranchDist = Math.abs(z - sampleHunWestRiverCenterZ(x)) - sampleHunWestRiverHalfWidth(x);
  const joinFade = smoothStep(mainCenterX + 4, mainCenterX - 6, x);
  return lerp(999, westBranchDist, joinFade);
}

export function getNorthFordCenter(): Vec2 {
  return { x: sampleRiverCenterX(WORLD.northFordZ), z: WORLD.northFordZ };
}

export function getSouthFordCenter(): Vec2 {
  return { x: sampleRiverCenterX(WORLD.southFordZ), z: WORLD.southFordZ };
}

export function sampleRiverSignedDist(x: number, z: number): number {
  const mainDist = Math.abs(x - sampleRiverCenterX(z)) - sampleRiverHalfWidth(z);
  const westDist = sampleHunWestBranchSignedDist(x, z);
  return Math.min(mainDist, westDist);
}

export function isInRiverFord(x: number, z: number): boolean {
  const mainBankDist = Math.abs(x - sampleRiverCenterX(z)) - sampleRiverHalfWidth(z);
  if (mainBankDist <= 5.5) {
    if (
      Math.abs(z - WORLD.northFordZ) <= WORLD.northFordHalfLen ||
      Math.abs(z - WORLD.southFordZ) <= WORLD.southFordHalfLen
    ) {
      return true;
    }
  }
  if (Math.abs(x - -64) <= 12 && sampleHunWestBranchSignedDist(x, z) <= 4.0) {
    return true;
  }
  return false;
}

export function isDeepWater(x: number, z: number): boolean {
  if (z <= -134) return false;
  const mainHalfW = sampleRiverHalfWidth(z);
  const mainDx = Math.abs(x - sampleRiverCenterX(z));
  const inMainDeep = mainDx < mainHalfW - 1.8;

  const inWestDeep = sampleHunWestBranchSignedDist(x, z) < -1.8;
  if (!inMainDeep && !inWestDeep) return false;

  return !isInRiverFord(x, z);
}

export function isOnJilinCliff(x: number, z: number): boolean {
  const dx = x - WORLD.jilinCliffCenter.x;
  const dz = z - WORLD.jilinCliffCenter.z;
  return dx * dx + dz * dz <= WORLD.jilinCliffRadius * WORLD.jilinCliffRadius;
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

function sampleTerrainHeightProcedural(x: number, z: number): number {
  // 板块 1：浑河南岸 · 萨尔浒山高地大营 (-68, 92)
  const dxCamp = x - WORLD.campCenter.x;
  const dzCamp = z - WORLD.campCenter.z;
  const dCampSq = dxCamp * dxCamp + dzCamp * dzCamp;
  const sarhuMtnPlateau = 15.2 * Math.exp(-dCampSq / (2 * 44 * 44));
  const sarhuMtnFlat = Math.exp(-dCampSq / (2 * 24 * 24));
  const sarhuSouthRidge = gaussianHill(x, z, -88, 138, 52, 34, 28);

  // 板块 2：河西岸抚顺来路 · 滞留重车营缓坡台地 (-58, -48)
  const westApproach = gaussianHill(x, z, -64, -52, 44, 38, 5.2);

  // 板块 3：苏子河北/东岸 · 杜松千人先锋列阵开阔台地 (48, -14)
  const dxVan = x - WORLD.vanguardCenter.x;
  const dzVan = z - WORLD.vanguardCenter.z;
  const dVanSq = dxVan * dxVan + dzVan * dzVan;
  const vanguardTerrace = 4.6 * Math.exp(-dVanSq / (2 * 58 * 54));
  const vanguardFlat = Math.exp(-dVanSq / (2 * 44 * 42));

  // 板块 4：苏子河东北岸 · 界藩山吉林崖险要高地 (132, -64)
  const jilinCliffMain = gaussianHill(
    x,
    z,
    WORLD.jilinCliffCenter.x,
    WORLD.jilinCliffCenter.z,
    44,
    42,
    33,
  );
  const jilinCliffSpur = gaussianHill(x, z, 118, -18, 32, 34, 18);
  const jilinEastRidge = gaussianHill(x, z, 152, -108, 42, 40, 36);

  // 外围辽东群山环抱
  const ridgeNW = gaussianHill(x, z, -142, -124, 46, 42, 31);
  const ridgeN = gaussianHill(x, z, -52, -146, 46, 34, 29);
  const ridgeNE = gaussianHill(x, z, 72, -144, 44, 36, 32);
  const eastSouthRidge = gaussianHill(x, z, 142, 78, 42, 46, 28);
  const southEastPass = gaussianHill(x, z, 96, 144, 44, 36, 30);

  const mountainMass =
    sarhuSouthRidge +
    jilinCliffMain +
    jilinCliffSpur +
    jilinEastRidge +
    ridgeNW +
    ridgeN +
    ridgeNE +
    eastSouthRidge +
    southEastPass;

  const ridgeGain = clamp01((mountainMass - 4) / 15);
  const ridgeDetail = ridgedFbm(x * 0.025 + 1.4, z * 0.025 - 2.3) * (2.4 + mountainMass * 0.23);

  // 北山口通道
  const dNorthPassSq =
    (x - WORLD.northPassCenter.x) * (x - WORLD.northPassCenter.x) * 0.55 +
    (z - WORLD.northPassCenter.z) * (z - WORLD.northPassCenter.z);
  const northPassClear = Math.exp(-dNorthPassSq / (2 * 26 * 26));

  const macroUndul =
    fbm(x * 0.019 + 4.2, z * 0.019 - 3.1) *
    2.8 *
    (1 - 0.72 * vanguardFlat) *
    (1 - 0.68 * sarhuMtnFlat);
  const microDetail = fbm(x * 0.085 - 2.8, z * 0.085 + 5.7) * 0.45 * (1 - 0.75 * vanguardFlat);

  let landY =
    2.6 +
    sarhuMtnPlateau +
    westApproach +
    vanguardTerrace +
    mountainMass * (1 - 0.55 * northPassClear) +
    ridgeDetail * ridgeGain +
    macroUndul +
    microDetail;

  // 萨尔浒山南岸大营顶部平台 (~14.8m)
  landY = lerp(landY, 14.8, sarhuMtnFlat * 0.76);
  // 界藩山脚杜松千人先锋列阵开阔台地 (~6.8m)
  landY = lerp(landY, 6.8, vanguardFlat * 0.65);

  // 浑河—苏子河主河道下切
  const riverCenter = sampleRiverCenterX(z);
  const halfW = sampleRiverHalfWidth(z);
  const distMainRiver = Math.abs(x - riverCenter);

  const fordN = Math.exp(-Math.pow((z - WORLD.northFordZ) / (WORLD.northFordHalfLen * 0.98), 2));
  const fordS = Math.exp(-Math.pow((z - WORLD.southFordZ) / (WORLD.southFordHalfLen * 0.98), 2));
  const northHeadwaters = smoothStep(-122, -154, z);
  const fordFactor = clamp01(Math.max(fordN, fordS, northHeadwaters * 0.85));

  const outerBankWidth = halfW + lerp(10.5, 17.5, fordFactor);
  if (distMainRiver < outerBankWidth) {
    const deepBedY = WORLD.waterLevel - 3.2;
    const fordBedY =
      WORLD.waterLevel + 0.04 + smoothNoise(x * 0.55 + 3.1, z * 0.55 - 1.7) * 0.2;
    const targetBedY = lerp(deepBedY, fordBedY, fordFactor);
    const bankEdgeY = lerp(WORLD.waterLevel - 0.35, WORLD.waterLevel + 0.32, fordFactor);

    if (distMainRiver <= halfW) {
      const inChannelT = smoothStep(Math.max(1, halfW - 3.8), halfW, distMainRiver);
      landY = lerp(targetBedY, bankEdgeY, inChannelT);
    } else {
      const bankSlopeT = smoothStep(halfW, outerBankWidth, distMainRiver);
      landY = lerp(bankEdgeY, landY, bankSlopeT);
    }
  }

  // 浑河西流主干道下切
  if (x < riverCenter + 8) {
    const westCenterZ = sampleHunWestRiverCenterZ(x);
    const westHalfW = sampleHunWestRiverHalfWidth(x);
    const distWest = Math.abs(z - westCenterZ);
    const westFord = Math.exp(-Math.pow((x - -64) / 12, 2));
    const westOuterW = westHalfW + lerp(9.5, 15.0, westFord);
    const joinBlend = smoothStep(riverCenter + 8, riverCenter - 8, x);

    if (distWest < westOuterW && joinBlend > 0.001) {
      const deepBedY = WORLD.waterLevel - 2.9;
      const fordBedY = WORLD.waterLevel + 0.02;
      const targetBedY = lerp(deepBedY, fordBedY, westFord);
      const bankEdgeY = lerp(WORLD.waterLevel - 0.32, WORLD.waterLevel + 0.28, westFord);
      let westY: number;
      if (distWest <= westHalfW) {
        const inChannelT = smoothStep(Math.max(1, westHalfW - 3.2), westHalfW, distWest);
        westY = lerp(targetBedY, bankEdgeY, inChannelT);
      } else {
        const bankSlopeT = smoothStep(westHalfW, westOuterW, distWest);
        westY = lerp(bankEdgeY, landY, bankSlopeT);
      }
      landY = lerp(landY, Math.min(landY, westY), joinBlend);
    }
  }

  return landY;
}

function ensureTerrainLut(): void {
  if (lutReady) return;
  for (let iz = 0; iz < LUT_SIZE; iz++) {
    const z = LUT_MIN + iz * LUT_STEP;
    const rowOffset = iz * LUT_SIZE;
    for (let ix = 0; ix < LUT_SIZE; ix++) {
      const x = LUT_MIN + ix * LUT_STEP;
      heightLut[rowOffset + ix] = sampleTerrainHeightProcedural(x, z);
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
}

/** O(1) 双线性 LUT 高程采样（零运行时三角函数运算） */
export function sampleTerrainHeight(x: number, z: number): number {
  if (!lutReady) ensureTerrainLut();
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

/** O(1) LUT 法线采样 */
export function sampleTerrainNormal(x: number, z: number): { x: number; y: number; z: number } {
  if (!lutReady) ensureTerrainLut();
  const ix = clampRange(Math.round((x - LUT_MIN) * LUT_INV_STEP), 0, LUT_SIZE - 1);
  const iz = clampRange(Math.round((z - LUT_MIN) * LUT_INV_STEP), 0, LUT_SIZE - 1);
  const idx = iz * LUT_SIZE + ix;
  return {
    x: normalXLut[idx],
    y: normalYLut[idx],
    z: normalZLut[idx],
  };
}

/** O(1) LUT 坡度模长采样（0 = 平地, >0.82 = 绝壁不可通行） */
export function sampleTerrainSlope(x: number, z: number): number {
  if (!lutReady) ensureTerrainLut();
  const ix = clampRange(Math.round((x - LUT_MIN) * LUT_INV_STEP), 0, LUT_SIZE - 1);
  const iz = clampRange(Math.round((z - LUT_MIN) * LUT_INV_STEP), 0, LUT_SIZE - 1);
  return slopeLut[iz * LUT_SIZE + ix];
}

/**
 * 初春三月初一（4月14日）残雪与融雪泥地分布【审美复原变体·玩法改编】
 * （0 = 裸岩/融雪春泥滩涂，1 = 山坡覆雪）
 */
export function sampleSnowMask(x: number, z: number): number {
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
  if (dVan < 56) {
    const vanMud = (1 - smoothStep(16, 52, dVan)) * 0.58;
    snow *= 1 - vanMud;
  }

  return clamp01(snow);
}

export const sampleSnowWeight = sampleSnowMask;

// ============================================================================
// 战区语义区域判定
// ============================================================================

export function isInForestZone(x: number, z: number): boolean {
  if (sampleRiverSignedDist(x, z) < 7.0) return false;

  const dCamp = Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z);
  if (dCamp < WORLD.campRadius + 10) return false;

  const dVan = Math.hypot(x - WORLD.vanguardCenter.x, z - WORLD.vanguardCenter.z);
  if (dVan < 44) return false;

  const dWagon = Math.hypot(x - WORLD.strandedWagonsCenter.x, z - WORLD.strandedWagonsCenter.z);
  if (dWagon < 22) return false;

  const n = fbm(x * 0.032 + 1.9, z * 0.032 - 2.4);
  const outerRing = Math.abs(x) > 102 || Math.abs(z) > 106;
  const jilinSlopeWoods = x > 82 && z > -115 && z < 75 && n > -0.1;
  const southBankWoods = x < -25 && z > 42 && dCamp > WORLD.campRadius + 10 && n > -0.06;

  return (outerRing && n > -0.2) || jilinSlopeWoods || southBankWoods;
}

export function isInCampZone(x: number, z: number): boolean {
  const dx = x - WORLD.campCenter.x;
  const dz = z - WORLD.campCenter.z;
  return dx * dx + dz * dz <= WORLD.campRadius * WORLD.campRadius;
}

export function isOnWithdrawalPath(x: number, z: number): boolean {
  return distToPath(x, z, WORLD.withdrawalWaypoints) <= 10.5;
}

export function clampToPlayableTerrain(x: number, z: number, margin = 12): Vec2 {
  const half = WORLD.half - margin;
  let cx = clampRange(x, -half, half);
  let cz = clampRange(z, -half, half);

  if (isDeepWater(cx, cz)) {
    const rCenter = sampleRiverCenterX(cz);
    const rHalf = sampleRiverHalfWidth(cz) + 3.2;
    const mainDx = Math.abs(cx - rCenter);
    if (mainDx < rHalf) {
      cx = cx < rCenter ? rCenter - rHalf : rCenter + rHalf;
    } else {
      const wCenter = sampleHunWestRiverCenterZ(cx);
      const wHalf = sampleHunWestRiverHalfWidth(cx) + 3.2;
      cz = cz < wCenter ? wCenter - wHalf : wCenter + wHalf;
    }
  }
  return { x: cx, z: cz };
}
