import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  ENV_P1_GLB_PATHS,
  ENV_P1_MODEL_SLOTS,
  getEnvP1SlotUrl,
  resolveAvailableEnvP1Slots,
} from '../src/assets/glbRegistry';
import {
  ENV_P1_JIEFAN_YARD_GROUP,
  ENV_P1_SETTLEMENT_GROUP,
  buildCampaignEnvP1,
  buildEnvP1PlacementTable,
  createEnvP1PlaceholderGeometry,
  getEnvP1DryFieldCenters,
} from '../src/assets/campaignEnvP1';
import {
  buildBattlefieldEnvironment,
  buildTrainingEnvironment,
  sampleSarhuTerrainSplatWeights,
} from '../src/assets/terrainAndProps';
import type { AssetTextureSet, PbrTextureMaps } from '../src/assets/textures';
import { WORLD, distToPath, setActiveScenario } from '../src/shared/contracts';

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

test('ENV_P1 registry paths point at models/env and resolve empty when missing', () => {
  assert.equal(ENV_P1_MODEL_SLOTS.length, 11);
  assert.equal(getEnvP1SlotUrl('env_aframe_hoist'), '/models/env/env_aframe_hoist.glb');
  assert.equal(ENV_P1_GLB_PATHS.env_ferry_shelter, '/models/env/env_ferry_shelter.glb');
  assert.deepEqual(resolveAvailableEnvP1Slots([]), []);
  assert.deepEqual(
    resolveAvailableEnvP1Slots(['/public/models/env/env_ferry_pier.glb']),
    ['env_ferry_pier'],
  );
});

test('P1 placement: 2 hut clusters totaling 5–8, aframe in yard, no fort batch names', () => {
  const table = buildEnvP1PlacementTable();
  const huts = table.filter((p) => p.slot.startsWith('env_hut_thatch_'));
  assert.ok(huts.length >= 5 && huts.length <= 8, `hut count ${huts.length}`);
  const settlementHuts = huts.filter((p) => p.group === ENV_P1_SETTLEMENT_GROUP);
  // 2 clusters implied by estuary vs riverside coords spread
  const xs = settlementHuts.map((p) => p.x);
  assert.ok(Math.max(...xs) - Math.min(...xs) > 40, 'two spatially separated hut clusters');
  const aframe = table.filter((p) => p.slot === 'env_aframe_hoist');
  assert.equal(aframe.length, 1);
  assert.equal(aframe[0].group, ENV_P1_JIEFAN_YARD_GROUP);
  assert.ok(table.every((p) => !p.slot.startsWith('fort_')));
});

test('aframe placeholder silhouette is dual-post crossbeam rope, not crane', () => {
  const geo = createEnvP1PlaceholderGeometry('env_aframe_hoist');
  assert.ok(geo.getAttribute('position').count > 8);
  // 已锁口径：双柱人字 + 横梁 + 垂绳（非吊臂）。外撇柱会使 bbox 偏宽，勿用错误 bbox 阈值卡剪影。
  assert.equal(
    geo.userData.aframeSilhouette,
    'dual_post_crossbeam_rope',
    'geometry must carry dual_post_crossbeam_rope mark',
  );
  // 结构健全性：有足够顶点表达立柱/梁/绳，且无「超长单臂」极端扁平（z 向极薄的人字侧影可接受）
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const size = new THREE.Vector3();
  bb.getSize(size);
  assert.ok(size.y > 2.5, `aframe height readable, y=${size.y}`);
  assert.ok(size.x > 1.5 && size.x < 8, `dual posts span, x=${size.x}`);
  geo.dispose();
});

