import * as THREE from 'three';
import {
  isCavalryUnit,
  isMingUnit,
  sampleTerrainNormal,
  type SoldierAnimState,
  type SoldierSnapshot,
  type UnitType,
} from '../shared/contracts';
import { getAssetTextures, type AssetTextureSet } from './textures';
import { createCampaignRig } from './campaignUnitRig';

export interface ArmyPbrTag {
  roughness: number;
  metalness: number;
  teamMask: number;
  horseMask: number;
}

export interface SoldierRig {
  root: THREE.Group;
  unitType: UnitType;
  variantSeed: number;
  isCavalry: boolean;
  pelvis: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  leftShoulder: THREE.Group;
  leftUpperArm: THREE.Group;
  leftForearm: THREE.Group;
  rightShoulder: THREE.Group;
  rightUpperArm: THREE.Group;
  rightForearm: THREE.Group;
  leftHip: THREE.Group;
  leftThigh: THREE.Group;
  leftShin: THREE.Group;
  rightHip: THREE.Group;
  rightThigh: THREE.Group;
  rightShin: THREE.Group;
  weapon: THREE.Group;
  shieldGroup?: THREE.Group;
  bowGroup?: THREE.Group;
  stowedBowTips?: THREE.Object3D;
  meleeSaber?: THREE.Group;
  sheathedSaberHilt?: THREE.Object3D;
  bowStringGeo?: THREE.BufferGeometry;
  /** Rigid string halves pivot at the upper tip and nock, so VAT captures the draw. */
  bowStringSegments?: readonly [THREE.Object3D, THREE.Object3D];
  drawnArrow?: THREE.Object3D;
  emberSprite?: THREE.Sprite;
  horsePelvis?: THREE.Group;
  horseNeck?: THREE.Group;
  horseTail?: THREE.Group;
  horseLegs?: {
    flU: THREE.Group;
    flL: THREE.Group;
    frU: THREE.Group;
    frL: THREE.Group;
    blU: THREE.Group;
    blL: THREE.Group;
    brU: THREE.Group;
    brL: THREE.Group;
  };
  tassets: {
    frontLeft: THREE.Object3D;
    frontRight: THREE.Object3D;
    backLeft: THREE.Object3D;
    backRight: THREE.Object3D;
  };
  state: {
    lastAnim: SoldierAnimState;
    deathProgress: number;
    fallForward: boolean;
    fallRoll: number;
    phaseOffset: number;
    emberFlicker: number;
    usingSaber: boolean;
  };
}

interface SharedGeometries {
  head: THREE.BufferGeometry;
  neck: THREE.BufferGeometry;
  torsoArmored: THREE.BufferGeometry;
  torsoHeavy: THREE.BufferGeometry;
  torsoLight: THREE.BufferGeometry;
  pelvisBase: THREE.BufferGeometry;
  pauldron: THREE.BufferGeometry;
  chestMirror: THREE.BufferGeometry;
  upperArm: THREE.BufferGeometry;
  forearm: THREE.BufferGeometry;
  bracer: THREE.BufferGeometry;
  hand: THREE.BufferGeometry;
  thigh: THREE.BufferGeometry;
  shinPuttee: THREE.BufferGeometry;
  shinBoot: THREE.BufferGeometry;
  bootFoot: THREE.BufferGeometry;
  tassetPanel: THREE.BufferGeometry;
  robeSkirtPanel: THREE.BufferGeometry;
  lamellarBand: THREE.BufferGeometry;
  beltRing: THREE.BufferGeometry;
  sashKnot: THREE.BufferGeometry;
  sashTail: THREE.BufferGeometry;
  pouch: THREE.BufferGeometry;
  powderFlask: THREE.BufferGeometry;
  matchCoil: THREE.BufferGeometry;
  mingSpearHelmet: THREE.BufferGeometry;
  mingSpearPlume: THREE.BufferGeometry;
  mingNeckFlap: THREE.BufferGeometry;
  mingHatHelmet: THREE.BufferGeometry;
  mingHatPlume: THREE.BufferGeometry;
  helmetChinStrap: THREE.BufferGeometry;
  jinHelmet: THREE.BufferGeometry;
  jinVisor: THREE.BufferGeometry;
  jinFurFlap: THREE.BufferGeometry;
  jinFurTrim: THREE.BufferGeometry;
  jinPlume: THREE.BufferGeometry;
  helmetFinial: THREE.BufferGeometry;
  jinBrowBand: THREE.BufferGeometry;
  spearShaft: THREE.BufferGeometry;
  cavSpearShaft: THREE.BufferGeometry;
  spearBlade: THREE.BufferGeometry;
  spearSocket: THREE.BufferGeometry;
  spearTassel: THREE.BufferGeometry;
  cavPennant: THREE.BufferGeometry;
  shieldBody: THREE.BufferGeometry;
  shieldRimRing: THREE.BufferGeometry;
  shieldBoss: THREE.BufferGeometry;
  heavyPoleShaft: THREE.BufferGeometry;
  heavyPoleCollar: THREE.BufferGeometry;
  heavyPoleBlade: THREE.BufferGeometry;
  matchlockStock: THREE.BufferGeometry;
  matchlockBarrel: THREE.BufferGeometry;
  matchlockRamrod: THREE.BufferGeometry;
  matchlockLockplate: THREE.BufferGeometry;
  matchlockTriggerGuard: THREE.BufferGeometry;
  matchlockSerpentine: THREE.BufferGeometry;
  matchlockCord: THREE.BufferGeometry;
  matchlockBand: THREE.BufferGeometry;
  matchlockEmber: THREE.BufferGeometry;
  matchlockStrap: THREE.BufferGeometry;
  recurveBow: THREE.BufferGeometry;
  bowGrip: THREE.BufferGeometry;
  bowCase: THREE.BufferGeometry;
  stowedBowTip: THREE.BufferGeometry;
  arrowShaft: THREE.BufferGeometry;
  arrowFletch: THREE.BufferGeometry;
  arrowTip: THREE.BufferGeometry;
  quiverBody: THREE.BufferGeometry;
  quiverFletchCluster: THREE.BufferGeometry;
  scabbard: THREE.BufferGeometry;
  scabbardThroat: THREE.BufferGeometry;
  saberBlade: THREE.BufferGeometry;
  saberGrip: THREE.BufferGeometry;
  saberGuard: THREE.BufferGeometry;
  armyHiltStub: THREE.BufferGeometry;
  browBar: THREE.BufferGeometry;
  jinCollarRim: THREE.BufferGeometry;
  horseBarrel: THREE.BufferGeometry;
  horseNeck: THREE.BufferGeometry;
  horseHead: THREE.BufferGeometry;
  horseEar: THREE.BufferGeometry;
  horseBridle: THREE.BufferGeometry;
  horseMane: THREE.BufferGeometry;
  horseTail: THREE.BufferGeometry;
  horseUpperLeg: THREE.BufferGeometry;
  horseLowerLeg: THREE.BufferGeometry;
  horseHoof: THREE.BufferGeometry;
  horseSaddle: THREE.BufferGeometry;
  horseBlanket: THREE.BufferGeometry;
  horseGirth: THREE.BufferGeometry;
  horseStirrupStrap: THREE.BufferGeometry;
  horseStirrupIron: THREE.BufferGeometry;
}

interface SharedMaterials {
  mingArmorVariants: THREE.MeshStandardMaterial[];
  mingClothVariants: THREE.MeshStandardMaterial[];
  jinArmorVariants: THREE.MeshStandardMaterial[];
  jinHeavyArmor: THREE.MeshStandardMaterial;
  jinUnderCloth: THREE.MeshStandardMaterial;
  mingTrouserSpear: THREE.MeshStandardMaterial;
  mingTrouserMatchlock: THREE.MeshStandardMaterial;
  jinTrouser: THREE.MeshStandardMaterial;
  putteeLight: THREE.MeshStandardMaterial;
  putteeKhaki: THREE.MeshStandardMaterial;
  darkIron: THREE.MeshStandardMaterial;
  brightSteel: THREE.MeshStandardMaterial;
  antiqueBrass: THREE.MeshStandardMaterial;
  woodShaft: THREE.MeshStandardMaterial;
  walnutStock: THREE.MeshStandardMaterial;
  leatherDark: THREE.MeshStandardMaterial;
  leatherWarm: THREE.MeshStandardMaterial;
  rattanShield: THREE.MeshStandardMaterial;
  crimsonSash: THREE.MeshStandardMaterial;
  whiteCollar: THREE.MeshStandardMaterial;
  hempRope: THREE.MeshStandardMaterial;
  furTrim: THREE.MeshStandardMaterial;
  darkHair: THREE.MeshStandardMaterial;
  skinVariants: THREE.MeshStandardMaterial[];
  horseCoats: THREE.MeshStandardMaterial[];
  armyHorseBaseCoat: THREE.MeshStandardMaterial;
  horseMane: THREE.MeshStandardMaterial;
  horseHoof: THREE.MeshStandardMaterial;
  bowString: THREE.LineBasicMaterial;
  emberCore: THREE.MeshBasicMaterial;
  emberGlow: THREE.SpriteMaterial;
}

let cachedHighGeos: SharedGeometries | null = null;
let cachedArmyGeos: SharedGeometries | null = null;
let cachedMats: SharedMaterials | null = null;

function enableShadow(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

/** 雕塑感人物头颅（颧骨、下颌、鼻梁、眉骨，非球体！army 档亦保留清晰面部轮廓） */
function buildSculptedHeadGeometry(isArmy = false): THREE.BufferGeometry {
  const geo = isArmy
    ? new THREE.SphereGeometry(0.104, 10, 8)
    : new THREE.SphereGeometry(0.105, 22, 18);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Elongate head slightly vertically and narrow temples
    v.x *= 0.86;
    v.y *= 1.16;
    v.z *= 0.96;

    // Taper lower jaw & chin (+Z is face front)
    if (v.y < -0.015) {
      const t = Math.min(1, (-v.y - 0.015) / 0.105);
      v.x *= 1 - 0.32 * t;
      if (v.z > 0) {
        v.z += 0.016 * t * (1 - Math.abs(v.x) * 7.5);
      } else {
        v.z *= 1 - 0.28 * t;
      }
    }

    // Subtle brow ridge
    if (v.z > 0.055 && v.y > 0.015 && v.y < 0.048) {
      const brow = Math.exp(-((v.y - 0.032) ** 2) / 0.00025);
      v.z += 0.008 * brow * Math.max(0, 1 - Math.abs(v.x) * 9);
    }

    // Slight eye socket indentation
    if (!isArmy && v.z > 0.06 && v.y > -0.004 && v.y < 0.025 && Math.abs(v.x) > 0.016 && Math.abs(v.x) < 0.056) {
      const eye = Math.exp(-((v.y - 0.011) ** 2) / 0.00018) * Math.exp(-((Math.abs(v.x) - 0.034) ** 2) / 0.0003);
      v.z -= 0.009 * eye;
    }

    // Sculpted nose bridge & tip
    if (v.z > 0.058 && Math.abs(v.x) < 0.025 && v.y > -0.038 && v.y < 0.024) {
      const nx = Math.exp(-(v.x * v.x) / 0.00018);
      const ny = Math.exp(-((v.y + 0.008) ** 2) / 0.00048);
      const tip = Math.exp(-((v.y + 0.024) ** 2) / 0.00018);
      v.z += (0.014 * ny + 0.01 * tip) * nx;
    }

    // Cheekbone fullness
    if (v.z > 0.02 && v.y > -0.03 && v.y < 0.01 && Math.abs(v.x) > 0.04 && Math.abs(v.x) < 0.085) {
      const ck = Math.exp(-((v.y + 0.012) ** 2) / 0.00035);
      v.x += Math.sign(v.x) * 0.006 * ck;
      v.z += 0.005 * ck;
    }

    // Subtle upper/lower lip contour
    if (!isArmy && v.z > 0.065 && Math.abs(v.x) < 0.03 && v.y > -0.068 && v.y < -0.034) {
      const lip = Math.exp(-((v.y + 0.05) ** 2) / 0.00016) * Math.exp(-(v.x * v.x) / 0.0004);
      v.z += 0.006 * lip;
    }

    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** 解剖轮廓躯干（胸阔腰收 + 胸肌/背阔起伏，杜绝方盒/圆柱） */
function buildAnatomicalTorsoGeometry(armoredBulk: number, isArmy = false): THREE.BufferGeometry {
  const rings = isArmy ? 5 : 12;
  const segs = isArmy ? 10 : 20;
  const geo = new THREE.CylinderGeometry(1, 1, 0.5, segs, rings, false);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i); // -0.25 .. +0.25
    const z = pos.getZ(i);
    const t = (y + 0.25) / 0.5; // 0 = waist, 1 = shoulder/collar
    const angle = Math.atan2(x, z);

    // Width (rx) & depth (rz) along height — 强化倒梯形武士肩胸体块
    let rx: number;
    let rz: number;
    if (t < 0.25) {
      // Waist slight flare
      const u = t / 0.25;
      rx = 0.168 - 0.008 * Math.sin(u * Math.PI);
      rz = 0.118 - 0.006 * Math.sin(u * Math.PI);
    } else if (t < 0.84) {
      // Ribcage expanding cleanly to broad warrior chest/shoulders
      const u = (t - 0.25) / 0.59;
      rx = 0.168 + 0.068 * Math.sin(u * Math.PI * 0.65);
      rz = 0.118 + 0.042 * Math.sin(u * Math.PI * 0.72);
    } else {
      // Trapezius slope into neck collar
      const u = (t - 0.84) / 0.16;
      rx = 0.232 * (1 - 0.54 * u * u);
      rz = 0.154 * (1 - 0.42 * u * u);
    }

    rx *= 1 + armoredBulk * 0.085;
    rz *= 1 + armoredBulk * 0.105;

    // Anatomical pectoral front swell & subtle spine groove at back
    const frontFactor = Math.max(0, Math.cos(angle));
    const backFactor = Math.max(0, -Math.cos(angle));
    const chestBump = Math.exp(-((t - 0.68) ** 2) / 0.05) * frontFactor * 0.015;
    const spineDip = Math.exp(-((Math.sin(angle)) ** 2) / 0.14) * backFactor * 0.007;

    const rScale = Math.hypot(x, z) > 0.001 ? 1 : 0;
    const nx = Math.sin(angle) * rx * rScale;
    const nz = (Math.cos(angle) * rz + chestBump - spineDip) * rScale;
    pos.setXYZ(i, nx, y + 0.25, nz); // base at y = 0, top at y = 0.50
  }
  geo.computeVertexNormals();
  return geo;
}

/** 雕塑战靴/布鞋脚部（带鞋底、足弓、圆润鞋头，底面精准 y=0） */
function buildBootFootGeometry(isArmy = false): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Side profile of foot (X = forward +Z length, Y = height)
  shape.moveTo(-0.068, 0.0);
  shape.lineTo(0.148, 0.0);
  shape.quadraticCurveTo(0.172, 0.004, 0.174, 0.026);
  shape.quadraticCurveTo(0.168, 0.054, 0.112, 0.062);
  shape.quadraticCurveTo(0.058, 0.078, 0.036, 0.105);
  shape.lineTo(-0.048, 0.105);
  shape.quadraticCurveTo(-0.072, 0.072, -0.074, 0.03);
  shape.quadraticCurveTo(-0.074, 0.004, -0.068, 0.0);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: isArmy ? 0.088 : 0.072,
    bevelEnabled: !isArmy,
    bevelThickness: 0.015,
    bevelSize: 0.013,
    bevelSegments: 4,
    curveSegments: isArmy ? 4 : 14,
  });
  // Center extrusion width along Z then rotate so length faces +Z and width is along X
  geo.translate(0, 0, isArmy ? -0.044 : -0.036);
  geo.rotateY(-Math.PI / 2);
  // Ensure sole touches y = 0 exactly
  geo.computeBoundingBox();
  if (geo.boundingBox) {
    geo.translate(0, -geo.boundingBox.min.y, 0);
  }
  geo.computeVertexNormals();
  return geo;
}

/** 雕塑手掌（微握持姿态，非球体！） */
function buildSculptedHandGeometry(isArmy = false): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.024, 0.0);
  shape.lineTo(0.024, 0.0);
  shape.quadraticCurveTo(0.034, -0.03, 0.028, -0.068);
  shape.quadraticCurveTo(0.018, -0.095, -0.002, -0.096);
  shape.quadraticCurveTo(-0.028, -0.092, -0.031, -0.055);
  shape.quadraticCurveTo(-0.032, -0.02, -0.024, 0.0);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: isArmy ? 0.036 : 0.024,
    bevelEnabled: !isArmy,
    bevelThickness: 0.009,
    bevelSize: 0.008,
    bevelSegments: 3,
    curveSegments: isArmy ? 3 : 10,
  });
  geo.translate(0, 0, isArmy ? -0.018 : -0.012);
  geo.computeVertexNormals();
  return geo;
}

