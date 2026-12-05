/**
 * 模块：unitCounters（1619 明军六营与后金三兵种克制与协同唯一真相源）
 * 说明：
 * - 供 HUD 选中面板、世界旗牌实时克制提示、六幕演武教学与 F1 图谱速查表统一复用；
 * - 严守 1619 史实红线：禁用红夷炮、乌真超哈、关宁铁骑、三叠阵、戚家军等称谓。
 */
import type { UnitType } from './contracts';

export interface CounterRelation {
  target: UnitType;
  label: string;
  reason: string;
}

export interface UnitCounterProfile {
  unitType: UnitType;
  shortName: string;
  roleBadge: string;
  strongAgainst: readonly CounterRelation[];
  weakAgainst: readonly CounterRelation[];
  keyTip: string;
}

export type MatchupVerdict = 'counter' | 'favorable' | 'even' | 'disadvantage' | 'countered';

export interface MatchupResult {
  verdict: MatchupVerdict;
  badge: string;
  detail: string;
}

export const UNIT_COUNTER_PROFILES: Record<UnitType, UnitCounterProfile> = {
  ming_shield_guard: {
    unitType: 'ming_shield_guard',
    shortName: '圆牌刀盾',
    roleBadge: '前排抗箭盾屏',
    strongAgainst: [
      {
        target: 'laterjin_archer',
        label: '八旗弓步',
        reason: '正面 64% 格挡矢石减伤 72%，密阵叠牌更稳并掩护后排',
      },
    ],
    weakAgainst: [
      {
        target: 'laterjin_heavy_melee',
        label: '巴牙喇重步',
        reason: '重甲高破甲久战消耗刀盾，需交由火铳/炮车轰击',
      },
      {
        target: 'laterjin_cavalry',
        label: '侧背骑冲',
        reason: '侧背受冲失去正面格挡，须靠长枪护翼拒骑',
      },
    ],
    keyTip: '结密阵(Z)顶在最前吸收箭雨，为后排鸟铳/步弓拉出前排掩护。',
  },
  ming_spearman: {
    unitType: 'ming_spearman',
    shortName: '步营长枪',
    roleBadge: '拒马反骑主力',
    strongAgainst: [
      {
        target: 'laterjin_cavalry',
        label: '八旗旗骑',
        reason: '守阵(H)或密阵(Z)触发 2.35× 动能拒马反伤与骑兵失衡硬直',
      },
    ],
    weakAgainst: [
      {
        target: 'laterjin_archer',
        label: '八旗弓步',
        reason: '无盾易遭远程齐射削血，须由圆牌刀盾遮挡前沿',
      },
      {
        target: 'laterjin_heavy_melee',
        label: '巴牙喇重步',
        reason: '正面硬拼重甲步战吃亏，须配合鸟铳破甲击溃',
      },
    ],
    keyTip: '护住刀盾侧翼与火铳/炮车两肋，遇敌骑冲锋立即按 H 守阵拒骑。',
  },
  ming_matchlock: {
    unitType: 'ming_matchlock',
    shortName: '车步火铳',
    roleBadge: '高破甲平射火力',
    strongAgainst: [
      {
        target: 'laterjin_heavy_melee',
        label: '巴牙喇重步',
        reason: '0.62 高破甲铅弹无视双层重甲并制造强士气震慑',
      },
    ],
    weakAgainst: [
      {
        target: 'laterjin_cavalry',
        label: '八旗旗骑',
        reason: '孤立暴露(EXPOSED)遭骑冲士气崩盘极快，且平射忌友军正挡',
      },
    ],
    keyTip: '切忌被密阵正挡射界，拉出侧翼或高地(Δh≥1.8m)并按 V 切换轮放/齐射。',
  },
  ming_archer: {
    unitType: 'ming_archer',
    shortName: '步营步弓',
    roleBadge: '越阵曲射压制',
    strongAgainst: [
      {
        target: 'laterjin_archer',
        label: '八旗弓步',
        reason: '46m 高抛曲射越过前排不停火、免疫风沙',
      },
    ],
    weakAgainst: [
      {
        target: 'laterjin_heavy_melee',
        label: '巴牙喇重步',
        reason: '普通弓矢受重甲大幅减伤（0.36×~0.55×），须由火铳/炮车主力破甲',
      },
      {
        target: 'laterjin_cavalry',
        label: '八旗旗骑',
        reason: '孤立无掩护易被骑兵绕翼切后，近身仅能拔腰刀周旋',
      },
    ],
    keyTip: '立于刀盾长枪之后持续抛射压制敌弓，填补鸟铳装填真空。',
  },
  ming_cavalry: {
    unitType: 'ming_cavalry',
    shortName: '骑营战骑',
    roleBadge: '翼侧突击驱骑',
    strongAgainst: [
      {
        target: 'laterjin_archer',
        label: '八旗弓步',
        reason: '锋矢阵(Z)配冲锋(C)高速撞散孤立弓营阵线',
      },
      {
        target: 'laterjin_cavalry',
        label: '绕翼敌骑',
        reason: '巡弋护肩及时截杀绕翼敌骑，护住己方远程侧背',
      },
    ],
    weakAgainst: [
      {
        target: 'laterjin_heavy_melee',
        label: '巴牙喇重步',
        reason: '无马铠轻骑正面硬冲重甲实阵损耗极高，林木/浅滩更会削弱冲击',
      },
    ],
    keyTip: '驻守两翼偏后，避开敌重步实阵，专门绕侧冲垮敌弓或截击绕翼旗骑。',
  },
  ming_liaodong_cavalry: {
    unitType: 'ming_liaodong_cavalry',
    shortName: '辽东轻骑',
    roleBadge: '先锋翼侧游骑',
    strongAgainst: [
      {
        target: 'laterjin_archer',
        label: '八旗弓步',
        reason: '无马铠轻骑机动迅捷，绕翼切入可驱散孤立弓步',
      },
      {
        target: 'laterjin_cavalry',
        label: '外围游骑',
        reason: '居先遣外侧翼护肩，及时驱离或截击外围袭扰游骑',
      },
    ],
    weakAgainst: [
      {
        target: 'laterjin_heavy_melee',
        label: '巴牙喇重步',
        reason: '无马铠轻骑正面硬冲重甲实阵损耗极高，林木/浅滩更会削弱冲击',
      },
    ],
    keyTip: '先锋直属轻骑翼（不并入五队），拉阵居拖线外侧翼，专司驱散外围游骑与绕翼突击。',
  },
  ming_wagon_artillery: {
    unitType: 'ming_wagon_artillery',
    shortName: '车营炮车',
    roleBadge: '远轰破甲与车城掩护',
    strongAgainst: [
      {
        target: 'laterjin_heavy_melee',
        label: '巴牙喇重步',
        reason: '64m 佛郎机铁弹 0.72 极高破甲 + 4.8m 溅射轰散重步集群并重创士气',
      },
      {
        target: 'laterjin_archer',
        label: '密集弓阵/寨门',
        reason: '按 V 可切 36m 虎蹲霰弹大范围扫射，对木寨门造成 2.8× 破门伤害',
      },
    ],
    weakAgainst: [
      {
        target: 'laterjin_cavalry',
        label: '八旗旗骑',
        reason: '车重移速极慢且近战薄弱，无长枪/战骑护翼遭贴身即迅速溃败',
      },
    ],
    keyTip: '驻阵时为 11.5m 内友军提供【重车掩体】；务必配长枪护翼防敌骑绕后，按 V 切换铁弹/霰弹。',
  },
  laterjin_archer: {
    unitType: 'laterjin_archer',
    shortName: '八旗弓步',
    roleBadge: '远程攒射消耗',
    strongAgainst: [
      {
        target: 'ming_spearman',
        label: '无盾长枪/暴露远程',
        reason: '持续齐射消耗无盾步兵，入夜「明兵举火」时命中与伤害再增 28%',
      },
    ],
    weakAgainst: [
      {
        target: 'ming_shield_guard',
        label: '圆牌刀盾',
        reason: '正面箭雨极易被圆牌格挡抵消，应以骑营(C)冲锋或步弓曲射/炮车轰击压制',
      },
      {
        target: 'ming_cavalry',
        label: '明军战骑',
        reason: '近身拔刀短兵偏弱，最怕我军战骑从侧翼切入冲散',
      },
    ],
    keyTip: '应对之策：正面顶圆牌刀盾吸箭，同时以步弓曲射对压或派战骑绕翼冲垮。',
  },
  laterjin_heavy_melee: {
    unitType: 'laterjin_heavy_melee',
    shortName: '巴牙喇重步',
    roleBadge: '双层重甲破阵',
    strongAgainst: [
      {
        target: 'ming_shield_guard',
        label: '明军近战步营',
        reason: '34 护甲显著抗普通弓箭，重型长柄刀肉搏与劈门威力极强',
      },
    ],
    weakAgainst: [
      {
        target: 'ming_matchlock',
        label: '火绳鸟铳',
        reason: '高破甲铅弹专克重甲并震慑士气；车营佛郎机炮车铁弹更能成片轰杀',
      },
      {
        target: 'ming_wagon_artillery',
        label: '车营炮车',
        reason: '重甲步速偏慢（1.42 m/s），在炮车 64m 远轰前极易被炸溃',
      },
    ],
    keyTip: '应对之策：切忌拿步弓或刀盾硬耗，拉开射界用鸟铳齐射或车营炮车轰散！',
  },
  laterjin_cavalry: {
    unitType: 'laterjin_cavalry',
    shortName: '八旗旗骑',
    roleBadge: '游射绕翼切后',
    strongAgainst: [
      {
        target: 'ming_matchlock',
        label: '孤立远程与炮车',
        reason: '左倾骑射消耗后直接拔刀冲阵，专切未受掩护的鸟铳、步弓与炮车',
      },
      {
        target: 'ming_wagon_artillery',
        label: '无护翼炮车',
        reason: '高速绕翼贴近火炮死角，短兵肉搏极易迫使炮手溃散',
      },
    ],
    weakAgainst: [
      {
        target: 'ming_spearman',
        label: '守阵长枪',
        reason: '正撞 H 守阵长枪将吃 2.35× 拒马反冲锋与 0.45s 失衡硬直',
      },
      {
        target: 'ming_cavalry',
        label: '明军战骑',
        reason: '遇明骑护肩截击会陷入缠斗，失去切后空间',
      },
    ],
    keyTip: '应对之策：长枪按 H 护在鸟铳/炮车前侧，或派我军战骑迎头拦截。',
  },
};

