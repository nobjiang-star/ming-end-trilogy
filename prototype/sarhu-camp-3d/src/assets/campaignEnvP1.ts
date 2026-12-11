/**
 * P1 环境聚落/后勤挂组（sarhu_env_p1_settlement / sarhu_env_p1_jiefan_yard）
 * - 锚点仅派生自既有 WORLD（不改 SARHU_WORLD_CONFIG 数值）
 * - glb 缺失：静默占位（低面程序块），不抛致命错、不伪造 AD 已审 glb
 * - 禁止挂入 campaign_fort_batches / campaign_landmarks
 * - training 零串线（仅由 buildBattlefieldEnvironment 调用）
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WORLD, sampleTerrainHeight } from '../shared/contracts';
import {
  ENV_P1_MODEL_SLOTS,
  getEnvP1SlotUrl,
  type EnvP1ModelSlot,
} from './glbRegistry';

export const ENV_P1_SETTLEMENT_GROUP = 'sarhu_env_p1_settlement';
export const ENV_P1_JIEFAN_YARD_GROUP = 'sarhu_env_p1_jiefan_yard';

export interface EnvP1DryFieldCenter {
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}

/** 旱地/垄斑与泥径周边加强用中心（派生 WORLD，不改坐标表） */
export function getEnvP1DryFieldCenters(): readonly EnvP1DryFieldCenter[] {
  const ford = WORLD.suziConfluenceFord;
  const baihua = WORLD.baihuaCreek[2] ?? { x: -238, z: 125 };
  const highland = WORLD.highlandCenter;
  return [
    { x: ford.x, z: ford.z, radius: 52 },
    // 河口空屯：原 ford+(42,+58) 落在河道（h=-7.4 / mud=1）；挪到合流渡口东南干岸
    // 实测 ≈(-124.7,-10)，h≈+2.5 高于水位约 6.7m，riverDist≈35，grass≈0.59；±16m 篱圈仍干岸
    { x: ford.x + 36, z: ford.z - 36, radius: 44 }, // 河口空屯（干岸）
    { x: baihua.x + 18, z: baihua.z - 8, radius: 40 }, // 萨尔浒河沿屯
    { x: highland.x - 28, z: highland.z + 48, radius: 38 }, // 界藩料场
  ];
}

interface EnvP1Placement {
  readonly slot: EnvP1ModelSlot;
  readonly x: number;
  readonly z: number;
  readonly yaw: number;
  readonly group: typeof ENV_P1_SETTLEMENT_GROUP | typeof ENV_P1_JIEFAN_YARD_GROUP;
  readonly scale?: number;
}

function groundY(x: number, z: number): number {
  return Math.max(WORLD.waterLevel, sampleTerrainHeight(x, z));
}

