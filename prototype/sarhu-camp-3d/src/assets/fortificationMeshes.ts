/**
 * 1619 明军营垒 3D 架构与交互可视化（土垣木栅、敌台望楼、护滩垒、烽燧垒、演武木寨墙）
 * 严格遵循 1619 明代辽东军制与低 Draw Call（<= 14 DC）合批/实例化原则：
 *  - 夯土台基（斜坡梯形土垣深入地表，零悬空）
 *  - 削尖木栅桩与外围拒马鹿角（InstancedMesh）
 *  - 城墙栈道、斜坡马道（含防滑踏木）、女墙垛口与望楼飞檐披顶（mergeGeometries）
 *  - 可破坏双扇包铁木门（门破后自动向两侧掀裂倾倒）
 *  - 1619 大明赤帜（GPU 顶点飘扬）
 *  - 悬停（翠绿）与选中/驻军（明金）登墙高亮带 + 零绘制开销 Raycast hitTargets
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  sampleTerrainHeight,
  type ScenarioId,
  type CapturePointState,
} from '../shared/contracts';
import {
  getFortificationsForScenario,
  type FortificationRuntimeState,
  type WallSegment,
} from '../shared/fortifications';
import { getAssetTextures } from './textures';

import { LEVEL1_CAPTURE_POINTS } from '../shared/level1Campaign';
import { buildFortOverlays } from './fortOverlays';

export interface FortificationHitTarget {
  fortId: string;
  object: THREE.Object3D;
}

export interface FortificationVisuals {
  group: THREE.Group;
  hitTargets: FortificationHitTarget[];
  update(
    fortStates: FortificationRuntimeState[],
    hoverFortId: string | null,
    selectedFortIds: ReadonlySet<string>,
    timeSec: number,
    capturePoints?: readonly CapturePointState[],
  ): void;
  dispose(): void;
}

interface GateLeafRig {
  fortId: string;
  pivot: THREE.Object3D;
  width: number;
  height: number;
  right: boolean;
  breachAnim: number;
}

const _dummy = new THREE.Object3D();
const _tmpColor = new THREE.Color();
const _colIntactDoor = new THREE.Color(0x745338);
const _colBreachedDoor = new THREE.Color(0x4a3425);

/** 统一转换成非索引几何并保留 position/normal/uv，确保 mergeGeometries 零属性冲突 */
function normalizeGeoForMerge(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.getAttribute('normal')) {
    g.computeVertexNormals();
  }
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  // 删除切线或多余属性避免合批失败
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

function applyVertexColor(
  geo: THREE.BufferGeometry,
  vertexRgb?: readonly [number, number, number],
): void {
  if (!vertexRgb) return;
  const count = geo.getAttribute('position').count;
  const cols = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    cols[i * 3] = vertexRgb[0];
    cols[i * 3 + 1] = vertexRgb[1];
    cols[i * 3 + 2] = vertexRgb[2];
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
}

function addBoxPart(
  bucket: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  px: number,
  py: number,
  pz: number,
  rotY = 0,
  rotX = 0,
  rotZ = 0,
  vertexRgb?: readonly [number, number, number],
): void {
  const box = new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ, 'YXZ'));
  m.compose(new THREE.Vector3(px, py, pz), q, new THREE.Vector3(1, 1, 1));
  box.applyMatrix4(m);
  const norm = normalizeGeoForMerge(box);
  applyVertexColor(norm, vertexRgb);
  bucket.push(norm);
  box.dispose();
}

function addCylinderPart(
  bucket: THREE.BufferGeometry[],
  rTop: number,
  rBottom: number,
  height: number,
  radialSegments: number,
  px: number,
  py: number,
  pz: number,
  rotY = 0,
  rotX = 0,
  rotZ = 0,
  vertexRgb?: readonly [number, number, number],
): void {
  const cyl = new THREE.CylinderGeometry(rTop, rBottom, height, radialSegments);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ, 'YXZ'));
  m.compose(new THREE.Vector3(px, py, pz), q, new THREE.Vector3(1, 1, 1));
  cyl.applyMatrix4(m);
  const norm = normalizeGeoForMerge(cyl);
  applyVertexColor(norm, vertexRgb);
  bucket.push(norm);
  cyl.dispose();
}

/**
 * 梯形夯土垣基几何（上窄下宽，底边深埋入地形防坡面悬空）
 */
function buildTrapezoidBermGeo(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  topWidth: number,
  bottomWidth: number,
  heightA: number,
  heightB: number,
  buryDepth = 1.4,
): THREE.BufferGeometry {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz) || 1;
  // 法向垂直于段方向
  const nx = -dz / len;
  const nz = dx / len;
  const tx = dx / len;
  const tz = dz / len;

  const hTopA = ay + heightA;
  const hTopB = by + heightB;
  const hBotA = ay - buryDepth;
  const hBotB = by - buryDepth;

  const tw = topWidth * 0.5;
  const bw = bottomWidth * 0.5;
  const endExtend = 1.15;

  const axExt = ax - tx * endExtend;
  const azExt = az - tz * endExtend;
  const bxExt = bx + tx * endExtend;
  const bzExt = bz + tz * endExtend;

  // 8 个角点：A端(下右0, 下左1, 上右2, 上左3)，B端(下右4, 下左5, 上右6, 上左7)
  const v = [
    [axExt + nx * bw, hBotA, azExt + nz * bw], // 0
    [axExt - nx * bw, hBotA, azExt - nz * bw], // 1
    [axExt + nx * tw, hTopA, azExt + nz * tw], // 2
    [axExt - nx * tw, hTopA, azExt - nz * tw], // 3
    [bxExt + nx * bw, hBotB, bzExt + nz * bw], // 4
    [bxExt - nx * bw, hBotB, bzExt - nz * bw], // 5
    [bxExt + nx * tw, hTopB, bzExt + nz * tw], // 6
    [bxExt - nx * tw, hTopB, bzExt - nz * tw], // 7
  ];

  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];

  const pushTri = (i0: number, i1: number, i2: number, topShade0: number, topShade1: number, topShade2: number) => {
    const p0 = v[i0];
    const p1 = v[i1];
    const p2 = v[i2];
    pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
    uv.push(0, 0, 1, 0, 1, 1);
    for (const shade of [topShade0, topShade1, topShade2]) {
      // 底部深褐石土，顶部浅黄褐夯土
      const r = THREE.MathUtils.lerp(0.36, 0.54, shade);
      const g = THREE.MathUtils.lerp(0.30, 0.44, shade);
      const b = THREE.MathUtils.lerp(0.24, 0.33, shade);
      col.push(r, g, b);
    }
  };

  // 顶面
  pushTri(3, 2, 6, 1, 1, 1);
  pushTri(3, 6, 7, 1, 1, 1);
  // +N 坡面
  pushTri(0, 4, 6, 0, 0, 1);
  pushTri(0, 6, 2, 0, 1, 1);
  // -N 坡面
  pushTri(1, 3, 7, 0, 1, 1);
  pushTri(1, 7, 5, 0, 1, 0);
  // A 端面
  pushTri(0, 2, 3, 0, 1, 1);
  pushTri(0, 3, 1, 0, 1, 0);
  // B 端面
  pushTri(4, 5, 7, 0, 0, 1);
  pushTri(4, 7, 6, 0, 1, 1);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}

