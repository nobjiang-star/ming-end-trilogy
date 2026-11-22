import * as THREE from 'three';
import {
  sampleTerrainNormal,
  type SoldierAnimState,
  type SoldierSnapshot,
  type UnitType,
} from '../shared/contracts';
import { getAssetTextures, type AssetTextureSet } from './textures';

export interface SoldierRig {
  root: THREE.Group;
  unitType: UnitType;
  variantSeed: number;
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
  /** 后金弓兵拔刀近战用的弯刀（挂载于右手） */
  meleeSaber?: THREE.Group;
  /** 刀鞘内可见的刀柄（拔刀时隐藏） */
  sheathedSaberHilt?: THREE.Object3D;
  /** 后金反曲弓动态弦与搭箭 */
  bowStringGeo?: THREE.BufferGeometry;
  drawnArrow?: THREE.Object3D;
  /** 鸟铳燃火绳火星 */
  emberSprite?: THREE.Sprite;
  /** 前后左右四片甲裙/下摆（随步态微摆） */
  tassets: {
    frontLeft: THREE.Object3D;
    frontRight: THREE.Object3D;
    backLeft: THREE.Object3D;
    backRight: THREE.Object3D;
  };
  /** 内部平滑过渡状态 */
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
  torsoLight: THREE.BufferGeometry;
  pelvisBase: THREE.BufferGeometry;
  pauldron: THREE.BufferGeometry;
  upperArm: THREE.BufferGeometry;
  forearm: THREE.BufferGeometry;
  hand: THREE.BufferGeometry;
  thigh: THREE.BufferGeometry;
  shinPuttee: THREE.BufferGeometry;
  shinBoot: THREE.BufferGeometry;
  bootFoot: THREE.BufferGeometry;
  tassetPanel: THREE.BufferGeometry;
  robeSkirtPanel: THREE.BufferGeometry;
  beltRing: THREE.BufferGeometry;
  sashKnot: THREE.BufferGeometry;
  sashTail: THREE.BufferGeometry;
  pouch: THREE.BufferGeometry;
  powderFlask: THREE.BufferGeometry;
  matchCoil: THREE.BufferGeometry;
  mingSpearHelmet: THREE.BufferGeometry;
  mingNeckFlap: THREE.BufferGeometry;
  mingHatHelmet: THREE.BufferGeometry;
  mingHatPlume: THREE.BufferGeometry;
  jinHelmet: THREE.BufferGeometry;
  jinVisor: THREE.BufferGeometry;
  jinFurFlap: THREE.BufferGeometry;
  jinFurTrim: THREE.BufferGeometry;
  jinPlume: THREE.BufferGeometry;
  spearShaft: THREE.BufferGeometry;
  spearBlade: THREE.BufferGeometry;
  spearSocket: THREE.BufferGeometry;
  spearTassel: THREE.BufferGeometry;
  matchlockStock: THREE.BufferGeometry;
  matchlockBarrel: THREE.BufferGeometry;
  matchlockRamrod: THREE.BufferGeometry;
  matchlockLockplate: THREE.BufferGeometry;
  matchlockSerpentine: THREE.BufferGeometry;
  matchlockCord: THREE.BufferGeometry;
  recurveBow: THREE.BufferGeometry;
  arrowShaft: THREE.BufferGeometry;
  arrowFletch: THREE.BufferGeometry;
  arrowTip: THREE.BufferGeometry;
  quiverBody: THREE.BufferGeometry;
  scabbard: THREE.BufferGeometry;
  saberBlade: THREE.BufferGeometry;
  saberGrip: THREE.BufferGeometry;
  saberGuard: THREE.BufferGeometry;
  browBar: THREE.BufferGeometry;
}

interface SharedMaterials {
  mingArmorVariants: THREE.MeshStandardMaterial[];
  mingClothVariants: THREE.MeshStandardMaterial[];
  jinArmorVariants: THREE.MeshStandardMaterial[];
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
  crimsonSash: THREE.MeshStandardMaterial;
  whiteCollar: THREE.MeshStandardMaterial;
  hempRope: THREE.MeshStandardMaterial;
  furTrim: THREE.MeshStandardMaterial;
  darkHair: THREE.MeshStandardMaterial;
  skinVariants: THREE.MeshStandardMaterial[];
  bowString: THREE.LineBasicMaterial;
  emberCore: THREE.MeshBasicMaterial;
  emberGlow: THREE.SpriteMaterial;
}

let cachedGeos: SharedGeometries | null = null;
let cachedMats: SharedMaterials | null = null;

function enableShadow(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

/** 雕塑感人物头颅（颧骨、下颌、鼻梁、眉骨，非球体！） */
function buildSculptedHeadGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.105, 22, 18);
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
    if (v.z > 0.06 && v.y > -0.004 && v.y < 0.025 && Math.abs(v.x) > 0.016 && Math.abs(v.x) < 0.056) {
      const eye = Math.exp(-((v.y - 0.011) ** 2) / 0.00018) * Math.exp(-((Math.abs(v.x) - 0.034) ** 2) / 0.0003);
      v.z -= 0.009 * eye;
    }

    // Sculpted nose bridge & tip
    if (v.z > 0.06 && Math.abs(v.x) < 0.022 && v.y > -0.036 && v.y < 0.022) {
      const nx = Math.exp(-(v.x * v.x) / 0.00014);
      const ny = Math.exp(-((v.y + 0.008) ** 2) / 0.00045);
      const tip = Math.exp(-((v.y + 0.024) ** 2) / 0.00015);
      v.z += (0.014 * ny + 0.01 * tip) * nx;
    }

    // Cheekbone fullness
    if (v.z > 0.02 && v.y > -0.03 && v.y < 0.01 && Math.abs(v.x) > 0.04 && Math.abs(v.x) < 0.085) {
      const ck = Math.exp(-((v.y + 0.012) ** 2) / 0.00035);
      v.x += Math.sign(v.x) * 0.006 * ck;
      v.z += 0.005 * ck;
    }

    // Subtle upper/lower lip contour
    if (v.z > 0.065 && Math.abs(v.x) < 0.03 && v.y > -0.068 && v.y < -0.034) {
      const lip = Math.exp(-((v.y + 0.05) ** 2) / 0.00016) * Math.exp(-(v.x * v.x) / 0.0004);
      v.z += 0.006 * lip;
    }

    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** 解剖轮廓躯干（胸阔腰收 + 胸肌/背阔起伏，杜绝方盒/圆柱） */
function buildAnatomicalTorsoGeometry(armoredBulk: number): THREE.BufferGeometry {
  const rings = 12;
  const segs = 20;
  const geo = new THREE.CylinderGeometry(1, 1, 0.5, segs, rings, false);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i); // -0.25 .. +0.25
    const z = pos.getZ(i);
    const t = (y + 0.25) / 0.5; // 0 = waist, 1 = shoulder/collar
    const angle = Math.atan2(x, z);

    // Width (rx) & depth (rz) along height
    let rx: number;
    let rz: number;
    if (t < 0.25) {
      // Waist slight flare
      const u = t / 0.25;
      rx = 0.162 - 0.008 * Math.sin(u * Math.PI);
      rz = 0.112 - 0.006 * Math.sin(u * Math.PI);
    } else if (t < 0.84) {
      // Ribcage expanding cleanly to chest/shoulders
      const u = (t - 0.25) / 0.59;
      rx = 0.162 + 0.048 * Math.sin(u * Math.PI * 0.65);
      rz = 0.112 + 0.028 * Math.sin(u * Math.PI * 0.72);
    } else {
      // Trapezius slope into neck collar
      const u = (t - 0.84) / 0.16;
      rx = 0.206 * (1 - 0.56 * u * u);
      rz = 0.132 * (1 - 0.44 * u * u);
    }

    rx *= 1 + armoredBulk * 0.07;
    rz *= 1 + armoredBulk * 0.09;

    // Anatomical pectoral front swell & subtle spine groove at back
    const frontFactor = Math.max(0, Math.cos(angle));
    const backFactor = Math.max(0, -Math.cos(angle));
    const chestBump = Math.exp(-((t - 0.68) ** 2) / 0.05) * frontFactor * 0.014;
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
function buildBootFootGeometry(): THREE.BufferGeometry {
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
    depth: 0.072,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.013,
    bevelSegments: 4,
    curveSegments: 14,
  });
  // Center extrusion width along Z then rotate so length faces +Z and width is along X
  geo.translate(0, 0, -0.036);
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
function buildSculptedHandGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.024, 0.0);
  shape.lineTo(0.024, 0.0);
  shape.quadraticCurveTo(0.034, -0.03, 0.028, -0.068);
  shape.quadraticCurveTo(0.018, -0.095, -0.002, -0.096);
  shape.quadraticCurveTo(-0.028, -0.092, -0.031, -0.055);
  shape.quadraticCurveTo(-0.032, -0.02, -0.024, 0.0);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.009,
    bevelSize: 0.008,
    bevelSegments: 3,
    curveSegments: 10,
  });
  geo.translate(0, 0, -0.012);
  geo.computeVertexNormals();
  return geo;
}

