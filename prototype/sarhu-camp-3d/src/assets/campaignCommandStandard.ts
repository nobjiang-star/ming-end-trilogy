import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// spawnInitialForces creates the left shield squad first. Neither the worker's stable simIndex
// nor the snapshot soldier ID changes when the render list is reordered or compacted.
export const STANDARD_BEARER_INDEX = 0;
export const STANDARD_BEARER_ID = 'ming-shield-1-s1';

export function createCampaignCommandStandard() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#921f20';
  ctx.fillRect(0, 0, 256, 192);
  ctx.fillStyle = '#eac46a';
  ctx.fillRect(0, 6, 256, 6);
  ctx.fillRect(0, 180, 256, 6);
  ctx.font = 'bold 82px serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('千總', 9, 100);
  // Reserve the right gutter for solid colours so the staff and iron ridge share the cloth batch.
  ctx.fillStyle = '#634327';
  ctx.fillRect(240, 0, 16, 96);
  ctx.fillStyle = '#bcc3c4';
  ctx.fillRect(240, 96, 16, 96);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;

  const pole = new THREE.CylinderGeometry(.025, .034, 3.05, 6);
  pole.translate(.26, 1.88, -.12);
  const uv = pole.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 248 / 256, .75);

  const spear = new THREE.BufferGeometry();
  spear.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 3.38, 0, -.095, 3.51, 0, 0, 3.52, .038,
    .095, 3.51, 0, 0, 3.52, -.038, 0, 3.86, 0,
  ], 3));
  spear.setIndex([0, 2, 1, 0, 3, 2, 0, 4, 3, 0, 1, 4, 5, 1, 2, 5, 2, 3, 5, 3, 4, 5, 4, 1]);
  spear.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: 6 }, () => [248 / 256, .25]).flat(), 2));
  spear.computeVertexNormals();
  spear.translate(.26, 0, -.12);

  // A folded swallowtail silhouette readable from above as well as the ground camera.
  const cloth = new THREE.BufferGeometry();
  cloth.setAttribute('position', new THREE.Float32BufferAttribute([
    .26, 3.34, -.12, .92, 3.28, .04, 1.55, 3.31, -.13,
    .26, 2.48, -.12, .92, 2.45, .04, 1.55, 2.47, -.13, 1.22, 2.88, -.05,
  ], 3));
  cloth.setAttribute('uv', new THREE.Float32BufferAttribute([
    .02, 1, .49, 1, .91, 1, .02, 0, .49, 0, .91, 0, .70, .5,
  ], 2));
  cloth.setIndex([0, 3, 1, 1, 3, 4, 1, 4, 6, 1, 6, 2, 6, 4, 5]);
  cloth.computeVertexNormals();
  // Personal plume and cloak share the standard bearer's transform and atlas.
  const plume = new THREE.ConeGeometry(.12, .45, 7).translate(0, 1.94, -.03);
  const cloak = new THREE.ConeGeometry(.34, .89, 5, 1, true, Math.PI*.54, Math.PI*.92).translate(0, 1.14, -.12);
  for (const gear of [plume, cloak]) {
    const uv = gear.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, .78, .5);
  }
  const geometry = mergeGeometries([pole, spear, cloth, cloak, plume])!;
  cloak.dispose(); plume.dispose();
  pole.dispose();
  spear.dispose();
  cloth.dispose();
  const material = new THREE.MeshLambertMaterial({ map, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'campaign_qianzong_standard';
  mesh.visible = false;
  return { mesh, dispose() { geometry.dispose(); material.dispose(); map.dispose(); } };
}