/** 曲面甲裙片（四片分离贴身微外张，带弧度） */
function buildTassetPanelGeometry(
  height: number,
  topR: number,
  botR: number,
  arc: number,
  isArmy = false,
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(
    topR,
    botR,
    height,
    isArmy ? 4 : 10,
    isArmy ? 2 : 4,
    true,
    -arc * 0.5,
    arc,
  );
  // Shift pivot to top center so panel swings cleanly from waist
  geo.translate(0, -height * 0.5, 0);
  // Add slight thickness illusion by curving inward at top
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.abs(y) / height;
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setXYZ(i, x * (1 + 0.05 * t), y, z * (1 + 0.06 * t));
  }
  geo.computeVertexNormals();
  geo.userData.isThinSheet = true;
  return geo;
}

/** 曲面叠片肩甲（贴合三角肌外弧） */
function buildPauldronGeometry(isArmy = false): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(
    0.118,
    isArmy ? 7 : 16,
    isArmy ? 4 : 12,
    -Math.PI * 0.42,
    Math.PI * 0.84,
    0.25,
    Math.PI * 0.56,
  );
  geo.scale(0.88, 1.18, 1.06);
  geo.computeVertexNormals();
  return geo;
}

/** 明军长兵铁盔（带帽檐、盔顶与纵脊，对齐 T01） */
function buildMingSpearHelmetGeometry(isArmy = false): THREE.BufferGeometry {
  const pts = isArmy
    ? [
        new THREE.Vector2(0.0, 0.198),
        new THREE.Vector2(0.015, 0.184),
        new THREE.Vector2(0.024, 0.164),
        new THREE.Vector2(0.072, 0.144),
        new THREE.Vector2(0.112, 0.088),
        new THREE.Vector2(0.121, 0.032),
        new THREE.Vector2(0.158, 0.002),
        new THREE.Vector2(0.116, 0.014),
      ]
    : [
        new THREE.Vector2(0.0, 0.198), // Finial tip
        new THREE.Vector2(0.013, 0.19),
        new THREE.Vector2(0.016, 0.178),
        new THREE.Vector2(0.009, 0.168), // Finial neck
        new THREE.Vector2(0.028, 0.162), // Finial base plate
        new THREE.Vector2(0.068, 0.146),
        new THREE.Vector2(0.102, 0.112),
        new THREE.Vector2(0.117, 0.068),
        new THREE.Vector2(0.121, 0.032), // Riveted brow band
        new THREE.Vector2(0.128, 0.022), // Flared brim transition
        new THREE.Vector2(0.156, 0.002), // Outer brim rim
        new THREE.Vector2(0.154, -0.005),
        new THREE.Vector2(0.114, 0.014), // Inner underside
      ];
  const geo = new THREE.LatheGeometry(pts, isArmy ? 10 : 24);
  geo.scale(0.95, 1.0, 1.04);
  geo.computeVertexNormals();
  return geo;
}

/** 明军长兵布面护颈/护耳垂帘（包裹后脑与双颊，留出正面脸孔） */
function buildMingNeckFlapGeometry(isArmy = false): THREE.BufferGeometry {
  // Open cylinder wrapping back & sides (facing +Z means open in front [-0.72, +0.72])
  const geo = new THREE.CylinderGeometry(
    0.118,
    0.148,
    0.175,
    isArmy ? 8 : 18,
    isArmy ? 2 : 4,
    true,
    0.68,
    Math.PI * 2 - 1.36,
  );
  geo.translate(0, -0.072, -0.008);
  geo.computeVertexNormals();
  geo.userData.isThinSheet = true;
  return geo;
}

/** 明军火绳枪手宽檐铁笠盔（对齐 T02） */
function buildMingHatHelmetGeometry(isArmy = false): THREE.BufferGeometry {
  const pts = isArmy
    ? [
        new THREE.Vector2(0.0, 0.192),
        new THREE.Vector2(0.016, 0.174),
        new THREE.Vector2(0.036, 0.152),
        new THREE.Vector2(0.088, 0.114),
        new THREE.Vector2(0.132, 0.056),
        new THREE.Vector2(0.184, 0.02),
        new THREE.Vector2(0.228, -0.008),
        new THREE.Vector2(0.135, 0.034),
      ]
    : [
        new THREE.Vector2(0.0, 0.19),
        new THREE.Vector2(0.014, 0.18),
        new THREE.Vector2(0.01, 0.165),
        new THREE.Vector2(0.032, 0.152),
        new THREE.Vector2(0.078, 0.126),
        new THREE.Vector2(0.112, 0.088),
        new THREE.Vector2(0.132, 0.056),
        new THREE.Vector2(0.178, 0.022), // Graceful concave wide brim
        new THREE.Vector2(0.228, -0.006),
        new THREE.Vector2(0.225, -0.013),
        new THREE.Vector2(0.135, 0.034),
      ];
  const geo = new THREE.LatheGeometry(pts, isArmy ? 10 : 24);
  geo.scale(0.98, 1.0, 1.02);
  geo.computeVertexNormals();
  return geo;
}

/** 后金圆顶尖铁盔（对齐 T03） */
function buildJinHelmetGeometry(isArmy = false): THREE.BufferGeometry {
  const pts = isArmy
    ? [
        new THREE.Vector2(0.0, 0.218),
        new THREE.Vector2(0.018, 0.198),
        new THREE.Vector2(0.056, 0.162),
        new THREE.Vector2(0.098, 0.114),
        new THREE.Vector2(0.118, 0.056),
        new THREE.Vector2(0.126, 0.018),
        new THREE.Vector2(0.114, 0.015),
      ]
    : [
        new THREE.Vector2(0.0, 0.218), // Plume socket top
        new THREE.Vector2(0.016, 0.205),
        new THREE.Vector2(0.022, 0.184),
        new THREE.Vector2(0.054, 0.164),
        new THREE.Vector2(0.092, 0.126),
        new THREE.Vector2(0.114, 0.076),
        new THREE.Vector2(0.121, 0.032),
        new THREE.Vector2(0.126, 0.018), // Iron rim band
        new THREE.Vector2(0.114, 0.015),
      ];
  const geo = new THREE.LatheGeometry(pts, isArmy ? 10 : 24);
  geo.scale(0.95, 1.0, 1.04);
  geo.computeVertexNormals();
  return geo;
}

/** 后金盔前眉庇（拱弧铁眉庇，非方盒） */
function buildJinVisorGeometry(isArmy = false): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.086, 0.0);
  shape.quadraticCurveTo(0, 0.058, 0.086, 0.0);
  shape.quadraticCurveTo(0, 0.018, -0.086, 0.0);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.008,
    bevelEnabled: !isArmy,
    bevelThickness: 0.003,
    bevelSize: 0.002,
    bevelSegments: 2,
    curveSegments: isArmy ? 5 : 14,
  });
  geo.rotateX(Math.PI * 0.5 + 0.24);
  geo.computeVertexNormals();
  return geo;
}

/** 后金毛缘护耳垂帘（完整遮住后脑与双耳，严禁清中后期发式） */
function buildJinFurFlapGeometry(isArmy = false): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(
    0.118,
    0.156,
    0.21,
    isArmy ? 8 : 20,
    isArmy ? 2 : 5,
    true,
    0.62,
    Math.PI * 2 - 1.24,
  );
  geo.translate(0, -0.088, -0.006);
  geo.computeVertexNormals();
  geo.userData.isThinSheet = true;
  return geo;
}

/** 铁盔颔带（绕过下颌系紧盔檐） */
function buildHelmetChinStrapGeometry(isArmy = false): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.095, 0.128, 0.02),
    new THREE.Vector3(-0.072, 0.048, 0.058),
    new THREE.Vector3(0.0, 0.012, 0.072),
    new THREE.Vector3(0.072, 0.048, 0.058),
    new THREE.Vector3(0.095, 0.128, 0.02),
  ]);
  const geo = new THREE.TubeGeometry(curve, isArmy ? 6 : 16, 0.0065, isArmy ? 3 : 6, false);
  geo.computeVertexNormals();
  return geo;
}

/** 明军窄尖菱形长枪头（精细菱脊，非宽大关刀，对齐 T01） */
function buildSpearBladeGeometry(): THREE.BufferGeometry {
  // Custom faceted narrow diamond spear blade (length 0.34m, max width 0.042m)
  const positions = new Float32Array([
    // Tip = (0, 0.34, 0), Left wing = (-0.021, 0.05, 0), Right wing = (0.021, 0.05, 0)
    // Front ridge = (0, 0.065, 0.011), Back ridge = (0, 0.065, -0.011), Base = (0, 0, 0)
    // Front-left upper
    0, 0.34, 0, -0.021, 0.055, 0, 0, 0.068, 0.011,
    // Front-right upper
    0, 0.34, 0, 0, 0.068, 0.011, 0.021, 0.055, 0,
    // Back-left upper
    0, 0.34, 0, 0, 0.068, -0.011, -0.021, 0.055, 0,
    // Back-right upper
    0, 0.34, 0, 0.021, 0.055, 0, 0, 0.068, -0.011,
    // Front-left lower bevel
    0, 0.0, 0, 0, 0.068, 0.011, -0.021, 0.055, 0,
    // Front-right lower bevel
    0, 0.0, 0, 0.021, 0.055, 0, 0, 0.068, 0.011,
    // Back-left lower bevel
    0, 0.0, 0, -0.021, 0.055, 0, 0, 0.068, -0.011,
    // Back-right lower bevel
    0, 0.0, 0, 0, 0.068, -0.011, 0.021, 0.055, 0,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/** 明代鸟铳雕塑曲面木托（细长前护木 + 弯弧枪颈 + 贴腮枪托，对齐 T02） */
function buildMatchlockStockGeometry(isArmy = false): THREE.BufferGeometry {
  // Side profile in XY, extruded along Z then rotated so barrel points +Z
  const shape = new THREE.Shape();
  // Buttplate back-bottom (-0.42, -0.105) -> top (-0.40, -0.015) -> curved wrist -> forend (+0.78)
  shape.moveTo(-0.42, -0.105);
  shape.lineTo(-0.395, -0.012);
  shape.quadraticCurveTo(-0.24, -0.015, -0.14, 0.008); // Cheek comb to wrist
  shape.lineTo(0.76, 0.01); // Long slender wooden forend under barrel
  shape.lineTo(0.78, -0.012);
  shape.lineTo(-0.08, -0.026);
  shape.quadraticCurveTo(-0.18, -0.032, -0.26, -0.068); // Curved pistol-like Ming bird-gun grip
  shape.lineTo(-0.42, -0.105);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: isArmy ? 0.036 : 0.028,
    bevelEnabled: !isArmy,
    bevelThickness: 0.007,
    bevelSize: 0.006,
    bevelSegments: 3,
    curveSegments: isArmy ? 5 : 16,
  });
  geo.translate(0, 0, isArmy ? -0.018 : -0.014);
  geo.rotateY(-Math.PI / 2); // Now +X became +Z (muzzle forward!)
  geo.computeVertexNormals();
  return geo;
}

/** 明代鸟铳护圈扳机框 */
function buildMatchlockTriggerGuardGeometry(isArmy = false): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.026, -0.03),
    new THREE.Vector3(0, -0.064, -0.065),
    new THREE.Vector3(0, -0.072, -0.125),
    new THREE.Vector3(0, -0.044, -0.175),
  ]);
  const geo = new THREE.TubeGeometry(curve, isArmy ? 5 : 12, 0.0042, isArmy ? 3 : 6, false);
  geo.computeVertexNormals();
  return geo;
}

/** 后金反曲复合弓（TubeGeometry 沿 CatmullRomCurve3 弯出双反曲弓梢，对齐 T03） */
function buildRecurveBowGeometry(isArmy = false): THREE.BufferGeometry {
  // Local Y = vertical bow axis (-0.68..+0.68), +Z = forward (belly/back), -Z = string side
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.66, -0.095), // Lower siyah tip (recurves back forward at tip)
    new THREE.Vector3(0, -0.57, -0.155), // Lower knee
    new THREE.Vector3(0, -0.41, -0.035), // Lower working limb
    new THREE.Vector3(0, -0.19, 0.072), // Lower fade
    new THREE.Vector3(0, 0.0, 0.048), // Recessed handle grip
    new THREE.Vector3(0, 0.19, 0.072), // Upper fade
    new THREE.Vector3(0, 0.41, -0.035), // Upper working limb
    new THREE.Vector3(0, 0.57, -0.155), // Upper knee
    new THREE.Vector3(0, 0.66, -0.095), // Upper siyah tip
  ]);
  const geo = new THREE.TubeGeometry(
    curve,
    isArmy ? 14 : 36,
    isArmy ? 0.014 : 0.0125,
    isArmy ? 5 : 10,
    false,
  );
  // Flatten cross-section subtly into authentic composite bow limb profile
  geo.scale(0.85, 1.0, 1.35);
  geo.computeVertexNormals();
  return geo;
}

/** 后金左臂弯曲腰刀鞘（TubeGeometry 沿微弯曲线，对齐 T03） */
function buildScabbardGeometry(isArmy = false): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, -0.25, -0.012),
    new THREE.Vector3(0, -0.52, -0.048),
    new THREE.Vector3(0, -0.76, -0.105),
  ]);
  const geo = new THREE.TubeGeometry(curve, isArmy ? 7 : 18, 0.019, isArmy ? 5 : 10, false);
  geo.scale(0.62, 1.0, 1.48);
  geo.computeVertexNormals();
  return geo;
}

/** 后金单刃弯曲腰刀刃（ExtrudeGeometry 优雅弧弯刀身） */
function buildSaberBladeGeometry(isArmy = false): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(0.016, 0.34, 0.068, 0.68); // Curved spine
  shape.lineTo(0.088, 0.72); // Sharp tip
  shape.quadraticCurveTo(0.058, 0.64, 0.038, 0.56); // Curved cutting belly
  shape.quadraticCurveTo(-0.012, 0.28, -0.022, 0);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: isArmy ? 0.008 : 0.005,
    bevelEnabled: !isArmy,
    bevelThickness: 0.0025,
    bevelSize: 0.002,
    bevelSegments: 2,
    curveSegments: isArmy ? 6 : 14,
  });
  geo.translate(0, 0, isArmy ? -0.004 : -0.0025);
  geo.rotateY(Math.PI / 2); // Edge faces +Z
  geo.computeVertexNormals();
  return geo;
}

/** 左臂多圈螺旋火绳（TubeGeometry 缠绕，对齐 T02） */
function buildMatchCoilGeometry(isArmy = false): THREE.BufferGeometry {
  if (isArmy) {
    const pts: THREE.Vector3[] = [];
    const turns = 2.5;
    const steps = 14;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const ang = t * Math.PI * 2 * turns;
      const r = 0.066 + Math.sin(t * Math.PI) * 0.004;
      const y = (t - 0.5) * 0.068;
      pts.push(new THREE.Vector3(Math.cos(ang) * r, y, Math.sin(ang) * r));
    }
    const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 14, 0.009, 4, false);
    geo.computeVertexNormals();
    return geo;
  }
  const pts: THREE.Vector3[] = [];
  const turns = 4.5;
  const steps = 64;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ang = t * Math.PI * 2 * turns;
    const r = 0.064 + Math.sin(t * Math.PI) * 0.005;
    const y = (t - 0.5) * 0.075;
    pts.push(new THREE.Vector3(Math.cos(ang) * r, y, Math.sin(ang) * r));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new THREE.TubeGeometry(curve, 56, 0.0068, 8, false);
  geo.computeVertexNormals();
  return geo;
}

/** 明军粗藤圆牌（弧形凸盾面，直径 ~0.78m，迎向高空俯视辨识） */
function buildRoundShieldGeometry(segs: number, isArmy = false): THREE.BufferGeometry {
  const pts = isArmy
    ? [
        new THREE.Vector2(0.0, 0.092),
        new THREE.Vector2(0.14, 0.078),
        new THREE.Vector2(0.28, 0.044),
        new THREE.Vector2(0.39, 0.0),
      ]
    : [
        new THREE.Vector2(0.0, 0.092),
        new THREE.Vector2(0.10, 0.084),
        new THREE.Vector2(0.22, 0.062),
        new THREE.Vector2(0.34, 0.026),
        new THREE.Vector2(0.39, 0.0),
        new THREE.Vector2(0.372, -0.014),
        new THREE.Vector2(0.19, 0.036),
        new THREE.Vector2(0.0, 0.062),
      ];
  const geo = new THREE.LatheGeometry(pts, segs);
  geo.rotateX(Math.PI / 2); // 凸面朝 +Z
  geo.computeVertexNormals();
  geo.userData.isThinSheet = true;
  return geo;
}

/** 后金巴牙喇双手重刃长兵（斩马大刀/宽厚弯刃，明显区别于明军窄尖长枪，严禁欧式重斧） */
function buildHeavyPoleBladeGeometry(isArmy = false): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.018, 0.0);
  shape.lineTo(0.028, 0.0);
  shape.quadraticCurveTo(0.048, 0.3, 0.088, 0.6);
  shape.lineTo(0.052, 0.76);
  shape.quadraticCurveTo(0.008, 0.58, -0.018, 0.28);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: isArmy ? 0.012 : 0.008,
    bevelEnabled: !isArmy,
    bevelThickness: 0.003,
    bevelSize: 0.0025,
    bevelSegments: 1,
    curveSegments: isArmy ? 5 : 8,
  });
  geo.translate(0, 0.72, isArmy ? -0.006 : -0.004);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/** 北方实战战马躯干（椭球圆润收口、前胸饱满、中背受鞍微凹、后臀浑圆，绝无马铠） */
