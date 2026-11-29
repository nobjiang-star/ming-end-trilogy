import * as THREE from 'three';
import { sampleTerrainHeight, WORLD, type CapturePointState } from '../shared/contracts';
import { LEVEL1_CAPTURE_POINTS } from '../shared/level1Campaign';

type Footprint = Pick<CapturePointState, 'x' | 'z' | 'radius'>;
export type CampaignPointVisualState = Footprint & Pick<CapturePointState, 'id' | 'progress' | 'owner' | 'contested'>;

const parchment = 0xc9ad7b;
const ochre = 0xac8050;

// Four short pairs of survey strokes. Open edges keep the bank, troops and water readable.
function groundStrokes(point: Footprint) {
  const vertices: number[] = [];
  const indices: number[] = [];
  for (let quarter = 0; quarter < 4; quarter++) {
    for (const offset of [-0.115, 0.115]) {
      const start = vertices.length / 3;
      for (let step = 0; step <= 3; step++) {
        const angle = (quarter + 0.5) * Math.PI / 2 + offset + (step / 3 - 0.5) * 0.09;
        for (const r of [point.radius - 0.48, point.radius]) {
          const x = Math.sin(angle) * r;
          const z = Math.cos(angle) * r;
          const y = Math.max(WORLD.waterLevel, sampleTerrainHeight(point.x + x, point.z + z));
          vertices.push(x, y + 0.13, z);
        }
        if (step > 0) {
          const i = start + 2 * step;
          indices.push(i - 2, i - 1, i, i, i - 1, i + 1);
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  return geometry;
}

/** One non-interactive ground cue for the current order. The HUD and map retain completed orders. */
export function createCampaignLandmarks() {
  const group = new THREE.Group();
  group.name = 'campaign_landmarks';
  const markers = LEVEL1_CAPTURE_POINTS.map(point => {
    const material = new THREE.MeshBasicMaterial({
      color: parchment, transparent: true, opacity: 0.65, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    const mesh = new THREE.Mesh(groundStrokes(point), material);
    mesh.name = point.id;
    mesh.position.set(point.x, 0, point.z);
    mesh.visible = false;
    mesh.renderOrder = 4;
    mesh.raycast = () => {};
    group.add(mesh);
    return { mesh, point, radius: point.radius };
  });

  function update(states: readonly CampaignPointVisualState[], campaignAct: number) {
    for (const [i, marker] of markers.entries()) {
      const { mesh, point } = marker;
      const state = states.find(s => s.id === point.id);
      mesh.visible = !!state && campaignAct === i + 1 && state.owner !== 'ming';
      if (!mesh.visible || !state) continue;
      if (mesh.position.x !== state.x || mesh.position.z !== state.z || marker.radius !== state.radius) {
        mesh.geometry.dispose();
        mesh.geometry = groundStrokes(state);
        mesh.position.set(state.x, 0, state.z);
        marker.radius = state.radius;
      }
      mesh.material.color.setHex(state.contested ? ochre : parchment);
    }
  }
  return { group, update };
}
