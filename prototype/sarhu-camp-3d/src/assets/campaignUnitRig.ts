import * as THREE from 'three';
import { isCavalryUnit, type UnitType } from '../shared/contracts';
import type { SoldierRig } from './unitModels';

// Rings run from bottom to top. Elliptical cross sections and displaced centres
// give the boots, helmets, horse and recurved limbs their silhouette at tactical zoom.
type Ring = [y: number, radiusX: number, radiusZ: number, centerZ?: number];
const shapes = new Map<string, THREE.BufferGeometry>();
function loft(sides: number, ...rings: Ring[]): THREE.BufferGeometry {
  const key = `${sides}:${rings.join('|')}`;
  const cached = shapes.get(key);
  if (cached) return cached;
  const xyz: number[] = [], indices: number[] = [];
  for (const [y, rx, rz, z = 0] of rings) {
    for (let i = 0; i < sides; i++) {
      const theta = 2 * Math.PI * i / sides;
      xyz.push(rx * Math.cos(theta), y, z + rz * Math.sin(theta));
    }
  }
  for (let j = 1; j < rings.length; j++) {
    for (let i = 0; i < sides; i++) {
      const a = (j - 1) * sides + i, b = (j - 1) * sides + (i + 1) % sides;
      indices.push(a, a + sides, b, b, a + sides, b + sides);
    }
  }
  const top = (rings.length - 1) * sides;
  for (let i = 1; i < sides - 1; i++) indices.push(0, i, i + 1, top, top + i + 1, top + i);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  shapes.set(key, geo);
  return geo;
}

const pigments = {
  iron: 0x444b50, steel: 0xa3a9a7, hide: 0x4e342b, skin: 0xb98162, red: 0x99392e,
  umber: 0x644d3e, wool: 0x393737, ochre: 0xb49058, wood: 0x78513b, horse: 0x997454,
  brass: 0xb08b52, blue: 0x354958,
} as const;
type Pigment = keyof typeof pigments;
const materials = new Map<Pigment, THREE.MeshStandardMaterial>();
// Values also feed the VAT roughness/metalness vertex attributes.
const finish: Record<Pigment, [number, number]> = {
  iron: [.57, .62], steel: [.32, .78], brass: [.43, .68],
  hide: [.67, 0], skin: [.8, 0], wood: [.76, 0], horse: [.72, 0],
  red: [.94, 0], blue: [.94, 0], umber: [.86, 0], wool: [.98, 0], ochre: [.88, 0],
};
function material(p: Pigment) {
  let mat = materials.get(p);
  if (!mat) {
    const [roughness, metalness] = finish[p];
    mat = new THREE.MeshStandardMaterial({ color: pigments[p], roughness, metalness });
    mat.userData.armyPbr = { roughness: mat.roughness, metalness: mat.metalness, teamMask: p === 'red' || p === 'blue' ? 1 : 0, horseMask: p === 'horse' ? 1 : 0 };
    materials.set(p, mat);
  }
  return mat;
}
function joint(parent: THREE.Object3D, name: string, x = 0, y = 0, z = 0) {
  const group = new THREE.Group();
  group.name = name;
  group.position.set(x, y, z);
  parent.add(group);
  return group;
}
function piece(parent: THREE.Object3D, name: string, geo: THREE.BufferGeometry, pigment: Pigment, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geo, material(pigment));
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
// A capped, tapered limb between its joint and the following joint.
function limb(length: number, upper: number, lower: number, sides = 4) {
  return loft(sides, [-length, lower, lower * .84], [0, upper, upper * .84]);
}
function mount(root: THREE.Group, cloth: Pigment): Required<Pick<SoldierRig, 'horsePelvis' | 'horseNeck' | 'horseTail' | 'horseLegs'>> {
  const horsePelvis = joint(root, 'horse', 0, 1.14);
  const barrel = piece(horsePelvis, 'bare-coat', loft(7, [-.79, .19, .24, -.035], [-.48, .33, .36], [.34, .31, .39, -.035], [.72, .19, .26]), 'horse');
  barrel.rotation.x = Math.PI / 2;
  const horseNeck = joint(horsePelvis, 'neck', 0, .12, .52);
  piece(horseNeck, 'neck-coat', loft(6, [-.09, .19, .24], [.37, .16, .21, .13], [.64, .115, .14, .25]), 'horse');
  piece(horseNeck, 'muzzle', loft(6, [.36, .081, .112, .52], [.54, .12, .21, .43], [.71, .116, .14, .27]), 'horse');
  piece(horseNeck, 'mane', loft(4, [.03, .045, .12, -.17], [.35, .057, .12, -.065], [.71, .043, .07, .14]), 'wool');
  for (const side of [-1, 1]) {
    piece(horseNeck, 'ear', loft(3, [0, .05, .052], [.15, .013, .017, -.03]), 'horse', side * .075, .68, .23);
  }
  const horseTail = joint(horsePelvis, 'tail', 0, .13, -.68);
  piece(horseTail, 'tail-hair', loft(4, [-.72, .048, .055, -.12], [-.39, .095, .082, -.14], [0, .06, .067]), 'wool');
  piece(horsePelvis, 'felt-pad', loft(6, [.10, .35, .39], [.295, .29, .35]), cloth);
  piece(horsePelvis, 'leather-saddle', loft(5, [.265, .265, .32], [.35, .23, .28]), 'hide');
  const horseLeg = (x: number, z: number) => {
    const upper = joint(horsePelvis, 'leg', x, -.11, z);
    const lower = joint(upper, 'fetlock', 0, -.51);
    piece(upper, 'haunch', limb(.51, .12, .065), 'horse');
    piece(lower, 'cannon', limb(.41, .065, .046, 4), 'horse');
    piece(lower, 'hoof', loft(4, [-.51, .073, .094, .025], [-.398, .049, .058]), 'wool');
    return [upper, lower] as const;
  };
  const [flU, flL] = horseLeg(.19, .48), [frU, frL] = horseLeg(-.19, .48);
  const [blU, blL] = horseLeg(.20, -.51), [brU, brL] = horseLeg(-.20, -.51);
  return { horsePelvis, horseNeck, horseTail, horseLegs: { flU, flL, frU, frL, blU, blL, brU, brL } };
}

