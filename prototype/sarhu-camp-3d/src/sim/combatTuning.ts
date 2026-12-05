/**
 * 模块：combatTuning（明军五兵种与协同交战可调平衡初值表）
 *
 * 依据：
 * - docs/design/2026-11-26-明军五兵种外观军阵与协同交战考据.md
 * - docs/design/2026-11-27-明军五兵种与协同交战机制重构方案.md
 * - docs/qa/2026-11-27-实机试玩记录.md
 *
 * 【重要标注】
 * 本文件所有数值均属【游戏平衡初值】，非史实测量值；
 * 所有兵种分工、射界遮挡、前排掩护、分层轮放/齐射切换、涉渡防滞留均属【游戏改编】的战术化抽象。
 */

import type { RangedFireMode, UnitType } from '../shared/contracts';

/** 明军第五兵种：步弓（ming_archer，index 7）【游戏改编】 */
export const MING_ARCHER_TUNING = {
  /** 【游戏平衡初值】，非史实测量值：单兵生命值（与 ADR-049 既有契约对齐） */
  MAX_HP: 110,
  /** 【游戏平衡初值】，非史实测量值：基础护甲（布面甲/胖袄/短甲混合） */
  ARMOR: 10,
  /** 【游戏平衡初值】，非史实测量值：基础移速（m/s） */
  MOVE_SPEED: 1.65,
  /** 【游戏平衡初值】，非史实测量值：质量（kg） */
  MASS: 72,
  /** 【游戏平衡初值】，非史实测量值：基础士气 */
  MORALE_BASE: 68,
  /** 【游戏平衡初值】，非史实测量值：高抛曲射基础最大射程（m） */
  RANGED_RANGE_M: 46.0,
  /** 【游戏平衡初值】，非史实测量值：高抛曲射最小射程（m），近于此距转拔刀 */
  RANGED_MIN_RANGE_M: 6.0,
  /** 【游戏平衡初值】，非史实测量值：单箭基础伤害 */
  RANGED_DAMAGE: 15.5,
  /** 【游戏平衡初值】，非史实测量值：弓箭破甲系数（显著低于鸟铳） */
  ARMOR_PEN: 0.24,
  /** 【游戏平衡初值】，非史实测量值：持续曲射齐发间隔（秒） */
  FIRE_INTERVAL_SEC: 2.6,
  /** 校场指定点齐射的游戏判定半径。 */
  GROUND_VOLLEY_RADIUS_M: 3.6,
  /** 【游戏平衡初值】，非史实测量值：单兵随身箭囊箭数（真实扣减，禁止无限箭） */
  QUIVER_SIZE: 36,
  /** 【游戏平衡初值】，非史实测量值：曲射低士气震慑倍率（显著低于鸟铳） */
  MORALE_SHOCK_BASE: 0.72,
  /** 【游戏平衡初值】，非史实测量值：向近身混战区曲射时的命中率衰减倍率 */
  MELEE_SCRUM_ACCURACY_MUL: 0.82,
  /** 【游戏平衡初值】，非史实测量值：近战拔腰刀伤害（弱于圆牌刀盾，强于空铳托） */
  MELEE_DAMAGE: 8.5,
  /** 【游戏平衡初值】，非史实测量值：近战挥刀前摇（秒） */
  MELEE_WINDUP_SEC: 0.54,
  /** 【游戏平衡初值】，非史实测量值：近战攻击间隔（秒） */
  MELEE_INTERVAL_SEC: 2.3,
  /** 【游戏平衡初值】，非史实测量值：近战腰刀距离（m） */
  MELEE_RANGE_M: 1.85,
  /** 【游戏平衡初值】，非史实测量值：冲锋力 */
  CHARGE_POWER: 4.5,
  /** 【游戏平衡初值】，非史实测量值：反骑倍率 */
  ANTI_CAV_MUL: 0.9,
  /** 【游戏平衡初值】，非史实测量值：疲劳速率 */
  FATIGUE_RATE: 0.95,
  /** 【游戏平衡初值】，非史实测量值：涉渡移速倍率 */
  FORD_SPEED_MUL: 0.84,
  /** 【游戏平衡初值】，非史实测量值：近敌自动拔刀距离阈值（m，与搜敌半径对齐消除死区） */
  AUTO_SABER_DIST_M: 7.0,
} as const;

