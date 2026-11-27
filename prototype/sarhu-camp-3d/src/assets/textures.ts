import * as THREE from 'three';

export interface PbrTextureMaps {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export interface AssetTextureSet {
  mingArmor: PbrTextureMaps;
  mingCloth: PbrTextureMaps;
  jinArmor: PbrTextureMaps;
  darkIron: PbrTextureMaps;
  woodBark: PbrTextureMaps;
  woodPolished: PbrTextureMaps;
  canvasTent: PbrTextureMaps;
  leather: PbrTextureMaps;
  terrainDiffuse: THREE.CanvasTexture;
  terrainBump: THREE.CanvasTexture;
  terrainRoughness: THREE.CanvasTexture;
  gneissRock: PbrTextureMaps;
  riverCobble: PbrTextureMaps;
  earlySpringOakTwigs: THREE.CanvasTexture;
  dryGrassTuft: THREE.CanvasTexture;
  deciduousFoliage: THREE.CanvasTexture;
  pineFoliage: THREE.CanvasTexture;
  smokeSprite: THREE.CanvasTexture;
  glowSprite: THREE.CanvasTexture;
  withdrawRibbon: THREE.CanvasTexture;
}

function createCanvas(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context for procedural PBR texture generation.');
  }
  return { canvas, ctx };
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function hash2d(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000;
}

/** Seamless tileable 2D value noise over period `period` */
function tileNoise(x: number, y: number, period: number, seed: number): number {
  const gx = x * period;
  const gy = y * period;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const x0 = ((ix % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y0 = ((iy % period) + period) % period;
  const y1 = (y0 + 1) % period;

  const a = hash2d(x0, y0, seed);
  const b = hash2d(x1, y0, seed);
  const c = hash2d(x0, y1, seed);
  const d = hash2d(x1, y1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function tileFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += tileNoise(u, v, p, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeat: boolean,
  anisotropy: number
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 1. 明军暗朱红布面甲（铜铆钉 + 格纹甲片 + 粗布做旧，对齐 T01）
 */
function buildMingArmorMaps(anisotropy: number): PbrTextureMaps {
  const size = 512;
  const cMap = createCanvas(size);
  const cBump = createCanvas(size);
  const cRough = createCanvas(size);

  const mapImg = cMap.ctx.createImageData(size, size);
  const bumpImg = cBump.ctx.createImageData(size, size);
  const roughImg = cRough.ctx.createImageData(size, size);

  const cols = 8;
  const rows = 8;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const cellX = (u * cols) % 1;
      const cellY = (v * rows) % 1;
      const tileIdX = Math.floor(u * cols);
      const tileIdY = Math.floor(v * rows);
      const tileJitter = hash2d(tileIdX, tileIdY, 101) * 0.14 - 0.07;

      const edgeX = Math.min(cellX, 1 - cellX);
      const edgeY = Math.min(cellY, 1 - cellY);
      const seamDist = Math.min(edgeX, edgeY);

      // Padded brigandine cushion bulge
      const pillow = Math.sin(Math.min(1, seamDist / 0.16) * Math.PI * 0.5);
      const clothWeave =
        (Math.sin(x * 1.45) * 0.5 + Math.sin(y * 1.55) * 0.5) * 0.04 +
        (tileFbm(u, v, 16, 4, 202) - 0.5) * 0.18;
      const dirt = tileFbm(u, v, 6, 3, 219);

      // Dark vermilion-brown weathered brigandine cloth (reads as Ming dark vermilion + iron-backed plates)
      let r = (122 + tileJitter * 90) * (0.78 + 0.28 * pillow) + clothWeave * 55;
      let g = (44 + tileJitter * 38) * (0.74 + 0.28 * pillow) + clothWeave * 34;
      let b = (34 + tileJitter * 28) * (0.72 + 0.28 * pillow) + clothWeave * 28;

      // Grime in crevices
      const grime = (1 - pillow) * 0.42 + (dirt - 0.45) * 0.25;
      r -= grime * 38;
      g -= grime * 22;
      b -= grime * 18;

      let bump = 95 + pillow * 95 + clothWeave * 40;
      let rough = 212 + (1 - pillow) * 28 - dirt * 20;

      // Stitched cord grooves near seam
      if (seamDist < 0.045) {
        r *= 0.56;
        g *= 0.55;
        b *= 0.56;
        bump = 35;
        rough = 242;
      }

      // Antique brass rivets: 2 per plate (center-left & center-right) + corner studs
      const r1 = Math.hypot(cellX - 0.28, cellY - 0.5);
      const r2 = Math.hypot(cellX - 0.72, cellY - 0.5);
      const rCorner = Math.hypot(
        Math.min(cellX, 1 - cellX) - 0.09,
        Math.min(cellY, 1 - cellY) - 0.09
      );
      const studDist = Math.min(r1, r2, rCorner * 1.15);

      if (studDist < 0.068) {
        const dome = Math.sqrt(Math.max(0, 1 - (studDist / 0.068) ** 2));
        const tarnish = 0.78 + 0.22 * hash2d(tileIdX + 5, tileIdY + 9, 307);
        r = (176 * tarnish) * (0.55 + 0.55 * dome);
        g = (138 * tarnish) * (0.52 + 0.52 * dome);
        b = (74 * tarnish) * (0.48 + 0.45 * dome);
        bump = 195 + dome * 60;
        rough = 72 + (1 - dome) * 65;
      } else if (studDist < 0.092) {
        // Slight dark ring around each brass rivet
        r *= 0.78;
        g *= 0.76;
        b *= 0.75;
        bump -= 24;
      }

      mapImg.data[idx] = clampByte(r);
      mapImg.data[idx + 1] = clampByte(g);
      mapImg.data[idx + 2] = clampByte(b);
      mapImg.data[idx + 3] = 255;

      const bVal = clampByte(bump);
      bumpImg.data[idx] = bVal;
      bumpImg.data[idx + 1] = bVal;
      bumpImg.data[idx + 2] = bVal;
      bumpImg.data[idx + 3] = 255;

      const rVal = clampByte(rough);
      roughImg.data[idx] = rVal;
      roughImg.data[idx + 1] = rVal;
      roughImg.data[idx + 2] = rVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  cMap.ctx.putImageData(mapImg, 0, 0);
  cBump.ctx.putImageData(bumpImg, 0, 0);
  cRough.ctx.putImageData(roughImg, 0, 0);

  return {
    map: finalizeTexture(cMap.canvas, true, true, anisotropy),
    bumpMap: finalizeTexture(cBump.canvas, false, true, anisotropy),
    roughnessMap: finalizeTexture(cRough.canvas, false, true, anisotropy),
  };
}

/**
 * 2. 明军暗朱红粗布战袄纹理（粗纺麻布织纹 + 褶皱阴影 + 尘土做旧，对齐 T01/T02）
 */
function buildMingClothMaps(anisotropy: number): PbrTextureMaps {
  const size = 512;
  const cMap = createCanvas(size);
  const cBump = createCanvas(size);
  const cRough = createCanvas(size);

  const mapImg = cMap.ctx.createImageData(size, size);
  const bumpImg = cBump.ctx.createImageData(size, size);
  const roughImg = cRough.ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      // Coarse plain-weave warp & weft threads
      const warp = Math.sin(x * 1.85 + Math.sin(y * 0.12) * 0.6);
      const weft = Math.sin(y * 1.9 + Math.sin(x * 0.11) * 0.6);
      const weave = (warp * 0.55 + weft * 0.45) * 0.5 + 0.5;

      const macroFold = tileFbm(u, v, 5, 4, 411);
      const dust = tileFbm(u, v, 9, 3, 439);
      const slub = tileNoise(u, v * 0.35, 32, 463);

      // Rich muted dark vermilion (#862e23 base)
      const tone = 0.8 + macroFold * 0.34 + (weave - 0.5) * 0.11 + (slub - 0.5) * 0.08;
      let r = 138 * tone;
      let g = 46 * tone;
      let b = 36 * tone;

      // Subtle Liaodong ochre dust mottling
      const dustMix = Math.max(0, dust - 0.58) * 0.42;
      r = r * (1 - dustMix) + 126 * dustMix;
      g = g * (1 - dustMix) + 104 * dustMix;
      b = b * (1 - dustMix) + 78 * dustMix;

      mapImg.data[idx] = clampByte(r);
      mapImg.data[idx + 1] = clampByte(g);
      mapImg.data[idx + 2] = clampByte(b);
      mapImg.data[idx + 3] = 255;

      const bVal = clampByte(115 + (weave - 0.5) * 58 + (macroFold - 0.5) * 70 + (slub - 0.5) * 28);
      bumpImg.data[idx] = bVal;
      bumpImg.data[idx + 1] = bVal;
      bumpImg.data[idx + 2] = bVal;
      bumpImg.data[idx + 3] = 255;

      const rVal = clampByte(220 + (1 - weave) * 22 + dustMix * 20);
      roughImg.data[idx] = rVal;
      roughImg.data[idx + 1] = rVal;
      roughImg.data[idx + 2] = rVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  cMap.ctx.putImageData(mapImg, 0, 0);
  cBump.ctx.putImageData(bumpImg, 0, 0);
  cRough.ctx.putImageData(roughImg, 0, 0);

  return {
    map: finalizeTexture(cMap.canvas, true, true, anisotropy),
    bumpMap: finalizeTexture(cBump.canvas, false, true, anisotropy),
    roughnessMap: finalizeTexture(cRough.canvas, false, true, anisotropy),
  };
}

/**
 * 3. 后金靛青棉甲绗缝贴图（棉甲纵横绗缝鼓包 + 细小铁钉，对齐 T03）
 */
function buildJinArmorMaps(anisotropy: number): PbrTextureMaps {
  const size = 512;
  const cMap = createCanvas(size);
  const cBump = createCanvas(size);
  const cRough = createCanvas(size);

  const mapImg = cMap.ctx.createImageData(size, size);
  const bumpImg = cBump.ctx.createImageData(size, size);
  const roughImg = cRough.ctx.createImageData(size, size);

  const cols = 10;
  const rows = 6;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const cx = (u * cols) % 1;
      const cy = (v * rows) % 1;
      const idX = Math.floor(u * cols);
      const idY = Math.floor(v * rows);
      const tileVar = (hash2d(idX, idY, 503) - 0.5) * 0.1;

      const distX = Math.min(cx, 1 - cx);
      const distY = Math.min(cy, 1 - cy);
      const bulgeX = Math.sin(Math.min(1, distX / 0.24) * Math.PI * 0.5);
      const bulgeY = Math.sin(Math.min(1, distY / 0.18) * Math.PI * 0.5);
      const quilt = bulgeX * 0.65 + bulgeY * 0.35;

      const weave = (Math.sin(x * 1.7) * 0.5 + Math.sin(y * 1.7) * 0.5) * 0.04;
      const wear = tileFbm(u, v, 8, 4, 541);

      // Muted indigo cotton brigandine (#3c536b base)
      const light = 0.78 + quilt * 0.28 + tileVar + (wear - 0.5) * 0.14 + weave;
      let r = 60 * light;
      let g = 82 * light;
      let b = 106 * light;

      let bump = 75 + quilt * 135 + weave * 80;
      let rough = 210 + (1 - quilt) * 32 - wear * 16;

      // Quilted stitching thread grooves
      const onVertSeam = distX < 0.045;
      const onHorizSeam = distY < 0.038;
      if (onVertSeam || onHorizSeam) {
        const dash = onVertSeam ? (Math.floor(y / 6) % 2 === 0) : (Math.floor(x / 6) % 2 === 0);
        if (dash) {
          // Subtle pale-grey hemp quilting stitch
          r = r * 0.65 + 42;
          g = g * 0.65 + 46;
          b = b * 0.65 + 50;
        } else {
          r *= 0.58;
          g *= 0.58;
          b *= 0.62;
        }
        bump = 32;
        rough = 240;
      }

      // Small iron-pewter brigandine studs in rows
      const studDist = Math.hypot(cx - 0.5, cy - 0.5);
      if (studDist < 0.072) {
        const dome = Math.sqrt(Math.max(0, 1 - (studDist / 0.072) ** 2));
        r = 122 * (0.55 + 0.5 * dome);
        g = 128 * (0.55 + 0.5 * dome);
        b = 136 * (0.58 + 0.48 * dome);
        bump = 210 + dome * 45;
        rough = 88 + (1 - dome) * 70;
      }

      mapImg.data[idx] = clampByte(r);
      mapImg.data[idx + 1] = clampByte(g);
      mapImg.data[idx + 2] = clampByte(b);
      mapImg.data[idx + 3] = 255;

      const bVal = clampByte(bump);
      bumpImg.data[idx] = bVal;
      bumpImg.data[idx + 1] = bVal;
      bumpImg.data[idx + 2] = bVal;
      bumpImg.data[idx + 3] = 255;

      const rVal = clampByte(rough);
      roughImg.data[idx] = rVal;
      roughImg.data[idx + 1] = rVal;
      roughImg.data[idx + 2] = rVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  cMap.ctx.putImageData(mapImg, 0, 0);
  cBump.ctx.putImageData(bumpImg, 0, 0);
  cRough.ctx.putImageData(roughImg, 0, 0);

  return {
    map: finalizeTexture(cMap.canvas, true, true, anisotropy),
    bumpMap: finalizeTexture(cBump.canvas, false, true, anisotropy),
    roughnessMap: finalizeTexture(cRough.canvas, false, true, anisotropy),
  };
}

/**
 * 4. 锻打做旧黑铁金属贴图（锤纹 + 氧化黑铁 + 边缘磨亮 + 微锈）
 */
function buildDarkIronMaps(anisotropy: number): PbrTextureMaps {
  const size = 512;
  const cMap = createCanvas(size);
  const cBump = createCanvas(size);
  const cRough = createCanvas(size);

  const mapImg = cMap.ctx.createImageData(size, size);
  const bumpImg = cBump.ctx.createImageData(size, size);
  const roughImg = cRough.ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const hammer = tileFbm(u, v, 14, 4, 607);
      const streak = tileFbm(u * 0.4, v * 2.5, 16, 3, 631);
      const pit = tileNoise(u, v, 48, 653);
      const rustMask = Math.max(0, tileFbm(u, v, 7, 3, 677) - 0.66) * 2.2;

      const base = 74 + hammer * 38 + (streak - 0.5) * 20 - (pit < 0.14 ? 18 : 0);
      let r = base + rustMask * 48;
      let g = base * 0.99 + rustMask * 16;
      let b = base * 1.03 - rustMask * 12;

      const bump = 120 + (hammer - 0.5) * 85 + (streak - 0.5) * 30 - (pit < 0.14 ? 42 : 0);
      const rough = 102 + (1 - hammer) * 58 + rustMask * 85;

      mapImg.data[idx] = clampByte(r);
      mapImg.data[idx + 1] = clampByte(g);
      mapImg.data[idx + 2] = clampByte(b);
      mapImg.data[idx + 3] = 255;

      const bVal = clampByte(bump);
      bumpImg.data[idx] = bVal;
      bumpImg.data[idx + 1] = bVal;
      bumpImg.data[idx + 2] = bVal;
      bumpImg.data[idx + 3] = 255;

      const rVal = clampByte(rough);
      roughImg.data[idx] = rVal;
      roughImg.data[idx + 1] = rVal;
      roughImg.data[idx + 2] = rVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  cMap.ctx.putImageData(mapImg, 0, 0);
  cBump.ctx.putImageData(bumpImg, 0, 0);
  cRough.ctx.putImageData(roughImg, 0, 0);

  return {
    map: finalizeTexture(cMap.canvas, true, true, anisotropy),
    bumpMap: finalizeTexture(cBump.canvas, false, true, anisotropy),
    roughnessMap: finalizeTexture(cRough.canvas, false, true, anisotropy),
  };
}

/**
 * 5. 老木栅树皮木纹（纵向沟壑树皮 + 干裂 + 灰褐风化）
 */
function buildWoodBarkMaps(anisotropy: number): PbrTextureMaps {
  const size = 512;
  const cMap = createCanvas(size);
  const cBump = createCanvas(size);
  const cRough = createCanvas(size);

  const mapImg = cMap.ctx.createImageData(size, size);
  const bumpImg = cBump.ctx.createImageData(size, size);
  const roughImg = cRough.ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      // Vertical bark fibers & deep cracks
      const warp = tileFbm(u, v, 6, 3, 709) * 0.06;
      const ridge = tileFbm((u + warp + 1) % 1, v * 0.25, 22, 4, 727);
      const crack = Math.pow(Math.max(0, 1 - Math.abs(ridge - 0.45) * 6.5), 2);
      const lichen = Math.max(0, tileFbm(u, v, 9, 3, 751) - 0.68) * 1.8;

      const tone = 0.62 + ridge * 0.62 - crack * 0.48;
      let r = 104 * tone + lichen * 24;
      let g = 84 * tone + lichen * 34;
      let b = 64 * tone + lichen * 18;

      const bump = 115 + (ridge - 0.5) * 145 - crack * 110;
      const rough = 216 + crack * 35 - ridge * 24;

      mapImg.data[idx] = clampByte(r);
      mapImg.data[idx + 1] = clampByte(g);
      mapImg.data[idx + 2] = clampByte(b);
      mapImg.data[idx + 3] = 255;

      const bVal = clampByte(bump);
      bumpImg.data[idx] = bVal;
      bumpImg.data[idx + 1] = bVal;
      bumpImg.data[idx + 2] = bVal;
      bumpImg.data[idx + 3] = 255;

      const rVal = clampByte(rough);
      roughImg.data[idx] = rVal;
      roughImg.data[idx + 1] = rVal;
      roughImg.data[idx + 2] = rVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  cMap.ctx.putImageData(mapImg, 0, 0);
  cBump.ctx.putImageData(bumpImg, 0, 0);
  cRough.ctx.putImageData(roughImg, 0, 0);

  return {
    map: finalizeTexture(cMap.canvas, true, true, anisotropy),
    bumpMap: finalizeTexture(cBump.canvas, false, true, anisotropy),
    roughnessMap: finalizeTexture(cRough.canvas, false, true, anisotropy),
  };
}

/**
 * 5b. 打磨核桃木/白蜡木纹理（枪杆、鸟铳木托、反曲弓身、木箱）
 */
function buildPolishedWoodMaps(anisotropy: number): PbrTextureMaps {
  const size = 512;
  const cMap = createCanvas(size);
  const cBump = createCanvas(size);
  const cRough = createCanvas(size);

  const mapImg = cMap.ctx.createImageData(size, size);
  const bumpImg = cBump.ctx.createImageData(size, size);
  const roughImg = cRough.ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const n = tileFbm(u, v * 0.25, 10, 4, 809);
      const ring = Math.sin((u * 14 + n * 4.2) * Math.PI * 2) * 0.5 + 0.5;
      const fine = tileFbm(u, v * 0.5, 32, 2, 827);

      const t = 0.72 + ring * 0.34 + (fine - 0.5) * 0.14;
      mapImg.data[idx] = clampByte(118 * t);
      mapImg.data[idx + 1] = clampByte(78 * t);
      mapImg.data[idx + 2] = clampByte(46 * t);
      mapImg.data[idx + 3] = 255;

      const bVal = clampByte(120 + (ring - 0.5) * 42 + (fine - 0.5) * 28);
      bumpImg.data[idx] = bVal;
      bumpImg.data[idx + 1] = bVal;
      bumpImg.data[idx + 2] = bVal;
      bumpImg.data[idx + 3] = 255;

      const rVal = clampByte(142 + (1 - ring) * 34);
      roughImg.data[idx] = rVal;
      roughImg.data[idx + 1] = rVal;
      roughImg.data[idx + 2] = rVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  cMap.ctx.putImageData(mapImg, 0, 0);
  cBump.ctx.putImageData(bumpImg, 0, 0);
  cRough.ctx.putImageData(roughImg, 0, 0);

  return {
    map: finalizeTexture(cMap.canvas, true, true, anisotropy),
    bumpMap: finalizeTexture(cBump.canvas, false, true, anisotropy),
    roughnessMap: finalizeTexture(cRough.canvas, false, true, anisotropy),
  };
}

/**
 * 6. 粗帆布帐幕纹理（拼接缝线 + 麻布经纬 + 底部泥烟浸染）
 */
function buildCanvasTentMaps(anisotropy: number): PbrTextureMaps {
  const size = 512;
  const cMap = createCanvas(size);
  const cBump = createCanvas(size);
  const cRough = createCanvas(size);

  const mapImg = cMap.ctx.createImageData(size, size);
  const bumpImg = cBump.ctx.createImageData(size, size);
  const roughImg = cRough.ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const weave = (Math.sin(x * 1.9) * 0.5 + Math.sin(y * 1.9) * 0.5) * 0.05;
      const blotch = tileFbm(u, v, 6, 4, 907);
      const panelEdge = Math.min((u * 4) % 1, 1 - ((u * 4) % 1));
      const seam = panelEdge < 0.022 ? 1 : 0;

      // Unbleached warm grey-oat canvas (#c7bca6 base)
      const light = 0.84 + (blotch - 0.5) * 0.24 + weave - seam * 0.18;
      mapImg.data[idx] = clampByte(198 * light);
      mapImg.data[idx + 1] = clampByte(186 * light);
      mapImg.data[idx + 2] = clampByte(162 * light);
      mapImg.data[idx + 3] = 255;

      const bVal = clampByte(126 + weave * 500 + (blotch - 0.5) * 35 + seam * 45);
      bumpImg.data[idx] = bVal;
      bumpImg.data[idx + 1] = bVal;
      bumpImg.data[idx + 2] = bVal;
      bumpImg.data[idx + 3] = 255;

      const rVal = clampByte(226 + (0.5 - blotch) * 20);
      roughImg.data[idx] = rVal;
      roughImg.data[idx + 1] = rVal;
      roughImg.data[idx + 2] = rVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  cMap.ctx.putImageData(mapImg, 0, 0);
  cBump.ctx.putImageData(bumpImg, 0, 0);
  cRough.ctx.putImageData(roughImg, 0, 0);

  return {
    map: finalizeTexture(cMap.canvas, true, true, anisotropy),
    bumpMap: finalizeTexture(cBump.canvas, false, true, anisotropy),
    roughnessMap: finalizeTexture(cRough.canvas, false, true, anisotropy),
  };
}

/**
 * 6b. 做旧皮革纹理（箭囊、战靴、腰带、弹袋、刀鞘）
 */
function buildLeatherMaps(anisotropy: number): PbrTextureMaps {
  const size = 256;
  const cMap = createCanvas(size);
  const cBump = createCanvas(size);
  const cRough = createCanvas(size);

  const mapImg = cMap.ctx.createImageData(size, size);
  const bumpImg = cBump.ctx.createImageData(size, size);
  const roughImg = cRough.ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;
      const grain = tileFbm(u, v, 24, 3, 971);
      const crease = tileFbm(u, v, 8, 3, 991);
      const t = 0.72 + grain * 0.28 + (crease - 0.5) * 0.22;
      mapImg.data[idx] = clampByte(106 * t);
      mapImg.data[idx + 1] = clampByte(78 * t);
      mapImg.data[idx + 2] = clampByte(52 * t);
      mapImg.data[idx + 3] = 255;

      const bVal = clampByte(115 + (grain - 0.5) * 70 + (crease - 0.5) * 50);
      bumpImg.data[idx] = bVal;
      bumpImg.data[idx + 1] = bVal;
      bumpImg.data[idx + 2] = bVal;
      bumpImg.data[idx + 3] = 255;

      const rVal = clampByte(168 + (1 - grain) * 48);
      roughImg.data[idx] = rVal;
      roughImg.data[idx + 1] = rVal;
      roughImg.data[idx + 2] = rVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  cMap.ctx.putImageData(mapImg, 0, 0);
  cBump.ctx.putImageData(bumpImg, 0, 0);
  cRough.ctx.putImageData(roughImg, 0, 0);

  return {
    map: finalizeTexture(cMap.canvas, true, true, anisotropy),
    bumpMap: finalizeTexture(cBump.canvas, false, true, anisotropy),
    roughnessMap: finalizeTexture(cRough.canvas, false, true, anisotropy),
  };
}

/**
 * 7. 辽东早春土石枯草地表 PBR（1024x1024 供顶点色正片叠底混合）
 * 亮度控制在中性暖灰赭（0.76~0.94），确保与地形顶点色相乘时色相精准不发黑。
 */
function buildTerrainMaps(anisotropy: number): {
  diffuse: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 1024;
  const cMap = createCanvas(size);
  const cBump = createCanvas(size);
  const cRough = createCanvas(size / 2);

  const mapImg = cMap.ctx.createImageData(size, size);
  const bumpImg = cBump.ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const soil = tileFbm(u, v, 8, 4, 1103);
      const gravel = tileFbm(u, v, 28, 3, 1151);
      const fine = tileNoise(u, v, 96, 1187);

      // Pebbles & dry earth clods
      const pebble = gravel > 0.67 ? (gravel - 0.67) * 2.4 : 0;
      const crack = soil < 0.28 ? (0.28 - soil) * 1.8 : 0;

      let luma = 198 + (soil - 0.5) * 54 + (fine - 0.5) * 26 - crack * 55 + pebble * 28;
      let r = luma * 1.03;
      let g = luma * 0.99;
      let b = luma * 0.91;

      if (pebble > 0.15) {
        // Cool grey gravel stone flecks
        const mix = Math.min(0.65, pebble);
        r = r * (1 - mix) + 188 * mix;
        g = g * (1 - mix) + 186 * mix;
        b = b * (1 - mix) + 182 * mix;
      }

      mapImg.data[idx] = clampByte(r);
      mapImg.data[idx + 1] = clampByte(g);
      mapImg.data[idx + 2] = clampByte(b);
      mapImg.data[idx + 3] = 255;

      const bVal = clampByte(
        118 + (soil - 0.5) * 80 + (gravel - 0.5) * 72 + pebble * 70 - crack * 85 + (fine - 0.5) * 35
      );
      bumpImg.data[idx] = bVal;
      bumpImg.data[idx + 1] = bVal;
      bumpImg.data[idx + 2] = bVal;
      bumpImg.data[idx + 3] = 255;
    }
  }

  cMap.ctx.putImageData(mapImg, 0, 0);
  cBump.ctx.putImageData(bumpImg, 0, 0);

  // Overlay crisp scattered early-spring dry straw blades & twigs onto terrain diffuse + bump
  const rng = makeRng(161903);
  cMap.ctx.lineCap = 'round';
  cBump.ctx.lineCap = 'round';
  for (let i = 0; i < 1400; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const angle = rng() * Math.PI * 2;
    const len = 5 + rng() * 14;
    const dx = Math.cos(angle) * len;
    const dy = Math.sin(angle) * len;

    const bright = rng() > 0.35;
    cMap.ctx.strokeStyle = bright
      ? `rgba(${210 + Math.floor(rng() * 30)}, ${196 + Math.floor(rng() * 24)}, ${158 + Math.floor(rng() * 20)}, ${0.18 + rng() * 0.22})`
      : `rgba(128, 114, 92, ${0.16 + rng() * 0.18})`;
    cMap.ctx.lineWidth = 0.9 + rng() * 1.2;

    cBump.ctx.strokeStyle = bright ? 'rgba(215,215,215,0.22)' : 'rgba(90,90,90,0.2)';
    cBump.ctx.lineWidth = cMap.ctx.lineWidth;

    // Wrap across tile edges for seamlessness
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const px = x + ox;
        const py = y + oy;
        if (px < -20 || px > size + 20 || py < -20 || py > size + 20) continue;
        cMap.ctx.beginPath();
        cMap.ctx.moveTo(px, py);
        cMap.ctx.lineTo(px + dx, py + dy);
        cMap.ctx.stroke();

        cBump.ctx.beginPath();
        cBump.ctx.moveTo(px, py);
        cBump.ctx.lineTo(px + dx, py + dy);
        cBump.ctx.stroke();
      }
    }
  }

  // Roughness map (512)
  const rSize = size / 2;
  const rImg = cRough.ctx.createImageData(rSize, rSize);
  for (let y = 0; y < rSize; y++) {
    const v = y / rSize;
    for (let x = 0; x < rSize; x++) {
      const u = x / rSize;
      const idx = (y * rSize + x) * 4;
      const n = tileFbm(u, v, 14, 3, 1217);
      const rv = clampByte(218 + (n - 0.5) * 48);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }
  cRough.ctx.putImageData(rImg, 0, 0);

  return {
    diffuse: finalizeTexture(cMap.canvas, true, true, anisotropy),
    bump: finalizeTexture(cBump.canvas, false, true, anisotropy),
    roughness: finalizeTexture(cRough.canvas, false, true, anisotropy),
  };
}

/**
 * 7b. 浑南太古宙片麻岩条带 PBR 纹理（灰褐—暗灰—石英浅脉斜向片麻理 + 节理裂隙）
 */
function buildGneissRockMaps(anisotropy: number): PbrTextureMaps {
  const size = 512;
  const cMap = createCanvas(size);
  const cBump = createCanvas(size);
  const cRough = createCanvas(size);

  const mapImg = cMap.ctx.createImageData(size, size);
  const bumpImg = cBump.ctx.createImageData(size, size);
  const roughImg = cRough.ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;

      const warp = tileFbm(u, v, 5, 3, 1301) * 0.22;
      const bandCoord = ((v * 5.0 + u * 1.4 + warp) % 1 + 1) % 1;
      const foliation = Math.sin(bandCoord * Math.PI * 2) * 0.5 + 0.5;
      const vein = Math.pow(Math.max(0, Math.sin((bandCoord * 2.0 + 0.35) * Math.PI * 2)), 6);
      const grain = tileFbm(u, v, 24, 3, 1327);
      const joint = tileFbm(u * 1.2 + v * 0.4, v * 0.7 - u * 0.3, 10, 3, 1361);
      const crack = Math.pow(Math.max(0, 1 - Math.abs(joint - 0.48) * 14.0), 2);
      const ironStain = Math.max(0, tileFbm(u, v, 6, 3, 1399) - 0.62) * 1.6;

      // Archaean gneiss grey-brown-slate banding
      let luma = 88 + foliation * 38 + (grain - 0.5) * 24 + vein * 42 - crack * 52;
      let r = luma * 1.04 + ironStain * 24;
      let g = luma * 0.99 + ironStain * 10;
      let b = luma * 0.94 - ironStain * 6;

      const bump = 112 + (foliation - 0.5) * 72 + (grain - 0.5) * 44 + vein * 28 - crack * 110;
      const rough = 204 + crack * 44 - vein * 28 - (grain - 0.5) * 22;

      mapImg.data[idx] = clampByte(r);
      mapImg.data[idx + 1] = clampByte(g);
      mapImg.data[idx + 2] = clampByte(b);
      mapImg.data[idx + 3] = 255;

      const bv = clampByte(bump);
      bumpImg.data[idx] = bv;
      bumpImg.data[idx + 1] = bv;
      bumpImg.data[idx + 2] = bv;
      bumpImg.data[idx + 3] = 255;

      const rv = clampByte(rough);
      roughImg.data[idx] = rv;
      roughImg.data[idx + 1] = rv;
      roughImg.data[idx + 2] = rv;
      roughImg.data[idx + 3] = 255;
    }
  }

  cMap.ctx.putImageData(mapImg, 0, 0);
  cBump.ctx.putImageData(bumpImg, 0, 0);
  cRough.ctx.putImageData(roughImg, 0, 0);

  return {
    map: finalizeTexture(cMap.canvas, true, true, anisotropy),
    bumpMap: finalizeTexture(cBump.canvas, false, true, anisotropy),
    roughnessMap: finalizeTexture(cRough.canvas, false, true, anisotropy),
  };
}

/**
 * 7c. 浑河/苏子河浅滩磨圆卵石与粗砂砾 PBR 纹理
 */
function buildRiverCobbleMaps(anisotropy: number): PbrTextureMaps {
  const size = 256;
  const cMap = createCanvas(size);
  const cBump = createCanvas(size);
  const cRough = createCanvas(size);

  const mapImg = cMap.ctx.createImageData(size, size);
  const bumpImg = cBump.ctx.createImageData(size, size);
  const roughImg = cRough.ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;
      const speck = tileFbm(u, v, 18, 3, 1451);
      const sand = tileFbm(u, v, 8, 3, 1483);
      const luma = 124 + (speck - 0.5) * 46 + (sand - 0.5) * 28;
      mapImg.data[idx] = clampByte(luma * 1.03);
      mapImg.data[idx + 1] = clampByte(luma * 0.99);
      mapImg.data[idx + 2] = clampByte(luma * 0.92);
      mapImg.data[idx + 3] = 255;

      const bv = clampByte(120 + (speck - 0.5) * 90);
      bumpImg.data[idx] = bv;
      bumpImg.data[idx + 1] = bv;
      bumpImg.data[idx + 2] = bv;
      bumpImg.data[idx + 3] = 255;

      const rv = clampByte(150 + (1 - speck) * 65);
      roughImg.data[idx] = rv;
      roughImg.data[idx + 1] = rv;
      roughImg.data[idx + 2] = rv;
      roughImg.data[idx + 3] = 255;
    }
  }

  cMap.ctx.putImageData(mapImg, 0, 0);
  cBump.ctx.putImageData(bumpImg, 0, 0);
  cRough.ctx.putImageData(roughImg, 0, 0);

  return {
    map: finalizeTexture(cMap.canvas, true, true, anisotropy),
    bumpMap: finalizeTexture(cBump.canvas, false, true, anisotropy),
    roughnessMap: finalizeTexture(cRough.canvas, false, true, anisotropy),
  };
}

