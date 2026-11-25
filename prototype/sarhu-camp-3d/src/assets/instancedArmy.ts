/**
 * 模块：instancedArmy（第 2 阶段：分部件 PBR 着色器、双装备变体、个体随机化与 Morph 连续动画大军团渲染器）
 * 职责：
 *  1. 7 兵种 × 2 装备变体 × 4 动作桶 = 56 个硬件实例化批次，仅 1 个共享 PBR 材质 + onBeforeCompile；
 *  2. 保留真实平滑法线（禁止对非索引网格重算面法线），按顶点烘焙 aRoughMetal（粗糙度/金属度）与 aPartMask（队色/马皮/微晃权重）；
 *  3. 基于实例属性 aInstParams 实现：仅队色衣甲色相/明度微变、战马 4 种毛色、模型空间织物/锻铁微纹理与脚踝雪泥风化；
 *  4. 步行/骑乘 8 帧、近战 4 帧、骑兵冲锋 4 帧与远程瞄/射/装 3 姿态 Morph Targets 连续插值；
 *  5. 站位/朝向/体态个体抖动贴地，以及 0.48–0.62s 平滑死亡倒地贴坡过渡。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  ANIM_STATE_TO_INDEX,
  SOLDIER_FLOAT_STRIDE,
  UNIT_TYPE_TO_INDEX,
  decodeAlive,
  decodeAnimIndex,
  decodeFaction,
  decodeHitFlash,
  decodeUnitTypeIndex,
  decodeUpperYawRad,
  decodeWeaponState,
  type SoldierRenderBuffer,
} from '../engine/renderBuffer';
import {
  isCavalryUnit,
  sampleTerrainHeight,
  sampleTerrainNormalInto,
  type SoldierAnimState,
  type SoldierSnapshot,
  type UnitType,
} from '../shared/contracts';
import type { AssetTextureSet } from './textures';
import {
  MELEE_CYCLE_SEC,
  MELEE_TIME_STOPS,
  createSoldierRig,
  updateSoldierRig,
  type ArmyPbrTag,
  type SoldierRig,
} from './unitModels';

const UNIT_TYPES: readonly UnitType[] = [
  'ming_spearman',
  'ming_shield_guard',
  'ming_matchlock',
  'ming_cavalry',
  'laterjin_archer',
  'laterjin_heavy_melee',
  'laterjin_cavalry',
];

const VARIANT_COUNT = 2;
const ACTION_BUCKETS = 6; // 0..5 按兵种角色化动作桶（84 批次）
const BUCKET_COUNT = UNIT_TYPES.length * VARIANT_COUNT * ACTION_BUCKETS; // 84
const INITIAL_BUCKET_CAPACITY = 512;
const INITIAL_SHADOW_CAPACITY = 1024;

const texAvgColorCache = new Map<string, THREE.Color>();

/** 从 CanvasTexture 采样真实反照率均色 */
function getTextureAverageColor(tex: THREE.Texture | null | undefined): THREE.Color {
  if (!tex) return new THREE.Color(1, 1, 1);
  const cached = texAvgColorCache.get(tex.uuid);
  if (cached) return cached;

  const fallback = new THREE.Color(1, 1, 1);
  const img = tex.image as HTMLCanvasElement | HTMLImageElement | undefined;
  if (!img || typeof document === 'undefined') {
    texAvgColorCache.set(tex.uuid, fallback);
    return fallback;
  }

  try {
    const sampleSize = 16;
    const canvas = document.createElement('canvas');
    canvas.width = sampleSize;
    canvas.height = sampleSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      texAvgColorCache.set(tex.uuid, fallback);
      return fallback;
    }
    ctx.drawImage(img as CanvasImageSource, 0, 0, sampleSize, sampleSize);
    const data = ctx.getImageData(0, 0, sampleSize, sampleSize).data;
    let r = 0;
    let g = 0;
    let b = 0;
    const n = sampleSize * sampleSize;
    for (let i = 0; i < data.length; i += 4) {
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
    }
    const avg = new THREE.Color();
    avg.setRGB(r / (255 * n), g / (255 * n), b / (255 * n), THREE.SRGBColorSpace);
    texAvgColorCache.set(tex.uuid, avg);
    return avg;
  } catch {
    texAvgColorCache.set(tex.uuid, fallback);
    return fallback;
  }
}

