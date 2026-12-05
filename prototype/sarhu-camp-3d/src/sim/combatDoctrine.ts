/**
 * 模块：combatDoctrine（营级射界判定 LOS、前排掩护 SCREEN 与鸟铳纵深排次分配）
 *
 * 依据：docs/design/2026-11-27-明军五兵种与协同交战机制重构方案.md
 * 说明：
 * - 所有函数均为纯计算、零堆分配友好，供 4Hz 营级判定与单元测试复用；
 * - 射界遮挡、前排掩护、分层轮放属于【游戏改编】的战术化协同模型；
 * - 前排掩护带已按第一关真实开局纵深（62–94m）与混成阵枪-铳间距（8m）校准，并加入入/出滞回缓冲。
 */
import type {
  Faction,
  FormationShape,
  OrderState,
  SquadLosState,
  SquadScreenState,
  UnitType,
} from '../shared/contracts';
import {
  DOCTRINE_GEOMETRY_TUNING,
  MATCHLOCK_TUNING,
  SCREEN_TUNING,
} from './combatTuning';

export interface DoctrineSquadView {
  id: string;
  faction: Faction;
  unitType: UnitType;
  isCavalry: boolean;
  aliveCount: number;
  evacuated: boolean;
  orderState: OrderState;
  formationShape: FormationShape;
  centerX: number;
  centerY: number;
  centerZ: number;
  facing: number;
  isAmbient?: boolean;
}

export interface ScreenEvalResult {
  screenState: SquadScreenState;
  exposedAlert: boolean;
  nearestThreatDist: number;
  nearestThreatIsCavOrHeavy: boolean;
}

const DEG_TO_RAD = Math.PI / 180;
const SCREEN_ENTER_COS = Math.cos(DOCTRINE_GEOMETRY_TUNING.SCREEN_HALF_ANGLE_DEG * DEG_TO_RAD);
const SCREEN_EXIT_COS = Math.cos(
  (DOCTRINE_GEOMETRY_TUNING.SCREEN_HALF_ANGLE_DEG +
    DOCTRINE_GEOMETRY_TUNING.SCREEN_HYSTERESIS_ANGLE_DEG) *
    DEG_TO_RAD,
);

/** 估算营阵横向半宽（用于营级平射遮挡扇区近似）【游戏改编】 */
export function estimateSquadHalfWidth(sq: DoctrineSquadView): number {
  const root = Math.sqrt(Math.max(1, sq.aliveCount));
  let factor = 0.72;
  if (sq.formationShape === 'line') factor = 0.96;
  else if (sq.formationShape === 'loose') factor = 0.88;
  else if (sq.formationShape === 'dense' || sq.formationShape === 'special') factor = 0.62;
  if (sq.isCavalry) factor *= 1.25;
  const hw = root * factor;
  return hw < 3.4 ? 3.4 : hw > 16.0 ? 16.0 : hw;
}

/**
 * 营级射界判定（4Hz 调用）【游戏改编】：
 * - ming_archer 高抛曲射不受己方前排步兵遮挡停火，返回 CLEAR；
 * - ming_matchlock 平射检查射击前方扇区是否被紧密己方友军正挡；
 *   若射击营具备高地/登墙优势（Δh >= LOS_HEIGHT_ADVANTAGE_M，默认 1.8m），越肩平射恢复 CLEAR；
 *   拉出侧翼留出射击通道亦恢复 CLEAR；侧缘擦挡返回 PARTIAL；正挡返回 OBSTRUCTED。
 */