/** 削尖木栅桩单体几何（供 InstancedMesh 批量绘制） */
function createSharpenedStakeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const shaft = new THREE.CylinderGeometry(0.11, 0.14, 2.55, 6);
  shaft.translate(0, 1.25, 0);
  parts.push(normalizeGeoForMerge(shaft));
  shaft.dispose();

  const tip = new THREE.ConeGeometry(0.115, 0.42, 6);
  tip.translate(0, 2.72, 0);
  parts.push(normalizeGeoForMerge(tip));
  tip.dispose();

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged;
}

/** 拒马 / 鹿角单体几何（交叉削尖拒马桩 + 横向脊木） */
function createAbatisUnitGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const offset of [-0.72, 0, 0.72]) {
    for (const tilt of [-0.54, 0.54]) {
      addCylinderPart(
        parts,
        0.045,
        0.075,
        2.1,
        5,
        offset,
        0.74,
        0,
        0,
        tilt,
        tilt > 0 ? 0.16 : -0.16,
      );
    }
  }
  addCylinderPart(parts, 0.065, 0.065, 2.35, 6, 0, 0.68, 0, 0, 0, Math.PI * 0.5);
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged;
}

/** 明军大旗飘扬布面（GPU 顶点波浪，0 CPU 逐帧重算） */
function createWavingBannerGeo(phaseOffset: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(1.55, 1.05, 8, 4);
  geo.translate(0.775, 0, 0);
  const pos = geo.getAttribute('position');
  const phases = new Float32Array(pos.count);
  phases.fill(phaseOffset);
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  return geo;
}