/** 程序化脚底柔和接地接触影贴图 */
function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, 'rgba(18, 22, 28, 0.56)');
    grad.addColorStop(0.5, 'rgba(18, 22, 28, 0.36)');
    grad.addColorStop(0.82, 'rgba(18, 22, 28, 0.10)');
    grad.addColorStop(1.0, 'rgba(18, 22, 28, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** 程序化 256×256 可平铺微细节数据贴图：R=织物经纬纹，G=锻铁锤纹，B=低频风尘泥渍 */
function createArmyDetailTexture(): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const twoPi = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const warp = Math.sin(u * twoPi * 36 + Math.sin(v * twoPi * 12) * 0.45);
      const weft = Math.sin(v * twoPi * 36 + Math.cos(u * twoPi * 12) * 0.45);
      const clothMicro = Math.sin((u * 19 + v * 23) * twoPi) * 0.25;
      const weave = 0.5 + 0.22 * warp * weft + 0.14 * (warp + weft) * 0.5 + clothMicro * 0.12;

      const h1 = Math.sin(u * twoPi * 7 + Math.cos(v * twoPi * 5) * 1.4);
      const h2 = Math.cos(v * twoPi * 9 - Math.sin(u * twoPi * 6) * 1.2);
      const scratch = Math.sin((u * 29 - v * 17) * twoPi) * 0.18;
      const forged = 0.5 + 0.24 * (h1 * 0.55 + h2 * 0.45) + scratch;

      const dust1 = Math.sin(u * twoPi * 3 + 0.7) * Math.cos(v * twoPi * 3 - 0.4);
      const dust2 = Math.sin((u * 5 + v * 4) * twoPi) * 0.5;
      const dust = 0.5 + 0.34 * dust1 + 0.22 * dust2;

      data[idx] = Math.max(0, Math.min(255, Math.round(weave * 255)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(forged * 255)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(dust * 255)));
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function isRangedUnit(unitType: UnitType): boolean {
  return (
    unitType === 'ming_matchlock' ||
    unitType === 'laterjin_archer' ||
    unitType === 'laterjin_cavalry'
  );
}

function bucketIndex(uIdx: number, variant: number, actionIdx: number): number {
  return (uIdx * VARIANT_COUNT + variant) * ACTION_BUCKETS + actionIdx;
}

function buildSnapshotForAnim(
  unitType: UnitType,
  anim: SoldierAnimState,
  animTime: number,
  speedRatio = 0,
  inMelee = false,
  weaponState: 0 | 1 = 0,
): SoldierSnapshot {
  return {
    id: 'bake',
    squadId: 'bake',
    faction: unitType.startsWith('ming_') ? 'ming' : 'laterjin',
    unitType,
    x: 0,
    y: 0,
    z: 0,
    facing: 0,
    alive: true,
    hpRatio: 1,
    anim,
    animTime,
    inMelee,
    slope: 0,
    inForest: false,
    inFord: false,
    speedRatio,
    hitRecoil: 0,
    weaponState,
  };
}

/** 连续多次调用以使骨骼阻尼插值收敛到该快照的准确目标姿态 */
function settleRigPose(rig: SoldierRig, snap: SoldierSnapshot): void {
  for (let i = 0; i < 6; i++) {
    updateSoldierRig(rig, snap, 0.1);
  }
}

/**
 * 烘焙当前骨骼姿态为合并几何，严格保留原始平滑法线，并写入：
 *  - color（贴图均色 + 高度 AO + 顶底微腔体）
 *  - aRoughMetal（粗糙度、金属度）
 *  - aPartMask（队色掩码、战马毛皮掩码、微晃权重）
 */
function bakeRigToMergedGeometry(
  root: THREE.Object3D,
  maxHeight: number,
): THREE.BufferGeometry {
  root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  const meshColor = new THREE.Color();
  const posVec = new THREE.Vector3();
  const normVec = new THREE.Vector3();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
    let upperBodyZone = 0;
    let p: THREE.Object3D | null = obj.parent;
    while (p) {
      if (!p.visible) return;
      if (upperBodyZone === 0 && typeof p.userData?.upperBodyZone === 'number') {
        upperBodyZone = p.userData.upperBodyZone as number;
      }
      p = p.parent;
    }

    const srcGeo = obj.geometry;
    if (!srcGeo || !srcGeo.attributes.position) return;

    const rawMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!rawMat) return;
    const stdMat = rawMat as THREE.MeshStandardMaterial;
    const pbrTag = stdMat.userData?.armyPbr as ArmyPbrTag | undefined;
    const rough = pbrTag ? pbrTag.roughness : (stdMat.roughness ?? 0.85);
    const metal = pbrTag ? pbrTag.metalness : (stdMat.metalness ?? 0.05);
    const teamMask = pbrTag ? pbrTag.teamMask : 0;
    const horseMask = pbrTag ? pbrTag.horseMask : 0;

    meshColor.setRGB(1, 1, 1);
    if (stdMat.color) meshColor.copy(stdMat.color);
    if (stdMat.map) {
      meshColor.multiply(getTextureAverageColor(stdMat.map));
    }

    // 保留平滑顶点法线：仅在原几何缺失法线时才在展开非索引之前计算
    let workingSrc = srcGeo;
    let clonedForNormal = false;
    if (!srcGeo.attributes.normal) {
      workingSrc = srcGeo.clone();
      workingSrc.computeVertexNormals();
      clonedForNormal = true;
    }
    const nonIdx = workingSrc.index ? workingSrc.toNonIndexed() : workingSrc.clone();
    if (clonedForNormal) workingSrc.dispose();

    nonIdx.applyMatrix4(obj.matrixWorld);

    const attrNames = Object.keys(nonIdx.attributes);
    for (const name of attrNames) {
      if (name !== 'position' && name !== 'normal') {
        nonIdx.deleteAttribute(name);
      }
    }

    const isThinSheet = srcGeo.userData?.isThinSheet === true;
    let workingGeo = nonIdx;
    if (isThinSheet) {
      const pSrc = nonIdx.attributes.position as THREE.BufferAttribute;
      const nSrc = nonIdx.attributes.normal as THREE.BufferAttribute;
      const origCount = pSrc.count;
      const dblPos = new Float32Array(origCount * 2 * 3);
      const dblNorm = new Float32Array(origCount * 2 * 3);
      const pArr = pSrc.array as Float32Array;
      const nArr = nSrc.array as Float32Array;
      dblPos.set(pArr, 0);
      dblNorm.set(nArr, 0);
      for (let tri = 0; tri < origCount; tri += 3) {
        const i0 = tri * 3;
        const i1 = (tri + 1) * 3;
        const i2 = (tri + 2) * 3;
        const outBase = (origCount + tri) * 3;
        dblPos[outBase] = pArr[i0];
        dblPos[outBase + 1] = pArr[i0 + 1];
        dblPos[outBase + 2] = pArr[i0 + 2];
        dblPos[outBase + 3] = pArr[i2];
        dblPos[outBase + 4] = pArr[i2 + 1];
        dblPos[outBase + 5] = pArr[i2 + 2];
        dblPos[outBase + 6] = pArr[i1];
        dblPos[outBase + 7] = pArr[i1 + 1];
        dblPos[outBase + 8] = pArr[i1 + 2];

        dblNorm[outBase] = -nArr[i0];
        dblNorm[outBase + 1] = -nArr[i0 + 1];
        dblNorm[outBase + 2] = -nArr[i0 + 2];
        dblNorm[outBase + 3] = -nArr[i2];
        dblNorm[outBase + 4] = -nArr[i2 + 1];
        dblNorm[outBase + 5] = -nArr[i2 + 2];
        dblNorm[outBase + 6] = -nArr[i1];
        dblNorm[outBase + 7] = -nArr[i1 + 1];
        dblNorm[outBase + 8] = -nArr[i1 + 2];
      }
      workingGeo = new THREE.BufferGeometry();
      workingGeo.setAttribute('position', new THREE.BufferAttribute(dblPos, 3));
      workingGeo.setAttribute('normal', new THREE.BufferAttribute(dblNorm, 3));
      nonIdx.dispose();
    }

    const posAttr = workingGeo.attributes.position as THREE.BufferAttribute;
    const normAttr = workingGeo.attributes.normal as THREE.BufferAttribute;
    const count = posAttr.count;
    const colors = new Float32Array(count * 3);
    const roughMetal = new Float32Array(count * 2);
    const partMask = new Float32Array(count * 4);
    const swaySpan = Math.max(0.4, maxHeight - 0.35);

    for (let v = 0; v < count; v++) {
      posVec.fromBufferAttribute(posAttr, v);
      normVec.fromBufferAttribute(normAttr, v).normalize();
      normAttr.setXYZ(v, normVec.x, normVec.y, normVec.z);

      const heightAo = 0.74 + 0.26 * Math.max(0, Math.min(1, posVec.y / maxHeight));
      const skyMicroAo = 0.88 + 0.12 * Math.max(0, Math.min(1, normVec.y * 0.5 + 0.5));
      const ao = heightAo * skyMicroAo;
      colors[v * 3] = meshColor.r * ao;
      colors[v * 3 + 1] = meshColor.g * ao;
      colors[v * 3 + 2] = meshColor.b * ao;

      roughMetal[v * 2] = rough;
      roughMetal[v * 2 + 1] = metal;

      const swayW = Math.max(0, Math.min(1, (posVec.y - 0.35) / swaySpan));
      partMask[v * 4] = teamMask;
      partMask[v * 4 + 1] = horseMask;
      partMask[v * 4 + 2] = swayW;
      partMask[v * 4 + 3] = horseMask > 0.5 ? 0 : upperBodyZone;
    }

    workingGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    workingGeo.setAttribute('aRoughMetal', new THREE.BufferAttribute(roughMetal, 2));
    workingGeo.setAttribute('aPartMask', new THREE.BufferAttribute(partMask, 4));
    parts.push(workingGeo);
  });

  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) {
    throw new Error('Failed to merge baked soldier pose geometry.');
  }
  merged.computeBoundingSphere();
  return merged;
}