/** 曲面甲裙片（四片分离贴身微外张，带弧度） */
function buildTassetPanelGeometry(height: number, topR: number, botR: number, arc: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(topR, botR, height, 10, 4, true, -arc * 0.5, arc);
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
  return geo;
}

/** 曲面叠片肩甲（贴合三角肌外弧） */
function buildPauldronGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.118, 16, 12, -Math.PI * 0.42, Math.PI * 0.84, 0.25, Math.PI * 0.56);
  geo.scale(0.88, 1.18, 1.06);
  geo.computeVertexNormals();
  return geo;
}

/** 明军长兵铁盔（带帽檐、盔顶与纵脊，LatheGeometry 24分段，对齐 T01） */
function buildMingSpearHelmetGeometry(): THREE.BufferGeometry {
  const pts = [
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
  const geo = new THREE.LatheGeometry(pts, 24);
  geo.scale(0.95, 1.0, 1.04);
  geo.computeVertexNormals();
  return geo;
}

/** 明军长兵布面护颈/护耳垂帘（包裹后脑与双颊，留出正面脸孔） */
function buildMingNeckFlapGeometry(): THREE.BufferGeometry {
  // Open cylinder wrapping back & sides (facing +Z means open in front [-0.72, +0.72])
  const geo = new THREE.CylinderGeometry(0.118, 0.148, 0.175, 18, 4, true, 0.68, Math.PI * 2 - 1.36);
  geo.translate(0, -0.072, -0.008);
  geo.computeVertexNormals();
  return geo;
}

/** 明军火绳枪手宽檐铁笠盔（LatheGeometry 24分段，对齐 T02） */
function buildMingHatHelmetGeometry(): THREE.BufferGeometry {
  const pts = [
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
  const geo = new THREE.LatheGeometry(pts, 24);
  geo.scale(0.98, 1.0, 1.02);
  geo.computeVertexNormals();
  return geo;
}

/** 后金圆顶尖铁盔（LatheGeometry 24分段，对齐 T03） */
function buildJinHelmetGeometry(): THREE.BufferGeometry {
  const pts = [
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
  const geo = new THREE.LatheGeometry(pts, 24);
  geo.scale(0.95, 1.0, 1.04);
  geo.computeVertexNormals();
  return geo;
}

/** 后金盔前眉庇 */
function buildJinVisorGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.086, 0.0);
  shape.quadraticCurveTo(0, 0.058, 0.086, 0.0);
  shape.quadraticCurveTo(0, 0.018, -0.086, 0.0);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.007,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.002,
    bevelSegments: 2,
    curveSegments: 14,
  });
  geo.rotateX(Math.PI * 0.5 + 0.24);
  geo.computeVertexNormals();
  return geo;
}

/** 后金毛缘护耳垂帘（完整遮住后脑与双耳，绝无辫子！） */
function buildJinFurFlapGeometry(): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(0.118, 0.156, 0.21, 20, 5, true, 0.62, Math.PI * 2 - 1.24);
  geo.translate(0, -0.088, -0.006);
  geo.computeVertexNormals();
  return geo;
}

/** 明军窄尖菱形长枪头（ExtrudeGeometry 精细菱脊，非宽大关刀，对齐 T01） */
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
function buildMatchlockStockGeometry(): THREE.BufferGeometry {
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
    depth: 0.028,
    bevelEnabled: true,
    bevelThickness: 0.007,
    bevelSize: 0.006,
    bevelSegments: 3,
    curveSegments: 16,
  });
  geo.translate(0, 0, -0.014);
  geo.rotateY(-Math.PI / 2); // Now +X became +Z (muzzle forward!)
  geo.computeVertexNormals();
  return geo;
}

/** 后金反曲复合弓（TubeGeometry 沿 CatmullRomCurve3 弯出双反曲弓梢，对齐 T03） */
function buildRecurveBowGeometry(): THREE.BufferGeometry {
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
  const geo = new THREE.TubeGeometry(curve, 36, 0.0125, 10, false);
  // Flatten cross-section subtly into authentic composite bow limb profile
  geo.scale(0.85, 1.0, 1.35);
  geo.computeVertexNormals();
  return geo;
}

/** 后金左臂弯曲腰刀鞘（TubeGeometry 沿微弯曲线，对齐 T03） */
function buildScabbardGeometry(): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, -0.25, -0.012),
    new THREE.Vector3(0, -0.52, -0.048),
    new THREE.Vector3(0, -0.76, -0.105),
  ]);
  const geo = new THREE.TubeGeometry(curve, 18, 0.019, 10, false);
  geo.scale(0.62, 1.0, 1.48);
  geo.computeVertexNormals();
  return geo;
}

/** 后金单刃弯曲腰刀刃（ExtrudeGeometry 优雅弧弯刀身） */
function buildSaberBladeGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(0.016, 0.34, 0.068, 0.68); // Curved spine
  shape.lineTo(0.088, 0.72); // Sharp tip
  shape.quadraticCurveTo(0.058, 0.64, 0.038, 0.56); // Curved cutting belly
  shape.quadraticCurveTo(-0.012, 0.28, -0.022, 0);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.005,
    bevelEnabled: true,
    bevelThickness: 0.0025,
    bevelSize: 0.002,
    bevelSegments: 2,
    curveSegments: 14,
  });
  geo.translate(0, 0, -0.0025);
  geo.rotateY(Math.PI / 2); // Edge faces +Z
  geo.computeVertexNormals();
  return geo;
}

