/**
 * 模块：instancedArmy（Milestone P2：10 批次 GPU VAT 顶点动画大军团渲染器 + 硬 LOD 预算 + 4 向 LOD2 图集）
 * 职责：
 *  1. 用 10 个静态 VAT（Vertex Animation Texture）网格彻底替代 84 个 MorphTarget 桶：
 *     8 兵种主武器态（0..7，含 1619 明军步营弓手 ming_archer）+ 后金弓步/弓骑拔刀副武器态（8..9），1 个共享 GLSL 程序（customProgramCacheKey）;
 *  2. 20 帧统一动作纹理（RGBA Float32, texelFetch 双帧线性插值），零逐帧 morphTexture 上传；
 *  3. 基于实例属性 aInstParams / aInstParams2 实现队色微变、战马 4 毛色、三平面微纹理、上身骑射扭转与受击闪边；
 *  4. 3 级 LOD + 硬上限预算（default / grand7000）+ 视锥早剔除 + LOD1 手写 16-float Y 轴矩阵零 compose；
 *  5. 支持营垒墙头登墙高度（y > terrainH）精准保留，不向地面压平。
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
  type ScenarioId,
  type SoldierAnimState,
  type SoldierSnapshot,
  type UnitType,
} from '../shared/contracts';
import { createCampaignCommandStandard, STANDARD_BEARER_ID, STANDARD_BEARER_INDEX } from './campaignCommandStandard';
import { injectValleyHeightFogShader } from './atmosphereAndPost';
import {
  UNIT_TYPE_LOD1_SLOTS,
  type GlbRegistry,
  type Lod1MaterialDescriptor,
} from './glbRegistry';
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
  'ming_archer' as UnitType,
];

const VAT_ROW_WIDTH = 1024;
const VAT_FRAME_COUNT = 20;

// Used by the color pass and by the directional shadow pass on the two-bank archer.
const VAT_POSITION_GLSL = `int vatVId = int(aVertexId + 0.5);
int vatTx = vatVId & 1023;
int vatTy = vatVId >> 10;
int vatF0 = int(aVatAnim.x + 0.5);
int vatF1 = int(aVatAnim.y + 0.5);
vec4 vatP0 = texelFetch(uVatPosTex, ivec2(vatTx, vatF0 * uVatRowsPerFrame + vatTy), 0);
vec3 vatP1 = texelFetch(uVatPosTex, ivec2(vatTx, vatF1 * uVatRowsPerFrame + vatTy), 0).xyz;
transformed = mix(vatP0.xyz, vatP1, aVatAnim.z);`;

const INITIAL_VAT_CAPACITY = 256;
const INITIAL_LOD1_CAPACITY = 1024;
const INITIAL_LOD2_CAPACITY = 512;
const INITIAL_SHADOW_CAPACITY = 1280;
const INITIAL_TRACKER_CAPACITY = 8192;
const MAX_WAGON_INSTANCES = 32;

function paintGeometryColor(
  geo: THREE.BufferGeometry,
  hex: number,
  shade = 1.0,
): THREE.BufferGeometry {
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const cols = new Float32Array(pos.count * 3);
  const c = new THREE.Color(hex).multiplyScalar(shade);
  for (let i = 0; i < pos.count; i++) {
    cols[i * 3] = c.r;
    cols[i * 3 + 1] = c.g;
    cols[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return geo;
}

/**
 * 明军车营 · 偏厢炮车（重型木厢盾墙 + 高突铸铁佛郎机子母炮管/青铜箍 + 铁箍大辐车轮 + 弹药箱炮弹 + 执火绳炮手双像 + 红金认旗）
 * 仅在存在炮车实例（count > 0）时绘制 1 个 Draw Call；萨尔浒战役 0 新增 DC。
 */
function createMingWagonArtilleryGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const addPart = (
    g: THREE.BufferGeometry,
    x: number,
    y: number,
    z: number,
    hex: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ): void => {
    if (rx !== 0) g.rotateX(rx);
    if (ry !== 0) g.rotateY(ry);
    if (rz !== 0) g.rotateZ(rz);
    g.translate(x, y, z);
    parts.push(paintGeometryColor(g, hex));
  };

  // 1. 重型炮车底盘大梁与双尾推车辕（+Z 为炮口前方）
  addPart(new THREE.BoxGeometry(1.66, 0.28, 2.55), 0, 0.68, -0.06, 0x6b4d32);
  addPart(new THREE.BoxGeometry(0.18, 0.16, 1.55), -0.52, 0.56, -1.72, 0x573e28, 0.14, 0, 0);
  addPart(new THREE.BoxGeometry(0.18, 0.16, 1.55), 0.52, 0.56, -1.72, 0x573e28, 0.14, 0, 0);
  addPart(new THREE.BoxGeometry(1.18, 0.14, 0.18), 0, 0.48, -2.25, 0x4c3724);

  // 2. 前方倾斜偏厢木盾墙（左右护翼 + 居中低胸墙射孔，不遮挡粗壮炮管探出）
  addPart(new THREE.BoxGeometry(0.76, 1.62, 0.15), -0.78, 1.38, 0.96, 0x7c5938, -0.15, 0, 0);
  addPart(new THREE.BoxGeometry(0.76, 1.62, 0.15), 0.78, 1.38, 0.96, 0x7c5938, -0.15, 0, 0);
  addPart(new THREE.BoxGeometry(0.78, 0.58, 0.15), 0, 0.86, 0.88, 0x6b4b2f, -0.15, 0, 0);
  addPart(new THREE.BoxGeometry(2.26, 0.12, 0.17), 0, 1.92, 1.05, 0x3b3f45, -0.15, 0, 0);
  addPart(new THREE.BoxGeometry(2.26, 0.11, 0.17), 0, 1.04, 0.91, 0x3b3f45, -0.15, 0, 0);

  // 3. 左右铁箍双大轮与车辐（半径 0.70m，默认视角车轮与铁箍清晰可辨）
  addPart(new THREE.CylinderGeometry(0.08, 0.08, 2.26, 8), 0, 0.70, 0.16, 0x3d4046, 0, 0, Math.PI * 0.5);
  for (const side of [-1.05, 1.05]) {
    addPart(new THREE.CylinderGeometry(0.66, 0.66, 0.15, 16), side, 0.70, 0.16, 0x5c4228, 0, 0, Math.PI * 0.5);
    addPart(new THREE.CylinderGeometry(0.71, 0.71, 0.10, 16), side, 0.70, 0.16, 0x383c42, 0, 0, Math.PI * 0.5);
    addPart(new THREE.CylinderGeometry(0.17, 0.17, 0.22, 10), side, 0.70, 0.16, 0x4b4f56, 0, 0, Math.PI * 0.5);
    // 十字铁箍辐条
    addPart(new THREE.BoxGeometry(0.18, 1.24, 0.10), side, 0.70, 0.16, 0x684b30);
    addPart(new THREE.BoxGeometry(0.18, 0.10, 1.24), side, 0.70, 0.16, 0x684b30);
  }

  // 4. 高耸炮架与伸出偏厢盾前的铸铁佛郎机母炮管 + 亮黄铜炮箍 + 炮口喇叭环 + 子铳槽
  addPart(new THREE.BoxGeometry(0.56, 0.52, 1.38), 0, 1.02, 0.22, 0x543b24);
  addPart(new THREE.BoxGeometry(0.32, 0.18, 0.34), 0, 1.22, -0.35, 0x6e4e31); // 高低木楔
  // 主炮身（长 2.55m，深亮枪铁色，炮口探出偏厢盾 1.15m 之外极为醒目）
  addPart(new THREE.CylinderGeometry(0.145, 0.215, 2.55, 14), 0, 1.38, 0.92, 0x2d3239, Math.PI * 0.5 - 0.055, 0, 0);
  // 子铳药室与后尾钮
  addPart(new THREE.BoxGeometry(0.24, 0.26, 0.42), 0, 1.34, -0.18, 0x454a52, -0.055, 0, 0);
  addPart(new THREE.SphereGeometry(0.13, 8, 6), 0, 1.31, -0.45, 0x3a3f47);
  // 三道亮青铜加强炮箍 + 炮口喇叭口
  addPart(new THREE.CylinderGeometry(0.215, 0.22, 0.14, 14), 0, 1.35, 0.28, 0xc89e4c, Math.PI * 0.5 - 0.055, 0, 0);
  addPart(new THREE.CylinderGeometry(0.195, 0.20, 0.12, 14), 0, 1.39, 1.05, 0xc89e4c, Math.PI * 0.5 - 0.055, 0, 0);
  addPart(new THREE.CylinderGeometry(0.185, 0.16, 0.15, 14), 0, 1.44, 2.15, 0xc89e4c, Math.PI * 0.5 - 0.055, 0, 0);

  // 5. 车厢后侧弹药桶与铁炮弹垛
  addPart(new THREE.CylinderGeometry(0.20, 0.18, 0.44, 10), 0.54, 1.02, -0.45, 0x694a2d);
  addPart(new THREE.CylinderGeometry(0.21, 0.21, 0.06, 10), 0.54, 1.16, -0.45, 0x3c4046);
  for (const [bx, bz] of [[-0.56, -0.35], [-0.40, -0.35], [-0.48, -0.50]]) {
    addPart(new THREE.SphereGeometry(0.11, 8, 6), bx, 0.92, bz, 0x262a30);
  }

  // 6. 车后两名明军炮手（铁盔护项 + 绯红胖袄棉甲；左侧执引火绳杆）
  for (const gx of [-0.54, 0.54]) {
    addPart(new THREE.CylinderGeometry(0.18, 0.22, 0.74, 8), gx, 1.08, -0.82, 0x9e3224);
    addPart(new THREE.CylinderGeometry(0.16, 0.18, 0.48, 8), gx, 0.42, -0.82, 0x3b4048);
    addPart(new THREE.SphereGeometry(0.135, 8, 6), gx, 1.56, -0.82, 0x4f555e);
    addPart(new THREE.ConeGeometry(0.18, 0.15, 8), gx, 1.66, -0.82, 0x616873);
  }
  // 左侧炮手斜举点火火绳杆 + 火星点
  addPart(new THREE.CylinderGeometry(0.025, 0.03, 1.25, 6), -0.42, 1.56, -0.38, 0x5c422a, 0.65, 0, -0.22);
  addPart(new THREE.SphereGeometry(0.06, 6, 5), -0.30, 1.98, 0.06, 0xff7b28);

  // 7. 左后角高大车营红金认旗
  addPart(new THREE.CylinderGeometry(0.035, 0.042, 2.75, 6), -0.88, 1.85, -1.06, 0x5c422a);
  addPart(new THREE.BoxGeometry(0.05, 0.64, 0.95), -0.88, 2.86, -1.52, 0xc73c2b);
  addPart(new THREE.BoxGeometry(0.06, 0.14, 0.96), -0.88, 2.86, -1.52, 0xd8a846);

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged ?? new THREE.BoxGeometry(1.8, 1.6, 2.8);
}

export interface ArmyLodStats {
  lod0: number;
  lod1: number;
  lod2: number;
  culled: number;
}

interface VatMeshSlot {
  unitType: UnitType;
  weaponState: 0 | 1;
  mesh: THREE.InstancedMesh;
  material: THREE.MeshStandardMaterial;
  vatTexture: THREE.DataTexture;
  rowsPerFrame: number;
  instParamsAttr: THREE.InstancedBufferAttribute;
  instParams2Attr: THREE.InstancedBufferAttribute;
  vatAnimAttr: THREE.InstancedBufferAttribute;
  count: number;
  capacity: number;
}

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

/** LOD1 真正 3D 雕刻低模构建辅助（全索引网格、内置高度/天光 AO 与 aLod1Part 动画/队色/战马毛色掩码） */
function finalizeLod1Part(
  geo: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  hex: number,
  maxH: number,
  limbTag = 0,
  teamMask = 0,
  horseMask = 0,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  if (rx !== 0) geo.rotateX(rx);
  if (ry !== 0) geo.rotateY(ry);
  if (rz !== 0) geo.rotateZ(rz);
  geo.translate(x, y, z);
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  if (!geo.attributes.normal) geo.computeVertexNormals();

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const norm = geo.attributes.normal as THREE.BufferAttribute;
  const count = pos.count;
  const cols = new Float32Array(count * 3);
  const partsAttr = new Float32Array(count * 3);
  const c = new THREE.Color(hex);

  for (let i = 0; i < count; i++) {
    const py = pos.getY(i);
    const ny = norm.getY(i);
    const heightAo = 0.76 + 0.24 * Math.max(0, Math.min(1, py / maxH));
    const skyAo = 0.88 + 0.12 * Math.max(0, Math.min(1, ny * 0.5 + 0.5));
    const ao = heightAo * skyAo;
    cols[i * 3] = c.r * ao;
    cols[i * 3 + 1] = c.g * ao;
    cols[i * 3 + 2] = c.b * ao;

    partsAttr[i * 3] = limbTag;
    partsAttr[i * 3 + 1] = teamMask;
    partsAttr[i * 3 + 2] = horseMask;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.setAttribute('aLod1Part', new THREE.BufferAttribute(partsAttr, 3));
  return geo;
}

function makeLod1Limb(
  rt: number,
  rb: number,
  h: number,
  segs: number,
  x: number,
  y: number,
  z: number,
  hex: number,
  maxH: number,
  limbTag = 0,
  teamMask = 0,
  horseMask = 0,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(rt, rb, h, segs, 1, true);
  return finalizeLod1Part(g, x, y, z, hex, maxH, limbTag, teamMask, horseMask, rx, ry, rz);
}

function makeLod1Torso(
  topRx: number,
  topRz: number,
  botRx: number,
  h: number,
  segs: number,
  x: number,
  y: number,
  z: number,
  hex: number,
  maxH: number,
  teamMask = 1,
): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(botRx, 0),
    new THREE.Vector2(topRx, h * 0.82),
    new THREE.Vector2(0.001, h),
  ];
  const g = new THREE.LatheGeometry(pts, segs);
  g.scale(1.0, 1.0, topRz / Math.max(0.01, topRx));
  g.computeVertexNormals();
  return finalizeLod1Part(g, x, y, z, hex, maxH, 0, teamMask, 0);
}