function buildHorseBarrelGeometry(segR: number, segH: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(1, 1, 1.66, segR, segH, false);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i); // -0.83..+0.83 -> becomes tail(-Z) to chest(+Z) after rotateX(PI/2)
    const z = pos.getZ(i);
    const t = Math.max(0, Math.min(1, (y + 0.83) / 1.66)); // 0 = rump (-Z), 1 = chest (+Z)
    const rFactor = Math.hypot(x, z) > 0.001 ? 1 : 0;

    // 前胸与后臀平滑椭球收圆，消除六棱木箱截面感
    let endScale = 1.0;
    let yAdjusted = y;
    if (t < 0.2) {
      const u = (0.2 - t) / 0.2;
      endScale = Math.sqrt(Math.max(0.08, 1.0 - u * u * 0.9));
      if (rFactor === 0) yAdjusted -= 0.04;
    } else if (t > 0.8) {
      const u = (t - 0.8) / 0.2;
      endScale = Math.sqrt(Math.max(0.08, 1.0 - u * u * 0.9));
      if (rFactor === 0) yAdjusted += 0.04;
    }

    const flankTuck = 1.0 - Math.exp(-Math.pow((t - 0.34) / 0.14, 2)) * 0.095;
    const chestFlare = t > 0.62 ? 1.0 + ((t - 0.62) / 0.38) * 0.11 : 1.0;
    const haunchSwell = Math.exp(-Math.pow((t - 0.18) / 0.14, 2)) * 0.08;
    const rx = (0.252 + Math.sin(t * Math.PI) * 0.128) * flankTuck * endScale * (chestFlare + haunchSwell);
    const ry = (0.288 + Math.sin(t * Math.PI) * 0.142) * endScale;
    const saddleDip = Math.exp(-Math.pow((t - 0.52) / 0.16, 2)) * 0.058;
    const withersRise = Math.exp(-Math.pow((t - 0.72) / 0.09, 2)) * 0.032;
    const angle = Math.atan2(x, z);
    const nx = Math.sin(angle) * rx * rFactor;
    const nz =
      Math.cos(angle) * ry * rFactor +
      (Math.cos(angle) > 0 ? (-saddleDip + withersRise) * endScale : 0);
    pos.setXYZ(i, nx, yAdjusted, nz);
  }
  geo.rotateX(Math.PI / 2); // Now +Z is chest forward, +Y is back up
  geo.computeVertexNormals();
  return geo;
}

/** 战马弯曲弓颈（起点枢轴 y=0,z=0，向 +Y/+Z 伸展，加厚肌群轮廓） */
function buildHorseNeckGeometry(seg: number, isArmy = false): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [
    new THREE.Vector3(0, -0.06, -0.03),
    new THREE.Vector3(0, 0.24, 0.13),
    new THREE.Vector3(0, 0.50, 0.24),
    new THREE.Vector3(0, 0.66, 0.30),
  ];
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new THREE.TubeGeometry(curve, seg, 0.176, isArmy ? 6 : Math.max(6, seg >> 1), false);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.max(0, Math.min(1, y / 0.68));
    const x = pos.getX(i) * (0.84 - 0.28 * t);
    const z = pos.getZ(i) + Math.sin(t * Math.PI) * 0.015;
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** 战马雕塑长首（额宽颊丰吻窄，非平直圆筒） */
function buildHorseHeadGeometry(seg: number, isArmy = false): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.066, 0.128, 0.56, seg, isArmy ? 3 : 5, false);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i); // -0.28 (base/poll) .. +0.28 (muzzle)
    let z = pos.getZ(i);
    const t = (y + 0.28) / 0.56; // 0 = poll/jowl, 1 = muzzle
    // Cheek jowl swell near base, slender bridge in mid, soft muzzle flare at tip
    const jowl = Math.exp(-Math.pow((t - 0.18) / 0.16, 2));
    const bridgePinch = Math.exp(-Math.pow((t - 0.65) / 0.22, 2));
    x *= 0.84 * (1 + jowl * 0.16 - bridgePinch * 0.1);
    z *= 1.16 * (1 + jowl * 0.18 - bridgePinch * 0.08);
    if (z < 0) z -= jowl * 0.025; // lower jaw contour
    pos.setXYZ(i, x, y, z);
  }
  geo.rotateX(Math.PI * 0.66);
  geo.translate(0, -0.08, 0.16);
  geo.computeVertexNormals();
  return geo;
}

/** 战马皮缰笼头（无任何马铠，仅为寻常笼头与缰绳） */
function buildHorseBridleGeometry(isArmy = false): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.085, 0.64, 0.27),
    new THREE.Vector3(-0.072, 0.48, 0.54),
    new THREE.Vector3(0.0, 0.45, 0.59),
    new THREE.Vector3(0.072, 0.48, 0.54),
    new THREE.Vector3(0.085, 0.64, 0.27),
    new THREE.Vector3(0.11, 0.34, 0.02),
    new THREE.Vector3(0.0, 0.28, -0.18),
    new THREE.Vector3(-0.11, 0.34, 0.02),
    new THREE.Vector3(-0.085, 0.64, 0.27),
  ]);
  const geo = new THREE.TubeGeometry(curve, isArmy ? 10 : 24, 0.0085, isArmy ? 3 : 6, false);
  geo.computeVertexNormals();
  return geo;
}

function buildHorseBlanketGeometry(isArmy = false): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(
    0.375,
    0.405,
    0.66,
    isArmy ? 8 : 12,
    isArmy ? 1 : 2,
    true,
    -1.05,
    2.1,
  );
  geo.rotateZ(Math.PI / 2);
  geo.rotateY(Math.PI / 2);
  geo.scale(1.0, 0.85, 1.0);
  geo.computeVertexNormals();
  geo.userData.isThinSheet = true;
  return geo;
}

