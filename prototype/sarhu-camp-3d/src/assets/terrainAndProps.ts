import * as THREE from 'three';
import {
  WORLD,
  distToPath,
  isInCampZone,
  isInForestZone,
  isOnWithdrawalPath,
  sampleTerrainHeight,
  sampleTerrainNormal,
  sampleTerrainSlope,
} from '../shared/contracts';
import { getAssetTextures, type AssetTextureSet } from './textures';

export interface BattlefieldEnv {
  terrainMesh: THREE.Mesh;
  group: THREE.Group;
  update(timeSec: number): void;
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

/** 1. 构建 160×160 高分段辽东早春土石山坡地形网格（无积雪、无现代水库） */
function buildTerrainMesh(textures: AssetTextureSet): THREE.Mesh {
  const terrainSpan = WORLD.size + 18; // 158m covering full 140m playable area cleanly
  const segments = 160;
  const geo = new THREE.PlaneGeometry(terrainSpan, terrainSpan, segments, segments);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  // Art Bible palette (low-saturation early-spring Liaodong earth/stone/dry-grass)
  const colOchre = new THREE.Color('#987e5c'); // 赭土
  const colDryGrass = new THREE.Color('#ae9766'); // 枯草黄
  const colRockSlope = new THREE.Color('#6c665d'); // 碎石岩坡灰褐
  const colCampEarth = new THREE.Color('#80694f'); // 留营踩实黄褐土
  const colForestHumus = new THREE.Color('#5a503f'); // 林下枯叶腐殖土
  const colPathTrack = new THREE.Color('#baa580'); // 撤离坡道淡土石
  const colValleySilt = new THREE.Color('#646156'); // 远侧古河谷泥砂土
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = sampleTerrainHeight(x, z);
    pos.setY(i, h);

    const slope = sampleTerrainSlope(x, z);
    const inCamp = isInCampZone(x, z);
    const inForest = isInForestZone(x, z);
    const dPath = distToPath(x, z, WORLD.withdrawalWaypoints);
    const dCamp = Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z);

    // Organic macro color patchiness
    const patch =
      Math.sin(x * 0.09 + 1.2) * Math.cos(z * 0.08 - 0.7) * 0.5 +
      Math.sin((x + z) * 0.05) * 0.35 +
      0.5;

    tmp.copy(colOchre).lerp(colDryGrass, clamp01(patch * 0.75 + (h - 2.0) * 0.06));

    // Forest floor humus darkening
    if (inForest) {
      tmp.lerp(colForestHumus, 0.58);
    }

    // Trampled camp plateau earth
    if (inCamp) {
      const campBlend = clamp01(1 - dCamp / (WORLD.campRadius + 2));
      tmp.lerp(colCampEarth, 0.52 * campBlend + 0.16);
    }

    // Rocky gravel exposed on steeper hillsides
    const rockMask = clamp01((slope - 0.19) * 3.8);
    if (rockMask > 0) {
      tmp.lerp(colRockSlope, rockMask * 0.82);
    }

    // Ancient river valley drop in far SE (muted damp earth/stone, NO modern reservoir!)
    if (h < 0.2) {
      tmp.lerp(colValleySilt, clamp01((-h + 0.2) * 0.28));
    }

