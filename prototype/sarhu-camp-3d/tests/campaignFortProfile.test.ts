import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  CAMPAIGN_FORT_GLB_PATHS,
  CAMPAIGN_FORT_GLB_SLOTS,
  DC1_EARTHWORK_SLOTS,
  TENT_SUPPLY_VARIANTS,
  computeCampaignFortLayout,
  createCampaignFortBatches,
} from '../src/assets/campaignFortBatches';
import { OFFICIAL_MODEL_SLOTS } from '../src/assets/glbRegistry';
import { CAMPAIGN_CAMP_DRESSING } from '../src/shared/campaignCampDressing';
import {
  EAST_PASS_GATE_HALF_WIDTH_RAD,
  EAST_PASS_PALISADE_RADIUS_M,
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
  SUZI_CAMP_GATE_HALF_WIDTH_RAD,
  SUZI_CAMP_PALISADE_RADIUS_M,
  isInAbatisBand,
  isInPolylineAbatisBand,
  isInsideCampBypassCorridor,
  computePolylineEdgeFrame,
  isInsideFortGateClearance,
  isValidAbatisPlacement,
} from '../src/shared/campaignFortProfile';
// gate mid checks use computePolylineEdgeFrame via fort defs
import { WORLD, setActiveScenario } from '../src/shared/contracts';
import {
  getFortificationWallElevation,
  getFortificationsForScenario,
} from '../src/shared/fortifications';
import { LEVEL1_FORT_EAST_PASS, LEVEL1_FORT_SUZI_CAMP } from '../src/shared/level1Campaign';
import { COMPANY_PASSAGE_TUNING } from '../src/sim/companyFormations';

test('Locked ford, gate, and passage constants must never regress', () => {
  setActiveScenario('sarhu');
  const suziDressing = CAMPAIGN_CAMP_DRESSING.find((c) => c.fortId === LEVEL1_FORT_SUZI_CAMP)!;
  const eastDressing = CAMPAIGN_CAMP_DRESSING.find((c) => c.fortId === LEVEL1_FORT_EAST_PASS)!;
  assert.ok(suziDressing && eastDressing);

  assert.equal(suziDressing.palisadeRadius, 20);
  assert.equal(suziDressing.gateHalfWidthRad, 0.65);
  assert.equal(SUZI_CAMP_PALISADE_RADIUS_M, 20);
  assert.equal(SUZI_CAMP_GATE_HALF_WIDTH_RAD, 0.65);

  assert.equal(eastDressing.palisadeRadius, 24);
  assert.equal(eastDressing.gateHalfWidthRad, 0.55);
  assert.equal(EAST_PASS_PALISADE_RADIUS_M, 24);
  assert.equal(EAST_PASS_GATE_HALF_WIDTH_RAD, 0.55);
  assert.equal(FORT_GATE_CLEARANCE_M, 24);

  assert.equal(WORLD.suziConfluenceFord.radius, 40);
  assert.equal(WORLD.suziSouthFord.radius, 28);
  assert.equal(COMPANY_PASSAGE_TUNING.FORD_MAX_ABREAST, 3);
  assert.equal(COMPANY_PASSAGE_TUNING.GATE_MAX_ABREAST, 2);
});

