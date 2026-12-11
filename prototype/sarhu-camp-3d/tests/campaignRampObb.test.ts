import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FORT_RAMPS_PER_ARC_MAX,
  FORT_RAMPS_PER_ARC_MIN,
  FORT_RAMP_OBB_OVERLAP_EPS_M,
  FORT_STRAIGHT_EDGE_MAX_TURN_DEG,
  analyzePolylineEdgeTurns,
  assertCampaignRampPlacement,
  buildRampLaneObb,
  obbOverlapDepthM,
  summarizeRampPlacementReports,
} from '../src/shared/campaignRampPlacement';
import {
  EAST_PASS_GATE_EDGE_INDEX,
  EAST_PASS_OPEN_BYPASS_EDGES,
  EAST_PASS_POLYLINE_VERTS,
  FORT_RAMP_RUN_M,
  FORT_RAMP_WIDTH_M,
  SUZI_CAMP_GATE_EDGE_INDEX,
  SUZI_CAMP_POLYLINE_VERTS,
} from '../src/shared/campaignFortProfile';
import { remapUvComponentToAtlasCell } from '../src/assets/fortRuntimeAtlas';
import { setActiveScenario } from '../src/shared/contracts';
import { LEVEL1_FORT_EAST_PASS, LEVEL1_FORT_SUZI_CAMP } from '../src/shared/level1Campaign';

test('fort runtime atlas UV cell remap is stable', () => {
  const cell = { col: 1, row: 0, cols: 2, rows: 2 };
  const a = remapUvComponentToAtlasCell(0, 0, cell);
  const b = remapUvComponentToAtlasCell(1, 1, cell);
  // 落入第 1 列格子
  assert.ok(a.u >= 0.5 && a.u < 1.0, `u0=${a.u}`);
  assert.ok(a.v >= 0.0 && a.v < 0.5, `v0=${a.v}`);
  assert.ok(b.u > 0.5 && b.u <= 1.0, `u1=${b.u}`);
  assert.ok(b.v > 0.0 && b.v <= 0.5, `v1=${b.v}`);
  // tile UV fract
  const t = remapUvComponentToAtlasCell(2.25, -0.25, cell);
  assert.ok(t.u >= 0.5 && t.u < 1.0);
  assert.ok(t.v >= 0.0 && t.v < 0.5);
});

test('ramp OBB helpers: axis-aligned overlap depth', () => {
  const laneA = {
    wallArcIndex: 0,
    foot: { x: 0, z: 0 },
    top: { x: 0, z: FORT_RAMP_RUN_M },
    width: FORT_RAMP_WIDTH_M,
    runLength: FORT_RAMP_RUN_M,
    angleDeg: 18,
    yOffset: 3,
    facing: 0,
  };
  const laneB = {
    ...laneA,
    foot: { x: FORT_RAMP_WIDTH_M * 0.5, z: 0 },
    top: { x: FORT_RAMP_WIDTH_M * 0.5, z: FORT_RAMP_RUN_M },
  };
  const ov = obbOverlapDepthM(buildRampLaneObb(laneA), buildRampLaneObb(laneB));
  assert.ok(ov > FORT_RAMP_OBB_OVERLAP_EPS_M, `expected overlap, got ${ov}`);
  const laneC = {
    ...laneA,
    foot: { x: FORT_RAMP_WIDTH_M + 1, z: 0 },
    top: { x: FORT_RAMP_WIDTH_M + 1, z: FORT_RAMP_RUN_M },
  };
  const gap = obbOverlapDepthM(buildRampLaneObb(laneA), buildRampLaneObb(laneC));
  assert.ok(gap <= 0, `expected separation, got ${gap}`);
});

test('assertCampaignRampPlacement is callable and returns both Level1 forts', () => {
  setActiveScenario('sarhu');
  const reports = assertCampaignRampPlacement('sarhu');
  assert.equal(reports.length, 2);
  const ids = reports.map((r) => r.fortId).sort();
  assert.deepEqual(ids, [LEVEL1_FORT_EAST_PASS, LEVEL1_FORT_SUZI_CAMP].sort());
  for (const r of reports) {
    assert.ok(r.edges.length >= 13);
    assert.ok(r.lanes.length >= FORT_RAMPS_PER_ARC_MIN * 2);
    // 每段仍满足现锁 ≥2（登墙测试依赖）
    const byArc = new Map<number, number>();
    for (const l of r.lanes) byArc.set(l.wallArcIndex, (byArc.get(l.wallArcIndex) ?? 0) + 1);
    for (const [, c] of byArc) assert.ok(c >= FORT_RAMPS_PER_ARC_MIN);
  }
});

