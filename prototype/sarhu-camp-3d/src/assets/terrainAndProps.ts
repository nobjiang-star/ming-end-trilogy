/**
 * 模块：terrainAndProps（ADR-021 / ADR-022 360x360 浑河—苏子河—萨尔浒山—吉林崖雪寒战场环境）
 * 特性：
 *  1. 380x380 地形网格（192x192 分段）：雪坡（审美复原变体）、吉林崖绝壁、浅滩砂砾、南岸萨尔浒踩实泥土；
 *  2. Y/T 形浑河与苏子河水面 + 120 块顺流漂移浮冰（InstancedMesh）；
 *  3. 四大真实地理板块：
 *     - 浑河南岸 · 萨尔浒山高地大营 (-68, 92)：绑扎木栅、帐幕粮草、明军暗朱红战旗与阶段四入夜冲天火光；
 *     - 河西岸 · 滞留重型车营 (-58, -48)：16 辆被杜松弃留河后的重型偏厢车/辎重车阵（InstancedMesh）；
 *     - 苏子河北/东岸 · 界藩山吉林崖要塞 (132, -64)：崖顶急筑木栅土墙与后金八旗战旗；
 *     - 崖下 · 杜松千人先锋列阵台地 (48, -14)：指挥大纛与入夜「明兵举火」脉冲火炬群；
 *  4. 阶段四/五狂风黄沙与入夜天变动态光照系统（applyStageAtmosphere）。
 */
import * as THREE from 'three';
import {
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
  isOnWithdrawalPath,
  sampleHunRiverCenterZ,
  sampleHunRiverHalfWidth,
  sampleRiverSignedDist,
  sampleSnowMask,
  sampleSuziRiverCenterX,
  sampleSuziRiverHalfWidth,
  sampleTerrainHeight,
  sampleTerrainNormal,
  sampleTerrainSlope,
} from '../shared/contracts';
import { getAssetTextures, type AssetTextureSet } from './textures';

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
  terrainMesh: THREE.Mesh;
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

/** 1. 构建 380x380 高分辨率辽东雪寒山河地形网格 */
function buildTerrainMesh(textures: AssetTextureSet): THREE.Mesh {
  const terrainSpan = WORLD.size + 20;
  const segments = 192;
  const geo = new THREE.PlaneGeometry(terrainSpan, terrainSpan, segments, segments);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  const colOchre = new THREE.Color('#8e7556');
  const colDryGrass = new THREE.Color('#a48e5e');
  const colRockSlope = new THREE.Color('#635f59');
  const colJilinSlate = new THREE.Color('#4b4f56');
  const colSnow = new THREE.Color('#d8e1ea');
  const colCampEarth = new THREE.Color('#7a6349');
  const colForestHumus = new THREE.Color('#534b3b');
  const colFordGravel = new THREE.Color('#847b69');
  const colRiverBed = new THREE.Color('#394044');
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
    const inFord = isInRiverFord(x, z);
    const riverDist = sampleRiverSignedDist(x, z);
    const dCamp = Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z);

    const patch =
      Math.sin(x * 0.055 + 1.2) * Math.cos(z * 0.048 - 0.7) * 0.5 +
      Math.sin((x + z) * 0.03) * 0.3 +
      0.5;

    tmp.copy(colOchre).lerp(colDryGrass, clamp01(patch * 0.72));

    if (inForest) tmp.lerp(colForestHumus, 0.52);

    if (inCamp) {
      const campBlend = clamp01(1 - dCamp / (WORLD.campRadius + 4));
      tmp.lerp(colCampEarth, 0.55 * campBlend + 0.14);
    }

    const roadDist = Math.min(
      distToPath(x, z, WORLD.fushunNorthRoad),
      distToPath(x, z, WORLD.fushunSouthRoad),
    );
    if (roadDist < 5.5 && riverDist > 2.2) {
      tmp.lerp(colCampEarth, (1 - roadDist / 5.5) * 0.62);
    }

    const rockMask = clamp01((slope - 0.24) * 3.2);
    if (rockMask > 0) {
      const rockCol = isOnJilinCliff(x, z) ? colJilinSlate : colRockSlope;
      tmp.lerp(rockCol, rockMask * 0.85);
    }

    // 初春山地残雪（审美复原变体）
    if (snow > 0.02) {
      tmp.lerp(colSnow, snow * 0.86);
    }

    // 河岸浅滩砂砾 & 深水河床
    if (inFord && riverDist < 5.5) {
      tmp.lerp(colFordGravel, 0.72);
    } else if (riverDist < 1.2) {
      const bedT = clamp01((1.2 - riverDist) / 4.2);
      tmp.lerp(colRiverBed, bedT * 0.88);
    }

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = createTerrainStandardMaterial(textures);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'battlefield_terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

