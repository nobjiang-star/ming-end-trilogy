import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createFortificationVisuals } from '../src/assets/fortificationMeshes';
import { createCampaignLandmarks } from '../src/assets/campaignLandmarks';
import {
  CAMPAIGN_FORT_GLB_SLOTS,
  DC1_EARTHWORK_BATCH_NAME,
  DC1_EARTHWORK_SLOTS,
  DC3_ABATIS_BATCH_NAME,
  DC3_ABATIS_SLOTS,
  DC10_GATE_BATCH_NAME,
  DC10_GATE_SLOTS,
  DC11_PROP_BATCH_NAME,
  DC11_PROP_SLOTS,
  FORT_SLOTS_ACCESS_REFUSED,
} from '../src/assets/campaignFortBatches';
import { CAMPAIGN_CAMP_DRESSING } from '../src/shared/campaignCampDressing';
import { LEVEL1_CAPTURE_POINTS } from '../src/shared/level1Campaign';
import { sampleTerrainHeight, setActiveScenario, WORLD } from '../src/shared/contracts';

test('neither map creates fort geometry or pick proxies', () => {
  for (const scenario of ['sarhu', 'training'] as const) {
    const forts = createFortificationVisuals(scenario);
    assert.deepEqual(forts.hitTargets, []);
    forts.update([], 'stale_gate', new Set(['stale_gate']), 300, []);
    assert.deepEqual(forts.group.children, []);
    forts.dispose();
  }
});