test('mud rut splat stronger on road than off-road; dry field boosts grass near settlement', () => {
  setActiveScenario('sarhu');
  const roadPt = WORLD.fushunNorthRoad[2];
  const onRoad = sampleSarhuTerrainSplatWeights(roadPt.x, roadPt.z);
  // Offset perpendicular ~18m off road
  const off = sampleSarhuTerrainSplatWeights(roadPt.x, roadPt.z + 18);
  assert.ok(onRoad.mud > off.mud + 0.05, `onRoad.mud=${onRoad.mud} off.mud=${off.mud}`);
  assert.ok(onRoad.mud + onRoad.grass + onRoad.snow + onRoad.rock > 0.99);

  const centers = getEnvP1DryFieldCenters();
  const dry = centers[1];
  const near = sampleSarhuTerrainSplatWeights(dry.x, dry.z);
  const far = sampleSarhuTerrainSplatWeights(dry.x + 120, dry.z + 120);
  // Near dry field should not be asphalt (mud+grass dominate) and grass readable
  assert.ok(near.grass > 0.2, `near.grass=${near.grass}`);
  assert.ok(near.mud + near.grass > far.snow, 'dry field not snow-dominated');
  // Road distance helper sanity
  assert.ok(distToPath(roadPt.x, roadPt.z, WORLD.fushunNorthRoad) < 0.5);
});

test('battlefield mounts P1 env groups; training does not; placeholders when glb missing', () => {
  setActiveScenario('sarhu');
  const tex = makeMockAssetTextureSet();
  const scene = new THREE.Scene();
  const env = buildBattlefieldEnvironment(scene, tex);
  const root = env.group;
  assert.equal(root.name, 'sarhu_battlefield_env');
  const settlement = root.getObjectByName(ENV_P1_SETTLEMENT_GROUP);
  const yard = root.getObjectByName(ENV_P1_JIEFAN_YARD_GROUP);
  assert.ok(settlement, 'settlement group missing');
  assert.ok(yard, 'yard group missing');

  let placeholderCount = 0;
  let aframeOk = false;
  settlement!.traverse((o) => {
    if (o.userData?.envP1Placeholder) placeholderCount += 1;
  });
  yard!.traverse((o) => {
    if (o.userData?.envP1Placeholder) placeholderCount += 1;
    if (o.userData?.aframeSilhouette === 'dual_post_crossbeam_rope') aframeOk = true;
  });
  assert.ok(placeholderCount > 0, 'expected placeholders while env glb absent');
  assert.ok(aframeOk, 'aframe silhouette flag missing');

  // P1 两组不得挂在工事 batch 下（campaign_fort_batches 本就在 campaign_landmarks 里，
  // 对大 Three 对象做 assert.equal 会挂死 Node；改查 parent 链 name 字符串）
  const isDescendantOfNamed = (obj: THREE.Object3D, ancestorName: string): boolean => {
    let p: THREE.Object3D | null = obj.parent;
    while (p) {
      if (p.name === ancestorName) return true;
      p = p.parent;
    }
    return false;
  };
  assert.equal(settlement!.parent?.name, 'sarhu_battlefield_env');
  assert.equal(yard!.parent?.name, 'sarhu_battlefield_env');
  assert.equal(
    isDescendantOfNamed(settlement!, 'campaign_fort_batches'),
    false,
    'settlement must not be under campaign_fort_batches',
  );
  assert.equal(
    isDescendantOfNamed(yard!, 'campaign_fort_batches'),
    false,
    'yard must not be under campaign_fort_batches',
  );

  env.dispose();

  setActiveScenario('training');
  const tScene = new THREE.Scene();
  const training = buildTrainingEnvironment(tScene, tex);
  assert.equal(tScene.getObjectByName(ENV_P1_SETTLEMENT_GROUP), undefined);
  assert.equal(tScene.getObjectByName(ENV_P1_JIEFAN_YARD_GROUP), undefined);
  training.dispose();
  setActiveScenario('sarhu');
});

test('buildCampaignEnvP1 alone mounts both groups under parent', () => {
  const parent = new THREE.Group();
  parent.name = 'sarhu_battlefield_env';
  const handle = buildCampaignEnvP1(parent);
  assert.equal(handle.settlement.parent, parent);
  assert.equal(handle.jiefanYard.parent, parent);
  assert.ok(handle.placeholderSlots.length >= 8);
  assert.equal(handle.loadedSlots.length, 0);
  handle.dispose();
});
