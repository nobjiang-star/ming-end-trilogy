/**
 * P1 返工锁定：第一关折线野战营寨剖面常数、三开间寨门规格与纯几何查询（2026-12-05 制作人锁定）。
 * 供 fortifications.ts（碰撞/寻路/登墙高程）、campaignCampDressing.ts（营内布置）与 campaignFortBatches.ts（DC1–11 合批）共用。
 */
import type { CampDressingDef } from './campaignCampDressing';

export interface PolylinePoint {
  readonly x: number;
  readonly z: number;
}

export interface PolylineEdgeFrame {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly midX: number;
  readonly midZ: number;
  readonly length: number;
  /** 沿边单位切向 (A → B) */
  readonly tx: number;
  readonly tz: number;
  /** 朝向营外侧的单位法向 (+Z 局部朝外) */
  readonly nx: number;
  readonly nz: number;
  /** 与 rotation.y = yaw 匹配的局部 +X 右向量 (nz, -nx) */
  readonly rx: number;
  readonly rz: number;
  /** Three.js Y 轴朝向角，使局部 +Z 对齐外法向 (nx, nz) */
  readonly yaw: number;
}

/** 台基 / 马道面高（m），Gate1 尺度同步 3.00m */
export const FORT_PLATFORM_HEIGHT_M = 3.00;
/** 墙顶总高（m），Gate1 尺度同步 5.20m */
export const FORT_WALL_TOP_HEIGHT_M = 5.20;
/** 马道净宽（m），墙体碰撞厚度取此量级，Gate1 尺度同步 2.40m */
export const FORT_RAMPART_WIDTH_M = 2.40;
/** 内侧登墙坡最大倾角（°），初版待测 */
export const FORT_RAMP_ANGLE_DEG = 18;
/** 内侧登墙坡宽（m），初版待测 */
export const FORT_RAMP_WIDTH_M = 3.6;
/** 箭台台面高（m），Gate1 尺度同步 6.50m */
export const FORT_TOWER_DECK_HEIGHT_M = 6.50;
/** 箭台总高帽（m），Gate1 尺度同步 7.50m */
export const FORT_TOWER_MAX_HEIGHT_M = 7.50;
/** 单座箭台默认驻军人数，初版待测 */
export const FORT_TOWER_DEFAULT_GARRISON = 20;
/** 单座箭台容量上限，初版待测 */
export const FORT_TOWER_MAX_GARRISON = 24;
/** 鹿角拒马墙外错落带内缘距墙（m），返工锁定 8–18m */
export const FORT_ABATIS_BAND_MIN_M = 8;
/** 鹿角拒马墙外错落带外缘距墙（m），返工锁定 8–18m */
export const FORT_ABATIS_BAND_MAX_M = 18;
/** 鹿角错开偏航范围（°）：±15–35° */
export const FORT_ABATIS_YAW_JITTER_MIN_DEG = 15;
export const FORT_ABATIS_YAW_JITTER_MAX_DEG = 35;
/** 门道净宽（m），三开间 8+8+8=24m，禁止回退 */
export const FORT_GATE_CLEARANCE_M = 24;

/** 制作人锁定：三开间寨门框与 6 扇/寨门扇尺寸规格 */
export const FORT_GATE_BAY_COUNT = 3;
export const FORT_GATE_BAY_CLEAR_M = 8.0;
export const FORT_GATE_COLUMN_SIZE_M = 0.45;
export const FORT_GATE_COLUMN_COUNT = 4;
/** 通面宽 = 24.0 + 4 × 0.45 = 25.80m（立柱另计，不得吃进 24m 净宽；注：gate_frame GLB 通面 26.62m 含檐，摆位 scaleX 必须 = 1） */
export const FORT_GATE_FRAME_WIDTH_M =
  FORT_GATE_CLEARANCE_M + FORT_GATE_COLUMN_COUNT * FORT_GATE_COLUMN_SIZE_M;
