/**
 * 模块：instancedArmy（ADR-022 42 批次姿态烘焙 Three.js InstancedMesh 硬件实例化大军团渲染器）
 * 职责：
 *  1. 启动时为七类步骑兵种 × 6 姿态（共 42 个合并网格）烘焙带真实贴图均色 + 高度 AO 顶点色的静态网格；
 *  2. 运行时零场景子对象（0 Soldier GameObjects），2,400 名/骑全员合批仅 ~42 次 Draw Call；
 *  3. 支持按性能档位动态开关单位投射阴影（流畅/标准档关闭阴影通道节省 50% GPU 开销，极清档全开阴影）；
 *  4. 审模特写模式（Inspect Mode）时可隐藏单个指定兵员并显示高分段动态骨骼精模。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  isCavalryUnit,
  type SoldierAnimState,
  type SoldierSnapshot,
  type UnitType,
} from '../shared/contracts';
import type { AssetTextureSet } from './textures';
import { createSoldierRig, updateSoldierRig } from './unitModels';

const UNIT_TYPES: readonly UnitType[] = [
  'ming_spearman',
  'ming_shield_guard',
  'ming_matchlock',
  'ming_cavalry',
  'laterjin_archer',
  'laterjin_heavy_melee',
  'laterjin_cavalry',
];

const POSE_COUNT = 6;
const INITIAL_BUCKET_CAPACITY = 768;

const texAvgColorCache = new Map<string, THREE.Color>();

/** 从 CanvasTexture 采样真实反照率均色，确保烘焙顶点色严格保留明暗朱红与后金靛青铁甲质感 */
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

function unitTypeToIndex(unitType: UnitType): number {
  switch (unitType) {
    case 'ming_spearman':
      return 0;
    case 'ming_shield_guard':
      return 1;
    case 'ming_matchlock':
      return 2;
    case 'ming_cavalry':
      return 3;
    case 'laterjin_archer':
      return 4;
    case 'laterjin_heavy_melee':
      return 5;
    case 'laterjin_cavalry':
      return 6;
  }
}

function buildCanonicalSnapshot(unitType: UnitType, poseIdx: number): SoldierSnapshot {
  const isCav = isCavalryUnit(unitType);
  const isRanged =
    unitType === 'ming_matchlock' ||
    unitType === 'laterjin_archer' ||
    unitType === 'laterjin_cavalry';

  let anim: SoldierAnimState = 'idle';
  let animTime = 0;
  let speedRatio = 0;
  let inMelee = false;

  switch (poseIdx) {
    case 0:
      anim =
        unitType === 'ming_spearman' || unitType === 'ming_shield_guard' ? 'brace' : 'idle';
      animTime = 0.2;
      break;
    case 1:
      anim = 'march';
      animTime = 0.05;
      speedRatio = 1.0;
      break;
    case 2:
      anim = 'march';
      animTime = 0.52;
      speedRatio = 1.0;
      break;
    case 3:
      anim = 'melee';
      animTime = 0.26;
      inMelee = true;
      break;
    case 4:
      anim = isRanged ? 'aim' : 'melee';
      animTime = isRanged ? 0.15 : 0.78;
      inMelee = !isRanged;
      break;
    default: // 5
      anim = isCav ? 'charge' : isRanged ? 'reload' : 'idle';
      animTime = 0.35;
      speedRatio = isCav ? 1.25 : 0;
      break;
  }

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
  };
}

