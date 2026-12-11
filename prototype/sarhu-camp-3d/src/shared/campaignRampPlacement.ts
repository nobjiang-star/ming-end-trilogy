/**
 * 登墙坡布置诊断：直墙判定、水平 OBB 相交、门/bypass 禁挂。
 * 整改二预备 —— 只断言/报告，不自动挪坡（避免砸 80/10s 与 Act2）。
 */
import {
  FORT_GATE_CLEARANCE_M,
  FORT_RAMP_RUN_M,
  FORT_RAMP_WIDTH_M,
  FORT_RAMPART_WIDTH_M,
  computePolylineEdgeFrame,
  type PolylinePoint,
} from './campaignFortProfile';
import type { FortificationDef, RampLaneDef } from './fortifications';
import { getFortificationsForScenario } from './fortifications';
import type { ScenarioId, Vec2 } from './contracts';

/** 边两端转角偏离 180° 的最大允许值（度）；初版待测 */
export const FORT_STRAIGHT_EDGE_MAX_TURN_DEG = 8;

/** 同营 ramp–ramp OBB 允许的重叠深度上限（米）；> 此值记违规；初版待测 */
export const FORT_RAMP_OBB_OVERLAP_EPS_M = 0.05;

/** 坡道 OBB 与非宿主墙段允许的重叠深度上限（米）；折角插穿启发式；初版待测 */
export const FORT_RAMP_WALL_OVERLAP_EPS_M = 0.15;

/** 每连续主墙段正式坡数量建议 clamp；现锁 ≥2，制作人口径 2–3 */
export const FORT_RAMPS_PER_ARC_MIN = 2;
export const FORT_RAMPS_PER_ARC_MAX = 3;

/** 每营正式坡总数建议上限（诊断用，非硬删） */
export const FORT_RAMPS_PER_CAMP_MAX = 6;

export interface XzObb {
  readonly center: Vec2;
  /** 沿坡跑方向单位向量（foot→top） */
  readonly axisX: Vec2;
  /** 横向单位向量 */
  readonly axisZ: Vec2;
  readonly halfX: number;
  readonly halfZ: number;
}

export interface EdgeTurnInfo {
  readonly edgeIndex: number;
  readonly lengthM: number;
  /** 起点处相邻边夹角偏离 180°（度） */
  readonly turnAtStartDeg: number;
  /** 终点处相邻边夹角偏离 180°（度） */
  readonly turnAtEndDeg: number;
  readonly isGate: boolean;
  readonly isBypass: boolean;
  /** 两端转角均 ≤ FORT_STRAIGHT_EDGE_MAX_TURN_DEG */
  readonly isStraight: boolean;
}

export type RampPlacementViolationKind =
  | 'not_straight_host'
  | 'gate_host'
  | 'bypass_host'
  | 'ramp_ramp_overlap'
  | 'ramp_gate_clearance'
  | 'ramp_non_host_wall'
  | 'arc_count_low'
  | 'arc_count_high'
  | 'camp_count_high';

export interface RampPlacementViolation {
  readonly kind: RampPlacementViolationKind;
  readonly fortId: string;
  readonly message: string;
  readonly laneIndex?: number;
  readonly otherLaneIndex?: number;
  readonly edgeIndex?: number;
  readonly arcIndex?: number;
  readonly overlapM?: number;
  readonly turnStartDeg?: number;
  readonly turnEndDeg?: number;
}

export interface RampLaneHostInfo {
  readonly laneIndex: number;
  readonly wallArcIndex: number;
  readonly hostEdgeIndex: number;
  readonly distTopToEdgeM: number;
  readonly lane: RampLaneDef;
  readonly obb: XzObb;
}