function makeLod1Blade(
  widthTop: number,
  widthBot: number,
  len: number,
  curveBack: number,
  x: number,
  y: number,
  z: number,
  hex: number,
  maxH: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  // 8-triangle double-sided sculpted curved blade (indexed)
  const positions = new Float32Array([
    0, 0, -widthBot * 0.5,
    0, 0, widthBot * 0.5,
    0.012, len * 0.55, curveBack * 0.4,
    -0.012, len * 0.55, curveBack * 0.4,
    0, len * 0.65, widthTop + curveBack * 0.6,
    0, len, curveBack,
  ]);
  const indices = [
    0, 1, 2, 1, 4, 2, 2, 4, 5, 0, 2, 5,
    1, 0, 3, 4, 1, 3, 4, 3, 5, 3, 0, 5,
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return finalizeLod1Part(g, x, y, z, hex, maxH, 0, 0, 0, rx, ry, rz);
}

function makeLod1HorseBarrel(maxH: number): THREE.BufferGeometry {
  // 5-sided 3-segment sculpted rounded warhorse barrel (NO horse armor)
  const pts = [
    new THREE.Vector2(0.001, -0.82),
    new THREE.Vector2(0.32, -0.46),
    new THREE.Vector2(0.35, 0.44),
    new THREE.Vector2(0.001, 0.84),
  ];
  const g = new THREE.LatheGeometry(pts, 5);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i); // -0.82 .. +0.84 (becomes Z after rotateX)
    let pz = pos.getZ(i);
    const t = (py + 0.82) / 1.66;
    const saddleDip = Math.exp(-Math.pow((t - 0.5) / 0.18, 2)) * 0.055;
    if (pz > 0) pz = Math.max(0.02, pz - saddleDip);
    pos.setXYZ(i, px * 0.86, py, pz * 1.05);
  }
  g.rotateX(Math.PI / 2);
  g.computeVertexNormals();
  return finalizeLod1Part(g, 0, 1.13, 0, 0x8c6d52, maxH, 0, 0, 1);
}

function buildLod1UnitGeometry(unitType: UnitType): THREE.BufferGeometry {
  const isCav = isCavalryUnit(unitType);
  const isMing = unitType.startsWith('ming_');
  const maxH = isCav ? 2.45 : 1.78;
  const parts: THREE.BufferGeometry[] = [];

  const skinCol = 0xc29270;
  const woodCol = 0x85603d;
  const steelCol = 0xcfd6de;
  const darkIronCol = 0x626a73;
  const brassCol = 0xba914e;
  const crimsonCol = 0xa82e23;
  const furCol = 0x8d7b5c;

  if (isCav) {
    const coatCol = isMing ? 0x9d2f24 : 0x345173;
    const legsCol = isMing ? 0x4b3f35 : 0x3b352f;
    const helmCol = isMing ? 0x6c747e : 0x565f69;
    const horseBaseCol = 0x8c6d52;
    const maneCol = 0x25201d;
    const leatherCol = 0x4c3828;

    // 雕塑感北方实战战马（躯干 + 弓颈 + 雕塑马首/双耳 + 鬃尾 + 鞍鞯 + 四腿）
    parts.push(makeLod1HorseBarrel(maxH));
    // Arched muscular neck (4-sided 2-segment tapered frustum)
    const neckPts = [
      new THREE.Vector2(0.18, 0.0),
      new THREE.Vector2(0.145, 0.34),
      new THREE.Vector2(0.105, 0.66),
    ];
    const neckGeo = new THREE.LatheGeometry(neckPts, 4);
    neckGeo.scale(0.76, 1.0, 1.1);
    neckGeo.computeVertexNormals();
    parts.push(finalizeLod1Part(neckGeo, 0, 1.24, 0.62, horseBaseCol, maxH, 0, 0, 1, 0.44));

    // Sculpted horse head + ears (tapered open frustum + nose cap)
    const headGeo = new THREE.CylinderGeometry(0.062, 0.118, 0.5, 4, 1, true);
    headGeo.scale(0.82, 1.0, 1.12);
    headGeo.computeVertexNormals();
    parts.push(finalizeLod1Part(headGeo, 0, 1.73, 1.01, horseBaseCol, maxH, 0, 0, 1, Math.PI * 0.64));
    parts.push(
      finalizeLod1Part(new THREE.ConeGeometry(0.032, 0.11, 3, 1, true), 0.06, 1.94, 0.89, horseBaseCol, maxH, 0, 0, 1, 0.2, 0, -0.18),
    );
    parts.push(
      finalizeLod1Part(new THREE.ConeGeometry(0.032, 0.11, 3, 1, true), -0.06, 1.94, 0.89, horseBaseCol, maxH, 0, 0, 1, 0.2, 0, 0.18),
    );

    // Mane crest & flowing tail (horseMask = 0 so dark hair stays dark)
    parts.push(makeLod1Limb(0.045, 0.065, 0.62, 3, 0, 1.56, 0.69, maneCol, maxH, 0, 0, 0, 0.44));
    parts.push(
      finalizeLod1Part(new THREE.ConeGeometry(0.072, 0.72, 3, 1, true), 0, 0.92, -0.84, maneCol, maxH, 0, 0, 0, Math.PI + 0.24),
    );

    // Saddle blanket (teamMask=1) + dark leather saddle
    const blanketGeo = new THREE.CylinderGeometry(0.36, 0.39, 0.56, 3, 1, true, -1.05, 2.1);
    blanketGeo.rotateZ(Math.PI / 2);
    blanketGeo.rotateY(Math.PI / 2);
    blanketGeo.scale(0.95, 0.82, 1.0);
    blanketGeo.computeVertexNormals();
    parts.push(finalizeLod1Part(blanketGeo, 0, 1.35, -0.02, coatCol, maxH, 0, 1, 0));
    parts.push(makeLod1Limb(0.18, 0.21, 0.34, 3, 0, 1.44, -0.02, leatherCol, maxH, 0, 0, 0, Math.PI * 0.5));

    // Four articulated horse legs (diagonal gallop phase tags +1 / -1)
    parts.push(makeLod1Limb(0.072, 0.042, 0.98, 4, 0.2, 0.52, 0.54, horseBaseCol, maxH, 1, 0, 1));
    parts.push(makeLod1Limb(0.072, 0.042, 0.98, 4, -0.2, 0.52, 0.54, horseBaseCol, maxH, -1, 0, 1));
    parts.push(makeLod1Limb(0.078, 0.044, 0.98, 4, 0.21, 0.52, -0.54, horseBaseCol, maxH, -1, 0, 1));
    parts.push(makeLod1Limb(0.078, 0.044, 0.98, 4, -0.21, 0.52, -0.54, horseBaseCol, maxH, 1, 0, 1));

    // Seated Rider
    parts.push(makeLod1Limb(0.085, 0.055, 0.62, 3, 0.24, 1.24, 0.02, legsCol, maxH, 0, 0, 0, -0.28, 0, 0.26));
    parts.push(makeLod1Limb(0.085, 0.055, 0.62, 3, -0.24, 1.24, 0.02, legsCol, maxH, 0, 0, 0, -0.28, 0, -0.26));
    parts.push(makeLod1Torso(0.24, 0.16, 0.17, 0.56, 4, 0, 1.48, -0.02, coatCol, maxH, 1));
    parts.push(makeLod1Limb(0.058, 0.044, 0.44, 3, 0.24, 1.78, 0.12, coatCol, maxH, 0, 1, 0, -0.72, 0, 0.12));
    parts.push(makeLod1Limb(0.058, 0.044, 0.44, 3, -0.24, 1.78, 0.12, coatCol, maxH, 0, 1, 0, -0.68, 0, -0.12));
    parts.push(makeLod1Limb(0.082, 0.072, 0.18, 4, 0, 2.09, -0.02, skinCol, maxH));

    // Rider Helmet (faction-distinct silhouette)
    const helmPts = isMing
      ? [new THREE.Vector2(0.001, 0.2), new THREE.Vector2(0.115, 0.05), new THREE.Vector2(0.16, 0.0)]
      : [new THREE.Vector2(0.001, 0.22), new THREE.Vector2(0.11, 0.08), new THREE.Vector2(0.138, -0.02)];
    parts.push(finalizeLod1Part(new THREE.LatheGeometry(helmPts, 4), 0, 2.13, -0.02, helmCol, maxH));

    if (isMing) {
      // Ming Cavalry: long lance + steel diamond spearhead + crimson pennant
      parts.push(makeLod1Limb(0.018, 0.024, 2.75, 4, -0.32, 2.18, 0.34, woodCol, maxH, 0, 0, 0, 0.34));
      parts.push(
        finalizeLod1Part(new THREE.ConeGeometry(0.032, 0.34, 4, 1, true), -0.32, 3.55, 0.82, steelCol, maxH, 0, 0, 0, 0.34),
      );
      const penPos = new Float32Array([0, 0.2, 0, 0, -0.14, 0, 0, 0.02, -0.34]);
      const penGeo = new THREE.BufferGeometry();
      penGeo.setAttribute('position', new THREE.BufferAttribute(penPos, 3));
      penGeo.setIndex([0, 1, 2, 0, 2, 1]);
      penGeo.computeVertexNormals();
      parts.push(finalizeLod1Part(penGeo, -0.32, 3.1, 0.66, crimsonCol, maxH, 0, 1, 0, 0.34));
    } else {
      // Later Jin Cavalry: recurve horn bow + white-fletched quiver
      const bowCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, -0.52, -0.08),
        new THREE.Vector3(0, -0.32, 0.04),
        new THREE.Vector3(0, 0.0, 0.08),
        new THREE.Vector3(0, 0.32, 0.04),
        new THREE.Vector3(0, 0.52, -0.08),
      ]);
      parts.push(
        finalizeLod1Part(new THREE.TubeGeometry(bowCurve, 3, 0.018, 3, false), 0.3, 1.84, 0.28, 0x8c653a, maxH, 0, 0, 0, 0.16),
      );
      parts.push(makeLod1Limb(0.06, 0.042, 0.42, 3, -0.22, 1.56, -0.12, 0x865d3b, maxH, 0, 0, 0, -0.52, 0, -0.25));
      parts.push(
        finalizeLod1Part(new THREE.ConeGeometry(0.052, 0.11, 3, 1, true), -0.27, 1.76, -0.22, 0xd8d0c0, maxH, 0, 0, 0, Math.PI - 0.52, 0, -0.25),
      );
    }
  } else {
    const isHeavy = unitType === 'laterjin_heavy_melee';
    const isMatchlock = unitType === 'ming_matchlock';
    const isMingArcher = (unitType as string) === 'ming_archer';
    const isShield = unitType === 'ming_shield_guard';
    const legsCol = isMing ? (isMatchlock ? 0x404750 : 0x5c4f3e) : 0x3b3833;
    const coatCol = isHeavy ? 0x546270 : isMing ? (isMatchlock ? 0xa43429 : 0x9b2e23) : 0x345173;
    const helmCol = isHeavy ? 0x6b7580 : isMing ? 0x6f7780 : 0x565f69;

    // Separate articulated left & right legs (swing in opposite phases in LOD1 vertex shader!)
    parts.push(makeLod1Limb(0.086, 0.056, 0.84, 4, 0.11, 0.42, 0, legsCol, maxH, 1));
    parts.push(makeLod1Limb(0.086, 0.056, 0.84, 4, -0.11, 0.42, 0, legsCol, maxH, -1));

    // Flared armor skirt / robe tasset (5-sided open frustum)
    parts.push(makeLod1Limb(0.185, 0.24, 0.4, 5, 0, 0.78, 0, coatCol, maxH, 0, 1));

    // Broad anatomical warrior torso (tapered shoulders to waist)
    parts.push(
      makeLod1Torso(
        isHeavy ? 0.275 : isMatchlock ? 0.22 : 0.25,
        isHeavy ? 0.185 : 0.16,
        0.175,
        0.54,
        5,
        0,
        0.92,
        0,
        coatCol,
        maxH,
        1,
      ),
    );

    // Pauldrons on armored infantry
    if (!isMatchlock && !isShield) {
      parts.push(
        finalizeLod1Part(new THREE.ConeGeometry(0.11, 0.14, 4, 1, true), 0.26, 1.36, 0, coatCol, maxH, 0, 1, 0, 0, 0, -0.45),
      );
      parts.push(
        finalizeLod1Part(new THREE.ConeGeometry(0.11, 0.14, 4, 1, true), -0.26, 1.36, 0, coatCol, maxH, 0, 1, 0, 0, 0, 0.45),
      );
    }

    // Articulated arms posed per weapon role
    if (isShield) {
      parts.push(makeLod1Limb(0.06, 0.044, 0.46, 4, 0.26, 1.14, 0.16, coatCol, maxH, 0, 1, 0, -0.78, 0, 0.15));
      parts.push(makeLod1Limb(0.06, 0.044, 0.46, 4, -0.26, 1.18, 0.14, coatCol, maxH, 0.6, 1, 0, -0.64, 0, -0.2));
    } else if (isMatchlock) {
      parts.push(makeLod1Limb(0.056, 0.042, 0.46, 4, 0.2, 1.18, 0.22, coatCol, maxH, 0, 1, 0, -1.05, -0.25));
      parts.push(makeLod1Limb(0.056, 0.042, 0.46, 4, -0.2, 1.18, 0.18, coatCol, maxH, 0, 1, 0, -0.92, 0.2));
    } else {
      parts.push(makeLod1Limb(0.06, 0.044, 0.46, 4, 0.26, 1.16, 0.14, coatCol, maxH, -0.5, 1, 0, -0.52, 0, 0.14));
      parts.push(makeLod1Limb(0.06, 0.044, 0.46, 4, -0.26, 1.16, 0.16, coatCol, maxH, 0.5, 1, 0, -0.68, 0, -0.14));
    }

    // Head
    parts.push(makeLod1Limb(0.088, 0.072, 0.19, 5, 0, 1.54, 0, skinCol, maxH));

    // Faction-authentic 3D helmet
    if (isMatchlock || isMingArcher) {
      const hatPts = [
        new THREE.Vector2(0.001, 0.19),
        new THREE.Vector2(0.125, 0.058),
        new THREE.Vector2(0.23, -0.01),
      ];
      parts.push(finalizeLod1Part(new THREE.LatheGeometry(hatPts, 7), 0, 1.58, 0, helmCol, maxH));
      parts.push(
        finalizeLod1Part(new THREE.ConeGeometry(0.032, 0.15, 3, 1, true), 0, 1.74, -0.05, crimsonCol, maxH, 0, 1, 0, -0.65),
      );
    } else if (isMing) {
      const helmPts = [
        new THREE.Vector2(0.001, 0.2),
        new THREE.Vector2(0.118, 0.05),
        new THREE.Vector2(0.16, 0.0),
      ];
      parts.push(finalizeLod1Part(new THREE.LatheGeometry(helmPts, 6), 0, 1.58, 0, helmCol, maxH));
      parts.push(
        finalizeLod1Part(new THREE.ConeGeometry(0.03, 0.14, 3, 1, true), 0, 1.76, -0.04, crimsonCol, maxH, 0, 1, 0, -0.55),
      );
    } else {
      // Later Jin conical helmet + fur-trimmed ear/neck guard + plume
      const jinPts = [
        new THREE.Vector2(0.001, 0.22),
        new THREE.Vector2(0.112, 0.075),
        new THREE.Vector2(0.132, 0.015),
      ];
      parts.push(finalizeLod1Part(new THREE.LatheGeometry(jinPts, 5), 0, 1.58, 0, helmCol, maxH));
      parts.push(makeLod1Limb(0.12, 0.148, 0.16, 4, 0, 1.52, -0.02, furCol, maxH));
      parts.push(
        finalizeLod1Part(
          new THREE.ConeGeometry(0.028, 0.14, 3, 1, true),
          0,
          1.78,
          -0.04,
          isHeavy ? crimsonCol : 0x262220,
          maxH,
          0,
          0,
          0,
          -0.55,
        ),
      );
    }

    // Distinct 3D Weapon / Shield silhouette
    if (unitType === 'ming_spearman') {
      parts.push(makeLod1Limb(0.017, 0.022, 3.1, 4, -0.28, 1.62, 0.24, woodCol, maxH, 0, 0, 0, 0.26));
      parts.push(
        finalizeLod1Part(new THREE.ConeGeometry(0.03, 0.34, 4, 1, true), -0.28, 3.22, 0.66, steelCol, maxH, 0, 0, 0, 0.26),
      );
      parts.push(
        finalizeLod1Part(new THREE.ConeGeometry(0.090, 0.30, 4, 1, true), -0.28, 2.98, 0.6, crimsonCol, maxH, 0, 1, 0, 0.26),
      );
    } else if (unitType === 'ming_shield_guard') {
      // 北方木皮铁边圆牌（深褐漆木 + 中心铁脐；2026-12-05 美术锁定 scale×1.28）
      const shPts = [
        new THREE.Vector2(0.001, 0.095),
        new THREE.Vector2(0.24, 0.054),
        new THREE.Vector2(0.4, 0.0),
      ];
      const shGeo = new THREE.LatheGeometry(shPts, 6);
      shGeo.scale(1.28, 1.28, 1.28);
      shGeo.rotateX(Math.PI * 0.5);
      shGeo.computeVertexNormals();
      parts.push(finalizeLod1Part(shGeo, 0.28, 1.06, 0.32, 0x7c4628, maxH, 0, 0, 0, -0.18, 0.28));
      parts.push(
        finalizeLod1Part(new THREE.ConeGeometry(0.113, 0.077, 4, 1, true), 0.3, 1.08, 0.42, darkIronCol, maxH, 0, 0, 0, Math.PI * 0.5 - 0.18, 0.28),
      );
      // Curved waist saber in right hand
      parts.push(makeLod1Blade(0.065, 0.036, 0.72, 0.08, -0.34, 1.08, 0.26, steelCol, maxH, 0.55));
    } else if (unitType === 'ming_matchlock') {
      // Curved walnut stock + long dark-iron barrel
      parts.push(makeLod1Limb(0.026, 0.042, 0.96, 4, -0.1, 1.24, 0.22, 0x6f4a2b, maxH, 0, 0, 0, Math.PI * 0.5 - 0.12));
      parts.push(makeLod1Limb(0.016, 0.02, 1.18, 4, -0.1, 1.27, 0.5, darkIronCol, maxH, 0, 0, 0, Math.PI * 0.5 - 0.12));
    } else if (isMingArcher) {
      // 1619 明军步营弓手：木反曲角弓 + 背/腰箭囊（严格明制）
      const bowCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, -0.56, -0.09),
        new THREE.Vector3(0, -0.32, 0.04),
        new THREE.Vector3(0, 0.0, 0.08),
        new THREE.Vector3(0, 0.32, 0.04),
        new THREE.Vector3(0, 0.56, -0.09),
      ]);
      parts.push(
        finalizeLod1Part(new THREE.TubeGeometry(bowCurve, 3, 0.018, 3, false), 0.3, 1.24, 0.3, woodCol, maxH, 0, 0, 0, 0.14),
      );
      parts.push(makeLod1Limb(0.062, 0.042, 0.44, 3, -0.22, 0.92, -0.1, 0x865d3b, maxH, 0, 0, 0, -0.5, 0, -0.24));
      parts.push(
        finalizeLod1Part(new THREE.ConeGeometry(0.052, 0.11, 3, 1, true), -0.27, 1.13, -0.2, 0xd8d0c0, maxH, 0, 0, 0, Math.PI - 0.5, 0, -0.24),
      );
    } else if (unitType === 'laterjin_archer') {
      // Recurve composite bow + hip quiver with white fletching
      const bowCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, -0.58, -0.09),
        new THREE.Vector3(0, -0.34, 0.04),
        new THREE.Vector3(0, 0.0, 0.08),
        new THREE.Vector3(0, 0.34, 0.04),
        new THREE.Vector3(0, 0.58, -0.09),
      ]);
      parts.push(
        finalizeLod1Part(new THREE.TubeGeometry(bowCurve, 3, 0.018, 3, false), 0.3, 1.24, 0.3, 0x8c653a, maxH, 0, 0, 0, 0.14),
      );
      parts.push(makeLod1Limb(0.062, 0.042, 0.44, 3, -0.22, 0.92, -0.1, 0x865d3b, maxH, 0, 0, 0, -0.5, 0, -0.24));
      parts.push(
        finalizeLod1Part(new THREE.ConeGeometry(0.052, 0.11, 3, 1, true), -0.27, 1.13, -0.2, 0xd8d0c0, maxH, 0, 0, 0, Math.PI - 0.5, 0, -0.24),
      );
    } else {
      // Later Jin Bayara heavy melee: chest mirror + long-handled broad heavy glaive (斩马大刀)
      parts.push(
        finalizeLod1Part(new THREE.ConeGeometry(0.085, 0.03, 5, 1, true), 0, 1.21, 0.17, brassCol, maxH, 0, 0, 0, Math.PI * 0.5),
      );
      parts.push(makeLod1Limb(0.022, 0.026, 1.65, 4, -0.3, 1.4, 0.24, 0x62472d, maxH, 0, 0, 0, 0.22));
      parts.push(makeLod1Blade(0.115, 0.045, 0.76, 0.09, -0.3, 2.18, 0.42, steelCol, maxH, 0.22));
    }
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error(`Failed to merge LOD1 geometry for ${unitType}`);
  }
  merged.computeBoundingSphere();
  return merged;
}

