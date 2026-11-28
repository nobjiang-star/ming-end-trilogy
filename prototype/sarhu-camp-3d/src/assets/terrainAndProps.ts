/**
 * 模块：terrainAndProps（1619 蓄水前萨尔浒 960m×960m 4×4 分块烘焙地形、辽东早春野外地貌与独立演武校场）
 * 依据：docs/design/2026-11-26-萨尔浒战场官方地形地貌实查笔记.md & 2026-11-27 考据方案
 *  1. 战役场景 sarhu：4×4=16 块（每块 240m，64×64 分段，按块视锥裁剪）+ 1020m 渲染裙边；
 *     所有顶点与 simWorker 共享同一张 512×512 烘焙高度图与法线；铁背山/吉林崖 ≥32° 强制片麻岩崖壁；
 *  2. 阶段 2 自然地物全部采用 InstancedMesh / 合并几何体（新增 draw call <= 11，确保 7000 人同场 60 FPS）：
 *     吉林崖未完工毛石木栅、太古宙片麻岩露头与崩积碎石、河床卵石浅滩、早春辽东栎枯枝、红松/油松斑块、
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
  terrainMesh: THREE.Object3D;
  group: THREE.Group;
  update(timeSec: number): void;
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
): void {
  const y = sampleTerrainHeight(x, z);
  const slope = sampleTerrainSlope(x, z);
  const snow = sampleSnowMask(x, z);
  const inCamp = isInCampZone(x, z);
  const inForest = isInForestZone(x, z);
  const inFord = isInRiverFord(x, z);
  const riverDist = sampleRiverSignedDist(x, z);
  const dCamp = Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z);

  const patch =
    Math.sin(x * 0.032 + 1.2) * Math.cos(z * 0.028 - 0.7) * 0.5 +
    Math.sin((x + z) * 0.018) * 0.3 +
    0.5;
  const screeGrain =
    Math.sin(x * 0.31 + z * 0.19) * Math.cos(x * 0.17 - z * 0.27) * 0.5 + 0.5;

  const tmp = pal.tmp;
  tmp.copy(pal.colOchre).lerp(pal.colDryGrass, clamp01(patch * 0.75));

  if (inForest) tmp.lerp(pal.colForestHumus, 0.42);

  if (inCamp) {
    const campBlend = clamp01(1 - dCamp / (WORLD.campRadius + 8));
    tmp.lerp(pal.colCampEarth, 0.58 * campBlend + 0.14);
  }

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

      for (let i = 0; i < pos.count; i++) {
        const wx = pos.getX(i) + centerX;
        const wz = pos.getZ(i) + centerZ;
        const h = sampleTerrainHeight(wx, wz);
        pos.setY(i, h);

        sampleTerrainNormalInto(wx, wz, nOut);
        norm.setXYZ(i, nOut.x, nOut.y, nOut.z);

        writeSarhuVertexColor(wx, wz, pal, colors, i * 3);
      }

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
        writeSarhuVertexColor(pt.x, pt.z, pal, cTmp, 0);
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

// 阶段 2 已移除阶段 1 五段白盒方块地标，改为辽东早春真实自然地貌与军事遗构实例化铺装（buildSarhuStage2Scenery）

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
float flagFactor = clamp(transformed.x / 1.9, 0.0, 1.0);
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
    indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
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
    color: 0x46595f,
    bumpMap: waterBump,
    bumpScale: 0.14,
    roughness: 0.44,
    metalness: 0.08,
    transparent: true,
    opacity: 0.86,
  });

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

  return { group, waterMat, waterBump, floeMesh, floes };
}

function createSharpenedLogGeometry(): THREE.LatheGeometry {
  const logPts = [
    new THREE.Vector2(0.14, -0.35),
    new THREE.Vector2(0.135, 0.0),
    new THREE.Vector2(0.125, 1.3),
    new THREE.Vector2(0.115, 1.95),
    new THREE.Vector2(0.06, 2.28),
    new THREE.Vector2(0.0, 2.45),
  ];
  return new THREE.LatheGeometry(logPts, 7);
}

function createCampTentGeometry(): THREE.ExtrudeGeometry {
  const tentShape = new THREE.Shape();
  tentShape.moveTo(-1.85, 0);
  tentShape.lineTo(-1.75, 0.85);
  tentShape.quadraticCurveTo(-0.8, 1.55, 0, 2.35);
  tentShape.quadraticCurveTo(0.8, 1.55, 1.75, 0.85);
  tentShape.lineTo(1.85, 0);
  tentShape.closePath();
  const tentGeo = new THREE.ExtrudeGeometry(tentShape, {
    depth: 4.5,
    bevelEnabled: false,
    curveSegments: 6,
  });
  tentGeo.translate(0, 0, -2.25);
  return tentGeo;
}

/** 1619 明末边军/八旗中军大帐（宽脊垂檐 + 前挑雨搭 + 顶柱宝瓶，ADR-045） */
function buildGrandCommandTent(
  canvasMat: THREE.Material,
  trimMat: THREE.Material,
  woodMat: THREE.Material,
  scale = 1.65,
): THREE.Group {
  const g = new THREE.Group();
  const tentBody = new THREE.Mesh(createCampTentGeometry(), canvasMat);
  tentBody.scale.set(scale * 1.12, scale * 1.05, scale * 1.18);
  tentBody.castShadow = true;
  tentBody.receiveShadow = true;
  g.add(tentBody);

  // 压顶脊梁与彩色滚边垂檐
  const ridgeBeam = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.22, 4.5 * scale * 1.24),
    woodMat,
  );
  ridgeBeam.position.set(0, 2.35 * scale * 1.05, 0);
  ridgeBeam.castShadow = true;
  g.add(ridgeBeam);

  const canopy = new THREE.Mesh(
    new THREE.BoxGeometry(2.6 * scale, 0.12, 1.5 * scale),
    trimMat,
  );
  canopy.position.set(0, 1.55 * scale, 2.25 * scale * 1.18 + 0.55 * scale);
  canopy.rotation.x = 0.22;
  canopy.castShadow = true;
  g.add(canopy);

  const postGeo = new THREE.CylinderGeometry(0.08, 0.1, 2.2 * scale, 6);
  for (const sx of [-1.15 * scale, 1.15 * scale]) {
    const post = new THREE.Mesh(postGeo, woodMat);
    post.position.set(sx, 1.0 * scale, 2.25 * scale * 1.18 + 1.15 * scale);
    post.castShadow = true;
    g.add(post);
  }
  return g;
}

/** 1619 木构瞭望箭楼/角楼（夯土墩基 + 四立柱 + 女墙胸板护栏 + 守望栈台 + 披檐坡顶 + 旗杆） */
function buildTimberWatchtower(
  woodMat: THREE.Material,
  roofMat: THREE.Material,
  flagMat: THREE.MeshStandardMaterial,
  flagPhase: number,
  heightScale = 1.0,
): THREE.Group {
  const g = new THREE.Group();
  const h = heightScale;
  const deckY = 3.25 * h;
  const halfSpan = 1.32;

  // 夯土/条石台基（深埋入地表防悬空）
  const plinthMat = new THREE.MeshStandardMaterial({
    color: 0x6b5842,
    roughness: 0.96,
  });
  const plinth = new THREE.Mesh(
    new THREE.CylinderGeometry(halfSpan * 1.48, halfSpan * 1.88, 1.35 * h, 4),
    plinthMat,
  );
  plinth.position.set(0, 0.35 * h, 0);
  plinth.rotation.y = Math.PI * 0.25;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  g.add(plinth);

  const postGeo = new THREE.CylinderGeometry(0.12, 0.15, 5.25 * h, 6);
  for (const px of [-halfSpan, halfSpan]) {
    for (const pz of [-halfSpan, halfSpan]) {
      const p = new THREE.Mesh(postGeo, woodMat);
      p.position.set(px, 2.55 * h, pz);
      p.castShadow = true;
      p.receiveShadow = true;
      g.add(p);
    }
  }

  // 水平横枋、女墙护板与斜撑
  const railGeoX = new THREE.BoxGeometry(halfSpan * 2.18, 0.16, 0.16);
  const railGeoZ = new THREE.BoxGeometry(0.16, 0.16, halfSpan * 2.18);
  const boardGeoX = new THREE.BoxGeometry(halfSpan * 2.1, 0.72 * h, 0.12);
  const boardGeoZ = new THREE.BoxGeometry(0.12, 0.72 * h, halfSpan * 2.1);
  for (const ry of [1.45 * h, deckY, deckY + 0.92]) {
    for (const sz of [-halfSpan, halfSpan]) {
      const rx = new THREE.Mesh(railGeoX, woodMat);
      rx.position.set(0, ry, sz);
      rx.castShadow = true;
      g.add(rx);
    }
    for (const sx of [-halfSpan, halfSpan]) {
      const rz = new THREE.Mesh(railGeoZ, woodMat);
      rz.position.set(sx, ry, 0);
      rz.castShadow = true;
      g.add(rz);
    }
  }
  for (const sz of [-halfSpan, halfSpan]) {
    const bx = new THREE.Mesh(boardGeoX, woodMat);
    bx.position.set(0, deckY + 0.44 * h, sz);
    bx.castShadow = true;
    g.add(bx);
  }
  for (const sx of [-halfSpan, halfSpan]) {
    const bz = new THREE.Mesh(boardGeoZ, woodMat);
    bz.position.set(sx, deckY + 0.44 * h, 0);
    bz.castShadow = true;
    g.add(bz);
  }

  // 守望木板平台
  const deck = new THREE.Mesh(
    new THREE.BoxGeometry(halfSpan * 2.42, 0.2, halfSpan * 2.42),
    woodMat,
  );
  deck.position.set(0, deckY, 0);
  deck.castShadow = true;
  deck.receiveShadow = true;
  g.add(deck);

  // 披檐四坡木顶
  const roof = new THREE.Mesh(new THREE.ConeGeometry(2.58, 1.48 * h, 4), roofMat);
  roof.position.set(0, 5.42 * h, 0);
  roof.rotation.y = Math.PI * 0.25;
  roof.castShadow = true;
  g.add(roof);

  // 塔顶旗杆与战旗
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.048, 2.2 * h, 6),
    woodMat,
  );
  pole.position.set(0, 6.45 * h, 0);
  g.add(pole);

  const flagMesh = createWavingFlagMesh(flagPhase, flagMat);
  flagMesh.scale.setScalar(0.75);
  flagMesh.position.set(0.04, 6.95 * h, 0);
  g.add(flagMesh);

  return g;
}

