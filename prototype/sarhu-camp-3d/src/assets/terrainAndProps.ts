import { buildCampaignFieldworks } from './campaignFieldworks';
/**
 * 模块：terrainAndProps（1619 蓄水前萨尔浒 960m×960m 4×4 分块烘焙地形、辽东早春野外地貌与独立演武校场）
 * 依据：docs/design/2026-11-26-萨尔浒战场官方地形地貌实查笔记.md & 2026-11-27 考据方案
 *  1. 战役场景 sarhu：4×4=16 块（每块 240m，64×64 分段，按块视锥裁剪）+ 1020m 渲染裙边；
 *     所有顶点与 simWorker 共享同一张 512×512 烘焙高度图与法线；铁背山/吉林崖 ≥32° 强制片麻岩崖壁；
 *  2. 阶段 2 自然地物全部采用 InstancedMesh / 合并几何体（新增 draw call <= 11，确保 7000 人同场 60 FPS）：
 *     太古宙片麻岩露头与崩积碎石、河床卵石浅滩、早春辽东栎枯枝、红松/油松斑块、
 *     枯黄越冬草（近距渲染防高空过绘制）、百花河与溪谷融雪细流；
 *  3. 独立训练场 training 维持原 360m/380m 小图、原程序化地形与林木围山，零回退。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  CLIFF_ROCK_SLOPE,
  COMBAT_MAIN_SLOPE,
  TRAINING_WORLD,
  WORLD,
  distToPath,
  getActiveScenario,
  getConfluenceFordCenter,
  getHunNorthFordCenter,
  getSouthSuziFordCenter,
  isInCampZone,
  isInForestZone,
  isInRiverFord,
  isOnJilinCliff,
  isOnVanguardApproach,
  sampleHunRiverCenterZ,
  sampleHunRiverHalfWidth,
  sampleRiverSignedDist,
  sampleSnowMask,
  sampleSuziRiverCenterX,
  sampleSuziRiverHalfWidth,
  sampleTerrainHeight,
  sampleTerrainNormalInto,
  sampleTerrainSlope,
} from '../shared/contracts';
import { sarhuBaihuaCreekDist, sarhuTiebeiRidgeDist } from '../shared/sarhuTerrain';
import { getAssetTextures, type AssetTextureSet } from './textures';
import { createDistantCampaignSmoke } from './atmosphereAndPost';

import { createScreenProp } from './campaignScreen';
import type { CampaignScreen } from '../shared/campaignScreen';
import { createCampaignLandmarks, type CampaignPointVisualState } from './campaignLandmarks';
import { LEVEL1_CAPTURE_POINTS } from '../shared/level1Campaign';

const TRAINING_TERRAIN_SIZE = 360;
const TRAINING_TERRAIN_HALF = 180;

export interface SceneAtmosphereLights {
  scene: THREE.Scene;
  skyMat?: THREE.MeshBasicMaterial;
  skyUpdater?: (fogColor: THREE.Color, windSand: number, nightTorch: number) => void;
  setNightGradeMix?: (nightMix: number) => void;
  baseEnvIntensity?: number;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  rimLight: THREE.DirectionalLight;
}

export interface BattlefieldEnv {
  setFieldScreen?: (screen?: CampaignScreen) => void;
  terrainMesh: THREE.Object3D;
  group: THREE.Group;
  update(timeSec: number, campaignAct?: number, capturePoints?: readonly CampaignPointVisualState[]): void;
  applyStageAtmosphere(
    battleStage: number,
    windSandIntensity: number,
    nightTorchIntensity: number,
    lights: SceneAtmosphereLights,
  ): void;
  setCaptureState?(progress: number, captured: boolean): void;
  dispose(): void;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

interface SarhuTerrainPalette {
  colOchre: THREE.Color;
  colDryGrass: THREE.Color;
  colMidScree: THREE.Color;
  colCliffSlate: THREE.Color;
  colCliffGneissBrown: THREE.Color;
  colCliffGneissPale: THREE.Color;
  colCliffScree: THREE.Color;
  colSnow: THREE.Color;
  colCampEarth: THREE.Color;
  colRoadRut: THREE.Color;
  colForestHumus: THREE.Color;
  colCreekMud: THREE.Color;
  colWetMud: THREE.Color;
  colFordGravel: THREE.Color;
  colRiverBed: THREE.Color;
  tmp: THREE.Color;
}

function createSarhuTerrainPalette(): SarhuTerrainPalette {
  return {
    colOchre: new THREE.Color('#8c7352'),
    colDryGrass: new THREE.Color('#a48d5d'),
    colMidScree: new THREE.Color('#6b6358'),
    colCliffSlate: new THREE.Color('#3b4046'),
    colCliffGneissBrown: new THREE.Color('#5c5247'),
    colCliffGneissPale: new THREE.Color('#736d64'),
    colCliffScree: new THREE.Color('#54575c'),
    colSnow: new THREE.Color('#d2dce5'),
    colCampEarth: new THREE.Color('#7a6248'),
    colRoadRut: new THREE.Color('#66513c'),
    colForestHumus: new THREE.Color('#594f3e'),
    colCreekMud: new THREE.Color('#5a5040'),
    colWetMud: new THREE.Color('#473f34'),
    colFordGravel: new THREE.Color('#8e8470'),
    colRiverBed: new THREE.Color('#323a3f'),
    tmp: new THREE.Color(),
  };
}

function writeSarhuVertexColor(
  x: number,
  z: number,
  pal: SarhuTerrainPalette,
  outColors: Float32Array,
  idx3: number,
  layers: Uint8Array,
  idx4: number,
): void {
  const y = sampleTerrainHeight(x, z);
  const slope = sampleTerrainSlope(x, z);
  const snow = sampleSnowMask(x, z);
  const inForest = isInForestZone(x, z);
  const inFord = isInRiverFord(x, z);
  const riverDist = sampleRiverSignedDist(x, z);

  const patch =
    Math.sin(x * 0.032 + 1.2) * Math.cos(z * 0.028 - 0.7) * 0.5 +
    Math.sin((x + z) * 0.018) * 0.3 +
    0.5;
  const screeGrain =
    Math.sin(x * 0.31 + z * 0.19) * Math.cos(x * 0.17 - z * 0.27) * 0.5 + 0.5;

  const tmp = pal.tmp;
  tmp.copy(pal.colOchre).lerp(pal.colDryGrass, clamp01(patch * 0.75));

  if (inForest) tmp.lerp(pal.colForestHumus, 0.42);

  // 军行车辙土径（抚顺关来路、撤离轴、先锋进军轴中心线）
  const roadDist = Math.min(
    distToPath(x, z, WORLD.fushunNorthRoad),
    distToPath(x, z, WORLD.fushunSouthRoad),
    distToPath(x, z, WORLD.withdrawalWaypoints),
  );
  if (roadDist < 8.5 && riverDist > 2.5) {
    const rutWave = Math.sin(roadDist * 2.2) * 0.5 + 0.5;
    const roadFade = 1 - roadDist / 8.5;
    tmp.lerp(pal.colCampEarth, roadFade * 0.48);
    if (roadDist < 4.5) {
      tmp.lerp(pal.colRoadRut, (1 - roadDist / 4.5) * (0.28 + rutWave * 0.24));
    }
  }

  // 百花河（萨尔浒河）& 中段溪谷湿泥卵石浅沟
  const baihuaDist = sarhuBaihuaCreekDist(x, z);
  if (baihuaDist < 14 && riverDist > 4) {
    const bFade = 1 - baihuaDist / 14;
    tmp.lerp(pal.colCreekMud, bFade * 0.62);
    if (baihuaDist < 5.5) {
      tmp.lerp(pal.colFordGravel, (1 - baihuaDist / 5.5) * 0.42);
    }
  }
  const creekDist = distToPath(x, z, WORLD.midValleyCreek);
  if (creekDist < 15 && riverDist > 8) {
    tmp.lerp(pal.colCreekMud, (1 - creekDist / 15) * 0.5);
  }

  // 初春背阴残雪（【审美复原变体·玩法改编】克制点缀于高地背阴处，绝不盖白核心作战区与 ≥32° 崖壁）
  if (snow > 0.08 && slope < CLIFF_ROCK_SLOPE && y > 11.5) {
    const shadeMask = clamp01((y - 11.5) / 14.0);
    tmp.lerp(pal.colSnow, snow * shadeMask * 0.58);
  }

  // 中坡碎石土与倒石堆提示（>15°..32°）
  if (slope > COMBAT_MAIN_SLOPE && slope < CLIFF_ROCK_SLOPE) {
    const midT = clamp01((slope - COMBAT_MAIN_SLOPE) / (CLIFF_ROCK_SLOPE - COMBAT_MAIN_SLOPE));
    tmp.lerp(pal.colMidScree, midT * 0.74);
    tmp.lerp(pal.colCliffScree, midT * screeGrain * 0.36);
  }

  // 太古宙灰褐条带状片麻岩陡崖（吉林崖 / 铁背山脊 / 外围山墙 ≥ 32°），确保视觉通路 = 可下令通路
  if (slope >= CLIFF_ROCK_SLOPE) {
    const steepExtra = clamp01((slope - CLIFF_ROCK_SLOPE) / 0.45);
    const isJilin = isOnJilinCliff(x, z);
    const bandCoord = y * 0.46 + x * 0.045 - z * 0.038 + screeGrain * 0.6;
    const bandWave = Math.sin(bandCoord * 2.1) * 0.5 + 0.5;
    const paleVein = Math.pow(Math.max(0, Math.sin(bandCoord * 4.3 + 0.8)), 4);
    tmp
      .copy(pal.colCliffSlate)
      .lerp(pal.colCliffGneissBrown, bandWave * 0.52)
      .lerp(pal.colCliffGneissPale, paleVein * 0.38)
      .lerp(pal.colCliffScree, screeGrain * (0.34 - steepExtra * 0.14));
    if (isJilin) {
      tmp.multiplyScalar(0.94);
    }
  }

  // 宽谷窄水河床阶地：湿岸黑泥 (0..3.2m) → 卵石边滩与沙洲 (3.2..11.5m) → 浅滩涉渡砾石
  if (inFord && riverDist < 10.5) {
    tmp.lerp(pal.colFordGravel, 0.82);
  } else if (riverDist < 0.0) {
    const bedT = clamp01((0.0 - riverDist) / 4.2);
    tmp.lerp(pal.colRiverBed, 0.45 + bedT * 0.48);
  } else if (riverDist < 3.4) {
    const mudT = 1 - riverDist / 3.4;
    tmp.lerp(pal.colWetMud, mudT * 0.72);
  } else if (riverDist < 12.0) {
    const gravelT = 1 - (riverDist - 3.4) / 8.6;
    tmp.lerp(pal.colFordGravel, gravelT * (0.52 + screeGrain * 0.22));
  }

  // RGBA ground coverage. Distance is signed at the waterline, so wet mud extends
  // onto the exposed bank and gravel gathers immediately above it.
  const bank = riverDist + (patch - 0.5) * 4;
  const mud = 1 - THREE.MathUtils.smoothstep(bank, 0, 6);
  const gravel = Math.max(1 - THREE.MathUtils.smoothstep(bank, 8, 19),
    THREE.MathUtils.smoothstep(slope, 0.22, CLIFF_ROCK_SLOPE));
  const drift = THREE.MathUtils.smoothstep(snow + 0.24 * (patch - 0.5), 0.64, 0.86)
    * THREE.MathUtils.smoothstep(y, 11.5, 22);
  const grass = (1 - mud) * (1 - gravel);
  layers[idx4] = Math.round(255 * mud);
  layers[idx4 + 1] = Math.round(255 * (1 - mud) * gravel);
  layers[idx4 + 2] = Math.round(255 * grass * (1 - drift));
  layers[idx4 + 3] = Math.round(255 * grass * drift);

  outColors[idx3] = tmp.r;
  outColors[idx3 + 1] = tmp.g;
  outColors[idx3 + 2] = tmp.b;
}

/**
 * 1. 构建 960m×960m 4×4=16 块分块地形网格（每块 240m，64×64 分段，按块视锥裁剪）+ 1020m 渲染裙边
 */
