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

test('only the current field order has ground strokes; most of its perimeter stays open', () => {
  setActiveScenario('sarhu');
  const { group, update } = createCampaignLandmarks();
  const [ford, east] = LEVEL1_CAPTURE_POINTS.map(point => ({ ...point, owner: 'neutral' as const, progress: 0, contested: false }));
  const [first, second] = group.children as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[];
  update([ford, east], 1);
  assert.ok(first.visible && !second.visible);
  const pos = first.geometry.getAttribute('position');
  const occupied = new Set<number>();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const radius = Math.hypot(x, z);
    assert.ok(radius >= ford.radius - .49 && radius <= ford.radius + .001);
    const y = Math.max(WORLD.waterLevel, sampleTerrainHeight(ford.x + x, ford.z + z));
    assert.ok(Math.abs(pos.getY(i) - y - .13) < .001);
    occupied.add(Math.floor((Math.atan2(x,z) + Math.PI) / (Math.PI / 36)));
  }
  assert.ok(occupied.size < 24, 'short strokes, fewer than one third of 72 perimeter sectors');
  const index = first.geometry.index!;
  const a = new THREE.Vector3().fromBufferAttribute(pos, index.getX(0));
  const b = new THREE.Vector3().fromBufferAttribute(pos, index.getX(1));
  const c = new THREE.Vector3().fromBufferAttribute(pos, index.getX(2));
  assert.ok(b.sub(a).cross(c.sub(a)).y > 0, 'ground cue faces the overhead camera');
  const original = first.geometry;
  const tint = first.material.color.getHex();
  update([{ ...ford, contested: true, x: ford.x + 5, radius: ford.radius + 3 }, east], 1);
  assert.notEqual(first.geometry, original);
  assert.notEqual(first.material.color.getHex(), tint);
  assert.equal(first.position.x, ford.x + 5);
  update([{ ...ford, owner: 'ming', progress: 1 }, east], 2);
  assert.ok(!first.visible && second.visible);
  const ray = new THREE.Raycaster(new THREE.Vector3(east.x, 200, east.z), new THREE.Vector3(0,-1,0));
  assert.deepEqual(ray.intersectObject(group, true), []);
  update([ford, east], 3);
  assert.ok(group.children.every(mesh => !mesh.visible));
  update([], 1);
  assert.ok(group.children.every(mesh => !mesh.visible));
});
