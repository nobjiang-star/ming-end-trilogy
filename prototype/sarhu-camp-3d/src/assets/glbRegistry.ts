import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { isCavalryUnit, type UnitType } from '../shared/contracts';

/** GDD v1.3 规定的 public/models/ 9 个官方核心槽位 */
export const OFFICIAL_MODEL_SLOTS = [
  'ming_qianzong',
  'ming_shield',
  'ming_spear',
  'ming_matchlock',
  'laterjin_bayara',
  'laterjin_bow_infantry',
  'ming_liaodong_cavalry_rider',
  'laterjin_cavalry_rider',
  'horse_unarmored',
] as const;

export type OfficialModelSlot = (typeof OFFICIAL_MODEL_SLOTS)[number];
export type ModelLodLevel = 'lod0' | 'lod1';

export const LOD0_HUMAN_HEIGHT_M = 1.78;
export const LOD1_INFANTRY_HEIGHT_M = 1.78;
export const LOD1_CAVALRY_HEIGHT_M = 2.45;
export const LOD1_INFANTRY_MAX_TRIS = 700;
export const LOD1_CAVALRY_MAX_TRIS = 1000;

/** 官方槽位 -> 战场 UnitType 映射（主将特写与通用无铠战马不单独作为常规 UnitType 合批） */
export const OFFICIAL_SLOT_TO_UNIT_TYPE: Readonly<Record<OfficialModelSlot, UnitType | null>> = {
  ming_qianzong: null,
  ming_shield: 'ming_shield_guard',
  ming_spear: 'ming_spearman',
  ming_matchlock: 'ming_matchlock',
  laterjin_bayara: 'laterjin_heavy_melee',
  laterjin_bow_infantry: 'laterjin_archer',
  ming_liaodong_cavalry_rider: 'ming_cavalry',
  laterjin_cavalry_rider: 'laterjin_cavalry',
  horse_unarmored: null,
};

/** 战场 LOD1 实例化合批所需的官方槽位列表（ming_archer / ming_wagon_artillery 保持程序化回退） */
export const UNIT_TYPE_LOD1_SLOTS: Readonly<Partial<Record<UnitType, readonly OfficialModelSlot[]>>> = {
  ming_shield_guard: ['ming_shield'],
  ming_spearman: ['ming_spear'],
  ming_matchlock: ['ming_matchlock'],
  laterjin_heavy_melee: ['laterjin_bayara'],
  laterjin_archer: ['laterjin_bow_infantry'],
  ming_cavalry: ['ming_liaodong_cavalry_rider', 'horse_unarmored'],
  laterjin_cavalry: ['laterjin_cavalry_rider', 'horse_unarmored'],
};

/** 战场 LOD1 合批涉及的 8 个槽位（不含仅作特写与认旗主将的 ming_qianzong） */
export const BATTLEFIELD_LOD1_SLOTS: readonly OfficialModelSlot[] = [
  'ming_shield',
  'ming_spear',
  'ming_matchlock',
  'laterjin_bayara',
  'laterjin_bow_infantry',
  'ming_liaodong_cavalry_rider',
  'laterjin_cavalry_rider',
  'horse_unarmored',
] as const;

function normalizeBaseUrl(baseUrl: string): string {
  if (!baseUrl) return '/';
  return baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
}

export function getOfficialSlotUrl(
  slot: OfficialModelSlot,
  lod: ModelLodLevel = 'lod0',
  baseUrl = '/',
): string {
  const prefix = normalizeBaseUrl(baseUrl);
  return lod === 'lod1'
    ? `${prefix}models/${slot}_lod1.glb`
    : `${prefix}models/${slot}.glb`;
}

export const OFFICIAL_LOD0_PATHS = Object.fromEntries(
  OFFICIAL_MODEL_SLOTS.map((slot) => [slot, getOfficialSlotUrl(slot, 'lod0')]),
) as Readonly<Record<OfficialModelSlot, string>>;

export const OFFICIAL_LOD1_PATHS = Object.fromEntries(
  OFFICIAL_MODEL_SLOTS.map((slot) => [slot, getOfficialSlotUrl(slot, 'lod1')]),
) as Readonly<Record<OfficialModelSlot, string>>;

export function isHorseSlot(slot: OfficialModelSlot): boolean {
  return slot === 'horse_unarmored';
}