function buildSarhuTerrainChunks(textures: AssetTextureSet): THREE.Group {
  const terrainGroup = new THREE.Group();
  terrainGroup.name = 'sarhu_terrain_chunks';

  const mat = createTerrainStandardMaterial(textures, 20);
  applyCampaignGroundLayers(mat, textures);
  const pal = createSarhuTerrainPalette();
  const nOut = { x: 0, y: 1, z: 0 };

  const CHUNKS_PER_AXIS = 4;
  const CHUNK_SIZE = WORLD.size / CHUNKS_PER_AXIS; // 240m
  const CHUNK_SEGMENTS = 64;

  for (let czIdx = 0; czIdx < CHUNKS_PER_AXIS; czIdx++) {
    for (let cxIdx = 0; cxIdx < CHUNKS_PER_AXIS; cxIdx++) {
      const centerX = -WORLD.half + (cxIdx + 0.5) * CHUNK_SIZE;
      const centerZ = -WORLD.half + (czIdx + 0.5) * CHUNK_SIZE;

      const geo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, CHUNK_SEGMENTS, CHUNK_SEGMENTS);
      geo.rotateX(-Math.PI / 2);

      const pos = geo.attributes.position as THREE.BufferAttribute;
      const norm = geo.attributes.normal as THREE.BufferAttribute;
      const colors = new Float32Array(pos.count * 3);
      const layers = new Uint8Array(pos.count * 4);

      for (let i = 0; i < pos.count; i++) {
        const wx = pos.getX(i) + centerX;
        const wz = pos.getZ(i) + centerZ;
        const h = sampleTerrainHeight(wx, wz);
        pos.setY(i, h);

        sampleTerrainNormalInto(wx, wz, nOut);
        norm.setXYZ(i, nOut.x, nOut.y, nOut.z);

        writeSarhuVertexColor(wx, wz, pal, colors, i * 3, layers, i * 4);
      }

      geo.setAttribute('groundLayers', new THREE.BufferAttribute(layers, 4, true));
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.computeBoundingBox();
      geo.computeBoundingSphere();

      const chunk = new THREE.Mesh(geo, mat);
      chunk.name = `battlefield_terrain_chunk_${cxIdx}_${czIdx}`;
      chunk.position.set(centerX, 0, centerZ);
      chunk.receiveShadow = true;
      chunk.castShadow = false;
      chunk.frustumCulled = true;
      terrainGroup.add(chunk);
    }
  }

  // 1020m 渲染裙边（外扩 30m：[-510, +510] 减去 [-480, +480] 核心区，边界高度无缝衔接）
  const skirtHalf = WORLD.renderSpan * 0.5; // 510m
  const innerHalf = WORLD.half; // 480m
  const skirtMat = mat;
  const skirtSegs = 64;

  const addSkirtStrip = (
    name: string,
    buildCoord: (u: number, v: number) => { x: number; z: number },
  ): void => {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const cTmp = new Float32Array(3);
    const layers = new Uint8Array(3 * (skirtSegs + 1) * 4);

    for (let iv = 0; iv <= 2; iv++) {
      const v = iv / 2;
      for (let iu = 0; iu <= skirtSegs; iu++) {
        const u = iu / skirtSegs;
        const pt = buildCoord(u, v);
        const h = sampleTerrainHeight(pt.x, pt.z) - v * 2.5;
        positions.push(pt.x, h, pt.z);
        sampleTerrainNormalInto(pt.x, pt.z, nOut);
        normals.push(nOut.x, nOut.y, nOut.z);
        uvs.push(u * 40, v * 2.5);
        writeSarhuVertexColor(pt.x, pt.z, pal, cTmp, 0, layers, 4 * (iv * (skirtSegs + 1) + iu));
        colors.push(cTmp[0], cTmp[1], cTmp[2]);
      }
    }

    const stride = skirtSegs + 1;
    for (let iv = 0; iv < 2; iv++) {
      for (let iu = 0; iu < skirtSegs; iu++) {
        const i0 = iv * stride + iu;
        const i1 = i0 + 1;
        const i2 = (iv + 1) * stride + iu;
        const i3 = i2 + 1;
        indices.push(i0, i2, i1, i1, i2, i3);
      }
    }

    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    sGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    sGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    sGeo.setAttribute('groundLayers', new THREE.BufferAttribute(layers, 4, true));
    sGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    sGeo.setIndex(indices);
    sGeo.computeBoundingBox();
    sGeo.computeBoundingSphere();

    const sMesh = new THREE.Mesh(sGeo, skirtMat);
    sMesh.name = name;
    sMesh.receiveShadow = true;
    sMesh.castShadow = false;
    sMesh.frustumCulled = true;
    terrainGroup.add(sMesh);
  };

  addSkirtStrip('battlefield_terrain_skirt_north', (u, v) => ({
    x: THREE.MathUtils.lerp(-skirtHalf, skirtHalf, u),
    z: THREE.MathUtils.lerp(-innerHalf, -skirtHalf, v),
  }));
  addSkirtStrip('battlefield_terrain_skirt_south', (u, v) => ({
    x: THREE.MathUtils.lerp(skirtHalf, -skirtHalf, u),
    z: THREE.MathUtils.lerp(innerHalf, skirtHalf, v),
  }));
  addSkirtStrip('battlefield_terrain_skirt_west', (u, v) => ({
    x: THREE.MathUtils.lerp(-innerHalf, -skirtHalf, v),
    z: THREE.MathUtils.lerp(innerHalf, -innerHalf, u),
  }));
  addSkirtStrip('battlefield_terrain_skirt_east', (u, v) => ({
    x: THREE.MathUtils.lerp(innerHalf, skirtHalf, v),
    z: THREE.MathUtils.lerp(-innerHalf, innerHalf, u),
  }));

  return terrainGroup;
}

// 阶段 2 已移除阶段 1 五段白盒方块地标，改为辽东早春自然地貌实例化铺装（buildSarhuStage2Scenery）

function createTerrainStandardMaterial(
  textures: AssetTextureSet,
  repeat = 34,
): THREE.MeshStandardMaterial {
  const diffuse = textures.terrainDiffuse.clone();
  diffuse.needsUpdate = true;
  diffuse.repeat.set(repeat, repeat);
  const bump = textures.terrainBump.clone();
  bump.needsUpdate = true;
  bump.repeat.set(repeat, repeat);
  const rough = textures.terrainRoughness.clone();
  rough.needsUpdate = true;
  rough.repeat.set(repeat, repeat);

  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: diffuse,
    bumpMap: bump,
    bumpScale: 0.42,
    roughnessMap: rough,
    roughness: 0.94,
    metalness: 0.02,
  });
}

// World-space sampling keeps the river banks continuous across chunk and skirt seams.
function applyCampaignGroundLayers(mat: THREE.MeshStandardMaterial, textures: AssetTextureSet): void {
  mat.name = 'campaign_mud_gravel_grass_snow';
  mat.customProgramCacheKey = () => 'campaign-ground-rgba-v1';
  mat.onBeforeCompile = shader => {
    shader.uniforms.uBankGravel = { value: textures.riverCobble.map };
    const varyings = 'varying vec4 vGroundLayers; varying vec2 vGroundXZ;';
    shader.vertexShader = 'attribute vec4 groundLayers;\n' + varyings + '\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vGroundLayers = groundLayers;
      vGroundXZ = (modelMatrix * vec4(position, 1.0)).xz;`);
    shader.fragmentShader = 'uniform sampler2D uBankGravel;\n' + varyings + '\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      float grain = texture2D(uBankGravel, vGroundXZ * 0.15).r;
      float mottling = texture2D(map, vGroundXZ * 0.023).g;
      vec3 mud = vec3(0.075, 0.058, 0.046) * (0.75 + mottling * 0.55);
      vec3 gravel = (diffuseColor.rgb * 1.6 + vec3(.054, .050, .044)) * (.72 + grain * 1.8);
      vec3 grass = mix(diffuseColor.rgb, vec3(0.245, 0.234, 0.115) * mottling, 0.48);
      vec3 snow = vec3(0.75, 0.83, 0.87) * (0.82 + mottling * 0.18);
      vec4 cover = vGroundLayers;
      float driftEdge = cover.a * (1.0 - cover.a) * (mottling - 0.55) * 2.5;
      driftEdge = clamp(driftEdge, -cover.a, cover.b);
      cover.ba += vec2(-driftEdge, driftEdge);
      diffuseColor.rgb = (mud * cover.r + gravel * cover.g + grass * cover.b + snow * cover.a) * (.72 + .58 * grain);`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      roughnessFactor = mix(.88, .29 + .20 * grain, vGroundLayers.r);`);
  };
}

function patchMainFlagMaterial(
  mat: THREE.MeshStandardMaterial,
  flagUniforms: { uFlagTime: { value: number }; uFlagWind: { value: number } },
): void {
  mat.customProgramCacheKey = () => 'sarhu_main_flag_v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFlagTime = flagUniforms.uFlagTime;
    shader.uniforms.uFlagWind = flagUniforms.uFlagWind;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float aFlagPhase;
uniform float uFlagTime;
uniform float uFlagWind;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
float flagFactor = clamp(uv.x, 0.0, 1.0);
float flagSpeed = 4.6 + uFlagWind * 2.2;
float flagAmp = 0.18 + uFlagWind * 0.10;
float flagWave = sin(transformed.x * 3.1 - uFlagTime * flagSpeed + aFlagPhase) * flagAmp * flagFactor
  + sin(transformed.x * 6.4 - uFlagTime * (flagSpeed * 1.55) + transformed.y * 1.9 + aFlagPhase) * (0.06 * flagFactor);
float flagDroop = -0.1 * flagFactor * flagFactor + sin(uFlagTime * 3.1 + aFlagPhase) * (0.03 * flagFactor);
transformed.y += flagDroop;
transformed.z += flagWave;`,
      );
  };
}

function createWavingFlagMesh(
  phase: number,
  mat: THREE.MeshStandardMaterial,
): THREE.Mesh {
  const flagGeo = new THREE.PlaneGeometry(1.9, 1.12, 12, 6);
  flagGeo.translate(0.95, 0, 0);
  const phaseArr = new Float32Array(flagGeo.attributes.position.count);
  phaseArr.fill(phase);
  flagGeo.setAttribute('aFlagPhase', new THREE.BufferAttribute(phaseArr, 1));
  const flagMesh = new THREE.Mesh(flagGeo, mat);
  flagMesh.castShadow = true;
  flagMesh.userData.excludeFromAO = true;
  return flagMesh;
}

/** 2. 浑河—苏子河半封冻冰河水面 + 120 块顺流漂移浮冰 */
interface IceFloeEntry {
  branch: 'main' | 'west';
  coord: number; // main = z, west = x
  lateralFrac: number;
  speed: number;
  rotY: number;
  rotSpeed: number;
  sx: number;
  sz: number;
}

