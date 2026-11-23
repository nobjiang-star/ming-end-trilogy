/**
 * 模块：formations（360x360 雪寒山河七兵种编队、木栅/冰河双渡口寻路与零 GC 空间哈希避让）
 * 依据：ADR-021 / ADR-022（与 Unity 正式工程 SarhuFormations.cs 完全对齐）
 */
import {
  WORLD,
  getNorthFordCenter,
  getSouthFordCenter,
  isCavalryUnit,
  isDeepWater,
  isInCampZone,
  isInForestZone,
  isInRiverFord,
  isOnWithdrawalPath,
  sampleRiverCenterX,
  sampleRiverHalfWidth,
  sampleRiverSignedDist,
  sampleTerrainHeight,
  sampleTerrainSlope,
  type Faction,
  type OrderState,
  type SquadCommand,
  type UnitType,
  type Vec2,
} from '../shared/contracts';

export interface FormationSlot {
  x: number;
  z: number;
  rank: number;
  file: number;
}

export interface SeparationBody {
  id: string;
  index: number;
  x: number;
  z: number;
  alive: boolean;
  faction: Faction;
  inMelee: boolean;
  isCavalry: boolean;
}

export interface SquadMoveTarget {
  x: number;
  z: number;
  facing: number;
}

export interface CohesionSample {
  x: number;
  z: number;
  slotX: number;
  slotZ: number;
  alive: boolean;
}

export interface GatePoint {
  name: 'nne' | 'ese' | 'sw';
  angle: number;
  inner: Vec2;
  center: Vec2;
  outer: Vec2;
}

export interface FormationParams {
  count: number;
  centerX: number;
  centerZ: number;
  facing: number;
  unitType: UnitType;
  command: SquadCommand;
  orderState: OrderState;
  slope: number;
  inForest: boolean;
}

const TWO_PI = Math.PI * 2;
const WORLD_MARGIN = 8.0;
const PALISADE_HALF_THICKNESS = 1.45;
const GATE_GUIDE_OFFSET = 6.5;
const SAFE_EPS = 1e-4;
const MAX_TRAVERSABLE_SLOPE = 0.85;

// ==================== 181x181 (2m 分辨率) 静态坡度/林缘/绝壁缓存 ====================
const CACHE_DIM = 181;
const CACHE_STEP = 2.0;
const INV_CACHE_STEP = 0.5;
const cachedSlope = new Float32Array(CACHE_DIM * CACHE_DIM);
const cachedFlags = new Uint8Array(CACHE_DIM * CACHE_DIM); // bit0=inForest, bit1=highCliff
let terrainCacheBuilt = false;

function ensureTerrainCache(): void {
  if (terrainCacheBuilt) return;
  terrainCacheBuilt = true;
  const half = WORLD.half;
  for (let iz = 0; iz < CACHE_DIM; iz++) {
    const z = -half + iz * CACHE_STEP;
    const row = iz * CACHE_DIM;
    for (let ix = 0; ix < CACHE_DIM; ix++) {
      const x = -half + ix * CACHE_STEP;
      const slope = sampleTerrainSlope(x, z);
      cachedSlope[row + ix] = slope;
      let flags = 0;
      if (isInForestZone(x, z)) flags |= 1;
      if (slope > 1.25 && sampleTerrainHeight(x, z) > 24) flags |= 2;
      cachedFlags[row + ix] = flags;
    }
  }
}

export function fastSampleSlope(x: number, z: number): number {
  ensureTerrainCache();
  if (Number.isNaN(x) || Number.isNaN(z)) return 0;
  const gx = clamp((x + WORLD.half) * INV_CACHE_STEP, 0, CACHE_DIM - 1.001);
  const gz = clamp((z + WORLD.half) * INV_CACHE_STEP, 0, CACHE_DIM - 1.001);
  const ix = gx | 0;
  const iz = gz | 0;
  const fx = gx - ix;
  const fz = gz - iz;
  const idx = iz * CACHE_DIM + ix;
  const s00 = cachedSlope[idx];
  const s10 = cachedSlope[idx + 1];
  const s01 = cachedSlope[idx + CACHE_DIM];
  const s11 = cachedSlope[idx + CACHE_DIM + 1];
  const a = s00 + (s10 - s00) * fx;
  const b = s01 + (s11 - s01) * fx;
  return a + (b - a) * fz;
}

export function fastIsInForest(x: number, z: number): boolean {
  ensureTerrainCache();
  if (Number.isNaN(x) || Number.isNaN(z)) return false;
  const ix = clamp(Math.round((x + WORLD.half) * INV_CACHE_STEP), 0, CACHE_DIM - 1) | 0;
  const iz = clamp(Math.round((z + WORLD.half) * INV_CACHE_STEP), 0, CACHE_DIM - 1) | 0;
  return (cachedFlags[iz * CACHE_DIM + ix] & 1) !== 0;
}

function fastIsHighCliff(x: number, z: number): boolean {
  ensureTerrainCache();
  if (Number.isNaN(x) || Number.isNaN(z)) return false;
  const ix = clamp(Math.round((x + WORLD.half) * INV_CACHE_STEP), 0, CACHE_DIM - 1) | 0;
  const iz = clamp(Math.round((z + WORLD.half) * INV_CACHE_STEP), 0, CACHE_DIM - 1) | 0;
  return (cachedFlags[iz * CACHE_DIM + ix] & 2) !== 0;
}

// ==================== 零 GC O(N) 空间哈希网格 ====================

export class SpatialSeparationGrid {
  public static readonly CELL_SIZE = 4.2;
  private static readonly INV_CELL_SIZE = 1 / 4.2;
  private static readonly GRID_DIM = 92; // 92 * 4.2 = 386.4m > 360m
  private static readonly TOTAL_CELLS = 92 * 92;
  private static readonly ORIGIN_OFFSET = 92 * 4.2 * 0.5;