/** 门楣下沿 3.60m（= 3.50m 门扇 + 10cm 摆动缝，Gate1 尺度同步） */
export const FORT_GATE_LINTEL_UNDERSIDE_M = 3.60;
/** 立柱顶高 6.00m（Gate1 尺度同步） */
export const FORT_GATE_COLUMN_TOP_M = 6.00;
/** 单扇门板 3.9×3.50×0.32m，每开间双扇外开，每寨 6 扇、两寨合计 12 扇 */
export const FORT_GATE_LEAF_WIDTH_M = 3.9;
export const FORT_GATE_LEAF_HEIGHT_M = 3.50;
export const FORT_GATE_LEAF_THICKNESS_M = 0.32;
export const FORT_GATE_LEAVES_PER_CAMP = FORT_GATE_BAY_COUNT * 2;
/** 与柱之间的配合缝（m） */
export const FORT_GATE_LEAF_POST_GAP_M = 0.10;

/** 内侧登墙坡水平投影长度：3.00 / tan(18°) ≈ 9.23m */
export const FORT_RAMP_RUN_M =
  FORT_PLATFORM_HEIGHT_M / Math.tan((FORT_RAMP_ANGLE_DEG * Math.PI) / 180);

/** 旧圆参考半径（仅作兼容包络元数据，实际营墙几何完全采用下方锁定折线顶点） */
export const SUZI_CAMP_PALISADE_RADIUS_M = 20;
export const SUZI_CAMP_GATE_HALF_WIDTH_RAD = 0.65;
export const EAST_PASS_PALISADE_RADIUS_M = 24;
export const EAST_PASS_GATE_HALF_WIDTH_RAD = 0.55;

/** 锁定折线：苏子河木栅渡口营（13 顶点，源 layout-v4/camp-polylines.json 逐点改绑未改顶点；V12→V0 唯一 24m 正式寨门 gateHeadingDeg=270 正西对浅滩，门心 (-122.174,18)；东侧封墙） */
export const SUZI_CAMP_POLYLINE_VERTS: readonly PolylinePoint[] = [
  { x: -122.174, z: 6.0 },
  { x: -119.906, z: -0.965 },
  { x: -113.02, z: -6.345 },
  { x: -106.168, z: -6.402 },
  { x: -99.6, z: -3.591 },
  { x: -94.476, z: 6.374 },
  { x: -92.758, z: 22.905 },
  { x: -96.705, z: 38.065 },
  { x: -103.214, z: 42.897 },
  { x: -109.784, z: 43.306 },
  { x: -115.569, z: 39.676 },
  { x: -120.723, z: 33.782 },
  { x: -122.174, z: 30.0 }
] as const;

export const SUZI_CAMP_GATE_EDGE_INDEX = 12;
/** 渡口营无额外豁口，东侧原缺口已完全封墙 */
export const SUZI_CAMP_OPEN_BYPASS_EDGES: readonly number[] = [] as const;
export const SUZI_CAMP_OUTER_RADIUS_M = 26;

/** 锁定折线：东坡土垒要隘（14 顶点，源 layout-v4/camp-polylines.json 逐点改绑未改顶点；V13→V0 唯一 24m 正式寨门 gateHeadingDeg=270 正西直段，门心 (18.914,56)；南侧 +Z 廊道为迂回道非门） */
export const EAST_PASS_POLYLINE_VERTS: readonly PolylinePoint[] = [
  { x: 18.914, z: 44.0 },
  { x: 21.868, z: 34.335 },
  { x: 29.224, z: 27.108 },
  { x: 36.421, z: 25.671 },
  { x: 43.39, z: 29.241 },
  { x: 50.215, z: 35.315 },
  { x: 53.047, z: 49.432 },
  { x: 53.896, z: 64.108 },
  { x: 50.016, z: 79.174 },
  { x: 42.738, z: 85.291 },
  { x: 35.64, z: 86.428 },
  { x: 28.935, z: 83.005 },
  { x: 22.481, z: 77.266 },
  { x: 18.914, z: 68.0 }
] as const;

