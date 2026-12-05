import * as THREE from 'three';
import { sampleTerrainHeight, WORLD, type CapturePointState } from '../shared/contracts';
import { LEVEL1_CAPTURE_POINTS } from '../shared/level1Campaign';
import {
  createCampaignFortBatches,
  type CampaignFortBatchesHandle,
} from './campaignFortBatches';
import type { AssetTextureSet } from './textures';

type Footprint = Pick<CapturePointState, 'x' | 'z' | 'radius'>;
export type CampaignPointVisualState = Footprint &
  Pick<CapturePointState, 'id' | 'progress' | 'owner' | 'contested'>;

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

/**
 * 战役地面占领环 + 9 组 fort_* GLB 营寨合批（挂载于 campaign_landmarks，总预算 ≤14 DC，零 raycast）。
 * DC1–11 映射：1 夯土台基+马道+坡道 BatchedMesh、2 原木栅、3 鹿角、4 箭台、5 帐篷粮草 BatchedMesh、
 * 6 铁火盆、7 火焰、8–9 占领环、10 门扉、11 预留；campaign_fort_fallback_temp 占位已隐藏移除。
 */
export function createCampaignLandmarks(textures?: AssetTextureSet): {
  group: THREE.Group;
  update: (states: readonly CampaignPointVisualState[], campaignAct: number, timeSec?: number) => void;
  dispose: () => void;
  fortBatches: CampaignFortBatchesHandle;
} {
  const group = new THREE.Group();
  group.name = 'campaign_landmarks';

  // 8–9. 占领环 cp_suzi_ford / cp_east_pass（同计入 campaign_landmarks <=14 DC 预算）
  const markers = LEVEL1_CAPTURE_POINTS.map((point) => {
    const uniforms = {
      tint: { value: new THREE.Color(colors.neutral) },
      progress: { value: 0 },
    };
    const material = new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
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

  const fordDef = LEVEL1_CAPTURE_POINTS.find((p) => p.id === 'cp_suzi_ford') ?? LEVEL1_CAPTURE_POINTS[0];
  const passDef = LEVEL1_CAPTURE_POINTS.find((p) => p.id === 'cp_east_pass') ?? LEVEL1_CAPTURE_POINTS[1];

  // 两座野战营寨具名标识锚点（零额外 DrawCall；网格由两寨共享的 campaign_fort_batches 承载）
  const suziCampAnchor = new THREE.Group();
  suziCampAnchor.name = 'landmark_suzi_palisade_camp';
  suziCampAnchor.position.set(fordDef.x, 0, fordDef.z);
  suziCampAnchor.userData.label = '木栅渡口营';

  const eastPassAnchor = new THREE.Group();
  eastPassAnchor.name = 'landmark_east_pass_earthwork';
  eastPassAnchor.position.set(passDef.x, 0, passDef.z);
  eastPassAnchor.userData.label = '东坡土垒要隘';

  // 已退役的临时占位容器：保留空组且隐藏（零占位网格、零 DrawCall）
  const fallbackTempGroup = new THREE.Group();
  fallbackTempGroup.name = 'campaign_fort_fallback_temp';
  fallbackTempGroup.visible = false;
  fallbackTempGroup.userData.temporaryFallback = true;
  fallbackTempGroup.userData.note = '临时占位已隐藏，由正式 fort_*.glb 承接';

  // 1–7 & 10. 两寨共享的 9 组 fort_* 正式 GLB 合批 + fort_flame
  const fortBatches = createCampaignFortBatches(textures);

  group.add(suziCampAnchor, eastPassAnchor, fortBatches.group, fallbackTempGroup);

  function update(states: readonly CampaignPointVisualState[], campaignAct: number, timeSec = 0) {
    for (const { mesh, point } of markers) {
      const state = states.find((s) => s.id === point.id);
      mesh.visible = !!state && (point.id !== 'cp_east_pass' || campaignAct >= 2);
      const footprint = state ?? point;
      if (
        mesh.position.x !== footprint.x ||
        mesh.position.z !== footprint.z ||
        mesh.geometry.parameters.outerRadius !== footprint.radius
      ) {
        mesh.geometry.dispose();
        mesh.geometry = groundRing(footprint);
        mesh.position.set(footprint.x, 0, footprint.z);
      }
      const { tint, progress } = mesh.material.uniforms;
      tint.value.setHex(state?.contested ? 0xffad42 : colors[state?.owner ?? 'neutral']);
      progress.value = state?.progress ?? 0;
    }
    fortBatches.update(timeSec);
  }

  function dispose(): void {
    fortBatches.dispose();
    for (const { mesh } of markers) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }

  return { group, update, dispose, fortBatches };
}
