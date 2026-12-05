import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, DataTexture, Mesh, MeshStandardMaterial, Object3D, RGBAFormat, BufferGeometry, Float32BufferAttribute } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  BATTLEFIELD_LOD1_SLOTS,
  GlbRegistry,
  LOD0_HUMAN_HEIGHT_M,
  LOD1_CAVALRY_HEIGHT_M,
  LOD1_CAVALRY_MAX_TRIS,
  LOD1_INFANTRY_HEIGHT_M,
  LOD1_INFANTRY_MAX_TRIS,
  OFFICIAL_LOD0_PATHS,
  OFFICIAL_LOD1_PATHS,
  OFFICIAL_MODEL_SLOTS,
  OFFICIAL_SLOT_TO_UNIT_TYPE,
  UNIT_TYPE_LOD1_SLOTS,
  doesInspectionSlotMatchUnits,
  getOfficialSlotUrl,
  mergeLod1ObjectsToGeometry,
  resolveAvailableLod0Slots,
  resolveAvailableLod1Units,
  type OfficialModelSlot,
} from '../src/assets/glbRegistry';
import { InstancedArmyRenderer } from '../src/assets/instancedArmy';
import type { AssetTextureSet, PbrTextureMaps } from '../src/assets/textures';

interface FixtureGlbOptions {
  name: string;
  triangleCount?: number;
  minY?: number;
  maxY?: number;
  withUv?: boolean;
}

function buildFixtureGlb({
  name,
  triangleCount = 1,
  minY = -1,
  maxY = 3,
  withUv = true,
}: FixtureGlbOptions): Buffer {
  const vertexCount = triangleCount * 3;
  const posArr = new Float32Array(vertexCount * 3);
  const uvArr = new Float32Array(vertexCount * 2);

  for (let i = 0; i < triangleCount; i++) {
    const pBase = i * 9;
    const xOff = (i % 7) * 0.12;
    posArr[pBase] = xOff;
    posArr[pBase + 1] = minY;
    posArr[pBase + 2] = 0;

    posArr[pBase + 3] = xOff + 1;
    posArr[pBase + 4] = minY;
    posArr[pBase + 5] = 0;

    posArr[pBase + 6] = xOff;
    posArr[pBase + 7] = maxY;
    posArr[pBase + 8] = 0;

    if (withUv) {
      const uBase = i * 6;
      uvArr[uBase] = 0;
      uvArr[uBase + 1] = 0;
      uvArr[uBase + 2] = 1;
      uvArr[uBase + 3] = 0;
      uvArr[uBase + 4] = 0;
      uvArr[uBase + 5] = 1;
    }
  }

  const posBytes = Buffer.from(posArr.buffer);
  const uvBytes = withUv ? Buffer.from(uvArr.buffer) : Buffer.alloc(0);
  const bin = Buffer.concat([posBytes, uvBytes]);

  const maxX = Math.min(triangleCount - 1, 6) * 0.12 + 1;
  const bufferViews: Record<string, unknown>[] = [
    { buffer: 0, byteOffset: 0, byteLength: posBytes.length, target: 34962 },
  ];
  const accessors: Record<string, unknown>[] = [
    {
      bufferView: 0,
      componentType: 5126,
      count: vertexCount,
      type: 'VEC3',
      min: [0, minY, 0],
      max: [maxX, maxY, 0],
    },
  ];
  const attributes: Record<string, number> = { POSITION: 0 };

  if (withUv) {
    bufferViews.push({
      buffer: 0,
      byteOffset: posBytes.length,
      byteLength: uvBytes.length,
      target: 34962,
    });
    accessors.push({
      bufferView: 1,
      componentType: 5126,
      count: vertexCount,
      type: 'VEC2',
    });
    attributes.TEXCOORD_0 = 1;
  }

  const json = Buffer.from(
    JSON.stringify({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name, mesh: 0 }],
      meshes: [{ primitives: [{ attributes }] }],
      buffers: [{ byteLength: bin.length }],
      bufferViews,
      accessors,
    }),
  );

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