    // Subtle worn pale stone-earth track along withdrawal path
    const pathMask = Math.exp(-(dPath * dPath) / (2 * 3.8 * 3.8));
    const evacMask = Math.exp(
      -(((x - WORLD.evacZone.x) ** 2 + (z - WORLD.evacZone.z) ** 2) / (2 * 8.5 * 8.5))
    );
    const trackBlend = clamp01(Math.max(pathMask, evacMask * 0.75));
    if (trackBlend > 0.02) {
      tmp.lerp(colPathTrack, trackBlend * 0.52);
    }

    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const diffuse = textures.terrainDiffuse.clone();
  diffuse.needsUpdate = true;
  diffuse.repeat.set(18, 18);
  const bump = textures.terrainBump.clone();
  bump.needsUpdate = true;
  bump.repeat.set(18, 18);
  const rough = textures.terrainRoughness.clone();
  rough.needsUpdate = true;
  rough.repeat.set(18, 18);

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: diffuse,
    bumpMap: bump,
    bumpScale: 0.42,
    roughnessMap: rough,
    roughness: 0.94,
    metalness: 0.02,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'battlefield_terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

/** 2. 构建不规整绑扎原木营栅与缺口拒马（严禁建望楼！） */
function buildPalisadeAndBarricades(
  textures: AssetTextureSet,
  rng: () => number
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'camp_palisade';

  // Sharpened log geometry (LatheGeometry with tapered cut spike)
  const logPts = [
    new THREE.Vector2(0.14, -0.35),
    new THREE.Vector2(0.135, 0.0),
    new THREE.Vector2(0.125, 1.3),
    new THREE.Vector2(0.115, 1.95),
    new THREE.Vector2(0.06, 2.28),
    new THREE.Vector2(0.0, 2.45),
  ];
  const logGeo = new THREE.LatheGeometry(logPts, 9);
  const logMat = new THREE.MeshStandardMaterial({
    color: 0xc2b39f,
    map: textures.woodBark.map,
    bumpMap: textures.woodBark.bumpMap,
    bumpScale: 0.06,
    roughnessMap: textures.woodBark.roughnessMap,
    roughness: 0.92,
  });

  const railGeo = new THREE.CylinderGeometry(0.065, 0.072, 1.0, 8);
  railGeo.rotateZ(Math.PI / 2);

  const ropeMat = new THREE.MeshStandardMaterial({
    color: 0xa48c62,
    roughness: 0.96,
  });
  const ropeGeo = new THREE.TorusGeometry(0.145, 0.024, 6, 10);
  ropeGeo.rotateX(Math.PI / 2);

  // Collect all palisade log transforms first for efficient InstancedMesh
  const logMatrices: THREE.Matrix4[] = [];
  const logColors: THREE.Color[] = [];
  const ropeMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  const baseColor = new THREE.Color();

  for (const arc of WORLD.palisadeArcs) {
    const arcLen = Math.abs(arc.endAngle - arc.startAngle) * arc.radius;
    const count = Math.max(12, Math.floor(arcLen / 0.34));
    const railPoints: THREE.Vector3[] = [];

    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const angle = THREE.MathUtils.lerp(arc.startAngle, arc.endAngle, t);
      // Organic hand-dug irregularity (avoid overly symmetrical fortress ring)
      const radJitter = (rng() - 0.5) * 0.52 + Math.sin(angle * 7.0) * 0.28;
      const r = arc.radius + radJitter;
      const x = WORLD.campCenter.x + Math.cos(angle) * r;
      const z = WORLD.campCenter.z + Math.sin(angle) * r;
      const y = sampleTerrainHeight(x, z);

      const heightScale = 0.86 + rng() * 0.3;
      const thickScale = 0.84 + rng() * 0.36;

      dummy.position.set(x, y - 0.08, z);
      dummy.rotation.set(
        (rng() - 0.5) * 0.13,
        rng() * Math.PI * 2,
        (rng() - 0.5) * 0.13
      );
      dummy.scale.set(thickScale, heightScale, thickScale);
      dummy.updateMatrix();
      logMatrices.push(dummy.matrix.clone());

      // Slight weathered timber tone variation
      const shade = 0.78 + rng() * 0.32;
      baseColor.setRGB(shade, shade * 0.96, shade * 0.9);
      logColors.push(baseColor.clone());

      if (i % 4 === 0 || i === count) {
        railPoints.push(new THREE.Vector3(x, y + 1.18, z));
        // Lash bindings at posts
        for (const hOff of [0.72, 1.48]) {
          dummy.position.set(x, y + hOff, z);
          dummy.rotation.set((rng() - 0.5) * 0.15, rng() * Math.PI, (rng() - 0.5) * 0.15);
          dummy.scale.setScalar(thickScale * 1.04);
          dummy.updateMatrix();
          ropeMatrices.push(dummy.matrix.clone());
        }
      }
    }

    // Horizontal cross-rails connecting palisade logs
    for (let j = 0; j < railPoints.length - 1; j++) {
      const p1 = railPoints[j];
      const p2 = railPoints[j + 1];
      const dist = p1.distanceTo(p2);
      if (dist < 0.2) continue;

      for (const yOff of [-0.46, 0.26]) {
        const rail = new THREE.Mesh(railGeo, logMat);
        rail.position.set((p1.x + p2.x) * 0.5, (p1.y + p2.y) * 0.5 + yOff, (p1.z + p2.z) * 0.5);
        rail.scale.set(dist + 0.16, 1, 1);
        const dir = new THREE.Vector3().subVectors(p2, p1);
        rail.rotation.y = -Math.atan2(dir.z, dir.x);
        rail.rotation.z = Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
        rail.castShadow = true;
        rail.receiveShadow = true;
        group.add(rail);
      }
    }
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

  const ropeInst = new THREE.InstancedMesh(ropeGeo, ropeMat, ropeMatrices.length);
  for (let i = 0; i < ropeMatrices.length; i++) {
    ropeInst.setMatrixAt(i, ropeMatrices[i]);
  }
  ropeInst.instanceMatrix.needsUpdate = true;
  group.add(ropeInst);

  // Lashed timber cheval-de-frise barricades flanking palisade gaps (leaving centers passable!)
  const barricadeAngles = [-1.24, -1.0, 0.34, 0.57, 1.82];
  for (const ang of barricadeAngles) {
    const r = 21.4 + (rng() - 0.5) * 0.9;
    const bx = WORLD.campCenter.x + Math.cos(ang) * r;
    const bz = WORLD.campCenter.z + Math.sin(ang) * r;
    const by = sampleTerrainHeight(bx, bz);

    const bGroup = new THREE.Group();
    bGroup.position.set(bx, by, bz);
    bGroup.rotation.y = -ang + Math.PI * 0.5 + (rng() - 0.5) * 0.25;

    // Horizontal main beam
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.085, 0.095, 2.35, 8),
      logMat
    );
    beam.rotation.z = Math.PI / 2;
    beam.position.y = 0.62;
    beam.castShadow = true;
    beam.receiveShadow = true;
    bGroup.add(beam);

    // Crossed sharpened stakes lashed along beam
    const stakeGeo = new THREE.CylinderGeometry(0.02, 0.055, 1.65, 7);
    for (const sx of [-0.75, 0.0, 0.75]) {
      for (const tilt of [-0.62, 0.62]) {
        const stake = new THREE.Mesh(stakeGeo, logMat);
        stake.position.set(sx, 0.68, 0);
        stake.rotation.x = tilt;
        stake.rotation.z = (rng() - 0.5) * 0.14;
        stake.castShadow = true;
        stake.receiveShadow = true;
        bGroup.add(stake);
      }
      const knot = new THREE.Mesh(ropeGeo, ropeMat);
      knot.position.set(sx, 0.62, 0);
      knot.scale.setScalar(0.85);
      bGroup.add(knot);
    }

    group.add(bGroup);
  }

  return group;
}