function saber(parent: THREE.Group) {
  piece(parent, 'curved-blade', loft(4, [.06, .01, .027], [.49, .009, .034, .026], [.79, .005, .012, .086]), 'steel');
  piece(parent, 'guard', loft(5, [.036, .057, .053], [.063, .052, .05]), 'brass');
  piece(parent, 'hilt', limb(.105, .023, .021, 4), 'hide');
}
function archery(weapon: THREE.Group, right: THREE.Group, pelvis: THREE.Group, torso: THREE.Group, saddle?: THREE.Group) {
  const bow = loft(4, [-.61, .009, .009, -.08], [-.49, .015, .019, -.17], [-.21, .017, .029, .018],
    [0, .018, .024, .04], [.21, .017, .029, .018], [.49, .015, .019, -.17], [.61, .009, .009, -.08]);
  piece(weapon, 'recurve', bow, 'wood');
  const upperString = piece(weapon, 'upper-string', limb(.61, .003, .003, 3), 'ochre', 0, .61, -.08);
  const lowerString = piece(weapon, 'lower-string', limb(.61, .003, .003, 3), 'ochre', 0, 0, -.08);
  const meleeSaber = joint(right, 'drawn-saber', 0, -.27, .025);
  meleeSaber.rotation.x = Math.PI * .45;
  saber(meleeSaber);
  meleeSaber.visible = false;
  const scabbard = saddle
    ? joint(saddle, 'scabbard', -.305, .34, -.22)
    : joint(pelvis, 'scabbard', -.19, 0, -.09);
  scabbard.rotation.x = .58;
  if (saddle) scabbard.rotation.z = -.26;
  piece(scabbard, 'saber-sheath', limb(.48, .035, .024, 4), 'hide');
  const sheathedSaberHilt = piece(scabbard, 'sheathed-hilt', limb(.12, .022, .022, 4), 'ochre', 0, .12);
  const quiver = piece(torso, 'quiver', limb(.43, .067, .043, 4), 'hide', .18, .40, -.12);
  quiver.rotation.z = -.25;
  piece(quiver, 'fletching', loft(4, [0, .028, .021], [.13, .047, .029]), 'ochre');
  const stowedBowTips = saddle
    ? joint(saddle, 'cased-bow', .335, .235, -.27)
    : joint(pelvis, 'cased-bow', .195, -.09, -.11);
  stowedBowTips.rotation.x = 1.08;
  piece(stowedBowTips, 'bow-in-case', loft(4, [-.37, .019, .018, -.07], [0, .04, .055], [.34, .015, .022, -.09]), 'wood');
  stowedBowTips.visible = false;
  return { bowGroup: weapon, meleeSaber, sheathedSaberHilt, stowedBowTips, bowStringSegments: [upperString, lowerString] as const };
}