function fixtureResponse(options: FixtureGlbOptions): Response {
  return new Response(buildFixtureGlb(options), {
    headers: { 'Content-Type': 'model/gltf-binary' },
  });
}

function fixtureMesh(root: Object3D | null, name: string): Mesh {
  const mesh = root?.getObjectByName(name);
  assert.ok(mesh instanceof Mesh, `expected decoded mesh ${name}`);
  return mesh;
}

function installCanvasDocumentStub(): () => void {
  const prevDocument = (globalThis as { document?: unknown }).document;
  const stubCtx = {
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    font: '',
    textBaseline: 'alphabetic',
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    clearRect: () => undefined,
    fillRect: () => undefined,
    beginPath: () => undefined,
    arc: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    closePath: () => undefined,
    fill: () => undefined,
    stroke: () => undefined,
    ellipse: () => undefined,
    fillText: () => undefined,
    drawImage: () => undefined,
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
    }),
  };

  (globalThis as { document?: unknown }).document = {
    createElement: (tag: string) => {
      if (tag !== 'canvas') return {};
      return {
        width: 64,
        height: 64,
        getContext: () => stubCtx,
      };
    },
  };

  return () => {
    if (prevDocument === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  };
}

function makeDummyTexture(): DataTexture {
  const tex = new DataTexture(new Uint8Array([180, 180, 180, 255]), 1, 1, RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

function makeMockAssetTextureSet(): AssetTextureSet {
  const dummyPbr = (): PbrTextureMaps => ({
    map: makeDummyTexture() as unknown as PbrTextureMaps['map'],
    bumpMap: makeDummyTexture() as unknown as PbrTextureMaps['bumpMap'],
    roughnessMap: makeDummyTexture() as unknown as PbrTextureMaps['roughnessMap'],
  });
  const tex = () => makeDummyTexture() as unknown as AssetTextureSet['terrainDiffuse'];
  return {
    mingArmor: dummyPbr(),
    mingCloth: dummyPbr(),
    jinArmor: dummyPbr(),
    darkIron: dummyPbr(),
    woodBark: dummyPbr(),
    woodPolished: dummyPbr(),
    canvasTent: dummyPbr(),
    leather: dummyPbr(),
    terrainDiffuse: tex(),
    terrainBump: tex(),
    terrainRoughness: tex(),
    gneissRock: dummyPbr(),
    riverCobble: dummyPbr(),
    earlySpringOakTwigs: tex(),
    dryGrassTuft: tex(),
    deciduousFoliage: tex(),
    pineFoliage: tex(),
    smokeSprite: tex(),
    glowSprite: tex(),
    withdrawRibbon: tex(),
  };
}

test('the generated binary glTF decodes with the project GLTFLoader', async () => {
  const data = await fixtureResponse({ name: 'fixture_ming_spear', triangleCount: 3 }).arrayBuffer();
  const { scene } = await new GLTFLoader().parseAsync(data, '');
  const mesh = fixtureMesh(scene, 'fixture_ming_spear');
  assert.equal(mesh.geometry.getAttribute('position').count, 9);
  assert.equal(mesh.geometry.getAttribute('uv').count, 9);
});

test('official 9 slots, UnitType mapping, and LOD0/LOD1 paths match GDD v1.3', () => {
  assert.deepEqual([...OFFICIAL_MODEL_SLOTS], [
    'ming_qianzong',
    'ming_shield',
    'ming_spear',
    'ming_matchlock',
    'laterjin_bayara',
    'laterjin_bow_infantry',
    'ming_liaodong_cavalry_rider',
    'laterjin_cavalry_rider',
    'horse_unarmored',
  ]);
  assert.equal(BATTLEFIELD_LOD1_SLOTS.length, 8);
  assert.equal(BATTLEFIELD_LOD1_SLOTS.includes('ming_qianzong'), false);

  assert.equal(OFFICIAL_SLOT_TO_UNIT_TYPE.ming_qianzong, null);
  assert.equal(OFFICIAL_SLOT_TO_UNIT_TYPE.horse_unarmored, null);
  assert.equal(OFFICIAL_SLOT_TO_UNIT_TYPE.ming_shield, 'ming_shield_guard');
  assert.equal(OFFICIAL_SLOT_TO_UNIT_TYPE.ming_spear, 'ming_spearman');
  assert.equal(OFFICIAL_SLOT_TO_UNIT_TYPE.ming_matchlock, 'ming_matchlock');
  assert.equal(OFFICIAL_SLOT_TO_UNIT_TYPE.laterjin_bayara, 'laterjin_heavy_melee');
  assert.equal(OFFICIAL_SLOT_TO_UNIT_TYPE.laterjin_bow_infantry, 'laterjin_archer');
  assert.equal(OFFICIAL_SLOT_TO_UNIT_TYPE.ming_liaodong_cavalry_rider, 'ming_cavalry');
  assert.equal(OFFICIAL_SLOT_TO_UNIT_TYPE.laterjin_cavalry_rider, 'laterjin_cavalry');

  assert.deepEqual(UNIT_TYPE_LOD1_SLOTS.ming_cavalry, ['ming_liaodong_cavalry_rider', 'horse_unarmored']);
  assert.deepEqual(UNIT_TYPE_LOD1_SLOTS.laterjin_cavalry, ['laterjin_cavalry_rider', 'horse_unarmored']);
  assert.equal(UNIT_TYPE_LOD1_SLOTS.ming_archer, undefined);
  assert.equal(UNIT_TYPE_LOD1_SLOTS.ming_wagon_artillery, undefined);

  for (const slot of OFFICIAL_MODEL_SLOTS) {
    assert.equal(OFFICIAL_LOD0_PATHS[slot], `/models/${slot}.glb`);
    assert.equal(OFFICIAL_LOD1_PATHS[slot], `/models/${slot}_lod1.glb`);
    assert.equal(getOfficialSlotUrl(slot, 'lod0', '/subpath/'), `/subpath/models/${slot}.glb`);
    assert.equal(getOfficialSlotUrl(slot, 'lod1', '/subpath'), `/subpath/models/${slot}_lod1.glb`);
  }
});

test('discovery helpers isolate LOD0 close inspection from LOD1 batching and handle empty directories', () => {
  assert.deepEqual(resolveAvailableLod0Slots([]), []);
  assert.deepEqual(resolveAvailableLod1Units([]), []);

  // 仅 LOD0 存在时，不触发 LOD1 战场合批
  const lod0Only = [
    '/public/models/ming_qianzong.glb',
    '/public/models/ming_spear.glb',
    '/public/models/ming_spearman.glb', // 旧名被忽略
  ];
  assert.deepEqual(resolveAvailableLod0Slots(lod0Only), ['ming_qianzong', 'ming_spear']);
  assert.deepEqual(resolveAvailableLod1Units(lod0Only), []);

  // 仅 LOD1 存在时，不触发 LOD0 近检视；骑兵缺 horse_unarmored_lod1.glb 时也不触发
  const partialLod1 = [
    '/public/models/ming_spear_lod1.glb',
    '/public/models/ming_liaodong_cavalry_rider_lod1.glb',
  ];
  assert.deepEqual(resolveAvailableLod0Slots(partialLod1), []);
  assert.deepEqual(resolveAvailableLod1Units(partialLod1), ['ming_spearman']);

  // 补齐通用无铠战马 LOD1 后，双方骑兵均就绪
  const withHorseLod1 = [
    ...partialLod1,
    '/public/models/laterjin_cavalry_rider_lod1.glb',
    '/public/models/horse_unarmored_lod1.glb',
  ];
  assert.deepEqual(
    resolveAvailableLod1Units(withHorseLod1).sort(),
    ['laterjin_cavalry', 'ming_cavalry', 'ming_spearman'],
  );

  assert.equal(doesInspectionSlotMatchUnits('ming_spear', ['ming_spearman']), true);
  assert.equal(doesInspectionSlotMatchUnits('ming_spear', ['ming_matchlock']), false);
  assert.equal(doesInspectionSlotMatchUnits('ming_liaodong_cavalry_rider', ['ming_cavalry']), true);
  assert.equal(doesInspectionSlotMatchUnits('horse_unarmored', ['ming_cavalry']), true);
  assert.equal(doesInspectionSlotMatchUnits('horse_unarmored', ['laterjin_cavalry']), true);
  assert.equal(doesInspectionSlotMatchUnits('horse_unarmored', ['ming_spearman']), false);
  assert.equal(doesInspectionSlotMatchUnits('ming_qianzong', ['ming_spearman', 'ming_cavalry']), false);
});

test('LOD0 human slots normalize to 1.78m height while horse_unarmored is NOT scaled to 1.78m', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === '/models/horse_unarmored.glb') {
      return fixtureResponse({ name: 'fixture_horse', minY: -0.4, maxY: 1.8 }); // raw height = 2.2
    }
    const slot = OFFICIAL_MODEL_SLOTS.find((s) => url === `/models/${s}.glb`);
    return slot
      ? fixtureResponse({ name: `fixture_${slot}`, minY: -1, maxY: 3 })
      : new Response(null, { status: 404 });
  });

  const registry = new GlbRegistry();
  const names = await registry.preloadAllLod0();
  assert.deepEqual(names.sort(), OFFICIAL_MODEL_SLOTS.map((slot) => `${slot}.glb`).sort());

  for (const slot of OFFICIAL_MODEL_SLOTS) {
    assert.equal(registry.hasSlot(slot, 'lod0'), true);
    const clone = registry.cloneSlot(slot, 'lod0');
    assert.ok(clone);
    const box = new Box3().setFromObject(clone);
    assert.ok(Math.abs(box.min.y) < 1e-5, `${slot} min.y=${box.min.y}`);
    if (slot === 'horse_unarmored') {
      assert.ok(Math.abs(box.max.y - 2.2) < 1e-5, `horse should keep authored 2.2m height, got ${box.max.y}`);
    } else {
      assert.ok(
        Math.abs(box.max.y - LOD0_HUMAN_HEIGHT_M) < 1e-5,
        `${slot} height should be ${LOD0_HUMAN_HEIGHT_M}, got ${box.max.y}`,
      );
    }
  }
});