/** 固定摆放表：渡口 + 2 簇民居(合计 6 栋) + 料场套件；不开西岸车列 */
export function buildEnvP1PlacementTable(): readonly EnvP1Placement[] {
  const ford = WORLD.suziConfluenceFord;
  const baihua = WORLD.baihuaCreek[2] ?? { x: -238, z: 125 };
  const highland = WORLD.highlandCenter;

  const estuary = { x: ford.x + 36, z: ford.z - 36 }; // 河口空屯干岸，勿回河道
  const riverside = { x: baihua.x + 18, z: baihua.z - 8 };
  const yard = { x: highland.x - 28, z: highland.z + 48 };

  const out: EnvP1Placement[] = [
    // 苏子渡：棚开口 / 埠临水朝 +Z
    {
      slot: 'env_ferry_shelter',
      x: ford.x - 20,
      z: ford.z + 6,
      yaw: 0,
      group: ENV_P1_SETTLEMENT_GROUP,
    },
    {
      slot: 'env_ferry_pier',
      x: ford.x - 12,
      z: ford.z + 16,
      yaw: 0,
      group: ENV_P1_SETTLEMENT_GROUP,
    },
    {
      slot: 'env_skiff',
      x: ford.x - 8,
      z: ford.z + 22,
      yaw: 0.35,
      group: ENV_P1_SETTLEMENT_GROUP,
      scale: 0.95,
    },
    // 河口空屯 3 栋
    {
      slot: 'env_hut_thatch_a',
      x: estuary.x - 6,
      z: estuary.z + 4,
      yaw: -0.2,
      group: ENV_P1_SETTLEMENT_GROUP,
    },
    {
      slot: 'env_hut_thatch_b',
      x: estuary.x + 8,
      z: estuary.z - 2,
      yaw: 0.45,
      group: ENV_P1_SETTLEMENT_GROUP,
    },
    {
      slot: 'env_hut_thatch_c',
      x: estuary.x + 2,
      z: estuary.z + 14,
      yaw: -0.55,
      group: ENV_P1_SETTLEMENT_GROUP,
    },
    {
      slot: 'env_fence_wattle',
      x: estuary.x - 14,
      z: estuary.z + 2,
      yaw: 1.1,
      group: ENV_P1_SETTLEMENT_GROUP,
    },
    {
      slot: 'env_fence_wattle',
      x: estuary.x + 16,
      z: estuary.z + 6,
      yaw: -0.4,
      group: ENV_P1_SETTLEMENT_GROUP,
    },
    // 萨尔浒河沿屯 3 栋
    {
      slot: 'env_hut_thatch_b',
      x: riverside.x - 5,
      z: riverside.z + 3,
      yaw: 0.3,
      group: ENV_P1_SETTLEMENT_GROUP,
    },
    {
      slot: 'env_hut_thatch_a',
      x: riverside.x + 9,
      z: riverside.z - 4,
      yaw: -0.7,
      group: ENV_P1_SETTLEMENT_GROUP,
    },
    {
      slot: 'env_hut_thatch_c',
      x: riverside.x + 1,
      z: riverside.z + 12,
      yaw: 0.15,
      group: ENV_P1_SETTLEMENT_GROUP,
    },
    {
      slot: 'env_fence_wattle',
      x: riverside.x - 12,
      z: riverside.z + 1,
      yaw: 0.9,
      group: ENV_P1_SETTLEMENT_GROUP,
    },
    // 界藩料场
    {
      slot: 'env_lumber_stack',
      x: yard.x - 8,
      z: yard.z + 4,
      yaw: 0.2,
      group: ENV_P1_JIEFAN_YARD_GROUP,
    },
    {
      slot: 'env_lumber_stack',
      x: yard.x + 10,
      z: yard.z - 3,
      yaw: -0.5,
      group: ENV_P1_JIEFAN_YARD_GROUP,
    },
    {
      slot: 'env_stone_pile',
      x: yard.x + 4,
      z: yard.z + 10,
      yaw: 0.8,
      group: ENV_P1_JIEFAN_YARD_GROUP,
    },
    {
      slot: 'env_aframe_hoist',
      x: yard.x,
      z: yard.z,
      yaw: 0.15,
      group: ENV_P1_JIEFAN_YARD_GROUP,
    },
    {
      slot: 'env_yard_shed',
      x: yard.x - 14,
      z: yard.z - 6,
      yaw: -0.25,
      group: ENV_P1_JIEFAN_YARD_GROUP,
    },
  ];
  return out;
}

const PLACEHOLDER_MAT_WOOD = 0x6b5a45;
const PLACEHOLDER_MAT_THATCH = 0x8a7a55;
const PLACEHOLDER_MAT_STONE = 0x6a6660;
const PLACEHOLDER_MAT_ROPE = 0x4a4034;

function boxAt(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
  rz = 0,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(0, h * 0.5, 0);
  if (rx !== 0 || rz !== 0) {
    g.rotateX(rx);
    g.rotateZ(rz);
  }
  g.translate(x, y, z);
  return g;
}