/** 明军前装火绳鸟铳（ming_matchlock）分层轮放与齐射参数【游戏改编】 */
export const MATCHLOCK_TUNING = {
  /** 【游戏平衡初值】，非史实测量值：鸟铳高破甲系数（专克后金重甲） */
  ARMOR_PEN: 0.62,
  /** 【游戏平衡初值】，非史实测量值：鸟铳基础有效射程（m） */
  RANGED_RANGE_M: 44.0,
  /** 【游戏平衡初值】，非史实测量值：鸟铳最小射程（m） */
  RANGED_MIN_RANGE_M: 6.0,
  /** 【游戏平衡初值】，非史实测量值：单发铅弹基础伤害 */
  RANGED_DAMAGE: 32.0,
  /** 【游戏平衡初值】，非史实测量值：分层轮放纵深班次数量（前/中/后三班横排） */
  RANK_COUNT: 3,
  /** 【游戏平衡初值】，非史实测量值：分层轮放单班轮打间隔（秒） */
  RANK_FIRE_INTERVAL_SEC: 3.6,
  /** 【游戏平衡初值】，非史实测量值：分层轮放单班装填耗时（秒，约 3 班循环周期） */
  RANK_RELOAD_SEC: 10.6,
  /** 【游戏平衡初值】，非史实测量值：全营齐射（SALVO_FIRE）装填真空时长（秒） */
  SALVO_RELOAD_SEC: 12.2,
  /** 【游戏平衡初值】，非史实测量值：齐射模式单轮破甲额外加成 */
  SALVO_ARMOR_PEN_BONUS: 0.06,
  /** 【游戏平衡初值】，非史实测量值：齐射模式单发伤害倍率 */
  SALVO_DAMAGE_MUL: 1.12,
  /** 【游戏平衡初值】，非史实测量值：齐射模式士气震慑倍率 */
  SALVO_MORALE_SHOCK_MUL: 1.72,
  /** 【游戏平衡初值】，非史实测量值：分层轮放单班士气震慑倍率 */
  RANK_MORALE_SHOCK_MUL: 1.15,
  /** 【游戏平衡初值】，非史实测量值：鸟铳对重甲单位的额外士气震慑倍率 */
  HEAVY_ARMOR_SHOCK_MUL: 1.35,
  /** 【游戏平衡初值】，非史实测量值：射界完全受阻（OBSTRUCTED）时相对 CLEAR 的有效输出上限（≤50%） */
  OBSTRUCTED_OUTPUT_MUL: 0.36,
  /** 【游戏平衡初值】，非史实测量值：射界部分受阻（PARTIAL）时相对 CLEAR 的有效输出倍率 */
  PARTIAL_OUTPUT_MUL: 0.72,
  /** 【游戏平衡初值】，非史实测量值：被密阵友军阻挡时仅翼角可射比例上限 */
  OBSTRUCTED_FLANK_SHOOTER_CAP: 0.34,
  /** 【游戏平衡初值】，非史实测量值：开火后通条装填动画展示窗口（秒，装填态严禁同时开火） */
  FIRE_ANIM_DURATION_SEC: 0.52,
  /** 【游戏平衡初值】，非史实测量值：朝向偏转超此弧度才重新分排，保持存活士兵 slotRank 粘滞 */
  RANK_REASSIGN_FACING_RAD: 0.55,
} as const;