export function createCampaignRig(unitType: UnitType, variantSeed: number): SoldierRig {
  if (unitType === 'ming_wagon_artillery') throw new Error('Campaign soldier rig expects a foot soldier or rider');
  const root = new THREE.Group();
  root.name = `campaign_${unitType}`;
  const isCavalry = isCavalryUnit(unitType), ming = unitType.startsWith('ming_');
  const heavy = unitType === 'laterjin_heavy_melee', gunner = unitType === 'ming_matchlock';
  if (heavy) root.scale.setScalar(1.12);
  const cloth = ming ? 'red' : 'blue';
  const horse = isCavalry ? mount(root, cloth) : undefined;
  const pelvis = joint(horse?.horsePelvis ?? root, 'pelvis', 0, isCavalry ? .34 : .9, isCavalry ? -.02 : 0);
  if (isCavalry) pelvis.userData.upperBodyZone = 3;
  const torso = joint(pelvis, 'torso', 0, .04);
  torso.userData.upperBodyZone = isCavalry ? 2 : 1;
  piece(torso, 'coat', loft(7, [-.10, .18, .13], [.17, .17, .125], [.38, heavy ? .237 : .213, .148], [.47, .126, .10]), gunner || unitType === 'ming_spearman' ? cloth : 'iron');
  piece(torso, 'sash', loft(6, [.028, .184, .141], [.091, .181, .14]), cloth);
  if (!gunner) {
    for (const h of heavy ? [.19, .29, .37] : [.25]) {
      piece(torso, 'overlapping-lames', loft(8, [h, heavy ? .231 : .207, .153], [h + .053, heavy ? .221 : .20, .143]), heavy ? 'iron' : 'umber');
    }
  }
  const head = joint(torso, 'head', 0, .58, .007);
  piece(head, 'face', loft(7, [-.12, .072, .082, .02], [-.052, .107, .111, .012], [.079, .115, .107]), 'skin');
  const broadBrim = gunner || unitType === 'ming_archer';
  const brim = broadBrim ? .222 : .131;
  piece(head, 'helmet', loft(8, [.054, brim, brim], [.08, brim * .96, brim * .96], [.155, .09, .091], [.209, .029, .03]), 'iron');
  if (!ming) {
    piece(head, 'fur-band', loft(7, [.029, .137, .131], [.078, .135, .132]), 'umber');
    for (const s of [-1, 1]) piece(head, 'fur-ear-flap', limb(.131, .048, .04, 4), 'wool', s * .094, .033, -.038);
  } else if (!broadBrim) {
    piece(head, 'nape', loft(5, [-.11, .091, .049], [.067, .114, .074]), 'umber', 0, 0, -.066);
  }
  if (!isCavalry || ming) {
    // Padded collar frames the face; split shoulder cape and front fastening
    // break up the previously cylindrical torso silhouette.
    piece(torso, 'collar', loft(7, [.423,.158,.12], [.48,.115,.088]), cloth);
    const seam = piece(torso,'cross-lapel',limb(.28,.023,.021), 'ochre', .102,.42,.128);
    seam.rotation.z = -.44;
    piece(head, 'nose-bridge', loft(4,[-.038,.026,.025,.113],[.036,.024,.016,.10]), 'skin');
    if (ming && !broadBrim) {
      piece(head, 'helmet-tassel', loft(5,[.19,.022,.022],[.237,.036,.029,-.012],
        [.303,.01,.012,-.058]), 'red');
    }
    if (heavy) {
      for (const side of [-1,1]) {
        const mantle = piece(torso,'shoulder-guard',loft(6,[-.13,.094,.113],[.02,.078,.10]),
          'steel',side*.228,.399);
        mantle.rotation.z = side*.25;
      }
    }
  }
  const arm = (side: number) => {
    const shoulder = joint(torso, 'shoulder', side * (heavy ? .232 : .208), .416);
    const upper = joint(shoulder, 'upper-arm'), fore = joint(upper, 'forearm', 0, -.253);
    piece(upper, 'sleeve', limb(.256, .08, .061), cloth);
    if (!gunner) piece(upper, 'shoulder-lames', loft(5, [-.117, heavy ? .116 : .094, .083], [.022, .083, .076]), 'iron');
    piece(fore, 'cuff', limb(.21, .065, .042), ming ? 'umber' : 'hide');
    piece(fore, 'hand', limb(.083, .047, .036, 4), 'skin', 0, -.195, .01);
    return { shoulder, upper, fore };
  };
  const left = arm(1), right = arm(-1);
  const leg = (side: number) => {
    const hip = joint(pelvis, 'hip', side * (isCavalry ? .17 : .094), -.01);
    const thigh = joint(hip, 'thigh'), shin = joint(thigh, 'shin', 0, -.405);
    piece(thigh, 'trousers', limb(.409, .104, .065), 'umber');
    piece(shin, 'boot', loft(4, [-.477, .066, .112, .038], [-.385, .056, .062], [.004, .076, .075]), 'hide');
    return { hip, thigh, shin };
  };
  const ll = leg(1), rl = leg(-1);
  const skirt = (x: number, z: number) => {
    const flap = joint(pelvis, 'skirt-panel', x, 0, z);
    piece(flap, 'panel', loft(4, [-.274, .10, .041], [0, .084, .038]), gunner ? cloth : 'umber');
    return flap;
  };
  const tassets = { frontLeft: skirt(.089, .091), frontRight: skirt(-.089, .091), backLeft: skirt(.089, -.09), backRight: skirt(-.089, -.09) };
  const isBow = unitType === 'ming_archer' || unitType === 'laterjin_archer' || unitType === 'laterjin_cavalry';
  const weapon = joint(isBow ? left.fore : right.fore, 'held-weapon', 0, -.253, .025);
  let accessories: Partial<Pick<SoldierRig, 'bowGroup' | 'meleeSaber' | 'sheathedSaberHilt' | 'stowedBowTips' | 'shieldGroup'>> = {};
  if (isBow) {
    accessories = archery(weapon, right.fore, pelvis, torso, horse?.horsePelvis);
  } else if (unitType === 'ming_shield_guard') {
    saber(weapon);
    const shield = joint(left.fore, 'round-shield', .09, -.15, .06);
    shield.scale.setScalar(.85 / .62);
    shield.rotation.set(.16, 1.28, -.2);
    const disk = piece(shield, 'bound-rim', loft(12, [-.023, .31, .31], [.006, .31, .31], [.065, .12, .12]), 'wood');
    disk.rotation.x = Math.PI / 2;
    piece(disk, 'boss', loft(6, [.055, .08, .08], [.106, .032, .032]), 'iron');
    // Raised bindings follow the convex face in two sloping bands.
    for (const s of [-1, 1]) {
      const binding = piece(shield, 'woven-binding', limb(.38, .016, .014, 3), 'ochre', s * .145, .19, .043);
      binding.rotation.z = s * .15;
    }
    accessories.shieldGroup = shield;
  } else if (gunner) {
    const stock = piece(weapon, 'stock', loft(5, [-.42, .034, .062], [-.17, .032, .045], [.63, .019, .023]), 'wood');
    stock.rotation.x = Math.PI / 2;
    piece(stock, 'barrel', limb(.94, .019, .023, 6), 'iron', 0, .79, -.041);
    piece(stock, 'match-cord', loft(3, [-.08, .009, .009, .028], [0, .009, .009], [.063, .009, .009, .048]), 'ochre', .036, 0, -.043);
    const fork = joint(torso, 'folded-rest', -.15, .32, -.107);
    fork.rotation.z = -.23;
    piece(fork, 'rest-staff', limb(.56, .012, .014, 4), 'wood');
    for (const s of [-1, 1]) piece(fork, 'fork', limb(.09, .011, .013, 3), 'iron', s * .021, .075).rotation.z = -s * .3;
  } else {
    const tip = heavy ? 1.16 : isCavalry ? 1.55 : 3.24;
    piece(weapon, 'shaft', limb(tip + .52, .036, .028, 5), 'wood', 0, tip);
    piece(weapon, heavy ? 'pole-blade' : 'spearhead', loft(4, [0, .018, .018], [.085, heavy ? .068 : .042, .014], [heavy ? .35 : .25, .004, .005, heavy ? .044 : 0]), 'steel', 0, tip);
    if (!heavy) piece(weapon, 'red-tassel', loft(5, [-.19, .064, .043, -.042], [-.10, .047, .035, -.018], [0, .022, .022]), 'red', 0, tip);
  }
  return {
    root, unitType, variantSeed, isCavalry, pelvis, torso, head, weapon, ...accessories, ...horse, tassets,
    leftShoulder: left.shoulder, leftUpperArm: left.upper, leftForearm: left.fore, rightShoulder: right.shoulder, rightUpperArm: right.upper, rightForearm: right.fore,
    leftHip: ll.hip, leftThigh: ll.thigh, leftShin: ll.shin, rightHip: rl.hip, rightThigh: rl.thigh, rightShin: rl.shin,
    state: { lastAnim: 'idle', deathProgress: 0, fallForward: variantSeed % 2 === 0, fallRoll: ((variantSeed % 7) - 3) * .11, phaseOffset: 0, emberFlicker: 0, usingSaber: false }
  };
}