export function getUnitLod1Slots(unitType: UnitType): readonly OfficialModelSlot[] {
  return UNIT_TYPE_LOD1_SLOTS[unitType] ?? [];
}

export function getLod1MaxTriangles(unitType: UnitType): number {
  return isCavalryUnit(unitType) ? LOD1_CAVALRY_MAX_TRIS : LOD1_INFANTRY_MAX_TRIS;
}

function normalizeDiscoveredFileName(path: string): string {
  const slashIdx = path.lastIndexOf('/');
  return slashIdx >= 0 ? path.slice(slashIdx + 1) : path;
}

/** 从构建期发现的文件路径集合中筛选存在的官方 LOD0 槽位（严格忽略 *_lod1.glb） */
export function resolveAvailableLod0Slots(discoveredPaths: Iterable<string>): OfficialModelSlot[] {
  const fileNames = new Set<string>();
  for (const p of discoveredPaths) {
    fileNames.add(normalizeDiscoveredFileName(p));
  }
  return OFFICIAL_MODEL_SLOTS.filter((slot) => fileNames.has(`${slot}.glb`));
}

/** 从构建期发现的文件路径集合中筛选具备完整 *_lod1.glb 的 UnitType（骑兵须同时具备骑手与通用战马） */
export function resolveAvailableLod1Units(discoveredPaths: Iterable<string>): UnitType[] {
  const fileNames = new Set<string>();
  for (const p of discoveredPaths) {
    fileNames.add(normalizeDiscoveredFileName(p));
  }
  const units: UnitType[] = [];
  for (const [unitType, slots] of Object.entries(UNIT_TYPE_LOD1_SLOTS) as [
    UnitType,
    readonly OfficialModelSlot[],
  ][]) {
    if (slots.every((slot) => fileNames.has(`${slot}_lod1.glb`))) {
      units.push(unitType);
    }
  }
  return units;
}

/** 判断近检视按钮在当前选中兵种列表中是否匹配展示 */
export function doesInspectionSlotMatchUnits(
  slot: OfficialModelSlot,
  units: readonly UnitType[],
): boolean {
  if (slot === 'horse_unarmored') {
    return units.some((unit) => isCavalryUnit(unit));
  }
  const mappedUnit = OFFICIAL_SLOT_TO_UNIT_TYPE[slot];
  return mappedUnit !== null && units.includes(mappedUnit);
}

export interface Lod1MaterialDescriptor {
  map: THREE.Texture | null;
  color: THREE.Color;
  hasVertexColors: boolean;
  side: THREE.Side;
}

export interface MergedLod1MeshData {
  geometry: THREE.BufferGeometry;
  materials: Lod1MaterialDescriptor[];
  triangleCount: number;
  hasUv: boolean;
  hasVertexColors: boolean;
}

interface CollectedLod1Part {
  geometry: THREE.BufferGeometry;
  material: Lod1MaterialDescriptor;
  materialKey: string;
}

function toPlainFloat32Attribute(
  attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  targetItemSize: number,
  fillFourthOrDefault = 0,
): THREE.BufferAttribute {
  const count = attr.count;
  const out = new Float32Array(count * targetItemSize);
  const copyComponents = Math.min(attr.itemSize, targetItemSize);
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < copyComponents; c++) {
      let val = 0;
      if (c === 0) val = attr.getX(i);
      else if (c === 1) val = attr.getY(i);
      else if (c === 2) val = attr.getZ(i);
      else if (c === 3) val = attr.getW(i);
      out[i * targetItemSize + c] = val;
    }
    for (let c = copyComponents; c < targetItemSize; c++) {
      out[i * targetItemSize + c] = fillFourthOrDefault;
    }
  }
  return new THREE.Float32BufferAttribute(out, targetItemSize);
}

function extractMaterialDescriptor(
  material: THREE.Material | THREE.Material[] | undefined,
  geometryHasColor: boolean,
): Lod1MaterialDescriptor {
  const primary = Array.isArray(material) ? material[0] : material;
  const matLike = primary as
    | (THREE.Material & {
        map?: THREE.Texture | null;
        color?: THREE.Color;
        vertexColors?: boolean;
      })
    | undefined;
  return {
    map: matLike?.map ?? null,
    color: matLike?.color instanceof THREE.Color ? matLike.color.clone() : new THREE.Color(0xffffff),
    hasVertexColors: Boolean(matLike?.vertexColors) && geometryHasColor,
    side: primary?.side ?? THREE.FrontSide,
  };
}