function buildHorseSaddleGeometry(isArmy = false): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.26, 0.02);
  shape.lineTo(-0.22, 0.13);
  shape.quadraticCurveTo(-0.08, 0.04, 0.0, 0.03);
  shape.quadraticCurveTo(0.10, 0.04, 0.22, 0.12);
  shape.lineTo(0.25, 0.01);
  shape.quadraticCurveTo(0.0, -0.03, -0.26, 0.02);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.34,
    bevelEnabled: !isArmy,
    bevelThickness: 0.015,
    bevelSize: 0.012,
    bevelSegments: 1,
    curveSegments: isArmy ? 4 : 6,
  });
  geo.translate(0, 0, -0.17);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function getSharedGeometries(quality: 'high' | 'army' = 'high'): SharedGeometries {
  const isArmy = quality === 'army';
  if (isArmy && cachedArmyGeos) return cachedArmyGeos;
  if (!isArmy && cachedHighGeos) return cachedHighGeos;

  const sL = isArmy ? 7 : 16; // lathe/cyl segs
  const sH = isArmy ? 8 : 22; // helmet/ring segs
  const sT = isArmy ? 10 : 20; // torso/belt segs

  let shinPuttee: THREE.BufferGeometry;
  let shinBoot: THREE.BufferGeometry;
  let thigh: THREE.BufferGeometry;
  let upperArm: THREE.BufferGeometry;
  let forearm: THREE.BufferGeometry;
  let pouch: THREE.BufferGeometry;
  let quiverBody: THREE.BufferGeometry;

  if (isArmy) {
    const putteePtsArmy: THREE.Vector2[] = [
      new THREE.Vector2(0.044, 0.0),
      new THREE.Vector2(0.052, 0.14),
      new THREE.Vector2(0.064, 0.30),
      new THREE.Vector2(0.064, 0.4),
    ];
    shinPuttee = new THREE.LatheGeometry(putteePtsArmy, sL);
    shinPuttee.translate(0, -0.4, 0);

    const bootPtsArmy: THREE.Vector2[] = [
      new THREE.Vector2(0.049, 0.0),
      new THREE.Vector2(0.061, 0.18),
      new THREE.Vector2(0.077, 0.36),
      new THREE.Vector2(0.068, 0.4),
    ];
    shinBoot = new THREE.LatheGeometry(bootPtsArmy, sL);
    shinBoot.translate(0, -0.4, 0);

    const thighPtsArmy: THREE.Vector2[] = [
      new THREE.Vector2(0.066, 0.0),
      new THREE.Vector2(0.102, 0.16),
      new THREE.Vector2(0.095, 0.41),
    ];
    thigh = new THREE.LatheGeometry(thighPtsArmy, sL);
    thigh.translate(0, -0.41, 0);

    upperArm = new THREE.CylinderGeometry(0.066, 0.052, 0.28, 6, 1, true);
    upperArm.translate(0, -0.14, 0);

    forearm = new THREE.CylinderGeometry(0.054, 0.038, 0.26, 6, 1, true);
    forearm.translate(0, -0.13, 0);

    const pouchShapeArmy = new THREE.Shape();
    pouchShapeArmy.moveTo(-0.046, 0);
    pouchShapeArmy.lineTo(0.046, 0);
    pouchShapeArmy.lineTo(0.042, -0.11);
    pouchShapeArmy.lineTo(0, -0.125);
    pouchShapeArmy.lineTo(-0.042, -0.11);
    pouchShapeArmy.closePath();
    pouch = new THREE.ExtrudeGeometry(pouchShapeArmy, {
      depth: 0.04,
      bevelEnabled: false,
    });
    pouch.translate(0, 0, -0.02);

    const quiverPtsArmy = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.044, 0.02),
      new THREE.Vector2(0.058, 0.22),
      new THREE.Vector2(0.072, 0.44),
    ];
    quiverBody = new THREE.LatheGeometry(quiverPtsArmy, 7);
    quiverBody.scale(0.65, 1.0, 1.18);
  } else {
    const putteePts: THREE.Vector2[] = [
      new THREE.Vector2(0.044, 0.0),
      new THREE.Vector2(0.048, 0.05),
      new THREE.Vector2(0.053, 0.11),
      new THREE.Vector2(0.051, 0.15),
      new THREE.Vector2(0.061, 0.22),
      new THREE.Vector2(0.058, 0.26),
      new THREE.Vector2(0.066, 0.32),
      new THREE.Vector2(0.062, 0.36),
      new THREE.Vector2(0.064, 0.4),
    ];
    shinPuttee = new THREE.LatheGeometry(putteePts, sL);
    shinPuttee.translate(0, -0.4, 0);

    const bootPts: THREE.Vector2[] = [
      new THREE.Vector2(0.049, 0.0),
      new THREE.Vector2(0.052, 0.07),
      new THREE.Vector2(0.063, 0.2),
      new THREE.Vector2(0.071, 0.32),
      new THREE.Vector2(0.079, 0.365),
      new THREE.Vector2(0.068, 0.395),
    ];
    shinBoot = new THREE.LatheGeometry(bootPts, sL);
    shinBoot.translate(0, -0.4, 0);

    const thighPts: THREE.Vector2[] = [
      new THREE.Vector2(0.066, 0.0),
      new THREE.Vector2(0.096, 0.065),
      new THREE.Vector2(0.104, 0.15),
      new THREE.Vector2(0.098, 0.28),
      new THREE.Vector2(0.094, 0.41),
    ];
    thigh = new THREE.LatheGeometry(thighPts, sL);
    thigh.translate(0, -0.41, 0);

    const uArmPts: THREE.Vector2[] = [
      new THREE.Vector2(0.052, 0.0),
      new THREE.Vector2(0.064, 0.07),
      new THREE.Vector2(0.068, 0.16),
      new THREE.Vector2(0.062, 0.28),
    ];
    upperArm = new THREE.LatheGeometry(uArmPts, sL);
    upperArm.translate(0, -0.28, 0);

    const fArmPts: THREE.Vector2[] = [
      new THREE.Vector2(0.036, 0.0),
      new THREE.Vector2(0.044, 0.05),
      new THREE.Vector2(0.051, 0.16),
      new THREE.Vector2(0.054, 0.26),
    ];
    forearm = new THREE.LatheGeometry(fArmPts, sL);
    forearm.translate(0, -0.26, 0);

    const pouchShape = new THREE.Shape();
    pouchShape.moveTo(-0.048, 0);
    pouchShape.lineTo(0.048, 0);
    pouchShape.quadraticCurveTo(0.058, -0.08, 0.042, -0.115);
    pouchShape.quadraticCurveTo(0, -0.132, -0.042, -0.115);
    pouchShape.quadraticCurveTo(-0.058, -0.08, -0.048, 0);
    pouch = new THREE.ExtrudeGeometry(pouchShape, {
      depth: 0.036,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.006,
      bevelSegments: 1,
      curveSegments: 10,
    });
    pouch.translate(0, 0, -0.018);

    const quiverPts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.042, 0.015),
      new THREE.Vector2(0.054, 0.14),
      new THREE.Vector2(0.064, 0.32),
      new THREE.Vector2(0.072, 0.44),
    ];
    quiverBody = new THREE.LatheGeometry(quiverPts, sL);
    quiverBody.scale(0.65, 1.0, 1.18);
  }

  // 护臂腕甲（贴合前臂中下段，增强甲胄分层轮廓）
  const bracer = new THREE.CylinderGeometry(0.056, 0.044, 0.165, isArmy ? 6 : 12, 1, isArmy);
  bracer.translate(0, -0.155, 0);

  // 后金层叠绵甲/札甲胸腰饰带环
  const lamellarBand = new THREE.TorusGeometry(0.186, 0.014, isArmy ? 3 : 6, isArmy ? 10 : 18);
  lamellarBand.rotateX(Math.PI / 2);
  lamellarBand.scale(1.14, 1.0, 0.8);

  const neck = new THREE.CylinderGeometry(0.053, 0.068, 0.11, sL, 1, isArmy);
  neck.translate(0, 0.04, 0);

  const pelvisBase = new THREE.CylinderGeometry(0.155, 0.148, 0.14, sL, 1, isArmy);
  pelvisBase.scale(1.06, 1.0, 0.76);

  const beltRing = new THREE.TorusGeometry(0.152, 0.025, isArmy ? 4 : 10, sT);
  beltRing.rotateX(Math.PI / 2);
  beltRing.scale(1.08, 1.0, 0.78);

  const chestMirror = new THREE.CylinderGeometry(0.078, 0.078, 0.016, isArmy ? 10 : 16);
  chestMirror.rotateX(Math.PI / 2);

  const sashTailShape = new THREE.Shape();
  sashTailShape.moveTo(-0.024, 0);
  sashTailShape.lineTo(0.024, 0);
  sashTailShape.lineTo(0.032, -0.34);
  sashTailShape.lineTo(0.008, -0.37);
  sashTailShape.lineTo(-0.028, -0.35);
  sashTailShape.closePath();
  const sashTail = new THREE.ExtrudeGeometry(sashTailShape, {
    depth: 0.01,
    bevelEnabled: !isArmy,
    bevelThickness: 0.003,
    bevelSize: 0.003,
    bevelSegments: 1,
  });
  sashTail.translate(0, 0, -0.005);

  const powderFlask = new THREE.SphereGeometry(0.048, isArmy ? 7 : 14, isArmy ? 5 : 10);
  powderFlask.scale(1.0, 1.06, 0.74);

  const jinFurTrim = new THREE.TorusGeometry(
    0.152,
    0.018,
    isArmy ? 4 : 10,
    isArmy ? 8 : sH,
    Math.PI * 2 - 1.24,
  );
  jinFurTrim.rotateX(Math.PI / 2);
  jinFurTrim.rotateY(-Math.PI / 2 - 0.62);

  const jinCollarRim = new THREE.TorusGeometry(0.088, 0.015, isArmy ? 4 : 8, isArmy ? 8 : 18);
  jinCollarRim.rotateX(Math.PI / 2);

  const jinPlumeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.215, 0),
    new THREE.Vector3(0, 0.258, -0.028),
    new THREE.Vector3(0, 0.205, -0.088),
  ]);
  const jinPlume = new THREE.TubeGeometry(
    jinPlumeCurve,
    isArmy ? 5 : 12,
    0.0155,
    isArmy ? 4 : 8,
    false,
  );

  // 明军铁盔红缨垂穗（从盔顶柱垂落）
  const mingSpearPlumeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.194, 0),
    new THREE.Vector3(0, 0.228, -0.028),
    new THREE.Vector3(0, 0.168, -0.095),
  ]);
  const mingSpearPlume = new THREE.TubeGeometry(
    mingSpearPlumeCurve,
    isArmy ? 5 : 12,
    0.015,
    isArmy ? 4 : 8,
    false,
  );

  const mingHatPlumeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.185, 0),
    new THREE.Vector3(0, 0.195, -0.045),
    new THREE.Vector3(0, 0.115, -0.125),
  ]);
  const mingHatPlume = new THREE.TubeGeometry(
    mingHatPlumeCurve,
    isArmy ? 5 : 12,
    0.016,
    isArmy ? 4 : 8,
    false,
  );

  const spearShaft = new THREE.CylinderGeometry(0.015, 0.019, 3.22, isArmy ? 6 : 12, 1, isArmy);
  spearShaft.translate(0, 0.56, 0);

  const cavSpearShaft = new THREE.CylinderGeometry(0.016, 0.02, 2.68, isArmy ? 6 : 10, 1, isArmy);
  cavSpearShaft.translate(0, 0.46, 0);

  const spearSocket = new THREE.CylinderGeometry(0.02, 0.017, 0.12, isArmy ? 6 : 12, 1, isArmy);
  spearSocket.translate(0, 2.12, 0);

  const spearTassel = new THREE.ConeGeometry(0.090, 0.30, isArmy ? 8 : 14, 1, true);
  spearTassel.translate(0, 2.06, 0);

  const cavPennantPos = new Float32Array([
    0, 1.88, -0.015,
    0, 1.56, -0.015,
    0, 1.73, -0.34,
  ]);
  const cavPennant = new THREE.BufferGeometry();
  cavPennant.setAttribute('position', new THREE.BufferAttribute(cavPennantPos, 3));
  cavPennant.computeVertexNormals();
  cavPennant.userData.isThinSheet = true;

  const helmetFinial = new THREE.ConeGeometry(0.021, 0.058, isArmy ? 6 : 12);
  helmetFinial.translate(0, 0.026, 0);

  const jinBrowBand = new THREE.TorusGeometry(
    0.116,
    0.011,
    isArmy ? 3 : 5,
    isArmy ? 7 : 18,
    Math.PI * 1.15,
  );
  jinBrowBand.rotateX(Math.PI / 2);
  jinBrowBand.rotateY(-Math.PI * 0.575);

  const shieldBody = buildRoundShieldGeometry(isArmy ? 14 : 24, isArmy);
  // 北方木皮圆牌外沿包铁护边浮雕轮廓
  const shieldRimRing = new THREE.TorusGeometry(0.382, 0.018, isArmy ? 4 : 8, isArmy ? 14 : 24);
  shieldRimRing.translate(0, 0, 0.005);
  const shieldBoss = new THREE.SphereGeometry(
    0.084,
    isArmy ? 8 : 14,
    isArmy ? 4 : 10,
    0,
    Math.PI * 2,
    0,
    Math.PI * 0.5,
  );
  shieldBoss.rotateX(Math.PI / 2);
  shieldBoss.translate(0, 0, 0.08);

  const heavyPoleShaft = new THREE.CylinderGeometry(0.02, 0.023, 1.56, isArmy ? 6 : 10, 1, isArmy);
  heavyPoleShaft.translate(0, 0.12, 0);
  const heavyPoleCollar = new THREE.CylinderGeometry(0.032, 0.026, 0.075, isArmy ? 6 : 12);
  heavyPoleCollar.translate(0, 0.74, 0);

  const matchlockBarrel = new THREE.CylinderGeometry(0.0155, 0.0195, 1.14, isArmy ? 6 : 12, 1, isArmy);
  matchlockBarrel.rotateX(Math.PI / 2);
  matchlockBarrel.translate(0, 0.024, 0.48);

  const matchlockRamrod = new THREE.CylinderGeometry(0.0045, 0.0045, 0.84, 4, 1, isArmy);
  matchlockRamrod.rotateX(Math.PI / 2);
  matchlockRamrod.translate(0, -0.006, 0.46);

  const matchlockLockplate = new THREE.BoxGeometry(0.008, 0.028, 0.145);
  matchlockLockplate.translate(-0.019, 0.006, 0.0);

  const matchlockBand = new THREE.CylinderGeometry(0.02, 0.02, 0.015, isArmy ? 6 : 10);
  matchlockBand.rotateX(Math.PI / 2);

  const matchlockEmber = new THREE.SphereGeometry(0.014, isArmy ? 5 : 6, isArmy ? 4 : 5);

  const strapCurve = new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(-0.125, 0.43, 0.04),
      new THREE.Vector3(-0.02, 0.25, 0.125),
      new THREE.Vector3(0.135, 0.06, 0.05),
      new THREE.Vector3(0.13, 0.05, -0.06),
      new THREE.Vector3(0.0, 0.25, -0.115),
      new THREE.Vector3(-0.12, 0.43, -0.05),
    ],
    true,
  );
  const matchlockStrap = new THREE.TubeGeometry(
    strapCurve,
    isArmy ? 10 : 28,
    0.0115,
    isArmy ? 4 : 8,
    true,
  );

  const serpCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.024, 0.004, -0.025),
    new THREE.Vector3(-0.031, 0.028, -0.005),
    new THREE.Vector3(-0.028, 0.044, 0.026),
  ]);
  const matchlockSerpentine = new THREE.TubeGeometry(serpCurve, isArmy ? 5 : 12, 0.0048, isArmy ? 4 : 5, false);

  const cordCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.026, -0.018, -0.08),
    new THREE.Vector3(-0.035, 0.035, -0.02),
    new THREE.Vector3(-0.028, 0.056, 0.035),
    new THREE.Vector3(-0.022, 0.045, 0.068),
  ]);
  const matchlockCord = new THREE.TubeGeometry(cordCurve, isArmy ? 7 : 14, 0.0042, isArmy ? 4 : 5, false);

  const arrowShaft = new THREE.CylinderGeometry(0.0038, 0.0042, 0.72, 4, 1, isArmy);
  arrowShaft.rotateX(Math.PI / 2);
  arrowShaft.translate(0, 0, 0.36);

  const arrowTip = new THREE.ConeGeometry(0.0085, 0.042, 4);
  arrowTip.rotateX(Math.PI / 2);
  arrowTip.translate(0, 0, 0.735);

  const arrowFletch = new THREE.ConeGeometry(0.018, 0.095, 3, 1, true);
  arrowFletch.rotateX(-Math.PI / 2);
  arrowFletch.translate(0, 0, 0.06);

  const scabbardThroat = new THREE.CylinderGeometry(0.024, 0.024, 0.03, 6);
  const saberGrip = new THREE.CylinderGeometry(0.012, 0.014, 0.15, isArmy ? 6 : 8);
  saberGrip.translate(0, -0.075, 0);
  const saberGuard = new THREE.CylinderGeometry(0.036, 0.034, 0.011, isArmy ? 8 : 10);
  const armyHiltStub = new THREE.BoxGeometry(0.056, 0.14, 0.028);
  armyHiltStub.translate(0, 0.07, 0);
  const browBar = new THREE.BoxGeometry(0.034, 0.007, 0.008);

  const bowGrip = new THREE.CylinderGeometry(0.016, 0.016, 0.14, isArmy ? 6 : 8);
  const bowCase = new THREE.BoxGeometry(0.048, 0.44, 0.145);
  bowCase.translate(0, -0.2, 0);
  const stowedBowTip = new THREE.BoxGeometry(0.024, 0.18, 0.046);
  stowedBowTip.translate(0, 0.08, -0.02);
  const quiverFletchCluster = new THREE.ConeGeometry(0.038, 0.095, 4, 1);
  quiverFletchCluster.rotateX(Math.PI);
  quiverFletchCluster.translate(0, 0.045, 0);

  // 战马解剖几何（雕塑感肌肉躯干、弓颈、马首、马耳、皮缰、鞍鞯、马镫，严禁任何马铠！）
  const horseBarrel = buildHorseBarrelGeometry(isArmy ? 10 : 20, isArmy ? 6 : 14);
  const horseNeck = buildHorseNeckGeometry(isArmy ? 7 : 14, isArmy);
  const horseHead = buildHorseHeadGeometry(isArmy ? 8 : 14, isArmy);
  const horseEar = new THREE.ConeGeometry(0.032, 0.115, 5);
  const horseBridle = buildHorseBridleGeometry(isArmy);
  const manePts = [
    new THREE.Vector3(0, 0.05, -0.08),
    new THREE.Vector3(0, 0.32, 0.04),
    new THREE.Vector3(0, 0.62, 0.16),
  ];
  const horseMane = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(manePts),
    isArmy ? 6 : 10,
    isArmy ? 0.054 : 0.048,
    isArmy ? 4 : 6,
    false,
  );
  horseMane.scale(0.45, 1.0, 1.0);

  const tailPts = [
    new THREE.Vector3(0, 0.0, 0.0),
    new THREE.Vector3(0, -0.25, -0.14),
    new THREE.Vector3(0, -0.62, -0.19),
    new THREE.Vector3(0, -0.88, -0.14),
  ];
  const horseTail = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(tailPts),
    isArmy ? 6 : 12,
    isArmy ? 0.068 : 0.062,
    isArmy ? 4 : 6,
    false,
  );
  const horseUpperLeg = new THREE.CylinderGeometry(0.082, 0.048, 0.54, isArmy ? 6 : 10, 1, isArmy);
  horseUpperLeg.translate(0, -0.27, 0);
  const horseLowerLeg = new THREE.CylinderGeometry(0.045, 0.034, 0.54, isArmy ? 6 : 10, 1, isArmy);
  horseLowerLeg.translate(0, -0.27, 0);
  const horseHoof = new THREE.CylinderGeometry(0.038, 0.052, 0.09, isArmy ? 6 : 10);
  horseHoof.translate(0, -0.56, 0.01);

  const horseBlanket = buildHorseBlanketGeometry(isArmy);
  const horseSaddle = buildHorseSaddleGeometry(isArmy);
  const horseGirth = new THREE.TorusGeometry(0.32, 0.018, isArmy ? 4 : 5, isArmy ? 10 : 18);
  const horseStirrupStrap = new THREE.CylinderGeometry(0.01, 0.01, 0.58, isArmy ? 4 : 5, 1, isArmy);
  const horseStirrupIron = new THREE.TorusGeometry(0.05, 0.01, isArmy ? 4 : 5, isArmy ? 7 : 10);

  const result: SharedGeometries = {
    head: buildSculptedHeadGeometry(isArmy),
    neck,
    torsoArmored: buildAnatomicalTorsoGeometry(1.0, isArmy),
    torsoHeavy: buildAnatomicalTorsoGeometry(1.48, isArmy),
    torsoLight: buildAnatomicalTorsoGeometry(0.35, isArmy),
    pelvisBase,
    pauldron: buildPauldronGeometry(isArmy),
    chestMirror,
    upperArm,
    forearm,
    bracer,
    hand: buildSculptedHandGeometry(isArmy),
    thigh,
    shinPuttee,
    shinBoot,
    bootFoot: buildBootFootGeometry(isArmy),
    tassetPanel: buildTassetPanelGeometry(0.36, 0.168, 0.215, 1.16, isArmy),
    robeSkirtPanel: buildTassetPanelGeometry(0.45, 0.16, 0.228, 1.24, isArmy),
    lamellarBand,
    beltRing,
    sashKnot: new THREE.SphereGeometry(0.042, isArmy ? 6 : 12, isArmy ? 4 : 10),
    sashTail,
    pouch,
    powderFlask,
    matchCoil: buildMatchCoilGeometry(isArmy),
    mingSpearHelmet: buildMingSpearHelmetGeometry(isArmy),
    mingSpearPlume,
    mingNeckFlap: buildMingNeckFlapGeometry(isArmy),
    mingHatHelmet: buildMingHatHelmetGeometry(isArmy),
    mingHatPlume,
    helmetChinStrap: buildHelmetChinStrapGeometry(isArmy),
    jinHelmet: buildJinHelmetGeometry(isArmy),
    jinVisor: buildJinVisorGeometry(isArmy),
    jinFurFlap: buildJinFurFlapGeometry(isArmy),
    jinFurTrim,
    jinPlume,
    helmetFinial,
    jinBrowBand,
    spearShaft,
    cavSpearShaft,
    spearBlade: buildSpearBladeGeometry(),
    spearSocket,
    spearTassel,
    cavPennant,
    shieldBody,
    shieldRimRing,
    shieldBoss,
    heavyPoleShaft,
    heavyPoleCollar,
    heavyPoleBlade: buildHeavyPoleBladeGeometry(isArmy),
    matchlockStock: buildMatchlockStockGeometry(isArmy),
    matchlockBarrel,
    matchlockRamrod,
    matchlockLockplate,
    matchlockTriggerGuard: buildMatchlockTriggerGuardGeometry(isArmy),
    matchlockSerpentine,
    matchlockCord,
    matchlockBand,
    matchlockEmber,
    matchlockStrap,
    recurveBow: buildRecurveBowGeometry(isArmy),
    bowGrip,
    bowCase,
    stowedBowTip,
    arrowShaft,
    arrowFletch,
    arrowTip,
    quiverBody,
    quiverFletchCluster,
    scabbard: buildScabbardGeometry(isArmy),
    scabbardThroat,
    saberBlade: buildSaberBladeGeometry(isArmy),
    saberGrip,
    saberGuard,
    armyHiltStub,
    browBar,
    jinCollarRim,
    horseBarrel,
    horseNeck,
    horseHead,
    horseEar,
    horseBridle,
    horseMane,
    horseTail,
    horseUpperLeg,
    horseLowerLeg,
    horseHoof,
    horseSaddle,
    horseBlanket,
    horseGirth,
    horseStirrupStrap,
    horseStirrupIron,
  };

  if (isArmy) cachedArmyGeos = result;
  else cachedHighGeos = result;
  return result;
}

function tagPbr<T extends THREE.Material>(
  mat: T,
  roughness: number,
  metalness: number,
  teamMask = 0,
  horseMask = 0,
): T {
  mat.userData.armyPbr = {
    roughness,
    metalness,
    teamMask,
    horseMask,
  } satisfies ArmyPbrTag;
  return mat;
}