/** 3. 构建营内 5 座粗帆布脊顶帐幕 + 木桶/麻袋/木箱粮草堆 */
function buildCampTentsAndSupplies(
  textures: AssetTextureSet,
  rng: () => number
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'camp_tents_and_supplies';

  const canvasMat = new THREE.MeshStandardMaterial({
    color: 0xd9d1c0,
    map: textures.canvasTent.map,
    bumpMap: textures.canvasTent.bumpMap,
    bumpScale: 0.03,
    roughnessMap: textures.canvasTent.roughnessMap,
    roughness: 0.94,
    side: THREE.DoubleSide,
  });

  const poleMat = new THREE.MeshStandardMaterial({
    color: 0x7e6447,
    map: textures.woodBark.map,
    roughness: 0.9,
  });

  const crateMat = new THREE.MeshStandardMaterial({
    color: 0x8f7150,
    map: textures.woodPolished.map,
    bumpMap: textures.woodPolished.bumpMap,
    bumpScale: 0.02,
    roughness: 0.85,
  });

  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x484a4d,
    roughness: 0.62,
    metalness: 0.72,
  });

  const sackMat = new THREE.MeshStandardMaterial({
    color: 0xb19e79,
    map: textures.canvasTent.map,
    roughness: 0.96,
  });

  const ropeMat = new THREE.LineBasicMaterial({ color: 0x8f7d5b });

  // Sculpted ridge-tent mesh builder (with low vertical side skirts & natural roof sag)
  const makeTent = (w: number, l: number, h: number): THREE.Group => {
    const tGroup = new THREE.Group();
    const hw = w * 0.5;
    const hl = l * 0.5;
    const wallH = h * 0.34;

    // Cross-section shape with gentle fabric sag
    const shape = new THREE.Shape();
    shape.moveTo(-hw, 0);
    shape.lineTo(-hw * 0.96, wallH);
    shape.quadraticCurveTo(-hw * 0.45, h * 0.64, 0, h);
    shape.quadraticCurveTo(hw * 0.45, h * 0.64, hw * 0.96, wallH);
    shape.lineTo(hw, 0);
    shape.closePath();

    const bodyGeo = new THREE.ExtrudeGeometry(shape, {
      depth: l,
      bevelEnabled: false,
      curveSegments: 10,
    });
    bodyGeo.translate(0, 0, -hl);
    bodyGeo.computeVertexNormals();

    const tentBody = new THREE.Mesh(bodyGeo, canvasMat);
    tentBody.castShadow = true;
    tentBody.receiveShadow = true;
    tGroup.add(tentBody);

    // Ridge pole + upright poles protruding slightly
    const ridge = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, l + 0.55, 8),
      poleMat
    );
    ridge.rotation.x = Math.PI / 2;
    ridge.position.y = h + 0.03;
    ridge.castShadow = true;
    tGroup.add(ridge);

    for (const pz of [-hl - 0.14, hl + 0.14]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.058, h + 0.24, 8), poleMat);
      pole.position.set(0, (h + 0.24) * 0.5, pz);
      pole.castShadow = true;
      tGroup.add(pole);
    }

    // Dark recessed tent flap opening on front gable
    const doorGeo = new THREE.BufferGeometry();
    const doorVerts = new Float32Array([
      -0.46, 0.02, hl + 0.02,
      0.46, 0.02, hl + 0.02,
      0.0, h * 0.72, hl + 0.02,
    ]);
    doorGeo.setAttribute('position', new THREE.BufferAttribute(doorVerts, 3));
    const door = new THREE.Mesh(
      doorGeo,
      new THREE.MeshStandardMaterial({ color: 0x241d17, roughness: 0.98 })
    );
    tGroup.add(door);

    // Guy ropes from roof eaves to stakes
    for (const sx of [-1, 1]) {
      for (const sz of [-hl * 0.72, hl * 0.72]) {
        const lineGeo = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(sx * hw * 0.96, wallH, sz),
          new THREE.Vector3(sx * (hw + 0.75), 0.0, sz),
        ]);
        tGroup.add(new THREE.Line(lineGeo, ropeMat));
      }
    }

    return tGroup;
  };

  // 5 organic camp tents inside Ming camp plateau (avoiding central muster ground)
  const tentPlacements = [
    { dx: -10.5, dz: -5.5, rot: 0.65, w: 4.1, l: 5.2, h: 2.55 },
    { dx: -12.8, dz: 3.8, rot: 1.35, w: 3.6, l: 4.4, h: 2.25 },
    { dx: -6.2, dz: 11.4, rot: 2.45, w: 3.8, l: 4.7, h: 2.35 },
    { dx: 4.5, dz: 10.6, rot: -2.2, w: 3.5, l: 4.2, h: 2.2 },
    { dx: -1.8, dz: -11.5, rot: 0.15, w: 3.7, l: 4.5, h: 2.3 },
  ];

  // Hooped barrel geometry
  const barrelPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.24, 0.0),
    new THREE.Vector2(0.3, 0.26),
    new THREE.Vector2(0.31, 0.44),
    new THREE.Vector2(0.28, 0.64),
    new THREE.Vector2(0.24, 0.82),
    new THREE.Vector2(0.0, 0.82),
  ];
  const barrelGeo = new THREE.LatheGeometry(barrelPts, 14);
  const hoopGeo = new THREE.TorusGeometry(0.295, 0.015, 6, 16);
  hoopGeo.rotateX(Math.PI / 2);

  const sackGeo = new THREE.SphereGeometry(0.34, 12, 10);
  sackGeo.scale(1.18, 0.66, 0.84);

  for (const tp of tentPlacements) {
    const tx = WORLD.campCenter.x + tp.dx;
    const tz = WORLD.campCenter.z + tp.dz;
    const ty = sampleTerrainHeight(tx, tz);

    const tent = makeTent(tp.w, tp.l, tp.h);
    tent.position.set(tx, ty - 0.12, tz);
    tent.rotation.y = tp.rot;
    group.add(tent);

    // Supply pile next to each tent (barrels + crates + grain sacks)
    const sxBase = tx + Math.cos(tp.rot + 1.1) * (tp.w * 0.72 + 1.1);
    const szBase = tz + Math.sin(tp.rot + 1.1) * (tp.w * 0.72 + 1.1);
    const syBase = sampleTerrainHeight(sxBase, szBase);

    // 2 barrels
    for (let b = 0; b < 2; b++) {
      const bx = sxBase + (b - 0.5) * 0.7;
      const bz = szBase + (rng() - 0.5) * 0.45;
      const by = sampleTerrainHeight(bx, bz);
      const barrel = new THREE.Mesh(barrelGeo, crateMat);
      barrel.position.set(bx, by - 0.03, bz);
      barrel.castShadow = true;
      barrel.receiveShadow = true;

      for (const hy of [0.22, 0.6]) {
        const hoop = new THREE.Mesh(hoopGeo, ironMat);
        hoop.position.y = hy;
        barrel.add(hoop);
      }
      group.add(barrel);
    }

    // Wooden supply crate
    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.68, 0.76), crateMat);
    crate.position.set(sxBase + 0.85, syBase + 0.31, szBase - 0.45);
    crate.rotation.y = rng() * Math.PI;
    crate.castShadow = true;
    crate.receiveShadow = true;
    group.add(crate);

    // 2 slumped grain sacks
    for (let s = 0; s < 2; s++) {
      const sack = new THREE.Mesh(sackGeo, sackMat);
      sack.position.set(sxBase - 0.65 + s * 0.38, syBase + 0.18 + s * 0.24, szBase + 0.55);
      sack.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI, (rng() - 0.5) * 0.2);
      sack.castShadow = true;
      sack.receiveShadow = true;
      group.add(sack);
    }
  }

  return group;
}