/** 营级射界（LOS）与前排掩护（SCREEN）空间几何阈值【游戏改编】 */
export const DOCTRINE_GEOMETRY_TUNING = {
  /** 【游戏平衡初值】，非史实测量值：前排掩护进入最小距离（m，覆盖混成阵枪-铳 8m 间距） */
  SCREEN_BAND_MIN_M: 4.5,
  /** 【游戏平衡初值】，非史实测量值：前排掩护进入最大距离（m，覆盖第一关开局纵深 62–94m） */
  SCREEN_BAND_MAX_M: 96.0,
  /** 【游戏平衡初值】，非史实测量值：前排掩护退出的距离滞回缓冲（m，避免 4Hz 边缘抖动） */
  SCREEN_HYSTERESIS_M: 3.5,
  /** 【游戏平衡初值】，非史实测量值：前排掩护进入半张角（度） */
  SCREEN_HALF_ANGLE_DEG: 55.0,
  /** 【游戏平衡初值】，非史实测量值：前排掩护退出的半张角滞回增量（度） */
  SCREEN_HYSTERESIS_ANGLE_DEG: 5.0,
  /** 【游戏平衡初值】，非史实测量值：高地越肩平射所需高程差（m） */
  LOS_HEIGHT_ADVANTAGE_M: 1.8,
  /** 【游戏平衡初值】，非史实测量值：射界/掩护营级评估周期（tick，20Hz 下 5 tick = 4Hz） */
  EVAL_INTERVAL_TICKS: 5,
  /** 【游戏平衡初值】，非史实测量值：平射阻挡检测最小前距（m） */
  LOS_BLOCK_MIN_FWD_M: 2.2,
  /** 【游戏平衡初值】，非史实测量值：平射阻挡检测最大前距（m） */
  LOS_BLOCK_MAX_FWD_M: 36.0,
  /** 【游戏平衡初值】，非史实测量值：友军中心阻挡半宽系数（相对友军阵面半宽） */
  LOS_FULL_BLOCK_WIDTH_MUL: 0.74,
  /** 【游戏平衡初值】，非史实测量值：友军部分阻挡半宽系数（相对友军阵面半宽） */
  LOS_PARTIAL_BLOCK_WIDTH_MUL: 1.12,
} as const;

/** 前排掩护（SCREENED）与孤立暴露（EXPOSED）士气/装填修正【游戏改编】 */
export const SCREEN_TUNING = {
  /** 【游戏平衡初值】，非史实测量值：SCREENED 状态下负面士气衰减倍率（-35%） */
  SCREENED_MORALE_DECAY_MUL: 0.65,
  /** 【游戏平衡初值】，非史实测量值：SCREENED 状态下受压制导致的装填速度衰减减轻倍率 */
  SCREENED_RELOAD_INTERRUPT_MUL: 0.3,
  /** 【游戏平衡初值】，非史实测量值：EXPOSED 鸟铳遭骑兵冲锋时的士气惩罚倍率（+80%） */
  EXPOSED_CAV_CHARGE_MORALE_MUL_MATCHLOCK: 1.8,
  /** 【游戏平衡初值】，非史实测量值：EXPOSED 步弓遭骑兵冲锋时的士气惩罚倍率（+50%） */
  EXPOSED_CAV_CHARGE_MORALE_MUL_ARCHER: 1.5,
  /** 【游戏平衡初值】，非史实测量值：触发「孤立预警」的敌骑/重步逼近半径（m） */
  EXPOSED_THREAT_RADIUS_M: 38.0,
  /** 【游戏平衡初值】，非史实测量值：EXPOSED 远程营在孤立遭近身时的额外秩序惩罚 */
  EXPOSED_MELEE_MORALE_MUL: 1.25,
} as const;