function getSharedMaterials(textures: AssetTextureSet): SharedMaterials {
  if (cachedMats) return cachedMats;

  const mingArmorColors = [0xd6c4b8, 0xc9b4a7, 0xdfc9bc, 0xbfa89b];
  const mingArmorVariants = mingArmorColors.map((c) =>
    tagPbr(
      new THREE.MeshStandardMaterial({
        color: c,
        map: textures.mingArmor.map,
        bumpMap: textures.mingArmor.bumpMap,
        bumpScale: 0.028,
        roughnessMap: textures.mingArmor.roughnessMap,
        roughness: 0.84,
        metalness: 0.06,
        side: THREE.DoubleSide,
      }),
      0.84,
      0.06,
      1.0,
      0,
    ),
  );

  const mingClothColors = [0xe8d8d2, 0xd8c6bf, 0xf0e0da, 0xcbb8b0];
  const mingClothVariants = mingClothColors.map((c) =>
    tagPbr(
      new THREE.MeshStandardMaterial({
        color: c,
        map: textures.mingCloth.map,
        bumpMap: textures.mingCloth.bumpMap,
        bumpScale: 0.018,
        roughnessMap: textures.mingCloth.roughnessMap,
        roughness: 0.92,
        metalness: 0.0,
        side: THREE.DoubleSide,
      }),
      0.92,
      0.0,
      1.0,
      0,
    ),
  );

  const jinArmorColors = [0xdce4ee, 0xcad4df, 0xe4ebf4, 0xbfc9d6];
  const jinArmorVariants = jinArmorColors.map((c) =>
    tagPbr(
      new THREE.MeshStandardMaterial({
        color: c,
        map: textures.jinArmor.map,
        bumpMap: textures.jinArmor.bumpMap,
        bumpScale: 0.026,
        roughnessMap: textures.jinArmor.roughnessMap,
        roughness: 0.86,
        metalness: 0.05,
        side: THREE.DoubleSide,
      }),
      0.86,
      0.05,
      1.0,
      0,
    ),
  );

  const skinTones = [0xc99a78, 0xbe8d6b, 0xd1a483, 0xb58565];
  const skinVariants = skinTones.map((c) =>
    tagPbr(
      new THREE.MeshStandardMaterial({
        color: c,
        roughness: 0.62,
        metalness: 0.0,
      }),
      0.62,
      0.0,
      0,
      0,
    ),
  );

  const horseCoatColors = [0x6e462b, 0x4b2f1f, 0x824c31, 0x8b8b86];
  const horseCoats = horseCoatColors.map((c) =>
    tagPbr(
      new THREE.MeshStandardMaterial({
        color: c,
        roughness: 0.78,
        metalness: 0.0,
      }),
      0.78,
      0.0,
      0,
      1.0,
    ),
  );

  const armyHorseBaseCoat = tagPbr(
    new THREE.MeshStandardMaterial({
      color: 0x8c6d52,
      roughness: 0.78,
      metalness: 0.0,
    }),
    0.78,
    0.0,
    0,
    1.0,
  );

  cachedMats = {
    mingArmorVariants,
    mingClothVariants,
    jinArmorVariants,
    jinHeavyArmor: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0xa4b0bf,
        map: textures.jinArmor.map,
        bumpMap: textures.jinArmor.bumpMap,
        bumpScale: 0.032,
        roughnessMap: textures.jinArmor.roughnessMap,
        roughness: 0.46,
        metalness: 0.68,
        side: THREE.DoubleSide,
      }),
      0.46,
      0.68,
      0.55,
      0,
    ),
    jinUnderCloth: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0x9b8662,
        map: textures.canvasTent.map,
        bumpMap: textures.canvasTent.bumpMap,
        bumpScale: 0.014,
        roughness: 0.92,
        metalness: 0.0,
        side: THREE.DoubleSide,
      }),
      0.92,
      0.0,
      0,
      0,
    ),
    mingTrouserSpear: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0x6f5e46,
        map: textures.canvasTent.map,
        roughness: 0.92,
        metalness: 0.0,
      }),
      0.92,
      0.0,
      0,
      0,
    ),
    mingTrouserMatchlock: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0x424a54,
        map: textures.canvasTent.map,
        roughness: 0.92,
        metalness: 0.0,
      }),
      0.92,
      0.0,
      0,
      0,
    ),
    jinTrouser: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0x7b7566,
        map: textures.canvasTent.map,
        roughness: 0.92,
        metalness: 0.0,
      }),
      0.92,
      0.0,
      0,
      0,
    ),
    putteeLight: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0xb6a992,
        map: textures.canvasTent.map,
        bumpMap: textures.canvasTent.bumpMap,
        bumpScale: 0.018,
        roughness: 0.94,
        metalness: 0.0,
      }),
      0.94,
      0.0,
      0,
      0,
    ),
    putteeKhaki: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0x8d7d62,
        map: textures.canvasTent.map,
        bumpMap: textures.canvasTent.bumpMap,
        bumpScale: 0.018,
        roughness: 0.94,
        metalness: 0.0,
      }),
      0.94,
      0.0,
      0,
      0,
    ),
    darkIron: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0xb8bcc2,
        map: textures.darkIron.map,
        bumpMap: textures.darkIron.bumpMap,
        bumpScale: 0.022,
        roughnessMap: textures.darkIron.roughnessMap,
        roughness: 0.4,
        metalness: 0.84,
        side: THREE.DoubleSide,
      }),
      0.4,
      0.84,
      0,
      0,
    ),
    brightSteel: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0xd6dce2,
        map: textures.darkIron.map,
        roughness: 0.28,
        metalness: 0.92,
      }),
      0.28,
      0.92,
      0,
      0,
    ),
    antiqueBrass: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0xb68d4c,
        roughness: 0.36,
        metalness: 0.86,
      }),
      0.36,
      0.86,
      0,
      0,
    ),
    woodShaft: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0x9b744f,
        map: textures.woodPolished.map,
        bumpMap: textures.woodPolished.bumpMap,
        bumpScale: 0.012,
        roughness: 0.8,
        metalness: 0.0,
      }),
      0.8,
      0.0,
      0,
      0,
    ),
    walnutStock: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0x7e5332,
        map: textures.woodPolished.map,
        bumpMap: textures.woodPolished.bumpMap,
        bumpScale: 0.014,
        roughness: 0.8,
        metalness: 0.0,
      }),
      0.8,
      0.0,
      0,
      0,
    ),
    leatherDark: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0x564130,
        map: textures.leather.map,
        bumpMap: textures.leather.bumpMap,
        bumpScale: 0.018,
        roughness: 0.72,
        metalness: 0.02,
      }),
      0.72,
      0.02,
      0,
      0,
    ),
    leatherWarm: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0x8c6342,
        map: textures.leather.map,
        bumpMap: textures.leather.bumpMap,
        bumpScale: 0.018,
        roughness: 0.72,
        metalness: 0.02,
      }),
      0.72,
      0.02,
      0,
      0,
    ),
    rattanShield: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0xab8e58,
        map: textures.woodBark.map,
        bumpMap: textures.woodBark.bumpMap,
        bumpScale: 0.028,
        roughness: 0.88,
        metalness: 0.0,
        side: THREE.DoubleSide,
      }),
      0.88,
      0.0,
      0,
      0,
    ),
    crimsonSash: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0x982f24,
        map: textures.mingCloth.map,
        roughness: 0.9,
        metalness: 0.0,
        side: THREE.DoubleSide,
      }),
      0.9,
      0.0,
      0.55,
      0,
    ),
    whiteCollar: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0xd9cfc0,
        roughness: 0.92,
        metalness: 0.0,
      }),
      0.92,
      0.0,
      0,
      0,
    ),
    hempRope: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0xba9f6d,
        bumpMap: textures.canvasTent.bumpMap,
        bumpScale: 0.025,
        roughness: 0.95,
        metalness: 0.0,
      }),
      0.95,
      0.0,
      0,
      0,
    ),
    furTrim: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0x8e7c5d,
        bumpMap: textures.woodBark.bumpMap,
        bumpScale: 0.03,
        roughness: 0.96,
        metalness: 0.0,
      }),
      0.96,
      0.0,
      0,
      0,
    ),
    darkHair: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0x262220,
        roughness: 0.88,
        metalness: 0.0,
      }),
      0.88,
      0.0,
      0,
      0,
    ),
    skinVariants,
    horseCoats,
    armyHorseBaseCoat,
    horseMane: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0x25201d,
        roughness: 0.88,
        metalness: 0.0,
      }),
      0.88,
      0.0,
      0,
      0,
    ),
    horseHoof: tagPbr(
      new THREE.MeshStandardMaterial({
        color: 0x2f2b27,
        roughness: 0.72,
        metalness: 0.02,
      }),
      0.72,
      0.02,
      0,
      0,
    ),
    bowString: new THREE.LineBasicMaterial({ color: 0xd9cfb9 }),
    emberCore: new THREE.MeshBasicMaterial({ color: 0xff7b24 }),
    emberGlow: new THREE.SpriteMaterial({
      map: textures.glowSprite,
      color: 0xff9438,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  };

  return cachedMats;
}