function makeMaterialKey(desc: Lod1MaterialDescriptor): string {
  return `${desc.map?.uuid ?? 'nomap'}|${desc.color.getHexString()}|${desc.hasVertexColors ? 1 : 0}|${desc.side}`;
}

/**
 * 将已加载的一个或多个 LOD1 Object3D 合并为单份可供 InstancedMesh 使用的 BufferGeometry，
 * 保留 UV、贴图与顶点色信息，并返回总三角面数以便执行预算门禁。
 */
export function mergeLod1ObjectsToGeometry(
  objects: readonly THREE.Object3D[],
  options: { targetHeight?: number; groundToZero?: boolean } = {},
): MergedLod1MeshData | null {
  const parts: CollectedLod1Part[] = [];
  let totalTriangles = 0;
  let anyHasUv = false;
  let anyHasColor = false;

  for (const obj of objects) {
    obj.updateMatrixWorld(true);
    obj.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const rawGeo = child.geometry as THREE.BufferGeometry | undefined;
      if (!rawGeo || !rawGeo.getAttribute('position')) return;

      const working = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
      const rawPos = working.getAttribute('position');
      if (!rawPos || rawPos.count < 3) {
        working.dispose();
        return;
      }

      const plainPos = toPlainFloat32Attribute(rawPos, 3);
      working.setAttribute('position', plainPos);
      working.applyMatrix4(child.matrixWorld);

      const rawNorm = working.getAttribute('normal');
      if (rawNorm) {
        working.setAttribute('normal', toPlainFloat32Attribute(rawNorm, 3));
      } else {
        working.computeVertexNormals();
      }

      const rawUv = working.getAttribute('uv');
      if (rawUv) {
        anyHasUv = true;
        working.setAttribute('uv', toPlainFloat32Attribute(rawUv, 2));
      }

      const rawColor = working.getAttribute('color');
      if (rawColor) {
        anyHasColor = true;
        working.setAttribute('color', toPlainFloat32Attribute(rawColor, 3, 1));
      }

      // 剔除与合并无关或不兼容的扩展属性（uv1/tangent/skin 等）
      for (const attrName of Object.keys(working.attributes)) {
        if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv' && attrName !== 'color') {
          working.deleteAttribute(attrName);
        }
      }

      totalTriangles += Math.floor(plainPos.count / 3);
      const desc = extractMaterialDescriptor(child.material, Boolean(rawColor));
      parts.push({
        geometry: working,
        material: desc,
        materialKey: makeMaterialKey(desc),
      });
    });
  }

  if (parts.length === 0 || totalTriangles <= 0) {
    for (const part of parts) part.geometry.dispose();
    return null;
  }

  // 统一所有分件的 attribute 集合，避免 mergeGeometries 因缺失 uv/color 失败
  for (const part of parts) {
    const vertCount = part.geometry.getAttribute('position').count;
    if (anyHasUv && !part.geometry.getAttribute('uv')) {
      part.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(vertCount * 2), 2));
    }
    if (anyHasColor && !part.geometry.getAttribute('color')) {
      const white = new Float32Array(vertCount * 3);
      white.fill(1);
      part.geometry.setAttribute('color', new THREE.Float32BufferAttribute(white, 3));
    }
  }

  const buckets = new Map<string, { desc: Lod1MaterialDescriptor; geos: THREE.BufferGeometry[] }>();
  for (const part of parts) {
    let bucket = buckets.get(part.materialKey);
    if (!bucket) {
      bucket = { desc: part.material, geos: [] };
      buckets.set(part.materialKey, bucket);
    }
    bucket.geos.push(part.geometry);
  }

  let merged: THREE.BufferGeometry | null = null;
  const materials: Lod1MaterialDescriptor[] = [];

  if (buckets.size === 1) {
    const only = buckets.values().next().value!;
    materials.push(only.desc);
    merged = mergeGeometries(only.geos, false);
  } else {
    const bucketGeos: THREE.BufferGeometry[] = [];
    for (const bucket of buckets.values()) {
      const subMerged = mergeGeometries(bucket.geos, false);
      if (subMerged) {
        bucketGeos.push(subMerged);
        materials.push(bucket.desc);
      }
    }
    if (bucketGeos.length > 0) {
      merged = mergeGeometries(bucketGeos, true);
    }
    for (const bg of bucketGeos) bg.dispose();
  }

  for (const part of parts) {
    part.geometry.dispose();
  }

  if (!merged) {
    return null;
  }

  const box = new THREE.Box3().setFromBufferAttribute(
    merged.getAttribute('position') as THREE.BufferAttribute,
  );
  const size = new THREE.Vector3();
  box.getSize(size);
  if (options.targetHeight !== undefined && options.targetHeight > 0 && size.y > 0.01) {
    const scale = options.targetHeight / size.y;
    merged.scale(scale, scale, scale);
    box.setFromBufferAttribute(merged.getAttribute('position') as THREE.BufferAttribute);
  }
  if (options.groundToZero !== false) {
    merged.translate(0, -box.min.y, 0);
  }

  merged.computeBoundingBox();
  merged.computeBoundingSphere();

  return {
    geometry: merged,
    materials,
    triangleCount: totalTriangles,
    hasUv: anyHasUv,
    hasVertexColors: anyHasColor,
  };
}

