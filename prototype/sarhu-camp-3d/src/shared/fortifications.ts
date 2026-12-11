/** Shared fort queries and the two Level 1 field works (earth palisade / earthwork only). */
import {
  EAST_PASS_GATE_EDGE_INDEX,
  EAST_PASS_GATE_HALF_WIDTH_RAD,
  EAST_PASS_OPEN_BYPASS_EDGES,
  EAST_PASS_OUTER_RADIUS_M,
  EAST_PASS_PALISADE_RADIUS_M,
  EAST_PASS_POLYLINE_VERTS,
  FORT_ABATIS_BAND_MAX_M,
  FORT_ABATIS_BAND_MIN_M,
  FORT_GATE_CLEARANCE_M,
  FORT_PLATFORM_HEIGHT_M,
  FORT_RAMPART_WIDTH_M,
  FORT_RAMP_ANGLE_DEG,
  FORT_RAMP_RUN_M,
  FORT_RAMP_WIDTH_M,
  FORT_TOWER_DECK_HEIGHT_M,
  FORT_TOWER_DEFAULT_GARRISON,
  FORT_TOWER_MAX_GARRISON,
  FORT_TOWER_MAX_HEIGHT_M,
  FORT_WALL_TOP_HEIGHT_M,
  SUZI_CAMP_GATE_EDGE_INDEX,
  SUZI_CAMP_GATE_HALF_WIDTH_RAD,
  SUZI_CAMP_OPEN_BYPASS_EDGES,
  SUZI_CAMP_OUTER_RADIUS_M,
  SUZI_CAMP_PALISADE_RADIUS_M,
  SUZI_CAMP_POLYLINE_VERTS,
  computePolylineEdgeFrame,
  isInAbatisBand,
  isInPolylineAbatisBand,
  isInsideCampBypassCorridor,
  isInsideFortGateClearance,
  isValidAbatisPlacement,
  pointInPolygonXZ,
  type PolylinePoint,
} from './campaignFortProfile';
import type { Faction, ScenarioId, Vec2 } from './contracts';
import {
  LEVEL1_CAPTURE_POINTS,
  LEVEL1_FORT_EAST_PASS,
  LEVEL1_FORT_SUZI_CAMP,
} from './level1Campaign';
import {
  sarhuHunRiverCenterZ,
  sarhuIsDeepWater,
  sarhuIsInFord,
  sarhuSuziRiverCenterX,
} from './sarhuTerrain';

export {
  EAST_PASS_GATE_EDGE_INDEX,
  EAST_PASS_GATE_HALF_WIDTH_RAD,
  EAST_PASS_OPEN_BYPASS_EDGES,
  EAST_PASS_OUTER_RADIUS_M,
  EAST_PASS_PALISADE_RADIUS_M,
  EAST_PASS_POLYLINE_VERTS,
  FORT_ABATIS_BAND_MAX_M,
  FORT_ABATIS_BAND_MIN_M,
  FORT_GATE_CLEARANCE_M,
  FORT_PLATFORM_HEIGHT_M,
  FORT_RAMPART_WIDTH_M,
  FORT_RAMP_ANGLE_DEG,
  FORT_RAMP_RUN_M,
  FORT_RAMP_WIDTH_M,
  FORT_TOWER_DECK_HEIGHT_M,
  FORT_TOWER_DEFAULT_GARRISON,
  FORT_TOWER_MAX_GARRISON,
  FORT_TOWER_MAX_HEIGHT_M,
  FORT_WALL_TOP_HEIGHT_M,
  SUZI_CAMP_GATE_EDGE_INDEX,
  SUZI_CAMP_GATE_HALF_WIDTH_RAD,
  SUZI_CAMP_OPEN_BYPASS_EDGES,
  SUZI_CAMP_OUTER_RADIUS_M,
  SUZI_CAMP_PALISADE_RADIUS_M,
  SUZI_CAMP_POLYLINE_VERTS,
  isInAbatisBand,
  isInPolylineAbatisBand,
  isInsideCampBypassCorridor,
  isInsideFortGateClearance,
  isValidAbatisPlacement,
};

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
  /** 是否为箭台台面槽（6.50m，触发 TOWER_RANGE_MUL = 1.38） */
  isTower?: boolean;
}