/** 构造完整精细 17 世纪辽东明军/后金七兵种步骑雕塑级骨骼实例 */
export function createSoldierRig(
  unitType: UnitType,
  variantSeed: number,
  textures?: AssetTextureSet,
  quality: 'high' | 'army' | 'campaign' = 'high',
): SoldierRig {
  if (quality === 'campaign') return createCampaignRig(unitType, variantSeed);
  const tex = textures ?? getAssetTextures();
  const geos = getSharedGeometries(quality);
  const mats = getSharedMaterials(tex);

  const seed = Math.abs(Math.floor(variantSeed));
  const isArmy = quality === 'army';
  const vIdx = seed % 4;
  const equipVar = seed & 1;
  const heightScale = isArmy ? 1.0 : 0.97 + ((seed * 37) % 100) * 0.00065;
  const isCav = isCavalryUnit(unitType);
  const isMingArcher = (unitType as string) === 'ming_archer';
  const isMing = isMingUnit(unitType) || isMingArcher;
  const isJinHeavyUnit = unitType === 'laterjin_heavy_melee';

  const root = new THREE.Group();
  root.name = `soldier_${unitType}_${seed}`;
  root.scale.setScalar(isJinHeavyUnit ? heightScale * 1.045 : heightScale);

  // 若为骑兵，构建无马铠北方战马骨架并挂载骑手骨盆至马鞍
  let horsePelvis: THREE.Group | undefined;
  let horseNeck: THREE.Group | undefined;
  let horseTail: THREE.Group | undefined;
  let horseLegs: SoldierRig['horseLegs'] | undefined;
  let riderParent: THREE.Group = root;

  if (isCav) {
    const coatMat = isArmy ? mats.armyHorseBaseCoat : mats.horseCoats[vIdx];
    const blanketMat =
      equipVar === 1
        ? mats.leatherWarm
        : isMing
          ? mats.crimsonSash
          : mats.jinArmorVariants[vIdx];

    horsePelvis = new THREE.Group();
    horsePelvis.position.set(0, 1.14, 0);
    root.add(horsePelvis);

    const barrel = new THREE.Mesh(geos.horseBarrel, coatMat);
    const blanket = new THREE.Mesh(geos.horseBlanket, blanketMat);
    blanket.position.set(0, 0.25, -0.02);
    const saddle = new THREE.Mesh(geos.horseSaddle, mats.leatherDark);
    saddle.position.set(0, 0.29, -0.02);
    const girth = new THREE.Mesh(geos.horseGirth, mats.leatherDark);
    girth.position.set(0, 0.02, 0.14);
    const strapL = new THREE.Mesh(geos.horseStirrupStrap, mats.leatherWarm);
    strapL.position.set(0.32, -0.04, 0.04);
    strapL.rotation.z = 0.12;
    const strapR = new THREE.Mesh(geos.horseStirrupStrap, mats.leatherWarm);
    strapR.position.set(-0.32, -0.04, 0.04);
    strapR.rotation.z = -0.12;
    const ironL = new THREE.Mesh(geos.horseStirrupIron, mats.darkIron);
    ironL.position.set(0.35, -0.34, 0.04);
    ironL.rotation.y = Math.PI / 2;
    const ironR = new THREE.Mesh(geos.horseStirrupIron, mats.darkIron);
    ironR.position.set(-0.35, -0.34, 0.04);
    ironR.rotation.y = Math.PI / 2;
    horsePelvis.add(barrel, blanket, saddle, girth, strapL, strapR, ironL, ironR);

    horseNeck = new THREE.Group();
    horseNeck.position.set(0, 0.18, 0.62);
    const neckMesh = new THREE.Mesh(geos.horseNeck, coatMat);
    const headMeshH = new THREE.Mesh(geos.horseHead, coatMat);
    headMeshH.position.set(0, 0.64, 0.30);
    const maneMesh = new THREE.Mesh(geos.horseMane, mats.horseMane);
    const bridleMesh = new THREE.Mesh(geos.horseBridle, mats.leatherDark);
    const earL = new THREE.Mesh(geos.horseEar, coatMat);
    earL.position.set(0.065, 0.72, 0.24);
    earL.rotation.set(0.25, 0, -0.22);
    const earR = new THREE.Mesh(geos.horseEar, coatMat);
    earR.position.set(-0.065, 0.72, 0.24);
    earR.rotation.set(0.25, 0, 0.22);
    horseNeck.add(neckMesh, headMeshH, maneMesh, bridleMesh, earL, earR);
    horsePelvis.add(horseNeck);

    horseTail = new THREE.Group();
    horseTail.position.set(0, 0.13, -0.68);
    horseTail.add(new THREE.Mesh(geos.horseTail, mats.horseMane));
    horsePelvis.add(horseTail);

    const buildHorseLeg = (xOff: number, zOff: number) => {
      const upper = new THREE.Group();
      upper.position.set(xOff, -0.04, zOff);
      upper.add(new THREE.Mesh(geos.horseUpperLeg, coatMat));
      const lower = new THREE.Group();
      lower.position.set(0, -0.52, 0);
      lower.add(new THREE.Mesh(geos.horseLowerLeg, coatMat));
      lower.add(new THREE.Mesh(geos.horseHoof, mats.horseHoof));
      upper.add(lower);
      horsePelvis!.add(upper);
      return { upper, lower };
    };

    const fl = buildHorseLeg(0.21, 0.56);
    const fr = buildHorseLeg(-0.21, 0.56);
    const bl = buildHorseLeg(0.22, -0.56);
    const br = buildHorseLeg(-0.22, -0.56);
    horseLegs = {
      flU: fl.upper,
      flL: fl.lower,
      frU: fr.upper,
      frL: fr.lower,
      blU: bl.upper,
      blL: bl.lower,
      brU: br.upper,
      brL: br.lower,
    };

    riderParent = horsePelvis;
  }

  const pelvis = new THREE.Group();
  pelvis.position.set(0, isCav ? 0.34 : 0.9, isCav ? -0.02 : 0);
  if (isCav) {
    pelvis.userData.upperBodyZone = 3;
  }
  riderParent.add(pelvis);

  const torso = new THREE.Group();
  torso.position.set(0, 0.04, 0);
  torso.userData.upperBodyZone = isCav ? 2 : 1;
  pelvis.add(torso);

  const isMingMatchlock = unitType === 'ming_matchlock';
  const isMingHeavyArmored =
    unitType === 'ming_spearman' ||
    unitType === 'ming_shield_guard' ||
    unitType === 'ming_cavalry' ||
    unitType === 'ming_liaodong_cavalry';
  const isJinBowman = unitType === 'laterjin_archer' || unitType === 'laterjin_cavalry';
  const isJinHeavy = unitType === 'laterjin_heavy_melee';

  const torsoMat =
    isMingHeavyArmored || isMingArcher
      ? mats.mingArmorVariants[equipVar === 1 ? (vIdx + 3) % 4 : vIdx]
      : isMingMatchlock
        ? mats.mingClothVariants[equipVar === 1 ? (vIdx + 3) % 4 : vIdx]
        : isJinHeavy
          ? mats.jinHeavyArmor
          : mats.jinArmorVariants[equipVar === 1 ? (vIdx + 2) % 4 : vIdx];

  const sleeveMat = !isMing ? mats.jinUnderCloth : mats.mingClothVariants[vIdx];
  const trouserMat =
    isMingHeavyArmored || isMingArcher
      ? mats.mingTrouserSpear
      : isMingMatchlock
        ? mats.mingTrouserMatchlock
        : mats.jinTrouser;
  const shinMat =
    !isMing || isCav
      ? mats.leatherDark
      : isMingHeavyArmored || isMingArcher
        ? mats.putteeLight
        : mats.putteeKhaki;
  const tassetMat = torsoMat;
  const skinMat = mats.skinVariants[(seed + 1) % mats.skinVariants.length];

  const pelvisMesh = new THREE.Mesh(geos.pelvisBase, trouserMat);
  pelvisMesh.position.y = -0.02;
  pelvis.add(pelvisMesh);

  const torsoMesh = new THREE.Mesh(
    isMingMatchlock ? geos.torsoLight : isJinHeavy ? geos.torsoHeavy : geos.torsoArmored,
    torsoMat,
  );
  torso.add(torsoMesh);

  const beltMesh = new THREE.Mesh(
    geos.beltRing,
    isMing && !isMingMatchlock ? mats.crimsonSash : mats.leatherDark,
  );
  beltMesh.position.y = 0.055;
  torso.add(beltMesh);

  if (isMingHeavyArmored) {
    const knot = new THREE.Mesh(geos.sashKnot, mats.crimsonSash);
    knot.position.set(0.01, 0.048, 0.125);
    const tailL = new THREE.Mesh(geos.sashTail, mats.crimsonSash);
    tailL.position.set(0.026, 0.04, 0.132);
    tailL.rotation.z = 0.08;
    const tailR = new THREE.Mesh(geos.sashTail, mats.crimsonSash);
    tailR.position.set(-0.015, 0.036, 0.134);
    tailR.rotation.z = -0.09;
    tailR.scale.set(0.92, 0.88, 1);
    const pouch = new THREE.Mesh(geos.pouch, mats.leatherWarm);
    pouch.position.set(0.14, 0.03, 0.075);
    pouch.rotation.y = 0.85;
    const innerCollar = new THREE.Mesh(geos.neck, mats.whiteCollar);
    innerCollar.position.y = 0.44;
    innerCollar.scale.set(1.18, 0.55, 1.18);
    torso.add(knot, tailL, tailR, pouch, innerCollar);

    if (
      unitType === 'ming_shield_guard' ||
      unitType === 'ming_cavalry' ||
      unitType === 'ming_liaodong_cavalry'
    ) {
      const scabbardMesh = new THREE.Mesh(geos.scabbard, mats.leatherDark);
      scabbardMesh.position.set(0.175, 0.015, 0.02);
      scabbardMesh.rotation.set(0.58, -0.15, 0.24);
      torso.add(scabbardMesh);
    }
  } else if (isMingArcher) {
    // 1619 明军步营弓手：红边棉甲/甲裙 + 绯红腰带 + 右胯/背箭囊 + 左胯腰刀鞘（严禁清代装束）
    const knot = new THREE.Mesh(geos.sashKnot, mats.crimsonSash);
    knot.position.set(0.01, 0.048, 0.125);
    const tailL = new THREE.Mesh(geos.sashTail, mats.crimsonSash);
    tailL.position.set(0.026, 0.04, 0.132);
    tailL.rotation.z = 0.08;
    const tailR = new THREE.Mesh(geos.sashTail, mats.crimsonSash);
    tailR.position.set(-0.015, 0.036, 0.134);
    tailR.rotation.z = -0.09;
    tailR.scale.set(0.92, 0.88, 1);
    const innerCollar = new THREE.Mesh(geos.neck, mats.whiteCollar);
    innerCollar.position.y = 0.44;
    innerCollar.scale.set(1.18, 0.55, 1.18);
    const pouch = new THREE.Mesh(geos.pouch, mats.leatherWarm);
    pouch.position.set(0.14, 0.03, 0.075);
    pouch.rotation.y = 0.85;
    torso.add(knot, tailL, tailR, innerCollar, pouch);

    const quiverGroup = new THREE.Group();
    quiverGroup.position.set(-0.175, 0.025, -0.055);
    quiverGroup.rotation.set(-0.56, 0.16, -0.32);
    const quiverMesh = new THREE.Mesh(geos.quiverBody, mats.leatherWarm);
    quiverMesh.position.y = -0.34;
    quiverGroup.add(quiverMesh);
    const arrowCount = isArmy ? 3 : 5;
    for (let a = 0; a < arrowCount; a++) {
      const qArrow = new THREE.Group();
      const spreadX = (a - (arrowCount - 1) * 0.5) * 0.018;
      qArrow.position.set(spreadX, 0.06 + (a % 2) * 0.018, 0);
      qArrow.rotation.x = -Math.PI / 2 + (a - (arrowCount - 1) * 0.5) * 0.04;
      const shaft = new THREE.Mesh(geos.arrowShaft, mats.woodShaft);
      shaft.scale.z = 0.58;
      const fletch = new THREE.Mesh(geos.arrowFletch, mats.whiteCollar);
      fletch.position.z = 0.36;
      qArrow.add(shaft, fletch);
      quiverGroup.add(qArrow);
    }
    torso.add(quiverGroup);

    const scabbardMesh = new THREE.Mesh(geos.scabbard, mats.leatherDark);
    scabbardMesh.position.set(0.175, 0.015, -0.02);
    scabbardMesh.rotation.set(0.58, -0.15, 0.24);
    const sGuard = new THREE.Mesh(geos.saberGuard, mats.antiqueBrass);
    sGuard.position.set(0.175, 0.02, -0.015);
    sGuard.rotation.set(0.58, -0.15, 0.24);
    torso.add(scabbardMesh, sGuard);
  } else if (isMingMatchlock) {
    torso.add(new THREE.Mesh(geos.matchlockStrap, mats.leatherDark));
    const standCollar = new THREE.Mesh(geos.neck, mats.mingClothVariants[vIdx]);
    standCollar.position.y = 0.44;
    standCollar.scale.set(1.22, 0.68, 1.22);
    const flask = new THREE.Mesh(geos.powderFlask, mats.crimsonSash);
    flask.position.set(-0.075, 0.025, 0.138);
    const bag = new THREE.Mesh(geos.pouch, mats.leatherWarm);
    bag.position.set(0.155, 0.02, 0.045);
    bag.rotation.y = 1.25;
    bag.scale.setScalar(equipVar === 1 ? 1.32 : 1.15);
    torso.add(standCollar, flask, bag);
  } else if (isJinBowman) {
    const collarRim = new THREE.Mesh(geos.jinCollarRim, mats.furTrim);
    collarRim.position.set(0, 0.475, 0.008);
    // 后金棉甲分层胸腰横束带
    const brigBand = new THREE.Mesh(geos.lamellarBand, mats.leatherDark);
    brigBand.position.set(0, 0.17, 0);
    torso.add(collarRim, brigBand);

    // 右胯箭囊（army 与 high 均保留清晰多箭羽轮廓）
    const quiverGroup = new THREE.Group();
    quiverGroup.position.set(-0.18, 0.01, -0.02);
    quiverGroup.rotation.set(-0.62, 0.18, -0.34);
    const quiverMesh = new THREE.Mesh(geos.quiverBody, mats.leatherWarm);
    quiverMesh.position.y = -0.34;
    quiverGroup.add(quiverMesh);
    const arrowCount = isArmy ? 3 : 5;
    for (let a = 0; a < arrowCount; a++) {
      const qArrow = new THREE.Group();
      const spreadX = (a - (arrowCount - 1) * 0.5) * 0.018;
      qArrow.position.set(spreadX, 0.06 + (a % 2) * 0.018, 0);
      qArrow.rotation.x = -Math.PI / 2 + (a - (arrowCount - 1) * 0.5) * 0.04;
      const shaft = new THREE.Mesh(geos.arrowShaft, mats.woodShaft);
      shaft.scale.z = 0.58;
      const fletch = new THREE.Mesh(geos.arrowFletch, mats.whiteCollar);
      fletch.position.z = 0.36;
      qArrow.add(shaft, fletch);
      quiverGroup.add(qArrow);
    }
    torso.add(quiverGroup);

    // 左胯弓袋（撒袋）：后金骑兵/弓手切换腰刀时，袋内露反曲弓梢
    const bowCaseGroup = new THREE.Group();
    bowCaseGroup.position.set(0.185, 0.02, 0.045);
    bowCaseGroup.rotation.set(0.32, -0.18, 0.22);
    const bowCaseMesh = new THREE.Mesh(geos.bowCase, equipVar === 1 ? mats.leatherWarm : mats.jinArmorVariants[vIdx]);
    bowCaseGroup.add(bowCaseMesh);
    const stowedTips = new THREE.Mesh(geos.stowedBowTip, mats.walnutStock);
    stowedTips.position.set(0, 0.02, -0.02);
    stowedTips.rotation.x = -0.24;
    stowedTips.visible = false;
    bowCaseGroup.add(stowedTips);
    torso.userData.stowedBowTips = stowedTips;
    torso.add(bowCaseGroup);

    // 左胯悬鞘腰刀（持弓时显刀柄，拔刀时隐藏刀柄）
    const scabbardGroup = new THREE.Group();
    scabbardGroup.position.set(0.175, 0.015, -0.035);
    scabbardGroup.rotation.set(0.62, -0.15, 0.24);
    scabbardGroup.add(new THREE.Mesh(geos.scabbard, mats.leatherDark));
    const throatBand = new THREE.Mesh(geos.scabbardThroat, mats.darkIron);
    throatBand.scale.set(0.68, 1, 1.45);
    scabbardGroup.add(throatBand);

    const sheathedHilt = new THREE.Group();
    const sGuard = new THREE.Mesh(geos.saberGuard, mats.antiqueBrass);
    sGuard.position.y = 0.015;
    const sGrip = new THREE.Mesh(geos.saberGrip, mats.leatherWarm);
    sGrip.position.y = 0.165;
    sheathedHilt.add(sGuard, sGrip);
    scabbardGroup.add(sheathedHilt);
    torso.userData.sheathedHilt = sheathedHilt;
    torso.add(scabbardGroup);
  } else if (isJinHeavy) {
    // 巴牙喇双层重甲护心镜铁盘/铜镜 + 层叠札甲胸腰饰带 + 毛领
    const mirror = new THREE.Mesh(
      geos.chestMirror,
      equipVar === 1 ? mats.antiqueBrass : mats.brightSteel,
    );
    mirror.position.set(0, 0.27, 0.148);
    const collarRim = new THREE.Mesh(geos.jinCollarRim, mats.furTrim);
    collarRim.position.set(0, 0.48, 0.008);
    const upperBand = new THREE.Mesh(geos.lamellarBand, mats.darkIron);
    upperBand.position.set(0, 0.18, 0);
    upperBand.scale.set(1.06, 1.0, 1.06);
    const lowerBand = new THREE.Mesh(geos.lamellarBand, mats.antiqueBrass);
    lowerBand.position.set(0, 0.11, 0);
    lowerBand.scale.set(1.02, 1.0, 1.02);
    torso.add(mirror, collarRim, upperBand, lowerBand);
  }

  const makeTasset = (rotY: number, isBack: boolean): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(0, 0.05, 0);
    pivot.rotation.y = rotY;
    if (isArmy && !isMingMatchlock) {
      const armor = new THREE.Mesh(geos.tassetPanel, tassetMat);
      armor.scale.set(1.02, isBack ? 1.04 : 0.96, 0.89);
      pivot.add(armor);
    } else {
      const under = new THREE.Mesh(
        geos.robeSkirtPanel,
        !isMing ? mats.jinUnderCloth : mats.mingClothVariants[vIdx],
      );
      under.scale.set(0.96, isMingMatchlock ? 0.82 : 1.0, 0.84);
      pivot.add(under);
      if (!isMingMatchlock) {
        const armor = new THREE.Mesh(geos.tassetPanel, tassetMat);
        armor.scale.set(1.02, isBack ? 1.04 : 0.96, 0.89);
        pivot.add(armor);
      }
    }
    torso.add(pivot);
    return pivot;
  };

  const tassets = {
    frontLeft: makeTasset(0.68, false),
    frontRight: makeTasset(-0.68, false),
    backLeft: makeTasset(Math.PI - 0.68, true),
    backRight: makeTasset(-Math.PI + 0.68, true),
  };

  // Head & helmet
  const head = new THREE.Group();
  head.position.set(0, 0.51, 0.005);
  torso.add(head);

  const neckMesh = new THREE.Mesh(geos.neck, skinMat);
  neckMesh.position.y = -0.025;
  const headMesh = new THREE.Mesh(geos.head, skinMat);
  headMesh.position.y = 0.115;
  head.add(neckMesh, headMesh);

  if (quality === 'high') {
    const browL = new THREE.Mesh(geos.browBar, mats.darkHair);
    browL.position.set(0.031, 0.145, 0.095);
    browL.rotation.z = -0.08;
    const browR = new THREE.Mesh(geos.browBar, mats.darkHair);
    browR.position.set(-0.031, 0.145, 0.095);
    browR.rotation.z = 0.08;
    head.add(browL, browR);
  }

  if (isMingHeavyArmored) {
    const helmet = new THREE.Mesh(geos.mingSpearHelmet, mats.darkIron);
    helmet.position.set(0, 0.128, -0.002);
    const neckFlap = new THREE.Mesh(geos.mingNeckFlap, mats.mingClothVariants[vIdx]);
    neckFlap.position.set(0, 0.135, -0.004);
    const chinStrap = new THREE.Mesh(geos.helmetChinStrap, mats.leatherDark);
    const finial = new THREE.Mesh(geos.helmetFinial, mats.antiqueBrass);
    finial.position.set(0, 0.305, -0.002);
    const plume = new THREE.Mesh(geos.mingSpearPlume, mats.crimsonSash);
    plume.position.set(0, 0.13, -0.002);
    head.add(helmet, neckFlap, chinStrap, finial, plume);
  } else if (isMingArcher) {
    // 1619 明军步营弓手：明式笠形铁盔 + 布面护颈 + 颔带 + 红缨（无清式毛缘、无辫发）
    const hat = new THREE.Mesh(geos.mingHatHelmet, mats.darkIron);
    hat.position.set(0, 0.135, -0.002);
    const neckFlap = new THREE.Mesh(geos.mingNeckFlap, mats.mingClothVariants[vIdx]);
    neckFlap.position.set(0, 0.132, -0.004);
    const chinStrap = new THREE.Mesh(geos.helmetChinStrap, mats.leatherDark);
    const finial = new THREE.Mesh(geos.helmetFinial, mats.antiqueBrass);
    finial.position.set(0, 0.31, -0.002);
    head.add(hat, neckFlap, chinStrap, finial);
    if (equipVar === 0) {
      const plume = new THREE.Mesh(geos.mingHatPlume, mats.crimsonSash);
      plume.position.set(0, 0.135, -0.002);
      head.add(plume);
    }
  } else if (isMingMatchlock) {
    const hat = new THREE.Mesh(geos.mingHatHelmet, mats.darkIron);
    hat.position.set(0, 0.135, -0.002);
    const chinStrap = new THREE.Mesh(geos.helmetChinStrap, mats.leatherDark);
    head.add(hat, chinStrap);
    if (equipVar === 0) {
      const plume = new THREE.Mesh(geos.mingHatPlume, mats.crimsonSash);
      plume.position.set(0, 0.135, -0.002);
      head.add(plume);
    }
  } else {
    const helmet = new THREE.Mesh(geos.jinHelmet, isJinHeavy ? mats.jinHeavyArmor : mats.darkIron);
    helmet.position.set(0, 0.128, -0.002);
    const visor = new THREE.Mesh(geos.jinVisor, mats.darkIron);
    visor.position.set(0, 0.15, 0.105);
    const flap = new THREE.Mesh(geos.jinFurFlap, torsoMat);
    flap.position.set(0, 0.135, -0.004);
    const furEdge = new THREE.Mesh(
      geos.jinFurTrim,
      equipVar === 1 && isJinBowman ? mats.leatherWarm : mats.furTrim,
    );
    furEdge.position.set(0, 0.035, -0.008);
    const browBand = new THREE.Mesh(geos.jinBrowBand, mats.antiqueBrass);
    browBand.position.set(0, 0.16, 0.0);
    head.add(helmet, visor, flap, furEdge, browBand);
    if (isJinHeavy || equipVar === 0) {
      const plumeMat = isJinHeavy
        ? equipVar === 1
          ? mats.darkHair
          : mats.crimsonSash
        : mats.darkHair;
      const plume = new THREE.Mesh(geos.jinPlume, plumeMat);
      plume.position.set(0, 0.13, -0.002);
      head.add(plume);
    }
  }

  // Arms
  const buildArm = (side: 1 | -1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * (isJinHeavy ? 0.235 : 0.215), 0.435, 0.0);
    torso.add(shoulder);

    const upperArm = new THREE.Group();
    shoulder.add(upperArm);
    upperArm.add(new THREE.Mesh(geos.upperArm, sleeveMat));

    if (!isMingMatchlock && !(unitType === 'ming_shield_guard' && equipVar === 1)) {
      const pauldron = new THREE.Mesh(geos.pauldron, torsoMat);
      pauldron.position.set(side * 0.022, -0.022, 0);
      pauldron.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      pauldron.rotation.z = side * -0.14;
      pauldron.scale.setScalar(isJinHeavy ? (equipVar === 1 ? 1.34 : 1.28) : 1.12);
      upperArm.add(pauldron);
    } else if (isMingMatchlock && side === 1) {
      const coil = new THREE.Mesh(geos.matchCoil, mats.hempRope);
      coil.position.set(0, -0.115, 0);
      upperArm.add(coil);
    }

    const forearm = new THREE.Group();
    forearm.position.set(0, -0.275, 0);
    upperArm.add(forearm);
    forearm.add(new THREE.Mesh(geos.forearm, !isMing ? torsoMat : sleeveMat));

    if (!isMingMatchlock) {
      const bracerMat = isJinHeavy
        ? mats.darkIron
        : isMing
          ? mats.leatherDark
          : mats.jinHeavyArmor;
      forearm.add(new THREE.Mesh(geos.bracer, bracerMat));
    }

    const handMesh = new THREE.Mesh(geos.hand, skinMat);
    handMesh.position.set(0, -0.255, 0.006);
    handMesh.rotation.y = side * 0.35;
    forearm.add(handMesh);

    return { shoulder, upperArm, forearm };
  };

  const leftArm = buildArm(1);
  const rightArm = buildArm(-1);

  const buildLeg = (side: 1 | -1) => {
    const hip = new THREE.Group();
    hip.position.set(side * (isCav ? 0.145 : 0.098), -0.01, 0);
    pelvis.add(hip);
    const thigh = new THREE.Group();
    hip.add(thigh);
    thigh.add(new THREE.Mesh(geos.thigh, trouserMat));
    const shin = new THREE.Group();
    shin.position.set(0, -0.405, 0);
    thigh.add(shin);
    shin.add(new THREE.Mesh(!isMing || isCav ? geos.shinBoot : geos.shinPuttee, shinMat));
    const footMesh = new THREE.Mesh(geos.bootFoot, mats.leatherDark);
    footMesh.position.set(0, -0.485, -0.01);
    shin.add(footMesh);
    return { hip, thigh, shin };
  };

  const leftLeg = buildLeg(1);
  const rightLeg = buildLeg(-1);

  // Weapons & Shield
  const weapon = new THREE.Group();
  let shieldGroup: THREE.Group | undefined;
  let bowGroup: THREE.Group | undefined;
  let meleeSaber: THREE.Group | undefined;
  let bowStringGeo: THREE.BufferGeometry | undefined;
  let drawnArrow: THREE.Object3D | undefined;
  let emberSprite: THREE.Sprite | undefined;

  if (
    unitType === 'ming_spearman' ||
    unitType === 'ming_cavalry' ||
    unitType === 'ming_liaodong_cavalry'
  ) {
    weapon.position.set(0, -0.295, 0.02);
    const shaft = new THREE.Mesh(isCav ? geos.cavSpearShaft : geos.spearShaft, mats.woodShaft);
    const socket = new THREE.Mesh(geos.spearSocket, mats.darkIron);
    const blade = new THREE.Mesh(geos.spearBlade, mats.brightSteel);
    const headY = isCav ? 1.8 : 2.17;
    if (isCav) {
      socket.position.y = -0.37;
      blade.position.y = headY;
    } else {
      blade.position.y = headY;
    }
    weapon.add(shaft, socket, blade);
    if (equipVar === 0) {
      const tassel = new THREE.Mesh(geos.spearTassel, mats.crimsonSash);
      if (isCav) tassel.position.y = -0.37;
      weapon.add(tassel);
    }
    if (isCav) {
      weapon.add(new THREE.Mesh(geos.cavPennant, mats.crimsonSash));
    }
    rightArm.forearm.add(weapon);
  } else if (unitType === 'ming_shield_guard') {
    // C9：北方边军深褐木皮包铁圆牌（非南兵浅黄藤牌，中心铁脐 + 外倾 18° 迎向俯视镜头）
    shieldGroup = new THREE.Group();
    shieldGroup.position.set(0.08, -0.16, 0.06);
    shieldGroup.rotation.set(0.18, Math.PI * 0.42, -0.24);
    shieldGroup.scale.setScalar(1.28);
    shieldGroup.add(
      new THREE.Mesh(geos.shieldBody, equipVar === 1 ? mats.walnutStock : mats.leatherWarm),
      new THREE.Mesh(geos.shieldRimRing, mats.darkIron),
      new THREE.Mesh(geos.shieldBoss, equipVar === 1 ? mats.antiqueBrass : mats.darkIron),
    );
    leftArm.forearm.add(shieldGroup);

    // 右手明式弧刃腰刀
    weapon.position.set(0, -0.295, 0.025);
    weapon.rotation.x = Math.PI * 0.45;
    weapon.add(
      new THREE.Mesh(geos.saberBlade, mats.brightSteel),
      new THREE.Mesh(geos.saberGuard, mats.antiqueBrass),
      new THREE.Mesh(geos.saberGrip, mats.leatherWarm),
    );
    rightArm.forearm.add(weapon);
  } else if (unitType === 'ming_matchlock') {
    weapon.position.set(0.02, -0.29, 0.04);
    weapon.add(
      new THREE.Mesh(geos.matchlockStock, mats.walnutStock),
      new THREE.Mesh(geos.matchlockBarrel, mats.darkIron),
      new THREE.Mesh(geos.matchlockRamrod, mats.darkIron),
      new THREE.Mesh(geos.matchlockLockplate, mats.darkIron),
      new THREE.Mesh(geos.matchlockTriggerGuard, mats.antiqueBrass),
      new THREE.Mesh(geos.matchlockSerpentine, mats.antiqueBrass),
      new THREE.Mesh(geos.matchlockCord, mats.hempRope),
    );
    for (const bz of [0.16, 0.44, 0.72]) {
      const band = new THREE.Mesh(geos.matchlockBand, mats.antiqueBrass);
      band.position.set(0, 0.017, bz);
      weapon.add(band);
    }
    const emberCore = new THREE.Mesh(geos.matchlockEmber, mats.emberCore);
    emberCore.position.set(-0.022, 0.045, 0.07);
    weapon.add(emberCore);
    if (!isArmy) {
      emberSprite = new THREE.Sprite(mats.emberGlow);
      emberSprite.position.set(-0.022, 0.045, 0.072);
      emberSprite.scale.setScalar(0.085);
      weapon.add(emberSprite);
    }
    rightArm.forearm.add(weapon);
  } else if (isJinHeavy) {
    // 巴牙喇重甲护军：右手持长柄重刃斩马大刀（带铜吞口）
    weapon.position.set(0, -0.295, 0.02);
    weapon.add(
      new THREE.Mesh(geos.heavyPoleShaft, mats.woodShaft),
      new THREE.Mesh(geos.heavyPoleCollar, mats.antiqueBrass),
      new THREE.Mesh(geos.heavyPoleBlade, mats.brightSteel),
    );
    rightArm.forearm.add(weapon);
  } else if (isMingArcher) {
    // C9：1619 明军步营弓手：左手木反曲角弓（红羽箭尾辨识）+ 右手自卫腰刀（近战/箭尽拔刀与弓严格互斥）
    weapon.position.set(0, -0.295, 0.035);
    const bowLimbs = new THREE.Mesh(geos.recurveBow, mats.woodShaft);
    const gripWrap = new THREE.Mesh(geos.bowGrip, mats.leatherDark);
    gripWrap.position.set(0, 0, 0.062);
    weapon.add(bowLimbs, gripWrap);

    if (quality === 'high') {
      bowStringGeo = new THREE.BufferGeometry();
      const stringVerts = new Float32Array([0, 0.655, -0.125, 0, 0.0, -0.125, 0, -0.655, -0.125]);
      bowStringGeo.setAttribute('position', new THREE.BufferAttribute(stringVerts, 3));
      weapon.add(new THREE.Line(bowStringGeo, mats.bowString));

      const arrowGroup = new THREE.Group();
      arrowGroup.add(
        new THREE.Mesh(geos.arrowShaft, mats.woodShaft),
        new THREE.Mesh(geos.arrowTip, mats.brightSteel),
        new THREE.Mesh(geos.arrowFletch, mats.crimsonSash),
      );
      arrowGroup.position.set(-0.015, 0.02, -0.13);
      arrowGroup.visible = false;
      drawnArrow = arrowGroup;
      weapon.add(arrowGroup);
    }
    bowGroup = weapon;
    leftArm.forearm.add(weapon);

    meleeSaber = new THREE.Group();
    meleeSaber.position.set(0, -0.295, 0.025);
    meleeSaber.rotation.x = Math.PI * 0.45;
    meleeSaber.add(
      new THREE.Mesh(geos.saberBlade, mats.brightSteel),
      new THREE.Mesh(geos.saberGuard, mats.antiqueBrass),
      new THREE.Mesh(geos.saberGrip, mats.leatherWarm),
    );
    meleeSaber.visible = false;
    rightArm.forearm.add(meleeSaber);
  } else {
    // 后金弓箭步兵 / 后金八旗弓骑：左手反曲弓 + 右手腰刀（严格互斥显隐）
    weapon.position.set(0, -0.295, 0.035);
    const bowLimbs = new THREE.Mesh(geos.recurveBow, mats.walnutStock);
    const gripWrap = new THREE.Mesh(geos.bowGrip, mats.leatherDark);
    gripWrap.position.set(0, 0, 0.062);
    weapon.add(bowLimbs, gripWrap);

    if (quality === 'high') {
      bowStringGeo = new THREE.BufferGeometry();
      const stringVerts = new Float32Array([0, 0.655, -0.125, 0, 0.0, -0.125, 0, -0.655, -0.125]);
      bowStringGeo.setAttribute('position', new THREE.BufferAttribute(stringVerts, 3));
      weapon.add(new THREE.Line(bowStringGeo, mats.bowString));

      const arrowGroup = new THREE.Group();
      arrowGroup.add(
        new THREE.Mesh(geos.arrowShaft, mats.woodShaft),
        new THREE.Mesh(geos.arrowTip, mats.brightSteel),
        new THREE.Mesh(geos.arrowFletch, mats.whiteCollar),
      );
      arrowGroup.position.set(-0.015, 0.02, -0.13);
      arrowGroup.visible = false;
      drawnArrow = arrowGroup;
      weapon.add(arrowGroup);
    }
    bowGroup = weapon;
    leftArm.forearm.add(weapon);

    meleeSaber = new THREE.Group();
    meleeSaber.position.set(0, -0.295, 0.025);
    meleeSaber.rotation.x = Math.PI * 0.45;
    meleeSaber.add(
      new THREE.Mesh(geos.saberBlade, mats.brightSteel),
      new THREE.Mesh(geos.saberGuard, mats.darkIron),
      new THREE.Mesh(geos.saberGrip, mats.leatherWarm),
    );
    meleeSaber.visible = false;
    rightArm.forearm.add(meleeSaber);
  }

  enableShadow(root);
  if (emberSprite) {
    emberSprite.castShadow = false;
    emberSprite.receiveShadow = false;
  }

  return {
    root,
    unitType,
    variantSeed: seed,
    isCavalry: isCav,
    pelvis,
    torso,
    head,
    leftShoulder: leftArm.shoulder,
    leftUpperArm: leftArm.upperArm,
    leftForearm: leftArm.forearm,
    rightShoulder: rightArm.shoulder,
    rightUpperArm: rightArm.upperArm,
    rightForearm: rightArm.forearm,
    leftHip: leftLeg.hip,
    leftThigh: leftLeg.thigh,
    leftShin: leftLeg.shin,
    rightHip: rightLeg.hip,
    rightThigh: rightLeg.thigh,
    rightShin: rightLeg.shin,
    weapon,
    shieldGroup,
    bowGroup,
    stowedBowTips: torso.userData.stowedBowTips as THREE.Object3D | undefined,
    meleeSaber,
    sheathedSaberHilt: torso.userData.sheathedHilt as THREE.Object3D | undefined,
    bowStringGeo,
    drawnArrow,
    emberSprite,
    horsePelvis,
    horseNeck,
    horseTail,
    horseLegs,
    tassets,
    state: {
      lastAnim: 'idle',
      deathProgress: 0,
      fallForward: seed % 2 === 0,
      fallRoll: ((seed % 7) - 3) * 0.11,
      phaseOffset: isArmy ? 0 : ((seed * 137) % 628) / 100,
      emberFlicker: seed * 1.7,
      usingSaber: false,
    },
  };
}

