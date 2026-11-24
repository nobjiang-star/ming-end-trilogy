/**
 * 1619 萨尔浒之战（西路杜松军浑河血战）· 四大爆发点历史战报、悲壮结局文案与七兵种考据标注
 * 依据：ADR-021 / ADR-023 & docs/history/sarhu-maps-flashpoints-source-v1.md。
 * 严守红线：辽东边军使用「车营、步营、骑营」（非京师三大营）；后金为八旗/「巴牙喇」护军
 * （严禁「乌真超哈」、「关宁铁骑」、红夷大炮、清辫与马铠）。
 */

import type { BattleOutcome, DispatchReport, UnitType } from './contracts';

export type FinalBattleOutcome = Exclude<BattleOutcome, 'ONGOING'>;

export interface OutcomeCopy {
  badge: string;
  title: string;
  body: string;
  historicalNote: string;
}

export interface UnitLoreLabel {
  name: string;
  shortName: string;
  role: string;
  evidenceTag: string;
  note: string;
}

/**
 * 按第一关战术图四大爆发点编排的五幕战报（0s 开场 + 动态仰攻触发 + 85s + 115s + 140s）
 */
export const DISPATCH_TIMELINE: DispatchReport[] = [
  {
    id: 'disp-000-flashpoint1',
    timeSec: 0,
    tag: '爆发点一·浑河渡口',
    title: '【强渡浮冰河口】重炮车营陷岸滞留，杜松催率先锋东仰界藩！',
    body: '万历四十七年三月初一上午，杜松自正西抚顺关东进抵浑河—苏子河浮冰交汇口。春潮暴涨无桥，偏厢重车、大将军炮与大型佛郎机炮全部滞留交汇口西岸泥滩！杜松留一部驻西南萨尔浒山，亲率精锐越过苏子河浅滩，直指正东半岛高地「界藩山·吉林崖」！',
  },
  {
    id: 'disp-020-flashpoint2',
    timeSec: 45,
    tag: '爆发点二·吉林崖惊变',
    title: '【中伏反转】正东后金二旗援军驰上吉林崖，先锋由攻转守！',
    body: '我军仰攻破敌前哨之际，正东山口骤现镶蓝旗、正蓝旗二旗精锐援军（含重甲「巴牙喇」护军）驰援吉林崖！速以 H 守阵拒骑、Z 切换阵型，刀盾掩护火铳与长枪协同迎敌！',
    urgent: true,
  },
  {
    id: 'disp-045-flashpoint3-wind',
    timeSec: 85,
    tag: '爆发点三·狂风起沙',
    title: '【午后天变】辽东忽起狂风黄沙，努尔哈赤六旗猛扑西南萨尔浒山大营！',
    body: '午后狂风骤起、黄沙蔽日，火绳鸟铳硝烟倒灌，装填与命中下降 32%！与此同时，努尔哈赤亲率八旗六旗主力越过苏子河南浅滩猛攻浑河南岸萨尔浒山大营，河口半渡友军遭铁骑截断！',
    urgent: true,
  },
  {
    id: 'disp-075-flashpoint3-night',
    timeSec: 115,
    tag: '爆发点三·明兵举火',
    title: '【入夜惨剧】「明兵举火」反成活靶，西南萨尔浒山大营火光冲天覆灭！',
    body: '天色入夜，萨尔浒山明营点起火把照明（《清实录》载「明兵举火」），反在暗处八旗弓手攒射下彻底暴露（命中与伤害 +28%）。萨尔浒山火光冲天，东半岛先锋须力战破围或按 R 西渡突围！',
    urgent: true,
  },
  {
    id: 'disp-100-flashpoint4-confluence',
    timeSec: 140,
    tag: '爆发点四·河口合围',
    title: '【绝境死战】六旗北渡苏子河与吉林崖二旗南北合围，死战或西渡一决！',
    body: '努尔哈赤攻破萨尔浒山后麾师北渡苏子河浅滩，与吉林崖二旗形成南北铁桶合围！死战击溃在场八旗主力可成【血战破围】，或按 R 护送残部西渡抚顺关【玩法改编】！',
    urgent: true,
  },
];