interface AnimatedBanner {
  geo: THREE.PlaneGeometry;
  basePos: Float32Array;
  phase: number;
}

/** 4. 构建 2 面随风顶点波动的明军暗朱红军旗（仅作营地与队色标识） */
function buildCampBanners(textures: AssetTextureSet): {
  group: THREE.Group;
  banners: AnimatedBanner[];
} {
  const group = new THREE.Group();
  group.name = 'ming_camp_banners';
  const banners: AnimatedBanner[] = [];

  const poleMat = new THREE.MeshStandardMaterial({
    color: 0x6f533a,
    map: textures.woodPolished.map,
    roughness: 0.82,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x9aa0a6,
    metalness: 0.8,
    roughness: 0.4,
  });
  const flagMat = new THREE.MeshStandardMaterial({
    color: 0xb63a2a,
    map: textures.mingCloth.map,
    bumpMap: textures.mingCloth.bumpMap,
    bumpScale: 0.015,
    roughness: 0.88,
    side: THREE.DoubleSide,
  });

  const placements = [
    { x: WORLD.campCenter.x - 4.2, z: WORLD.campCenter.z - 2.6, rot: 0.45, phase: 0.0 },
    { x: WORLD.campCenter.x + 8.5, z: WORLD.campCenter.z - 6.8, rot: 0.52, phase: 2.1 },
  ];

  for (const p of placements) {
    const y = sampleTerrainHeight(p.x, p.z);
    const bGroup = new THREE.Group();
    bGroup.position.set(p.x, y, p.z);

    // Tall flagpole + finial
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.06, 5.4, 10), poleMat);
    pole.position.y = 2.65;
    pole.castShadow = true;
    bGroup.add(pole);

    const finial = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.28, 6), ironMat);
    finial.position.y = 5.46;
    bGroup.add(finial);

    // Crossbar
    const crossbar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.35, 6), poleMat);
    crossbar.rotation.z = Math.PI / 2;
    crossbar.position.set(0.16, 5.15, 0);
    bGroup.add(crossbar);

    // Subdivided fluttering dark-vermilion banner cloth
    const flagGeo = new THREE.PlaneGeometry(1.95, 1.22, 16, 10);
    flagGeo.translate(0.975, 0, 0); // Hinge left edge along flagpole
    const basePos = new Float32Array((flagGeo.attributes.position as THREE.BufferAttribute).array);

    const flagMesh = new THREE.Mesh(flagGeo, flagMat);
    flagMesh.position.set(0.04, 4.52, 0);
    flagMesh.rotation.y = p.rot;
    flagMesh.castShadow = true;
    flagMesh.receiveShadow = true;
    bGroup.add(flagMesh);

    banners.push({ geo: flagGeo, basePos, phase: p.phase });
    group.add(bGroup);
  }

  return { group, banners };
}

