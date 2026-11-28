import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Mesh, Ray, Triangle, Vector3 } from 'three';
import { createSoldierRig, updateSoldierRig, type SoldierRig } from '../src/assets/unitModels';
import type { SoldierAnimState, SoldierSnapshot, UnitType } from '../src/shared/contracts';
import type { AssetTextureSet } from '../src/assets/textures';

const roster: UnitType[] = ['ming_spearman', 'ming_shield_guard', 'ming_matchlock', 'ming_archer',
  'ming_cavalry', 'laterjin_archer', 'laterjin_heavy_melee', 'laterjin_cavalry'];
function pose(rig: SoldierRig, anim: SoldierAnimState, weaponState: 0 | 1, time = .25) {
  const snapshot: SoldierSnapshot = {
    id: '1', squadId: 'fixture', faction: rig.unitType.startsWith('ming') ? 'ming' : 'laterjin',
    unitType: rig.unitType, x: 0, y: 0, z: 0, facing: 0, alive: true, hpRatio: 1, anim, animTime: time,
    inMelee: anim === 'melee', slope: 0, inForest: false, inFord: false, speedRatio: 1, hitRecoil: 0, weaponState
  };
  for (let i = 0; i < 6; i++) updateSoldierRig(rig, snapshot, .1);
  rig.root.updateMatrixWorld(true);
}
// Count primitive instances, including repeated geometry under separate bones.
// VAT emits an extra reverse-facing triangle for each thin-sheet triangle.
function triangles(rig: SoldierRig, includeHidden = false) {
  let count = 0;
  const visit = (node: import('three').Object3D) => {
    if (!(node instanceof Mesh)) return;
    const geometry = node.geometry;
    count += ((geometry.index?.count ?? geometry.getAttribute('position').count) / 3) * (geometry.userData.isThinSheet ? 2 : 1);
  };
  if (includeHidden) rig.root.traverse(visit);
  else rig.root.traverseVisible(visit);
  return count;
}
for (const kind of roster) {
  test(`campaign complete rig triangle budget: ${kind}`, (t) => {
    const rig = createSoldierRig(kind, 0, undefined, 'campaign');
    const limit = rig.isCavalry ? 1000 : 700;
    const all = triangles(rig, true);
    pose(rig, rig.bowGroup ? 'aim' : 'march', 0);
    const primary = triangles(rig);
    assert.ok(primary > 0 && all < limit, `${kind}: visible=${primary}, all=${all}, limit=${limit}`);
    let secondary: number | undefined;
    if (rig.meleeSaber) {
      pose(rig, 'draw_saber', 1);
      secondary = triangles(rig);
      assert.ok(secondary > 0 && rig.meleeSaber.visible && !rig.bowGroup!.visible);
      assert.ok(rig.stowedBowTips!.visible && !rig.sheathedSaberHilt!.visible);
      pose(rig, 'aim', 0);
      assert.equal(triangles(rig), primary);
      assert.ok(!rig.meleeSaber.visible && rig.bowGroup!.visible);
    }
    t.diagnostic(`LOD0 tris ${kind} primary=${primary} secondary=${secondary ?? '—'} all=${all}`);
  });
}
test('mounted archer keeps the bow and saber on opposite moving arms and the saddle on the horse', () => {
  const rig = createSoldierRig('laterjin_cavalry', 0, undefined, 'campaign');
  assert.equal(rig.bowGroup!.parent, rig.leftForearm);
  assert.equal(rig.meleeSaber!.parent, rig.rightForearm);
  assert.equal(rig.root.getObjectByName('leather-saddle')!.parent, rig.horsePelvis);
  pose(rig, 'aim', 0);
  const [upper, lower] = rig.bowStringSegments!;
  // Both points are on the actual bow. +X is the left side of the mounted rig.
  const inMount = (point: Vector3) => rig.horsePelvis!.worldToLocal(point);
  const grip = inMount(rig.weapon.localToWorld(new Vector3(0, 0, .04)));
  const nock = inMount(lower.getWorldPosition(new Vector3()));
  const direction = grip.clone().sub(nock).normalize();
  assert.ok(grip.x > .4 && direction.x > .5 && Math.abs(direction.y) < .3,
    `bow grip x=${grip.x}, nock-to-grip direction=${direction.toArray()}`);
  const drawn = lower.position.z;
  const jointError = () => upper.localToWorld(new Vector3(0, -.61, 0)).distanceTo(lower.getWorldPosition(new Vector3()));
  assert.ok(jointError() < 1e-6);
  pose(rig, 'fire', 0, .1);
  assert.ok(lower.position.z - drawn > .2);
  assert.ok(jointError() < 1e-6);
  const leg = rig.horseLegs!.flU.rotation.x;
  pose(rig, 'aim', 0, .53);
  assert.ok(Math.abs(rig.horseLegs!.flU.rotation.x - leg) > .1);
  pose(rig, 'draw_saber', 1);
  const tip = new Vector3(0, .79, .086);
  const draw = rig.meleeSaber!.localToWorld(tip.clone());
  pose(rig, 'melee', 1, .47);
  const swing = rig.meleeSaber!.localToWorld(tip.clone());
  assert.ok(draw.distanceTo(swing) > .12);
  assert.ok(rig.meleeSaber!.visible && !rig.bowGroup!.visible);
});