/**
 * 程序化生成 512×512 四方向远景精灵图集（8 列兵种 × 4 行朝向：0=正面, 1=右侧, 2=背面, 3=左侧）
 * 严格符合 1619 明代与后金服饰剪影（无任何马铠、无后期清廷装束）。
 */
function createLod2UnitAtlasTexture(): THREE.CanvasTexture {
  const width = 512;
  const height = 512;
  const colW = 64;
  const rowH = 128;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.clearRect(0, 0, width, height);

    const drawFrontBackMan = (
      cx: number,
      coat: string,
      helm: string,
      pants: string,
      topY: number,
      scale = 1.0,
    ) => {
      ctx.fillStyle = pants;
      ctx.fillRect(cx - 7 * scale, topY + 34 * scale, 6 * scale, 26 * scale);
      ctx.fillRect(cx + 1 * scale, topY + 34 * scale, 6 * scale, 26 * scale);
      ctx.fillStyle = coat;
      ctx.fillRect(cx - 10 * scale, topY + 13 * scale, 20 * scale, 23 * scale);
      ctx.fillStyle = helm;
      ctx.beginPath();
      ctx.arc(cx, topY + 7 * scale, 7.2 * scale, Math.PI, 0);
      ctx.lineTo(cx + 9 * scale, topY + 12 * scale);
      ctx.lineTo(cx - 9 * scale, topY + 12 * scale);
      ctx.closePath();
      ctx.fill();
    };

    const drawSideMan = (
      cx: number,
      dir: 1 | -1,
      coat: string,
      helm: string,
      pants: string,
      topY: number,
      scale = 1.0,
    ) => {
      ctx.fillStyle = pants;
      ctx.fillRect(cx - 4 * scale, topY + 34 * scale, 8 * scale, 26 * scale);
      ctx.fillStyle = coat;
      ctx.fillRect(cx - 7 * scale, topY + 13 * scale, 14 * scale, 23 * scale);
      ctx.fillStyle = helm;
      ctx.beginPath();
      ctx.arc(cx + dir * 1 * scale, topY + 7 * scale, 6.8 * scale, Math.PI, 0);
      ctx.lineTo(cx + 7 * scale, topY + 12 * scale);
      ctx.lineTo(cx - 7 * scale, topY + 12 * scale);
      ctx.closePath();
      ctx.fill();
    };

    const drawSideHorse = (
      cx: number,
      y0: number,
      dir: 1 | -1,
      bodyCol: string,
      legCol: string,
    ) => {
      ctx.fillStyle = legCol;
      ctx.fillRect(cx - 16, y0 + 86, 5, 34);
      ctx.fillRect(cx - 8, y0 + 86, 5, 34);
      ctx.fillRect(cx + 4, y0 + 86, 5, 34);
      ctx.fillRect(cx + 12, y0 + 86, 5, 34);
      ctx.fillStyle = bodyCol;
      ctx.beginPath();
      ctx.ellipse(cx, y0 + 77, 21, 12, 0, 0, Math.PI * 2);
      ctx.fill();
      // 无马铠马颈与头（按左右侧面朝向）
      ctx.beginPath();
      ctx.moveTo(cx + dir * 11, y0 + 74);
      ctx.lineTo(cx + dir * 22, y0 + 48);
      ctx.lineTo(cx + dir * 29, y0 + 54);
      ctx.lineTo(cx + dir * 20, y0 + 80);
      ctx.closePath();
      ctx.fill();
    };

    const drawFrontBackHorse = (
      cx: number,
      y0: number,
      isFront: boolean,
      bodyCol: string,
      legCol: string,
    ) => {
      ctx.fillStyle = legCol;
      ctx.fillRect(cx - 9, y0 + 82, 5, 38);
      ctx.fillRect(cx + 4, y0 + 82, 5, 38);
      ctx.fillStyle = bodyCol;
      ctx.beginPath();
      ctx.ellipse(cx, y0 + 74, 12, 16, 0, 0, Math.PI * 2);
      ctx.fill();
      if (isFront) {
        ctx.fillRect(cx - 5, y0 + 48, 10, 22);
      } else {
        ctx.fillStyle = '#241c16';
        ctx.fillRect(cx - 3, y0 + 76, 6, 26);
      }
    };

    // viewRow: 0=正面, 1=右侧, 2=背面, 3=左侧
    for (let viewRow = 0; viewRow < 4; viewRow++) {
      const y0 = viewRow * rowH;
      const isSide = viewRow === 1 || viewRow === 3;
      const sideDir: 1 | -1 = viewRow === 1 ? 1 : -1;
      const isBack = viewRow === 2;

      for (let u = 0; u < UNIT_TYPES.length; u++) {
        const ut = UNIT_TYPES[u];
        const cx = u * colW + colW * 0.5;
        const isCav = ut === 'ming_cavalry' || ut === 'laterjin_cavalry';

        if (!isCav) {
          const isMing = ut.startsWith('ming_');
          const coat =
            ut === 'laterjin_heavy_melee'
              ? '#46505c'
              : isMing
                ? '#9e2c22'
                : '#2f4e73';
          const helm =
            ut === 'laterjin_heavy_melee'
              ? '#c89748'
              : isMing
                ? '#7d858e'
                : '#565e68';
          const pants = isMing ? '#3a332d' : '#2a3038';
          const manScale = ut === 'laterjin_heavy_melee' ? 1.06 : 1.0;
          const manTop = y0 + (ut === 'laterjin_heavy_melee' ? 54 : 58);

          if (isSide) {
            drawSideMan(cx, sideDir, coat, helm, pants, manTop, manScale);
          } else {
            drawFrontBackMan(cx, coat, helm, pants, manTop, manScale);
          }

          if (ut === 'ming_spearman') {
            const sx = isSide ? cx + sideDir * 9 : isBack ? cx - 11 : cx + 11;
            ctx.strokeStyle = '#785a38';
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(sx, y0 + 118);
            ctx.lineTo(sx + (isSide ? sideDir * 4 : 2), y0 + 12);
            ctx.stroke();
            ctx.fillStyle = '#d3d9df';
            ctx.fillRect(sx - 1 + (isSide ? sideDir * 4 : 0), y0 + 6, 4, 9);
          } else if (ut === 'ming_shield_guard') {
            // C9：北方边军深褐木皮包铁圆牌（非浅黄南兵藤牌）
            ctx.fillStyle = '#6e3c24';
            if (isSide) {
              ctx.fillRect(cx + sideDir * 7 - 3, y0 + 72, 6, 24);
            } else {
              ctx.beginPath();
              ctx.arc(isBack ? cx + 8 : cx - 8, y0 + 84, isBack ? 10 : 13, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = '#3d434a';
              ctx.lineWidth = 2.2;
              ctx.stroke();
            }
          } else if (ut === 'ming_matchlock') {
            ctx.strokeStyle = '#4a3522';
            ctx.lineWidth = 3;
            ctx.beginPath();
            if (isSide) {
              ctx.moveTo(cx - sideDir * 4, y0 + 84);
              ctx.lineTo(cx + sideDir * 24, y0 + 68);
            } else {
              ctx.moveTo(cx - 8, y0 + 86);
              ctx.lineTo(cx + (isBack ? 16 : 24), y0 + 62);
            }
            ctx.stroke();
          } else if ((ut as string) === 'ming_archer') {
            ctx.strokeStyle = '#9c7844';
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            const bowX = isSide ? cx + sideDir * 10 : cx - 11;
            ctx.arc(bowX, y0 + 78, 15, Math.PI * 0.65, Math.PI * 1.35);
            ctx.stroke();
          } else if (ut === 'laterjin_archer') {
            ctx.strokeStyle = '#9c7844';
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            const bowX = isSide ? cx + sideDir * 10 : cx - 11;
            ctx.arc(bowX, y0 + 78, 15, Math.PI * 0.65, Math.PI * 1.35);
            ctx.stroke();
          } else if (ut === 'laterjin_heavy_melee') {
            const wx = isSide ? cx + sideDir * 10 : isBack ? cx - 12 : cx + 12;
            ctx.strokeStyle = '#64482e';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(wx, y0 + 118);
            ctx.lineTo(wx + (isSide ? sideDir * 3 : 3), y0 + 22);
            ctx.stroke();
            ctx.fillStyle = '#cfd6de';
            ctx.fillRect(wx - 1 + (isSide ? sideDir * 3 : 0), y0 + 14, 6, 16);
          }
        } else {
          const isMing = ut === 'ming_cavalry';
          const hBody = isMing ? '#6f4b32' : '#4d3a2c';
          const hLeg = isMing ? '#523622' : '#382a20';
          const coat = isMing ? '#9e2e24' : '#2f4e73';
          const helm = isMing ? '#7d858e' : '#c29244';
          const pants = isMing ? '#3a332d' : '#2a3038';

          if (isSide) {
            drawSideHorse(cx, y0, sideDir, hBody, hLeg);
            drawSideMan(cx - sideDir, sideDir, coat, helm, pants, y0 + 26, 0.84);
          } else {
            drawFrontBackHorse(cx, y0, !isBack, hBody, hLeg);
            drawFrontBackMan(cx, coat, helm, pants, y0 + 24, 0.84);
          }

          if (isMing) {
            const lx = isSide ? cx + sideDir * 8 : isBack ? cx - 10 : cx + 10;
            ctx.strokeStyle = '#7a5a3a';
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.moveTo(lx, y0 + 82);
            ctx.lineTo(lx + (isSide ? sideDir * 6 : 6), y0 + 6);
            ctx.stroke();
          } else {
            ctx.strokeStyle = '#a4804a';
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            const bx = isSide ? cx + sideDir * 9 : cx - 10;
            ctx.arc(bx, y0 + 48, 12, Math.PI * 0.65, Math.PI * 1.35);
            ctx.stroke();
          }
        }
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.flipY = true;
  tex.needsUpdate = true;
  return tex;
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

interface BakedMeshRecord {
  mesh: THREE.Mesh;
  localPos: Float32Array;
  isThinSheet: boolean;
}

/**
 * 烘焙当前骨骼姿态为合并几何，并记录有序可见网格清单，供后续 19 帧零分配直接矩阵变换写入 VAT：
 *  - color（贴图均色 + 高度 AO + 顶底微腔体）
 *  - aRoughMetal（粗糙度、金属度）
 *  - aPartMask（队色掩码、战马毛皮掩码、微晃权重、上身扭转区）
 */
function bakeRigToMergedGeometry(
  root: THREE.Object3D,
  maxHeight: number,
): { merged: THREE.BufferGeometry; records: BakedMeshRecord[] } {
  root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  const records: BakedMeshRecord[] = [];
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

    let workingSrc = srcGeo;
    let clonedForNormal = false;
    if (!srcGeo.attributes.normal) {
      workingSrc = srcGeo.clone();
      workingSrc.computeVertexNormals();
      clonedForNormal = true;
    }
    const nonIdx = workingSrc.index ? workingSrc.toNonIndexed() : workingSrc.clone();
    if (clonedForNormal) workingSrc.dispose();

    const localPos = new Float32Array((nonIdx.attributes.position as THREE.BufferAttribute).array as Float32Array);
    const isThinSheet = srcGeo.userData?.isThinSheet === true;
    records.push({ mesh: obj, localPos, isThinSheet });

    nonIdx.applyMatrix4(obj.matrixWorld);

    const attrNames = Object.keys(nonIdx.attributes);
    for (const name of attrNames) {
      if (name !== 'position' && name !== 'normal') {
        nonIdx.deleteAttribute(name);
      }
    }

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
  return { merged, records };
}

/**
 * 为单一 (unitType, weaponState) 构造固定 20 帧动画快照：
 *  0      : idle
 *  1..4   : march (4)
 *  5..8   : melee (4)
 *  9..12  : charge (4)
 *  13..16 : rout (4)
 *  17     : aim / brace
 *  18     : fire / hit_stagger
 *  19     : reload / draw_saber / hit_stagger
 */
function buildVat20Frames(unitType: UnitType, weaponState: 0 | 1): SoldierSnapshot[] {
  const isCav = isCavalryUnit(unitType);
  const ranged =
    unitType === 'ming_matchlock' ||
    unitType === 'laterjin_archer' ||
    unitType === 'laterjin_cavalry' ||
    (unitType as string) === 'ming_archer';

  const walkPeriod = (Math.PI * 2) / 6.6;
  const runPeriod = (Math.PI * 2) / 11.2;
  const trotPeriod = (Math.PI * 2) / 7.2;
  const gallopPeriod = (Math.PI * 2) / 10.5;

  const frames: SoldierSnapshot[] = new Array(VAT_FRAME_COUNT);

  // 0: idle
  frames[0] = buildSnapshotForAnim(unitType, 'idle', 0.2, 0, false, weaponState);

  // 1..4: march (对 laterjin_cavalry: w=0 为奔马驰射持弓姿态，w=1 为举刀推进)
  for (let k = 0; k < 4; k++) {
    if (unitType === 'laterjin_cavalry') {
      frames[1 + k] = buildSnapshotForAnim(
        unitType,
        weaponState === 1 ? 'charge' : 'aim',
        (k / 4) * gallopPeriod,
        1.15,
        false,
        weaponState,
      );
    } else if (isCav) {
      frames[1 + k] = buildSnapshotForAnim(
        unitType,
        'march',
        (k / 4) * trotPeriod,
        1.0,
        false,
        weaponState,
      );
    } else {
      frames[1 + k] = buildSnapshotForAnim(
        unitType,
        'march',
        (k / 4) * walkPeriod,
        1.0,
        false,
        weaponState,
      );
    }
  }

  // 5..8: melee (4 非均匀停止帧)
  for (let k = 0; k < 4; k++) {
    const stop = MELEE_TIME_STOPS[k] ?? 0;
    frames[5 + k] = buildSnapshotForAnim(
      unitType,
      'melee',
      stop * MELEE_CYCLE_SEC,
      isCav ? 0.8 : 0,
      true,
      weaponState,
    );
  }

  // 9..12: charge (4)
  for (let k = 0; k < 4; k++) {
    frames[9 + k] = buildSnapshotForAnim(
      unitType,
      'charge',
      (k / 4) * (isCav ? gallopPeriod : runPeriod),
      isCav ? 1.4 : 1.2,
      false,
      weaponState,
    );
  }

  // 13..16: rout (4)
  for (let k = 0; k < 4; k++) {
    frames[13 + k] = buildSnapshotForAnim(
      unitType,
      'rout',
      (k / 4) * (isCav ? gallopPeriod : runPeriod),
      isCav ? 1.35 : 1.25,
      false,
      weaponState,
    );
  }

  // 17..19: 专态单帧
  if (unitType === 'laterjin_cavalry') {
    frames[17] = buildSnapshotForAnim(unitType, 'aim', 0.1, 1.15, false, weaponState);
    frames[18] = buildSnapshotForAnim(unitType, 'fire', 0.05, 1.15, false, weaponState);
    frames[19] = buildSnapshotForAnim(
      unitType,
      weaponState === 1 ? 'draw_saber' : 'reload',
      0.35,
      1.15,
      false,
      weaponState,
    );
  } else if (ranged) {
    frames[17] = buildSnapshotForAnim(unitType, 'aim', 0.2, 0, false, weaponState);
    frames[18] = buildSnapshotForAnim(unitType, 'fire', 0.05, 0, false, weaponState);
    frames[19] = buildSnapshotForAnim(
      unitType,
      weaponState === 1 ? 'draw_saber' : 'reload',
      0.3,
      0,
      false,
      weaponState,
    );
  } else if (unitType === 'ming_cavalry') {
    frames[17] = buildSnapshotForAnim(unitType, 'idle', 0.2, 0, false, weaponState);
    frames[18] = buildSnapshotForAnim(unitType, 'hit_stagger', 0.1, 0, false, weaponState);
    frames[19] = buildSnapshotForAnim(unitType, 'hit_stagger', 0.1, 0, false, weaponState);
  } else {
    frames[17] = buildSnapshotForAnim(unitType, 'brace', 0.2, 0, false, weaponState);
    frames[18] = buildSnapshotForAnim(unitType, 'hit_stagger', 0.1, 0, false, weaponState);
    frames[19] = buildSnapshotForAnim(unitType, 'hit_stagger', 0.1, 0, false, weaponState);
  }

  return frames;
}

function stabilizeRigVisibilityForVat(rig: SoldierRig, weaponState: 0 | 1): void {
  if (rig.drawnArrow) rig.drawnArrow.visible = false;
  if (rig.emberSprite) rig.emberSprite.visible = false;
  const wantSaber = weaponState === 1;
  if (rig.meleeSaber) rig.meleeSaber.visible = wantSaber;
  if (rig.bowGroup) rig.bowGroup.visible = !wantSaber;
  if (rig.sheathedSaberHilt) rig.sheathedSaberHilt.visible = !wantSaber;
  if (rig.stowedBowTips) rig.stowedBowTips.visible = wantSaber;
}

function bakeVatUnitMesh(
  rig: SoldierRig,
  unitType: UnitType,
  weaponState: 0 | 1,
  maxHeight: number,
  packBothWeapons: boolean,
): {
  baseGeo: THREE.BufferGeometry;
  vatTexture: THREE.DataTexture;
  rowsPerFrame: number;
} {
  const frames = buildVat20Frames(unitType, weaponState);
  settleRigPose(rig, frames[0]);
  stabilizeRigVisibilityForVat(rig, weaponState);
  // Both banks use one body and the union of the bow and saber attachment vertices.
  if (packBothWeapons) {
    for (const part of [rig.bowGroup, rig.meleeSaber, rig.sheathedSaberHilt, rig.stowedBowTips]) {
      if (part) part.visible = true;
    }
    frames.push(...buildVat20Frames(unitType, 1));
  }
  const { merged: baseGeo, records } = bakeRigToMergedGeometry(rig.root, maxHeight);
  const vCount = baseGeo.attributes.position.count;

  const vIds = new Float32Array(vCount);
  for (let i = 0; i < vCount; i++) vIds[i] = i;
  baseGeo.setAttribute('aVertexId', new THREE.BufferAttribute(vIds, 1));

  const rowsPerFrame = Math.max(1, Math.ceil(vCount / VAT_ROW_WIDTH));
  const totalHeight = rowsPerFrame * frames.length;
  const texData = new Float32Array(VAT_ROW_WIDTH * totalHeight * 4);

  // 零几何拷贝快速逐帧矩阵变换：严格保持 20 帧顶点数与顺序 100% 一致，启动烘焙提速 ~8x
  const writePoseRecordsToData = (frameIdx: number) => {
    rig.root.updateMatrixWorld(true);
    const rowBase = frameIdx * rowsPerFrame;
    let vCursor = 0;

    for (let r = 0; r < records.length; r++) {
      const rec = records[r];
      if (packBothWeapons) {
        let part: THREE.Object3D | null = rec.mesh;
        while (part && part.visible) part = part.parent;
        if (part) {
          // Unwritten RGBA = (0,0,0,0). The shader collapses the whole inactive triangle.
          vCursor += (rec.localPos.length / 3) * (rec.isThinSheet ? 2 : 1);
          continue;
        }
      }
      const m = rec.mesh.matrixWorld.elements;
      const m0 = m[0], m1 = m[1], m2 = m[2];
      const m4 = m[4], m5 = m[5], m6 = m[6];
      const m8 = m[8], m9 = m[9], m10 = m[10];
      const m12 = m[12], m13 = m[13], m14 = m[14];
      const lp = rec.localPos;
      const origVerts = lp.length / 3;

      for (let i = 0; i < origVerts; i++) {
        const p = i * 3;
        const lx = lp[p];
        const ly = lp[p + 1];
        const lz = lp[p + 2];
        const ty = rowBase + (vCursor >> 10);
        const tx = vCursor & (VAT_ROW_WIDTH - 1);
        const outIdx = (ty * VAT_ROW_WIDTH + tx) * 4;
        texData[outIdx] = m0 * lx + m4 * ly + m8 * lz + m12;
        texData[outIdx + 1] = m1 * lx + m5 * ly + m9 * lz + m13;
        texData[outIdx + 2] = m2 * lx + m6 * ly + m10 * lz + m14;
        texData[outIdx + 3] = 1;
        vCursor++;
      }

      if (rec.isThinSheet) {
        for (let tri = 0; tri < origVerts; tri += 3) {
          // 背面三角形顶点顺序：(tri, tri + 2, tri + 1)
          const idxOrder0 = tri * 3;
          const idxOrder1 = (tri + 2) * 3;
          const idxOrder2 = (tri + 1) * 3;

          for (let k = 0; k < 3; k++) {
            const p = k === 0 ? idxOrder0 : k === 1 ? idxOrder1 : idxOrder2;
            const lx = lp[p];
            const ly = lp[p + 1];
            const lz = lp[p + 2];
            const ty = rowBase + (vCursor >> 10);
            const tx = vCursor & (VAT_ROW_WIDTH - 1);
            const outIdx = (ty * VAT_ROW_WIDTH + tx) * 4;
            texData[outIdx] = m0 * lx + m4 * ly + m8 * lz + m12;
            texData[outIdx + 1] = m1 * lx + m5 * ly + m9 * lz + m13;
            texData[outIdx + 2] = m2 * lx + m6 * ly + m10 * lz + m14;
            texData[outIdx + 3] = 1;
            vCursor++;
          }
        }
      }
    }
  };

  for (let f = 0; f < frames.length; f++) {
    if (f > 0) settleRigPose(rig, frames[f]);
    stabilizeRigVisibilityForVat(rig, f >= VAT_FRAME_COUNT ? 1 : weaponState);
    writePoseRecordsToData(f);
  }

  const vatTexture = new THREE.DataTexture(
    texData,
    VAT_ROW_WIDTH,
    totalHeight,
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  vatTexture.minFilter = THREE.NearestFilter;
  vatTexture.magFilter = THREE.NearestFilter;
  vatTexture.generateMipmaps = false;
  vatTexture.flipY = false;
  vatTexture.colorSpace = THREE.NoColorSpace;
  vatTexture.needsUpdate = true;

  return { baseGeo, vatTexture, rowsPerFrame };
}

/**
 * 战役 10 个 VAT 批次，校场保留原有 11 个批次。中远景共用 LOD1 与 LOD2。
 */
export class InstancedArmyRenderer {
  public readonly group = new THREE.Group();
  private readonly detailTexture: THREE.DataTexture;
  private readonly sharedUniforms = {
    uTime: { value: 0 },
    uDetailMap: { value: null as THREE.Texture | null },
  };

  private readonly vatSlots: VatMeshSlot[] = [];
  private readonly standard = createCampaignCommandStandard();
  private readonly valleyFogEnabledUniform = { value: 1.0 };
  private castShadowEnabled = false;
  private readonly initColor = new THREE.Color(1, 1, 1);
  private readonly initMat = new THREE.Matrix4();

  // LOD1 极简低模（7 兵种 = 7 DrawCalls，零 Morph、MeshLambertMaterial）
  private readonly lod1Material: THREE.MeshLambertMaterial;
  private readonly lod1Materials: (THREE.Material | THREE.Material[])[] = new Array(UNIT_TYPES.length);
  private readonly lod1Meshes: THREE.InstancedMesh[] = new Array(UNIT_TYPES.length);
  private readonly lod1AnimAttrs: THREE.InstancedBufferAttribute[] = new Array(UNIT_TYPES.length);
  private readonly lod1Counts = new Int32Array(UNIT_TYPES.length);
  private readonly lod1Capacities = new Int32Array(UNIT_TYPES.length).fill(INITIAL_LOD1_CAPACITY);
  private readonly lod1TimeUniform = { value: 0 };
  private readonly officialLod1Units = new Set<UnitType>();
  private disposed = false;

  // LOD2 远景 4 向图集合批公告牌（全军 1 DrawCall）
  private readonly lod2AtlasTexture: THREE.CanvasTexture;
  private readonly lod2Geo: THREE.InstancedBufferGeometry;
  private readonly lod2Mat: THREE.ShaderMaterial;
  private readonly lod2Mesh: THREE.Mesh;
  private lod2PosScaleAttr: THREE.InstancedBufferAttribute;
  private lod2MetaAttr: THREE.InstancedBufferAttribute;
  private lod2Capacity = INITIAL_LOD2_CAPACITY;
  private lod2Count = 0;

  // 脚底接地接触影 InstancedMesh（1 DrawCall）
  private readonly shadowTexture: THREE.CanvasTexture;
  private readonly shadowMaterial: THREE.MeshBasicMaterial;
  private readonly shadowGeo: THREE.PlaneGeometry;
  private shadowMesh: THREE.InstancedMesh;
  private shadowCapacity = INITIAL_SHADOW_CAPACITY;

  // 明军车营·佛郎机炮车独立实例化桶（仅演武校场 count > 0 时绘制，萨尔浒 0 DC）
  private readonly wagonGeo: THREE.BufferGeometry;
  private readonly wagonMat: THREE.MeshStandardMaterial;
  private readonly wagonMesh: THREE.InstancedMesh;
  private wagonCount = 0;

  // LOD 距离阈值与实例预算（高空战术视角全程保持真 3D 实例化模型，彻底消除 2D 缩略图）
  private lod0DistSq = 74 * 74;
  private lod1DistSq = 560 * 560;
  private maxLod0 = 680;
  private maxLod1 = 8000;
  private maxContactShadows = 1200;
  private contactShadowDistSq = 110 * 110;

  // 视锥剔除缓存
  private readonly frustum = new THREE.Frustum();
  private readonly projScreenMatrix = new THREE.Matrix4();
  private readonly cullSphere = new THREE.Sphere(new THREE.Vector3(), 4.5);
  private camX = 0;
  private camY = 0;
  private camZ = 0;
  private lodStats: ArmyLodStats = { lod0: 0, lod1: 0, lod2: 0, culled: 0 };

  // 零 GC 插值映射与平滑死亡倒地状态跟踪（初始容量 8,192）
  private prevKeyToSlot = new Int32Array(INITIAL_TRACKER_CAPACITY).fill(-1);
  private seenAlive = new Uint8Array(INITIAL_TRACKER_CAPACITY);
  private deathTimers = new Float32Array(INITIAL_TRACKER_CAPACITY).fill(-1);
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

  constructor(private readonly textures: AssetTextureSet, private scenario: ScenarioId = 'sarhu') {
    this.group.name = 'instanced_army_layer';
    this.detailTexture = createArmyDetailTexture();
    this.sharedUniforms.uDetailMap.value = this.detailTexture;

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

    this.wagonGeo = createMingWagonArtilleryGeometry();
    this.wagonMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.16,
      side: THREE.FrontSide,
    });
    this.wagonMat.customProgramCacheKey = () => 'sarhu_army_wagon_vfog_v1';
    this.wagonMat.onBeforeCompile = (shader) => {
      injectValleyHeightFogShader(shader, this.valleyFogEnabledUniform);
    };
    this.wagonMesh = new THREE.InstancedMesh(this.wagonGeo, this.wagonMat, MAX_WAGON_INSTANCES);
    this.wagonMesh.name = 'ming_wagon_artillery_instanced';
    this.wagonMesh.frustumCulled = false;
    this.wagonMesh.castShadow = this.castShadowEnabled;
    this.wagonMesh.receiveShadow = true;
    this.wagonMesh.setMatrixAt(0, this.initMat);
    this.wagonMesh.setColorAt(0, this.initColor);
    if (this.wagonMesh.instanceColor) this.wagonMesh.instanceColor.needsUpdate = true;
    this.wagonMesh.count = 0;
    this.wagonMesh.visible = false;
    this.group.add(this.wagonMesh);

    this.valleyFogEnabledUniform.value = this.scenario === 'sarhu' ? 1.0 : 0.0;
    this.buildVatSlots();
    if (this.scenario === 'sarhu') this.group.add(this.standard.mesh);

    // 初始化 LOD1（7 兵种真 3D 雕刻低模 InstancedMesh，零 Morph、MeshLambertMaterial + 步态/奔马/拼杀顶点动画 + 4 马毛色 + 队色微变）
    this.lod1Material = new THREE.MeshLambertMaterial({
      vertexColors: true,
      side: THREE.FrontSide,
    });
    this.lod1Material.customProgramCacheKey = () => 'sarhu_army_lod1_v3';
    this.lod1Material.onBeforeCompile = (shader) => {
      injectValleyHeightFogShader(shader, this.valleyFogEnabledUniform);
      shader.uniforms.uTime = this.lod1TimeUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <color_pars_vertex>',
          `#include <color_pars_vertex>
attribute vec4 aLod1Params;
attribute vec3 aLod1Part;
uniform float uTime;
varying vec4 vLod1Params;
varying vec3 vLod1Part;
varying vec3 vLod1ViewPos;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vLod1Params = aLod1Params;
vLod1Part = aLod1Part;
float lod1Mode = aLod1Params.y;
if (lod1Mode > 0.5) {
  float isFast = step(1.5, lod1Mode) * (1.0 - step(2.5, lod1Mode));
  float isMelee = step(2.5, lod1Mode);
  float freq = mix(6.8, 10.6, isFast);
  float phase = uTime * mix(freq, 6.2, isMelee) + aLod1Params.x * 6.2831853;
  float sP = sin(phase);
  if (isMelee > 0.5) {
    float upperW = smoothstep(0.85, 1.6, transformed.y);
    transformed.z += sP * 0.11 * upperW;
    transformed.x += cos(phase) * 0.05 * upperW * aLod1Part.x;
  } else {
    float bobAmp = mix(0.055, 0.095, isFast);
    transformed.y += abs(sP) * bobAmp;
    if (isFast > 0.5 && transformed.y > 0.92) {
      transformed.z += (transformed.y - 0.92) * 0.13;
    }
    if (abs(aLod1Part.x) > 0.05) {
      float pivotY = aLod1Part.z > 0.5 ? 1.02 : 0.86;
      if (transformed.y < pivotY) {
        float swingAmp = mix(0.32, 0.56, isFast);
        transformed.z += (pivotY - transformed.y) * sP * swingAmp * aLod1Part.x;
      } else {
        transformed.z += sP * 0.14 * aLod1Part.x;
      }
    }
  }
}`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
vLod1ViewPos = -mvPosition.xyz;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <color_pars_fragment>',
          `#include <color_pars_fragment>
varying vec4 vLod1Params;
varying vec3 vLod1Part;
varying vec3 vLod1ViewPos;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
if (vLod1Part.z > 0.5) {
  int hv = int(floor(vLod1Params.w));
  vec3 horseTint = vec3(0.76, 0.58, 0.44);
  if (hv == 1) horseTint = vec3(0.38, 0.32, 0.28);
  else if (hv == 2) horseTint = vec3(0.96, 0.66, 0.43);
  else if (hv >= 3) horseTint = vec3(0.92, 0.90, 0.88);
  vec3 baseH = hv >= 3 ? vec3(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)) * 1.18) : diffuseColor.rgb;
  diffuseColor.rgb = baseH * horseTint;
} else if (vLod1Part.y > 0.5) {
  float hueShift = (fract(vLod1Params.w) - 0.5) * 0.16;
  diffuseColor.rgb *= vec3(1.0 + hueShift, 1.0 - abs(hueShift) * 0.25, 1.0 - hueShift);
}
diffuseColor.rgb *= vLod1Params.z;`,
        )
        .replace(
          '#include <opaque_fragment>',
          `float lod1Fresnel = pow(1.0 - saturate(dot(normal, normalize(vLod1ViewPos))), 3.0);
outgoingLight += vec3(0.76, 0.72, 0.65) * lod1Fresnel * 0.14;
#include <opaque_fragment>`,
        );
    };

    for (let u = 0; u < UNIT_TYPES.length; u++) {
      const unitType = UNIT_TYPES[u];
      const geo = buildLod1UnitGeometry(unitType);
      const animAttr = new THREE.InstancedBufferAttribute(
        new Float32Array(INITIAL_LOD1_CAPACITY * 4),
        4,
      );
      animAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aLod1Params', animAttr);

      const mesh = new THREE.InstancedMesh(geo, this.lod1Material, INITIAL_LOD1_CAPACITY);
      mesh.name = `army_lod1_${unitType}`;
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.setMatrixAt(0, this.initMat);
      mesh.count = 0;

      this.lod1Materials[u] = this.lod1Material;
      this.lod1Meshes[u] = mesh;
      this.lod1AnimAttrs[u] = animAttr;
      this.group.add(mesh);
    }

    // 初始化 LOD2（全 7 兵种 4 向图集合批为 1 个 Y 轴竖直公告牌 DrawCall）
    this.lod2AtlasTexture = createLod2UnitAtlasTexture();
    const baseQuad = new THREE.PlaneGeometry(1, 1);
    baseQuad.translate(0, 0.5, 0);
    this.lod2Geo = new THREE.InstancedBufferGeometry();
    this.lod2Geo.index = baseQuad.index;
    this.lod2Geo.attributes.position = baseQuad.attributes.position;
    this.lod2Geo.attributes.uv = baseQuad.attributes.uv;
    this.lod2Geo.instanceCount = 0;

    this.lod2PosScaleAttr = new THREE.InstancedBufferAttribute(
      new Float32Array(INITIAL_LOD2_CAPACITY * 4),
      4,
    );
    this.lod2MetaAttr = new THREE.InstancedBufferAttribute(
      new Float32Array(INITIAL_LOD2_CAPACITY * 4),
      4,
    );
    this.lod2PosScaleAttr.setUsage(THREE.DynamicDrawUsage);
    this.lod2MetaAttr.setUsage(THREE.DynamicDrawUsage);
    this.lod2Geo.setAttribute('aPosScale', this.lod2PosScaleAttr);
    this.lod2Geo.setAttribute('aMeta', this.lod2MetaAttr);

    this.lod2Mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uAtlas: { value: this.lod2AtlasTexture },
          uTime: this.lod1TimeUniform,
        },
      ]),
      fog: true,
      transparent: false,
      depthWrite: true,
      side: THREE.DoubleSide,
      toneMapped: true,
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        attribute vec4 aPosScale;
        attribute vec4 aMeta;
        uniform float uTime;
        varying vec2 vUv;
        varying float vTint;
        void main() {
          vec2 toCam = cameraPosition.xz - aPosScale.xz;
          float camLen = length(toCam);
          vec2 dirCam = camLen > 0.001 ? toCam / camLen : vec2(0.0, 1.0);
          float facing = aMeta.z;
          vec2 fwd = vec2(sin(facing), cos(facing));
          vec2 rightV = vec2(fwd.y, -fwd.x);
          float dF = dot(dirCam, fwd);
          float dR = dot(dirCam, rightV);
          float viewRow = dF >= 0.7071 ? 0.0 : (dF <= -0.7071 ? 2.0 : (dR >= 0.0 ? 1.0 : 3.0));
          float uvRow = 3.0 - viewRow;
          vUv = vec2((aMeta.x + uv.x) / 8.0, (uvRow + uv.y) / 4.0);
          vTint = aMeta.y;
          vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          float h = abs(aPosScale.w);
          float moving = aPosScale.w > 0.0 ? 1.0 : 0.0;
          float phase = fract(aPosScale.x * 0.37 + aPosScale.z * 0.53);
          float bob = moving > 0.5 ? abs(sin(uTime * 7.2 + phase * 6.2831853)) * 0.08 : 0.0;
          vec3 worldPos = aPosScale.xyz + camRight * (position.x * aMeta.w) + vec3(0.0, position.y * h + bob, 0.0);
          vec4 mvPosition = modelViewMatrix * vec4(worldPos, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        uniform sampler2D uAtlas;
        varying vec2 vUv;
        varying float vTint;
        void main() {
          vec4 tex = texture2D(uAtlas, vUv);
          if (tex.a < 0.42) discard;
          gl_FragColor = vec4(tex.rgb * vTint, 1.0);
          #include <fog_fragment>
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.lod2Mesh = new THREE.Mesh(this.lod2Geo, this.lod2Mat);
    this.lod2Mesh.name = 'army_lod2_billboards';
    this.lod2Mesh.frustumCulled = false;
    this.lod2Mesh.userData.excludeFromAO = true;
    this.group.add(this.lod2Mesh);
  }

  private buildVatSlots(): void {
    const slotDefs: { unitType: UnitType; weaponState: 0 | 1 }[] = [
      ...UNIT_TYPES.map((unitType) => ({ unitType, weaponState: 0 as const })),
      { unitType: 'laterjin_archer', weaponState: 1 },
      { unitType: 'laterjin_cavalry', weaponState: 1 },
    ];

    const campaign = this.scenario === 'sarhu';
    if (!campaign) slotDefs.push({ unitType: 'ming_archer', weaponState: 1 });

    for (let sIdx = 0; sIdx < slotDefs.length; sIdx++) {
      const def = slotDefs[sIdx];
      const maxH = isCavalryUnit(def.unitType) ? 2.4 : 1.75;
      const rig = createSoldierRig(def.unitType, 0, this.textures, campaign ? 'campaign' : 'army');
      const packBothWeapons = campaign && def.unitType === 'ming_archer';
      const { baseGeo, vatTexture, rowsPerFrame } = bakeVatUnitMesh(
        rig,
        def.unitType,
        def.weaponState,
        maxH,
        packBothWeapons,
      );

      const instParamsAttr = new THREE.InstancedBufferAttribute(
        new Float32Array(INITIAL_VAT_CAPACITY * 4),
        4,
      );
      instParamsAttr.setUsage(THREE.DynamicDrawUsage);
      baseGeo.setAttribute('aInstParams', instParamsAttr);

      const instParams2Attr = new THREE.InstancedBufferAttribute(
        new Float32Array(INITIAL_VAT_CAPACITY * 3),
        3,
      );
      instParams2Attr.setUsage(THREE.DynamicDrawUsage);
      baseGeo.setAttribute('aInstParams2', instParams2Attr);

      const vatAnimAttr = new THREE.InstancedBufferAttribute(
        new Float32Array(INITIAL_VAT_CAPACITY * 4),
        4,
      );
      vatAnimAttr.setUsage(THREE.DynamicDrawUsage);
      baseGeo.setAttribute('aVatAnim', vatAnimAttr);

      const mat = this.createVatMaterial(vatTexture, rowsPerFrame);
      const instMesh = new THREE.InstancedMesh(baseGeo, mat, INITIAL_VAT_CAPACITY);
      instMesh.name = `army_vat_${def.unitType}_w${def.weaponState}`;
      if (packBothWeapons) {
        const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
        depth.onBeforeCompile = shader => {
          shader.uniforms.uVatPosTex = { value: vatTexture };
          shader.uniforms.uVatRowsPerFrame = { value: rowsPerFrame };
          shader.vertexShader = `attribute float aVertexId;
attribute vec4 aVatAnim;
uniform highp sampler2D uVatPosTex;
uniform int uVatRowsPerFrame;
${shader.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
${VAT_POSITION_GLSL}`);
        };
        instMesh.customDepthMaterial = depth;
      }
      instMesh.frustumCulled = false;
      instMesh.castShadow = this.castShadowEnabled;
      instMesh.receiveShadow = true;
      instMesh.setMatrixAt(0, this.initMat);
      instMesh.setColorAt(0, this.initColor);
      if (instMesh.instanceColor) instMesh.instanceColor.needsUpdate = true;
      instMesh.count = 0;

      this.vatSlots[sIdx] = {
        unitType: def.unitType,
        weaponState: def.weaponState,
        mesh: instMesh,
        material: mat,
        vatTexture,
        rowsPerFrame,
        instParamsAttr,
        instParams2Attr,
        vatAnimAttr,
        count: 0,
        capacity: INITIAL_VAT_CAPACITY,
      };
      this.group.add(instMesh);
    }
  }

  private createVatMaterial(
    vatTexture: THREE.DataTexture,
    rowsPerFrame: number,
  ): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1.0,
      metalness: 1.0,
      side: THREE.FrontSide,
    });
    const uVatPosTex = { value: vatTexture };
    const uVatRowsPerFrame = { value: rowsPerFrame };

    mat.customProgramCacheKey = () => 'sarhu_army_vat_v2';
    mat.onBeforeCompile = (shader) => {
      injectValleyHeightFogShader(shader, this.valleyFogEnabledUniform);
      shader.uniforms.uTime = this.sharedUniforms.uTime;
      shader.uniforms.uDetailMap = this.sharedUniforms.uDetailMap;
      shader.uniforms.uVatPosTex = uVatPosTex;
      shader.uniforms.uVatRowsPerFrame = uVatRowsPerFrame;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <color_pars_vertex>',
          `#include <color_pars_vertex>
attribute float aVertexId;
attribute vec4 aVatAnim;
attribute vec2 aRoughMetal;
attribute vec4 aPartMask;
attribute vec4 aInstParams;
attribute vec3 aInstParams2;
uniform float uTime;
uniform highp sampler2D uVatPosTex;
uniform int uVatRowsPerFrame;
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
          '#include <begin_vertex>',
          `#include <begin_vertex>
${VAT_POSITION_GLSL}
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
}
if (vatP0.w < 0.5) transformed = vec3(0.0);`,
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

    return mat;
  }

  public setLodProfile(profile: 'default' | 'grand7000'): void {
    if (profile === 'grand7000') {
      this.lod0DistSq = 56 * 56;
      this.lod1DistSq = 500 * 500;
      this.maxLod0 = 540;
      this.maxLod1 = 8000;
      this.maxContactShadows = 750;
      this.contactShadowDistSq = 88 * 88;
    } else {
      this.lod0DistSq = 74 * 74;
      this.lod1DistSq = 560 * 560;
      this.maxLod0 = 680;
      this.maxLod1 = 8000;
      this.maxContactShadows = 1200;
      this.contactShadowDistSq = 110 * 110;
    }
  }

  private growVatSlot(slotIdx: number, minCapacity: number): VatMeshSlot {
    const slot = this.vatSlots[slotIdx];
    const oldMesh = slot.mesh;
    const curCap = slot.capacity;
    const nextCap = Math.max(curCap * 2, minCapacity + 128);
    const copyCount = Math.min(slot.count, curCap);

    const nextParamsArr = new Float32Array(nextCap * 4);
    const nextParams2Arr = new Float32Array(nextCap * 3);
    const nextVatArr = new Float32Array(nextCap * 4);
    if (copyCount > 0) {
      nextParamsArr.set((slot.instParamsAttr.array as Float32Array).subarray(0, copyCount * 4));
      nextParams2Arr.set((slot.instParams2Attr.array as Float32Array).subarray(0, copyCount * 3));
      nextVatArr.set((slot.vatAnimAttr.array as Float32Array).subarray(0, copyCount * 4));
    }

    const nextParamsAttr = new THREE.InstancedBufferAttribute(nextParamsArr, 4);
    nextParamsAttr.setUsage(THREE.DynamicDrawUsage);
    oldMesh.geometry.setAttribute('aInstParams', nextParamsAttr);

    const nextParams2Attr = new THREE.InstancedBufferAttribute(nextParams2Arr, 3);
    nextParams2Attr.setUsage(THREE.DynamicDrawUsage);
    oldMesh.geometry.setAttribute('aInstParams2', nextParams2Attr);

    const nextVatAttr = new THREE.InstancedBufferAttribute(nextVatArr, 4);
    nextVatAttr.setUsage(THREE.DynamicDrawUsage);
    oldMesh.geometry.setAttribute('aVatAnim', nextVatAttr);

    const newMesh = new THREE.InstancedMesh(oldMesh.geometry, slot.material, nextCap);
    newMesh.name = oldMesh.name;
    newMesh.customDepthMaterial = oldMesh.customDepthMaterial;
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
    newMesh.count = 0;

    this.group.remove(oldMesh);
    oldMesh.dispose();
    slot.mesh = newMesh;
    slot.instParamsAttr = nextParamsAttr;
    slot.instParams2Attr = nextParams2Attr;
    slot.vatAnimAttr = nextVatAttr;
    slot.capacity = nextCap;
    this.group.add(newMesh);
    return slot;
  }

  private growLod1Mesh(uIdx: number, minCapacity: number): THREE.InstancedMesh {
    const oldMesh = this.lod1Meshes[uIdx];
    const oldAttr = this.lod1AnimAttrs[uIdx];
    const curCap = this.lod1Capacities[uIdx];
    const nextCap = Math.max(curCap * 2, minCapacity + 128);
    const copyCount = Math.min(this.lod1Counts[uIdx], curCap);

    const nextArr = new Float32Array(nextCap * 4);
    if (copyCount > 0) {
      nextArr.set((oldAttr.array as Float32Array).subarray(0, copyCount * 4));
    }
    const nextAttr = new THREE.InstancedBufferAttribute(nextArr, 4);
    nextAttr.setUsage(THREE.DynamicDrawUsage);
    oldMesh.geometry.setAttribute('aLod1Params', nextAttr);

    const newMesh = new THREE.InstancedMesh(oldMesh.geometry, this.lod1Materials[uIdx], nextCap);
    newMesh.name = oldMesh.name;
    newMesh.frustumCulled = false;
    newMesh.castShadow = false;
    newMesh.receiveShadow = true;
    newMesh.setMatrixAt(0, this.initMat);
    if (copyCount > 0) {
      (newMesh.instanceMatrix.array as Float32Array).set(
        (oldMesh.instanceMatrix.array as Float32Array).subarray(0, copyCount * 16),
      );
    }
    newMesh.count = 0;

    this.group.remove(oldMesh);
    oldMesh.dispose();
    this.lod1Meshes[uIdx] = newMesh;
    this.lod1AnimAttrs[uIdx] = nextAttr;
    this.lod1Capacities[uIdx] = nextCap;
    this.group.add(newMesh);
    return newMesh;
  }

  private ensureLod2Capacity(needed: number): void {
    if (needed <= this.lod2Capacity) return;
    let nextCap = this.lod2Capacity;
    while (nextCap < needed) nextCap *= 2;
    const nextPos = new Float32Array(nextCap * 4);
    const nextMeta = new Float32Array(nextCap * 4);
    if (this.lod2Count > 0) {
      nextPos.set((this.lod2PosScaleAttr.array as Float32Array).subarray(0, this.lod2Count * 4));
      nextMeta.set((this.lod2MetaAttr.array as Float32Array).subarray(0, this.lod2Count * 4));
    }
    this.lod2PosScaleAttr = new THREE.InstancedBufferAttribute(nextPos, 4);
    this.lod2MetaAttr = new THREE.InstancedBufferAttribute(nextMeta, 4);
    this.lod2PosScaleAttr.setUsage(THREE.DynamicDrawUsage);
    this.lod2MetaAttr.setUsage(THREE.DynamicDrawUsage);
    this.lod2Geo.setAttribute('aPosScale', this.lod2PosScaleAttr);
    this.lod2Geo.setAttribute('aMeta', this.lod2MetaAttr);
    this.lod2Capacity = nextCap;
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
    this.standard.mesh.visible = false;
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

    this.prevKeyToSlot = new Int32Array(nextCap).fill(-1);
  }

  private createOfficialLod1Material(desc: Lod1MaterialDescriptor): THREE.MeshLambertMaterial {
    const mat = new THREE.MeshLambertMaterial({
      color: desc.color.clone(),
      map: desc.map,
      vertexColors: desc.hasVertexColors,
      side: desc.side,
    });
    mat.customProgramCacheKey = () => 'sarhu_army_lod1_official_v2';
    mat.onBeforeCompile = (shader) => {
      injectValleyHeightFogShader(shader, this.valleyFogEnabledUniform);
      shader.uniforms.uTime = this.lod1TimeUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <color_pars_vertex>',
          `#include <color_pars_vertex>