function bakeRigToMergedGeometry(
  root: THREE.Object3D,
  maxHeight: number,
): THREE.BufferGeometry {
  root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  const meshColor = new THREE.Color();
  const posVec = new THREE.Vector3();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
    // 确保祖先节点均可见
    let p: THREE.Object3D | null = obj.parent;
    while (p) {
      if (!p.visible) return;
      p = p.parent;
    }

    const srcGeo = obj.geometry;
    if (!srcGeo || !srcGeo.attributes.position) return;

    const rawMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!rawMat) return;
    const stdMat = rawMat as THREE.MeshStandardMaterial;
    meshColor.setRGB(1, 1, 1);
    if (stdMat.color) meshColor.copy(stdMat.color);
    if (stdMat.map) {
      meshColor.multiply(getTextureAverageColor(stdMat.map));
    }

    const nonIdx = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();
    nonIdx.applyMatrix4(obj.matrixWorld);
    nonIdx.computeVertexNormals();

    // 严格裁剪无关属性，确保 mergeGeometries 只包含 position / normal / color
    const attrNames = Object.keys(nonIdx.attributes);
    for (const name of attrNames) {
      if (name !== 'position' && name !== 'normal') {
        nonIdx.deleteAttribute(name);
      }
    }

    const posAttr = nonIdx.attributes.position as THREE.BufferAttribute;
    const count = posAttr.count;
    const colors = new Float32Array(count * 3);
    for (let v = 0; v < count; v++) {
      posVec.fromBufferAttribute(posAttr, v);
      const heightAo = 0.78 + 0.22 * Math.max(0, Math.min(1, posVec.y / maxHeight));
      colors[v * 3] = meshColor.r * heightAo;
      colors[v * 3 + 1] = meshColor.g * heightAo;
      colors[v * 3 + 2] = meshColor.b * heightAo;
    }
    nonIdx.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(nonIdx);
  });

  const merged = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  if (!merged) {
    throw new Error('Failed to merge baked soldier pose geometry.');
  }
  merged.computeBoundingSphere();
  return merged;
}

/**
 * 7 兵种 × 6 姿态 = 42 批次硬件实例化大军团渲染器
 */
export class InstancedArmyRenderer {
  public readonly group = new THREE.Group();
  private readonly sharedMaterial: THREE.MeshStandardMaterial;
  private readonly buckets: THREE.InstancedMesh[] = new Array(
    UNIT_TYPES.length * POSE_COUNT,
  );
  private readonly bucketCounts = new Int32Array(UNIT_TYPES.length * POSE_COUNT);
  private readonly bucketCapacities = new Int32Array(UNIT_TYPES.length * POSE_COUNT).fill(
    INITIAL_BUCKET_CAPACITY,
  );
  private castShadowEnabled = false;
  private readonly initColor = new THREE.Color(1, 1, 1);

  // 零堆分配复用的数学临时对象
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpScale = new THREE.Vector3(1, 1, 1);
  private readonly tmpColor = new THREE.Color();

