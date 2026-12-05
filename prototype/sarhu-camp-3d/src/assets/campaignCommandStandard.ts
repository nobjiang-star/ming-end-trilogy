import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { STANDARD_BEARER_ID } from '../shared/level1Campaign';

// Campaign spawnCrossingEchelon creates 先遣一队 shield first. Neither the worker's stable simIndex
// nor the snapshot soldier ID changes when the render list is reordered or compacted.
export const STANDARD_BEARER_INDEX = 0;
export { STANDARD_BEARER_ID };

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
  ctx.fillStyle = '#634327';
  ctx.fillRect(0, 0, 6, 6); // isolated pole texel
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;

  const pole = new THREE.CylinderGeometry(.025, .034, 3.05, 6);
  pole.translate(.26, 1.88, -.12);
  const uv = pole.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 3 / 256, 1 - 3 / 192);

  // A folded swallowtail silhouette readable from above as well as the ground camera.
  const cloth = new THREE.BufferGeometry();
  cloth.setAttribute('position', new THREE.Float32BufferAttribute([
    .26, 3.34, -.12, .92, 3.28, .04, 1.55, 3.31, -.13,
    .26, 2.48, -.12, .92, 2.45, .04, 1.55, 2.47, -.13, 1.22, 2.88, -.05,
  ], 3));
  cloth.setAttribute('uv', new THREE.Float32BufferAttribute([
    .02, 1, .52, 1, 1, 1, .02, 0, .52, 0, 1, 0, .75, .5,
  ], 2));
  cloth.setIndex([0, 3, 1, 1, 3, 4, 1, 4, 6, 1, 6, 2, 6, 4, 5]);
  cloth.computeVertexNormals();
  const geometry = mergeGeometries([pole, cloth])!;
  pole.dispose();
  cloth.dispose();
  const material = new THREE.MeshLambertMaterial({ map, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'campaign_qianzong_standard';
  mesh.scale.setScalar(1.35);
  mesh.visible = false;
  return { mesh, dispose() { geometry.dispose(); material.dispose(); map.dispose(); } };
}
