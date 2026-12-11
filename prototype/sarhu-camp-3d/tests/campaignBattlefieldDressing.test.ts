import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { buildBattlefieldEnvironment, buildSarhuStage2Scenery } from '../src/assets/terrainAndProps';
import type { AssetTextureSet, PbrTextureMaps } from '../src/assets/textures';
import {
  isCampaignFringeWoods,
  isCampaignMarchClearing,
} from '../src/shared/campaignBattlefieldWoods';
import { CAMPAIGN_CAMP_DRESSING, isCampGateLane } from '../src/shared/campaignCampDressing';
import {
  MAX_INFANTRY_SLOPE,
  WORLD,
  isCampaignResidualIceSuppressed,
  isDeepWater,
  isInRiverFord,
  isOnJilinCliff,
  sampleTerrainSlope,
  setActiveScenario,
} from '../src/shared/contracts';
import { invalidateTerrainCache, isTraversableTarget } from '../src/sim/formations';
import { sarhuTiebeiRidgeDist } from '../src/shared/sarhuTerrain';
import {
  LEVEL1_CAPTURE_POINTS,
  LEVEL1_VANGUARD_ALL_TOTAL,
  LEVEL1_VANGUARD_CAVALRY_COUNT,
  LEVEL1_VANGUARD_CAVALRY_ID,
  LEVEL1_VANGUARD_COMPANY_COUNT,
  LEVEL1_VANGUARD_COMPANY_IDS,
  LEVEL1_VANGUARD_COMPANY_LABELS,
  LEVEL1_VANGUARD_COUNTS,
  LEVEL1_VANGUARD_PER_COMPANY,
  LEVEL1_VANGUARD_TOTAL,
  level1VanguardSubunitId,
} from '../src/shared/level1Campaign';
import { computeLineFormationTargets, computeMultiSquadTargets } from '../src/sim/formations';
import { BattleSimulation } from '../src/sim/simulation';

function makeDummyTexture(): THREE.CanvasTexture {
  const tex = new THREE.DataTexture(new Uint8Array([180, 180, 180, 255]), 1, 1);
  tex.needsUpdate = true;
  return tex as unknown as THREE.CanvasTexture;
}

function makeDummyPbr(): PbrTextureMaps {
  return { map: makeDummyTexture(), bumpMap: makeDummyTexture(), roughnessMap: makeDummyTexture() };
}

function makeMockAssetTextureSet(): AssetTextureSet {
  return {
    mingArmor: makeDummyPbr(),
    mingCloth: makeDummyPbr(),
    jinArmor: makeDummyPbr(),
    darkIron: makeDummyPbr(),
    woodBark: makeDummyPbr(),
    woodPolished: makeDummyPbr(),
    canvasTent: makeDummyPbr(),
    leather: makeDummyPbr(),
    terrainDiffuse: makeDummyTexture(),
    terrainBump: makeDummyTexture(),
    terrainRoughness: makeDummyTexture(),
    gneissRock: makeDummyPbr(),
    riverCobble: makeDummyPbr(),
    earlySpringOakTwigs: makeDummyTexture(),
    dryGrassTuft: makeDummyTexture(),
    deciduousFoliage: makeDummyTexture(),
    pineFoliage: makeDummyTexture(),
    smokeSprite: makeDummyTexture(),
    glowSprite: makeDummyTexture(),
    withdrawRibbon: makeDummyTexture(),
  };
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function instanceXZ(mesh: THREE.InstancedMesh): { x: number; z: number }[] {
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const out: { x: number; z: number }[] = [];
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m);
    p.setFromMatrixPosition(m);
    out.push({ x: p.x, z: p.z });
  }
  return out;
}