function patchMingBannerMaterial(
  mat: THREE.MeshStandardMaterial,
  uniforms: { uFlagTime: { value: number } },
): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFlagTime = uniforms.uFlagTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aPhase;
        uniform float uFlagTime;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float pinFactor = clamp(uv.x, 0.0, 1.0);
        float w1 = sin(uFlagTime * 4.4 + position.x * 3.1 + aPhase);
        float w2 = cos(uFlagTime * 2.8 + position.y * 4.2 + aPhase * 0.7);
        transformed.z += (w1 * 0.16 + w2 * 0.05) * pinFactor;
        transformed.y += sin(uFlagTime * 3.5 + position.x * 2.2 + aPhase) * 0.04 * pinFactor;`,
      );
  };
}

/** 从一段城墙的外向视角推算朝向角与局部坐标系 */
function getSegmentBasis(seg: WallSegment, fortCenter: { x: number; z: number }): {
  midX: number;
  midZ: number;
  len: number;
  dirX: number;
  dirZ: number;
  outX: number;
  outZ: number;
  yaw: number;
} {
  const dx = seg.bx - seg.ax;
  const dz = seg.bz - seg.az;
  const len = Math.hypot(dx, dz) || 1;
  const dirX = dx / len;
  const dirZ = dz / len;
  const midX = (seg.ax + seg.bx) * 0.5;
  const midZ = (seg.az + seg.bz) * 0.5;
  let outX = -dirZ;
  let outZ = dirX;
  if ((midX - fortCenter.x) * outX + (midZ - fortCenter.z) * outZ < 0) {
    outX = -outX;
    outZ = -outZ;
  }
  const yaw = Math.atan2(outX, outZ);
  return { midX, midZ, len, dirX, dirZ, outX, outZ, yaw };
}

/** 构造一扇可绕门轴旋转的包铁木门门扇 */
function buildGateLeafGeo(width: number, height: number, isLeft: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const sign = isLeft ? 1 : -1;
  const cx = sign * width * 0.5;

  // 厚木门板
  addBoxPart(parts, width, height, 0.24, cx, height * 0.5, 0);
  // 上中下三条横向加强木档与包铁带
  for (const ry of [0.35, height * 0.5, height - 0.35]) {
    addBoxPart(parts, width * 0.96, 0.16, 0.3, cx, ry, 0);
  }
  // 门轴立柱加厚边枋
  addBoxPart(parts, 0.2, height + 0.1, 0.32, sign * 0.1, height * 0.5, 0);

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  return merged;
}

export function createFortificationVisuals(scenario: ScenarioId, textures = getAssetTextures()): FortificationVisuals {
  const group = new THREE.Group();
  group.name = `fortifications_${scenario}`;

  const forts = getFortificationsForScenario(scenario);
  const disposables: Array<{ dispose(): void }> = [];
  const hitTargets: FortificationHitTarget[] = [];
  const gateRigs: GateLeafRig[] = [];
  const strips: { id: string; geometry: THREE.BufferGeometry }[] = [];
  const captureFlags: { id: string; start: number; count: number; owner: string; raisedAt: number; lift: number }[] = [];
  let bannerVertices = 0;

  const bermGeos: THREE.BufferGeometry[] = [];
  const plankGeos: THREE.BufferGeometry[] = [];
  const parapetGeos: THREE.BufferGeometry[] = [];
  const roofGeos: THREE.BufferGeometry[] = [];
  const ironGeos: THREE.BufferGeometry[] = [];
  const bannerGeos: THREE.BufferGeometry[] = [];

  const stakeMatrices: THREE.Matrix4[] = [];
  const stakeColors: THREE.Color[] = [];
  const abatisMatrices: THREE.Matrix4[] = [];


  const hitProxyMat = new THREE.MeshBasicMaterial({ visible: false });
  disposables.push(hitProxyMat);

  let flagPhaseSeed = 0.2;

  for (const fort of forts) {
    const baseY = sampleTerrainHeight(fort.center.x, fort.center.z);
    const highlightGeos: THREE.BufferGeometry[] = [];
    const fortHitGeos: THREE.BufferGeometry[] = [];

    // 1. 沿每段墙体生成夯土基座、削尖木栅、栈道平台、女墙垛口、门楼、高亮条与精确射线碰撞盒
    for (const seg of fort.wallSegments) {
      const ya = sampleTerrainHeight(seg.ax, seg.az);
      const yb = sampleTerrainHeight(seg.bx, seg.bz);
      const midY = (ya + yb) * 0.5;
      const basis = getSegmentBasis(seg, fort.center);

      // 精确贴合墙体+栈道的不可见碰撞代理盒（0 Draw Call）
      addBoxPart(
        fortHitGeos,
        basis.len + 2.8,
        fort.wallHeight + 3.4,
        seg.thickness + 5.2,
        basis.midX - basis.outX * 1.1,
        midY + (fort.wallHeight + 2.2) * 0.5,
        basis.midZ - basis.outZ * 1.1,
        basis.yaw,
      );

      if (seg.isGate) {
        // 门楼两侧厚重木石门墩柱 + 门楣横梁 + 飞檐门楼顶 + 门楼栈桥
        const halfGate = basis.len * 0.5;
        const postH = seg.height + 2.4;
        for (const endSign of [-1, 1]) {
          const px = basis.midX + basis.dirX * (endSign * (halfGate + 0.35));
          const pz = basis.midZ + basis.dirZ * (endSign * (halfGate + 0.35));
          const py = sampleTerrainHeight(px, pz);
          // 夯土包石门墩
          addBoxPart(
            bermGeos,
            1.7,
            2.2,
            2.4,
            px,
            py + 0.6,
            pz,
            basis.yaw,
            0,
            0,
            [0.44, 0.37, 0.30],
          );
          // 粗大木柱
          addCylinderPart(
            plankGeos,
            0.24,
            0.28,
            postH,
            8,
            px,
            py + postH * 0.5,
            pz,
          );
        }

        // 门楼过街栈桥（让弓手可站在门楼上俯射）
        const bridgeY = midY + fort.wallHeight + 0.15;
        addBoxPart(
          plankGeos,
          basis.len + 1.4,
          0.26,
          2.7,
          basis.midX - basis.outX * 1.15,
          bridgeY,
          basis.midZ - basis.outZ * 1.15,
          basis.yaw,
        );
        // 门楼额枋与飞檐坡顶
        addBoxPart(
          plankGeos,
          basis.len + 2.6,
          0.44,
          0.9,
          basis.midX,
          midY + seg.height + 1.65,
          basis.midZ,
          basis.yaw,
        );
        if (fort.kind === 'earthwork_redoubt') {
          // Two pitched planes share a ridge. Exposed rafter ends give the gate
          // depth at the normal camera distance without another material batch.
          const pitch = .46;
          for (const side of [-1,1]) {
            const x = basis.midX + side * basis.outX * 1.02;
            const z = basis.midZ + side * basis.outZ * 1.02;
            addBoxPart(roofGeos,basis.len+2.2,.14,2.38,x,midY+seg.height+2.18,z,basis.yaw,side*pitch);
            for (let i=0;i<7;i++) {
              const along = (i/6-.5)*(basis.len+1.7);
              addBoxPart(plankGeos,.12,.14,2.6,x+basis.dirX*along,midY+seg.height+2.02,
                z+basis.dirZ*along,basis.yaw,side*pitch);
            }
          }
        } else {
        addBoxPart(
          roofGeos,
          basis.len + 3.8,
          0.32,
          3.4,
          basis.midX - basis.outX * 0.55,
          midY + seg.height + 2.45,
          basis.midZ - basis.outZ * 0.55,
          basis.yaw,
          0.08,
        );
        addBoxPart(
          parapetGeos,
          basis.len + 3.2,
          0.36,
          0.42,
          basis.midX - basis.outX * 0.55,
          midY + seg.height + 2.72,
          basis.midZ - basis.outZ * 0.55,
          basis.yaw,
        );

        }
        // 门前女墙垛口
        const merlonCount = Math.max(3, Math.floor(basis.len / 1.8));
        for (let m = 0; m < merlonCount; m++) {
          const t = (m + 0.5) / merlonCount - 0.5;
          const mx = basis.midX + basis.dirX * (t * basis.len) + basis.outX * 0.18;
          const mz = basis.midZ + basis.dirZ * (t * basis.len) + basis.outZ * 0.18;
          addBoxPart(parapetGeos, 1.0, 0.85, 0.36, mx, bridgeY + 0.52, mz, basis.yaw);
        }

        // 门楼双面高亮带
        addBoxPart(
          highlightGeos,
          basis.len + 0.6,
          0.12,
          2.8,
          basis.midX - basis.outX * 1.15,
          bridgeY + 0.2,
          basis.midZ - basis.outZ * 1.15,
          basis.yaw,
        );

        // 可破坏双扇包铁木门（独立枢轴，gateBreached 时旋转倒伏）
        const leafWidth = basis.len * 0.49;
        const leafHeight = Math.min(3.15, seg.height - 0.1);
        for (const side of [-1, 1]) {
          const pivot = new THREE.Object3D();
          pivot.position.set(basis.midX + side * halfGate * Math.cos(basis.yaw), midY,
            basis.midZ - side * halfGate * Math.sin(basis.yaw));
          pivot.rotation.y = basis.yaw + (side === 1 ? Math.PI : 0);
          pivot.updateMatrix();
          gateRigs.push({ fortId: fort.id, pivot, width: leafWidth, height: leafHeight,
            right: side === 1, breachAnim: 0 });
        }
        if (fort.id === 'suzi_ford_redoubt') {
          // 低栈桥顺向衔接浅滩，两侧短桩给出登岸方向。
          for (let n = 0; n < 16; n++) {
            const x = basis.midX + basis.outX * (n + 1) * 0.75;
            const z = basis.midZ + basis.outZ * (n + 1) * 0.75;
            const y = Math.max(sampleTerrainHeight(x, z) + 0.18, midY - 0.06*n);
            addBoxPart(plankGeos, 4.2, 0.24, 0.72, x, y, z, basis.yaw);
            if (n % 3 === 0) for (const side of [-2, 2]) {
              const px = x + side * basis.dirX, pz = z + side * basis.dirZ;
              const foot = sampleTerrainHeight(px, pz) - 0.45;
              addCylinderPart(plankGeos, 0.14, 0.19, y+1-foot, 6, px, (y+1+foot)/2, pz);
            }
          }
        }
        continue;
      }

      // 实心墙体：A) 斜坡梯形夯土垣基
      const bermTopH = fort.kind === 'watchtower' ? fort.wallHeight - 0.35 : fort.wallHeight - 0.15;
      const berm = buildTrapezoidBermGeo(
        seg.ax,
        ya,
        seg.az,
        seg.bx,
        yb,
        seg.bz,
        seg.thickness * 0.95,
        seg.thickness * 1.9,
        bermTopH,
        bermTopH,
        1.5,
      );
      bermGeos.push(berm);
      if (fort.id === 'east_slope_redoubt') {
        // 薄片状块石压住垣脚，各自取坡面高度，避免形成水平砖带。
        for (let k = 0; k < 9; k++) {
          const offset = (k / 8 - 0.5) * basis.len;
          const x = basis.midX + basis.dirX * offset + basis.outX * 2.1;
          const z = basis.midZ + basis.dirZ * offset + basis.outZ * 2.1;
          addCylinderPart(bermGeos, 0.54, 0.88, 0.72, 5, x, sampleTerrainHeight(x, z) + 0.17,
            z, basis.yaw + k * 0.8, 0.14, Math.sin(k) * 0.18, [0.34, 0.31, 0.28]);
        }
      }

      // B) 墙顶内侧加宽可通行木栈道平台 + 支撑木柱（双排弓铳战位全覆）
      const catwalkW = fort.kind === 'earthwork_redoubt' ? 3.9 : 3.7;
      const catwalkOffset = 2.25;
      const cwX = basis.midX - basis.outX * catwalkOffset;
      const cwZ = basis.midZ - basis.outZ * catwalkOffset;
      const cwY = midY + fort.wallHeight;
      if (fort.kind === 'earthwork_redoubt') {
        const boards = Math.ceil(basis.len / .63);
        const width = basis.len / boards;
        for (let i = 0; i < boards; i++) {
          const t = width * (i + .5) - basis.len / 2;
          const y = THREE.MathUtils.lerp(ya, yb, (i + .5) / boards) + fort.wallHeight;
          addBoxPart(plankGeos, width - .035, .16, catwalkW + .12 * Math.sin(i * 2.3),
            cwX + basis.dirX * t, y - .08, cwZ + basis.dirZ * t, basis.yaw);
        }
      } else {
      addBoxPart(
        plankGeos,
        basis.len + 1.4,
        0.22,
        catwalkW,
        cwX,
        cwY - 0.08,
        cwZ,
        basis.yaw,
      );
      }
      // 栈道纵梁与地脚立柱
      const postCount = Math.max(2, Math.floor(basis.len / 4.2) + 1);
      for (let p = 0; p < postCount; p++) {
        const t = postCount === 1 ? 0 : p / (postCount - 1) - 0.5;
        const px = cwX + basis.dirX * (t * (basis.len - 0.6)) - basis.outX * 1.55;
        const pz = cwZ + basis.dirZ * (t * (basis.len - 0.6)) - basis.outZ * 1.55;
        const py = sampleTerrainHeight(px, pz);
        const pH = Math.max(1.2, cwY - py + 0.5);
        addCylinderPart(plankGeos, 0.11, 0.13, pH, 6, px, py + pH * 0.5 - 0.3, pz);
      }

      // C) 墙顶前缘女墙垛口（土石/厚木胸墙 + 间隔垛口 + 顶横枋）
      const sillX = basis.midX + basis.outX * 0.36;
      const sillZ = basis.midZ + basis.outZ * 0.36;
      addBoxPart(parapetGeos, basis.len + 1.25, 0.48, 0.56, sillX, cwY + 0.22, sillZ, basis.yaw);
      const merlonN = fort.kind === 'earthwork_redoubt' ? 0 : Math.max(2, Math.floor(basis.len / 2.2));
      for (let m = 0; m < merlonN; m++) {
        const t = (m + 0.5) / merlonN - 0.5;
        const mx = sillX + basis.dirX * (t * (basis.len - 0.5));
        const mz = sillZ + basis.dirZ * (t * (basis.len - 0.5));
        addBoxPart(parapetGeos, 1.18, 0.92, 0.44, mx, cwY + 0.62, mz, basis.yaw);
      }
      // 转角夯土包柱墩与木立柱：弥合弧形多段墙体接缝
      for (const corner of [
        { x: seg.ax, z: seg.az, y: ya },
        { x: seg.bx, z: seg.bz, y: yb },
      ]) {
        addCylinderPart(
          bermGeos,
          seg.thickness * 0.52,
          seg.thickness * 0.92,
          bermTopH + 1.4,
          8,
          corner.x,
          corner.y + (bermTopH - 1.4) * 0.5,
          corner.z,
          0,
          0,
          0,
          [0.45, 0.37, 0.29],
        );
        addCylinderPart(
          parapetGeos,
          0.32,
          0.34,
          0.95,
          8,
          corner.x + basis.outX * 0.28,
          corner.y + fort.wallHeight + 0.42,
          corner.z + basis.outZ * 0.28,
        );
      }

      // D) 外缘削尖木栅桩（非 watchtower 段沿墙脚外斜插；watchtower 则在台基腰线插护桩）
      const stakeStep = fort.id === 'east_slope_redoubt' ? 2.3 : fort.kind === 'watchtower' ? 1.15 : 0.72;
      const stakeCount = Math.max(4, Math.floor(basis.len / stakeStep));
      const stakeOutDist = seg.thickness * 0.66;
      for (let k = 0; k <= stakeCount; k++) {
        const t = k / stakeCount - 0.5;
        const sx = basis.midX + basis.dirX * (t * basis.len) + basis.outX * stakeOutDist;
        const sz = basis.midZ + basis.dirZ * (t * basis.len) + basis.outZ * stakeOutDist;
        const sy = sampleTerrainHeight(sx, sz);
        const jitter = Math.sin(k * 2.17 + fort.center.x * 0.1) * 0.12;
        _dummy.position.set(sx, sy - 0.25, sz);
        _dummy.rotation.set(0.22 + jitter * 0.3, basis.yaw, jitter * 0.4, 'YXZ');
        const hScale = (fort.kind === 'watchtower' ? 1.15 : 0.96) + Math.abs(jitter) * 0.45;
        _dummy.scale.set(1.0, hScale, 1.0);
        _dummy.updateMatrix();
        stakeMatrices.push(_dummy.matrix.clone());
        const shade = 0.78 + ((k * 37) % 19) * 0.011;
        _tmpColor.setRGB(shade, shade * 0.94, shade * 0.87);
        stakeColors.push(_tmpColor.clone());
      }

      // E) 外围拒马 / 鹿角（earth_palisade 与 earthwork_redoubt 外距墙脚 4.6m 成排布防）
      if (fort.kind !== 'watchtower') {
        const abatisCount = Math.max(2, Math.floor(basis.len / 4.8));
        for (let a = 0; a < abatisCount; a++) {
          const t = (a + 0.5) / abatisCount - 0.5;
          const ax = basis.midX + basis.dirX * (t * (basis.len - 2.0)) + basis.outX * 4.7;
          const az = basis.midZ + basis.dirZ * (t * (basis.len - 2.0)) + basis.outZ * 4.7;
          const ay = sampleTerrainHeight(ax, az);
          _dummy.position.set(ax, ay - 0.08, az);
          _dummy.rotation.set(0, basis.yaw + Math.sin(a * 1.9) * 0.08, 0, 'YXZ');
          _dummy.scale.set(1.05, 1.02, 1.05);
          _dummy.updateMatrix();
          abatisMatrices.push(_dummy.matrix.clone());
        }
      }

      // F) 栈道登墙高亮带
      addBoxPart(
        highlightGeos,
        basis.len + 0.3,
        0.08,
        catwalkW + 0.15,
        cwX,
        cwY + 0.09,
        cwZ,
        basis.yaw,
      );
    }

    // 3. 后侧斜坡马道（含防滑横木踏档，连接地面与城墙战位）
    for (const rp of fort.rampPoints) {
      let bestSlot = fort.rampartSlots[0];
      let bestDistSq = Infinity;
      for (const sl of fort.rampartSlots) {
        const dSq = (sl.x - rp.x) * (sl.x - rp.x) + (sl.z - rp.z) * (sl.z - rp.z);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestSlot = sl;
        }
      }
      if (!bestSlot) continue;

      const footY = sampleTerrainHeight(rp.x, rp.z);
      const topY = sampleTerrainHeight(bestSlot.x, bestSlot.z) + fort.wallHeight;
      const rdx = bestSlot.x - rp.x;
      const rdz = bestSlot.z - rp.z;
      const horizLen = Math.hypot(rdx, rdz) || 1;
      const dy = topY - footY;
      const rampLen = Math.hypot(horizLen, dy);
      const pitch = -Math.atan2(dy, horizLen);
      const yaw = Math.atan2(rdx, rdz);
      const midRx = (rp.x + bestSlot.x) * 0.5;
      const midRz = (rp.z + bestSlot.z) * 0.5;
      const midRy = (footY + topY) * 0.5;

      // 马道宽木板斜坡
      addBoxPart(plankGeos, 2.8, 0.22, rampLen + 0.5, midRx, midRy - 0.06, midRz, yaw, pitch);
      // 马道两侧护栏木档
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);
      for (const side of [-1.3, 1.3]) {
        addBoxPart(
          plankGeos,
          0.14,
          0.62,
          rampLen + 0.3,
          midRx + rightX * side,
          midRy + 0.32,
          midRz + rightZ * side,
          yaw,
          pitch,
        );
      }
      // 防滑横木踏档
      const stepCount = Math.max(3, Math.floor(rampLen / 1.1));
      for (let st = 1; st < stepCount; st++) {
        const frac = st / stepCount;
        const sx = THREE.MathUtils.lerp(rp.x, bestSlot.x, frac);
        const sz = THREE.MathUtils.lerp(rp.z, bestSlot.z, frac);
        const sy = THREE.MathUtils.lerp(footY, topY, frac);
        addBoxPart(plankGeos, 2.5, 0.11, 0.22, sx, sy + 0.05, sz, yaw, pitch);
      }
      // 马道底部撑柱
      addCylinderPart(
        plankGeos,
        0.12,
        0.15,
        Math.max(0.8, dy * 0.65),
        6,
        midRx,
        (footY + midRy) * 0.5,
        midRz,
      );
    }

    // 渡口堡双翼瞭望箭亭。
    if (fort.id === 'suzi_ford_redoubt') {
      const cosF = Math.cos(fort.facing);
      const sinF = Math.sin(fort.facing);
      for (const lx of [-10.3]) {
        const lz = -1.65;
        const wx = fort.center.x + lx * cosF + lz * sinF;
        const wz = fort.center.z - lx * sinF + lz * cosF;
        const wy = sampleTerrainHeight(wx, wz);
        const deckY = wy + fort.wallHeight;
        // 夯土包角墩基
        addBoxPart(bermGeos, 3.8, fort.wallHeight + 1.1, 3.8, wx, wy + (fort.wallHeight - 1.1) * 0.5, wz, fort.facing, 0, 0, [0.46, 0.38, 0.29]);
        // 箭亭底板与木栏
        addBoxPart(plankGeos, 3.4, 0.22, 3.4, wx, deckY + 0.05, wz, fort.facing);
        addBoxPart(parapetGeos, 3.3, 0.42, 3.3, wx, deckY + 2.55, wz, fort.facing);
        for (const px of [-1.25, 1.25]) {
          for (const pz of [-1.25, 1.25]) {
            const postX = wx + px * cosF + pz * sinF;
            const postZ = wz - px * sinF + pz * cosF;
            addCylinderPart(plankGeos, 0.11, 0.14, 3.0, 6, postX, deckY + 1.45, postZ);
          }
        }
        const wingRoof = new THREE.ConeGeometry(2.75, 1.35, 4);
        wingRoof.rotateY(Math.PI * 0.25 + fort.facing);
        wingRoof.translate(wx, deckY + 3.35, wz);
        roofGeos.push(normalizeGeoForMerge(wingRoof));
        wingRoof.dispose();
        addCylinderPart(ironGeos, 0.04, 0.09, 0.65, 6, wx, deckY + 4.18, wz);
      }
    }

    // 4. 专属 1619 军事建筑结构（敌台望楼双层挑檐 / 烽燧土台）
    if (fort.kind === 'watchtower') {
      const cx = fort.center.x;
      const cz = fort.center.z;
      const deckY = baseY + fort.wallHeight;
      // 中央夯土核台
      addBoxPart(
        bermGeos,
        9.8,
        fort.wallHeight + 1.2,
        9.6,
        cx,
        baseY + fort.wallHeight * 0.5 - 0.6,
        cz,
        fort.facing,
        0,
        0,
        [0.46, 0.38, 0.29],
      );
      // 敌台完整碰撞代理体
      addBoxPart(
        fortHitGeos,
        13.8,
        fort.wallHeight + 4.0,
        13.2,
        cx,
        baseY + (fort.wallHeight + 3.0) * 0.5,
        cz,
        fort.facing,
      );
      // 完整 11.4m × 10.6m 顶层木板战斗平台
      addBoxPart(plankGeos, 11.4, 0.28, 10.6, cx, deckY - 0.05, cz, fort.facing);
      addBoxPart(highlightGeos, 10.8, 0.09, 10.0, cx, deckY + 0.14, cz, fort.facing);

      // 四根望楼重柱 + 横梁 + 明式重檐四坡披顶（位于平台后部偏心处，避免遮挡前排战位）
      const c = Math.cos(fort.facing);
      const s = Math.sin(fort.facing);
      const pavX = cx - s * 1.4;
      const pavZ = cz - c * 1.4;
      const pSpan = 2.15;
      for (const lx of [-pSpan, pSpan]) {
        for (const lz of [-pSpan, pSpan]) {
          const px = pavX + lx * c + lz * s;
          const pz = pavZ - lx * s + lz * c;
          addCylinderPart(plankGeos, 0.15, 0.19, 4.1, 8, px, deckY + 2.0, pz);
        }
      }
      // 望楼披檐四坡屋顶
      const roofCone = new THREE.ConeGeometry(4.2, 1.85, 4);
      roofCone.rotateY(Math.PI * 0.25 + fort.facing);
      roofCone.translate(pavX, deckY + 4.7, pavZ);
      roofGeos.push(normalizeGeoForMerge(roofCone));
      roofCone.dispose();
      // 上层挑檐额枋
      addBoxPart(parapetGeos, 4.7, 0.36, 4.7, pavX, deckY + 3.65, pavZ, fort.facing);
      // 望楼铁铸脊顶宝瓶/瞭望杆
      addCylinderPart(ironGeos, 0.05, 0.12, 0.9, 6, pavX, deckY + 5.9, pavZ);
    }

    if (fort.id === 'east_slope_redoubt') {
      // 烽燧垒后心：砌土砖纹烽火灶台 + 三脚铁锅烟架
      const c = Math.cos(fort.facing);
      const s = Math.sin(fort.facing);
      const bx = fort.center.x - s * 2.2;
      const bz = fort.center.z - c * 2.2;
      const by = sampleTerrainHeight(bx, bz);
      addBoxPart(
        bermGeos,
        3.2,
        2.4,
        3.2,
        bx,
        by + 1.1,
        bz,
        fort.facing,
        0,
        0,
        [0.45, 0.37, 0.28],
      );
      addBoxPart(parapetGeos, 3.4, 0.35, 3.4, bx, by + 2.45, bz, fort.facing);
      addCylinderPart(ironGeos, 0.45, 0.65, 0.55, 8, bx, by + 2.75, bz);
    }

    // 5. 1619 明军赤帜认旗（每座营垒设 2 面大明红旗）
    const flagOffsets =
      fort.kind === 'earth_palisade'
        ? [-11.5, 11.5]
        : fort.kind === 'watchtower'
          ? [-4.2, 4.2]
          : [-5.5, 5.5];
    const cosF = Math.cos(fort.facing);
    const sinF = Math.sin(fort.facing);

    for (const fxLocal of flagOffsets) {
      const fzLocal = fort.kind === 'watchtower' ? 4.4 : -1.2;
      const wx = fort.center.x + fxLocal * cosF + fzLocal * sinF;
      const wz = fort.center.z - fxLocal * sinF + fzLocal * cosF;
      const wy = sampleTerrainHeight(wx, wz) + fort.wallHeight;

      addCylinderPart(plankGeos, 0.07, 0.10, 7.6, 6, wx, wy + 1.45, wz);

      const banner = createWavingBannerGeo(flagPhaseSeed);
      flagPhaseSeed += 1.35;
      const bm = new THREE.Matrix4();
      const bq = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0, fort.facing + 0.32, 0),
      );
      bm.compose(new THREE.Vector3(wx, wy + 4.25, wz), bq, new THREE.Vector3(1, 1, 1));
      banner.applyMatrix4(bm);
      const count = banner.getAttribute('position').count;
      const capturable = LEVEL1_CAPTURE_POINTS.some(cp => cp.fortId === fort.id);
      applyVertexColor(banner, capturable ? [0.44,0.38,0.26] : [0.54,0.040,0.023]);
      if (capturable) captureFlags.push({ id: fort.id, start: bannerVertices, count, owner: '', raisedAt: 0, lift: -1 });
      bannerVertices += count;
      bannerGeos.push(banner);
    }

    // 6. 合并每座堡垒自己的高亮提示条（默认隐藏，悬停/选中时 1 DC 显色）
    if (highlightGeos.length > 0) {
      const mergedHighlight = mergeGeometries(highlightGeos, false);
      for (const hg of highlightGeos) hg.dispose();
      strips.push({ id: fort.id, geometry: mergedHighlight });
    }

    if (fortHitGeos.length > 0) {
      const mergedHit = mergeGeometries(fortHitGeos, false);
      for (const hg of fortHitGeos) hg.dispose();
      const hitMesh = new THREE.Mesh(mergedHit, hitProxyMat);
      hitMesh.userData.fortId = fort.id;
      group.add(hitMesh);
      hitTargets.push({ fortId: fort.id, object: hitMesh });
      disposables.push(mergedHit);
    }
  }

  // ==================== 静态合批网格与 InstancedMesh 创建 ====================

  if (bermGeos.length > 0) {
    const mergedBerm = mergeGeometries(bermGeos, false);
    for (const g of bermGeos) g.dispose();
    const bermMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: textures.terrainDiffuse,
      bumpMap: textures.terrainBump,
      bumpScale: 0.08,
      roughness: 0.94,
    });
    const bermMesh = new THREE.Mesh(mergedBerm, bermMat);
    bermMesh.castShadow = true;
    bermMesh.receiveShadow = true;
    group.add(bermMesh);
    disposables.push(mergedBerm, bermMat);
  }

  if (plankGeos.length > 0) {
    const mergedPlank = mergeGeometries(plankGeos, false);
    for (const g of plankGeos) g.dispose();
    const plankMat = new THREE.MeshStandardMaterial({
      color: 0x9c7b56,
      map: textures.woodPolished.map,
      bumpMap: textures.woodPolished.bumpMap,
      bumpScale: 0.03,
      roughness: 0.86,
    });
    const plankMesh = new THREE.Mesh(mergedPlank, plankMat);
    plankMesh.castShadow = true;
    plankMesh.receiveShadow = true;
    group.add(plankMesh);
    disposables.push(mergedPlank, plankMat);
  }

  if (parapetGeos.length > 0) {
    const mergedParapet = mergeGeometries(parapetGeos, false);
    for (const g of parapetGeos) g.dispose();
    const parapetMat = new THREE.MeshStandardMaterial({
      color: 0x735c46,
      map: textures.woodBark.map,
      bumpMap: textures.woodBark.bumpMap,
      bumpScale: 0.04,
      roughness: 0.91,
    });
    const parapetMesh = new THREE.Mesh(mergedParapet, parapetMat);
    parapetMesh.castShadow = true;
    parapetMesh.receiveShadow = true;
    group.add(parapetMesh);
    disposables.push(mergedParapet, parapetMat);
  }

  if (roofGeos.length > 0) {
    for (const g of roofGeos) applyVertexColor(g, [0.31, 0.25, 0.18]);
    for (const g of ironGeos) applyVertexColor(g, [0.055, 0.061, 0.072]);
    roofGeos.push(...ironGeos);
    const mergedRoof = mergeGeometries(roofGeos, false);
    for (const g of roofGeos) g.dispose();
    const roofMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: textures.woodBark.map,
      roughness: 0.93,
    });
    const roofMesh = new THREE.Mesh(mergedRoof, roofMat);
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    group.add(roofMesh);
    disposables.push(mergedRoof, roofMat);
  }

  if (stakeMatrices.length > 0) {
    const stakeGeo = createSharpenedStakeGeometry();
    const stakeMat = new THREE.MeshStandardMaterial({
      color: 0xbcb09c,
      map: textures.woodBark.map,
      roughness: 0.92,
    });
    const stakeInst = new THREE.InstancedMesh(stakeGeo, stakeMat, stakeMatrices.length);
    stakeInst.castShadow = true;
    stakeInst.receiveShadow = true;
    for (let i = 0; i < stakeMatrices.length; i++) {
      stakeInst.setMatrixAt(i, stakeMatrices[i]);
      stakeInst.setColorAt(i, stakeColors[i]);
    }
    stakeInst.instanceMatrix.needsUpdate = true;
    if (stakeInst.instanceColor) stakeInst.instanceColor.needsUpdate = true;
    group.add(stakeInst);
    disposables.push(stakeGeo, stakeMat);
  }

  if (abatisMatrices.length > 0) {
    const abatisGeo = createAbatisUnitGeometry();
    const abatisMat = new THREE.MeshStandardMaterial({
      color: 0x8e7251,
      map: textures.woodBark.map,
      roughness: 0.91,
    });
    const abatisInst = new THREE.InstancedMesh(abatisGeo, abatisMat, abatisMatrices.length);
    abatisInst.castShadow = true;
    abatisInst.receiveShadow = true;
    for (let i = 0; i < abatisMatrices.length; i++) {
      abatisInst.setMatrixAt(i, abatisMatrices[i]);
    }
    abatisInst.instanceMatrix.needsUpdate = true;
    group.add(abatisInst);
    disposables.push(abatisGeo, abatisMat);
  }

  const doorMat = new THREE.MeshStandardMaterial({ map: textures.woodPolished.map, roughness: 0.88 });
  const doorGeo = buildGateLeafGeo(1, 2.5, true);
  const doors = new THREE.InstancedMesh(doorGeo, doorMat, gateRigs.length);
  doors.name = 'fort_gate_leaves';
  doors.castShadow = doors.receiveShadow = true;
  doors.frustumCulled = false;
  if (gateRigs.length) group.add(doors);
  disposables.push(doors, doorGeo, doorMat);

  const overlays = strips.length ? buildFortOverlays(strips, LEVEL1_CAPTURE_POINTS) : null;
  if (overlays) {
    group.add(overlays.mesh);
    disposables.push(overlays.mesh.geometry, overlays.mesh.material);
  }
  let flags: THREE.BufferGeometry | undefined;
  let baseFlagPositions: Float32Array | undefined;
  const flagUniforms = { uFlagTime: { value: 0 } };
  if (bannerGeos.length > 0) {
    const mergedBanners = mergeGeometries(bannerGeos, false);
    for (const g of bannerGeos) g.dispose();
    const mingBannerMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: textures.canvasTent.map,
      bumpMap: textures.canvasTent.bumpMap,
      bumpScale: 0.015,
      roughness: 0.88,
      side: THREE.DoubleSide,
    });
    patchMingBannerMaterial(mingBannerMat, flagUniforms);
    flags = mergedBanners;
    baseFlagPositions = Float32Array.from(flags.attributes.position.array);
    const bannerMesh = new THREE.Mesh(mergedBanners, mingBannerMat);
    bannerMesh.name = 'fort_standards';
    bannerMesh.castShadow = true;
    group.add(bannerMesh);
    disposables.push(mergedBanners, mingBannerMat);
  }

  // ==================== 每帧状态更新与资源销毁 ====================

  const stateById = new Map<string, FortificationRuntimeState>();

  function update(
    fortStates: FortificationRuntimeState[],
    hoverFortId: string | null,
    selectedFortIds: ReadonlySet<string>,
    timeSec: number,
    capturePoints: readonly CapturePointState[] = [],
  ): void {
    flagUniforms.uFlagTime.value = timeSec;

    stateById.clear();
    for (let i = 0; i < fortStates.length; i++) {
      stateById.set(fortStates[i].id, fortStates[i]);
    }

    // 1. 门扇破坏动画（gateBreached === true 时向内/外掀裂倾倒）
    for (let i = 0; i < gateRigs.length; i++) {
      const rig = gateRigs[i];
      const st = stateById.get(rig.fortId);
      const target = st && st.gateBreached ? 1 : 0;
      rig.breachAnim += (target - rig.breachAnim) * 0.16;
      const b = rig.breachAnim;

      // 绕枢轴门柱向外敞开并倾斜倾塌
      const openAngle = b * 1.42;
      const tiltAngle = b * 0.28;
      const direction = rig.right ? -1 : 1;
      _dummy.position.set(0, -b * 0.18, 0);
      _dummy.rotation.set(tiltAngle * direction, openAngle * direction, 0, 'YXZ');
      _dummy.scale.set(rig.width, rig.height / 2.5, 1);
      _dummy.updateMatrix();
      doors.setMatrixAt(i, _dummy.matrix.premultiply(rig.pivot.matrix));
      doors.setColorAt(i, _tmpColor.copy(_colIntactDoor).lerp(_colBreachedDoor, b));
    }
    doors.instanceMatrix.needsUpdate = true;
    if (doors.instanceColor) doors.instanceColor.needsUpdate = true;
    overlays?.update(stateById, hoverFortId, selectedFortIds, timeSec, capturePoints);
    if (!flags || !baseFlagPositions) return;
    for (const flag of captureFlags) {
      const owner = capturePoints.find(cp => cp.fortId === flag.id)?.owner ?? 'neutral';
      if (owner !== flag.owner || flag.raisedAt > timeSec) {
        flag.raisedAt = timeSec;
        flag.owner = owner;
        _tmpColor.setHex(owner === 'ming' ? 0xcc3423 : owner === 'laterjin' ? 0x596f86 : 0xb2a487);
        for (let i = flag.start; i < flag.start + flag.count; i++) flags.attributes.color.setXYZ(i, _tmpColor.r, _tmpColor.g, _tmpColor.b);
        flags.attributes.color.needsUpdate = true;
      }
      const lift = owner === 'ming' ? THREE.MathUtils.smoothstep(timeSec-flag.raisedAt, 0, 1.3) : 0;
      if (lift === flag.lift) continue;
      flag.lift = lift;
      for (let i = flag.start; i < flag.start + flag.count; i++) flags.attributes.position.setY(i, baseFlagPositions[3*i+1] - 1.8*(1-lift));
      flags.attributes.position.needsUpdate = true;
    }
  }
  update([], null, new Set(), 0);

  function dispose(): void {
    for (const d of disposables) {
      d.dispose();
    }
    group.clear();
  }

  return {
    group,
    hitTargets,
    update,
    dispose,
  };
}