/** 左臂多圈螺旋火绳（TubeGeometry 缠绕4.5圈，对齐 T02） */
function buildMatchCoilGeometry(): THREE.BufferGeometry {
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

function getSharedGeometries(): SharedGeometries {
  if (cachedGeos) return cachedGeos;

  // Puttee-wrapped lower leg (LatheGeometry with subtle cloth wrap bands!)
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
  const shinPuttee = new THREE.LatheGeometry(putteePts, 16);
  shinPuttee.translate(0, -0.4, 0); // Pivot at knee (y=0), ankle at y=-0.40

  // Leather war boot shaft (Later Jin)
  const bootPts: THREE.Vector2[] = [
    new THREE.Vector2(0.049, 0.0),
    new THREE.Vector2(0.052, 0.07),
    new THREE.Vector2(0.063, 0.2),
    new THREE.Vector2(0.071, 0.32),
    new THREE.Vector2(0.079, 0.365), // Rolled boot cuff
    new THREE.Vector2(0.068, 0.395),
  ];
  const shinBoot = new THREE.LatheGeometry(bootPts, 16);
  shinBoot.translate(0, -0.4, 0);

  // Baggy war trousers thigh (puffs naturally above knee binding!)
  const thighPts: THREE.Vector2[] = [
    new THREE.Vector2(0.066, 0.0),
    new THREE.Vector2(0.096, 0.065),
    new THREE.Vector2(0.104, 0.15),
    new THREE.Vector2(0.098, 0.28),
    new THREE.Vector2(0.094, 0.41),
  ];
  const thigh = new THREE.LatheGeometry(thighPts, 16);
  thigh.translate(0, -0.41, 0); // Pivot at hip (y=0), knee at y=-0.41

  // Upper arm cloth sleeve (tapered fold)
  const uArmPts: THREE.Vector2[] = [
    new THREE.Vector2(0.052, 0.0),
    new THREE.Vector2(0.064, 0.07),
    new THREE.Vector2(0.068, 0.16),
    new THREE.Vector2(0.062, 0.28),
  ];
  const upperArm = new THREE.LatheGeometry(uArmPts, 14);
  upperArm.translate(0, -0.28, 0); // Pivot at shoulder (y=0), elbow at y=-0.28

  // Forearm with bracer/cuff taper
  const fArmPts: THREE.Vector2[] = [
    new THREE.Vector2(0.036, 0.0),
    new THREE.Vector2(0.044, 0.05),
    new THREE.Vector2(0.051, 0.16),
    new THREE.Vector2(0.054, 0.26),
  ];
  const forearm = new THREE.LatheGeometry(fArmPts, 14);
  forearm.translate(0, -0.26, 0); // Pivot at elbow (y=0), wrist at y=-0.26

  // Neck & collar
  const neck = new THREE.CylinderGeometry(0.053, 0.068, 0.11, 16);
  neck.translate(0, 0.04, 0);

  // Pelvis core
  const pelvisBase = new THREE.CylinderGeometry(0.155, 0.148, 0.14, 18);
  pelvisBase.scale(1.06, 1.0, 0.76);

  // Waist belt ring
  const beltRing = new THREE.TorusGeometry(0.152, 0.025, 10, 24);
  beltRing.rotateX(Math.PI / 2);
  beltRing.scale(1.08, 1.0, 0.78);

  // Cloth sash hanging tails
  const sashTailShape = new THREE.Shape();
  sashTailShape.moveTo(-0.024, 0);
  sashTailShape.lineTo(0.024, 0);
  sashTailShape.lineTo(0.032, -0.34);
  sashTailShape.lineTo(0.008, -0.37);
  sashTailShape.lineTo(-0.028, -0.35);
  sashTailShape.closePath();
  const sashTail = new THREE.ExtrudeGeometry(sashTailShape, {
    depth: 0.01,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.003,
    bevelSegments: 2,
  });
  sashTail.translate(0, 0, -0.005);

  // Leather pouch
  const pouchShape = new THREE.Shape();
  pouchShape.moveTo(-0.048, 0);
  pouchShape.lineTo(0.048, 0);
  pouchShape.quadraticCurveTo(0.058, -0.08, 0.042, -0.115);
  pouchShape.quadraticCurveTo(0, -0.132, -0.042, -0.115);
  pouchShape.quadraticCurveTo(-0.058, -0.08, -0.048, 0);
  const pouch = new THREE.ExtrudeGeometry(pouchShape, {
    depth: 0.036,
    bevelEnabled: true,
    bevelThickness: 0.01,
    bevelSize: 0.008,
    bevelSegments: 3,
  });
  pouch.translate(0, 0, -0.018);

  // Round priming powder flask (T02)
  const powderFlask = new THREE.SphereGeometry(0.048, 16, 12);
  powderFlask.scale(1.0, 1.06, 0.74);

  // Fur trim rolled collar around Jin helmet flap (gap centered symmetrically on +Z face)
  const jinFurTrim = new THREE.TorusGeometry(0.152, 0.017, 10, 22, Math.PI * 2 - 1.24);
  jinFurTrim.rotateX(Math.PI / 2);
  jinFurTrim.rotateY(-Math.PI / 2 - 0.62);

  // Short horsehair plume (Jin helmet & Ming hat)
  const jinPlumeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.215, 0),
    new THREE.Vector3(0, 0.255, -0.025),
    new THREE.Vector3(0, 0.21, -0.082),
  ]);
  const jinPlume = new THREE.TubeGeometry(jinPlumeCurve, 12, 0.015, 8, false);

  const mingHatPlumeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.185, 0),
    new THREE.Vector3(0, 0.195, -0.045),
    new THREE.Vector3(0, 0.115, -0.125),
  ]);
  const mingHatPlume = new THREE.TubeGeometry(mingHatPlumeCurve, 12, 0.016, 8, false);

  // Ming long spear shaft (2.46m shaft + 0.34m spearhead = ~2.80m!)
  const spearShaft = new THREE.CylinderGeometry(0.013, 0.0165, 2.46, 12);
  spearShaft.translate(0, 0.26, 0); // Grip center near y = 0, top at y = 1.49, butt at y = -0.97

  const spearSocket = new THREE.CylinderGeometry(0.017, 0.0145, 0.11, 12);
  spearSocket.translate(0, 1.50, 0);

  // Restrained crimson tassel tuft right below socket
  const spearTassel = new THREE.ConeGeometry(0.036, 0.11, 14, 1, true);
  spearTassel.translate(0, 1.42, 0);

  // Matchlock barrel (1.06m slender dark iron barrel pointing +Z)
  const matchlockBarrel = new THREE.CylinderGeometry(0.0115, 0.0145, 1.06, 12);
  matchlockBarrel.rotateX(Math.PI / 2);
  matchlockBarrel.translate(0, 0.022, 0.44);

  // Thin ramrod beneath barrel
  const matchlockRamrod = new THREE.CylinderGeometry(0.0042, 0.0042, 0.84, 8);
  matchlockRamrod.rotateX(Math.PI / 2);
  matchlockRamrod.translate(0, -0.006, 0.46);

  // Side lockplate + curved S-serpentine + lit slow-match arc
  const matchlockLockplate = new THREE.BoxGeometry(0.008, 0.028, 0.145);
  matchlockLockplate.translate(-0.019, 0.006, 0.0);

  const serpCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.024, 0.004, -0.025),
    new THREE.Vector3(-0.031, 0.028, -0.005),
    new THREE.Vector3(-0.028, 0.044, 0.026),
  ]);
  const matchlockSerpentine = new THREE.TubeGeometry(serpCurve, 12, 0.0045, 6, false);

  const cordCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.026, -0.018, -0.08),
    new THREE.Vector3(-0.035, 0.035, -0.02),
    new THREE.Vector3(-0.028, 0.056, 0.035),
    new THREE.Vector3(-0.022, 0.045, 0.068), // Glowing tip over flash pan!
  ]);
  const matchlockCord = new THREE.TubeGeometry(cordCurve, 14, 0.0038, 6, false);

  // Arrow components (length 0.72m along +Z)
  const arrowShaft = new THREE.CylinderGeometry(0.0038, 0.0042, 0.72, 8);
  arrowShaft.rotateX(Math.PI / 2);
  arrowShaft.translate(0, 0, 0.36);

  const arrowTip = new THREE.ConeGeometry(0.0085, 0.042, 4);
  arrowTip.rotateX(Math.PI / 2);
  arrowTip.translate(0, 0, 0.735);

  const arrowFletch = new THREE.ConeGeometry(0.018, 0.095, 3, 1, true);
  arrowFletch.rotateX(-Math.PI / 2);
  arrowFletch.translate(0, 0, 0.06);

  // Flared leather quiver
  const quiverPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.042, 0.015),
    new THREE.Vector2(0.054, 0.14),
    new THREE.Vector2(0.064, 0.32),
    new THREE.Vector2(0.072, 0.44),
  ];
  const quiverBody = new THREE.LatheGeometry(quiverPts, 14);
  quiverBody.scale(0.65, 1.0, 1.18);

  // Saber grip & disc guard
  const saberGrip = new THREE.CylinderGeometry(0.012, 0.014, 0.15, 10);
  saberGrip.translate(0, -0.075, 0);

  const saberGuard = new THREE.CylinderGeometry(0.034, 0.032, 0.01, 14);

  const browBar = new THREE.BoxGeometry(0.034, 0.007, 0.008);

  cachedGeos = {
    head: buildSculptedHeadGeometry(),
    neck,
    torsoArmored: buildAnatomicalTorsoGeometry(1.0),
    torsoLight: buildAnatomicalTorsoGeometry(0.35),
    pelvisBase,
    pauldron: buildPauldronGeometry(),
    upperArm,
    forearm,
    hand: buildSculptedHandGeometry(),
    thigh,
    shinPuttee,
    shinBoot,
    bootFoot: buildBootFootGeometry(),
    tassetPanel: buildTassetPanelGeometry(0.36, 0.168, 0.215, 1.16),
    robeSkirtPanel: buildTassetPanelGeometry(0.45, 0.16, 0.228, 1.24),
    beltRing,
    sashKnot: new THREE.SphereGeometry(0.042, 12, 10),
    sashTail,
    pouch,
    powderFlask,
    matchCoil: buildMatchCoilGeometry(),
    mingSpearHelmet: buildMingSpearHelmetGeometry(),
    mingNeckFlap: buildMingNeckFlapGeometry(),
    mingHatHelmet: buildMingHatHelmetGeometry(),
    mingHatPlume,
    jinHelmet: buildJinHelmetGeometry(),
    jinVisor: buildJinVisorGeometry(),
    jinFurFlap: buildJinFurFlapGeometry(),
    jinFurTrim,
    jinPlume,
    spearShaft,
    spearBlade: buildSpearBladeGeometry(),
    spearSocket,
    spearTassel,
    matchlockStock: buildMatchlockStockGeometry(),
    matchlockBarrel,
    matchlockRamrod,
    matchlockLockplate,
    matchlockSerpentine,
    matchlockCord,
    recurveBow: buildRecurveBowGeometry(),
    arrowShaft,
    arrowFletch,
    arrowTip,
    quiverBody,
    scabbard: buildScabbardGeometry(),
    saberBlade: buildSaberBladeGeometry(),
    saberGrip,
    saberGuard,
    browBar,
  };

  return cachedGeos;
}

