import * as THREE from 'three';
import type { CampaignScreen } from '../shared/campaignScreen';
import { sampleTerrainHeight } from '../shared/contracts';

export function createScreenProp() {
  const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(.08, .17, 2.15, 5),
    new THREE.MeshLambertMaterial({ color: 0x70503b }), 15);
  posts.name = 'campaign_temporary_screen';
  posts.visible = false;
  posts.raycast = () => {};
  let shown: number | undefined;
  const piece = new THREE.Object3D();
  return { posts, update(screen?: CampaignScreen) {
    posts.visible = !!screen;
    if (!screen || shown === screen.expires) {
      if (!screen) shown = undefined;
      return;
    }
    shown = screen.expires;
    const sn = Math.sin(screen.facing), cs = Math.cos(screen.facing);
    for (let i = 0; i < 15; i++) {
      const across = (Math.floor(i / 3) - 2) * 3.4;
      const x = screen.x + cs * across, z = screen.z - sn * across;
      piece.position.set(x, sampleTerrainHeight(x, z) + .65, z);
      piece.rotation.set(.68, screen.facing + (i % 3) * Math.PI * 2 / 3, 0, 'YXZ');
      piece.updateMatrix();
      posts.setMatrixAt(i, piece.matrix);
    }
    posts.instanceMatrix.needsUpdate = true;
    posts.computeBoundingSphere();
  }};
}
