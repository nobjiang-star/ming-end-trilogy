/**
 * 1619 萨尔浒第一关 960m×960m 同源烘焙地形、坡度红线与步/骑双通行掩码（阶段 1）
 * 依据：docs/design/2026-11-26-第一关大地图纵深与30分钟节奏重做方案.md
 *  - 工程网格 960m×960m（[-480, +480]），渲染裙边 1020m，有效核心作战走廊 960m×720m；
 *  - 512×512 烘焙高度图 + 法线 + 坡度 + 步/骑双通行掩码，主线程与 simWorker 同源双线性采样；
 *  - 步兵硬不可通行 >24° (tanθ > 0.445)，骑兵硬不可通行 >20° (tanθ > 0.364)，
 *    可作战主坡面 ≤14°–16° (tanθ ≤ 0.268)，吉林崖与外围断崖 ≥32° (tanθ ≥ 0.625)。
 */

export interface TerrainVec2 {
  x: number;
  z: number;
}

export type SarhuCorridorSegmentId =
  | 'ford_assembly'
  | 'outpost_contact'
  | 'mid_valley'
  | 'highland_flanks'
  | 'camp_withdrawal';

export interface SarhuCorridorSegment {
  readonly id: SarhuCorridorSegmentId;
  readonly index: number;
  readonly label: string;
  readonly rangeText: string;
  readonly depthStartM: number;
  readonly depthEndM: number;
  readonly center: TerrainVec2;
  readonly landmarkRadius: number;
  readonly purpose: string;
}

// ============================================================================
// 坡度红线与通行掩码常量（替换旧 MAX_TRAVERSABLE_SLOPE = 1.05）
// ============================================================================

export const COMBAT_MAIN_SLOPE_DEG = 15;
export const COMBAT_MAIN_SLOPE = Math.tan((COMBAT_MAIN_SLOPE_DEG * Math.PI) / 180); // ~0.2679

export const CAVALRY_MAX_SLOPE_DEG = 20;
/** 骑兵硬不可通行上限：坡度 > 20° (tanθ > 0.364) */
export const MAX_CAVALRY_SLOPE = 0.364;

export const INFANTRY_MAX_SLOPE_DEG = 24;
/** 步兵硬不可通行上限：坡度 > 24° (tanθ > 0.445) */
export const MAX_INFANTRY_SLOPE = 0.445;

export const CLIFF_ROCK_SLOPE_DEG = 32;
/** 吉林崖与外围断崖岩壁切换阈值：≥ 32° (tanθ ≥ 0.6249) */
export const CLIFF_ROCK_SLOPE = Math.tan((CLIFF_ROCK_SLOPE_DEG * Math.PI) / 180);

export const PASS_MASK = {
  INFANTRY: 1 << 0,
  CAVALRY: 1 << 1,
  CLIFF_ROCK: 1 << 2,
  MID_SLOPE_INF: 1 << 3,
  MID_SLOPE_CAV: 1 << 4,
  DEEP_WATER: 1 << 5,
} as const;

export const SARHU_TERRAIN_GRID_SIZE = 512;
export const SARHU_WORLD_SIZE = 960;
export const SARHU_WORLD_HALF = 480;
export const SARHU_RENDER_SPAN = 1020;
export const SARHU_CORRIDOR_HALF_Z = 360; // 核心作战走廊 960m × 720m
export const SARHU_WATER_LEVEL = -4.2;
export const SARHU_WORLD_MARGIN = 12.0;

export function getMaxTraversableSlope(isCavalry: boolean): number {
  return isCavalry ? MAX_CAVALRY_SLOPE : MAX_INFANTRY_SLOPE;
}

export function isMidSlopeForUnit(slope: number, isCavalry: boolean): boolean {
  if (!Number.isFinite(slope)) return false;
  const maxSlope = getMaxTraversableSlope(isCavalry);
  return slope > COMBAT_MAIN_SLOPE && slope <= maxSlope;
}

// ============================================================================
// 基础数学与确定性噪声工具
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