  private readonly cellHeads = new Int32Array(SpatialSeparationGrid.TOTAL_CELLS);
  private nextIndices = new Int32Array(4096);
  private readonly touchedCells = new Int32Array(SpatialSeparationGrid.TOTAL_CELLS);
  private touchedCount = 0;

  constructor() {
    this.cellHeads.fill(-1);
  }

  public clear(): void {
    for (let i = 0; i < this.touchedCount; i++) {
      this.cellHeads[this.touchedCells[i]] = -1;
    }
    this.touchedCount = 0;
  }

  public build(bodies: readonly SeparationBody[]): void {
    this.clear();
    const count = bodies.length;
    if (count > this.nextIndices.length) {
      this.nextIndices = new Int32Array(Math.max(count, this.nextIndices.length * 2));
    }

    for (let i = 0; i < count; i++) {
      const b = bodies[i];
      if (!b.alive) {
        this.nextIndices[i] = -1;
        continue;
      }
      const cx = this.coordToCell(b.x);
      const cz = this.coordToCell(b.z);
      const cellIdx = cz * SpatialSeparationGrid.GRID_DIM + cx;
      const head = this.cellHeads[cellIdx];
      if (head === -1 && this.touchedCount < this.touchedCells.length) {
        this.touchedCells[this.touchedCount++] = cellIdx;
      }
      this.nextIndices[i] = head;
      this.cellHeads[cellIdx] = i;
    }
  }

  /** O(1) 邻域索敌（返回最近的敌方存活索引与距离；若无返回 -1） */
  public findNearestEnemyIndex(
    x: number,
    z: number,
    selfFaction: Faction,
    maxRange: number,
    bodies: readonly SeparationBody[],
  ): { index: number; dist: number } {
    const count = bodies.length;
    if (count === 0) return { index: -1, dist: Infinity };

    const baseCx = this.coordToCell(x);
    const baseCz = this.coordToCell(z);
    const cellSpan = Math.max(1, Math.ceil(maxRange * SpatialSeparationGrid.INV_CELL_SIZE));

    const minCx = Math.max(0, baseCx - cellSpan);
    const maxCx = Math.min(SpatialSeparationGrid.GRID_DIM - 1, baseCx + cellSpan);
    const minCz = Math.max(0, baseCz - cellSpan);
    const maxCz = Math.min(SpatialSeparationGrid.GRID_DIM - 1, baseCz + cellSpan);

    let bestIdx = -1;
    let bestDistSq = maxRange * maxRange;

    for (let cz = minCz; cz <= maxCz; cz++) {
      const rowOffset = cz * SpatialSeparationGrid.GRID_DIM;
      for (let cx = minCx; cx <= maxCx; cx++) {
        let idx = this.cellHeads[rowOffset + cx];
        while (idx !== -1) {
          const other = bodies[idx];
          const curIdx = idx;
          idx = this.nextIndices[idx];

          if (!other.alive || other.faction === selfFaction) continue;
          const dx = other.x - x;
          const dz = other.z - z;
          if (Math.abs(dx) > maxRange || Math.abs(dz) > maxRange) continue;
          const dSq = dx * dx + dz * dz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestIdx = curIdx;
          }
        }
      }
    }

    return {
      index: bestIdx,
      dist: bestIdx !== -1 ? Math.sqrt(bestDistSq) : Infinity,
    };
  }

  public computeSeparationForceInto(
    self: SeparationBody,
    bodies: readonly SeparationBody[],
    outForce: Vec2,
    infantryAllyRadius = 1.28,
    infantryEnemyRadius = 1.05,
    cavalryAllyRadius = 2.15,
    cavalryEnemyRadius = 1.85,
  ): void {
    outForce.x = 0;
    outForce.z = 0;
    if (bodies.length === 0) return;

    const baseCx = this.coordToCell(self.x);
    const baseCz = this.coordToCell(self.z);
    const minCx = baseCx > 0 ? baseCx - 1 : 0;
    const maxCx = baseCx < SpatialSeparationGrid.GRID_DIM - 1 ? baseCx + 1 : SpatialSeparationGrid.GRID_DIM - 1;
    const minCz = baseCz > 0 ? baseCz - 1 : 0;
    const maxCz = baseCz < SpatialSeparationGrid.GRID_DIM - 1 ? baseCz + 1 : SpatialSeparationGrid.GRID_DIM - 1;

    let fx = 0;
    let fz = 0;
    let checkedNeighbors = 0;
    const MAX_NEIGHBORS = 10;

    for (let cz = minCz; cz <= maxCz; cz++) {
      const rowOffset = cz * SpatialSeparationGrid.GRID_DIM;
      for (let cx = minCx; cx <= maxCx; cx++) {
        let idx = this.cellHeads[rowOffset + cx];
        while (idx !== -1) {
          const other = bodies[idx];
          idx = this.nextIndices[idx];

          const isSelf = self.index >= 0 ? other.index === self.index : other.id === self.id;
          if (!other.alive || isSelf) continue;

          const sameFaction = other.faction === self.faction;
          let minDist: number;
          if (self.isCavalry && other.isCavalry) {
            minDist = sameFaction ? cavalryAllyRadius : cavalryEnemyRadius;
          } else if (self.isCavalry || other.isCavalry) {
            minDist = sameFaction
              ? (cavalryAllyRadius + infantryAllyRadius) * 0.5
              : (cavalryEnemyRadius + infantryEnemyRadius) * 0.5;
          } else {
            minDist = sameFaction ? infantryAllyRadius : infantryEnemyRadius;
          }

          const dx = self.x - other.x;
          const dz = self.z - other.z;
          if (Math.abs(dx) >= minDist || Math.abs(dz) >= minDist) continue;

          const distSq = dx * dx + dz * dz;
          if (distSq >= minDist * minDist) continue;

          const selfBeforeOther =
            self.index >= 0 && other.index >= 0 ? self.index < other.index : self.id < other.id;

          if (distSq < 0.0004) {
            const hash = selfBeforeOther ? 1 : -1;
            fx += hash * 1.45;
            fz += -hash * 0.85;
            if (++checkedNeighbors >= MAX_NEIGHBORS) break;
            continue;
          }

          const dist = Math.sqrt(distSq);
          const overlap = (minDist - dist) / minDist;
          const invDist = 1 / dist;
          const nx = dx * invDist;
          const nz = dz * invDist;

          let weight = sameFaction ? 2.65 : self.inMelee ? 1.5 : 2.15;
          if (self.isCavalry && !other.isCavalry && !sameFaction) {
            weight *= 0.72;
          }

          fx += nx * overlap * weight;
          fz += nz * overlap * weight;

          if (sameFaction && overlap > 0.35) {
            const sign = selfBeforeOther ? 1 : -1;
            fx += -nz * overlap * 0.38 * sign;
            fz += nx * overlap * 0.38 * sign;
          }

          if (++checkedNeighbors >= MAX_NEIGHBORS) break;
        }
        if (checkedNeighbors >= MAX_NEIGHBORS) break;
      }
      if (checkedNeighbors >= MAX_NEIGHBORS) break;
    }

    const mag = hypot(fx, fz);
    const MAX_FORCE = 3.8;
    if (mag > MAX_FORCE && mag > 1e-4) {
      const s = MAX_FORCE / mag;
      fx *= s;
      fz *= s;
    }
    outForce.x = fx;
    outForce.z = fz;
  }

  private coordToCell(coord: number): number {
    if (Number.isNaN(coord) || !Number.isFinite(coord)) return SpatialSeparationGrid.GRID_DIM >> 1;
    const c = Math.floor((coord + SpatialSeparationGrid.ORIGIN_OFFSET) * SpatialSeparationGrid.INV_CELL_SIZE);
    if (c < 0) return 0;
    if (c >= SpatialSeparationGrid.GRID_DIM) return SpatialSeparationGrid.GRID_DIM - 1;
    return c;
  }
}