test('Four-layer camp profile constants, wall heights, ramparts, ramps, and watchtowers match P1 lock', () => {
  assert.equal(FORT_PLATFORM_HEIGHT_M, 3.00);
  assert.equal(FORT_WALL_TOP_HEIGHT_M, 5.20);
  assert.equal(FORT_RAMPART_WIDTH_M, 2.40);
  assert.equal(FORT_RAMP_ANGLE_DEG, 18);
  assert.equal(FORT_RAMP_WIDTH_M, 3.6);
  assert.equal(FORT_TOWER_DECK_HEIGHT_M, 6.50);
  assert.equal(FORT_TOWER_MAX_HEIGHT_M, 7.50);
  assert.equal(FORT_TOWER_DEFAULT_GARRISON, 20);
  assert.equal(FORT_TOWER_MAX_GARRISON, 24);
  assert.equal(FORT_ABATIS_BAND_MIN_M, 8);
  assert.equal(FORT_ABATIS_BAND_MAX_M, 18);
  assert.ok(
    Math.abs(FORT_RAMP_RUN_M - FORT_PLATFORM_HEIGHT_M / Math.tan((FORT_RAMP_ANGLE_DEG * Math.PI) / 180)) < 1e-6,
  );

  const sarhuForts = getFortificationsForScenario('sarhu');
  assert.equal(sarhuForts.length, 2);
  const suzi = sarhuForts.find((f) => f.id === LEVEL1_FORT_SUZI_CAMP)!;
  const east = sarhuForts.find((f) => f.id === LEVEL1_FORT_EAST_PASS)!;
  assert.ok(suzi && east);

  // radius 仅为兼容包络元数据；真实墙线以 polylineVerts 为准（layout-v4/camp-polylines.json）
  assert.ok(suzi.polylineVerts && suzi.polylineVerts.length === 13);
  assert.ok(east.polylineVerts && east.polylineVerts.length === 14);
  assert.equal(suzi.gateEdgeIndex, 12);
  assert.equal(east.gateEdgeIndex, 13);
  {
    const sg = suzi.wallSegments.find((s) => s.isGate)!;
    const eg = east.wallSegments.find((s) => s.isGate)!;
    assert.ok(sg && eg);
    const sMidX = (sg.ax + sg.bx) * 0.5;
    const sMidZ = (sg.az + sg.bz) * 0.5;
    const eMidX = (eg.ax + eg.bx) * 0.5;
    const eMidZ = (eg.az + eg.bz) * 0.5;
    assert.ok(Math.abs(sMidX - -122.174) < 0.05 && Math.abs(sMidZ - 18) < 0.05, `suzi gate mid ${sMidX},${sMidZ}`);
    assert.ok(Math.abs(eMidX - 18.914) < 0.05 && Math.abs(eMidZ - 56) < 0.05, `east gate mid ${eMidX},${eMidZ}`);
    assert.equal(suzi.wallSegments.filter((s) => s.isGate).length, 1);
    assert.equal(east.wallSegments.filter((s) => s.isGate).length, 1);
  }

  for (const fort of [suzi, east]) {
    assert.equal(fort.wallHeight, FORT_WALL_TOP_HEIGHT_M);
    assert.ok(fort.wallSegments.length > 0);
    for (const seg of fort.wallSegments) {
      assert.equal(seg.height, FORT_WALL_TOP_HEIGHT_M);
      assert.equal(seg.thickness, FORT_RAMPART_WIDTH_M);
    }
    assert.ok(fort.rampartSlots.length >= 8);
    for (const slot of fort.rampartSlots) {
      assert.equal(slot.yOffset, FORT_PLATFORM_HEIGHT_M);
    }

    // 每段主墙内侧 ≥2 条登墙坡（水平投影 ≈ 9.23m、宽 3.6m、高 3.00m）
    assert.ok(fort.rampLanes && fort.rampLanes.length >= 4);
    const byArc = new Map<number, number>();
    for (const lane of fort.rampLanes!) {
      byArc.set(lane.wallArcIndex, (byArc.get(lane.wallArcIndex) ?? 0) + 1);
      assert.equal(lane.width, FORT_RAMP_WIDTH_M);
      assert.equal(lane.angleDeg, FORT_RAMP_ANGLE_DEG);
      assert.equal(lane.yOffset, FORT_PLATFORM_HEIGHT_M);
      const run = Math.hypot(lane.top.x - lane.foot.x, lane.top.z - lane.foot.z);
      assert.ok(Math.abs(run - FORT_RAMP_RUN_M) < 0.05, `expected ramp run ≈ 9.23m, got ${run.toFixed(2)}m`);

      // 验证 getFortificationWallElevation 沿坡点 → 槽位线性抬升
      const midX = (lane.foot.x + lane.top.x) * 0.5;
      const midZ = (lane.foot.z + lane.top.z) * 0.5;
      const midElev = getFortificationWallElevation('sarhu', midX, midZ, fort.id);
      assert.ok(
        Math.abs(midElev - FORT_PLATFORM_HEIGHT_M * 0.5) < 0.15,
        `mid-ramp elevation should be ~${(FORT_PLATFORM_HEIGHT_M * 0.5).toFixed(2)}m, got ${midElev.toFixed(2)}m`,
      );
      const topElev = getFortificationWallElevation('sarhu', lane.top.x, lane.top.z, fort.id);
      assert.ok(
        topElev === FORT_PLATFORM_HEIGHT_M || topElev === FORT_TOWER_DECK_HEIGHT_M,
        `ramp top elev ${topElev}`,
      );
    }
    assert.equal(byArc.size, 2);
    for (const [arcIdx, count] of byArc.entries()) {
      assert.ok(count >= 2, `fort ${fort.id} wall arc ${arcIdx} must have >= 2 inner ramps, got ${count}`);
    }
  }

  // 箭台占位：渡口营北侧 1 座、东坡 2 座；台面 6.50m、总高帽 ≤7.50m
  assert.equal(suzi.towerSlots?.length, 1);
  assert.ok(suzi.towerSlots![0].z < suzi.center.z, 'Suzi watchtower must sit on the north side');
  assert.equal(east.towerSlots?.length, 2);

  for (const fort of [suzi, east]) {
    for (const tw of fort.towerSlots!) {
      assert.equal(tw.yOffset, FORT_TOWER_DECK_HEIGHT_M);
      assert.ok(tw.maxHeight <= FORT_TOWER_MAX_HEIGHT_M);
      assert.equal(tw.cap, FORT_TOWER_DEFAULT_GARRISON);
      assert.equal(tw.maxCap, FORT_TOWER_MAX_GARRISON);
      assert.equal(getFortificationWallElevation('sarhu', tw.x, tw.z, fort.id), FORT_TOWER_DECK_HEIGHT_M);
    }
  }

  // ADR-053: training 必须为空
  assert.deepEqual(getFortificationsForScenario('training'), []);
});