export function evaluateSquadLosState(
  shooter: DoctrineSquadView,
  target: DoctrineSquadView | null,
  allSquads: readonly DoctrineSquadView[],
): SquadLosState {
  if (shooter.unitType === 'ming_archer') {
    return 'CLEAR';
  }
  if (shooter.unitType !== 'ming_matchlock') {
    return 'CLEAR';
  }
  if (shooter.aliveCount <= 0 || shooter.evacuated) {
    return 'CLEAR';
  }

  let dirX = Math.sin(shooter.facing);
  let dirZ = Math.cos(shooter.facing);
  let targetDist: number = DOCTRINE_GEOMETRY_TUNING.LOS_BLOCK_MAX_FWD_M;

  if (target && target.aliveCount > 0 && !target.evacuated) {
    const dx = target.centerX - shooter.centerX;
    const dz = target.centerZ - shooter.centerZ;
    const d = Math.hypot(dx, dz);
    if (d > 1e-3) {
      dirX = dx / d;
      dirZ = dz / d;
      targetDist = d;
    }
  }

  const maxCheckFwd = Math.min(DOCTRINE_GEOMETRY_TUNING.LOS_BLOCK_MAX_FWD_M, targetDist - 1.5);
  if (maxCheckFwd <= DOCTRINE_GEOMETRY_TUNING.LOS_BLOCK_MIN_FWD_M) {
    return 'CLEAR';
  }

  let result: SquadLosState = 'CLEAR';

  for (let i = 0; i < allSquads.length; i++) {
    const ally = allSquads[i];
    if (
      ally.id === shooter.id ||
      ally.faction !== shooter.faction ||
      ally.evacuated ||
      ally.aliveCount <= 0 ||
      ally.orderState === 'ROUTED' ||
      ally.isAmbient
    ) {
      continue;
    }

    const ax = ally.centerX - shooter.centerX;
    const az = ally.centerZ - shooter.centerZ;
    const fwd = ax * dirX + az * dirZ;
    if (fwd < DOCTRINE_GEOMETRY_TUNING.LOS_BLOCK_MIN_FWD_M || fwd > maxCheckFwd) {
      continue;
    }

    // 高地或登墙优势：若鸟铳高于前方友军达到 Δh >= 1.8m，则可越肩平射不受阻挡（含浮点容差）
    if (shooter.centerY - ally.centerY >= DOCTRINE_GEOMETRY_TUNING.LOS_HEIGHT_ADVANTAGE_M - 1e-4) {
      continue;
    }

    // 垂距：友军中心到射击轴线的横向距离
    const lat = Math.abs(ax * dirZ - az * dirX);
    const allyHalfW = estimateSquadHalfWidth(ally);
    const fullBlockLat = Math.max(3.6, allyHalfW * DOCTRINE_GEOMETRY_TUNING.LOS_FULL_BLOCK_WIDTH_MUL);
    const partialBlockLat = Math.max(
      5.5,
      allyHalfW * DOCTRINE_GEOMETRY_TUNING.LOS_PARTIAL_BLOCK_WIDTH_MUL,
    );

    if (lat <= fullBlockLat) {
      if (ally.formationShape === 'loose') {
        if (result === 'CLEAR') result = 'PARTIAL';
      } else {
        return 'OBSTRUCTED';
      }
    } else if (lat <= partialBlockLat) {
      if (result === 'CLEAR') result = 'PARTIAL';
    }
  }

  return result;
}

/** 根据射界状态返回鸟铳有效输出倍率【游戏改编】 */
export function getMatchlockLosOutputMultiplier(losState: SquadLosState): number {
  if (losState === 'OBSTRUCTED') return MATCHLOCK_TUNING.OBSTRUCTED_OUTPUT_MUL;
  if (losState === 'PARTIAL') return MATCHLOCK_TUNING.PARTIAL_OUTPUT_MUL;
  return 1.0;
}

/**
 * 营级前排掩护判定（4Hz 调用，含入/出滞回缓冲防抖动）【游戏改编】：
 * - 检测远程营朝向最近敌威胁的前向保护扇区（进入：SCREEN_BAND_MIN_M..SCREEN_BAND_MAX_M，±55°；
 *   若上一帧已 SCREENED，则扩大滞回带 ±SCREEN_HYSTERESIS_M / +5° 后仍无护翼方切 EXPOSED）；
 * - 存在未溃己方刀盾/长枪/明骑则 SCREENED，否则 EXPOSED；
 * - 若处于 EXPOSED 且敌方骑兵/重步逼近至 EXPOSED_THREAT_RADIUS_M 内，则置 exposedAlert = true。
 */
