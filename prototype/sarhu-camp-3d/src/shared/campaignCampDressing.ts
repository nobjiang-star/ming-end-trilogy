/**
 * 第一关两座折线野战营寨的内部布置与巡逻路点（2026-12-05 折线返工锁定）。
 * 视觉合批由 campaignFortBatches / campaignLandmarks 消费；VFX 篝火点与守军巡逻共用同一份坐标。
 */
import {
  EAST_PASS_GATE_EDGE_INDEX,
  EAST_PASS_OPEN_BYPASS_EDGES,
  EAST_PASS_OUTER_RADIUS_M,
  EAST_PASS_PALISADE_RADIUS_M,
  EAST_PASS_POLYLINE_VERTS,
  FORT_GATE_CLEARANCE_M,
  SUZI_CAMP_GATE_EDGE_INDEX,
  SUZI_CAMP_OPEN_BYPASS_EDGES,
  SUZI_CAMP_OUTER_RADIUS_M,
  SUZI_CAMP_PALISADE_RADIUS_M,
  SUZI_CAMP_POLYLINE_VERTS,
  computePolylineEdgeFrame,
  isInsideFortGateClearance,
  type PolylinePoint,
} from './campaignFortProfile';
import { LEVEL1_CAPTURE_POINTS, LEVEL1_FORT_EAST_PASS, LEVEL1_FORT_SUZI_CAMP } from './level1Campaign';

export interface CampDressingSpot {
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly scale: number;
}

export interface CampDressingDef {
  readonly id: string;
  readonly fortId: string;
  readonly label: string;
  readonly cx: number;
  readonly cz: number;
  /** 兼容参考半径（实际围墙以 polylineVerts 为准） */
  readonly palisadeRadius: number;
  /** 折线外接包络半径（用于绕营与空间剔除） */
  readonly outerRadius: number;
  /** 锁定折线顶点表（精确复制自 locked-polylines.json） */
  readonly polylineVerts: readonly PolylinePoint[];
  /** 唯一 24m 正式寨门所在折线边下标（V0→V1） */
  readonly gateEdgeIndex: number;
  /** 非寨门天然豁口边下标（东坡南侧天然缓坡迂回道；渡口营为空） */
  readonly openBypassEdgeIndices: readonly number[];
  /** 唯一正式寨门外法向朝向角（仅正式门，不含东坡南侧迂回道） */
  readonly gateAngles: readonly number[];
  readonly gateHalfWidthRad: number;
  readonly tents: readonly CampDressingSpot[];
  readonly campfires: readonly CampDressingSpot[];
  readonly weaponRacks: readonly CampDressingSpot[];
  readonly hitchingPosts: readonly CampDressingSpot[];
  readonly grainCarts: readonly CampDressingSpot[];
  readonly bannerPoles: readonly CampDressingSpot[];
  readonly patrolWaypoints: readonly { x: number; z: number }[];
}

function polar(cx: number, cz: number, radius: number, angle: number): { x: number; z: number } {
  return { x: cx + Math.cos(angle) * radius, z: cz + Math.sin(angle) * radius };
}

function loopPoints(
  cx: number,
  cz: number,
  radius: number,
  count: number,
  phase = 0.18,
): { x: number; z: number }[] {
  const pts: { x: number; z: number }[] = [];
  for (let i = 0; i < count; i++) {
    const a = phase + (i / count) * Math.PI * 2;
    pts.push(polar(cx, cz, radius, a));
  }
  return pts;
}

const ford = LEVEL1_CAPTURE_POINTS[0];
const pass = LEVEL1_CAPTURE_POINTS[1];

const suziGateFrame = computePolylineEdgeFrame(
  SUZI_CAMP_POLYLINE_VERTS,
  SUZI_CAMP_GATE_EDGE_INDEX,
  { x: ford.x, z: ford.z },
);
const eastGateFrame = computePolylineEdgeFrame(
  EAST_PASS_POLYLINE_VERTS,
  EAST_PASS_GATE_EDGE_INDEX,
  { x: pass.x, z: pass.z },
);