const GLB_MAGIC_BYTES = [0x67, 0x6c, 0x54, 0x46] as const; // 'glTF'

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

function countObjectTriangles(root: THREE.Object3D): number {
  let tris = 0;
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const geo = child.geometry as THREE.BufferGeometry | undefined;
    if (!geo) return;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    const count = geo.index ? geo.index.count : pos.count;
    tris += Math.floor(count / 3);
  });
  return tris;
}

export interface GlbRegistryOptions {
  baseUrl?: string;
  lod0Paths?: Partial<Record<OfficialModelSlot, string>>;
  lod1Paths?: Partial<Record<OfficialModelSlot, string>>;
}

function isGlbRegistryOptions(
  input: GlbRegistryOptions | Partial<Record<OfficialModelSlot, string>>,
): input is GlbRegistryOptions {
  return 'baseUrl' in input || 'lod0Paths' in input || 'lod1Paths' in input;
}

/**
 * 官方 9 槽位 GLB 模型热插拔注册表（严格隔离 LOD0 近检视与 LOD1 战场合批）：
 * - LOD0（`/models/{slot}.glb`）仅供近检视/点将台特写；人形归一化到 ~1.78m，通用战马不按人身高缩放。
 * - LOD1（`/models/{slot}_lod1.glb`）仅供战场大军团实例化合批；骑兵在加载期与通用无铠战马合并。
 * - 缺失、404、HTML 回退、损坏或超三角面预算一律静默回退（返回 null），绝不在控制台刷红错。
 */
export class GlbRegistry {
  private readonly loader = new GLTFLoader();
  private readonly lod0Templates = new Map<OfficialModelSlot, THREE.Object3D>();
  private readonly lod1Templates = new Map<OfficialModelSlot, THREE.Object3D>();
  private readonly lod0Pending = new Map<OfficialModelSlot, Promise<THREE.Object3D | null>>();
  private readonly lod1Pending = new Map<OfficialModelSlot, Promise<THREE.Object3D | null>>();
  private readonly lod0Paths: Record<OfficialModelSlot, string>;
  private readonly lod1Paths: Record<OfficialModelSlot, string>;

  constructor(options?: GlbRegistryOptions | Partial<Record<OfficialModelSlot, string>>) {
    const baseUrl = options && isGlbRegistryOptions(options) ? (options.baseUrl ?? '/') : '/';
    const defaultLod0 = Object.fromEntries(
      OFFICIAL_MODEL_SLOTS.map((slot) => [slot, getOfficialSlotUrl(slot, 'lod0', baseUrl)]),
    ) as Record<OfficialModelSlot, string>;
    const defaultLod1 = Object.fromEntries(
      OFFICIAL_MODEL_SLOTS.map((slot) => [slot, getOfficialSlotUrl(slot, 'lod1', baseUrl)]),
    ) as Record<OfficialModelSlot, string>;

    if (!options) {
      this.lod0Paths = defaultLod0;
      this.lod1Paths = defaultLod1;
    } else if (isGlbRegistryOptions(options)) {
      this.lod0Paths = { ...defaultLod0, ...options.lod0Paths };
      this.lod1Paths = { ...defaultLod1, ...options.lod1Paths };
    } else {
      this.lod0Paths = { ...defaultLod0, ...options };
      this.lod1Paths = defaultLod1;
    }
  }

