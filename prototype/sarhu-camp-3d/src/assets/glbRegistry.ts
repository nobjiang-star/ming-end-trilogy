import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { UnitType } from '../shared/contracts';

const DEFAULT_MODEL_PATHS = {
  ming_spearman: '/models/ming_spearman.glb',
  ming_shield_guard: '/models/ming_shield_guard.glb',
  ming_matchlock: '/models/ming_matchlock.glb',
  ming_cavalry: '/models/ming_cavalry.glb',
  laterjin_archer: '/models/laterjin_archer.glb',
  laterjin_heavy_melee: '/models/laterjin_heavy_melee.glb',
  laterjin_cavalry: '/models/laterjin_cavalry.glb',
  ming_archer: '/models/ming_archer.glb',
} as Record<UnitType, string>;

const GLB_MAGIC_BYTES = [0x67, 0x6c, 0x74, 0x66] as const; // 'glTF'

function isValidGlbBuffer(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 12) return false;
  const header = new Uint8Array(buffer, 0, 4);
  return (
    header[0] === GLB_MAGIC_BYTES[0] &&
    header[1] === GLB_MAGIC_BYTES[1] &&
    header[2] === GLB_MAGIC_BYTES[2] &&
    header[3] === GLB_MAGIC_BYTES[3]
  );
}

/**
 * 可选高精度 GLB 模型热插拔注册表：
 * - 若 `/models/{unit}.glb` 存在且为合法二进制 glTF，则解析缓存并支持克隆替换；
 * - 若不存在，静默回退至程序化雕塑建模，绝不在控制台刷红错。
 */
export class GlbRegistry {
  private readonly loader = new GLTFLoader();
  private readonly templates = new Map<UnitType, THREE.Object3D>();
  private readonly pending = new Map<UnitType, Promise<THREE.Object3D | null>>();
  private readonly paths: Record<UnitType, string>;

  constructor(customPaths?: Partial<Record<UnitType, string>>) {
    this.paths = { ...DEFAULT_MODEL_PATHS, ...customPaths };
  }

  public async preloadAll(): Promise<string[]> {
    const unitTypes = Object.keys(DEFAULT_MODEL_PATHS) as UnitType[];
    await Promise.all(unitTypes.map((u) => this.loadModel(u)));
    return this.getLoadedModelNames();
  }

  public async loadModel(unitType: UnitType): Promise<THREE.Object3D | null> {
    const cached = this.templates.get(unitType);
    if (cached) return cached;

    const inflight = this.pending.get(unitType);
    if (inflight) return inflight;

    const task = this.fetchAndParse(unitType);
    this.pending.set(unitType, task);
    try {
      const result = await task;
      if (result) {
        this.templates.set(unitType, result);
      }
      return result;
    } finally {
      this.pending.delete(unitType);
    }
  }

  private async fetchAndParse(unitType: UnitType): Promise<THREE.Object3D | null> {
    const url = this.paths[unitType];
    if (!url || typeof fetch !== 'function') return null;

    try {
      const response = await fetch(url, { method: 'GET', cache: 'no-cache' });
      if (!response.ok) return null;

      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      // 防止 Vite SPA 回退返回 index.html 导致解析报错
      if (contentType.includes('text/html') || contentType.includes('text/plain')) {
        return null;
      }

      const buffer = await response.arrayBuffer();
      if (!isValidGlbBuffer(buffer)) {
        return null;
      }

      const gltf = await this.loader.parseAsync(buffer, '');
      const root = gltf.scene;
      if (!root) return null;

      // 统一归一化高度至 ~1.78m、脚底贴地 y=0 并开启投影
      const box = new THREE.Box3().setFromObject(root);
      const size = new THREE.Vector3();
      box.getSize(size);
      if (size.y > 0.01) {
        const scale = 1.78 / size.y;
        root.scale.setScalar(scale);
        box.setFromObject(root);
        root.position.y -= box.min.y;
      }

      root.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });

      const wrapper = new THREE.Group();
      wrapper.name = `glb_${unitType}`;
      wrapper.add(root);
      return wrapper;
    } catch {
      // 静默回退至程序化雕塑兵模
      return null;
    }
  }

  public hasModel(unitType: UnitType): boolean {
    return this.templates.has(unitType);
  }

  public cloneModel(unitType: UnitType): THREE.Object3D | null {
    const tpl = this.templates.get(unitType);
    if (!tpl) return null;
    const cloned = SkeletonUtils.clone(tpl);
    cloned.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    return cloned;
  }

  public getLoadedModelNames(): string[] {
    return Array.from(this.templates.keys()).map((k) => `${k}.glb`);
  }
}
