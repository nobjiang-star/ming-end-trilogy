import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createFortificationVisuals } from '../src/assets/fortificationMeshes';
import type { AssetTextureSet } from '../src/assets/textures';
import { LEVEL1_CAPTURE_POINTS } from '../src/shared/level1Campaign';
import { getFortificationsForScenario } from '../src/shared/fortifications';
import type { CapturePointState } from '../src/shared/contracts';

// Geometry and state transitions do not require a canvas or GPU textures.
const texture = new THREE.CanvasTexture();
const maps = { map: texture, bumpMap: texture, roughnessMap: texture };
const textures = {
  woodBark: maps, woodPolished: maps, canvasTent: maps,
  terrainDiffuse: texture, terrainBump: texture,
} as AssetTextureSet;

test('capture banners change independently on ownership, rise on simulation time and lower on recapture', () => {
  const forts = createFortificationVisuals('sarhu', textures);
  const definitions = getFortificationsForScenario('sarhu');
  const points: CapturePointState[] = LEVEL1_CAPTURE_POINTS.map(cp => ({ ...cp, progress: 0, owner: 'neutral', contested: false }));
  for (const cp of points) {
    assert.equal(definitions.find(f => f.id === cp.fortId)!.wallSegments.filter(s => s.isGate).length, 1);
  }
  const flags = (forts.group.getObjectByName('fort_standards') as THREE.Mesh).geometry;
  const positions = flags.getAttribute('position');
  const colors = flags.getAttribute('color');
  const index = (cp: CapturePointState) => Array.from({length:positions.count}, (_, i) => i).find(i =>
    Math.hypot(positions.getX(i) - cp.x, positions.getZ(i) - cp.z) < 10)!;
  const ford = index(points[0]);
  const pass = index(points[1]);
  const startY = positions.getY(ford);
  const initialColor = colors.getX(pass);
  const selected = new Set(definitions.map(def => def.id));
  const update = (t: number) => forts.update([], null, selected, t, points);
  points[0].progress = 0.99;
  points[0].contested = true;
  update(1);
  assert.equal(colors.getX(ford), initialColor);
  Object.assign(points[0], { progress: 1, contested: false, owner: 'ming' });
  update(2);
  assert.equal(positions.getY(ford), startY);
  assert.notEqual(colors.getX(ford), initialColor);
  assert.equal(colors.getX(pass), initialColor);
  update(2.65);
  const halfway = positions.getY(ford);
  assert.ok(halfway > startY);
  update(2.65);
  assert.equal(positions.getY(ford), halfway);
  update(4);
  assert.ok(positions.getY(ford) > halfway);
  Object.assign(points[0], { progress: 0, owner: 'laterjin' });
  update(5);
  assert.equal(positions.getY(ford), startY);
  const visible = forts.group.children.filter(obj => obj instanceof THREE.Mesh && obj.material.visible);
  assert.ok(visible.length <= 9, `Expected up to 9 fort batches, got ${visible.length}`);
  forts.dispose();
  const training = createFortificationVisuals('training', textures);
  assert.equal(training.group.children.length, 0);
  training.dispose();
});
