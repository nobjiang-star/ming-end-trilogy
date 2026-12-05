/// <reference types="vite/client" />
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  GlbRegistry,
  OFFICIAL_SLOT_TO_UNIT_TYPE,
  doesInspectionSlotMatchUnits,
  resolveAvailableLod0Slots,
  type OfficialModelSlot,
} from '../assets/glbRegistry';
import type { UnitType } from '../shared/contracts';
import { UNIT_LORE_LABELS } from '../shared/dispatches';
import './unitModelInspection.css';

// Keys only: Vite inventories public assets without importing or fetching binaries.
const discoveredFiles = Object.keys(import.meta.glob('/public/models/*.glb'));
export const inspectionSlots: readonly OfficialModelSlot[] = resolveAvailableLod0Slots(discoveredFiles);
type Slot = OfficialModelSlot;

const EXTRA_SLOT_LABELS: Partial<Record<OfficialModelSlot, { name: string; shortName: string }>> = {
  ming_qianzong: { name: '明军指挥 · 认旗千总', shortName: '千总主将' },
  horse_unarmored: { name: '通用坐骑 · 无铠战马', shortName: '无铠战马' },
  ming_liaodong_cavalry_rider: { name: '明军骑兵 · 辽东游骑骑手', shortName: '辽东骑手' },
  laterjin_cavalry_rider: { name: '后金骑兵 · 八旗游骑骑手', shortName: '后金骑手' },
};

function getInspectionLabel(slot: Slot): { name: string; shortName: string } {
  const extra = EXTRA_SLOT_LABELS[slot];
  if (extra) return extra;
  const unitType = OFFICIAL_SLOT_TO_UNIT_TYPE[slot];
  if (unitType) {
    return UNIT_LORE_LABELS[unitType];
  }
  return { name: slot, shortName: slot };
}

let registry: GlbRegistry | undefined;

export function inspectionButton(slot: Slot): HTMLButtonElement {
  const label = getInspectionLabel(slot);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'hud-btn';
  button.dataset.inspectModel = slot;
  button.textContent = `近检视 · ${label.shortName}`;
  button.addEventListener('click', () => void openInspection(slot));
  return button;
}

async function openInspection(slot: Slot): Promise<void> {
  registry ??= new GlbRegistry({ baseUrl: import.meta.env.BASE_URL });
  const label = getInspectionLabel(slot);
  const dialog = document.createElement('dialog');
  dialog.className = 'unit-model-inspection';
  dialog.setAttribute('aria-label', '兵模近检视');
  dialog.innerHTML = `
    <header><strong>${label.name}</strong>
    <button type="button" class="hud-btn" autofocus>关闭</button></header>
    <div class="model-stage"></div><p role="status">正在载入兵模…</p>`;
  const stage = dialog.querySelector<HTMLElement>('.model-stage')!;
  const status = dialog.querySelector('p')!;
  let renderer: THREE.WebGLRenderer | undefined;
  let controls: OrbitControls | undefined;
  let observer: ResizeObserver | undefined;
  let model: THREE.Object3D | null = null;
  dialog.querySelector('button')!.onclick = () => dialog.close();
  // Native Escape/Tab still work, while battlefield hotkeys stay in the background.
  dialog.onkeydown = dialog.onkeyup = event => event.stopPropagation();
  dialog.addEventListener('close', () => {
    observer?.disconnect();
    controls?.dispose();
    model?.traverse(child => {
      if (child instanceof THREE.SkinnedMesh) child.skeleton.dispose();
    });
    renderer?.dispose();
    renderer?.forceContextLoss();
    dialog.remove();
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  try {
    await registry.loadSlot(slot, 'lod0');
    if (!dialog.open) return;
    model = registry.cloneSlot(slot, 'lod0');
    if (!model) throw new Error('Model unavailable');
    const sphere = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere());
    if (!(sphere.radius > 0 && Number.isFinite(sphere.radius))) throw new Error('Empty model');

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x302d29);
    model.position.sub(sphere.center);
    scene.add(model, new THREE.HemisphereLight(0xfff5dc, 0x9eabb3, 2));
    const key = new THREE.DirectionalLight(0xffedd1, 2);
    key.position.set(2, 4, 3);
    scene.add(key);
    const r = sphere.radius;
    const camera = new THREE.PerspectiveCamera(35, 1, r * 0.01, r * 32);
    camera.position.set(0.48, 0.16, 1).normalize().multiplyScalar(r * 3.6);
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    stage.append(renderer.domElement);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.minDistance = r * 0.55;
    controls.maxDistance = r * 9;
    const draw = () => renderer!.render(scene, camera);
    controls.addEventListener('change', draw);
    const resize = () => {
      if (!dialog.open) return;
      const size = Math.max(1, stage.clientWidth);
      renderer!.setSize(size, size, false);
      draw();
    };
    controls.update();
    resize();
    observer = new ResizeObserver(resize);
    observer.observe(stage);
    status.textContent = '拖动旋转 · 滚轮或双指缩放';
  } catch {
    status.textContent = '此兵模暂时无法显示。关闭可返回战场。';
  }
}

export function showSelectedModels(host: HTMLElement, units: readonly UnitType[]): void {
  for (const button of host.querySelectorAll<HTMLButtonElement>('[data-inspect-model]')) {
    const slot = button.dataset.inspectModel as Slot | undefined;
    button.classList.toggle('hidden', !slot || !doesInspectionSlotMatchUnits(slot, units));
  }
}