/** 5. 构建早春辽东疏落落叶乔木（多枝杈骨架+稀疏枯叶）与暗松绿针叶松（绝非方块树！） */
function buildForestAndRocks(textures: AssetTextureSet, rng: () => number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'forest_and_rocks';

  const barkMat = new THREE.MeshStandardMaterial({
    color: 0xa69888,
    map: textures.woodBark.map,
    bumpMap: textures.woodBark.bumpMap,
    bumpScale: 0.05,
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
    color: 0x9ab099,
    map: textures.pineFoliage,
    alphaTest: 0.36,
    roughness: 0.9,
    side: THREE.DoubleSide,
  });

  // Shared organic branch/foliage card geometries
  const trunkGeo = new THREE.CylinderGeometry(0.14, 0.31, 4.2, 8);
  trunkGeo.translate(0, 2.0, 0);

  const boughGeo = new THREE.CylinderGeometry(0.05, 0.13, 2.4, 6);
  boughGeo.translate(0, 1.15, 0);

  const canopyCardGeo = new THREE.PlaneGeometry(3.4, 3.4);
  const pineCardGeo = new THREE.PlaneGeometry(3.6, 3.6);

  const createDeciduousTree = (scale: number): THREE.Group => {
    const t = new THREE.Group();
    const trunk = new THREE.Mesh(trunkGeo, barkMat);
    trunk.rotation.set((rng() - 0.5) * 0.1, rng() * Math.PI * 2, (rng() - 0.5) * 0.1);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    t.add(trunk);

    // 4 forked upper boughs
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + (rng() - 0.5) * 0.5;
      const bough = new THREE.Mesh(boughGeo, barkMat);
      bough.position.set(0, 2.7 + rng() * 0.8, 0);
      bough.rotation.order = 'YXZ';
      bough.rotation.y = ang;
      bough.rotation.x = 0.45 + rng() * 0.35;
      bough.scale.setScalar(0.78 + rng() * 0.35);
      bough.castShadow = true;
      t.add(bough);
    }

    // Layered intersecting early-spring bare-twig + sparse dried leaf canopy cards
    const crowns = [
      { x: 0, y: 5.1, z: 0, s: 1.15 },
      { x: 1.15, y: 4.3, z: 0.65, s: 0.92 },
      { x: -1.1, y: 4.45, z: -0.55, s: 0.95 },
      { x: 0.25, y: 4.1, z: -1.15, s: 0.85 },
    ];
    for (const c of crowns) {
      for (let k = 0; k < 2; k++) {
        const card = new THREE.Mesh(canopyCardGeo, deciduousMat);
        card.position.set(c.x, c.y, c.z);
        card.rotation.y = k * Math.PI * 0.5 + rng() * 0.6;
        card.rotation.x = (rng() - 0.5) * 0.28;
        card.scale.setScalar(c.s);
        card.castShadow = true;
        card.receiveShadow = true;
        t.add(card);
      }
    }

    t.scale.setScalar(scale);
    return t;
  };

  const createPineTree = (scale: number): THREE.Group => {
    const t = new THREE.Group();
    const trunk = new THREE.Mesh(trunkGeo, barkMat);
    trunk.scale.set(0.95, 1.35, 0.95);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    t.add(trunk);

    // 4 tiered drooping pine needle bough fans
    const tiers = [
      { y: 2.6, s: 1.22 },
      { y: 3.9, s: 1.02 },
      { y: 5.05, s: 0.78 },
      { y: 6.0, s: 0.52 },
    ];
    for (const tier of tiers) {
      for (let k = 0; k < 3; k++) {
        const card = new THREE.Mesh(pineCardGeo, pineMat);
        card.position.set(0, tier.y, 0);
        card.rotation.y = (k * Math.PI) / 3 + rng() * 0.3;
        card.rotation.x = 0.22;
        card.scale.setScalar(tier.s);
        card.castShadow = true;
        card.receiveShadow = true;
        t.add(card);
      }
    }

    t.scale.setScalar(scale);
    return t;
  };

  // Scatter ~68 trees across forest zones & hillside flanks (never inside camp or withdrawal track!)
  const placedTrees: { x: number; z: number }[] = [];
  let attempts = 0;
  while (placedTrees.length < 68 && attempts < 900) {
    attempts++;
    const x = (rng() - 0.5) * (WORLD.size - 10);
    const z = (rng() - 0.5) * (WORLD.size - 10);

    // Keep camp & withdrawal path clear
    const dCamp = Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z);
    if (dCamp < WORLD.campRadius + 5.5) continue;
    if (isOnWithdrawalPath(x, z)) continue;

    const inForest = isInForestZone(x, z);
    // Higher density in designated forest zones, sparse accent trees on outer ridges
    if (!inForest && rng() > 0.14) continue;
    if (sampleTerrainSlope(x, z) > 0.44) continue;

    let tooClose = false;
    for (const other of placedTrees) {
      if (Math.hypot(x - other.x, z - other.z) < (inForest ? 4.8 : 7.5)) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    placedTrees.push({ x, z });
    const y = sampleTerrainHeight(x, z);
    const isPine = rng() < 0.28;
    const scale = 0.85 + rng() * 0.55;
    const tree = isPine ? createPineTree(scale) : createDeciduousTree(scale);
    tree.position.set(x, y - 0.18, z);
    tree.rotation.y = rng() * Math.PI * 2;
    group.add(tree);
  }

  // Sculpted faceted granite boulders & scree rocks (3 unique deformed rock shapes instanced)
  const buildRockGeo = (seedOffset: number): THREE.BufferGeometry => {
    const geo = new THREE.IcosahedronGeometry(1.0, 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n1 = Math.sin(v.x * 3.1 + seedOffset) * Math.cos(v.y * 2.7 - seedOffset) * 0.22;
      const n2 = Math.sin(v.z * 4.3 + v.x * 2.1 + seedOffset) * 0.14;
      const strata = Math.abs(v.y) > 0.45 ? 0.78 : 1.08;
      v.multiplyScalar(1 + n1 + n2);
      v.y *= 0.64 * strata;
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    return geo;
  };

  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x7c766c,
    map: textures.terrainDiffuse,
    bumpMap: textures.terrainBump,
    bumpScale: 0.16,
    roughness: 0.92,
    metalness: 0.04,
    flatShading: true,
  });

  const rockGeos = [buildRockGeo(1.1), buildRockGeo(4.7), buildRockGeo(9.3)];
  const rockBuckets: THREE.Matrix4[][] = [[], [], []];
  const rockCols: THREE.Color[][] = [[], [], []];
  const dummy = new THREE.Object3D();
  const rCol = new THREE.Color();

  for (let i = 0; i < 95; i++) {
    const x = (rng() - 0.5) * (WORLD.size - 8);
    const z = (rng() - 0.5) * (WORLD.size - 8);
    const dCamp = Math.hypot(x - WORLD.campCenter.x, z - WORLD.campCenter.z);
    if (dCamp < WORLD.campRadius - 2.0) continue;
    if (distToPath(x, z, WORLD.withdrawalWaypoints) < 4.5) continue;

    const slope = sampleTerrainSlope(x, z);
    // Favor steeper rocky slopes & ridge flanks
    if (slope < 0.14 && rng() > 0.35) continue;

    const y = sampleTerrainHeight(x, z);
    const sx = 0.48 + rng() * 1.45;
    const sy = 0.4 + rng() * 1.1;
    const sz = 0.48 + rng() * 1.35;

    dummy.position.set(x, y - sy * 0.25, z);
    dummy.rotation.set((rng() - 0.5) * 0.4, rng() * Math.PI * 2, (rng() - 0.5) * 0.4);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();

    const bIdx = i % 3;
    rockBuckets[bIdx].push(dummy.matrix.clone());
    const tone = 0.72 + rng() * 0.36;
    rCol.setRGB(tone, tone * 0.98, tone * 0.94);
    rockCols[bIdx].push(rCol.clone());
  }

  for (let b = 0; b < 3; b++) {
    const mats = rockBuckets[b];
    if (mats.length === 0) continue;
    const inst = new THREE.InstancedMesh(rockGeos[b], rockMat, mats.length);
    inst.castShadow = true;
    inst.receiveShadow = true;
    for (let j = 0; j < mats.length; j++) {
      inst.setMatrixAt(j, mats[j]);
      inst.setColorAt(j, rockCols[b][j]);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
  }

  return group;
}