/** 混合军阵自动分层纵深偏移（沿面向，0 为最前排，负值向后）【游戏改编】 */
export const FORMATION_DEPTH_OFFSETS = {
  /** 【游戏平衡初值】，非史实测量值：圆牌刀盾前排基准偏移（m） */
  SHIELD_M: 0.0,
  /** 【游戏平衡初值】，非史实测量值：长枪次排拒骑偏移（m） */
  SPEAR_M: -6.0,
  /** 【游戏平衡初值】，非史实测量值：火绳鸟铳中排火力偏移（m） */
  MATCHLOCK_M: -14.0,
  /** 【游戏平衡初值】，非史实测量值：步弓后排曲射偏移（m） */
  ARCHER_M: -20.0,
  /** 【游戏平衡初值】，非史实测量值：两翼战骑护肩偏移（m，不得超前步兵正面） */
  CAVALRY_M: -16.0,
  /** 【游戏平衡初值】，非史实测量值：两翼战骑相对步兵阵翼的外移护肩距（m） */
  CAVALRY_WING_EXTRA_LATERAL_M: 12.0,
  /** 【游戏平衡初值】，非史实测量值：车营偏厢炮车压阵偏移（m，位于步弓之后） */
  WAGON_M: -24.0,
} as const;

/** 明军车营 · 佛郎机炮车（ming_wagon_artillery，index 8，仅投放于演武校场）【合理复原 · 游戏改编】 */
export const WAGON_ARTILLERY_TUNING = {
  /** 【游戏平衡初值】，非史实测量值：单车/炮组耐久值 */
  MAX_HP: 290,
  /** 【游戏平衡初值】，非史实测量值：偏厢车板与铁箍基础护甲 */
  ARMOR: 26,
  /** 【游戏平衡初值】，非史实测量值：重车推行移速（m/s） */
  MOVE_SPEED: 0.92,
  /** 【游戏平衡初值】，非史实测量值：战车质量（kg） */
  MASS: 420,
  /** 【游戏平衡初值】，非史实测量值：基础士气 */
  MORALE_BASE: 78,
  /** 【游戏平衡初值】，非史实测量值：正面偏厢盾墙格挡矢石概率 */
  SHIELD_BLOCK_PROB: 0.58,
  /** 【游戏平衡初值】，非史实测量值：正面偏厢盾墙矢石减伤比例 */
  SHIELD_BLOCK_RED: 0.68,
  /** 【游戏平衡初值】，非史实测量值：近战自卫能力（弱，畏骑兵绕后贴身） */
  MELEE_DAMAGE: 6.5,
  /** 【游戏平衡初值】，非史实测量值：反骑倍率（极弱，须依赖长枪护翼） */
  ANTI_CAV_MUL: 0.75,
  /** 【游戏平衡初值】，非史实测量值：佛郎机铁弹（RANK_FIRE）有效射程（m） */
  IRON_RANGE_M: 64.0,
  /** 【游戏平衡初值】，非史实测量值：佛郎机铁弹最小射程（m） */
  IRON_MIN_RANGE_M: 11.0,
  /** 【游戏平衡初值】，非史实测量值：佛郎机铁弹单发基准伤害 */
  IRON_DAMAGE: 78.0,
  /** 【游戏平衡初值】，非史实测量值：佛郎机铁弹破甲系数（专克巴牙喇重甲） */
  IRON_ARMOR_PEN: 0.72,
  /** 【游戏平衡初值】，非史实测量值：佛郎机铁弹装填间隔（秒） */
  IRON_RELOAD_SEC: 5.4,
  /** 【游戏平衡初值】，非史实测量值：佛郎机铁弹溅射半径（m） */
  IRON_SPLASH_RADIUS_M: 5.6,
  /** 【游戏平衡初值】，非史实测量值：单发铁弹最多溅射命中敌兵数 */
  IRON_MAX_HITS: 5,
  /** 【游戏平衡初值】，非史实测量值：佛郎机铁弹命中士气震慑 */
  IRON_MORALE_SHOCK: 16.0,
  /** 【游戏平衡初值】，非史实测量值：虎蹲霰弹（SALVO_FIRE）有效射程（m） */
  CANISTER_RANGE_M: 36.0,
  /** 【游戏平衡初值】，非史实测量值：虎蹲霰弹最小射程（m） */
  CANISTER_MIN_RANGE_M: 9.0,
  /** 【游戏平衡初值】，非史实测量值：虎蹲霰弹单发基准伤害 */
  CANISTER_DAMAGE: 49.0,
  /** 【游戏平衡初值】，非史实测量值：虎蹲霰弹破甲系数 */
  CANISTER_ARMOR_PEN: 0.42,
  /** 【游戏平衡初值】，非史实测量值：虎蹲霰弹装填间隔（秒） */
  CANISTER_RELOAD_SEC: 4.4,
  /** 【游戏平衡初值】，非史实测量值：虎蹲霰弹大范围扫射半径（m） */
  CANISTER_SPLASH_RADIUS_M: 7.4,
  /** 【游戏平衡初值】，非史实测量值：单发霰弹最多扫射命中敌兵数 */
  CANISTER_MAX_HITS: 8,
  /** 【游戏平衡初值】，非史实测量值：虎蹲霰弹命中士气震慑 */
  CANISTER_MORALE_SHOCK: 18.0,
  /** 【游戏平衡初值】，非史实测量值：对木寨门造成破坏的倍率 */
  GATE_DAMAGE_MUL: 2.8,
  /** 【游戏平衡初值】，非史实测量值：驻定车营为周边友军提供【重车掩体】的半径（m） */
  WAGON_COVER_AURA_RADIUS_M: 11.5,
  /** 【游戏平衡初值】，非史实测量值：无护翼（EXPOSED）炮车遭敌骑冲锋士气惩罚倍率 */
  EXPOSED_CAV_MORALE_MUL: 2.0,
} as const;