export const CAMPAIGN_CAMP_DRESSING: readonly CampDressingDef[] = [
  {
    id: 'dressing_suzi_palisade_camp',
    fortId: LEVEL1_FORT_SUZI_CAMP,
    label: '木栅渡口营',
    cx: ford.x,
    cz: ford.z,
    palisadeRadius: SUZI_CAMP_PALISADE_RADIUS_M,
    outerRadius: SUZI_CAMP_OUTER_RADIUS_M,
    polylineVerts: SUZI_CAMP_POLYLINE_VERTS,
    gateEdgeIndex: SUZI_CAMP_GATE_EDGE_INDEX,
    openBypassEdgeIndices: SUZI_CAMP_OPEN_BYPASS_EDGES,
    gateAngles: [Math.atan2(suziGateFrame.nz, suziGateFrame.nx)],
    gateHalfWidthRad: 0.65,
    // 营内最低配置：1 主帐 + 至少 2 兵帐 + 2 粮堆，落在折线内侧且避开 V0→V1 正式门道
    tents: [
      { x: -114.5, z: 22.5, yaw: 0.78, scale: 1.24 },
      { x: -116.5, z: 12.5, yaw: 1.42, scale: 1.16 },
      { x: -107.0, z: 29.0, yaw: -0.35, scale: 1.14 },
      { x: -113.0, z: 6.0, yaw: 2.35, scale: 1.16 },
      { x: -97.0, z: 27.5, yaw: -0.82, scale: 1.12 },
    ],
    campfires: [
      { x: -105.0, z: 15.0, yaw: 0, scale: 1.2 },
      { x: -111.5, z: 21.0, yaw: 0.8, scale: 1.14 },
      { x: -106.0, z: 22.5, yaw: 0.3, scale: 1.08 },
    ],
    weaponRacks: [
      { x: -104.0, z: 10.5, yaw: 0.78, scale: 1 },
      { x: -100.5, z: 20.5, yaw: -0.78, scale: 1 },
    ],
    hitchingPosts: [
      { x: -111.0, z: 11.5, yaw: 0.45, scale: 1 },
      { x: -102.5, z: 25.5, yaw: 1.95, scale: 1 },
    ],
    grainCarts: [
      { x: -109.5, z: 27.0, yaw: 0.62, scale: 1 },
      { x: -117.5, z: 17.5, yaw: 1.15, scale: 1 },
    ],
    bannerPoles: [
      { x: -104.5, z: 4.5, yaw: suziGateFrame.yaw, scale: 1 },
      { x: -115.0, z: 1.0, yaw: Math.PI, scale: 1 },
      { x: -112.5, z: 20.5, yaw: 0.78, scale: 1 },
    ],
    patrolWaypoints: loopPoints(ford.x, ford.z, 8.2, 6, 0.22),
  },
  {
    id: 'dressing_east_pass_earthwork',
    fortId: LEVEL1_FORT_EAST_PASS,
    label: '东坡土垒要隘',
    cx: pass.x,
    cz: pass.z,
    palisadeRadius: EAST_PASS_PALISADE_RADIUS_M,
    outerRadius: EAST_PASS_OUTER_RADIUS_M,
    polylineVerts: EAST_PASS_POLYLINE_VERTS,
    gateEdgeIndex: EAST_PASS_GATE_EDGE_INDEX,
    openBypassEdgeIndices: EAST_PASS_OPEN_BYPASS_EDGES,
    gateAngles: [Math.atan2(eastGateFrame.nz, eastGateFrame.nx)],
    gateHalfWidthRad: 0.55,
    // 帐篷与内件偏北/西内侧，南侧天然缓坡迂回道（V2→V3→V4）彻底留空
    tents: [
      { x: 33.0, z: 42.0, yaw: 1.55, scale: 1.3 },
      { x: 27.5, z: 50.0, yaw: 1.48, scale: 1.2 },
      { x: 41.5, z: 41.0, yaw: 2.35, scale: 1.16 },
      { x: 27.0, z: 62.5, yaw: 1.22, scale: 1.18 },
      { x: 36.5, z: 36.5, yaw: 0.25, scale: 1.14 },
    ],
    campfires: [
      { x: 39.5, z: 53.0, yaw: 0.2, scale: 1.2 },
      { x: 32.0, z: 59.5, yaw: 1.1, scale: 1.14 },
      { x: 37.5, z: 61.5, yaw: 0.5, scale: 1.1 },
    ],
    weaponRacks: [
      { x: 45.5, z: 51.0, yaw: eastGateFrame.yaw, scale: 1 },
      { x: 45.0, z: 62.0, yaw: eastGateFrame.yaw, scale: 1 },
    ],
    hitchingPosts: [
      { x: 29.5, z: 44.5, yaw: 0.9, scale: 1 },
      { x: 28.5, z: 56.5, yaw: 1.55, scale: 1 },
      { x: 42.5, z: 46.5, yaw: 2.1, scale: 1 },
    ],
    grainCarts: [
      { x: 39.0, z: 38.5, yaw: 1.35, scale: 1 },
      { x: 26.5, z: 55.5, yaw: 0.35, scale: 1 },
    ],
    bannerPoles: [
      { x: 48.5, z: 49.0, yaw: eastGateFrame.yaw, scale: 1 },
      { x: 47.0, z: 68.0, yaw: eastGateFrame.yaw, scale: 1 },
      { x: 34.5, z: 45.0, yaw: 1.55, scale: 1 },
    ],
    patrolWaypoints: loopPoints(pass.x, pass.z, 9.6, 6, 0.3),
  },
];

export const CAMPAIGN_CAMPFIRE_SPOTS: readonly { x: number; z: number }[] =
  CAMPAIGN_CAMP_DRESSING.flatMap((camp) => camp.campfires.map((f) => ({ x: f.x, z: f.z })));

/**
 * 判断点 (x, z) 是否位于该寨唯一正式寨门（V0→V1）的 24m 通道内。
 * 东坡南侧天然缓坡迂回道不属于门道，恒返回 false。
 */
export function isCampGateLane(
  camp: CampDressingDef,
  x: number,
  z: number,
  extraHalfWidthRad = 0,
): boolean {
  const extraWidthM = Math.max(0, extraHalfWidthRad) * 14.0;
  return isInsideFortGateClearance(
    camp,
    x,
    z,
    FORT_GATE_CLEARANCE_M,
    extraWidthM,
    8,
    12,
  );
}