attribute vec4 aLod1Params;
uniform float uTime;
varying vec4 vLod1Params;
varying vec3 vLod1ViewPos;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vLod1Params = aLod1Params;
float lod1Mode = aLod1Params.y;
if (lod1Mode > 0.5) {
  float isFast = step(1.5, lod1Mode) * (1.0 - step(2.5, lod1Mode));
  float isMelee = step(2.5, lod1Mode);
  float freq = mix(6.8, 10.6, isFast);
  float phase = uTime * mix(freq, 6.2, isMelee) + aLod1Params.x * 6.2831853;
  float sP = sin(phase);
  if (isMelee > 0.5) {
    float upperW = smoothstep(0.85, 1.6, transformed.y);
    transformed.z += sP * 0.08 * upperW;
  } else {
    float bobAmp = mix(0.045, 0.08, isFast);
    transformed.y += abs(sP) * bobAmp;
  }
}`,
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
vLod1ViewPos = -mvPosition.xyz;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <color_pars_fragment>',
          `#include <color_pars_fragment>
varying vec4 vLod1Params;
varying vec3 vLod1ViewPos;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
diffuseColor.rgb *= vLod1Params.z;`,
        )
        .replace(
          '#include <opaque_fragment>',
          `float lod1Fresnel = pow(1.0 - saturate(dot(normal, normalize(vLod1ViewPos))), 3.0);
