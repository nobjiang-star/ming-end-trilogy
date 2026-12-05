import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  buildBattlefieldEnvironment,
  buildTrainingEnvironment,
  type SceneAtmosphereLights,
} from '../src/assets/terrainAndProps';
import type { AssetTextureSet, PbrTextureMaps } from '../src/assets/textures';
import { setActiveScenario } from '../src/shared/contracts';

function makeDummyTexture(): THREE.CanvasTexture {
  const tex = new THREE.DataTexture(new Uint8Array([180, 180, 180, 255]), 1, 1);
  tex.needsUpdate = true;
  return tex as unknown as THREE.CanvasTexture;
}

function makeDummyPbr(): PbrTextureMaps {
  return {
    map: makeDummyTexture(),
    bumpMap: makeDummyTexture(),
    roughnessMap: makeDummyTexture(),
  };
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

test('Training visuals use thaw-mud/puddle splats, #FF8C2A firelight pool, overcast #4A5D78 lighting, and stay isolated from sarhu', () => {
  const prevScenario = 'sarhu';
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0xb5c0ca, 0.00085);

  const sunLight = new THREE.DirectionalLight('#ffe6c4', 2.65);
  const hemiLight = new THREE.HemisphereLight('#b8cadb', '#5b5044', 0.62);
  const rimLight = new THREE.DirectionalLight('#7c96b2', 0.44);

  let lastSkyHorizon: THREE.Color | null = null;
  let lastSkyMid: THREE.Color | null = null;
  const lights: SceneAtmosphereLights = {
    scene,
    skyUpdater: (fogColor, _wind, _night, overrides) => {
      lastSkyHorizon = fogColor.clone();
      lastSkyMid = overrides?.midColor ? overrides.midColor.clone() : null;
    },
    baseEnvIntensity: 0.68,
    sunLight,
    hemiLight,
    rimLight,
  };

  const mockTex = makeMockAssetTextureSet();

  setActiveScenario('training');
  const trainingEnv = buildTrainingEnvironment(scene, mockTex);

  // 1. 地形 splat 通道：中区演武大坪湿泥、水洼、克制残雪兼备（绝不盖白或做成溜冰场），外围山坡雪量更高
  const terrain = trainingEnv.terrainMesh as THREE.Mesh;
  assert.equal(terrain.name, 'training_terrain');
  const posAttr = terrain.geometry.getAttribute('position') as THREE.BufferAttribute;
  const splatAttr = terrain.geometry.getAttribute('aTrainSplat') as THREE.BufferAttribute;
  assert.ok(splatAttr && splatAttr.itemSize === 4);

  let paradeTotal = 0;
  let paradeMudCount = 0;
  let paradePuddleCount = 0;
  let paradeSnowCount = 0;
  let outerTotal = 0;
  let outerSnowCount = 0;
  for (let i = 0; i < splatAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vz = posAttr.getZ(i);
    const mud = splatAttr.getX(i);
    const puddle = splatAttr.getY(i);
    const snow = splatAttr.getZ(i);
    if (Math.abs(vx) <= 88 && Math.abs(vz) <= 66) {
      paradeTotal++;
      if (mud > 0.35) paradeMudCount++;
      if (puddle > 0.35) paradePuddleCount++;
      if (snow > 0.35) paradeSnowCount++;
    } else {
      outerTotal++;
      if (snow > 0.35) outerSnowCount++;
    }
  }
  const paradePuddleFrac = paradePuddleCount / paradeTotal;
  const paradeSnowFrac = paradeSnowCount / paradeTotal;
  const outerSnowFrac = outerSnowCount / outerTotal;
  assert.ok(paradeMudCount > 50, `expected wet mud vertices on parade ground, got ${paradeMudCount}`);
  assert.ok(
    paradePuddleFrac > 0.01 && paradePuddleFrac < 0.25,
    `parade puddle coverage out of range: ${paradePuddleFrac}`,
  );
  assert.ok(
    paradeSnowFrac > 0.01 && paradeSnowFrac < 0.25,
    `parade snow coverage out of range: ${paradeSnowFrac}`,
  );
  assert.ok(
    outerSnowFrac > paradeSnowFrac,
    `expected higher snow on outer rim (${outerSnowFrac}) than parade ground (${paradeSnowFrac})`,
  );

  // 2. 点将台、炮械铁件、火盆火焰与火星、谷地雾带及 #FF8C2A 动态点光池
  assert.ok(trainingEnv.group.getObjectByName('dais_rammed_earth'));
  assert.ok(trainingEnv.group.getObjectByName('dais_stone_curb'));
  assert.ok(trainingEnv.group.getObjectByName('dais_slate_roof'));
  assert.ok(trainingEnv.group.getObjectByName('dais_war_drums'));
  assert.ok(trainingEnv.group.getObjectByName('training_artillery_and_braziers_iron'));
  assert.ok(trainingEnv.group.getObjectByName('training_brazier_coals'));
  assert.ok(trainingEnv.group.getObjectByName('training_brazier_flames'));
  assert.ok(trainingEnv.group.getObjectByName('training_brazier_embers'));
  assert.ok(trainingEnv.group.getObjectByName('training_valley_mist'));

  const lightPool = trainingEnv.group.getObjectByName('training_fire_light_pool');
  assert.ok(lightPool);
  const pointLights = lightPool.children.filter(
    (c): c is THREE.PointLight => c instanceof THREE.PointLight,
  );
  assert.ok(pointLights.length >= 4 && pointLights.length <= 8);
  for (const pl of pointLights) {
    assert.equal(pl.color.getHex(), 0xff8c2a);
    assert.ok(pl.intensity > 5, 'firelight pool must be active at t=0');
  }

  // 更新相机位置驱动最近火光池与火焰闪烁
  trainingEnv.update(1.5, 1, [], new THREE.Vector3(-124, 45, 16));
  for (const pl of pointLights) {
    assert.ok(pl.intensity > 5);
  }

  // 3. 早春辽东冷蓝灰阴云光影（#4A5D78 基调，蓝色分量明显高于红色，不再晒白）
  trainingEnv.applyStageAtmosphere(0, 0, 0, lights);
  assert.ok(lastSkyHorizon && lastSkyHorizon.b > lastSkyHorizon.r);
  assert.ok(lastSkyMid && lastSkyMid.getHex() === 0x4a5d78);
  assert.ok(sunLight.color.b > sunLight.color.r);
  assert.ok(sunLight.intensity < 2.2);

  trainingEnv.dispose();
  assert.equal(scene.getObjectByName('training_ground_env'), undefined);

  // 4. 切回 sarhu 时，第一关光影与独立环境完全隔离恢复
  setActiveScenario(prevScenario);
  const sarhuEnv = buildBattlefieldEnvironment(scene, mockTex);
  sarhuEnv.applyStageAtmosphere(0, 0, 0, lights);
  assert.equal(sunLight.color.getHex(), 0xe8d6b4);
  assert.equal(hemiLight.color.getHex(), 0x9eafbf);
  assert.equal(sarhuEnv.group.getObjectByName('training_artillery_and_braziers_iron'), undefined);
  sarhuEnv.dispose();
});
