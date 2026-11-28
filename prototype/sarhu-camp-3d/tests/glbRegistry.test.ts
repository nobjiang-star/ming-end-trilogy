import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Mesh, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GlbRegistry } from '../src/assets/glbRegistry';

const slots = ['ming_spearman', 'ming_matchlock', 'laterjin_archer'] as const;
const positions = [0, -1, 0, 1, -1, 0, 0, 3, 0];

// One unindexed triangle. Its feet start below zero so grounding is observable.
function triangleGlb(name: string): Buffer {
  const bin = Buffer.alloc(positions.length * 4);
  positions.forEach((value, i) => bin.writeFloatLE(value, i * 4));
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteLength: bin.length, target: 34962 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3',
      min: [0, -1, 0], max: [1, 3, 0] }],
  }));
  const paddedLength = Math.ceil(json.length / 4) * 4;
  const binHeader = 20 + paddedLength;
  const glb = Buffer.alloc(binHeader + 8 + bin.length, 0x20);
  glb.write('glTF', 0);
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(paddedLength, 12);
  glb.write('JSON', 16);
  json.copy(glb, 20);
  glb.writeUInt32LE(bin.length, binHeader);
  glb.write('BIN\0', binHeader + 4);
  bin.copy(glb, binHeader + 8);
  return glb;
}

function fixtureResponse(slot: string): Response {
  return new Response(triangleGlb(`fixture_${slot}`), {
    headers: { 'Content-Type': 'model/gltf-binary' },
  });
}

function fixtureMesh(root: Object3D | null, slot: string): Mesh {
  const mesh = root?.getObjectByName(`fixture_${slot}`);
  assert.ok(mesh instanceof Mesh, `expected decoded ${slot} triangle`);
  assert.deepEqual(Array.from(mesh.geometry.getAttribute('position').array), positions);
  return mesh;
}

test('the generated binary glTF decodes with the project GLTFLoader', async () => {
  const slot = slots[0];
  const data = await fixtureResponse(slot).arrayBuffer();
  const { scene } = await new GLTFLoader().parseAsync(data, '');
  fixtureMesh(scene, slot);
});

test('preloadAll maps the three documented filenames to their own external meshes', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const slot = slots.find((s) => url === `/models/${s}.glb`);
    return slot ? fixtureResponse(slot) : new Response(null, { status: 404 });
  });
  const registry = new GlbRegistry();
  const names = await registry.preloadAll();
  assert.deepEqual(names.sort(), slots.map((slot) => `${slot}.glb`).sort());
  for (const slot of slots) {
    assert.equal(registry.hasModel(slot), true);
    const clone = registry.cloneModel(slot);
    assert.ok(clone);
    fixtureMesh(clone, slot);
    const box = new Box3().setFromObject(clone);
    assert.ok(Math.abs(box.min.y) < 1e-6);
    assert.ok(Math.abs(box.max.y - 1.78) < 1e-6);
  }
});

for (const [label, response] of [
  ['404', () => new Response(null, { status: 404 })],
  ['SPA index', () => new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } })],
  ['corrupt GLB', () => new Response(triangleGlb('truncated').subarray(0, 12))],
] as const) {
  test(`${label} leaves the slot available for fallback and a later valid replacement`, async (t) => {
    const slot = 'ming_spearman';
    let serve = response;
    t.mock.method(globalThis, 'fetch', async () => serve());
    const registry = new GlbRegistry();
    assert.equal(await registry.loadModel(slot), null);
    assert.equal(registry.hasModel(slot), false);
    assert.equal(registry.cloneModel(slot), null);
    assert.deepEqual(registry.getLoadedModelNames(), []);

    serve = () => fixtureResponse(slot);
    await registry.loadModel(slot);
    fixtureMesh(registry.cloneModel(slot), slot);
  });
}

test('clones have independent transforms and children, and preserve the cached template', async (t) => {
  const slot = 'laterjin_archer';
  t.mock.method(globalThis, 'fetch', async () => fixtureResponse(slot));
  const registry = new GlbRegistry();
  const template = await registry.loadModel(slot);
  const first = registry.cloneModel(slot);
  const second = registry.cloneModel(slot);
  assert.ok(first && second && template);
  assert.notEqual(first, second);
  const firstMesh = fixtureMesh(first, slot);
  first.position.x = 8;
  firstMesh.position.y = 9;
  firstMesh.removeFromParent();
  for (const untouched of [second, template]) {
    assert.equal(untouched.position.x, 0);
    assert.equal(fixtureMesh(untouched, slot).position.y, 0);
  }
});

test('overlapping loads of the same slot share one fetch and one cached template', async (t) => {
  const slot = 'ming_matchlock';
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => {
    await gate;
    return fixtureResponse(slot);
  });
  const registry = new GlbRegistry();
  const requests = Array.from({ length: 4 }, () => registry.loadModel(slot));
  release();
  const templates = await Promise.all(requests);
  assert.equal(fetchMock.mock.callCount(), 1);
  fixtureMesh(templates[0], slot);
  for (const template of templates) assert.equal(template, templates[0]);
  assert.equal(await registry.loadModel(slot), templates[0]);
  assert.equal(fetchMock.mock.callCount(), 1);
});