export interface CampaignRampPlacementReport {
  readonly fortId: string;
  readonly edges: readonly EdgeTurnInfo[];
  readonly lanes: readonly RampLaneHostInfo[];
  readonly violations: readonly RampPlacementViolation[];
  readonly straightEdgeIndices: readonly number[];
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function turnDegBetween(ux: number, uz: number, vx: number, vz: number): number {
  const lu = Math.hypot(ux, uz) || 1;
  const lv = Math.hypot(vx, vz) || 1;
  const c = Math.max(-1, Math.min(1, (ux * vx + uz * vz) / (lu * lv)));
  return (Math.acos(c) * 180) / Math.PI;
}

/** 折线每边两端转角与直墙标记 */
export function analyzePolylineEdgeTurns(
  verts: readonly PolylinePoint[],
  gateEdgeIndex: number | undefined,
  bypassEdges: readonly number[] | undefined,
  maxTurnDeg: number = FORT_STRAIGHT_EDGE_MAX_TURN_DEG,
): EdgeTurnInfo[] {
  const n = verts.length;
  const bypass = new Set(bypassEdges ?? []);
  const out: EdgeTurnInfo[] = [];
  for (let e = 0; e < n; e++) {
    const prev = verts[(e - 1 + n) % n];
    const a = verts[e];
    const b = verts[(e + 1) % n];
    const next = verts[(e + 2) % n];
    const d0x = a.x - prev.x;
    const d0z = a.z - prev.z;
    const d1x = b.x - a.x;
    const d1z = b.z - a.z;
    const d2x = next.x - b.x;
    const d2z = next.z - b.z;
    const turnAtStartDeg = turnDegBetween(d0x, d0z, d1x, d1z);
    const turnAtEndDeg = turnDegBetween(d1x, d1z, d2x, d2z);
    const isGate = gateEdgeIndex === e;
    const isBypass = bypass.has(e);
    out.push({
      edgeIndex: e,
      lengthM: Math.hypot(d1x, d1z),
      turnAtStartDeg,
      turnAtEndDeg,
      isGate,
      isBypass,
      isStraight: !isGate && !isBypass && turnAtStartDeg <= maxTurnDeg && turnAtEndDeg <= maxTurnDeg,
    });
  }
  return out;
}

/** 为 RampLaneDef 建水平 OBB（宽=FORT_RAMP_WIDTH_M，长=run） */
export function buildRampLaneObb(lane: RampLaneDef): XzObb {
  const dx = lane.top.x - lane.foot.x;
  const dz = lane.top.z - lane.foot.z;
  const len = Math.hypot(dx, dz) || 1;
  const axisX = { x: dx / len, z: dz / len };
  const axisZ = { x: -axisX.z, z: axisX.x };
  return {
    center: { x: (lane.top.x + lane.foot.x) * 0.5, z: (lane.top.z + lane.foot.z) * 0.5 },
    axisX,
    axisZ,
    halfX: (lane.runLength || FORT_RAMP_RUN_M) * 0.5,
    halfZ: (lane.width || FORT_RAMP_WIDTH_M) * 0.5,
  };
}

export function buildWallSegmentObb(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  halfThickness: number,
): XzObb {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz) || 1;
  const axisX = { x: dx / len, z: dz / len };
  const axisZ = { x: -axisX.z, z: axisX.x };
  return {
    center: { x: (ax + bx) * 0.5, z: (az + bz) * 0.5 },
    axisX,
    axisZ,
    halfX: len * 0.5,
    halfZ: halfThickness,
  };
}

/** SAT：返回重叠深度（>0 相交；≤0 分离，绝对值为间隙） */
export function obbOverlapDepthM(a: XzObb, b: XzObb): number {
  const axes: Vec2[] = [a.axisX, a.axisZ, b.axisX, b.axisZ];
  let minOverlap = Infinity;
  const dx = b.center.x - a.center.x;
  const dz = b.center.z - a.center.z;
  for (const axis of axes) {
    const dist = Math.abs(dx * axis.x + dz * axis.z);
    const ra =
      Math.abs(a.axisX.x * axis.x + a.axisX.z * axis.z) * a.halfX +
      Math.abs(a.axisZ.x * axis.x + a.axisZ.z * axis.z) * a.halfZ;
    const rb =
      Math.abs(b.axisX.x * axis.x + b.axisX.z * axis.z) * b.halfX +
      Math.abs(b.axisZ.x * axis.x + b.axisZ.z * axis.z) * b.halfZ;
    const overlap = ra + rb - dist;
    if (overlap < minOverlap) minOverlap = overlap;
  }
  return minOverlap;
}

export function obbCorners(obb: XzObb): Vec2[] {
  const hx = obb.halfX;
  const hz = obb.halfZ;
  const corners: Vec2[] = [];
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      corners.push({
        x: obb.center.x + obb.axisX.x * hx * sx + obb.axisZ.x * hz * sz,
        z: obb.center.z + obb.axisX.z * hx * sx + obb.axisZ.z * hz * sz,
      });
    }
  }
  return corners;
}