test('Abatis band, wall modular layout, ramps, gate leaves, and 24m gate clearance match P1 locks', () => {
  setActiveScenario('sarhu');
  const suziCamp = CAMPAIGN_CAMP_DRESSING.find((c) => c.fortId === LEVEL1_FORT_SUZI_CAMP)!;
  const eastCamp = CAMPAIGN_CAMP_DRESSING.find((c) => c.fortId === LEVEL1_FORT_EAST_PASS)!;

  // 折线墙外 8–18m 带（用 polyline 距离）；正西门道 24m 净空内禁止
  assert.equal(isInPolylineAbatisBand(suziCamp.polylineVerts, suziCamp.cx, suziCamp.cz - 40), true);
  assert.equal(isValidAbatisPlacement(suziCamp, suziCamp.cx, suziCamp.cz - 40), true);
  assert.equal(isInsideFortGateClearance(suziCamp, -122.174 - 12, 18, FORT_GATE_CLEARANCE_M), true);
  assert.equal(isValidAbatisPlacement(suziCamp, -122.174 - 12, 18), false);

  // 东坡南侧 +Z 廊道登记为迂回道（非 isGate）；鹿角布置须排除这些边
  assert.ok(eastCamp.openBypassEdgeIndices.length >= 3, 'east south 迂回道 bypass edges required');
  const eastFort = getFortificationsForScenario('sarhu').find((f) => f.id === LEVEL1_FORT_EAST_PASS)!;
  assert.equal(eastFort.wallSegments.filter((s) => s.isGate).length, 1);
  assert.ok(
    !eastFort.wallSegments.some((s) => s.isGate && (s.az + s.bz) * 0.5 > eastCamp.cz + 8),
    'formal gate must not sit on south +Z corridor',
  );

  const layout = computeCampaignFortLayout();

  // footing + walkway + palisade 共享同一套墙段中点/yaw/scaleX（~52 段，scaleY=1，跳过 24m 门道）
  const footing = layout.slots.fort_earth_footing;
  const walkway = layout.slots.fort_rampart_walkway;
  const palisade = layout.slots.fort_palisade_seg;
  assert.ok(footing.length > 0, 'polyline wall modules should schedule footing transforms');
  assert.equal(walkway.length, footing.length);
  assert.equal(palisade.length, footing.length);
  for (let i = 0; i < footing.length; i++) {
    assert.equal(walkway[i].x, footing[i].x);
    assert.equal(walkway[i].y, footing[i].y);
    assert.equal(walkway[i].z, footing[i].z);
    assert.equal(walkway[i].yaw, footing[i].yaw);
    assert.equal(walkway[i].scaleX, footing[i].scaleX);
    assert.equal(palisade[i].x, footing[i].x);
    assert.equal(palisade[i].y, footing[i].y);
    assert.equal(palisade[i].z, footing[i].z);
    assert.equal(palisade[i].yaw, footing[i].yaw);
    assert.equal(palisade[i].scaleX, footing[i].scaleX);
    assert.equal(palisade[i].scaleY, 1);
  }

  // ramp_3p6 planned 复用 layout.ramps（折线每段主墙 ≥2；第五轮已接入）
  assert.ok(layout.ramps.length >= 8, `expected >=8 ramps, got ${layout.ramps.length}`);
  assert.equal(layout.slots.fort_ramp_3p6.length, layout.ramps.length);

  // 每寨 6 扇 3.9m 整翼 planned（两寨共 12）；第五轮已接入
  assert.equal(layout.slots.fort_gate_leaf.length, 12);
  assert.equal(layout.slots.fort_gate_frame.length, 2);
  assert.equal(layout.slots.fort_gate_steps.length, 1);
  for (const leaf of layout.slots.fort_gate_leaf) {
    assert.equal(leaf.scaleX, 1);
    assert.equal(leaf.scaleY, 1);
    assert.equal(leaf.scaleZ, 1);
  }

  // fort_tent_supply 为两寨分派 tent_command / tent_small / supply_pile 三种非合并变体
  const usedVariants = new Set(layout.slots.fort_tent_supply.map((t) => t.variant));
  for (const v of TENT_SUPPLY_VARIANTS) {
    assert.ok(usedVariants.has(v), `Expected tent variant ${v} to be scheduled in layout`);
  }

  // 检查实际 layout 生成的所有鹿角实例全部满足 8–18m 带且避开门道
  assert.ok(layout.slots.fort_abatis.length > 0);
  for (const ab of layout.slots.fort_abatis) {
    const camp = CAMPAIGN_CAMP_DRESSING.find((c) => c.fortId === ab.fortId)!;
    assert.equal(isInPolylineAbatisBand(camp.polylineVerts, ab.x, ab.z), true);
    assert.equal(isInsideFortGateClearance(camp, ab.x, ab.z, FORT_GATE_CLEARANCE_M), false);
  }
  assert.equal(layout.slots.fort_watchtower.length, 3);
});

