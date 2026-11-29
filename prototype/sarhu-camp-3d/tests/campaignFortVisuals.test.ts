import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createFortificationVisuals } from '../src/assets/fortificationMeshes';
import { createCampaignLandmarks } from '../src/assets/campaignLandmarks';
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

test('open-ground markers follow the point radius, terrain and ownership independently of fort ids', () => {
  setActiveScenario('sarhu');
  const { group, update } = createCampaignLandmarks();
  assert.deepEqual(group.children.map(m => m.name), ['cp_suzi_ford', 'cp_east_pass']);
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
  const [ford, east] = group.children.map(m => (m as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>).material.uniforms);
  const neutral = ford.tint.value.getHex();
  const [fordDef, eastDef] = LEVEL1_CAPTURE_POINTS;
  update([{ ...eastDef, owner: 'laterjin', contested: false, progress: 0 },
    { ...fordDef, x: fordDef.x + 7, radius: fordDef.radius + 5, owner: 'neutral', contested: true, progress: 0.4 }], 1);
  assert.equal(group.getObjectByName(fordDef.id)!.visible, true);
  assert.equal(group.getObjectByName(eastDef.id)!.visible, false);
  const fordMesh = group.getObjectByName(fordDef.id) as THREE.Mesh<THREE.RingGeometry>;
  assert.equal(fordMesh.position.x, fordDef.x + 7);
  assert.equal(fordMesh.geometry.parameters.outerRadius, fordDef.radius + 5);
  const contested = ford.tint.value.getHex();
  assert.notEqual(contested, neutral);
  assert.notEqual(contested, east.tint.value.getHex());
  assert.equal(ford.progress.value, 0.4);
  update([{ ...fordDef, owner: 'ming', contested: false, progress: 1 },
    { ...eastDef, owner: 'neutral', contested: false, progress: 0 }], 2);
  assert.equal(group.getObjectByName(eastDef.id)!.visible, true);
  assert.equal(fordMesh.position.x, fordDef.x);
  assert.equal(ford.progress.value, 1);
  assert.notEqual(ford.tint.value.getHex(), contested);
  assert.equal(east.tint.value.getHex(), neutral);
  update([], 1);
  assert.ok(group.children.every(marker => !marker.visible));
  assert.equal(ford.tint.value.getHex(), neutral);
  assert.equal(ford.progress.value, 0);
});