test('Sarhu battlefield scenery batches early-spring woods and rocks around the main field without blocking corridors', () => {
  setActiveScenario('sarhu');
  const group = buildSarhuStage2Scenery(makeMockAssetTextureSet(), makeRng(16190414));
  assert.equal(group.name, 'sarhu_stage2_early_spring_scenery');

  const oak = group.getObjectByName('sarhu_early_spring_oak_trunks') as THREE.InstancedMesh;
  const pine = group.getObjectByName('sarhu_early_spring_pine_trunks') as THREE.InstancedMesh;
  const rocks = group.getObjectByName('sarhu_early_spring_rocks') as THREE.InstancedMesh;
  assert.ok(oak?.isInstancedMesh, 'oak trunks batch missing');
  assert.ok(pine?.isInstancedMesh, 'pine trunks batch missing');
  assert.ok(rocks?.isInstancedMesh, 'rock batch missing');
  assert.ok(oak.count >= 80, `expected a stand of oaks, got ${oak.count}`);
  assert.ok(pine.count >= 40, `expected a stand of pines, got ${pine.count}`);
  assert.ok(rocks.count >= 40, `expected batched rocks, got ${rocks.count}`);
  // AD P0: near/mid evergreen visual share ≤30% (instance proxy)
  const evergreenShare = pine.count / Math.max(1, oak.count + pine.count);
  assert.ok(
    evergreenShare <= 0.30,
    `evergreen share ${evergreenShare.toFixed(3)} exceeds 0.30 (pine=${pine.count}, oak=${oak.count})`,
  );

  const trees = [...instanceXZ(oak), ...instanceXZ(pine)];
  const stones = instanceXZ(rocks);
  const ford = LEVEL1_CAPTURE_POINTS[0];
  const pass = LEVEL1_CAPTURE_POINTS[1];
  const nearFord = trees.filter((p) => {
    const d = Math.hypot(p.x - ford.x, p.z - ford.z);
    return d > ford.radius * 0.55 && d < ford.radius + 48;
  });
  const nearPass = trees.filter((p) => {
    const d = Math.hypot(p.x - pass.x, p.z - pass.z);
    return d > pass.radius * 0.55 && d < pass.radius + 48;
  });
  assert.ok(nearFord.length >= 8, `ford fringe should show woods, got ${nearFord.length}`);
  assert.ok(nearPass.length >= 8, `east-pass fringe should show woods, got ${nearPass.length}`);
  assert.ok(
    stones.some((p) => Math.hypot(p.x - ford.x, p.z - ford.z) < ford.radius + 56) ||
      stones.some((p) => Math.hypot(p.x - pass.x, p.z - pass.z) < pass.radius + 56),
    'main field should show rocks near a camp fringe',
  );

  const blockingTrees = trees.filter((p) => isCampaignMarchClearing(p.x, p.z) || isInRiverFord(p.x, p.z));
  const blockingRocks = stones.filter((p) => isCampaignMarchClearing(p.x, p.z) || isInRiverFord(p.x, p.z));
  assert.equal(blockingTrees.length, 0, `trees blocking corridors: ${blockingTrees.length}`);
  assert.equal(blockingRocks.length, 0, `rocks blocking corridors: ${blockingRocks.length}`);

  const yardTrees = trees.filter((p) =>
    CAMPAIGN_CAMP_DRESSING.some((camp) => Math.hypot(p.x - camp.cx, p.z - camp.cz) < camp.palisadeRadius),
  );
  assert.equal(yardTrees.length, 0, 'camp yards must stay clear of trees');

  assert.equal(isCampaignMarchClearing(WORLD.suziConfluenceFord.x, WORLD.suziConfluenceFord.z), true);
  assert.equal(isCampaignFringeWoods(WORLD.suziConfluenceFord.x, WORLD.suziConfluenceFord.z), false);
});