function getSharedMaterials(textures: AssetTextureSet): SharedMaterials {
  if (cachedMats) return cachedMats;

  const mingArmorColors = [0xd6c4b8, 0xc9b4a7, 0xdfc9bc, 0xbfa89b];
  const mingArmorVariants = mingArmorColors.map(
    (c) =>
      new THREE.MeshStandardMaterial({
        color: c,
        map: textures.mingArmor.map,
        bumpMap: textures.mingArmor.bumpMap,
        bumpScale: 0.028,
        roughnessMap: textures.mingArmor.roughnessMap,
        roughness: 0.85,
        metalness: 0.18,
        side: THREE.DoubleSide,
      })
  );

  const mingClothColors = [0xe8d8d2, 0xd8c6bf, 0xf0e0da, 0xcbb8b0];
  const mingClothVariants = mingClothColors.map(
    (c) =>
      new THREE.MeshStandardMaterial({
        color: c,
        map: textures.mingCloth.map,
        bumpMap: textures.mingCloth.bumpMap,
        bumpScale: 0.018,
        roughnessMap: textures.mingCloth.roughnessMap,
        roughness: 0.92,
        metalness: 0.02,
        side: THREE.DoubleSide,
      })
  );

  const jinArmorColors = [0xdce4ee, 0xcad4df, 0xe4ebf4, 0xbfc9d6];
  const jinArmorVariants = jinArmorColors.map(
    (c) =>
      new THREE.MeshStandardMaterial({
        color: c,
        map: textures.jinArmor.map,
        bumpMap: textures.jinArmor.bumpMap,
        bumpScale: 0.026,
        roughnessMap: textures.jinArmor.roughnessMap,
        roughness: 0.86,
        metalness: 0.12,
        side: THREE.DoubleSide,
      })
  );

  const skinTones = [0xc99a78, 0xbe8d6b, 0xd1a483, 0xb58565];
  const skinVariants = skinTones.map(
    (c) =>
      new THREE.MeshStandardMaterial({
        color: c,
        roughness: 0.72,
        metalness: 0.02,
      })
  );

  cachedMats = {
    mingArmorVariants,
    mingClothVariants,
    jinArmorVariants,
    jinUnderCloth: new THREE.MeshStandardMaterial({
      color: 0x9b8662,
      map: textures.canvasTent.map,
      bumpMap: textures.canvasTent.bumpMap,
      bumpScale: 0.014,
      roughness: 0.92,
      side: THREE.DoubleSide,
    }),
    mingTrouserSpear: new THREE.MeshStandardMaterial({
      color: 0x6f5e46,
      map: textures.canvasTent.map,
      roughness: 0.92,
    }),
    mingTrouserMatchlock: new THREE.MeshStandardMaterial({
      color: 0x424a54,
      map: textures.canvasTent.map,
      roughness: 0.92,
    }),
    jinTrouser: new THREE.MeshStandardMaterial({
      color: 0x7b7566,
      map: textures.canvasTent.map,
      roughness: 0.92,
    }),
    putteeLight: new THREE.MeshStandardMaterial({
      color: 0xb6a992,
      map: textures.canvasTent.map,
      bumpMap: textures.canvasTent.bumpMap,
      bumpScale: 0.018,
      roughness: 0.94,
    }),
    putteeKhaki: new THREE.MeshStandardMaterial({
      color: 0x8d7d62,
      map: textures.canvasTent.map,
      bumpMap: textures.canvasTent.bumpMap,
      bumpScale: 0.018,
      roughness: 0.94,
    }),
    darkIron: new THREE.MeshStandardMaterial({
      color: 0xb8bcc2,
      map: textures.darkIron.map,
      bumpMap: textures.darkIron.bumpMap,
      bumpScale: 0.022,
      roughnessMap: textures.darkIron.roughnessMap,
      roughness: 0.52,
      metalness: 0.76,
      side: THREE.DoubleSide,
    }),
    brightSteel: new THREE.MeshStandardMaterial({
      color: 0xd6dce2,
      map: textures.darkIron.map,
      roughness: 0.34,
      metalness: 0.88,
    }),
    antiqueBrass: new THREE.MeshStandardMaterial({
      color: 0xb68d4c,
      roughness: 0.42,
      metalness: 0.78,
    }),
    woodShaft: new THREE.MeshStandardMaterial({
      color: 0x9b744f,
      map: textures.woodPolished.map,
      bumpMap: textures.woodPolished.bumpMap,
      bumpScale: 0.012,
      roughness: 0.76,
      metalness: 0.04,
    }),
    walnutStock: new THREE.MeshStandardMaterial({
      color: 0x7e5332,
      map: textures.woodPolished.map,
      bumpMap: textures.woodPolished.bumpMap,
      bumpScale: 0.014,
      roughness: 0.64,
      metalness: 0.05,
    }),
    leatherDark: new THREE.MeshStandardMaterial({
      color: 0x564130,
      map: textures.leather.map,
      bumpMap: textures.leather.bumpMap,
      bumpScale: 0.018,
      roughness: 0.78,
    }),
    leatherWarm: new THREE.MeshStandardMaterial({
      color: 0x8c6342,
      map: textures.leather.map,
      bumpMap: textures.leather.bumpMap,
      bumpScale: 0.018,
      roughness: 0.74,
    }),
    crimsonSash: new THREE.MeshStandardMaterial({
      color: 0x982f24,
      map: textures.mingCloth.map,
      roughness: 0.9,
      side: THREE.DoubleSide,
    }),
    whiteCollar: new THREE.MeshStandardMaterial({
      color: 0xd9cfc0,
      roughness: 0.92,
    }),
    hempRope: new THREE.MeshStandardMaterial({
      color: 0xba9f6d,
      bumpMap: textures.canvasTent.bumpMap,
      bumpScale: 0.025,
      roughness: 0.95,
    }),
    furTrim: new THREE.MeshStandardMaterial({
      color: 0x8e7c5d,
      bumpMap: textures.woodBark.bumpMap,
      bumpScale: 0.03,
      roughness: 0.96,
    }),
    darkHair: new THREE.MeshStandardMaterial({
      color: 0x262220,
      roughness: 0.88,
    }),
    skinVariants,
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

/** 构造完整精细 17 世纪辽东明军/后金雕塑级士兵骨骼实例 */
export function createSoldierRig(
  unitType: UnitType,
  variantSeed: number,
  textures?: AssetTextureSet
): SoldierRig {
  const tex = textures ?? getAssetTextures();
  const geos = getSharedGeometries();
  const mats = getSharedMaterials(tex);

  const seed = Math.abs(Math.floor(variantSeed));
  const vIdx = seed % 4;
  const heightScale = 0.97 + ((seed * 37) % 100) * 0.00065; // ~0.97..1.035 organic stature variation

  const root = new THREE.Group();
  root.name = `soldier_${unitType}_${seed}`;
  root.scale.setScalar(heightScale);

  // Pelvis pivot at anatomical hip height (0.90m)
  const pelvis = new THREE.Group();
  pelvis.position.set(0, 0.9, 0);
  root.add(pelvis);

  const torso = new THREE.Group();
  torso.position.set(0, 0.04, 0);
  pelvis.add(torso);

  // Select unit-specific materials
  const isMingSpear = unitType === 'ming_spearman';
  const isMingMatchlock = unitType === 'ming_matchlock';
  const isJinArcher = unitType === 'laterjin_archer';

  const torsoMat = isMingSpear
    ? mats.mingArmorVariants[vIdx]
    : isMingMatchlock
      ? mats.mingClothVariants[vIdx]
      : mats.jinArmorVariants[vIdx];

  const sleeveMat = isJinArcher ? mats.jinUnderCloth : mats.mingClothVariants[vIdx];
  const trouserMat = isMingSpear
    ? mats.mingTrouserSpear
    : isMingMatchlock
      ? mats.mingTrouserMatchlock
      : mats.jinTrouser;
  const shinMat = isMingSpear ? mats.putteeLight : isMingMatchlock ? mats.putteeKhaki : mats.leatherDark;
  const tassetMat = isMingSpear
    ? mats.mingArmorVariants[vIdx]
    : isMingMatchlock
      ? mats.mingClothVariants[vIdx]
      : mats.jinArmorVariants[vIdx];
  const skinMat = mats.skinVariants[(seed + 1) % mats.skinVariants.length];

  // Pelvis core
  const pelvisMesh = new THREE.Mesh(geos.pelvisBase, trouserMat);
  pelvisMesh.position.y = -0.02;
  pelvis.add(pelvisMesh);

  // Anatomical torso / cuirass
  const torsoMesh = new THREE.Mesh(
    isMingMatchlock ? geos.torsoLight : geos.torsoArmored,
    torsoMat
  );
  torso.add(torsoMesh);

  // Belt & unit-specific waist gear
  const beltMesh = new THREE.Mesh(
    geos.beltRing,
    isMingSpear ? mats.crimsonSash : mats.leatherDark
  );
  beltMesh.position.y = 0.055;
  torso.add(beltMesh);

  if (isMingSpear) {
    // Crimson cloth sash knot + hanging tails & left-hip leather pouch (T01)
    const knot = new THREE.Mesh(geos.sashKnot, mats.crimsonSash);
    knot.position.set(0.01, 0.048, 0.125);
    torso.add(knot);

    const tailL = new THREE.Mesh(geos.sashTail, mats.crimsonSash);
    tailL.position.set(0.026, 0.04, 0.132);
    tailL.rotation.z = 0.08;
    torso.add(tailL);

    const tailR = new THREE.Mesh(geos.sashTail, mats.crimsonSash);
    tailR.position.set(-0.015, 0.036, 0.134);
    tailR.rotation.z = -0.09;
    tailR.scale.set(0.92, 0.88, 1);
    torso.add(tailR);

    const pouch = new THREE.Mesh(geos.pouch, mats.leatherWarm);
    pouch.position.set(0.14, 0.03, 0.075);
    pouch.rotation.y = 0.85;
    torso.add(pouch);

    // Subtle white inner collar visible at throat
    const innerCollar = new THREE.Mesh(geos.neck, mats.whiteCollar);
    innerCollar.position.y = 0.44;
    innerCollar.scale.set(1.18, 0.55, 1.18);
    torso.add(innerCollar);
  } else if (isMingMatchlock) {
    // Tightly fitted diagonal leather cross-strap across chest & back (no floating hoop)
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
    const strap = new THREE.Mesh(
      new THREE.TubeGeometry(strapCurve, 28, 0.011, 8, true),
      mats.leatherDark,
    );
    torso.add(strap);

    // Standing Ming collar
    const standCollar = new THREE.Mesh(geos.neck, mats.mingClothVariants[vIdx]);
    standCollar.position.y = 0.44;
    standCollar.scale.set(1.22, 0.68, 1.22);
    torso.add(standCollar);

    // Round wooden/gourd priming flask on front-right hip
    const flask = new THREE.Mesh(geos.powderFlask, mats.crimsonSash);
    flask.position.set(-0.075, 0.025, 0.138);
    torso.add(flask);

    // Leather shot/powder bag on left hip
    const bag = new THREE.Mesh(geos.pouch, mats.leatherWarm);
    bag.position.set(0.155, 0.02, 0.045);
    bag.rotation.y = 1.25;
    bag.scale.setScalar(1.15);
    torso.add(bag);
  } else if (isJinArcher) {
    // Fur collar piping + crossed back leather straps (T03)
    const collarRim = new THREE.Mesh(
      new THREE.TorusGeometry(0.088, 0.014, 8, 18),
      mats.furTrim
    );
    collarRim.rotation.x = Math.PI / 2;
    collarRim.position.set(0, 0.475, 0.008);
    torso.add(collarRim);

    // Right-hip angled leather quiver with 5 feathered arrows! (T03: right side = -X)
    const quiverGroup = new THREE.Group();
    quiverGroup.position.set(-0.17, 0.01, -0.02);
    quiverGroup.rotation.set(-0.62, 0.18, -0.34);
    const quiverMesh = new THREE.Mesh(geos.quiverBody, mats.leatherWarm);
    quiverMesh.position.y = -0.34;
    quiverGroup.add(quiverMesh);

    for (let a = 0; a < 5; a++) {
      const qArrow = new THREE.Group();
      const spreadX = (a - 2) * 0.012;
      const spreadZ = ((a % 2) - 0.5) * 0.016;
      qArrow.position.set(spreadX, 0.06 + (a % 3) * 0.018, spreadZ);
      qArrow.rotation.x = -Math.PI / 2 + (a - 2) * 0.035;
      const shaft = new THREE.Mesh(geos.arrowShaft, mats.woodShaft);
      shaft.scale.z = 0.58;
      const fletch = new THREE.Mesh(geos.arrowFletch, mats.whiteCollar);
      fletch.position.z = 0.36;
      qArrow.add(shaft, fletch);
      quiverGroup.add(qArrow);
    }
    torso.add(quiverGroup);

    // Left-hip curved saber scabbard (+X hip, T03)
    const scabbardGroup = new THREE.Group();
    scabbardGroup.position.set(0.175, 0.015, 0.02);
    scabbardGroup.rotation.set(0.58, -0.15, 0.24);
    const scabbardMesh = new THREE.Mesh(geos.scabbard, mats.leatherDark);
    scabbardGroup.add(scabbardMesh);

    // Iron chape & throat band on scabbard
    const throatBand = new THREE.Mesh(
      new THREE.CylinderGeometry(0.024, 0.024, 0.03, 10),
      mats.darkIron
    );
    throatBand.scale.set(0.68, 1, 1.45);
    scabbardGroup.add(throatBand);

    // Sheathed saber hilt (hidden when drawn in melee!)
    const sheathedHilt = new THREE.Group();
    const sGuard = new THREE.Mesh(geos.saberGuard, mats.darkIron);
    sGuard.position.y = 0.015;
    const sGrip = new THREE.Mesh(geos.saberGrip, mats.leatherWarm);
    sGrip.position.y = 0.165;
    sheathedHilt.add(sGuard, sGrip);
    scabbardGroup.add(sheathedHilt);
    torso.add(scabbardGroup);
    // Store reference on torso userData to wire into rig below
    torso.userData.sheathedHilt = sheathedHilt;
  }

  // Four-panel articulated tassets / lower robe skirt (no clipping when running!)
  const makeTasset = (rotY: number, isBack: boolean): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(0, 0.05, 0);
    pivot.rotation.y = rotY;
    // Under-robe cloth hem
    const underGeo = geos.robeSkirtPanel;
    const underMat = isJinArcher ? mats.jinUnderCloth : mats.mingClothVariants[vIdx];
    const under = new THREE.Mesh(underGeo, underMat);
    under.scale.set(0.96, isMingMatchlock ? 0.82 : 1.0, 0.84);
    pivot.add(under);

    // Outer brigandine/quilted armor tasset overlay (for spearman & jin archer)
    if (!isMingMatchlock) {
      const armor = new THREE.Mesh(geos.tassetPanel, tassetMat);
      armor.scale.set(1.02, isBack ? 1.04 : 0.96, 0.89);
      pivot.add(armor);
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

  // Head & Neck assembly
  const head = new THREE.Group();
  head.position.set(0, 0.51, 0.005);
  torso.add(head);

  const neckMesh = new THREE.Mesh(geos.neck, skinMat);
  neckMesh.position.y = -0.025;
  head.add(neckMesh);

  const headMesh = new THREE.Mesh(geos.head, skinMat);
  headMesh.position.y = 0.115;
  head.add(headMesh);

  // Subtle sculpted brows & dark eye shading for close-up readability
  const browL = new THREE.Mesh(geos.browBar, mats.darkHair);
  browL.position.set(0.031, 0.145, 0.095);
  browL.rotation.z = -0.08;
  const browR = new THREE.Mesh(geos.browBar, mats.darkHair);
  browR.position.set(-0.031, 0.145, 0.095);
  browR.rotation.z = 0.08;
  head.add(browL, browR);

  // Unit-specific sculpted helmet (faithful to T01, T02, T03)
  if (isMingSpear) {
    const helmet = new THREE.Mesh(geos.mingSpearHelmet, mats.darkIron);
    helmet.position.set(0, 0.128, -0.002);
    head.add(helmet);

    const neckFlap = new THREE.Mesh(geos.mingNeckFlap, mats.mingClothVariants[vIdx]);
    neckFlap.position.set(0, 0.135, -0.004);
    head.add(neckFlap);
  } else if (isMingMatchlock) {
    const hat = new THREE.Mesh(geos.mingHatHelmet, mats.darkIron);
    hat.position.set(0, 0.135, -0.002);
    head.add(hat);

    const plume = new THREE.Mesh(geos.mingHatPlume, mats.crimsonSash);
    plume.position.set(0, 0.135, -0.002);
    head.add(plume);
  } else {
    // Later Jin iron helmet + brow visor + full fur-edged ear/neck flaps (ZERO Qing braid!)
    const helmet = new THREE.Mesh(geos.jinHelmet, mats.darkIron);
    helmet.position.set(0, 0.128, -0.002);
    head.add(helmet);

    const visor = new THREE.Mesh(geos.jinVisor, mats.darkIron);
    visor.position.set(0, 0.15, 0.105);
    head.add(visor);

    const flap = new THREE.Mesh(geos.jinFurFlap, mats.jinArmorVariants[vIdx]);
    flap.position.set(0, 0.135, -0.004);
    head.add(flap);

    const furEdge = new THREE.Mesh(geos.jinFurTrim, mats.furTrim);
    furEdge.position.set(0, 0.035, -0.008);
    head.add(furEdge);

    const plume = new THREE.Mesh(geos.jinPlume, mats.darkHair);
    plume.position.set(0, 0.13, -0.002);
    head.add(plume);
  }

  // Arms (+X = soldier's LEFT, -X = soldier's RIGHT)
  const buildArm = (side: 1 | -1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.215, 0.435, 0.0);
    torso.add(shoulder);

    const upperArm = new THREE.Group();
    shoulder.add(upperArm);

    const uMesh = new THREE.Mesh(geos.upperArm, sleeveMat);
    upperArm.add(uMesh);

    // Layered shoulder pauldrons for armored units (spearman & Later Jin)
    if (!isMingMatchlock) {
      const pauldron = new THREE.Mesh(
        geos.pauldron,
        isMingSpear ? mats.mingArmorVariants[vIdx] : mats.jinArmorVariants[vIdx]
      );
      pauldron.position.set(side * 0.015, -0.025, 0);
      pauldron.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      pauldron.rotation.z = side * -0.14;
      upperArm.add(pauldron);
    } else if (side === 1) {
      // Iconic multi-coil hemp slow-match cord wrapped around left upper arm (T02!)
      const coil = new THREE.Mesh(geos.matchCoil, mats.hempRope);
      coil.position.set(0, -0.115, 0);
      upperArm.add(coil);
    }

    const forearm = new THREE.Group();
    forearm.position.set(0, -0.275, 0);
    upperArm.add(forearm);

    const fMesh = new THREE.Mesh(
      geos.forearm,
      isJinArcher ? mats.jinArmorVariants[vIdx] : sleeveMat
    );
    forearm.add(fMesh);

    const handMesh = new THREE.Mesh(geos.hand, skinMat);
    handMesh.position.set(0, -0.255, 0.006);
    handMesh.rotation.y = side * 0.35;
    forearm.add(handMesh);

    return { shoulder, upperArm, forearm };
  };

  const leftArm = buildArm(1);
  const rightArm = buildArm(-1);

  // Legs (hip at y=0 in pelvis space -> 0.90m world; knee at -0.41 -> 0.49m; ankle at -0.40 -> 0.09m; sole at 0.00m)
  const buildLeg = (side: 1 | -1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.098, -0.01, 0);
    pelvis.add(hip);

    const thigh = new THREE.Group();
    hip.add(thigh);
    const thighMesh = new THREE.Mesh(geos.thigh, trouserMat);
    thigh.add(thighMesh);

    const shin = new THREE.Group();
    shin.position.set(0, -0.405, 0);
    thigh.add(shin);

    const shinMesh = new THREE.Mesh(isJinArcher ? geos.shinBoot : geos.shinPuttee, shinMat);
    shin.add(shinMesh);

    const footMesh = new THREE.Mesh(geos.bootFoot, mats.leatherDark);
    footMesh.position.set(0, -0.485, -0.01);
    shin.add(footMesh);

    return { hip, thigh, shin };
  };

  const leftLeg = buildLeg(1);
  const rightLeg = buildLeg(-1);

  // Unit-specific Primary & Secondary Weapons
  const weapon = new THREE.Group();
  let meleeSaber: THREE.Group | undefined;
  let bowStringGeo: THREE.BufferGeometry | undefined;
  let drawnArrow: THREE.Object3D | undefined;
  let emberSprite: THREE.Sprite | undefined;

  if (isMingSpear) {
    // 2.8m Ming Long Spear attached to right hand (NO SHIELD!)
    weapon.position.set(0, -0.295, 0.02);
    const shaft = new THREE.Mesh(geos.spearShaft, mats.woodShaft);
    const socket = new THREE.Mesh(geos.spearSocket, mats.darkIron);
    const blade = new THREE.Mesh(geos.spearBlade, mats.brightSteel);
    blade.position.y = 1.545;
    const tassel = new THREE.Mesh(geos.spearTassel, mats.crimsonSash);
    weapon.add(shaft, socket, blade, tassel);
    rightArm.forearm.add(weapon);
  } else if (isMingMatchlock) {
    // Ming Matchlock Musket (鸟铳) attached to right forearm wrist
    weapon.position.set(0.02, -0.29, 0.04);
    const stock = new THREE.Mesh(geos.matchlockStock, mats.walnutStock);
    const barrel = new THREE.Mesh(geos.matchlockBarrel, mats.darkIron);
    const ramrod = new THREE.Mesh(geos.matchlockRamrod, mats.darkIron);
    const lockplate = new THREE.Mesh(geos.matchlockLockplate, mats.darkIron);
    const serpentine = new THREE.Mesh(geos.matchlockSerpentine, mats.antiqueBrass);
    const cord = new THREE.Mesh(geos.matchlockCord, mats.hempRope);

    // 3 subtle brass barrel bands
    for (const bz of [0.16, 0.44, 0.72]) {
      const band = new THREE.Mesh(
        new THREE.CylinderGeometry(0.016, 0.016, 0.014, 10),
        mats.antiqueBrass
      );
      band.rotation.x = Math.PI / 2;
      band.position.set(0, 0.017, bz);
      weapon.add(band);
    }

    // Glowing warm-orange ember tip on slow-match cord
    const emberCore = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 8, 8), mats.emberCore);
    emberCore.position.set(-0.022, 0.045, 0.07);
    emberSprite = new THREE.Sprite(mats.emberGlow);
    emberSprite.position.set(-0.022, 0.045, 0.072);
    emberSprite.scale.setScalar(0.085);

    weapon.add(stock, barrel, ramrod, lockplate, serpentine, cord, emberCore, emberSprite);
    rightArm.forearm.add(weapon);
  } else {
    // Later Jin Recurve Composite Bow in LEFT hand (+X), with dynamic bowstring & nocked arrow
    weapon.position.set(0, -0.295, 0.035);
    const bowLimbs = new THREE.Mesh(geos.recurveBow, mats.walnutStock);
    // Leather grip wrap
    const gripWrap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.016, 0.14, 10),
      mats.leatherDark
    );
    gripWrap.position.set(0, 0, 0.062);

    // Dynamic 3-vertex taut bowstring (upper tip -> nock -> lower tip)
    bowStringGeo = new THREE.BufferGeometry();
    const stringVerts = new Float32Array([
      0, 0.655, -0.125,
      0, 0.0, -0.125,
      0, -0.655, -0.125,
    ]);
    bowStringGeo.setAttribute('position', new THREE.BufferAttribute(stringVerts, 3));
    const bowString = new THREE.Line(bowStringGeo, mats.bowString);

    // Nocked arrow (visible during aim/fire/reload)
    const arrowGroup = new THREE.Group();
    const aShaft = new THREE.Mesh(geos.arrowShaft, mats.woodShaft);
    const aTip = new THREE.Mesh(geos.arrowTip, mats.brightSteel);
    const aFletch = new THREE.Mesh(geos.arrowFletch, mats.whiteCollar);
    arrowGroup.add(aShaft, aTip, aFletch);
    arrowGroup.position.set(-0.015, 0.02, -0.13);
    arrowGroup.visible = false;
    drawnArrow = arrowGroup;

    weapon.add(bowLimbs, gripWrap, bowString, arrowGroup);
    leftArm.forearm.add(weapon);

    // Drawn Curved Saber in RIGHT hand (automatically revealed in melee state!)
    meleeSaber = new THREE.Group();
    meleeSaber.position.set(0, -0.295, 0.025);
    meleeSaber.rotation.x = Math.PI * 0.45;
    const sBlade = new THREE.Mesh(geos.saberBlade, mats.brightSteel);
    const sGuard = new THREE.Mesh(geos.saberGuard, mats.darkIron);
    const sGrip = new THREE.Mesh(geos.saberGrip, mats.leatherWarm);
    meleeSaber.add(sBlade, sGuard, sGrip);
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
    meleeSaber,
    sheathedSaberHilt: torso.userData.sheathedHilt as THREE.Object3D | undefined,
    bowStringGeo,
    drawnArrow,
    emberSprite,
    tassets,
    state: {
      lastAnim: 'idle',
      deathProgress: 0,
      fallForward: seed % 2 === 0,
      fallRoll: ((seed % 7) - 3) * 0.11,
      phaseOffset: ((seed * 137) % 628) / 100,
      emberFlicker: seed * 1.7,
      usingSaber: false,
    },
  };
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
  dt: number
): void {
  euler.x = damp(euler.x, tx, lambda, dt);
  euler.y = damp(euler.y, ty, lambda, dt);
  euler.z = damp(euler.z, tz, lambda, dt);
}