export const MELEE_CYCLE_SEC = 1.05;
export const MELEE_TIME_STOPS: readonly number[] = [0.0, 0.36, 0.44, 0.52, 0.76, 1.0];

function sampleNonUniformStrike(phase01: number): { strike: number; lunge: number; windup: number } {
  const p = phase01 - Math.floor(phase01);
  let strike = 0;
  if (p < 0.36) {
    const u = p / 0.36;
    const ease = u * u * (3 - 2 * u);
    strike = -ease;
  } else if (p < 0.44) {
    const u = (p - 0.36) / 0.08;
    const snapU = 1 - (1 - u) * (1 - u);
    strike = -1.0 + snapU * 2.0;
  } else if (p < 0.52) {
    const u = (p - 0.44) / 0.08;
    strike = 1.0 - u * 0.08;
  } else if (p < 0.76) {
    const u = (p - 0.52) / 0.24;
    strike = 0.92 * (1 - u * 0.55);
  } else {
    const u = (p - 0.76) / 0.24;
    const ease = u * u * (3 - 2 * u);
    strike = 0.92 * 0.45 * (1 - ease);
  }
  return {
    strike,
    lunge: Math.max(0, strike),
    windup: Math.max(0, -strike),
  };
}

type HorseGait = 'stand' | 'trot' | 'gallop';

function applyHorseGaitPose(rig: SoldierRig, gait: HorseGait, t: number): void {
  if (!rig.horsePelvis || !rig.horseLegs) return;
  const hl = rig.horseLegs;
  if (gait === 'stand') {
    rig.horsePelvis.position.y = 1.14 + Math.sin(t * 1.8) * 0.008;
    rig.horsePelvis.rotation.x = 0;
    if (rig.horseNeck) rig.horseNeck.rotation.x = Math.sin(t * 1.2) * 0.04;
    if (rig.horseTail) rig.horseTail.rotation.x = Math.sin(t * 2.1) * 0.08;
    hl.flU.rotation.x = 0;
    hl.frU.rotation.x = 0;
    hl.blU.rotation.x = 0;
    hl.brU.rotation.x = 0;
    hl.flL.rotation.x = 0;
    hl.frL.rotation.x = 0;
    hl.blL.rotation.x = 0;
    hl.brL.rotation.x = 0;
    return;
  }

  const isGallop = gait === 'gallop';
  const freq = isGallop ? 10.5 : 7.2;
  const frontAmp = isGallop ? 0.78 : 0.44;
  const backAmp = isGallop ? 0.84 : 0.46;
  const cyc = t * freq;
  const fSin = Math.sin(cyc);
  const fSinR = isGallop ? Math.sin(cyc + 0.42) : -fSin;
  const bSin = Math.sin(cyc + (isGallop ? 2.6 : 0.75));
  const bSinR = isGallop ? Math.sin(cyc + 3.05) : -bSin;

  rig.horsePelvis.position.y = 1.14 + Math.abs(Math.cos(cyc)) * (isGallop ? 0.085 : 0.04);
  rig.horsePelvis.rotation.x = Math.cos(cyc) * (isGallop ? 0.095 : 0.035);
  if (rig.horseNeck) {
    rig.horseNeck.rotation.x = (isGallop ? 0.28 : 0.1) + Math.sin(cyc) * (isGallop ? 0.09 : 0.05);
  }
  if (rig.horseTail) {
    rig.horseTail.rotation.x = (isGallop ? 0.62 : 0.45) + Math.sin(cyc) * 0.18;
  }

  hl.flU.rotation.x = fSin * frontAmp;
  hl.frU.rotation.x = fSinR * frontAmp * 0.94;
  hl.blU.rotation.x = bSin * backAmp;
  hl.brU.rotation.x = bSinR * backAmp * 0.94;
  hl.flL.rotation.x = Math.max(0, -fSin) * (isGallop ? 0.88 : 0.65);
  hl.frL.rotation.x = Math.max(0, -fSinR) * (isGallop ? 0.88 : 0.65);
  hl.blL.rotation.x = -Math.max(0, bSin) * (isGallop ? 0.64 : 0.45);
  hl.brL.rotation.x = -Math.max(0, bSinR) * (isGallop ? 0.64 : 0.45);
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return THREE.MathUtils.lerp(current, target, 1 - Math.exp(-lambda * Math.min(dt, 0.1)));
}

function dampEuler(
  euler: THREE.Euler,
  tx: number,
  ty: number,
  tz: number,
  lambda: number,
  dt: number,
): void {
  euler.x = damp(euler.x, tx, lambda, dt);
  euler.y = damp(euler.y, ty, lambda, dt);
  euler.z = damp(euler.z, tz, lambda, dt);
}

/** 驱动七兵种步骑层次骨骼动画（含战马四足奔驰步态与鞍座骑姿） */
// The wrist carries the grip position. Specify the weapon's tilt relative to the
// rider so rotations of the bent elbow do not drive its far tip into the horse.
const mountedGripRotation = new THREE.Quaternion();
const mountedGripEuler = new THREE.Euler();
function orientMountedGrip(grip: THREE.Group, upper: THREE.Group, fore: THREE.Group, x: number, y: number, z: number) {
  mountedGripRotation.setFromEuler(mountedGripEuler.set(x, y, z));
  grip.quaternion.copy(upper.quaternion).multiply(fore.quaternion).invert().multiply(mountedGripRotation);
}