function createTerrainStandardMaterial(textures: AssetTextureSet): THREE.MeshStandardMaterial {
  const diffuse = textures.terrainDiffuse.clone();
  diffuse.needsUpdate = true;
  diffuse.repeat.set(34, 34);
  const bump = textures.terrainBump.clone();
  bump.needsUpdate = true;
  bump.repeat.set(34, 34);
  const rough = textures.terrainRoughness.clone();
  rough.needsUpdate = true;
  rough.repeat.set(34, 34);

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

  const waterGeo = new THREE.PlaneGeometry(WORLD.size + 18, WORLD.size + 18, 4, 4);
  waterGeo.rotateX(-Math.PI / 2);

  const waterBump = textures.terrainBump.clone();
  waterBump.wrapS = THREE.RepeatWrapping;
  waterBump.wrapT = THREE.RepeatWrapping;
  waterBump.repeat.set(18, 18);
  waterBump.needsUpdate = true;

  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x3b5568,
    bumpMap: waterBump,
    bumpScale: 0.16,
    roughness: 0.58,
    metalness: 0.06,
    transparent: true,
    opacity: 0.88,
  });

  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = WORLD.waterLevel;
  waterMesh.receiveShadow = true;
  waterMesh.userData.excludeFromAO = true;
  group.add(waterMesh);

  // 120 块半封冻冰块（含岸边冰排与河中顺流漂浮碎冰）
  const floeGeo = new THREE.DodecahedronGeometry(1.0, 0);
  floeGeo.scale(1.2, 0.16, 0.95);
  const floeMat = new THREE.MeshStandardMaterial({
    color: 0xdce7f0,
    map: textures.terrainDiffuse,
    roughness: 0.45,
    metalness: 0.06,
  });

  const floes: IceFloeEntry[] = [];
  for (let i = 0; i < 120; i++) {
    const isHun = i < 74;
    floes.push({
      branch: isHun ? 'main' : 'west',
      coord: isHun ? -168 + rng() * 320 : -8 + rng() * 172,
      lateralFrac: (rng() - 0.5) * 1.45,
      speed: 1.4 + rng() * 2.1,
      rotY: rng() * Math.PI * 2,
      rotSpeed: (rng() - 0.5) * 0.35,
      sx: 0.9 + rng() * 2.4,
      sz: 0.8 + rng() * 2.1,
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

  // A. 萨尔浒山大营木栅弧段 (-68, 92)
  for (const arc of WORLD.palisadeArcs) {
    const arcLen = Math.abs(arc.endAngle - arc.startAngle) * arc.radius;
    const count = Math.max(18, Math.floor(arcLen / 0.42));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const angle = THREE.MathUtils.lerp(arc.startAngle, arc.endAngle, t);
      const r = arc.radius + (rng() - 0.5) * 0.55;
      const x = WORLD.campCenter.x + Math.cos(angle) * r;
      const z = WORLD.campCenter.z + Math.sin(angle) * r;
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

  // B. 界藩山吉林崖顶筑城半完成木栅栏杆 (108, -28)
  for (let i = 0; i <= 48; i++) {
    const t = i / 48;
    const ang = THREE.MathUtils.lerp(Math.PI * 0.62, Math.PI * 1.42, t);
    const r = 22 + Math.sin(ang * 5) * 1.2;
    const x = WORLD.jilinCliffCenter.x + Math.cos(ang) * r;
    const z = WORLD.jilinCliffCenter.z + Math.sin(ang) * r;
    const y = sampleTerrainHeight(x, z);
    dummy.position.set(x, y - 0.12, z);
    dummy.rotation.set((rng() - 0.5) * 0.15, rng() * Math.PI * 2, (rng() - 0.5) * 0.15);
    dummy.scale.set(1.1, 1.05, 1.1);
    dummy.updateMatrix();
    logMatrices.push(dummy.matrix.clone());
    baseCol.setRGB(0.75, 0.72, 0.68);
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

  // 6 门滞留西岸重型铁炮（大将军炮/大型佛郎机，非红夷大炮）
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
    { x: WORLD.jilinCliffCenter.x - 14, z: WORLD.jilinCliffCenter.z + 6, rot: 2.3, phase: 2.8, mat: jinFlagMat },
    { x: WORLD.jilinCliffCenter.x - 10, z: WORLD.jilinCliffCenter.z - 8, rot: 2.1, phase: 3.9, mat: jinFlagMat },
  ];

  const poleGeo = new THREE.CylinderGeometry(0.04, 0.06, 5.2, 8);
  for (const b of bannerSpecs) {
    const by = sampleTerrainHeight(b.x, b.z);
    const holder = new THREE.Group();
    holder.position.set(b.x, by, b.z);
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.y = 2.55;
    pole.castShadow = true;
    holder.add(pole);

    const flagMesh = createWavingFlagMesh(b.phase, b.mat);
    flagMesh.position.set(0.04, 4.35, 0);
    flagMesh.rotation.y = b.rot;
    holder.add(flagMesh);

    group.add(holder);
  }

  return { group, flagUniforms };
}

/** 4. InstancedMesh 辽东林木（180 棵松树与早春枯木）+ 140 块山坡巨岩，Draw Call <= 10 */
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
    const x = (rng() - 0.5) * (WORLD.size - 16);
    const z = (rng() - 0.5) * (WORLD.size - 16);
    if (sampleRiverSignedDist(x, z) < 7.5) continue;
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
    const x = (rng() - 0.5) * (WORLD.size - 14);
    const z = (rng() - 0.5) * (WORLD.size - 14);
    if (inTraining && Math.abs(x) < 78 && Math.abs(z) < 56) continue;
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

function buildDistantMountainRing(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'distant_liaodong_snow_mountains';

  const terrainEdgeR = (ang: number, margin: number) =>
    margin / Math.max(Math.abs(Math.cos(ang)), Math.abs(Math.sin(ang)), 1e-4);

  // 第 1 层：近郊丘陵山麓（贴合 380x380 地形边界外缘，裙边深埋水底，杜绝缝隙与漂浮）
  group.add(
    buildMountainLayerMesh({
      name: 'mountain_layer_1_foothills',
      radialSegs: 120,
      ringSegs: 10,
      minRadiusFn: (ang) => terrainEdgeR(ang, WORLD.half + 6),
      maxRadiusFn: (ang) => terrainEdgeR(ang, WORLD.half + 92),
      heightFn: (ang, rt) => {
        const ridge =
          Math.sin(ang * 6 + 0.5) * 9 +
          Math.cos(ang * 11 - 0.9) * 5.5 +
          Math.sin(ang * 19 + rt * 3.8) * 3.2;
        return 26 + ridge;
      },
      skirtY: -18,
      colBase: new THREE.Color('#6b665d'),
      colPeak: new THREE.Color('#c7d2dc'),
      colMist: new THREE.Color('#8e9ba6'),
      snowStart: 15,
      snowSpan: 22,
    }),
  );

  // 第 2 层：中景辽东崇山（错开山脊相位，形成起伏纵深）
  group.add(
    buildMountainLayerMesh({
      name: 'mountain_layer_2_ridges',
      radialSegs: 128,
      ringSegs: 10,
      minRadiusFn: () => 260,
      maxRadiusFn: () => 398,
      heightFn: (ang, rt) => {
        const ridge =
          Math.sin(ang * 5 - 1.3) * 18 +
          Math.cos(ang * 8 + 0.7) * 12 +
          Math.sin(ang * 17 - rt * 4.0) * 5.5;
        return 56 + ridge;
      },
      skirtY: -22,
      colBase: new THREE.Color('#5c6670'),
      colPeak: new THREE.Color('#c2cfd9'),
      colMist: new THREE.Color('#8d9ca9'),
      snowStart: 32,
      snowSpan: 34,
    }),
  );

  // 第 3 层：远景天际雪峰剪影（位于 540m 天空球内，溶入空气透视雾色）
  group.add(
    buildMountainLayerMesh({
      name: 'mountain_layer_3_horizon',
      radialSegs: 128,
      ringSegs: 8,
      minRadiusFn: () => 365,
      maxRadiusFn: () => 505,
      heightFn: (ang, rt) => {
        const ridge =
          Math.sin(ang * 4 + 2.1) * 26 +
          Math.cos(ang * 7 - 1.5) * 16 +
          Math.sin(ang * 13 + rt * 2.5) * 7.5;
        return 84 + ridge;
      },
      skirtY: -26,
      colBase: new THREE.Color('#738290'),
      colPeak: new THREE.Color('#b6c5d2'),
      colMist: new THREE.Color('#9cabba'),
      snowStart: 50,
      snowSpan: 44,
      excludeFromAO: true,
    }),
  );

  return group;
}

/** 6. 玩法可读渡口标牌、阶段四/五「明兵举火」火炬光晕与南岸萨尔浒大火 */
function buildFordsAndNightTorches(textures: AssetTextureSet): {
  group: THREE.Group;
  vanguardTorches: THREE.Sprite[];
  sarhuFireSprites: THREE.Sprite[];
  torchLight: THREE.PointLight;
  campFireLight: THREE.PointLight;
} {
  const group = new THREE.Group();
  group.name = 'fords_and_night_torches';

  const stakeGeo = new THREE.CylinderGeometry(0.09, 0.12, 2.2, 6);
  const stakeMat = new THREE.MeshStandardMaterial({ color: 0x5c4732, roughness: 0.9 });
  const clothMat = new THREE.MeshBasicMaterial({ color: 0xd9ad5b });

  const markFordSpot = (cx: number, cz: number, r: number) => {
    for (let k = 0; k < 4; k++) {
      const ang = (k / 4) * Math.PI * 2 + 0.4;
      const fx = cx + Math.cos(ang) * (r * 0.82);
      const fz = cz + Math.sin(ang) * (r * 0.82);
      const fy = sampleTerrainHeight(fx, fz);
      const post = new THREE.Mesh(stakeGeo, stakeMat);
      post.position.set(fx, Math.max(WORLD.waterLevel - 0.1, fy) + 1.0, fz);
      const ribbon = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.22, 0.08), clothMat);
      ribbon.position.set(0.28, 0.8, 0);
      post.add(ribbon);
      group.add(post);
    }
  };
  const f1 = getConfluenceFordCenter();
  const f2 = getSouthSuziFordCenter();
  const f3 = getHunNorthFordCenter();
  markFordSpot(f1.x, f1.z, WORLD.suziConfluenceFord.radius);
  markFordSpot(f2.x, f2.z, WORLD.suziSouthFord.radius);
  markFordSpot(f3.x, f3.z, WORLD.hunNorthFord.radius);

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

  const torchLight = new THREE.PointLight(0xff8e36, 0, 95, 1.4);
  torchLight.position.set(
    WORLD.vanguardCenter.x,
    sampleTerrainHeight(WORLD.vanguardCenter.x, WORLD.vanguardCenter.z) + 12,
    WORLD.vanguardCenter.z,
  );
  group.add(torchLight);

  const campFireLight = new THREE.PointLight(0xff5b1a, 0, 110, 1.3);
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
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
      obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial) {
          if (obj.name === 'battlefield_terrain' || obj.name === 'training_terrain') {
            m.map?.dispose();
            m.bumpMap?.dispose();
            m.roughnessMap?.dispose();
          }
        }
        m.dispose();
      }
    }
  });
}