test('Campaign opening vanguard deploys five mixed companies instead of three mono-type camps', () => {
  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 1, 'sarhu');
  const state = sim.getState();
  const playable = state.squads.filter((s) => s.faction === 'ming' && s.isVanguardPlayer);
  assert.equal(playable.length, LEVEL1_VANGUARD_COMPANY_COUNT * 3 + 1);
  assert.equal(
    playable.reduce((n, s) => n + s.aliveCount, 0),
    LEVEL1_VANGUARD_ALL_TOTAL,
  );
  const cav = playable.find((s) => s.id === LEVEL1_VANGUARD_CAVALRY_ID)!;
  assert.ok(cav, 'opening vanguard must include 1 standalone Liaodong cavalry squad');
  assert.equal(cav.unitType, 'ming_liaodong_cavalry');
  assert.equal(cav.aliveCount, LEVEL1_VANGUARD_CAVALRY_COUNT);
  assert.equal(cav.companyId, null);
  const infantryCompanies = playable.filter((s) => s.companyId != null);
  assert.equal(
    infantryCompanies.reduce((n, s) => n + s.aliveCount, 0),
    LEVEL1_VANGUARD_TOTAL,
  );
  assert.equal(
    playable.filter((s) => s.unitType === 'ming_shield_guard').reduce((n, s) => n + s.aliveCount, 0),
    LEVEL1_VANGUARD_COUNTS.shield,
  );
  assert.equal(
    playable.filter((s) => s.unitType === 'ming_spearman').reduce((n, s) => n + s.aliveCount, 0),
    LEVEL1_VANGUARD_COUNTS.spear,
  );
  assert.equal(
    playable.filter((s) => s.unitType === 'ming_matchlock').reduce((n, s) => n + s.aliveCount, 0),
    LEVEL1_VANGUARD_COUNTS.matchlock,
  );

  for (let i = 0; i < LEVEL1_VANGUARD_COMPANY_COUNT; i++) {
    const companyId = LEVEL1_VANGUARD_COMPANY_IDS[i];
    const label = LEVEL1_VANGUARD_COMPANY_LABELS[i];
    const shield = state.squads.find((s) => s.id === level1VanguardSubunitId(i, 'shield'))!;
    const spear = state.squads.find((s) => s.id === level1VanguardSubunitId(i, 'spear'))!;
    const fire = state.squads.find((s) => s.id === level1VanguardSubunitId(i, 'matchlock'))!;
    assert.equal(shield.companyId, companyId);
    assert.equal(spear.companyId, companyId);
    assert.equal(fire.companyId, companyId);
    assert.equal(shield.name, label);
    assert.equal(spear.name, label);
    assert.equal(fire.name, label);
    assert.equal(shield.aliveCount, LEVEL1_VANGUARD_PER_COMPANY.shield);
    assert.equal(spear.aliveCount, LEVEL1_VANGUARD_PER_COMPANY.spear);
    assert.equal(fire.aliveCount, LEVEL1_VANGUARD_PER_COMPANY.matchlock);
    assert.equal(shield.formationShape, 'line');
    assert.equal(shield.customCols, 14);
    // 队内盾前、枪中、铳后（朝东 1.55，沿朝向有纵深）
    const along = (a: { centerX: number; centerZ: number }, b: { centerX: number; centerZ: number }) => {
      const fwdX = Math.sin(1.55);
      const fwdZ = Math.cos(1.55);
      return (a.centerX - b.centerX) * fwdX + (a.centerZ - b.centerZ) * fwdZ;
    };
    assert.ok(along(shield, spear) > 4, `company ${i + 1} shield should stand ahead of spear`);
    assert.ok(along(spear, fire) > 4, `company ${i + 1} spear should stand ahead of matchlock`);
  }

  // 点选一队刀牌子队 → 整队三兵种同选
  sim.selectSquads([level1VanguardSubunitId(2, 'shield')], false);
  const afterPick = sim.getState().squads.filter((s) => s.selected && s.isVanguardPlayer);
  assert.equal(afterPick.length, 3);
  assert.ok(afterPick.every((s) => s.companyId === LEVEL1_VANGUARD_COMPANY_IDS[2]));

  // 开局默认全选含五队混编 + 1 支辽东轻骑
  sim.selectAllMingSquads();
  assert.equal(
    sim.getState().squads.filter((s) => s.selected && s.isVanguardPlayer).length,
    LEVEL1_VANGUARD_COMPANY_COUNT * 3 + 1,
  );
});