function smoothStepLocal(a: number, b: number, x: number): number {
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

function distToPolyline(x: number, z: number, pts: readonly TerrainVec2[]): number {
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
// 960m 浑河（东北—正西/西南主干）× 苏子河（东南—西北支流）× 萨尔浒河 Y 形交汇水系
// ============================================================================

const CONFLUENCE_X = -210;
const CONFLUENCE_Z = -40;

export function sarhuHunRiverCenterZ(x: number): number {
  const dx = x - CONFLUENCE_X;
  const neRise = dx > 0 ? -dx * 0.72 : dx * 0.03;
  const meander = 9.0 * Math.sin(dx * 0.011) + 4.0 * (Math.cos(dx * 0.021) - 1);
  return CONFLUENCE_Z + neRise + meander;
}

export function sarhuHunRiverHalfWidth(x: number): number {
  return 18.0 + 2.8 * Math.sin(x * 0.012 + 0.8);
}

export function sarhuHunSignedDist(x: number, z: number): number {
  const centerZ = sarhuHunRiverCenterZ(x);
  const slopeCos = x > CONFLUENCE_X ? 0.8115 : 0.9995;
  return Math.abs(z - centerZ) * slopeCos - sarhuHunRiverHalfWidth(x);
}

export function sarhuSuziRiverCenterX(z: number): number {
  const dz = Math.max(0, z - CONFLUENCE_Z);
  const meander = 8.5 * Math.sin(dz * 0.013);
  return CONFLUENCE_X + dz * 0.65 + meander;
}

export function sarhuSuziRiverHalfWidth(z: number): number {
  return 15.0 + 2.4 * Math.cos(z * 0.015);
}

export function sarhuSuziSignedDist(x: number, z: number): number {
  if (z < CONFLUENCE_Z - 18) return 999;
  const centerX = sarhuSuziRiverCenterX(z);
  const rawDist = Math.abs(x - centerX) * 0.8384 - sarhuSuziRiverHalfWidth(z);
  const joinFade = smoothStepLocal(CONFLUENCE_Z - 18, CONFLUENCE_Z + 4, z);
  return lerp(999, rawDist, joinFade);
}

export function sarhuRiverSignedDist(x: number, z: number): number {
  return Math.min(sarhuHunSignedDist(x, z), sarhuSuziSignedDist(x, z));
}

// 三处宽阔缓坡浅滩（严格坐落于河道中心线）
const CONFLUENCE_FORD_Z = 26;
const CONFLUENCE_FORD_X = sarhuSuziRiverCenterX(CONFLUENCE_FORD_Z);

const SOUTH_SUZI_FORD_Z = 196;
const SOUTH_SUZI_FORD_X = sarhuSuziRiverCenterX(SOUTH_SUZI_FORD_Z);

const HUN_NORTH_FORD_X = -40;
const HUN_NORTH_FORD_Z = sarhuHunRiverCenterZ(HUN_NORTH_FORD_X);

const BAIHUA_CREEK_PTS: readonly TerrainVec2[] = [
  { x: -215, z: 340 },
  { x: -220, z: 225 },
  { x: -238, z: 125 },
  { x: -250, z: -41 },
];

const TIEBEI_RIDGE_PTS: readonly TerrainVec2[] = [
  { x: -76, z: -90 },
  { x: 40, z: -118 },
  { x: 180, z: -135 },
  { x: 360, z: -142 },
  { x: 495, z: -146 },
];

export function sarhuBaihuaCreekDist(x: number, z: number): number {
  return distToPolyline(x, z, BAIHUA_CREEK_PTS);
}

export function sarhuTiebeiRidgeDist(x: number, z: number): number {
  return distToPolyline(x, z, TIEBEI_RIDGE_PTS);
}

// ============================================================================
// 960m 第一关统一坐标配置入口（SARHU_WORLD_CONFIG / WORLD）
// ============================================================================

export const SARHU_WORLD_CONFIG = {
  size: SARHU_WORLD_SIZE,
  half: SARHU_WORLD_HALF,
  renderSpan: SARHU_RENDER_SPAN,
  corridorHalfZ: SARHU_CORRIDOR_HALF_Z,
  waterLevel: SARHU_WATER_LEVEL,

  // 0. 两河交汇口 & 西来抚顺关入口
  confluenceCenter: { x: CONFLUENCE_X, z: CONFLUENCE_Z },
  fushunGateCenter: { x: -430, z: 42 },

  // 1. 西岸滞留重型车营与滞后火器占位（河西泥滩；非红夷炮，具体炮型未定）
  strandedWagonsCenter: { x: -285, z: 34 },

  // 2. 西南高地：萨尔浒山大营（东南—西北缓脊台地）
  campCenter: { x: -275, z: 210 },
  campRadius: 36,

  // 3. 东半岛五段纵深节点 & 铁背山西端险崖吉林崖（扼苏子河口、西瞰浑河谷，非第二可玩战场）
  vanguardCenter: { x: -26, z: 6 },
  outpostCenter: { x: 75, z: -10 },
  midValleyCenter: { x: 185, z: -26 },
  highlandCenter: { x: 295, z: -42 },
  jilinCliffCenter: { x: -76, z: -90 },
  jilinCliffRadius: 46,
  eastReinforcePass: { x: 432, z: -20 },
  northPassCenter: { x: -40, z: -255 },

  // 故意保留的南侧翼中坡（20° < θ ≤ 24°）测试与战术地貌坐标
  southFlankMidSlopeCenter: { x: 278, z: 132 },

  // 4. 三处跨河缓坡浅滩
  suziConfluenceFord: { x: CONFLUENCE_FORD_X, z: CONFLUENCE_FORD_Z, radius: 40 },
  suziSouthFord: { x: SOUTH_SUZI_FORD_X, z: SOUTH_SUZI_FORD_Z, radius: 28 },
  hunNorthFord: { x: HUN_NORTH_FORD_X, z: HUN_NORTH_FORD_Z, radius: 26 },

  // 兼容旧读取字段
  northFordZ: HUN_NORTH_FORD_Z,
  northFordHalfLen: 24.0,
  southFordZ: SOUTH_SUZI_FORD_Z,
  southFordHalfLen: 24.0,
  hunWestRiverZ: CONFLUENCE_Z,

  // 5. 西向撤离轴与抚顺关撤离域【玩法改编】
  evacZone: { x: -405, z: 108, radius: 60 },
  withdrawalWaypoints: [
    { x: -108, z: 18 },
    { x: CONFLUENCE_FORD_X, z: CONFLUENCE_FORD_Z },
    { x: -225, z: 32 },
    { x: -285, z: 34 },
    { x: -348, z: 72 },
    { x: -396, z: 102 },
  ] as TerrainVec2[],

  fushunNorthRoad: [
    { x: -430, z: 42 },
    { x: -355, z: 38 },
    { x: -285, z: 34 },
    { x: -225, z: 32 },
    { x: CONFLUENCE_FORD_X, z: CONFLUENCE_FORD_Z },
    { x: -102, z: 17 },
  ] as TerrainVec2[],

  fushunSouthRoad: [
    { x: -355, z: 38 },
    { x: -322, z: 112 },
    { x: -292, z: 176 },
  ] as TerrainVec2[],

  // 萨尔浒河（百花河）：沿萨尔浒山东麓向北汇入浑河的浅卵石溪沟（零碰撞，非阻渡深水）
  baihuaCreek: BAIHUA_CREEK_PTS,

  // 铁背山东西向山脊骨架线（西端为吉林崖，向东延展）
  tiebeiRidge: TIEBEI_RIDGE_PTS,

  // 中段缓坡溪谷融雪浅溪中心线（零碰撞、浅干/湿泥凹谷，不替代主河道阻渡）
  midValleyCreek: [
    { x: 224, z: -105 },
    { x: 196, z: -48 },
    { x: 178, z: 8 },
    { x: 152, z: 68 },
    { x: 122, z: 128 },
  ] as TerrainVec2[],

  palisadeArcs: [] as { startAngle: number; endAngle: number; radius: number }[],
};

/**
 * 960m×720m 核心作战走廊五段纵深白盒地标配置（阶段 1）
 */
export const SARHU_CORRIDOR_SEGMENTS: readonly SarhuCorridorSegment[] = [
  {
    id: 'ford_assembly',
    index: 1,
    label: '渡口集结',
    rangeText: '0–160m',
    depthStartM: 0,
    depthEndM: 160,
    center: { x: -106, z: 18 },
    landmarkRadius: 24,
    purpose: '先锋展开、涉渡与争山立营',
  },
  {
    id: 'outpost_contact',
    index: 2,
    label: '前哨接触',
    rangeText: '160–340m',
    depthStartM: 160,
    depthEndM: 340,
    center: { x: 46, z: -6 },
    landmarkRadius: 28,
    purpose: '60–90 秒内可见接敌，不空跑',
  },
  {
    id: 'mid_valley',
    index: 3,
    label: '中段缓坡溪谷拉锯',
    rangeText: '340–620m',
    depthStartM: 340,
    depthEndM: 620,
    center: { x: 185, z: -26 },
    landmarkRadius: 34,
    purpose: '多轮换防与预备队顶线',
  },
  {
    id: 'highland_flanks',
    index: 4,
    label: '高地与双侧翼',
    rangeText: '620–800m',
    depthStartM: 620,
    depthEndM: 800,
    center: { x: 295, z: -42 },
    landmarkRadius: 32,
    purpose: '包抄轴线与侧翼高地（远望吉林崖）',
  },
  {
    id: 'camp_withdrawal',
    index: 5,
    label: '大营与撤离轴',
    rangeText: '800–960m',
    depthStartM: 800,
    depthEndM: 960,
    center: { x: -322, z: 112 },
    landmarkRadius: 30,
    purpose: '南岸萨尔浒大营、总败局下西渡突围轴',
  },
] as const;

/**
 * 【玩法改编】第一关 960m 开局进军轴：苏子河交汇浅滩 → 东半岛中段溪谷方向。
 * 前 4 营先行、后 5 营滞后展开，开局可指挥且不贴脸。
 */
const OPENING_DX = SARHU_WORLD_CONFIG.midValleyCenter.x - SARHU_WORLD_CONFIG.suziConfluenceFord.x;
const OPENING_DZ = SARHU_WORLD_CONFIG.midValleyCenter.z - SARHU_WORLD_CONFIG.suziConfluenceFord.z;
const OPENING_LEN = Math.hypot(OPENING_DX, OPENING_DZ);

export const SARHU_OPENING_CONFIG = {
  axisX: OPENING_DX / OPENING_LEN,
  axisZ: OPENING_DZ / OPENING_LEN,
  perpX: -(OPENING_DZ / OPENING_LEN),
  perpZ: OPENING_DX / OPENING_LEN,
  facing: Math.atan2(OPENING_DX, OPENING_DZ),
  ambushTimeSec: 22,
  ambushLineT: 178,
  jilinApproachT: 340,
  approachHalfWidth: 46,
  frontShieldT: 144,
  frontSpearT: 132,
  rearSpearT: 82,
  rearFireT: 70,
  rearArchT: 50,
  rearCavT: 62,
  // 半渡友军登岸归建 X 阈值（东岸离开交汇浅滩）
  halfCrossingRescueMinX: -115,
  // 吉林崖远方援军靠近触发半径
  jilinTriggerRadius: 125,
} as const;

export function sarhuOpeningPoint960(t: number, lateral = 0): TerrainVec2 {
  const ford = SARHU_WORLD_CONFIG.suziConfluenceFord;
  return {
    x: ford.x + t * SARHU_OPENING_CONFIG.axisX + lateral * SARHU_OPENING_CONFIG.perpX,
    z: ford.z + t * SARHU_OPENING_CONFIG.axisZ + lateral * SARHU_OPENING_CONFIG.perpZ,
  };
}

export function sarhuOpeningT960(x: number, z: number): number {
  const ford = SARHU_WORLD_CONFIG.suziConfluenceFord;
  return (
    (x - ford.x) * SARHU_OPENING_CONFIG.axisX +
    (z - ford.z) * SARHU_OPENING_CONFIG.axisZ
  );
}

export function sarhuOpeningLateral960(x: number, z: number): number {
  const ford = SARHU_WORLD_CONFIG.suziConfluenceFord;
  return (
    (x - ford.x) * SARHU_OPENING_CONFIG.perpX +
    (z - ford.z) * SARHU_OPENING_CONFIG.perpZ
  );
}

export function sarhuIsInFord(x: number, z: number): boolean {
  if (sarhuRiverSignedDist(x, z) > 10.0) return false;
  const f1 = SARHU_WORLD_CONFIG.suziConfluenceFord;
  if (Math.hypot(x - f1.x, z - f1.z) <= f1.radius) return true;
  const f2 = SARHU_WORLD_CONFIG.suziSouthFord;
  if (Math.hypot(x - f2.x, z - f2.z) <= f2.radius) return true;
  const f3 = SARHU_WORLD_CONFIG.hunNorthFord;
  if (Math.hypot(x - f3.x, z - f3.z) <= f3.radius) return true;
  return false;
}

export function sarhuIsDeepWater(x: number, z: number): boolean {
  if (sarhuRiverSignedDist(x, z) >= -0.25) return false;
  return !sarhuIsInFord(x, z);
}

function fordPlateau(x: number, z: number, cx: number, cz: number, radius: number): number {
  const d = Math.hypot(x - cx, z - cz);
  return 1 - smoothStepLocal(radius * 0.92, radius * 1.75, d);
}

function computeSarhuFordBlend(x: number, z: number): number {
  const f1 = SARHU_WORLD_CONFIG.suziConfluenceFord;
  const f2 = SARHU_WORLD_CONFIG.suziSouthFord;
  const f3 = SARHU_WORLD_CONFIG.hunNorthFord;
  return clamp01(
    Math.max(
      fordPlateau(x, z, f1.x, f1.z, f1.radius),
      fordPlateau(x, z, f2.x, f2.z, f2.radius),
      fordPlateau(x, z, f3.x, f3.z, f3.radius),
    ),
  );
}

/**
 * 960m 地形原始程序化高程发生器（仅在烘焙 512×512 高度图时调用一次，保证主线程与 simWorker 完全同源）。
 * 1619 蓄水前真实河谷骨架：
 *  - 铁背山（东西长脊）北绝壁临浑河、西端陡落成吉林崖 `(-76,-90)` 俯瞰苏子河口与浑河谷；
 *  - 萨尔浒山（东南—西北缓脊）位于西南，平缓可仰攻；萨尔浒河/百花河沿其东麓向北汇入浑河；
 *  - 宽谷窄水：30–36m 主槽 + 卵石边滩/沙洲 + 一级阶地枯草漫滩，消除水库大湖岸线感。
 */
function generateSarhuRawHeight(x: number, z: number): number {
  // 1. 西南板块：萨尔浒山大营 (-275, 210) —— 东南至西北走向缓脊台地（坡度 ≤ 12°–15°）
  const dxCamp = x - SARHU_WORLD_CONFIG.campCenter.x;
  const dzCamp = z - SARHU_WORLD_CONFIG.campCenter.z;
  const cosSarhu = 0.7518; // ~41° SE-NW 走向（+X东/+Z南坐标系中 SE 为 (+1,+1)）
  const sinSarhu = 0.6593;
  const uSarhu = dxCamp * cosSarhu + dzCamp * sinSarhu;
  const vSarhu = -dxCamp * sinSarhu + dzCamp * cosSarhu;
  const sarhuCampHill = 14.0 * Math.exp(-0.5 * ((uSarhu / 132) ** 2 + (vSarhu / 72) ** 2));
  const sarhuCampFlat = Math.exp(-0.5 * ((uSarhu / 52) ** 2 + (vSarhu / 44) ** 2));

  // 2. 西岸抚顺关来路与重车滩涂微坡（坡度 ≤ 5°）
  const fushunWestBench = gaussianHill(x, z, -355, 58, 130, 100, 4.6);

  // 3. 东半岛前哨与先锋展开台地（缓坡开阔，坡度 ≤ 6°）
  const vanguardTerrace = gaussianHill(x, z, 28, -6, 132, 104, 5.2);
  const vanguardFlat = Math.exp(
    -(
      ((x - SARHU_WORLD_CONFIG.vanguardCenter.x) / 88) ** 2 +
      ((z - SARHU_WORLD_CONFIG.vanguardCenter.z) / 72) ** 2
    ) * 0.5,
  );

  // 4. 中段缓坡溪谷拉锯区（340–620m）：南侧低缓丘陵 + 中央融雪浅溪凹谷
  const midSouthHill = gaussianHill(x, z, 192, 114, 78, 66, 12.8);
  const creekDist = distToPolyline(x, z, SARHU_WORLD_CONFIG.midValleyCreek);
  const creekSwale = -(1 - smoothStepLocal(5, 28, creekDist)) * 1.9;

  // 5. 高地与双侧翼（620–800m）：中央主高地（≤ 13°）+ 东坡北过渡丘（≤ 14°）+ 南侧翼含中坡肩部（20°–24°）
  const eastMainHighland = gaussianHill(x, z, 295, -42, 78, 66, 16.5);
  const sf = SARHU_WORLD_CONFIG.southFlankMidSlopeCenter;
  const southFlankSpur = gaussianHill(x, z, sf.x, sf.z, 36, 31, 21.8);

  // 6. 铁背山东西向长脊 & 西端险崖「吉林崖」(-76, -90)
  //    北临浑河绝壁、西端绝壁俯瞰苏子河口与浑河谷（≥32° 禁爬），南坡高处 20°–24° 后缓落至主战场走廊
  const dJilinDx = x - SARHU_WORLD_CONFIG.jilinCliffCenter.x;
  const dJilinDz = z - SARHU_WORLD_CONFIG.jilinCliffCenter.z;
  const dJilinEllip = Math.hypot(dJilinDx * 0.92, dJilinDz * 1.12);
  const jilinCliffRamp = 1 - smoothStepLocal(12, 42, dJilinEllip);
  const jilinSummitCrag =
    jilinCliffRamp * (45.0 + ridgedFbm(x * 0.028 + 1.1, z * 0.028 - 1.9) * 7.5);

  // 铁背山东延山脊（(-76,-90) -> (40,-118) -> (180,-135) -> (360,-142) -> (495,-146)）
  const dTiebei = sarhuTiebeiRidgeDist(x, z);
  const isNorthOfTiebei = z < -118 - smoothStepLocal(-76, 360, x) * 24;
  const tiebeiCrest = 1 - smoothStepLocal(0, 24, dTiebei);
  const tiebeiMidShoulder = 1 - smoothStepLocal(18, isNorthOfTiebei ? 38 : 62, dTiebei);
  const tiebeiSouthApron = 1 - smoothStepLocal(44, 78, dTiebei);
  const tiebeiEastMask = smoothStepLocal(-96, -20, x);
  const tiebeiHeight =
    tiebeiEastMask *
    (tiebeiCrest * (29.0 + ridgedFbm(x * 0.025 + 0.7, z * 0.028 - 2.3) * 9.0) +
      tiebeiMidShoulder * 13.0 +
      tiebeiSouthApron * 4.2);

  const jilinCliffHeight = Math.max(jilinSummitCrag, tiebeiHeight);

  // 7. 外围崇山岩壁收边（核心作战走廊 960m×720m 以外：|z| > 360 或远东西外缘，斜率 ≥ 32°）
  const dEastPass = Math.hypot(
    (x - SARHU_WORLD_CONFIG.eastReinforcePass.x) * 0.72,
    z - SARHU_WORLD_CONFIG.eastReinforcePass.z,
  );
  const eastPassClear = 1 - smoothStepLocal(34, 72, dEastPass);

  const dFushunPass = Math.hypot(
    (x - SARHU_WORLD_CONFIG.fushunGateCenter.x) * 0.75,
    z - SARHU_WORLD_CONFIG.fushunGateCenter.z,
  );
  const fushunPassClear = 1 - smoothStepLocal(38, 82, dFushunPass);

  const dNorthPass = Math.hypot(
    x - SARHU_WORLD_CONFIG.northPassCenter.x,
    (z - SARHU_WORLD_CONFIG.northPassCenter.z) * 0.8,
  );
  const northPassClear = 1 - smoothStepLocal(40, 80, dNorthPass);

  const passClear = clamp01(Math.max(eastPassClear, fushunPassClear, northPassClear));

  const northSouthWall = smoothStepLocal(346, 412, Math.abs(z));
  const eastWestWall = smoothStepLocal(432, 476, Math.abs(x)) * (1 - passClear);
  const nwCornerWall = smoothStepLocal(310, 390, -x * 0.65 - z * 0.76);
  const swCornerWall = smoothStepLocal(320, 405, -x * 0.58 + z * 0.81);
  const seCornerWall = smoothStepLocal(330, 415, x * 0.62 + z * 0.78);
  const neCornerWall = smoothStepLocal(320, 400, x * 0.65 - z * 0.76);

  const rimFactor = clamp01(
    Math.max(
      northSouthWall * (1 - northPassClear * 0.45),
      eastWestWall,
      nwCornerWall * 0.92,
      swCornerWall * 0.9,
      seCornerWall * 0.92,
      neCornerWall * 0.95,
    ),
  );
  const rimMountain =
    rimFactor * (58.0 + ridgedFbm(x * 0.014 + 2.3, z * 0.014 - 1.7) * 24.0);

  // 浑河北岸中景丘陵（非可玩重点，缓坡过渡到北缘山墙）
  const northBankHills =
    gaussianHill(x, z, -170, -240, 110, 75, 16.0) +
    gaussianHill(x, z, 70, -310, 110, 68, 19.0);

  // 温和宏观与微观起伏（绝不制造毛刺峭壁）
  const macroUndul =
    fbm(x * 0.0068 + 4.2, z * 0.0068 - 3.1) *
    2.1 *
    (1 - 0.72 * vanguardFlat) *
    (1 - 0.76 * sarhuCampFlat);
  const microDetail =
    fbm(x * 0.024 - 2.8, z * 0.024 + 5.7) * 0.3 * (1 - 0.78 * vanguardFlat);

  let landY =
    3.0 +
    sarhuCampHill +
    fushunWestBench +
    vanguardTerrace +
    midSouthHill +
    creekSwale +
    eastMainHighland +
    southFlankSpur +
    northBankHills +
    jilinCliffHeight +
    rimMountain +
    macroUndul +
    microDetail;

  // 萨尔浒山大营营盘阶地整平 (~16.8m，覆盖东垣与北敌台所在台地)
  landY = lerp(landY, 16.8, sarhuCampFlat * 0.78);
  // 先锋开局台地适度整平 (~7.8m)
  landY = lerp(landY, 7.8, vanguardFlat * 0.62);

  // 萨尔浒河（百花河）浅卵石溪沟：沿萨尔浒山东麓向北汇入浑河（浅凹谷，绝不深过水面）
  const baihuaDist = sarhuBaihuaCreekDist(x, z);
  if (baihuaDist < 18 && sarhuHunSignedDist(x, z) > 8) {
    const creekProfile = 1 - smoothStepLocal(3.5, 18.0, baihuaDist);
    const creekTargetY = Math.max(SARHU_WATER_LEVEL + 0.65, landY - 1.35);
    landY = lerp(landY, creekTargetY, creekProfile * 0.72);
  }

  // 8. 宽谷窄水（【玩法改编】三级河谷阶地）：水面(30–36m) → 卵石边滩/沙洲 → 枯草一级漫滩 → 山麓缓坡
  const fordFactor = computeSarhuFordBlend(x, z);
  const roadDist = Math.min(
    distToPolyline(x, z, SARHU_WORLD_CONFIG.fushunNorthRoad),
    distToPolyline(x, z, SARHU_WORLD_CONFIG.fushunSouthRoad),
    distToPolyline(x, z, SARHU_WORLD_CONFIG.withdrawalWaypoints),
  );
  const roadCalm = 1 - smoothStepLocal(14, 34, roadDist);
  const calmBank = clamp01(Math.max(fordFactor, roadCalm));

  // 吉林崖及铁背山北侧濒浑河段保留高崖直落河谷，不让河滩平台削矮山脊本体
  const nearJilinCliffBody = clamp01(
    Math.max(
      1 - smoothStepLocal(24, 48, dJilinEllip),
      (1 - smoothStepLocal(24, 46, dTiebei)) * tiebeiEastMask,
    ),
  );

  // 浑河下切（窄主槽 + 宽谷卵石滩与一级漫滩阶地：采用柔性和最小化，斜率 ≤ 12° 无陡坎接缝）
  const hunSigned = sarhuHunSignedDist(x, z);
  const hunCutWave = smoothStepLocal(0.28, 0.72, Math.sin(x * 0.024 + 0.9)) * (1 - calmBank);
  if (hunSigned < 52.0) {
    const deepBedY = SARHU_WATER_LEVEL - 3.4;
    const fordBedY =
      SARHU_WATER_LEVEL - 0.22 + smoothNoise(x * 0.35 + 3.1, z * 0.35 - 1.7) * 0.2;
    const targetBedY = lerp(deepBedY, fordBedY, fordFactor);
    const shoreY = lerp(SARHU_WATER_LEVEL - 0.25, SARHU_WATER_LEVEL + 0.35, fordFactor);

    if (hunSigned <= 0) {
      const chT = smoothStepLocal(-5.8, 0, hunSigned);
      landY = Math.min(landY, lerp(targetBedY, shoreY, chT));
    } else if (nearJilinCliffBody < 0.35) {
      const bankSlope = lerp(0.21, 0.34, hunCutWave * 0.5) * (1 - fordFactor * 0.3);
      const barCapY =
        hunSigned <= 12.0
          ? lerp(shoreY, SARHU_WATER_LEVEL + 1.38 + smoothNoise(x * 0.08, z * 0.08) * 0.2, hunSigned / 12.0)
          : SARHU_WATER_LEVEL + 1.38 + (hunSigned - 12.0) * bankSlope;
      const capY = lerp(barCapY, landY, nearJilinCliffBody);
      // 平滑取小：保证从卵石滩到漫滩再到山麓缓坡永远 ≤ ~13°
      const diff = landY - capY;
      if (diff > -1.5) {
        const h = clamp01(0.5 + 0.5 * (diff / 2.2));
        landY = lerp(landY, capY, h) - 0.55 * h * (1 - h);
      }
    } else {
      const cliffToeT = smoothStepLocal(0, 12.0, hunSigned);
      landY = lerp(shoreY, landY, cliffToeT);
    }
  }

  // 苏子河下切（窄主槽 + 宽谷卵石边滩与一级阶地：平缓过渡无陡坎接缝）
  const suziSigned = sarhuSuziSignedDist(x, z);
  const suziCutWave = smoothStepLocal(0.32, 0.76, Math.cos(z * 0.026 - 0.5)) * (1 - calmBank);
  if (suziSigned < 68.0) {
    const deepBedY = SARHU_WATER_LEVEL - 3.2;
    const fordBedY =
      SARHU_WATER_LEVEL - 0.22 + smoothNoise(x * 0.32 - 1.4, z * 0.32 + 2.6) * 0.2;
    const targetBedY = lerp(deepBedY, fordBedY, fordFactor);
    const shoreY = lerp(SARHU_WATER_LEVEL - 0.24, SARHU_WATER_LEVEL + 0.35, fordFactor);

    if (suziSigned <= 0) {
      const chT = smoothStepLocal(-5.5, 0, suziSigned);
      landY = Math.min(landY, lerp(targetBedY, shoreY, chT));
    } else {
      const bankSlope = lerp(0.21, 0.32, suziCutWave * 0.5) * (1 - fordFactor * 0.3);
      const capY =
        suziSigned <= 12.0
          ? lerp(shoreY, SARHU_WATER_LEVEL + 1.35 + smoothNoise(x * 0.08 + 2.1, z * 0.08 - 1.3) * 0.2, suziSigned / 12.0)
          : SARHU_WATER_LEVEL + 1.35 + (suziSigned - 12.0) * bankSlope;
      const diff = landY - capY;
      if (diff > -1.5) {
        const h = clamp01(0.5 + 0.5 * (diff / 2.2));
        landY = lerp(landY, capY, h) - 0.55 * h * (1 - h);
      }
    }
  }

  // 开局渡口→东半岛进军轴柔和整平（避开河道本身，确保 0–180m 纵深坡度平缓可读）。
  // 与河谷阶地的交界必须渐变：旧硬阈值 riverSignedDist > 12 会在 12m 等距线突然抬高数米，
  // 形成 50–60° 干岸陡坎，把木栅渡口营北缘与涉渡兵卡死。保留吉林崖/铁背山绝壁不削。
  const openT = sarhuOpeningT960(x, z);
  const openLat = Math.abs(sarhuOpeningLateral960(x, z));
  const openBlend =
    smoothStepLocal(24, 48, openT) *
    (1 - smoothStepLocal(165, 200, openT)) *
    (1 - smoothStepLocal(SARHU_OPENING_CONFIG.approachHalfWidth, SARHU_OPENING_CONFIG.approachHalfWidth + 24, openLat));
  const bankSafe = smoothStepLocal(12.0, 52.0, sarhuRiverSignedDist(x, z));
  if (openBlend > 0.02 && bankSafe > 0.01) {
    const rampTarget = lerp(4.8, 7.6, clamp01((openT - 28) / 130));
    landY = lerp(landY, rampTarget, openBlend * 0.55 * bankSafe);
  }

  // 西南撤离轴 seg2（路点 2→3）南侧 12–16m 过陡干坡柔化：8m 走廊不削，不碰吉林崖/铁背绝壁。
  {
    const evac = SARHU_WORLD_CONFIG.withdrawalWaypoints;
    const a = evac[2];
    const b = evac[3];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    const len = Math.sqrt(lenSq) || 1;
    const t = clamp01(((x - a.x) * dx + (z - a.z) * dz) / lenSq);
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const southX = -dz / len;
    const southZ = dx / len;
    const lat = (x - px) * southX + (z - pz) * southZ;
    if (t > 0.04 && t < 0.96 && lat > 8.0 && lat < 22.0) {
      const pathY = generateSarhuRawHeight(px, pz);
      const blend = smoothStepLocal(8.0, 11.0, lat) * (1 - smoothStepLocal(18.0, 22.0, lat));
      landY = lerp(landY, pathY, blend * 0.72);
    }
  }

  return landY;
}

// ============================================================================
// 512×512 烘焙高度图 + 法线 + 坡度 + 步/骑双通行掩码（主线程与 Worker 同源）
// ============================================================================

export class SarhuBakedTerrain {
  public readonly gridSize = SARHU_TERRAIN_GRID_SIZE;
  public readonly worldSize = SARHU_WORLD_SIZE;
  public readonly worldHalf = SARHU_WORLD_HALF;
  public readonly step: number;
  public readonly invStep: number;

  public readonly heights: Float32Array;
  public readonly normalsX: Float32Array;
  public readonly normalsY: Float32Array;
  public readonly normalsZ: Float32Array;
  public readonly slopes: Float32Array;
  public readonly passMask: Uint8Array;

  constructor() {
    const N = this.gridSize;
    this.step = this.worldSize / (N - 1);
    this.invStep = (N - 1) / this.worldSize;

    const total = N * N;
    this.heights = new Float32Array(total);
    this.normalsX = new Float32Array(total);
    this.normalsY = new Float32Array(total);
    this.normalsZ = new Float32Array(total);
    this.slopes = new Float32Array(total);
    this.passMask = new Uint8Array(total);

    this.bake();
  }

  private bake(): void {
    const N = this.gridSize;
    const min = -this.worldHalf;
    const step = this.step;
    const inv2Step = 0.5 * this.invStep;
    const lim = this.worldHalf - SARHU_WORLD_MARGIN;

    // Pass 1: 烘焙 512×512 高程栅格
    for (let iz = 0; iz < N; iz++) {
      const z = min + iz * step;
      const row = iz * N;
      for (let ix = 0; ix < N; ix++) {
        const x = min + ix * step;
        this.heights[row + ix] = generateSarhuRawHeight(x, z);
      }
    }

    // Pass 2: 基于同一张烘焙高度图计算法线、坡度与步/骑双通行掩码
    for (let iz = 0; iz < N; iz++) {
      const z = min + iz * step;
      const izD = iz > 0 ? iz - 1 : 0;
      const izU = iz < N - 1 ? iz + 1 : N - 1;
      const dzSpan = (izU - izD) * step;
      const row = iz * N;
      const rowD = izD * N;
      const rowU = izU * N;

      for (let ix = 0; ix < N; ix++) {
        const x = min + ix * step;
        const ixL = ix > 0 ? ix - 1 : 0;
        const ixR = ix < N - 1 ? ix + 1 : N - 1;
        const dxSpan = (ixR - ixL) * step;

        const hL = this.heights[row + ixL];
        const hR = this.heights[row + ixR];
        const hD = this.heights[rowD + ix];
        const hU = this.heights[rowU + ix];

        const gx = (hR - hL) / dxSpan;
        const gz = (hU - hD) / dzSpan;
        const slope = Math.hypot(gx, gz);
        this.slopes[row + ix] = slope;

        // 法线 n = normalize(-gx, 1, -gz)，注意水平分量 (-gx, -gz) 严格指向下坡方向
        const nx = -gx;
        const ny = 1.0;
        const nz = -gz;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        this.normalsX[row + ix] = nx / nLen;
        this.normalsY[row + ix] = ny / nLen;
        this.normalsZ[row + ix] = nz / nLen;

        // 抑制未使用的局部常量告警同时确保对称差分精度一致
        void inv2Step;

        const deepWater = sarhuIsDeepWater(x, z);
        const insideBounds = Math.abs(x) <= lim && Math.abs(z) <= lim;
        const dxJ = x - SARHU_WORLD_CONFIG.jilinCliffCenter.x;
        const dzJ = z - SARHU_WORLD_CONFIG.jilinCliffCenter.z;
        const insideJilinLandmark =
          dxJ * dxJ + dzJ * dzJ <=
          SARHU_WORLD_CONFIG.jilinCliffRadius * SARHU_WORLD_CONFIG.jilinCliffRadius;
        let mask = 0;
        if (deepWater) {
          mask |= PASS_MASK.DEEP_WATER;
        } else if (insideBounds && !insideJilinLandmark) {
          if (slope <= MAX_INFANTRY_SLOPE) {
            mask |= PASS_MASK.INFANTRY;
            if (slope > COMBAT_MAIN_SLOPE) mask |= PASS_MASK.MID_SLOPE_INF;
          }
          if (slope <= MAX_CAVALRY_SLOPE) {
            mask |= PASS_MASK.CAVALRY;
            if (slope > COMBAT_MAIN_SLOPE) mask |= PASS_MASK.MID_SLOPE_CAV;
          }
        }
        if (slope >= CLIFF_ROCK_SLOPE || insideJilinLandmark) {
          mask |= PASS_MASK.CLIFF_ROCK;
        }
        this.passMask[row + ix] = mask;
      }
    }
  }

  /** 双线性采样烘焙高度图（主线程渲染与 simWorker 物理/寻路严格同源） */
  public sampleHeight(x: number, z: number): number {
    if (Number.isNaN(x) || Number.isNaN(z)) return 0;
    const N = this.gridSize;
    let fx = (x + this.worldHalf) * this.invStep;
    let fz = (z + this.worldHalf) * this.invStep;
    let ix = fx | 0;
    let iz = fz | 0;

    if (fx < 0) {
      ix = 0;
      fx = 0;
    } else if (ix >= N - 1) {
      ix = N - 2;
      fx = 1;
    } else {
      fx -= ix;
    }

    if (fz < 0) {
      iz = 0;
      fz = 0;
    } else if (iz >= N - 1) {
      iz = N - 2;
      fz = 1;
    } else {
      fz -= iz;
    }

    const idx00 = iz * N + ix;
    const idx10 = idx00 + N;
    const h0 = this.heights[idx00] + (this.heights[idx00 + 1] - this.heights[idx00]) * fx;
    const h1 = this.heights[idx10] + (this.heights[idx10 + 1] - this.heights[idx10]) * fx;
    return h0 + (h1 - h0) * fz;
  }

  /** 双线性采样烘焙坡度（tanθ），与烘焙高度图一致 */
  public sampleSlope(x: number, z: number): number {
    if (Number.isNaN(x) || Number.isNaN(z)) return 0;
    const N = this.gridSize;
    let fx = (x + this.worldHalf) * this.invStep;
    let fz = (z + this.worldHalf) * this.invStep;
    let ix = fx | 0;
    let iz = fz | 0;

    if (fx < 0) {
      ix = 0;
      fx = 0;
    } else if (ix >= N - 1) {
      ix = N - 2;
      fx = 1;
    } else {
      fx -= ix;
    }

    if (fz < 0) {
      iz = 0;
      fz = 0;
    } else if (iz >= N - 1) {
      iz = N - 2;
      fz = 1;
    } else {
      fz -= iz;
    }

    const idx00 = iz * N + ix;
    const idx10 = idx00 + N;
    const s0 = this.slopes[idx00] + (this.slopes[idx00 + 1] - this.slopes[idx00]) * fx;
    const s1 = this.slopes[idx10] + (this.slopes[idx10 + 1] - this.slopes[idx10]) * fx;
    return s0 + (s1 - s0) * fz;
  }

  /** 双线性采样烘焙法线（水平分量指向下坡） */
  public sampleNormalInto(
    x: number,
    z: number,
    out: { x: number; y: number; z: number },
  ): void {
    if (Number.isNaN(x) || Number.isNaN(z)) {
      out.x = 0;
      out.y = 1;
      out.z = 0;
      return;
    }
    const N = this.gridSize;
    let fx = (x + this.worldHalf) * this.invStep;
    let fz = (z + this.worldHalf) * this.invStep;
    let ix = fx | 0;
    let iz = fz | 0;

    if (fx < 0) {
      ix = 0;
      fx = 0;
    } else if (ix >= N - 1) {
      ix = N - 2;
      fx = 1;
    } else {
      fx -= ix;
    }

    if (fz < 0) {
      iz = 0;
      fz = 0;
    } else if (iz >= N - 1) {
      iz = N - 2;
      fz = 1;
    } else {
      fz -= iz;
    }

    const idx00 = iz * N + ix;
    const idx10 = idx00 + N;
    const nx0 = this.normalsX[idx00] + (this.normalsX[idx00 + 1] - this.normalsX[idx00]) * fx;
    const nx1 = this.normalsX[idx10] + (this.normalsX[idx10 + 1] - this.normalsX[idx10]) * fx;
    const ny0 = this.normalsY[idx00] + (this.normalsY[idx00 + 1] - this.normalsY[idx00]) * fx;
    const ny1 = this.normalsY[idx10] + (this.normalsY[idx10 + 1] - this.normalsY[idx10]) * fx;
    const nz0 = this.normalsZ[idx00] + (this.normalsZ[idx00 + 1] - this.normalsZ[idx00]) * fx;
    const nz1 = this.normalsZ[idx10] + (this.normalsZ[idx10 + 1] - this.normalsZ[idx10]) * fx;

    const nx = nx0 + (nx1 - nx0) * fz;
    const ny = ny0 + (ny1 - ny0) * fz;
    const nz = nz0 + (nz1 - nz0) * fz;
    const len = Math.hypot(nx, ny, nz) || 1;
    out.x = nx / len;
    out.y = ny / len;
    out.z = nz / len;
  }

  /** 读取烘焙通行掩码栅格 */
  public samplePassMask(x: number, z: number): number {
    if (Number.isNaN(x) || Number.isNaN(z)) return 0;
    const N = this.gridSize;
    const ix = clampRange(Math.round((x + this.worldHalf) * this.invStep), 0, N - 1);
    const iz = clampRange(Math.round((z + this.worldHalf) * this.invStep), 0, N - 1);
    return this.passMask[iz * N + ix];
  }

  /** 步/骑分策硬通行判定（同时满足掩码与双线性坡度阈值，确保视觉通路与可下令通路严格一致） */
  public isPassable(x: number, z: number, isCavalry: boolean): boolean {
    if (Number.isNaN(x) || Number.isNaN(z)) return false;
    const lim = this.worldHalf - SARHU_WORLD_MARGIN;
    if (Math.abs(x) > lim || Math.abs(z) > lim) return false;
    const mask = this.samplePassMask(x, z);
    const bit = isCavalry ? PASS_MASK.CAVALRY : PASS_MASK.INFANTRY;
    if ((mask & bit) === 0) return false;
    if ((mask & PASS_MASK.DEEP_WATER) !== 0) return false;
    return this.sampleSlope(x, z) <= getMaxTraversableSlope(isCavalry);
  }
}

let bakedSingleton: SarhuBakedTerrain | null = null;

export function getSarhuBakedTerrain(): SarhuBakedTerrain {
  if (!bakedSingleton) {
    bakedSingleton = new SarhuBakedTerrain();
  }
  return bakedSingleton;
}