/** 驱动雕塑士兵流畅层次骨骼动画并精准贴合山坡地表 */
export function updateSoldierRig(rig: SoldierRig, snap: SoldierSnapshot, dt: number): void {
  const safeDt = Math.max(0.001, Math.min(dt, 0.1));
  rig.root.position.set(snap.x, snap.y, snap.z);

  const st = rig.state;
  const anim = snap.alive ? snap.anim : 'dead';
  const t = snap.animTime + st.phaseOffset;

  // Flicker matchlock slow-match ember gently
  if (rig.emberSprite) {
    st.emberFlicker += safeDt * 14;
    const pulse = 0.78 + Math.sin(st.emberFlicker) * 0.16 + Math.sin(st.emberFlicker * 2.3) * 0.08;
    const scale = anim === 'fire' ? 0.16 : 0.08 * pulse;
    rig.emberSprite.scale.setScalar(scale);
    rig.emberSprite.visible = snap.alive;
  }

  // Handle death collapse smoothly flush with hillside normal
  if (!snap.alive || anim === 'dead') {
    st.deathProgress = Math.min(1, st.deathProgress + safeDt * 1.75);
    const ease = 1 - (1 - st.deathProgress) ** 3;
    const normal = sampleTerrainNormal(snap.x, snap.z);
    const slopePitch = Math.atan2(
      normal.x * Math.sin(snap.facing) + normal.z * Math.cos(snap.facing),
      normal.y
    );

    rig.root.rotation.y = snap.facing;
    rig.pelvis.position.y = THREE.MathUtils.lerp(0.9, 0.16, ease);
    rig.pelvis.rotation.x = THREE.MathUtils.lerp(
      0,
      (st.fallForward ? Math.PI * 0.48 : -Math.PI * 0.48) - slopePitch * 0.65,
      ease
    );
    rig.pelvis.rotation.z = THREE.MathUtils.lerp(0, st.fallRoll, ease);
    dampEuler(rig.torso.rotation, 0.08, 0, st.fallRoll * 0.4, 8, safeDt);
    dampEuler(rig.head.rotation, st.fallForward ? -0.3 : 0.25, st.fallRoll, 0, 8, safeDt);
    dampEuler(rig.leftUpperArm.rotation, -0.4, 0, 0.65, 8, safeDt);
    dampEuler(rig.leftForearm.rotation, -0.45, 0, 0, 8, safeDt);
    dampEuler(rig.rightUpperArm.rotation, -0.35, 0, -0.75, 8, safeDt);
    dampEuler(rig.rightForearm.rotation, -0.5, 0, 0, 8, safeDt);
    dampEuler(rig.leftThigh.rotation, 0.18, 0, 0.12, 8, safeDt);
    dampEuler(rig.leftShin.rotation, 0.28, 0, 0, 8, safeDt);
    dampEuler(rig.rightThigh.rotation, -0.1, 0, -0.14, 8, safeDt);
    dampEuler(rig.rightShin.rotation, 0.22, 0, 0, 8, safeDt);
    if (rig.drawnArrow) rig.drawnArrow.visible = false;
    return;
  }

  st.deathProgress = 0;

  // Smooth facing update
  let diff = snap.facing - rig.root.rotation.y;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  rig.root.rotation.y += diff * (1 - Math.exp(-12 * safeDt));

  // Later Jin automatic bow <-> curved saber switch on melee!
  const wantSaber = rig.unitType === 'laterjin_archer' && anim === 'melee';
  if (rig.meleeSaber) {
    rig.meleeSaber.visible = wantSaber;
    if (rig.sheathedSaberHilt) {
      rig.sheathedSaberHilt.visible = !wantSaber;
    }
    st.usingSaber = wantSaber;
  }

  // Default neutral target poses
  let pelvisY = 0.9;
  let pelvisRotX = 0;
  let pelvisRotY = 0;
  let pelvisRotZ = 0;
  let torsoX = 0.03;
  let torsoY = 0;
  let torsoZ = 0;
  let headX = 0;
  let headY = 0;

  let lThighX = 0;
  let lShinX = 0.04;
  let rThighX = 0;
  let rShinX = 0.04;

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

  const isSpear = rig.unitType === 'ming_spearman';
  const isMatchlock = rig.unitType === 'ming_matchlock';
  const isArcher = rig.unitType === 'laterjin_archer';

  // Unit idle/weapon rest defaults
  if (isSpear) {
    rArmX = -0.58;
    rArmZ = -0.14;
    rForeX = -0.62;
    weapX = 1.18;
    weapZ = -0.06;
  } else if (isMatchlock) {
    // Port-arms diagonal carry
    rArmX = -0.45;
    rArmY = 0.25;
    rForeX = -0.82;
    lArmX = -0.58;
    lArmY = -0.42;
    lForeX = -0.68;
    weapX = 0.36;
    weapY = 0.72;
    weapZ = -0.24;
  } else if (isArcher) {
    // Bow carried ready in left hand
    lArmX = -0.42;
    lArmZ = 0.18;
    lForeX = -0.48;
    rArmX = -0.18;
    rForeX = -0.42;
    weapX = 0.55;
    weapZ = 0.22;
  }

  // State-specific layered animation choreography
  if (anim === 'idle') {
    const breath = Math.sin(t * 2.1);
    pelvisY = 0.9 + breath * 0.008;
    torsoX = 0.03 + breath * 0.015;
    headY = Math.sin(t * 0.75) * 0.08;
  } else if (anim === 'march' || anim === 'rout') {
    const isRout = anim === 'rout';
    const freq = isRout ? 11.5 : 6.6;
    const stride = isRout ? 0.66 : 0.44;
    const cycle = t * freq;
    const s = Math.sin(cycle);
    const c = Math.cos(cycle);

    pelvisY = 0.89 + Math.abs(c) * (isRout ? 0.055 : 0.028) - (isRout ? 0.05 : 0);
    pelvisRotY = s * (isRout ? 0.16 : 0.09);
    torsoX = (isRout ? 0.28 : 0.1) + Math.abs(s) * 0.04;
    torsoY = -s * (isRout ? 0.18 : 0.1);

    lThighX = s * stride;
    rThighX = -s * stride;
    lShinX = Math.max(0.05, -c * (isRout ? 0.95 : 0.55) + 0.18);
    rShinX = Math.max(0.05, c * (isRout ? 0.95 : 0.55) + 0.18);

    if (isRout) {
      // Panicked flailing sprint
      headY = Math.sin(t * 4.8) * 0.38;
      lArmX = -s * 0.78 - 0.32;
      lArmZ = 0.34;
      lForeX = -0.95;
      rArmX = s * 0.72 - 0.32;
      rArmZ = -0.34;
      rForeX = -0.88;
      if (isSpear) {
        weapX = 0.75 + s * 0.22;
      }
    } else if (isSpear) {
      // Disciplined sloped-spear march
      lArmX = -s * 0.42;
      lForeX = -0.35 - Math.max(0, s) * 0.25;
      rArmX = -0.68 + s * 0.12;
      rForeX = -0.78;
      weapX = 1.05;
    } else if (isMatchlock) {
      // Two-handed carry across chest while marching
      rArmX = -0.52 + s * 0.08;
      lArmX = -0.62 - s * 0.08;
      lArmY = -0.44;
      lForeX = -0.72;
      rForeX = -0.84;
      weapX = 0.28;
      weapY = 0.68;
      weapZ = -0.2;
    } else {
      // Later Jin purposeful skirmish advance
      lArmX = -0.45 - s * 0.22;
      lForeX = -0.45;
      rArmX = s * 0.45;
      rForeX = -0.42;
      weapX = 0.48;
      weapZ = 0.28;
    }
  } else if (anim === 'brace') {
    // Low planted defensive formation stance — spears leveled forward to repel charge!
    const sway = Math.sin(t * 2.6) * 0.02;
    pelvisY = 0.82;
    pelvisRotY = -0.26;
    torsoX = 0.22 + sway;
    torsoY = 0.24;
    headX = -0.14;
    headY = -0.02;

    lThighX = -0.42;
    lShinX = 0.44;
    rThighX = 0.34;
    rShinX = 0.26;

    if (isSpear) {
      // Two-handed leveled long spear thrusting forward (+Z) at ~12° upward tilt
      rArmX = -0.72;
      rArmY = 0.16;
      rArmZ = -0.08;
      rForeX = -0.52;
      lArmX = -1.06;
      lArmY = -0.52;
      lArmZ = 0.08;
      lForeX = -0.38;
      weapX = 2.42; // Points spearhead cleanly forward (+Z) with slight upward guard!
      weapY = 0.06;
      weapZ = 0.05;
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
    const cycle = t * 5.8;
    const strike = Math.sin(cycle);
    const lunge = Math.max(0, strike);

    pelvisY = 0.83 - lunge * 0.04;
    pelvisRotY = -0.22 + strike * 0.24;
    torsoX = 0.22 + lunge * 0.16;
    torsoY = 0.22 - strike * 0.34;
    headX = -0.12;

    lThighX = -0.42 - lunge * 0.18;
    lShinX = 0.45;
    rThighX = 0.36 + lunge * 0.12;
    rShinX = 0.22;

    if (isSpear) {
      // Crisp repeated two-handed forward spear thrust!
      rArmX = -0.58 - lunge * 0.62;
      rArmY = 0.14;
      rForeX = -0.72 + lunge * 0.42;
      lArmX = -0.96 - lunge * 0.22;
      lArmY = -0.48;
      lForeX = -0.52 + lunge * 0.24;
      weapX = 2.38 + lunge * 0.14;
      weapY = 0.06;
    } else if (isArcher) {
      // Drawn curved saber slashing arc in right hand, bow held defensively in left!
      const slashWave = Math.sin(cycle);
      const overhead = Math.cos(cycle);
      rArmX = -1.45 + slashWave * 0.95;
      rArmY = -0.35 + slashWave * 0.55;
      rArmZ = -0.48 + overhead * 0.38;
      rForeX = -0.45 - Math.max(0, -slashWave) * 0.55;

      lArmX = -0.45;
      lArmZ = 0.42;
      lForeX = -0.68;
      weapX = 0.25;
      weapZ = 0.72;
    } else {
      // Matchlockman defensive butt-strike / short melee shove
      rArmX = -0.78 - lunge * 0.45;
      rForeX = -0.65 + lunge * 0.3;
      lArmX = -0.95 - lunge * 0.28;
      lArmY = -0.42;
      lForeX = -0.48;
      weapX = 0.25 + lunge * 0.22;
      weapY = 0.45 - lunge * 0.22;
    }
  } else if (anim === 'aim' || anim === 'fire') {
    const isFire = anim === 'fire';
    const recoil = isFire ? Math.exp(-((snap.animTime % 0.65) * 9.5)) : 0;

    if (isMatchlock) {
      // Authentic Ming matchlock cheek-aiming stance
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

      // Right hand tucked to cheek/trigger, left hand supporting slender forend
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
    } else if (isArcher) {
      // Sideways Manchu/Jurchen recurve archery draw!
      pelvisY = 0.87;
      pelvisRotY = -1.25; // Left shoulder aimed directly toward +Z target!
      torsoX = 0.04;
      torsoY = -0.05;
      headY = 1.18; // Head turned sharply left looking down arrow shaft toward +Z

      lThighX = -0.16;
      rThighX = 0.18;
      lShinX = 0.16;
      rShinX = 0.16;

      // Left arm extended straight toward +Z holding recurve bow vertically
      lArmX = -0.08;
      lArmY = 0.0;
      lArmZ = 1.52;
      lForeX = -0.04;
      weapX = 1.55;
      weapY = 1.55;
      weapZ = 0.0;

      if (isFire) {
        // Crisp release follow-through
        rArmX = -0.18;
        rArmZ = -1.42;
        rForeX = -1.12;
        bowPull = Math.max(0, 0.08 * recoil);
        showArrow = recoil > 0.65;
      } else {
        // Full draw to jaw/ear!
        const holdBreath = Math.sin(t * 3.0) * 0.015;
        rArmX = -0.14;
        rArmZ = -1.34;
        rForeX = -1.68;
        bowPull = 0.34 + holdBreath;
        showArrow = true;
      }
    } else {
      // Spearman guard
      torsoX = 0.12;
      rArmX = -0.74;
      rForeX = -0.58;
      weapX = 2.25;
    }
  } else if (anim === 'reload') {
    const pump = Math.sin(t * 5.2);
    if (isMatchlock) {
      // Standing/slightly crouched Ming ramrod loading & pan priming
      pelvisY = 0.87;
      torsoX = 0.16;
      torsoY = -0.12;
      headX = 0.24;

      lThighX = -0.15;
      rThighX = 0.15;
      lShinX = 0.18;
      rShinX = 0.14;

      // Left hand holds barrel upright diagonally across body, right hand pumps ramrod
      lArmX = -0.78;
      lArmY = -0.32;
      lForeX = -0.66;

      rArmX = -1.08 + pump * 0.28;
      rArmY = 0.36;
      rForeX = -0.85 - pump * 0.34;

      weapX = -0.42;
      weapY = 0.32;
      weapZ = 0.28;
    } else if (isArcher) {
      // Right hand reaches back to right-hip quiver to draw & nock a fresh arrow
      pelvisY = 0.89;
      pelvisRotY = -0.35;
      torsoX = 0.08;
      headY = 0.32;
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

  // Smoothly damp all bone joints
  const speed = anim === 'fire' || anim === 'melee' ? 18 : 11;
  rig.pelvis.position.y = damp(rig.pelvis.position.y, pelvisY, speed, safeDt);
  dampEuler(rig.pelvis.rotation, pelvisRotX, pelvisRotY, pelvisRotZ, speed, safeDt);
  dampEuler(rig.torso.rotation, torsoX, torsoY, torsoZ, speed, safeDt);
  dampEuler(rig.head.rotation, headX, headY, 0, speed, safeDt);

  dampEuler(rig.leftThigh.rotation, lThighX, 0, 0.03, speed, safeDt);
  dampEuler(rig.leftShin.rotation, lShinX, 0, 0, speed, safeDt);
  dampEuler(rig.rightThigh.rotation, rThighX, 0, -0.03, speed, safeDt);
  dampEuler(rig.rightShin.rotation, rShinX, 0, 0, speed, safeDt);

  dampEuler(rig.leftUpperArm.rotation, lArmX, lArmY, lArmZ, speed, safeDt);
  dampEuler(rig.leftForearm.rotation, lForeX, 0, 0, speed, safeDt);
  dampEuler(rig.rightUpperArm.rotation, rArmX, rArmY, rArmZ, speed, safeDt);
  dampEuler(rig.rightForearm.rotation, rForeX, 0, 0, speed, safeDt);

  dampEuler(rig.weapon.rotation, weapX, weapY, weapZ, speed, safeDt);

  // Subtle tasset skirt follow-through with thighs so armor plates never clip legs
  rig.tassets.frontLeft.rotation.x = damp(
    rig.tassets.frontLeft.rotation.x,
    Math.min(0, lThighX * 0.65) - 0.04,
    12,
    safeDt
  );
  rig.tassets.frontRight.rotation.x = damp(
    rig.tassets.frontRight.rotation.x,
    Math.min(0, rThighX * 0.65) - 0.04,
    12,
    safeDt
  );
  rig.tassets.backLeft.rotation.x = damp(
    rig.tassets.backLeft.rotation.x,
    Math.max(0, lThighX * 0.55) + 0.05,
    12,
    safeDt
  );
  rig.tassets.backRight.rotation.x = damp(
    rig.tassets.backRight.rotation.x,
    Math.max(0, rThighX * 0.55) + 0.05,
    12,
    safeDt
  );

  // Update dynamic recurve bowstring & nocked arrow pull
  if (rig.bowStringGeo) {
    const posAttr = rig.bowStringGeo.attributes.position as THREE.BufferAttribute;
    const pullZ = -0.125 - bowPull;
    posAttr.setXYZ(1, 0, 0, pullZ);
    posAttr.needsUpdate = true;
  }
  if (rig.drawnArrow) {
    rig.drawnArrow.visible = showArrow && !st.usingSaber;
    rig.drawnArrow.position.z = -0.13 - bowPull;
  }

  st.lastAnim = anim;
}
