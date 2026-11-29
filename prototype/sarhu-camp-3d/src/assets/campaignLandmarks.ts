import * as THREE from 'three';
import { sampleTerrainHeight, WORLD, type CapturePointState } from '../shared/contracts';
import { LEVEL1_CAPTURE_POINTS } from '../shared/level1Campaign';

type Footprint = Pick<CapturePointState, 'x' | 'z' | 'radius'>;
export type CampaignPointVisualState = Footprint & Pick<CapturePointState, 'id' | 'progress' | 'owner' | 'contested'>;

const colors = { neutral: 0xdac9a0, ming: 0xdf6350, laterjin: 0x699bbb };

function groundRing(point: Footprint) {
  const geometry = new THREE.RingGeometry(point.radius - 0.8, point.radius, 128);
  geometry.rotateX(-Math.PI / 2);
  const pos = geometry.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = point.x + pos.getX(i);
    const z = point.z + pos.getZ(i);
    pos.setY(i, Math.max(WORLD.waterLevel, sampleTerrainHeight(x, z)) + 0.22);
  }
  return geometry;
}

/** Terrain-following, non-interactive map markings. Nothing is placed in the movement grid. */
export function createCampaignLandmarks() {
  const group = new THREE.Group();
  group.name = 'campaign_landmarks';
  const markers = LEVEL1_CAPTURE_POINTS.map(point => {
    const uniforms = {
      tint: { value: new THREE.Color(colors.neutral) },
      progress: { value: 0 },
    };
    const material = new THREE.ShaderMaterial({
      uniforms, transparent: true, depthWrite: false, polygonOffset: true,
      polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      vertexShader: `varying vec2 radiusXZ;
        void main() {
          radiusXZ = position.xz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `varying vec2 radiusXZ; uniform vec3 tint; uniform float progress;
        void main() {
          float turn = fract(atan(radiusXZ.x, -radiusXZ.y) / 6.2831853 + 1.);
          gl_FragColor = vec4(tint, turn < progress ? .95 : .52);
          #include <colorspace_fragment>
        }`,
    });
    const mesh = new THREE.Mesh(groundRing(point), material);
    mesh.name = point.id;
    mesh.position.set(point.x, 0, point.z);
    mesh.visible = false;
    mesh.renderOrder = 4;
    mesh.raycast = () => {};
    group.add(mesh);
    return { mesh, point };
  });

  function update(states: readonly CampaignPointVisualState[], campaignAct: number) {
    for (const { mesh, point } of markers) {
      const state = states.find(s => s.id === point.id);
      mesh.visible = !!state && (point.id !== 'cp_east_pass' || campaignAct >= 2);
      const footprint = state ?? point;
      if (mesh.position.x !== footprint.x || mesh.position.z !== footprint.z ||
          mesh.geometry.parameters.outerRadius !== footprint.radius) {
        mesh.geometry.dispose();
        mesh.geometry = groundRing(footprint);
        mesh.position.set(footprint.x, 0, footprint.z);
      }
      const { tint, progress } = mesh.material.uniforms;
      tint.value.setHex(state?.contested ? 0xffad42 : colors[state?.owner ?? 'neutral']);
      progress.value = state?.progress ?? 0;
    }
  }
  return { group, update };
}
