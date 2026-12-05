import { TRAINING_COLUMNS, type TrainingPosture } from '../shared/trainingRoster';
/**
 * 模块：formations（960x960 雪寒山河八兵种编队、步骑双坡度红线、木栅/冰河三渡口寻路与零 GC 空间哈希避让）
 * 依据：
 * - docs/design/2026-11-26-第一关大地图纵深与30分钟节奏重做方案.md（阶段 1）
 * - docs/design/2026-11-27-明军五兵种与协同交战机制重构方案.md（五层统一自动分层）
 */
import { FORMATION_DEPTH_OFFSETS } from './combatTuning';
import {
  hasCompanyHints,
  planCompanyLineFormation,
  planCompanyPointFormation,
  type FormationSquadHint,
} from './companyFormations';
export type { FormationSquadHint } from './companyFormations';
import {
  COMBAT_MAIN_SLOPE,
  MAX_CAVALRY_SLOPE,
  MAX_INFANTRY_SLOPE,
  TRAINING_WORLD,
  WORLD,
  getActiveCampCenter,
  getActiveCampRadius,
  getActivePalisadeArcs,
  getActiveScenario,
  getConfluenceFordCenter,
  getHunNorthFordCenter,
  getMapRegion,
  getMaxTraversableSlope,
  getSarhuBakedTerrain,
  getSouthSuziFordCenter,
  isCavalryUnit,
  isDeepWater,
  isInCampZone,
  isInForestZone,
  isInRiverFord,
  isMidSlopeForUnit,
  isOnVanguardApproach,
  isOnWithdrawalPath,
  pushOutOfRiver,
  sampleRiverSignedDist,
  sampleTerrainHeight,
  sampleTerrainNormal,
  sampleTerrainSlope,
  type Faction,
  type FormationShape,
  type MapRegion,
  type OrderState,
  type SquadCommand,
  type UnitType,
  type Vec2,
} from '../shared/contracts';

export { COMBAT_MAIN_SLOPE, MAX_CAVALRY_SLOPE, MAX_INFANTRY_SLOPE, getMaxTraversableSlope, isMidSlopeForUnit };

export interface ResolvedOrderPoint {
  point: Vec2;
  rawPoint: Vec2;
  truncated: boolean;
}

export interface ResolvedOrderLine {
  validStart: Vec2;
  validEnd: Vec2;
  rawStart: Vec2;
  rawEnd: Vec2;
  truncated: boolean;
}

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
  squadIndex?: number;
  mass?: number;
  vx?: number;
  vz?: number;
}

export interface SquadMoveTarget {
  x: number;
  z: number;
  facing: number;
  customCols?: number;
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
  trainingPosture?: TrainingPosture;
  count: number;
  centerX: number;
  centerZ: number;
  facing: number;
  unitType: UnitType;
  command: SquadCommand;
  formationShape?: FormationShape;
  customCols?: number | null;
  orderState: OrderState;
  slope: number;
  inForest: boolean;
}

const TWO_PI = Math.PI * 2;
const WORLD_MARGIN = 12.0;
const PALISADE_HALF_THICKNESS = 1.45;
const GATE_GUIDE_OFFSET = 6.5;
const SAFE_EPS = 1e-4;

// ==================== 林缘缓存（sarhu 坡度同源采样 512×512 烘焙栅格；training 保留原 181×181 2m 缓存零回退） ====================
const FOREST_CACHE_DIM = 241;
const cachedForestFlags = new Uint8Array(FOREST_CACHE_DIM * FOREST_CACHE_DIM);
let sarhuForestCacheReady = false;
const SARHU_FOREST_INV_STEP = (FOREST_CACHE_DIM - 1) / (WORLD.half * 2);

const TRAINING_CACHE_DIM = 181;
const TRAINING_CACHE_HALF = 180;
const TRAINING_CACHE_STEP = 2.0;
const TRAINING_CACHE_INV_STEP = 0.5;
const trainingCachedSlope = new Float32Array(TRAINING_CACHE_DIM * TRAINING_CACHE_DIM);
const trainingCachedForest = new Uint8Array(TRAINING_CACHE_DIM * TRAINING_CACHE_DIM);
let trainingCacheReady = false;

function ensureSarhuForestCache(): void {
  if (sarhuForestCacheReady) return;
  sarhuForestCacheReady = true;
  const half = WORLD.half;
  const step = (half * 2) / (FOREST_CACHE_DIM - 1);
  for (let iz = 0; iz < FOREST_CACHE_DIM; iz++) {
    const z = -half + iz * step;
    const row = iz * FOREST_CACHE_DIM;
    for (let ix = 0; ix < FOREST_CACHE_DIM; ix++) {
      const x = -half + ix * step;
      cachedForestFlags[row + ix] = isInForestZone(x, z) ? 1 : 0;
    }
  }
}

function ensureTrainingCache(): void {
  if (trainingCacheReady) return;
  trainingCacheReady = true;
  for (let iz = 0; iz < TRAINING_CACHE_DIM; iz++) {
    const z = -TRAINING_CACHE_HALF + iz * TRAINING_CACHE_STEP;
    const row = iz * TRAINING_CACHE_DIM;
    for (let ix = 0; ix < TRAINING_CACHE_DIM; ix++) {
      const x = -TRAINING_CACHE_HALF + ix * TRAINING_CACHE_STEP;
      trainingCachedSlope[row + ix] = sampleTerrainSlope(x, z);
      trainingCachedForest[row + ix] = isInForestZone(x, z) ? 1 : 0;
    }
  }
}

export function fastSampleSlope(x: number, z: number): number {
  if (Number.isNaN(x) || Number.isNaN(z)) return 0;
  if (getActiveScenario() === 'training') {
    ensureTrainingCache();
    const gx = clamp((x + TRAINING_CACHE_HALF) * TRAINING_CACHE_INV_STEP, 0, TRAINING_CACHE_DIM - 1.001);
    const gz = clamp((z + TRAINING_CACHE_HALF) * TRAINING_CACHE_INV_STEP, 0, TRAINING_CACHE_DIM - 1.001);
    const ix = gx | 0;
    const iz = gz | 0;
    const fx = gx - ix;
    const fz = gz - iz;
    const idx = iz * TRAINING_CACHE_DIM + ix;
    const s00 = trainingCachedSlope[idx];
    const s10 = trainingCachedSlope[idx + 1];
    const s01 = trainingCachedSlope[idx + TRAINING_CACHE_DIM];
    const s11 = trainingCachedSlope[idx + TRAINING_CACHE_DIM + 1];
    const a = s00 + (s10 - s00) * fx;
    const b = s01 + (s11 - s01) * fx;
    return a + (b - a) * fz;
  }
  return sampleTerrainSlope(x, z);
}

export function fastIsInForest(x: number, z: number): boolean {
  if (Number.isNaN(x) || Number.isNaN(z)) return false;
  if (getActiveScenario() === 'training') {
    ensureTrainingCache();
    const ix = clamp(Math.round((x + TRAINING_CACHE_HALF) * TRAINING_CACHE_INV_STEP), 0, TRAINING_CACHE_DIM - 1) | 0;
    const iz = clamp(Math.round((z + TRAINING_CACHE_HALF) * TRAINING_CACHE_INV_STEP), 0, TRAINING_CACHE_DIM - 1) | 0;
    return trainingCachedForest[iz * TRAINING_CACHE_DIM + ix] !== 0;
  }
  ensureSarhuForestCache();
  const ix = clamp(Math.round((x + WORLD.half) * SARHU_FOREST_INV_STEP), 0, FOREST_CACHE_DIM - 1) | 0;
  const iz = clamp(Math.round((z + WORLD.half) * SARHU_FOREST_INV_STEP), 0, FOREST_CACHE_DIM - 1) | 0;
  return cachedForestFlags[iz * FOREST_CACHE_DIM + ix] !== 0;
}

// ==================== 零 GC O(N) 空间哈希网格（覆盖 960m×960m 世界） ====================

export class SpatialSeparationGrid {
  public static readonly CELL_SIZE = 4.2;
  private static readonly INV_CELL_SIZE = 1 / 4.2;
  private static readonly GRID_DIM = 240; // 240 * 4.2 = 1008m > 960m
  private static readonly TOTAL_CELLS = 240 * 240;
  private static readonly ORIGIN_OFFSET = 240 * 4.2 * 0.5;

  private readonly cellHeads = new Int32Array(SpatialSeparationGrid.TOTAL_CELLS);
  private nextIndices = new Int32Array(8192);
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

  /** 零分配 O(1) 邻域索敌（结果写入 out） */
  public findNearestEnemyIndexInto(
    x: number,
    z: number,
    selfFaction: Faction,
    maxRange: number,
    bodies: readonly SeparationBody[],
    out: { index: number; dist: number },
  ): void {
    const count = bodies.length;
    if (count === 0) {
      out.index = -1;
      out.dist = Infinity;
      return;
    }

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

    out.index = bestIdx;
    out.dist = bestIdx !== -1 ? Math.sqrt(bestDistSq) : Infinity;
  }