/** 构造完整 360x360 浑河—苏子河—萨尔浒山—吉林崖雪寒战场环境 */
export function buildBattlefieldEnvironment(
  scene: THREE.Scene,
  textures?: AssetTextureSet,
): BattlefieldEnv {
  const tex = textures ?? getAssetTextures();
  const rng = makeRng(16190414);

  const root = new THREE.Group();
  root.name = 'sarhu_battlefield_env';

  const terrainMesh = buildTerrainMesh(tex);
  root.add(terrainMesh);

  const river = buildHunSuziRiverAndIceFloes(tex, rng);
  root.add(river.group);

  const camps = buildPalisadesAndCampProps(tex, rng);
  root.add(camps.group);

  const forestRocks = buildForestAndRocks(tex, rng);
  root.add(forestRocks);

  const mountains = buildDistantMountainRing();
  root.add(mountains);

  const torches = buildFordsAndNightTorches(tex);
  root.add(torches.group);

  scene.add(root);

  const iceDummy = new THREE.Object3D();
  const colDaySky = new THREE.Color('#b5c0ca');
  const colSandSky = new THREE.Color('#9e8865');
  const colNightSky = new THREE.Color('#192230');
  const colSunDay = new THREE.Color('#ffe6c4');
  const colSunSand = new THREE.Color('#d9a466');
  const colSunNight = new THREE.Color('#6b82aa');
  const tmpColor = new THREE.Color();

  const update = (timeSec: number): void => {
    // 1. 顺流漂移浮冰
    for (let i = 0; i < river.floes.length; i++) {
      const f = river.floes[i];
      let x: number;
      let z: number;
      if (f.branch === 'main') {
        x = f.coord - timeSec * f.speed * 1.1;
        x = ((((x + 172) % 338) + 338) % 338) - 172;
        const cz = sampleHunRiverCenterZ(x);
        const hw = sampleHunRiverHalfWidth(x);
        z = cz + f.lateralFrac * (hw * 0.68);
      } else {
        z = f.coord - timeSec * f.speed * 0.95;
        z = ((((z + 10) % 180) + 180) % 180) - 10;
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

    // 2. GPU 主旗波浪 + 水面细波纹理漂移
    river.waterBump.offset.set(timeSec * 0.015, timeSec * 0.012);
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
      lights.scene.fog.density =
        0.002 + windSandIntensity * 0.0023 + nightTorchIntensity * 0.0011;
    }

    if (lights.skyUpdater) {
      lights.skyUpdater(tmpColor, windSandIntensity, nightTorchIntensity);
    } else if (lights.skyMat) {
      const skyBri = 1.0 - windSandIntensity * 0.18 - nightTorchIntensity * 0.74;
      lights.skyMat.color.setScalar(Math.max(0.18, skyBri));
    }

    lights.sunLight.color
      .copy(colSunDay)
      .lerp(colSunSand, windSandIntensity * 0.65)
      .lerp(colSunNight, nightTorchIntensity * 0.85);
    lights.sunLight.intensity = 2.65 * (1 - windSandIntensity * 0.35 - nightTorchIntensity * 0.7);
    lights.hemiLight.intensity = 0.62 * (1 - nightTorchIntensity * 0.62);
    lights.rimLight.intensity = 0.44 * (1 + nightTorchIntensity * 0.3);
    lights.scene.environmentIntensity =
      (lights.baseEnvIntensity ?? 0.68) *
      (1 - windSandIntensity * 0.28 - nightTorchIntensity * 0.72);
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

  // 1. 演武校场 380x380 地形网格
  const terrainSpan = WORLD.size + 20;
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

  // 2A. 西侧点将台 (-56, 0)
  const baseX = TRAINING_WORLD.mingBaseCenter.x;
  const baseZ = TRAINING_WORLD.mingBaseCenter.z;
  const baseY = sampleTerrainHeight(baseX, baseZ);
  const dais = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.55, 11.4), woodCrateMat);
  dais.position.set(baseX, baseY + 0.16, baseZ);
  dais.castShadow = true;
  dais.receiveShadow = true;
  propsGroup.add(dais);

  // 2B. 东侧敌军木寨木栅 (48, 0) + 宽大门柱
  const logMerged = createSharpenedLogGeometry();

  const logMatrices: THREE.Matrix4[] = [];
  const logColors: THREE.Color[] = [];
  const baseCol = new THREE.Color();
  const campX = TRAINING_WORLD.enemyCampCenter.x;
  const campZ = TRAINING_WORLD.enemyCampCenter.z;

  for (const arc of TRAINING_WORLD.enemyCampPalisadeArcs) {
    const arcLen = Math.abs(arc.endAngle - arc.startAngle) * arc.radius;
    const count = Math.max(16, Math.floor(arcLen / 0.44));
    for (let i = 0; i <= count; i++) {
      const angle = THREE.MathUtils.lerp(arc.startAngle, arc.endAngle, i / count);
      const r = arc.radius + (rng() - 0.5) * 0.45;
      const x = campX + Math.cos(angle) * r;
      const z = campZ + Math.sin(angle) * r;
      const y = sampleTerrainHeight(x, z);
      dummy.position.set(x, y - 0.1, z);
      dummy.rotation.set((rng() - 0.5) * 0.12, rng() * Math.PI * 2, (rng() - 0.5) * 0.12);
      const th = 0.88 + rng() * 0.32;
      const h = 0.9 + rng() * 0.28;
      dummy.scale.set(th, h, th);
      dummy.updateMatrix();
      logMatrices.push(dummy.matrix.clone());
      const shade = 0.8 + rng() * 0.24;
      baseCol.setRGB(shade, shade * 0.95, shade * 0.88);
      logColors.push(baseCol.clone());
    }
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

  // 宽敞西寨门门柱（正对攻寨路线，留出 ~28m 开阔通路）
  const gatePostGeo = new THREE.CylinderGeometry(0.24, 0.3, 3.4, 8);
  for (const ang of [-2.35, 2.35]) {
    const gx = campX + Math.cos(ang) * TRAINING_WORLD.enemyCampRadius;
    const gz = campZ + Math.sin(ang) * TRAINING_WORLD.enemyCampRadius;
    const gy = sampleTerrainHeight(gx, gz);
    const post = new THREE.Mesh(gatePostGeo, woodCrateMat);
    post.position.set(gx, gy + 1.55, gz);
    post.castShadow = true;
    propsGroup.add(post);
  }

  // 2C. 南北演武草靶架摆设（z = ±32，点缀校场氛围且不挡行军路线）
  const strawMat = new THREE.MeshStandardMaterial({ color: 0xc2a86b, roughness: 0.96 });
  const targetDiscGeo = new THREE.CylinderGeometry(0.68, 0.68, 0.28, 12);
  targetDiscGeo.rotateZ(Math.PI * 0.5);
  const targetStandGeo = new THREE.CylinderGeometry(0.06, 0.08, 1.5, 6);
  for (const sz of [-32, 32]) {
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

  // 2D. 帐幕与辎重木箱
  const canvasMat = new THREE.MeshStandardMaterial({
    color: 0xd6cebc,
    map: tex.canvasTent.map,
    roughness: 0.94,
    side: THREE.DoubleSide,
  });
  const tentGeo = createCampTentGeometry();

  const tentSpecs = [
    { x: baseX - 7, z: -9, rot: 0.25 },
    { x: baseX - 7, z: 9, rot: -0.25 },
    { x: campX + 7, z: -9, rot: -0.9 },
    { x: campX + 10, z: 2, rot: 1.55 },
    { x: campX + 5, z: 10, rot: 2.3 },
  ];
  const tentInst = new THREE.InstancedMesh(tentGeo, canvasMat, tentSpecs.length);
  tentInst.castShadow = true;
  tentInst.receiveShadow = true;
  for (let i = 0; i < tentSpecs.length; i++) {
    const tp = tentSpecs[i];
    dummy.position.set(tp.x, sampleTerrainHeight(tp.x, tp.z) - 0.15, tp.z);
    dummy.rotation.set(0, tp.rot, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    tentInst.setMatrixAt(i, dummy.matrix);
  }
  tentInst.instanceMatrix.needsUpdate = true;
  propsGroup.add(tentInst);

  const crateGeo = new THREE.BoxGeometry(1.15, 0.85, 0.9);
  for (const [cx, cz] of [
    [campX + 2, -11],
    [campX + 3.5, -10.5],
    [campX + 2, 11],
  ]) {
    const cr = new THREE.Mesh(crateGeo, woodCrateMat);
    cr.position.set(cx, sampleTerrainHeight(cx, cz) + 0.4, cz);
    cr.rotation.y = rng() * 0.8;
    cr.castShadow = true;
    propsGroup.add(cr);
  }

  // 2E. 西侧点将台双朱红旗 + 东侧敌寨中央动态夺旗杆与地面占领光环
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

  const mountains = buildDistantMountainRing();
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