function buildMultiFrameBucketGeometry(
  rig: SoldierRig,
  maxHeight: number,
  frames: readonly SoldierSnapshot[],
): THREE.BufferGeometry {
  settleRigPose(rig, frames[0]);
  const baseGeo = bakeRigToMergedGeometry(rig.root, maxHeight);
  if (frames.length <= 1) return baseGeo;

  const baseCount = baseGeo.attributes.position.count;
  const morphPos: THREE.BufferAttribute[] = [];

  for (let f = 1; f < frames.length; f++) {
    settleRigPose(rig, frames[f]);
    const frameGeo = bakeRigToMergedGeometry(rig.root, maxHeight);
    if (frameGeo.attributes.position.count !== baseCount) {
      console.warn(
        `[InstancedArmy] Morph frame ${f} vertex count mismatch (${frameGeo.attributes.position.count} !== ${baseCount}), skipping remaining morph targets.`,
      );
      frameGeo.dispose();
      break;
    }
    const posCopy = new Float32Array((frameGeo.attributes.position as THREE.BufferAttribute).array);
    morphPos.push(new THREE.BufferAttribute(posCopy, 3));
    frameGeo.dispose();
  }

  if (morphPos.length > 0) {
    baseGeo.morphAttributes.position = morphPos;
    baseGeo.morphTargetsRelative = false;
  }
  baseGeo.computeBoundingSphere();
  return baseGeo;
}

function buildActionBucketFrames(unitType: UnitType, actionIdx: number): SoldierSnapshot[] {
  const isCav = isCavalryUnit(unitType);
  const ranged = isRangedUnit(unitType);

  // 后金八旗弓骑兵专属 6 桶（奔马驰射拉弓 / 奔马驰射撒放 / 拔刀冲锋 / 伏鞍斜劈）
  if (unitType === 'laterjin_cavalry') {
    const gallopPeriod = (Math.PI * 2) / 10.5;
    switch (actionIdx) {
      case 0:
        return [buildSnapshotForAnim(unitType, 'idle', 0.2, 0, false, 0)];
      case 1: {
        const frames: SoldierSnapshot[] = [];
        for (let k = 0; k < 4; k++) {
          frames.push(buildSnapshotForAnim(unitType, 'aim', (k / 4) * gallopPeriod, 1.15, false, 0));
        }
        return frames;
      }
      case 2: {
        return [
          buildSnapshotForAnim(unitType, 'fire', 0.04, 1.15, false, 0),
          buildSnapshotForAnim(unitType, 'fire', 0.25 * gallopPeriod, 1.15, false, 0),
          buildSnapshotForAnim(unitType, 'reload', 0.5 * gallopPeriod, 1.15, false, 0),
          buildSnapshotForAnim(unitType, 'reload', 0.75 * gallopPeriod, 1.15, false, 0),
        ];
      }
      case 3: {
        const frames: SoldierSnapshot[] = [];
        for (let k = 0; k < 4; k++) {
          frames.push(buildSnapshotForAnim(unitType, 'charge', (k / 4) * gallopPeriod, 1.45, false, 1));
        }
        return frames;
      }
      case 4:
        return MELEE_TIME_STOPS.map((stop) =>
          buildSnapshotForAnim(unitType, 'melee', stop * MELEE_CYCLE_SEC, 0.85, true, 1),
        );
      default: {
        const frames: SoldierSnapshot[] = [];
        for (let k = 0; k < 4; k++) {
          frames.push(buildSnapshotForAnim(unitType, 'rout', (k / 4) * gallopPeriod, 1.35, false, 0));
        }
        return frames;
      }
    }
  }

  // 明军辽东骑兵 6 桶
  if (unitType === 'ming_cavalry') {
    const trotPeriod = (Math.PI * 2) / 7.2;
    const gallopPeriod = (Math.PI * 2) / 10.5;
    switch (actionIdx) {
      case 0:
        return [buildSnapshotForAnim(unitType, 'idle', 0.2, 0, false)];
      case 1:
        return [0, 1, 2, 3].map((k) =>
          buildSnapshotForAnim(unitType, 'march', (k / 4) * trotPeriod, 1.0, false),
        );
      case 2:
        return MELEE_TIME_STOPS.map((stop) =>
          buildSnapshotForAnim(unitType, 'melee', stop * MELEE_CYCLE_SEC, 0.75, true),
        );
      case 3:
        return [0, 1, 2, 3].map((k) =>
          buildSnapshotForAnim(unitType, 'charge', (k / 4) * gallopPeriod, 1.35, false),
        );
      case 4:
        return [
          buildSnapshotForAnim(unitType, 'hit_stagger', 0.1, 0, false),
          buildSnapshotForAnim(unitType, 'idle', 0.2, 0, false),
        ];
      default:
        return [0, 1, 2, 3].map((k) =>
          buildSnapshotForAnim(unitType, 'rout', (k / 4) * gallopPeriod, 1.3, false),
        );
    }
  }

  // 步兵（远程 / 近战）通用 6 桶
  const walkPeriod = (Math.PI * 2) / 6.6;
  const runPeriod = (Math.PI * 2) / 11.2;
  switch (actionIdx) {
    case 0:
      return [buildSnapshotForAnim(unitType, 'idle', 0.2, 0, false)];
    case 1:
      return [0, 1, 2, 3].map((k) =>
        buildSnapshotForAnim(unitType, 'march', (k / 4) * walkPeriod, 1.0, false),
      );
    case 2: {
      const ws: 0 | 1 = unitType === 'laterjin_archer' ? 1 : 0;
      return MELEE_TIME_STOPS.map((stop) =>
        buildSnapshotForAnim(unitType, 'melee', stop * MELEE_CYCLE_SEC, 0, true, ws),
      );
    }
    case 3:
      if (ranged) {
        return [
          buildSnapshotForAnim(unitType, 'aim', 0.2, 0, false, 0),
          buildSnapshotForAnim(unitType, 'fire', 0.05, 0, false, 0),
          buildSnapshotForAnim(unitType, 'reload', 0.35, 0, false, 0),
        ];
      }
      return [
        buildSnapshotForAnim(unitType, 'brace', 0.2, 0, false),
        buildSnapshotForAnim(unitType, 'hit_stagger', 0.1, 0, false),
      ];
    case 4:
      if (ranged) {
        return [
          buildSnapshotForAnim(unitType, 'hit_stagger', 0.1, 0, false, 0),
          buildSnapshotForAnim(unitType, 'draw_saber', 0.15, 0, false, 0),
        ];
      }
      return [0, 1, 2, 3].map((k) =>
        buildSnapshotForAnim(unitType, 'charge', (k / 4) * runPeriod, 1.2, false),
      );
    default:
      return [0, 1, 2, 3].map((k) =>
        buildSnapshotForAnim(unitType, 'rout', (k / 4) * runPeriod, isCav ? 1.3 : 1.25, false),
      );
  }
}

/**
 * 7 兵种 × 2 变体 × 6 动作桶 = 84 批次分材质硬件实例化大军团渲染器
 */
export class InstancedArmyRenderer {
  public readonly group = new THREE.Group();
  private readonly detailTexture: THREE.DataTexture;
  private readonly sharedMaterial: THREE.MeshStandardMaterial;
  private readonly shaderUniforms = {
    uTime: { value: 0 },
    uDetailMap: { value: null as THREE.Texture | null },
  };

  private readonly buckets: THREE.InstancedMesh[] = new Array(BUCKET_COUNT);
  private readonly bucketInstAttrs: THREE.InstancedBufferAttribute[] = new Array(BUCKET_COUNT);
  private readonly bucketInstAttrs2: THREE.InstancedBufferAttribute[] = new Array(BUCKET_COUNT);
  private readonly bucketMorphCounts = new Int32Array(BUCKET_COUNT);
  private readonly bucketCounts = new Int32Array(BUCKET_COUNT);
  private readonly bucketCapacities = new Int32Array(BUCKET_COUNT).fill(INITIAL_BUCKET_CAPACITY);
  private readonly morphInfluencePool: number[][] = Array.from({ length: 8 }, (_, len) =>
    new Array<number>(len).fill(0),
  );
  private castShadowEnabled = false;
  private readonly initColor = new THREE.Color(1, 1, 1);
  private readonly initMat = new THREE.Matrix4();