/** 6. 2000+ 簇随风微摆的辽东早春枯草丛（InstancedMesh + 轻量顶点风摆） */
function buildDryGrassField(rng: () => number): {
  mesh: THREE.InstancedMesh;
  timeUniform: { value: number };
} {
  // Multi-blade crossed curved tuft geometry (6 tapered blades per cluster)
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vOffset = 0;

  const bladeAngles = [0, 0.55, 1.15, 1.75, 2.35, 2.85];
  for (let b = 0; b < bladeAngles.length; b++) {
    const ang = bladeAngles[b];
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const w = 0.055;
    const h = 0.42 + (b % 3) * 0.1;
    const lean = 0.12 + (b % 2) * 0.07;

    // 3-segment curved grass blade (base -> mid -> tip)
    const ox = Math.cos(ang + 1.3) * 0.08;
    const oz = Math.sin(ang + 1.3) * 0.08;

    const pts: [number, number, number, number][] = [
      [ox - cos * w, 0.0, oz - sin * w, 0],
      [ox + cos * w, 0.0, oz + sin * w, 0],
      [ox - cos * w * 0.65 + sin * lean * 0.4, h * 0.55, oz - sin * w * 0.65 - cos * lean * 0.4, 0.55],
      [ox + cos * w * 0.65 + sin * lean * 0.4, h * 0.55, oz + sin * w * 0.65 - cos * lean * 0.4, 0.55],
      [ox + sin * lean, h, oz - cos * lean, 1.0],
    ];

    for (const [px, py, pz, vCoord] of pts) {
      positions.push(px, py, pz);
      normals.push(0, 1, 0);
      uvs.push(0.5, vCoord);
    }

    indices.push(
      vOffset, vOffset + 1, vOffset + 2,
      vOffset + 1, vOffset + 3, vOffset + 2,
      vOffset + 2, vOffset + 3, vOffset + 4
    );
    vOffset += 5;
  }

  const grassGeo = new THREE.BufferGeometry();
  grassGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  grassGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  grassGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  grassGeo.setIndex(indices);
  grassGeo.computeVertexNormals();

  const timeUniform = { value: 0 };
  const grassMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  // Lightweight GPU early-spring hillside wind sway via onBeforeCompile
  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = timeUniform;
    shader.vertexShader =
      `uniform float uWindTime;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec3 worldAnchor = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
         float swayAmt = transformed.y * transformed.y;
         float wave = sin(uWindTime * 2.1 + worldAnchor.x * 0.16 + worldAnchor.z * 0.13) * 0.24
                    + cos(uWindTime * 3.4 + worldAnchor.x * 0.32 - worldAnchor.z * 0.22) * 0.09;
         transformed.x += wave * swayAmt;
         transformed.z += wave * 0.65 * swayAmt;`
      );
  };

  const targetCount = 2150;
  const matrices: THREE.Matrix4[] = [];
  const colors: THREE.Color[] = [];
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const palette = [
    new THREE.Color('#a48d59'),
    new THREE.Color('#8e7a4d'),
    new THREE.Color('#b39c68'),
    new THREE.Color('#7a6c48'),
    new THREE.Color('#847b52'),
  ];

  let tries = 0;
  while (matrices.length < targetCount && tries < 6000) {
    tries++;
    const x = (rng() - 0.5) * (WORLD.size - 4);
    const z = (rng() - 0.5) * (WORLD.size - 4);

    // Sparse inside trampled camp & withdrawal road, lush dry grass on open slopes
    if (isInCampZone(x, z) && rng() > 0.18) continue;
    if (distToPath(x, z, WORLD.withdrawalWaypoints) < 3.6 && rng() > 0.12) continue;
    if (sampleTerrainSlope(x, z) > 0.42) continue;

    const y = sampleTerrainHeight(x, z);
    const n = sampleTerrainNormal(x, z);
    const s = 0.72 + rng() * 0.88;

    dummy.position.set(x, y - 0.03, z);
    dummy.rotation.set(n.z * 0.35, rng() * Math.PI * 2, -n.x * 0.35);
    dummy.scale.set(s, s * (0.75 + rng() * 0.55), s);
    dummy.updateMatrix();
    matrices.push(dummy.matrix.clone());

    col.copy(palette[Math.floor(rng() * palette.length)]);
    if (isInForestZone(x, z)) {
      col.multiplyScalar(0.76);
    }
    colors.push(col.clone());
  }

  const mesh = new THREE.InstancedMesh(grassGeo, grassMat, matrices.length);
  mesh.name = 'dry_grass_tufts';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  for (let i = 0; i < matrices.length; i++) {
    mesh.setMatrixAt(i, matrices[i]);
    mesh.setColorAt(i, colors[i]);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  return { mesh, timeUniform };
}