const groundFireRanges = {
  bow: { min: MING_ARCHER_TUNING.RANGED_MIN_RANGE_M, max: MING_ARCHER_TUNING.RANGED_RANGE_M },
  iron: { min: WAGON_ARTILLERY_TUNING.IRON_MIN_RANGE_M, max: WAGON_ARTILLERY_TUNING.IRON_RANGE_M },
  canister: { min: WAGON_ARTILLERY_TUNING.CANISTER_MIN_RANGE_M, max: WAGON_ARTILLERY_TUNING.CANISTER_RANGE_M },
} as const;

/** 开阔校场点射，与准星共享；从队中心量取，含端点。 */
export function getGroundFireRange(unitType: UnitType, fireMode?: RangedFireMode) {
  if (unitType === 'ming_archer') return groundFireRanges.bow;
  if (unitType === 'ming_wagon_artillery') {
    return fireMode === 'SALVO_FIRE' ? groundFireRanges.canister : groundFireRanges.iron;
  }
  return null;
}

/** 主动阵型（line / dense / loose / special）真实战斗收益与代价【游戏改编】 */
export const FORMATION_COMBAT_TUNING = {
  /** 【游戏平衡初值】，非史实测量值：dense 密阵长枪拒骑反冲锋加成 */
  DENSE_SPEAR_ANTI_CAV_MUL: 1.28,
  /** 【游戏平衡初值】，非史实测量值：special 阵法长枪拒骑反冲锋加成 */
  SPECIAL_SPEAR_ANTI_CAV_MUL: 1.35,
  /** 【游戏平衡初值】，非史实测量值：dense 密阵刀盾叠牌抗箭承伤倍率（减伤） */
  DENSE_SHIELD_ARROW_TAKEN_MUL: 0.72,
  /** 【游戏平衡初值】，非史实测量值：special 圆阵刀盾叠牌抗箭承伤倍率（减伤） */
  SPECIAL_SHIELD_ARROW_TAKEN_MUL: 0.76,
  /** 【游戏平衡初值】，非史实测量值：dense 密阵无盾单位抗箭不利承伤倍率（增伤） */
  DENSE_UNSHIELDED_ARROW_TAKEN_MUL: 1.24,
  /** 【游戏平衡初值】，非史实测量值：special 阵无盾单位抗箭不利承伤倍率（增伤） */
  SPECIAL_UNSHIELDED_ARROW_TAKEN_MUL: 1.18,
  /** 【游戏平衡初值】，非史实测量值：鸟铳 dense 密阵装填速度倍率（略慢） */
  DENSE_MATCHLOCK_RELOAD_MUL: 0.84,
  /** 【游戏平衡初值】，非史实测量值：鸟铳 special 阵装填速度倍率（略慢） */
  SPECIAL_MATCHLOCK_RELOAD_MUL: 0.86,
  /** 【游戏平衡初值】，非史实测量值：loose 疏散阵抗箭雨承伤倍率（减伤） */
  LOOSE_ARROW_TAKEN_MUL: 0.68,
  /** 【游戏平衡初值】，非史实测量值：loose 疏散阵近战承伤上升倍率（必须有代价） */
  LOOSE_MELEE_TAKEN_MUL: 1.24,
  /** 【游戏平衡初值】，非史实测量值：loose 疏散阵抗冲锋承伤上升倍率（必须有代价） */
  LOOSE_CHARGE_TAKEN_MUL: 1.32,
  /** 【游戏平衡初值】，非史实测量值：line 横阵展宽火力面远程输出微增倍率 */
  LINE_RANGED_OUTPUT_MUL: 1.06,
} as const;

