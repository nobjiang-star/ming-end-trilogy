/// <reference types="vite/client" />
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GlbRegistry } from '../assets/glbRegistry';
import type { UnitType } from '../shared/contracts';
import { UNIT_LORE_LABELS } from '../shared/dispatches';
import './unitModelInspection.css';

// Keys only: Vite inventories public assets without importing or fetching binaries.
const files = new Set(Object.keys(import.meta.glob('/public/models/*.glb')));
export const inspectionSlots = (['ming_spearman', 'ming_matchlock', 'laterjin_archer'] as const)
  .filter(unit => files.has(`/public/models/${unit}.glb`));
type Slot = typeof inspectionSlots[number];

let registry: GlbRegistry | undefined;

export function inspectionButton(unit: Slot): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'hud-btn';
  button.dataset.inspectModel = unit;
  button.textContent = `近检视 · ${UNIT_LORE_LABELS[unit].shortName}`;
  button.addEventListener('click', () => void openInspection(unit));
  return button;
}

async function openInspection(unit: Slot): Promise<void> {
  registry ??= new GlbRegistry(Object.fromEntries(inspectionSlots.map(slot =>
    [slot, `${import.meta.env.BASE_URL}models/${slot}.glb`],
  )));
  const dialog = document.createElement('dialog');
  dialog.className = 'unit-model-inspection';
  dialog.setAttribute('aria-label', '兵模近检视');
  dialog.innerHTML = `
    <header><strong>${UNIT_LORE_LABELS[unit].name}</strong>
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
    await registry.loadModel(unit);
    if (!dialog.open) return;
    model = registry.cloneModel(unit);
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
    button.classList.toggle('hidden', !units.includes(button.dataset.inspectModel as Slot));
  }
}