  public getSlotUrl(slot: OfficialModelSlot, lod: ModelLodLevel = 'lod0'): string {
    return lod === 'lod1' ? this.lod1Paths[slot] : this.lod0Paths[slot];
  }

  public async preloadAllLod0(): Promise<string[]> {
    await Promise.all(OFFICIAL_MODEL_SLOTS.map((slot) => this.loadSlot(slot, 'lod0')));
    return this.getLoadedSlotNames('lod0');
  }

  public async preloadAllLod1(): Promise<string[]> {
    await Promise.all(BATTLEFIELD_LOD1_SLOTS.map((slot) => this.loadSlot(slot, 'lod1')));
    return this.getLoadedSlotNames('lod1');
  }

  public async preloadAll(): Promise<string[]> {
    return this.preloadAllLod0();
  }

  public async loadSlot(
    slot: OfficialModelSlot,
    lod: ModelLodLevel = 'lod0',
  ): Promise<THREE.Object3D | null> {
    const templates = lod === 'lod1' ? this.lod1Templates : this.lod0Templates;
    const pending = lod === 'lod1' ? this.lod1Pending : this.lod0Pending;

    const cached = templates.get(slot);
    if (cached) return cached;

    const inflight = pending.get(slot);
    if (inflight) return inflight;

    const task = this.fetchAndParse(slot, lod);
    pending.set(slot, task);
    try {
      const result = await task;
      if (result) {
        templates.set(slot, result);
      }
      return result;
    } finally {
      pending.delete(slot);
    }
  }

  public async loadModel(slot: OfficialModelSlot): Promise<THREE.Object3D | null> {
    return this.loadSlot(slot, 'lod0');
  }