export const OUTCOME_COPY: Record<FinalBattleOutcome, OutcomeCopy> = {
  TACTICAL_BREAKTHROUGH: {
    badge: '【玩法改编】东岸血战破围',
    title: '先锋浴血击溃八旗合围，杀开东岸生路',
    body: '你在吉林崖惊变、狂风黄沙与「明兵举火」黑夜夹击下稳住三军阵脚，以长枪拒骑、刀盾遮矢、鸟铳破甲击溃在场八旗主力，实现了东半岛局部战术破围（【玩法改编】）。',
    historicalNote:
      '【史实与玩法边界】1619 年万历四十七年三月初一，明西路军杜松、王宣、赵梦麟全军覆没于萨尔浒—界藩吉林崖—浑河交汇一带；东岸击溃八旗合围属【玩法改编】，不改变西路历史总败局。',
  },
  EVACUATED_PARTIAL: {
    badge: '【玩法改编】西渡退往抚顺关',
    title: '残部退回西岸抚顺关路，然西路大局难挽',
    body: '你在八旗南北合围下经河口浅滩保全局部先锋退回抚顺关来路，完成了本切片战术撤避；然萨尔浒大营与半渡主力均已覆没，历史总败局已不可逆。',
    historicalNote:
      '【史实与玩法边界】1619 年万历四十七年三月初一，明西路军杜松、王宣、赵梦麟全军覆没于萨尔浒—界藩吉林崖—浑河交汇一带；局部保存兵力撤回抚顺关属【玩法改编】，不改变历史总败局。',
  },
  OVERRUN: {
    badge: '【历史终局】浑河血战 · 西路杜松军悲壮殉国',
    title: '两河交汇孤军力竭，三总兵阵亡，残部堕入浮冰浑河',
    body: '强渡浮冰、重炮滞留、仰攻吉林崖遇二旗增援，继以狂风黄沙、入夜「明兵举火」失萨尔浒大营，终遭八旗南北合围。杜松、王宣、赵梦麟死战阵亡，先锋拼杀至最后一人，残部堕入春寒浮冰浑河殉国。',
    historicalNote:
      '【史实考据与图件勘误】1.《第一关战术图》还原东北—西南浑河与东南—西北苏子河交汇、界藩山夹角半岛、西南萨尔浒山与正西抚顺关格局；河西滞留重炮应落位于交汇口西/南岸泥滩（含大将军炮与大型佛郎机炮，非红夷炮）。2. 辽东边军为「车营、步营、骑营」，后金核心重步为「巴牙喇」护军，绝无「三大营」或 1631 年始建的「乌真超哈」。雪地浮冰河属【审美复原变体 · 玩法改编】。',
  },
};

export const UNIT_LORE_LABELS: Record<UnitType, UnitLoreLabel> = {
  ming_spearman: {
    name: '明军步营 · 长枪手（无盾拒骑）',
    shortName: '步营长枪',
    role: '2.8m 窄尖长枪方阵；按 H 守阵或到位自动戒备时，对正面冲锋八旗铁骑造成 2.2 倍反制重创。',
    evidenceTag: '【辽东步营建制】',
    note: '按戚继光、孙承宗一脉辽东边防野战体系，步营由长枪、刀盾、火铳协同结阵推进，无大盾。',
  },
  ming_shield_guard: {
    name: '明军步营 · 藤牌刀盾兵（防矢护阵）',
    shortName: '步营刀盾',
    role: '木/藤圆盾掩护前方长枪与火铳（正面矢石格挡 54%），切换「密阵/四面圆阵」可稳固阵脚抗合围。',
    evidenceTag: '【辽东步营建制】',
    note: '参考《练兵实纪》圆牌腰刀手，专任抵御后金密箭压制与白刃近战护阵。',
  },
  ming_matchlock: {
    name: '明军车/步营 · 火绳鸟铳队',
    shortName: '车步火铳',
    role: '44m 射程（选中有琥珀射程圈）可右键点敌集火；移动中不开火，停步或按 H 后持续重创八旗重甲。',
    evidenceTag: '【车步协同】',
    note: '杜松强渡时重型偏厢车与大将军炮/大型佛郎机炮滞留河西，过河先锋仅携轻型火绳鸟铳（非红夷炮，非京师三大营）。',
  },
  ming_cavalry: {
    name: '明军骑营 · 边镇精骑（王宣/赵梦麟部）',
    shortName: '骑营战骑',
    role: '高速机动突击骑营；按 C 或右键点敌可高速冲锋，切换「楔形阵」撞击侧背爆发 +16 伤与 -10 士气震慑。',
    evidenceTag: '【辽东骑营建制】',
    note: '普通无马铠北方战马配短枪腰刀；1619 年尚无后世成套「关宁铁骑」标签。',
  },
  laterjin_archer: {
    name: '后金八旗 · 披甲弓步兵',
    shortName: '八旗弓步',
    role: '毛缘护耳遮发盔，先高密度齐射耗损明军护盾与士气，入夜「明兵举火」时获得 +28% 暗射命中与伤害。',
    evidenceTag: '【八旗弓步考据】',
    note: '盔内护耳垂披严谨遮发，严禁后世清中后期辫发与官服误置。',
  },
  laterjin_heavy_melee: {
    name: '后金八旗 · 巴牙喇重甲护军',
    shortName: '巴牙喇重步',
    role: '双层实用铁叶札甲配重型长柄战刀；正面劈砍高伤高血量，是吉林崖增援与六旗破阵中坚。',
    evidenceTag: '【八旗巴牙喇考据】',
    note: '1619 年实战甲胄粗犷实用（非乾隆大阅绸缎甲）；当时尚无 1631 年始建的汉军「乌真超哈」炮营。',
  },
  laterjin_cavalry: {
    name: '后金八旗 · 精锐旗骑',
    shortName: '八旗旗骑',
    role: '无马铠北方战马骑射游击兼具白刃冲锋，擅长切入浅滩渡口截断半渡主力并侧击明军火器阵。',
    evidenceTag: '【八旗制度考据】',
    note: '1615 年确立两黄两白两红两蓝八旗制，无马铠战马，严禁清中后期辫发。',
  },
};