// ==================== 木栅常数与三大营口 ====================

let palisadeMinRadius = WORLD.campRadius - 1.0;
let palisadeMaxRadius = WORLD.campRadius;
let palisadeRingRadius = WORLD.campRadius;

if (WORLD.palisadeArcs.length > 0) {
  let minR = Infinity;
  let maxR = -Infinity;
  let sumR = 0;
  for (const arc of WORLD.palisadeArcs) {
    if (arc.radius < minR) minR = arc.radius;
    if (arc.radius > maxR) maxR = arc.radius;
    sumR += arc.radius;
  }
  palisadeMinRadius = minR;
  palisadeMaxRadius = maxR;
  palisadeRingRadius = sumR / WORLD.palisadeArcs.length;
}

function makeGate(name: GatePoint['name'], angle: number, rMid: number): GatePoint {
  const cx = WORLD.campCenter.x;
  const cz = WORLD.campCenter.z;
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  return {
    name,
    angle,
    inner: { x: cx + (rMid - GATE_GUIDE_OFFSET) * ca, z: cz + (rMid - GATE_GUIDE_OFFSET) * sa },
    center: { x: cx + rMid * ca, z: cz + rMid * sa },
    outer: { x: cx + (rMid + GATE_GUIDE_OFFSET) * ca, z: cz + (rMid + GATE_GUIDE_OFFSET) * sa },
  };
}

export const CAMP_GATES: readonly GatePoint[] = (() => {
  const arcs = WORLD.palisadeArcs;
  const nneAngle = (arcs[0].endAngle + arcs[1].startAngle) * 0.5;
  const nneRadius = (arcs[0].radius + arcs[1].radius) * 0.5;
  const eseAngle = (arcs[1].endAngle + arcs[2].startAngle) * 0.5;
  const eseRadius = (arcs[1].radius + arcs[2].radius) * 0.5;

  const wp0 = WORLD.withdrawalWaypoints[0] ?? WORLD.evacZone;
  const toWithdraw = Math.atan2(wp0.z - WORLD.campCenter.z, wp0.x - WORLD.campCenter.x);
  const gapStart = arcs[2].endAngle + 0.16;
  const gapEnd = arcs[0].startAngle + TWO_PI - 0.16;
  const unwrapped = toWithdraw < 0 ? toWithdraw + TWO_PI : toWithdraw;
  const swAngle = normalizeAngle(clamp(unwrapped, gapStart, gapEnd));
  const swRadius = (arcs[2].radius + arcs[0].radius) * 0.5;

  return [
    makeGate('nne', nneAngle, nneRadius),
    makeGate('ese', eseAngle, eseRadius),
    makeGate('sw', swAngle, swRadius),
  ];
})();

// ==================== 基础数学与角度工具 ====================

export function clamp(v: number, min: number, max: number): number {
  if (Number.isNaN(v)) return min;
  return v < min ? min : v > max ? max : v;
}

export function hypot(dx: number, dz: number): number {
  const sq = dx * dx + dz * dz;
  if (sq <= 0 || Number.isNaN(sq)) return 0;
  return Math.sqrt(sq);
}

export function safeAtan2(x: number, z: number, fallback = 0): number {
  if (Number.isNaN(x) || Number.isNaN(z) || (Math.abs(x) < 1e-6 && Math.abs(z) < 1e-6)) {
    return normalizeAngle(fallback);
  }
  return normalizeAngle(Math.atan2(x, z));
}