/** 7. 远景辽东群山低饱和雾灰蓝轮廓环（增强纵深与山地河谷氛围） */
function buildDistantMountainRing(): THREE.Mesh {
  const radialSegs = 96;
  const ringSegs = 12;
  const innerR = 82;
  const outerR = 230;

  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const colNear = new THREE.Color('#776e5e');
  const colMid = new THREE.Color('#737d87');
  const colFar = new THREE.Color('#8693a0');
  const tmp = new THREE.Color();

  for (let rIdx = 0; rIdx <= ringSegs; rIdx++) {
    const rt = rIdx / ringSegs;
    const radius = THREE.MathUtils.lerp(innerR, outerR, rt);

    for (let aIdx = 0; aIdx <= radialSegs; aIdx++) {
      const ang = (aIdx / radialSegs) * Math.PI * 2;
      const x = Math.cos(ang) * radius;
      const z = Math.sin(ang) * radius;

      // Multi-frequency Liaodong mountain ridge silhouette, dipping subtly toward SE ancient valley
      const valleyDip = Math.exp(-(((ang - 0.55) ** 2) / 0.35)) * 0.55;
      const ridge1 = Math.sin(ang * 5 + 0.6) * 14 + Math.cos(ang * 9 - 1.1) * 8.5;
      const ridge2 = Math.sin(ang * 15 + rt * 4.5) * 4.2 + Math.cos(ang * 23 - rt * 3.0) * 2.1;
      const elevationProfile = Math.sin(rt * Math.PI * 0.92);
      const baseH =
        rt < 0.08
          ? sampleTerrainHeight(
              THREE.MathUtils.clamp(x, -WORLD.half, WORLD.half),
              THREE.MathUtils.clamp(z, -WORLD.half, WORLD.half)
            ) - 1.5
          : (18 + ridge1 + ridge2) * elevationProfile * (1 - valleyDip) - 4.5;

      positions.push(x, baseH, z);

      tmp.copy(colNear).lerp(colMid, clamp01(rt * 1.4)).lerp(colFar, clamp01((rt - 0.35) * 1.5));
      // Subtle atmospheric ridge highlight
      const crestBoost = clamp01((baseH - 8) * 0.015);
      tmp.offsetHSL(0, -0.02, crestBoost * 0.08);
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

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.98,
    metalness: 0.0,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'distant_liaodong_mountains';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

/** 8. 玩法可读标识：营界克制暗金微光界标 + 撤离通路淡金流动光带 + 西南撤离出口界碑 */
function buildGameplayMarkers(textures: AssetTextureSet): {
  group: THREE.Group;
  ribbonTex: THREE.CanvasTexture;
  evacRing: THREE.Mesh;
} {
  const group = new THREE.Group();
  group.name = 'gameplay_readability_markers';

  // Subtle dashed antique-gold camp boundary arc hugging terrain
  const campPts: THREE.Vector3[] = [];
  const segs = 96;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const x = WORLD.campCenter.x + Math.cos(a) * (WORLD.campRadius + 0.4);
    const z = WORLD.campCenter.z + Math.sin(a) * (WORLD.campRadius + 0.4);
    campPts.push(new THREE.Vector3(x, sampleTerrainHeight(x, z) + 0.12, z));
  }
  const campLineGeo = new THREE.BufferGeometry().setFromPoints(campPts);
  const campLineMat = new THREE.LineDashedMaterial({
    color: 0xc9ab6e,
    dashSize: 1.4,
    gapSize: 1.1,
    transparent: true,
    opacity: 0.36,
  });
  const campLine = new THREE.Line(campLineGeo, campLineMat);
  campLine.computeLineDistances();
  group.add(campLine);

  // Flowing pale-gold withdrawal guidance ribbon along WORLD.withdrawalWaypoints
  const curvePts = WORLD.withdrawalWaypoints.map(
    (wp) => new THREE.Vector3(wp.x, sampleTerrainHeight(wp.x, wp.z) + 0.16, wp.z)
  );
  const curve = new THREE.CatmullRomCurve3(curvePts);
  const ribbonSteps = 72;
  const halfWidth = 1.65;

  const rPos: number[] = [];
  const rUvs: number[] = [];
  const rIdx: number[] = [];

  for (let i = 0; i <= ribbonSteps; i++) {
    const t = i / ribbonSteps;
    const pt = curve.getPoint(t);
    const tangent = curve.getTangent(t);
    const perpX = -tangent.z;
    const perpZ = tangent.x;
    const perpLen = Math.hypot(perpX, perpZ) || 1;
    const nx = (perpX / perpLen) * halfWidth;
    const nz = (perpZ / perpLen) * halfWidth;

    const lx = pt.x - nx;
    const lz = pt.z - nz;
    const rx = pt.x + nx;
    const rz = pt.z + nz;

    rPos.push(lx, sampleTerrainHeight(lx, lz) + 0.14, lz);
    rPos.push(rx, sampleTerrainHeight(rx, rz) + 0.14, rz);
    rUvs.push(0, t * 7.5);
    rUvs.push(1, t * 7.5);

    if (i < ribbonSteps) {
      const base = i * 2;
      rIdx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }

  const ribbonGeo = new THREE.BufferGeometry();
  ribbonGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
  ribbonGeo.setAttribute('uv', new THREE.Float32BufferAttribute(rUvs, 2));
  ribbonGeo.setIndex(rIdx);
  ribbonGeo.computeVertexNormals();

  const ribbonTex = textures.withdrawRibbon.clone();
  ribbonTex.needsUpdate = true;
  const ribbonMat = new THREE.MeshBasicMaterial({
    map: ribbonTex,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const ribbonMesh = new THREE.Mesh(ribbonGeo, ribbonMat);
  ribbonMesh.renderOrder = 2;
  group.add(ribbonMesh);

  // Southwest evacuation exit ring hugging terrain + carved stone/timber cairn marker
  const ex = WORLD.evacZone.x;
  const ez = WORLD.evacZone.z;
  const ey = sampleTerrainHeight(ex, ez);

  const ringSegs = 48;
  const rInner = WORLD.evacZone.radius - 0.65;
  const rOuter = WORLD.evacZone.radius + 0.25;
  const ePos: number[] = [];
  const eIdx: number[] = [];
  for (let i = 0; i <= ringSegs; i++) {
    const a = (i / ringSegs) * Math.PI * 2;
    const ix = ex + Math.cos(a) * rInner;
    const iz = ez + Math.sin(a) * rInner;
    const ox = ex + Math.cos(a) * rOuter;
    const oz = ez + Math.sin(a) * rOuter;
    ePos.push(ix, sampleTerrainHeight(ix, iz) + 0.15, iz);
    ePos.push(ox, sampleTerrainHeight(ox, oz) + 0.15, oz);
    if (i < ringSegs) {
      const b = i * 2;
      eIdx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
  }
  const evacRingGeo = new THREE.BufferGeometry();
  evacRingGeo.setAttribute('position', new THREE.Float32BufferAttribute(ePos, 3));
  evacRingGeo.setIndex(eIdx);
  const evacRingMat = new THREE.MeshBasicMaterial({
    color: 0xe8cc88,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const evacRing = new THREE.Mesh(evacRingGeo, evacRingMat);
  evacRing.renderOrder = 2;
  group.add(evacRing);

  // Weathered timber/stone trail cairn marking SW mountain withdrawal exit
  const cairnMat = new THREE.MeshStandardMaterial({
    color: 0x8b8170,
    map: textures.terrainDiffuse,
    roughness: 0.92,
  });
  const cairn = new THREE.Group();
  cairn.position.set(ex - 4.2, sampleTerrainHeight(ex - 4.2, ez + 3.4), ez + 3.4);
  const baseStone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.95, 0), cairnMat);
  baseStone.scale.set(1.2, 0.72, 1.1);
  baseStone.position.y = 0.45;
  baseStone.castShadow = true;
  const stele = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 2.2, 6), cairnMat);
  stele.position.y = 1.45;
  stele.castShadow = true;
  const lanternGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: textures.glowSprite,
      color: 0xf2d48c,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    })
  );
  lanternGlow.position.y = 2.75;
  lanternGlow.scale.setScalar(1.65);
  cairn.add(baseStone, stele, lanternGlow);
  group.add(cairn);

  // Subtle boundary stone cairns along withdrawal trail edges
  for (let i = 0; i < WORLD.withdrawalWaypoints.length - 1; i++) {
    const wp = WORLD.withdrawalWaypoints[i];
    const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.45, 0), cairnMat);
    const sx = wp.x + 4.4;
    const sz = wp.z - 2.6;
    stone.position.set(sx, sampleTerrainHeight(sx, sz) + 0.18, sz);
    stone.scale.set(1.1, 0.85, 0.9);
    stone.castShadow = true;
    stone.receiveShadow = true;
    group.add(stone);
  }

  // Ground reference marker slightly inside evac center
  const centerGlow = new THREE.Mesh(
    new THREE.CircleGeometry(1.1, 20),
    new THREE.MeshBasicMaterial({
      color: 0xe6cb8a,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    })
  );
  centerGlow.rotation.x = -Math.PI / 2;
  centerGlow.position.set(ex, ey + 0.16, ez);
  group.add(centerGlow);

  return { group, ribbonTex, evacRing };
}