test('polyline straight-edge constant and gate/bypass flags', () => {
  assert.equal(FORT_STRAIGHT_EDGE_MAX_TURN_DEG, 8);
  assert.equal(FORT_RAMPS_PER_ARC_MAX, 3);
  const suzi = analyzePolylineEdgeTurns(
    SUZI_CAMP_POLYLINE_VERTS,
    SUZI_CAMP_GATE_EDGE_INDEX,
    [],
  );
  assert.equal(suzi[SUZI_CAMP_GATE_EDGE_INDEX]?.isGate, true);
  const east = analyzePolylineEdgeTurns(
    EAST_PASS_POLYLINE_VERTS,
    EAST_PASS_GATE_EDGE_INDEX,
    EAST_PASS_OPEN_BYPASS_EDGES,
  );
  for (const e of EAST_PASS_OPEN_BYPASS_EDGES) {
    assert.equal(east[e]?.isBypass, true);
  }
});

/**
 * 现布局违规快照（诊断模式）：记录已知违规，待 Blender 初审后挪坡再改成合规绿。
 * 不在本测试里挪坡，以免砸 80/10s 与 Act2。
 */
test('Gate1 ramp layout violation snapshot (diagnostic; do not auto-fix)', () => {
  setActiveScenario('sarhu');
  const summary = summarizeRampPlacementReports(assertCampaignRampPlacement('sarhu'));
  const suzi = summary.find((s) => s.fortId === LEVEL1_FORT_SUZI_CAMP)!;
  const east = summary.find((s) => s.fortId === LEVEL1_FORT_EAST_PASS)!;

  // 按 ≤8° 直墙阈值，两寨当前无直边
  assert.deepEqual(suzi.straightEdges, []);
  assert.deepEqual(east.straightEdges, []);

  // 宿主边快照（与 fortifications.pushPolylineEdgeRamp 挂点一致）
  assert.deepEqual(suzi.hostEdges, [3, 4, 7, 7, 10]);
  assert.deepEqual(east.hostEdges, [1, 1, 2, 3, 4]);

  // 全部宿主非直墙
  assert.equal(suzi.notStraightHosts.length, 5);
  assert.equal(east.notStraightHosts.length, 5);
  assert.ok((suzi.violationKinds.not_straight_host ?? 0) >= 5);
  assert.ok((east.violationKinds.not_straight_host ?? 0) >= 5);

  // ramp–ramp 相交快照（允许数值四舍五入到 0.01）
  assert.ok(suzi.rampRampOverlaps.length >= 1, JSON.stringify(suzi.rampRampOverlaps));
  assert.ok(east.rampRampOverlaps.length >= 1, JSON.stringify(east.rampRampOverlaps));

  const suziPairs = new Set(suzi.rampRampOverlaps.map((p) => `${p.a}-${p.b}`));
  assert.ok(suziPairs.has('0-1'), 'suzi ramp0∩ramp1');
  assert.equal(suzi.rampRampOverlaps.length, 1);
  assert.ok(Math.abs(suzi.rampRampOverlaps[0].overlapM - 1.49) < 0.05);

  const eastPairs = new Set(east.rampRampOverlaps.map((p) => `${p.a}-${p.b}`));
  assert.ok(eastPairs.has('1-2'), 'east ramp1∩ramp2');
  assert.ok(eastPairs.has('2-3'), 'east ramp2∩ramp3');
  assert.ok(eastPairs.has('1-3'), 'east ramp1∩ramp3');
  assert.ok(eastPairs.has('0-2'), 'east ramp0∩ramp2');
  assert.equal(east.rampRampOverlaps.length, 4);

  // 每段 2 或 3 条：落在制作人 2–3 clamp 内，不记 arc_count_high
  assert.equal(suzi.violationKinds.arc_count_high ?? 0, 0);
  assert.equal(east.violationKinds.arc_count_high ?? 0, 0);

  // 结构化打印，便于报告摘录
  console.info('[ramp-obb-diagnostic]', JSON.stringify(summary, null, 2));
});