function worldTriangles(mesh: Mesh) {
  const { index, attributes: { position } } = mesh.geometry;
  const vertex = (i: number) => mesh.localToWorld(new Vector3().fromBufferAttribute(position, index?.getX(i) ?? i));
  const result: { triangle: Triangle; bounds: Box3 }[] = [];
  for (let i = 0; i < (index?.count ?? position.count); i += 3) {
    const triangle = new Triangle(vertex(i), vertex(i + 1), vertex(i + 2));
    result.push({ triangle, bounds: new Box3().setFromPoints([triangle.a, triangle.b, triangle.c]) });
  }
  return result;
}

// A surface pair can meet face-to-edge, or have its closest points at a
// vertex/face or edge/edge pair. Check all three, including skimming contacts.
function surfaceGapSquared(a: Triangle, b: Triangle) {
  const verticesA = [a.a, a.b, a.c], verticesB = [b.a, b.b, b.c];
  let best = Infinity;
  const point = new Vector3(), onRay = new Vector3(), ray = new Ray();
  for (const [vertices, other] of [[verticesA, b], [verticesB, a]] as const) {
    for (let k = 0; k < 3; k++) {
      const start = vertices[k], end = vertices[(k + 1) % 3];
      best = Math.min(best, other.closestPointToPoint(start, point).distanceToSquared(start));
      const lengthSq = start.distanceToSquared(end);
      if (!lengthSq) continue;
      ray.origin.copy(start);
      ray.direction.subVectors(end, start).normalize();
      if (ray.intersectTriangle(other.a, other.b, other.c, false, point) && point.distanceToSquared(start) <= lengthSq) return 0;
      if (other === b) {
        for (let j = 0; j < 3; j++) {
          const gap = ray.distanceSqToSegment(verticesB[j], verticesB[(j + 1) % 3], onRay);
          if (onRay.distanceToSquared(start) <= lengthSq) best = Math.min(best, Math.max(0, gap));
        }
      }
    }
  }
  return best;
}

test('mounted campaign equipment clears chest, shoulders, horse neck, head and barrel', t => {
  const rig = createSoldierRig('laterjin_cavalry', 0, undefined, 'campaign');
  const protectedParts = ['coat', 'shoulder-lames', 'bare-coat', 'neck-coat', 'muzzle'];
  const samples = [
    ['aim', 0, .1], ['draw_saber', 1, .35], ['melee', 1, .44 * 1.05],
  ] as const;
  for (const [anim, state, time] of samples) {
    pose(rig, anim, state, time);
    const equipment = state ? ['curved-blade', 'saber-sheath', 'bow-in-case']
      : ['recurve', 'upper-string', 'lower-string', 'saber-sheath'];
    const visible: Mesh[] = [];
    rig.root.traverseVisible(o => { if (o instanceof Mesh) visible.push(o); });
    for (const name of [...protectedParts, ...equipment]) assert.ok(visible.some(m => m.name === name), name);
    const surfaces = visible.filter(m => protectedParts.includes(m.name)).flatMap(worldTriangles);
    let minimum = Infinity;
    for (const part of visible.filter(m => equipment.includes(m.name))) {
      for (const a of worldTriangles(part)) {
        for (const b of surfaces) {
          if (!a.bounds.clone().expandByScalar(minimum).intersectsBox(b.bounds)) continue;
          minimum = Math.min(minimum, Math.sqrt(surfaceGapSquared(a.triangle, b.triangle)));
        }
      }
    }
    t.diagnostic(`${anim} minimum equipment clearance ${(minimum * 1000).toFixed(1)} mm`);
    assert.ok(minimum >= .005 && Number.isFinite(minimum), `${anim} requires 5 mm clearance, measured ${minimum} m`);
  }
});

test('campaign and drill profiles can alternate in the same process', () => {
  const noMaps = new Proxy({}, { get: () => ({ map: null, roughnessMap: null, bumpMap: null }) }) as AssetTextureSet;
  const drill = createSoldierRig('laterjin_cavalry', 0, noMaps, 'army');
  const battle = createSoldierRig('laterjin_cavalry', 0, undefined, 'campaign');
  const nextDrill = createSoldierRig('laterjin_cavalry', 0, noMaps, 'army');
  assert.ok(battle.bowStringSegments);
  assert.equal(drill.bowStringSegments, undefined);
  assert.equal(nextDrill.bowStringSegments, undefined);
  assert.equal(triangles(nextDrill), triangles(drill));
  assert.notEqual(triangles(nextDrill), triangles(battle));
});