export function normalizeAngle(angle: number): number {
  if (Number.isNaN(angle) || !Number.isFinite(angle)) return 0;
  let a = angle % TWO_PI;
  if (a > Math.PI) a -= TWO_PI;
  else if (a <= -Math.PI) a += TWO_PI;
  return a;
}

export function angleDiff(from: number, to: number): number {
  return normalizeAngle(to - from);
}

export function lerpAngle(from: number, to: number, maxStep: number): number {
  if (Number.isNaN(maxStep) || maxStep <= 0) return normalizeAngle(from);
  const diff = angleDiff(from, to);
  if (Math.abs(diff) <= maxStep) return normalizeAngle(to);
  return normalizeAngle(from + (diff >= 0 ? maxStep : -maxStep));
}

export function clampToWorld(x: number, z: number): Vec2 {
  const lim = WORLD.half - WORLD_MARGIN;
  return {
    x: clamp(x, -lim, lim),
    z: clamp(z, -lim, lim),
  };
}

function slotJitter(index: number, seed: number): number {
  const s = Math.sin(index * 19.37 + seed * 73.13) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

function isAngleInArc(angle: number, startAngle: number, endAngle: number, padRad: number): boolean {
  const a = normalizeAngle(angle);
  return a >= startAngle - padRad && a <= endAngle + padRad;
}

// ==================== 木栅碰撞、冰河渡口与安全地形判定 ====================

export function isInFordApproachCorridor(x: number, z: number): boolean {
  if (hypot(x - WORLD.northPassCenter.x, z - WORLD.northPassCenter.z) <= 34) {
    return true;
  }
  const bankDist = sampleRiverSignedDist(x, z);
  if (bankDist > 34) return false;
  return (
    Math.abs(z - WORLD.northFordZ) <= WORLD.northFordHalfLen + 11 ||
    Math.abs(z - WORLD.southFordZ) <= WORLD.southFordHalfLen + 12
  );
}

export function isTraversableTarget(x: number, z: number): boolean {
  if (Number.isNaN(x) || Number.isNaN(z)) return false;
  const lim = WORLD.half - WORLD_MARGIN;
  if (Math.abs(x) > lim || Math.abs(z) > lim) return false;
  if (isDeepWater(x, z)) return false;
  if (
    isInCampZone(x, z) ||
    isInRiverFord(x, z) ||
    isInFordApproachCorridor(x, z) ||
    isOnWithdrawalPath(x, z)
  ) {
    return true;
  }
  return fastSampleSlope(x, z) <= MAX_TRAVERSABLE_SLOPE;
}

export function isBlockedByPalisade(x: number, z: number, extraMargin = 0): boolean {
  const dx = x - WORLD.campCenter.x;
  const dz = z - WORLD.campCenter.z;
  const r = hypot(dx, dz);
  const checkPad = PALISADE_HALF_THICKNESS + extraMargin + 2.5;
  if (r < palisadeMinRadius - checkPad || r > palisadeMaxRadius + checkPad) return false;

  const angle = Math.atan2(dz, dx);
  const thick = PALISADE_HALF_THICKNESS + extraMargin;
  for (const arc of WORLD.palisadeArcs) {
    if (Math.abs(r - arc.radius) <= thick && isAngleInArc(angle, arc.startAngle, arc.endAngle, 0.02)) {
      return true;
    }
  }
  return false;
}

export function resolvePalisadeCollision(
  x: number,
  z: number,
  prevX: number,
  prevZ: number,
  extraMargin = 0.25,
): Vec2 {
  let pos = clampToWorld(x, z);

  // 1. 木栅径向推出
  const cx = WORLD.campCenter.x;
  const cz = WORLD.campCenter.z;
  const dx = pos.x - cx;
  const dz = pos.z - cz;
  const r = hypot(dx, dz);
  const checkPad = PALISADE_HALF_THICKNESS + extraMargin + 3.0;

  if (r >= palisadeMinRadius - checkPad && r <= palisadeMaxRadius + checkPad && r > SAFE_EPS) {
    const angle = Math.atan2(dz, dx);
    const thick = PALISADE_HALF_THICKNESS + extraMargin;
    for (const arc of WORLD.palisadeArcs) {
      if (Math.abs(r - arc.radius) <= thick && isAngleInArc(angle, arc.startAngle, arc.endAngle, 0.015)) {
        const prevR = hypot(prevX - cx, prevZ - cz);
        const pushInside = prevR < arc.radius;
        const targetR = pushInside ? arc.radius - thick - 0.08 : arc.radius + thick + 0.08;
        const invR = 1 / r;
        pos = clampToWorld(cx + dx * invR * targetR, cz + dz * invR * targetR);
        break;
      }
    }
  }

  // 2. 深水河道防坠入
  if (isDeepWater(pos.x, pos.z)) {
    const riverX = sampleRiverCenterX(pos.z);
    const halfW = sampleRiverHalfWidth(pos.z);
    const prevRiverX = sampleRiverCenterX(prevZ);
    const bankSign = prevX < prevRiverX ? -1 : 1;
    const safeX = riverX + bankSign * (halfW + 0.6);
    pos = clampToWorld(safeX, pos.z);
    if (isDeepWater(pos.x, pos.z)) {
      pos = clampToWorld(prevX, prevZ);
    }
  }

  // 3. 外围高山绝壁阻挡
  if (
    fastIsHighCliff(pos.x, pos.z) &&
    !isInCampZone(pos.x, pos.z) &&
    !isInFordApproachCorridor(pos.x, pos.z) &&
    !isOnWithdrawalPath(pos.x, pos.z)
  ) {
    const slope = fastSampleSlope(pos.x, pos.z);
    const prevSlope = fastSampleSlope(prevX, prevZ);
    if (slope > prevSlope) {
      pos = clampToWorld(prevX, prevZ);
    }
  }

  return pos;
}

export function nudgeOutOfPalisade(x: number, z: number, extraMargin = 0.6): Vec2 {
  const pos = clampToWorld(x, z);
  const cx = WORLD.campCenter.x;
  const cz = WORLD.campCenter.z;
  const dx = pos.x - cx;
  const dz = pos.z - cz;
  const r = hypot(dx, dz);
  const checkPad = PALISADE_HALF_THICKNESS + extraMargin + 3.0;
  if (r < palisadeMinRadius - checkPad || r > palisadeMaxRadius + checkPad || r < SAFE_EPS) {
    return pos;
  }

  const angle = Math.atan2(dz, dx);
  const thick = PALISADE_HALF_THICKNESS + extraMargin;
  for (const arc of WORLD.palisadeArcs) {
    if (Math.abs(r - arc.radius) <= thick && isAngleInArc(angle, arc.startAngle, arc.endAngle, 0.03)) {
      const targetR = r < arc.radius ? arc.radius - thick - 0.5 : arc.radius + thick + 0.5;
      const invR = 1 / r;
      return clampToWorld(cx + dx * invR * targetR, cz + dz * invR * targetR);
    }
  }
  return pos;
}

const NUDGE_RADII = [3.5, 7.5, 13.0, 20.0];

export function nudgeToSafeTerrain(x: number, z: number, extraPalisadeMargin = 0.6): Vec2 {
  let p = nudgeOutOfPalisade(x, z, extraPalisadeMargin);

  if (isDeepWater(p.x, p.z)) {
    const riverX = sampleRiverCenterX(p.z);
    const halfW = sampleRiverHalfWidth(p.z);
    const side = p.x < riverX ? -1 : 1;
    p = clampToWorld(riverX + side * (halfW + 3.8), p.z);
  }

  if (isTraversableTarget(p.x, p.z) && !isBlockedByPalisade(p.x, p.z, extraPalisadeMargin * 0.5)) {
    return p;
  }

  const dirs = 12;
  for (let ri = 0; ri < NUDGE_RADII.length; ri++) {
    const rad = NUDGE_RADII[ri];
    for (let di = 0; di < dirs; di++) {
      const ang = (TWO_PI * di) / dirs;
      const cand = clampToWorld(p.x + Math.cos(ang) * rad, p.z + Math.sin(ang) * rad);
      if (isTraversableTarget(cand.x, cand.z) && !isBlockedByPalisade(cand.x, cand.z, extraPalisadeMargin * 0.5)) {
        return cand;
      }
    }
  }

  const fallback = p.x < sampleRiverCenterX(p.z) ? WORLD.campCenter : getNorthFordCenter();
  for (let step = 1; step <= 6; step++) {
    const t = step / 6;
    const cx = p.x + (fallback.x - p.x) * t;
    const cz = p.z + (fallback.z - p.z) * t;
    if (isTraversableTarget(cx, cz)) return { x: cx, z: cz };
  }

  return p;
}

export function steerAroundPalisade(
  fromX: number,
  fromZ: number,
  targetX: number,
  targetZ: number,
): Vec2 {
  const cx = WORLD.campCenter.x;
  const cz = WORLD.campCenter.z;
  const fromR = hypot(fromX - cx, fromZ - cz);
  const targetR = hypot(targetX - cx, targetZ - cz);

  const fromInside = fromR < palisadeRingRadius - 0.8;
  const targetInside = targetR < palisadeRingRadius - 0.8;

  if (fromInside === targetInside) {
    const midX = (fromX + targetX) * 0.5;
    const midZ = (fromZ + targetZ) * 0.5;
    if (!isBlockedByPalisade(midX, midZ, 0.9)) {
      return { x: targetX, z: targetZ };
    }
  }

  let blocked = false;
  const samples = 8;
  for (let i = 1; i < samples; i++) {
    const t = i / samples;
    const sx = fromX + (targetX - fromX) * t;
    const sz = fromZ + (targetZ - fromZ) * t;
    if (isBlockedByPalisade(sx, sz, 0.8)) {
      blocked = true;
      break;
    }
  }
  if (!blocked) {
    return { x: targetX, z: targetZ };
  }

  let bestGate = CAMP_GATES[0];
  let bestCost = Infinity;
  for (const gate of CAMP_GATES) {
    const cost =
      hypot(gate.center.x - fromX, gate.center.z - fromZ) +
      hypot(targetX - gate.center.x, targetZ - gate.center.z);
    if (cost < bestCost) {
      bestCost = cost;
      bestGate = gate;
    }
  }

  const distToGate = hypot(bestGate.center.x - fromX, bestGate.center.z - fromZ);
  if (distToGate > 5.8) {
    const entry = fromInside ? bestGate.inner : bestGate.outer;
    const distToEntry = hypot(entry.x - fromX, entry.z - fromZ);
    return distToEntry > 3.6 ? entry : bestGate.center;
  }

  return fromInside ? bestGate.outer : bestGate.inner;
}

export function steerAroundTerrain(
  fromX: number,
  fromZ: number,
  targetX: number,
  targetZ: number,
): Vec2 {
  const safeTarget = isTraversableTarget(targetX, targetZ)
    ? { x: targetX, z: targetZ }
    : nudgeToSafeTerrain(targetX, targetZ, 0.8);

  const totalDist = hypot(safeTarget.x - fromX, safeTarget.z - fromZ);
  if (totalDist < 1.5) return safeTarget;

  const samples = Math.max(8, Math.min(26, ((totalDist / 7.5) | 0) + 2));
  let crossesDeepWater = false;
  for (let i = 1; i < samples; i++) {
    const t = i / samples;
    const sx = fromX + (safeTarget.x - fromX) * t;
    const sz = fromZ + (safeTarget.z - fromZ) * t;
    if (isDeepWater(sx, sz)) {
      crossesDeepWater = true;
      break;
    }
  }

  let nextGoal = safeTarget;

  if (crossesDeepWater) {
    const northFord = getNorthFordCenter();
    const southFord = getSouthFordCenter();
    const northPass = WORLD.northPassCenter;

    const fromRiverX = sampleRiverCenterX(fromZ);
    const targetRiverX = sampleRiverCenterX(safeTarget.z);
    const fromWest = fromX < fromRiverX;
    const targetWest = safeTarget.x < targetRiverX;

    if (fromWest === targetWest) {
      const midZ = (fromZ + safeTarget.z) * 0.5;
      const midRiverX = sampleRiverCenterX(midZ);
      const midHalfW = sampleRiverHalfWidth(midZ);
      const bankSign = fromWest ? -1 : 1;
      nextGoal = nudgeToSafeTerrain(midRiverX + bankSign * (midHalfW + 12.0), midZ, 0.8);
    } else {
      const costN =
        hypot(northFord.x - fromX, northFord.z - fromZ) +
        hypot(safeTarget.x - northFord.x, safeTarget.z - northFord.z);
      const costS =
        hypot(southFord.x - fromX, southFord.z - fromZ) +
        hypot(safeTarget.x - southFord.x, safeTarget.z - southFord.z);
      const costP =
        hypot(northPass.x - fromX, northPass.z - fromZ) +
        hypot(safeTarget.x - northPass.x, safeTarget.z - northPass.z) +
        12;

      if (costP < costN && costP < costS) {
        const distToPass = hypot(northPass.x - fromX, northPass.z - fromZ);
        nextGoal = distToPass > 9.0 ? northPass : safeTarget;
      } else {
        const ford = costN <= costS ? northFord : southFord;
        const fordHalfW = sampleRiverHalfWidth(ford.z);
        const nearSign = fromWest ? -1 : 1;
        const farSign = -nearSign;

        const nearBank: Vec2 = { x: ford.x + nearSign * (fordHalfW + 6.0), z: ford.z };
        const farBank: Vec2 = { x: ford.x + farSign * (fordHalfW + 11.0), z: ford.z };

        const dzToFord = Math.abs(fromZ - ford.z);
        const alongNear = (fromX - ford.x) * nearSign;

        if (alongNear > fordHalfW + 1.5 && dzToFord > 8.5) {
          nextGoal = nearBank;
        } else if (alongNear > -(fordHalfW + 4.0)) {
          const safeCrossZ = clamp(fromZ, ford.z - 7.5, ford.z + 7.5);
          nextGoal = { x: farBank.x, z: safeCrossZ + (ford.z - safeCrossZ) * 0.5 };
        } else {
          nextGoal = safeTarget;
        }
      }
    }
  }

  return steerAroundPalisade(fromX, fromZ, nextGoal.x, nextGoal.z);
}

// ==================== 地形移速与编队松散度 ====================

export function computeTerrainSpeedFactor(
  x: number,
  z: number,
  slope: number,
  inForest: boolean,
  inFord: boolean,
  faction: Faction,
  unitType: UnitType,
): number {
  const safeSlope = Number.isNaN(slope) ? 0 : slope;
  const isCav = isCavalryUnit(unitType);

  if (isCav) {
    const slopePenalty = Math.max(0, safeSlope - 0.12) * 1.55;
    const slopeFactor = clamp(1 - slopePenalty, 0.56, 1.0);
    const forestFactor = inForest ? 0.66 : 1.0;
    const fordFactor = inFord ? 0.68 : 1.0;
    const pathBonus = !inForest && !inFord && isOnWithdrawalPath(x, z) ? 1.05 : 1.0;
    return clamp(slopeFactor * forestFactor * fordFactor * pathBonus, 0.36, 1.06);
  }

  const slopePenalty = Math.max(0, safeSlope - 0.11) * 1.3;
  const slopeFactor = clamp(1 - slopePenalty, 0.56, 1.0);
  const forestFactor = inForest ? (faction === 'laterjin' ? 0.9 : 0.8) : 1.0;
  const fordFactor = inFord ? 0.78 : 1.0;
  const pathBonus = !inForest && !inFord && isOnWithdrawalPath(x, z) ? 1.06 : 1.0;
  return clamp(slopeFactor * forestFactor * fordFactor * pathBonus, 0.42, 1.08);
}

export function computeFormationLooseness(
  command: SquadCommand,
  orderState: OrderState,
  slope: number,
  inForest: boolean,
): number {
  let factor = 1.0;
  if (command === 'HOLD_FORMATION') factor *= 0.86;
  else if (command === 'WITHDRAW') factor *= 1.12;

  if (orderState === 'SHAKEN') factor += 0.12;
  else if (orderState === 'WAVERING') factor += 0.28;
  else if (orderState === 'ROUTED') factor += 0.65;

  if (inForest) factor += 0.16;
  const safeSlope = Number.isNaN(slope) ? 0 : slope;
  if (safeSlope > 0.22) factor += Math.min(0.22, (safeSlope - 0.22) * 0.85);

  return clamp(factor, 0.8, 2.05);
}

// ==================== 七兵种编队槽位计算 ====================

export function computeFormationSlots(p: FormationParams, output: FormationSlot[] = []): FormationSlot[] {
  output.length = 0;
  if (p.count <= 0) return output;

  let looseness = computeFormationLooseness(p.command, p.orderState, p.slope, p.inForest);
  if (isCavalryUnit(p.unitType) && looseness < 0.94) {
    looseness = 0.94;
  }

  let maxCols: number;
  let baseColSpacing: number;
  let baseRowSpacing: number;
  let crescentCurve = 0;

  switch (p.unitType) {
    case 'ming_cavalry':
    case 'laterjin_cavalry':
      baseColSpacing = p.count > 30 ? 2.15 : 2.45;
      baseRowSpacing = p.count > 30 ? 2.55 : 2.95;
      if (p.command === 'WITHDRAW') {
        maxCols = p.count > 30 ? 6 : 3;
      } else if (p.command === 'HOLD_FORMATION') {
        maxCols =
          p.count > 30
            ? clamp(Math.round(Math.sqrt(p.count * 2.6)), 10, 16)
            : Math.max(1, (p.count + 1) >> 1);
      } else {
        maxCols =
          p.count > 30
            ? clamp(Math.round(Math.sqrt(p.count * 2.4)), 10, 15)
            : p.count >= 14
              ? 8
              : Math.min(7, p.count);
        crescentCurve = 0.05;
      }
      break;

    case 'ming_shield_guard':
      baseColSpacing = p.count > 35 ? 1.24 : 1.42;
      baseRowSpacing = p.count > 35 ? 1.3 : 1.48;
      maxCols =
        p.command === 'WITHDRAW'
          ? p.count > 35
            ? 8
            : 4
          : p.count > 35
            ? clamp(Math.round(Math.sqrt(p.count * 3.4)), 14, 22)
            : Math.min(10, p.count);
      break;

    case 'laterjin_heavy_melee':
      baseColSpacing = p.count > 35 ? 1.32 : 1.55;
      baseRowSpacing = p.count > 35 ? 1.34 : 1.55;
      maxCols =
        p.command === 'WITHDRAW'
          ? p.count > 35
            ? 8
            : 4
          : p.count > 35
            ? clamp(Math.round(Math.sqrt(p.count * 2.8)), 12, 18)
            : Math.min(6, p.count);
      break;

    case 'ming_spearman':
      baseColSpacing = p.count > 35 ? 1.25 : 1.48;
      baseRowSpacing = p.count > 35 ? 1.28 : 1.45;
      maxCols =
        p.command === 'WITHDRAW'
          ? p.count > 35
            ? 8
            : 4
          : p.count > 35
            ? clamp(Math.round(Math.sqrt(p.count * 3.2)), 14, 22)
            : p.count >= 18
              ? 8
              : Math.min(7, p.count);
      break;

    case 'ming_matchlock':
      baseColSpacing = p.count > 35 ? 1.42 : 1.88;
      baseRowSpacing = p.count > 35 ? 1.44 : 1.72;
      maxCols =
        p.command === 'WITHDRAW'
          ? p.count > 35
            ? 8
            : 4
          : p.count > 35
            ? clamp(Math.round(Math.sqrt(p.count * 3.6)), 15, 22)
            : Math.min(8, p.count);
      break;

    default: // laterjin_archer
      baseColSpacing = p.count > 35 ? 1.45 : 1.8;
      baseRowSpacing = p.count > 35 ? 1.46 : 1.72;
      maxCols =
        p.count > 35
          ? clamp(Math.round(Math.sqrt(p.count * 3.2)), 14, 20)
          : p.count >= 14
            ? 9
            : Math.min(8, p.count);
      crescentCurve = p.count > 35 ? 0.04 : 0.1;
      break;
  }

  maxCols = Math.max(1, maxCols | 0);
  const colSpacing = baseColSpacing * looseness;
  const rowSpacing = baseRowSpacing * looseness;
  const numRows = Math.ceil(p.count / maxCols);

  const safeFacing = normalizeAngle(p.facing);
  const fwdX = Math.sin(safeFacing);
  const fwdZ = Math.cos(safeFacing);
  const rightX = Math.cos(safeFacing);
  const rightZ = -Math.sin(safeFacing);

  let jitterAmp = 0.12;
  if (p.orderState === 'ROUTED') jitterAmp = 0.55;
  else if (p.orderState === 'WAVERING') jitterAmp = 0.3;
  else if (p.inForest) jitterAmp = 0.22;
  else if (p.command === 'HOLD_FORMATION') jitterAmp = 0.06;

  let idx = 0;
  for (let rank = 0; rank < numRows; rank++) {
    const remaining = p.count - idx;
    const colsInRank = Math.min(maxCols, remaining);
    const rankForwardOffset = ((numRows - 1) * 0.5 - rank) * rowSpacing;

    for (let file = 0; file < colsInRank; file++) {
      const lateralNorm = file - (colsInRank - 1) * 0.5;
      const lateralOffset = lateralNorm * colSpacing;
      const curveForward = crescentCurve * lateralNorm * lateralNorm * 0.14;

      const jLat = slotJitter(idx, 1) * jitterAmp;
      const jFwd = slotJitter(idx, 2) * jitterAmp;

      const rawX =
        p.centerX + rightX * (lateralOffset + jLat) + fwdX * (rankForwardOffset + curveForward + jFwd);
      const rawZ =
        p.centerZ + rightZ * (lateralOffset + jLat) + fwdZ * (rankForwardOffset + curveForward + jFwd);

      const safe = nudgeToSafeTerrain(rawX, rawZ, 0.35);
      output.push({ x: safe.x, z: safe.z, rank, file });
      idx++;
    }
  }

  return output;
}

// ==================== 多队错开移动 & 右键拖拽拉阵型线算子 ====================

function sortSquadIndicesByAxis(
  squadCenters: readonly Vec2[],
  originX: number,
  originZ: number,
  axisX: number,
  axisZ: number,
): number[] {
  const n = squadCenters.length;
  const indices = new Array<number>(n);
  const proj = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    indices[i] = i;
    proj[i] = (squadCenters[i].x - originX) * axisX + (squadCenters[i].z - originZ) * axisZ;
  }
  for (let i = 1; i < n; i++) {
    const keyIdx = indices[i];
    const keyProj = proj[i];
    let j = i - 1;
    while (j >= 0 && proj[j] > keyProj) {
      indices[j + 1] = indices[j];
      proj[j + 1] = proj[j];
      j--;
    }
    indices[j + 1] = keyIdx;
    proj[j + 1] = keyProj;
  }
  return indices;
}

