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
  isCampaignResidualIceSuppressed,
  isInRiverFord,
  isOnJilinCliff,
  isOnVanguardApproach,
  SARHU_OPENING,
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
import { injectValleyHeightFogShader, type SkyAtmosphereOverrides } from './atmosphereAndPost';

import { createCampaignLandmarks, type CampaignPointVisualState } from './campaignLandmarks';
import {
  buildCampaignEnvP1,
  getEnvP1DryFieldCenters,
  type CampaignEnvP1Handle,
} from './campaignEnvP1';
import { LEVEL1_CAPTURE_POINTS } from '../shared/level1Campaign';
import {
  campaignWoodsHash,
  isCampaignFringeWoods,
  isCampaignMarchClearing,
} from '../shared/campaignBattlefieldWoods';

const TRAINING_TERRAIN_SIZE = 360;
const TRAINING_TERRAIN_HALF = 180;

export interface SceneAtmosphereLights {
  scene: THREE.Scene;
  skyMat?: THREE.MeshBasicMaterial;
  skyUpdater?: (
    fogColor: THREE.Color,
    windSand: number,
    nightTorch: number,
    overrides?: SkyAtmosphereOverrides,
  ) => void;
  setNightGradeMix?: (nightMix: number) => void;
  baseEnvIntensity?: number;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  rimLight: THREE.DirectionalLight;
}

export interface BattlefieldEnv {
  terrainMesh: THREE.Object3D;
  group: THREE.Group;
  update(
    timeSec: number,
    campaignAct?: number,
    capturePoints?: readonly CampaignPointVisualState[],
    camPos?: THREE.Vector3,
  ): void;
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

  // 军行车辙土径（抚顺关来路、撤离轴）：双辙泥径读感加强（仍 colRoadRut #66513c，禁沥青灰黑）
  const roadDist = Math.min(
    distToPath(x, z, WORLD.fushunNorthRoad),
    distToPath(x, z, WORLD.fushunSouthRoad),
    distToPath(x, z, WORLD.withdrawalWaypoints),
  );
  if (roadDist < 9.0 && riverDist > 2.5) {
    const rutWave = Math.sin(roadDist * 2.2) * 0.5 + 0.5; // 双辙峰
    const roadFade = 1 - roadDist / 9.0;
    tmp.lerp(pal.colCampEarth, roadFade * 0.52);
    if (roadDist < 5.2) {
      tmp.lerp(pal.colRoadRut, (1 - roadDist / 5.2) * (0.36 + rutWave * 0.4));
    }
  }