export const EAST_PASS_GATE_EDGE_INDEX = 13;
/** 东坡南侧 +Z 廊道迂回道（边 [7, 8, 9, 10, 11, 12]，非寨门：无 isGate、无门扇、不触发 GATE_MAX_ABREAST、不封鹿角） */
export const EAST_PASS_OPEN_BYPASS_EDGES: readonly number[] = [7, 8, 9, 10, 11, 12] as const;
export const EAST_PASS_OUTER_RADIUS_M = 30;

/** 计算折线单条边的外法向、切向与 Three.js 朝向标架 */
export function computePolylineEdgeFrame(
  verts: readonly PolylinePoint[],
  edgeIndex: number,
  center: PolylinePoint,
): PolylineEdgeFrame {
  const n = verts.length;
  const a = verts[((edgeIndex % n) + n) % n];
  const b = verts[(((edgeIndex + 1) % n) + n) % n];
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = Math.hypot(dx, dz) || 1;
  const tx = dx / length;
  const tz = dz / length;
  const midX = (a.x + b.x) * 0.5;
  const midZ = (a.z + b.z) * 0.5;

  let nx = dz / length;
  let nz = -dx / length;
  if ((midX - center.x) * nx + (midZ - center.z) * nz < 0) {
    nx = -nx;
    nz = -nz;
  }
  const yaw = Math.atan2(nx, nz);
  return {
    ax: a.x,
    az: a.z,
    bx: b.x,
    bz: b.z,
    midX,
    midZ,
    length,
    tx,
    tz,
    nx,
    nz,
    rx: nz,
    rz: -nx,
    yaw,
  };
}

/** 射线法判断点 (x, z) 是否位于闭折线多边形内部 */
export function pointInPolygonXZ(
  verts: readonly PolylinePoint[],
  x: number,
  z: number,
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z) || verts.length < 3) return false;
  let inside = false;
  for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
    const xi = verts[i].x;
    const zi = verts[i].z;
    const xj = verts[j].x;
    const zj = verts[j].z;
    const intersects =
      zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/** 点 (px, pz) 到线段 AB 的欧氏距离 */
export function distanceToSegmentXZ(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq <= 1e-8) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq));
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
}

/** 点 (x, z) 到闭折线墙线的有符号距离（营外 > 0，营内 < 0，墙线 = 0） */
export function signedDistanceToPolylineXZ(
  verts: readonly PolylinePoint[],
  x: number,
  z: number,
): number {
  if (!Number.isFinite(x) || !Number.isFinite(z) || verts.length < 3) return Infinity;
  let minD = Infinity;
  for (let i = 0; i < verts.length; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % verts.length];
    const d = distanceToSegmentXZ(x, z, a.x, a.z, b.x, b.z);
    if (d < minD) minD = d;
  }
  return pointInPolygonXZ(verts, x, z) ? -minD : minD;
}

/** 判断点 (x, z) 是否位于折线营墙外 8–18m 鹿角拒马带内 */
export function isInPolylineAbatisBand(
  verts: readonly PolylinePoint[],
  x: number,
  z: number,
): boolean {
  const d = signedDistanceToPolylineXZ(verts, x, z);
  return d >= FORT_ABATIS_BAND_MIN_M && d <= FORT_ABATIS_BAND_MAX_M;
}

/** 兼容签名：判断点 (x, z) 是否位于墙外 8–18m 鹿角拒马带内（半径模式兜底） */
export function isInAbatisBand(
  centerX: number,
  centerZ: number,
  palisadeRadius: number,
  x: number,
  z: number,
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  const dist = Math.hypot(x - centerX, z - centerZ);
  return (
    dist >= palisadeRadius + FORT_ABATIS_BAND_MIN_M &&
    dist <= palisadeRadius + FORT_ABATIS_BAND_MAX_M
  );
}