  /** O(1) 邻域索敌（返回最近的敌方存活索引与距离；若无返回 -1） */
  public findNearestEnemyIndex(
    x: number,
    z: number,
    selfFaction: Faction,
    maxRange: number,
    bodies: readonly SeparationBody[],
  ): { index: number; dist: number } {
    const out = { index: -1, dist: Infinity };
    this.findNearestEnemyIndexInto(x, z, selfFaction, maxRange, bodies, out);
    return out;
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
    // 精确裁剪邻域格子：只有当距格边界小于最大交互半径 maxReach 时才扫相邻列/行（数学精确，9 格降至 ~3.3 格）
    const maxReach = self.isCavalry
      ? Math.max(cavalryAllyRadius, cavalryEnemyRadius)
      : Math.max(infantryAllyRadius, (cavalryAllyRadius + infantryAllyRadius) * 0.5);
    const localX = self.x + SpatialSeparationGrid.ORIGIN_OFFSET - baseCx * SpatialSeparationGrid.CELL_SIZE;
    const localZ = self.z + SpatialSeparationGrid.ORIGIN_OFFSET - baseCz * SpatialSeparationGrid.CELL_SIZE;
    const minCx = localX < maxReach && baseCx > 0 ? baseCx - 1 : baseCx;
    const maxCx =
      SpatialSeparationGrid.CELL_SIZE - localX < maxReach && baseCx < SpatialSeparationGrid.GRID_DIM - 1
        ? baseCx + 1
        : baseCx;
    const minCz = localZ < maxReach && baseCz > 0 ? baseCz - 1 : baseCz;
    const maxCz =
      SpatialSeparationGrid.CELL_SIZE - localZ < maxReach && baseCz < SpatialSeparationGrid.GRID_DIM - 1
        ? baseCz + 1
        : baseCz;

    const selfMass = self.mass ?? (self.isCavalry ? 355 : 78);
    const selfVx = self.vx ?? 0;
    const selfVz = self.vz ?? 0;
    const selfSq = self.squadIndex;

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
          const diffFriendlySquad =
            sameFaction &&
            selfSq !== undefined &&
            other.squadIndex !== undefined &&
            selfSq !== other.squadIndex;

          let minDist: number;
          if (self.isCavalry && other.isCavalry) {
            minDist = sameFaction ? cavalryAllyRadius : cavalryEnemyRadius;
            if (diffFriendlySquad) minDist *= 0.72;
          } else if (self.isCavalry || other.isCavalry) {
            minDist = sameFaction
              ? (cavalryAllyRadius + infantryAllyRadius) * 0.5
              : (cavalryEnemyRadius + infantryEnemyRadius) * 0.5;
            if (diffFriendlySquad) minDist *= 0.68;
          } else {
            minDist = sameFaction ? infantryAllyRadius : infantryEnemyRadius;
            if (diffFriendlySquad) minDist *= 0.68;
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
            const scale = diffFriendlySquad ? 0.85 : 1.0;
            fx += hash * 1.45 * scale;
            fz += -hash * 0.85 * scale;
            if (++checkedNeighbors >= MAX_NEIGHBORS) break;
            continue;
          }

          const dist = Math.sqrt(distSq);
          const overlap = (minDist - dist) / minDist;
          const invDist = 1 / dist;
          const nx = dx * invDist;
          const nz = dz * invDist;

          const otherMass = other.mass ?? (other.isCavalry ? 355 : 78);
          const massShare = clamp((2 * otherMass) / Math.max(1, selfMass + otherMass), 0.34, 1.82);

          const otherVx = other.vx ?? 0;
          const otherVz = other.vz ?? 0;
          const rvx = selfVx - otherVx;
          const rvz = selfVz - otherVz;
          const relDot = rvx * nx + rvz * nz;

          if (diffFriendlySquad) {
            // 不同友军方阵交错/穿插：降低迎面硬堵法向推力，施加大角度对称切向流过力，防止军团卡死
            const normalWeight = (self.inMelee ? 0.85 : 1.05) * massShare;
            fx += nx * overlap * normalWeight;
            fz += nz * overlap * normalWeight;

            if (relDot < -0.08) {
              const dampImpulse = Math.min(0.42, -relDot * 0.08 * clamp(massShare, 0.5, 1.35));
              fx += nx * dampImpulse;
              fz += nz * dampImpulse;
            }

            if (overlap > 0.04) {
              const tx = -nz;
              const tz = nx;
              // 对称切向判定：n_B = -n_A 且 rv_B = -rv_A，故 t_B·rv_B === t_A·rv_A，
              // 双方取相同 slipSign 即可确保彼此向精确相反的切向方向错身让道
              const relTan = tx * rvx + tz * rvz;
              const slipSign = relTan >= -0.04 ? 1 : -1;
              const approachBoost = relDot < 0 ? Math.min(0.72, -relDot * 0.3) : 0;
              const slipMag = (0.78 + approachBoost) * overlap;
              fx += tx * slipMag * slipSign;
              fz += tz * slipMag * slipSign;
            }
          } else {
            let weight = (sameFaction ? 2.65 : self.inMelee ? 1.55 : 2.15) * massShare;
            if (self.isCavalry && !other.isCavalry && !sameFaction) {
              weight *= 0.85;
            }

            fx += nx * overlap * weight;
            fz += nz * overlap * weight;

            // 法向相对逼近速度阻尼（防止重步/骑兵高速穿模重叠）
            if (relDot < -0.05) {
              const dampImpulse = Math.min(1.45, -relDot * 0.24 * clamp(massShare, 0.5, 1.45));
              fx += nx * dampImpulse;
              fz += nz * dampImpulse;
            }

            if (overlap > 0.35 && (sameFaction || otherMass > selfMass * 1.12)) {
              const tx = -nz;
              const tz = nx;
              const relTan = tx * rvx + tz * rvz;
              const sign = relTan >= -0.04 ? 1 : -1;
              fx += tx * overlap * 0.48 * sign;
              fz += tz * overlap * 0.48 * sign;
            }
          }

          if (++checkedNeighbors >= MAX_NEIGHBORS) break;
        }
        if (checkedNeighbors >= MAX_NEIGHBORS) break;
      }
      if (checkedNeighbors >= MAX_NEIGHBORS) break;
    }

    const MAX_FORCE = 4.4;
    const magSq = fx * fx + fz * fz;
    if (magSq > MAX_FORCE * MAX_FORCE) {
      const s = MAX_FORCE / Math.sqrt(magSq);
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
let activeCampGates: GatePoint[] = [];

function makeGate(
  cx: number,
  cz: number,
  name: GatePoint['name'],
  angle: number,
  rMid: number,
): GatePoint {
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

function recomputePalisadeCache(): void {
  const center = getActiveCampCenter();
  const baseRadius = getActiveCampRadius();
  const arcs = getActivePalisadeArcs();

  if (arcs.length > 0) {
    let minR = Infinity;
    let maxR = -Infinity;
    let sumR = 0;
    for (const arc of arcs) {
      if (arc.radius < minR) minR = arc.radius;
      if (arc.radius > maxR) maxR = arc.radius;
      sumR += arc.radius;
    }
    palisadeMinRadius = minR;
    palisadeMaxRadius = maxR;
    palisadeRingRadius = sumR / arcs.length;
  } else {
    palisadeMinRadius = baseRadius - 1.0;
    palisadeMaxRadius = baseRadius;
    palisadeRingRadius = baseRadius;
  }

  if (arcs.length >= 3) {
    const nneAngle = (arcs[0].endAngle + arcs[1].startAngle) * 0.5;
    const nneRadius = (arcs[0].radius + arcs[1].radius) * 0.5;
    const eseAngle = (arcs[1].endAngle + arcs[2].startAngle) * 0.5;
    const eseRadius = (arcs[1].radius + arcs[2].radius) * 0.5;

    const approachPt =
      getActiveScenario() === 'training'
        ? TRAINING_WORLD.mingSpawnCenter
        : WORLD.withdrawalWaypoints[0] ?? WORLD.evacZone;
    const toApproach = Math.atan2(approachPt.z - center.z, approachPt.x - center.x);
    const lastArc = arcs[arcs.length - 1];
    const gapStart = lastArc.endAngle + 0.16;
    const gapEnd = arcs[0].startAngle + TWO_PI - 0.16;
    const unwrapped = toApproach < 0 ? toApproach + TWO_PI : toApproach;
    const swAngle = normalizeAngle(clamp(unwrapped, gapStart, gapEnd));
    const swRadius = (lastArc.radius + arcs[0].radius) * 0.5;

    activeCampGates = [
      makeGate(center.x, center.z, 'nne', nneAngle, nneRadius),
      makeGate(center.x, center.z, 'ese', eseAngle, eseRadius),
      makeGate(center.x, center.z, 'sw', swAngle, swRadius),
    ];
  } else {
    activeCampGates = [];
  }
}

recomputePalisadeCache();
export const CAMP_GATES: readonly GatePoint[] = activeCampGates;

export function invalidateTerrainCache(): void {
  sarhuForestCacheReady = false;
  trainingCacheReady = false;
  recomputePalisadeCache();
}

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

export function clampToWorldInto(x: number, z: number, out: Vec2): void {
  if (getActiveScenario() === 'training') {
    const limX = TRAINING_WORLD.playableHalfX - 6;
    const limZ = TRAINING_WORLD.playableHalfZ - 6;
    out.x = clamp(x, -limX, limX);
    out.z = clamp(z, -limZ, limZ);
    return;
  }
  const lim = WORLD.half - WORLD_MARGIN;
  out.x = clamp(x, -lim, lim);
  out.z = clamp(z, -lim, lim);
}

export function clampToWorld(x: number, z: number): Vec2 {
  const out: Vec2 = { x: 0, z: 0 };
  clampToWorldInto(x, z, out);
  return out;
}

function slotJitter(index: number, seed: number): number {
  const s = Math.sin(index * 19.37 + seed * 73.13) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

function isAngleInArc(angle: number, startAngle: number, endAngle: number, padRad: number): boolean {
  const a = normalizeAngle(angle);
  return a >= startAngle - padRad && a <= endAngle + padRad;
}

// ==================== 木栅碰撞、两河涉渡与安全地形判定 ====================

export function isInFordApproachCorridor(x: number, z: number): boolean {
  if (getActiveScenario() === 'training') return false;
  if (hypot(x - WORLD.eastReinforcePass.x, z - WORLD.eastReinforcePass.z) <= 30) {
    return true;
  }
  if (hypot(x - WORLD.fushunGateCenter.x, z - WORLD.fushunGateCenter.z) <= 32) {
    return true;
  }
  const c1 = getConfluenceFordCenter();
  if (hypot(x - c1.x, z - c1.z) <= WORLD.suziConfluenceFord.radius + 10) return true;
  if (isOnVanguardApproach(x, z)) return true;
  const c2 = getSouthSuziFordCenter();
  if (hypot(x - c2.x, z - c2.z) <= WORLD.suziSouthFord.radius + 10) return true;
  const c3 = getHunNorthFordCenter();
  if (hypot(x - c3.x, z - c3.z) <= WORLD.hunNorthFord.radius + 10) return true;
  return false;
}

export function isTraversableTarget(x: number, z: number, isCavalry = false): boolean {
  if (Number.isNaN(x) || Number.isNaN(z)) return false;
  const maxSlope = getMaxTraversableSlope(isCavalry);
  if (getActiveScenario() === 'training') {
    const limX = TRAINING_WORLD.playableHalfX - 6;
    const limZ = TRAINING_WORLD.playableHalfZ - 6;
    if (Math.abs(x) > limX || Math.abs(z) > limZ) return false;
    if (isInCampZone(x, z)) return true;
    return fastSampleSlope(x, z) <= maxSlope;
  }
  return getSarhuBakedTerrain().isPassable(x, z, isCavalry);
}

export function isBlockedByPalisade(x: number, z: number, extraMargin = 0): boolean {
  const center = getActiveCampCenter();
  const arcs = getActivePalisadeArcs();
  const dx = x - center.x;
  const dz = z - center.z;
  const r = hypot(dx, dz);
  const checkPad = PALISADE_HALF_THICKNESS + extraMargin + 2.5;
  if (r < palisadeMinRadius - checkPad || r > palisadeMaxRadius + checkPad) return false;

  const angle = Math.atan2(dz, dx);
  const thick = PALISADE_HALF_THICKNESS + extraMargin;
  for (const arc of arcs) {
    if (Math.abs(r - arc.radius) <= thick && isAngleInArc(angle, arc.startAngle, arc.endAngle, 0.02)) {
      return true;
    }
  }
  return false;
}

const _collisionPrevSafe: Vec2 = { x: 0, z: 0 };
const _collisionSlideScratch: Vec2 = { x: 0, z: 0 };

export function resolvePalisadeCollisionInto(
  x: number,
  z: number,
  prevX: number,
  prevZ: number,
  extraMargin = 0.25,
  isCavalry = false,
  out: Vec2,
): void {
  clampToWorldInto(x, z, out);
  const maxSlope = getMaxTraversableSlope(isCavalry);

  // 1. 木栅碰撞拦截（上一帧安全则直接止步回退，避免多米单步瞬间推出）
  if (isBlockedByPalisade(out.x, out.z, extraMargin)) {
    if (!isBlockedByPalisade(prevX, prevZ, extraMargin)) {
      clampToWorldInto(prevX, prevZ, out);
    } else {
      const center = getActiveCampCenter();
      const arcs = getActivePalisadeArcs();
      const cx = center.x;
      const cz = center.z;
      const dx = out.x - cx;
      const dz = out.z - cz;
      const r = hypot(dx, dz);
      const thick = PALISADE_HALF_THICKNESS + extraMargin;
      if (r > SAFE_EPS) {
        const angle = Math.atan2(dz, dx);
        for (const arc of arcs) {
          if (Math.abs(r - arc.radius) <= thick && isAngleInArc(angle, arc.startAngle, arc.endAngle, 0.015)) {
            const prevR = hypot(prevX - cx, prevZ - cz);
            const pushInside = prevR < arc.radius;
            const targetR = pushInside ? arc.radius - thick - 0.08 : arc.radius + thick + 0.08;
            const invR = 1 / r;
            clampToWorldInto(cx + dx * invR * targetR, cz + dz * invR * targetR, out);
            break;
          }
        }
      }
    }
  }

  // 2. 深水河道防坠入（优先止步于安全前位，禁止从陆地一侧瞬移跨步弹出）
  if (isDeepWater(out.x, out.z)) {
    if (!isDeepWater(prevX, prevZ)) {
      clampToWorldInto(prevX, prevZ, out);
    } else {
      const pushed = pushOutOfRiver(out.x, out.z, 0.45);
      clampToWorldInto(pushed.x, pushed.z, out);
    }
  }

  // 3. 步骑双坡度硬红线：步兵 > 24° (0.445)、骑兵 > 20° (0.364) 严禁翻越；
  //    推挤只允许沿等高或下坡方向滑出，严禁借推挤翻越硬不可通行崖壁。
  const nextSlope = fastSampleSlope(out.x, out.z);
  let slopeAdjusted = false;
  if (nextSlope > maxSlope) {
    slopeAdjusted = true;
    clampToWorldInto(prevX, prevZ, _collisionPrevSafe);
    const prevSlope = fastSampleSlope(_collisionPrevSafe.x, _collisionPrevSafe.z);
    const prevH = sampleTerrainHeight(_collisionPrevSafe.x, _collisionPrevSafe.z);
    const nextH = sampleTerrainHeight(out.x, out.z);

    if (prevSlope <= maxSlope && !isDeepWater(_collisionPrevSafe.x, _collisionPrevSafe.z)) {
      const dx = out.x - _collisionPrevSafe.x;
      const dz = out.z - _collisionPrevSafe.z;
      const moveLen = hypot(dx, dz);
      let slid = false;
      if (moveLen > SAFE_EPS) {
        const n = sampleTerrainNormal(out.x, out.z);
        const nLen = hypot(n.x, n.z);
        if (nLen > SAFE_EPS) {
          let tx = -n.z / nLen;
          let tz = n.x / nLen;
          if (tx * dx + tz * dz < 0) {
            tx = -tx;
            tz = -tz;
          }
          clampToWorldInto(
            _collisionPrevSafe.x + (tx * 0.72 + (n.x / nLen) * 0.2) * moveLen,
            _collisionPrevSafe.z + (tz * 0.72 + (n.z / nLen) * 0.2) * moveLen,
            _collisionSlideScratch,
          );
          if (
            !isDeepWater(_collisionSlideScratch.x, _collisionSlideScratch.z) &&
            !isBlockedByPalisade(_collisionSlideScratch.x, _collisionSlideScratch.z, extraMargin) &&
            fastSampleSlope(_collisionSlideScratch.x, _collisionSlideScratch.z) <= maxSlope &&
            sampleTerrainHeight(_collisionSlideScratch.x, _collisionSlideScratch.z) <= prevH + 0.02
          ) {
            out.x = _collisionSlideScratch.x;
            out.z = _collisionSlideScratch.z;
            slid = true;
          }
        }
      }
      if (!slid) {
        out.x = _collisionPrevSafe.x;
        out.z = _collisionPrevSafe.z;
      }
    } else if (nextH >= prevH - 1e-4) {
      if (!isDeepWater(_collisionPrevSafe.x, _collisionPrevSafe.z)) {
        out.x = _collisionPrevSafe.x;
        out.z = _collisionPrevSafe.z;
      }
    }

    if (fastSampleSlope(out.x, out.z) > maxSlope) {
      const curH = sampleTerrainHeight(out.x, out.z);
      const n = sampleTerrainNormal(out.x, out.z);
      const nLen = hypot(n.x, n.z);
      if (nLen > SAFE_EPS) {
        const stepDown = clamp(0.18, 0.08, 0.35);
        clampToWorldInto(
          out.x + (n.x / nLen) * stepDown,
          out.z + (n.z / nLen) * stepDown,
          _collisionSlideScratch,
        );
        if (
          !isDeepWater(_collisionSlideScratch.x, _collisionSlideScratch.z) &&
          !isBlockedByPalisade(_collisionSlideScratch.x, _collisionSlideScratch.z, extraMargin) &&
          sampleTerrainHeight(_collisionSlideScratch.x, _collisionSlideScratch.z) < curH
        ) {
          out.x = _collisionSlideScratch.x;
          out.z = _collisionSlideScratch.z;
        }
      }
    }

    // 已落在硬不可通行坡上时，仅在真正贴岸或仍被挡住时沿岸搜寻最近可通行干地。
    const nearBankOrBlocked =
      isDeepWater(prevX, prevZ) ||
      isInRiverFord(out.x, out.z) ||
      isInRiverFord(prevX, prevZ) ||
      Math.abs(sampleRiverSignedDist(out.x, out.z)) < 14;
    if (nearBankOrBlocked && fastSampleSlope(out.x, out.z) > maxSlope) {
      const curH = sampleTerrainHeight(out.x, out.z);
      let bestScore = Infinity;
      let found = false;
      let bestX = out.x;
      let bestZ = out.z;
      const radii = [0.55, 1.15, 2.0, 3.2];
      for (let ri = 0; ri < radii.length && !found; ri++) {
        const rad = radii[ri];
        for (let di = 0; di < 8; di++) {
          const ang = (TWO_PI * di) / 8 + 0.18;
          clampToWorldInto(out.x + Math.cos(ang) * rad, out.z + Math.sin(ang) * rad, _collisionSlideScratch);
          const cx = _collisionSlideScratch.x;
          const cz = _collisionSlideScratch.z;
          if (isDeepWater(cx, cz) || isBlockedByPalisade(cx, cz, extraMargin)) continue;
          if (fastSampleSlope(cx, cz) > maxSlope) continue;
          const climb = Math.max(0, sampleTerrainHeight(cx, cz) - curH);
          const score = (cx - out.x) * (cx - out.x) + (cz - out.z) * (cz - out.z) + climb * 8;
          if (score < bestScore) {
            bestScore = score;
            bestX = cx;
            bestZ = cz;
            found = true;
          }
        }
      }
      if (found) {
        out.x = bestX;
        out.z = bestZ;
      }
    }
  }

  // 4. 终检防落水：仅在坡度修正改动过坐标时复检（避免每步 7,000 次冗余河道采样）
  if (slopeAdjusted && isDeepWater(out.x, out.z)) {
    if (!isDeepWater(prevX, prevZ)) {
      clampToWorldInto(prevX, prevZ, out);
    } else {
      const pushed = pushOutOfRiver(out.x, out.z, 0.45);
      clampToWorldInto(pushed.x, pushed.z, out);
    }
  }
}

export function resolvePalisadeCollision(
  x: number,
  z: number,
  prevX: number,
  prevZ: number,
  extraMargin = 0.25,
  isCavalry = false,
): Vec2 {
  const out: Vec2 = { x: 0, z: 0 };
  resolvePalisadeCollisionInto(x, z, prevX, prevZ, extraMargin, isCavalry, out);
  return out;
}

export function nudgeOutOfPalisade(x: number, z: number, extraMargin = 0.6): Vec2 {
  const pos = clampToWorld(x, z);
  const center = getActiveCampCenter();
  const arcs = getActivePalisadeArcs();
  const cx = center.x;
  const cz = center.z;
  const dx = pos.x - cx;
  const dz = pos.z - cz;
  const r = hypot(dx, dz);
  const checkPad = PALISADE_HALF_THICKNESS + extraMargin + 3.0;
  if (r < palisadeMinRadius - checkPad || r > palisadeMaxRadius + checkPad || r < SAFE_EPS) {
    return pos;
  }

  const angle = Math.atan2(dz, dx);
  const thick = PALISADE_HALF_THICKNESS + extraMargin;
  for (const arc of arcs) {
    if (Math.abs(r - arc.radius) <= thick && isAngleInArc(angle, arc.startAngle, arc.endAngle, 0.03)) {
      const targetR = r < arc.radius ? arc.radius - thick - 0.5 : arc.radius + thick + 0.5;
      const invR = 1 / r;
      return clampToWorld(cx + dx * invR * targetR, cz + dz * invR * targetR);
    }
  }
  return pos;
}

const NUDGE_RADII = [3.5, 7.5, 13.0, 22.0, 34.0, 50.0, 72.0, 98.0];

const _nudgeOutScratch: Vec2 = { x: 0, z: 0 };

export function nudgeToSafeTerrainInto(
  x: number,
  z: number,
  extraPalisadeMargin: number,
  isCavalry: boolean,
  out: Vec2,
): void {
  const pal = nudgeOutOfPalisade(x, z, extraPalisadeMargin);
  let px = pal.x;
  let pz = pal.z;

  if (isDeepWater(px, pz)) {
    const pushed = pushOutOfRiver(px, pz, 5.0);
    const clamped = clampToWorld(pushed.x, pushed.z);
    px = clamped.x;
    pz = clamped.z;
  }

  if (
    isTraversableTarget(px, pz, isCavalry) &&
    !isBlockedByPalisade(px, pz, extraPalisadeMargin * 0.5)
  ) {
    out.x = px;
    out.z = pz;
    return;
  }

  const dirs = 16;
  for (let ri = 0; ri < NUDGE_RADII.length; ri++) {
    const rad = NUDGE_RADII[ri];
    let bestX = 0;
    let bestZ = 0;
    let bestDistSq = Infinity;
    let found = false;
    for (let di = 0; di < dirs; di++) {
      const ang = (TWO_PI * di) / dirs;
      const cand = clampToWorld(px + Math.cos(ang) * rad, pz + Math.sin(ang) * rad);
      if (
        isTraversableTarget(cand.x, cand.z, isCavalry) &&
        !isBlockedByPalisade(cand.x, cand.z, extraPalisadeMargin * 0.5)
      ) {
        const dSq = (cand.x - x) * (cand.x - x) + (cand.z - z) * (cand.z - z);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestX = cand.x;
          bestZ = cand.z;
          found = true;
        }
      }
    }
    if (found) {
      out.x = bestX;
      out.z = bestZ;
      return;
    }
  }

  const fallback =
    getActiveScenario() === 'training'
      ? { x: 0, z: 0 }
      : getMapRegion(px, pz) === 'sw_camp'
        ? WORLD.campCenter
        : WORLD.vanguardCenter;
  for (let step = 1; step <= 16; step++) {
    const tt = step / 16;
    const cx = px + (fallback.x - px) * tt;
    const cz = pz + (fallback.z - pz) * tt;
    if (
      isTraversableTarget(cx, cz, isCavalry) &&
      !isBlockedByPalisade(cx, cz, extraPalisadeMargin * 0.5)
    ) {
      out.x = cx;
      out.z = cz;
      return;
    }
  }

  out.x = fallback.x;
  out.z = fallback.z;
}

export function nudgeToSafeTerrain(
  x: number,
  z: number,
  extraPalisadeMargin = 0.6,
  isCavalry = false,
): Vec2 {
  nudgeToSafeTerrainInto(x, z, extraPalisadeMargin, isCavalry, _nudgeOutScratch);
  return { x: _nudgeOutScratch.x, z: _nudgeOutScratch.z };
}

export function resolveOrderPoint(x: number, z: number, isCavalry = false): ResolvedOrderPoint {
  const rawPoint: Vec2 = { x, z };
  const valid = isTraversableTarget(x, z, isCavalry) && !isBlockedByPalisade(x, z, 0.5);
  if (valid) {
    return { point: { x, z }, rawPoint, truncated: false };
  }
  const snapped = nudgeToSafeTerrain(x, z, 0.8, isCavalry);
  return { point: snapped, rawPoint, truncated: true };
}

/**
 * 右键拖拽拉阵型线解析：沿起点→终点步进检测，碰到不可通行区即截断（前端红线示警）并吸附到可通行端。
 */
export function resolveOrderLine(
  start: Vec2,
  end: Vec2,
  isCavalry = false,
): ResolvedOrderLine {
  const rawStart = clampToWorld(start.x, start.z);
  const rawEnd = clampToWorld(end.x, end.z);
  const startRes = resolveOrderPoint(rawStart.x, rawStart.z, isCavalry);
  const validStart = startRes.point;

  const dx = rawEnd.x - validStart.x;
  const dz = rawEnd.z - validStart.z;
  const len = hypot(dx, dz);
  if (len < 1e-3) {
    return {
      validStart,
      validEnd: validStart,
      rawStart,
      rawEnd,
      truncated: startRes.truncated,
    };
  }

  const steps = Math.max(8, Math.min(96, Math.ceil(len / 2.2)));
  let lastValid = validStart;
  let hitBlocked = startRes.truncated;

  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const sx = validStart.x + dx * t;
    const sz = validStart.z + dz * t;
    if (isTraversableTarget(sx, sz, isCavalry) && !isBlockedByPalisade(sx, sz, 0.45)) {
      lastValid = { x: sx, z: sz };
    } else {
      hitBlocked = true;
      break;
    }
  }

  return {
    validStart,
    validEnd: lastValid,
    rawStart,
    rawEnd,
    truncated: hitBlocked,
  };
}

export function steerAroundPalisade(
  fromX: number,
  fromZ: number,
  targetX: number,
  targetZ: number,
): Vec2 {
  const center = getActiveCampCenter();
  const cx = center.x;
  const cz = center.z;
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

  if (activeCampGates.length === 0) {
    return { x: targetX, z: targetZ };
  }

  let bestGate = activeCampGates[0];
  let bestCost = Infinity;
  for (const gate of activeCampGates) {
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

function routeAcrossFord(
  fromX: number,
  fromZ: number,
  ford: Vec2,
  nearNormX: number,
  nearNormZ: number,
  farNormX: number,
  farNormZ: number,
  finalTarget: Vec2,
  isCavalry: boolean,
): Vec2 {
  const distToFord = hypot(ford.x - fromX, ford.z - fromZ);
  if (distToFord > 22.0) {
    const approach = nudgeToSafeTerrain(
      ford.x + nearNormX * 22.0,
      ford.z + nearNormZ * 22.0,
      0.8,
      isCavalry,
    );
    const distApproach = hypot(approach.x - fromX, approach.z - fromZ);
    return distApproach > 8.0 ? approach : ford;
  }

  const exitPt = nudgeToSafeTerrain(
    ford.x + farNormX * 22.0,
    ford.z + farNormZ * 22.0,
    0.8,
    isCavalry,
  );
  const toExitDot =
    (exitPt.x - fromX) * farNormX + (exitPt.z - fromZ) * farNormZ;
  if (isInRiverFord(fromX, fromZ)) {
    return toExitDot > 5.0 ? exitPt : finalTarget;
  }
  const beforeFordDot = (ford.x - fromX) * farNormX + (ford.z - fromZ) * farNormZ;
  if (beforeFordDot > -3.0) {
    return ford;
  }
  return finalTarget;
}

function segmentClearOfImpassable(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  isCavalry: boolean,
): boolean {
  const d = hypot(bx - ax, bz - az);
  const steps = Math.max(4, Math.min(24, ((d / 6.0) | 0) + 1));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const sx = ax + (bx - ax) * t;
    const sz = az + (bz - az) * t;
    if (!isTraversableTarget(sx, sz, isCavalry)) return false;
  }
  return true;
}

export function steerAroundTerrain(
  fromX: number,
  fromZ: number,
  targetX: number,
  targetZ: number,
  isCavalry = false,
): Vec2 {
  const safeTarget = isTraversableTarget(targetX, targetZ, isCavalry)
    ? { x: targetX, z: targetZ }
    : nudgeToSafeTerrain(targetX, targetZ, 0.8, isCavalry);

  const totalDist = hypot(safeTarget.x - fromX, safeTarget.z - fromZ);
  if (totalDist < 1.5) return safeTarget;

  const samples = Math.max(8, Math.min(36, ((totalDist / 7.5) | 0) + 2));
  let crossesDeepWater = false;
  let crossesSteepCliff = false;
  let firstCliffDist = totalDist;
  for (let i = 1; i < samples; i++) {
    const t = i / samples;
    const sx = fromX + (safeTarget.x - fromX) * t;
    const sz = fromZ + (safeTarget.z - fromZ) * t;
    if (isDeepWater(sx, sz)) {
      crossesDeepWater = true;
      break;
    }
    if (!crossesSteepCliff && !isTraversableTarget(sx, sz, isCavalry)) {
      crossesSteepCliff = true;
      firstCliffDist = totalDist * t;
    }
  }

  let nextGoal = safeTarget;

  if (crossesDeepWater) {
    const fromReg: MapRegion = getMapRegion(fromX, fromZ);
    const tgtReg: MapRegion = getMapRegion(safeTarget.x, safeTarget.z);
    const fCon = getConfluenceFordCenter();
    const fSouth = getSouthSuziFordCenter();
    const fHun = getHunNorthFordCenter();

    if (fromReg === tgtReg) {
      const midX = (fromX + safeTarget.x) * 0.5;
      const midZ = (fromZ + safeTarget.z) * 0.5;
      if (isDeepWater(midX, midZ) || sampleRiverSignedDist(midX, midZ) < 10) {
        const anchor =
          fromReg === 'sw_camp'
            ? WORLD.campCenter
            : fromReg === 'east_peninsula'
              ? WORLD.vanguardCenter
              : WORLD.northPassCenter;
        const ax = anchor.x - midX;
        const az = anchor.z - midZ;
        const aLen = hypot(ax, az) || 1;
        nextGoal = nudgeToSafeTerrain(
          midX + (ax / aLen) * 26,
          midZ + (az / aLen) * 26,
          0.8,
          isCavalry,
        );
      }
    } else if (
      (fromReg === 'sw_camp' && tgtReg === 'east_peninsula') ||
      (fromReg === 'east_peninsula' && tgtReg === 'sw_camp')
    ) {
      const costC =
        hypot(fCon.x - fromX, fCon.z - fromZ) + hypot(safeTarget.x - fCon.x, safeTarget.z - fCon.z);
      const costS =
        hypot(fSouth.x - fromX, fSouth.z - fromZ) +
        hypot(safeTarget.x - fSouth.x, safeTarget.z - fSouth.z);
      const ford = costC <= costS ? fCon : fSouth;
      const fromWest = fromReg === 'sw_camp';
      nextGoal = routeAcrossFord(
        fromX,
        fromZ,
        ford,
        fromWest ? -0.838 : 0.838,
        fromWest ? 0.545 : -0.545,
        fromWest ? 0.838 : -0.838,
        fromWest ? -0.545 : 0.545,
        safeTarget,
        isCavalry,
      );
    } else if (
      (fromReg === 'north_hun' && tgtReg === 'east_peninsula') ||
      (fromReg === 'east_peninsula' && tgtReg === 'north_hun')
    ) {
      const fromNorth = fromReg === 'north_hun';
      nextGoal = routeAcrossFord(
        fromX,
        fromZ,
        fHun,
        fromNorth ? -0.447 : 0.447,
        fromNorth ? -0.894 : 0.894,
        fromNorth ? 0.447 : -0.447,
        fromNorth ? 0.894 : -0.894,
        safeTarget,
        isCavalry,
      );
    } else {
      // north_hun <-> sw_camp 两跳经停东半岛两渡口
      if (fromReg === 'north_hun') {
        nextGoal = routeAcrossFord(fromX, fromZ, fHun, -0.447, -0.894, 0.447, 0.894, fCon, isCavalry);
      } else {
        nextGoal = routeAcrossFord(fromX, fromZ, fCon, -0.838, 0.545, 0.838, -0.545, fHun, isCavalry);
      }
    }
  } else if (crossesSteepCliff) {
    // 遇到硬不可通行陡坡/崖壁（>24° 步 / >20° 骑）自动切向绕行
    const baseAng = Math.atan2(safeTarget.z - fromZ, safeTarget.x - fromX);
    const probeDist = clamp(firstCliffDist + 24, 22, Math.min(84, totalDist));
    const offsets = [0.45, -0.45, 0.85, -0.85, 1.25, -1.25, 1.65, -1.65];
    let bestDetour: Vec2 | null = null;
    let bestScore = Infinity;
    for (let oi = 0; oi < offsets.length; oi++) {
      const ang = baseAng + offsets[oi];
      const cx = fromX + Math.cos(ang) * probeDist;
      const cz = fromZ + Math.sin(ang) * probeDist;
      if (!isTraversableTarget(cx, cz, isCavalry)) continue;
      if (!segmentClearOfImpassable(fromX, fromZ, cx, cz, isCavalry)) continue;
      const score = hypot(safeTarget.x - cx, safeTarget.z - cz);
      if (score < bestScore) {
        bestScore = score;
        bestDetour = { x: cx, z: cz };
      }
    }
    if (bestDetour) {
      nextGoal = bestDetour;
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
  fordSpeedMulOverride?: number,
  directionalSlopeOverride?: number,
): number {
  const safeSlope = Number.isNaN(slope) ? 0 : slope;
  const isCav = isCavalryUnit(unitType);
  const maxSlope = getMaxTraversableSlope(isCav);

  let slopeFactor: number;
  if (directionalSlopeOverride !== undefined && Number.isFinite(directionalSlopeOverride)) {
    slopeFactor =
      directionalSlopeOverride >= 0
        ? clamp(1 - directionalSlopeOverride * 0.65, 0.55, 1.0)
        : clamp(1 + Math.abs(directionalSlopeOverride) * 0.4, 1.0, 1.2);
  } else {
    const slopePenalty = Math.max(0, safeSlope - (isCav ? 0.12 : 0.11)) * (isCav ? 1.55 : 1.3);
    slopeFactor = clamp(1 - slopePenalty, 0.55, 1.0);
  }

  // 中坡惩罚（高于可作战主坡面 15°、低于硬不可通行 20°/24°）：显著减速
  if (safeSlope > COMBAT_MAIN_SLOPE) {
    const midSpan = Math.max(0.05, maxSlope - COMBAT_MAIN_SLOPE);
    const midT = clamp((safeSlope - COMBAT_MAIN_SLOPE) / midSpan, 0, 1);
    const midMul = isCav ? 0.68 - midT * 0.24 : 0.78 - midT * 0.24;
    slopeFactor *= midMul;
  }

  const forestFactor = inForest ? (isCav ? 0.72 : faction === 'laterjin' ? 0.9 : 0.8) : 1.0;
  const fordFactor = inFord ? (fordSpeedMulOverride ?? (isCav ? 0.82 : 0.85)) : 1.0;
  const pathBonus =
    !inForest && !inFord && x < -90 && isOnWithdrawalPath(x, z) ? 1.05 : 1.0;
  return clamp(slopeFactor * forestFactor * fordFactor * pathBonus, 0.28, 1.2);
}

export function computeFormationLooseness(
  command: SquadCommand,
  orderState: OrderState,
  slope: number,
  inForest: boolean,
  formationShape: FormationShape = 'line',
): number {
  let factor = 1.0;
  if (command === 'HOLD_FORMATION') factor *= 0.86;
  else if (command === 'WITHDRAW') factor *= 1.12;
  else if (command === 'CHARGE') factor *= 0.94;

  if (formationShape === 'dense') factor *= 0.68;
  else if (formationShape === 'loose') factor *= 1.55;

  if (orderState === 'SHAKEN') factor += 0.12;
  else if (orderState === 'WAVERING') factor += 0.28;
  else if (orderState === 'ROUTED') factor += 0.65;

  if (inForest) factor += 0.16;
  const safeSlope = Number.isNaN(slope) ? 0 : slope;
  if (safeSlope > 0.22) factor += Math.min(0.22, (safeSlope - 0.22) * 0.85);

  return clamp(factor, 0.72, 2.25);
}

// ==================== 七兵种 & 四大主动阵法槽位计算 ====================

function pushCavalryWedgeSlots(
  p: FormationParams,
  looseness: number,
  fwdX: number,
  fwdZ: number,
  rightX: number,
  rightZ: number,
  jitterAmp: number,
  output: FormationSlot[],
): void {
  const colStep = 2.05 * looseness;
  const rowStep = 2.35 * looseness;

  // 预计算各排宽度（1, 3, 5, 7, ... 最宽 15）以居中楔形重心
  const rowCounts: number[] = [];
  let left = p.count;
  let r = 0;
  while (left > 0) {
    const cap = Math.min(left, Math.min(15, 1 + r * 2));
    rowCounts.push(cap);
    left -= cap;
    r++;
  }
  const numRows = rowCounts.length;
  let idx = 0;
  for (let rank = 0; rank < numRows; rank++) {
    const colsInRank = rowCounts[rank];
    const forwardOff = ((numRows - 1) * 0.45 - rank) * rowStep;
    for (let file = 0; file < colsInRank; file++) {
      const lateralOff = (file - (colsInRank - 1) * 0.5) * colStep;
      const tipPullBack = Math.abs(file - (colsInRank - 1) * 0.5) * 0.42 * rowStep;
      const jLat = slotJitter(idx, 1) * jitterAmp;
      const jFwd = slotJitter(idx, 2) * jitterAmp;
      const rawX = p.centerX + rightX * (lateralOff + jLat) + fwdX * (forwardOff - tipPullBack + jFwd);
      const rawZ = p.centerZ + rightZ * (lateralOff + jLat) + fwdZ * (forwardOff - tipPullBack + jFwd);
      const safe = nudgeToSafeTerrain(rawX, rawZ, 0.35, true);
      output.push({ x: safe.x, z: safe.z, rank, file });
      idx++;
    }
  }
}

function pushInfantryCircleSlots(
  p: FormationParams,
  looseness: number,
  fwdX: number,
  fwdZ: number,
  rightX: number,
  rightZ: number,
  jitterAmp: number,
  output: FormationSlot[],
): void {
  const ringStep = 1.32 * looseness;
  let remaining = p.count;
  let idx = 0;
  let ringIdx = 0;

  // 从外圈到内芯排列四面防御圆阵，彻底消除背面破绽
  const maxR = Math.max(2.6, Math.sqrt(p.count) * 0.72 * looseness);
  let r = maxR;
  while (remaining > 0) {
    if (r < 1.1 || remaining <= 4) {
      for (let i = 0; i < remaining; i++) {
        const a = (TWO_PI * i) / Math.max(1, remaining);
        const rad = remaining === 1 ? 0 : 0.85 * ringStep;
        const jLat = slotJitter(idx, 1) * jitterAmp;
        const jFwd = slotJitter(idx, 2) * jitterAmp;
        const rawX = p.centerX + rightX * (Math.cos(a) * rad + jLat) + fwdX * (Math.sin(a) * rad + jFwd);
        const rawZ = p.centerZ + rightZ * (Math.cos(a) * rad + jLat) + fwdZ * (Math.sin(a) * rad + jFwd);
        const safe = nudgeToSafeTerrain(rawX, rawZ, 0.35);
        output.push({ x: safe.x, z: safe.z, rank: ringIdx, file: i });
        idx++;
      }
      break;
    }

    const circumference = TWO_PI * r;
    const cap = Math.min(remaining, Math.max(8, Math.floor(circumference / ringStep)));
    for (let i = 0; i < cap; i++) {
      const a = (TWO_PI * i) / cap;
      const lat = Math.cos(a) * r;
      const fwd = Math.sin(a) * r;
      const jLat = slotJitter(idx, 1) * jitterAmp;
      const jFwd = slotJitter(idx, 2) * jitterAmp;
      const rawX = p.centerX + rightX * (lat + jLat) + fwdX * (fwd + jFwd);
      const rawZ = p.centerZ + rightZ * (lat + jLat) + fwdZ * (fwd + jFwd);
      const safe = nudgeToSafeTerrain(rawX, rawZ, 0.35);
      output.push({ x: safe.x, z: safe.z, rank: ringIdx, file: i });
      idx++;
    }
    remaining -= cap;
    r -= ringStep;
    ringIdx++;
  }
}

export function computeFormationSlots(p: FormationParams, output: FormationSlot[] = []): FormationSlot[] {
  output.length = 0;
  if (p.count <= 0) return output;

  const shape: FormationShape = p.formationShape ?? 'line';
  let looseness = computeFormationLooseness(p.command, p.orderState, p.slope, p.inForest, shape);
  if (isCavalryUnit(p.unitType) && looseness < 0.88) {
    looseness = 0.88;
  }

  const safeFacing = normalizeAngle(p.facing);
  const fwdX = Math.sin(safeFacing);
  const fwdZ = Math.cos(safeFacing);
  const rightX = Math.cos(safeFacing);
  const rightZ = -Math.sin(safeFacing);

  if (p.trainingPosture && p.unitType === 'ming_wagon_artillery') {
    // Ten permanent crews. Slots are in roll-call order (cart, eight flankers, rear attendant).
    const files = p.trainingPosture === 'march' ? 2 : 5;
    const width = p.trainingPosture === 'attack' ? 7.0 : 5.8;
    const rows = Math.ceil(Math.ceil(p.count / 10) / files);
    for (let i = 0; i < p.count; i++) {
      const crew = Math.floor(i / 10);
      const member = i % 10;
      const rank = Math.floor(crew / files);
      const file = crew % files;
      let lateral = (file - (files - 1) / 2) * width;
      let forward = ((rows - 1) / 2 - rank) * 6.8;
      if (member === 9) forward -= 3.1;
      else if (member > 0) {
        lateral += member % 2 === 1 ? -1.95 : 1.95;
        forward += (1.5 - Math.floor((member - 1) / 2)) * 1.35;
      }
      const point = nudgeToSafeTerrain(p.centerX + rightX * lateral + fwdX * forward,
        p.centerZ + rightZ * lateral + fwdZ * forward, 0.35);
      output.push({ ...point, rank, file });
    }
    return output;
  }

  let jitterAmp = 0.12;
  if (p.orderState === 'ROUTED') jitterAmp = 0.55;
  else if (p.orderState === 'WAVERING') jitterAmp = 0.3;
  else if (p.inForest) jitterAmp = 0.22;
  else if (p.command === 'HOLD_FORMATION' || shape === 'dense') jitterAmp = 0.06;

  if (shape === 'special' && p.command !== 'WITHDRAW') {
    if (isCavalryUnit(p.unitType)) {
      pushCavalryWedgeSlots(p, looseness, fwdX, fwdZ, rightX, rightZ, jitterAmp, output);
    } else {
      pushInfantryCircleSlots(p, looseness, fwdX, fwdZ, rightX, rightZ, jitterAmp, output);
    }
    return output;
  }

  let maxCols: number;
  let baseColSpacing: number;
  let baseRowSpacing: number;
  let crescentCurve = 0;

  const isGrandCount = p.count > 180;
  const infMaxColCap = isGrandCount ? 30 : 22;
  const cavMaxColCap = isGrandCount ? 22 : 16;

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
            ? clamp(Math.round(Math.sqrt(p.count * 2.6)), 10, cavMaxColCap)
            : Math.max(1, (p.count + 1) >> 1);
      } else {
        maxCols =
          p.count > 30
            ? clamp(Math.round(Math.sqrt(p.count * 2.4)), 10, isGrandCount ? 20 : 15)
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
            ? clamp(Math.round(Math.sqrt(p.count * 3.4)), 14, infMaxColCap)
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
            ? clamp(Math.round(Math.sqrt(p.count * 2.8)), 12, isGrandCount ? 26 : 18)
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
            ? clamp(Math.round(Math.sqrt(p.count * 3.2)), 14, infMaxColCap)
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
            ? clamp(Math.round(Math.sqrt(p.count * 3.6)), 15, infMaxColCap)
            : Math.min(8, p.count);
      break;

    case 'ming_archer':
      baseColSpacing = p.count > 35 ? 1.42 : 1.78;
      baseRowSpacing = p.count > 35 ? 1.44 : 1.68;
      maxCols =
        p.command === 'WITHDRAW'
          ? p.count > 35
            ? 8
            : 4
          : p.count > 35
            ? clamp(Math.round(Math.sqrt(p.count * 3.3)), 14, isGrandCount ? 28 : 20)
            : p.count >= 14
              ? 9
              : Math.min(8, p.count);
      crescentCurve = p.count > 35 ? 0.04 : 0.08;
      break;

    case 'ming_wagon_artillery':
      baseColSpacing = 4.4;
      baseRowSpacing = 4.8;
      maxCols = p.command === 'WITHDRAW' ? Math.min(2, p.count) : Math.min(p.count, 6);
      crescentCurve = 0;
      break;

    default: // laterjin_archer
      baseColSpacing = p.count > 35 ? 1.45 : 1.8;
      baseRowSpacing = p.count > 35 ? 1.46 : 1.72;
      maxCols =
        p.command === 'WITHDRAW'
          ? p.count > 35
            ? 8
            : 4
          : p.count > 35
            ? clamp(Math.round(Math.sqrt(p.count * 3.2)), 14, isGrandCount ? 28 : 20)
            : p.count >= 14
              ? 9
              : Math.min(8, p.count);
      crescentCurve = p.count > 35 ? 0.04 : 0.1;
      break;
  }

  if (p.trainingPosture) {
    maxCols = TRAINING_COLUMNS[p.trainingPosture];
    // Mounted slots must clear the 2.15 ally separation radius, including slot jitter.
    const mounted = isCavalryUnit(p.unitType);
    baseColSpacing = mounted ? 2.45 : 1.25;
    baseRowSpacing = mounted ? 2.6 : 1.35;
    looseness = p.trainingPosture === 'defend' ? 0.98 : 1.05;
    crescentCurve = 0;
  } else if (p.customCols != null && p.command !== 'WITHDRAW') {
    maxCols = clamp(Math.round(p.customCols), 4, Math.min(p.count, 40));
    crescentCurve = 0;
  } else if (
    p.count > 60 &&
    (p.command === 'MOVE' || p.command === 'ATTACK') &&
    isInRiverFord(p.centerX, p.centerZ)
  ) {
    // 大军涉渡浅滩时自动束阵过河，防止超宽方阵边缘卡在深水河岸
    maxCols = Math.min(maxCols, isCavalryUnit(p.unitType) ? 8 : 12);
    crescentCurve = 0;
  }

  maxCols = Math.max(1, maxCols | 0);
  const colSpacing = baseColSpacing * looseness;
  const rowSpacing = baseRowSpacing * looseness;
  const numRows = Math.ceil(p.count / maxCols);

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

      const isCav = isCavalryUnit(p.unitType);
      if (
        p.count > 120 &&
        !isDeepWater(rawX, rawZ) &&
        isTraversableTarget(rawX, rawZ, isCav) &&
        !isBlockedByPalisade(rawX, rawZ, 0.35)
      ) {
        output.push({ x: rawX, z: rawZ, rank, file });
      } else {
        const safe = nudgeToSafeTerrain(rawX, rawZ, 0.35, isCav);
        output.push({ x: safe.x, z: safe.z, rank, file });
      }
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

interface SquadFootprint {
  width: number;
  depth: number;
}

export function estimateSquadFootprint(unitType: UnitType | undefined, count?: number): SquadFootprint {
  if (unitType === 'ming_wagon_artillery') {
    const effCount = Math.max(1, count ?? 6);
    const cols = Math.min(effCount, 6);
    const rows = Math.ceil(effCount / Math.max(1, cols));
    return {
      width: Math.max(10.0, (cols - 1) * 4.4 + 3.8),
      depth: Math.max(5.5, (rows - 1) * 4.8 + 4.2),
    };
  }
  const isCav = unitType ? isCavalryUnit(unitType) : false;
  const effCount = Math.max(1, count ?? (isCav ? 40 : 60));
  const isGrand = effCount > 180;

  if (isCav) {
    const baseCol = effCount > 30 ? 2.15 : 2.45;
    const baseRow = effCount > 30 ? 2.55 : 2.95;
    const cols =
      effCount > 30
        ? clamp(Math.round(Math.sqrt(effCount * 2.4)), 10, isGrand ? 20 : 15)
        : effCount >= 14
          ? 8
          : Math.min(7, effCount);
    const rows = Math.ceil(effCount / Math.max(1, cols));
    return {
      width: Math.max(8.5, (cols - 1) * baseCol + 2.2),
      depth: Math.max(6.5, (rows - 1) * baseRow + 2.4),
    };
  }

  const isRanged =
    unitType === 'ming_matchlock' ||
    unitType === 'ming_archer' ||
    unitType === 'laterjin_archer';
  const baseCol = isRanged ? (effCount > 35 ? 1.43 : 1.84) : effCount > 35 ? 1.26 : 1.48;
  const baseRow = isRanged ? (effCount > 35 ? 1.45 : 1.72) : effCount > 35 ? 1.3 : 1.48;
  const cols =
    effCount > 35
      ? clamp(Math.round(Math.sqrt(effCount * 3.2)), 14, isGrand ? 30 : 22)
      : Math.min(9, effCount);
  const rows = Math.ceil(effCount / Math.max(1, cols));
  return {
    width: Math.max(8.0, (cols - 1) * baseCol + 1.6),
    depth: Math.max(5.5, (rows - 1) * baseRow + 1.6),
  };
}

/**
 * 落点去重叠求解器：保证多营目标点在经过地形吸附（nudgeToSafeTerrain）后仍保持安全间距，不发生目标点叠合。
 */
function deoverlapSquadTargets(
  targets: SquadMoveTarget[],
  unitTypes: readonly UnitType[] | undefined,
  squadCounts: readonly number[] | undefined,
  rightX: number,
  rightZ: number,
  fwdX: number,
  fwdZ: number,
  fwdMargin = 2.0,
): void {
  const n = targets.length;
  if (n <= 1) return;

  const footprints: SquadFootprint[] = new Array(n);
  const isCavs: boolean[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const ut = unitTypes?.[i];
    isCavs[i] = ut ? isCavalryUnit(ut) : false;
    footprints[i] = estimateSquadFootprint(ut, squadCounts?.[i]);
  }

  const latMargin = 2.4;
  for (let iter = 0; iter < 6; iter++) {
    let anyMoved = false;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const ti = targets[i];
        const tj = targets[j];
        const dx = tj.x - ti.x;
        const dz = tj.z - ti.z;

        const minLat = Math.min(44, (footprints[i].width + footprints[j].width) * 0.5 + latMargin);
        const minFwd = Math.min(28, (footprints[i].depth + footprints[j].depth) * 0.5 + fwdMargin);

        const latProj = dx * rightX + dz * rightZ;
        const fwdProj = dx * fwdX + dz * fwdZ;
        const normLat = latProj / minLat;
        const normFwd = fwdProj / minFwd;
        const ellipSq = normLat * normLat + normFwd * normFwd;
        if (ellipSq >= 0.98) continue;

        let pushX: number;
        let pushZ: number;
        if (ellipSq < 1e-4) {
          // 完全重合时沿阵面横向（或轻微纵深错开）推开
          const side = ((i + j) & 1) === 0 ? 1 : -1;
          pushX = rightX * minLat * 0.52 * side;
          pushZ = rightZ * minLat * 0.52 * side;
        } else {
          const ellipDist = Math.sqrt(ellipSq);
          const scale = (1.02 - ellipDist) / ellipDist;
          const dLat = latProj * scale * 0.52;
          const dFwd = fwdProj * scale * 0.52;
          pushX = rightX * dLat + fwdX * dFwd;
          pushZ = rightZ * dLat + fwdZ * dFwd;
        }

        const candIx = ti.x - pushX;
        const candIz = ti.z - pushZ;
        const candJx = tj.x + pushX;
        const candJz = tj.z + pushZ;

        const validI = isTraversableTarget(candIx, candIz, isCavs[i]) && !isBlockedByPalisade(candIx, candIz, 0.8);
        const validJ = isTraversableTarget(candJx, candJz, isCavs[j]) && !isBlockedByPalisade(candJx, candJz, 0.8);

        if (validI && validJ) {
          ti.x = candIx;
          ti.z = candIz;
          tj.x = candJx;
          tj.z = candJz;
          anyMoved = true;
        } else if (validI) {
          ti.x = candIx - pushX * 0.5;
          ti.z = candIz - pushZ * 0.5;
          if (!isTraversableTarget(ti.x, ti.z, isCavs[i]) || isBlockedByPalisade(ti.x, ti.z, 0.8)) {
            ti.x = candIx;
            ti.z = candIz;
          }
          anyMoved = true;
        } else if (validJ) {
          tj.x = candJx + pushX * 0.5;
          tj.z = candJz + pushZ * 0.5;
          if (!isTraversableTarget(tj.x, tj.z, isCavs[j]) || isBlockedByPalisade(tj.x, tj.z, 0.8)) {
            tj.x = candJx;
            tj.z = candJz;
          }
          anyMoved = true;
        } else {
          // 两侧直接外推受地形限制时，尝试沿切向或安全邻域散开以摆脱叠合
          const safeJ = nudgeToSafeTerrain(tj.x + pushX * 1.4, tj.z + pushZ * 1.4, 1.0, isCavs[j]);
          if (hypot(safeJ.x - ti.x, safeJ.z - ti.z) > hypot(dx, dz) + 0.6) {
            tj.x = safeJ.x;
            tj.z = safeJ.z;
            anyMoved = true;
          }
        }
      }
    }
    if (!anyMoved) break;
  }
}

/**
 * 统一五层步骑协同自动分层求解器（单点多营移动与右键拖线拉阵共用同一套层序）【游戏改编】：
 * - 第 1 线：圆牌刀盾前排（基准 0m）
 * - 第 2 线：步营长枪 / 后金重步次排（基准 -6.0m）
 * - 第 3 线：火绳鸟铳中排（基准 -14.0m）
 * - 第 4 线：步弓后排高抛曲射（基准 -20.0m）
 * - 两翼偏后：战骑护肩（基准 -16.0m 且外移，严禁超前步兵正面）
 */
function computeUnifiedLayeredTargets(
  squadCenters: readonly Vec2[],
  anchorX: number,
  anchorZ: number,
  avgX: number,
  avgZ: number,
  facing: number,
  fwdX: number,
  fwdZ: number,
  rightX: number,
  rightZ: number,
  unitTypes: readonly UnitType[],
  footprints: readonly SquadFootprint[],
  hasDynamicCounts: boolean,
  lineSpanLen: number | null,
  gapMargin: number,
): SquadMoveTarget[] | null {
  const n = squadCenters.length;
  const shieldIndices: number[] = [];
  const spearIndices: number[] = [];
  const matchlockIndices: number[] = [];
  const archerIndices: number[] = [];
  const wagonIndices: number[] = [];
  const cavIndices: number[] = [];

  for (let i = 0; i < n; i++) {
    const ut = unitTypes[i];
    if (isCavalryUnit(ut)) cavIndices.push(i);
    else if (ut === 'ming_wagon_artillery') wagonIndices.push(i);
    else if (ut === 'ming_shield_guard') shieldIndices.push(i);
    else if (ut === 'ming_matchlock') matchlockIndices.push(i);
    else if (ut === 'ming_archer' || ut === 'laterjin_archer') archerIndices.push(i);
    else spearIndices.push(i);
  }

  const roleGroups =
    (shieldIndices.length > 0 ? 1 : 0) +
    (spearIndices.length > 0 ? 1 : 0) +
    (matchlockIndices.length > 0 ? 1 : 0) +
    (archerIndices.length > 0 ? 1 : 0) +
    (wagonIndices.length > 0 ? 1 : 0) +
    (cavIndices.length > 0 ? 1 : 0);

  if (roleGroups < 2) return null;

  const results = new Array<SquadMoveTarget>(n);
  const sortBucket = (indices: number[]): number[] => {
    const subCenters = indices.map((idx) => squadCenters[idx]);
    const localOrder = sortSquadIndicesByAxis(subCenters, avgX, avgZ, rightX, rightZ);
    return localOrder.map((localIdx) => indices[localIdx]);
  };
  const maxDepthOf = (indices: readonly number[]): number => {
    let m = 0;
    for (const idx of indices) m = Math.max(m, footprints[idx].depth);
    return m;
  };

  let infHalfSpan = 9.0;
  const placeInfantryLayer = (
    indices: number[],
    fwdOff: number,
    spanScale: number,
    minStep: number,
  ): void => {
    const ordered = sortBucket(indices);
    const cnt = ordered.length;
    if (cnt === 0) return;

    const offsets = new Array<number>(cnt);
    offsets[0] = 0;
    const baseUniformStep =
      lineSpanLen !== null && cnt > 1
        ? Math.max(minStep, (lineSpanLen * spanScale) / cnt)
        : minStep;

    for (let slot = 1; slot < cnt; slot++) {
      const prevFp = footprints[ordered[slot - 1]];
      const curFp = footprints[ordered[slot]];
      const fpStep = (prevFp.width + curFp.width) * 0.5 + gapMargin;
      const step =
        hasDynamicCounts || lineSpanLen === null
          ? Math.max(baseUniformStep, fpStep)
          : baseUniformStep;
      offsets[slot] = offsets[slot - 1] + step;
    }

    const halfTotal = offsets[cnt - 1] * 0.5;
    const edgeHalfW =
      Math.max(footprints[ordered[0]].width, footprints[ordered[cnt - 1]].width) * 0.5;
    infHalfSpan = Math.max(
      infHalfSpan,
      halfTotal + (hasDynamicCounts || lineSpanLen === null ? edgeHalfW : 4.0),
    );

    for (let slot = 0; slot < cnt; slot++) {
      const lat = offsets[slot] - halfTotal;
      const safe = nudgeToSafeTerrain(
        anchorX + rightX * lat + fwdX * fwdOff,
        anchorZ + rightZ * lat + fwdZ * fwdOff,
        1.0,
        false,
      );
      results[ordered[slot]] = { x: safe.x, z: safe.z, facing };
    }
  };

  const shieldDepth = maxDepthOf(shieldIndices);
  const spearDepth = maxDepthOf(spearIndices);
  const matchlockDepth = maxDepthOf(matchlockIndices);
  const archerDepth = maxDepthOf(archerIndices);
  const wagonDepth = maxDepthOf(wagonIndices);

  const hasShield = shieldIndices.length > 0;
  const hasSpear = spearIndices.length > 0;
  const hasMatchlock = matchlockIndices.length > 0;
  const hasArcher = archerIndices.length > 0;
  const hasWagon = wagonIndices.length > 0;
  const hasMelee = hasShield || hasSpear;
  const hasInf = hasMelee || hasMatchlock || hasArcher || hasWagon;

  let shieldFwdOff = FORMATION_DEPTH_OFFSETS.SHIELD_M;
  if (hasShield) {
    placeInfantryLayer(shieldIndices, shieldFwdOff, 0.85, 12.0);
  }

  let spearFwdOff = hasShield ? FORMATION_DEPTH_OFFSETS.SPEAR_M : 0;
  if (hasShield && hasDynamicCounts) {
    spearFwdOff = Math.min(
      spearFwdOff,
      shieldFwdOff - Math.max(6.0, (shieldDepth + spearDepth) * 0.5 + 2.4),
    );
  }
  if (hasSpear) {
    placeInfantryLayer(spearIndices, spearFwdOff, 0.9, 12.0);
  }

  let matchlockFwdOff = 0;
  if (hasMatchlock) {
    if (hasShield && hasSpear) {
      matchlockFwdOff = FORMATION_DEPTH_OFFSETS.MATCHLOCK_M;
      if (hasDynamicCounts) {
        matchlockFwdOff = Math.min(
          matchlockFwdOff,
          spearFwdOff - Math.max(7.5, (spearDepth + matchlockDepth) * 0.5 + 2.8),
        );
      }
    } else if (hasMelee) {
      const frontOff = hasShield ? shieldFwdOff : spearFwdOff;
      const frontD = hasShield ? shieldDepth : spearDepth;
      matchlockFwdOff = Math.min(
        -11.0,
        frontOff - (hasDynamicCounts ? Math.max(8.5, (frontD + matchlockDepth) * 0.5 + 2.8) : 11.0),
      );
    }
    placeInfantryLayer(matchlockIndices, matchlockFwdOff, 0.72, 11.5);
  }

  let archerFwdOff = 0;
  if (hasArcher) {
    if (hasMatchlock) {
      archerFwdOff = Math.min(
        FORMATION_DEPTH_OFFSETS.ARCHER_M,
        matchlockFwdOff -
          (hasDynamicCounts ? Math.max(6.0, (matchlockDepth + archerDepth) * 0.5 + 2.4) : 6.0),
      );
    } else if (hasShield && hasSpear) {
      archerFwdOff = Math.min(
        FORMATION_DEPTH_OFFSETS.MATCHLOCK_M,
        spearFwdOff -
          (hasDynamicCounts ? Math.max(7.5, (spearDepth + archerDepth) * 0.5 + 2.6) : 8.0),
      );
    } else if (hasMelee) {
      const frontOff = hasShield ? shieldFwdOff : spearFwdOff;
      const frontD = hasShield ? shieldDepth : spearDepth;
      archerFwdOff = Math.min(
        -12.0,
        frontOff - (hasDynamicCounts ? Math.max(9.0, (frontD + archerDepth) * 0.5 + 2.6) : 12.0),
      );
    }
    placeInfantryLayer(archerIndices, archerFwdOff, 0.7, 11.0);
  }

  if (hasWagon) {
    let wagonFwdOff = 0;
    if (hasArcher) {
      wagonFwdOff = Math.min(
        FORMATION_DEPTH_OFFSETS.WAGON_M,
        archerFwdOff - (hasDynamicCounts ? Math.max(6.5, (archerDepth + wagonDepth) * 0.5 + 3.0) : 6.5),
      );
    } else if (hasMatchlock) {
      wagonFwdOff = Math.min(
        FORMATION_DEPTH_OFFSETS.WAGON_M,
        matchlockFwdOff -
          (hasDynamicCounts ? Math.max(7.5, (matchlockDepth + wagonDepth) * 0.5 + 3.0) : 8.5),
      );
    } else if (hasMelee) {
      const frontOff = hasSpear ? spearFwdOff : shieldFwdOff;
      const frontD = hasSpear ? spearDepth : shieldDepth;
      wagonFwdOff = Math.min(
        -12.0,
        frontOff - (hasDynamicCounts ? Math.max(9.0, (frontD + wagonDepth) * 0.5 + 3.2) : 12.0),
      );
    }
    placeInfantryLayer(wagonIndices, wagonFwdOff, 0.75, 14.0);
  }

  if (cavIndices.length > 0) {
    const orderedCav = sortBucket(cavIndices);
    const cCount = orderedCav.length;
    const cavFwdOff = hasMelee
      ? Math.min(
          FORMATION_DEPTH_OFFSETS.CAVALRY_M,
          hasSpear ? spearFwdOff - 8.5 : shieldFwdOff - 12.0,
        )
      : hasInf
        ? -10.0
        : 0;
    let maxCavW = 10.0;
    for (const ci of orderedCav) maxCavW = Math.max(maxCavW, footprints[ci].width);
    const wingStart =
      infHalfSpan +
      (hasDynamicCounts || lineSpanLen === null
        ? Math.max(
            FORMATION_DEPTH_OFFSETS.CAVALRY_WING_EXTRA_LATERAL_M * 0.5,
            maxCavW * 0.5 + gapMargin,
          )
        : 9.5);
    const wingStep = Math.max(11.5, maxCavW + gapMargin);

    if (cCount === 1) {
      const idx = orderedCav[0];
      const sideDot =
        (squadCenters[idx].x - avgX) * rightX + (squadCenters[idx].z - avgZ) * rightZ;
      const lat = sideDot < 0 ? -wingStart : wingStart;
      const safe = nudgeToSafeTerrain(
        anchorX + rightX * lat + fwdX * cavFwdOff,
        anchorZ + rightZ * lat + fwdZ * cavFwdOff,
        1.0,
        true,
      );
      results[idx] = { x: safe.x, z: safe.z, facing };
    } else {
      const leftCount = cCount >> 1;
      for (let i = 0; i < leftCount; i++) {
        const lat = -(wingStart + (leftCount - 1 - i) * wingStep);
        const safe = nudgeToSafeTerrain(
          anchorX + rightX * lat + fwdX * cavFwdOff,
          anchorZ + rightZ * lat + fwdZ * cavFwdOff,
          1.0,
          true,
        );
        results[orderedCav[i]] = { x: safe.x, z: safe.z, facing };
      }
      for (let i = leftCount; i < cCount; i++) {
        const lat = wingStart + (i - leftCount) * wingStep;
        const safe = nudgeToSafeTerrain(
          anchorX + rightX * lat + fwdX * cavFwdOff,
          anchorZ + rightZ * lat + fwdZ * cavFwdOff,
          1.0,
          true,
        );
        results[orderedCav[i]] = { x: safe.x, z: safe.z, facing };
      }
    }
  }

  return results;
}

export function computeMultiSquadTargets(
  squadCenters: readonly Vec2[],
  destX: number,
  destZ: number,
  explicitFacing?: number,
  unitTypes?: readonly UnitType[],
  squadCounts?: readonly number[],
  hints?: readonly FormationSquadHint[],
): SquadMoveTarget[] {
  const n = squadCenters.length;
  if (n === 0) return [];
  if (unitTypes && unitTypes.length === n && hasCompanyHints(hints)) {
    const planned = planCompanyPointFormation(
      squadCenters,
      unitTypes,
      hints!,
      destX,
      destZ,
      explicitFacing,
    );
    if (planned) return planned.targets;
  }

  let avgX = 0;
  let avgZ = 0;
  for (let i = 0; i < n; i++) {
    avgX += squadCenters[i].x;
    avgZ += squadCenters[i].z;
  }
  avgX /= n;
  avgZ /= n;

  const anyCav = unitTypes ? unitTypes.some((u) => isCavalryUnit(u)) : false;
  const safeDest = nudgeToSafeTerrain(destX, destZ, 1.0, anyCav);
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
    const isCav0 = unitTypes ? isCavalryUnit(unitTypes[0]) : false;
    const singleSafe = nudgeToSafeTerrain(destX, destZ, 1.0, isCav0);
    return [{ x: singleSafe.x, z: singleSafe.z, facing }];
  }

  const fwdX = Math.sin(facing);
  const fwdZ = Math.cos(facing);
  const rightX = Math.cos(facing);
  const rightZ = -Math.sin(facing);
  const gapMargin = isOnWithdrawalPath(safeDest.x, safeDest.z) ? 2.6 : 3.8;

  const footprints: SquadFootprint[] = new Array(n);
  let totalSingleRowWidth = 0;
  for (let i = 0; i < n; i++) {
    footprints[i] = estimateSquadFootprint(unitTypes?.[i], squadCounts?.[i]);
    totalSingleRowWidth += footprints[i].width + (i > 0 ? gapMargin : 0);
  }

  // 混编单点移动与拖线拉阵严格走同一套五层自动分层（盾 0 → 枪 -6 → 铳 -14 → 弓 -20 → 骑两翼 -16）
  if (unitTypes && unitTypes.length === n) {
    const hasDynamicCounts = Boolean(squadCounts && squadCounts.length === n);
    const layered = computeUnifiedLayeredTargets(
      squadCenters,
      safeDest.x,
      safeDest.z,
      avgX,
      avgZ,
      facing,
      fwdX,
      fwdZ,
      rightX,
      rightZ,
      unitTypes,
      footprints,
      hasDynamicCounts,
      null,
      gapMargin,
    );
    if (layered) {
      deoverlapSquadTargets(layered, unitTypes, squadCounts, rightX, rightZ, fwdX, fwdZ, 2.0);
      return layered;
    }
  }

  const results = new Array<SquadMoveTarget>(n);
  const placeRow = (rowIndices: number[], fwdOffset: number): number => {
    const subCenters = rowIndices.map((idx) => squadCenters[idx]);
    const localOrder = sortSquadIndicesByAxis(subCenters, avgX, avgZ, rightX, rightZ);
    const ordered = localOrder.map((li) => rowIndices[li]);
    const cnt = ordered.length;
    const offsets = new Array<number>(cnt);
    offsets[0] = 0;
    for (let s = 1; s < cnt; s++) {
      const prevFp = footprints[ordered[s - 1]];
      const curFp = footprints[ordered[s]];
      const step = Math.max(
        isOnWithdrawalPath(safeDest.x, safeDest.z) ? 10.5 : 14.0,
        (prevFp.width + curFp.width) * 0.5 + gapMargin,
      );
      offsets[s] = offsets[s - 1] + step;
    }
    const midOff = cnt > 0 ? offsets[cnt - 1] * 0.5 : 0;
    for (let s = 0; s < cnt; s++) {
      const origIdx = ordered[s];
      const isCav = unitTypes ? isCavalryUnit(unitTypes[origIdx]) : false;
      const lat = offsets[s] - midOff;
      const safe = nudgeToSafeTerrain(
        safeDest.x + rightX * lat + fwdX * fwdOffset,
        safeDest.z + rightZ * lat + fwdZ * fwdOffset,
        1.0,
        isCav,
      );
      results[origIdx] = { x: safe.x, z: safe.z, facing };
    }
    if (cnt === 0) return 0;
    const edgeHalf = Math.max(footprints[ordered[0]].width, footprints[ordered[cnt - 1]].width) * 0.5;
    return midOff + edgeHalf;
  };

  // 大军团（>=5 营且单排展开超过 130m 的同兵种编组）自动分前后两梯队，避免两侧撞崖或被河岸挤回叠成一团
  if (n >= 5 && totalSingleRowWidth > 130) {
    const frontRow: number[] = [];
    const rearRow: number[] = [];
    const allOrd = sortSquadIndicesByAxis(squadCenters, avgX, avgZ, fwdX, fwdZ);
    const split = Math.ceil(n * 0.5);
    for (let i = 0; i < n; i++) {
      if (i < n - split) rearRow.push(allOrd[i]);
      else frontRow.push(allOrd[i]);
    }

    let frontMaxDepth = 8;
    let rearMaxDepth = 8;
    for (const idx of frontRow) frontMaxDepth = Math.max(frontMaxDepth, footprints[idx].depth);
    for (const idx of rearRow) rearMaxDepth = Math.max(rearMaxDepth, footprints[idx].depth);
    const rowGap = (frontMaxDepth + rearMaxDepth) * 0.5 + 5.2;

    placeRow(frontRow, rowGap * 0.45);
    placeRow(rearRow, -rowGap * 0.55);
  } else {
    const allIndices = new Array<number>(n);
    for (let i = 0; i < n; i++) allIndices[i] = i;
    placeRow(allIndices, 0);
  }

  deoverlapSquadTargets(results, unitTypes, squadCounts, rightX, rightZ, fwdX, fwdZ, 2.2);
  return results;
}

export function computePreserveFormationTargets(
  squadCenters: readonly Vec2[],
  destX: number,
  destZ: number,
  explicitFacing?: number,
  unitTypes?: readonly UnitType[],
  squadCounts?: readonly number[],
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

  const anyCav = unitTypes ? unitTypes.some((u) => isCavalryUnit(u)) : false;
  const safeDest = nudgeToSafeTerrain(destX, destZ, 1.0, anyCav);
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
    const isCav0 = unitTypes ? isCavalryUnit(unitTypes[0]) : false;
    const singleSafe = nudgeToSafeTerrain(destX, destZ, 1.0, isCav0);
    return [{ x: singleSafe.x, z: singleSafe.z, facing }];
  }

  const results = new Array<SquadMoveTarget>(n);
  for (let i = 0; i < n; i++) {
    const isCav = unitTypes ? isCavalryUnit(unitTypes[i]) : false;
    const offX = squadCenters[i].x - avgX;
    const offZ = squadCenters[i].z - avgZ;
    const safe = nudgeToSafeTerrain(safeDest.x + offX, safeDest.z + offZ, 1.0, isCav);
    results[i] = { x: safe.x, z: safe.z, facing };
  }
  const fwdX = Math.sin(facing);
  const fwdZ = Math.cos(facing);
  const rightX = Math.cos(facing);
  const rightZ = -Math.sin(facing);
  if (squadCounts && squadCounts.length === n) {
    deoverlapSquadTargets(results, unitTypes, squadCounts, rightX, rightZ, fwdX, fwdZ, 1.8);
  }
  return results;
}