  private async fetchAndParse(
    slot: OfficialModelSlot,
    lod: ModelLodLevel,
  ): Promise<THREE.Object3D | null> {
    const url = this.getSlotUrl(slot, lod);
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
      if (!root || countObjectTriangles(root) <= 0) return null;

      if (lod === 'lod0') {
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        box.getSize(size);
        // 战马不得按 1.78m 人身高缩放；人形 LOD0 归一化到 ~1.78m 且脚底贴地 y=0
        if (!isHorseSlot(slot) && size.y > 0.01) {
          const scale = LOD0_HUMAN_HEIGHT_M / size.y;
          root.scale.setScalar(scale);
          box.setFromObject(root);
        }
        root.position.y -= box.min.y;
      }

      root.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });

      const wrapper = new THREE.Group();
      wrapper.name = `glb_${lod}_${slot}`;
      wrapper.add(root);
      return wrapper;
    } catch {
      // 静默回退至程序化雕塑兵模
      return null;
    }
  }

  public hasSlot(slot: OfficialModelSlot, lod: ModelLodLevel = 'lod0'): boolean {
    const templates = lod === 'lod1' ? this.lod1Templates : this.lod0Templates;
    return templates.has(slot);
  }

  public hasModel(slot: OfficialModelSlot): boolean {
    return this.hasSlot(slot, 'lod0');
  }

  public cloneSlot(slot: OfficialModelSlot, lod: ModelLodLevel = 'lod0'): THREE.Object3D | null {
    const templates = lod === 'lod1' ? this.lod1Templates : this.lod0Templates;
    const tpl = templates.get(slot);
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

  public cloneModel(slot: OfficialModelSlot): THREE.Object3D | null {
    return this.cloneSlot(slot, 'lod0');
  }

  public getLoadedSlotNames(lod: ModelLodLevel = 'lod0'): string[] {
    const templates = lod === 'lod1' ? this.lod1Templates : this.lod0Templates;
    const suffix = lod === 'lod1' ? '_lod1.glb' : '.glb';
    return Array.from(templates.keys()).map((k) => `${k}${suffix}`);
  }

  public getLoadedModelNames(): string[] {
    return this.getLoadedSlotNames('lod0');
  }

  /**
   * 为指定 UnitType 加载、合并并校验战场 LOD1 网格：
   * - 仅加载 `*_lod1.glb`，绝不拿 LOD0 冒充 LOD1；
   * - 骑兵将骑手与通用无铠战马合并为单份几何，并对齐现有骑兵尺度（~2.45m）；
   * - 步兵 >= 700 面或骑兵合并后 >= 1000 面一律拒绝并释放几何，返回 null 触发回退。
   */
  public async loadLod1UnitMesh(unitType: UnitType): Promise<MergedLod1MeshData | null> {
    const requiredSlots = getUnitLod1Slots(unitType);
    if (requiredSlots.length === 0) return null;

    const loaded = await Promise.all(
      requiredSlots.map((slot) => this.loadSlot(slot, 'lod1')),
    );
    if (loaded.some((obj) => obj === null)) return null;

    let merged: MergedLod1MeshData | null = null;
    if (requiredSlots.length === 1) {
      merged = mergeLod1ObjectsToGeometry([loaded[0]!], {
        targetHeight: LOD1_INFANTRY_HEIGHT_M,
        groundToZero: true,
      });
    } else {
      // 骑兵：[riderSlot, 'horse_unarmored']，保持马与骑手相对比例并在合并后对齐 2.45m
      const riderTpl = loaded[0]!;
      const horseTpl = loaded[1]!;
      const horseBox = new THREE.Box3().setFromObject(horseTpl);
      const riderBox = new THREE.Box3().setFromObject(riderTpl);
      const horseH = horseBox.max.y - horseBox.min.y;

      const horseProxy = new THREE.Group();
      horseProxy.add(SkeletonUtils.clone(horseTpl));
      horseProxy.position.y = -horseBox.min.y;

      const riderProxy = new THREE.Group();
      riderProxy.add(SkeletonUtils.clone(riderTpl));
      if (horseH > 0.01 && riderBox.min.y < horseH * 0.25) {
        riderProxy.position.y = horseH * 0.48 - riderBox.min.y;
      } else {
        riderProxy.position.y = -horseBox.min.y;
      }

      merged = mergeLod1ObjectsToGeometry([riderProxy, horseProxy], {
        targetHeight: LOD1_CAVALRY_HEIGHT_M,
        groundToZero: true,
      });
    }

    if (!merged) return null;

    if (merged.triangleCount >= getLod1MaxTriangles(unitType)) {
      merged.geometry.dispose();
      return null;
    }

    return merged;
  }
}

// ---------------------------------------------------------------------------
// P1 环境装饰槽（独立于 OFFICIAL_MODEL_SLOTS / fort_*；禁挂工事 batch）
// ---------------------------------------------------------------------------

/** P1 环境 glb 槽：public/models/env/{slot}.glb；缺失时引擎静默跳过，不致命 */
export const ENV_P1_MODEL_SLOTS = [
  'env_ferry_shelter',
  'env_ferry_pier',
  'env_skiff',
  'env_hut_thatch_a',
  'env_hut_thatch_b',
  'env_hut_thatch_c',
  'env_fence_wattle',
  'env_lumber_stack',
  'env_stone_pile',
  'env_aframe_hoist',
  'env_yard_shed',
] as const;

export type EnvP1ModelSlot = (typeof ENV_P1_MODEL_SLOTS)[number];

export function getEnvP1SlotUrl(slot: EnvP1ModelSlot, baseUrl = '/'): string {
  const prefix = normalizeBaseUrl(baseUrl);
  return `${prefix}models/env/${slot}.glb`;
}

export const ENV_P1_GLB_PATHS = Object.fromEntries(
  ENV_P1_MODEL_SLOTS.map((slot) => [slot, getEnvP1SlotUrl(slot, '/')]),
) as Readonly<Record<EnvP1ModelSlot, string>>;

/** 从构建期发现的路径筛选真实存在的 env_*.glb（仅 models/env/ 下） */
export function resolveAvailableEnvP1Slots(
  discoveredPaths: Iterable<string>,
): EnvP1ModelSlot[] {
  const names = new Set<string>();
  for (const p of discoveredPaths) {
    const slash = p.lastIndexOf('/');
    names.add(slash >= 0 ? p.slice(slash + 1) : p);
  }
  return ENV_P1_MODEL_SLOTS.filter((slot) => names.has(`${slot}.glb`));
}