function buildRiverRibbonStrip(
  steps: number,
  samplePt: (t: number) => { leftX: number; leftZ: number; rightX: number; rightZ: number },
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const invSpan = 1 / WORLD.renderSpan;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const pt = samplePt(t);
    positions.push(pt.leftX, 0, pt.leftZ, pt.rightX, 0, pt.rightZ);
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(pt.leftX * invSpan + 0.5, pt.leftZ * invSpan + 0.5);
    uvs.push(pt.rightX * invSpan + 0.5, pt.rightZ * invSpan + 0.5);
  }

  for (let i = 0; i < steps; i++) {
    const b = i * 2;
    // Both ribbons advance with the right bank on the same side. Wind the
    // surface upward so the tactical camera sees water rather than the riverbed.
    indices.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function buildRiverRibbonGeometry(): THREE.BufferGeometry {
  const halfSpan = WORLD.renderSpan * 0.5;
  const hunStrip = buildRiverRibbonStrip(96, (t) => {
    const x = THREE.MathUtils.lerp(-halfSpan, halfSpan, t);
    const cz = sampleHunRiverCenterZ(x);
    const hw = sampleHunRiverHalfWidth(x) + 14.0;
    return { leftX: x, leftZ: cz + hw, rightX: x, rightZ: cz - hw };
  });

  const suziStartZ = WORLD.confluenceCenter.z - 16.0;
  const suziStrip = buildRiverRibbonStrip(64, (t) => {
    const z = THREE.MathUtils.lerp(suziStartZ, halfSpan, t);
    const cx = sampleSuziRiverCenterX(z);
    const hw = sampleSuziRiverHalfWidth(z) + 14.0;
    return { leftX: cx - hw, leftZ: z, rightX: cx + hw, rightZ: z };
  });

  const merged = mergeGeometries([hunStrip, suziStrip], false);
  hunStrip.dispose();
  suziStrip.dispose();
  if (!merged) {
    throw new Error('Failed to merge Hun-Suzi river ribbon geometry.');
  }
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function buildHunSuziRiverAndIceFloes(
  textures: AssetTextureSet,
  rng: () => number,
): {
  group: THREE.Group;
  flow: { value: number };
  waterMat: THREE.MeshStandardMaterial;
  waterBump: THREE.Texture;
  floeMesh: THREE.InstancedMesh;
  floes: IceFloeEntry[];
} {
  const group = new THREE.Group();
  group.name = 'hun_suzi_river_and_ice';

  const waterGeo = buildRiverRibbonGeometry();

  const waterBump = textures.terrainBump.clone();
  waterBump.wrapS = THREE.RepeatWrapping;
  waterBump.wrapT = THREE.RepeatWrapping;
  waterBump.repeat.set(48, 48);
  waterBump.needsUpdate = true;

  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x526f72,
    bumpMap: waterBump,
    bumpScale: 0.085,
    roughness: 0.24,
    metalness: 0.08,
    transparent: true,
    opacity: 0.86,
  });

  const flow = { value: 0 };
  waterMat.onBeforeCompile = shader => {
    shader.uniforms.uFlow = flow;
    shader.vertexShader = 'varying vec2 vRiverXZ;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vRiverXZ = position.xz;');
    shader.fragmentShader = 'varying vec2 vRiverXZ; uniform float uFlow;\n' + shader.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      vec2 current = vRiverXZ + 1.9 * vec2(sin(vRiverXZ.y*.18+uFlow*.31), cos(vRiverXZ.x*.24-uFlow*.19));
      float ripple = sin(dot(current, vec2(.42,1.37)) + uFlow * 1.6);
      float crossWave = cos(dot(current,vec2(1.12,-.66))-uFlow*.93);
      normal = normalize(normal + (viewMatrix * vec4(.065*ripple,0.,.05*crossWave,0.)).xyz);
      float fresnel = pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
      diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.35,.42,.43),.58*fresnel);
      diffuseColor.rgb += vec3(.036,.045,.047) * smoothstep(.62,1.,ripple*crossWave);`);
  };
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = WORLD.waterLevel;
  waterMesh.receiveShadow = true;
  waterMesh.userData.excludeFromAO = true;
  group.add(waterMesh);

  // 【审美复原变体·玩法改编】4 月开河后克制的岸边残冰/融水冰缘碎块（无 1619 实测冰情，仅作背阴水岸点缀，绝不铺成封冻冰面）
  const floeGeo = new THREE.DodecahedronGeometry(1.0, 0);
  floeGeo.scale(1.1, 0.14, 0.85);
  const floeMat = new THREE.MeshStandardMaterial({
    color: 0xcbd6de,
    map: textures.terrainDiffuse,
    roughness: 0.42,
    metalness: 0.06,
  });

  const floes: IceFloeEntry[] = [];
  for (let i = 0; i < 64; i++) {
    const isHun = i < 40;
    const bankSide = rng() > 0.5 ? 1 : -1;
    floes.push({
      branch: isHun ? 'main' : 'west',
      coord: isHun ? -468 + rng() * 930 : -36 + rng() * 500,
      lateralFrac: bankSide * (0.58 + rng() * 0.34),
      speed: 0.8 + rng() * 1.4,
      rotY: rng() * Math.PI * 2,
      rotSpeed: (rng() - 0.5) * 0.22,
      sx: 0.65 + rng() * 1.15,
      sz: 0.55 + rng() * 1.0,
    });
  }

  const floeMesh = new THREE.InstancedMesh(floeGeo, floeMat, floes.length);
  floeMesh.receiveShadow = true;
  group.add(floeMesh);

  return { group, flow, waterMat, waterBump, floeMesh, floes };
}

/** 4. 训练场专属围山林木与山石（仅用于 training 独立校场，第一关阶段 1 暂不铺成片草木） */
function buildForestAndRocks(textures: AssetTextureSet, rng: () => number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'forest_and_rocks';

  const barkMat = new THREE.MeshStandardMaterial({
    color: 0xa69888,
    map: textures.woodBark.map,
    roughness: 0.94,
  });
  const deciduousMat = new THREE.MeshStandardMaterial({
    color: 0xcab99c,
    map: textures.deciduousFoliage,
    alphaTest: 0.36,
    roughness: 0.92,
    side: THREE.DoubleSide,
  });
  const pineMat = new THREE.MeshStandardMaterial({
    color: 0x8ea68e,
    map: textures.pineFoliage,
    alphaTest: 0.36,
    roughness: 0.9,
    side: THREE.DoubleSide,
  });

  const trunkGeo = new THREE.CylinderGeometry(0.14, 0.31, 4.4, 7);
  trunkGeo.translate(0, 2.1, 0);
  const pineCardGeo = new THREE.PlaneGeometry(3.8, 3.8);
  const decCardGeo = new THREE.PlaneGeometry(3.5, 3.5);

  const inTraining = getActiveScenario() === 'training';
  const inParadeGround = (x: number, z: number) => inTraining &&
    Math.abs(x) <= TRAINING_WORLD.playableHalfX && Math.abs(z) <= TRAINING_WORLD.playableHalfZ;
  const treeTransforms: { x: number; y: number; z: number; s: number; rot: number; pine: boolean }[] = [];
  let tries = 0;
  while (treeTransforms.length < 180 && tries < 2400) {
    tries++;
    const x = (rng() - 0.5) * (TRAINING_TERRAIN_SIZE - 16);
    const z = (rng() - 0.5) * (TRAINING_TERRAIN_SIZE - 16);
    if (inParadeGround(x, z)) continue;
    if (sampleRiverSignedDist(x, z) < 7.5) continue;
    if (isOnVanguardApproach(x, z)) continue;
    if (!isInForestZone(x, z) && rng() > 0.1) continue;
    if (sampleTerrainSlope(x, z) > 0.52) continue;
    treeTransforms.push({
      x,
      y: sampleTerrainHeight(x, z),
      z,
      s: 0.9 + rng() * 0.65,
      rot: rng() * Math.PI * 2,
      pine: rng() < 0.48,
    });
  }

  const trunkInst = new THREE.InstancedMesh(trunkGeo, barkMat, treeTransforms.length);
  const pineCards: THREE.Matrix4[] = [];
  const decCards: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  for (let i = 0; i < treeTransforms.length; i++) {
    const tr = treeTransforms[i];
    dummy.position.set(tr.x, tr.y - 0.15, tr.z);
    dummy.rotation.set(0, tr.rot, 0);
    dummy.scale.setScalar(tr.s);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);

    if (tr.pine) {
      for (const tierY of [2.9, 4.4, 5.6]) {
        for (let k = 0; k < 2; k++) {
          dummy.position.set(tr.x, tr.y + tierY * tr.s, tr.z);
          dummy.rotation.set(0.18, tr.rot + k * Math.PI * 0.5, 0);
          dummy.scale.setScalar(tr.s * (1.28 - (tierY - 2.9) * 0.18));
          dummy.updateMatrix();
          pineCards.push(dummy.matrix.clone());
        }
      }
    } else {
      for (let k = 0; k < 2; k++) {
        dummy.position.set(tr.x, tr.y + 4.3 * tr.s, tr.z);
        dummy.rotation.set(0.1, tr.rot + k * Math.PI * 0.5, 0);
        dummy.scale.setScalar(tr.s * 1.15);
        dummy.updateMatrix();
        decCards.push(dummy.matrix.clone());
      }
    }
  }
  trunkInst.castShadow = true;
  trunkInst.receiveShadow = true;
  trunkInst.instanceMatrix.needsUpdate = true;
  group.add(trunkInst);

  if (pineCards.length > 0) {
    const pInst = new THREE.InstancedMesh(pineCardGeo, pineMat, pineCards.length);
    for (let i = 0; i < pineCards.length; i++) pInst.setMatrixAt(i, pineCards[i]);
    pInst.castShadow = true;
    pInst.userData.excludeFromAO = true;
    pInst.instanceMatrix.needsUpdate = true;
    group.add(pInst);
  }
  if (decCards.length > 0) {
    const dInst = new THREE.InstancedMesh(decCardGeo, deciduousMat, decCards.length);
    for (let i = 0; i < decCards.length; i++) dInst.setMatrixAt(i, decCards[i]);
    dInst.castShadow = true;
    dInst.userData.excludeFromAO = true;
    dInst.instanceMatrix.needsUpdate = true;
    group.add(dInst);
  }

  // 140 块山岩巨石（InstancedMesh）
  const rockGeo = new THREE.IcosahedronGeometry(1.0, 1);
  const posAttr = rockGeo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < posAttr.count; i++) {
    v.fromBufferAttribute(posAttr, i);
    v.multiplyScalar(1 + Math.sin(v.x * 3.1) * Math.cos(v.y * 2.7) * 0.22);
    v.y *= 0.66;
    posAttr.setXYZ(i, v.x, v.y, v.z);
  }
  rockGeo.computeVertexNormals();

  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x76726a,
    map: textures.terrainDiffuse,
    roughness: 0.92,
    flatShading: true,
  });

  const rockMatrices: THREE.Matrix4[] = [];
  for (let i = 0; i < 140; i++) {
    const x = (rng() - 0.5) * (TRAINING_TERRAIN_SIZE - 14);
    const z = (rng() - 0.5) * (TRAINING_TERRAIN_SIZE - 14);
    if (inParadeGround(x, z)) continue;
    if (!inTraining && isOnVanguardApproach(x, z)) continue;
    if (
      !inTraining &&
      Math.hypot(x - WORLD.vanguardCenter.x, z - WORLD.vanguardCenter.z) < 56
    ) {
      continue;
    }
    if (isInCampZone(x, z) && rng() > 0.15) continue;
    if (sampleTerrainSignedDistCheck(x, z) < 1.5 && !isInRiverFord(x, z)) continue;
    const slope = sampleTerrainSlope(x, z);
    if (slope < 0.16 && !isInRiverFord(x, z) && rng() > 0.3) continue;
    const y = sampleTerrainHeight(x, z);
    dummy.position.set(x, y - 0.2, z);
    dummy.rotation.set((rng() - 0.5) * 0.4, rng() * Math.PI * 2, (rng() - 0.5) * 0.4);
    dummy.scale.set(0.7 + rng() * 1.9, 0.5 + rng() * 1.4, 0.7 + rng() * 1.8);
    dummy.updateMatrix();
    rockMatrices.push(dummy.matrix.clone());
  }

  if (rockMatrices.length > 0) {
    const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockMatrices.length);
    rockInst.receiveShadow = true;
    rockInst.castShadow = true;
    for (let i = 0; i < rockMatrices.length; i++) rockInst.setMatrixAt(i, rockMatrices[i]);
    rockInst.instanceMatrix.needsUpdate = true;
    group.add(rockInst);
  }

  return group;
}

function sampleTerrainSignedDistCheck(x: number, z: number): number {
  return sampleRiverSignedDist(x, z);
}

/** 5. 三层远景辽东崇山与雪峰轮廓环（消除天际线断裂与悬空带） */
function buildMountainLayerMesh(opts: {
  name: string;
  radialSegs: number;
  ringSegs: number;
  minRadiusFn: (ang: number) => number;
  maxRadiusFn: (ang: number) => number;
  heightFn: (ang: number, rt: number) => number;
  skirtY: number;
  colBase: THREE.Color;
  colPeak: THREE.Color;
  colMist: THREE.Color;
  snowStart: number;
  snowSpan: number;
  excludeFromAO?: boolean;
}): THREE.Mesh {
  const {
    name,
    radialSegs,
    ringSegs,
    minRadiusFn,
    maxRadiusFn,
    heightFn,
    skirtY,
    colBase,
    colPeak,
    colMist,
    snowStart,
    snowSpan,
    excludeFromAO = false,
  } = opts;

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const tmp = new THREE.Color();

  for (let rIdx = 0; rIdx <= ringSegs; rIdx++) {
    const rt = rIdx / ringSegs;
    const ridgeEnv = Math.sin(rt * Math.PI);

    for (let aIdx = 0; aIdx <= radialSegs; aIdx++) {
      const ang = (aIdx / radialSegs) * Math.PI * 2;
      const r0 = minRadiusFn(ang);
      const r1 = maxRadiusFn(ang);
      const radius = THREE.MathUtils.lerp(r0, r1, rt);
      const x = Math.cos(ang) * radius;
      const z = Math.sin(ang) * radius;

      let y: number;
      if (rIdx === 0 || rIdx === ringSegs) {
        y = skirtY;
      } else {
        const rawH = heightFn(ang, rt);
        y = THREE.MathUtils.lerp(skirtY * 0.45, rawH, Math.pow(ridgeEnv, 0.92));
      }

      positions.push(x, y, z);

      const snowMix = clamp01((y - snowStart) / snowSpan) * 0.8;
      const mistMix = clamp01((rt - 0.55) / 0.45) * 0.48;
      tmp.copy(colBase).lerp(colPeak, snowMix).lerp(colMist, mistMix);
      colors.push(tmp.r, tmp.g, tmp.b);
    }
  }

  const stride = radialSegs + 1;
  for (let r = 0; r < ringSegs; r++) {
    for (let a = 0; a < radialSegs; a++) {
      const i0 = r * stride + a;
      const i1 = i0 + 1;
      const i2 = (r + 1) * stride + a;
      const i3 = i2 + 1;
      indices.push(i0, i2, i1, i1, i2, i3);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.0,
    }),
  );
  mesh.name = name;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  if (excludeFromAO) {
    mesh.userData.excludeFromAO = true;
  }
  return mesh;
}

function buildDistantMountainRing(terrainHalf = TRAINING_TERRAIN_HALF): THREE.Group {
  const group = new THREE.Group();
  group.name = 'distant_liaodong_snow_mountains';

  const scale = terrainHalf / TRAINING_TERRAIN_HALF;
  const terrainEdgeR = (ang: number, margin: number) =>
    margin / Math.max(Math.abs(Math.cos(ang)), Math.abs(Math.sin(ang)), 1e-4);

  // 第 1 层：近郊丘陵山麓（贴合地形裙边外缘，杜绝缝隙与漂浮）
  group.add(
    buildMountainLayerMesh({
      name: 'mountain_layer_1_foothills',
      radialSegs: 120,
      ringSegs: 10,
      minRadiusFn: (ang) => terrainEdgeR(ang, terrainHalf + (scale > 1.5 ? 24 : 6)),
      maxRadiusFn: (ang) => terrainEdgeR(ang, terrainHalf + 92 * Math.min(2.0, scale)),
      heightFn: (ang, rt) => {
        const ridge =
          Math.sin(ang * 6 + 0.5) * 9 +
          Math.cos(ang * 11 - 0.9) * 5.5 +
          Math.sin(ang * 19 + rt * 3.8) * 3.2;
        return (26 + ridge) * (scale > 1.5 ? 2.1 : 1.0);
      },
      skirtY: -24,
      colBase: new THREE.Color('#6b6358'),
      colPeak: new THREE.Color('#9ca3a9'),
      colMist: new THREE.Color('#8e9ba6'),
      snowStart: 42 * (scale > 1.5 ? 1.9 : 1.0),
      snowSpan: 28 * (scale > 1.5 ? 1.8 : 1.0),
    }),
  );

  // 第 2 层：中景辽东崇山
  group.add(
    buildMountainLayerMesh({
      name: 'mountain_layer_2_ridges',
      radialSegs: 128,
      ringSegs: 10,
      minRadiusFn: () => (scale > 1.5 ? 690 : 260),
      maxRadiusFn: () => (scale > 1.5 ? 960 : 398),
      heightFn: (ang, rt) => {
        const ridge =
          Math.sin(ang * 5 - 1.3) * 18 +
          Math.cos(ang * 8 + 0.7) * 12 +
          Math.sin(ang * 17 - rt * 4.0) * 5.5;
        return (56 + ridge) * (scale > 1.5 ? 2.1 : 1.0);
      },
      skirtY: -28,
      colBase: new THREE.Color('#5c6670'),
      colPeak: new THREE.Color('#b6c3ce'),
      colMist: new THREE.Color('#8d9ca9'),
      snowStart: 56 * (scale > 1.5 ? 1.8 : 1.0),
      snowSpan: 36 * (scale > 1.5 ? 1.8 : 1.0),
    }),
  );

  // 第 3 层：远景天际雪峰剪影（位于天空球内，溶入空气透视雾色）
  group.add(
    buildMountainLayerMesh({
      name: 'mountain_layer_3_horizon',
      radialSegs: 128,
      ringSegs: 8,
      minRadiusFn: () => (scale > 1.5 ? 890 : 365),
      maxRadiusFn: () => (scale > 1.5 ? 1210 : 505),
      heightFn: (ang, rt) => {
        const ridge =
          Math.sin(ang * 4 + 2.1) * 26 +
          Math.cos(ang * 7 - 1.5) * 16 +
          Math.sin(ang * 13 + rt * 2.5) * 7.5;
        return (84 + ridge) * (scale > 1.5 ? 2.0 : 1.0);
      },
      skirtY: -34,
      colBase: new THREE.Color('#738290'),
      colPeak: new THREE.Color('#b6c5d2'),
      colMist: new THREE.Color('#9cabba'),
      snowStart: 50 * (scale > 1.5 ? 1.8 : 1.0),
      snowSpan: 44 * (scale > 1.5 ? 1.8 : 1.0),
      excludeFromAO: true,
    }),
  );

  return group;
}

/**
 * 5b. 1619 年 4 月辽东早春野外地物与军事工地铺装（全部使用 InstancedMesh / 合并网格，严格 <= 11 draw calls）
 */
function createGneissOutcropGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 1);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const strata = Math.sin(v.y * 5.6 + v.x * 1.4) * 0.16;
    const shear = v.y * 0.28;
    v.x = v.x * (1.15 + strata) + shear;
    v.z = v.z * (0.95 - strata * 0.6);
    v.y *= 0.85;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createTalusRockGeometry(): THREE.BufferGeometry {
  const geo = new THREE.DodecahedronGeometry(0.68, 0);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    v.multiplyScalar(1 + Math.sin(v.x * 4.2) * Math.cos(v.z * 3.8) * 0.24);
    v.y *= 0.62;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createRiverCobbleGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(0.55, 1);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    v.x *= 1.18;
    v.y *= 0.42;
    v.z *= 0.94;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createLiaodongOakTrunkGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const mainTrunk = new THREE.CylinderGeometry(0.11, 0.27, 3.6, 6);
  mainTrunk.translate(0, 1.75, 0);
  parts.push(mainTrunk);

  const limbAngles = [0.2, 2.25, 4.35];
  for (let i = 0; i < limbAngles.length; i++) {
    const a = limbAngles[i];
    const limb = new THREE.CylinderGeometry(0.045, 0.1, 2.15, 5);
    limb.translate(0, 1.05, 0);
    limb.rotateZ(0.56);
    limb.rotateY(a);
    limb.translate(0, 2.35 + i * 0.18, 0);
    parts.push(limb);
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Failed to merge Liaodong oak trunk geometry.');
  return merged;
}

function createCrossedOakCrownGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 2; k++) {
    const p = new THREE.PlaneGeometry(3.8, 3.4);
    p.rotateX(0.12);
    p.rotateY(k * Math.PI * 0.5 + 0.3);
    p.translate(0, 3.85, 0);
    parts.push(p);
  }
  const top = new THREE.PlaneGeometry(3.2, 3.2);
  top.rotateX(-Math.PI * 0.36);
  top.translate(0, 4.55, 0);
  parts.push(top);

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Failed to merge Liaodong oak crown geometry.');
  return merged;
}

function createCrossedPineBoughGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const tiers = [
    { y: 2.8, s: 1.25 },
    { y: 4.15, s: 1.02 },
    { y: 5.3, s: 0.78 },
  ];
  for (const tier of tiers) {
    for (let k = 0; k < 2; k++) {
      const p = new THREE.PlaneGeometry(3.7 * tier.s, 3.4 * tier.s);
      p.rotateX(0.18);
      p.rotateY(k * Math.PI * 0.5 + tier.y * 0.4);
      p.translate(0, tier.y, 0);
      parts.push(p);
    }
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Failed to merge pine bough geometry.');
  return merged;
}

function createDryGrassTuftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 3; k++) {
    const p = new THREE.PlaneGeometry(1.18, 0.72);
    p.translate(0, 0.34, 0);
    p.rotateX(0.14);
    p.rotateY((k * Math.PI) / 3);
    parts.push(p);
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Failed to merge dry grass tuft geometry.');
  return merged;
}

function buildPolylineWaterStrip(
  pts: readonly { x: number; z: number }[],
  halfWidth: number,
  subdivPerSeg: number,
  yOffset: number,
): THREE.BufferGeometry {
  const samples: { x: number; z: number }[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    for (let s = 0; s < subdivPerSeg; s++) {
      const t = s / subdivPerSeg;
      samples.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
  }
  samples.push(pts[pts.length - 1]);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < samples.length; i++) {
    const cur = samples[i];
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(samples.length - 1, i + 1)];
    const tx = next.x - prev.x;
    const tz = next.z - prev.z;
    const len = Math.hypot(tx, tz) || 1;
    const nx = -tz / len;
    const nz = tx / len;

    const lx = cur.x + nx * halfWidth;
    const lz = cur.z + nz * halfWidth;
    const rx = cur.x - nx * halfWidth;
    const rz = cur.z - nz * halfWidth;
    const cy = sampleTerrainHeight(cur.x, cur.z) + yOffset;

    positions.push(lx, cy, lz, rx, cy, rz);
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(0, i * 0.25, 1, i * 0.25);
  }

  for (let i = 0; i < samples.length - 1; i++) {
    const b = i * 2;
    indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function isInCampaignPointClearing(x: number, z: number): boolean {
  return LEVEL1_CAPTURE_POINTS.some(point => Math.hypot(x - point.x, z - point.z) < point.radius + 2);
}

function buildSarhuStage2Scenery(
  textures: AssetTextureSet,
  rng: () => number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'sarhu_stage2_early_spring_scenery';

  const dummy = new THREE.Object3D();
  const colTmp = new THREE.Color();

  // 1. 太古宙片麻岩崖壁露头 (DC 1)
  const outcropMatrices: THREE.Matrix4[] = [];
  const outcropColors: THREE.Color[] = [];
  for (let i = 0; i < 2600 && outcropMatrices.length < 240; i++) {
    const nearJilinOrTiebei = i < 1500;
    const x = nearJilinOrTiebei
      ? -130 + rng() * 580
      : (rng() - 0.5) * (WORLD.size - 24);
    const z = nearJilinOrTiebei
      ? -200 + rng() * 165
      : (rng() - 0.5) * (WORLD.size - 24);
    const riverDist = sampleRiverSignedDist(x, z);
    if (riverDist < 2.0) continue;
    const slope = sampleTerrainSlope(x, z);
    const onJilin = isOnJilinCliff(x, z);
    const onTiebei = sarhuTiebeiRidgeDist(x, z) < 34;
    if (!onJilin && !onTiebei && slope < 0.44) continue;
    if (slope < 0.34 && !onJilin) continue;
    if (isInCampaignPointClearing(x, z)) continue;

    const y = sampleTerrainHeight(x, z);
    const sc = onJilin ? 1.8 + rng() * 2.8 : 1.3 + rng() * 2.6;
    dummy.position.set(x, y - Math.max(0.5, sc * 0.55), z);
    dummy.rotation.set((rng() - 0.5) * 0.45, rng() * Math.PI * 2, (rng() - 0.5) * 0.45);
    dummy.scale.set(sc * (0.9 + rng() * 0.5), sc * (0.7 + rng() * 0.7), sc * (0.85 + rng() * 0.45));
    dummy.updateMatrix();
    outcropMatrices.push(dummy.matrix.clone());
    const tone = 0.72 + rng() * 0.32;
    colTmp.setRGB(tone * 1.03, tone * 0.99, tone * 0.95);
    outcropColors.push(colTmp.clone());
  }
  // Broken east-slope ridge. Slabs share a bedding direction but step down in
  // irregular clusters outside the rally clearing. Reuse the outcrop batch.
  const ridgeRng = makeRng(51019);
  for (const [cx, cz, size] of [[18, 53, 4.1], [28, 57, 6.4], [43, 65, 5.2], [57, 70, 3.5]]) {
    for (let i = 0; i < 5; i++) {
      const x = cx + (ridgeRng() - 0.5) * 8;
      const z = cz + (ridgeRng() - 0.5) * 6;
      if (isInCampaignPointClearing(x, z) || sampleRiverSignedDist(x, z) < 3) continue;
      const scale = size * (0.62 + ridgeRng() * 0.56);
      dummy.position.set(x, sampleTerrainHeight(x, z) - scale * 0.18, z);
      dummy.rotation.set(0.16, -0.42 + ridgeRng() * 0.16, 0.27);
      dummy.scale.set(scale * 1.36, scale * 0.86, scale * 0.55);
      dummy.updateMatrix();
      outcropMatrices.push(dummy.matrix.clone());
      const tone = 0.78 + ridgeRng() * 0.2;
      outcropColors.push(new THREE.Color(tone, tone * 0.97, tone * 0.94));
    }
  }
  if (outcropMatrices.length > 0) {
    const outGeo = createGneissOutcropGeometry();
    const outMat = new THREE.MeshStandardMaterial({
      color: 0x8d867c,
      map: textures.gneissRock.map,
      bumpMap: textures.gneissRock.bumpMap,
      bumpScale: 0.35,
      roughnessMap: textures.gneissRock.roughnessMap,
      roughness: 0.92,
      flatShading: true,
    });
    const outInst = new THREE.InstancedMesh(outGeo, outMat, outcropMatrices.length);
    outInst.name = 'campaign_gneiss_ridges';
    outInst.castShadow = true;
    outInst.receiveShadow = true;
    for (let i = 0; i < outcropMatrices.length; i++) {
      outInst.setMatrixAt(i, outcropMatrices[i]);
      outInst.setColorAt(i, outcropColors[i]);
    }
    outInst.instanceMatrix.needsUpdate = true;
    if (outInst.instanceColor) outInst.instanceColor.needsUpdate = true;
    group.add(outInst);
  }

  // 2. 崖脚崩积碎石与倒石堆 (DC 2)
  const talusMatrices: THREE.Matrix4[] = [];
  const talusColors: THREE.Color[] = [];
  for (let i = 0; i < 3600 && talusMatrices.length < 360; i++) {
    const x = (rng() - 0.5) * (WORLD.size - 32);
    const z = (rng() - 0.5) * (WORLD.size - 32);
    if (sampleRiverSignedDist(x, z) < 3.5) continue;
    if (isOnVanguardApproach(x, z) || isInCampaignPointClearing(x, z)) continue;
    const slope = sampleTerrainSlope(x, z);
    const nearSlope = slope >= 0.28 && slope <= 0.65;
    const nearMidFlank = Math.hypot(x - WORLD.southFlankMidSlopeCenter.x, z - WORLD.southFlankMidSlopeCenter.z) < 48;
    const nearTiebeiFoot = sarhuTiebeiRidgeDist(x, z) >= 24 && sarhuTiebeiRidgeDist(x, z) <= 68;
    if (!nearSlope && !nearMidFlank && !nearTiebeiFoot) continue;
    if (slope < 0.22 && rng() > 0.25) continue;

    const y = sampleTerrainHeight(x, z);
    dummy.position.set(x, y - 0.16, z);
    dummy.rotation.set((rng() - 0.5) * 0.5, rng() * Math.PI * 2, (rng() - 0.5) * 0.5);
    const s = 0.55 + rng() * 1.45;
    dummy.scale.set(s * (0.9 + rng() * 0.4), s * (0.65 + rng() * 0.4), s * (0.85 + rng() * 0.4));
    dummy.updateMatrix();
    talusMatrices.push(dummy.matrix.clone());
    const t = 0.72 + rng() * 0.34;
    colTmp.setRGB(t * 1.02, t * 0.98, t * 0.94);
    talusColors.push(colTmp.clone());
  }
  if (talusMatrices.length > 0) {
    const talusGeo = createTalusRockGeometry();
    const talusMat = new THREE.MeshStandardMaterial({
      color: 0x8a847a,
      map: textures.gneissRock.map,
      roughness: 0.94,
      flatShading: true,
    });
    const talusInst = new THREE.InstancedMesh(talusGeo, talusMat, talusMatrices.length);
    talusInst.receiveShadow = true;
    talusInst.castShadow = true;
    for (let i = 0; i < talusMatrices.length; i++) {
      talusInst.setMatrixAt(i, talusMatrices[i]);
      talusInst.setColorAt(i, talusColors[i]);
    }
    talusInst.instanceMatrix.needsUpdate = true;
    if (talusInst.instanceColor) talusInst.instanceColor.needsUpdate = true;
    group.add(talusInst);
  }

  // 3. 宽谷河床鹅卵石、沙洲砾石与三处浅滩涉渡石坪 (DC 3)
  const cobbleMatrices: THREE.Matrix4[] = [];
  const cobbleColors: THREE.Color[] = [];
  const fords = [
    getConfluenceFordCenter(),
    getSouthSuziFordCenter(),
    getHunNorthFordCenter(),
  ];
  // 浅滩涉渡踩石与心滩卵石
  for (const fc of fords) {
    for (let k = 0; k < 75; k++) {
      const ang = rng() * Math.PI * 2;
      const rad = Math.sqrt(rng()) * 27;
      const x = fc.x + Math.cos(ang) * rad;
      const z = fc.z + Math.sin(ang) * rad;
      const y = sampleTerrainHeight(x, z);
      dummy.position.set(x, Math.max(WORLD.waterLevel - 0.18, y) + 0.04, z);
      dummy.rotation.set((rng() - 0.5) * 0.16, rng() * Math.PI * 2, (rng() - 0.5) * 0.16);
      const s = 0.48 + rng() * 0.95;
      dummy.scale.set(s, s * (0.75 + rng() * 0.35), s * (0.85 + rng() * 0.35));
      dummy.updateMatrix();
      cobbleMatrices.push(dummy.matrix.clone());
      const sh = 0.78 + rng() * 0.28;
      colTmp.setRGB(sh * 1.02, sh * 0.98, sh * 0.9);
      cobbleColors.push(colTmp.clone());
    }
  }
  // 河岸卵石边滩 + 百花河/中段溪谷卵石床
  for (let i = 0; i < 3600 && cobbleMatrices.length < 660; i++) {
    const x = (rng() - 0.5) * (WORLD.size - 40);
    const z = (rng() - 0.5) * (WORLD.size - 40);
    const rDist = sampleRiverSignedDist(x, z);
    const bDist = sarhuBaihuaCreekDist(x, z);
    const cDist = distToPath(x, z, WORLD.midValleyCreek);
    const onRiverBar = rDist >= -0.8 && rDist <= 10.5;
    const onCreek = (bDist < 4.8 || cDist < 4.5) && rDist > 3.5;
    if (!onRiverBar && !onCreek) continue;

    const y = sampleTerrainHeight(x, z);
    dummy.position.set(x, y + 0.02, z);
    dummy.rotation.set((rng() - 0.5) * 0.2, rng() * Math.PI * 2, (rng() - 0.5) * 0.2);
    const s = 0.42 + rng() * 0.92;
    dummy.scale.set(s, s * 0.85, s);
    dummy.updateMatrix();
    cobbleMatrices.push(dummy.matrix.clone());
    const sh = onRiverBar && rDist < 2.0 ? 0.56 + rng() * 0.18 : 0.74 + rng() * 0.28;
    colTmp.setRGB(sh * 1.02, sh * 0.99, sh * 0.94);
    cobbleColors.push(colTmp.clone());
  }
  // Low, asymmetric gravel tongues flank the confluence crossing. The central
  // gap follows the player's route and the low stones have no collision model.
  const fordRng = makeRng(51408);
  const ford = getConfluenceFordCenter();
  for (const [dx, dz, size] of [[-9, -13, 4.3], [-4, -15, 3.1], [7, 15, 5.4]]) {
    for (let i = 0; i < 7; i++) {
      const x = ford.x + dx + (fordRng() - 0.5) * 11;
      const z = ford.z + dz + (fordRng() - 0.5) * 4;
      const s = size * (0.6 + fordRng() * 0.65);
      dummy.position.set(x, Math.max(WORLD.waterLevel - 0.09, sampleTerrainHeight(x, z)), z);
      dummy.rotation.set(0.06, -0.35 + fordRng() * 0.4, 0.06);
      dummy.scale.set(s * 1.4, s * 0.7, s);
      dummy.updateMatrix();
      cobbleMatrices.push(dummy.matrix.clone());
      const tone = 0.8 + fordRng() * 0.18;
      cobbleColors.push(new THREE.Color(tone, tone * 0.95, tone * 0.9));
    }
  }
  if (cobbleMatrices.length > 0) {
    const cobGeo = createRiverCobbleGeometry();
    const cobMat = new THREE.MeshStandardMaterial({
      color: 0x999183,
      map: textures.riverCobble.map,
      bumpMap: textures.riverCobble.bumpMap,
      bumpScale: 0.22,
      roughness: 0.84,
    });
    const cobInst = new THREE.InstancedMesh(cobGeo, cobMat, cobbleMatrices.length);
    cobInst.name = 'ford_gravel_bars';
    cobInst.receiveShadow = true;
    for (let i = 0; i < cobbleMatrices.length; i++) {
      cobInst.setMatrixAt(i, cobbleMatrices[i]);
      cobInst.setColorAt(i, cobbleColors[i]);
    }
    cobInst.instanceMatrix.needsUpdate = true;
    if (cobInst.instanceColor) cobInst.instanceColor.needsUpdate = true;
    group.add(cobInst);
  }

  // A short timber landing on the west bank, clear of the playable ford.
  const landingZ = ford.z + 16;
  const shoreX = ford.x - 16;
  const deckY = sampleTerrainHeight(shoreX, landingZ) + 0.16;
  const timbers = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0x826744, roughness: 0.93 }), 38);
  timbers.name = 'west_bank_ford_landing';
  let pieces = 0;
  function timber(x: number, y: number, z: number, width: number, height: number, depth: number) {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(width, height, depth);
    dummy.updateMatrix();
    timbers.setMatrixAt(pieces++, dummy.matrix);
  }
  for (let i = 0; i < 24; i++) timber(shoreX + i * 0.64, deckY, landingZ, 0.60, 0.20, 3.4 + 0.13 * Math.sin(i));
  for (const offset of [-1.24, 1.24]) {
    timber(shoreX + 7.35, deckY - 0.24, landingZ + offset, 15.4, 0.32, 0.26);
    for (const rise of [.70,1.25]) timber(shoreX + 7.35, deckY + rise, landingZ + offset, 14.7, .13, .15);
    for (const dx of [1.0, 5.3, 10, 14.4]) {
      const bottom = sampleTerrainHeight(shoreX + dx, landingZ + offset) - 0.3;
      const top = deckY + 1.35;
      timber(shoreX + dx, (top + bottom) / 2, landingZ + offset, 0.30, top - bottom, 0.30);
    }
  }
  timbers.receiveShadow = true;
  group.add(timbers);

  // 4. 辽东早春枯枝辽东栎/蒙古栎（DC 4 树干 + DC 5 枯枝微芽冠）& 5. 散生红松/油松（DC 6 树干 + DC 7 常绿针叶冠）
  const oakMatrices: THREE.Matrix4[] = [];
  const pineMatrices: THREE.Matrix4[] = [];
  for (let tries = 0; tries < 5600 && (oakMatrices.length < 400 || pineMatrices.length < 190); tries++) {
    const x = (rng() - 0.5) * (WORLD.size - 32);
    const z = (rng() - 0.5) * (WORLD.size - 32);
    if (sampleRiverSignedDist(x, z) < 13.0) continue;
    if (sarhuBaihuaCreekDist(x, z) < 5.0) continue;
    if (isOnVanguardApproach(x, z)) continue;
    if (isInCampaignPointClearing(x, z)) continue;
    if (
      distToPath(x, z, WORLD.fushunNorthRoad) < 15 ||
      distToPath(x, z, WORLD.fushunSouthRoad) < 15 ||
      distToPath(x, z, WORLD.withdrawalWaypoints) < 15
    ) {
      continue;
    }
    if (Math.hypot(x - WORLD.vanguardCenter.x, z - WORLD.vanguardCenter.z) < 78) continue;

    const slope = sampleTerrainSlope(x, z);
    if (slope > 0.54) continue;
    const inForest = isInForestZone(x, z);
    const nearTiebei = sarhuTiebeiRidgeDist(x, z) < 64 && !isOnJilinCliff(x, z);
    const nearSarhuOuter =
      Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z) > WORLD.campRadius + 16 &&
      Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z) < 135;

    if (!inForest && !nearTiebei && !nearSarhuOuter && rng() > 0.14) continue;

    const y = sampleTerrainHeight(x, z);
    const isPine = (y > 12.5 || slope > 0.24) ? rng() < 0.52 : rng() < 0.24;

    if (isPine && pineMatrices.length < 190) {
      dummy.position.set(x, y - 0.18, z);
      dummy.rotation.set((rng() - 0.5) * 0.08, rng() * Math.PI * 2, (rng() - 0.5) * 0.08);
      dummy.scale.setScalar(0.88 + rng() * 0.72);
      dummy.updateMatrix();
      pineMatrices.push(dummy.matrix.clone());
    } else if (!isPine && oakMatrices.length < 400) {
      dummy.position.set(x, y - 0.18, z);
      dummy.rotation.set((rng() - 0.5) * 0.12, rng() * Math.PI * 2, (rng() - 0.5) * 0.12);
      dummy.scale.setScalar(0.85 + rng() * 0.75);
      dummy.updateMatrix();
      oakMatrices.push(dummy.matrix.clone());
    }
  }

  const barkMat = new THREE.MeshStandardMaterial({
    color: 0x9b8e7e,
    map: textures.woodBark.map,
    roughness: 0.94,
  });

  if (oakMatrices.length > 0) {
    const oakTrunkGeo = createLiaodongOakTrunkGeometry();
    const oakTrunkInst = new THREE.InstancedMesh(oakTrunkGeo, barkMat, oakMatrices.length);
    oakTrunkInst.castShadow = true;
    oakTrunkInst.receiveShadow = true;

    const oakCrownGeo = createCrossedOakCrownGeometry();
    const oakCrownMat = new THREE.MeshStandardMaterial({
      color: 0xbda88b,
      map: textures.earlySpringOakTwigs,
      alphaTest: 0.34,
      roughness: 0.94,
      side: THREE.DoubleSide,
    });
    const oakCrownInst = new THREE.InstancedMesh(oakCrownGeo, oakCrownMat, oakMatrices.length);
    oakCrownInst.castShadow = true;
    oakCrownInst.userData.excludeFromAO = true;

    for (let i = 0; i < oakMatrices.length; i++) {
      oakTrunkInst.setMatrixAt(i, oakMatrices[i]);
      oakCrownInst.setMatrixAt(i, oakMatrices[i]);
    }
    oakTrunkInst.instanceMatrix.needsUpdate = true;
    oakCrownInst.instanceMatrix.needsUpdate = true;
    group.add(oakTrunkInst, oakCrownInst);
  }

  if (pineMatrices.length > 0) {
    const pineTrunkGeo = new THREE.CylinderGeometry(0.12, 0.28, 4.6, 6);
    pineTrunkGeo.translate(0, 2.2, 0);
    const pineTrunkInst = new THREE.InstancedMesh(pineTrunkGeo, barkMat, pineMatrices.length);
    pineTrunkInst.castShadow = true;
    pineTrunkInst.receiveShadow = true;

    const pineBoughGeo = createCrossedPineBoughGeometry();
    const pineBoughMat = new THREE.MeshStandardMaterial({
      color: 0x7e967e,
      map: textures.pineFoliage,
      alphaTest: 0.36,
      roughness: 0.9,
      side: THREE.DoubleSide,
    });
    const pineBoughInst = new THREE.InstancedMesh(pineBoughGeo, pineBoughMat, pineMatrices.length);
    pineBoughInst.castShadow = true;
    pineBoughInst.userData.excludeFromAO = true;

    for (let i = 0; i < pineMatrices.length; i++) {
      pineTrunkInst.setMatrixAt(i, pineMatrices[i]);
      pineBoughInst.setMatrixAt(i, pineMatrices[i]);
    }
    pineTrunkInst.instanceMatrix.needsUpdate = true;
    pineBoughInst.instanceMatrix.needsUpdate = true;
    group.add(pineTrunkInst, pineBoughInst);
  }

  // 6. 枯黄越冬杂草丛 (DC 8，Shader 距离衰减：>230m 高空自动缩零零过绘制)
  const grassMatrices: THREE.Matrix4[] = [];
  const grassColors: THREE.Color[] = [];
  for (let tries = 0; tries < 6200 && grassMatrices.length < 1850; tries++) {
    const x = (rng() - 0.5) * (WORLD.size - 48);
    const z = (rng() - 0.5) * (WORLD.size - 48);
    const rDist = sampleRiverSignedDist(x, z);
    if (rDist < 7.0) continue;
    const slope = sampleTerrainSlope(x, z);
    if (slope >= CLIFF_ROCK_SLOPE) continue;
    if (isOnJilinCliff(x, z)) continue;
    if (isInCampaignPointClearing(x, z) && rng() > 0.12) continue;
    if (
      distToPath(x, z, WORLD.fushunNorthRoad) < 6.5 ||
      distToPath(x, z, WORLD.fushunSouthRoad) < 6.5
    ) {
      continue;
    }
    const y = sampleTerrainHeight(x, z);
    dummy.position.set(x, y - 0.05, z);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    const sx = 0.75 + rng() * 0.85;
    const sy = 0.68 + rng() * 0.85;
    dummy.scale.set(sx, sy, sx);
    dummy.updateMatrix();
    grassMatrices.push(dummy.matrix.clone());
    const tone = 0.8 + rng() * 0.3;
    colTmp.setRGB(tone * 1.04, tone * 0.97, tone * 0.82);
    grassColors.push(colTmp.clone());
  }
  if (grassMatrices.length > 0) {
    const grassGeo = createDryGrassTuftGeometry();
    const grassMat = new THREE.MeshStandardMaterial({
      color: 0xc2aa74,
      map: textures.dryGrassTuft,
      alphaTest: 0.32,
      roughness: 0.96,
      side: THREE.DoubleSide,
    });
    grassMat.customProgramCacheKey = () => 'sarhu_dry_grass_dist_fade_v1';
    grassMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec4 gWorldCenter = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
float gCamDist = length(cameraPosition - gWorldCenter.xyz);
float gFade = 1.0 - smoothstep(145.0, 232.0, gCamDist);
transformed *= gFade;`,
      );
    };
    const grassInst = new THREE.InstancedMesh(grassGeo, grassMat, grassMatrices.length);
    grassInst.receiveShadow = true;
    grassInst.userData.excludeFromAO = true;
    for (let i = 0; i < grassMatrices.length; i++) {
      grassInst.setMatrixAt(i, grassMatrices[i]);
      grassInst.setColorAt(i, grassColors[i]);
    }
    grassInst.instanceMatrix.needsUpdate = true;
    if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
    group.add(grassInst);
  }

  // 9. 百花河（萨尔浒河）与中段融雪浅溪细流带 (DC 11，【审美复原变体·玩法改编】)
  const baihuaStrip = buildPolylineWaterStrip(WORLD.baihuaCreek, 1.45, 8, 0.08);
  const midCreekStrip = buildPolylineWaterStrip(WORLD.midValleyCreek, 0.95, 6, 0.07);
  const creekMerged = mergeGeometries([baihuaStrip, midCreekStrip], false);
  baihuaStrip.dispose();
  midCreekStrip.dispose();
  if (creekMerged) {
    const creekMat = new THREE.MeshStandardMaterial({
      color: 0x4b5c61,
      roughness: 0.38,
      metalness: 0.08,
      transparent: true,
      opacity: 0.72,
    });
    const creekMesh = new THREE.Mesh(creekMerged, creekMat);
    creekMesh.name = 'sarhu_early_spring_creeks';
    creekMesh.receiveShadow = true;
    creekMesh.userData.excludeFromAO = true;
    group.add(creekMesh);
  }

  return group;
}