/**
 * 8a. 1619 年 4 月辽东早春蒙古栎/辽东栎枯枝微芽簇（几乎无绿叶，仅残存少量枯褐宿存叶与春芽）
 */
function buildEarlySpringOakTwigs(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const { canvas, ctx } = createCanvas(size);
  ctx.clearRect(0, 0, size, size);

  const rng = makeRng(161904);

  const drawOakBranch = (
    x: number,
    y: number,
    angle: number,
    len: number,
    width: number,
    depth: number,
  ) => {
    const x2 = x + Math.cos(angle) * len;
    const y2 = y + Math.sin(angle) * len;
    ctx.strokeStyle = depth <= 1 ? '#5b4b3c' : depth === 2 ? '#4a3c30' : '#3b3026';
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(
      (x + x2) * 0.5 + (rng() - 0.5) * len * 0.28,
      (y + y2) * 0.5 + (rng() - 0.5) * len * 0.28,
      x2,
      y2,
    );
    ctx.stroke();

    if (depth <= 1) {
      // Tiny spring buds + sparse marcescent dried russet oak leaves (2-3 max)
      const budCount = 2 + Math.floor(rng() * 3);
      for (let i = 0; i < budCount; i++) {
        const t = 0.45 + rng() * 0.55;
        const bx = x + (x2 - x) * t;
        const by = y + (y2 - y) * t;
        ctx.fillStyle = rng() > 0.35 ? '#756145' : '#857548';
        ctx.beginPath();
        ctx.arc(bx, by, 2.2 + rng() * 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      if (rng() > 0.58) {
        const la = angle + (rng() - 0.5) * 1.6;
        ctx.save();
        ctx.translate(x2, y2);
        ctx.rotate(la);
        ctx.fillStyle = rng() > 0.5 ? '#87633e' : '#735334';
        ctx.beginPath();
        ctx.ellipse(0, 0, 7 + rng() * 5, 3.2 + rng() * 2.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      return;
    }

    const branches = 2 + (rng() > 0.4 ? 1 : 0);
    for (let i = 0; i < branches; i++) {
      const spread = (i - (branches - 1) * 0.5) * (0.58 + rng() * 0.38);
      drawOakBranch(
        x + (x2 - x) * (0.48 + rng() * 0.5),
        y + (y2 - y) * (0.48 + rng() * 0.5),
        angle + spread,
        len * (0.62 + rng() * 0.16),
        width * 0.64,
        depth - 1,
      );
    }
  };

  drawOakBranch(size * 0.5, size * 0.94, -Math.PI * 0.5, 134, 9.0, 4);
  drawOakBranch(size * 0.5, size * 0.78, -Math.PI * 0.76, 108, 6.2, 3);
  drawOakBranch(size * 0.5, size * 0.76, -Math.PI * 0.24, 108, 6.2, 3);

  return finalizeTexture(canvas, true, false, anisotropy);
}

/**
 * 8c. 早春枯黄越冬杂草/枯蒿丛（Alpha 镂空叶片簇）
 */
function buildDryGrassTuft(anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const { canvas, ctx } = createCanvas(size);
  ctx.clearRect(0, 0, size, size);

  const rng = makeRng(161944);
  const palette = ['#a48e58', '#8d7849', '#b59d65', '#76643c', '#988351'];

  for (let i = 0; i < 42; i++) {
    const bx = size * (0.24 + rng() * 0.52);
    const by = size * 0.96;
    const h = size * (0.36 + rng() * 0.52);
    const lean = (rng() - 0.5) * size * 0.42;
    const w = 3.2 + rng() * 3.8;

    ctx.strokeStyle = palette[Math.floor(rng() * palette.length)];
    ctx.lineWidth = w;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.quadraticCurveTo(bx + lean * 0.42, by - h * 0.62, bx + lean, by - h);
    ctx.stroke();
  }

  return finalizeTexture(canvas, true, false, anisotropy);
}

/**
 * 8. 辽东早春稀疏落叶细枝簇（枯褐细枝 + 稀疏残叶/嫩芽，杜绝方块树叶）
 */
function buildDeciduousFoliage(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const { canvas, ctx } = createCanvas(size);
  ctx.clearRect(0, 0, size, size);

  const rng = makeRng(202601);

  const drawTwig = (
    x: number,
    y: number,
    angle: number,
    len: number,
    width: number,
    depth: number
  ) => {
    const x2 = x + Math.cos(angle) * len;
    const y2 = y + Math.sin(angle) * len;
    ctx.strokeStyle = depth <= 1 ? '#574636' : '#433528';
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(
      (x + x2) * 0.5 + (rng() - 0.5) * len * 0.22,
      (y + y2) * 0.5 + (rng() - 0.5) * len * 0.22,
      x2,
      y2
    );
    ctx.stroke();

    if (depth <= 1) {
      // Sparse weathered early-spring russet/ochre dried oak leaves clinging to twigs
      const leafCount = 4 + Math.floor(rng() * 5);
      for (let i = 0; i < leafCount; i++) {
        const t = 0.35 + rng() * 0.65;
        const lx = x + (x2 - x) * t + (rng() - 0.5) * 22;
        const ly = y + (y2 - y) * t + (rng() - 0.5) * 22;
        const la = angle + (rng() - 0.5) * 1.9;
        const rx = 8 + rng() * 9;
        const ry = 4 + rng() * 4.5;
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(la);
        const palette = ['#8f6942', '#7d5736', '#a37c4d', '#6d5137', '#89734c'];
        ctx.fillStyle = palette[Math.floor(rng() * palette.length)];
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      return;
    }

    const branches = 2 + (rng() > 0.45 ? 1 : 0);
    for (let i = 0; i < branches; i++) {
      const spread = (i - (branches - 1) * 0.5) * (0.55 + rng() * 0.35);
      drawTwig(
        x + (x2 - x) * (0.55 + rng() * 0.45),
        y + (y2 - y) * (0.55 + rng() * 0.45),
        angle + spread,
        len * (0.62 + rng() * 0.16),
        width * 0.65,
        depth - 1
      );
    }
  };

  drawTwig(size * 0.5, size * 0.94, -Math.PI * 0.5, 138, 9.5, 4);
  drawTwig(size * 0.5, size * 0.78, -Math.PI * 0.74, 108, 6.5, 3);
  drawTwig(size * 0.5, size * 0.76, -Math.PI * 0.26, 108, 6.5, 3);

  return finalizeTexture(canvas, true, false, anisotropy);
}

/**
 * 8b. 暗松绿针叶松枝簇（辽东山地针叶松，低饱和冷暗绿）
 */
function buildPineFoliage(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const { canvas, ctx } = createCanvas(size);
  ctx.clearRect(0, 0, size, size);

  const rng = makeRng(202609);

  const drawNeedleFan = (cx: number, cy: number, baseAngle: number, radius: number) => {
    const count = 42;
    for (let i = 0; i < count; i++) {
      const a = baseAngle + ((i / (count - 1)) - 0.5) * 1.9 + (rng() - 0.5) * 0.14;
      const l = radius * (0.55 + rng() * 0.52);
      const tone = Math.floor(rng() * 3);
      ctx.strokeStyle = tone === 0 ? '#2f4232' : tone === 1 ? '#3b4e39' : '#253528';
      ctx.lineWidth = 2.2 + rng() * 1.4;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l);
      ctx.stroke();
    }
  };

  // Central woody bough
  ctx.strokeStyle = '#4c3b2c';
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size * 0.95);
  ctx.lineTo(size * 0.5, size * 0.2);
  ctx.stroke();

  const hubs = [
    [0.5, 0.26, -Math.PI * 0.5, 92],
    [0.36, 0.42, -Math.PI * 0.72, 95],
    [0.64, 0.42, -Math.PI * 0.28, 95],
    [0.27, 0.62, -Math.PI * 0.78, 102],
    [0.73, 0.62, -Math.PI * 0.22, 102],
    [0.44, 0.58, -Math.PI * 0.58, 86],
    [0.56, 0.58, -Math.PI * 0.42, 86],
    [0.34, 0.78, -Math.PI * 0.8, 84],
    [0.66, 0.78, -Math.PI * 0.2, 84],
  ];

  for (const [ux, uy, ang, rad] of hubs) {
    drawNeedleFan(ux * size, uy * size, ang, rad);
  }

  return finalizeTexture(canvas, true, false, anisotropy);
}

/**
 * 9. 软边缘体积感硝烟粒子贴图（白灰偏暖，多层云团感，绝不生硬）
 */
function buildSmokeSprite(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const { canvas, ctx } = createCanvas(size);
  ctx.clearRect(0, 0, size, size);

  const rng = makeRng(161988);
  // Multi-lobe billowing cloud puffs
  const puffs = [
    { x: 0.5, y: 0.5, r: 0.34, a: 0.42, lum: 238 },
    { x: 0.4, y: 0.44, r: 0.26, a: 0.32, lum: 244 },
    { x: 0.61, y: 0.46, r: 0.25, a: 0.3, lum: 232 },
    { x: 0.47, y: 0.6, r: 0.27, a: 0.28, lum: 214 },
    { x: 0.56, y: 0.36, r: 0.22, a: 0.24, lum: 248 },
    { x: 0.36, y: 0.56, r: 0.21, a: 0.22, lum: 218 },
    { x: 0.64, y: 0.58, r: 0.21, a: 0.22, lum: 210 },
  ];

  for (let i = 0; i < 10; i++) {
    const ang = rng() * Math.PI * 2;
    const dist = 0.08 + rng() * 0.16;
    puffs.push({
      x: 0.5 + Math.cos(ang) * dist,
      y: 0.5 + Math.sin(ang) * dist,
      r: 0.14 + rng() * 0.14,
      a: 0.14 + rng() * 0.12,
      lum: 215 + Math.floor(rng() * 32),
    });
  }

  for (const p of puffs) {
    const cx = p.x * size;
    const cy = p.y * size;
    const rad = p.r * size;
    const g = ctx.createRadialGradient(cx - rad * 0.12, cy - rad * 0.16, rad * 0.08, cx, cy, rad);
    const r = p.lum;
    const gr = Math.round(p.lum * 0.985);
    const b = Math.round(p.lum * 0.955);
    g.addColorStop(0, `rgba(${r},${gr},${b},${p.a})`);
    g.addColorStop(0.55, `rgba(${r - 12},${gr - 14},${b - 16},${p.a * 0.52})`);
    g.addColorStop(1, `rgba(${r - 22},${gr - 24},${b - 26},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  return finalizeTexture(canvas, true, false, anisotropy);
}

/**
 * 10. 柔和径向光晕贴图（枪口瞬焰、燃火绳火星、微弱地面提示）
 */
function buildGlowSprite(anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const { canvas, ctx } = createCanvas(size);
  ctx.clearRect(0, 0, size, size);

  const half = size / 2;
  const g = ctx.createRadialGradient(half, half, 0, half, half, half);
  g.addColorStop(0, 'rgba(255, 250, 232, 1)');
  g.addColorStop(0.24, 'rgba(255, 214, 142, 0.72)');
  g.addColorStop(0.58, 'rgba(232, 152, 72, 0.22)');
  g.addColorStop(1, 'rgba(200, 110, 40, 0)');

  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  return finalizeTexture(canvas, true, false, anisotropy);
}

/**
 * 11. 淡金色撤离通路流动光带贴图（克制方向感，仅作玩法引导）
 */
function buildWithdrawRibbonTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const { canvas, ctx } = createCanvas(size);
  ctx.clearRect(0, 0, size, size);

  // Soft edge-faded longitudinal band
  const bandGrad = ctx.createLinearGradient(0, 0, size, 0);
  bandGrad.addColorStop(0, 'rgba(232, 204, 134, 0)');
  bandGrad.addColorStop(0.18, 'rgba(232, 204, 134, 0.22)');
  bandGrad.addColorStop(0.5, 'rgba(244, 219, 156, 0.34)');
  bandGrad.addColorStop(0.82, 'rgba(232, 204, 134, 0.22)');
  bandGrad.addColorStop(1, 'rgba(232, 204, 134, 0)');
  ctx.fillStyle = bandGrad;
  ctx.fillRect(0, 0, size, size);

  // Subtle flowing chevron arrows pointing along +V (toward SW evacuation exit)
  ctx.strokeStyle = 'rgba(252, 234, 178, 0.78)';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const cy of [64, 192]) {
    ctx.beginPath();
    ctx.moveTo(size * 0.28, cy + 24);
    ctx.lineTo(size * 0.5, cy - 22);
    ctx.lineTo(size * 0.72, cy + 24);
    ctx.stroke();
  }

  return finalizeTexture(canvas, true, true, anisotropy);
}

let cachedTextures: AssetTextureSet | null = null;

export function getAssetTextures(maxAnisotropy = 8): AssetTextureSet {
  if (cachedTextures) return cachedTextures;
  const aniso = Math.max(1, Math.min(8, maxAnisotropy));

  const terrain = buildTerrainMaps(aniso);
  cachedTextures = {
    mingArmor: buildMingArmorMaps(aniso),
    mingCloth: buildMingClothMaps(aniso),
    jinArmor: buildJinArmorMaps(aniso),
    darkIron: buildDarkIronMaps(aniso),
    woodBark: buildWoodBarkMaps(aniso),
    woodPolished: buildPolishedWoodMaps(aniso),
    canvasTent: buildCanvasTentMaps(aniso),
    leather: buildLeatherMaps(aniso),
    terrainDiffuse: terrain.diffuse,
    terrainBump: terrain.bump,
    terrainRoughness: terrain.roughness,
    gneissRock: buildGneissRockMaps(aniso),
    riverCobble: buildRiverCobbleMaps(aniso),
    earlySpringOakTwigs: buildEarlySpringOakTwigs(aniso),
    dryGrassTuft: buildDryGrassTuft(aniso),
    deciduousFoliage: buildDeciduousFoliage(aniso),
    pineFoliage: buildPineFoliage(aniso),
    smokeSprite: buildSmokeSprite(aniso),
    glowSprite: buildGlowSprite(aniso),
    withdrawRibbon: buildWithdrawRibbonTexture(aniso),
  };

  return cachedTextures;
}