  constructor(textures: AssetTextureSet) {
    this.group.name = 'instanced_army_layer';
    this.sharedMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.22,
      side: THREE.DoubleSide,
    });

    const initMat = new THREE.Matrix4();

    for (let u = 0; u < UNIT_TYPES.length; u++) {
      const unitType = UNIT_TYPES[u];
      const maxH = isCavalryUnit(unitType) ? 2.4 : 1.75;
      const rig = createSoldierRig(unitType, 0, textures, 'army');

      for (let p = 0; p < POSE_COUNT; p++) {
        const snap = buildCanonicalSnapshot(unitType, p);
        updateSoldierRig(rig, snap, 10.0);
        const geo = bakeRigToMergedGeometry(rig.root, maxH);

        const instMesh = new THREE.InstancedMesh(
          geo,
          this.sharedMaterial,
          INITIAL_BUCKET_CAPACITY,
        );
        instMesh.name = `army_${unitType}_p${p}`;
        instMesh.frustumCulled = false;
        instMesh.castShadow = this.castShadowEnabled;
        instMesh.receiveShadow = true;
        instMesh.setMatrixAt(0, initMat);
        instMesh.setColorAt(0, this.initColor);
        if (instMesh.instanceColor) instMesh.instanceColor.needsUpdate = true;
        instMesh.count = 0;

        this.buckets[u * POSE_COUNT + p] = instMesh;
        this.group.add(instMesh);
      }
    }
  }

  private growBucket(bIdx: number, minCapacity: number): THREE.InstancedMesh {
    const oldMesh = this.buckets[bIdx];
    const curCap = this.bucketCapacities[bIdx];
    const nextCap = Math.max(curCap * 2, minCapacity + 128);
    console.warn(
      `[InstancedArmy] Bucket ${oldMesh.name} overflow (${minCapacity} > ${curCap}), growing to ${nextCap}`,
    );

    const newMesh = new THREE.InstancedMesh(oldMesh.geometry, this.sharedMaterial, nextCap);
    newMesh.name = oldMesh.name;
    newMesh.frustumCulled = false;
    newMesh.castShadow = this.castShadowEnabled;
    newMesh.receiveShadow = true;
    newMesh.setMatrixAt(0, new THREE.Matrix4());
    newMesh.setColorAt(0, this.initColor);

    const copyCount = Math.min(this.bucketCounts[bIdx], curCap);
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
    newMesh.count = 0;

    this.group.remove(oldMesh);
    oldMesh.dispose();
    this.buckets[bIdx] = newMesh;
    this.bucketCapacities[bIdx] = nextCap;
    this.group.add(newMesh);
    return newMesh;
  }

  public setCastShadow(enabled: boolean): void {
    this.castShadowEnabled = enabled;
    for (let i = 0; i < this.buckets.length; i++) {
      this.buckets[i].castShadow = enabled;
    }
  }

  public update(soldiers: readonly SoldierSnapshot[], hiddenSoldierId: string | null): void {
    this.bucketCounts.fill(0);

    for (let i = 0; i < soldiers.length; i++) {
      const s = soldiers[i];
      if (hiddenSoldierId !== null && s.id === hiddenSoldierId) continue;

      const uIdx = unitTypeToIndex(s.unitType);
      const isCav = uIdx === 3 || uIdx === 6;
      const hash = (Math.imul(i + 1, 2654435761) >>> 0) & 0x7fffffff;

      let poseIdx = 0;
      const isDead = !s.alive || s.anim === 'dead';

      if (isDead) {
        const rollSign = (hash & 1) === 0 ? 1 : -1;
        const pitch = isCav ? 0 : (hash & 2) === 0 ? 1.46 : -1.43;
        const roll = isCav ? rollSign * 1.48 : rollSign * 0.24;
        this.tmpPos.set(s.x, s.y + (isCav ? 0.16 : 0.1), s.z);
        this.tmpEuler.set(pitch, s.facing, roll, 'YXZ');
        this.tmpQuat.setFromEuler(this.tmpEuler);
        const tint = 0.58 + (hash % 7) * 0.015;
        this.tmpColor.setRGB(tint, tint * 0.96, tint * 0.92);
        poseIdx = 0;
      } else {
        const phaseT = s.animTime + (hash % 29) * 0.037;
        switch (s.anim) {
          case 'march':
          case 'rout':
            poseIdx = 1 + (Math.floor(phaseT * 4.5) & 1);
            break;
          case 'melee':
            poseIdx = 3;
            break;
          case 'aim':
          case 'fire':
            poseIdx = 4;
            break;
          case 'charge':
          case 'reload':
            poseIdx = 5;
            break;
          default: // idle / brace
            poseIdx = 0;
            break;
        }

        this.tmpPos.set(s.x, s.y, s.z);
        this.tmpEuler.set(0, s.facing, 0, 'YXZ');
        this.tmpQuat.setFromEuler(this.tmpEuler);

        // 轻微个体色调差异（骑兵马匹呈现深棕/栗色/浅灰微变化，步兵保持队色统一）
        if (isCav) {
          const horseVar = hash & 3;
          if (horseVar === 0) this.tmpColor.setRGB(1.0, 1.0, 1.0);
          else if (horseVar === 1) this.tmpColor.setRGB(0.84, 0.78, 0.74);
          else if (horseVar === 2) this.tmpColor.setRGB(1.06, 0.94, 0.86);
          else this.tmpColor.setRGB(1.08, 1.08, 1.08);
        } else {
          const tone = 0.92 + (hash % 11) * 0.014;
          this.tmpColor.setRGB(tone, tone, tone);
        }
      }

      const scaleVar = 0.96 + (hash % 15) * 0.0055;
      this.tmpScale.setScalar(scaleVar);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);

      const bIdx = uIdx * POSE_COUNT + poseIdx;
      const writeIdx = this.bucketCounts[bIdx];
      const mesh =
        writeIdx >= this.bucketCapacities[bIdx]
          ? this.growBucket(bIdx, writeIdx + 1)
          : this.buckets[bIdx];

      mesh.setMatrixAt(writeIdx, this.tmpMat);
      mesh.setColorAt(writeIdx, this.tmpColor);
      this.bucketCounts[bIdx] = writeIdx + 1;
    }

    for (let b = 0; b < this.buckets.length; b++) {
      const count = this.bucketCounts[b];
      const mesh = this.buckets[b];
      mesh.count = count;
      if (count > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  public dispose(): void {
    for (const mesh of this.buckets) {
      mesh.geometry.dispose();
    }
    this.sharedMaterial.dispose();
  }
}