test('Select-all drag and click keep five mixed companies abreast with Liaodong cavalry on the outer flank', () => {
  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 1, 'sarhu');
  sim.selectAllMingSquads();
  const state = sim.getState();
  const selected = state.squads.filter((s) => s.selected && s.isVanguardPlayer && s.aliveCount > 0);
  assert.equal(selected.length, 16);
  const centers = selected.map((s) => ({ x: s.centerX, z: s.centerZ }));
  const types = selected.map((s) => s.unitType);
  const counts = selected.map((s) => s.initialCount);
  const hints = selected.map((s) => ({
    companyId: s.companyId,
    authorizedCount: s.initialCount,
    formationShape: s.formationShape,
  }));
  const facing = 1.55;
  const ford = WORLD.suziConfluenceFord;
  // Long line so five companies can stand abreast.
  const lineStart = {
    x: ford.x - 80 * Math.sin(facing) - 70 * Math.cos(facing),
    z: ford.z - 80 * Math.cos(facing) + 70 * Math.sin(facing),
  };
  const lineEnd = {
    x: ford.x - 80 * Math.sin(facing) + 70 * Math.cos(facing),
    z: ford.z - 80 * Math.cos(facing) - 70 * Math.sin(facing),
  };
  const dragTargets = computeLineFormationTargets(centers, lineStart, lineEnd, 1.38, types, counts, hints);
  const pointTargets = computeMultiSquadTargets(centers, ford.x - 80, ford.z, facing, types, counts, hints);
  assert.equal(dragTargets.length, 16);
  assert.equal(pointTargets.length, 16);

  for (const [label, targets] of [
    ['dragLine', dragTargets],
    ['multiMove', pointTargets],
  ] as const) {
    const uniq = new Set(targets.map((c) => `${c.x.toFixed(1)},${c.z.toFixed(1)}`));
    assert.ok(uniq.size >= 12, `${label}: expected distinct slots, got ${uniq.size}`);

    const fwdX = Math.sin((targets[0].facing));
    const fwdZ = Math.cos((targets[0].facing));
    const rightX = Math.cos(targets[0].facing);
    const rightZ = -Math.sin(targets[0].facing);
    // Each company keeps shield-spear-matchlock depth, not a single type wall.
    for (let i = 0; i < LEVEL1_VANGUARD_COMPANY_COUNT; i++) {
      const ids = {
        shield: selected.findIndex((s) => s.id === level1VanguardSubunitId(i, 'shield')),
        spear: selected.findIndex((s) => s.id === level1VanguardSubunitId(i, 'spear')),
        fire: selected.findIndex((s) => s.id === level1VanguardSubunitId(i, 'matchlock')),
      };
      const proj = (idx: number) => targets[idx].x * fwdX + targets[idx].z * fwdZ;
      assert.ok(proj(ids.shield) > proj(ids.spear), `${label}: company ${i + 1} shield should lead spear`);
      assert.ok(proj(ids.spear) > proj(ids.fire), `${label}: company ${i + 1} spear should lead matchlock`);
      const lat = (idx: number) => targets[idx].x * rightX + targets[idx].z * rightZ;
      assert.ok(
        Math.abs(lat(ids.shield) - lat(ids.spear)) < 8,
        `${label}: company ${i + 1} layers should stay stacked, not spread into a type wall`,
      );
    }
  }
});

test('East Pass south gate keeps an 8m-wide path clear of tents', () => {
  const camp = CAMPAIGN_CAMP_DRESSING.find((c) => c.id === 'dressing_east_pass_earthwork');
  assert.ok(camp, 'eastPassCamp dressing missing');
  const southGate = Math.PI / 2;
  const gx = Math.cos(southGate);
  const gz = Math.sin(southGate);
  const laneHalf = 4;
  const tentRadius = (scale: number) => 2.08 * scale;

  for (const tent of camp.tents) {
    assert.equal(
      isCampGateLane(camp, tent.x, tent.z),
      false,
      `tent at (${tent.x.toFixed(2)}, ${tent.z.toFixed(2)}) still sits in a gate lane`,
    );
    const dx = tent.x - camp.cx;
    const dz = tent.z - camp.cz;
    const along = dx * gx + dz * gz;
    const lat = dx * -gz + dz * gx;
    const nearCorridor = along > 6 && along < camp.palisadeRadius + 3;
    if (nearCorridor) {
      assert.ok(
        Math.abs(lat) - tentRadius(tent.scale) >= laneHalf,
        `south-gate 8m path blocked by tent at lat=${lat.toFixed(2)} scale=${tent.scale}`,
      );
    }
  }
});

test('Vanguard company labels are 先遣第一队…第五队 and never 先遣三队', () => {
  assert.equal(LEVEL1_VANGUARD_COMPANY_COUNT, 5);
  assert.deepEqual([...LEVEL1_VANGUARD_COMPANY_LABELS], [
    '先遣第一队',
    '先遣第二队',
    '先遣第三队',
    '先遣第四队',
    '先遣第五队',
  ]);
  for (const label of LEVEL1_VANGUARD_COMPANY_LABELS) {
    assert.equal(label.includes('先遣三队'), false, `forbidden short label in ${label}`);
  }

  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  const companyNames = new Set(
    sim
      .getState()
      .squads.filter((s) => s.isVanguardPlayer && s.companyId)
      .map((s) => s.name),
  );
  assert.deepEqual([...companyNames].sort(), [...LEVEL1_VANGUARD_COMPANY_LABELS].sort());
  assert.equal([...companyNames].some((n) => n.includes('先遣三队')), false);
  const cavSq = sim
    .getState()
    .squads.find((s) => s.isVanguardPlayer && !s.companyId);
  assert.equal(cavSq?.name, '辽东轻骑');
});