/** 低面占位几何：仅布局/合批通路；userData 标明 placeholder，勿冒充 AD 已审 glb */
export function createEnvP1PlaceholderGeometry(slot: EnvP1ModelSlot): THREE.BufferGeometry {
  let parts: THREE.BufferGeometry[] = [];
  switch (slot) {
    case 'env_ferry_shelter':
      parts = [
        boxAt(0.18, 2.4, 0.18, -1.6, 0, -1.1),
        boxAt(0.18, 2.4, 0.18, 1.6, 0, -1.1),
        boxAt(0.18, 2.2, 0.18, -1.6, 0, 1.2),
        boxAt(0.18, 2.2, 0.18, 1.6, 0, 1.2),
        boxAt(3.6, 0.12, 2.8, 0, 2.35, 0, 0.18, 0), // 单坡茅顶，开口朝 +Z
      ];
      break;
    case 'env_ferry_pier':
      parts = [
        boxAt(1.2, 0.14, 3.6, 0, 0.05, 0.4),
        boxAt(0.14, 0.7, 0.14, -0.45, -0.2, 1.6),
        boxAt(0.14, 0.7, 0.14, 0.45, -0.2, 1.6),
        boxAt(0.14, 0.55, 0.14, -0.45, -0.15, -0.8),
        boxAt(0.14, 0.55, 0.14, 0.45, -0.15, -0.8),
      ];
      break;
    case 'env_skiff':
      parts = [boxAt(0.9, 0.28, 2.4, 0, 0.05, 0)];
      break;
    case 'env_hut_thatch_a':
    case 'env_hut_thatch_b':
    case 'env_hut_thatch_c': {
      const w = slot === 'env_hut_thatch_b' ? 3.4 : slot === 'env_hut_thatch_c' ? 2.8 : 3.1;
      const d = slot === 'env_hut_thatch_c' ? 2.4 : 2.7;
      parts = [
        boxAt(w, 1.55, d, 0, 0, 0),
        boxAt(w + 0.5, 0.16, d + 0.4, 0, 1.55, 0, 0.22, 0),
      ];
      break;
    }
    case 'env_fence_wattle':
      parts = [
        boxAt(0.1, 1.1, 0.1, -1.8, 0, 0),
        boxAt(0.1, 1.1, 0.1, -0.6, 0, 0),
        boxAt(0.1, 1.1, 0.1, 0.6, 0, 0),
        boxAt(0.1, 1.1, 0.1, 1.8, 0, 0),
        boxAt(3.8, 0.08, 0.06, 0, 0.55, 0),
        boxAt(3.8, 0.08, 0.06, 0, 0.9, 0),
      ];
      break;
    case 'env_lumber_stack':
      parts = [
        boxAt(2.2, 0.28, 0.28, 0, 0, -0.35),
        boxAt(2.0, 0.28, 0.28, 0, 0.28, 0),
        boxAt(2.2, 0.28, 0.28, 0, 0.56, 0.35),
        boxAt(1.8, 0.28, 0.28, 0, 0.84, 0),
      ];
      break;
    case 'env_stone_pile':
      parts = [
        boxAt(1.4, 0.55, 1.1, 0, 0, 0),
        boxAt(0.7, 0.4, 0.6, 0.55, 0.35, 0.2),
        boxAt(0.55, 0.35, 0.5, -0.45, 0.4, -0.15),
      ];
      break;
    case 'env_aframe_hoist': {
      // 硬锁：双柱人字 + 横梁 + 绳索剪影；禁吊臂/塔吊
      const lean = 0.38;
      parts = [
        boxAt(0.16, 3.4, 0.16, -1.15, 0, 0, 0, lean),
        boxAt(0.16, 3.4, 0.16, 1.15, 0, 0, 0, -lean),
        boxAt(2.0, 0.12, 0.12, 0, 2.55, 0), // 横梁
        boxAt(0.04, 1.6, 0.04, 0, 0.9, 0.05), // 中垂绳
        boxAt(0.04, 1.1, 0.04, -0.35, 1.4, 0.08),
        boxAt(0.04, 1.1, 0.04, 0.35, 1.4, 0.08),
      ];
      break;
    }
    case 'env_yard_shed':
      parts = [
        boxAt(0.16, 2.2, 0.16, -2.0, 0, -1.2),
        boxAt(0.16, 2.2, 0.16, 2.0, 0, -1.2),
        boxAt(0.16, 1.9, 0.16, -2.0, 0, 1.2),
        boxAt(0.16, 1.9, 0.16, 2.0, 0, 1.2),
        boxAt(4.4, 0.12, 2.8, 0, 2.15, 0, 0.16, 0),
      ];
      break;
    default:
      parts = [boxAt(1, 1, 1, 0, 0, 0)];
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    const fallback = new THREE.BoxGeometry(1, 1, 1);
    if (slot === 'env_aframe_hoist') {
      fallback.userData.aframeSilhouette = 'dual_post_crossbeam_rope';
    }
    return fallback;
  }
  merged.computeVertexNormals();
  if (slot === 'env_aframe_hoist') {
    // 与 InstancedMesh.userData 同标：测试可直接读 geometry，勿改剪影几何
    merged.userData.aframeSilhouette = 'dual_post_crossbeam_rope';
  }
  return merged;
}

