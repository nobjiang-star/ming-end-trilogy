import type { UnitType } from '../shared/contracts';
import { MATCHLOCK_TUNING, MING_ARCHER_TUNING } from './combatTuning';

export interface UnitProfile {
  maxHp: number;
  moveSpeed: number;
  mass: number;
  armor: number;
  armorPen: number;
  shieldBlockProb: number;
  shieldHalfAngleCos: number;
  shieldBlockRed: number;
  meleeDamage: number;
  meleeWindupSec: number;
  meleeInterval: number;
  meleeRange: number;
  rangedRange: number;
  rangedMinRange: number;
  rangedDamage: number;
  chargePower: number;
  antiCavMultiplier: number;
  moraleBase: number;
  fatigueRate: number;
  fordSpeedMul: number;
}

const DEG_TO_RAD = Math.PI / 180;

/**
 * 八类步骑兵种战斗数值定义表（【游戏平衡初值】，非史实测量值；含质量/护甲/盾格挡/拒骑与明军五兵种参数）。
 */
export const UNIT_PROFILES: Record<UnitType, UnitProfile> = {
  ming_spearman: {
    maxHp: 135,
    moveSpeed: 1.55,
    mass: 78,
    armor: 14,
    armorPen: 0.18,
    shieldBlockProb: 0,
    shieldHalfAngleCos: Math.cos(45 * DEG_TO_RAD),
    shieldBlockRed: 0,
    meleeDamage: 12.5,
    meleeWindupSec: 0.58,
    meleeInterval: 2.35,
    meleeRange: 2.85,
    rangedRange: 0,
    rangedMinRange: 0,
    rangedDamage: 0,
    chargePower: 14.0,
    antiCavMultiplier: 2.35,
    moraleBase: 72,
    fatigueRate: 1.0,
    fordSpeedMul: 0.7,
  },
  ming_shield_guard: {
    maxHp: 158,
    moveSpeed: 1.62,
    mass: 86,
    armor: 20,
    armorPen: 0.14,
    shieldBlockProb: 0.64,
    shieldHalfAngleCos: Math.cos(72 * DEG_TO_RAD),
    shieldBlockRed: 0.72,
    meleeDamage: 12.0,
    meleeWindupSec: 0.48,
    meleeInterval: 2.18,
    meleeRange: 2.1,
    rangedRange: 0,
    rangedMinRange: 0,
    rangedDamage: 0,
    chargePower: 11.5,
    antiCavMultiplier: 1.1,
    moraleBase: 76,
    fatigueRate: 1.08,
    fordSpeedMul: 0.72,
  },
  ming_matchlock: {
    maxHp: 90,
    moveSpeed: 1.45,
    mass: 68,
    armor: 6,
    armorPen: MATCHLOCK_TUNING.ARMOR_PEN,
    shieldBlockProb: 0,
    shieldHalfAngleCos: 1,
    shieldBlockRed: 0,
    meleeDamage: 6.0,
    meleeWindupSec: 0.62,
    meleeInterval: 2.6,
    meleeRange: 1.65,
    rangedRange: MATCHLOCK_TUNING.RANGED_RANGE_M,
    rangedMinRange: MATCHLOCK_TUNING.RANGED_MIN_RANGE_M,
    rangedDamage: MATCHLOCK_TUNING.RANGED_DAMAGE,
    chargePower: 3.0,
    antiCavMultiplier: 0.85,
    moraleBase: 64,
    fatigueRate: 0.92,
    fordSpeedMul: 0.65,
  },
  ming_archer: {
    // 【游戏平衡初值】，非史实测量值；明军第五兵种：后排高抛曲射步弓【游戏改编】
    maxHp: MING_ARCHER_TUNING.MAX_HP,
    moveSpeed: MING_ARCHER_TUNING.MOVE_SPEED,
    mass: MING_ARCHER_TUNING.MASS,
    armor: MING_ARCHER_TUNING.ARMOR,
    armorPen: MING_ARCHER_TUNING.ARMOR_PEN,
    shieldBlockProb: 0,
    shieldHalfAngleCos: Math.cos(35 * DEG_TO_RAD),
    shieldBlockRed: 0,
    meleeDamage: MING_ARCHER_TUNING.MELEE_DAMAGE,
    meleeWindupSec: MING_ARCHER_TUNING.MELEE_WINDUP_SEC,
    meleeInterval: MING_ARCHER_TUNING.MELEE_INTERVAL_SEC,
    meleeRange: MING_ARCHER_TUNING.MELEE_RANGE_M,
    rangedRange: MING_ARCHER_TUNING.RANGED_RANGE_M,
    rangedMinRange: MING_ARCHER_TUNING.RANGED_MIN_RANGE_M,
    rangedDamage: MING_ARCHER_TUNING.RANGED_DAMAGE,
    chargePower: MING_ARCHER_TUNING.CHARGE_POWER,
    antiCavMultiplier: MING_ARCHER_TUNING.ANTI_CAV_MUL,
    moraleBase: MING_ARCHER_TUNING.MORALE_BASE,
    fatigueRate: MING_ARCHER_TUNING.FATIGUE_RATE,
    fordSpeedMul: MING_ARCHER_TUNING.FORD_SPEED_MUL,
  },
  ming_cavalry: {
    maxHp: 178,
    moveSpeed: 3.45,
    mass: 365,
    armor: 18,
    armorPen: 0.24,
    shieldBlockProb: 0.18,
    shieldHalfAngleCos: Math.cos(40 * DEG_TO_RAD),
    shieldBlockRed: 0.5,
    meleeDamage: 15.5,
    meleeWindupSec: 0.46,
    meleeInterval: 2.05,
    meleeRange: 2.7,
    rangedRange: 0,
    rangedMinRange: 0,
    rangedDamage: 0,
    chargePower: 26.0,
    antiCavMultiplier: 1.18,
    moraleBase: 76,
    fatigueRate: 1.25,
    fordSpeedMul: 0.62,
  },
  laterjin_archer: {
    maxHp: 112,
    moveSpeed: 1.8,
    mass: 72,
    armor: 12,
    armorPen: 0.26,
    shieldBlockProb: 0,
    shieldHalfAngleCos: Math.cos(35 * DEG_TO_RAD),
    shieldBlockRed: 0,
    meleeDamage: 10.5,
    meleeWindupSec: 0.52,
    meleeInterval: 2.25,
    meleeRange: 1.9,
    rangedRange: 38.0,
    rangedMinRange: 6.5,
    rangedDamage: 12.5,
    chargePower: 5.5,
    antiCavMultiplier: 0.95,
    moraleBase: 70,
    fatigueRate: 0.98,
    fordSpeedMul: 0.72,
  },
  laterjin_heavy_melee: {
    maxHp: 175,
    moveSpeed: 1.42,
    mass: 96,
    armor: 34,
    armorPen: 0.32,
    shieldBlockProb: 0.06,
    shieldHalfAngleCos: Math.cos(55 * DEG_TO_RAD),
    shieldBlockRed: 0.62,
    meleeDamage: 16.5,
    meleeWindupSec: 0.55,
    meleeInterval: 2.3,
    meleeRange: 2.25,
    rangedRange: 0,
    rangedMinRange: 0,
    rangedDamage: 0,
    chargePower: 20.0,
    antiCavMultiplier: 1.25,
    moraleBase: 84,
    fatigueRate: 1.28,
    fordSpeedMul: 0.64,
  },
  laterjin_cavalry: {
    maxHp: 168,
    moveSpeed: 3.7,
    mass: 350,
    armor: 12,
    armorPen: 0.25,
    shieldBlockProb: 0,
    shieldHalfAngleCos: Math.cos(45 * DEG_TO_RAD),
    shieldBlockRed: 0,
    meleeDamage: 15.0,
    meleeWindupSec: 0.44,
    meleeInterval: 2.02,
    meleeRange: 2.65,
    rangedRange: 30.0,
    rangedMinRange: 6.0,
    rangedDamage: 10.5,
    chargePower: 28.0,
    antiCavMultiplier: 1.0,
    moraleBase: 80,
    fatigueRate: 1.22,
    fordSpeedMul: 0.64,
  },
};
