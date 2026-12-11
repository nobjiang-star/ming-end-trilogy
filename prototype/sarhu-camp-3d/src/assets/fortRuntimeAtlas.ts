/**
 * 工事合批运行时颜色图集：多槽独立 atlas 拼成一张，并重映射 UV，
 * 避免 BatchedMesh 单材质误用第一槽图集导致采到黑色空白。
 * 不改 public/models 源 GLB。
 */
import * as THREE from 'three';

/** 工事合批强制 FrontSide，减轻共面双面 Z-fighting（初版待测，可用开关回退） */
export const FORT_BATCH_FORCE_FRONT_SIDE = true;

export interface AtlasCell {
  readonly index: number;
  readonly col: number;
  readonly row: number;
  readonly cols: number;
  readonly rows: number;
  /** atlas UV 矩形 [u0,v0]→[u1,v1]，v 与源贴图 flipY=false 一致 */
  readonly u0: number;
  readonly v0: number;
  readonly u1: number;
  readonly v1: number;
}

export interface StitchedColorAtlas {
  readonly texture: THREE.Texture;
  readonly cells: readonly AtlasCell[];
  readonly cols: number;
  readonly rows: number;
  readonly cellSize: number;
  /** 是否新建了 canvas 纹理（调用方 dispose 时需释放） */
  readonly owned: boolean;
}

function nextPow2(n: number): number {
  let v = 1;
  while (v < n) v <<= 1;
  return v;
}

function gridDims(count: number): { cols: number; rows: number } {
  const cols = Math.max(1, Math.ceil(Math.sqrt(count)));
  const rows = Math.max(1, Math.ceil(count / cols));
  return { cols, rows };
}

function getDrawableImage(
  tex: THREE.Texture | null | undefined,
): CanvasImageSource | null {
  if (!tex) return null;
  const img = tex.image as unknown;
  if (!img) return null;
  // HTMLImageElement / HTMLCanvasElement / ImageBitmap / OffscreenCanvas
  if (typeof (img as { width?: number }).width === 'number') {
    return img as CanvasImageSource;
  }
  return null;
}

function createDrawCanvas(
  width: number,
  height: number,
): { canvas: HTMLCanvasElement | OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D } | null {
  // 浏览器优先 HTMLCanvasElement，Three CanvasTexture 兼容最好
  const doc = (globalThis as { document?: Document }).document;
  if (doc?.createElement) {
    const canvas = doc.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: false });
    if (ctx) return { canvas, ctx };
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: false });
    if (ctx) return { canvas, ctx };
  }
  return null;
}

/**
 * 将源 UV（可有 tile）映射进 atlas 格子。导出供单测。
 * newU = (col + fract(u)) / cols
 * newV = (row + fract(v)) / rows
 */
export function remapUvComponentToAtlasCell(
  u: number,
  v: number,
  cell: Pick<AtlasCell, 'col' | 'row' | 'cols' | 'rows'>,
): { u: number; v: number } {
  const fu = u - Math.floor(u);
  const fv = v - Math.floor(v);
  // 贴到格子内侧 1px 等效边距（相对格宽），减轻线性过滤采到邻格/黑边
  const insetU = 0.5 / Math.max(1, cell.cols * 512);
  const insetV = 0.5 / Math.max(1, cell.rows * 512);
  const uPad = insetU * cell.cols; // 在格内 [0,1] 空间的 inset
  const vPad = insetV * cell.rows;
  const fu2 = uPad + fu * (1 - 2 * uPad);
  const fv2 = vPad + fv * (1 - 2 * vPad);
  return {
    u: (cell.col + fu2) / cell.cols,
    v: (cell.row + fv2) / cell.rows,
  };
}

/** 就地重映射 geometry 的 uv 属性到指定 atlas 格 */
export function remapGeometryUvToAtlasCell(
  geometry: THREE.BufferGeometry,
  cell: Pick<AtlasCell, 'col' | 'row' | 'cols' | 'rows'>,
): void {
  const uv = geometry.getAttribute('uv');
  if (!uv || uv.itemSize < 2) return;
  const arr = uv.array as Float32Array | number[];
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    const mapped = remapUvComponentToAtlasCell(u, v, cell);
    // 写回：兼容 Interleaved / BufferAttribute
    if (typeof (uv as THREE.BufferAttribute).setXY === 'function') {
      (uv as THREE.BufferAttribute).setXY(i, mapped.u, mapped.v);
    } else {
      arr[i * uv.itemSize] = mapped.u;
      arr[i * uv.itemSize + 1] = mapped.v;
    }
  }
  uv.needsUpdate = true;
}