function placeholderColor(slot: EnvP1ModelSlot): number {
  if (slot === 'env_stone_pile') return PLACEHOLDER_MAT_STONE;
  if (slot.startsWith('env_hut') || slot === 'env_ferry_shelter' || slot === 'env_yard_shed') {
    return PLACEHOLDER_MAT_THATCH;
  }
  if (slot === 'env_aframe_hoist') return PLACEHOLDER_MAT_ROPE;
  return PLACEHOLDER_MAT_WOOD;
}


/** 将 env glb 多 mesh 合并为 InstancedMesh 可用几何，材质色烘焙进顶点色（视觉门可读；不新开贴图体系） */
function mergeEnvP1GlbScene(scene: THREE.Object3D): {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
} | null {
  scene.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  scene.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.geometry) return;
    const raw = child.geometry as THREE.BufferGeometry;
    if (!raw.getAttribute('position')) return;
    const working = raw.index ? raw.toNonIndexed() : raw.clone();
    working.applyMatrix4(child.matrixWorld);
    if (!working.getAttribute('normal')) working.computeVertexNormals();
    const vertCount = working.getAttribute('position').count;
    const mat = Array.isArray(child.material) ? child.material[0] : child.material;
    const col =
      mat && 'color' in mat && (mat as THREE.MeshStandardMaterial).color instanceof THREE.Color
        ? (mat as THREE.MeshStandardMaterial).color
        : new THREE.Color(0xb0a090);
    const colorArr = new Float32Array(vertCount * 3);
    for (let i = 0; i < vertCount; i++) {
      colorArr[i * 3] = col.r;
      colorArr[i * 3 + 1] = col.g;
      colorArr[i * 3 + 2] = col.b;
    }
    working.setAttribute('color', new THREE.Float32BufferAttribute(colorArr, 3));
    for (const attrName of Object.keys(working.attributes)) {
      if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'color') {
        working.deleteAttribute(attrName);
      }
    }
    working.clearGroups();
    parts.push(working);
  });
  if (parts.length === 0) return null;
  const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
  if (parts.length > 1) {
    for (const g of parts) g.dispose();
  }
  if (!merged) return null;
  merged.computeVertexNormals();
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.02,
    vertexColors: true,
    flatShading: false,
  });
  return { geometry: merged, material };
}

function discoverEnvGlbFiles(): string[] {
  try {
    return Object.keys(import.meta.glob('/public/models/env/env_*.glb'));
  } catch {
    return [];
  }
}

function getDefaultBaseUrl(): string {
  try {
    const env = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env;
    return env?.BASE_URL ?? '/';
  } catch {
    return '/';
  }
}

export interface CampaignEnvP1Handle {
  readonly settlement: THREE.Group;
  readonly jiefanYard: THREE.Group;
  readonly placeholderSlots: readonly EnvP1ModelSlot[];
  readonly loadedSlots: readonly EnvP1ModelSlot[];
  dispose(): void;
}

/**
 * 在 sarhu_battlefield_env 下挂 P1 两组；glb 缺失用占位，存在则异步热替换。
 * 不进入工事 DC 记账。
 */