outgoingLight += vec3(0.76, 0.72, 0.65) * lod1Fresnel * 0.14;
#include <opaque_fragment>`,
        );
    };
    return mat;
  }

  private disposeLod1MaterialEntry(mat: THREE.Material | THREE.Material[] | undefined): void {
    if (!mat || mat === this.lod1Material) return;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        if (m !== this.lod1Material) m.dispose();
      }
      return;
    }
    mat.dispose();
  }

  /**
   * 异步接入官方 `*_lod1.glb` 战场合批网格（骑兵自动合并骑手与通用无铠战马）：
   * - 仅当对应兵种的合法 `_lod1.glb` 存在且通过三角面预算检查时，才替换该兵种的 LOD1 InstancedMesh 几何与专属贴图材质；
   * - 缺失、加载失败、仅存在 LOD0 或超预算的兵种保持现有程序化 LOD1 网格与共享顶点色材质。
   */
  public async applyOfficialLod1Meshes(
    registry: GlbRegistry,
    unitTypes?: readonly UnitType[],
  ): Promise<UnitType[]> {
    const candidates = (unitTypes ?? (Object.keys(UNIT_TYPE_LOD1_SLOTS) as UnitType[])).filter(
      (unitType) =>
        Boolean(UNIT_TYPE_LOD1_SLOTS[unitType]?.length) && UNIT_TYPES.includes(unitType),
    );
    if (candidates.length === 0) return [];

    const results = await Promise.all(
      candidates.map(async (unitType) => ({
        unitType,
        merged: await registry.loadLod1UnitMesh(unitType),
      })),
    );

    if (this.disposed) {
      for (const entry of results) {
        entry.merged?.geometry.dispose();
      }
      return [];
    }

    const applied: UnitType[] = [];
    for (const { unitType, merged } of results) {
      if (!merged) continue;
      const uIdx = UNIT_TYPES.indexOf(unitType);
      if (uIdx < 0) {
        merged.geometry.dispose();
        continue;
      }

      const mesh = this.lod1Meshes[uIdx];
      const oldGeo = mesh.geometry;
      const prevMat = this.lod1Materials[uIdx];

      merged.geometry.setAttribute('aLod1Params', this.lod1AnimAttrs[uIdx]);
      const nextMaterial: THREE.Material | THREE.Material[] =
        merged.materials.length === 1
          ? this.createOfficialLod1Material(merged.materials[0])
          : merged.materials.map((desc) => this.createOfficialLod1Material(desc));

      mesh.geometry = merged.geometry;
      mesh.material = nextMaterial;
      this.lod1Materials[uIdx] = nextMaterial;
      this.officialLod1Units.add(unitType);

      oldGeo.deleteAttribute('aLod1Params');
      oldGeo.dispose();
      this.disposeLod1MaterialEntry(prevMat);
      applied.push(unitType);
    }

    return applied;
  }

  public hasOfficialLod1(unitType: UnitType): boolean {
    return this.officialLod1Units.has(unitType);
  }

  public getOfficialLod1UnitTypes(): UnitType[] {
    return Array.from(this.officialLod1Units);
  }

  public getLodStats(): ArmyLodStats {
    return this.lodStats;
  }

  public setCastShadow(enabled: boolean): void {
    this.castShadowEnabled = enabled;
    for (let i = 0; i < this.vatSlots.length; i++) {
      this.vatSlots[i].mesh.castShadow = enabled;
    }
    this.shadowMesh.visible = !enabled;
  }

  private resolveVatAnimFrame(
    uIdx: number,
    animIdx: number,
    isDead: boolean,
    animTime: number,
    phaseOffset: number,
  ): { f0: number; f1: number; alpha: number } {
    if (isDead) {
      return { f0: 0, f1: 0, alpha: 0 };
    }
    const isCav = uIdx === 3 || uIdx === 6;
    const ranged = uIdx === 2 || uIdx === 4 || uIdx === 6 || uIdx === 7;
    const t = animTime + phaseOffset;

    if (animIdx === 3) {
      // melee (frames 5..8, MELEE_TIME_STOPS)
      const u = (((t / MELEE_CYCLE_SEC) % 1) + 1) % 1;
      let k = 0;
      while (k < 2 && u >= MELEE_TIME_STOPS[k + 1]) k++;
      const t0 = MELEE_TIME_STOPS[k];
      const t1 = MELEE_TIME_STOPS[k + 1];
      const alpha = Math.max(0, Math.min(1, (u - t0) / Math.max(1e-4, t1 - t0)));
      return { f0: 5 + k, f1: 5 + Math.min(3, k + 1), alpha };
    }

    if (animIdx === 1 || animIdx === 7 || animIdx === 8) {
      // march(1..4) / charge(9..12) / rout(13..16)
      const baseFrame = animIdx === 1 ? 1 : animIdx === 7 ? 9 : 13;
      const freq = isCav
        ? animIdx === 8 || animIdx === 7
          ? 10.5
          : 7.2
        : animIdx === 7 || animIdx === 8
          ? 11.2
          : 6.6;
      const period = (Math.PI * 2) / freq;
      const norm = ((t % period) + period) % period;
      const fFloat = (norm / period) * 4;
      const i0 = Math.floor(fFloat) & 3;
      const i1 = (i0 + 1) & 3;
      return { f0: baseFrame + i0, f1: baseFrame + i1, alpha: fFloat - Math.floor(fFloat) };
    }

    if (animIdx === 4) {
      return { f0: 17, f1: 17, alpha: 0 };
    }
    if (animIdx === 5) {
      if (ranged) {
        const recoilT = Math.exp(-((animTime % 0.65) * 9.5));
        return { f0: 17, f1: 18, alpha: recoilT };
      }
      return { f0: 18, f1: 18, alpha: 0 };
    }
    if (animIdx === 6 || animIdx === 11) {
      return { f0: 19, f1: 19, alpha: 0 };
    }
    if (animIdx === 2) {
      return { f0: 17, f1: 17, alpha: 0 };
    }
    if (animIdx === 10) {
      return { f0: 18, f1: 18, alpha: 0 };
    }
    return { f0: 0, f1: 0, alpha: 0 };
  }

  private beginFrame(timeSec: number, camera?: THREE.Camera): boolean {
    this.standard.mesh.visible = false;
    this.sharedUniforms.uTime.value = timeSec;
    this.lod1TimeUniform.value = timeSec;
    for (let i = 0; i < this.vatSlots.length; i++) {
      this.vatSlots[i].count = 0;
    }
    this.wagonCount = 0;
    this.lod1Counts.fill(0);
    this.lod2Count = 0;
    this.lodStats.lod0 = 0;
    this.lodStats.lod1 = 0;
    this.lodStats.lod2 = 0;
    this.lodStats.culled = 0;

    const doCull = camera !== undefined;
    if (camera) {
      camera.updateMatrixWorld();
      this.projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      this.frustum.setFromProjectionMatrix(this.projScreenMatrix);
      this.camX = camera.position.x;
      this.camY = camera.position.y;
      this.camZ = camera.position.z;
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
    isStandardBearer: boolean,
    alreadyCulled = false,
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

    if (doCull && !alreadyCulled) {
      this.cullSphere.center.set(x, y + 1.0, z);
      if (!this.frustum.intersectsSphere(this.cullSphere)) {
        this.lodStats.culled++;
        return shadowWriteIdx;
      }
    }

    // 先锋辽东轻骑（uIdx === 9，无马铠程序模）：复用 ming_cavalry 槽位（3），保持 10-batch VAT 零新增 DC
    if (uIdx === 9) uIdx = 3;

    // 明军车营·佛郎机炮车（uIdx === 8）：走专属偏厢炮车实例化桶，不占用步骑 VAT/LOD1 槽位
    if (uIdx === 8) {
      if (this.wagonCount < MAX_WAGON_INSTANCES) {
        const wIdx = this.wagonCount++;
        const gy = sampleTerrainHeight(x, z);
        const pitch = isDead ? 0.24 : 0;
        const roll = isDead ? ((hash & 2) === 0 ? 0.36 : -0.36) : 0;
        this.tmpPos.set(x, gy, z);
        this.tmpEuler.set(pitch, facingRaw, roll, 'YXZ');
        this.tmpQuat.setFromEuler(this.tmpEuler);
        this.tmpScale.set(1, 1, 1);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        this.wagonMesh.setMatrixAt(wIdx, this.tmpMat);
        const tint = isDead ? 0.56 : 0.98;
        this.tmpColor.setRGB(tint, tint * (isDead ? 0.92 : 1), tint * (isDead ? 0.88 : 1));
        this.wagonMesh.setColorAt(wIdx, this.tmpColor);
        this.lodStats.lod0++;

        if (!this.castShadowEnabled && shadowWriteIdx < this.maxContactShadows && !isDead) {
          this.tmpYawQuat.setFromAxisAngle(this.tmpUp, facingRaw);
          this.tmpPos.set(x, gy + 0.06, z);
          this.tmpScale.set(2.35, 1, 2.85);
          this.tmpMat.compose(this.tmpPos, this.tmpYawQuat, this.tmpScale);
          const sm =
            shadowWriteIdx >= this.shadowCapacity
              ? this.growShadowMesh(shadowWriteIdx + 1)
              : this.shadowMesh;
          sm.setMatrixAt(shadowWriteIdx, this.tmpMat);
          shadowWriteIdx++;
        }
      }
      return shadowWriteIdx;
    }

    const dxCam = x - this.camX;
    const dyCam = y - this.camY;
    const dzCam = z - this.camZ;
    const distSq = doCull ? dxCam * dxCam + dyCam * dyCam + dzCam * dzCam : 0;

    const isCav = uIdx === 3 || uIdx === 6;
    const hash2 = (Math.imul(hash ^ 0x9e3779b9, 2246822519) >>> 0) & 0x7fffffff;
    const isRout = animIdx === 8;
    const baseGroundY = sampleTerrainHeight(x, z);
    const onWallSurface = !isCav && y - baseGroundY > 0.25;

    const jitterSpan =
      isDead || isRout ? (isCav ? 0.32 : onWallSurface ? 0.14 : 0.44) : isCav ? 0.16 : onWallSurface ? 0.12 : 0.24;
    const jx = x + ((hash % 201) / 100 - 1) * jitterSpan;
    const jz = z + ((hash2 % 201) / 100 - 1) * jitterSpan;

    const yawJitterMax = isDead || isRout ? 0.28 : 0.14;
    const yawJitter = ((hash >>> 8) % 201) / 100 - 1;
    const facing = facingRaw + yawJitter * yawJitterMax;
    const scaleY = 0.94 + ((hash >>> 12) % 101) * 0.0012;
    const scaleXZ = scaleY * (0.96 + ((hash2 >>> 10) % 101) * 0.0008);
    const phaseSeed = 0.1 + (hash2 % 900) / 1000;

    if (isStandardBearer && this.scenario === 'sarhu' && !isLaterJin && !isDead) {
      const flag = this.standard.mesh;
      flag.position.set(jx, onWallSurface ? y : sampleTerrainHeight(jx, jz), jz);
      flag.rotation.y = facing;
      flag.scale.set(scaleXZ, scaleY, scaleXZ);
      flag.visible = true;
    }

    const wantLod0 =
      (!doCull || distSq < (this.scenario === 'sarhu' ? 130 * 130 : this.lod0DistSq)) && this.lodStats.lod0 < this.maxLod0;
    const wantLod1 =
      !wantLod0 &&
      doCull &&
      distSq < this.lod1DistSq &&
      this.lodStats.lod1 < this.maxLod1;

    // LOD 2（远景/超预算降级：全军 1 DrawCall 4 向图集公告牌）
    if (!wantLod0 && !wantLod1) {
      if (isDead) return shadowWriteIdx;
      this.lodStats.lod2++;
      const write = this.lod2Count;
      this.ensureLod2Capacity(write + 1);
      const posArr = this.lod2PosScaleAttr.array as Float32Array;
      const metaArr = this.lod2MetaAttr.array as Float32Array;
      const b4 = write * 4;
      const heightW = (isCav ? 2.55 : 2.1) * scaleY;
      const widthW = (isCav ? 1.55 : 1.15) * scaleXZ;
      const moving = animIdx === 1 || animIdx === 7 || animIdx === 8;

      posArr[b4] = jx;
      posArr[b4 + 1] = y;
      posArr[b4 + 2] = jz;
      posArr[b4 + 3] = moving ? heightW : -heightW;

      metaArr[b4] = uIdx;
      metaArr[b4 + 1] = 0.9 + ((hash2 >>> 14) % 101) * 0.002;
      metaArr[b4 + 2] = facing;
      metaArr[b4 + 3] = widthW;

      this.lod2Count = write + 1;
      return shadowWriteIdx;
    }

    // LOD 1（中远景：7 兵种低模 7 DrawCalls；存活直写 16-float Y 矩阵，零 compose/地形重复采样）
    if (wantLod1) {
      this.lodStats.lod1++;
      const write = this.lod1Counts[uIdx];
      const mesh1 =
        write >= this.lod1Capacities[uIdx]
          ? this.growLod1Mesh(uIdx, write + 1)
          : this.lod1Meshes[uIdx];

      if (isDead) {
        const jy = onWallSurface ? y : sampleTerrainHeight(jx, jz);
        const ease = 1 - Math.pow(1 - deathDur, 3);
        const rollSign = (hash & 2) === 0 ? 1 : -1;
        const targetPitch = isCav ? 0 : (hash & 4) === 0 ? 1.44 : -1.42;
        const targetRoll = isCav ? rollSign * 1.48 : rollSign * 0.22;
        this.tmpPos.set(jx, jy + (isCav ? 0.18 : 0.13) * ease, jz);
        this.tmpEuler.set(targetPitch * ease, facing, targetRoll * ease, 'YXZ');
        this.tmpQuat.setFromEuler(this.tmpEuler);
        this.tmpScale.set(scaleXZ, scaleY, scaleXZ);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        mesh1.setMatrixAt(write, this.tmpMat);
      } else {
        const arr = mesh1.instanceMatrix.array as Float32Array;
        const base = write * 16;
        const cf = Math.cos(facing);
        const sf = Math.sin(facing);
        arr[base] = cf * scaleXZ;
        arr[base + 1] = 0;
        arr[base + 2] = -sf * scaleXZ;
        arr[base + 3] = 0;
        arr[base + 4] = 0;
        arr[base + 5] = scaleY;
        arr[base + 6] = 0;
        arr[base + 7] = 0;
        arr[base + 8] = sf * scaleXZ;
        arr[base + 9] = 0;
        arr[base + 10] = cf * scaleXZ;
        arr[base + 11] = 0;
        arr[base + 12] = jx;
        arr[base + 13] = y;
        arr[base + 14] = jz;
        arr[base + 15] = 1;
      }

      const pArr1 = this.lod1AnimAttrs[uIdx].array as Float32Array;
      const b4 = write * 4;
      let animMode = 0.0;
      if (!isDead) {
        if (animIdx === 3) animMode = 3.0; // melee
        else if (animIdx === 7 || animIdx === 8) animMode = 2.0; // charge / rout gallop
        else if (animIdx === 1) animMode = 1.0; // march / trot
      }
      const horseVar1 = (hash >>> 3) & 3;
      const hueFrac1 = 0.05 + ((hash >>> 16) % 90) * 0.01; // strictly inside (0.05..0.94) so floor() preserves horseVar1
      pArr1[b4] = phaseSeed;
      pArr1[b4 + 1] = animMode;
      pArr1[b4 + 2] = isDead ? 0.68 : 0.9 + ((hash2 >>> 14) % 101) * 0.002;
      pArr1[b4 + 3] = horseVar1 + hueFrac1;
      this.lod1Counts[uIdx] = write + 1;

      if (
        !this.castShadowEnabled &&
        shadowWriteIdx < this.maxContactShadows &&
        distSq < this.contactShadowDistSq &&
        (!isDead || deathDur < 0.85)
      ) {
        this.tmpYawQuat.setFromAxisAngle(this.tmpUp, facing);
        this.tmpPos.set(jx, y + 0.055, jz);
        this.tmpScale.set(isCav ? 1.35 : 0.92, 1, isCav ? 1.9 : 0.92);
        this.tmpMat.compose(this.tmpPos, this.tmpYawQuat, this.tmpScale);
        const sm =
          shadowWriteIdx >= this.shadowCapacity
            ? this.growShadowMesh(shadowWriteIdx + 1)
            : this.shadowMesh;
        sm.setMatrixAt(shadowWriteIdx, this.tmpMat);
        shadowWriteIdx++;
      }
      return shadowWriteIdx;
    }

    // LOD 0（近景精模 + 10 批次 GPU VAT 连续动画，保留登墙高程）
    this.lodStats.lod0++;
    const jy = onWallSurface ? y : sampleTerrainHeight(jx, jz);
    const hueShift = (((hash >>> 16) % 201) / 100 - 1) * 0.078;
    const valueMul = 0.88 + ((hash2 >>> 14) % 101) * 0.0022;
    const horseVar = (hash >>> 3) & 3;
    let instPhase = phaseSeed;
    let deadCavEase = 0;
    let deadCavRollSign = 1;
    let recoilOffset = 0;

    if (isDead) {
      instPhase = 0;
      const ease = 1 - Math.pow(1 - deathDur, 3);
      let forwardSlope = 0;
      if (!onWallSurface) {
        sampleTerrainNormalInto(jx, jz, this.tmpTerrainNormal);
        const rawSlope = Math.atan2(
          this.tmpTerrainNormal.x * Math.sin(facing) + this.tmpTerrainNormal.z * Math.cos(facing),
          this.tmpTerrainNormal.y,
        );
        forwardSlope = Math.max(-0.5, Math.min(0.5, rawSlope));
      }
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
    } else {
      const recoil = Math.max(0, Math.min(1, hitRecoilRaw));
      recoilOffset = recoil > 0.02 ? recoil * 0.14 : 0;
      const pushX = recoilOffset > 0 ? jx - Math.sin(facing) * recoilOffset : jx;
      const pushZ = recoilOffset > 0 ? jz - Math.cos(facing) * recoilOffset : jz;
      const pushY = recoilOffset > 0 && !onWallSurface ? sampleTerrainHeight(pushX, pushZ) : jy;
      this.tmpPos.set(pushX, pushY, pushZ);
      this.tmpEuler.set(-recoil * 0.34, facing, 0, 'YXZ');
      this.tmpQuat.setFromEuler(this.tmpEuler);
      const tone = 0.96 + (hash % 9) * 0.01 + recoil * 0.35;
      this.tmpColor.setRGB(tone, tone * (1 - recoil * 0.08), tone * (1 - recoil * 0.12));
    }

    this.tmpScale.set(scaleXZ, scaleY, scaleXZ);
    this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);

    // In campaign the Ming archer's saber frames follow its bow frames in slot 7.
    const usingSaber = !isDead && weaponState === 1;
    const packedSaber = usingSaber && uIdx === 7 && this.scenario === 'sarhu';
    let slotIdx = uIdx;
    if (usingSaber && uIdx === 4) slotIdx = 8;
    if (usingSaber && uIdx === 6) slotIdx = 9;
    if (usingSaber && uIdx === 7 && !packedSaber) slotIdx = 10;

    let slot = this.vatSlots[slotIdx];
    const writeIdx = slot.count;
    if (writeIdx >= slot.capacity) {
      slot = this.growVatSlot(slotIdx, writeIdx + 1);
    }
    const mesh = slot.mesh;
    mesh.setMatrixAt(writeIdx, this.tmpMat);
    mesh.setColorAt(writeIdx, this.tmpColor);

    const pArr = slot.instParamsAttr.array as Float32Array;
    const pBase = writeIdx * 4;
    pArr[pBase] = hueShift;
    pArr[pBase + 1] = valueMul;
    pArr[pBase + 2] = horseVar;
    pArr[pBase + 3] = instPhase;

    const pArr2 = slot.instParams2Attr.array as Float32Array;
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

    const phaseOffset = (hash % 97) * 0.031;
    const vat = this.resolveVatAnimFrame(uIdx, animIdx, isDead, animTime, phaseOffset);
    const vArr = slot.vatAnimAttr.array as Float32Array;
    const vBase = writeIdx * 4;
    const bankOffset = packedSaber ? VAT_FRAME_COUNT : 0;
    vArr[vBase] = bankOffset + vat.f0;
    vArr[vBase + 1] = bankOffset + vat.f1;
    vArr[vBase + 2] = vat.alpha;
    vArr[vBase + 3] = 0;

    slot.count = writeIdx + 1;

    if (
      !this.castShadowEnabled &&
      shadowWriteIdx < this.maxContactShadows &&
      (!isDead || deathDur < 0.85)
    ) {
      if (onWallSurface) {
        this.tmpAlignQuat.identity();
      } else {
        sampleTerrainNormalInto(jx, jz, this.tmpTerrainNormal);
        this.tmpNormal
          .set(this.tmpTerrainNormal.x, this.tmpTerrainNormal.y, this.tmpTerrainNormal.z)
          .normalize();
        this.tmpAlignQuat.setFromUnitVectors(this.tmpUp, this.tmpNormal);
      }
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
    for (let sIdx = 0; sIdx < this.vatSlots.length; sIdx++) {
      const slot = this.vatSlots[sIdx];
      const count = slot.count;
      const mesh = slot.mesh;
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
        slot.instParamsAttr.clearUpdateRanges();
        slot.instParamsAttr.addUpdateRange(0, count * 4);
        slot.instParamsAttr.needsUpdate = true;

        slot.instParams2Attr.clearUpdateRanges();
        slot.instParams2Attr.addUpdateRange(0, count * 3);
        slot.instParams2Attr.needsUpdate = true;

        slot.vatAnimAttr.clearUpdateRanges();
        slot.vatAnimAttr.addUpdateRange(0, count * 4);
        slot.vatAnimAttr.needsUpdate = true;
      }
    }

    this.shadowMesh.visible = !this.castShadowEnabled && shadowWriteIdx > 0;
    this.shadowMesh.count = shadowWriteIdx;
    if (shadowWriteIdx > 0) {
      this.shadowMesh.instanceMatrix.clearUpdateRanges();
      this.shadowMesh.instanceMatrix.addUpdateRange(0, shadowWriteIdx * 16);
      this.shadowMesh.instanceMatrix.needsUpdate = true;
    }

    this.wagonMesh.visible = this.wagonCount > 0;
    this.wagonMesh.count = this.wagonCount;
    if (this.wagonCount > 0) {
      this.wagonMesh.instanceMatrix.clearUpdateRanges();
      this.wagonMesh.instanceMatrix.addUpdateRange(0, this.wagonCount * 16);
      this.wagonMesh.instanceMatrix.needsUpdate = true;
      if (this.wagonMesh.instanceColor) {
        this.wagonMesh.instanceColor.clearUpdateRanges();
        this.wagonMesh.instanceColor.addUpdateRange(0, this.wagonCount * 3);
        this.wagonMesh.instanceColor.needsUpdate = true;
      }
    }

    for (let u = 0; u < UNIT_TYPES.length; u++) {
      const c1 = this.lod1Counts[u];
      const m1 = this.lod1Meshes[u];
      m1.count = c1;
      if (c1 > 0) {
        m1.instanceMatrix.clearUpdateRanges();
        m1.instanceMatrix.addUpdateRange(0, c1 * 16);
        m1.instanceMatrix.needsUpdate = true;
        const a1 = this.lod1AnimAttrs[u];
        a1.clearUpdateRanges();
        a1.addUpdateRange(0, c1 * 4);
        a1.needsUpdate = true;
      }
    }

    this.lod2Geo.instanceCount = this.lod2Count;
    if (this.lod2Count > 0) {
      this.lod2PosScaleAttr.clearUpdateRanges();
      this.lod2PosScaleAttr.addUpdateRange(0, this.lod2Count * 4);
      this.lod2PosScaleAttr.needsUpdate = true;
      this.lod2MetaAttr.clearUpdateRanges();
      this.lod2MetaAttr.addUpdateRange(0, this.lod2Count * 4);
      this.lod2MetaAttr.needsUpdate = true;
    }
  }

  /**
   * V2 零 GC 主渲染路径：视锥早剔除 + 20 Hz 双缓冲 60/120 Hz 位姿插值 + GPU VAT
   */
  public updateFromBuffer(
    buf: SoldierRenderBuffer,
    hiddenSoldierKeyIdx = -1,
    dt = 0.016,
    timeSec = 0,
    camera?: THREE.Camera,
    prevBuf?: SoldierRenderBuffer,
    alpha = 1,
  ): void {
    const safeDt = Math.max(0, Math.min(dt, 0.1));
    const doCull = this.beginFrame(timeSec, camera);
    let shadowWriteIdx = 0;

    const floats = buf.floats;
    const flags = buf.flags;
    const keyIndices = buf.soldierIndices;

    const doInterp = prevBuf !== undefined && alpha < 0.999 && prevBuf.count > 0;
    const pFloats = prevBuf?.floats;
    const pFlags = prevBuf?.flags;
    const pKeyIndices = prevBuf?.soldierIndices;
    const pCount = prevBuf?.count ?? 0;
    let keyMapBuilt = false;

    for (let i = 0; i < buf.count; i++) {
      const keyIdx = keyIndices[i];
      if (hiddenSoldierKeyIdx >= 0 && keyIdx === hiddenSoldierKeyIdx) continue;
      const fBase = i * SOLDIER_FLOAT_STRIDE;
      const fl = flags[i];
      const alive = decodeAlive(fl);
      const animIdx = decodeAnimIndex(fl);

      let sx = floats[fBase];
      let sy = floats[fBase + 1];
      let sz = floats[fBase + 2];

      if (doCull && alive && animIdx !== 9) {
        if (keyIdx < this.seenAlive.length) {
          this.seenAlive[keyIdx] = 1;
          this.deathTimers[keyIdx] = -1;
        }
        this.cullSphere.center.set(sx, sy + 1.0, sz);
        if (!this.frustum.intersectsSphere(this.cullSphere)) {
          this.lodStats.culled++;
          continue;
        }
      }

      let sFacing = floats[fBase + 3];
      let sAnimTime = floats[fBase + 4];

      if (doInterp && alive && pFloats && pFlags && pKeyIndices) {
        let pSlot = -1;
        if (i < pCount && pKeyIndices[i] === keyIdx) {
          pSlot = i;
        } else {
          if (!keyMapBuilt) {
            keyMapBuilt = true;
            this.prevKeyToSlot.fill(-1);
            for (let k = 0; k < pCount; k++) {
              const pk = pKeyIndices[k];
              if (pk < this.prevKeyToSlot.length) {
                this.prevKeyToSlot[pk] = k;
              }
            }
          }
          if (keyIdx < this.prevKeyToSlot.length) {
            pSlot = this.prevKeyToSlot[keyIdx];
          }
        }
        if (pSlot >= 0 && decodeAlive(pFlags[pSlot])) {
          const pBase = pSlot * SOLDIER_FLOAT_STRIDE;
          const px = pFloats[pBase];
          const pz = pFloats[pBase + 2];
          if (Math.abs(sx - px) < 4.5 && Math.abs(sz - pz) < 4.5) {
            sx = px + (sx - px) * alpha;
            sy = pFloats[pBase + 1] + (sy - pFloats[pBase + 1]) * alpha;
            sz = pz + (sz - pz) * alpha;
            const pFacing = pFloats[pBase + 3];
            let df = sFacing - pFacing;
            if (df > Math.PI) df -= Math.PI * 2;
            else if (df < -Math.PI) df += Math.PI * 2;
            sFacing = pFacing + df * alpha;
            const pAnimT = pFloats[pBase + 4];
            if (sAnimTime >= pAnimT && sAnimTime - pAnimT < 0.6) {
              sAnimTime = pAnimT + (sAnimTime - pAnimT) * alpha;
            }
          }
        }
      }

      shadowWriteIdx = this.renderSoldierInstance(
        keyIdx,
        sx,
        sy,
        sz,
        sFacing,
        sAnimTime,
        floats[fBase + 5],
        decodeUnitTypeIndex(fl),
        animIdx,
        alive,
        decodeFaction(fl) === 'laterjin',
        decodeWeaponState(fl),
        decodeUpperYawRad(fl),
        decodeHitFlash(fl),
        safeDt,
        doCull,
        shadowWriteIdx,
        keyIdx === STANDARD_BEARER_INDEX,
        alive && animIdx !== 9,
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
        s.id === STANDARD_BEARER_ID,
      );
    }

    this.endFrame(shadowWriteIdx);
  }

  private disposeVatSlots(): void {
    for (const slot of this.vatSlots) {
      this.group.remove(slot.mesh);
      slot.mesh.customDepthMaterial?.dispose();
      slot.mesh.geometry.dispose();
      slot.mesh.dispose();
      slot.material.dispose();
      slot.vatTexture.dispose();
    }
    this.vatSlots.length = 0;
  }

  public setScenario(scenario: ScenarioId): void {
    if (scenario === this.scenario) return;
    this.disposeVatSlots();
    this.scenario = scenario;
    this.valleyFogEnabledUniform.value = scenario === 'sarhu' ? 1.0 : 0.0;
    this.buildVatSlots();
    if (scenario === 'sarhu') this.group.add(this.standard.mesh);
    else this.standard.mesh.removeFromParent();
    this.resetTransientState();
    this.beginFrame(0);
    this.endFrame(0);
  }

  public dispose(): void {
    this.disposed = true;
    this.disposeVatSlots();
    this.standard.mesh.removeFromParent();
    this.standard.dispose();
    for (let i = 0; i < this.lod1Meshes.length; i++) {
      const mesh = this.lod1Meshes[i];
      mesh.geometry.dispose();
      mesh.dispose();
      this.disposeLod1MaterialEntry(this.lod1Materials[i]);
    }
    this.lod1Material.dispose();
    this.lod2Mesh.geometry.dispose();
    this.lod2Mat.dispose();
    this.lod2AtlasTexture.dispose();
    this.shadowMesh.dispose();
    this.shadowGeo.dispose();
    this.shadowMaterial.dispose();
    this.shadowTexture.dispose();
    this.wagonMesh.dispose();
    this.wagonGeo.dispose();
    this.wagonMat.dispose();
    this.detailTexture.dispose();
  }
}