/** 篝火铁盆（含微光炭火核心） */
function buildCampBrazier(
  woodMat: THREE.Material,
  ironMat: THREE.Material,
  emberMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.34, 0.34, 8), ironMat);
  bowl.position.y = 0.56;
  bowl.castShadow = true;
  g.add(bowl);

  const ember = new THREE.Mesh(new THREE.DodecahedronGeometry(0.36, 0), emberMat);
  ember.scale.set(1.15, 0.65, 1.15);
  ember.position.y = 0.72;
  g.add(ember);

  const legGeo = new THREE.CylinderGeometry(0.045, 0.06, 0.72, 5);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const leg = new THREE.Mesh(legGeo, woodMat);
    leg.position.set(Math.cos(a) * 0.32, 0.32, Math.sin(a) * 0.32);
    leg.rotation.z = Math.cos(a) * 0.25;
    leg.rotation.x = -Math.sin(a) * 0.25;
    g.add(leg);
  }
  return g;
}

/** 兵器架与拒马鹿角 */
function buildWeaponRack(woodMat: THREE.Material, ironMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const postGeo = new THREE.CylinderGeometry(0.04, 0.05, 1.45, 5);
  for (const sx of [-0.95, 0.95]) {
    const p = new THREE.Mesh(postGeo, woodMat);
    p.position.set(sx, 0.72, 0);
    p.castShadow = true;
    g.add(p);
  }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.08, 0.08), woodMat);
  bar.position.set(0, 1.25, 0);
  g.add(bar);

  const shaftGeo = new THREE.CylinderGeometry(0.022, 0.024, 2.35, 5);
  const tipGeo = new THREE.ConeGeometry(0.045, 0.22, 4);
  for (let i = -2; i <= 2; i++) {
    const sp = new THREE.Mesh(shaftGeo, woodMat);
    sp.position.set(i * 0.34, 1.15, 0.18);
    sp.rotation.x = -0.22;
    g.add(sp);
    const tip = new THREE.Mesh(tipGeo, ironMat);
    tip.position.set(i * 0.34, 2.34, -0.08);
    tip.rotation.x = -0.22;
    g.add(tip);
  }
  return g;
}

function buildAbatisCluster(woodMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const stakeGeo = new THREE.CylinderGeometry(0.05, 0.08, 2.1, 5);
  for (let k = -1; k <= 1; k++) {
    for (const tilt of [-0.52, 0.52]) {
      const s = new THREE.Mesh(stakeGeo, woodMat);
      s.position.set(k * 0.75, 0.72, 0);
      s.rotation.x = tilt;
      s.rotation.z = (tilt > 0 ? 0.18 : -0.18);
      s.castShadow = true;
      g.add(s);
    }
  }
  const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 2.4, 6), woodMat);
  spine.rotation.z = Math.PI * 0.5;
  spine.position.y = 0.68;
  spine.castShadow = true;
  g.add(spine);
  return g;
}