export interface WallSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  thickness: number;
  height: number;
  isGate?: boolean;
  /** 对应折线边下标（0 = V0→V1 正式寨门） */
  edgeIndex?: number;
  fortId: string;
}

export interface TowerSlot {
  x: number;
  z: number;
  /** 箭台台面高（6.50m，总高帽 ≤7.50m） */
  yOffset: number;
  maxHeight: number;
  facing: number;
  cap: number;
  maxCap: number;
  fortId: string;
}

export interface RampLaneDef {
  wallArcIndex: number;
  foot: Vec2;
  top: Vec2;
  width: number;
  runLength: number;
  angleDeg: number;
  yOffset: number;
  facing: number;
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
  /** 锁定折线顶点表（非圆形） */
  polylineVerts?: readonly Vec2[];
  /** 唯一 24m 正式寨门边下标 */
  gateEdgeIndex?: number;
  /** 非寨门天然豁口边下标（如东坡南侧迂回道） */
  openBypassEdgeIndices?: readonly number[];
  /** 箭台占位（台面 6.50m、总高帽 ≤7.50m、默认驻 20 / 上限 24） */
  towerSlots?: TowerSlot[];
  /** 主墙内侧登墙坡道元数据（倾角 18°、宽 3.6m、水平投影 ≈9.23m） */
  rampLanes?: RampLaneDef[];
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

function pushPolylineWallAndSlots(
  segs: WallSegment[],
  slots: RampartSlot[],
  fortId: string,
  verts: readonly PolylinePoint[],
  center: PolylinePoint,
  gateEdgeIndex: number,
  openBypassEdges: readonly number[],
  thickness: number,
  height: number,
  yOffset: number,
): void {
  const bypassSet = new Set(openBypassEdges);
  const inset = thickness * 0.5;
  for (let e = 0; e < verts.length; e++) {
    if (bypassSet.has(e)) continue;
    const frame = computePolylineEdgeFrame(verts, e, center);
    if (e === gateEdgeIndex) {
      segs.push({
        ax: frame.ax,
        az: frame.az,
        bx: frame.bx,
        bz: frame.bz,
        thickness,
        height,
        isGate: true,
        edgeIndex: e,
        fortId,
      });
      continue;
    }

    segs.push({
      ax: frame.ax,
      az: frame.az,
      bx: frame.bx,
      bz: frame.bz,
      thickness,
      height,
      edgeIndex: e,
      fortId,
    });

    const slotCount = Math.max(2, Math.round(frame.length / 4.0));
    for (let i = 0; i < slotCount; i++) {
      const t = (i + 0.5) / slotCount;
      const wx = frame.ax + (frame.bx - frame.ax) * t;
      const wz = frame.az + (frame.bz - frame.az) * t;
      slots.push({
        x: wx - frame.nx * inset,
        z: wz - frame.nz * inset,
        yOffset,
        facing: frame.yaw,
        fortId,
        coverCos: 0.72,
      });
    }
  }
}

function pushPolylineEdgeRamp(
  rampPoints: Vec2[],
  rampLanes: RampLaneDef[],
  slots: RampartSlot[],
  fortId: string,
  wallArcIndex: number,
  verts: readonly PolylinePoint[],
  edgeIndex: number,
  t: number,
  center: PolylinePoint,
): void {
  const frame = computePolylineEdgeFrame(verts, edgeIndex, center);
  const inset = FORT_RAMPART_WIDTH_M * 0.5;
  const wx = frame.ax + (frame.bx - frame.ax) * t;
  const wz = frame.az + (frame.bz - frame.az) * t;
  const top: Vec2 = {
    x: wx - frame.nx * inset,
    z: wz - frame.nz * inset,
  };
  const foot: Vec2 = {
    x: top.x - frame.nx * FORT_RAMP_RUN_M,
    z: top.z - frame.nz * FORT_RAMP_RUN_M,
  };
  rampPoints.push(foot);
  rampLanes.push({
    wallArcIndex,
    foot,
    top,
    width: FORT_RAMP_WIDTH_M,
    runLength: FORT_RAMP_RUN_M,
    angleDeg: FORT_RAMP_ANGLE_DEG,
    yOffset: FORT_PLATFORM_HEIGHT_M,
    // +Z 为上坡方向（由坡脚指向马道台面）
    facing: Math.atan2(top.x - foot.x, top.z - foot.z),
  });
  slots.push({
    x: top.x,
    z: top.z,
    yOffset: FORT_PLATFORM_HEIGHT_M,
    facing: frame.yaw,
    fortId,
    coverCos: 0.72,
  });
}

function makePolylineTowerSlot(
  fortId: string,
  verts: readonly PolylinePoint[],
  edgeIndex: number,
  t: number,
  center: PolylinePoint,
): TowerSlot {
  const frame = computePolylineEdgeFrame(verts, edgeIndex, center);
  const inset = FORT_RAMPART_WIDTH_M * 0.5;
  const wx = frame.ax + (frame.bx - frame.ax) * t;
  const wz = frame.az + (frame.bz - frame.az) * t;
  return {
    x: wx - frame.nx * inset,
    z: wz - frame.nz * inset,
    yOffset: FORT_TOWER_DECK_HEIGHT_M,
    maxHeight: FORT_TOWER_MAX_HEIGHT_M,
    facing: frame.yaw,
    cap: FORT_TOWER_DEFAULT_GARRISON,
    maxCap: FORT_TOWER_MAX_GARRISON,
    fortId,
  };
}

function buildSuziPalisadeCamp(): FortificationDef {
  const point = LEVEL1_CAPTURE_POINTS[0];
  const center: Vec2 = { x: point.x, z: point.z };
  const verts = SUZI_CAMP_POLYLINE_VERTS;
  const gateFrame = computePolylineEdgeFrame(verts, SUZI_CAMP_GATE_EDGE_INDEX, center);
  const height = FORT_WALL_TOP_HEIGHT_M;
  const thickness = FORT_RAMPART_WIDTH_M;
  const wallSegs: WallSegment[] = [];
  const slots: RampartSlot[] = [];
  const rampPoints: Vec2[] = [];
  const rampLanes: RampLaneDef[] = [];

  // 13 折点闭折线：V12→V0 为唯一 24m 正式寨门（isGate=true），原东侧缺口已封闭
  pushPolylineWallAndSlots(
    wallSegs,
    slots,
    LEVEL1_FORT_SUZI_CAMP,
    verts,
    center,
    SUZI_CAMP_GATE_EDGE_INDEX,
    SUZI_CAMP_OPEN_BYPASS_EDGES,
    thickness,
    height,
    FORT_PLATFORM_HEIGHT_M,
  );

  // 两段主墙连续段各自配置 ≥2 条 3.6m / 18° 内侧登墙坡
  pushPolylineEdgeRamp(rampPoints, rampLanes, slots, LEVEL1_FORT_SUZI_CAMP, 0, verts, 3, 0.5, center);
  pushPolylineEdgeRamp(rampPoints, rampLanes, slots, LEVEL1_FORT_SUZI_CAMP, 0, verts, 4, 0.5, center);
  pushPolylineEdgeRamp(rampPoints, rampLanes, slots, LEVEL1_FORT_SUZI_CAMP, 1, verts, 7, 0.28, center);
  pushPolylineEdgeRamp(rampPoints, rampLanes, slots, LEVEL1_FORT_SUZI_CAMP, 1, verts, 7, 0.72, center);
  pushPolylineEdgeRamp(rampPoints, rampLanes, slots, LEVEL1_FORT_SUZI_CAMP, 1, verts, 10, 0.5, center);

  // 北侧 1 座箭台（+Z 南：北缘取低 z 边；台面 6.50m、总高帽 ≤7.50m、默认驻 20 人）
  const towerSlots: TowerSlot[] = [
    makePolylineTowerSlot(LEVEL1_FORT_SUZI_CAMP, verts, 2, 0.5, center),
  ];

  return {
    id: LEVEL1_FORT_SUZI_CAMP,
    name: '木栅渡口营',
    scenario: 'sarhu',
    faction: 'laterjin',
    kind: 'earth_palisade',
    center,
    radius: SUZI_CAMP_OUTER_RADIUS_M,
    wallHeight: height,
    facing: gateFrame.yaw,
    maxHp: 0,
    polylineVerts: verts.map((v) => ({ x: v.x, z: v.z })),
    gateEdgeIndex: SUZI_CAMP_GATE_EDGE_INDEX,
    openBypassEdgeIndices: [...SUZI_CAMP_OPEN_BYPASS_EDGES],
    rampPoints,
    wallSegments: wallSegs,
    rampartSlots: slots,
    towerSlots,
    rampLanes,
    description: '苏子河东岸 13 折点木栅野战营垒（3.00m台基/5.20m墙顶/2.40m马道/北侧1箭台），唯一 24m 正式寨门开在 V12→V0（gateHeadingDeg=270），东侧缺口已封闭。',
  };
}

function buildEastPassEarthwork(): FortificationDef {
  const point = LEVEL1_CAPTURE_POINTS[1];
  const center: Vec2 = { x: point.x, z: point.z };
  const verts = EAST_PASS_POLYLINE_VERTS;
  const gateFrame = computePolylineEdgeFrame(verts, EAST_PASS_GATE_EDGE_INDEX, center);
  const height = FORT_WALL_TOP_HEIGHT_M;
  const thickness = FORT_RAMPART_WIDTH_M;
  const wallSegs: WallSegment[] = [];
  const slots: RampartSlot[] = [];
  const rampPoints: Vec2[] = [];
  const rampLanes: RampLaneDef[] = [];

  // 14 折点折线：V13→V0 为唯一 24m 正式寨门（isGate=true），南侧 +Z 廊道 bypass 留空作迂回道（非寨门）
  pushPolylineWallAndSlots(
    wallSegs,
    slots,
    LEVEL1_FORT_EAST_PASS,
    verts,
    center,
    EAST_PASS_GATE_EDGE_INDEX,
    EAST_PASS_OPEN_BYPASS_EDGES,
    thickness,
    height,
    FORT_PLATFORM_HEIGHT_M,
  );

  // 两段主墙连续段各自配置 ≥2 条 3.6m / 18° 内侧登墙坡
  pushPolylineEdgeRamp(rampPoints, rampLanes, slots, LEVEL1_FORT_EAST_PASS, 0, verts, 1, 0.45, center);
  pushPolylineEdgeRamp(rampPoints, rampLanes, slots, LEVEL1_FORT_EAST_PASS, 0, verts, 1, 0.8, center);
  // Gate1：坡跑 ≈9.23m 后，原边 5/6 坡脚过近占领圈、边 8 落在南 bypass；arc1 改挂边 2/3/4
  pushPolylineEdgeRamp(rampPoints, rampLanes, slots, LEVEL1_FORT_EAST_PASS, 1, verts, 2, 0.5, center);
  pushPolylineEdgeRamp(rampPoints, rampLanes, slots, LEVEL1_FORT_EAST_PASS, 1, verts, 3, 0.5, center);
  pushPolylineEdgeRamp(rampPoints, rampLanes, slots, LEVEL1_FORT_EAST_PASS, 1, verts, 4, 0.5, center);

  // 东坡 2 座箭台：夹峙正西正式门（gateEdge 13）两侧；南侧迂回道留空
  const towerSlots: TowerSlot[] = [
    makePolylineTowerSlot(LEVEL1_FORT_EAST_PASS, verts, 12, 0.55, center),
    makePolylineTowerSlot(LEVEL1_FORT_EAST_PASS, verts, 0, 0.45, center),
  ];

  return {
    id: LEVEL1_FORT_EAST_PASS,
    name: '东坡土垒要隘',
    scenario: 'sarhu',
    faction: 'laterjin',
    kind: 'earthwork_redoubt',
    center,
    radius: EAST_PASS_OUTER_RADIUS_M,
    wallHeight: height,
    facing: gateFrame.yaw,
    maxHp: 0,
    polylineVerts: verts.map((v) => ({ x: v.x, z: v.z })),
    gateEdgeIndex: EAST_PASS_GATE_EDGE_INDEX,
    openBypassEdgeIndices: [...EAST_PASS_OPEN_BYPASS_EDGES],
    rampPoints,
    wallSegments: wallSegs,
    rampartSlots: slots,
    towerSlots,
    rampLanes,
    description: '东坡 10 折点土垒野战要隘（3.00m台基/5.20m墙顶/2.40m马道/双箭台），唯一 24m 正式寨门开在 V12→V0（gateHeadingDeg=270），南侧留空天然缓坡迂回道（非寨门）。',
  };
}

const FORTIFICATIONS: Record<ScenarioId, readonly FortificationDef[]> = {
  sarhu: [buildSuziPalisadeCamp(), buildEastPassEarthwork()],
  training: [],
};

function getList(scenario: ScenarioId): readonly FortificationDef[] {
  return FORTIFICATIONS[scenario];
}

export function getFortificationsForScenario(scenario: ScenarioId): FortificationDef[] {
  return getList(scenario).map((f) => ({ ...f }));
}

export type FortClickHitKind = 'wall' | 'interior_or_ramp' | null;

/**
 * 右键工事命中判定（供输入层区分：右键营墙/马道/箭台登墙，Shift+右键营内地面/斜坡脚下墙）。
 */
export function hitTestFortificationForOrder(
  fort: FortificationDef,
  x: number,
  z: number,
): FortClickHitKind {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;

  // 1. 箭台台面命中
  if (fort.towerSlots) {
    for (let i = 0; i < fort.towerSlots.length; i++) {
      const tw = fort.towerSlots[i];
      if (Math.hypot(x - tw.x, z - tw.z) <= 5.2) return 'wall';
    }
  }

  // 2. 营墙非门段 / 夯土马道命中
  for (let s = 0; s < fort.wallSegments.length; s++) {
    const seg = fort.wallSegments[s];
    if (seg.isGate) continue;
    const hit = distPointToSegmentSq(x, z, seg.ax, seg.az, seg.bx, seg.bz);
    const tol = seg.thickness * 0.5 + 3.4;
    if (hit.distSq <= tol * tol) return 'wall';
  }
  for (let k = 0; k < fort.rampartSlots.length; k++) {
    const sl = fort.rampartSlots[k];
    if (Math.hypot(x - sl.x, z - sl.z) <= 3.2) return 'wall';
  }

  // 3. 内侧斜坡脚或营内地面命中（用于 Shift+右键下墙，不误占普通追加路点）
  if (fort.rampLanes) {
    for (let r = 0; r < fort.rampLanes.length; r++) {
      const lane = fort.rampLanes[r];
      if (Math.hypot(x - lane.foot.x, z - lane.foot.z) <= 6.5) return 'interior_or_ramp';
      const proj = distPointToSegmentSq(x, z, lane.foot.x, lane.foot.z, lane.top.x, lane.top.z);
      if (proj.distSq <= 4.2 * 4.2) return 'interior_or_ramp';
    }
  }
  for (let r = 0; r < fort.rampPoints.length; r++) {
    const rp = fort.rampPoints[r];
    if (Math.hypot(x - rp.x, z - rp.z) <= 6.5) return 'interior_or_ramp';
  }
  if (fort.polylineVerts && pointInPolygonXZ(fort.polylineVerts, x, z)) {
    return 'interior_or_ramp';
  }
  return null;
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

    const slotRadius = fortId ? 2.8 : 1.95;

    // 0. 箭台台面占位优先承托（6.50m 台面）
    if (fort.towerSlots && fort.towerSlots.length > 0) {
      let bestTowerDistSq = Infinity;
      let bestTowerY = 0;
      for (let t = 0; t < fort.towerSlots.length; t++) {
        const tw = fort.towerSlots[t];
        const tdx = x - tw.x;
        const tdz = z - tw.z;
        const dSq = tdx * tdx + tdz * tdz;
        if (dSq < bestTowerDistSq) {
          bestTowerDistSq = dSq;
          bestTowerY = tw.yOffset;
        }
      }
      if (bestTowerDistSq <= slotRadius * slotRadius) {
        return bestTowerY;
      }
    }

    // 1. 优先匹配距离最近的城墙战位（马道栈桥/台基平台 3.00m）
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

    // 2. 若已明确隶属该堡垒且正在攀登内侧登墙坡（≤18°、宽 3.6m），优先沿坡点→槽位线性抬升
    if (fortId) {
      let bestRampY = 0;
      if (fort.rampLanes && fort.rampLanes.length > 0) {
        for (let r = 0; r < fort.rampLanes.length; r++) {
          const lane = fort.rampLanes[r];
          const halfW = Math.max(2.6, lane.width * 0.5);
          const proj = distPointToSegmentSq(x, z, lane.foot.x, lane.foot.z, lane.top.x, lane.top.z);
          if (proj.distSq <= halfW * halfW && proj.t > 0.005 && proj.t < 0.98) {
            const h = lane.yOffset * proj.t;
            if (h > bestRampY) bestRampY = h;
          }
        }
      }
      if (bestRampY > 0.01) return bestRampY;
    }

    if (bestSlotDistSq <= slotRadius * slotRadius) {
      return bestSlotY;
    }

    // 3. 兼容无 rampLanes 的旧式堡垒定义：沿 rampPoints→最近战位平滑过渡高程
    if (fortId && (!fort.rampLanes || fort.rampLanes.length === 0)) {
      let bestRampY = 0;
      for (let r = 0; r < fort.rampPoints.length; r++) {
        const rp = fort.rampPoints[r];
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
    }

    if (fortId) {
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
  friendlyFortIds?: ReadonlySet<string>,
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

      // 己方占领后可自由进出本营（渡口营东墙已封闭，否则夺营后无法出营赶赴东坡，Act2 红测会全灭）
      // 注意：仿真侧 fortDefs 是浅拷贝，须传 runtime owner 集合，不能读模块级 fort.faction
      if (friendlyFortIds && friendlyFortIds.has(fort.id)) continue;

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

function makeTowerDeckSlot(tw: TowerSlot, localIdx: number): RampartSlot {
  // 在 6.50m 箭台台面上按 5 列紧凑错排（最大半径 ≤ 2.1m），避免多兵重叠
  const cols = 5;
  const col = localIdx % cols;
  const row = Math.floor(localIdx / cols);
  const fwdX = Math.sin(tw.facing);
  const fwdZ = Math.cos(tw.facing);
  const rightX = Math.cos(tw.facing);
  const rightZ = -Math.sin(tw.facing);
  const lat = (col - 2) * 0.72 + (row % 2 === 1 ? 0.22 : -0.22);
  const depth = (1.5 - row) * 0.68;
  return {
    x: tw.x + rightX * lat + fwdX * depth,
    z: tw.z + rightZ * lat + fwdZ * depth,
    yOffset: tw.yOffset,
    facing: tw.facing,
    fortId: tw.fortId,
    coverCos: 0.85,
    isTower: true,
  };
}

function buildDoubleRankRampartPool(fort: FortificationDef): RampartSlot[] {
  // 夯土马道净宽 2.40m：沿非门墙段生成双排交错战位（前排贴女墙、后排错开偏航内退 0.9m），
  // 保证 80~132 人远程守军均可完整铺开在马道与箭台上而不悬空
  const front: RampartSlot[] = [];
  const back: RampartSlot[] = [];
  const nonGateSegs = fort.wallSegments.filter((s) => !s.isGate);
  const insetFront = FORT_RAMPART_WIDTH_M * 0.36;
  const insetBack = FORT_RAMPART_WIDTH_M * 0.78;

  if (nonGateSegs.length > 0 && fort.polylineVerts && fort.polylineVerts.length >= 3) {
    for (let s = 0; s < nonGateSegs.length; s++) {
      const seg = nonGateSegs[s];
      const dx = seg.bx - seg.ax;
      const dz = seg.bz - seg.az;
      const len = Math.hypot(dx, dz);
      if (len < 1.0) continue;
      let nx = dz / len;
      let nz = -dx / len;
      const midX = (seg.ax + seg.bx) * 0.5;
      const midZ = (seg.az + seg.bz) * 0.5;
      if ((midX - fort.center.x) * nx + (midZ - fort.center.z) * nz < 0) {
        nx = -nx;
        nz = -nz;
      }
      const yaw = Math.atan2(nx, nz);
      const countPerRank = Math.max(2, Math.round(len / 1.45)); // 加密马道双排，保证东坡 bypass 减墙后 132 人仍先填箭台默认 20×2 再上夯土马道
      for (let k = 0; k < countPerRank; k++) {
        const tFront = (k + 0.5) / countPerRank;
        const wxF = seg.ax + dx * tFront;
        const wzF = seg.az + dz * tFront;
        front.push({
          x: wxF - nx * insetFront,
          z: wzF - nz * insetFront,
          yOffset: FORT_PLATFORM_HEIGHT_M,
          facing: yaw,
          fortId: fort.id,
          coverCos: 0.76,
          isTower: false,
        });
        const tBack = clamp01((k + 0.82) / countPerRank);
        const wxB = seg.ax + dx * tBack;
        const wzB = seg.az + dz * tBack;
        back.push({
          x: wxB - nx * insetBack,
          z: wzB - nz * insetBack,
          yOffset: FORT_PLATFORM_HEIGHT_M,
          facing: yaw,
          fortId: fort.id,
          coverCos: 0.68,
          isTower: false,
        });
      }
    }
    return [...front, ...back];
  }

  // 兼容自定义/无折线堡垒：基于 rampartSlots 生成前后双排
  for (let i = 0; i < fort.rampartSlots.length; i++) {
    const sl = fort.rampartSlots[i];
    front.push({ ...sl, isTower: false });
    const fwdX = Math.sin(sl.facing);
    const fwdZ = Math.cos(sl.facing);
    const rightX = Math.cos(sl.facing);
    const rightZ = -Math.sin(sl.facing);
    back.push({
      x: sl.x - fwdX * 0.95 + rightX * 0.45,
      z: sl.z - fwdZ * 0.95 + rightZ * 0.45,
      yOffset: sl.yOffset,
      facing: sl.facing,
      fortId: sl.fortId,
      coverCos: Math.max(0.45, sl.coverCos * 0.9),
      isTower: false,
    });
  }
  return [...front, ...back];
}

/**
 * 为远程守军编队分配无重叠、无 NaN 的箭台 + 夯土马道 + 墙后预备队战位：
 *  1) 优先填满 fort.towerSlots（单座默认先填 cap=20，两座轮询均衡填充，yOffset=6.50m，isTower=true）；
 *  2) 余部铺满 2.40m 夯土马道双排交错槽（yOffset=3.00m，isTower=false）；
 *  3) 若仍有溢出，再将各箭台补满至上限 maxCap=24；
 *  4) 超过全部箭台与马道容量者，在城墙内侧脚下（yOffset=0）排成错位预备队，绝不悬空。
 */
export function computeRampartAssignments(
  fort: FortificationDef,
  count: number,
): RampartSlot[] {
  const n = Math.floor(count);
  const towers = fort.towerSlots ?? [];
  if (!Number.isFinite(n) || n <= 0 || (fort.rampartSlots.length === 0 && towers.length === 0)) {
    return [];
  }

  const out: RampartSlot[] = [];
  const towerUsed = new Int32Array(towers.length);

  // 1. 远程优先：各箭台轮询填至默认容量 cap=20
  if (towers.length > 0) {
    let progressed = true;
    while (out.length < n && progressed) {
      progressed = false;
      for (let t = 0; t < towers.length && out.length < n; t++) {
        const tw = towers[t];
        const defaultCap = Math.max(0, Math.min(tw.cap, tw.maxCap));
        if (towerUsed[t] < defaultCap) {
          out.push(makeTowerDeckSlot(tw, towerUsed[t]));
          towerUsed[t]++;
          progressed = true;
        }
      }
    }
  }

  // 2. 余部铺开至 2.40m 夯土马道双排交错槽
  const rampartPool = buildDoubleRankRampartPool(fort);
  if (out.length < n && rampartPool.length > 0) {
    const need = n - out.length;
    if (need <= rampartPool.length) {
      // 优先铺前排、再铺后排；单排内均匀采样铺开至整段马道
      const frontHalf = Math.ceil(rampartPool.length * 0.5);
      if (need <= frontHalf) {
        const step = frontHalf / need;
        for (let i = 0; i < need; i++) {
          const idx = Math.min(frontHalf - 1, Math.floor(i * step));
          out.push({ ...rampartPool[idx] });
        }
      } else {
        for (let i = 0; i < frontHalf; i++) {
          out.push({ ...rampartPool[i] });
        }
        const rem = need - frontHalf;
        const backCount = rampartPool.length - frontHalf;
        const step = backCount / rem;
        for (let i = 0; i < rem; i++) {
          const idx = frontHalf + Math.min(backCount - 1, Math.floor(i * step));
          out.push({ ...rampartPool[idx] });
        }
      }
    } else {
      for (let i = 0; i < rampartPool.length; i++) {
        out.push({ ...rampartPool[i] });
      }
    }
  }

  // 3. 仍未分配完时，将各箭台补满至 maxCap=24
  if (out.length < n && towers.length > 0) {
    let progressed = true;
    while (out.length < n && progressed) {
      progressed = false;
      for (let t = 0; t < towers.length && out.length < n; t++) {
        const tw = towers[t];
        if (towerUsed[t] < tw.maxCap) {
          out.push(makeTowerDeckSlot(tw, towerUsed[t]));
          towerUsed[t]++;
          progressed = true;
        }
      }
    }
  }

  // 4. 溢出兵员在城墙内侧地面（yOffset = 0）排成错位预备队纵列
  const reserveBase = fort.rampartSlots.length > 0 ? fort.rampartSlots : rampartPool;
  const reserveLen = reserveBase.length;
  let extra = 0;
  while (out.length < n && reserveLen > 0) {
    const baseIdx = extra % reserveLen;
    const tier = Math.floor(extra / reserveLen) + 1;
    const ref = reserveBase[baseIdx];
    const fwdX = Math.sin(ref.facing);
    const fwdZ = Math.cos(ref.facing);
    const rightX = Math.cos(ref.facing);
    const rightZ = -Math.sin(ref.facing);
    const backOffset = 3.4 + (tier - 1) * 1.45;
    const lateralStagger = (tier % 2 === 0 ? 1 : -1) * 0.42;
    out.push({
      x: ref.x - fwdX * backOffset + rightX * lateralStagger,
      z: ref.z - fwdZ * backOffset + rightZ * lateralStagger,
      yOffset: 0,
      facing: ref.facing,
      fortId: fort.id,
      coverCos: Math.max(0.25, ref.coverCos * 0.45),
      isTower: false,
    });
    extra++;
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
 * 仅当同岸无合适友军营垒时才跨河择垒并标记 crossesRiver = true。
 * 占领同步后优先以 fortStates.ownerFaction 为准，并兼容 candidateForts.faction。
 */
export function selectBestFriendlyFortForGarrison(
  scenario: ScenarioId,
  fromX: number,
  fromZ: number,
  fortStates?: readonly FortificationRuntimeState[],
  candidateForts?: readonly FortificationDef[],
): GarrisonFortSelection | null {
  const friendlyForts = (candidateForts ?? getList(scenario)).filter((f) => {
    const rt = fortStates?.find((fs) => fs.id === f.id);
    const owner = rt ? rt.ownerFaction : f.faction;
    return owner === 'ming';
  });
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
    // 【游戏平衡初值】，非史实测量值：跨河/浅滩惩罚 650m，确保同岸任意友军营垒严格优先于隔河营垒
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