test('fort_* GLB registry retires fort_earth_parapet, stays separate from OFFICIAL_MODEL_SLOTS, and never spoofs GLBs', () => {
  assert.equal(OFFICIAL_MODEL_SLOTS.length, 9);
  assert.equal(CAMPAIGN_FORT_GLB_SLOTS.length, 16);
  assert.equal((CAMPAIGN_FORT_GLB_SLOTS as readonly string[]).includes('fort_earth_parapet'), false);

  for (const slot of CAMPAIGN_FORT_GLB_SLOTS) {
    assert.equal((OFFICIAL_MODEL_SLOTS as readonly string[]).includes(slot), false);
    assert.equal(CAMPAIGN_FORT_GLB_PATHS[slot], `/models/${slot}.glb`);
  }

  setActiveScenario('sarhu');
  const batches = createCampaignFortBatches(undefined, { discoveredPaths: [], autoLoad: false });
  assert.equal(batches.getDrawCallEstimate(), 1); // only fort_flame visible

  // DC1 三组土建槽共享单个 BatchedMesh
  for (const slot of DC1_EARTHWORK_SLOTS) {
    assert.equal(batches.formalMeshes[slot], batches.dc1EarthworkMesh);
  }
  assert.ok(batches.dc1EarthworkMesh instanceof THREE.BatchedMesh);
  assert.ok(batches.tentSupplyMesh instanceof THREE.BatchedMesh);

  for (const slot of CAMPAIGN_FORT_GLB_SLOTS) {
    const mesh = batches.formalMeshes[slot];
    assert.equal(mesh.visible, false);
    assert.equal(mesh.castShadow, false);
    if (mesh instanceof THREE.InstancedMesh) {
      assert.equal(mesh.count, 0);
    } else {
      assert.equal(mesh.userData.activeInstanceCount, 0);
    }
    assert.equal(batches.slotsStatus[slot].activeInstances, 0);
    assert.equal(batches.slotsStatus[slot].state, 'missing');
  }
  batches.dispose();
});