/** 构造完整萨尔浒山留营早春 3D 战场环境 */
export function buildBattlefieldEnvironment(
  scene: THREE.Scene,
  textures?: AssetTextureSet
): BattlefieldEnv {
  const tex = textures ?? getAssetTextures();
  const rng = makeRng(16190414);

  const root = new THREE.Group();
  root.name = 'sarhu_battlefield_env';

  const terrainMesh = buildTerrainMesh(tex);
  root.add(terrainMesh);

  const palisade = buildPalisadeAndBarricades(tex, rng);
  root.add(palisade);

  const campProps = buildCampTentsAndSupplies(tex, rng);
  root.add(campProps);

  const { group: bannerGroup, banners } = buildCampBanners(tex);
  root.add(bannerGroup);

  const forestRocks = buildForestAndRocks(tex, rng);
  root.add(forestRocks);

  const { mesh: grassMesh, timeUniform: grassTimeUniform } = buildDryGrassField(rng);
  root.add(grassMesh);

  const mountains = buildDistantMountainRing();
  root.add(mountains);

  const { group: markersGroup, ribbonTex, evacRing } = buildGameplayMarkers(tex);
  root.add(markersGroup);

  scene.add(root);

  const update = (timeSec: number): void => {
    // 1. Hillside dry grass wind sway
    grassTimeUniform.value = timeSec;

    // 2. Fluttering Ming camp banners vertex animation
    for (const b of banners) {
      const pos = b.geo.attributes.position as THREE.BufferAttribute;
      const base = b.basePos;
      for (let i = 0; i < pos.count; i++) {
        const bx = base[i * 3];
        const by = base[i * 3 + 1];
        const factor = clamp01(bx / 1.95);
        const wave =
          Math.sin(bx * 3.4 - timeSec * 5.2 + b.phase) * 0.18 * factor +
          Math.sin(bx * 6.8 - timeSec * 8.4 + by * 2.1 + b.phase) * 0.06 * factor;
        const droop = -0.09 * factor * factor + Math.sin(timeSec * 3.1 + b.phase) * 0.03 * factor;
        pos.setXYZ(i, bx, by + droop, wave);
      }
      pos.needsUpdate = true;
      b.geo.computeVertexNormals();
    }

    // 3. Flowing pale-gold withdrawal path guidance
    ribbonTex.offset.y = -(timeSec * 0.55) % 1;
    const evacMat = evacRing.material as THREE.MeshBasicMaterial;
    evacMat.opacity = 0.38 + Math.sin(timeSec * 2.4) * 0.12;
  };

  const dispose = (): void => {
    scene.remove(root);
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  };

  return {
    terrainMesh,
    group: root,
    update,
    dispose,
  };
}