function disposeGroupResources(scene: THREE.Scene, root: THREE.Group): void {
  scene.remove(root);
  const disposedMats = new Set<THREE.Material>();
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Sprite) {
      if ('geometry' in obj && obj.geometry) {
        obj.geometry.dispose();
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m || disposedMats.has(m)) continue;
        disposedMats.add(m);
        if (m instanceof THREE.MeshStandardMaterial) {
          if (
            obj.name.startsWith('battlefield_terrain') ||
            obj.name === 'training_terrain'
          ) {
            m.map?.dispose();
            m.bumpMap?.dispose();
            m.roughnessMap?.dispose();
          }
        } else if (m instanceof THREE.SpriteMaterial && obj.parent?.name.startsWith('whitebox_landmark_')) {
          m.map?.dispose();
        }
        m.dispose();
      }
    }
  });
}

/** 构造完整 1619 蓄水前萨尔浒 960m×960m 4×4 分块烘焙地形 + 辽东早春野外地物战场环境 */
export function buildBattlefieldEnvironment(
  scene: THREE.Scene,
  textures?: AssetTextureSet,
): BattlefieldEnv {
  const tex = textures ?? getAssetTextures();
  const rng = makeRng(16190414);

  const root = new THREE.Group();
  root.name = 'sarhu_battlefield_env';

  const terrainMesh = buildSarhuTerrainChunks(tex);
  root.add(terrainMesh);

  const river = buildHunSuziRiverAndIceFloes(tex, rng);
  root.add(river.group);

  const landmarks = createCampaignLandmarks();
  root.add(landmarks.group, buildCampaignFieldworks());
  const screenProp = createScreenProp();
  root.add(screenProp.posts);

  const stage2Scenery = buildSarhuStage2Scenery(tex, rng);
  root.add(stage2Scenery);

  const mountains = buildDistantMountainRing(WORLD.half);
  root.add(mountains);

  const smoke = createDistantCampaignSmoke();
  const smokeX = WORLD.jilinCliffCenter.x + 4;
  // The near face hides the valley floor from the crossing. Anchor to the
  // back shoulder of the ridge so the plume clears its silhouette.
  const smokeZ = WORLD.jilinCliffCenter.z - 7;
  smoke.mesh.position.set(smokeX, sampleTerrainHeight(smokeX, smokeZ), smokeZ);
  const southPlume = smoke.mesh.clone();
  southPlume.position.set(-145, sampleTerrainHeight(-145, 248), 248);
  root.add(smoke.mesh, southPlume);

  scene.add(root);

  const iceDummy = new THREE.Object3D();
  const colDaySky = new THREE.Color('#c2c8cc');
  const colSandSky = new THREE.Color('#9e8865');
  const colNightSky = new THREE.Color('#192230');
  const colSunDay = new THREE.Color('#ffe4bc');
  const colSunSand = new THREE.Color('#d9a466');
  const colSunNight = new THREE.Color('#6b82aa');
  const tmpColor = new THREE.Color();

  const update = (timeSec: number, campaignAct = 1, capturePoints: readonly CampaignPointVisualState[] = []): void => {
    river.flow.value = timeSec;
    landmarks.update(capturePoints, campaignAct);
    smoke.update(timeSec, campaignAct);
    southPlume.visible = smoke.mesh.visible;
    // 1. 顺流漂移浮冰（沿 960m 浑河—苏子河主河道）
    for (let i = 0; i < river.floes.length; i++) {
      const f = river.floes[i];
      let x: number;
      let z: number;
      if (f.branch === 'main') {
        x = f.coord - timeSec * f.speed * 1.1;
        x = ((((x + 470) % 940) + 940) % 940) - 470;
        const cz = sampleHunRiverCenterZ(x);
        const hw = sampleHunRiverHalfWidth(x);
        z = cz + f.lateralFrac * (hw * 0.68);
      } else {
        z = f.coord - timeSec * f.speed * 0.95;
        z = ((((z + 36) % 506) + 506) % 506) - 36;
        const cx = sampleSuziRiverCenterX(z);
        const hw = sampleSuziRiverHalfWidth(z);
        x = cx + f.lateralFrac * (hw * 0.64);
      }

      iceDummy.position.set(x, WORLD.waterLevel + 0.05, z);
      iceDummy.rotation.set(0, f.rotY + timeSec * f.rotSpeed, 0);
      iceDummy.scale.set(f.sx, 1, f.sz);
      iceDummy.updateMatrix();
      river.floeMesh.setMatrixAt(i, iceDummy.matrix);
    }
    river.floeMesh.instanceMatrix.needsUpdate = true;

    river.waterBump.offset.set(-timeSec * 0.018, timeSec * 0.014);
  };

  const applyStageAtmosphere = (
    _battleStage: number,
    windSandIntensity: number,
    nightTorchIntensity: number,
    lights: SceneAtmosphereLights,
  ): void => {
    tmpColor.copy(colDaySky);
    if (windSandIntensity > 0) {
      tmpColor.lerp(colSandSky, windSandIntensity * 0.72);
    }
    if (nightTorchIntensity > 0) {
      tmpColor.lerp(colNightSky, nightTorchIntensity * 0.92);
    }

    if (lights.scene.background instanceof THREE.Color) {
      lights.scene.background.copy(tmpColor);
    } else {
      lights.scene.background = tmpColor.clone();
    }
    if (lights.scene.fog instanceof THREE.FogExp2) {
      lights.scene.fog.color.copy(tmpColor);
      // Feed the world-height fog pass a stronger daytime valley haze.
      lights.scene.fog.density =
        0.0013 + windSandIntensity * 0.00095 + nightTorchIntensity * 0.00035;
    }

    if (lights.skyUpdater) {
      lights.skyUpdater(tmpColor, windSandIntensity, nightTorchIntensity);
    } else if (lights.skyMat) {
      const skyBri = 1.0 - windSandIntensity * 0.18 - nightTorchIntensity * 0.62;
      lights.skyMat.color.setScalar(Math.max(0.28, skyBri));
    }

    lights.sunLight.color
      .copy(colSunDay)
      .lerp(colSunSand, windSandIntensity * 0.65)
      .lerp(colSunNight, nightTorchIntensity * 0.8);
    // S4: 抬高夜间/举火阶段主光、半球环境光、轮廓光与 IBL 下限，保留夜战氛围同时保证部队轮廓与地形清晰可读
    lights.sunLight.intensity = Math.max(
      0.68,
      2.65 * (1 - windSandIntensity * 0.28 - nightTorchIntensity * 0.62),
    );
    lights.hemiLight.intensity = Math.max(0.48, 0.66 * (1 - nightTorchIntensity * 0.28));
    lights.rimLight.intensity = Math.max(0.54, 0.46 * (1 + nightTorchIntensity * 0.58));
    lights.scene.environmentIntensity = Math.max(
      0.28,
      (lights.baseEnvIntensity ?? 0.68) *
        (1 - windSandIntensity * 0.22 - nightTorchIntensity * 0.48),
    );
    lights.setNightGradeMix?.(nightTorchIntensity);

  };

  const dispose = (): void => {
    river.waterBump.dispose();
    disposeGroupResources(scene, root);
  };

  return {
    setFieldScreen: screenProp.update,
    terrainMesh,
    group: root,
    update,
    applyStageAtmosphere,
    dispose,
  };
}