/**
 * 多营右键拖拽拉阵型线解算器（与单点多营移动共用统一五层步骑协同自动分层）【游戏改编】：
 * - 第 1 线：圆牌刀盾（0m 前沿抗箭盾墙）
 * - 第 2 线：步营长枪 / 后金重步（-6.0m 跨盾拒骑/支撑）
 * - 第 3 线：火绳鸟铳（-14.0m 分层轮放/齐射）
 * - 第 4 线：步弓（-20.0m 后排高抛曲射）
 * - 左右外翼偏后：战骑护肩（-16.0m 且外移，严禁超前步兵正面）
 */
export function computeLineFormationTargets(
  squadCenters: readonly Vec2[],
  lineStart: Vec2,
  lineEnd: Vec2,
  singleUnitSpacing = 1.38,
  unitTypes?: readonly UnitType[],
  squadCounts?: readonly number[],
  hints?: readonly FormationSquadHint[],
): SquadMoveTarget[] {
  const n = squadCenters.length;
  if (n === 0) return [];
  if (unitTypes && unitTypes.length === n && hasCompanyHints(hints)) {
    const planned = planCompanyLineFormation(
      squadCenters,
      unitTypes,
      hints!,
      lineStart,
      lineEnd,
      singleUnitSpacing,
    );
    if (planned) return planned.targets;
  }

  const anyCavLine = unitTypes ? unitTypes.some((u) => isCavalryUnit(u)) : false;
  const resolvedLine = resolveOrderLine(lineStart, lineEnd, anyCavLine);
  const startClamped = resolvedLine.validStart;
  const endClamped = resolvedLine.validEnd;

  const lx = endClamped.x - startClamped.x;
  const lz = endClamped.z - startClamped.z;
  const lineLen = hypot(lx, lz);
  if (lineLen < 2.5) {
    return computeMultiSquadTargets(
      squadCenters,
      endClamped.x,
      endClamped.z,
      undefined,
      unitTypes,
      squadCounts,
    );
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
    const isCav0 = unitTypes ? isCavalryUnit(unitTypes[0]) : false;
    const safeMid = nudgeToSafeTerrain(midX, midZ, 1.0, isCav0);
    const cols = clamp(Math.round(lineLen / Math.max(1.1, singleUnitSpacing)), 4, 40);
    return [{ x: safeMid.x, z: safeMid.z, facing, customCols: cols }];
  }

  const hasDynamicCounts = Boolean(squadCounts && squadCounts.length === n);
  const footprints: SquadFootprint[] = new Array(n);
  for (let i = 0; i < n; i++) {
    footprints[i] = estimateSquadFootprint(unitTypes?.[i], squadCounts?.[i]);
  }
  if (unitTypes && unitTypes.length === n) {
    const layered = computeUnifiedLayeredTargets(
      squadCenters,
      midX,
      midZ,
      avgX,
      avgZ,
      facing,
      fwdX,
      fwdZ,
      rightX,
      rightZ,
      unitTypes,
      footprints,
      hasDynamicCounts,
      lineLen,
      3.2,
    );
    if (layered) {
      if (hasDynamicCounts) {
        deoverlapSquadTargets(layered, unitTypes, squadCounts, rightX, rightZ, fwdX, fwdZ, 2.0);
      }
      return layered;
    }
  }

  const orderIndices = sortSquadIndicesByAxis(squadCenters, avgX, avgZ, rightX, rightZ);
  const offsets = new Array<number>(n);
  offsets[0] = 0;
  const uniformStep = Math.max(11.5, lineLen / n);
  for (let slot = 1; slot < n; slot++) {
    const prevFp = footprints[orderIndices[slot - 1]];
    const curFp = footprints[orderIndices[slot]];
    const step = hasDynamicCounts
      ? Math.max(uniformStep, (prevFp.width + curFp.width) * 0.5 + 3.2)
      : uniformStep;
    offsets[slot] = offsets[slot - 1] + step;
  }
  const halfSpan = offsets[n - 1] * 0.5;

  const results = new Array<SquadMoveTarget>(n);
  for (let slot = 0; slot < n; slot++) {
    const origIdx = orderIndices[slot];
    const isCav = unitTypes ? isCavalryUnit(unitTypes[origIdx]) : false;
    const offset = offsets[slot] - halfSpan;
    const safe = nudgeToSafeTerrain(midX + rightX * offset, midZ + rightZ * offset, 1.0, isCav);
    results[origIdx] = { x: safe.x, z: safe.z, facing };
  }
  deoverlapSquadTargets(results, unitTypes, squadCounts, rightX, rightZ, fwdX, fwdZ, 2.0);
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
  if (stuckTimer > 0.55 && goalDist > 1.8) {
    // 每 ~1.5s 交替侧滑方向，避免士兵持续顶向同一侧崖壁或人群死角
    const phase = (stuckTimer * 0.65) | 0;
    const sign = ((soldierIndex + phase) & 1) === 0 ? 1 : -1;
    const amp = clamp(0.82 + (stuckTimer - 0.55) * 0.35, 0.82, 1.32);
    outVec.x = -dirZ * amp * sign;
    outVec.z = dirX * amp * sign;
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