test('open-ground capture rings and fort_* GLB batches stay within 14 DC and zero-raycast', () => {
  setActiveScenario('sarhu');
  const { group, update, dispose, fortBatches } = createCampaignLandmarks();
  assert.deepEqual(
    group.children.map((m) => m.name),
    [
      'cp_suzi_ford',
      'cp_east_pass',
      'landmark_suzi_palisade_camp',
      'landmark_east_pass_earthwork',
      'campaign_fort_batches',
      'campaign_fort_fallback_temp',
    ],
  );

  // 2 rings + 8 fort batch meshes (DC1 earthwork BatchedMesh + DC2 palisade + DC3 abatis + DC4 watchtower
  // + DC5 tent BatchedMesh + DC6 brazier + DC7 flame + DC10 gate_leaf) + 0 fallback meshes = 10 meshes (<= 14 hard cap).
  let meshCount = 0;
  group.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) meshCount++;
  });
  assert.ok(meshCount <= 14, `Expected <= 14 draw-call meshes, got ${meshCount}`);
  assert.ok(meshCount <= 14, `Expected <= 14 draw-call meshes, got ${meshCount}`);

  // fort_earth_parapet 已彻底退役
  assert.equal(group.getObjectByName('fort_earth_parapet'), undefined);
  assert.ok(fortBatches.formalMeshes.fort_earth_footing instanceof THREE.BatchedMesh);
  assert.ok(group.getObjectByName('fort_tent_supply') instanceof THREE.BatchedMesh);
  assert.ok(fortBatches.formalMeshes.fort_gate_leaf instanceof THREE.BatchedMesh);

  // fort_* 槽位：拒绝接入清单内一律 missing；其余缺模 count=0，严禁 Box/Cylinder
  const dc1Set = new Set<string>(DC1_EARTHWORK_SLOTS);
  const dc3Set = new Set<string>(DC3_ABATIS_SLOTS);
  const dc10Set = new Set<string>(DC10_GATE_SLOTS);
  const dc11Set = new Set<string>(DC11_PROP_SLOTS);
  for (const slot of CAMPAIGN_FORT_GLB_SLOTS) {
    if (FORT_SLOTS_ACCESS_REFUSED.has(slot)) {
      assert.equal(fortBatches.slotsStatus[slot].state, 'missing', `${slot} must stay refused`);
      assert.equal(fortBatches.slotsStatus[slot].activeInstances, 0);
      assert.equal(fortBatches.formalMeshes[slot].visible, false);
      continue;
    }
    const mesh = fortBatches.formalMeshes[slot];
    if (dc1Set.has(slot)) {
      assert.ok(mesh instanceof THREE.BatchedMesh, `Expected shared DC1 BatchedMesh for ${slot}`);
      assert.equal(mesh.name, DC1_EARTHWORK_BATCH_NAME);
      assert.equal(mesh.userData.activeInstanceCount, 0);
    } else if (dc3Set.has(slot)) {
      assert.ok(mesh instanceof THREE.BatchedMesh, `Expected DC3 BatchedMesh for ${slot}`);
      assert.equal(mesh.name, DC3_ABATIS_BATCH_NAME);
      assert.equal(mesh.userData.activeInstanceCount, 0);
    } else if (dc10Set.has(slot)) {
      assert.ok(mesh instanceof THREE.BatchedMesh, `Expected DC10 BatchedMesh for ${slot}`);
      assert.equal(mesh.name, DC10_GATE_BATCH_NAME);
      assert.equal(mesh.userData.activeInstanceCount, 0);
    } else if (dc11Set.has(slot)) {
      assert.ok(mesh instanceof THREE.BatchedMesh, `Expected DC11 BatchedMesh for ${slot}`);
      assert.equal(mesh.name, DC11_PROP_BATCH_NAME);
      assert.equal(mesh.userData.activeInstanceCount, 0);
    } else if (slot === 'fort_tent_supply') {
      assert.ok(mesh instanceof THREE.BatchedMesh, `Expected DC5 BatchedMesh for ${slot}`);
      assert.equal(mesh.name, slot);
      assert.equal(mesh.userData.activeInstanceCount, 0);
    } else {
      assert.ok(mesh instanceof THREE.InstancedMesh, `Expected InstancedMesh for ${slot}`);
      assert.equal(mesh.name, slot);
      assert.equal(mesh.count, 0, `${slot} must stay count=0 when GLB is missing`);
    }
    assert.equal(mesh.visible, false, `${slot} must stay invisible when GLB is missing`);
    assert.equal(mesh.castShadow, false);
    assert.equal(mesh.receiveShadow, true);
    assert.equal(
      mesh.geometry.getAttribute('position'),
      undefined,
      `${slot} must not contain Box/Cylinder placeholder geometry`,
    );
    assert.equal(fortBatches.slotsStatus[slot].state, 'missing');
    assert.equal(fortBatches.slotsStatus[slot].activeInstances, 0);
  }

  // fort_flame 合批两寨共用，火焰不接阴影也不投阴影
  const totalCampfires = CAMPAIGN_CAMP_DRESSING.reduce((n, c) => n + c.campfires.length, 0);
  const flameMesh = group.getObjectByName('fort_flame') as THREE.InstancedMesh;
  assert.ok(flameMesh?.isInstancedMesh);
  assert.equal(flameMesh.count, totalCampfires);
  assert.equal(flameMesh.castShadow, false);
  assert.equal(flameMesh.receiveShadow, false);
  assert.equal(fortBatches.getDrawCallEstimate(), 1);

  // 临时回退组必须隐藏且不含占位网格
  const tempFallback = group.getObjectByName('campaign_fort_fallback_temp')!;
  assert.equal(tempFallback.userData.temporaryFallback, true);
  assert.equal(tempFallback.visible, false);
  assert.equal(tempFallback.children.length, 0);

  const suziCamp = group.getObjectByName('landmark_suzi_palisade_camp')!;
  const passCamp = group.getObjectByName('landmark_east_pass_earthwork')!;
  assert.equal(suziCamp.userData.label, '木栅渡口营');
  assert.equal(passCamp.userData.label, '东坡土垒要隘');

  for (const cp of LEVEL1_CAPTURE_POINTS) {
    const ring = group.getObjectByName(cp.id) as THREE.Mesh;
    assert.equal(ring.position.x, cp.x);
    assert.equal(ring.position.z, cp.z);
    const pos = ring.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const r = Math.hypot(pos.getX(i), pos.getZ(i));
      assert.ok(r <= cp.radius + 0.001 && r >= cp.radius - 0.81);
      const surface = Math.max(WORLD.waterLevel, sampleTerrainHeight(cp.x + pos.getX(i), cp.z + pos.getZ(i)));
      assert.ok(Math.abs(pos.getY(i) - surface - 0.22) < 0.001);
    }
    group.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(new THREE.Vector3(cp.x + cp.radius - 0.4, 300, cp.z), new THREE.Vector3(0, -1, 0));
    assert.equal(ray.intersectObject(group, true).length, 0);
  }

  const [ford, east] = ['cp_suzi_ford', 'cp_east_pass'].map(
    (id) => (group.getObjectByName(id) as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>).material.uniforms,
  );
  const neutral = ford.tint.value.getHex();
  const [fordDef, eastDef] = LEVEL1_CAPTURE_POINTS;
  update(
    [
      { ...eastDef, owner: 'laterjin', contested: false, progress: 0 },
      { ...fordDef, x: fordDef.x + 7, radius: fordDef.radius + 5, owner: 'neutral', contested: true, progress: 0.4 },
    ],
    1,
  );
  assert.equal(group.getObjectByName(fordDef.id)!.visible, true);
  assert.equal(group.getObjectByName(eastDef.id)!.visible, false);
  const fordMesh = group.getObjectByName(fordDef.id) as THREE.Mesh<THREE.RingGeometry>;
  assert.equal(fordMesh.position.x, fordDef.x + 7);
  assert.equal(fordMesh.geometry.parameters.outerRadius, fordDef.radius + 5);
  const contested = ford.tint.value.getHex();
  assert.notEqual(contested, neutral);
  assert.notEqual(contested, east.tint.value.getHex());
  assert.equal(ford.progress.value, 0.4);

  update(
    [
      { ...fordDef, owner: 'ming', contested: false, progress: 1 },
      { ...eastDef, owner: 'neutral', contested: false, progress: 0 },
    ],
    2,
  );
  assert.equal(group.getObjectByName(eastDef.id)!.visible, true);
  assert.equal(fordMesh.position.x, fordDef.x);
  assert.equal(ford.progress.value, 1);
  assert.notEqual(ford.tint.value.getHex(), contested);
  assert.equal(east.tint.value.getHex(), neutral);

  update([], 1);
  assert.equal(group.getObjectByName(fordDef.id)!.visible, false);
  assert.equal(group.getObjectByName(eastDef.id)!.visible, false);
  assert.equal(ford.tint.value.getHex(), neutral);
  assert.equal(ford.progress.value, 0);

  dispose();
});