  // P1 旱地/垄斑：屯落·渡口·料场周边枯黄越冬地（禁碧绿）
  if (riverDist > 3.0) {
    for (const c of getEnvP1DryFieldCenters()) {
      const dField = Math.hypot(x - c.x, z - c.z);
      if (dField >= c.radius) continue;
      const fade = 1 - dField / c.radius;
      const ridge =
        Math.sin(x * 0.55 + z * 0.38) * Math.cos(x * 0.27 - z * 0.21) * 0.5 + 0.5;
      tmp.lerp(pal.colOchre, fade * (0.2 + ridge * 0.2));
      tmp.lerp(pal.colDryGrass, fade * (0.16 + (1 - ridge) * 0.18));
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

  // 残雪不再涂白在顶点色上，改由 4 层 PBR 的 spring_snow 贴图（权重上限 0.45）承担。
  void snow;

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

const GNEISS_ROCK_SLOPE_TAN = Math.tan((26 * Math.PI) / 180); // ~0.4877 (≥26° 切片麻岩)

interface TerrainPbrLayerMaps {
  albedo: THREE.Texture;
  normal: THREE.Texture;
  orm: THREE.Texture;
}

interface TerrainPbrTextureBundle {
  mudWet: TerrainPbrLayerMaps;
  frozenGrass: TerrainPbrLayerMaps;
  springSnow: TerrainPbrLayerMaps;
  gneissRock: TerrainPbrLayerMaps;
}

let cachedTerrainPbrBundle: TerrainPbrTextureBundle | null = null;

function makeFallbackSolidTex(r: number, g: number, b: number, isSrgb: boolean): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function getTerrainPbrTextureBundle(): TerrainPbrTextureBundle {
  if (cachedTerrainPbrBundle) return cachedTerrainPbrBundle;
  const hasBrowser = typeof window !== 'undefined' && typeof document !== 'undefined';
  if (!hasBrowser) {
    cachedTerrainPbrBundle = {
      mudWet: {
        albedo: makeFallbackSolidTex(92, 82, 68, true),
        normal: makeFallbackSolidTex(128, 128, 255, false),
        orm: makeFallbackSolidTex(220, 175, 0, false),
      },
      frozenGrass: {
        albedo: makeFallbackSolidTex(138, 124, 92, true),
        normal: makeFallbackSolidTex(128, 128, 255, false),
        orm: makeFallbackSolidTex(235, 220, 0, false),
      },
      springSnow: {
        albedo: makeFallbackSolidTex(214, 222, 232, true),
        normal: makeFallbackSolidTex(128, 128, 255, false),
        orm: makeFallbackSolidTex(255, 210, 0, false),
      },
      gneissRock: {
        albedo: makeFallbackSolidTex(104, 102, 98, true),
        normal: makeFallbackSolidTex(128, 128, 255, false),
        orm: makeFallbackSolidTex(215, 210, 0, false),
      },
    };
    return cachedTerrainPbrBundle;
  }

  const loader = new THREE.TextureLoader();
  const loadLayer = (prefix: string): TerrainPbrLayerMaps => {
    const configure = (url: string, isSrgb: boolean): THREE.Texture => {
      const tex = loader.load(url);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 4;
      tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      return tex;
    };
    return {
      albedo: configure(`./textures/terrain/${prefix}_albedo.jpg`, true),
      normal: configure(`./textures/terrain/${prefix}_normal.jpg`, false),
      orm: configure(`./textures/terrain/${prefix}_orm.jpg`, false),
    };
  };

  cachedTerrainPbrBundle = {
    mudWet: loadLayer('mud_wet'),
    frozenGrass: loadLayer('frozen_grass'),
    springSnow: loadLayer('spring_snow'),
    gneissRock: loadLayer('gneiss_rock'),
  };
  return cachedTerrainPbrBundle;
}

/** 写入第一关 4 层 PBR splat 权重：(mud_wet, frozen_grass, spring_snow<=0.45, gneiss_rock@>=26°) */
function writeSarhuTerrainSplat(
  x: number,
  z: number,
  outSplats: Float32Array,
  idx4: number,
): void {
  const y = sampleTerrainHeight(x, z);
  const slope = sampleTerrainSlope(x, z);
  const snow = sampleSnowMask(x, z);
  const riverDist = sampleRiverSignedDist(x, z);
  const inFord = isInRiverFord(x, z);
  const baihuaDist = sarhuBaihuaCreekDist(x, z);
  const creekDist = distToPath(x, z, WORLD.midValleyCreek);
  const roadDist = Math.min(
    distToPath(x, z, WORLD.fushunNorthRoad),
    distToPath(x, z, WORLD.fushunSouthRoad),
    distToPath(x, z, WORLD.withdrawalWaypoints),
  );
  const patch =
    Math.sin(x * 0.032 + 1.2) * Math.cos(z * 0.028 - 0.7) * 0.5 +
    Math.sin((x + z) * 0.018) * 0.3 +
    0.5;

  // 1. 湿泥为底；riverDist < 12 湿泥权重抬升
  let wMud = 0.28 + clamp01(1 - patch) * 0.16;
  if (inFord || riverDist < 12.0) {
    const nearWater = clamp01(1 - Math.max(0, riverDist) / 12.0);
    wMud = Math.max(wMud, 0.48 + nearWater * 0.52);
    if (inFord) {
      // Ford wet-edge: keep mud dominant so pebble bars read against damp soil, not dry grass
      wMud = Math.max(wMud, 0.78);
    }
  }
  if (baihuaDist < 12.0 && riverDist > 4.0) {
    wMud = Math.max(wMud, 0.35 + (1 - baihuaDist / 12.0) * 0.5);
  }
  if (creekDist < 12.0 && riverDist > 6.0) {
    wMud = Math.max(wMud, 0.32 + (1 - creekDist / 12.0) * 0.42);
  }
  // P1 双辙泥径：sin(roadDist*2.2) 峰处抬 mud_wet，压枯草，禁第五层/沥青
  if (roadDist < 7.5 && riverDist > 2.5) {
    const rutWave = Math.sin(roadDist * 2.2) * 0.5 + 0.5;
    const rutBoost = (1 - roadDist / 7.5) * (0.28 + rutWave * 0.5);
    wMud = Math.max(wMud, 0.46 + rutBoost);
  }

  // 2. 坡地 / 主坪枯草抬升
  let wGrass = riverDist >= 4.0 ? 0.52 + clamp01(patch) * 0.36 : 0.06;
  if (riverDist < 12.0) {
    wGrass *= clamp01((riverDist - 2.0) / 10.0);
  }
  if (inFord) {
    wGrass *= 0.35;
  }
  // 车辙内枯草让位湿泥（双辙可读）
  if (roadDist < 7.5 && riverDist > 2.5) {
    const rutWave = Math.sin(roadDist * 2.2) * 0.5 + 0.5;
    const rutBoost = (1 - roadDist / 7.5) * (0.28 + rutWave * 0.5);
    wGrass *= 1 - Math.min(0.72, rutBoost * 0.85);
  }
  // P1 旱地垄斑：屯落/渡口/料场周边抬 frozen_grass
  if (riverDist > 3.5 && !inFord) {
    let dryBoost = 0;
    for (const c of getEnvP1DryFieldCenters()) {
      const dField = Math.hypot(x - c.x, z - c.z);
      if (dField >= c.radius) continue;
      const fade = 1 - dField / c.radius;
      const ridge =
        Math.sin(x * 0.55 + z * 0.38) * Math.cos(x * 0.27 - z * 0.21) * 0.5 + 0.5;
      dryBoost = Math.max(dryBoost, fade * (0.22 + ridge * 0.2));
    }
    if (dryBoost > 0) {
      wGrass = Math.max(wGrass, 0.55 + dryBoost);
      // 旱地略压泥，但不吃车辙泥径
      if (roadDist >= 7.5) {
        wMud *= 1 - dryBoost * 0.35;
      }
    }
  }

  // 3. 凹洼 / 背阴残雪薄斑，权重硬上限 0.45，禁止整坡盖白
  let wSnow = 0;
  if (snow > 0.06 && slope < GNEISS_ROCK_SLOPE_TAN && y > 8.5) {
    const shadeMask = clamp01((y - 8.5) / 14.0);
    wSnow = Math.min(0.45, snow * shadeMask * 0.45);
  }

  // 4. 坡度 ≥ 26° 切片麻岩（陡坡 triplanar）
  let wRock = 0;
  if (slope >= GNEISS_ROCK_SLOPE_TAN * 0.82 || isOnJilinCliff(x, z)) {
    wRock = clamp01(
      (slope - GNEISS_ROCK_SLOPE_TAN * 0.82) / (GNEISS_ROCK_SLOPE_TAN * 0.24),
    );
    if (slope >= GNEISS_ROCK_SLOPE_TAN || isOnJilinCliff(x, z)) {
      wRock = Math.max(wRock, 0.88);
    }
    wMud *= 1 - wRock * 0.82;
    wGrass *= 1 - wRock * 0.9;
    wSnow *= 1 - wRock * 0.92;
  }

  const sum = wMud + wGrass + wSnow + wRock || 1;
  outSplats[idx4] = wMud / sum;
  outSplats[idx4 + 1] = wGrass / sum;
  outSplats[idx4 + 2] = Math.min(0.45, wSnow / sum);
  outSplats[idx4 + 3] = wRock / sum;
}

/** 单测/调试：采样 P0 四层 splat（键序 mud_wet|frozen_grass|spring_snow|gneiss_rock） */
export function sampleSarhuTerrainSplatWeights(
  x: number,
  z: number,
): { mud: number; grass: number; snow: number; rock: number } {
  const buf = new Float32Array(4);
  writeSarhuTerrainSplat(x, z, buf, 0);
  return { mud: buf[0], grass: buf[1], snow: buf[2], rock: buf[3] };
}

/**
 * 1. 构建 960m×960m 4×4=16 块分块地形网格（每块 240m，64×64 分段，按块视锥裁剪）+ 1020m 渲染裙边
 */
function buildSarhuTerrainChunks(_textures: AssetTextureSet): THREE.Group {
  const terrainGroup = new THREE.Group();
  terrainGroup.name = 'sarhu_terrain_chunks';

  // 单套 MeshStandardMaterial（1 draw pass，4 层 ambientCG 2K PBR，UV repeat 32，陡坡 gneiss triplanar + 河谷指数高度雾）
  const mat = createPbrTerrainMaterial(WORLD.size, true);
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
      const splats = new Float32Array(pos.count * 4);

      for (let i = 0; i < pos.count; i++) {
        const wx = pos.getX(i) + centerX;
        const wz = pos.getZ(i) + centerZ;
        const h = sampleTerrainHeight(wx, wz);
        pos.setY(i, h);

        sampleTerrainNormalInto(wx, wz, nOut);
        norm.setXYZ(i, nOut.x, nOut.y, nOut.z);

        writeSarhuVertexColor(wx, wz, pal, colors, i * 3);
        writeSarhuTerrainSplat(wx, wz, splats, i * 4);
      }

      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.setAttribute('aTerrainSplat', new THREE.BufferAttribute(splats, 4));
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
    const splats: number[] = [];
    const indices: number[] = [];
    const cTmp = new Float32Array(3);
    const sTmp = new Float32Array(4);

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
        writeSarhuTerrainSplat(pt.x, pt.z, sTmp, 0);
        splats.push(sTmp[0], sTmp[1], sTmp[2], sTmp[3]);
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
    sGeo.setAttribute('aTerrainSplat', new THREE.Float32BufferAttribute(splats, 4));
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

/**
 * 单套 4 层 ambientCG PBR 地形材质（1 draw pass，单套 MeshStandardMaterial，UV repeat 32，陡坡 triplanar 仅 gneiss，
 * ORM = R AO / G Roughness / B Metal=0，含河谷指数高度雾 onBeforeCompile）。
 */
function createPbrTerrainMaterial(
  worldSpan: number,
  enableValleyFog: boolean,
): THREE.MeshStandardMaterial {
  const pbr = getTerrainPbrTextureBundle();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1.0,
    metalness: 0.0,
  });

  const tileScale = 32.0 / Math.max(1, worldSpan);
  const valleyFogEnabled = { value: enableValleyFog ? 1.0 : 0.0 };

  mat.customProgramCacheKey = () =>
    enableValleyFog ? 'sarhu_terrain_pbr4_vfog_v3' : 'training_terrain_pbr4_v3';
  mat.onBeforeCompile = (shader) => {
    injectValleyHeightFogShader(shader, valleyFogEnabled);
    shader.uniforms.uTerrainTileScale = { value: tileScale };
    shader.uniforms.uMudAlbedo = { value: pbr.mudWet.albedo };
    shader.uniforms.uMudNormal = { value: pbr.mudWet.normal };
    shader.uniforms.uMudOrm = { value: pbr.mudWet.orm };
    shader.uniforms.uGrassAlbedo = { value: pbr.frozenGrass.albedo };
    shader.uniforms.uGrassNormal = { value: pbr.frozenGrass.normal };
    shader.uniforms.uGrassOrm = { value: pbr.frozenGrass.orm };
    shader.uniforms.uSnowAlbedo = { value: pbr.springSnow.albedo };
    shader.uniforms.uSnowNormal = { value: pbr.springSnow.normal };
    shader.uniforms.uSnowOrm = { value: pbr.springSnow.orm };
    shader.uniforms.uRockAlbedo = { value: pbr.gneissRock.albedo };
    shader.uniforms.uRockNormal = { value: pbr.gneissRock.normal };
    shader.uniforms.uRockOrm = { value: pbr.gneissRock.orm };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 aTerrainSplat;
varying vec4 vTerrainSplat;
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vTerrainSplat = aTerrainSplat;
vTerrainWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
vTerrainWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uTerrainTileScale;
uniform sampler2D uMudAlbedo;
uniform sampler2D uMudNormal;
uniform sampler2D uMudOrm;
uniform sampler2D uGrassAlbedo;
uniform sampler2D uGrassNormal;
uniform sampler2D uGrassOrm;
uniform sampler2D uSnowAlbedo;
uniform sampler2D uSnowNormal;
uniform sampler2D uSnowOrm;
uniform sampler2D uRockAlbedo;
uniform sampler2D uRockNormal;
uniform sampler2D uRockOrm;
varying vec4 vTerrainSplat;
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;

vec3 sampleTriplanarColor( sampler2D tex, vec3 wp, vec3 triW, float scale ) {
  return texture2D( tex, wp.yz * scale ).rgb * triW.x
       + texture2D( tex, wp.xz * scale ).rgb * triW.y
       + texture2D( tex, wp.xy * scale ).rgb * triW.z;
}

vec3 sampleTriplanarNormal( sampler2D tex, vec3 wp, vec3 triW, float scale ) {
  vec3 nx = texture2D( tex, wp.yz * scale ).xyz * 2.0 - 1.0;
  vec3 ny = texture2D( tex, wp.xz * scale ).xyz * 2.0 - 1.0;
  vec3 nz = texture2D( tex, wp.xy * scale ).xyz * 2.0 - 1.0;
  return normalize( nx * triW.x + ny * triW.y + nz * triW.z );
}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
vec2 pbrUv = vTerrainWorldPos.xz * uTerrainTileScale;
vec3 pbrWn = normalize( vTerrainWorldNormal );
vec4 pbrW = max( vTerrainSplat, vec4( 0.0 ) );
pbrW.z = min( pbrW.z, 0.45 );
float pbrSum = max( 1e-4, pbrW.x + pbrW.y + pbrW.z + pbrW.w );
pbrW /= pbrSum;

vec3 mudAlb = texture2D( uMudAlbedo, pbrUv ).rgb;
vec3 grassAlb = texture2D( uGrassAlbedo, pbrUv ).rgb * vec3( 1.12, 0.78, 0.48 );
vec3 snowAlb = texture2D( uSnowAlbedo, pbrUv ).rgb * vec3( 0.86, 0.89, 0.92 ); // dirty spring melt, not pure white

vec3 rockAlb = vec3( 0.0 );
vec3 rockOrm = vec3( 1.0, 0.85, 0.0 );
vec3 rockNrm = vec3( 0.0, 0.0, 1.0 );
if ( pbrW.w > 0.01 ) {
  vec3 triW = pow( abs( pbrWn ), vec3( 4.0 ) );
  triW /= max( 1e-4, triW.x + triW.y + triW.z );
  float rockScale = uTerrainTileScale * 1.35;
  rockAlb = sampleTriplanarColor( uRockAlbedo, vTerrainWorldPos, triW, rockScale );
  rockOrm = sampleTriplanarColor( uRockOrm, vTerrainWorldPos, triW, rockScale );
  rockNrm = sampleTriplanarNormal( uRockNormal, vTerrainWorldPos, triW, rockScale );
}

vec3 mudOrm = texture2D( uMudOrm, pbrUv ).rgb;
vec3 grassOrm = texture2D( uGrassOrm, pbrUv ).rgb;
vec3 snowOrm = texture2D( uSnowOrm, pbrUv ).rgb;

vec3 pbrAlbedo = mudAlb * pbrW.x + grassAlb * pbrW.y + snowAlb * pbrW.z + rockAlb * pbrW.w;
float pbrAo = clamp( mudOrm.r * pbrW.x + grassOrm.r * pbrW.y + snowOrm.r * pbrW.z + rockOrm.r * pbrW.w, 0.25, 1.0 );
float pbrRough = clamp( mudOrm.g * pbrW.x + grassOrm.g * pbrW.y + snowOrm.g * pbrW.z + rockOrm.g * pbrW.w, 0.28, 0.96 );
// Wet-edge: high mud splat reads damper / less chalky near riverbanks
pbrRough = mix( pbrRough, min( pbrRough, 0.40 ), clamp( pbrW.x * 1.2, 0.0, 1.0 ) * 0.58 );

// Canvas 程序底不再承担主视觉；顶点色仅作轻度宏观路迹/林下微调
diffuseColor.rgb = pbrAlbedo * mix( vec3( 1.0 ), vColor.rgb, 0.20 ) * mix( 0.62, 1.0, pbrAo );`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
roughnessFactor = pbrRough;`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
metalnessFactor = 0.0;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
vec3 nMud = texture2D( uMudNormal, pbrUv ).xyz * 2.0 - 1.0;
vec3 nGrass = texture2D( uGrassNormal, pbrUv ).xyz * 2.0 - 1.0;
vec3 nSnow = texture2D( uSnowNormal, pbrUv ).xyz * 2.0 - 1.0;
vec3 nBlend = normalize( nMud * pbrW.x + nGrass * pbrW.y + nSnow * pbrW.z + rockNrm * pbrW.w );
vec3 tViewX = normalize( ( viewMatrix * vec4( 1.0, 0.0, 0.0, 0.0 ) ).xyz );
vec3 tViewZ = normalize( ( viewMatrix * vec4( 0.0, 0.0, 1.0, 0.0 ) ).xyz );
normal = normalize( normal + ( tViewX * nBlend.x + tViewZ * nBlend.y ) * 0.95 );`,
      );
  };

  return mat;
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
  width = 1.9,
  height = 1.12,
): THREE.Mesh {
  const flagGeo = new THREE.PlaneGeometry(width, height, 12, 6);
  flagGeo.translate(width * 0.5, 0, 0);
  const phaseArr = new Float32Array(flagGeo.attributes.position.count);
  phaseArr.fill(phase);
  flagGeo.setAttribute('aFlagPhase', new THREE.BufferAttribute(phaseArr, 1));
  const flagMesh = new THREE.Mesh(flagGeo, mat);
  flagMesh.castShadow = true;
  flagMesh.userData.excludeFromAO = true;
  return flagMesh;
}

/** 2. 浑河—苏子河早春窄水 ribbon + 薄岸冰渣（非封河浮冰奇观） */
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
    const hw = sampleHunRiverHalfWidth(x) + 5.0; // P0: narrow ribbon, avoid reservoir-wide plastic band
    return { leftX: x, leftZ: cz + hw, rightX: x, rightZ: cz - hw };
  });

  const suziStartZ = WORLD.confluenceCenter.z - 16.0;
  const suziStrip = buildRiverRibbonStrip(64, (t) => {
    const z = THREE.MathUtils.lerp(suziStartZ, halfSpan, t);
    const cx = sampleSuziRiverCenterX(z);
    const hw = sampleSuziRiverHalfWidth(z) + 5.0;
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
    // Spec cold env #4A5D78 family — desaturated gray-blue, not tropical plastic cyan
    color: 0x4a5d78,
    bumpMap: waterBump,
    bumpScale: 0.18,
    roughness: 0.52,
    metalness: 0.04,
    transparent: true,
    opacity: 0.72, // shallows: riverbed / cobbles readable through surface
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
    color: 0x7c7b70,
    map: textures.terrainDiffuse,
    roughness: 0.72,
    metalness: 0.04,
  });

  // P0: thin bank ice crust / slush only — no drifting ice-floe spectacle
  const floes: IceFloeEntry[] = [];
  for (let i = 0; i < 14; i++) {
    const isHun = i < 9;
    const bankSide = rng() > 0.5 ? 1 : -1;
    floes.push({
      branch: isHun ? 'main' : 'west',
      coord: isHun ? -468 + rng() * 930 : -36 + rng() * 500,
      lateralFrac: bankSide * (0.78 + rng() * 0.18), // hug wet edge
      speed: 0.15 + rng() * 0.35, // nearly static bank crust
      rotY: rng() * Math.PI * 2,
      rotSpeed: (rng() - 0.5) * 0.04,
      sx: 0.45 + rng() * 0.55,
      sz: 0.35 + rng() * 0.5,
    });
  }

  const floeMesh = new THREE.InstancedMesh(floeGeo, floeMat, floes.length);
  floeMesh.receiveShadow = true;
  group.add(floeMesh);

  return { group, waterMat, waterBump, floeMesh, floes };
}

/** 4. 训练场专属围山林木与山石（仅用于 training 独立校场，第一关阶段 1 暂不铺成片草木） */
function buildForestAndRocks(
  textures: AssetTextureSet,
  rng: () => number,
  theme: 'sarhu' | 'training_overcast' = 'sarhu',
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'forest_and_rocks';
  const isOvercast = theme === 'training_overcast';

  const barkMat = new THREE.MeshStandardMaterial({
    color: isOvercast ? 0x5c5147 : 0xa69888,
    map: textures.woodBark.map,
    roughness: 0.94,
  });
  const deciduousMat = new THREE.MeshStandardMaterial({
    color: isOvercast ? 0x7d6752 : 0xcab99c,
    map: isOvercast ? textures.earlySpringOakTwigs : textures.deciduousFoliage,
    alphaTest: 0.34,
    roughness: 0.92,
    side: THREE.DoubleSide,
  });
  const pineMat = new THREE.MeshStandardMaterial({
    color: isOvercast ? 0x556c5e : 0x8ea68e,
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
  const inParadeGround = (x: number, z: number) =>
    inTraining &&
    Math.abs(x) <= TRAINING_WORLD.playableHalfX + (isOvercast ? 2 : 0) &&
    Math.abs(z) <= TRAINING_WORLD.playableHalfZ + (isOvercast ? 2 : 0);
  const targetTreeCount = isOvercast ? 340 : 180;
  const maxTreeTries = isOvercast ? 4200 : 2400;
  const treeTransforms: { x: number; y: number; z: number; s: number; rot: number; pine: boolean }[] = [];
  let tries = 0;
  while (treeTransforms.length < targetTreeCount && tries < maxTreeTries) {
    tries++;
    const x = (rng() - 0.5) * (TRAINING_TERRAIN_SIZE - 14);
    const z = (rng() - 0.5) * (TRAINING_TERRAIN_SIZE - 14);
    if (inParadeGround(x, z)) continue;
    if (sampleRiverSignedDist(x, z) < 7.5) continue;
    if (isOnVanguardApproach(x, z)) continue;
    if (isOvercast) {
      const dWest = Math.hypot(
        x - TRAINING_WORLD.mingBaseCenter.x,
        z - TRAINING_WORLD.mingBaseCenter.z,
      );
      if (dWest < 25) continue;
      if (distToPath(x, z, TRAINING_WORLD.drillRoad) < 14) continue;
      const onEastOrNorthRidge = x > 62 || z < -58 || z > 58;
      if (!isInForestZone(x, z) && !(onEastOrNorthRidge && rng() < 0.48) && rng() > 0.14) continue;
    } else if (!isInForestZone(x, z) && rng() > 0.1) {
      continue;
    }
    if (sampleTerrainSlope(x, z) > 0.54) continue;
    treeTransforms.push({
      x,
      y: sampleTerrainHeight(x, z),
      z,
      s: 0.9 + rng() * 0.75,
      rot: rng() * Math.PI * 2,
      pine: isOvercast ? rng() < 0.58 : rng() < 0.48,
    });
  }

  const trunkInst = new THREE.InstancedMesh(trunkGeo, barkMat, treeTransforms.length);
  const pineCards: THREE.Matrix4[] = [];
  const pineColors: THREE.Color[] = [];
  const decCards: THREE.Matrix4[] = [];
  const decColors: THREE.Color[] = [];
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();

  for (let i = 0; i < treeTransforms.length; i++) {
    const tr = treeTransforms[i];
    dummy.position.set(tr.x, tr.y - 0.15, tr.z);
    dummy.rotation.set(0, tr.rot, 0);
    dummy.scale.setScalar(tr.s);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);

    const snowTint = isOvercast ? clamp01((tr.y - 8.0) / 14.0) * 0.28 : 0;
    const shade = 0.84 + rng() * 0.28;

    if (tr.pine) {
      for (const tierY of [2.9, 4.4, 5.6]) {
        for (let k = 0; k < 2; k++) {
          dummy.position.set(tr.x, tr.y + tierY * tr.s, tr.z);
          dummy.rotation.set(0.18, tr.rot + k * Math.PI * 0.5, 0);
          dummy.scale.setScalar(tr.s * (1.28 - (tierY - 2.9) * 0.18));
          dummy.updateMatrix();
          pineCards.push(dummy.matrix.clone());
          if (isOvercast) {
            const frost = tierY > 5.0 ? snowTint * 1.15 : snowTint * 0.45;
            cTmp.setRGB(shade * 0.92 + frost, shade * 1.0 + frost, shade * 0.98 + frost * 1.15);
            pineColors.push(cTmp.clone());
          }
        }
      }
    } else {
      for (let k = 0; k < 2; k++) {
        dummy.position.set(tr.x, tr.y + 4.3 * tr.s, tr.z);
        dummy.rotation.set(0.1, tr.rot + k * Math.PI * 0.5, 0);
        dummy.scale.setScalar(tr.s * 1.15);
        dummy.updateMatrix();
        decCards.push(dummy.matrix.clone());
        if (isOvercast) {
          cTmp.setRGB(shade * 1.02, shade * 0.95, shade * 0.88);
          decColors.push(cTmp.clone());
        }
      }
    }
  }
  trunkInst.castShadow = true;
  trunkInst.receiveShadow = true;
  trunkInst.instanceMatrix.needsUpdate = true;
  group.add(trunkInst);

  if (pineCards.length > 0) {
    const pInst = new THREE.InstancedMesh(pineCardGeo, pineMat, pineCards.length);
    for (let i = 0; i < pineCards.length; i++) {
      pInst.setMatrixAt(i, pineCards[i]);
      if (isOvercast) pInst.setColorAt(i, pineColors[i]);
    }
    pInst.castShadow = true;
    pInst.userData.excludeFromAO = true;
    pInst.instanceMatrix.needsUpdate = true;
    if (pInst.instanceColor) pInst.instanceColor.needsUpdate = true;
    group.add(pInst);
  }
  if (decCards.length > 0) {
    const dInst = new THREE.InstancedMesh(decCardGeo, deciduousMat, decCards.length);
    for (let i = 0; i < decCards.length; i++) {
      dInst.setMatrixAt(i, decCards[i]);
      if (isOvercast) dInst.setColorAt(i, decColors[i]);
    }
    dInst.castShadow = true;
    dInst.userData.excludeFromAO = true;
    dInst.instanceMatrix.needsUpdate = true;
    if (dInst.instanceColor) dInst.instanceColor.needsUpdate = true;
    group.add(dInst);
  }

  // 山岩与片麻岩露头（InstancedMesh）
  let rockGeo: THREE.BufferGeometry;
  let rockMat: THREE.MeshStandardMaterial;
  if (isOvercast) {
    rockGeo = createGneissOutcropGeometry();
    rockMat = new THREE.MeshStandardMaterial({
      color: 0x6f757e,
      map: textures.gneissRock.map,
      bumpMap: textures.gneissRock.bumpMap,
      bumpScale: 0.34,
      roughnessMap: textures.gneissRock.roughnessMap,
      roughness: 0.92,
      flatShading: true,
    });
  } else {
    rockGeo = new THREE.IcosahedronGeometry(1.0, 1);
    const posAttr = rockGeo.attributes.position as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i);
      v.multiplyScalar(1 + Math.sin(v.x * 3.1) * Math.cos(v.y * 2.7) * 0.22);
      v.y *= 0.66;
      posAttr.setXYZ(i, v.x, v.y, v.z);
    }
    rockGeo.computeVertexNormals();
    rockMat = new THREE.MeshStandardMaterial({
      color: 0x76726a,
      map: textures.terrainDiffuse,
      roughness: 0.92,
      flatShading: true,
    });
  }

  const rockMatrices: THREE.Matrix4[] = [];
  const rockColors: THREE.Color[] = [];
  const rockAttempts = isOvercast ? 240 : 140;
  for (let i = 0; i < rockAttempts && rockMatrices.length < (isOvercast ? 165 : 140); i++) {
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
    dummy.position.set(x, y - 0.24, z);
    dummy.rotation.set((rng() - 0.5) * 0.4, rng() * Math.PI * 2, (rng() - 0.5) * 0.4);
    const baseS = isOvercast ? 0.85 + rng() * 2.2 : 0.7 + rng() * 1.9;
    dummy.scale.set(baseS, baseS * (0.65 + rng() * 0.45), baseS * (0.85 + rng() * 0.35));
    dummy.updateMatrix();
    rockMatrices.push(dummy.matrix.clone());
    if (isOvercast) {
      const tone = 0.76 + rng() * 0.32;
      cTmp.setRGB(tone * 0.96, tone * 0.99, tone * 1.05);
      rockColors.push(cTmp.clone());
    }
  }

  if (rockMatrices.length > 0) {
    const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockMatrices.length);
    rockInst.receiveShadow = true;
    rockInst.castShadow = true;
    for (let i = 0; i < rockMatrices.length; i++) {
      rockInst.setMatrixAt(i, rockMatrices[i]);
      if (isOvercast) rockInst.setColorAt(i, rockColors[i]);
    }
    rockInst.instanceMatrix.needsUpdate = true;
    if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
    group.add(rockInst);
  } else {
    rockGeo.dispose();
    rockMat.dispose();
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

function buildDistantMountainRing(
  terrainHalf = TRAINING_TERRAIN_HALF,
  theme: 'sarhu' | 'training_overcast' = 'sarhu',
  textures?: AssetTextureSet,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'distant_liaodong_snow_mountains';

  const isOvercast = theme === 'training_overcast';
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
      colBase: new THREE.Color(isOvercast ? '#384352' : '#6b6358'),
      colPeak: new THREE.Color(isOvercast ? '#7e8e9f' : '#9ca3a9'),
      colMist: new THREE.Color(isOvercast ? '#52647d' : '#8e9ba6'),
      snowStart: (isOvercast ? 32 : 42) * (scale > 1.5 ? 1.9 : 1.0),
      snowSpan: (isOvercast ? 24 : 28) * (scale > 1.5 ? 1.8 : 1.0),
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
      colBase: new THREE.Color(isOvercast ? '#3b495c' : '#5c6670'),
      colPeak: new THREE.Color(isOvercast ? '#96a6b8' : '#b6c3ce'),
      colMist: new THREE.Color(isOvercast ? '#52647d' : '#8d9ca9'),
      snowStart: (isOvercast ? 44 : 56) * (scale > 1.5 ? 1.8 : 1.0),
      snowSpan: (isOvercast ? 30 : 36) * (scale > 1.5 ? 1.8 : 1.0),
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
      colBase: new THREE.Color(isOvercast ? '#46586e' : '#738290'),
      colPeak: new THREE.Color(isOvercast ? '#90a2b6' : '#b6c5d2'),
      colMist: new THREE.Color(isOvercast ? '#52647d' : '#9cabba'),
      snowStart: (isOvercast ? 42 : 50) * (scale > 1.5 ? 1.8 : 1.0),
      snowSpan: (isOvercast ? 38 : 44) * (scale > 1.5 ? 1.8 : 1.0),
      excludeFromAO: true,
    }),
  );

  // 校场东侧/外围河谷低凹雾带（贴地软雾片，非体积光柱）
  if (isOvercast && textures) {
    const mistGeo = new THREE.PlaneGeometry(52, 22);
    const mistMat = new THREE.MeshBasicMaterial({
      map: textures.smokeSprite,
      color: 0x677e9c,
      transparent: true,
      opacity: 0.17,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mistCount = 26;
    const mistInst = new THREE.InstancedMesh(mistGeo, mistMat, mistCount);
    mistInst.name = 'training_valley_mist';
    mistInst.userData.excludeFromAO = true;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < mistCount; i++) {
      const t = i / (mistCount - 1);
      const ang = -0.95 + t * 1.9; // 聚焦东侧、东北与东南山麓
      const radius = 148 + (i % 3) * 26;
      const mx = Math.cos(ang) * radius;
      const mz = Math.sin(ang) * radius;
      const my = 6.5 + (i % 4) * 1.6;
      dummy.position.set(mx, my, mz);
      dummy.rotation.set(0, -ang + Math.PI * 0.5, 0);
      dummy.scale.set(0.95 + (i % 3) * 0.35, 0.8 + (i % 2) * 0.3, 1);
      dummy.updateMatrix();
      mistInst.setMatrixAt(i, dummy.matrix);
    }
    mistInst.instanceMatrix.needsUpdate = true;
    group.add(mistInst);
  }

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

export function buildSarhuStage2Scenery(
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
    outInst.name = 'sarhu_early_spring_outcrops';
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
  for (let i = 0; i < 5200 && talusMatrices.length < 520; i++) {
    let x: number;
    let z: number;
    if (i < 1600) {
      const a = rng() * Math.PI * 2;
      const focus = rng() < 0.5 ? LEVEL1_CAPTURE_POINTS[0] : LEVEL1_CAPTURE_POINTS[1];
      const r = 22 + rng() * 56;
      x = focus.x + Math.cos(a) * r;
      z = focus.z + Math.sin(a) * r;
    } else {
      x = (rng() - 0.5) * (WORLD.size - 32);
      z = (rng() - 0.5) * (WORLD.size - 32);
    }
    if (sampleRiverSignedDist(x, z) < 3.5) continue;
    if (isCampaignMarchClearing(x, z)) continue;
    const slope = sampleTerrainSlope(x, z);
    const nearSlope = slope >= 0.16 && slope <= 0.65;
    const nearMidFlank = Math.hypot(x - WORLD.southFlankMidSlopeCenter.x, z - WORLD.southFlankMidSlopeCenter.z) < 48;
    const nearTiebeiFoot = sarhuTiebeiRidgeDist(x, z) >= 24 && sarhuTiebeiRidgeDist(x, z) <= 68;
    const fringe = isCampaignFringeWoods(x, z);
    if (!nearSlope && !nearMidFlank && !nearTiebeiFoot && !fringe) continue;
    if (slope < 0.16 && rng() > 0.3) continue;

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
    talusInst.name = 'sarhu_early_spring_rocks';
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

  // 4. 辽东早春枯枝辽东栎/蒙古栎（DC 4 树干 + DC 5 枯枝微芽冠）& 5. 散生红松/油松（DC 6 树干 + DC 7 常绿针叶冠）
  const oakMatrices: THREE.Matrix4[] = [];
  const pineMatrices: THREE.Matrix4[] = [];
  const pushTreeAt = (x: number, z: number): boolean => {
    if (isCampaignMarchClearing(x, z)) return false;
    if (sampleRiverSignedDist(x, z) < 12.0) return false;
    if (sarhuBaihuaCreekDist(x, z) < 5.0) return false;
    const slope = sampleTerrainSlope(x, z);
    if (slope > 0.54) return false;
    const y = sampleTerrainHeight(x, z);
    // AD P0: near/mid evergreen ≤30% — prefer bare oak; never add trees to fix density
    const isPine = (y > 12.5 || slope > 0.24) ? rng() < 0.20 : rng() < 0.09;
    if (isPine && pineMatrices.length >= 140) return false;
    if (!isPine && oakMatrices.length >= 760) return false;
    dummy.position.set(x, y - 0.18, z);
    dummy.rotation.set((rng() - 0.5) * 0.1, rng() * Math.PI * 2, (rng() - 0.5) * 0.1);
    dummy.scale.setScalar(0.92 + rng() * 0.82);
    dummy.updateMatrix();
    if (isPine) pineMatrices.push(dummy.matrix.clone());
    else oakMatrices.push(dummy.matrix.clone());
    return true;
  };

  for (let tries = 0; tries < 7200 && (oakMatrices.length < 520 || pineMatrices.length < 90); tries++) {
    const x = (rng() - 0.5) * (WORLD.size - 32);
    const z = (rng() - 0.5) * (WORLD.size - 32);
    const inForest = isInForestZone(x, z);
    const nearTiebei = sarhuTiebeiRidgeDist(x, z) < 64 && !isOnJilinCliff(x, z);
    const nearSarhuOuter =
      Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z) > WORLD.campRadius + 16 &&
      Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z) < 135;
    const fringe = isCampaignFringeWoods(x, z);
    if (!inForest && !nearTiebei && !nearSarhuOuter && !fringe && rng() > 0.12) continue;
    if (fringe && campaignWoodsHash(x, z) < 0.28 && rng() > 0.55) continue;
    pushTreeAt(x, z);
  }

  // 主战场定向补种：渡口营/东坡外缘、涉渡接近地侧翼、河岸外缘、要隘后侧。
  const fordPt = LEVEL1_CAPTURE_POINTS[0];
  const passPt = LEVEL1_CAPTURE_POINTS[1];
  for (let tries = 0; tries < 5200 && (oakMatrices.length < 760 || pineMatrices.length < 140); tries++) {
    const pick = tries % 5;
    let x = 0;
    let z = 0;
    if (pick === 0) {
      const a = rng() * Math.PI * 2;
      const r = 24 + rng() * 42;
      x = fordPt.x + Math.cos(a) * r;
      z = fordPt.z + Math.sin(a) * r;
    } else if (pick === 1) {
      const a = rng() * Math.PI * 2;
      const r = 28 + rng() * 48;
      x = passPt.x + Math.cos(a) * r;
      z = passPt.z + Math.sin(a) * r;
    } else if (pick === 2) {
      const along = 18 + rng() * 170;
      const side = rng() < 0.5 ? -1 : 1;
      const lat = (SARHU_OPENING.approachHalfWidth + 8 + rng() * 62) * side;
      const ford = WORLD.suziConfluenceFord;
      x = ford.x + along * SARHU_OPENING.axisX + lat * SARHU_OPENING.perpX;
      z = ford.z + along * SARHU_OPENING.axisZ + lat * SARHU_OPENING.perpZ;
    } else if (pick === 3) {
      x = passPt.x + 20 + rng() * 52;
      z = passPt.z + (rng() - 0.5) * 70;
    } else {
      x = fordPt.x + (rng() - 0.55) * 90;
      z = fordPt.z + (rng() - 0.5) * 80;
    }
    if (!isCampaignFringeWoods(x, z) && campaignWoodsHash(x * 0.7, z * 0.7) > 0.42) continue;
    pushTreeAt(x, z);
  }

  const barkMat = new THREE.MeshStandardMaterial({
    color: 0x9b8e7e,
    map: textures.woodBark.map,
    roughness: 0.94,
  });

  if (oakMatrices.length > 0) {
    const oakTrunkGeo = createLiaodongOakTrunkGeometry();
    const oakTrunkInst = new THREE.InstancedMesh(oakTrunkGeo, barkMat, oakMatrices.length);
    oakTrunkInst.name = 'sarhu_early_spring_oak_trunks';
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
    oakCrownInst.name = 'sarhu_early_spring_oak_crowns';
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
    pineTrunkInst.name = 'sarhu_early_spring_pine_trunks';
    pineTrunkInst.castShadow = true;
    pineTrunkInst.receiveShadow = true;

    const pineBoughGeo = createCrossedPineBoughGeometry();
    const pineBoughMat = new THREE.MeshStandardMaterial({
      color: 0x5f6e60, // muted cold evergreen; avoid saturated summer green
      map: textures.pineFoliage,
      alphaTest: 0.36,
      roughness: 0.92,
      side: THREE.DoubleSide,
    });
    const pineBoughInst = new THREE.InstancedMesh(pineBoughGeo, pineBoughMat, pineMatrices.length);
    pineBoughInst.name = 'sarhu_early_spring_pine_crowns';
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
    if (isCampaignMarchClearing(x, z) && rng() > 0.18) continue;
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
    grassInst.name = 'sarhu_early_spring_dry_grass';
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

  // 10. 林缘灌木一层合批（仅 fringe woods，走同一套行军清空，>150m fade）。不提高乔木上限。
  const shrubMatrices: THREE.Matrix4[] = [];
  const shrubColors: THREE.Color[] = [];
  for (let i = 0; i < 1800 && shrubMatrices.length < 280; i++) {
    const x = (rng() - 0.5) * (WORLD.size - 48);
    const z = (rng() - 0.5) * (WORLD.size - 48);
    if (!isCampaignFringeWoods(x, z)) continue;
    if (isCampaignMarchClearing(x, z)) continue;
    if (isInRiverFord(x, z) || isOnJilinCliff(x, z)) continue;
    if (sampleRiverSignedDist(x, z) < 6.0) continue;
    const slope = sampleTerrainSlope(x, z);
    if (slope > COMBAT_MAIN_SLOPE) continue;
    const y = sampleTerrainHeight(x, z);
    dummy.position.set(x, y + 0.12, z);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    const s = 0.55 + rng() * 0.7;
    dummy.scale.set(s * (0.9 + rng() * 0.3), s * (0.55 + rng() * 0.35), s * (0.9 + rng() * 0.3));
    dummy.updateMatrix();
    shrubMatrices.push(dummy.matrix.clone());
    const tone = 0.72 + rng() * 0.28;
    colTmp.setRGB(tone * 0.62, tone * 0.66, tone * 0.52);
    shrubColors.push(colTmp.clone());
  }
  if (shrubMatrices.length > 0) {
    const shrubGeo = new THREE.SphereGeometry(0.85, 6, 4);
    shrubGeo.scale(1, 0.55, 1);
    const shrubMat = new THREE.MeshStandardMaterial({
      color: 0x6a6e58,
      map: textures.dryGrassTuft,
      alphaTest: 0.28,
      roughness: 0.96,
      side: THREE.DoubleSide,
    });
    shrubMat.customProgramCacheKey = () => 'sarhu_early_spring_shrub_dist_fade_v1';
    shrubMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec4 sWorldCenter = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
float sCamDist = length(cameraPosition - sWorldCenter.xyz);
float sFade = 1.0 - smoothstep(150.0, 232.0, sCamDist);
transformed *= sFade;`,
      );
    };
    const shrubInst = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubMatrices.length);
    shrubInst.name = 'sarhu_early_spring_shrubs';
    shrubInst.receiveShadow = true;
    shrubInst.userData.excludeFromAO = true;
    for (let i = 0; i < shrubMatrices.length; i++) {
      shrubInst.setMatrixAt(i, shrubMatrices[i]);
      shrubInst.setColorAt(i, shrubColors[i]);
    }
    shrubInst.instanceMatrix.needsUpdate = true;
    if (shrubInst.instanceColor) shrubInst.instanceColor.needsUpdate = true;
    group.add(shrubInst);
  }

  return group;
}