export function computeMultiSquadTargets(
  squadCenters: readonly Vec2[],
  destX: number,
  destZ: number,
  explicitFacing?: number,
): SquadMoveTarget[] {
  const n = squadCenters.length;
  if (n === 0) return [];

  let avgX = 0;
  let avgZ = 0;
  for (let i = 0; i < n; i++) {
    avgX += squadCenters[i].x;
    avgZ += squadCenters[i].z;
  }
  avgX /= n;
  avgZ /= n;

  const safeDest = nudgeToSafeTerrain(destX, destZ, 1.0);
  const dx = safeDest.x - avgX;
  const dz = safeDest.z - avgZ;
  const dist = hypot(dx, dz);
  const facing =
    explicitFacing !== undefined
      ? normalizeAngle(explicitFacing)
      : dist > 0.8
        ? safeAtan2(dx, dz, 1.57)
        : 1.57;

  if (n === 1) {
    return [{ x: safeDest.x, z: safeDest.z, facing }];
  }

  const rightX = Math.cos(facing);
  const rightZ = -Math.sin(facing);
  const orderIndices = sortSquadIndicesByAxis(squadCenters, avgX, avgZ, rightX, rightZ);
  const lateralStep = isOnWithdrawalPath(safeDest.x, safeDest.z) ? 10.5 : 15.0;

  const results = new Array<SquadMoveTarget>(n);
  for (let slot = 0; slot < n; slot++) {
    const offset = (slot - (n - 1) * 0.5) * lateralStep;
    const safe = nudgeToSafeTerrain(safeDest.x + rightX * offset, safeDest.z + rightZ * offset, 1.0);
    results[orderIndices[slot]] = { x: safe.x, z: safe.z, facing };
  }
  return results;
}