/** 找坡顶最近的折线边作为宿主边 */
export function findRampHostEdgeIndex(
  verts: readonly PolylinePoint[],
  top: Vec2,
): { edgeIndex: number; distM: number } {
  let best = 0;
  let bestD = Infinity;
  const n = verts.length;
  for (let e = 0; e < n; e++) {
    const a = verts[e];
    const b = verts[(e + 1) % n];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lenSq = abx * abx + abz * abz || 1;
    const t = clamp01(((top.x - a.x) * abx + (top.z - a.z) * abz) / lenSq);
    const cx = a.x + abx * t;
    const cz = a.z + abz * t;
    const d = Math.hypot(top.x - cx, top.z - cz);
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  return { edgeIndex: best, distM: bestD };
}

function pointInGateClearanceObbOverlap(
  fort: FortificationDef,
  rampObb: XzObb,
): number {
  if (fort.gateEdgeIndex === undefined || !fort.polylineVerts) return -Infinity;
  const frame = computePolylineEdgeFrame(fort.polylineVerts, fort.gateEdgeIndex, fort.center);
  // 门廊水平 OBB：沿门边切向半宽 12m，外法向内外深度近似
  const gateObb: XzObb = {
    center: {
      x: frame.midX + frame.nx * 9,
      z: frame.midZ + frame.nz * 9,
    },
    axisX: { x: frame.nx, z: frame.nz },
    axisZ: { x: frame.tx, z: frame.tz },
    halfX: 15,
    halfZ: FORT_GATE_CLEARANCE_M * 0.5,
  };
  return obbOverlapDepthM(rampObb, gateObb);
}

export function inspectFortRampPlacement(fort: FortificationDef): CampaignRampPlacementReport {
  const verts = fort.polylineVerts ?? [];
  const edges = analyzePolylineEdgeTurns(verts, fort.gateEdgeIndex, fort.openBypassEdgeIndices);
  const straightEdgeIndices = edges.filter((e) => e.isStraight).map((e) => e.edgeIndex);
  const lanes: RampLaneHostInfo[] = [];
  const violations: RampPlacementViolation[] = [];
  const rampLanes = fort.rampLanes ?? [];

  for (let i = 0; i < rampLanes.length; i++) {
    const lane = rampLanes[i];
    const host = findRampHostEdgeIndex(verts, lane.top);
    const edge = edges[host.edgeIndex];
    const obb = buildRampLaneObb(lane);
    lanes.push({
      laneIndex: i,
      wallArcIndex: lane.wallArcIndex,
      hostEdgeIndex: host.edgeIndex,
      distTopToEdgeM: host.distM,
      lane,
      obb,
    });

    if (edge?.isGate) {
      violations.push({
        kind: 'gate_host',
        fortId: fort.id,
        laneIndex: i,
        edgeIndex: host.edgeIndex,
        message: `lane#${i} hosts on GATE edge ${host.edgeIndex}`,
      });
    } else if (edge?.isBypass) {
      violations.push({
        kind: 'bypass_host',
        fortId: fort.id,
        laneIndex: i,
        edgeIndex: host.edgeIndex,
        message: `lane#${i} hosts on BYPASS edge ${host.edgeIndex}`,
      });
    } else if (edge && !edge.isStraight) {
      violations.push({
        kind: 'not_straight_host',
        fortId: fort.id,
        laneIndex: i,
        edgeIndex: host.edgeIndex,
        turnStartDeg: edge.turnAtStartDeg,
        turnEndDeg: edge.turnAtEndDeg,
        message: `lane#${i} host edge ${host.edgeIndex} turns ${edge.turnAtStartDeg.toFixed(1)}°/${edge.turnAtEndDeg.toFixed(1)}° > ${FORT_STRAIGHT_EDGE_MAX_TURN_DEG}°`,
      });
    }

    const gateOv = pointInGateClearanceObbOverlap(fort, obb);
    if (gateOv > FORT_RAMP_OBB_OVERLAP_EPS_M) {
      violations.push({
        kind: 'ramp_gate_clearance',
        fortId: fort.id,
        laneIndex: i,
        overlapM: gateOv,
        message: `lane#${i} OBB overlaps gate clearance by ${gateOv.toFixed(2)}m`,
      });
    }
  }

  for (let a = 0; a < lanes.length; a++) {
    for (let b = a + 1; b < lanes.length; b++) {
      const ov = obbOverlapDepthM(lanes[a].obb, lanes[b].obb);
      if (ov > FORT_RAMP_OBB_OVERLAP_EPS_M) {
        violations.push({
          kind: 'ramp_ramp_overlap',
          fortId: fort.id,
          laneIndex: a,
          otherLaneIndex: b,
          overlapM: ov,
          message: `ramp${a}∩ramp${b} overlap ${ov.toFixed(2)}m`,
        });
      }
    }
  }

  // 折角插穿：坡 OBB 与非宿主墙段过近
  const halfThick = FORT_RAMPART_WIDTH_M * 0.5;
  for (const laneInfo of lanes) {
    for (const seg of fort.wallSegments) {
      if (seg.edgeIndex === laneInfo.hostEdgeIndex) continue;
      if (seg.isGate) continue;
      const wallObb = buildWallSegmentObb(seg.ax, seg.az, seg.bx, seg.bz, halfThick);
      const ov = obbOverlapDepthM(laneInfo.obb, wallObb);
      if (ov > FORT_RAMP_WALL_OVERLAP_EPS_M) {
        violations.push({
          kind: 'ramp_non_host_wall',
          fortId: fort.id,
          laneIndex: laneInfo.laneIndex,
          edgeIndex: seg.edgeIndex,
          overlapM: ov,
          message: `lane#${laneInfo.laneIndex} OBB overlaps non-host wall edge ${seg.edgeIndex} by ${ov.toFixed(2)}m`,
        });
      }
    }
  }

  const byArc = new Map<number, number>();
  for (const l of lanes) {
    byArc.set(l.wallArcIndex, (byArc.get(l.wallArcIndex) ?? 0) + 1);
  }
  for (const [arc, count] of byArc.entries()) {
    if (count < FORT_RAMPS_PER_ARC_MIN) {
      violations.push({
        kind: 'arc_count_low',
        fortId: fort.id,
        arcIndex: arc,
        message: `arc ${arc} has ${count} ramps < min ${FORT_RAMPS_PER_ARC_MIN}`,
      });
    }
    if (count > FORT_RAMPS_PER_ARC_MAX) {
      violations.push({
        kind: 'arc_count_high',
        fortId: fort.id,
        arcIndex: arc,
        message: `arc ${arc} has ${count} ramps > max ${FORT_RAMPS_PER_ARC_MAX} (制作人 2–3；现布局诊断)`,
      });
    }
  }
  if (lanes.length > FORT_RAMPS_PER_CAMP_MAX) {
    violations.push({
      kind: 'camp_count_high',
      fortId: fort.id,
      message: `camp has ${lanes.length} ramps > max ${FORT_RAMPS_PER_CAMP_MAX}`,
    });
  }

  return { fortId: fort.id, edges, lanes, violations, straightEdgeIndices };
}

export function assertCampaignRampPlacement(
  scenario: ScenarioId = 'sarhu',
): CampaignRampPlacementReport[] {
  return getFortificationsForScenario(scenario).map(inspectFortRampPlacement);
}

/** 结构化摘要，便于报告与测试快照 */
export function summarizeRampPlacementReports(
  reports: readonly CampaignRampPlacementReport[],
): {
  fortId: string;
  straightEdges: number[];
  hostEdges: number[];
  violationKinds: Record<string, number>;
  rampRampOverlaps: { a: number; b: number; overlapM: number }[];
  notStraightHosts: { lane: number; edge: number; turnStart: number; turnEnd: number }[];
}[] {
  return reports.map((r) => {
    const violationKinds: Record<string, number> = {};
    for (const v of r.violations) {
      violationKinds[v.kind] = (violationKinds[v.kind] ?? 0) + 1;
    }
    return {
      fortId: r.fortId,
      straightEdges: [...r.straightEdgeIndices],
      hostEdges: r.lanes.map((l) => l.hostEdgeIndex),
      violationKinds,
      rampRampOverlaps: r.violations
        .filter((v) => v.kind === 'ramp_ramp_overlap')
        .map((v) => ({
          a: v.laneIndex ?? -1,
          b: v.otherLaneIndex ?? -1,
          overlapM: +(v.overlapM ?? 0).toFixed(2),
        })),
      notStraightHosts: r.violations
        .filter((v) => v.kind === 'not_straight_host')
        .map((v) => ({
          lane: v.laneIndex ?? -1,
          edge: v.edgeIndex ?? -1,
          turnStart: +(v.turnStartDeg ?? 0).toFixed(1),
          turnEnd: +(v.turnEndDeg ?? 0).toFixed(1),
        })),
    };
  });
}