export interface CounterMatrixRow {
  attackerType: UnitType;
  unitName: string;
  bestTarget: string;
  avoidTarget: string;
  tacticalRule: string;
}

export const COUNTER_MATRIX_ROWS: readonly CounterMatrixRow[] = [
  {
    attackerType: 'ming_shield_guard',
    unitName: '步营·圆牌刀盾',
    bestTarget: '八旗弓步（格挡矢石 -72%）',
    avoidTarget: '巴牙喇重步硬拼 / 侧背骑冲',
    tacticalRule: '结密阵(Z)顶在阵前吸收箭雨，为后排枪铳提供前排掩护。',
  },
  {
    attackerType: 'ming_spearman',
    unitName: '步营·长枪方阵',
    bestTarget: '八旗旗骑（H 守阵 2.35× 拒马）',
    avoidTarget: '无盾顶八旗弓阵齐射',
    tacticalRule: '贴护远程与车营两翼，见敌骑直扑立即按 H 守阵立枪墙。',
  },
  {
    attackerType: 'ming_matchlock',
    unitName: '车/步营·火绳鸟铳',
    bestTarget: '巴牙喇重步（0.62 高破甲震慑）',
    avoidTarget: '孤立露翼遭骑冲 / 密阵正挡射界',
    tacticalRule: '拉侧翼或占 Δh≥1.8m 高地保持射界畅通，V 键切轮放/齐射。',
  },
  {
    attackerType: 'ming_archer',
    unitName: '步营·高抛步弓',
    bestTarget: '八旗弓步',
    avoidTarget: '靠普通箭矢硬磨巴牙喇重步',
    tacticalRule: '立前排之后越阵曲射（不停火、免风沙）。',
  },
  {
    attackerType: 'ming_cavalry',
    unitName: '骑营·边镇战骑',
    bestTarget: '孤立八旗弓步 / 拦截绕翼敌骑',
    avoidTarget: '正面硬冲重步实阵或入林涉滩',
    tacticalRule: '置两翼偏后，切锋矢阵按 C 从侧翼突袭敌弓与敌骑。',
  },
  {
    attackerType: 'ming_wagon_artillery',
    unitName: '车营·佛郎机炮车',
    bestTarget: '巴牙喇重步集群 / 密集敌阵 / 寨门',
    avoidTarget: '无长枪护翼遭八旗旗骑贴身',
    tacticalRule: '64m 铁弹破甲、V 切 36m 霰弹；驻阵庇护 11.5m 内步兵。',
  },
];