function buildCell(index: number, cols: number, rows: number): AtlasCell {
  const col = index % cols;
  const row = Math.floor(index / cols);
  return {
    index,
    col,
    row,
    cols,
    rows,
    u0: col / cols,
    v0: row / rows,
    u1: (col + 1) / cols,
    v1: (row + 1) / rows,
  };
}

/**
 * 把多张颜色贴图拼成一张运行时 atlas（sRGB，flipY=false 对齐 glTF）。
 * 若仅一张有效贴图或全部同一 uuid，直接复用，owned=false。
 * 无 canvas 环境时返回 null（调用方回退）。
 */
export function stitchColorMapsToAtlas(
  maps: readonly (THREE.Texture | null | undefined)[],
  options?: { cellSize?: number; label?: string },
): StitchedColorAtlas | null {
  const list = maps.map((m) => m ?? null);
  if (list.length === 0) return null;

  const nonNull = list.filter((m): m is THREE.Texture => Boolean(m));
  if (nonNull.length === 0) return null;

  const uniqueIds = new Set(nonNull.map((t) => t.uuid));
  const { cols, rows } = gridDims(list.length);
  const cells = list.map((_, i) => buildCell(i, cols, rows));

  // 全部同一张贴图：无需拼，但多槽仍要 UV 格映射时不能直接复用——
  // 若所有槽 map 相同，UV 已正确，直接返回该贴图且 cells 仅作占位；调用方应跳过 remap。
  if (uniqueIds.size === 1 && nonNull.length === list.length) {
    return {
      texture: nonNull[0],
      cells,
      cols,
      rows,
      cellSize: 0,
      owned: false,
    };
  }

  // 探测源分辨率
  let srcSize = options?.cellSize ?? 0;
  for (const t of nonNull) {
    const img = getDrawableImage(t);
    if (img && 'width' in img && typeof img.width === 'number' && img.width > 0) {
      srcSize = Math.max(srcSize, img.width, (img as { height?: number }).height ?? 0);
    }
  }
  if (srcSize <= 0) srcSize = 1024;
  // 限制：2x2×1024=2048；4 槽足够。过大则压到 1024/格。
  const cellSize = Math.min(1024, nextPow2(srcSize));
  const atlasW = cellSize * cols;
  const atlasH = cellSize * rows;

  const surface = createDrawCanvas(atlasW, atlasH);
  if (!surface) {
    console.info(
      `[fort-atlas] ${options?.label ?? 'batch'}: no canvas, cannot stitch ${list.length} maps`,
    );
    return null;
  }

  const { canvas, ctx } = surface;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, atlasW, atlasH);

  for (let i = 0; i < list.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const dx = col * cellSize;
    const dy = row * cellSize;
    const tex = list[i];
    const img = getDrawableImage(tex);
    if (img) {
      try {
        ctx.drawImage(img, dx, dy, cellSize, cellSize);
      } catch {
        ctx.fillStyle = '#a09080';
        ctx.fillRect(dx, dy, cellSize, cellSize);
      }
    } else {
      ctx.fillStyle = '#a09080';
      ctx.fillRect(dx, dy, cellSize, cellSize);
    }
  }

  let texture: THREE.Texture;
  if (typeof HTMLCanvasElement !== 'undefined' && canvas instanceof HTMLCanvasElement) {
    texture = new THREE.CanvasTexture(canvas);
  } else {
    // OffscreenCanvas → ImageBitmap / canvas texture via convert
    texture = new THREE.CanvasTexture(canvas as unknown as HTMLCanvasElement);
  }
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  if (nonNull[0]?.anisotropy) {
    texture.anisotropy = nonNull[0].anisotropy;
  }

  return {
    texture,
    cells,
    cols,
    rows,
    cellSize,
    owned: true,
  };
}

/**
 * 若 atlas 由多张不同贴图拼成，则对各几何重映射 UV。
 * 同图复用时跳过 remap（owned=false 且 unique）。
 */
export function applyAtlasCellsToGeometries(
  geometries: readonly THREE.BufferGeometry[],
  atlas: StitchedColorAtlas,
  sourceMaps: readonly (THREE.Texture | null | undefined)[],
): void {
  const nonNull = sourceMaps.filter((m): m is THREE.Texture => Boolean(m));
  const unique = new Set(nonNull.map((t) => t.uuid));
  const skipRemap = !atlas.owned && unique.size <= 1 && nonNull.length === sourceMaps.length;
  if (skipRemap) return;

  for (let i = 0; i < geometries.length; i++) {
    const cell = atlas.cells[i] ?? atlas.cells[atlas.cells.length - 1];
    if (!cell || !geometries[i]) continue;
    remapGeometryUvToAtlasCell(geometries[i], cell);
  }
}

export function resolveFortBatchSide(sourceSide: THREE.Side): THREE.Side {
  return FORT_BATCH_FORCE_FRONT_SIDE ? THREE.FrontSide : sourceSide;
}
