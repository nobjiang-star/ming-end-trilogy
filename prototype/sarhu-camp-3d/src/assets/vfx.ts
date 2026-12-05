/**
 * 模块：vfx（ADR-021 / ADR-029 GPU 合批战场特效、合批羽箭与轨迹、雪地倒伏痕迹、指令脉冲环与世界战旗）
 * 严格遵循零每帧材质创建与全合批 InstancedMesh / InstancedBufferGeometry 复用：
 *  - 羽箭与尾迹：1 个合并 InstancedMesh（360 上限）+ 1 个 LineSegments 轨迹合批
 *  - 烟尘/闪光/火花/飘雪黄沙：2 个 GPU Billboard InstancedBufferGeometry 池（普通 704 / 加法 240）
 *  - 雪地倒伏痕迹：1 个 InstancedMesh（320 上限，泥雪灰褐印记，严禁血雾红浆）
 *  - 兵刃刀光/枪芒：1 个 InstancedBufferGeometry（256 上限，<= 68m 激战单批合绘）
 *  - 指令脉冲环：1 个 InstancedBufferGeometry（16 上限）
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  TACTICAL_FLAG,
  TRAINING_WORLD,
  WORLD,
  isOnJilinCliff,
  sampleSnowMask,
  sampleTerrainHeight,
  sampleTerrainNormal,
  type BattleEvent,
  type ScenarioId,
  type SimulationState,
  type SquadSnapshot,
  type Vec2,
} from '../shared/contracts';
import { getFortificationsForScenario } from '../shared/fortifications';
import { CAMPAIGN_CAMPFIRE_SPOTS } from '../shared/campaignCampDressing';
import {
  SOUTH_SHORE_OMEN_ORIGIN,
  type CampaignStoryOmens,
} from '../shared/campaignStoryOmens';
import {
  MING_ARCHER_TUNING,
  VFX_ARCHER_TUNING,
  WAGON_ARTILLERY_TUNING,
} from '../sim/combatTuning';
import { getAssetTextures, type AssetTextureSet } from './textures';

type NormalParticleKind = 'smoke' | 'dust';
type AdditiveParticleKind = 'flash' | 'spark';

export type CommandPulseKind = 'move' | 'attack' | 'hold' | 'withdraw' | 'blocked' | 'garrison';

interface PooledNormalParticle {
  active: boolean;
  kind: NormalParticleKind;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  peakOpacity: number;
  rot: number;
  spin: number;
  r: number;
  g: number;
  b: number;
}

interface PooledAdditiveParticle {
  active: boolean;
  kind: AdditiveParticleKind;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  peakOpacity: number;
  rot: number;
  spin: number;
  r: number;
  g: number;
  b: number;
}

interface PooledArrow {
  active: boolean;
  planted: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  gravity: number;
  squadId: string;
  age: number;
  maxAge: number;
  isMing: boolean;
  matrix: THREE.Matrix4;
}

interface AmbientFlake {
  offX: number;
  offY: number;
  offZ: number;
  fallSpeed: number;
  swayPhase: number;
  baseScale: number;
  rot: number;
}

interface CommandPulseEntry {
  active: boolean;
  x: number;
  y: number;
  z: number;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  r: number;
  g: number;
  b: number;
}

interface BillboardPool {
  mesh: THREE.Mesh;
  geo: THREE.InstancedBufferGeometry;
  mat: THREE.ShaderMaterial;
  capacity: number;
  posScaleAttr: THREE.InstancedBufferAttribute;
  colorAlphaAttr: THREE.InstancedBufferAttribute;
  rotAttr: THREE.InstancedBufferAttribute;
}

interface SlashPool {
  mesh: THREE.Mesh;
  geo: THREE.InstancedBufferGeometry;
  mat: THREE.ShaderMaterial;
  capacity: number;
  posYawAttr: THREE.InstancedBufferAttribute;
  scaleTiltAttr: THREE.InstancedBufferAttribute;
  colorStyleAttr: THREE.InstancedBufferAttribute;
}

interface PooledSlashArc {
  active: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  pitch: number;
  roll: number;
  age: number;
  life: number;
  r: number;
  g: number;
  b: number;
  style: number;
}

const MAX_COMBAT_NORMAL = 640;
const SNOW_SAND_COUNT = 64;
const MAX_NORMAL_POOL = MAX_COMBAT_NORMAL + SNOW_SAND_COUNT; // 704
const MAX_ADDITIVE_POOL = 240;
const MAX_ARROWS = 360;
const MAX_STAINS = 320;
const MAX_PULSES = 16;
const MAX_SLASHES = 256;
const MAX_CANNONBALLS = 32;
const MAX_OVERLAY_LINE_VERTS = 65536;

interface PooledCannonball {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  gravity: number;
  age: number;
  maxAge: number;
  scale: number;
  trailCd: number;
}
const MAX_SQUAD_BANNERS = 128;

const RING_SEGMENTS = 28;
const CMD_STEPS = 14;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function buildSwallowtailFlagGeometry(
  width = 1.55,
  height = 0.82,
  cols = 10,
  rows = 4,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    const centerDist = Math.abs(v - 0.5) * 2;
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const notch = Math.max(0, (u - 0.76) / 0.24) * (1 - centerDist) * 0.24 * width;
      const x = u * width - notch;
      const taper = 1 - 0.16 * u;
      const y = (v - 0.5) * height * taper;
      positions.push(x, y, 0);
      uvs.push(u, v);
    }
  }

  const stride = cols + 1;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i0 = r * stride + c;
      const i1 = i0 + 1;
      const i2 = (r + 1) * stride + c;
      const i3 = i2 + 1;
      indices.push(i0, i1, i2, i1, i3, i2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildMergedArrowGeometry(): THREE.BufferGeometry {
  const col = new THREE.Color();
  const prepPart = (raw: THREE.BufferGeometry, hex: number): THREE.BufferGeometry => {
    const nonIdx = raw.index ? raw.toNonIndexed() : raw.clone();
    raw.dispose();
    if (!nonIdx.attributes.normal) {
      nonIdx.computeVertexNormals();
    }
    for (const key of Object.keys(nonIdx.attributes)) {
      if (key !== 'position' && key !== 'normal') {
        nonIdx.deleteAttribute(key);
      }
    }
    const count = nonIdx.attributes.position.count;
    const colors = new Float32Array(count * 3);
    col.setHex(hex);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
    nonIdx.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return nonIdx;
  };

  const shaft = new THREE.CylinderGeometry(0.008, 0.009, 0.86, 5);
  shaft.rotateX(Math.PI / 2);

  const tip = new THREE.ConeGeometry(0.017, 0.08, 4);
  tip.rotateX(Math.PI / 2);
  tip.translate(0, 0, 0.45);

  const fletch = new THREE.ConeGeometry(0.032, 0.14, 3, 1, true);
  fletch.rotateX(-Math.PI / 2);
  fletch.translate(0, 0, -0.35);

  const parts = [
    prepPart(shaft, 0x8b6742),
    prepPart(tip, 0x62676d),
    prepPart(fletch, 0xd9d2c3),
  ];

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error('Failed to merge instanced arrow geometry.');
  }
  return merged;
}

function buildSnowStainTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    const blobs = [
      { x: 0.5, y: 0.5, r: 0.36, a: 0.56 },
      { x: 0.4, y: 0.45, r: 0.24, a: 0.44 },
      { x: 0.61, y: 0.54, r: 0.22, a: 0.42 },
      { x: 0.47, y: 0.62, r: 0.2, a: 0.36 },
      { x: 0.56, y: 0.38, r: 0.18, a: 0.32 },
    ];
    for (const b of blobs) {
      const cx = b.x * size;
      const cy = b.y * size;
      const rad = b.r * size;
      const grad = ctx.createRadialGradient(cx, cy, rad * 0.08, cx, cy, rad);
      grad.addColorStop(0, `rgba(68, 56, 46, ${b.a})`);
      grad.addColorStop(0.55, `rgba(82, 70, 58, ${b.a * 0.48})`);
      grad.addColorStop(1, 'rgba(90, 78, 66, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBillboardPool(
  name: string,
  capacity: number,
  map: THREE.Texture,
  additive: boolean,
): BillboardPool {
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.attributes.position = base.attributes.position;
  geo.attributes.uv = base.attributes.uv;
  geo.instanceCount = 0;

  const posScaleAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  const colorAlphaAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  const rotAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
  posScaleAttr.setUsage(THREE.DynamicDrawUsage);
  colorAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  rotAttr.setUsage(THREE.DynamicDrawUsage);

  geo.setAttribute('aPosScale', posScaleAttr);
  geo.setAttribute('aColorAlpha', colorAlphaAttr);
  geo.setAttribute('aRot', rotAttr);

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
    },
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    premultipliedAlpha: additive,
    toneMapped: true,
    vertexShader: /* glsl */ `
      attribute vec4 aPosScale;
      attribute vec4 aColorAlpha;
      attribute float aRot;
      varying vec2 vUv;
      varying vec4 vColorAlpha;
      void main() {
        vUv = uv;
        vColorAlpha = aColorAlpha;
        float s = aPosScale.w;
        if (s <= 0.0001 || aColorAlpha.a <= 0.0001) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        float c = cos(aRot);
        float sn = sin(aRot);
        vec2 rotated = vec2(
          position.x * c - position.y * sn,
          position.x * sn + position.y * c
        ) * s;
        vec4 mvPos = modelViewMatrix * vec4(aPosScale.xyz, 1.0);
        mvPos.xy += rotated;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: additive
      ? /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying vec4 vColorAlpha;
      void main() {
        vec4 tex = texture2D(uMap, vUv);
        float alpha = tex.a * vColorAlpha.a;
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(tex.rgb * vColorAlpha.rgb * alpha, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
      : /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying vec4 vColorAlpha;
      void main() {
        vec4 tex = texture2D(uMap, vUv);
        float alpha = tex.a * vColorAlpha.a;
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(tex.rgb * vColorAlpha.rgb, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.renderOrder = additive ? 5 : 4;
  mesh.userData.excludeFromAO = true;

  return {
    mesh,
    geo,
    mat,
    capacity,
    posScaleAttr,
    colorAlphaAttr,
    rotAttr,
  };
}

function buildSlashArcGeometry(segments = 10): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const halfAngle = (68 * Math.PI) / 180;

  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const theta = -halfAngle + u * halfAngle * 2;
    const taper = Math.sin(u * Math.PI);
    const rIn = 0.86 - taper * 0.44;
    const rOut = 0.92 + taper * 0.08;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    positions.push(sinT * rIn, 0, cosT * rIn);
    uvs.push(u, 0);
    positions.push(sinT * rOut, 0, cosT * rOut);
    uvs.push(u, 1);
  }

  for (let i = 0; i < segments; i++) {
    const b = i * 2;
    indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function createSlashPool(capacity: number): SlashPool {
  const base = buildSlashArcGeometry(10);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.attributes.position = base.attributes.position;
  geo.attributes.uv = base.attributes.uv;
  geo.instanceCount = 0;

  const posYawAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  const scaleTiltAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  const colorStyleAttr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  posYawAttr.setUsage(THREE.DynamicDrawUsage);
  scaleTiltAttr.setUsage(THREE.DynamicDrawUsage);
  colorStyleAttr.setUsage(THREE.DynamicDrawUsage);

  geo.setAttribute('aPosYaw', posYawAttr);
  geo.setAttribute('aScaleTilt', scaleTiltAttr);
  geo.setAttribute('aColorStyle', colorStyleAttr);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    toneMapped: true,
    vertexShader: /* glsl */ `
      attribute vec4 aPosYaw;
      attribute vec4 aScaleTilt;
      attribute vec4 aColorStyle;
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vProgress;
      varying float vStyle;
      void main() {
        vUv = uv;
        vColor = aColorStyle.rgb;
        vProgress = aScaleTilt.w;
        vStyle = aColorStyle.w;
        float sc = aScaleTilt.x;
        if (sc <= 0.0001 || vProgress >= 1.0) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec3 p = position;
        if (vStyle > 0.5) {
          p.x *= 0.24;
          p.z = (p.z - 0.35) * 1.45 + 0.35 + vProgress * 0.75;
        }
        float cr = cos(aScaleTilt.z);
        float sr = sin(aScaleTilt.z);
        vec3 rRoll = vec3(p.x * cr - p.y * sr, p.x * sr + p.y * cr, p.z);

        float cp = cos(aScaleTilt.y);
        float sp = sin(aScaleTilt.y);
        vec3 rPitch = vec3(rRoll.x, rRoll.y * cp - rRoll.z * sp, rRoll.y * sp + rRoll.z * cp);

        float cy = cos(aPosYaw.w);
        float sy = sin(aPosYaw.w);
        vec3 rotated = vec3(
          rPitch.x * cy + rPitch.z * sy,
          rPitch.y,
          -rPitch.x * sy + rPitch.z * cy
        ) * sc;

        vec3 worldPos = rotated + aPosYaw.xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vColor;
      varying float vProgress;
      varying float vStyle;
      void main() {
        float env = sin(clamp(vProgress, 0.0, 1.0) * 3.14159265);
        float alpha = 0.0;
        if (vStyle < 0.5) {
          float head = vProgress * 1.25;
          float trail = smoothstep(head - 0.62, head, vUv.x) * (1.0 - smoothstep(head, head + 0.08, vUv.x));
          float radial = smoothstep(0.05, 0.85, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
          alpha = clamp(trail * radial * env * 1.15, 0.0, 1.0);
        } else {
          float core = smoothstep(0.32, 0.0, abs(vUv.x - 0.5)) * smoothstep(0.04, 0.9, vUv.y);
          alpha = clamp(core * env * 1.12, 0.0, 1.0);
        }
        if (alpha < 0.004) discard;
        vec3 col = vColor * (0.78 + 0.42 * vUv.y);
        gl_FragColor = vec4(col * alpha, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'vfx_weapon_slashes';
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  mesh.userData.excludeFromAO = true;

  return {
    mesh,
    geo,
    mat,
    capacity,
    posYawAttr,
    scaleTiltAttr,
    colorStyleAttr,
  };
}

export class BattleVfxManager {
  private readonly scene: THREE.Scene;
  private readonly textures: AssetTextureSet;
  private readonly root = new THREE.Group();

  // GPU Billboard 粒子合批池
  private readonly normalPool: BillboardPool;
  private readonly additivePool: BillboardPool;
  private readonly normalParticles: PooledNormalParticle[] = [];
  private normalCursor = 0;
  private readonly additiveParticles: PooledAdditiveParticle[] = [];
  private additiveCursor = 0;
  private readonly flakes: AmbientFlake[] = [];

  // 合批羽箭与尾迹
  private readonly arrowGeo: THREE.BufferGeometry;
  private readonly arrowMat: THREE.MeshStandardMaterial;
  private readonly arrowMesh: THREE.InstancedMesh;
  private readonly arrows: PooledArrow[] = [];
  private arrowCursor = 0;

  private readonly trailPositions = new Float32Array(MAX_ARROWS * 6 * 3);
  private readonly trailColors = new Float32Array(MAX_ARROWS * 6 * 3);
  private readonly trailPosAttr: THREE.BufferAttribute;
  private readonly trailColAttr: THREE.BufferAttribute;
  private readonly trailGeo: THREE.BufferGeometry;
  private readonly trailMat: THREE.LineBasicMaterial;
  private readonly trailLines: THREE.LineSegments;

  // 合批兵刃刀光/枪芒池
  private readonly slashPool: SlashPool;
  private readonly slashes: PooledSlashArc[] = [];
  private slashCursor = 0;

  // 合批佛郎机炮弹/霰弹池（无炮弹时 count=0 即 0 DC）
  private readonly cannonballGeo: THREE.BufferGeometry;
  private readonly cannonballMat: THREE.MeshBasicMaterial;
  private readonly cannonballMesh: THREE.InstancedMesh;
  private readonly cannonballs: PooledCannonball[] = [];
  private cannonballCursor = 0;

  // 雪地倒伏痕迹
  private readonly stainGeo: THREE.PlaneGeometry;
  private readonly stainTexture: THREE.CanvasTexture;
  private readonly stainMat: THREE.MeshBasicMaterial;
  private readonly stainMesh: THREE.InstancedMesh;
  private stainCursor = 0;
  private stainTotal = 0;

  // 指令脉冲地面环
  private readonly pulseGeo: THREE.InstancedBufferGeometry;
  private readonly pulsePosScaleAttr: THREE.InstancedBufferAttribute;
  private readonly pulseColorAlphaAttr: THREE.InstancedBufferAttribute;
  private readonly pulseMat: THREE.ShaderMaterial;
  private readonly pulseMesh: THREE.Mesh;
  private readonly pulses: CommandPulseEntry[] = [];
  private pulseCursor = 0;

  // 全战场编队战术环 / 射程环 / 指令线合批（1 DrawCall）
  private readonly overlayLinePositions = new Float32Array(MAX_OVERLAY_LINE_VERTS * 3);
  private readonly overlayLineColors = new Float32Array(MAX_OVERLAY_LINE_VERTS * 3);
  private readonly overlayLinePosAttr: THREE.BufferAttribute;
  private readonly overlayLineColAttr: THREE.BufferAttribute;
  private readonly overlayLineGeo: THREE.BufferGeometry;
  private readonly overlayLineMat: THREE.LineBasicMaterial;
  private readonly overlayLines: THREE.LineSegments;
  private overlayLineVertCount = 0;

  // 共享世界战旗 InstancedMesh 合批（3 DrawCalls）
  private readonly bannerPoleGeo: THREE.BufferGeometry;
  private readonly bannerTipGeo: THREE.BufferGeometry;
  private readonly bannerFlagGeo: THREE.BufferGeometry;
  private readonly bannerPoleMat: THREE.MeshStandardMaterial;
  private readonly bannerTipMat: THREE.MeshStandardMaterial;
  private readonly bannerFlagMat: THREE.MeshStandardMaterial;
  private readonly bannerPoleInst: THREE.InstancedMesh;
  private readonly bannerTipInst: THREE.InstancedMesh;
  private readonly bannerFlagInst: THREE.InstancedMesh;
  private readonly bannerFlagPhaseAttr: THREE.InstancedBufferAttribute;
  private readonly flagShaderUniforms = {
    uTime: { value: 0 },
    uWind: { value: 0.7 },
  };

  // 右键拖拽拉阵地面预览（淡金方阵足迹框 #E8D5A3 线宽 0.14 透明度 0.40）
  private readonly previewGroup = new THREE.Group();
  private readonly previewLine: THREE.Line;
  private readonly previewFootprintLine: THREE.Line;
  private readonly previewFootprintRibbon: THREE.Mesh;
  private readonly previewFootprintRibbonPositions = new Float32Array(256 * 3);
  private readonly previewFootprintRibbonPosAttr: THREE.BufferAttribute;
  private readonly hoverFootprintRibbon: THREE.Mesh;
  private readonly hoverFootprintRibbonPositions = new Float32Array(1536 * 3);
  private readonly hoverFootprintRibbonPosAttr: THREE.BufferAttribute;
  private hoverFootprintVertCount = 0;
  private readonly previewBlockedLine: THREE.Line;
  private readonly previewBlockedCross: THREE.LineSegments;
  private readonly previewArrows: THREE.Line[] = [];
  private hoveredSquadId: string | null = null;

  private clock = 0;
  private campfireTimer = 0;
  private campfireCursor = 0;
  private omenDustTimer = 0;
  private omenVolleyTimer = 0;
  private omenFlagsPlaced = false;
  private readonly omenPoleInst: THREE.InstancedMesh;
  private readonly omenFlagInst: THREE.InstancedMesh;

  // 零分配临时演算对象
  private readonly lookScratch = new THREE.Vector3();
  private readonly arrowDummy = new THREE.Object3D();
  private readonly tmpCol = new THREE.Color();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpNorm = new THREE.Vector3();
  private readonly tmpAlignQuat = new THREE.Quaternion();
  private readonly tmpYawQuat = new THREE.Quaternion();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpMat = new THREE.Matrix4();

  constructor(scene: THREE.Scene, textures?: AssetTextureSet) {
    this.scene = scene;
    this.textures = textures ?? getAssetTextures();
    this.root.name = 'battle_vfx_layer';
    this.scene.add(this.root);

    // 1. GPU Billboard 粒子合批池
    this.normalPool = createBillboardPool(
      'vfx_billboard_normal',
      MAX_NORMAL_POOL,
      this.textures.smokeSprite,
      false,
    );
    this.additivePool = createBillboardPool(
      'vfx_billboard_additive',
      MAX_ADDITIVE_POOL,
      this.textures.glowSprite,
      true,
    );
    this.root.add(this.normalPool.mesh, this.additivePool.mesh);

    for (let i = 0; i < MAX_COMBAT_NORMAL; i++) {
      this.normalParticles.push({
        active: false,
        kind: 'smoke',
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 1,
        startScale: 1,
        endScale: 2,
        peakOpacity: 0.4,
        rot: 0,
        spin: 0,
        r: 1,
        g: 1,
        b: 1,
      });
    }
    for (let i = 0; i < MAX_ADDITIVE_POOL; i++) {
      this.additiveParticles.push({
        active: false,
        kind: 'flash',
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        life: 0.2,
        startScale: 0.5,
        endScale: 1,
        peakOpacity: 0.85,
        rot: 0,
        spin: 0,
        r: 1,
        g: 0.8,
        b: 0.4,
      });
    }
    this.prewarmSnowAndSand();

    // 2. 合批羽箭与轨迹
    this.arrowGeo = buildMergedArrowGeometry();
    this.arrowMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.18,
      side: THREE.DoubleSide,
    });
    this.arrowMesh = new THREE.InstancedMesh(this.arrowGeo, this.arrowMat, MAX_ARROWS);
    this.arrowMesh.name = 'vfx_arrows_instanced';
    this.arrowMesh.frustumCulled = false;
    this.arrowMesh.count = 0;
    this.arrowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.root.add(this.arrowMesh);

    for (let i = 0; i < MAX_ARROWS; i++) {
      this.arrows.push({
        active: false,
        planted: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        gravity: 15.5,
        squadId: '',
        age: 0,
        maxAge: 8,
        isMing: false,
        matrix: new THREE.Matrix4(),
      });
    }

    this.trailGeo = new THREE.BufferGeometry();
    this.trailPosAttr = new THREE.BufferAttribute(this.trailPositions, 3);
    this.trailPosAttr.setUsage(THREE.DynamicDrawUsage);
    this.trailColAttr = new THREE.BufferAttribute(this.trailColors, 3);
    this.trailColAttr.setUsage(THREE.DynamicDrawUsage);
    this.trailGeo.setAttribute('position', this.trailPosAttr);
    this.trailGeo.setAttribute('color', this.trailColAttr);
    this.trailGeo.setDrawRange(0, 0);
    this.trailMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    this.trailLines = new THREE.LineSegments(this.trailGeo, this.trailMat);
    this.trailLines.name = 'vfx_arrow_trails';
    this.trailLines.frustumCulled = false;
    this.trailLines.renderOrder = 4;
    this.root.add(this.trailLines);

    // 2.5 合批兵刃刀光/枪芒池（单 DrawCall）
    this.slashPool = createSlashPool(MAX_SLASHES);
    this.root.add(this.slashPool.mesh);
    for (let i = 0; i < MAX_SLASHES; i++) {
      this.slashes.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        scale: 1,
        pitch: 0,
        roll: 0,
        age: 0,
        life: 0.11,
        r: 1,
        g: 1,
        b: 1,
        style: 0,
      });
    }

    // 2.6 佛郎机炮弹/霰弹池（暗红灼热铁弹微弱烟尾，严禁现代高亮曳光）
    this.cannonballGeo = new THREE.SphereGeometry(0.18, 8, 6);
    this.cannonballMat = new THREE.MeshBasicMaterial({ color: 0x8c2a18 });
    this.cannonballMesh = new THREE.InstancedMesh(
      this.cannonballGeo,
      this.cannonballMat,
      MAX_CANNONBALLS,
    );
    this.cannonballMesh.name = 'vfx_cannonballs';
    this.cannonballMesh.frustumCulled = false;
    this.cannonballMesh.count = 0;
    this.cannonballMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.root.add(this.cannonballMesh);
    for (let i = 0; i < MAX_CANNONBALLS; i++) {
      this.cannonballs.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        gravity: 24.0,
        age: 0,
        maxAge: 1.5,
        scale: 1,
        trailCd: 0,
      });
    }

    // 3. 雪地倒伏痕迹（泥雪灰褐印记，无血雾红浆）
    this.stainGeo = new THREE.PlaneGeometry(1, 1);
    this.stainGeo.rotateX(-Math.PI / 2);
    this.stainTexture = buildSnowStainTexture();
    this.stainMat = new THREE.MeshBasicMaterial({
      map: this.stainTexture,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.stainMesh = new THREE.InstancedMesh(this.stainGeo, this.stainMat, MAX_STAINS);
    this.stainMesh.name = 'vfx_snow_stains';
    this.stainMesh.frustumCulled = false;
    this.stainMesh.renderOrder = 2;
    this.stainMesh.count = 0;
    this.stainMesh.userData.excludeFromAO = true;
    this.root.add(this.stainMesh);

    // 4. 指令地面脉冲环
    const baseRing = new THREE.RingGeometry(0.76, 1.0, 28);
    baseRing.rotateX(-Math.PI / 2);
    this.pulseGeo = new THREE.InstancedBufferGeometry();
    this.pulseGeo.index = baseRing.index;
    this.pulseGeo.attributes.position = baseRing.attributes.position;
    this.pulseGeo.instanceCount = 0;

    this.pulsePosScaleAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PULSES * 4), 4);
    this.pulseColorAlphaAttr = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX_PULSES * 4),
      4,
    );
    this.pulsePosScaleAttr.setUsage(THREE.DynamicDrawUsage);
    this.pulseColorAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    this.pulseGeo.setAttribute('aPosScale', this.pulsePosScaleAttr);
    this.pulseGeo.setAttribute('aColorAlpha', this.pulseColorAlphaAttr);

    this.pulseMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: true,
      vertexShader: /* glsl */ `
        attribute vec4 aPosScale;
        attribute vec4 aColorAlpha;
        varying vec4 vColorAlpha;
        void main() {
          vColorAlpha = aColorAlpha;
          vec3 worldCenter = aPosScale.xyz;
          vec3 pos = vec3(
            position.x * aPosScale.w + worldCenter.x,
            position.y + worldCenter.y,
            position.z * aPosScale.w + worldCenter.z
          );
          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec4 vColorAlpha;
        void main() {
          if (vColorAlpha.a < 0.005) discard;
          gl_FragColor = vColorAlpha;
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.pulseMesh = new THREE.Mesh(this.pulseGeo, this.pulseMat);
    this.pulseMesh.name = 'vfx_command_pulses';
    this.pulseMesh.frustumCulled = false;
    this.pulseMesh.renderOrder = 7;
    this.pulseMesh.userData.excludeFromAO = true;
    this.root.add(this.pulseMesh);

    for (let i = 0; i < MAX_PULSES; i++) {
      this.pulses.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        age: 0,
        life: 0.6,
        startScale: 0.8,
        endScale: 3.6,
        r: 1,
        g: 0.85,
        b: 0.45,
      });
    }

    // 5. 全军编队战术环/指令线合批 & 世界空间编队战旗 InstancedMesh 合批（4 DrawCalls）
    this.overlayLineGeo = new THREE.BufferGeometry();
    this.overlayLinePosAttr = new THREE.BufferAttribute(this.overlayLinePositions, 3);
    this.overlayLineColAttr = new THREE.BufferAttribute(this.overlayLineColors, 3);
    this.overlayLinePosAttr.setUsage(THREE.DynamicDrawUsage);
    this.overlayLineColAttr.setUsage(THREE.DynamicDrawUsage);
    this.overlayLineGeo.setAttribute('position', this.overlayLinePosAttr);
    this.overlayLineGeo.setAttribute('color', this.overlayLineColAttr);
    this.overlayLineGeo.setDrawRange(0, 0);
    this.overlayLineMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.overlayLines = new THREE.LineSegments(this.overlayLineGeo, this.overlayLineMat);
    this.overlayLines.name = 'vfx_squad_overlays_batched';
    this.overlayLines.frustumCulled = false;
    this.overlayLines.renderOrder = 6;
    this.overlayLines.userData.excludeFromAO = true;
    this.root.add(this.overlayLines);

    // 淡金方阵足迹框（#E8D5A3、线宽 0.14m、透明度 0.40、NormalBlending，仅悬停或拖阵预览显示）
    const footprintRibbonMat = new THREE.MeshBasicMaterial({
      color: 0xe8d5a3,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    });
    const hoverRibbonGeo = new THREE.BufferGeometry();
    this.hoverFootprintRibbonPosAttr = new THREE.BufferAttribute(
      this.hoverFootprintRibbonPositions,
      3,
    );
    this.hoverFootprintRibbonPosAttr.setUsage(THREE.DynamicDrawUsage);
    hoverRibbonGeo.setAttribute('position', this.hoverFootprintRibbonPosAttr);
    hoverRibbonGeo.setDrawRange(0, 0);
    this.hoverFootprintRibbon = new THREE.Mesh(hoverRibbonGeo, footprintRibbonMat);
    this.hoverFootprintRibbon.name = 'vfx_hover_footprint_box';
    this.hoverFootprintRibbon.frustumCulled = false;
    this.hoverFootprintRibbon.renderOrder = 6;
    this.hoverFootprintRibbon.userData.excludeFromAO = true;
    this.root.add(this.hoverFootprintRibbon);

    const previewRibbonGeo = new THREE.BufferGeometry();
    this.previewFootprintRibbonPosAttr = new THREE.BufferAttribute(
      this.previewFootprintRibbonPositions,
      3,
    );
    this.previewFootprintRibbonPosAttr.setUsage(THREE.DynamicDrawUsage);
    previewRibbonGeo.setAttribute('position', this.previewFootprintRibbonPosAttr);
    previewRibbonGeo.setDrawRange(0, 0);
    this.previewFootprintRibbon = new THREE.Mesh(previewRibbonGeo, footprintRibbonMat);
    this.previewFootprintRibbon.name = 'vfx_preview_footprint_box';
    this.previewFootprintRibbon.frustumCulled = false;
    this.previewFootprintRibbon.renderOrder = 7;
    this.previewFootprintRibbon.userData.excludeFromAO = true;
    this.previewGroup.add(this.previewFootprintRibbon);

    this.bannerPoleGeo = new THREE.CylinderGeometry(0.028, 0.036, 3.55, 6);
    this.bannerPoleGeo.translate(0, 1.775, 0);
    this.bannerTipGeo = new THREE.ConeGeometry(0.032, 0.12, 6);
    this.bannerTipGeo.translate(0, 3.62, 0);
    this.bannerFlagGeo = buildSwallowtailFlagGeometry(1.55, 0.82, 10, 4);
    this.bannerFlagGeo.translate(0.025, 3.1, 0);
    this.bannerFlagPhaseAttr = new THREE.InstancedBufferAttribute(
      new Float32Array(MAX_SQUAD_BANNERS),
      1,
    );
    this.bannerFlagPhaseAttr.setUsage(THREE.DynamicDrawUsage);
    this.bannerFlagGeo.setAttribute('aFlagPhase', this.bannerFlagPhaseAttr);

    this.bannerPoleMat = new THREE.MeshStandardMaterial({
      color: 0x4f3b28,
      roughness: 0.86,
      metalness: 0.02,
    });
    this.bannerTipMat = new THREE.MeshStandardMaterial({
      color: 0xa4acb5,
      roughness: 0.36,
      metalness: 0.86,
    });
    this.bannerFlagMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.textures.canvasTent.map,
      bumpMap: this.textures.canvasTent.bumpMap,
      bumpScale: 0.015,
      roughness: 0.9,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    this.bannerFlagMat.customProgramCacheKey = () => 'sarhu_squad_flag_instanced_v1';
    this.bannerFlagMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.flagShaderUniforms.uTime;
      shader.uniforms.uWind = this.flagShaderUniforms.uWind;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
attribute float aFlagPhase;
uniform float uTime;
uniform float uWind;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
float fx = clamp((transformed.x - 0.025) / 1.55, 0.0, 1.0);
float wave = sin(fx * 6.5 - uTime * (4.8 + uWind * 3.2) + aFlagPhase) * (0.09 + uWind * 0.06) * fx
           + sin(fx * 12.0 - uTime * 8.4 + (transformed.y - 3.10) * 5.0 + aFlagPhase) * 0.03 * fx;
transformed.z += wave;
transformed.y -= fx * fx * 0.055;`,
        );
    };

    this.tmpMat.identity();
    this.tmpCol.setHex(0xffffff);

    this.bannerPoleInst = new THREE.InstancedMesh(
      this.bannerPoleGeo,
      this.bannerPoleMat,
      MAX_SQUAD_BANNERS,
    );
    this.bannerPoleInst.name = 'vfx_squad_banner_poles';
    this.bannerPoleInst.frustumCulled = false;
    this.bannerPoleInst.userData.excludeFromAO = true;
    this.bannerPoleInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bannerPoleInst.setMatrixAt(0, this.tmpMat);
    this.bannerPoleInst.count = 0;

    this.bannerTipInst = new THREE.InstancedMesh(
      this.bannerTipGeo,
      this.bannerTipMat,
      MAX_SQUAD_BANNERS,
    );
    this.bannerTipInst.name = 'vfx_squad_banner_tips';
    this.bannerTipInst.frustumCulled = false;
    this.bannerTipInst.userData.excludeFromAO = true;
    this.bannerTipInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bannerTipInst.setMatrixAt(0, this.tmpMat);
    this.bannerTipInst.count = 0;

    this.bannerFlagInst = new THREE.InstancedMesh(
      this.bannerFlagGeo,
      this.bannerFlagMat,
      MAX_SQUAD_BANNERS,
    );
    this.bannerFlagInst.name = 'vfx_squad_banner_flags';
    this.bannerFlagInst.frustumCulled = false;
    this.bannerFlagInst.userData.excludeFromAO = true;
    this.bannerFlagInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bannerFlagInst.setMatrixAt(0, this.tmpMat);
    this.bannerFlagInst.setColorAt(0, this.tmpCol);
    if (this.bannerFlagInst.instanceColor) {
      this.bannerFlagInst.instanceColor.setUsage(THREE.DynamicDrawUsage);
      this.bannerFlagInst.instanceColor.needsUpdate = true;
    }
    this.bannerFlagInst.count = 0;

    this.root.add(this.bannerPoleInst, this.bannerTipInst, this.bannerFlagInst);

    const omenFlagGeo = this.bannerFlagGeo.clone();
    omenFlagGeo.deleteAttribute('aFlagPhase');
    omenFlagGeo.setAttribute(
      'aFlagPhase',
      new THREE.InstancedBufferAttribute(new Float32Array([0.4, 1.3, 2.2, 3.5]), 1),
    );
    this.omenPoleInst = new THREE.InstancedMesh(this.bannerPoleGeo, this.bannerPoleMat, 4);
    this.omenPoleInst.name = 'vfx_south_shore_omen_poles';
    this.omenPoleInst.frustumCulled = true;
    this.omenPoleInst.userData.excludeFromAO = true;
    this.omenPoleInst.count = 0;
    this.omenPoleInst.visible = false;
    this.omenFlagInst = new THREE.InstancedMesh(omenFlagGeo, this.bannerFlagMat, 4);
    this.omenFlagInst.name = 'vfx_south_shore_omen_flags';
    this.omenFlagInst.frustumCulled = true;
    this.omenFlagInst.userData.excludeFromAO = true;
    this.omenFlagInst.setColorAt(0, this.tmpCol);
    if (this.omenFlagInst.instanceColor) {
      this.omenFlagInst.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    this.omenFlagInst.count = 0;
    this.omenFlagInst.visible = false;
    this.root.add(this.omenPoleInst, this.omenFlagInst);

    // 6. 右键拖拽拉阵地面预览（淡金方阵足迹框 #E8D5A3 透明度 0.40，禁 Additive/Bloom）
    const previewGeo = new THREE.BufferGeometry();
    previewGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24 * 3), 3));
    const previewMat = new THREE.LineBasicMaterial({
      color: 0xe8d5a3,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.previewLine = new THREE.Line(previewGeo, previewMat);
    this.previewLine.renderOrder = 8;
    this.previewGroup.add(this.previewLine);

    const footprintGeo = new THREE.BufferGeometry();
    footprintGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(5 * 3), 3));
    const footprintMat = new THREE.LineBasicMaterial({
      color: 0xe8d5a3,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.previewFootprintLine = new THREE.Line(footprintGeo, footprintMat);
    this.previewFootprintLine.renderOrder = 7;
    this.previewGroup.add(this.previewFootprintLine);

    const blockedGeo = new THREE.BufferGeometry();
    blockedGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(16 * 3), 3));
    const blockedMat = new THREE.LineBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.previewBlockedLine = new THREE.Line(blockedGeo, blockedMat);
    this.previewBlockedLine.renderOrder = 9;
    this.previewBlockedLine.visible = false;
    this.previewGroup.add(this.previewBlockedLine);

    const crossGeo = new THREE.BufferGeometry();
    crossGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(4 * 3), 3));
    this.previewBlockedCross = new THREE.LineSegments(crossGeo, blockedMat);
    this.previewBlockedCross.renderOrder = 9;
    this.previewBlockedCross.visible = false;
    this.previewGroup.add(this.previewBlockedCross);

    for (let i = 0; i < 3; i++) {
      const aGeo = new THREE.BufferGeometry();
      aGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
      const arrow = new THREE.Line(aGeo, previewMat);
      arrow.renderOrder = 8;
      this.previewGroup.add(arrow);
      this.previewArrows.push(arrow);
    }
    this.previewGroup.visible = false;
    this.root.add(this.previewGroup);
  }

  private prewarmSnowAndSand(): void {
    for (let i = 0; i < SNOW_SAND_COUNT; i++) {
      this.flakes.push({
        offX: (Math.random() - 0.5) * 76,
        offY: Math.random() * 34,
        offZ: (Math.random() - 0.5) * 76,
        fallSpeed: 1.8 + Math.random() * 1.6,
        swayPhase: Math.random() * Math.PI * 2,
        baseScale: 0.16 + Math.random() * 0.14,
        rot: Math.random() * Math.PI * 2,
      });
    }
  }

  private spawnNormalParticle(opts: {
    kind: NormalParticleKind;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    life: number;
    startScale: number;
    endScale: number;
    peakOpacity: number;
    color: number;
  }): void {
    const p = this.normalParticles[this.normalCursor++ % this.normalParticles.length];
    this.tmpCol.setHex(opts.color);
    p.active = true;
    p.kind = opts.kind;
    p.x = opts.x;
    p.y = opts.y;
    p.z = opts.z;
    p.vx = opts.vx;
    p.vy = opts.vy;
    p.vz = opts.vz;
    p.age = 0;
    p.life = opts.life;
    p.startScale = opts.startScale;
    p.endScale = opts.endScale;
    p.peakOpacity = opts.peakOpacity;
    p.rot = Math.random() * Math.PI * 2;
    p.spin = (Math.random() - 0.5) * (opts.kind === 'smoke' ? 0.45 : 0.8);
    p.r = this.tmpCol.r;
    p.g = this.tmpCol.g;
    p.b = this.tmpCol.b;
  }

  private spawnAdditiveParticle(opts: {
    kind: AdditiveParticleKind;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    life: number;
    startScale: number;
    endScale: number;
    peakOpacity: number;
    color: number;
  }): void {
    const p = this.additiveParticles[this.additiveCursor++ % this.additiveParticles.length];
    this.tmpCol.setHex(opts.color);
    p.active = true;
    p.kind = opts.kind;
    p.x = opts.x;
    p.y = opts.y;
    p.z = opts.z;
    p.vx = opts.vx;
    p.vy = opts.vy;
    p.vz = opts.vz;
    p.age = 0;
    p.life = opts.life;
    p.startScale = opts.startScale;
    p.endScale = opts.endScale;
    p.peakOpacity = opts.peakOpacity;
    p.rot = Math.random() * Math.PI * 2;
    p.spin = (Math.random() - 0.5) * 0.8;
    p.r = this.tmpCol.r;
    p.g = this.tmpCol.g;
    p.b = this.tmpCol.b;
  }

  private spawnCannonFire(ev: BattleEvent): void {
    const tx = ev.targetX ?? ev.x + 28;
    const tz = ev.targetZ ?? ev.z;
    const dx = tx - ev.x;
    const dz = tz - ev.z;
    const dist = Math.hypot(dx, dz) || 1;
    const dirX = dx / dist;
    const dirZ = dz / dist;
    const perpX = -dirZ;
    const perpZ = dirX;
    const isCanister = ev.fireMode === 'SALVO_FIRE';
    const pieces = Math.min(6, Math.max(2, ev.count ?? 4));

    for (let i = 0; i < pieces; i++) {
      const lat = (i - (pieces - 1) * 0.5) * 3.8;
      const mx = ev.x + perpX * lat + dirX * 1.1;
      const mz = ev.z + perpZ * lat + dirZ * 1.1;
      const my = sampleTerrainHeight(mx, mz) + 1.38;

      this.spawnAdditiveParticle({
        kind: 'flash',
        x: mx,
        y: my,
        z: mz,
        vx: dirX * 3.2,
        vy: 0.35,
        vz: dirZ * 3.2,
        life: 0.22,
        startScale: 1.1,
        endScale: 2.8,
        peakOpacity: 0.98,
        color: 0xff9b38,
      });

      const smokePuffs = isCanister ? 4 : 3;
      const lateralSpread = isCanister ? 2.4 : 0.9;
      for (let s = 0; s < smokePuffs; s++) {
        const latJitter = (Math.random() - 0.5) * lateralSpread;
        this.spawnNormalParticle({
          kind: 'smoke',
          x: mx + dirX * (0.4 + s * 0.65) + perpX * latJitter * 0.35,
          y: my + 0.15 + s * 0.22,
          z: mz + dirZ * (0.4 + s * 0.65) + perpZ * latJitter * 0.35,
          vx: dirX * (isCanister ? 3.4 - s * 0.35 : 2.6 - s * 0.4) + perpX * latJitter,
          vy: 0.75 + Math.random() * 0.55,
          vz: dirZ * (isCanister ? 3.4 - s * 0.35 : 2.6 - s * 0.4) + perpZ * latJitter,
          life: 4.5 + Math.random() * 2.0,
          startScale: isCanister ? 1.35 : 1.15,
          endScale: (isCanister ? 5.6 : 4.8) + Math.random() * 1.4,
          peakOpacity: isCanister ? 0.68 : 0.64,
          color: s <= 1 ? 0xf2ede4 : 0xc7c2ba,
        });
      }

      const shotCount = isCanister ? 2 : 1;
      for (let k = 0; k < shotCount; k++) {
        const cb = this.cannonballs[this.cannonballCursor++ % this.cannonballs.length];
        const ex = tx + (Math.random() - 0.5) * (isCanister ? 6.5 : 3.0);
        const ez = tz + (Math.random() - 0.5) * (isCanister ? 6.5 : 3.0);
        const ey = sampleTerrainHeight(ex, ez) + 0.4;
        const hDist = Math.hypot(ex - mx, ez - mz);
        const flight = isCanister ? clamp(hDist / 52, 0.2, 0.75) : clamp(hDist / 36, 0.32, 1.55);
        const g = isCanister ? 12.0 : 22.0;

        cb.active = true;
        cb.age = 0;
        cb.maxAge = flight;
        cb.gravity = g;
        cb.scale = isCanister ? 0.68 : 1.15;
        cb.trailCd = 0;
        cb.pos.set(mx, my, mz);
        cb.vel.set(
          (ex - mx) / flight,
          (ey - my + 0.5 * g * flight * flight) / flight,
          (ez - mz) / flight,
        );
      }
    }
  }

  private spawnCannonImpact(ev: BattleEvent): void {
    const y0 = sampleTerrainHeight(ev.x, ev.z);
    const radius = ev.splashRadius ?? 4.8;
    const isCanister = ev.fireMode === 'SALVO_FIRE';

    this.spawnCommandPulse(ev.x, ev.z, 'attack', y0);

    for (let i = 0; i < (isCanister ? 5 : 4); i++) {
      this.spawnAdditiveParticle({
        kind: 'flash',
        x: ev.x + (Math.random() - 0.5) * (radius * 0.5),
        y: y0 + 0.55 + Math.random() * 0.4,
        z: ev.z + (Math.random() - 0.5) * (radius * 0.5),
        vx: (Math.random() - 0.5) * 2.5,
        vy: 1.8 + Math.random() * 1.4,
        vz: (Math.random() - 0.5) * 2.5,
        life: 0.24,
        startScale: 1.2,
        endScale: isCanister ? 3.2 : 4.2,
        peakOpacity: 0.96,
        color: 0xffaa44,
      });
    }

    for (let i = 0; i < (isCanister ? 8 : 12); i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.6 + Math.random() * 3.4;
      this.spawnNormalParticle({
        kind: 'dust',
        x: ev.x + Math.cos(ang) * (Math.random() * radius * 0.4),
        y: y0 + 0.35,
        z: ev.z + Math.sin(ang) * (Math.random() * radius * 0.4),
        vx: Math.cos(ang) * spd,
        vy: 2.2 + Math.random() * 2.4,
        vz: Math.sin(ang) * spd,
        life: 1.6 + Math.random() * 1.2,
        startScale: 0.95,
        endScale: 3.4 + Math.random() * 1.5,
        peakOpacity: 0.62,
        color: i % 3 === 0 ? 0x5c574f : 0x9b8c76,
      });
    }
  }

  private spawnMatchlockVolley(ev: BattleEvent): void {
    const dx = (ev.targetX ?? ev.x + 8) - ev.x;
    const dz = (ev.targetZ ?? ev.z - 8) - ev.z;
    const dist = Math.hypot(dx, dz) || 1;
    const dirX = dx / dist;
    const dirZ = dz / dist;
    const perpX = -dirZ;
    const perpZ = dirX;
    const originGround = sampleTerrainHeight(ev.x, ev.z);
    const originWallLift = Math.max(0, ev.y - originGround);

    const isSalvo = ev.fireMode === 'SALVO_FIRE';
    const rankShift = ev.fireMode === 'RANK_FIRE' ? (1 - (ev.rankIndex ?? 0)) * 0.95 : 0;

    // 齐射爆发：26–38 团厚密烟墙；分层轮放：14–24 团错峰烟浪
    const puffCount = isSalvo
      ? clamp(Math.ceil((ev.count ?? 44) * 0.72), 26, 38)
      : clamp(Math.ceil((ev.count ?? 28) * 0.62), 14, 24);
    const frontSpan = Math.min(20.0, Math.max(9.0, puffCount * 0.62));

    for (let s = 0; s < puffCount; s++) {
      const t = puffCount > 1 ? s / (puffCount - 1) - 0.5 : 0;
      const lateral = t * frontSpan + (Math.random() - 0.5) * 1.4;
      const depth = rankShift + (Math.random() - 0.3) * (isSalvo ? 2.4 : 1.5);
      const ox = ev.x + perpX * lateral + dirX * (0.65 + depth);
      const oz = ev.z + perpZ * lateral + dirZ * (0.65 + depth);
      const oy =
        sampleTerrainHeight(ox, oz) + (originWallLift > 0.4 ? originWallLift : 0) + 1.38;

      if (s % 2 === 0 || s < (isSalvo ? 18 : 11)) {
        this.spawnAdditiveParticle({
          kind: 'flash',
          x: ox + dirX * 0.32,
          y: oy,
          z: oz + dirZ * 0.32,
          vx: dirX * 1.8,
          vy: 0.16,
          vz: dirZ * 1.8,
          life: isSalvo ? 0.13 : 0.11,
          startScale: isSalvo ? 0.56 : 0.46,
          endScale: isSalvo ? 1.12 : 0.94,
          peakOpacity: isSalvo ? 0.96 : 0.9,
          color: 0xffb257,
        });
      }

      this.spawnNormalParticle({
        kind: 'smoke',
        x: ox + dirX * 0.5,
        y: oy + 0.08 + Math.random() * 0.14,
        z: oz + dirZ * 0.5,
        vx: dirX * (1.5 + Math.random() * 0.6) + 0.65,
        vy: 0.48 + Math.random() * 0.42,
        vz: dirZ * (1.5 + Math.random() * 0.6) + 0.45,
        life: (isSalvo ? 4.8 : 4.2) + Math.random() * 2.2,
        startScale: (isSalvo ? 0.88 : 0.76) + Math.random() * 0.25,
        endScale: (isSalvo ? 3.9 : 3.4) + Math.random() * 1.5,
        peakOpacity: isSalvo ? 0.58 : 0.5,
        color: Math.random() > 0.42 ? 0xebe6de : 0xd9d4ca,
      });
    }
  }

  private spawnArrowVolley(ev: BattleEvent): void {
    const tx = ev.targetX ?? ev.x - 16;
    const tz = ev.targetZ ?? ev.z + 16;
    const isMingArcher =
      ev.faction === 'ming' || (ev.unitType as string | undefined) === 'ming_archer';
    const isHighArc = isMingArcher || ev.fireMode === 'ARC_FIRE' || (ev.arcHeight ?? 0) > 0;
    const sqKey = ev.squadId ?? '';

    let desiredCount = clamp(
      Math.ceil((ev.count ?? 40) * (isHighArc ? 0.42 : 0.45)),
      isHighArc ? 12 : 24,
      isHighArc ? VFX_ARCHER_TUNING.MAX_VISIBLE_ARROWS_PER_SQUAD : 48,
    );
    if (isHighArc && sqKey) {
      let activeFlyingForSq = 0;
      for (let k = 0; k < this.arrows.length; k++) {
        const cur = this.arrows[k];
        if (cur.active && !cur.planted && cur.squadId === sqKey) {
          activeFlyingForSq++;
        }
      }
      const budget = Math.max(0, VFX_ARCHER_TUNING.MAX_VISIBLE_ARROWS_PER_SQUAD - activeFlyingForSq);
      desiredCount = Math.min(desiredCount, Math.max(4, budget));
    }

    const originGround = sampleTerrainHeight(ev.x, ev.z);
    const originWallLift = Math.max(0, ev.y - originGround);
    const targetGround = sampleTerrainHeight(tx, tz);
    const targetWallLift =
      ev.targetY !== undefined ? Math.max(0, ev.targetY - targetGround) : 0;

    for (let i = 0; i < desiredCount; i++) {
      const a = this.arrows[this.arrowCursor++ % this.arrows.length];
      const sx = ev.x + (Math.random() - 0.5) * 12.0;
      const sz = ev.z + (Math.random() - 0.5) * 9.5;
      const sy =
        sampleTerrainHeight(sx, sz) +
        (originWallLift > 0.4 ? originWallLift : 0) +
        1.58;

      const ex = tx + (Math.random() - 0.5) * 13.0;
      const ez = tz + (Math.random() - 0.5) * 13.0;
      const ey =
        sampleTerrainHeight(ex, ez) +
        (targetWallLift > 0.4 ? targetWallLift : 0) +
        0.3 +
        Math.random() * 0.45;

      const horizDist = Math.hypot(ex - sx, ez - sz);
      let flightTime: number;
      let gravity: number;
      if (isHighArc) {
        // 明军步营弓手高抛抛物线越阵/越墙弧射（复用现有箭池 +0 DC）
        const desiredApex =
          ev.arcHeight ??
          clamp(
            horizDist * VFX_ARCHER_TUNING.ARC_APEX_RATIO,
            VFX_ARCHER_TUNING.ARC_APEX_MIN_M,
            VFX_ARCHER_TUNING.ARC_APEX_MAX_M,
          );
        flightTime = clamp(horizDist / 18.5 + (Math.random() - 0.5) * 0.14, 0.72, 2.05);
        gravity = clamp((8 * desiredApex) / (flightTime * flightTime), 15.5, 34.0);
      } else {
        flightTime = clamp(horizDist / 26 + (Math.random() - 0.5) * 0.14, 0.45, 1.55);
        gravity = 15.5;
      }
      const vx = (ex - sx) / flightTime;
      const vz = (ez - sz) / flightTime;
      const vy = (ey - sy + 0.5 * gravity * flightTime * flightTime) / flightTime;

      a.active = true;
      a.planted = false;
      a.age = 0;
      a.maxAge = 8.2 + Math.random() * 2.4;
      a.isMing = isMingArcher;
      a.gravity = gravity;
      a.squadId = sqKey;
      a.pos.set(sx, sy, sz);
      a.vel.set(vx, vy, vz);

      this.arrowDummy.position.copy(a.pos);
      this.lookScratch.copy(a.pos).add(a.vel);
      this.arrowDummy.lookAt(this.lookScratch);
      this.arrowDummy.updateMatrix();
      a.matrix.copy(this.arrowDummy.matrix);
    }
  }

  private spawnCavalryChargeDust(ev: BattleEvent): void {
    const tx = ev.targetX ?? ev.x + 8;
    const tz = ev.targetZ ?? ev.z;
    const dx = tx - ev.x;
    const dz = tz - ev.z;
    const len = Math.hypot(dx, dz) || 1;
    const dirX = dx / len;
    const dirZ = dz / len;
    const rightX = -dirZ;
    const rightZ = dirX;

    for (let i = 0; i < 6; i++) {
      const px = ev.x - dirX * (1.2 + Math.random() * 4.5) + rightX * (Math.random() - 0.5) * 6.5;
      const pz = ev.z - dirZ * (1.2 + Math.random() * 4.5) + rightZ * (Math.random() - 0.5) * 6.5;
      const py = sampleTerrainHeight(px, pz) + 0.25;
      const snow = sampleSnowMask(px, pz);
      const col = snow > 0.45 ? 0xd9e2ea : 0x9c896d;
      this.spawnNormalParticle({
        kind: 'dust',
        x: px,
        y: py,
        z: pz,
        vx: -dirX * 1.4 + (Math.random() - 0.5) * 0.9,
        vy: 0.72 + Math.random() * 0.5,
        vz: -dirZ * 1.4 + (Math.random() - 0.5) * 0.9,
        life: 1.9 + Math.random() * 0.9,
        startScale: 0.75,
        endScale: 2.9,
        peakOpacity: 0.36,
        color: col,
      });
    }
  }

  private spawnSlashArc(opts: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    scale: number;
    pitch: number;
    roll: number;
    life: number;
    color: number;
    style: number;
  }): void {
    const s = this.slashes[this.slashCursor++ % this.slashes.length];
    this.tmpCol.setHex(opts.color);
    s.active = true;
    s.x = opts.x;
    s.y = opts.y;
    s.z = opts.z;
    s.yaw = opts.yaw;
    s.scale = opts.scale;
    s.pitch = opts.pitch;
    s.roll = opts.roll;
    s.age = 0;
    s.life = opts.life;
    s.r = this.tmpCol.r;
    s.g = this.tmpCol.g;
    s.b = this.tmpCol.b;
    s.style = opts.style;
  }

  private spawnMeleeClash(ev: BattleEvent, camPos?: THREE.Vector3): void {
    const baseY = sampleTerrainHeight(ev.x, ev.z);
    for (let i = 0; i < 2; i++) {
      this.spawnNormalParticle({
        kind: 'dust',
        x: ev.x + (Math.random() - 0.5) * 2.4,
        y: baseY + 0.35,
        z: ev.z + (Math.random() - 0.5) * 2.4,
        vx: (Math.random() - 0.5) * 0.8 + 0.35,
        vy: 0.32 + Math.random() * 0.3,
        vz: (Math.random() - 0.5) * 0.8 + 0.25,
        life: 1.5,
        startScale: 0.75,
        endScale: 2.2,
        peakOpacity: ev.heavyHit ? 0.36 : 0.28,
        color: 0xa7916f,
      });
    }

    const nearCamera =
      !camPos || Math.hypot(ev.x - camPos.x, ev.z - camPos.z) <= 68;

    if (nearCamera && ev.unitType) {
      const yaw =
        typeof ev.facing === 'number'
          ? ev.facing
          : ev.targetX !== undefined && ev.targetZ !== undefined
            ? Math.atan2(ev.targetX - ev.x, ev.targetZ - ev.z)
            : 0;
      const hitY = Math.max(baseY + 0.85, ev.y);
      const flip = (this.slashCursor & 1) === 0 ? 1 : -1;

      if (ev.unitType === 'laterjin_heavy_melee') {
        this.spawnSlashArc({
          x: ev.x,
          y: hitY + 0.15,
          z: ev.z,
          yaw,
          scale: 1.85,
          pitch: 0.14,
          roll: 0.62 * flip,
          life: 0.13,
          color: 0xffc978,
          style: 0,
        });
      } else if (ev.unitType === 'laterjin_cavalry') {
        this.spawnSlashArc({
          x: ev.x,
          y: hitY + 0.22,
          z: ev.z,
          yaw,
          scale: 1.55,
          pitch: 0.18,
          roll: 0.48 * flip,
          life: 0.11,
          color: 0xd8e8f8,
          style: 0,
        });
      } else if (
        ev.unitType === 'ming_spearman' ||
        ev.unitType === 'ming_cavalry' ||
        ev.unitType === 'ming_liaodong_cavalry'
      ) {
        this.spawnSlashArc({
          x: ev.x,
          y: hitY + 0.08,
          z: ev.z,
          yaw,
          scale:
            ev.unitType === 'ming_cavalry' || ev.unitType === 'ming_liaodong_cavalry'
              ? 1.65
              : 1.45,
          pitch: 0.08,
          roll: 0.1 * flip,
          life: 0.095,
          color: 0xedf4ff,
          style: 1,
        });
      } else {
        this.spawnSlashArc({
          x: ev.x,
          y: hitY + 0.05,
          z: ev.z,
          yaw,
          scale: 1.25,
          pitch: 0.12,
          roll: -0.52 * flip,
          life: 0.1,
          color: 0xcfe0ee,
          style: 0,
        });
      }
    }

    const sparkCount = ev.blocked ? 5 : ev.heavyHit ? 4 : 2;
    const sparkColor = ev.blocked ? 0xffe3a8 : ev.heavyHit ? 0xffca78 : 0xffd796;
    const sparkLife = ev.blocked ? 0.15 : ev.heavyHit ? 0.17 : 0.16;
    const sparkY = Math.max(baseY + 1.05, ev.y);

    for (let i = 0; i < sparkCount; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (ev.blocked ? 2.6 : 1.8) + Math.random() * (ev.blocked ? 2.8 : 2.2);
      this.spawnAdditiveParticle({
        kind: 'spark',
        x: ev.x + (Math.random() - 0.5) * 0.75,
        y: sparkY,
        z: ev.z + (Math.random() - 0.5) * 0.75,
        vx: Math.cos(ang) * spd,
        vy: (ev.blocked ? 1.9 : 1.4) + Math.random() * 1.6,
        vz: Math.sin(ang) * spd,
        life: sparkLife,
        startScale: ev.heavyHit || ev.blocked ? 0.2 : 0.16,
        endScale: 0.04,
        peakOpacity: ev.blocked ? 0.92 : 0.84,
        color: sparkColor,
      });
    }
  }

  private spawnSnowStain(x: number, z: number, isCavalry = false): void {
    const y = sampleTerrainHeight(x, z);
    if (y < WORLD.waterLevel + 0.08) return;

    const normal = sampleTerrainNormal(x, z);
    this.tmpNorm.set(normal.x, normal.y, normal.z).normalize();
    this.tmpAlignQuat.setFromUnitVectors(this.tmpUp, this.tmpNorm);
    this.tmpYawQuat.setFromAxisAngle(this.tmpUp, Math.random() * Math.PI * 2);
    this.tmpQuat.multiplyQuaternions(this.tmpAlignQuat, this.tmpYawQuat);
    this.tmpPos.set(x, y + 0.04, z);
    const s = (0.85 + Math.random() * 0.6) * (isCavalry ? 1.35 : 1.0);
    this.tmpScale.set(s, 1, s * (0.85 + Math.random() * 0.3));
    this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);

    const writeIdx = this.stainCursor++ % MAX_STAINS;
    this.stainMesh.setMatrixAt(writeIdx, this.tmpMat);
    this.stainTotal = Math.min(MAX_STAINS, this.stainTotal + 1);
    this.stainMesh.count = this.stainTotal;
    this.stainMesh.instanceMatrix.clearUpdateRanges();
    this.stainMesh.instanceMatrix.addUpdateRange(writeIdx * 16, 16);
    this.stainMesh.instanceMatrix.needsUpdate = true;
  }

  public spawnCommandPulse(
    x: number,
    z: number,
    kind: CommandPulseKind,
    yOverride?: number,
  ): void {
    const p = this.pulses[this.pulseCursor++ % MAX_PULSES];
    const hex =
      kind === 'blocked'
        ? 0xef4444
        : kind === 'attack'
          ? 0xeb5646
          : kind === 'garrison'
            ? 0x5ee886
            : kind === 'hold'
              ? 0x7ae394
              : kind === 'withdraw'
                ? 0xedd088
                : 0xf4cf6b;
    this.tmpCol.setHex(hex);
    p.active = true;
    p.x = x;
    p.y = yOverride !== undefined ? yOverride : sampleTerrainHeight(x, z) + 0.24;
    p.z = z;
    p.age = 0;
    p.life = kind === 'garrison' ? 0.85 : 0.6;
    p.startScale = kind === 'garrison' ? 1.4 : 0.8;
    p.endScale = kind === 'garrison' ? 5.6 : 3.6;
    p.r = this.tmpCol.r;
    p.g = this.tmpCol.g;
    p.b = this.tmpCol.b;
  }

  public resetTransientState(): void {
    for (const p of this.normalParticles) p.active = false;
    for (const p of this.additiveParticles) p.active = false;
    for (const a of this.arrows) a.active = false;
    for (const p of this.pulses) p.active = false;
    for (const s of this.slashes) s.active = false;
    for (const cb of this.cannonballs) cb.active = false;
    this.normalCursor = 0;
    this.additiveCursor = 0;
    this.arrowCursor = 0;
    this.stainCursor = 0;
    this.stainTotal = 0;
    this.pulseCursor = 0;
    this.slashCursor = 0;
    this.cannonballCursor = 0;
    this.campfireTimer = 0;
    this.hoveredSquadId = null;

    this.normalPool.geo.instanceCount = 0;
    this.additivePool.geo.instanceCount = 0;
    this.arrowMesh.count = 0;
    this.cannonballMesh.count = 0;
    this.trailGeo.setDrawRange(0, 0);
    this.slashPool.geo.instanceCount = 0;
    this.stainMesh.count = 0;
    this.pulseGeo.instanceCount = 0;
    this.previewGroup.visible = false;
    this.overlayLineVertCount = 0;
    this.overlayLineGeo.setDrawRange(0, 0);
    this.hoverFootprintVertCount = 0;
    this.hoverFootprintRibbon.geometry.setDrawRange(0, 0);
    this.previewFootprintRibbon.geometry.setDrawRange(0, 0);
    this.bannerPoleInst.count = 0;
    this.bannerTipInst.count = 0;
    this.bannerFlagInst.count = 0;
  }

  public spawnFromEvents(events: BattleEvent[], camPos?: THREE.Vector3): void {
    for (const ev of events) {
      if (ev.type === 'matchlock_volley') this.spawnMatchlockVolley(ev);
      else if (ev.type === 'arrow_volley') this.spawnArrowVolley(ev);
      else if (ev.type === 'cannon_fire') this.spawnCannonFire(ev);
      else if (ev.type === 'cannon_impact') this.spawnCannonImpact(ev);
      else if (ev.type === 'melee_clash') this.spawnMeleeClash(ev, camPos);
      else if (ev.type === 'cavalry_charge') this.spawnCavalryChargeDust(ev);
      else if (ev.type === 'soldier_down') {
        const isCav =
          ev.unitType === 'ming_cavalry' ||
          ev.unitType === 'ming_liaodong_cavalry' ||
          ev.unitType === 'laterjin_cavalry';
        this.spawnSnowStain(ev.x, ev.z, isCav);
      }
    }
  }

  public setHoveredSquad(squadId: string | null): void {
    this.hoveredSquadId = squadId;
  }

  /** 右键拖拽拉阵型线淡金地面实时预览（支持单队纵深足迹框与不可通行区红色截断尾段） */
  public setFormationPreview(
    active: boolean,
    start: Vec2,
    end: Vec2,
    facing: number,
    rankDepthMeters = 0,
    blockedTail?: { from: Vec2; to: Vec2 } | null,
  ): void {
    const validSpan = Math.hypot(end.x - start.x, end.z - start.z);
    const blockedSpan = blockedTail
      ? Math.hypot(blockedTail.to.x - blockedTail.from.x, blockedTail.to.z - blockedTail.from.z)
      : 0;
    if (!active || (validSpan < 1.0 && blockedSpan < 1.0)) {
      this.previewGroup.visible = false;
      this.previewBlockedLine.visible = false;
      this.previewBlockedCross.visible = false;
      return;
    }
    this.previewGroup.visible = true;
    const pos = this.previewLine.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < 24; i++) {
      const t = i / 23;
      const x = THREE.MathUtils.lerp(start.x, end.x, t);
      const z = THREE.MathUtils.lerp(start.z, end.z, t);
      pos.setXYZ(i, x, sampleTerrainHeight(x, z) + 0.35, z);
    }
    pos.needsUpdate = true;

    const fwdX = Math.sin(facing);
    const fwdZ = Math.cos(facing);
    const rightX = Math.cos(facing);
    const rightZ = -Math.sin(facing);

    if (rankDepthMeters > 1.2 && validSpan >= 1.5) {
      this.previewFootprintLine.visible = false;
      this.previewFootprintRibbon.visible = true;
      const d = rankDepthMeters;
      const pad = 0.45; // 外扩 ≤ 0.6m
      const lineDirX = (end.x - start.x) / Math.max(1e-4, validSpan);
      const lineDirZ = (end.z - start.z) / Math.max(1e-4, validSpan);
      const p0x = start.x - lineDirX * pad + fwdX * pad;
      const p0z = start.z - lineDirZ * pad + fwdZ * pad;
      const p1x = end.x + lineDirX * pad + fwdX * pad;
      const p1z = end.z + lineDirZ * pad + fwdZ * pad;
      const p2x = end.x + lineDirX * pad - fwdX * (d + pad);
      const p2z = end.z + lineDirZ * pad - fwdZ * (d + pad);
      const p3x = start.x - lineDirX * pad - fwdX * (d + pad);
      const p3z = start.z - lineDirZ * pad - fwdZ * (d + pad);
      let vCount = 0;
      vCount = this.writeRibbonRect(
        this.previewFootprintRibbonPositions,
        vCount,
        p0x,
        p0z,
        p1x,
        p1z,
        p2x,
        p2z,
        p3x,
        p3z,
        0.14,
        0.24,
        -Infinity,
      );
      this.previewFootprintRibbonPosAttr.needsUpdate = true;
      this.previewFootprintRibbon.geometry.setDrawRange(0, vCount);
    } else {
      this.previewFootprintLine.visible = false;
      this.previewFootprintRibbon.visible = false;
      this.previewFootprintRibbon.geometry.setDrawRange(0, 0);
    }

    if (blockedTail && blockedSpan >= 0.8) {
      this.previewBlockedLine.visible = true;
      this.previewBlockedCross.visible = true;
      const bPos = this.previewBlockedLine.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < 16; i++) {
        const t = i / 15;
        const bx = THREE.MathUtils.lerp(blockedTail.from.x, blockedTail.to.x, t);
        const bz = THREE.MathUtils.lerp(blockedTail.from.z, blockedTail.to.z, t);
        bPos.setXYZ(i, bx, sampleTerrainHeight(bx, bz) + 0.44, bz);
      }
      bPos.needsUpdate = true;

      const cx = blockedTail.from.x;
      const cz = blockedTail.from.z;
      const r = 2.4;
      const cPos = this.previewBlockedCross.geometry.attributes.position as THREE.BufferAttribute;
      cPos.setXYZ(0, cx - r, sampleTerrainHeight(cx - r, cz - r) + 0.48, cz - r);
      cPos.setXYZ(1, cx + r, sampleTerrainHeight(cx + r, cz + r) + 0.48, cz + r);
      cPos.setXYZ(2, cx - r, sampleTerrainHeight(cx - r, cz + r) + 0.48, cz + r);
      cPos.setXYZ(3, cx + r, sampleTerrainHeight(cx + r, cz - r) + 0.48, cz - r);
      cPos.needsUpdate = true;
    } else {
      this.previewBlockedLine.visible = false;
      this.previewBlockedCross.visible = false;
    }

    const fractions = [0.2, 0.5, 0.8];

    for (let a = 0; a < 3; a++) {
      this.previewArrows[a].visible = validSpan >= 2.0;
      const bx = THREE.MathUtils.lerp(start.x, end.x, fractions[a]);
      const bz = THREE.MathUtils.lerp(start.z, end.z, fractions[a]);
      const tipX = bx + fwdX * 2.4;
      const tipZ = bz + fwdZ * 2.4;
      const lx = bx + rightX * 1.1;
      const lz = bz + rightZ * 1.1;
      const rx = bx - rightX * 1.1;
      const rz = bz - rightZ * 1.1;

      const ap = this.previewArrows[a].geometry.attributes.position as THREE.BufferAttribute;
      ap.setXYZ(0, lx, sampleTerrainHeight(lx, lz) + 0.38, lz);
      ap.setXYZ(1, tipX, sampleTerrainHeight(tipX, tipZ) + 0.38, tipZ);
      ap.setXYZ(2, rx, sampleTerrainHeight(rx, rz) + 0.38, rz);
      ap.needsUpdate = true;
    }
  }

  private pushOverlaySegment(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    r: number,
    g: number,
    b: number,
  ): void {
    const v = this.overlayLineVertCount;
    if (v + 2 > MAX_OVERLAY_LINE_VERTS) return;
    const base = v * 3;
    const p = this.overlayLinePositions;
    const c = this.overlayLineColors;
    p[base] = ax;
    p[base + 1] = ay;
    p[base + 2] = az;
    p[base + 3] = bx;
    p[base + 4] = by;
    p[base + 5] = bz;
    c[base] = r;
    c[base + 1] = g;
    c[base + 2] = b;
    c[base + 3] = r;
    c[base + 4] = g;
    c[base + 5] = b;
    this.overlayLineVertCount = v + 2;
  }

  private pushOverlayRing(
    cx: number,
    cz: number,
    rx: number,
    rz: number,
    facing: number,
    yLift: number,
    r: number,
    g: number,
    b: number,
    segments = RING_SEGMENTS,
    minY = -Infinity,
  ): void {
    const cos = Math.cos(facing);
    const sin = Math.sin(facing);
    let prevX = 0;
    let prevY = 0;
    let prevZ = 0;
    for (let i = 0; i <= segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const lx = Math.cos(a) * rx;
      const lz = Math.sin(a) * rz;
      const wx = cx + lx * cos + lz * sin;
      const wz = cz - lx * sin + lz * cos;
      const wy = Math.max(sampleTerrainHeight(wx, wz) + yLift, minY + yLift);
      if (i > 0) {
        this.pushOverlaySegment(prevX, prevY, prevZ, wx, wy, wz, r, g, b);
      }
      prevX = wx;
      prevY = wy;
      prevZ = wz;
    }
  }

  private writeRibbonEdge(
    out: Float32Array,
    vertCount: number,
    ax: number,
    az: number,
    bx: number,
    bz: number,
    width: number,
    yLift: number,
    minY: number,
    steps = 4,
  ): number {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return vertCount;
    const halfW = width * 0.5;
    const px = (-dz / len) * halfW;
    const pz = (dx / len) * halfW;
    const maxVerts = Math.floor(out.length / 3);
    let v = vertCount;
    for (let i = 0; i < steps; i++) {
      if (v + 6 > maxVerts) break;
      const t0 = i / steps;
      const t1 = (i + 1) / steps;
      const x0 = ax + dx * t0;
      const z0 = az + dz * t0;
      const x1 = ax + dx * t1;
      const z1 = az + dz * t1;
      const y0 = Math.max(sampleTerrainHeight(x0, z0) + yLift, minY + yLift);
      const y1 = Math.max(sampleTerrainHeight(x1, z1) + yLift, minY + yLift);
      const b = v * 3;
      out[b] = x0 - px; out[b + 1] = y0; out[b + 2] = z0 - pz;
      out[b + 3] = x0 + px; out[b + 4] = y0; out[b + 5] = z0 + pz;
      out[b + 6] = x1 + px; out[b + 7] = y1; out[b + 8] = z1 + pz;
      out[b + 9] = x0 - px; out[b + 10] = y0; out[b + 11] = z0 - pz;
      out[b + 12] = x1 + px; out[b + 13] = y1; out[b + 14] = z1 + pz;
      out[b + 15] = x1 - px; out[b + 16] = y1; out[b + 17] = z1 - pz;
      v += 6;
    }
    return v;
  }

  private writeRibbonRect(
    out: Float32Array,
    vertCount: number,
    p0x: number,
    p0z: number,
    p1x: number,
    p1z: number,
    p2x: number,
    p2z: number,
    p3x: number,
    p3z: number,
    width: number,
    yLift: number,
    minY: number,
  ): number {
    let v = vertCount;
    v = this.writeRibbonEdge(out, v, p0x, p0z, p1x, p1z, width, yLift, minY, 4);
    v = this.writeRibbonEdge(out, v, p1x, p1z, p2x, p2z, width, yLift, minY, 4);
    v = this.writeRibbonEdge(out, v, p2x, p2z, p3x, p3z, width, yLift, minY, 4);
    v = this.writeRibbonEdge(out, v, p3x, p3z, p0x, p0z, width, yLift, minY, 4);
    return v;
  }

  private updateSquadOverlays(squads: SquadSnapshot[], scenario: ScenarioId = 'sarhu'): void {
    this.overlayLineVertCount = 0;
    this.hoverFootprintVertCount = 0;
    let bannerWrite = 0;
    const flagPhaseArr = this.bannerFlagPhaseAttr.array as Float32Array;
    const col = this.tmpCol;
    const forts = getFortificationsForScenario(scenario);
    const hoveredSq = this.hoveredSquadId
      ? squads.find((s) => s.id === this.hoveredSquadId && !s.evacuated && s.aliveCount > 0)
      : undefined;
    const hoveredCompanyId = hoveredSq?.companyId ?? null;

    for (let sIdx = 0; sIdx < squads.length; sIdx++) {
      const sq = squads[sIdx];
      if (sq.evacuated || sq.aliveCount <= 0) continue;

      const isMing = sq.faction === 'ming';
      const onRampart = (sq.tacticalFlags & TACTICAL_FLAG.ON_RAMPART) !== 0;
      const ringMinY = onRampart ? sq.centerY : -Infinity;

      // 取消常驻黄/蓝椭圆与选中椭圆；仅 hoveredSquadId（含同队子队）显示贴地淡金方阵足迹框
      // （#E8D5A3，线宽 0.14m，透明度 0.40，外扩 ≤0.6m，禁 Additive/Bloom/大椭圆）。
      const isHoveredTarget =
        this.hoveredSquadId !== null &&
        (sq.id === this.hoveredSquadId ||
          (hoveredCompanyId !== null && sq.companyId === hoveredCompanyId));
      if (isHoveredTarget) {
        const cols =
          sq.customCols && sq.customCols > 0
            ? sq.customCols
            : sq.aliveCount > 35
              ? Math.max(10, Math.min(22, Math.round(Math.sqrt(sq.aliveCount * 3.2))))
              : Math.min(9, sq.aliveCount);
        const rows = Math.max(1, Math.ceil(sq.aliveCount / Math.max(1, cols)));
        const colStep = sq.isCavalry ? 2.1 : 1.32;
        const rowStep = sq.isCavalry ? 2.5 : 1.34;
        const pad = 0.48; // 外扩 ≤ 0.6m
        const halfW = Math.max(2.0, ((cols - 1) * colStep) * 0.5) + pad;
        const halfD = Math.max(1.6, ((rows - 1) * rowStep) * 0.5) + pad;
        const fwdX = Math.sin(sq.facing);
        const fwdZ = Math.cos(sq.facing);
        const rightX = Math.cos(sq.facing);
        const rightZ = -Math.sin(sq.facing);
        const p0x = sq.centerX - rightX * halfW + fwdX * halfD;
        const p0z = sq.centerZ - rightZ * halfW + fwdZ * halfD;
        const p1x = sq.centerX + rightX * halfW + fwdX * halfD;
        const p1z = sq.centerZ + rightZ * halfW + fwdZ * halfD;
        const p2x = sq.centerX + rightX * halfW - fwdX * halfD;
        const p2z = sq.centerZ + rightZ * halfW - fwdZ * halfD;
        const p3x = sq.centerX - rightX * halfW - fwdX * halfD;
        const p3z = sq.centerZ - rightZ * halfW - fwdZ * halfD;
        this.hoverFootprintVertCount = this.writeRibbonRect(
          this.hoverFootprintRibbonPositions,
          this.hoverFootprintVertCount,
          p0x,
          p0z,
          p1x,
          p1z,
          p2x,
          p2z,
          p3x,
          p3z,
          0.14,
          0.22,
          ringMinY,
        );
      }

      // 5. 功能射程环（保持克制，不恢复常驻敌我色椭圆）
      if (isMing && sq.selected) {
        const fortKind =
          onRampart && sq.garrisonFortId
            ? forts.find((ft) => ft.id === sq.garrisonFortId)?.kind
            : undefined;
        const rampartRangeMul = onRampart ? (fortKind === 'watchtower' ? 1.38 : 1.28) : 1.0;

        if (sq.unitType === 'ming_matchlock') {
          const rangeR =
            (isOnJilinCliff(sq.centerX, sq.centerZ) ? 52.8 : 44.0) * rampartRangeMul;
          col.setHex(sq.losState === 'OBSTRUCTED' ? 0xd96836 : 0xe8d5a3);
          this.pushOverlayRing(
            sq.centerX,
            sq.centerZ,
            rangeR,
            rangeR,
            0,
            0.2,
            col.r * 0.72,
            col.g * 0.72,
            col.b * 0.72,
          );
        } else if (sq.unitType === 'ming_archer') {
          const rangeR =
            MING_ARCHER_TUNING.RANGED_RANGE_M *
            (isOnJilinCliff(sq.centerX, sq.centerZ) ? 1.2 : 1.0) *
            rampartRangeMul;
          col.setHex(0xe8d5a3);
          this.pushOverlayRing(
            sq.centerX,
            sq.centerZ,
            rangeR,
            rangeR,
            0,
            0.22,
            col.r * 0.72,
            col.g * 0.72,
            col.b * 0.72,
          );
        } else if (sq.unitType === 'ming_wagon_artillery') {
          const isCanister = sq.fireMode === 'SALVO_FIRE';
          const rangeR = isCanister
            ? WAGON_ARTILLERY_TUNING.CANISTER_RANGE_M
            : WAGON_ARTILLERY_TUNING.IRON_RANGE_M;
          col.setHex(isCanister ? 0xe58a42 : 0xe8d5a3);
          this.pushOverlayRing(
            sq.centerX,
            sq.centerZ,
            rangeR,
            rangeR,
            0,
            0.24,
            col.r * 0.75,
            col.g * 0.75,
            col.b * 0.75,
          );
          // 驻定车营 11.5m 重车掩体庇护光环
          if ((sq.tacticalFlags & TACTICAL_FLAG.WAGON_COVER) !== 0) {
            col.setHex(0xe8d5a3);
            this.pushOverlayRing(
              sq.centerX,
              sq.centerZ,
              WAGON_ARTILLERY_TUNING.WAGON_COVER_AURA_RADIUS_M,
              WAGON_ARTILLERY_TUNING.WAGON_COVER_AURA_RADIUS_M,
              0,
              0.22,
              col.r * 0.75,
              col.g * 0.75,
              col.b * 0.75,
            );
          }
        }
      }

      // 6. 世界战旗（InstancedMesh 合批）
      if (bannerWrite < MAX_SQUAD_BANNERS) {
        const yaw = Math.sin(this.clock * 2.8 + sq.centerX * 0.1) * 0.14;
        this.tmpPos.set(sq.centerX, sq.centerY + 0.4, sq.centerZ);
        this.tmpYawQuat.setFromAxisAngle(this.tmpUp, yaw);
        this.tmpScale.set(1, 1, 1);
        this.tmpMat.compose(this.tmpPos, this.tmpYawQuat, this.tmpScale);

        this.bannerPoleInst.setMatrixAt(bannerWrite, this.tmpMat);
        this.bannerTipInst.setMatrixAt(bannerWrite, this.tmpMat);
        this.bannerFlagInst.setMatrixAt(bannerWrite, this.tmpMat);

        if (isMing) {
          col.setHex(!sq.isVanguardPlayer ? 0xe0aa4e : sq.selected ? 0xe04a34 : 0xba3a2a);
        } else {
          col.setHex(sq.unitType === 'laterjin_heavy_melee' ? 0xe0b24c : 0x4b7cb3);
        }
        this.bannerFlagInst.setColorAt(bannerWrite, col);

        let h = 7;
        for (let k = 0; k < sq.id.length; k++) {
          h = (h * 31 + sq.id.charCodeAt(k)) | 0;
        }
        flagPhaseArr[bannerWrite] = (Math.abs(h) % 628) / 100;
        bannerWrite++;
      }

      // 7. 指令行军线与箭头
      const dx = sq.targetX - sq.centerX;
      const dz = sq.targetZ - sq.centerZ;
      const dist = Math.hypot(dx, dz);
      const isOffensive = sq.command === 'ATTACK' || sq.command === 'CHARGE';
      const isGarrison = (sq.command as string) === 'GARRISON';
      const showCmd =
        isMing &&
        sq.isVanguardPlayer &&
        !sq.isAmbient &&
        (sq.selected || sq.command === 'WITHDRAW' || isOffensive || isGarrison) &&
        (sq.command === 'MOVE' || sq.command === 'WITHDRAW' || isOffensive || isGarrison) &&
        dist > 2.2;

      if (showCmd) {
        const isAttackMove = (sq.tacticalFlags & TACTICAL_FLAG.ATTACK_MOVE) !== 0;
        col.setHex(
          isOffensive
            ? 0xeb5646
            : isGarrison
              ? 0x5ee886
              : isAttackMove
                ? 0xf0a040
                : sq.command === 'WITHDRAW'
                  ? 0xedd088
                  : 0xf4f0e4,
        );

        let tipFromX = sq.centerX;
        let tipFromZ = sq.centerZ;
        let tipToX = sq.targetX;
        let tipToZ = sq.targetZ;

        const pushPolylineSeg = (ax: number, az: number, bx: number, bz: number, steps: number) => {
          let pX = 0;
          let pY = 0;
          let pZ = 0;
          for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const px = THREE.MathUtils.lerp(ax, bx, t);
            const pz = THREE.MathUtils.lerp(az, bz, t);
            const py = sampleTerrainHeight(px, pz) + 0.25;
            if (s > 0) {
              this.pushOverlaySegment(pX, pY, pZ, px, py, pz, col.r, col.g, col.b);
            }
            pX = px;
            pY = py;
            pZ = pz;
          }
        };

        if (sq.waypoints && sq.waypoints.length > 0) {
          pushPolylineSeg(sq.centerX, sq.centerZ, sq.targetX, sq.targetZ, 4);
          let prevX = sq.targetX;
          let prevZ = sq.targetZ;
          for (let w = 0; w < sq.waypoints.length; w++) {
            const wp = sq.waypoints[w];
            pushPolylineSeg(prevX, prevZ, wp.x, wp.z, 3);
            tipFromX = prevX;
            tipFromZ = prevZ;
            tipToX = wp.x;
            tipToZ = wp.z;
            prevX = wp.x;
            prevZ = wp.z;
          }
        } else {
          pushPolylineSeg(sq.centerX, sq.centerZ, sq.targetX, sq.targetZ, CMD_STEPS);
        }

        const adx = tipToX - tipFromX;
        const adz = tipToZ - tipFromZ;
        const adist = Math.hypot(adx, adz) || 1;
        const dirX = adx / adist;
        const dirZ = adz / adist;
        const wing = 1.6;
        const backX = tipToX - dirX * wing;
        const backZ = tipToZ - dirZ * wing;
        const sideX = -dirZ * (wing * 0.65);
        const sideZ = dirX * (wing * 0.65);
        const lx = backX + sideX;
        const lz = backZ + sideZ;
        const ly = sampleTerrainHeight(lx, lz) + 0.28;
        const ty = sampleTerrainHeight(tipToX, tipToZ) + 0.28;
        const rx = backX - sideX;
        const rz = backZ - sideZ;
        const ry = sampleTerrainHeight(rx, rz) + 0.28;
        this.pushOverlaySegment(lx, ly, lz, tipToX, ty, tipToZ, col.r, col.g, col.b);
        this.pushOverlaySegment(tipToX, ty, tipToZ, rx, ry, rz, col.r, col.g, col.b);
      }
    }

    this.overlayLineGeo.setDrawRange(0, this.overlayLineVertCount);
    if (this.overlayLineVertCount > 0) {
      this.overlayLinePosAttr.clearUpdateRanges();
      this.overlayLinePosAttr.addUpdateRange(0, this.overlayLineVertCount * 3);
      this.overlayLinePosAttr.needsUpdate = true;
      this.overlayLineColAttr.clearUpdateRanges();
      this.overlayLineColAttr.addUpdateRange(0, this.overlayLineVertCount * 3);
      this.overlayLineColAttr.needsUpdate = true;
    }

    this.hoverFootprintRibbon.geometry.setDrawRange(0, this.hoverFootprintVertCount);
    this.hoverFootprintRibbon.visible = this.hoverFootprintVertCount > 0;
    if (this.hoverFootprintVertCount > 0) {
      this.hoverFootprintRibbonPosAttr.clearUpdateRanges();
      this.hoverFootprintRibbonPosAttr.addUpdateRange(0, this.hoverFootprintVertCount * 3);
      this.hoverFootprintRibbonPosAttr.needsUpdate = true;
    }

    this.bannerPoleInst.count = bannerWrite;
    this.bannerTipInst.count = bannerWrite;
    this.bannerFlagInst.count = bannerWrite;
    if (bannerWrite > 0) {
      this.bannerPoleInst.instanceMatrix.clearUpdateRanges();
      this.bannerPoleInst.instanceMatrix.addUpdateRange(0, bannerWrite * 16);
      this.bannerPoleInst.instanceMatrix.needsUpdate = true;

      this.bannerTipInst.instanceMatrix.clearUpdateRanges();
      this.bannerTipInst.instanceMatrix.addUpdateRange(0, bannerWrite * 16);
      this.bannerTipInst.instanceMatrix.needsUpdate = true;

      this.bannerFlagInst.instanceMatrix.clearUpdateRanges();
      this.bannerFlagInst.instanceMatrix.addUpdateRange(0, bannerWrite * 16);
      this.bannerFlagInst.instanceMatrix.needsUpdate = true;

      if (this.bannerFlagInst.instanceColor) {
        this.bannerFlagInst.instanceColor.clearUpdateRanges();
        this.bannerFlagInst.instanceColor.addUpdateRange(0, bannerWrite * 3);
        this.bannerFlagInst.instanceColor.needsUpdate = true;
      }
      this.bannerFlagPhaseAttr.clearUpdateRanges();
      this.bannerFlagPhaseAttr.addUpdateRange(0, bannerWrite);
      this.bannerFlagPhaseAttr.needsUpdate = true;
    }
  }

  public update(
    dt: number,
    state: Omit<SimulationState, 'soldiers'>,
    camPos?: THREE.Vector3,
    storyOmens?: CampaignStoryOmens,
  ): void {
    const safeDt = Math.max(0.001, Math.min(dt, 0.1));
    this.clock += safeDt;
    this.flagShaderUniforms.uTime.value = this.clock;
    const visualSand = Math.max(state.windSandIntensity, storyOmens?.afternoonSand ? 0.62 : 0);
    this.flagShaderUniforms.uWind.value = 0.65 + visualSand * 1.1;

    // 校场火盆青烟仅在演武生成；战役两寨篝火走同一套普通粒子池，不用荧光红/青 bloom。
    if ((state.scenario === 'training' || state.scenario === 'sarhu') && !state.paused) {
      this.campfireTimer += safeDt;
      if (this.campfireTimer >= 0.45) {
        this.campfireTimer = 0;
        const { x: campX, z: campZ } = TRAINING_WORLD.enemyCampCenter;
        const { x: baseX, z: baseZ } = TRAINING_WORLD.mingBaseCenter;
        const spots = state.scenario === 'sarhu'
          ? CAMPAIGN_CAMPFIRE_SPOTS
          : [
          { x: baseX + 7.0, z: baseZ - 3.4 },
          { x: baseX + 7.0, z: baseZ + 3.4 },
          { x: baseX - 1.6, z: baseZ - 13.8 },
          { x: campX - 0.8, z: campZ - 22.2 },
          { x: campX - 0.8, z: campZ + 22.2 },
        ];
        const sp = spots[this.campfireCursor++ % spots.length];
        const darkBurn = state.nightTorchIntensity > 0.3 ? 0x4b433a : 0x9aa4b2;
        this.spawnNormalParticle({
          kind: 'smoke',
          x: sp.x + (Math.random() - 0.5) * 0.6,
          y: sampleTerrainHeight(sp.x, sp.z) + 1.05,
          z: sp.z + (Math.random() - 0.5) * 0.6,
          vx: 0.7 + (Math.random() - 0.5) * 0.4,
          vy: 1.05 + Math.random() * 0.4,
          vz: 0.5 + (Math.random() - 0.5) * 0.4,
          life: 5.5,
          startScale: 0.65,
          endScale: 3.1,
          peakOpacity: 0.26,
          color: darkBurn,
        });
      }
    }

    this.tickSouthShoreOmenVisuals(safeDt, storyOmens, state.paused);

    // 1. 普通粒子合批池（硝烟 + 尘土 + 飘雪/黄沙）
    const normPS = this.normalPool.posScaleAttr.array as Float32Array;
    const normCA = this.normalPool.colorAlphaAttr.array as Float32Array;
    const normRot = this.normalPool.rotAttr.array as Float32Array;
    let normWrite = 0;

    for (let i = 0; i < this.normalParticles.length; i++) {
      const p = this.normalParticles[i];
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }

      const t = p.age / p.life;
      if (p.kind === 'smoke') {
        p.vx += (1.1 + visualSand * 3.5 - p.vx) * safeDt * 0.7;
        p.vz += (0.8 + visualSand * 1.8 - p.vz) * safeDt * 0.7;
        p.vy *= 1 - safeDt * 0.35;
      } else {
        p.vx *= 1 - safeDt * 1.1;
        p.vz *= 1 - safeDt * 1.1;
        p.vy *= 1 - safeDt * 0.8;
      }

      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;
      p.rot += p.spin * safeDt;

      const scale = THREE.MathUtils.lerp(p.startScale, p.endScale, Math.pow(t, 0.65));
      const fadeIn = Math.min(1, t / 0.14);
      const fadeOut = Math.pow(1 - t, 1.35);
      const alpha = p.peakOpacity * fadeIn * fadeOut;

      const i4 = normWrite * 4;
      normPS[i4] = p.x;
      normPS[i4 + 1] = p.y;
      normPS[i4 + 2] = p.z;
      normPS[i4 + 3] = scale;

      normCA[i4] = p.r;
      normCA[i4 + 1] = p.g;
      normCA[i4 + 2] = p.b;
      normCA[i4 + 3] = alpha;

      normRot[normWrite] = p.rot;
      normWrite++;
    }

    if (camPos) {
      const sandWind = visualSand;
      const windX = 1.6 + sandWind * 14.0;
      const windZ = 0.9 + sandWind * 6.5;
      for (let i = 0; i < this.flakes.length && normWrite < MAX_NORMAL_POOL; i++) {
        const f = this.flakes[i];
        f.offX += (windX + Math.sin(this.clock * 1.4 + f.swayPhase) * 0.5) * safeDt;
        f.offZ += (windZ + Math.cos(this.clock * 1.2 + f.swayPhase) * 0.5) * safeDt;
        f.offY -= f.fallSpeed * (1 + sandWind * 0.4) * safeDt;
        if (f.offY < -6) f.offY += 34;
        if (f.offX > 38) f.offX -= 76;
        if (f.offX < -38) f.offX += 76;
        if (f.offZ > 38) f.offZ -= 76;
        if (f.offZ < -38) f.offZ += 76;

        const isSandGrain = sandWind > 0.25 && (i & 1) === 0;
        this.tmpCol.setHex(isSandGrain ? 0xc2a678 : 0xe4ecf4);
        const i4 = normWrite * 4;
        normPS[i4] = camPos.x + f.offX;
        normPS[i4 + 1] = Math.max(WORLD.waterLevel + 1, camPos.y - 16 + f.offY);
        normPS[i4 + 2] = camPos.z + f.offZ;
        normPS[i4 + 3] = f.baseScale * (isSandGrain ? 1.8 : 1.0);

        normCA[i4] = this.tmpCol.r;
        normCA[i4 + 1] = this.tmpCol.g;
        normCA[i4 + 2] = this.tmpCol.b;
        normCA[i4 + 3] = isSandGrain ? 0.35 + sandWind * 0.2 : 0.32;

        normRot[normWrite] = f.rot;
        normWrite++;
      }
    }

    this.normalPool.geo.instanceCount = normWrite;
    if (normWrite > 0) {
      this.normalPool.posScaleAttr.clearUpdateRanges();
      this.normalPool.posScaleAttr.addUpdateRange(0, normWrite * 4);
      this.normalPool.posScaleAttr.needsUpdate = true;

      this.normalPool.colorAlphaAttr.clearUpdateRanges();
      this.normalPool.colorAlphaAttr.addUpdateRange(0, normWrite * 4);
      this.normalPool.colorAlphaAttr.needsUpdate = true;

      this.normalPool.rotAttr.clearUpdateRanges();
      this.normalPool.rotAttr.addUpdateRange(0, normWrite);
      this.normalPool.rotAttr.needsUpdate = true;
    }

    // 2. 加法粒子合批池（火铳闪光 + 兵刃火花）
    const addPS = this.additivePool.posScaleAttr.array as Float32Array;
    const addCA = this.additivePool.colorAlphaAttr.array as Float32Array;
    const addRot = this.additivePool.rotAttr.array as Float32Array;
    let addWrite = 0;

    for (let i = 0; i < this.additiveParticles.length; i++) {
      const p = this.additiveParticles[i];
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }

      const t = p.age / p.life;
      if (p.kind === 'spark') {
        p.vy -= 9.8 * safeDt;
      }
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;
      p.rot += p.spin * safeDt;

      const scale = THREE.MathUtils.lerp(p.startScale, p.endScale, Math.pow(t, 0.65));
      const alpha = p.peakOpacity * (1 - t) * (1 - t);

      const i4 = addWrite * 4;
      addPS[i4] = p.x;
      addPS[i4 + 1] = p.y;
      addPS[i4 + 2] = p.z;
      addPS[i4 + 3] = scale;

      addCA[i4] = p.r;
      addCA[i4 + 1] = p.g;
      addCA[i4 + 2] = p.b;
      addCA[i4 + 3] = alpha;

      addRot[addWrite] = p.rot;
      addWrite++;
    }

    this.additivePool.geo.instanceCount = addWrite;
    if (addWrite > 0) {
      this.additivePool.posScaleAttr.clearUpdateRanges();
      this.additivePool.posScaleAttr.addUpdateRange(0, addWrite * 4);
      this.additivePool.posScaleAttr.needsUpdate = true;

      this.additivePool.colorAlphaAttr.clearUpdateRanges();
      this.additivePool.colorAlphaAttr.addUpdateRange(0, addWrite * 4);
      this.additivePool.colorAlphaAttr.needsUpdate = true;

      this.additivePool.rotAttr.clearUpdateRanges();
      this.additivePool.rotAttr.addUpdateRange(0, addWrite);
      this.additivePool.rotAttr.needsUpdate = true;
    }

    // 3. 合批羽箭与尾迹
    let arrowWrite = 0;
    let trailVertCount = 0;

    for (let i = 0; i < this.arrows.length; i++) {
      const a = this.arrows[i];
      if (!a.active) continue;
      a.age += safeDt;
      if (a.age >= a.maxAge) {
        a.active = false;
        continue;
      }

      if (!a.planted) {
        const g = a.gravity || 15.5;
        a.vel.y -= g * safeDt;
        a.pos.addScaledVector(a.vel, safeDt);

        const groundY = sampleTerrainHeight(a.pos.x, a.pos.z);
        if (a.pos.y <= groundY + 0.08) {
          a.planted = true;
          a.pos.y = groundY + 0.08;
        }

        this.arrowDummy.position.copy(a.pos);
        this.lookScratch.copy(a.pos).add(a.vel);
        this.arrowDummy.lookAt(this.lookScratch);
        this.arrowDummy.updateMatrix();
        a.matrix.copy(this.arrowDummy.matrix);

        if (!a.planted) {
          // 三段真实抛物线弧形尾迹（零分配反推历史轨迹 + 渐变色）
          const h1 = Math.min(a.age, 0.045);
          const h2 = Math.min(a.age, 0.1);
          const h3 = Math.min(a.age, 0.165);
          const rHead = a.isMing ? 0.98 : 0.84;
          const gHead = a.isMing ? 0.89 : 0.88;
          const bHead = a.isMing ? 0.66 : 0.94;

          const x1 = a.pos.x - a.vel.x * h1;
          const y1 = a.pos.y - a.vel.y * h1 - 0.5 * g * h1 * h1;
          const z1 = a.pos.z - a.vel.z * h1;

          const x2 = a.pos.x - a.vel.x * h2;
          const y2 = a.pos.y - a.vel.y * h2 - 0.5 * g * h2 * h2;
          const z2 = a.pos.z - a.vel.z * h2;

          const x3 = a.pos.x - a.vel.x * h3;
          const y3 = a.pos.y - a.vel.y * h3 - 0.5 * g * h3 * h3;
          const z3 = a.pos.z - a.vel.z * h3;

          const tp = this.trailPositions;
          const tc = this.trailColors;
          let base = trailVertCount * 3;
          // seg 1: head -> h1
          tp[base] = a.pos.x; tp[base + 1] = a.pos.y; tp[base + 2] = a.pos.z;
          tp[base + 3] = x1; tp[base + 4] = y1; tp[base + 5] = z1;
          tc[base] = rHead; tc[base + 1] = gHead; tc[base + 2] = bHead;
          tc[base + 3] = rHead * 0.72; tc[base + 4] = gHead * 0.72; tc[base + 5] = bHead * 0.72;
          base += 6;
          // seg 2: h1 -> h2
          tp[base] = x1; tp[base + 1] = y1; tp[base + 2] = z1;
          tp[base + 3] = x2; tp[base + 4] = y2; tp[base + 5] = z2;
          tc[base] = rHead * 0.72; tc[base + 1] = gHead * 0.72; tc[base + 2] = bHead * 0.72;
          tc[base + 3] = rHead * 0.42; tc[base + 4] = gHead * 0.42; tc[base + 5] = bHead * 0.42;
          base += 6;
          // seg 3: h2 -> h3
          tp[base] = x2; tp[base + 1] = y2; tp[base + 2] = z2;
          tp[base + 3] = x3; tp[base + 4] = y3; tp[base + 5] = z3;
          tc[base] = rHead * 0.42; tc[base + 1] = gHead * 0.42; tc[base + 2] = bHead * 0.42;
          tc[base + 3] = rHead * 0.16; tc[base + 4] = gHead * 0.16; tc[base + 5] = bHead * 0.16;
          trailVertCount += 6;
        }
      }

      this.arrowMesh.setMatrixAt(arrowWrite, a.matrix);
      arrowWrite++;
    }

    this.arrowMesh.count = arrowWrite;
    if (arrowWrite > 0) {
      this.arrowMesh.instanceMatrix.clearUpdateRanges();
      this.arrowMesh.instanceMatrix.addUpdateRange(0, arrowWrite * 16);
      this.arrowMesh.instanceMatrix.needsUpdate = true;
    }

    this.trailGeo.setDrawRange(0, trailVertCount);
    if (trailVertCount > 0) {
      this.trailPosAttr.clearUpdateRanges();
      this.trailPosAttr.addUpdateRange(0, trailVertCount * 3);
      this.trailPosAttr.needsUpdate = true;
      this.trailColAttr.clearUpdateRanges();
      this.trailColAttr.addUpdateRange(0, trailVertCount * 3);
      this.trailColAttr.needsUpdate = true;
    }

    // 3.2 飞行炮弹/霰弹更新
    let cbWrite = 0;
    for (let i = 0; i < this.cannonballs.length; i++) {
      const cb = this.cannonballs[i];
      if (!cb.active) continue;
      cb.age += safeDt;
      if (cb.age >= cb.maxAge) {
        cb.active = false;
        continue;
      }
      cb.vel.y -= cb.gravity * safeDt;
      cb.pos.addScaledVector(cb.vel, safeDt);
      cb.trailCd -= safeDt;
      if (cb.trailCd <= 0) {
        cb.trailCd = 0.045;
        this.spawnNormalParticle({
          kind: 'smoke',
          x: cb.pos.x,
          y: cb.pos.y,
          z: cb.pos.z,
          vx: 0,
          vy: 0.25,
          vz: 0,
          life: 0.7,
          startScale: 0.22,
          endScale: 0.72,
          peakOpacity: 0.24,
          color: 0xc4c8ce,
        });
      }
      this.tmpPos.copy(cb.pos);
      this.tmpQuat.identity();
      this.tmpScale.setScalar(cb.scale);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.cannonballMesh.setMatrixAt(cbWrite++, this.tmpMat);
    }
    this.cannonballMesh.count = cbWrite;
    if (cbWrite > 0) {
      this.cannonballMesh.instanceMatrix.clearUpdateRanges();
      this.cannonballMesh.instanceMatrix.addUpdateRange(0, cbWrite * 16);
      this.cannonballMesh.instanceMatrix.needsUpdate = true;
    }

    // 3.5 合批兵刃刀光/枪芒池
    const slashPY = this.slashPool.posYawAttr.array as Float32Array;
    const slashST = this.slashPool.scaleTiltAttr.array as Float32Array;
    const slashCS = this.slashPool.colorStyleAttr.array as Float32Array;
    let slashWrite = 0;

    for (let i = 0; i < this.slashes.length; i++) {
      const s = this.slashes[i];
      if (!s.active) continue;
      s.age += safeDt;
      if (s.age >= s.life) {
        s.active = false;
        continue;
      }
      const progress = s.age / s.life;
      const i4 = slashWrite * 4;
      slashPY[i4] = s.x;
      slashPY[i4 + 1] = s.y;
      slashPY[i4 + 2] = s.z;
      slashPY[i4 + 3] = s.yaw;

      slashST[i4] = s.scale;
      slashST[i4 + 1] = s.pitch;
      slashST[i4 + 2] = s.roll;
      slashST[i4 + 3] = progress;

      slashCS[i4] = s.r;
      slashCS[i4 + 1] = s.g;
      slashCS[i4 + 2] = s.b;
      slashCS[i4 + 3] = s.style;
      slashWrite++;
    }

    this.slashPool.geo.instanceCount = slashWrite;
    if (slashWrite > 0) {
      this.slashPool.posYawAttr.clearUpdateRanges();
      this.slashPool.posYawAttr.addUpdateRange(0, slashWrite * 4);
      this.slashPool.posYawAttr.needsUpdate = true;

      this.slashPool.scaleTiltAttr.clearUpdateRanges();
      this.slashPool.scaleTiltAttr.addUpdateRange(0, slashWrite * 4);
      this.slashPool.scaleTiltAttr.needsUpdate = true;

      this.slashPool.colorStyleAttr.clearUpdateRanges();
      this.slashPool.colorStyleAttr.addUpdateRange(0, slashWrite * 4);
      this.slashPool.colorStyleAttr.needsUpdate = true;
    }

    // 4. 指令地面脉冲环
    const pulsePS = this.pulsePosScaleAttr.array as Float32Array;
    const pulseCA = this.pulseColorAlphaAttr.array as Float32Array;
    let pulseWrite = 0;

    for (let i = 0; i < this.pulses.length; i++) {
      const p = this.pulses[i];
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }

      const t = p.age / p.life;
      const ease = 1 - Math.pow(1 - t, 2.2);
      const scale = THREE.MathUtils.lerp(p.startScale, p.endScale, ease);
      const alpha = (1 - t) * (1 - t) * 0.92;

      const i4 = pulseWrite * 4;
      pulsePS[i4] = p.x;
      pulsePS[i4 + 1] = p.y;
      pulsePS[i4 + 2] = p.z;
      pulsePS[i4 + 3] = scale;

      pulseCA[i4] = p.r;
      pulseCA[i4 + 1] = p.g;
      pulseCA[i4 + 2] = p.b;
      pulseCA[i4 + 3] = alpha;
      pulseWrite++;
    }

    this.pulseGeo.instanceCount = pulseWrite;
    if (pulseWrite > 0) {
      this.pulsePosScaleAttr.clearUpdateRanges();
      this.pulsePosScaleAttr.addUpdateRange(0, pulseWrite * 4);
      this.pulsePosScaleAttr.needsUpdate = true;

      this.pulseColorAlphaAttr.clearUpdateRanges();
      this.pulseColorAlphaAttr.addUpdateRange(0, pulseWrite * 4);
      this.pulseColorAlphaAttr.needsUpdate = true;
    }

    // 5. 更新全部编队战术环、指挥箭头与世界军旗
    this.updateSquadOverlays(state.squads, state.scenario);
  }


  private ensureSouthShoreOmenFlags(): void {
    if (this.omenFlagsPlaced) return;
    this.omenFlagsPlaced = true;
    const origin = SOUTH_SHORE_OMEN_ORIGIN;
    const spots = [
      { x: origin.x + 8, z: origin.z - 14, color: 0xe6dfd0, yaw: 0.4 },
      { x: origin.x - 16, z: origin.z + 6, color: 0xd8d0c0, yaw: 0.9 },
      { x: origin.x + 22, z: origin.z + 18, color: 0xd2a44a, yaw: 1.5 },
      { x: origin.x - 6, z: origin.z + 28, color: 0xc49438, yaw: 2.1 },
    ];
    const scale = 1.85;
    for (let i = 0; i < spots.length; i++) {
      const s = spots[i];
      const y = sampleTerrainHeight(s.x, s.z);
      this.tmpPos.set(s.x, y + 0.2, s.z);
      this.tmpYawQuat.setFromAxisAngle(this.tmpUp, s.yaw);
      this.tmpScale.set(scale, scale, scale);
      this.tmpMat.compose(this.tmpPos, this.tmpYawQuat, this.tmpScale);
      this.omenPoleInst.setMatrixAt(i, this.tmpMat);
      this.omenFlagInst.setMatrixAt(i, this.tmpMat);
      this.tmpCol.setHex(s.color);
      this.omenFlagInst.setColorAt(i, this.tmpCol);
    }
    this.omenPoleInst.instanceMatrix.needsUpdate = true;
    this.omenFlagInst.instanceMatrix.needsUpdate = true;
    if (this.omenFlagInst.instanceColor) this.omenFlagInst.instanceColor.needsUpdate = true;
    this.omenPoleInst.count = spots.length;
    this.omenFlagInst.count = spots.length;
  }

  /** 南岸远景尘头/旗影与死守结局大营火光被暗处弓矢覆盖；复用现有粒子与箭池，不新刷兵。 */
  private tickSouthShoreOmenVisuals(
    dt: number,
    storyOmens: CampaignStoryOmens | undefined,
    paused: boolean,
  ): void {
    const showFlags = !!storyOmens?.southShoreDust;
    this.omenPoleInst.visible = showFlags;
    this.omenFlagInst.visible = showFlags;
    if (showFlags) this.ensureSouthShoreOmenFlags();
    if (paused) return;

    if (storyOmens?.southShoreDust) {
      this.omenDustTimer += dt;
      if (this.omenDustTimer >= 0.38) {
        this.omenDustTimer = 0;
        const o = SOUTH_SHORE_OMEN_ORIGIN;
        const ox = o.x + (Math.random() - 0.5) * 36;
        const oz = o.z + (Math.random() - 0.5) * 28;
        this.spawnNormalParticle({
          kind: 'dust',
          x: ox,
          y: sampleTerrainHeight(ox, oz) + 2.4,
          z: oz,
          vx: (Math.random() - 0.35) * 1.4,
          vy: 2.8 + Math.random() * 1.6,
          vz: (Math.random() - 0.2) * 1.2,
          life: 7.5,
          startScale: 2.4,
          endScale: 9.5,
          peakOpacity: 0.22,
          color: 0x7a6a55,
        });
      }
    } else if (storyOmens?.afternoonSand) {
      this.omenDustTimer += dt;
      if (this.omenDustTimer >= 0.7) {
        this.omenDustTimer = 0;
        const o = SOUTH_SHORE_OMEN_ORIGIN;
        const ox = o.x + (Math.random() - 0.5) * 28;
        const oz = o.z + (Math.random() - 0.5) * 22;
        this.spawnNormalParticle({
          kind: 'dust',
          x: ox,
          y: sampleTerrainHeight(ox, oz) + 1.6,
          z: oz,
          vx: 3.4 + Math.random() * 1.8,
          vy: 0.6 + Math.random() * 0.5,
          vz: 1.6 + Math.random() * 0.9,
          life: 5.8,
          startScale: 1.8,
          endScale: 6.4,
          peakOpacity: 0.2,
          color: 0xb89a6a,
        });
      }
    }

    if (storyOmens?.holdEndingVolley) {
      this.omenVolleyTimer += dt;
      if (this.omenVolleyTimer >= 2.8) {
        this.omenVolleyTimer = 0;
        const o = SOUTH_SHORE_OMEN_ORIGIN;
        const y = sampleTerrainHeight(o.x, o.z);
        this.spawnNormalParticle({
          kind: 'smoke',
          x: o.x + (Math.random() - 0.5) * 10,
          y: y + 2.2,
          z: o.z + (Math.random() - 0.5) * 10,
          vx: 0.5,
          vy: 2.2,
          vz: 0.35,
          life: 6.2,
          startScale: 1.8,
          endScale: 7.2,
          peakOpacity: 0.3,
          color: 0x5a4336,
        });
        this.spawnArrowVolley({
          type: 'arrow_volley',
          x: o.x - 22,
          y: y + 8,
          z: o.z - 18,
          targetX: o.x + 4,
          targetY: y + 3,
          targetZ: o.z + 4,
          faction: 'laterjin',
          count: 14,
          squadId: 'omen-hold-ending',
        });
      }
    }
  }

  public dispose(): void {
    this.scene.remove(this.root);

    this.normalPool.geo.dispose();
    this.normalPool.mat.dispose();
    this.additivePool.geo.dispose();
    this.additivePool.mat.dispose();

    this.arrowGeo.dispose();
    this.arrowMat.dispose();
    this.arrowMesh.dispose();
    this.trailGeo.dispose();
    this.trailMat.dispose();
    this.slashPool.geo.dispose();
    this.slashPool.mat.dispose();
    this.cannonballMesh.dispose();
    this.cannonballGeo.dispose();
    this.cannonballMat.dispose();

    this.stainGeo.dispose();
    this.stainTexture.dispose();
    this.stainMat.dispose();
    this.stainMesh.dispose();

    this.pulseGeo.dispose();
    this.pulseMat.dispose();

    this.overlayLineGeo.dispose();
    this.overlayLineMat.dispose();
    this.hoverFootprintRibbon.geometry.dispose();
    (this.hoverFootprintRibbon.material as THREE.Material).dispose();
    this.previewFootprintRibbon.geometry.dispose();
    this.bannerPoleInst.dispose();
    this.bannerTipInst.dispose();
    this.bannerFlagInst.dispose();
    this.omenPoleInst.dispose();
    this.omenFlagInst.geometry.dispose();
    this.omenFlagInst.dispose();
    this.bannerPoleGeo.dispose();
    this.bannerTipGeo.dispose();
    this.bannerFlagGeo.dispose();
    this.bannerPoleMat.dispose();
    this.bannerTipMat.dispose();
    this.bannerFlagMat.dispose();

    this.previewLine.geometry.dispose();
    this.previewFootprintLine.geometry.dispose();
    this.previewBlockedLine.geometry.dispose();
    this.previewBlockedCross.geometry.dispose();
    for (const pa of this.previewArrows) pa.geometry.dispose();
  }
}