/** 3. 浑河南岸萨尔浒山大营木栅、帐幕与苏子河界藩山吉林崖要塞墙 */
function buildPalisadesAndCampProps(
  textures: AssetTextureSet,
  rng: () => number,
): {
  group: THREE.Group;
  flagUniforms: {
    uFlagTime: { value: number };
    uFlagWind: { value: number };
  };
} {
  const group = new THREE.Group();
  group.name = 'camps_palisades_and_forts';

  const logGeo = createSharpenedLogGeometry();
  const logMat = new THREE.MeshStandardMaterial({
    color: 0xbcb09c,
    map: textures.woodBark.map,
    roughness: 0.92,
  });

  const logMatrices: THREE.Matrix4[] = [];
  const logColors: THREE.Color[] = [];
  const dummy = new THREE.Object3D();
  const baseCol = new THREE.Color();

  // A. 萨尔浒山大营木栅弧段 (-275, 210) —— 避让交互式东垣 (-244,196) 与北敌台 (-282,174)
  for (const arc of WORLD.palisadeArcs) {
    const arcLen = Math.abs(arc.endAngle - arc.startAngle) * arc.radius;
    const count = Math.max(18, Math.floor(arcLen / 0.46));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const angle = THREE.MathUtils.lerp(arc.startAngle, arc.endAngle, t);
      const r = arc.radius + (rng() - 0.5) * 0.55;
      const x = WORLD.campCenter.x + Math.cos(angle) * r;
      const z = WORLD.campCenter.z + Math.sin(angle) * r;
      if (Math.hypot(x + 234, z - 192) < 26 || Math.hypot(x + 282, z - 168) < 16) {
        continue;
      }
      const y = sampleTerrainHeight(x, z);

      dummy.position.set(x, y - 0.1, z);
      dummy.rotation.set((rng() - 0.5) * 0.14, rng() * Math.PI * 2, (rng() - 0.5) * 0.14);
      const th = 0.85 + rng() * 0.35;
      const h = 0.88 + rng() * 0.32;
      dummy.scale.set(th, h, th);
      dummy.updateMatrix();
      logMatrices.push(dummy.matrix.clone());
      const shade = 0.78 + rng() * 0.28;
      baseCol.setRGB(shade, shade * 0.96, shade * 0.9);
      logColors.push(baseCol.clone());
    }
  }

  // B. 铁背山西端吉林崖 (-76, -90) 1619 战时未完工筑城木栅与脚手架木料（非竣工石城）
  for (let i = 0; i <= 34; i++) {
    const t = i / 34;
    const ang = THREE.MathUtils.lerp(Math.PI * 0.58, Math.PI * 1.55, t);
    const r = 13.5 + Math.sin(ang * 4) * 1.1;
    const x = WORLD.jilinCliffCenter.x + Math.cos(ang) * r;
    const z = WORLD.jilinCliffCenter.z + Math.sin(ang) * r;
    const y = sampleTerrainHeight(x, z);
    dummy.position.set(x, y - 0.15, z);
    dummy.rotation.set((rng() - 0.5) * 0.22, rng() * Math.PI * 2, (rng() - 0.5) * 0.22);
    dummy.scale.set(0.95 + rng() * 0.25, 0.82 + rng() * 0.35, 0.95 + rng() * 0.25);
    dummy.updateMatrix();
    logMatrices.push(dummy.matrix.clone());
    baseCol.setRGB(0.74, 0.68, 0.58);
    logColors.push(baseCol.clone());
  }
  // 崖顶工地旁散放采石/筑垒木料堆
  for (let i = 0; i < 10; i++) {
    const x = WORLD.jilinCliffCenter.x + (rng() - 0.5) * 14;
    const z = WORLD.jilinCliffCenter.z + (rng() - 0.5) * 14;
    const y = sampleTerrainHeight(x, z);
    dummy.position.set(x, y + 0.18, z);
    dummy.rotation.set(Math.PI * 0.48, rng() * Math.PI, (rng() - 0.5) * 0.18);
    dummy.scale.set(0.9, 1.15, 0.9);
    dummy.updateMatrix();
    logMatrices.push(dummy.matrix.clone());
    baseCol.setRGB(0.72, 0.65, 0.54);
    logColors.push(baseCol.clone());
  }

  const logInst = new THREE.InstancedMesh(logGeo, logMat, logMatrices.length);
  logInst.castShadow = true;
  logInst.receiveShadow = true;
  for (let i = 0; i < logMatrices.length; i++) {
    logInst.setMatrixAt(i, logMatrices[i]);
    logInst.setColorAt(i, logColors[i]);
  }
  logInst.instanceMatrix.needsUpdate = true;
  if (logInst.instanceColor) logInst.instanceColor.needsUpdate = true;
  group.add(logInst);

  // C0. 正西抚顺关关城门槛牌坊 (-154, 18)
  const gateStoneMat = new THREE.MeshStandardMaterial({ color: 0x6c6860, roughness: 0.92 });
  const gateBeamMat = new THREE.MeshStandardMaterial({ color: 0x5c3c28, roughness: 0.88 });
  const gx = WORLD.fushunGateCenter.x;
  const gz = WORLD.fushunGateCenter.z;
  const gy = sampleTerrainHeight(gx, gz);
  const gateGroup = new THREE.Group();
  gateGroup.position.set(gx, gy, gz);
  gateGroup.rotation.y = 0.08;
  const plinthGeo = new THREE.BoxGeometry(2.6, 2.2, 2.6);
  const colGeo = new THREE.BoxGeometry(1.1, 6.2, 1.1);
  const roofGeo = new THREE.BoxGeometry(2.4, 1.4, 15.6);
  const plinthL = new THREE.Mesh(plinthGeo, gateStoneMat);
  plinthL.position.set(0, 1.0, -5.8);
  const plinthR = new THREE.Mesh(plinthGeo, gateStoneMat);
  plinthR.position.set(0, 1.0, 5.8);
  const colL = new THREE.Mesh(colGeo, gateBeamMat);
  colL.position.set(0, 4.2, -5.8);
  const colR = new THREE.Mesh(colGeo, gateBeamMat);
  colR.position.set(0, 4.2, 5.8);
  const roof = new THREE.Mesh(roofGeo, gateStoneMat);
  roof.position.set(0, 7.3, 0);
  gateGroup.add(plinthL, plinthR, colL, colR, roof);
  group.add(gateGroup);

  // C. 交汇口西岸泥滩滞留重型车营：16 辆木制偏厢车 + 6 门陷岸大将军炮/大型佛郎机炮车 (-50, 14)
  const wagonBodyGeo = new THREE.BoxGeometry(2.6, 0.92, 1.48);
  const wheelGeo = new THREE.CylinderGeometry(0.56, 0.56, 0.16, 12);
  wheelGeo.rotateX(Math.PI / 2);
  const barrelGeo = new THREE.CylinderGeometry(0.14, 0.21, 2.35, 10);
  barrelGeo.rotateZ(Math.PI / 2);
  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x8a6d4b,
    map: textures.woodPolished.map,
    roughness: 0.88,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x45484d,
    roughness: 0.62,
    metalness: 0.7,
  });

  const wagonPositions: { x: number; z: number; rot: number }[] = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      wagonPositions.push({
        x: WORLD.strandedWagonsCenter.x + (c - 1.5) * 5.2 + (rng() - 0.5) * 1.4,
        z: WORLD.strandedWagonsCenter.z + (r - 1.5) * 4.4 + (rng() - 0.5) * 1.2,
        rot: 1.48 + (rng() - 0.5) * 0.28,
      });
    }
  }

  const bodyInst = new THREE.InstancedMesh(wagonBodyGeo, woodMat, wagonPositions.length);
  const wheelInst = new THREE.InstancedMesh(wheelGeo, ironMat, wagonPositions.length * 4 + 12);
  bodyInst.castShadow = true;
  bodyInst.receiveShadow = true;
  wheelInst.castShadow = true;

  let wIdx = 0;
  for (let i = 0; i < wagonPositions.length; i++) {
    const wp = wagonPositions[i];
    const wy = sampleTerrainHeight(wp.x, wp.z);
    dummy.position.set(wp.x, wy + 0.92, wp.z);
    dummy.rotation.set(0, wp.rot, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    bodyInst.setMatrixAt(i, dummy.matrix);

    const cos = Math.cos(wp.rot);
    const sin = Math.sin(wp.rot);
    for (const lx of [-0.95, 0.95]) {
      for (const lz of [-0.82, 0.82]) {
        const wx = wp.x + lx * cos + lz * sin;
        const wz = wp.z - lx * sin + lz * cos;
        dummy.position.set(wx, wy + 0.56, wz);
        dummy.rotation.set(0, wp.rot, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        wheelInst.setMatrixAt(wIdx++, dummy.matrix);
      }
    }
  }

  // 6 门西岸滞留火器占位（具体炮型未定，非红夷炮）
  const cannonInst = new THREE.InstancedMesh(barrelGeo, ironMat, 6);
  cannonInst.castShadow = true;
  for (let i = 0; i < 6; i++) {
    const cx = WORLD.strandedWagonsCenter.x + 12 + (i % 2) * 4.8 + (rng() - 0.5) * 1.2;
    const cz = WORLD.strandedWagonsCenter.z - 6 + Math.floor(i / 2) * 5.2;
    const cy = sampleTerrainHeight(cx, cz);
    const rot = 0.08 + (rng() - 0.5) * 0.25;
    dummy.position.set(cx, cy + 0.82, cz);
    dummy.rotation.set(0, rot, 0.08);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    cannonInst.setMatrixAt(i, dummy.matrix);

    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    for (const lz of [-0.65, 0.65]) {
      dummy.position.set(cx - lz * sin, cy + 0.54, cz + lz * cos);
      dummy.rotation.set(0, rot, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      wheelInst.setMatrixAt(wIdx++, dummy.matrix);
    }
  }
  bodyInst.instanceMatrix.needsUpdate = true;
  wheelInst.instanceMatrix.needsUpdate = true;
  cannonInst.instanceMatrix.needsUpdate = true;
  group.add(bodyInst, wheelInst, cannonInst);

  // D. 萨尔浒山南岸大营 6 座脊顶帐幕
  const canvasMat = new THREE.MeshStandardMaterial({
    color: 0xd6cebc,
    map: textures.canvasTent.map,
    roughness: 0.94,
    side: THREE.DoubleSide,
  });
  const tentGeo = createCampTentGeometry();

  const tentOffsets = [
    { dx: -11, dz: -8, rot: 0.65 },
    { dx: -14, dz: 6, rot: 1.35 },
    { dx: -4, dz: 13, rot: 2.4 },
    { dx: 8, dz: 11, rot: -2.1 },
    { dx: 12, dz: -6, rot: -0.9 },
    { dx: -2, dz: -13, rot: 0.15 },
  ];
  const tentInst = new THREE.InstancedMesh(tentGeo, canvasMat, tentOffsets.length);
  tentInst.castShadow = true;
  tentInst.receiveShadow = true;
  for (let i = 0; i < tentOffsets.length; i++) {
    const tp = tentOffsets[i];
    const tx = WORLD.campCenter.x + tp.dx;
    const tz = WORLD.campCenter.z + tp.dz;
    dummy.position.set(tx, sampleTerrainHeight(tx, tz) - 0.15, tz);
    dummy.rotation.set(0, tp.rot, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    tentInst.setMatrixAt(i, dummy.matrix);
  }
  tentInst.instanceMatrix.needsUpdate = true;
  group.add(tentInst);

  // E. 明军（萨尔浒营 + 杜松先锋台地）与后金八旗（吉林崖）飘扬主旗（GPU 顶点波浪，零每帧法线重算）
  const flagUniforms = {
    uFlagTime: { value: 0 },
    uFlagWind: { value: 0.5 },
  };

  const poleMat = new THREE.MeshStandardMaterial({ color: 0x6f533a, roughness: 0.84 });
  const mingFlagMat = new THREE.MeshStandardMaterial({
    color: 0xba3a2a,
    map: textures.canvasTent.map,
    bumpMap: textures.canvasTent.bumpMap,
    bumpScale: 0.015,
    roughness: 0.9,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  patchMainFlagMaterial(mingFlagMat, flagUniforms);

  const jinFlagMat = new THREE.MeshStandardMaterial({
    color: 0x4b7cb3,
    map: textures.canvasTent.map,
    bumpMap: textures.canvasTent.bumpMap,
    bumpScale: 0.015,
    roughness: 0.9,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  patchMainFlagMaterial(jinFlagMat, flagUniforms);

  const bannerSpecs = [
    { x: WORLD.vanguardCenter.x - 4, z: WORLD.vanguardCenter.z - 2, rot: 0.3, phase: 0.0, mat: mingFlagMat },
    { x: WORLD.campCenter.x - 2, z: WORLD.campCenter.z - 3, rot: 0.5, phase: 1.4, mat: mingFlagMat },
    { x: WORLD.jilinCliffCenter.x - 8, z: WORLD.jilinCliffCenter.z + 5, rot: 2.3, phase: 2.8, mat: jinFlagMat },
    { x: WORLD.jilinCliffCenter.x + 6, z: WORLD.jilinCliffCenter.z - 6, rot: 2.1, phase: 3.9, mat: jinFlagMat },
  ];

  const poleGeo = new THREE.CylinderGeometry(0.04, 0.06, 5.2, 8);
  const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, bannerSpecs.length);
  poleInst.castShadow = true;
  for (let i = 0; i < bannerSpecs.length; i++) {
    const b = bannerSpecs[i];
    const by = sampleTerrainHeight(b.x, b.z);
    dummy.position.set(b.x, by + 2.55, b.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    poleInst.setMatrixAt(i, dummy.matrix);

    const flagMesh = createWavingFlagMesh(b.phase, b.mat);
    flagMesh.position.set(b.x + 0.04, by + 4.35, b.z);
    flagMesh.rotation.y = b.rot;
    group.add(flagMesh);
  }
  poleInst.instanceMatrix.needsUpdate = true;
  group.add(poleInst);

  return { group, flagUniforms };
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

  const treeTransforms: { x: number; y: number; z: number; s: number; rot: number; pine: boolean }[] = [];
  let tries = 0;
  while (treeTransforms.length < 180 && tries < 2400) {
    tries++;
    const x = (rng() - 0.5) * (TRAINING_TERRAIN_SIZE - 16);
    const z = (rng() - 0.5) * (TRAINING_TERRAIN_SIZE - 16);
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
  const inTraining = getActiveScenario() === 'training';
  for (let i = 0; i < 140; i++) {
    const x = (rng() - 0.5) * (TRAINING_TERRAIN_SIZE - 14);
    const z = (rng() - 0.5) * (TRAINING_TERRAIN_SIZE - 14);
    if (inTraining && Math.abs(x) < 78 && Math.abs(z) < 56) continue;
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

function createJilinDryStoneGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(1.55, 0.82, 1.05, 2, 1, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = Math.sin(v.x * 3.7 + v.z * 2.9) * Math.cos(v.y * 4.1) * 0.14;
    v.x += n;
    v.z -= n * 0.8;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createFordRoadStakeGeometry(): THREE.BufferGeometry {
  const post = new THREE.CylinderGeometry(0.075, 0.105, 2.15, 5);
  post.translate(0, 1.02, 0);
  const pennant = new THREE.BoxGeometry(0.54, 0.2, 0.06);
  pennant.translate(0.28, 1.78, 0);
  const merged = mergeGeometries([post, pennant], false);
  post.dispose();
  pennant.dispose();
  if (!merged) throw new Error('Failed to merge ford stake geometry.');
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

function isNearSarhuFortificationOrClearZone(x: number, z: number): boolean {
  // 避让四座交互式明军营垒坐标，保证炮台射界与马道通畅
  if (Math.hypot(x + 234, z - 192) < 26) return true; // sarhu_east_palisade
  if (Math.hypot(x + 282, z - 168) < 16) return true; // sarhu_north_watchtower
  if (Math.hypot(x + 130, z + 24) < 24) return true; // suzi_ford_redoubt (-130, -24)
  if (Math.hypot(x - 36, z - 56) < 20) return true; // east_slope_redoubt
  if (Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z) < WORLD.campRadius + 10) {
    return true;
  }
  if (Math.hypot(x - WORLD.strandedWagonsCenter.x, z - WORLD.strandedWagonsCenter.z) < 28) {
    return true;
  }
  if (Math.hypot(x - WORLD.fushunGateCenter.x, z - WORLD.fushunGateCenter.z) < 22) {
    return true;
  }
  return false;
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
    if (isNearSarhuFortificationOrClearZone(x, z)) continue;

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
    if (isOnVanguardApproach(x, z) || isNearSarhuFortificationOrClearZone(x, z)) continue;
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
    cobInst.receiveShadow = true;
    for (let i = 0; i < cobbleMatrices.length; i++) {
      cobInst.setMatrixAt(i, cobbleMatrices[i]);
      cobInst.setColorAt(i, cobbleColors[i]);
    }
    cobInst.instanceMatrix.needsUpdate = true;
    if (cobInst.instanceColor) cobInst.instanceColor.needsUpdate = true;
    group.add(cobInst);
  }

  // 4. 辽东早春枯枝辽东栎/蒙古栎（DC 4 树干 + DC 5 枯枝微芽冠）& 5. 散生红松/油松（DC 6 树干 + DC 7 常绿针叶冠）
  const oakMatrices: THREE.Matrix4[] = [];
  const pineMatrices: THREE.Matrix4[] = [];
  for (let tries = 0; tries < 5600 && (oakMatrices.length < 400 || pineMatrices.length < 190); tries++) {
    const x = (rng() - 0.5) * (WORLD.size - 32);
    const z = (rng() - 0.5) * (WORLD.size - 32);
    if (sampleRiverSignedDist(x, z) < 13.0) continue;
    if (sarhuBaihuaCreekDist(x, z) < 5.0) continue;
    if (isOnVanguardApproach(x, z)) continue;
    if (isNearSarhuFortificationOrClearZone(x, z)) continue;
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
    if (isNearSarhuFortificationOrClearZone(x, z) && rng() > 0.12) continue;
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

  // 7. 吉林崖顶 1619 战时未完工干砌毛石胸墙基段与采石块堆 (DC 9)
  const stoneMatrices: THREE.Matrix4[] = [];
  const jx = WORLD.jilinCliffCenter.x;
  const jz = WORLD.jilinCliffCenter.z;
  for (let i = 0; i < 32; i++) {
    const t = i / 31;
    const ang = THREE.MathUtils.lerp(Math.PI * 0.48, Math.PI * 1.48, t);
    // 断续未完工干砌胸墙（留出缺口体现正在修筑中）
    if (i % 7 === 3) continue;
    const rad = 14.8 + (rng() - 0.5) * 0.9;
    const x = jx + Math.cos(ang) * rad;
    const z = jz + Math.sin(ang) * rad;
    const y = sampleTerrainHeight(x, z);
    dummy.position.set(x, y + 0.34, z);
    dummy.rotation.set((rng() - 0.5) * 0.14, -ang + Math.PI * 0.5, (rng() - 0.5) * 0.12);
    dummy.scale.set(0.95 + rng() * 0.35, 0.85 + rng() * 0.55, 0.9 + rng() * 0.3);
    dummy.updateMatrix();
    stoneMatrices.push(dummy.matrix.clone());
  }
  for (let i = 0; i < 18; i++) {
    const x = jx + (rng() - 0.5) * 16;
    const z = jz + (rng() - 0.5) * 16;
    const y = sampleTerrainHeight(x, z);
    dummy.position.set(x, y + 0.25, z);
    dummy.rotation.set((rng() - 0.5) * 0.4, rng() * Math.PI * 2, (rng() - 0.5) * 0.4);
    dummy.scale.set(0.65 + rng() * 0.5, 0.5 + rng() * 0.4, 0.65 + rng() * 0.5);
    dummy.updateMatrix();
    stoneMatrices.push(dummy.matrix.clone());
  }
  if (stoneMatrices.length > 0) {
    const stoneGeo = createJilinDryStoneGeometry();
    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0x7b756b,
      map: textures.gneissRock.map,
      bumpMap: textures.gneissRock.bumpMap,
      bumpScale: 0.28,
      roughness: 0.94,
    });
    const stoneInst = new THREE.InstancedMesh(stoneGeo, stoneMat, stoneMatrices.length);
    stoneInst.castShadow = true;
    stoneInst.receiveShadow = true;
    for (let i = 0; i < stoneMatrices.length; i++) {
      stoneInst.setMatrixAt(i, stoneMatrices[i]);
    }
    stoneInst.instanceMatrix.needsUpdate = true;
    group.add(stoneInst);
  }

  // 8. 明军先锋军道标木桩、三处涉渡浅滩路标与军营界桩 (DC 10，替代原 24 个零散 Mesh)
  const stakeMatrices: THREE.Matrix4[] = [];
  const stakeColors: THREE.Color[] = [];
  const pushStake = (x: number, z: number, rotY: number, isFord: boolean) => {
    const y = sampleTerrainHeight(x, z);
    dummy.position.set(x, Math.max(WORLD.waterLevel - 0.1, y) - 0.08, z);
    dummy.rotation.set((rng() - 0.5) * 0.08, rotY, (rng() - 0.5) * 0.08);
    dummy.scale.setScalar(isFord ? 1.08 : 0.86);
    dummy.updateMatrix();
    stakeMatrices.push(dummy.matrix.clone());
    if (isFord) {
      colTmp.setHex(0xd9ad5b);
    } else {
      colTmp.setHex(0xa34334);
    }
    stakeColors.push(colTmp.clone());
  };

  for (const fc of [
    { ...getConfluenceFordCenter(), r: WORLD.suziConfluenceFord.radius },
    { ...getSouthSuziFordCenter(), r: WORLD.suziSouthFord.radius },
    { ...getHunNorthFordCenter(), r: WORLD.hunNorthFord.radius },
  ]) {
    for (let k = 0; k < 4; k++) {
      const ang = (k / 4) * Math.PI * 2 + 0.4;
      pushStake(fc.x + Math.cos(ang) * (fc.r * 0.82), fc.z + Math.sin(ang) * (fc.r * 0.82), ang, true);
    }
  }
  const roadPaths = [WORLD.fushunNorthRoad, WORLD.fushunSouthRoad];
  for (const rp of roadPaths) {
    for (let i = 0; i < rp.length - 1; i++) {
      const a = rp[i];
      const b = rp[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      const mx = (a.x + b.x) * 0.5;
      const mz = (a.z + b.z) * 0.5;
      const yaw = Math.atan2(dx, dz);
      for (const side of [-1, 1]) {
        const sx = mx + nx * side * 7.2;
        const sz = mz + nz * side * 7.2;
        if (sampleRiverSignedDist(sx, sz) > 2.5) {
          pushStake(sx, sz, yaw + (side > 0 ? 0.4 : -0.4), false);
        }
      }
    }
  }
  if (stakeMatrices.length > 0) {
    const stakeGeo = createFordRoadStakeGeometry();
    const stakeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.woodBark.map,
      roughness: 0.9,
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

/** 6. 阶段四/五「明兵举火」火炬光晕与南岸萨尔浒大火（渡口标桩已合入 Stage 2 实例化地物） */
function buildFordsAndNightTorches(textures: AssetTextureSet): {
  group: THREE.Group;
  vanguardTorches: THREE.Sprite[];
  sarhuFireSprites: THREE.Sprite[];
  torchLight: THREE.PointLight;
  campFireLight: THREE.PointLight;
} {
  const group = new THREE.Group();
  group.name = 'fords_and_night_torches';

  // 「明兵举火」脉冲火光精灵（阶段四入夜时亮起）
  const vanguardTorches: THREE.Sprite[] = [];
  const torchOffsets = [
    [-12, -26],
    [4, -18],
    [-6, -4],
    [10, 12],
    [-14, 18],
    [18, -10],
    [16, 4],
    [0, 28],
    [2, -40],
  ];
  for (const [ox, oz] of torchOffsets) {
    const tx = WORLD.vanguardCenter.x + ox;
    const tz = WORLD.vanguardCenter.z + oz;
    const ty = sampleTerrainHeight(tx, tz) + 2.4;
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: textures.glowSprite,
        color: 0xff8c2b,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    sp.position.set(tx, ty, tz);
    sp.scale.setScalar(5.5);
    sp.visible = false;
    group.add(sp);
    vanguardTorches.push(sp);
  }

  // 南岸萨尔浒山大营陷落冲天火光（阶段四后期亮起）
  const sarhuFireSprites: THREE.Sprite[] = [];
  const campOffsets = [
    [-6, -6],
    [6, 4],
    [0, -10],
    [-10, 8],
  ];
  for (const [ox, oz] of campOffsets) {
    const sx = WORLD.campCenter.x + ox;
    const sz = WORLD.campCenter.z + oz;
    const sy = sampleTerrainHeight(sx, sz) + 3.2;
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: textures.glowSprite,
        color: 0xff6218,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    sp.position.set(sx, sy, sz);
    sp.scale.setScalar(14.0);
    sp.visible = false;
    group.add(sp);
    sarhuFireSprites.push(sp);
  }

  const torchLight = new THREE.PointLight(0xff8e36, 0, 145, 1.35);
  torchLight.position.set(
    WORLD.vanguardCenter.x,
    sampleTerrainHeight(WORLD.vanguardCenter.x, WORLD.vanguardCenter.z) + 12,
    WORLD.vanguardCenter.z,
  );
  group.add(torchLight);

  const campFireLight = new THREE.PointLight(0xff5b1a, 0, 165, 1.25);
  campFireLight.position.set(
    WORLD.campCenter.x,
    sampleTerrainHeight(WORLD.campCenter.x, WORLD.campCenter.z) + 14,
    WORLD.campCenter.z,
  );
  group.add(campFireLight);

  return { group, vanguardTorches, sarhuFireSprites, torchLight, campFireLight };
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

  const camps = buildPalisadesAndCampProps(tex, rng);
  root.add(camps.group);

  const stage2Scenery = buildSarhuStage2Scenery(tex, rng);
  root.add(stage2Scenery);

  const mountains = buildDistantMountainRing(WORLD.half);
  root.add(mountains);

  const torches = buildFordsAndNightTorches(tex);
  root.add(torches.group);

  scene.add(root);

  const iceDummy = new THREE.Object3D();
  const colDaySky = new THREE.Color('#c2c8cc');
  const colSandSky = new THREE.Color('#9e8865');
  const colNightSky = new THREE.Color('#192230');
  const colSunDay = new THREE.Color('#ffe4bc');
  const colSunSand = new THREE.Color('#d9a466');
  const colSunNight = new THREE.Color('#6b82aa');
  const tmpColor = new THREE.Color();

  const update = (timeSec: number): void => {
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

    // 2. GPU 主旗波浪 + 水面细波顺浑河西流漂移
    river.waterBump.offset.set(-timeSec * 0.018, timeSec * 0.014);
    camps.flagUniforms.uFlagTime.value = timeSec;

    // 3. 火炬轻微摇曳
    if (torches.vanguardTorches[0]?.visible) {
      for (let i = 0; i < torches.vanguardTorches.length; i++) {
        const sp = torches.vanguardTorches[i];
        const pulse = 0.88 + Math.sin(timeSec * 8.5 + i * 1.7) * 0.14;
        sp.scale.setScalar(5.8 * pulse);
      }
      for (let i = 0; i < torches.sarhuFireSprites.length; i++) {
        const sp = torches.sarhuFireSprites[i];
        const pulse = 0.9 + Math.sin(timeSec * 6.2 + i * 2.1) * 0.18;
        sp.scale.setScalar(15.5 * pulse);
      }
    }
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
      // 960m 大地图雾距后移，入夜保留清晰战术轮廓避免黑雾吞没阵型（S4）
      lights.scene.fog.density =
        0.00085 + windSandIntensity * 0.0012 + nightTorchIntensity * 0.00045;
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

    camps.flagUniforms.uFlagWind.value = 0.45 + windSandIntensity * 0.95;

    const torchVisible = nightTorchIntensity > 0.05;
    for (const sp of torches.vanguardTorches) {
      sp.visible = torchVisible;
      sp.material.opacity = nightTorchIntensity * 0.82;
    }
    for (const sp of torches.sarhuFireSprites) {
      sp.visible = torchVisible;
      sp.material.opacity = nightTorchIntensity * 0.9;
    }
    torches.torchLight.intensity = nightTorchIntensity * 4.2;
    torches.campFireLight.intensity = nightTorchIntensity * 6.0;
  };

  const dispose = (): void => {
    river.waterBump.dispose();
    disposeGroupResources(scene, root);
  };

  return {
    terrainMesh,
    group: root,
    update,
    applyStageAtmosphere,
    dispose,
  };
}

/** 构造独立「辽东演武校场 · 攻寨教学」3D 训练场环境（开阔平缓、无河冰夜战干扰） */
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

  // 2. 西侧明军点将台与旗帜、东侧敌军木寨木栅与账幕
  const propsGroup = new THREE.Group();
  propsGroup.name = 'training_props';
  const dummy = new THREE.Object3D();

  const timberMat = new THREE.MeshStandardMaterial({
    color: 0xbcb09c,
    map: tex.woodBark.map,
    roughness: 0.92,
  });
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

  // 2B. 东侧敌军大型四门夯土重木城寨（56m 直径）：加高夯土垣基 + 内侧栈道与女墙垛口 + 重檐西门箭楼 + 三侧门楼 + 外插拒马尖桩
  const logMerged = createSharpenedLogGeometry();

  const logMatrices: THREE.Matrix4[] = [];
  const logColors: THREE.Color[] = [];
  const railMatrices: THREE.Matrix4[] = [];
  const baseCol = new THREE.Color();
  const campX = TRAINING_WORLD.enemyCampCenter.x;
  const campZ = TRAINING_WORLD.enemyCampCenter.z;

  const pushEarthArcSegment = (
    ax: number,
    az: number,
    bx: number,
    bz: number,
    topW: number,
    botW: number,
    topH: number,
    bury = 1.25,
  ): void => {
    const ya = sampleTerrainHeight(ax, az);
    const yb = sampleTerrainHeight(bx, bz);
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    const tx = dx / len;
    const tz = dz / len;
    const tw = topW * 0.5;
    const bw = botW * 0.5;
    const axE = ax - tx * 0.55;
    const azE = az - tz * 0.55;
    const bxE = bx + tx * 0.55;
    const bzE = bz + tz * 0.55;
    const v = [
      [axE + nx * bw, ya - bury, azE + nz * bw],
      [axE - nx * bw, ya - bury, azE - nz * bw],
      [axE + nx * tw, ya + topH, azE + nz * tw],
      [axE - nx * tw, ya + topH, azE - nz * tw],
      [bxE + nx * bw, yb - bury, bzE + nz * bw],
      [bxE - nx * bw, yb - bury, bzE - nz * bw],
      [bxE + nx * tw, yb + topH, bzE + nz * tw],
      [bxE - nx * tw, yb + topH, bzE - nz * tw],
    ];
    const pos: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const tri = (i0: number, i1: number, i2: number, s0: number, s1: number, s2: number) => {
      for (const idx of [i0, i1, i2]) pos.push(v[idx][0], v[idx][1], v[idx][2]);
      uv.push(0, 0, 1, 0, 1, 1);
      for (const sh of [s0, s1, s2]) {
        col.push(
          THREE.MathUtils.lerp(0.36, 0.55, sh),
          THREE.MathUtils.lerp(0.30, 0.45, sh),
          THREE.MathUtils.lerp(0.24, 0.34, sh),
        );
      }
    };
    tri(3, 2, 6, 1, 1, 1);
    tri(3, 6, 7, 1, 1, 1);
    tri(0, 4, 6, 0, 0, 1);
    tri(0, 6, 2, 0, 1, 1);
    tri(1, 3, 7, 0, 1, 1);
    tri(1, 7, 5, 0, 1, 0);
    tri(0, 2, 3, 0, 1, 1);
    tri(0, 3, 1, 0, 1, 0);
    tri(4, 5, 7, 0, 0, 1);
    tri(4, 7, 6, 0, 1, 1);
    const eg = new THREE.BufferGeometry();
    eg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    eg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    eg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    eg.computeVertexNormals();
    fortEarthParts.push(eg);
  };

  const addPalisadeArcLogs = (
    cx: number,
    cz: number,
    startAng: number,
    endAng: number,
    rad: number,
    stepLen: number,
    scaleMul: number,
    withEarthAndRampart = false,
  ): void => {
    const arcLen = Math.abs(endAng - startAng) * rad;
    const count = Math.max(14, Math.floor(arcLen / stepLen));
    const wallTopH = 1.95 * scaleMul;
    for (let i = 0; i <= count; i++) {
      const angle = THREE.MathUtils.lerp(startAng, endAng, i / count);
      const r = rad + (rng() - 0.5) * 0.32;
      const x = cx + Math.cos(angle) * r;
      const z = cz + Math.sin(angle) * r;
      const y = sampleTerrainHeight(x, z);
      dummy.position.set(x, y + (withEarthAndRampart ? 1.15 : -0.1), z);
      dummy.rotation.set((rng() - 0.5) * 0.06, rng() * Math.PI * 2, (rng() - 0.5) * 0.06);
      const th = (0.98 + rng() * 0.24) * scaleMul;
      const h = (1.14 + rng() * 0.24) * scaleMul;
      dummy.scale.set(th, h, th);
      dummy.updateMatrix();
      logMatrices.push(dummy.matrix.clone());
      const shade = 0.76 + rng() * 0.24;
      baseCol.setRGB(shade, shade * 0.94, shade * 0.86);
      logColors.push(baseCol.clone());

      // 外围斜插防御尖桩（贴夯土基脚，防踩踏木栅）
      if (withEarthAndRampart && i % 2 === 0) {
        const sx = cx + Math.cos(angle) * (rad + 2.35);
        const sz = cz + Math.sin(angle) * (rad + 2.35);
        const sy = sampleTerrainHeight(sx, sz);
        dummy.position.set(sx, sy - 0.15, sz);
        dummy.rotation.set(0.32, -angle + Math.PI * 0.5, 0, 'YXZ');
        dummy.scale.set(0.75, 0.82, 0.75);
        dummy.updateMatrix();
        logMatrices.push(dummy.matrix.clone());
        logColors.push(baseCol.clone());
      }

      if (i > 0 && i % 4 === 0) {
        const prevAngle = THREE.MathUtils.lerp(startAng, endAng, (i - 4) / count);
        const midAng = (angle + prevAngle) * 0.5;
        const mx = cx + Math.cos(midAng) * rad;
        const mz = cz + Math.sin(midAng) * rad;
        const my = sampleTerrainHeight(mx, mz);
        const segW = Math.abs(angle - prevAngle) * rad * 1.08;
        for (const railY of withEarthAndRampart ? [1.75 * scaleMul, 2.55 * scaleMul] : [1.45 * scaleMul]) {
          dummy.position.set(mx, my + railY, mz);
          dummy.rotation.set(0, -midAng, 0);
          dummy.scale.set(0.22, 0.22, segW);
          dummy.updateMatrix();
          railMatrices.push(dummy.matrix.clone());
        }
        if (withEarthAndRampart) {
          const ax = cx + Math.cos(prevAngle) * rad;
          const az = cz + Math.sin(prevAngle) * rad;
          const bx = cx + Math.cos(angle) * rad;
          const bz = cz + Math.sin(angle) * rad;
          pushEarthArcSegment(ax, az, bx, bz, 2.6, 5.1, wallTopH, 1.25);

          // 内侧马道栈道平台 + 支撑柱 + 女墙木垛口
          const dirX = Math.cos(midAng);
          const dirZ = Math.sin(midAng);
          const walkX = cx + dirX * (rad - 1.55);
          const walkZ = cz + dirZ * (rad - 1.55);
          const walkY = sampleTerrainHeight(walkX, walkZ) + wallTopH;
          pushTimberBox(fortTimberParts, 2.35, 0.22, segW + 0.35, walkX, walkY - 0.05, walkZ, -midAng);
          pushTimberCyl(fortTimberParts, 0.11, 0.13, wallTopH + 0.35, 6, cx + dirX * (rad - 2.35), walkY - (wallTopH + 0.35) * 0.5, cz + dirZ * (rad - 2.35));
          // 外缘胸墙木垛
          const parapetX = cx + dirX * (rad + 0.55);
          const parapetZ = cz + dirZ * (rad + 0.55);
          pushTimberBox(fortTimberParts, 0.42, 0.92, segW * 0.58, parapetX, walkY + 0.55, parapetZ, -midAng);
        }
      }
    }
  };

  for (const arc of TRAINING_WORLD.enemyCampPalisadeArcs) {
    addPalisadeArcLogs(campX, campZ, arc.startAngle, arc.endAngle, arc.radius, 0.44, 1.18, true);
  }
  // 西侧明军营盘后缘夯土防御矮墙与木栅（严禁挡住前方步骑演武场地）
  addPalisadeArcLogs(baseX, baseZ, Math.PI - 0.72, Math.PI + 0.72, 22, 0.5, 0.98, false);
  for (let i = 0; i < 6; i++) {
    const a0 = THREE.MathUtils.lerp(Math.PI - 0.72, Math.PI + 0.72, i / 6);
    const a1 = THREE.MathUtils.lerp(Math.PI - 0.72, Math.PI + 0.72, (i + 1) / 6);
    pushEarthArcSegment(
      baseX + Math.cos(a0) * 22,
      baseZ + Math.sin(a0) * 22,
      baseX + Math.cos(a1) * 22,
      baseZ + Math.sin(a1) * 22,
      1.8,
      3.4,
      0.95,
      1.0,
    );
  }

  const logInst = new THREE.InstancedMesh(logMerged, timberMat, logMatrices.length);
  logInst.castShadow = true;
  logInst.receiveShadow = true;
  for (let i = 0; i < logMatrices.length; i++) {
    logInst.setMatrixAt(i, logMatrices[i]);
    logInst.setColorAt(i, logColors[i]);
  }
  logInst.instanceMatrix.needsUpdate = true;
  if (logInst.instanceColor) logInst.instanceColor.needsUpdate = true;
  propsGroup.add(logInst);

  const railGeo = new THREE.BoxGeometry(1, 1, 1);
  if (railMatrices.length > 0) {
    const railInst = new THREE.InstancedMesh(railGeo, woodCrateMat, railMatrices.length);
    railInst.castShadow = true;
    for (let i = 0; i < railMatrices.length; i++) {
      railInst.setMatrixAt(i, railMatrices[i]);
    }
    railInst.instanceMatrix.needsUpdate = true;
    propsGroup.add(railInst);
  }

  // 共享战旗与铁器/火炭/屋檐材质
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

  const jinFlagMat = new THREE.MeshStandardMaterial({
    color: 0x4b7cb3,
    map: tex.canvasTent.map,
    bumpMap: tex.canvasTent.bumpMap,
    bumpScale: 0.015,
    roughness: 0.9,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  patchMainFlagMaterial(jinFlagMat, flagUniforms);

  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x5d4935,
    map: tex.woodBark.map,
    roughness: 0.95,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x3b3e42,
    roughness: 0.58,
    metalness: 0.65,
  });
  const emberMat = new THREE.MeshStandardMaterial({
    color: 0xd9581a,
    emissive: 0xff6b1a,
    emissiveIntensity: 1.4,
    roughness: 0.8,
  });

  // 2B-2. 西门重檐过街箭楼牌坊 + 夯土石敦敌台 + 三座侧门木构门阙（下方 18.7m 宽畅通无阻）
  const gateTowerCoords: { x: number; z: number }[] = [];
  for (const ang of [-2.80, 2.80]) {
    const gx = campX + Math.cos(ang) * TRAINING_WORLD.enemyCampRadius;
    const gz = campZ + Math.sin(ang) * TRAINING_WORLD.enemyCampRadius;
    const gy = sampleTerrainHeight(gx, gz);
    gateTowerCoords.push({ x: gx, z: gz });

    // 门侧夯土墩基与厚重门柱
    pushEarthBox(4.2, 3.6, 4.4, gx, gy + 1.0, gz, 0, 0.48);
    pushTimberCyl(fortTimberParts, 0.32, 0.38, 5.6, 8, gx, gy + 2.6, gz);
    // 敞开停驻门侧的包铁重木门扇（仅占门墩边缘，绝不挡西正门通道）
    const leafOffsetZ = gz < 0 ? 1.55 : -1.55;
    pushTimberBox(fortTimberParts, 3.1, 3.2, 0.28, gx + 1.35, gy + 1.6, gz + leafOffsetZ, gz < 0 ? 0.24 : -0.24);
    pushTimberBox(fortIronParts, 3.0, 0.22, 0.34, gx + 1.35, gy + 2.4, gz + leafOffsetZ, gz < 0 ? 0.24 : -0.24);
    pushTimberBox(fortIronParts, 3.0, 0.22, 0.34, gx + 1.35, gy + 0.9, gz + leafOffsetZ, gz < 0 ? 0.24 : -0.24);

    const tower = buildTimberWatchtower(woodCrateMat, roofMat, jinFlagMat, ang + 1.1, 1.16);
    tower.position.set(gx + 0.7, gy + 0.85, gz + (gz < 0 ? -1.45 : 1.45));
    propsGroup.add(tower);
  }
  if (gateTowerCoords.length === 2) {
    const gA = gateTowerCoords[0];
    const gB = gateTowerCoords[1];
    const gSpan = Math.hypot(gB.x - gA.x, gB.z - gA.z);
    const midX = (gA.x + gB.x) * 0.5;
    const midZ = (gA.z + gB.z) * 0.5;
    const midY = (sampleTerrainHeight(gA.x, gA.z) + sampleTerrainHeight(gB.x, gB.z)) * 0.5;
    // 高架过街栈桥（底部距地面 >5m，兵马战车畅通）+ 女墙垛口 + 重檐飞顶 + 两翼战旗匾额
    pushTimberBox(fortTimberParts, 3.4, 0.36, gSpan + 1.2, midX, midY + 5.35, midZ);
    pushTimberBox(fortTimberParts, 0.7, 0.52, gSpan + 2.0, midX - 0.15, midY + 5.05, midZ);
    for (let m = -4; m <= 4; m++) {
      pushTimberBox(fortTimberParts, 0.34, 0.92, 1.1, midX - 1.52, midY + 5.88, midZ + m * 2.0);
    }
    pushTimberBox(fortRoofParts, 4.4, 0.34, gSpan + 2.4, midX, midY + 6.95, midZ, 0, 0, -0.06);
    pushTimberBox(fortRoofParts, 2.8, 0.36, 9.6, midX, midY + 7.95, midZ);
    for (const px of [-3.4, 3.4]) {
      pushTimberCyl(fortTimberParts, 0.14, 0.16, 2.1, 6, midX, midY + 6.3, midZ + px);
    }

    const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.15, 5.2), jinFlagMat);
    plaque.position.set(midX - 0.25, midY + 6.1, midZ);
    plaque.castShadow = true;
    propsGroup.add(plaque);
  }

  // 北、南、东三座副门双柱横额门阙（严禁挡住通行通道）
  for (const [angA, angB] of [
    [-1.75, -1.39],
    [1.39, 1.75],
    [-0.22, 0.22],
  ]) {
    const ax = campX + Math.cos(angA) * TRAINING_WORLD.enemyCampRadius;
    const az = campZ + Math.sin(angA) * TRAINING_WORLD.enemyCampRadius;
    const bx = campX + Math.cos(angB) * TRAINING_WORLD.enemyCampRadius;
    const bz = campZ + Math.sin(angB) * TRAINING_WORLD.enemyCampRadius;
    const mx = (ax + bx) * 0.5;
    const mz = (az + bz) * 0.5;
    const my = sampleTerrainHeight(mx, mz);
    const span = Math.hypot(bx - ax, bz - az);
    const gateYaw = Math.atan2(bx - ax, bz - az);
    pushEarthBox(2.6, 2.4, 2.6, ax, sampleTerrainHeight(ax, az) + 0.6, az, 0, 0.48);
    pushEarthBox(2.6, 2.4, 2.6, bx, sampleTerrainHeight(bx, bz) + 0.6, bz, 0, 0.48);
    pushTimberCyl(fortTimberParts, 0.24, 0.28, 4.6, 7, ax, sampleTerrainHeight(ax, az) + 2.2, az);
    pushTimberCyl(fortTimberParts, 0.24, 0.28, 4.6, 7, bx, sampleTerrainHeight(bx, bz) + 2.2, bz);
    pushTimberBox(fortTimberParts, 0.65, 0.44, span + 1.2, mx, my + 4.55, mz, gateYaw);
    pushTimberBox(fortRoofParts, 2.1, 0.3, span + 1.8, mx, my + 5.05, mz, gateYaw);
  }

  // 四角望楼 + 明军营盘后翼双望楼
  for (const [tx, tz, ph] of [
    [campX - 18, campZ - 21, 0.4],
    [campX + 19, campZ - 20, 1.7],
    [campX + 19, campZ + 20, 2.9],
    [campX - 18, campZ + 21, 4.1],
  ]) {
    const tw = buildTimberWatchtower(woodCrateMat, roofMat, jinFlagMat, ph, 1.0);
    tw.position.set(tx, sampleTerrainHeight(tx, tz), tz);
    propsGroup.add(tw);
  }
  for (const [tx, tz, ph] of [
    [baseX - 10, baseZ - 17, 0.8],
    [baseX - 10, baseZ + 17, 2.4],
  ]) {
    const tw = buildTimberWatchtower(woodCrateMat, roofMat, mingFlagMat, ph, 0.96);
    tw.position.set(tx, sampleTerrainHeight(tx, tz), tz);
    propsGroup.add(tw);
  }

  // 东寨外西北/西南两翼拒马鹿角（严控在侧翼，留空西正面驰道大门）
  for (const ang of [-2.52, -2.24, -1.96, 1.96, 2.24, 2.52]) {
    const ax = campX + Math.cos(ang) * (TRAINING_WORLD.enemyCampRadius + 3.4);
    const az = campZ + Math.sin(ang) * (TRAINING_WORLD.enemyCampRadius + 3.4);
    const ab = buildAbatisCluster(woodCrateMat);
    ab.position.set(ax, sampleTerrainHeight(ax, az), az);
    ab.rotation.y = -ang + Math.PI * 0.5;
    propsGroup.add(ab);
  }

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

  // 2D. 双方中军大帐 + 成片士兵营帐群 + 篝火兵器架辎重马厩（中央校场夺旗区保持开阔交战）
  const canvasMat = new THREE.MeshStandardMaterial({
    color: 0xd6cebc,
    map: tex.canvasTent.map,
    roughness: 0.94,
    side: THREE.DoubleSide,
  });
  const tentGeo = createCampTentGeometry();

  // 东寨敌军中军大帐 (67, 0) 夯土帅台 + 明军大营中军大帐 (-72, 0)
  const jinTentBaseY = sampleTerrainHeight(campX + 15, campZ);
  pushEarthBox(8.6, 1.25, 10.6, campX + 15, jinTentBaseY + 0.15, campZ, 0, 0.48);
  pushTimberBox(fortTimberParts, 7.8, 0.2, 9.8, campX + 15, jinTentBaseY + 0.8, campZ);
  const jinCmdTent = buildGrandCommandTent(canvasMat, jinFlagMat, woodCrateMat, 1.72);
  jinCmdTent.position.set(campX + 15, jinTentBaseY + 0.8, campZ);
  jinCmdTent.rotation.y = -Math.PI * 0.5;
  propsGroup.add(jinCmdTent);

  // 合批输出夯土墙基、加固木构栈道与垛口、门楼屋顶与包铁零件（仅 4 次 Draw Call）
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

  const mingCmdTent = buildGrandCommandTent(canvasMat, mingFlagMat, woodCrateMat, 1.56);
  mingCmdTent.position.set(baseX - 13, sampleTerrainHeight(baseX - 13, baseZ) - 0.15, baseZ);
  mingCmdTent.rotation.y = Math.PI * 0.5;
  propsGroup.add(mingCmdTent);

  const tentSpecs = [
    // 明军大营南北营帐 (6 座)
    { x: baseX - 9, z: -11, rot: 0.25, sc: 1.05, shade: [0.95, 0.92, 0.88] },
    { x: baseX - 1, z: -13, rot: 0.1, sc: 1.0, shade: [0.9, 0.88, 0.84] },
    { x: baseX + 7, z: -12, rot: -0.15, sc: 0.98, shade: [0.94, 0.9, 0.84] },
    { x: baseX - 9, z: 11, rot: -0.25, sc: 1.05, shade: [0.95, 0.92, 0.88] },
    { x: baseX - 1, z: 13, rot: -0.1, sc: 1.0, shade: [0.91, 0.87, 0.82] },
    { x: baseX + 7, z: 12, rot: 0.15, sc: 0.98, shade: [0.93, 0.9, 0.86] },
    // 东侧敌军木寨南北双列营帐 (10 座)
    { x: campX - 12, z: -15, rot: -0.2, sc: 1.05, shade: [0.85, 0.87, 0.92] },
    { x: campX - 4, z: -18, rot: 0.05, sc: 1.12, shade: [0.82, 0.85, 0.9] },
    { x: campX + 5, z: -17, rot: 0.25, sc: 1.08, shade: [0.87, 0.88, 0.9] },
    { x: campX + 13, z: -14, rot: 2.35, sc: 1.02, shade: [0.84, 0.86, 0.89] },
    { x: campX + 19, z: -9, rot: 1.75, sc: 1.0, shade: [0.86, 0.88, 0.91] },
    { x: campX - 12, z: 15, rot: 0.2, sc: 1.05, shade: [0.86, 0.87, 0.91] },
    { x: campX - 4, z: 18, rot: -0.05, sc: 1.12, shade: [0.83, 0.85, 0.89] },
    { x: campX + 5, z: 17, rot: -0.25, sc: 1.08, shade: [0.88, 0.88, 0.9] },
    { x: campX + 13, z: 14, rot: -2.35, sc: 1.02, shade: [0.84, 0.86, 0.9] },
    { x: campX + 19, z: 9, rot: -1.75, sc: 1.0, shade: [0.85, 0.87, 0.9] },
  ];
  const tentInst = new THREE.InstancedMesh(tentGeo, canvasMat, tentSpecs.length);
  tentInst.castShadow = true;
  tentInst.receiveShadow = true;
  for (let i = 0; i < tentSpecs.length; i++) {
    const tp = tentSpecs[i];
    dummy.position.set(tp.x, sampleTerrainHeight(tp.x, tp.z) - 0.15, tp.z);
    dummy.rotation.set(0, tp.rot, 0);
    dummy.scale.setScalar(tp.sc);
    dummy.updateMatrix();
    tentInst.setMatrixAt(i, dummy.matrix);
    baseCol.setRGB(tp.shade[0], tp.shade[1], tp.shade[2]);
    tentInst.setColorAt(i, baseCol);
  }
  tentInst.instanceMatrix.needsUpdate = true;
  if (tentInst.instanceColor) tentInst.instanceColor.needsUpdate = true;
  propsGroup.add(tentInst);

  // 篝火盆（西明军营 2 处 + 东寨门内侧与大帐前 4 处）
  for (const [bx, bz] of [
    [baseX + 5, -7],
    [baseX + 5, 7],
    [campX - 21, -8],
    [campX - 21, 8],
    [campX + 7, -7],
    [campX + 7, 7],
  ]) {
    const br = buildCampBrazier(woodCrateMat, ironMat, emberMat);
    br.position.set(bx, sampleTerrainHeight(bx, bz), bz);
    propsGroup.add(br);
  }

  // 兵器架与拴马木栏
  for (const [rx, rz, rrot] of [
    [baseX + 2, -9.5, 0.3],
    [baseX + 2, 9.5, -0.3],
    [campX - 9, -12, 0.15],
    [campX - 9, 12, -0.15],
    [campX + 9, -10.5, -0.2],
    [campX + 9, 10.5, 0.2],
  ]) {
    const rk = buildWeaponRack(woodCrateMat, ironMat);
    rk.position.set(rx, sampleTerrainHeight(rx, rz), rz);
    rk.rotation.y = rrot;
    propsGroup.add(rk);
  }

  // 东寨北翼拴马木栏与草料堆
  const corralPostsGeo = new THREE.CylinderGeometry(0.08, 0.1, 1.25, 6);
  for (let i = 0; i < 4; i++) {
    const cx = campX - 7 + i * 3.2;
    const cz = campZ - 22.5;
    const cp = new THREE.Mesh(corralPostsGeo, woodCrateMat);
    cp.position.set(cx, sampleTerrainHeight(cx, cz) + 0.6, cz);
    cp.castShadow = true;
    propsGroup.add(cp);
  }
  const corralRail = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.1, 0.1), woodCrateMat);
  corralRail.position.set(campX - 2.2, sampleTerrainHeight(campX - 2.2, campZ - 22.5) + 0.95, campZ - 22.5);
  propsGroup.add(corralRail);

  const hayGeo = new THREE.CylinderGeometry(0.95, 1.1, 1.1, 8);
  for (const [hx, hz] of [
    [campX - 10, -21],
    [campX + 1, -21],
    [campX + 1, 20],
  ]) {
    const hay = new THREE.Mesh(hayGeo, strawMat);
    hay.position.set(hx, sampleTerrainHeight(hx, hz) + 0.52, hz);
    hay.castShadow = true;
    propsGroup.add(hay);
  }

  const crateGeo = new THREE.BoxGeometry(1.18, 0.88, 0.92);
  for (const [cx, cz] of [
    [baseX - 5, -7.5],
    [baseX - 3.6, -7.8],
    [baseX - 5, 7.5],
    [campX - 15, -13],
    [campX - 13.6, -13.2],
    [campX - 15, 13],
    [campX + 3, -13.5],
    [campX + 3, 13.5],
    [campX + 12, -8],
    [campX + 12, 8],
  ]) {
    const cr = new THREE.Mesh(crateGeo, woodCrateMat);
    cr.position.set(cx, sampleTerrainHeight(cx, cz) + 0.42, cz);
    cr.rotation.y = rng() * 0.8;
    cr.castShadow = true;
    propsGroup.add(cr);
  }

  // 2E. 西侧点将台双朱红旗 + 东侧敌寨中央动态夺旗杆与地面占领光环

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

  // 东侧敌寨中央主旗台 (48, 0)
  const campY = sampleTerrainHeight(campX, campZ);
  const campHolder = new THREE.Group();
  campHolder.position.set(campX, campY, campZ);
  const centerPoleGeo = new THREE.CylinderGeometry(0.06, 0.09, 6.4, 8);
  const centerPole = new THREE.Mesh(centerPoleGeo, poleMat);
  centerPole.position.y = 3.15;
  centerPole.castShadow = true;
  campHolder.add(centerPole);

  const enemyCampJinFlag = createWavingFlagMesh(2.6, jinFlagMat);
  enemyCampJinFlag.position.set(0.05, 5.4, 0);
  enemyCampJinFlag.rotation.y = Math.PI - 0.35;
  campHolder.add(enemyCampJinFlag);

  const enemyCampMingFlag = createWavingFlagMesh(1.1, mingFlagMat);
  enemyCampMingFlag.position.set(0.05, 2.2, 0);
  enemyCampMingFlag.rotation.y = 0.35;
  enemyCampMingFlag.visible = false;
  campHolder.add(enemyCampMingFlag);
  propsGroup.add(campHolder);

  // 地面占领边界光环与进度填充圆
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
    const p = clamp01(progress);
    if (captured || p >= 1) {
      enemyCampJinFlag.visible = false;
      enemyCampMingFlag.visible = true;
      enemyCampMingFlag.position.y = 5.4;
      capRingMat.color.setHex(0xcf4938);
      capFillMat.color.setHex(0xcf4938);
      capFillMat.opacity = 0.28;
      capFill.visible = true;
      capFill.scale.setScalar(1.0);
      return;
    }

    enemyCampJinFlag.visible = p < 0.85;
    enemyCampJinFlag.position.y = THREE.MathUtils.lerp(5.4, 1.8, p);
    if (p > 0.5) {
      enemyCampMingFlag.visible = true;
      enemyCampMingFlag.position.y = THREE.MathUtils.lerp(1.9, 5.4, (p - 0.5) * 2);
    } else {
      enemyCampMingFlag.visible = false;
    }

    if (p > 0.01) {
      capRingMat.color.setHex(0xd9a74a);
      capFillMat.color.setHex(0xd9a74a);
      capFillMat.opacity = 0.2 + p * 0.14;
      capFill.visible = true;
      capFill.scale.setScalar(Math.max(0.05, p));
    } else {
      capRingMat.color.setHex(0x5c8ec7);
      capFill.visible = false;
    }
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