test('Residual ice scale is zero inside ford radius+16 and the opening crossing belt', () => {
  setActiveScenario('sarhu');
  invalidateTerrainCache();
  const scene = new THREE.Scene();
  const env = buildBattlefieldEnvironment(scene, makeMockAssetTextureSet());
  const river = env.group.getObjectByName('hun_suzi_river_and_ice');
  assert.ok(river, 'hun_suzi_river_and_ice group missing');
  const floeMesh = river.children.find((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh);
  assert.ok(floeMesh?.isInstancedMesh, 'ice floe instanced mesh missing');

  const fords = [WORLD.suziConfluenceFord, WORLD.suziSouthFord, WORLD.hunNorthFord];
  for (const ford of fords) {
    assert.equal(isCampaignResidualIceSuppressed(ford.x, ford.z), true);
    assert.equal(isCampaignResidualIceSuppressed(ford.x + ford.radius + 15, ford.z), true);
  }
  const originX = WORLD.suziConfluenceFord.x - 70 * Math.sin(1.55);
  const originZ = WORLD.suziConfluenceFord.z - 70 * Math.cos(1.55);
  assert.equal(isCampaignResidualIceSuppressed(originX, originZ), true);

  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  let suppressedSeen = 0;
  for (const t of [0, 8, 22, 45]) {
    env.update(t, 1, []);
    for (let i = 0; i < floeMesh.count; i++) {
      floeMesh.getMatrixAt(i, mat);
      mat.decompose(pos, quat, scl);
      if (isCampaignResidualIceSuppressed(pos.x, pos.z)) {
        suppressedSeen++;
        assert.ok(
          Math.abs(scl.x) < 1e-6 && Math.abs(scl.y) < 1e-6 && Math.abs(scl.z) < 1e-6,
          `floe ${i} at t=${t} still scaled (${scl.x.toFixed(3)}) inside residual-ice suppression`,
        );
      }
    }
  }
  assert.ok(suppressedSeen > 0, 'expected at least one floe to enter a suppressed ford or opening belt');
  env.dispose();
});

test('Southwest evac seg2 8m safe band is walkable while Jilin and Tiebei cliffs stay steep', () => {
  setActiveScenario('sarhu');
  invalidateTerrainCache();
  const evac = WORLD.withdrawalWaypoints;
  const a = evac[2];
  const b = evac[3];
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dz);
  const tx = dx / len;
  const tz = dz / len;
  // Match generateSarhuRawHeight: southX,southZ = (-dz, dx) / len
  const sx = -dz / len;
  const sz = dx / len;

  let unsafe = 0;
  for (let i = 1; i <= 9; i++) {
    const t = i / 10;
    for (const lat of [0, 4, 8]) {
      const x = a.x + tx * (len * t) + sx * lat;
      const z = a.z + tz * (len * t) + sz * lat;
      if (isDeepWater(x, z)) {
        unsafe++;
        continue;
      }
      const slope = sampleTerrainSlope(x, z);
      if (slope > MAX_INFANTRY_SLOPE || !isTraversableTarget(x, z, false)) unsafe++;
    }
  }
  assert.equal(unsafe, 0, `evac seg2 8m safe band has ${unsafe} unwalkable infantry samples`);

  const jilin = WORLD.jilinCliffCenter;
  let steepJilin = 0;
  for (let x = jilin.x - 40; x <= jilin.x + 40; x += 4) {
    for (let z = jilin.z - 40; z <= jilin.z + 40; z += 4) {
      if (!isOnJilinCliff(x, z) || isDeepWater(x, z)) continue;
      if (sampleTerrainSlope(x, z) > MAX_INFANTRY_SLOPE) steepJilin++;
    }
  }
  assert.ok(steepJilin >= 40, `Jilin cliff should stay steep, got ${steepJilin} dry >24deg samples`);

  let steepTiebei = 0;
  for (const [x, z] of [
    [180, -135],
    [360, -142],
    [40, -118],
    [495, -146],
  ] as const) {
    for (let ox = -8; ox <= 8; ox += 4) {
      for (let oz = -8; oz <= 8; oz += 4) {
        const px = x + ox;
        const pz = z + oz;
        if (sarhuTiebeiRidgeDist(px, pz) > 14 || isDeepWater(px, pz) || isOnJilinCliff(px, pz)) continue;
        if (sampleTerrainSlope(px, pz) > MAX_INFANTRY_SLOPE) steepTiebei++;
      }
    }
  }
  assert.ok(steepTiebei >= 8, `Tiebei ridge should stay steep, got ${steepTiebei} dry >24deg samples`);
});