export function computeLineFormationTargets(
  squadCenters: readonly Vec2[],
  lineStart: Vec2,
  lineEnd: Vec2,
): SquadMoveTarget[] {
  const n = squadCenters.length;
  if (n === 0) return [];

  const startClamped = clampToWorld(lineStart.x, lineStart.z);
  const endClamped = clampToWorld(lineEnd.x, lineEnd.z);

  const lx = endClamped.x - startClamped.x;
  const lz = endClamped.z - startClamped.z;
  const lineLen = hypot(lx, lz);
  if (lineLen < 2.5) {
    return computeMultiSquadTargets(squadCenters, endClamped.x, endClamped.z);
  }

  let avgX = 0;
  let avgZ = 0;
  for (let i = 0; i < n; i++) {
    avgX += squadCenters[i].x;
    avgZ += squadCenters[i].z;
  }
  avgX /= n;
  avgZ /= n;

  let rightX = lx / lineLen;
  let rightZ = lz / lineLen;
  let fwdX = -rightZ;
  let fwdZ = rightX;

  const midX = (startClamped.x + endClamped.x) * 0.5;
  const midZ = (startClamped.z + endClamped.z) * 0.5;
  const pushX = midX - avgX;
  const pushZ = midZ - avgZ;
  const pushLen = hypot(pushX, pushZ);

  const flipForward =
    pushLen > 3.0 ? fwdX * pushX + fwdZ * pushZ < 0 : fwdX < -0.05;

  if (flipForward) {
    fwdX = -fwdX;
    fwdZ = -fwdZ;
    rightX = -rightX;
    rightZ = -rightZ;
  }

  const facing = safeAtan2(fwdX, fwdZ, 1.57);
  if (n === 1) {
    const safeMid = nudgeToSafeTerrain(midX, midZ, 1.0);
    return [{ x: safeMid.x, z: safeMid.z, facing }];
  }

  const orderIndices = sortSquadIndicesByAxis(squadCenters, avgX, avgZ, rightX, rightZ);
  const minSpan = (n - 1) * 11.5;
  const span = Math.max((lineLen * (n - 1)) / n, minSpan);
  const step = span / (n - 1);

  const results = new Array<SquadMoveTarget>(n);
  for (let slot = 0; slot < n; slot++) {
    const offset = (slot - (n - 1) * 0.5) * step;
    const safe = nudgeToSafeTerrain(midX + rightX * offset, midZ + rightZ * offset, 1.0);
    results[orderIndices[slot]] = { x: safe.x, z: safe.z, facing };
  }
  return results;
}

export function computeUnstuckNudgeInto(
  dirX: number,
  dirZ: number,
  stuckTimer: number,
  goalDist: number,
  soldierIndex: number,
  outVec: Vec2,
): void {
  if (stuckTimer > 0.65 && goalDist > 1.8) {
    const sign = (soldierIndex & 1) === 0 ? 1 : -1;
    outVec.x = -dirZ * 0.85 * sign;
    outVec.z = dirX * 0.85 * sign;
  } else {
    outVec.x = 0;
    outVec.z = 0;
  }
}

export function computeSquadCohesion(samples: readonly CohesionSample[]): number {
  if (samples.length === 0) return 0;
  let alive = 0;
  let totalDist = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (!s.alive) continue;
    alive++;
    totalDist += hypot(s.x - s.slotX, s.z - s.slotZ);
  }
  if (alive === 0) return 0;
  const avgDist = totalDist / alive;
  return clamp(1 - avgDist / 9.5, 0.08, 1.0);
}