export function updateSoldierRig(rig: SoldierRig, snap: SoldierSnapshot, dt: number): void {
  const safeDt = Math.max(0.001, Math.min(dt, 0.1));
  rig.root.position.set(snap.x, snap.y, snap.z);

  const st = rig.state;
  const anim = snap.alive ? snap.anim : 'dead';
  const t = snap.animTime + st.phaseOffset;

  if (rig.emberSprite) {
    st.emberFlicker += safeDt * 14;
    const pulse = 0.78 + Math.sin(st.emberFlicker) * 0.16 + Math.sin(st.emberFlicker * 2.3) * 0.08;
    rig.emberSprite.scale.setScalar(anim === 'fire' ? 0.16 : 0.08 * pulse);
    rig.emberSprite.visible = snap.alive;
  }

  // 死亡倒地姿态
  if (!snap.alive || anim === 'dead') {
    st.deathProgress = Math.min(1, st.deathProgress + safeDt * 1.75);
    const ease = 1 - (1 - st.deathProgress) ** 3;
    const normal = sampleTerrainNormal(snap.x, snap.z);
    const slopePitch = Math.atan2(
      normal.x * Math.sin(snap.facing) + normal.z * Math.cos(snap.facing),
      normal.y,
    );

    rig.root.rotation.y = snap.facing;
    if (rig.isCavalry && rig.horsePelvis) {
      rig.horsePelvis.position.y = THREE.MathUtils.lerp(1.14, 0.34, ease);
      rig.horsePelvis.rotation.z = THREE.MathUtils.lerp(0, (st.fallForward ? 1 : -1) * Math.PI * 0.46, ease);
    } else {
      rig.pelvis.position.y = THREE.MathUtils.lerp(0.9, 0.16, ease);
      rig.pelvis.rotation.x = THREE.MathUtils.lerp(
        0,
        (st.fallForward ? Math.PI * 0.48 : -Math.PI * 0.48) - slopePitch * 0.65,
        ease,
      );
      rig.pelvis.rotation.z = THREE.MathUtils.lerp(0, st.fallRoll, ease);
    }
    if (rig.drawnArrow) rig.drawnArrow.visible = false;
    return;
  }

  st.deathProgress = 0;

  let diff = snap.facing - rig.root.rotation.y;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  rig.root.rotation.y += diff * (1 - Math.exp(-12 * safeDt));

  const isJinArcher = rig.unitType === 'laterjin_archer' || rig.unitType === 'laterjin_cavalry';
  const isMingArcher = (rig.unitType as string) === 'ming_archer';
  const isBowman = isJinArcher || isMingArcher;
  const wantSaber =
    isBowman &&
    (snap.weaponState !== undefined
      ? snap.weaponState === 1
      : anim === 'melee' || anim === 'charge');
  if (rig.meleeSaber) {
    rig.meleeSaber.visible = wantSaber;
    if (rig.bowGroup) rig.bowGroup.visible = !wantSaber;
    if (rig.sheathedSaberHilt) rig.sheathedSaberHilt.visible = !wantSaber;
    if (rig.stowedBowTips) rig.stowedBowTips.visible = wantSaber;
    st.usingSaber = wantSaber;
  }

  const isCav = rig.isCavalry;
  let pelvisY = isCav ? 0.34 : 0.9;
  let pelvisRotX = 0;
  let pelvisRotY = 0;
  let pelvisRotZ = 0;
  let torsoX = 0.03;
  let torsoY = 0;
  let torsoZ = 0;
  let headX = 0;
  let headY = 0;

  let lThighX = isCav ? -0.58 : 0;
  let lShinX = isCav ? 0.56 : 0.04;
  let rThighX = isCav ? -0.58 : 0;
  let rShinX = isCav ? 0.56 : 0.04;

  let lArmX = 0.08;
  let lArmY = 0;
  let lArmZ = 0.12;
  let lForeX = -0.22;

  let rArmX = 0.08;
  let rArmY = 0;
  let rArmZ = -0.12;
  let rForeX = -0.22;

  let weapX = 0;
  let weapY = 0;
  let weapZ = 0;

  let bowPull = 0;
  let showArrow = false;

  const isSpear =
    rig.unitType === 'ming_spearman' ||
    rig.unitType === 'ming_cavalry' ||
    rig.unitType === 'ming_liaodong_cavalry';
  const isShield = rig.unitType === 'ming_shield_guard';
  const isHeavyPole = rig.unitType === 'laterjin_heavy_melee';
  const isMatchlock = rig.unitType === 'ming_matchlock';

  if (isSpear) {
    rArmX = -0.58;
    rArmZ = -0.14;
    rForeX = -0.62;
    weapX = 1.18;
    weapZ = -0.06;
  } else if (isShield) {
    lArmX = -0.78;
    lArmY = -0.24;
    lArmZ = 0.14;
    lForeX = -0.65;
    rArmX = -0.35;
    rForeX = -0.65;
  } else if (isHeavyPole) {
    rArmX = -0.64;
    rForeX = -0.58;
    lArmX = -0.52;
    lForeX = -0.45;
    weapX = 0.96;
  } else if (isMatchlock) {
    rArmX = -0.45;
    rArmY = 0.25;
    rForeX = -0.82;
    lArmX = -0.58;
    lArmY = -0.42;
    lForeX = -0.68;
    weapX = 0.36;
    weapY = 0.72;
    weapZ = -0.24;
  } else if (isBowman) {
    lArmX = -0.42;
    lArmZ = 0.18;
    lForeX = -0.48;
    rArmX = -0.18;
    rForeX = -0.42;
    weapX = 0.55;
    weapZ = 0.22;
  }

  // 战马运动骨骼（彻底修复骑射时四肢站桩僵直 Bug）
  if (isCav) {
    const ridingBowAtSpeed =
      (anim === 'aim' || anim === 'fire' || anim === 'reload') && snap.speedRatio > 0.08;
    const gait: HorseGait =
      anim === 'charge' || anim === 'rout' || (ridingBowAtSpeed && snap.speedRatio > 0.35)
        ? 'gallop'
        : anim === 'march' || anim === 'melee' || anim === 'draw_saber' || ridingBowAtSpeed
          ? 'trot'
          : 'stand';
    applyHorseGaitPose(rig, gait, t);
  }

  if (anim === 'idle') {
    const breath = Math.sin(t * 2.1);
    pelvisY += breath * 0.008;
    torsoX = 0.03 + breath * 0.015;
    headY = Math.sin(t * 0.75) * 0.08;
  } else if (anim === 'march' || anim === 'rout' || (anim === 'charge' && !isCav)) {
    const isFast = anim === 'rout' || anim === 'charge';
    const freq = isFast ? 11.2 : 6.6;
    const stride = isFast ? 0.62 : 0.44;
    const cycle = t * freq;
    const s = Math.sin(cycle);
    const c = Math.cos(cycle);

    if (!isCav) {
      pelvisY = 0.89 + Math.abs(c) * (isFast ? 0.05 : 0.028) - (isFast ? 0.04 : 0);
      pelvisRotY = s * (isFast ? 0.16 : 0.09);
      lThighX = s * stride;
      rThighX = -s * stride;
      lShinX = Math.max(0.05, -c * (isFast ? 0.92 : 0.55) + 0.18);
      rShinX = Math.max(0.05, c * (isFast ? 0.92 : 0.55) + 0.18);
    }

    torsoX = (anim === 'rout' ? 0.28 : 0.12) + Math.abs(s) * 0.04;
    torsoY = -s * (isFast ? 0.15 : 0.1);

    if (anim === 'rout') {
      headY = Math.sin(t * 4.8) * 0.38;
      lArmX = -s * 0.78 - 0.32;
      lArmZ = 0.34;
      lForeX = -0.95;
      rArmX = s * 0.72 - 0.32;
      rArmZ = -0.34;
      rForeX = -0.88;
      if (isSpear) weapX = 0.75 + s * 0.22;
    } else if (isSpear) {
      lArmX = isCav ? -0.68 : -s * 0.42;
      lForeX = -0.38;
      rArmX = -0.68 + s * 0.12;
      rForeX = -0.78;
      weapX = 1.05;
    } else if (isShield) {
      lArmX = -0.86;
      lArmY = -0.28;
      lForeX = -0.62;
      rArmX = -0.42 + s * 0.22;
      rForeX = -0.68;
    } else if (isHeavyPole) {
      rArmX = -0.74 + s * 0.16;
      lArmX = -0.65 - s * 0.14;
      weapX = 1.35;
    } else if (isMatchlock) {
      rArmX = -0.52 + s * 0.08;
      lArmX = -0.62 - s * 0.08;
      lArmY = -0.44;
      lForeX = -0.72;
      rForeX = -0.84;
      weapX = 0.28;
      weapY = 0.68;
      weapZ = -0.2;
    } else {
      lArmX = -0.45 - s * 0.22;
      lForeX = -0.45;
      rArmX = s * 0.45;
      rForeX = -0.42;
      weapX = 0.48;
      weapZ = 0.28;
    }
  } else if (anim === 'charge' && isCav) {
    // 骑兵平端长枪 / 挥弯刀高速冲锋！
    torsoX = 0.28;
    if (isSpear) {
      rArmX = -0.76;
      rForeX = -0.48;
      lArmX = -0.85;
      lArmY = -0.32;
      weapX = 2.38;
    } else {
      rArmX = -1.65;
      rForeX = -0.35;
      lArmX = -0.72;
    }
  } else if (anim === 'brace') {
    const sway = Math.sin(t * 2.6) * 0.02;
    if (!isCav) {
      pelvisY = 0.82;
      pelvisRotY = -0.26;
      lThighX = -0.42;
      lShinX = 0.44;
      rThighX = 0.34;
      rShinX = 0.26;
    }
    torsoX = 0.22 + sway;
    torsoY = 0.24;
    headX = -0.14;

    if (isSpear) {
      rArmX = -0.72;
      rArmY = 0.16;
      rArmZ = -0.08;
      rForeX = -0.52;
      lArmX = -1.06;
      lArmY = -0.52;
      lArmZ = 0.08;
      lForeX = -0.38;
      weapX = 2.42;
      weapY = 0.06;
      weapZ = 0.05;
    } else if (isShield) {
      lArmX = -1.12;
      lArmY = -0.48;
      lArmZ = 0.06;
      lForeX = -0.45;
      rArmX = -0.58;
      rForeX = -0.75;
    } else if (isMatchlock) {
      rArmX = -0.64;
      rArmY = 0.22;
      rForeX = -0.78;
      lArmX = -0.85;
      lArmY = -0.46;
      lForeX = -0.52;
      weapX = 0.12;
      weapY = 0.35;
    } else {
      lArmX = -0.75;
      lForeX = -0.35;
      rArmX = -0.38;
      rForeX = -0.72;
    }
  } else if (anim === 'melee') {
    const phase01 = (((t / MELEE_CYCLE_SEC) % 1) + 1) % 1;
    const { strike, lunge, windup } = sampleNonUniformStrike(phase01);

    if (!isCav) {
      pelvisY = 0.82 - lunge * 0.055;
      pelvisRotY = -0.26 + strike * 0.3;
      lThighX = -0.44 - lunge * 0.22 + windup * 0.08;
      lShinX = 0.46 + lunge * 0.08;
      rThighX = 0.36 + lunge * 0.16;
      rShinX = 0.22;
    }
    torsoX = 0.18 - windup * 0.14 + lunge * 0.24;
    torsoY = 0.24 - strike * 0.42;
    headX = -0.1;

    if (isSpear) {
      rArmX = -0.58 - strike * 0.68;
      rArmY = 0.16;
      rForeX = -0.78 + strike * 0.48;
      lArmX = -0.92 - strike * 0.28;
      lArmY = -0.48;
      lForeX = -0.54 + strike * 0.26;
      weapX = 2.38 + strike * 0.32;
      weapY = 0.06;
    } else if (isShield) {
      lArmX = -1.16;
      lArmY = -0.46;
      lForeX = -0.48;
      rArmX = -1.45 - windup * 0.72 + lunge * 1.15;
      rArmY = -0.35 + lunge * 0.85;
      rArmZ = -0.35 - windup * 0.22 + lunge * 0.18;
      rForeX = -0.48 - windup * 0.32 + lunge * 0.28;
    } else if (isHeavyPole) {
      torsoX = 0.14 - windup * 0.24 + lunge * 0.32;
      rArmX = -1.52 - windup * 0.92 + lunge * 1.24;
      rForeX = -0.42 - windup * 0.25 + lunge * 0.22;
      lArmX = -1.22 - windup * 0.88 + lunge * 1.05;
      lForeX = -0.48 - windup * 0.2;
      weapX = 1.65 + strike * 0.56;
    } else if (isBowman) {
      torsoX = (isCav ? 0.28 : 0.18) - windup * 0.16 + lunge * 0.22;
      rArmX = -1.48 - windup * 0.68 + lunge * 1.28;
      rArmY = -0.36 + lunge * 0.82;
      rArmZ = -0.48 - windup * 0.2 + lunge * 0.24;
      rForeX = -0.42 - windup * 0.45 + lunge * 0.24;
      lArmX = -0.52;
      lArmZ = 0.34;
      lForeX = -0.68;
      weapX = 0.25;
      weapZ = 0.65;
    } else {
      rArmX = -0.78 - strike * 0.48;
      rForeX = -0.65 + lunge * 0.32;
      lArmX = -0.95 - lunge * 0.28;
      lArmY = -0.42;
      lForeX = -0.48;
      weapX = 0.25 + strike * 0.25;
      weapY = 0.45 - lunge * 0.22;
    }
  } else if (anim === 'draw_saber') {
    torsoX = 0.14;
    torsoY = 0.28;
    headY = -0.18;
    lArmX = -0.58;
    lArmZ = 0.22;
    lForeX = -0.62;
    rArmX = -0.64;
    rArmY = 0.72;
    rArmZ = 0.18;
    rForeX = -1.05;
  } else if (anim === 'hit_stagger') {
    if (!isCav) {
      pelvisY = 0.82;
      lThighX = -0.32;
      lShinX = 0.56;
      rThighX = 0.22;
      rShinX = 0.42;
    }
    torsoX = -0.26;
    headX = -0.18;
    lArmX = -0.12;
    lArmZ = 0.46;
    rArmX = -0.12;
    rArmZ = -0.46;
  } else if (anim === 'aim' || anim === 'fire') {
    const isFire = anim === 'fire';
    const recoil = isFire ? Math.exp(-((snap.animTime % 0.65) * 9.5)) : 0;

    if (isMatchlock) {
      pelvisY = 0.86;
      pelvisRotY = -0.36;
      torsoX = 0.1 - recoil * 0.18;
      torsoY = 0.34;
      headX = 0.08 - recoil * 0.1;
      headY = -0.14;
      lThighX = -0.28;
      lShinX = 0.28;
      rThighX = 0.24;
      rShinX = 0.18;
      rArmX = -1.16 - recoil * 0.26;
      rArmY = 0.26;
      rArmZ = -0.26;
      rForeX = -1.04 + recoil * 0.16;
      lArmX = -1.32 - recoil * 0.22;
      lArmY = -0.58;
      lArmZ = 0.06;
      lForeX = -0.42;
      weapX = 2.18 - recoil * 0.24;
      weapY = -0.14;
      weapZ = 0.12;
    } else if (isBowman) {
      const upperTwist = snap.upperYawRad ?? 0;
      if (!isCav) {
        pelvisY = 0.87;
        pelvisRotY = -1.25;
        lThighX = -0.16;
        rThighX = 0.18;
        lShinX = 0.16;
        rShinX = 0.16;
        torsoY = upperTwist * 0.55;
      } else {
        const restTwist = rig.bowStringSegments ? -.22 : -1.35;
        torsoY = Math.max(-2.6, Math.min(2.1, restTwist + upperTwist));
      }
      torsoX = isMingArcher ? -0.06 : 0.04;
      headY = isCav ? 1.38 : 1.18;
      lArmX = isMingArcher ? -0.22 : -0.08;
      lArmZ = 1.52;
      lForeX = -0.04;
      weapX = isMingArcher ? 1.42 : 1.55;
      weapY = 1.55;
      if (isFire) {
        rArmX = -0.18;
        rArmZ = -1.42;
        rForeX = -1.12;
        bowPull = Math.max(0, 0.08 * recoil);
        showArrow = recoil > 0.65;
      } else {
        const holdBreath = Math.sin(t * 3.0) * 0.015;
        rArmX = -0.14;
        rArmZ = -1.34;
        rForeX = -1.68;
        bowPull = 0.34 + holdBreath;
        showArrow = true;
      }
    } else {
      torsoX = 0.12;
      rArmX = -0.74;
      rForeX = -0.58;
      weapX = 2.25;
    }
  } else if (anim === 'reload') {
    const pump = Math.sin(t * 5.2);
    if (isMatchlock) {
      pelvisY = 0.87;
      torsoX = 0.16;
      torsoY = -0.12;
      headX = 0.24;
      lThighX = -0.15;
      rThighX = 0.15;
      lShinX = 0.18;
      rShinX = 0.14;
      lArmX = -0.78;
      lArmY = -0.32;
      lForeX = -0.66;
      rArmX = -1.08 + pump * 0.28;
      rArmY = 0.36;
      rForeX = -0.85 - pump * 0.34;
      weapX = -0.42;
      weapY = 0.32;
      weapZ = 0.28;
    } else if (isBowman) {
      torsoX = 0.08;
      torsoY = isCav ? Math.max(-2.6, Math.min(2.1, -0.65 + (snap.upperYawRad ?? 0) * 0.5)) : 0;
      headY = isCav ? 0.52 : 0.32;
      headX = 0.12;
      lArmX = -0.68;
      lArmZ = 0.38;
      lForeX = -0.45;
      weapX = 0.35;
      weapZ = 0.42;
      const reach = Math.sin(t * 4.4);
      rArmX = 0.35 - Math.max(0, reach) * 1.05;
      rArmZ = -0.35;
      rForeX = -0.82;
      showArrow = reach > 0.2;
    }
  }

  if (isCav && rig.bowStringSegments && wantSaber && anim === 'melee') {
    rArmZ -= .66;
    rArmX -= .32;
  }

  const speed = anim === 'fire' || anim === 'melee' || anim === 'charge' ? 18 : 11;
  rig.pelvis.position.y = damp(rig.pelvis.position.y, pelvisY, speed, safeDt);
  dampEuler(rig.pelvis.rotation, pelvisRotX, pelvisRotY, pelvisRotZ, speed, safeDt);
  dampEuler(rig.torso.rotation, torsoX, torsoY, torsoZ, speed, safeDt);
  dampEuler(rig.head.rotation, headX, headY, 0, speed, safeDt);

  dampEuler(rig.leftThigh.rotation, lThighX, 0, isCav ? 0.24 : 0.03, speed, safeDt);
  dampEuler(rig.leftShin.rotation, lShinX, 0, 0, speed, safeDt);
  dampEuler(rig.rightThigh.rotation, rThighX, 0, isCav ? -0.24 : -0.03, speed, safeDt);
  dampEuler(rig.rightShin.rotation, rShinX, 0, 0, speed, safeDt);

  dampEuler(rig.leftUpperArm.rotation, lArmX, lArmY, lArmZ, speed, safeDt);
  dampEuler(rig.leftForearm.rotation, lForeX, 0, 0, speed, safeDt);
  dampEuler(rig.rightUpperArm.rotation, rArmX, rArmY, rArmZ, speed, safeDt);
  dampEuler(rig.rightForearm.rotation, rForeX, 0, 0, speed, safeDt);

  dampEuler(rig.weapon.rotation, weapX, weapY, weapZ, speed, safeDt);
  if (isCav && rig.bowStringSegments) {
    if (!wantSaber && (anim === 'aim' || anim === 'fire')) {
      orientMountedGrip(rig.weapon, rig.leftUpperArm, rig.leftForearm, .14, .84, -.15);
    } else if (rig.meleeSaber && wantSaber) {
      const swing = anim === 'melee' ? 1 : 0;
      orientMountedGrip(rig.meleeSaber, rig.rightUpperArm, rig.rightForearm,
        -.16 + swing * (.9 + rig.rightUpperArm.rotation.x), -.36, .48 + swing * .36);
    }
  }

  rig.tassets.frontLeft.rotation.x = damp(
    rig.tassets.frontLeft.rotation.x,
    Math.min(0, lThighX * 0.65) - 0.04,
    12,
    safeDt,
  );
  rig.tassets.frontRight.rotation.x = damp(
    rig.tassets.frontRight.rotation.x,
    Math.min(0, rThighX * 0.65) - 0.04,
    12,
    safeDt,
  );
  rig.tassets.backLeft.rotation.x = damp(
    rig.tassets.backLeft.rotation.x,
    Math.max(0, lThighX * 0.55) + 0.05,
    12,
    safeDt,
  );
  rig.tassets.backRight.rotation.x = damp(
    rig.tassets.backRight.rotation.x,
    Math.max(0, rThighX * 0.55) + 0.05,
    12,
    safeDt,
  );

  if (rig.bowStringGeo) {
    const posAttr = rig.bowStringGeo.attributes.position as THREE.BufferAttribute;
    const pullZ = -0.125 - bowPull;
    posAttr.setXYZ(1, 0, 0, pullZ);
    posAttr.needsUpdate = true;
  }
  if (rig.bowStringSegments) {
    const [upper, lower] = rig.bowStringSegments;
    const halfSpan = upper.position.y;
    const angle = Math.atan2(bowPull, halfSpan);
    upper.rotation.x = angle;
    lower.rotation.x = -angle;
    lower.position.z = upper.position.z - bowPull;
    upper.scale.y = lower.scale.y = Math.hypot(halfSpan, bowPull) / halfSpan;
  }
  if (rig.drawnArrow) {
    rig.drawnArrow.visible = showArrow && !st.usingSaber;
    rig.drawnArrow.position.z = -0.13 - bowPull;
  }

  st.lastAnim = anim;
}