test('LOD0 and LOD1 are strictly isolated: LOD0-only asset never populates LOD1', async (t) => {
  const requestedUrls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requestedUrls.push(url);
    if (url === '/models/ming_spear.glb') {
      return fixtureResponse({ name: 'lod0_spear', triangleCount: 200 });
    }
    return new Response(null, { status: 404 });
  });

  const registry = new GlbRegistry();
  assert.equal(await registry.loadLod1UnitMesh('ming_spearman'), null);
  assert.deepEqual(requestedUrls, ['/models/ming_spear_lod1.glb']);
  assert.equal(registry.hasSlot('ming_spear', 'lod0'), false);
  assert.equal(registry.hasSlot('ming_spear', 'lod1'), false);

  // 程序化保底兵种不会发起网络请求
  assert.equal(await registry.loadLod1UnitMesh('ming_archer'), null);
  assert.equal(await registry.loadLod1UnitMesh('ming_wagon_artillery'), null);
  assert.equal(requestedUrls.length, 1);
});

test('LOD1 triangle budget rejects infantry >= 700 tris and merged cavalry >= 1000 tris', async (t) => {
  const counts: Record<string, number> = {
    ming_spear: LOD1_INFANTRY_MAX_TRIS - 1, // 699 -> pass
    ming_shield: LOD1_INFANTRY_MAX_TRIS, // 700 -> reject
    ming_liaodong_cavalry_rider: 500,
    laterjin_cavalry_rider: 500,
    horse_unarmored: 499, // 500 + 499 = 999 -> pass
  };

  t.mock.method(globalThis, 'fetch', async (url: string) => {
    for (const [slot, tri] of Object.entries(counts)) {
      if (url === `/models/${slot}_lod1.glb`) {
        return fixtureResponse({ name: `lod1_${slot}`, triangleCount: tri, minY: 0, maxY: 1.7 });
      }
    }
    return new Response(null, { status: 404 });
  });

  const registry = new GlbRegistry();

  const spear = await registry.loadLod1UnitMesh('ming_spearman');
  assert.ok(spear);
  assert.equal(spear.triangleCount, 699);
  assert.equal(spear.hasUv, true);
  assert.ok(spear.geometry.getAttribute('uv'));
  const spearBox = new Box3().setFromBufferAttribute(
    spear.geometry.getAttribute('position') as Float32BufferAttribute,
  );
  assert.ok(Math.abs(spearBox.min.y) < 1e-5);
  assert.ok(Math.abs(spearBox.max.y - LOD1_INFANTRY_HEIGHT_M) < 1e-5);
  spear.geometry.dispose();

  const shield = await registry.loadLod1UnitMesh('ming_shield_guard');
  assert.equal(shield, null);

  const mingCav = await registry.loadLod1UnitMesh('ming_cavalry');
  assert.ok(mingCav);
  assert.equal(mingCav.triangleCount, 999);
  const cavBox = new Box3().setFromBufferAttribute(
    mingCav.geometry.getAttribute('position') as Float32BufferAttribute,
  );
  assert.ok(Math.abs(cavBox.min.y) < 1e-5);
  assert.ok(Math.abs(cavBox.max.y - LOD1_CAVALRY_HEIGHT_M) < 1e-5);
  mingCav.geometry.dispose();

  // 将通用马面数增至 500，使总面数达到 1000（>= 1000）触发拒绝
  counts.horse_unarmored = 500;
  const freshRegistry = new GlbRegistry();
  const overBudgetCav = await freshRegistry.loadLod1UnitMesh('laterjin_cavalry');
  assert.equal(overBudgetCav, null);
  assert.equal(LOD1_CAVALRY_MAX_TRIS, 1000);
});