  // 脚底接地接触影 InstancedMesh（1 DrawCall，替代全军实时阴影贴图）
  private readonly shadowTexture: THREE.CanvasTexture;
  private readonly shadowMaterial: THREE.MeshBasicMaterial;
  private readonly shadowGeo: THREE.PlaneGeometry;
  private shadowMesh: THREE.InstancedMesh;
  private shadowCapacity = INITIAL_SHADOW_CAPACITY;

  // 视锥剔除缓存
  private readonly frustum = new THREE.Frustum();
  private readonly projScreenMatrix = new THREE.Matrix4();
  private readonly cullSphere = new THREE.Sphere(new THREE.Vector3(), 14.0);

  // 零 GC 平滑死亡倒地状态跟踪（按稳定整数索引追踪由活转死的 0.48-0.62s 倒地进度）
  private seenAlive = new Uint8Array(2800);
  private deathTimers = new Float32Array(2800).fill(-1);
  private readonly tmpTerrainNormal = { x: 0, y: 1, z: 0 };

  // 零堆分配复用的数学临时对象
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpAlignQuat = new THREE.Quaternion();
  private readonly tmpYawQuat = new THREE.Quaternion();
  private readonly tmpNormal = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpScale = new THREE.Vector3(1, 1, 1);
  private readonly tmpColor = new THREE.Color();
  private readonly morphDummy = { morphTargetInfluences: [] as number[] };