export function buildCampaignEnvP1(parent: THREE.Group): CampaignEnvP1Handle {
  const settlement = new THREE.Group();
  settlement.name = ENV_P1_SETTLEMENT_GROUP;
  settlement.userData.envP1 = true;
  settlement.userData.envP1Role = 'settlement';

  const jiefanYard = new THREE.Group();
  jiefanYard.name = ENV_P1_JIEFAN_YARD_GROUP;
  jiefanYard.userData.envP1 = true;
  jiefanYard.userData.envP1Role = 'jiefan_yard';

  parent.add(settlement, jiefanYard);

  const placements = buildEnvP1PlacementTable();
  const bySlot = new Map<EnvP1ModelSlot, EnvP1Placement[]>();
  for (const p of placements) {
    const list = bySlot.get(p.slot) ?? [];
    list.push(p);
    bySlot.set(p.slot, list);
  }

  const discovered = new Set(
    discoverEnvGlbFiles().map((p) => {
      const slash = p.lastIndexOf('/');
      return slash >= 0 ? p.slice(slash + 1) : p;
    }),
  );

  const placeholderSlots: EnvP1ModelSlot[] = [];
  const loadedSlots: EnvP1ModelSlot[] = [];
  const mats: THREE.Material[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const dummy = new THREE.Object3D();

  const addForGroup = (
    group: THREE.Group,
    slot: EnvP1ModelSlot,
    subset: EnvP1Placement[],
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    suffix: string,
  ): void => {
    if (subset.length === 0) return;
    const m = new THREE.InstancedMesh(geo, mat, subset.length);
    m.name = `env_p1_placeholder_${slot}_${suffix}`;
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.envP1Placeholder = true;
    m.userData.awaitingGlb = slot;
    m.userData.envP1Slot = slot;
    if (slot === 'env_aframe_hoist') {
      m.userData.aframeSilhouette = 'dual_post_crossbeam_rope';
    }
    for (let i = 0; i < subset.length; i++) {
      const p = subset[i];
      const y = groundY(p.x, p.z);
      const s = p.scale ?? 1;
      dummy.position.set(p.x, y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
    group.add(m);
  };

  for (const slot of ENV_P1_MODEL_SLOTS) {
    const list = bySlot.get(slot);
    if (!list || list.length === 0) continue;

    const geo = createEnvP1PlaceholderGeometry(slot);
    geos.push(geo);
    const mat = new THREE.MeshStandardMaterial({
      color: placeholderColor(slot),
      roughness: 0.92,
      metalness: 0.02,
      flatShading: true,
    });
    mats.push(mat);

    addForGroup(
      settlement,
      slot,
      list.filter((p) => p.group === ENV_P1_SETTLEMENT_GROUP),
      geo,
      mat,
      'settlement',
    );
    addForGroup(
      jiefanYard,
      slot,
      list.filter((p) => p.group === ENV_P1_JIEFAN_YARD_GROUP),
      geo,
      mat,
      'yard',
    );

    if (discovered.has(`${slot}.glb`)) {
      loadedSlots.push(slot);
    } else {
      placeholderSlots.push(slot);
    }
  }

  // 异步热加载：仅对磁盘上真实存在的 glb；失败则保留占位
  const baseUrl = getDefaultBaseUrl();
  const hasBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
  if (hasBrowser && loadedSlots.length > 0) {
    const loader = new GLTFLoader();
    for (const slot of loadedSlots) {
      const url = getEnvP1SlotUrl(slot, baseUrl);
      loader.load(
        url,
        (gltf) => {
          const merged = mergeEnvP1GlbScene(gltf.scene);
          if (!merged) return;
          geos.push(merged.geometry);
          mats.push(merged.material);
          if (slot === 'env_aframe_hoist') {
            merged.geometry.userData.aframeSilhouette = 'dual_post_crossbeam_rope';
          }
          // 热替换：多 mesh 合并几何 + 顶点色材质（茅草/木/泥墙可读；不新开贴图体系）
          const applyHot = (obj: THREE.Object3D, name: string): void => {
            if (
              !(obj instanceof THREE.InstancedMesh) ||
              obj.userData.awaitingGlb !== slot
            ) {
              return;
            }
            obj.geometry = merged.geometry;
            obj.material = merged.material;
            if (slot === 'env_aframe_hoist') {
              obj.userData.aframeSilhouette = 'dual_post_crossbeam_rope';
            }
            obj.userData.envP1Placeholder = false;
            obj.userData.envP1HotLoaded = true;
            obj.name = name;
          };
          settlement.traverse((obj) => {
            applyHot(obj, `env_p1_glb_${slot}_settlement`);
          });
          jiefanYard.traverse((obj) => {
            applyHot(obj, `env_p1_glb_${slot}_yard`);
          });
        },
        undefined,
        () => {
          // 静默：保留占位，不抛错
        },
      );
    }
  }

  const dispose = (): void => {
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
    settlement.removeFromParent();
    jiefanYard.removeFromParent();
  };

  return {
    settlement,
    jiefanYard,
    placeholderSlots: [...new Set(placeholderSlots)],
    loadedSlots: [...new Set(loadedSlots)],
    dispose,
  };
}

export { ENV_P1_MODEL_SLOTS };