test('cavalry LOD1 merge fails cleanly when rider or horse is missing, and preserves multi-texture groups', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === '/models/ming_liaodong_cavalry_rider_lod1.glb') {
      return fixtureResponse({ name: 'rider', triangleCount: 100, minY: 0, maxY: 1.5 });
    }
    return new Response(null, { status: 404 });
  });

  const registry = new GlbRegistry();
  assert.equal(await registry.loadLod1UnitMesh('ming_cavalry'), null);

  // 直接验证 mergeLod1ObjectsToGeometry 对多贴图（如骑手贴图 + 战马贴图）的多材质分组保留
  const texA = makeDummyTexture();
  const texB = makeDummyTexture();
  const makeTriGeo = (yOffset: number) => {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute([0, yOffset, 0, 1, yOffset, 0, 0, yOffset + 1, 0], 3));
    g.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
    return g;
  };
  const riderMesh = new Mesh(makeTriGeo(0.9), new MeshStandardMaterial({ map: texA }));
  const horseMesh = new Mesh(makeTriGeo(0), new MeshStandardMaterial({ map: texB }));

  const merged = mergeLod1ObjectsToGeometry([riderMesh, horseMesh], {
    targetHeight: LOD1_CAVALRY_HEIGHT_M,
    groundToZero: true,
  });
  assert.ok(merged);
  assert.equal(merged.triangleCount, 2);
  assert.equal(merged.materials.length, 2);
  assert.equal(merged.materials[0].map, texA);
  assert.equal(merged.materials[1].map, texB);
  assert.equal(merged.geometry.groups.length, 2);
  assert.ok(merged.geometry.getAttribute('uv'));
  merged.geometry.dispose();
  riderMesh.geometry.dispose();
  horseMesh.geometry.dispose();
  (riderMesh.material as MeshStandardMaterial).dispose();
  (horseMesh.material as MeshStandardMaterial).dispose();
  texA.dispose();
  texB.dispose();
});