export function evaluateSquadScreenState(
  squad: DoctrineSquadView,
  allSquads: readonly DoctrineSquadView[],
  prevScreenState?: SquadScreenState,
): ScreenEvalResult {
  const isRangedMing =
    squad.faction === 'ming' &&
    (squad.unitType === 'ming_matchlock' ||
      squad.unitType === 'ming_archer' ||
      squad.unitType === 'ming_wagon_artillery');

  if (!isRangedMing || squad.aliveCount <= 0 || squad.evacuated) {
    return {
      screenState: 'SCREENED',
      exposedAlert: false,
      nearestThreatDist: Infinity,
      nearestThreatIsCavOrHeavy: false,
    };
  }

  let nearestEnemy: DoctrineSquadView | null = null;
  let nearestEnemyDist = Infinity;
  let nearestHeavyOrCavDist = Infinity;

  for (let i = 0; i < allSquads.length; i++) {
    const other = allSquads[i];
    if (
      other.faction === squad.faction ||
      other.evacuated ||
      other.aliveCount <= 0 ||
      other.orderState === 'ROUTED' ||
      other.isAmbient
    ) {
      continue;
    }
    const d = Math.hypot(other.centerX - squad.centerX, other.centerZ - squad.centerZ);
    if (d < nearestEnemyDist) {
      nearestEnemyDist = d;
      nearestEnemy = other;
    }
    if (
      (other.isCavalry || other.unitType === 'laterjin_heavy_melee') &&
      d < nearestHeavyOrCavDist
    ) {
      nearestHeavyOrCavDist = d;
    }
  }

  let dirX = Math.sin(squad.facing);
  let dirZ = Math.cos(squad.facing);
  if (nearestEnemy && nearestEnemyDist > 1e-3) {
    dirX = (nearestEnemy.centerX - squad.centerX) / nearestEnemyDist;
    dirZ = (nearestEnemy.centerZ - squad.centerZ) / nearestEnemyDist;
  }

  const wasScreened = prevScreenState === 'SCREENED';
  const hystM = wasScreened ? DOCTRINE_GEOMETRY_TUNING.SCREEN_HYSTERESIS_M : 0;
  const minBand = Math.max(1.0, DOCTRINE_GEOMETRY_TUNING.SCREEN_BAND_MIN_M - hystM);
  const maxBand = DOCTRINE_GEOMETRY_TUNING.SCREEN_BAND_MAX_M + hystM;
  const cosThreshold = wasScreened ? SCREEN_EXIT_COS : SCREEN_ENTER_COS;
  let screened = false;

  for (let i = 0; i < allSquads.length; i++) {
    const ally = allSquads[i];
    if (
      ally.id === squad.id ||
      ally.faction !== squad.faction ||
      ally.evacuated ||
      ally.aliveCount <= 0 ||
      ally.orderState === 'ROUTED' ||
      ally.isAmbient
    ) {
      continue;
    }
    const isScreener =
      ally.unitType === 'ming_shield_guard' ||
      ally.unitType === 'ming_spearman' ||
      ally.unitType === 'ming_cavalry' ||
      ally.unitType === 'ming_liaodong_cavalry';
    if (!isScreener) continue;

    const dx = ally.centerX - squad.centerX;
    const dz = ally.centerZ - squad.centerZ;
    const d = Math.hypot(dx, dz);
    if (d < minBand || d > maxBand || d < 1e-3) continue;

    const cosA = (dx * dirX + dz * dirZ) / d;
    if (cosA >= cosThreshold) {
      screened = true;
      break;
    }
  }

  const screenState: SquadScreenState = screened ? 'SCREENED' : 'EXPOSED';
  const threatCavOrHeavy = nearestHeavyOrCavDist <= SCREEN_TUNING.EXPOSED_THREAT_RADIUS_M;
  const exposedAlert = !screened && threatCavOrHeavy;

  return {
    screenState,
    exposedAlert,
    nearestThreatDist: nearestEnemyDist,
    nearestThreatIsCavOrHeavy: threatCavOrHeavy,
  };
}

export interface RankAssignableMember {
  unitType?: UnitType;
  alive: boolean;
  x: number;
  z: number;
  slotRank: number;
}

/**
 * 按营内纵深（沿阵面朝向投影，由前向后）将存活鸟铳手划分为 rankCount（默认 3）个真实横排班次【游戏改编】。
 * 严禁使用 i % 3 隔列点射冒充分层轮放。
 */
export function assignMatchlockRankBands(
  members: readonly RankAssignableMember[],
  facing: number,
  rankCount = MATCHLOCK_TUNING.RANK_COUNT,
  scratchOrder?: number[],
  scratchProj?: number[],
): void {
  const fwdX = Math.sin(facing);
  const fwdZ = Math.cos(facing);
  const order = scratchOrder ?? [];
  const proj = scratchProj ?? [];
  order.length = 0;
  proj.length = 0;

  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    if (!m.alive || (m.unitType && m.unitType !== 'ming_matchlock')) continue;
    order.push(i);
    proj.push(m.x * fwdX + m.z * fwdZ);
  }

  const n = order.length;
  if (n === 0) return;

  // 简单插入排序（单营约 24..315 人，近乎已序时接近 O(N)，零额外闭包分配）
  for (let i = 1; i < n; i++) {
    const keyIdx = order[i];
    const keyVal = proj[i];
    let j = i - 1;
    // 投影越大越靠前排（rank 0 = 前排）
    while (j >= 0 && proj[j] < keyVal) {
      order[j + 1] = order[j];
      proj[j + 1] = proj[j];
      j--;
    }
    order[j + 1] = keyIdx;
    proj[j + 1] = keyVal;
  }

  const bands = Math.max(1, rankCount | 0);
  for (let i = 0; i < n; i++) {
    const band = Math.min(bands - 1, Math.floor((i * bands) / n));
    members[order[i]].slotRank = band;
  }
}