function disposeGroupResources(scene: THREE.Scene, root: THREE.Group): void {
  scene.remove(root);
  const disposedMats = new Set<THREE.Material>();
  root.traverse((obj) => {
    if (
      obj instanceof THREE.Mesh ||
      obj instanceof THREE.Line ||
      obj instanceof THREE.Sprite ||
      obj instanceof THREE.Points
    ) {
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

  const landmarks = createCampaignLandmarks(tex);
  root.add(landmarks.group);

  const stage2Scenery = buildSarhuStage2Scenery(tex, rng);
  root.add(stage2Scenery);

  // P1 环境挂组（占位可布局；glb 缺失静默保留占位；不进工事 batch / 不进 training）
  const envP1: CampaignEnvP1Handle = buildCampaignEnvP1(root);

  const mountains = buildDistantMountainRing(WORLD.half);
  root.add(mountains);

  scene.add(root);

  const iceDummy = new THREE.Object3D();
  const colDaySky = new THREE.Color('#8A9AA8');
  const colDayFog = new THREE.Color('#7E8C98');
  const colSandSky = new THREE.Color('#9e8865');
  const colNightSky = new THREE.Color('#192230');
  const colSunDay = new THREE.Color('#e8d6b4');
  const colSunSand = new THREE.Color('#d9a466');
  const colSunNight = new THREE.Color('#6b82aa');
  const tmpColor = new THREE.Color();
  const tmpFogColor = new THREE.Color();

  const update = (timeSec: number, campaignAct = 1, capturePoints: readonly CampaignPointVisualState[] = []): void => {
    landmarks.update(capturePoints, campaignAct, timeSec);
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
      if (isCampaignResidualIceSuppressed(x, z)) {
        iceDummy.scale.set(0, 0, 0);
      } else {
        iceDummy.scale.set(f.sx, 1, f.sz);
      }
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
    tmpFogColor.copy(colDayFog);
    if (windSandIntensity > 0) {
      tmpColor.lerp(colSandSky, windSandIntensity * 0.72);
      tmpFogColor.lerp(colSandSky, windSandIntensity * 0.72);
    }
    if (nightTorchIntensity > 0) {
      tmpColor.lerp(colNightSky, nightTorchIntensity * 0.92);
      tmpFogColor.lerp(colNightSky, nightTorchIntensity * 0.92);
    }

    if (lights.scene.background instanceof THREE.Texture) {
      lights.scene.backgroundIntensity = Math.max(
        0.2,
        0.85 * (1 - windSandIntensity * 0.16 - nightTorchIntensity * 0.68),
      );
    } else if (lights.scene.background instanceof THREE.Color) {
      lights.scene.background.copy(tmpColor);
    } else {
      lights.scene.background = tmpColor.clone();
    }
    if (lights.scene.fog instanceof THREE.FogExp2) {
      lights.scene.fog.color.copy(tmpFogColor);
      // 2026-12-05 制作人收光锁定：远距底雾 FogExp2 #7E8C98 density 0.00085
      lights.scene.fog.density =
        0.00085 + windSandIntensity * 0.0012 + nightTorchIntensity * 0.00045;
    }

    if (lights.skyUpdater) {
      lights.skyUpdater(tmpFogColor, windSandIntensity, nightTorchIntensity);
    } else if (lights.skyMat) {
      const skyBri = 1.0 - windSandIntensity * 0.18 - nightTorchIntensity * 0.62;
      lights.skyMat.color.setScalar(Math.max(0.28, skyBri));
    }

    lights.sunLight.color
      .copy(colSunDay)
      .lerp(colSunSand, windSandIntensity * 0.65)
      .lerp(colSunNight, nightTorchIntensity * 0.8);
    // 2026-12-05 制作人收光锁定（加曝前基线 ×0.95）：sun 2.30、hemi 0.55、rim 基值 0.59 / floor 0.62、env 0.52
    lights.sunLight.intensity = Math.max(
      0.68,
      2.30 * (1 - windSandIntensity * 0.28 - nightTorchIntensity * 0.62),
    );
    lights.hemiLight.color.set('#9eafbf');
    lights.hemiLight.groundColor.set('#4e4a44');
    lights.hemiLight.intensity = Math.max(0.32, 0.55 * (1 - nightTorchIntensity * 0.28));
    lights.rimLight.color.set('#7c96b2');
    lights.rimLight.intensity = Math.max(0.62, 0.59 * (1 + nightTorchIntensity * 0.58));
    lights.scene.environmentIntensity = Math.max(
      0.24,
      (lights.baseEnvIntensity ?? 0.52) *
        (1 - windSandIntensity * 0.22 - nightTorchIntensity * 0.48),
    );
    lights.setNightGradeMix?.(nightTorchIntensity);

  };

  const dispose = (): void => {
    landmarks.dispose();
    envP1.dispose();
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

/** 构造独立「辽东演武校场 · 千总会操」3D 训练场环境（ADR-053 阴天隔离 + 4 层 PBR 共享视觉，已移除正圆水洼） */
export function buildTrainingEnvironment(
  scene: THREE.Scene,
  textures?: AssetTextureSet,
): BattlefieldEnv {
  const tex = textures ?? getAssetTextures();
  const rng = makeRng(16190301);

  const root = new THREE.Group();
  root.name = 'training_ground_env';

  // 1. 演武校场原 380x380 小图地形网格（保持 playable 尺寸冻结，接 4 层 ambientCG PBR，移除正圆水洼）
  const terrainSpan = TRAINING_TERRAIN_SIZE + 20;
  const segments = 192;
  const geo = new THREE.PlaneGeometry(terrainSpan, terrainSpan, segments, segments);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const splats = new Float32Array(pos.count * 4);
  const pbrSplats = new Float32Array(pos.count * 4);

  const colFrozenEarth = new THREE.Color('#4f4940');
  const colDampGrass = new THREE.Color('#5a5547');
  const colWetMud = new THREE.Color('#302b26');
  const colRockSlope = new THREE.Color('#4b5057');
  const colSnow = new THREE.Color('#b4c2d3');
  const colCampEarth = new THREE.Color('#3f3831');
  const colForestHumus = new THREE.Color('#38362e');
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
    const mudWave =
      Math.sin(x * 0.11 - 0.8) * Math.cos(z * 0.13 + 1.4) * 0.5 +
      Math.sin(x * 0.043 + z * 0.061) * 0.32 +
      0.42;

    const inParade = Math.abs(x) <= 92 && Math.abs(z) <= 70;
    const roadDist = distToPath(x, z, TRAINING_WORLD.drillRoad);
    const laneDist = Math.min(Math.abs(z), Math.abs(z - 27), Math.abs(z + 27));
    const dWest = Math.hypot(
      x - TRAINING_WORLD.mingBaseCenter.x,
      z - TRAINING_WORLD.mingBaseCenter.z,
    );
    const dShed = Math.hypot(x - (TRAINING_WORLD.mingBaseCenter.x - 3), z + 16);
    const dCamp = Math.hypot(
      x - TRAINING_WORLD.enemyCampCenter.x,
      z - TRAINING_WORLD.enemyCampCenter.z,
    );

    // 湿泥权重：操练主道、点将台踏阶前、车营整备区及中区校场踏泥
    let wetMud = inParade ? clamp01(mudWave * 0.65) : clamp01((mudWave - 0.25) * 0.45);
    if (roadDist < 8.5) wetMud = Math.max(wetMud, (1 - roadDist / 8.5) * 0.92);
    if (inParade && laneDist < 5.5) wetMud = Math.max(wetMud, (1 - laneDist / 5.5) * 0.68);
    if (dWest < 22) wetMud = Math.max(wetMud, (1 - dWest / 22) * 0.88);
    if (dShed < 14) wetMud = Math.max(wetMud, (1 - dShed / 14) * 0.82);
    if (inCamp) wetMud = Math.max(wetMud, clamp01(1 - dCamp / (TRAINING_WORLD.enemyCampRadius + 5)) * 0.78);

    // 非圆形低洼潮湿噪声（已彻底删除正圆 heroPuddles 与水洼镜面高光）
    let dampBasin = 0;
    if (slope < 0.12 && dWest > 5.8 && inParade) {
      const basinNoise =
        Math.sin(x * 0.16 + 0.5) * Math.cos(z * 0.19 - 0.9) * 0.5 +
        Math.sin((x - z) * 0.085) * 0.5;
      if (basinNoise > 0.52) {
        dampBasin = clamp01((basinNoise - 0.52) * 2.2);
      }
    }

    // 斑驳残雪权重：克制点缀于场边与背阴处，PBR 权重硬上限 0.45
    let patchySnow = snow;
    if (inParade && slope < 0.22) {
      const edgeBias = clamp01(Math.max((Math.abs(x) - 52) / 42, (Math.abs(z) - 34) / 36));
      const northShade = clamp01((-z - 16) / 48) * 0.34;
      const daisNorthShade =
        x < -64 && x > -104 && z < -6 && z > -36 ? 0.42 : 0;
      const snowNoise =
        Math.sin(x * 0.13 + 2.3) * Math.cos(z * 0.14 - 1.1) * 0.5 +
        Math.cos(x * 0.065 - z * 0.075) * 0.35 +
        0.35;
      const centerSuppress = roadDist < 7.5 || dWest < 14 ? 0.12 : 1.0;
      patchySnow = Math.max(
        patchySnow,
        clamp01((edgeBias * 0.68 + northShade + daisNorthShade) * snowNoise * centerSuppress),
      );
    }
    patchySnow *= 1 - clamp01(dampBasin * 1.2);

    const rockMask = clamp01((slope - GNEISS_ROCK_SLOPE_TAN * 0.82) / (GNEISS_ROCK_SLOPE_TAN * 0.24));
    patchySnow *= 1 - rockMask * 0.85;

    // 顶点色仅作温和底色微调，主地表视觉交由 4 层 ambientCG PBR
    tmp.copy(colFrozenEarth).lerp(colDampGrass, clamp01(patch * 0.62));
    if (inForest) tmp.lerp(colForestHumus, 0.55);
    tmp.lerp(colCampEarth, clamp01(wetMud * 0.48));
    tmp.lerp(colWetMud, clamp01(wetMud * 0.56));
    if (rockMask > 0) tmp.lerp(colRockSlope, rockMask * 0.86);
    if (patchySnow > 0.02) tmp.lerp(colSnow, clamp01(patchySnow * 0.35));

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;

    const s4 = i * 4;
    splats[s4] = wetMud;
    splats[s4 + 1] = dampBasin;
    splats[s4 + 2] = patchySnow;
    splats[s4 + 3] = rockMask;

    const pMud = Math.max(0.22, wetMud + dampBasin * 0.35);
    const pGrass = Math.max(0.08, (1 - wetMud * 0.65) * (0.55 + patch * 0.35)) * (1 - rockMask * 0.85);
    const pSnow = Math.min(0.45, patchySnow * 0.45);
    const pRock = rockMask;
    const pSum = pMud + pGrass + pSnow + pRock || 1;
    pbrSplats[s4] = pMud / pSum;
    pbrSplats[s4 + 1] = pGrass / pSum;
    pbrSplats[s4 + 2] = Math.min(0.45, pSnow / pSum);
    pbrSplats[s4 + 3] = pRock / pSum;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aTrainSplat', new THREE.BufferAttribute(splats, 4));
  geo.setAttribute('aTerrainSplat', new THREE.BufferAttribute(pbrSplats, 4));
  geo.computeVertexNormals();

  const trainTimeUniform = { value: 0 };
  const terrainMesh = new THREE.Mesh(
    geo,
    createPbrTerrainMaterial(terrainSpan, false),
  );
  terrainMesh.name = 'training_terrain';
  terrainMesh.receiveShadow = true;
  terrainMesh.castShadow = false;
  root.add(terrainMesh);

  // 2. 西侧点将台、车营炮械整备区、火盆火把、木靶墙与旗海
  const propsGroup = new THREE.Group();
  propsGroup.name = 'training_props';
  const woodCrateMat = new THREE.MeshStandardMaterial({
    color: 0x5c4430,
    map: tex.woodBark.map,
    roughness: 0.9,
  });
  const earthBermMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.terrainDiffuse,
    vertexColors: true,
    roughness: 0.96,
  });
  const fortStoneMat = new THREE.MeshStandardMaterial({
    color: 0x727880,
    map: tex.gneissRock.map,
    bumpMap: tex.gneissRock.bumpMap,
    bumpScale: 0.25,
    roughnessMap: tex.gneissRock.roughnessMap,
    roughness: 0.9,
  });
  const fortRoofMat = new THREE.MeshStandardMaterial({
    color: 0x363d46,
    map: tex.woodBark.map,
    roughness: 0.88,
  });
  const fortIronMat = new THREE.MeshStandardMaterial({
    color: 0x3b4046,
    map: tex.darkIron.map,
    roughness: 0.44,
    metalness: 0.72,
  });
  const drumLacquerMat = new THREE.MeshStandardMaterial({
    color: 0x7d251d,
    map: tex.woodPolished.map,
    roughness: 0.62,
  });
  const drumHeadMat = new THREE.MeshStandardMaterial({
    color: 0xc8b896,
    map: tex.leather.map,
    roughness: 0.82,
  });

  const fortTimberParts: THREE.BufferGeometry[] = [];
  const fortRoofParts: THREE.BufferGeometry[] = [];
  const fortEarthParts: THREE.BufferGeometry[] = [];
  const fortStoneParts: THREE.BufferGeometry[] = [];
  const fortIronParts: THREE.BufferGeometry[] = [];
  const fortDrumParts: THREE.BufferGeometry[] = [];
  const fortDrumHeadParts: THREE.BufferGeometry[] = [];

  const normPropGeo = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
    const ng = g.index ? g.toNonIndexed() : g.clone();
    if (!ng.getAttribute('normal')) ng.computeVertexNormals();
    if (!ng.getAttribute('uv')) {
      ng.setAttribute(
        'uv',
        new THREE.BufferAttribute(new Float32Array(ng.getAttribute('position').count * 2), 2),
      );
    }
    for (const k of Object.keys(ng.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') ng.deleteAttribute(k);
    }
    return ng;
  };

  const pushTransformed = (
    bucket: THREE.BufferGeometry[],
    src: THREE.BufferGeometry,
    px: number,
    py: number,
    pz: number,
    rotY = 0,
    rotX = 0,
    rotZ = 0,
  ): void => {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(px, py, pz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ, 'YXZ')),
      new THREE.Vector3(1, 1, 1),
    );
    src.applyMatrix4(m);
    bucket.push(normPropGeo(src));
    src.dispose();
  };

  const pushBox = (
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
    pushTransformed(bucket, new THREE.BoxGeometry(w, h, d), px, py, pz, rotY, rotX, rotZ);
  };

  const pushCyl = (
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
    rotY = 0,
  ): void => {
    pushTransformed(
      bucket,
      new THREE.CylinderGeometry(rt, rb, h, segs),
      px,
      py,
      pz,
      rotY,
      rotX,
      rotZ,
    );
  };

  const pushEarthBox = (
    w: number,
    h: number,
    d: number,
    px: number,
    py: number,
    pz: number,
    shade = 0.42,
  ): void => {
    const b = new THREE.BoxGeometry(w, h, d);
    b.translate(px, py, pz);
    const nb = normPropGeo(b);
    b.dispose();
    const posAttr = nb.getAttribute('position');
    const colArr = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
      colArr[i * 3] = shade;
      colArr[i * 3 + 1] = shade * 0.91;
      colArr[i * 3 + 2] = shade * 0.80;
    }
    nb.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    fortEarthParts.push(nb);
  };

  // 2A. 西侧明军点将台（双层夯土片麻岩条石基座 + 木踏阶 + 四柱双檐点将亭 + 漆红战鼓）
  const baseX = TRAINING_WORLD.mingBaseCenter.x;
  const baseZ = TRAINING_WORLD.mingBaseCenter.z;
  const baseY = sampleTerrainHeight(baseX, baseZ);

  pushEarthBox(12.2, 1.35, 15.0, baseX, baseY + 0.15, baseZ, 0.36);
  pushEarthBox(7.4, 0.85, 9.2, baseX - 0.8, baseY + 1.15, baseZ, 0.41);
  // 石砌压边条石（明确呈现双层夯土石基轮廓）
  pushBox(fortStoneParts, 12.5, 0.32, 0.48, baseX, baseY + 0.74, baseZ - 7.35);
  pushBox(fortStoneParts, 12.5, 0.32, 0.48, baseX, baseY + 0.74, baseZ + 7.35);
  pushBox(fortStoneParts, 0.48, 0.32, 15.2, baseX - 6.0, baseY + 0.74, baseZ);
  pushBox(fortStoneParts, 0.48, 0.32, 5.4, baseX + 6.0, baseY + 0.74, baseZ - 4.9);
  pushBox(fortStoneParts, 0.48, 0.32, 5.4, baseX + 6.0, baseY + 0.74, baseZ + 4.9);
  pushBox(fortStoneParts, 7.6, 0.24, 0.4, baseX - 0.8, baseY + 1.50, baseZ - 4.5);
  pushBox(fortStoneParts, 7.6, 0.24, 0.4, baseX - 0.8, baseY + 1.50, baseZ + 4.5);
  pushBox(fortStoneParts, 0.4, 0.24, 9.4, baseX - 4.4, baseY + 1.50, baseZ);
  // 踏阶两侧斜向石护帮
  pushBox(fortStoneParts, 2.35, 0.64, 0.34, baseX + 5.15, baseY + 0.48, baseZ - 2.05, 0, 0, -0.32);
  pushBox(fortStoneParts, 2.35, 0.64, 0.34, baseX + 5.15, baseY + 0.48, baseZ + 2.05, 0, 0, -0.32);

  pushBox(fortTimberParts, 11.4, 0.22, 14.2, baseX, baseY + 0.86, baseZ);
  pushBox(fortTimberParts, 6.8, 0.22, 8.6, baseX - 0.8, baseY + 1.62, baseZ);
  for (let st = 0; st < 4; st++) {
    pushBox(fortTimberParts, 0.72, 0.24, 3.8, baseX + 5.75 - st * 0.52, baseY + 0.12 + st * 0.21, baseZ);
  }
  for (let i = -3; i <= 3; i++) {
    if (Math.abs(i) <= 1) continue;
    pushCyl(fortTimberParts, 0.09, 0.11, 0.95, 6, baseX + 5.5, baseY + 1.32, baseZ + i * 2.1);
  }
  // 前檐护栏横木
  pushBox(fortTimberParts, 0.14, 0.12, 4.4, baseX + 5.5, baseY + 1.72, baseZ - 4.35);
  pushBox(fortTimberParts, 0.14, 0.12, 4.4, baseX + 5.5, baseY + 1.72, baseZ + 4.35);

  // 四柱重檐披檐点将亭
  for (const px of [-3.6, 2.0]) {
    for (const pz of [-3.6, 3.6]) {
      pushCyl(fortTimberParts, 0.15, 0.18, 3.45, 8, baseX + px, baseY + 3.3, baseZ + pz);
    }
  }
  pushBox(fortTimberParts, 6.2, 0.28, 7.8, baseX - 0.8, baseY + 4.82, baseZ);
  const lowerRoof = new THREE.ConeGeometry(5.85, 1.35, 4);
  lowerRoof.rotateY(Math.PI * 0.25);
  lowerRoof.translate(baseX - 0.8, baseY + 5.42, baseZ);
  fortRoofParts.push(normPropGeo(lowerRoof));
  lowerRoof.dispose();
  const upperRoof = new THREE.ConeGeometry(4.15, 1.25, 4);
  upperRoof.rotateY(Math.PI * 0.25);
  upperRoof.translate(baseX - 0.8, baseY + 6.22, baseZ);
  fortRoofParts.push(normPropGeo(upperRoof));
  upperRoof.dispose();
  pushCyl(fortIronParts, 0.06, 0.14, 0.65, 8, baseX - 0.8, baseY + 6.95, baseZ);

  // 双漆红牛皮战鼓（木鼓架 + 红漆鼓身 + 鼓面 + 铁环）
  for (const dz of [-4.2, 4.2]) {
    const drumY = baseY + 1.82;
    pushBox(fortTimberParts, 0.96, 0.72, 0.14, baseX + 3.5, baseY + 1.24, baseZ + dz - 0.42);
    pushBox(fortTimberParts, 0.96, 0.72, 0.14, baseX + 3.5, baseY + 1.24, baseZ + dz + 0.42);
    pushBox(fortTimberParts, 0.78, 0.16, 0.92, baseX + 3.5, baseY + 1.12, baseZ + dz);
    pushCyl(fortDrumParts, 0.46, 0.46, 0.74, 12, baseX + 3.5, drumY, baseZ + dz, 0, Math.PI * 0.5);
    pushCyl(fortDrumHeadParts, 0.43, 0.43, 0.78, 12, baseX + 3.5, drumY, baseZ + dz, 0, Math.PI * 0.5);
    pushCyl(fortIronParts, 0.47, 0.47, 0.08, 12, baseX + 3.24, drumY, baseZ + dz, 0, Math.PI * 0.5);
    pushCyl(fortIronParts, 0.47, 0.47, 0.08, 12, baseX + 3.76, drumY, baseZ + dz, 0, Math.PI * 0.5);
  }

  // 2B. 西南车营佛郎机 / 虎蹲炮车教学整备区（仅限 training）
  const ordX = baseX - 3.0;
  const ordZ = baseZ - 16.0;
  const ordY = sampleTerrainHeight(ordX, ordZ);
  pushBox(fortTimberParts, 6.8, 0.18, 4.8, ordX, ordY + 0.09, ordZ);
  for (const px of [-2.9, 2.9]) {
    for (const pz of [-2.0, 2.0]) {
      pushCyl(fortTimberParts, 0.1, 0.12, 2.45, 6, ordX + px, ordY + 1.22, ordZ + pz);
    }
  }
  pushBox(fortRoofParts, 7.4, 0.22, 5.3, ordX, ordY + 2.48, ordZ, 0, 0.16, 0);

  const addSpokedWheel = (wx: number, wy: number, wz: number, radius: number): void => {
    const rim = new THREE.TorusGeometry(radius, 0.06, 6, 12);
    pushTransformed(fortIronParts, rim, wx, wy, wz, 0, 0, 0);
    pushCyl(fortTimberParts, 0.11, 0.11, 0.22, 8, wx, wy, wz, Math.PI * 0.5, 0, 0);
    for (let sp = 0; sp < 4; sp++) {
      const ang = (sp * Math.PI) / 4;
      pushBox(fortTimberParts, 0.065, radius * 1.9, 0.065, wx, wy, wz, 0, 0, ang);
    }
  };

  // 2 辆佛郎机偏厢炮车（辐条大轮 + 斜厢炮架 + 倾斜木防盾 + 铁箍子母炮管，面向东侧校场）
  const addFolangjiCart = (cx: number, cz: number, yaw = 0.08): void => {
    const cy = sampleTerrainHeight(cx, cz);
    const wheelR = 0.62;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const toW = (lx: number, lz: number) => ({
      x: cx + lx * cosY + lz * sinY,
      z: cz - lx * sinY + lz * cosY,
    });
    const wl = toW(0, -0.78);
    const wr = toW(0, 0.78);
    addSpokedWheel(wl.x, cy + wheelR, wl.z, wheelR);
    addSpokedWheel(wr.x, cy + wheelR, wr.z, wheelR);
    // 车轴与斜尾炮架
    pushCyl(fortTimberParts, 0.075, 0.075, 1.72, 8, cx, cy + wheelR, cz, Math.PI * 0.5, 0, yaw);
    const trail = toW(-0.85, 0);
    pushBox(fortTimberParts, 2.25, 0.2, 0.52, trail.x, cy + 0.48, trail.z, yaw, 0, 0.21);
    // 偏厢木护盾（带射孔缺口）
    const shield = toW(0.32, 0);
    pushBox(fortTimberParts, 0.12, 1.15, 1.24, shield.x, cy + 0.84, shield.z, yaw, 0, -0.18);
    // 佛郎机铁炮管 + 三道加强铁箍 + 尾部子铳槽块
    const brl = toW(0.45, 0);
    pushCyl(fortIronParts, 0.11, 0.155, 2.05, 10, brl.x, cy + 0.86, brl.z, 0, -Math.PI * 0.5 + 0.06, yaw);
    for (const ringOff of [-0.45, 0.05, 0.55]) {
      const rp = toW(0.45 + ringOff, 0);
      pushCyl(fortIronParts, 0.165, 0.165, 0.09, 10, rp.x, cy + 0.86 + ringOff * 0.06, rp.z, 0, -Math.PI * 0.5 + 0.06, yaw);
    }
    const breech = toW(-0.22, 0);
    pushBox(fortIronParts, 0.42, 0.24, 0.26, breech.x, cy + 0.82, breech.z, yaw);
  };

  addFolangjiCart(ordX + 0.6, ordZ - 0.5, 0.04);
  addFolangjiCart(ordX + 4.8, ordZ - 2.6, 0.14);

  // 1 门虎蹲炮教具（短粗铁箍炮管仰角 ~18° + 双铁抓爪前支腿 + 后驻锄）
  const hdX = ordX + 4.4;
  const hdZ = ordZ + 1.35;
  const hdY = sampleTerrainHeight(hdX, hdZ);
  pushCyl(fortIronParts, 0.13, 0.17, 1.22, 10, hdX + 0.12, hdY + 0.46, hdZ, 0, -Math.PI * 0.5 + 0.31, -0.08);
  pushCyl(fortIronParts, 0.185, 0.185, 0.09, 10, hdX + 0.32, hdY + 0.52, hdZ, 0, -Math.PI * 0.5 + 0.31, -0.08);
  pushCyl(fortIronParts, 0.04, 0.05, 0.62, 6, hdX + 0.38, hdY + 0.28, hdZ - 0.26, -0.26, -0.18);
  pushCyl(fortIronParts, 0.04, 0.05, 0.62, 6, hdX + 0.38, hdY + 0.28, hdZ + 0.26, 0.26, -0.18);
  pushBox(fortTimberParts, 0.72, 0.16, 0.48, hdX - 0.36, hdY + 0.12, hdZ, -0.08);

  // 备用铁弹垛、火药木箱与靠架备用轮
  pushBox(fortTimberParts, 0.95, 0.55, 0.65, ordX - 1.8, ordY + 0.44, ordZ + 1.45, 0.18);
  pushBox(fortTimberParts, 0.75, 0.46, 0.55, ordX - 0.85, ordY + 0.40, ordZ + 1.55, -0.12);
  for (const [bx, bz] of [
    [ordX + 1.9, ordZ + 1.6],
    [ordX + 2.24, ordZ + 1.6],
    [ordX + 2.07, ordZ + 1.9],
  ]) {
    const ball = new THREE.SphereGeometry(0.14, 8, 6);
    pushTransformed(fortIronParts, ball, bx, ordY + 0.28, bz);
  }
  const topBall = new THREE.SphereGeometry(0.14, 8, 6);
  pushTransformed(fortIronParts, topBall, ordX + 2.07, ordY + 0.49, ordZ + 1.7);

  // 2C. 东侧靶场木靶墙与南北演武草靶架
  const strawMat = new THREE.MeshStandardMaterial({ color: 0x9c8656, roughness: 0.96 });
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
  // 东侧演武木靶墙（x = 68）
  for (const tz of [-16, 0, 16]) {
    const ty = sampleTerrainHeight(68, tz);
    pushCyl(fortTimberParts, 0.07, 0.09, 2.1, 6, 68, ty + 1.0, tz - 1.1);
    pushCyl(fortTimberParts, 0.07, 0.09, 2.1, 6, 68, ty + 1.0, tz + 1.1);
    pushBox(fortTimberParts, 0.14, 1.35, 2.35, 68, ty + 1.28, tz);
  }

  // 2D. 铁火盆、松木火把与 #FF8C2A 动态暖橙点光池
  interface FireSourceDef {
    x: number;
    y: number;
    z: number;
    kind: 'brazier' | 'torch';
    heroPriority: number;
    baseIntensity: number;
    phase: number;
  }

  const fireSources: FireSourceDef[] = [];
  const registerBrazier = (
    fx: number,
    fz: number,
    heroPriority: number,
    baseIntensity: number,
    yOverride?: number,
  ): void => {
    const fy = yOverride ?? sampleTerrainHeight(fx, fz);
    // 锻铁三足与宽口盆体（合批进 fortIronParts）
    for (let leg = 0; leg < 3; leg++) {
      const ang = (leg * Math.PI * 2) / 3 + 0.4;
      const lx = fx + Math.cos(ang) * 0.32;
      const lz = fz + Math.sin(ang) * 0.32;
      pushCyl(fortIronParts, 0.04, 0.055, 0.66, 6, lx, fy + 0.3, lz, Math.sin(ang) * 0.25, -Math.cos(ang) * 0.25);
    }
    pushCyl(fortIronParts, 0.56, 0.28, 0.38, 10, fx, fy + 0.64, fz);
    pushCyl(fortIronParts, 0.59, 0.56, 0.08, 10, fx, fy + 0.84, fz);
    fireSources.push({
      x: fx,
      y: fy + 0.96,
      z: fz,
      kind: 'brazier',
      heroPriority,
      baseIntensity,
      phase: fireSources.length * 1.37,
    });
  };

  const registerTorch = (
    tx: number,
    tz: number,
    heroPriority: number,
    baseIntensity: number,
  ): void => {
    const ty = sampleTerrainHeight(tx, tz);
    pushCyl(fortTimberParts, 0.055, 0.075, 2.35, 6, tx, ty + 1.15, tz);
    pushCyl(fortIronParts, 0.13, 0.08, 0.24, 8, tx, ty + 2.38, tz);
    fireSources.push({
      x: tx,
      y: ty + 2.64,
      z: tz,
      kind: 'torch',
      heroPriority,
      baseIntensity,
      phase: fireSources.length * 1.61 + 0.5,
    });
  };

  // 点将台踏阶两侧、台上四角、炮械整备区与前线列阵火盆（注意避开队列出生站位）
  registerBrazier(baseX + 7.0, baseZ - 3.4, 24, 23);
  registerBrazier(baseX + 7.0, baseZ + 3.4, 24, 23);
  registerBrazier(baseX - 2.2, baseZ - 3.9, 14, 17, baseY + 1.72);
  registerBrazier(baseX - 2.2, baseZ + 3.9, 14, 17, baseY + 1.72);
  registerBrazier(ordX + 1.4, ordZ + 2.2, 20, 20);
  registerBrazier(-69.5, -13.5, 16, 18);
  registerBrazier(-69.5, 13.5, 16, 18);
  registerBrazier(-37.5, -14.2, 12, 17);
  registerBrazier(-37.5, 14.2, 12, 17);
  registerBrazier(-8.0, -16.5, 10, 16);
  registerBrazier(-8.0, 16.5, 10, 16);
  const { x: campX, z: campZ } = TRAINING_WORLD.enemyCampCenter;
  const campY = sampleTerrainHeight(campX, campZ);
  registerBrazier(campX - 0.8, campZ - 22.2, 8, 16);
  registerBrazier(campX - 0.8, campZ + 22.2, 8, 16);

  // 松木火把
  registerTorch(baseX + 5.8, baseZ - 6.8, 14, 13);
  registerTorch(baseX + 5.8, baseZ + 6.8, 14, 13);
  registerTorch(ordX - 2.8, ordZ - 3.2, 12, 13);
  registerTorch(-18, -33.2, 4, 11);
  registerTorch(-18, 33.2, 4, 11);
  registerTorch(18, -33.2, 4, 11);
  registerTorch(18, 33.2, 4, 11);
  registerTorch(campX + 1.5, campZ - 14.0, 6, 12);
  registerTorch(campX + 1.5, campZ + 14.0, 6, 12);

  // 炽热炭堆（InstancedMesh，1 DC）
  const coalGeo = new THREE.DodecahedronGeometry(0.32, 0);
  coalGeo.scale(1.0, 0.55, 1.0);
  const coalMat = new THREE.MeshStandardMaterial({
    color: 0x3b180c,
    emissive: 0xff6218,
    emissiveIntensity: 2.35,
    roughness: 0.72,
  });
  const coalInst = new THREE.InstancedMesh(coalGeo, coalMat, fireSources.length);
  coalInst.name = 'training_brazier_coals';
  const fireDummy = new THREE.Object3D();
  for (let i = 0; i < fireSources.length; i++) {
    const fs = fireSources[i];
    fireDummy.position.set(fs.x, fs.y - (fs.kind === 'brazier' ? 0.1 : 0.14), fs.z);
    const sc = fs.kind === 'brazier' ? 1.18 : 0.42;
    fireDummy.scale.set(sc, sc * 0.85, sc);
    fireDummy.rotation.set(0, fs.phase, 0);
    fireDummy.updateMatrix();
    coalInst.setMatrixAt(i, fireDummy.matrix);
  }
  coalInst.instanceMatrix.needsUpdate = true;
  propsGroup.add(coalInst);

  // 交叉火焰面（InstancedMesh + Additive glowSprite，1 DC，排除出 GTAO）
  const flamePlaneA = new THREE.PlaneGeometry(0.95, 1.35);
  flamePlaneA.translate(0, 0.45, 0);
  const flamePlaneB = new THREE.PlaneGeometry(0.95, 1.35);
  flamePlaneB.rotateY(Math.PI * 0.5);
  flamePlaneB.translate(0, 0.45, 0);
  const flameGeo = mergeGeometries([flamePlaneA, flamePlaneB], false)!;
  flamePlaneA.dispose();
  flamePlaneB.dispose();

  const flameMat = new THREE.MeshBasicMaterial({
    map: tex.glowSprite,
    color: 0xff8c2a,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const flameInst = new THREE.InstancedMesh(flameGeo, flameMat, fireSources.length);
  flameInst.name = 'training_brazier_flames';
  flameInst.userData.excludeFromAO = true;
  propsGroup.add(flameInst);

  const updateFlameMatrices = (timeSec: number): void => {
    for (let i = 0; i < fireSources.length; i++) {
      const fs = fireSources[i];
      const baseS = fs.kind === 'brazier' ? 1.15 : 0.62;
      const flicker =
        0.92 +
        0.14 * Math.sin(timeSec * 8.4 + fs.phase) +
        0.08 * Math.cos(timeSec * 14.3 + fs.phase * 1.7);
      fireDummy.position.set(fs.x, fs.y - 0.18, fs.z);
      fireDummy.rotation.set(0, fs.phase + Math.sin(timeSec * 2.1 + fs.phase) * 0.14, 0);
      fireDummy.scale.set(baseS * (0.94 + flicker * 0.08), baseS * flicker * 1.16, baseS * (0.94 + flicker * 0.08));
      fireDummy.updateMatrix();
      flameInst.setMatrixAt(i, fireDummy.matrix);
    }
    flameInst.instanceMatrix.needsUpdate = true;
  };
  updateFlameMatrices(0);

  // 火盆上升火星粒子（Points，1 DC，t=0 即预填充使暂停画面也可见火星）
  const EMBER_COUNT = 132;
  const emberPositions = new Float32Array(EMBER_COUNT * 3);
  const emberPhases = new Float32Array(EMBER_COUNT);
  const emberSourceIdx = new Uint16Array(EMBER_COUNT);
  for (let i = 0; i < EMBER_COUNT; i++) {
    emberSourceIdx[i] = i % fireSources.length;
    emberPhases[i] = rng();
  }
  const emberGeo = new THREE.BufferGeometry();
  const emberPosAttr = new THREE.BufferAttribute(emberPositions, 3);
  emberPosAttr.setUsage(THREE.DynamicDrawUsage);
  emberGeo.setAttribute('position', emberPosAttr);
  const emberMat = new THREE.PointsMaterial({
    color: 0xff9a34,
    map: tex.glowSprite,
    size: 0.42,
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });
  const emberPoints = new THREE.Points(emberGeo, emberMat);
  emberPoints.name = 'training_brazier_embers';
  emberPoints.userData.excludeFromAO = true;
  emberPoints.frustumCulled = false;
  propsGroup.add(emberPoints);

  const updateEmbers = (timeSec: number): void => {
    for (let i = 0; i < EMBER_COUNT; i++) {
      const fs = fireSources[emberSourceIdx[i]];
      const life = (emberPhases[i] + timeSec * 0.38) % 1;
      const sway = Math.sin(timeSec * 3.2 + i * 1.9) * 0.24 * life;
      emberPositions[i * 3] = fs.x + sway + life * 0.72;
      emberPositions[i * 3 + 1] = fs.y + life * (fs.kind === 'brazier' ? 3.2 : 2.1);
      emberPositions[i * 3 + 2] = fs.z + Math.cos(timeSec * 2.7 + i * 1.3) * 0.22 * life + life * 0.35;
    }
    emberPosAttr.needsUpdate = true;
  };
  updateEmbers(0);

  // 动态 #FF8C2A 暖橙 PointLight 池（控制 6 盏，兼顾性能与冷暖高光对撞）
  const fireLightPoolGroup = new THREE.Group();
  fireLightPoolGroup.name = 'training_fire_light_pool';
  const LIGHT_POOL_SIZE = 6;
  const fireLights: THREE.PointLight[] = [];
  for (let i = 0; i < LIGHT_POOL_SIZE; i++) {
    const pl = new THREE.PointLight('#FF8C2A', 18, 40, 1.3);
    fireLights.push(pl);
    fireLightPoolGroup.add(pl);
  }
  propsGroup.add(fireLightPoolGroup);

  const updateFireLightPool = (timeSec: number, camPos?: THREE.Vector3): void => {
    const ranked = fireSources
      .map((fs, idx) => {
        const dist = camPos
          ? Math.hypot(fs.x - camPos.x, fs.z - camPos.z)
          : Math.hypot(fs.x - (baseX + 20), fs.z);
        return { fs, idx, score: dist - fs.heroPriority };
      })
      .sort((a, b) => a.score - b.score);

    for (let i = 0; i < LIGHT_POOL_SIZE; i++) {
      const pick = ranked[i % ranked.length].fs;
      const flicker =
        0.90 +
        0.09 * Math.sin(timeSec * 7.2 + pick.phase) +
        0.05 * Math.cos(timeSec * 12.6 + pick.phase * 1.4);
      const pl = fireLights[i];
      pl.position.set(pick.x, pick.y + 0.55, pick.z);
      pl.intensity = pick.baseIntensity * flicker;
    }
  };
  updateFireLightPool(0);

  // 2E. 旗海与点将台千总大帅旗（旗杆与枪尖合批至木/铁网格，旗面维持正弦风摆且零荧光描边）
  const flagUniforms = {
    uFlagTime: { value: 0 },
    uFlagWind: { value: 0.58 },
  };
  const mingFlagMat = new THREE.MeshStandardMaterial({
    color: 0xa62f22,
    map: tex.canvasTent.map,
    bumpMap: tex.canvasTent.bumpMap,
    bumpScale: 0.015,
    roughness: 0.9,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  patchMainFlagMaterial(mingFlagMat, flagUniforms);

  const addBanner = (
    fx: number,
    fz: number,
    poleH: number,
    flagW: number,
    flagH: number,
    phase: number,
    rotY = 0.25,
    yBase?: number,
  ): void => {
    const groundY = yBase ?? sampleTerrainHeight(fx, fz);
    pushCyl(fortTimberParts, 0.045, 0.068, poleH, 7, fx, groundY + poleH * 0.5, fz);
    pushCyl(fortIronParts, 0.01, 0.06, 0.24, 6, fx, groundY + poleH + 0.12, fz);

    const flagMesh = createWavingFlagMesh(phase, mingFlagMat, flagW, flagH);
    flagMesh.position.set(fx + 0.04, groundY + poleH - flagH * 0.62, fz);
    flagMesh.rotation.y = rotY;
    propsGroup.add(flagMesh);
  };

  // 西侧点将台大面千总帅旗 + 两侧校场仪仗旗
  addBanner(baseX + 3.2, baseZ - 1.2, 7.6, 3.1, 1.55, 0.4, 0.18, baseY + 1.62);
  addBanner(baseX, baseZ - 4.5, 5.6, 2.0, 1.15, 0.0, 0.25);
  addBanner(baseX, baseZ + 4.5, 5.6, 2.0, 1.15, 1.8, 0.22);
  // 校场南北边线与东侧会操界旗（营造旗海纵深）
  for (const [fx, fz, ph] of [
    [-64, -22, 0.9],
    [-64, 22, 2.1],
    [-26, -26, 3.0],
    [-26, 26, 4.2],
    [14, -28, 1.2],
    [14, 28, 3.7],
  ]) {
    addBanner(fx, fz, 5.1, 1.75, 0.98, ph, 0.2);
  }
  for (const side of [-1, 1]) {
    const z = campZ + side * TRAINING_WORLD.captureRadius;
    addBanner(campX, z, 5.6, 2.05, 1.16, side + 1, 0.24);
  }

  // 合批建筑、土基、条石、车炮铁件与战鼓
  const emitBatchedGroup = (parts: THREE.BufferGeometry[], mat: THREE.Material, name: string): void => {
    if (parts.length === 0) return;
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    propsGroup.add(mesh);
  };
  emitBatchedGroup(fortEarthParts, earthBermMat, 'dais_rammed_earth');
  emitBatchedGroup(fortStoneParts, fortStoneMat, 'dais_stone_curb');
  emitBatchedGroup(fortTimberParts, woodCrateMat, 'dais_and_artillery_timber');
  emitBatchedGroup(fortRoofParts, fortRoofMat, 'dais_slate_roof');
  emitBatchedGroup(fortIronParts, fortIronMat, 'training_artillery_and_braziers_iron');
  emitBatchedGroup(fortDrumParts, drumLacquerMat, 'dais_war_drums');
  emitBatchedGroup(fortDrumHeadParts, drumHeadMat, 'dais_drum_heads');

  // 克制的羊皮纸淡金色会操界环（告别荧光大蓝/大红圈）
  const capRingGeo = new THREE.RingGeometry(
    TRAINING_WORLD.captureRadius - 0.22,
    TRAINING_WORLD.captureRadius,
    64,
  );
  capRingGeo.rotateX(-Math.PI / 2);
  const capRingMat = new THREE.MeshBasicMaterial({
    color: 0xd8c28c,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
  });
  const capRing = new THREE.Mesh(capRingGeo, capRingMat);
  capRing.name = 'training_muster_ring';
  capRing.position.set(campX, campY + 0.12, campZ);
  capRing.userData.excludeFromAO = true;
  propsGroup.add(capRing);

  const capFillGeo = new THREE.CircleGeometry(TRAINING_WORLD.captureRadius - 0.4, 48);
  capFillGeo.rotateX(-Math.PI / 2);
  const capFillMat = new THREE.MeshBasicMaterial({
    color: 0xcfb274,
    transparent: true,
    opacity: 0.12,
    depthWrite: false,
  });
  const capFill = new THREE.Mesh(capFillGeo, capFillMat);
  capFill.position.set(campX, campY + 0.1, campZ);
  capFill.scale.setScalar(0.04);
  capFill.visible = false;
  capFill.userData.excludeFromAO = true;
  propsGroup.add(capFill);

  root.add(propsGroup);

  const forestRocks = buildForestAndRocks(tex, rng, 'training_overcast');
  root.add(forestRocks);

  const mountains = buildDistantMountainRing(TRAINING_TERRAIN_HALF, 'training_overcast', tex);
  root.add(mountains);

  scene.add(root);

  // GDD §1.2 北极星：早春辽东冷蓝灰阴云/暮色光（#4A5D78 基调）
  const colOvercastFog = new THREE.Color('#52647d');
  const colSkyMid = new THREE.Color('#4A5D78');
  const colSkyZenith = new THREE.Color('#2b394f');
  const colSkySun = new THREE.Color('#c2d0e2');
  const colSunOvercast = new THREE.Color('#b6c7dc');

  const update = (
    timeSec: number,
    _campaignAct?: number,
    _capturePoints?: readonly CampaignPointVisualState[],
    camPos?: THREE.Vector3,
  ): void => {
    trainTimeUniform.value = timeSec;
    flagUniforms.uFlagTime.value = timeSec;
    updateFlameMatrices(timeSec);
    updateEmbers(timeSec);
    updateFireLightPool(timeSec, camPos);
  };

  const applyStageAtmosphere = (
    _battleStage: number,
    _windSandIntensity: number,
    _nightTorchIntensity: number,
    lights: SceneAtmosphereLights,
  ): void => {
    if (lights.scene.background instanceof THREE.Color) {
      lights.scene.background.copy(colOvercastFog);
    } else {
      lights.scene.background = colOvercastFog.clone();
    }
    if (lights.scene.fog instanceof THREE.FogExp2) {
      lights.scene.fog.color.copy(colOvercastFog);
      lights.scene.fog.density = 0.0024;
    }
    if (lights.skyUpdater) {
      lights.skyUpdater(colOvercastFog, 0, 0, {
        midColor: colSkyMid,
        zenithColor: colSkyZenith,
        sunColor: colSkySun,
        sunGlowStrength: 0.24,
        cloudContrast: 0.22,
        brightness: 0.86,
      });
    } else if (lights.skyMat) {
      lights.skyMat.color.setScalar(0.86);
    }
    lights.sunLight.color.copy(colSunOvercast);
    lights.sunLight.intensity = 1.65;
    lights.hemiLight.color.set('#6b83a3');
    lights.hemiLight.groundColor.set('#2c2f36');
    lights.hemiLight.intensity = 0.72;
    lights.rimLight.color.set('#7693b8');
    lights.rimLight.intensity = 0.58;
    lights.scene.environmentIntensity = 0.56;
    lights.setNightGradeMix?.(0);
    flagUniforms.uFlagWind.value = 0.58;
  };

  const setCaptureState = (progress: number, captured: boolean): void => {
    const p = captured ? 1 : clamp01(progress);
    capFill.visible = p > 0;
    capFill.scale.setScalar(p);
    capFillMat.opacity = 0.08 + p * 0.09;
    capRingMat.color.setHex(p >= 1 ? 0xb85a3a : p > 0 ? 0xdfb460 : 0xd8c28c);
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