for (const [label, response] of [
  ['404', () => new Response(null, { status: 404 })],
  ['SPA index', () => new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } })],
  ['plain text', () => new Response('not found', { headers: { 'Content-Type': 'text/plain' } })],
  ['invalid magic', () => new Response(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]))],
  ['corrupt GLB', () => new Response(buildFixtureGlb({ name: 'truncated' }).subarray(0, 12))],
] as const) {
  test(`${label} leaves the slot available for fallback and a later valid replacement`, async (t) => {
    const slot: OfficialModelSlot = 'ming_spear';
    let serve = response;
    t.mock.method(globalThis, 'fetch', async () => serve());
    const registry = new GlbRegistry();
    assert.equal(await registry.loadSlot(slot, 'lod0'), null);
    assert.equal(registry.hasSlot(slot, 'lod0'), false);
    assert.equal(registry.cloneSlot(slot, 'lod0'), null);
    assert.deepEqual(registry.getLoadedSlotNames('lod0'), []);

    serve = () => fixtureResponse({ name: `fixture_${slot}` });
    await registry.loadSlot(slot, 'lod0');
    fixtureMesh(registry.cloneSlot(slot, 'lod0'), `fixture_${slot}`);
  });
}

test('clones have independent transforms and children, and preserve the cached template', async (t) => {
  const slot: OfficialModelSlot = 'laterjin_bow_infantry';
  t.mock.method(globalThis, 'fetch', async () => fixtureResponse({ name: `fixture_${slot}` }));
  const registry = new GlbRegistry();
  const template = await registry.loadSlot(slot, 'lod0');
  const first = registry.cloneSlot(slot, 'lod0');
  const second = registry.cloneSlot(slot, 'lod0');
  assert.ok(first && second && template);
  assert.notEqual(first, second);
  const firstMesh = fixtureMesh(first, `fixture_${slot}`);
  first.position.x = 8;
  firstMesh.position.y = 9;
  firstMesh.removeFromParent();
  for (const untouched of [second, template]) {
    assert.equal(untouched.position.x, 0);
    assert.equal(fixtureMesh(untouched, `fixture_${slot}`).position.y, 0);
  }
});