/** 构造独立「辽东演武校场 · 千总会操」3D 训练场环境（开阔平缓、无河冰夜战干扰） */
export function buildTrainingEnvironment(
  scene: THREE.Scene,
  textures?: AssetTextureSet,
): BattlefieldEnv {
  const tex = textures ?? getAssetTextures();
  const rng = makeRng(16190301);

  const root = new THREE.Group();
  root.name = 'training_ground_env';

  // 1. 演武校场原 380x380 小图地形网格（严格冻结，不随第一关放大）
  const terrainSpan = TRAINING_TERRAIN_SIZE + 20;
  const segments = 144;
  const geo = new THREE.PlaneGeometry(terrainSpan, terrainSpan, segments, segments);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const colOchre = new THREE.Color('#947a58');
  const colDryGrass = new THREE.Color('#a79263');
  const colRockSlope = new THREE.Color('#635f59');
  const colSnow = new THREE.Color('#d8e1ea');
  const colCampEarth = new THREE.Color('#7a6247');
  const colForestHumus = new THREE.Color('#534b3b');
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = sampleTerrainHeight(x, z);
    pos.setY(i, h);

    const slope = sampleTerrainSlope(x, z);
    const snow = sampleSnowMask(x, z);
    const inCamp = isInCampZone(x, z);
    const inForest = isInForestZone(x, z);
    const patch =
      Math.sin(x * 0.055 + 1.2) * Math.cos(z * 0.048 - 0.7) * 0.5 +
      Math.sin((x + z) * 0.03) * 0.3 +
      0.5;

    tmp.copy(colOchre).lerp(colDryGrass, clamp01(patch * 0.7));
    if (inForest) tmp.lerp(colForestHumus, 0.52);

    const roadDist = distToPath(x, z, TRAINING_WORLD.drillRoad);
    if (roadDist < 6.5) {
      tmp.lerp(colCampEarth, (1 - roadDist / 6.5) * 0.58);
    }

    const dWest = Math.hypot(
      x - TRAINING_WORLD.mingBaseCenter.x,
      z - TRAINING_WORLD.mingBaseCenter.z,
    );
    if (dWest < 18) {
      tmp.lerp(colCampEarth, (1 - dWest / 18) * 0.65);
    }
    if (inCamp) {
      const dCamp = Math.hypot(
        x - TRAINING_WORLD.enemyCampCenter.x,
        z - TRAINING_WORLD.enemyCampCenter.z,
      );
      tmp.lerp(colCampEarth, clamp01(1 - dCamp / (TRAINING_WORLD.enemyCampRadius + 4)) * 0.68);
    }

    const rockMask = clamp01((slope - 0.24) * 3.2);
    if (rockMask > 0) tmp.lerp(colRockSlope, rockMask * 0.82);
    if (snow > 0.02) tmp.lerp(colSnow, snow * 0.84);

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const terrainMesh = new THREE.Mesh(geo, createTerrainStandardMaterial(tex));
  terrainMesh.name = 'training_terrain';
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = false;
  root.add(terrainMesh);

  // 2. 西侧点将台、露天草靶与东侧会操界旗
  const propsGroup = new THREE.Group();
  propsGroup.name = 'training_props';
  const woodCrateMat = new THREE.MeshStandardMaterial({
    color: 0x7b5c3e,
    map: tex.woodBark.map,
    roughness: 0.9,
  });

  // 2A. 西侧明军演武点将帅台（阶梯夯土台基 + 木踏阶 + 四柱重檐点将亭 + 围栏 + 战鼓金锣 + 车炮军械棚）
  const baseX = TRAINING_WORLD.mingBaseCenter.x;
  const baseZ = TRAINING_WORLD.mingBaseCenter.z;
  const baseY = sampleTerrainHeight(baseX, baseZ);

  const earthBermMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.terrainDiffuse,
    vertexColors: true,
    roughness: 0.96,
  });
  const fortRoofMat = new THREE.MeshStandardMaterial({
    color: 0x564330,
    map: tex.woodBark.map,
    roughness: 0.94,
  });
  const fortIronMat = new THREE.MeshStandardMaterial({
    color: 0x3b3e42,
    roughness: 0.56,
    metalness: 0.65,
  });
  const fortTimberParts: THREE.BufferGeometry[] = [];
  const fortRoofParts: THREE.BufferGeometry[] = [];
  const fortEarthParts: THREE.BufferGeometry[] = [];
  const fortIronParts: THREE.BufferGeometry[] = [];

  const normPropGeo = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
    const ng = g.index ? g.toNonIndexed() : g.clone();
    if (!ng.getAttribute('normal')) ng.computeVertexNormals();
    if (!ng.getAttribute('uv')) {
      ng.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(ng.getAttribute('position').count * 2), 2));
    }
    for (const k of Object.keys(ng.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') ng.deleteAttribute(k);
    }
    return ng;
  };
  const pushEarthBox = (w: number, h: number, d: number, px: number, py: number, pz: number, rotY = 0, shade = 0.52): void => {
    const b = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(px, py, pz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0)),
      new THREE.Vector3(1, 1, 1),
    );
    b.applyMatrix4(m);
    const nb = normPropGeo(b);
    b.dispose();
    const posAttr = nb.getAttribute('position');
    const colArr = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
      colArr[i * 3] = shade;
      colArr[i * 3 + 1] = shade * 0.84;
      colArr[i * 3 + 2] = shade * 0.66;
    }
    nb.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    fortEarthParts.push(nb);
  };
  const pushTimberBox = (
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
  ): void => {
    const b = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(px, py, pz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ, 'YXZ')),
      new THREE.Vector3(1, 1, 1),
    );
    b.applyMatrix4(m);
    bucket.push(normPropGeo(b));
    b.dispose();
  };
  const pushTimberCyl = (
    bucket: THREE.BufferGeometry[],
    rt: number,
    rb: number,
    h: number,
    segs: number,
    px: number,
    py: number,
    pz: number,
    rotX = 0,
    rotZ = 0,
  ): void => {
    const c = new THREE.CylinderGeometry(rt, rb, h, segs);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(px, py, pz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, 0, rotZ, 'YXZ')),
      new THREE.Vector3(1, 1, 1),
    );
    c.applyMatrix4(m);
    bucket.push(normPropGeo(c));
    c.dispose();
  };

  // 西侧点将台夯土双层帅台 + 正东踏阶 + 围栏 + 四柱点将亭披檐顶
  pushEarthBox(12.2, 1.35, 15.0, baseX, baseY + 0.15, baseZ, 0, 0.50);
  pushEarthBox(7.4, 0.85, 9.2, baseX - 0.8, baseY + 1.15, baseZ, 0, 0.56);
  pushTimberBox(fortTimberParts, 11.4, 0.22, 14.2, baseX, baseY + 0.86, baseZ);
  pushTimberBox(fortTimberParts, 6.8, 0.22, 8.6, baseX - 0.8, baseY + 1.62, baseZ);
  for (let st = 0; st < 4; st++) {
    pushTimberBox(fortTimberParts, 0.72, 0.24, 3.8, baseX + 5.75 - st * 0.52, baseY + 0.12 + st * 0.21, baseZ);
  }
  for (let i = -3; i <= 3; i++) {
    if (Math.abs(i) <= 1) continue;
    pushTimberCyl(fortTimberParts, 0.09, 0.11, 0.95, 6, baseX + 5.5, baseY + 1.32, baseZ + i * 2.1);
  }
  for (const px of [-3.6, 2.0]) {
    for (const pz of [-3.6, 3.6]) {
      pushTimberCyl(fortTimberParts, 0.14, 0.17, 3.35, 8, baseX + px, baseY + 3.25, baseZ + pz);
    }
  }
  pushTimberBox(fortTimberParts, 6.2, 0.28, 7.6, baseX - 0.8, baseY + 4.78, baseZ);
  const daisRoof = new THREE.ConeGeometry(5.6, 1.75, 4);
  daisRoof.rotateY(Math.PI * 0.25);
  daisRoof.translate(baseX - 0.8, baseY + 5.65, baseZ);
  fortRoofParts.push(normPropGeo(daisRoof));
  daisRoof.dispose();
  pushTimberCyl(fortIronParts, 0.06, 0.14, 0.7, 8, baseX - 0.8, baseY + 6.72, baseZ);
  // 双战鼓与铜锣架
  for (const dz of [-4.2, 4.2]) {
    pushTimberBox(fortTimberParts, 0.95, 0.85, 0.95, baseX + 3.5, baseY + 1.28, baseZ + dz);
    pushTimberCyl(fortIronParts, 0.44, 0.44, 0.72, 10, baseX + 3.5, baseY + 1.82, baseZ + dz, 0, Math.PI * 0.5);
  }
  // 车营炮械整备棚（西南侧，展示备用炮管与铁弹垛，不挡行军队列）
  const ordX = baseX - 3.0;
  const ordZ = baseZ - 16.0;
  const ordY = sampleTerrainHeight(ordX, ordZ);
  pushTimberBox(fortTimberParts, 6.2, 0.18, 4.4, ordX, ordY + 0.09, ordZ);
  for (const px of [-2.7, 2.7]) {
    for (const pz of [-1.8, 1.8]) {
      pushTimberCyl(fortTimberParts, 0.1, 0.12, 2.4, 6, ordX + px, ordY + 1.2, ordZ + pz);
    }
  }
  pushTimberBox(fortRoofParts, 6.8, 0.22, 4.9, ordX, ordY + 2.45, ordZ, 0, 0.16, 0);
  pushTimberCyl(fortIronParts, 0.15, 0.2, 2.1, 10, ordX, ordY + 0.65, ordZ, 0, Math.PI * 0.5);
  pushTimberBox(fortTimberParts, 1.5, 0.46, 0.85, ordX, ordY + 0.35, ordZ);

  const flagUniforms = {
    uFlagTime: { value: 0 },
    uFlagWind: { value: 0.45 },
  };
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x6f533a, roughness: 0.84 });
  const mingFlagMat = new THREE.MeshStandardMaterial({
    color: 0xba3a2a,
    map: tex.canvasTent.map,
    bumpMap: tex.canvasTent.bumpMap,
    bumpScale: 0.015,
    roughness: 0.9,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  patchMainFlagMaterial(mingFlagMat, flagUniforms);

  // 2C. 南北演武草靶架摆设（z = ±34，点缀校场氛围且不挡行军路线）
  const strawMat = new THREE.MeshStandardMaterial({ color: 0xc2a86b, roughness: 0.96 });
  const targetDiscGeo = new THREE.CylinderGeometry(0.68, 0.68, 0.28, 12);
  targetDiscGeo.rotateZ(Math.PI * 0.5);
  const targetStandGeo = new THREE.CylinderGeometry(0.06, 0.08, 1.5, 6);
  for (const sz of [-34, 34]) {
    for (const sx of [-14, 0, 14]) {
      const sy = sampleTerrainHeight(sx, sz);
      const stand = new THREE.Mesh(targetStandGeo, woodCrateMat);
      stand.position.set(sx, sy + 0.72, sz);
      stand.castShadow = true;
      propsGroup.add(stand);

      const disc = new THREE.Mesh(targetDiscGeo, strawMat);
      disc.position.set(sx, sy + 1.15, sz);
      disc.rotation.y = sz < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      disc.castShadow = true;
      propsGroup.add(disc);
    }
  }

  // 点将台与整备棚按材质合批。
  const emitBatchedGroup = (parts: THREE.BufferGeometry[], mat: THREE.Material): void => {
    if (parts.length === 0) return;
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    propsGroup.add(mesh);
  };
  emitBatchedGroup(fortEarthParts, earthBermMat);
  emitBatchedGroup(fortTimberParts, woodCrateMat);
  emitBatchedGroup(fortRoofParts, fortRoofMat);
  emitBatchedGroup(fortIronParts, fortIronMat);

  const poleGeo = new THREE.CylinderGeometry(0.045, 0.065, 5.4, 8);
  for (const [fx, fz, ph] of [
    [baseX, baseZ - 4.5, 0.0],
    [baseX, baseZ + 4.5, 1.8],
  ]) {
    const holder = new THREE.Group();
    holder.position.set(fx, sampleTerrainHeight(fx, fz), fz);
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.y = 2.65;
    pole.castShadow = true;
    holder.add(pole);
    const flagMesh = createWavingFlagMesh(ph, mingFlagMat);
    flagMesh.position.set(0.04, 4.5, 0);
    flagMesh.rotation.y = 0.25;
    holder.add(flagMesh);
    propsGroup.add(holder);
  }

  // 东侧露天会操线，两面界旗分列南北，集结区内留空。
  const { x: campX, z: campZ } = TRAINING_WORLD.enemyCampCenter;
  const campY = sampleTerrainHeight(campX, campZ);
  for (const side of [-1, 1]) {
    const z = campZ + side * TRAINING_WORLD.captureRadius;
    const holder = new THREE.Group();
    holder.name = 'muster_boundary_flag';
    holder.position.set(campX, sampleTerrainHeight(campX, z), z);
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.y = 2.65;
    holder.add(pole);
    const banner = createWavingFlagMesh(side + 1, mingFlagMat);
    banner.position.set(0.04, 4.5, 0);
    holder.add(banner);
    propsGroup.add(holder);
  }

  const capRingGeo = new THREE.RingGeometry(
    TRAINING_WORLD.captureRadius - 0.55,
    TRAINING_WORLD.captureRadius,
    64,
  );
  capRingGeo.rotateX(-Math.PI / 2);
  const capRingMat = new THREE.MeshBasicMaterial({
    color: 0x5c8ec7,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const capRing = new THREE.Mesh(capRingGeo, capRingMat);
  capRing.position.set(campX, campY + 0.14, campZ);
  capRing.userData.excludeFromAO = true;
  propsGroup.add(capRing);

  const capFillGeo = new THREE.CircleGeometry(TRAINING_WORLD.captureRadius - 0.7, 48);
  capFillGeo.rotateX(-Math.PI / 2);
  const capFillMat = new THREE.MeshBasicMaterial({
    color: 0xd9a74a,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  const capFill = new THREE.Mesh(capFillGeo, capFillMat);
  capFill.position.set(campX, campY + 0.11, campZ);
  capFill.scale.setScalar(0.04);
  capFill.visible = false;
  capFill.userData.excludeFromAO = true;
  propsGroup.add(capFill);

  root.add(propsGroup);

  const forestRocks = buildForestAndRocks(tex, rng);
  root.add(forestRocks);

  const mountains = buildDistantMountainRing(TRAINING_TERRAIN_HALF);
  root.add(mountains);

  scene.add(root);

  const colDaySky = new THREE.Color('#b5c0ca');
  const colSunDay = new THREE.Color('#ffe6c4');

  const update = (timeSec: number): void => {
    flagUniforms.uFlagTime.value = timeSec;
  };

  const applyStageAtmosphere = (
    _battleStage: number,
    _windSandIntensity: number,
    _nightTorchIntensity: number,
    lights: SceneAtmosphereLights,
  ): void => {
    if (lights.scene.background instanceof THREE.Color) {
      lights.scene.background.copy(colDaySky);
    } else {
      lights.scene.background = colDaySky.clone();
    }
    if (lights.scene.fog instanceof THREE.FogExp2) {
      lights.scene.fog.color.copy(colDaySky);
      lights.scene.fog.density = 0.0017;
    }
    if (lights.skyUpdater) {
      lights.skyUpdater(colDaySky, 0, 0);
    } else if (lights.skyMat) {
      lights.skyMat.color.setScalar(1.0);
    }
    lights.sunLight.color.copy(colSunDay);
    lights.sunLight.intensity = 2.65;
    lights.hemiLight.intensity = 0.65;
    lights.rimLight.intensity = 0.44;
    lights.scene.environmentIntensity = lights.baseEnvIntensity ?? 0.68;
    lights.setNightGradeMix?.(0);
    flagUniforms.uFlagWind.value = 0.45;
  };

  const setCaptureState = (progress: number, captured: boolean): void => {
    const p = captured ? 1 : clamp01(progress);
    capFill.visible = p > 0;
    capFill.scale.setScalar(p);
    capFillMat.opacity = 0.2 + p * 0.14;
    capRingMat.color.setHex(p >= 1 ? 0xcf4938 : p > 0 ? 0xd9a74a : 0x5c8ec7);
  };

  const dispose = (): void => {
    disposeGroupResources(scene, root);
  };

  return {
    terrainMesh,
    group: root,
    update,
    applyStageAtmosphere,
    setCaptureState,
    dispose,
  };
}