  constructor(textures: AssetTextureSet) {
    this.group.name = 'instanced_army_layer';
    this.detailTexture = createArmyDetailTexture();
    this.shaderUniforms.uDetailMap.value = this.detailTexture;

    this.sharedMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1.0,
      metalness: 1.0,
      side: THREE.FrontSide,
    });

    this.shadowTexture = createContactShadowTexture();
    this.shadowGeo = new THREE.PlaneGeometry(1, 1);
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.shadowMaterial = new THREE.MeshBasicMaterial({
      map: this.shadowTexture,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.shadowMesh = new THREE.InstancedMesh(
      this.shadowGeo,
      this.shadowMaterial,
      INITIAL_SHADOW_CAPACITY,
    );
    this.shadowMesh.name = 'army_contact_shadows';
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.renderOrder = 1;
    this.shadowMesh.userData.excludeFromAO = true;
    this.shadowMesh.setMatrixAt(0, this.initMat);
    this.shadowMesh.count = 0;
    this.group.add(this.shadowMesh);
    this.sharedMaterial.customProgramCacheKey = () => 'sarhu_army_pbr_v3';
    this.sharedMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.shaderUniforms.uTime;
      shader.uniforms.uDetailMap = this.shaderUniforms.uDetailMap;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <color_pars_vertex>',
          `#include <color_pars_vertex>
attribute vec2 aRoughMetal;
attribute vec4 aPartMask;
attribute vec4 aInstParams;
attribute vec3 aInstParams2;
uniform float uTime;
varying vec3 vLocalPos;
varying vec2 vRoughMetal;
varying vec4 vPartMask;
varying vec4 vInstParams;
varying vec3 vInstParams2;`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          `#include <beginnormal_vertex>
if (aInstParams2.y >= -0.5 && aPartMask.w > 0.5 && aPartMask.w < 2.5 && abs(aInstParams2.x) > 0.01) {
  float cN = cos(aInstParams2.x);
  float sN = sin(aInstParams2.x);
  float nx = objectNormal.x * cN + objectNormal.z * sN;
  float nz = -objectNormal.x * sN + objectNormal.z * cN;
  objectNormal.x = nx;
  objectNormal.z = nz;
}`,
        )
        .replace(
          '#include <morphtarget_vertex>',
          `#include <morphtarget_vertex>
vLocalPos = transformed;
vRoughMetal = aRoughMetal;
vPartMask = aPartMask;
vInstParams = aInstParams;
vInstParams2 = aInstParams2;
if (aInstParams2.y >= -0.5 && aPartMask.w > 0.5 && aPartMask.w < 2.5 && abs(aInstParams2.x) > 0.01) {
  float cY = cos(aInstParams2.x);
  float sY = sin(aInstParams2.x);
  vec3 pivot = aPartMask.w > 1.5 ? vec3(0.0, 1.52, -0.02) : vec3(0.0, 0.94, 0.0);
  vec3 rel = transformed - pivot;
  transformed.x = pivot.x + rel.x * cY + rel.z * sY;
  transformed.z = pivot.z - rel.x * sY + rel.z * cY;
}
if (aInstParams2.y < -0.5 && aPartMask.w > 1.5) {
  float throwAmt = abs(aInstParams2.x);
  transformed.y += throwAmt * 0.62;
  transformed.z -= throwAmt * 0.36;
  transformed.x -= aInstParams2.x * 0.08;
}
if (aInstParams2.y > 0.05) {
  transformed.y *= 1.0 - min(0.06, aInstParams2.y * 0.045);
}
if (aInstParams.w > 0.001) {
  float breathPhase = aInstParams.w * 6.2831853 + uTime * 2.1;
  float sway = sin(breathPhase) * aPartMask.z;
  transformed.x += sway * 0.013;
  transformed.z += cos(breathPhase * 0.77) * aPartMask.z * 0.009;
  transformed.y += sin(breathPhase * 1.3) * aPartMask.z * 0.005;
}`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <color_pars_fragment>',
          `#include <color_pars_fragment>
uniform sampler2D uDetailMap;
varying vec3 vLocalPos;
varying vec2 vRoughMetal;
varying vec4 vPartMask;
varying vec4 vInstParams;
varying vec3 vInstParams2;

vec3 sarhuHueRotate(vec3 col, float angle) {
  const vec3 k = vec3(0.57735027);
  float cosA = cos(angle);
  return col * cosA + cross(k, col) * sin(angle) + k * dot(k, col) * (1.0 - cosA);
}`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
if (vPartMask.x > 0.05) {
  vec3 varied = sarhuHueRotate(diffuseColor.rgb, vInstParams.x * vPartMask.x);
  varied *= mix(1.0, vInstParams.y, vPartMask.x);
  diffuseColor.rgb = max(varied, vec3(0.0));
}
if (vPartMask.y > 0.05) {
  int hv = int(floor(vInstParams.z + 0.5));
  vec3 horseTint = vec3(0.76, 0.58, 0.44);
  if (hv == 1) horseTint = vec3(0.38, 0.32, 0.28);
  else if (hv == 2) horseTint = vec3(0.96, 0.66, 0.43);
  else if (hv >= 3) horseTint = vec3(0.92, 0.90, 0.88);
  float horseShade = 0.92 + fract(vInstParams.w * 7.13) * 0.14;
  vec3 baseHorse = hv >= 3 ? vec3(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)) * 1.18) : diffuseColor.rgb;
  diffuseColor.rgb = mix(diffuseColor.rgb, baseHorse * horseTint * horseShade, vPartMask.y);
}
vec2 uvXY = vLocalPos.xy * 3.8;
vec2 uvZY = vLocalPos.zy * 3.8;
vec3 dTex = mix(texture2D(uDetailMap, uvXY).rgb, texture2D(uDetailMap, uvZY).rgb, 0.5);
float weaveDelta = (dTex.r - 0.5) * 0.16;
float metalDelta = (dTex.g - 0.5) * 0.18;
float isMetal = smoothstep(0.25, 0.65, vRoughMetal.y);
diffuseColor.rgb *= (1.0 + mix(weaveDelta, metalDelta, isMetal));
float mudMask = (1.0 - smoothstep(0.08, 0.54, vLocalPos.y)) * (0.35 + dTex.b * 0.65);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.18, 0.15), mudMask * 0.28);`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
float roughMod = (dTex.r - 0.5) * 0.08 * (1.0 - isMetal) + (dTex.g - 0.5) * 0.10 * isMetal;
roughnessFactor = clamp(vRoughMetal.x + roughMod, 0.18, 0.98);`,
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `#include <metalnessmap_fragment>
metalnessFactor = clamp(vRoughMetal.y, 0.0, 0.96);`,
        )
        .replace(
          '#include <opaque_fragment>',
          `float fresnel = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.2);
vec3 rimTint = mix(vec3(0.76, 0.72, 0.66), vec3(0.84, 0.78, 0.60), step(0.5, vInstParams2.z));
float rimStrength = mix(0.18, 0.22, step(0.5, vInstParams2.z));
outgoingLight += rimTint * fresnel * rimStrength * (0.55 + 0.45 * vRoughMetal.y);
if (vInstParams2.y > 0.05) {
  outgoingLight += vec3(0.24, 0.21, 0.18) * clamp(vInstParams2.y, 0.0, 1.0);
}
#include <opaque_fragment>`,
        );
    };

    for (let u = 0; u < UNIT_TYPES.length; u++) {
      const unitType = UNIT_TYPES[u];
      const maxH = isCavalryUnit(unitType) ? 2.4 : 1.75;

      for (let v = 0; v < VARIANT_COUNT; v++) {
        const rig = createSoldierRig(unitType, v, textures, 'army');

        for (let a = 0; a < ACTION_BUCKETS; a++) {
          const bIdx = bucketIndex(u, v, a);
          const frames = buildActionBucketFrames(unitType, a);
          const geo = buildMultiFrameBucketGeometry(rig, maxH, frames);
          const morphCount = geo.morphAttributes.position?.length ?? 0;

          const instParams = new THREE.InstancedBufferAttribute(
            new Float32Array(INITIAL_BUCKET_CAPACITY * 4),
            4,
          );
          instParams.setUsage(THREE.DynamicDrawUsage);
          geo.setAttribute('aInstParams', instParams);

          const instParams2 = new THREE.InstancedBufferAttribute(
            new Float32Array(INITIAL_BUCKET_CAPACITY * 3),
            3,
          );
          instParams2.setUsage(THREE.DynamicDrawUsage);
          geo.setAttribute('aInstParams2', instParams2);

          const instMesh = new THREE.InstancedMesh(
            geo,
            this.sharedMaterial,
            INITIAL_BUCKET_CAPACITY,
          );
          instMesh.name = `army_${unitType}_v${v}_a${a}`;
          instMesh.frustumCulled = false;
          instMesh.castShadow = this.castShadowEnabled;
          instMesh.receiveShadow = true;
          instMesh.setMatrixAt(0, this.initMat);
          instMesh.setColorAt(0, this.initColor);
          if (instMesh.instanceColor) instMesh.instanceColor.needsUpdate = true;

          // 在 count=0 之前预分配完整 capacity 高度的 morphTexture
          if (morphCount > 0) {
            this.morphDummy.morphTargetInfluences = this.getMorphInfluenceBuf(morphCount);
            instMesh.setMorphAt(0, this.morphDummy as unknown as THREE.Mesh);
            if (instMesh.morphTexture) instMesh.morphTexture.needsUpdate = true;
          }
          instMesh.count = 0;

          this.buckets[bIdx] = instMesh;
          this.bucketInstAttrs[bIdx] = instParams;
          this.bucketInstAttrs2[bIdx] = instParams2;
          this.bucketMorphCounts[bIdx] = morphCount;
          this.group.add(instMesh);
        }
      }
    }
  }

  private getMorphInfluenceBuf(morphCount: number): number[] {
    let pool = this.morphInfluencePool[morphCount];
    if (!pool) {
      pool = new Array<number>(morphCount).fill(0);
      this.morphInfluencePool[morphCount] = pool;
    } else {
      pool.fill(0);
    }
    return pool;
  }

  private growBucket(bIdx: number, minCapacity: number): THREE.InstancedMesh {
    const oldMesh = this.buckets[bIdx];
    const oldAttr = this.bucketInstAttrs[bIdx];
    const oldAttr2 = this.bucketInstAttrs2[bIdx];
    const morphCount = this.bucketMorphCounts[bIdx];
    const curCap = this.bucketCapacities[bIdx];
    const nextCap = Math.max(curCap * 2, minCapacity + 128);
    console.warn(
      `[InstancedArmy] Bucket ${oldMesh.name} overflow (${minCapacity} > ${curCap}), growing to ${nextCap}`,
    );

    const copyCount = Math.min(this.bucketCounts[bIdx], curCap);
    const nextParamsArr = new Float32Array(nextCap * 4);
    const nextParams2Arr = new Float32Array(nextCap * 3);
    if (copyCount > 0) {
      nextParamsArr.set((oldAttr.array as Float32Array).subarray(0, copyCount * 4));
      nextParams2Arr.set((oldAttr2.array as Float32Array).subarray(0, copyCount * 3));
    }
    const nextAttr = new THREE.InstancedBufferAttribute(nextParamsArr, 4);
    nextAttr.setUsage(THREE.DynamicDrawUsage);
    oldMesh.geometry.setAttribute('aInstParams', nextAttr);

    const nextAttr2 = new THREE.InstancedBufferAttribute(nextParams2Arr, 3);
    nextAttr2.setUsage(THREE.DynamicDrawUsage);
    oldMesh.geometry.setAttribute('aInstParams2', nextAttr2);

    const newMesh = new THREE.InstancedMesh(oldMesh.geometry, this.sharedMaterial, nextCap);
    newMesh.name = oldMesh.name;
    newMesh.frustumCulled = false;
    newMesh.castShadow = this.castShadowEnabled;
    newMesh.receiveShadow = true;
    newMesh.setMatrixAt(0, this.initMat);
    newMesh.setColorAt(0, this.initColor);

    if (copyCount > 0) {
      (newMesh.instanceMatrix.array as Float32Array).set(
        (oldMesh.instanceMatrix.array as Float32Array).subarray(0, copyCount * 16),
      );
      if (oldMesh.instanceColor && newMesh.instanceColor) {
        (newMesh.instanceColor.array as Float32Array).set(
          (oldMesh.instanceColor.array as Float32Array).subarray(0, copyCount * 3),
        );
      }
    }
    if (newMesh.instanceColor) newMesh.instanceColor.needsUpdate = true;

    if (morphCount > 0) {
      this.morphDummy.morphTargetInfluences = this.getMorphInfluenceBuf(morphCount);
      newMesh.setMorphAt(0, this.morphDummy as unknown as THREE.Mesh);
      if (copyCount > 0 && oldMesh.morphTexture && newMesh.morphTexture) {
        const stride = morphCount + 1;
        const oldData = oldMesh.morphTexture.source.data.data as Float32Array;
        const newData = newMesh.morphTexture.source.data.data as Float32Array;
        newData.set(oldData.subarray(0, copyCount * stride));
      }
      if (newMesh.morphTexture) newMesh.morphTexture.needsUpdate = true;
    }
    newMesh.count = 0;

    this.group.remove(oldMesh);
    oldMesh.dispose();
    this.buckets[bIdx] = newMesh;
    this.bucketInstAttrs[bIdx] = nextAttr;
    this.bucketInstAttrs2[bIdx] = nextAttr2;
    this.bucketCapacities[bIdx] = nextCap;
    this.group.add(newMesh);
    return newMesh;
  }

  private growShadowMesh(minCapacity: number): THREE.InstancedMesh {
    const oldMesh = this.shadowMesh;
    const curCap = this.shadowCapacity;
    const nextCap = Math.max(curCap * 2, minCapacity + 256);
    const newMesh = new THREE.InstancedMesh(this.shadowGeo, this.shadowMaterial, nextCap);
    newMesh.name = 'army_contact_shadows';
    newMesh.frustumCulled = false;
    newMesh.renderOrder = 1;
    newMesh.userData.excludeFromAO = true;
    (newMesh.instanceMatrix.array as Float32Array).set(
      (oldMesh.instanceMatrix.array as Float32Array).subarray(0, curCap * 16),
    );
    newMesh.count = 0;
    this.group.remove(oldMesh);
    oldMesh.dispose();
    this.shadowMesh = newMesh;
    this.shadowCapacity = nextCap;
    this.group.add(newMesh);
    return newMesh;
  }

  public resetTransientState(): void {
    this.seenAlive.fill(0);
    this.deathTimers.fill(-1);
  }

  private ensureTrackerCapacity(keyIdx: number): void {
    if (keyIdx < this.seenAlive.length) return;
    let nextCap = this.seenAlive.length;
    while (nextCap <= keyIdx) nextCap *= 2;
    const nextSeen = new Uint8Array(nextCap);
    nextSeen.set(this.seenAlive);
    this.seenAlive = nextSeen;

    const nextTimers = new Float32Array(nextCap);
    nextTimers.fill(-1);
    nextTimers.set(this.deathTimers);
    this.deathTimers = nextTimers;
  }

  public setCastShadow(enabled: boolean): void {
    this.castShadowEnabled = enabled;
    for (let i = 0; i < this.buckets.length; i++) {
      this.buckets[i].castShadow = enabled;
    }
    this.shadowMesh.visible = !enabled;
  }

  private setCyclicMorph(
    mesh: THREE.InstancedMesh,
    writeIdx: number,
    morphCount: number,
    frameCount: number,
    phaseSec: number,
    periodSec: number,
  ): void {
    if (morphCount <= 0) return;
    const norm = ((phaseSec % periodSec) + periodSec) % periodSec;
    const fFloat = (norm / periodSec) * frameCount;
    const f0 = Math.floor(fFloat) % frameCount;
    const f1 = (f0 + 1) % frameCount;
    const frac = fFloat - Math.floor(fFloat);

    const inf = this.getMorphInfluenceBuf(morphCount);
    if (f0 > 0 && f0 - 1 < morphCount) inf[f0 - 1] = 1 - frac;
    if (f1 > 0 && f1 - 1 < morphCount) inf[f1 - 1] = frac;

    this.morphDummy.morphTargetInfluences = inf;
    mesh.setMorphAt(writeIdx, this.morphDummy as unknown as THREE.Mesh);
  }

  private setNonUniformCyclicMorph(
    mesh: THREE.InstancedMesh,
    writeIdx: number,
    morphCount: number,
    timeStops: readonly number[],
    phaseSec: number,
    periodSec: number,
  ): void {
    if (morphCount <= 0) return;
    const u = (((phaseSec / periodSec) % 1) + 1) % 1;
    const lastSeg = timeStops.length - 2;
    let k = 0;
    while (k < lastSeg && u >= timeStops[k + 1]) {
      k++;
    }
    const t0 = timeStops[k];
    const t1 = timeStops[k + 1];
    const span = Math.max(1e-4, t1 - t0);
    const alpha = Math.max(0, Math.min(1, (u - t0) / span));

    const inf = this.getMorphInfluenceBuf(morphCount);
    if (k > 0 && k - 1 < morphCount) inf[k - 1] = 1 - alpha;
    if (k < morphCount) inf[k] = alpha;

    this.morphDummy.morphTargetInfluences = inf;
    mesh.setMorphAt(writeIdx, this.morphDummy as unknown as THREE.Mesh);
  }

  private beginFrame(timeSec: number, camera?: THREE.Camera): boolean {
    this.shaderUniforms.uTime.value = timeSec;
    this.bucketCounts.fill(0);
    const doCull = camera !== undefined;
    if (camera) {
      camera.updateMatrixWorld();
      this.projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this.projScreenMatrix);
    }
    return doCull;
  }

  private renderSoldierInstance(
    keyIdx: number,
    x: number,
    y: number,
    z: number,
    facingRaw: number,
    animTime: number,
    hitRecoilRaw: number,
    uIdx: number,
    animIdx: number,
    alive: boolean,
    isLaterJin: boolean,
    weaponState: 0 | 1,
    upperYawRad: number,
    hitFlash: boolean,
    safeDt: number,
    doCull: boolean,
    shadowWriteIdx: number,
  ): number {
    this.ensureTrackerCapacity(keyIdx);
    const isDead = !alive || animIdx === 9;
    const hash = (Math.imul(keyIdx + 1, 2654435761) >>> 0) & 0x7fffffff;
    let deathDur = 1.0;

    if (isDead) {
      let cur = this.deathTimers[keyIdx];
      if (cur < 0) {
        cur = this.seenAlive[keyIdx] === 1 ? 0 : 1.0;
        this.deathTimers[keyIdx] = cur;
      } else {
        const speedMult = 1 / (0.48 + (hash % 15) * 0.01);
        cur = Math.min(1.0, cur + safeDt * speedMult);
        this.deathTimers[keyIdx] = cur;
      }
      deathDur = cur;
    } else {
      this.seenAlive[keyIdx] = 1;
      this.deathTimers[keyIdx] = -1;
    }

    if (doCull) {
      this.cullSphere.center.set(x, y + 1.0, z);
      if (!this.frustum.intersectsSphere(this.cullSphere)) {
        return shadowWriteIdx;
      }
    }

    const isCav = uIdx === 3 || uIdx === 6;
    const isJinCav = uIdx === 6;
    const isMingCav = uIdx === 3;
    const ranged = uIdx === 2 || uIdx === 4 || uIdx === 6;
    const hash2 = (Math.imul(hash ^ 0x9e3779b9, 2246822519) >>> 0) & 0x7fffffff;

    const equipVariant = hash & 1;
    const isRout = animIdx === 8;

    const jitterSpan = isDead || isRout ? (isCav ? 0.32 : 0.44) : isCav ? 0.16 : 0.24;
    const jx = x + ((hash % 201) / 100 - 1) * jitterSpan;
    const jz = z + ((hash2 % 201) / 100 - 1) * jitterSpan;
    const jy = sampleTerrainHeight(jx, jz);

    const yawJitterMax = isDead || isRout ? 0.28 : 0.14;
    const yawJitter = ((hash >>> 8) % 201) / 100 - 1;
    const facing = facingRaw + yawJitter * yawJitterMax;

    const scaleY = 0.94 + ((hash >>> 12) % 101) * 0.0012;
    const scaleXZ = scaleY * (0.96 + ((hash2 >>> 10) % 101) * 0.0008);

    const hueShift = (((hash >>> 16) % 201) / 100 - 1) * 0.078;
    const valueMul = 0.88 + ((hash2 >>> 14) % 101) * 0.0022;
    const horseVar = (hash >>> 3) & 3;
    const phaseSeed = 0.1 + (hash2 % 900) / 1000;

    let actionIdx = 0;
    let instPhase = phaseSeed;

    let deadCavEase = 0;
    let deadCavRollSign = 1;
    let recoilOffset = 0;

    if (isDead) {
      instPhase = 0;
      const ease = 1 - Math.pow(1 - deathDur, 3);
      sampleTerrainNormalInto(jx, jz, this.tmpTerrainNormal);
      const rawSlope = Math.atan2(
        this.tmpTerrainNormal.x * Math.sin(facing) + this.tmpTerrainNormal.z * Math.cos(facing),
        this.tmpTerrainNormal.y,
      );
      const forwardSlope = Math.max(-0.5, Math.min(0.5, rawSlope));
      const rollSign = (hash & 2) === 0 ? 1 : -1;
      deadCavEase = ease;
      deadCavRollSign = rollSign;
      const targetPitch = isCav ? 0 : ((hash & 4) === 0 ? 1.44 : -1.42) + forwardSlope * 0.82;
      const targetRoll = isCav ? rollSign * 1.48 : rollSign * (0.16 + (hash2 % 12) * 0.02);
      const sinkY = isCav ? 0.18 : 0.13;

      this.tmpPos.set(jx, jy + sinkY * ease, jz);
      this.tmpEuler.set(targetPitch * ease, facing, targetRoll * ease, 'YXZ');
      this.tmpQuat.setFromEuler(this.tmpEuler);
      const deadTint = 0.68 + (hash % 7) * 0.015;
      this.tmpColor.setRGB(deadTint, deadTint * 0.96, deadTint * 0.92);
      actionIdx = 0;
    } else {
      const recoil = Math.max(0, Math.min(1, hitRecoilRaw));
      recoilOffset = recoil > 0.02 ? recoil * 0.14 : 0;
      const pushX = recoilOffset > 0 ? jx - Math.sin(facing) * recoilOffset : jx;
      const pushZ = recoilOffset > 0 ? jz - Math.cos(facing) * recoilOffset : jz;
      const pushY = recoilOffset > 0 ? sampleTerrainHeight(pushX, pushZ) : jy;
      this.tmpPos.set(pushX, pushY, pushZ);
      this.tmpEuler.set(-recoil * 0.34, facing, 0, 'YXZ');
      this.tmpQuat.setFromEuler(this.tmpEuler);
      const tone = 0.96 + (hash % 9) * 0.01 + recoil * 0.35;
      this.tmpColor.setRGB(tone, tone * (1 - recoil * 0.08), tone * (1 - recoil * 0.12));

      if (isJinCav) {
        switch (animIdx) {
          case 8: // rout
            actionIdx = 5;
            break;
          case 3: // melee (saber)
            actionIdx = 4;
            break;
          case 7: // charge (raised saber)
            actionIdx = 3;
            break;
          case 11: // draw_saber
            actionIdx = weaponState === 1 ? 3 : 1;
            break;
          case 5: // fire (mounted archery)
          case 6: // reload
            actionIdx = 2;
            break;
          case 4: // aim (mounted archery)
          case 1: // march (trotting/running with bow ready or saber)
            actionIdx = weaponState === 1 ? 3 : 1;
            break;
          case 10: // hit_stagger
            actionIdx = weaponState === 1 ? 3 : 5;
            break;
          default:
            actionIdx = 0;
            break;
        }
      } else if (isMingCav) {
        switch (animIdx) {
          case 1:
            actionIdx = 1;
            break;
          case 3:
            actionIdx = 2;
            break;
          case 7:
            actionIdx = 3;
            break;
          case 10:
            actionIdx = 4;
            break;
          case 8:
            actionIdx = 5;
            break;
          default:
            actionIdx = 0;
            break;
        }
      } else if (ranged) {
        switch (animIdx) {
          case 1:
          case 7:
            actionIdx = 1;
            break;
          case 3:
            actionIdx = 2;
            break;
          case 4:
          case 5:
          case 6:
            actionIdx = 3;
            break;
          case 10:
          case 11:
            actionIdx = 4;
            break;
          case 8:
            actionIdx = 5;
            break;
          default:
            actionIdx = 0;
            break;
        }
      } else {
        switch (animIdx) {
          case 1:
            actionIdx = 1;
            break;
          case 3:
            actionIdx = 2;
            break;
          case 2:
          case 10:
            actionIdx = 3;
            break;
          case 7:
            actionIdx = 4;
            break;
          case 8:
            actionIdx = 5;
            break;
          default:
            actionIdx = 0;
            break;
        }
      }
    }

    this.tmpScale.set(scaleXZ, scaleY, scaleXZ);
    this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);

    const bIdx = bucketIndex(uIdx, equipVariant, actionIdx);
    const writeIdx = this.bucketCounts[bIdx];
    const mesh =
      writeIdx >= this.bucketCapacities[bIdx]
        ? this.growBucket(bIdx, writeIdx + 1)
        : this.buckets[bIdx];

    mesh.setMatrixAt(writeIdx, this.tmpMat);
    mesh.setColorAt(writeIdx, this.tmpColor);

    const pArr = this.bucketInstAttrs[bIdx].array as Float32Array;
    const pBase = writeIdx * 4;
    pArr[pBase] = hueShift;
    pArr[pBase + 1] = valueMul;
    pArr[pBase + 2] = horseVar;
    pArr[pBase + 3] = instPhase;

    const pArr2 = this.bucketInstAttrs2[bIdx].array as Float32Array;
    const pBase2 = writeIdx * 3;
    if (isDead && isCav) {
      pArr2[pBase2] = deadCavRollSign * deadCavEase;
      pArr2[pBase2 + 1] = -1.0;
    } else {
      const twistRad = !isDead && Math.abs(upperYawRad) > 0.01 ? upperYawRad : 0;
      pArr2[pBase2] = twistRad;
      pArr2[pBase2 + 1] = !isDead && (hitFlash || hitRecoilRaw > 0.65) ? 1.0 : 0.0;
    }
    pArr2[pBase2 + 2] = isLaterJin ? 1.0 : 0.0;

    const morphCount = this.bucketMorphCounts[bIdx];
    if (morphCount > 0) {
      const phaseOffset = (hash % 97) * 0.031;
      if (isJinCav) {
        if (actionIdx === 4) {
          this.setNonUniformCyclicMorph(
            mesh,
            writeIdx,
            morphCount,
            MELEE_TIME_STOPS,
            animTime + phaseOffset,
            MELEE_CYCLE_SEC,
          );
        } else {
          const period = (Math.PI * 2) / 10.5;
          const speedScale = actionIdx === 3 || actionIdx === 5 ? 1.1 : 1.0;
          this.setCyclicMorph(
            mesh,
            writeIdx,
            morphCount,
            4,
            (animTime + phaseOffset) * speedScale,
            period,
          );
        }
      } else if (actionIdx === 2) {
        this.setNonUniformCyclicMorph(
          mesh,
          writeIdx,
          morphCount,
          MELEE_TIME_STOPS,
          animTime + phaseOffset,
          MELEE_CYCLE_SEC,
        );
      } else if (actionIdx === 1 || actionIdx === 4 || actionIdx === 5) {
        if (ranged && actionIdx === 4) {
          const inf = this.getMorphInfluenceBuf(morphCount);
          inf[0] = animIdx === 11 ? 1 : 0;
          this.morphDummy.morphTargetInfluences = inf;
          mesh.setMorphAt(writeIdx, this.morphDummy as unknown as THREE.Mesh);
        } else if (isMingCav && actionIdx === 4) {
          const inf = this.getMorphInfluenceBuf(morphCount);
          inf[0] = animIdx === 10 ? 0 : 1;
          this.morphDummy.morphTargetInfluences = inf;
          mesh.setMorphAt(writeIdx, this.morphDummy as unknown as THREE.Mesh);
        } else {
          const freq = isCav
            ? actionIdx === 5
              ? 10.5
              : 7.2
            : actionIdx === 4 || actionIdx === 5
              ? 11.2
              : 6.6;
          this.setCyclicMorph(
            mesh,
            writeIdx,
            morphCount,
            4,
            animTime + phaseOffset,
            (Math.PI * 2) / freq,
          );
        }
      } else if (actionIdx === 3) {
        if (isMingCav) {
          this.setCyclicMorph(
            mesh,
            writeIdx,
            morphCount,
            4,
            animTime + phaseOffset,
            (Math.PI * 2) / 10.5,
          );
        } else if (ranged) {
          const inf = this.getMorphInfluenceBuf(morphCount);
          if (animIdx === 5) {
            inf[0] = Math.exp(-((animTime % 0.65) * 9.5));
          } else if (animIdx === 6 && morphCount > 1) {
            inf[1] = 1;
          }
          this.morphDummy.morphTargetInfluences = inf;
          mesh.setMorphAt(writeIdx, this.morphDummy as unknown as THREE.Mesh);
        } else {
          const inf = this.getMorphInfluenceBuf(morphCount);
          inf[0] = animIdx === 10 ? 1 : 0;
          this.morphDummy.morphTargetInfluences = inf;
          mesh.setMorphAt(writeIdx, this.morphDummy as unknown as THREE.Mesh);
        }
      }
    }

    this.bucketCounts[bIdx] = writeIdx + 1;

    if (!this.castShadowEnabled && (!isDead || deathDur < 0.85)) {
      sampleTerrainNormalInto(jx, jz, this.tmpTerrainNormal);
      this.tmpNormal
        .set(this.tmpTerrainNormal.x, this.tmpTerrainNormal.y, this.tmpTerrainNormal.z)
        .normalize();
      this.tmpAlignQuat.setFromUnitVectors(this.tmpUp, this.tmpNormal);
      this.tmpYawQuat.setFromAxisAngle(this.tmpUp, facing);
      this.tmpQuat.multiplyQuaternions(this.tmpAlignQuat, this.tmpYawQuat);
      this.tmpPos.set(jx, jy + 0.055, jz);
      this.tmpScale.set(isCav ? 1.35 : 0.92, 1, isCav ? 1.9 : 0.92);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      const sm =
        shadowWriteIdx >= this.shadowCapacity
          ? this.growShadowMesh(shadowWriteIdx + 1)
          : this.shadowMesh;
      sm.setMatrixAt(shadowWriteIdx, this.tmpMat);
      shadowWriteIdx++;
    }

    return shadowWriteIdx;
  }

  private endFrame(shadowWriteIdx: number): void {
    for (let b = 0; b < BUCKET_COUNT; b++) {
      const count = this.bucketCounts[b];
      const mesh = this.buckets[b];
      mesh.count = count;
      if (count > 0) {
        mesh.instanceMatrix.clearUpdateRanges();
        mesh.instanceMatrix.addUpdateRange(0, count * 16);
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) {
          mesh.instanceColor.clearUpdateRanges();
          mesh.instanceColor.addUpdateRange(0, count * 3);
          mesh.instanceColor.needsUpdate = true;
        }
        const pAttr = this.bucketInstAttrs[b];
        pAttr.clearUpdateRanges();
        pAttr.addUpdateRange(0, count * 4);
        pAttr.needsUpdate = true;

        const pAttr2 = this.bucketInstAttrs2[b];
        pAttr2.clearUpdateRanges();
        pAttr2.addUpdateRange(0, count * 3);
        pAttr2.needsUpdate = true;

        if (mesh.morphTexture) mesh.morphTexture.needsUpdate = true;
      }
    }

    this.shadowMesh.visible = !this.castShadowEnabled && shadowWriteIdx > 0;
    this.shadowMesh.count = shadowWriteIdx;
    if (shadowWriteIdx > 0) {
      this.shadowMesh.instanceMatrix.clearUpdateRanges();
      this.shadowMesh.instanceMatrix.addUpdateRange(0, shadowWriteIdx * 16);
      this.shadowMesh.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * V2 零 GC 主渲染路径：直接线性消费来自 Worker/Sync 仿真引擎的 SoA TypedArray 缓冲。
   */
  public updateFromBuffer(
    buf: SoldierRenderBuffer,
    hiddenSoldierKeyIdx = -1,
    dt = 0.016,
    timeSec = 0,
    camera?: THREE.Camera,
  ): void {
    const safeDt = Math.max(0, Math.min(dt, 0.1));
    const doCull = this.beginFrame(timeSec, camera);
    let shadowWriteIdx = 0;

    const floats = buf.floats;
    const flags = buf.flags;
    const keyIndices = buf.soldierIndices;

    for (let i = 0; i < buf.count; i++) {
      const keyIdx = keyIndices[i];
      if (hiddenSoldierKeyIdx >= 0 && keyIdx === hiddenSoldierKeyIdx) continue;
      const fBase = i * SOLDIER_FLOAT_STRIDE;
      const fl = flags[i];
      shadowWriteIdx = this.renderSoldierInstance(
        keyIdx,
        floats[fBase],
        floats[fBase + 1],
        floats[fBase + 2],
        floats[fBase + 3],
        floats[fBase + 4],
        floats[fBase + 5],
        decodeUnitTypeIndex(fl),
        decodeAnimIndex(fl),
        decodeAlive(fl),
        decodeFaction(fl) === 'laterjin',
        decodeWeaponState(fl),
        decodeUpperYawRad(fl),
        decodeHitFlash(fl),
        safeDt,
        doCull,
        shadowWriteIdx,
      );
    }

    this.endFrame(shadowWriteIdx);
  }

  /** 兼容旧快照数组渲染路径 */
  public update(
    soldiers: readonly SoldierSnapshot[],
    hiddenSoldierId: string | null,
    dt = 0.016,
    timeSec = 0,
    camera?: THREE.Camera,
  ): void {
    const safeDt = Math.max(0, Math.min(dt, 0.1));
    const doCull = this.beginFrame(timeSec, camera);
    let shadowWriteIdx = 0;

    for (let i = 0; i < soldiers.length; i++) {
      const s = soldiers[i];
      if (hiddenSoldierId !== null && s.id === hiddenSoldierId) continue;
      shadowWriteIdx = this.renderSoldierInstance(
        i,
        s.x,
        s.y,
        s.z,
        s.facing,
        s.animTime,
        s.hitRecoil ?? 0,
        UNIT_TYPE_TO_INDEX[s.unitType],
        ANIM_STATE_TO_INDEX[s.anim],
        s.alive,
        s.faction === 'laterjin',
        s.weaponState ?? 0,
        s.upperYawRad ?? 0,
        s.hitFlash ?? false,
        safeDt,
        doCull,
        shadowWriteIdx,
      );
    }

    this.endFrame(shadowWriteIdx);
  }

  public dispose(): void {
    for (const mesh of this.buckets) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.shadowMesh.dispose();
    this.shadowGeo.dispose();
    this.shadowMaterial.dispose();
    this.shadowTexture.dispose();
    this.detailTexture.dispose();
    this.sharedMaterial.dispose();
  }
}