test('overlapping loads of the same slot share one fetch and one cached template', async (t) => {
  const slot: OfficialModelSlot = 'ming_matchlock';
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => {
    await gate;
    return fixtureResponse({ name: `fixture_${slot}` });
  });
  const registry = new GlbRegistry();
  const requests = Array.from({ length: 4 }, () => registry.loadSlot(slot, 'lod0'));
  release();
  const templates = await Promise.all(requests);
  assert.equal(fetchMock.mock.callCount(), 1);
  fixtureMesh(templates[0], `fixture_${slot}`);
  for (const template of templates) assert.equal(template, templates[0]);
  assert.equal(await registry.loadSlot(slot, 'lod0'), templates[0]);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('InstancedArmyRenderer.applyOfficialLod1Meshes selectively swaps valid LOD1 units, preserves per-unit material & aLod1Params, and keeps VAT isolation', async (t) => {
  const restoreDom = installCanvasDocumentStub();
  t.after(restoreDom);

  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url === '/models/ming_spear_lod1.glb') {
      return fixtureResponse({ name: 'lod1_spear', triangleCount: 320, minY: 0, maxY: 1.78 });
    }
    if (url === '/models/ming_shield_lod1.glb') {
      return fixtureResponse({ name: 'lod1_shield_over', triangleCount: 700, minY: 0, maxY: 1.78 });
    }
    if (url === '/models/ming_matchlock.glb') {
      return fixtureResponse({ name: 'lod0_matchlock_only', triangleCount: 200, minY: 0, maxY: 1.78 });
    }
    if (url === '/models/ming_liaodong_cavalry_rider_lod1.glb') {
      return fixtureResponse({ name: 'lod1_ming_rider', triangleCount: 420, minY: 0.9, maxY: 2.1 });
    }
    if (url === '/models/horse_unarmored_lod1.glb') {
      return fixtureResponse({ name: 'lod1_horse', triangleCount: 480, minY: 0, maxY: 1.6 });
    }
    return new Response(null, { status: 404 });
  });

  const texSet = makeMockAssetTextureSet();
  const renderer = new InstancedArmyRenderer(texSet, 'sarhu');
  t.after(() => renderer.dispose());

  const spearMesh = renderer.group.getObjectByName('army_lod1_ming_spearman') as Mesh;
  const shieldMesh = renderer.group.getObjectByName('army_lod1_ming_shield_guard') as Mesh;
  const matchlockMesh = renderer.group.getObjectByName('army_lod1_ming_matchlock') as Mesh;
  const cavMesh = renderer.group.getObjectByName('army_lod1_ming_cavalry') as Mesh;
  assert.ok(spearMesh && shieldMesh && matchlockMesh && cavMesh);

  const sharedMat = spearMesh.material;
  const origShieldGeo = shieldMesh.geometry;
  const origMatchlockGeo = matchlockMesh.geometry;

  // 确认 sarhu 10 个 VAT 槽位与 training 11 个 VAT 槽位保持原样
  const sarhuVatCount = renderer.group.children.filter((c) => c.name.startsWith('army_vat_')).length;
  assert.equal(sarhuVatCount, 10);

  const registry = new GlbRegistry();
  const applied = await renderer.applyOfficialLod1Meshes(registry);
  assert.deepEqual(applied.sort(), ['ming_cavalry', 'ming_spearman']);
  assert.equal(renderer.hasOfficialLod1('ming_spearman'), true);
  assert.equal(renderer.hasOfficialLod1('ming_cavalry'), true);
  assert.equal(renderer.hasOfficialLod1('ming_shield_guard'), false);
  assert.equal(renderer.hasOfficialLod1('ming_matchlock'), false);

  // 已替换兵种：独立材质（非全军共享）、保留 aLod1Params、保留 UV
  assert.notEqual(spearMesh.material, sharedMat);
  assert.notEqual(cavMesh.material, sharedMat);
  assert.notEqual(spearMesh.material, cavMesh.material);
  assert.ok(spearMesh.geometry.getAttribute('aLod1Params'));
  assert.ok(spearMesh.geometry.getAttribute('uv'));
  assert.ok(cavMesh.geometry.getAttribute('aLod1Params'));
  assert.ok(cavMesh.geometry.getAttribute('uv'));

  // 超预算（700 面）与仅有 LOD0 的兵种维持原程序化几何与共享材质
  assert.equal(shieldMesh.geometry, origShieldGeo);
  assert.equal(shieldMesh.material, sharedMat);
  assert.equal(matchlockMesh.geometry, origMatchlockGeo);
  assert.equal(matchlockMesh.material, sharedMat);

  // 验证扩容 growLod1Mesh 仍保持专属材质，且更新循环正常运行
  const expectedSpearMat = spearMesh.material;
  (renderer as unknown as { growLod1Mesh: (uIdx: number, minCap: number) => Mesh }).growLod1Mesh(0, 2048);
  const grownSpearMesh = renderer.group.getObjectByName('army_lod1_ming_spearman') as Mesh;
  assert.equal(grownSpearMesh.material, expectedSpearMat);

  renderer.update(
    [
      {
        id: 's1',
        squadId: 'sq1',
        faction: 'ming',
        unitType: 'ming_spearman',
        x: 0,
        y: 0,
        z: 0,
        facing: 0,
        alive: true,
        hpRatio: 1,
        anim: 'march',
        animTime: 0.5,
        inMelee: false,
        slope: 0,
        inForest: false,
        inFord: false,
        speedRatio: 1,
        hitRecoil: 0,
      },
    ],
    null,
    0.016,
    1.0,
  );

  // training 模式保留 11 个 VAT 槽位
  renderer.setScenario('training');
  const trainingVatCount = renderer.group.children.filter((c) => c.name.startsWith('army_vat_')).length;
  assert.equal(trainingVatCount, 11);
});