/** 后金骑兵针对孤立明军远程营的绕翼反制参数【游戏改编】 */
export const AI_FLANK_TUNING = {
  /** 【游戏平衡初值】，非史实测量值：目标为 EXPOSED 明军远程营时的选敌加权 */
  EXPOSED_RANGED_PRIORITY_BONUS: 26.0,
  /** 【游戏平衡初值】，非史实测量值：目标为 SCREENED 明军远程营时的避锋降权 */
  SCREENED_RANGED_PENALTY: -16.0,
  /** 【游戏平衡初值】，非史实测量值：后金骑兵绕翼切后触发最大距离（m） */
  FLANK_CUT_MAX_DIST_M: 92.0,
  /** 【游戏平衡初值】，非史实测量值：后金骑兵绕翼侧移偏距（m） */
  FLANK_OFFSET_M: 18.0,
  /** 【游戏平衡初值】，非史实测量值：骑兵遭遇长枪/明骑护翼时的避锋安全距（m） */
  SCREEN_AVOID_RADIUS_M: 24.0,
} as const;

/** 步弓高抛曲射 VFX 预算参数（0 新增 DC，复用 InstancedMesh 箭池）【游戏改编】 */
export const VFX_ARCHER_TUNING = {
  /** 【游戏平衡初值】，非史实测量值：单营步弓同时可见箭矢上限（封顶 18–24 支） */
  MAX_VISIBLE_ARROWS_PER_SQUAD: 20,
  /** 【游戏平衡初值】，非史实测量值：步弓高抛弧高相对水平射距系数 */
  ARC_APEX_RATIO: 0.24,
  /** 【游戏平衡初值】，非史实测量值：步弓高抛曲射弧高下限（m） */
  ARC_APEX_MIN_M: 5.5,
  /** 【游戏平衡初值】，非史实测量值：步弓高抛曲射弧高上限（m） */
  ARC_APEX_MAX_M: 12.0,
  /** 【游戏平衡初值】，非史实测量值：步弓高抛箭矢飞行速度（m/s） */
  ARC_ARROW_SPEED_MPS: 34.0,
} as const;

/** S2 涉渡僵持防卡河与长期零接敌提醒参数【游戏改编】 */
export const FORD_STALL_TUNING = {
  /** 【游戏平衡初值】，非史实测量值：后金营队在浅滩/涉渡边缘无进展触发强制登陆/改道的超时阈值（秒） */
  STALL_TIMEOUT_SEC: 26.0,
  /** 【游戏平衡初值】，非史实测量值：判定涉渡营队发生有效位移的最小距离阈值（m） */
  STALL_MOVE_EPS_M: 2.4,
  /** 【游戏平衡初值】，非史实测量值：触发强行登陆脱困后的锁定推进窗口（秒） */
  BREAKOUT_COMMIT_SEC: 18.0,
  /** 【游戏平衡初值】，非史实测量值：全图零伤害/零接敌触发 HUD 僵持提示的阈值（秒） */
  STALEMATE_WARN_SEC: 95.0,
} as const;