/**
 * 评估我军已选兵种对目标敌军兵种的克制关系（供悬停旗牌与选中卡实时提示）。
 */
export function evaluateTacticalMatchup(
  attackerTypes: readonly UnitType[],
  defenderType: UnitType,
): MatchupResult {
  if (attackerTypes.length === 0) {
    const defProfile = UNIT_COUNTER_PROFILES[defenderType];
    return {
      verdict: 'even',
      badge: defProfile.roleBadge,
      detail: defProfile.keyTip,
    };
  }

  let bestScore = -999;
  let bestLabel = '均势接敌';
  let bestDetail = '';
  let anyCounter = false;
  let anyWeak = false;

  for (let i = 0; i < attackerTypes.length; i++) {
    const atk = attackerTypes[i];
    const prof = UNIT_COUNTER_PROFILES[atk];
    const strongHit = prof.strongAgainst.find((r) => r.target === defenderType);
    const weakHit = prof.weakAgainst.find((r) => r.target === defenderType);

    if (strongHit) {
      anyCounter = true;
      const score = atk === 'ming_wagon_artillery' ? 3 : 2;
      if (score > bestScore) {
        bestScore = score;
        bestLabel = `克制·${prof.shortName}`;
        bestDetail = strongHit.reason;
      }
    } else if (weakHit) {
      anyWeak = true;
      if (-2 > bestScore) {
        bestScore = -2;
        bestLabel = `劣势·${prof.shortName}`;
        bestDetail = weakHit.reason;
      }
    } else if (0 > bestScore) {
      bestScore = 0;
      bestLabel = '常规接战';
      bestDetail = UNIT_COUNTER_PROFILES[defenderType].keyTip;
    }
  }

  if (anyCounter) {
    return {
      verdict: bestScore >= 3 ? 'counter' : 'favorable',
      badge: bestLabel,
      detail: bestDetail,
    };
  }
  if (anyWeak) {
    return {
      verdict: 'countered',
      badge: bestLabel,
      detail: bestDetail,
    };
  }
  return {
    verdict: 'even',
    badge: bestLabel,
    detail: bestDetail || UNIT_COUNTER_PROFILES[defenderType].keyTip,
  };
}