/** 判断点 (x, z) 是否落入指定正式寨门边（V0→V1）的 24m 净空廊道 */
export function isPointInGateEdgeCorridor(
  verts: readonly PolylinePoint[],
  gateEdgeIndex: number,
  center: PolylinePoint,
  x: number,
  z: number,
  clearanceWidthM = FORT_GATE_CLEARANCE_M,
  extraHalfWidthM = 0,
  innerDepthM = 6,
  outerDepthM = 24,
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z) || verts.length < 3) return false;
  const frame = computePolylineEdgeFrame(verts, gateEdgeIndex, center);
  const dx = x - frame.midX;
  const dz = z - frame.midZ;
  const along = dx * frame.nx + dz * frame.nz;
  if (along < -innerDepthM || along > outerDepthM) return false;
  const lat = Math.abs(dx * frame.tx + dz * frame.tz);
  return lat <= clearanceWidthM * 0.5 + extraHalfWidthM;
}

/**
 * 判断点 (x, z) 是否落入正式寨门（唯一 V0→V1）24m 净空廊道。
 * 严格不包含东坡南侧天然缓坡迂回道（迂回道非寨门）。
 */
export function isInsideFortGateClearance(
  camp: CampDressingDef,
  x: number,
  z: number,
  clearanceWidthM = FORT_GATE_CLEARANCE_M,
  extraHalfWidthM = 0,
  innerDepthM = 6,
  outerDepthM = 24,
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return true;
  return isPointInGateEdgeCorridor(
    camp.polylineVerts,
    camp.gateEdgeIndex,
    { x: camp.cx, z: camp.cz },
    x,
    z,
    clearanceWidthM,
    extraHalfWidthM,
    innerDepthM,
    outerDepthM,
  );
}

/**
 * 判断点 (x, z) 是否落入东坡南侧天然缓坡迂回道（V2→V3→V4，非寨门）。
 * 仅用于排除鹿角与大树阻塞，保证 120 辽东轻骑抄后畅通无阻；不得视为门道。
 */
export function isInsideCampBypassCorridor(
  camp: CampDressingDef,
  x: number,
  z: number,
  extraHalfWidthM = 2.0,
  innerDepthM = 6,
  outerDepthM = 26,
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  const bypass = camp.openBypassEdgeIndices;
  if (bypass.length === 0) return false;
  const verts = camp.polylineVerts;
  const n = verts.length;
  const firstIdx = bypass[0];
  const lastIdx = bypass[bypass.length - 1];
  const a = verts[((firstIdx % n) + n) % n];
  const b = verts[(((lastIdx + 1) % n) + n) % n];
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const span = Math.hypot(dx, dz) || 1;
  const tx = dx / span;
  const tz = dz / span;
  const midX = (a.x + b.x) * 0.5;
  const midZ = (a.z + b.z) * 0.5;
  let nx = dz / span;
  let nz = -dx / span;
  if ((midX - camp.cx) * nx + (midZ - camp.cz) * nz < 0) {
    nx = -nx;
    nz = -nz;
  }
  const rx = x - midX;
  const rz = z - midZ;
  const along = rx * nx + rz * nz;
  if (along < -innerDepthM || along > outerDepthM) return false;
  const lat = Math.abs(rx * tx + rz * tz);
  return lat <= span * 0.5 + extraHalfWidthM;
}

/** 综合查询：点 (x, z) 是否允许布置外围鹿角（在折线墙外 8–18m 带内且避开正式寨门 24m 与东坡南侧迂回道） */
export function isValidAbatisPlacement(
  camp: CampDressingDef,
  x: number,
  z: number,
  extraGateMarginM = 0,
): boolean {
  return (
    isInPolylineAbatisBand(camp.polylineVerts, x, z) &&
    !isInsideFortGateClearance(camp, x, z, FORT_GATE_CLEARANCE_M, extraGateMarginM, 6, 26) &&
    !isInsideCampBypassCorridor(camp, x, z, 2.5 + extraGateMarginM, 6, 26)
  );
}
