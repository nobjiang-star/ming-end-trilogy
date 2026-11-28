/**
 * 1619 萨尔浒之战（西路杜松军浑河血战）· 四大爆发点历史战报、悲壮结局文案与八兵种考据标注
 * 依据：ADR-021 / ADR-023 & docs/history/sarhu-maps-flashpoints-source-v1.md。
 * 严守红线：辽东边军使用「车营、步营、骑营」（非京师三大营）；后金为八旗/「巴牙喇」护军
 * （严禁「乌真超哈」、后世重甲骑兵误称、非红夷炮以外的越界炮名、清中后期发式与马铠）。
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
 * 按第一关战术图四大爆发点编排的五幕战报（30 分钟史实推演口径：0s 开场 + 动态/330s 仰攻触发 + 750s 狂风 + 1140s 夜火 + 1440s 合围）
 */
export const DISPATCH_TIMELINE: DispatchReport[] = [
  {
    id: 'disp-000-flashpoint1',
    timeSec: 0,
    tag: '爆发点一·先行军推进',
    title: '【玩法改编】先行军已过苏子河口，后继沿进军轴展开',
    body: '你部十一营均在苏子河交汇浅滩至东半岛台地的进军轴上：前列四营（圆牌刀盾与长枪）抵近接触位，后继七营（长枪预备、火绳鸟铳、后排步弓与两翼战骑）拉开纵深。后金前哨在东坡林缘可见，但尚未压上。吉林崖仍在东北远方，此处不是崖下战场，部队也并未传送。',
    theater: 'player',
  },
  {
    id: 'disp-020-flashpoint2',
    timeSec: 330,
    tag: '爆发点二·吉林崖惊变',
    title: '【中伏反转】正东后金二旗援军驰上吉林崖，先锋由攻转守！',
    body: '【远方吉林崖战报】东山口骤现镶蓝旗、正蓝旗二旗精锐援军（含重甲「巴牙喇」护军）驰援吉林崖。这是远方战报，不是把你部传送到崖下。速以 H 守阵拒骑、Z 切换阵型，刀盾掩护火铳与长枪协同迎敌！',
    urgent: true,
    theater: 'distant-jilin',
  },
  {
    id: 'disp-045-flashpoint3-wind',
    timeSec: 750,
    tag: '爆发点三(上)·狂风起沙',
    title: '【午后天变】辽东忽起狂风黄沙，努尔哈赤八旗驰向南岸与河口！',
    body: '午后狂风骤起、黄沙蔽日，火绳鸟铳硝烟倒灌，装填与命中下降 32%！与此同时，后金正黄旗骑兵与正红旗弓营自南岸切入截击，河口半渡友军仍可接应归队！',
    urgent: true,
  },
  {
    id: 'disp-075-flashpoint3-night',
    timeSec: 1140,
    tag: '爆发点三(下)·明兵举火',
    title: '【入夜惨剧】「明兵举火」反成活靶，八旗精锐暗射合围东岸！',
    body: '天色入夜，明营点起火把照明（《清实录》载「明兵举火」），反在暗处八旗弓手攒射下彻底暴露（命中与伤害 +28%）。东半岛先锋须力战破围或按 R 西渡突围！',
    urgent: true,
  },
  {
    id: 'disp-100-flashpoint4-confluence',
    timeSec: 1440,
    tag: '爆发点四·河口合围',
    title: '【绝境死战】南北八旗合围收紧，死战破围或西渡退回抚顺关！',
    body: '八旗南北两翼形成铁桶合围！死战击溃在场八旗主力可成【血战破围】，或按 R 护送残部西渡抚顺关（可依托河西滞留车营半掩体稳住阵脚）【玩法改编】！',
    urgent: true,
  },
];

export function makeVanguardAmbushDispatch(timeSec: number): DispatchReport {
  return {
    id: 'disp-dyn-vanguard-ambush',
    timeSec,
    tag: '先行军遇袭',
    title: '【玩法改编】东坡林缘八旗前哨杀出，先行军遭遇突袭！',
    body: '你部仍在苏子河口至东半岛进军轴上列阵，并未瞬移至吉林崖。前列立即展开接敌，后继跟进。吉林崖方向若有军情，将另标为远方战报。',
    urgent: true,
    theater: 'player',
  };
}

export function makeHalfCrossingRescuedDispatch(timeSec: number, squadName: string): DispatchReport {
  return {
    id: `disp-dyn-half-rescued-${squadName}`,
    timeSec,
    tag: '河口接应·友军归建',
    title: `【渡口会师】${squadName} 涉过苏子河安全登岸，归入先锋指挥！（全军士气 +6）`,
    body: '在先锋前军掩护下，半渡后继友军成功脱离浅滩杀入东半岛阵线！你现在可以直接点选并调度该营协同作战。',
    urgent: false,
    theater: 'player',
  };
}

export function makeSarhuCampFallenDispatch(timeSec: number): DispatchReport {
  return {
    id: 'disp-dyn-sarhu-camp-fallen',
    timeSec,
    tag: '南岸噩耗·大营失守',
    title: '【萨尔浒营陷落】西南萨尔浒山留守营垒遭八旗攻破！（全军士气 -6）',
    body: '浑河南岸萨尔浒山留营全军殉国，后路火光冲天！请稳固东岸阵线防备敌军回师合围，或择机沿浅滩向河西重车掩体撤避。',
    urgent: true,
  };
}

export const TRAINING_DISPATCHES: DispatchReport[] = [
  {
    id: 'disp-train-000',
    timeSec: 0,
    tag: '演武校场 · 兵种克制与车营演练',
    title: '【新军六幕合操】演练六营克制协同与车营佛郎机炮车！',
    body: '本演武校场编设圆牌刀盾、步营长枪、火绳鸟铳、后排步弓、边镇战骑与车营佛郎机炮车六营方阵。请依六幕演练掌握「盾抗箭、枪拒骑、铳破甲、弓曲射登墙、骑切弓、炮轰重步与车城掩体」，再破东侧木寨夺旗。',
  },
];

export const OUTCOME_COPY: Record<FinalBattleOutcome, OutcomeCopy> = {
  TRAINING_VICTORY: {
    badge: '【新军操演 · 攻寨告捷】',
    title: '演武木寨已克，诸营皆通军令！',
    body: '你已熟练掌握方阵编组、拉阵行军、阵法军令与步骑协同攻寨，全歼或击溃木寨守军并插旗占寨，可即刻开赴第一关「1619 萨尔浒·浑河血战」！',
    historicalNote:
      '【演武边界声明】「辽东演武校场 · 攻寨教学」属【玩法改编】独立操作训练场，无水体阻隔与天变减益；正式第一关对应 1619 年万历四十七年三月初一浑河—苏子河口西路大战场。',
  },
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
    title: '两河交汇孤军力竭，三总兵阵亡，残部堕入深急浑河',
    body: '强渡深急浑河、重车火器滞留西岸、仰攻吉林崖遇二旗增援，继以狂风黄沙、入夜「明兵举火」失萨尔浒大营，终遭八旗南北合围。杜松、王宣、赵梦麟死战阵亡，先锋拼杀至最后一人，残部堕入深急浑河殉国（雪野与冰河景象属【审美复原】）。',
    historicalNote:
      '【史实考据与边界说明】1.《第一关战术图》呈现东北—西南浑河与东南—西北苏子河交汇、界藩山夹角半岛、西南萨尔浒山与正西抚顺关格局；西岸可见滞后车营/火器功能占位，具体炮型未定（非红夷炮）。2. 辽东边军为「车营、步营、骑营」，后金核心重步为「巴牙喇」护军，绝无京师「三大营」或 1631 年始建的「乌真超哈」。雪地与冰河属【审美复原变体 · 玩法改编】。',
  },
};

export const UNIT_LORE_LABELS: Record<UnitType, UnitLoreLabel> = {
  ming_spearman: {
    name: '明军步营 · 长枪手（无盾拒骑）',
    shortName: '步营长枪',
    role: '窄尖长枪方阵（游戏机制：2.85m 刺距，按 H 守阵或结圆阵对正面冲锋后金骑兵触发 2.35 倍动能拒骑反制与失衡硬直）。',
    evidenceTag: '【合理复原】',
    note: '【合理复原】参考晚明兵书步营长枪协同原则做游戏收束，不宣称 1619 西路清册已有固定制式定装。',
  },
  ming_shield_guard: {
    name: '明军步营 · 圆牌刀盾兵（防矢护阵）',
    shortName: '圆牌刀盾',
    role: '北边木胎圆牌/手牌配腰刀（游戏机制：正面 64% 格挡矢石减伤 72%，为中后排提供前排掩护；结密阵叠牌抗箭更稳）。',
    evidenceTag: '【合理复原】',
    note: '【合理复原】北边步营以圆牌/手牌配腰刀为主，非南方默认藤牌；西路实际盾型配比未见可靠清册。',
  },
  ming_matchlock: {
    name: '明军车/步营 · 火绳鸟铳队',
    shortName: '车步火铳',
    role: '前装火绳鸟铳平射破甲（游戏机制：44m 射程，支持 V 键切换「分层轮放」与「齐射爆发」，需留射击通道或占 Δh≥1.8m 高地/登墙避免射界受阻）。',
    evidenceTag: '【游戏改编】',
    note: '【游戏改编】西岸可见滞后车营/火器功能占位，具体炮型未定（非红夷炮）；分层轮放与齐射切换为游戏战术化抽象。',
  },
  ming_archer: {
    name: '明军步营 · 步弓手（高抛曲射）',
    shortName: '步营步弓',
    role: '反曲复合弓后排高抛曲射（游戏机制：46m 射程、携箭 36 支，越过前排友军持续输出且免疫风沙，登墙增程，近敌自动拔腰刀）。',
    evidenceTag: '【游戏改编】',
    note: '【游戏改编】晚明北边步营弓多由枪棍手兼习，本关抽为独立步弓营便于与鸟铳互补及登墙守垛，非西路专职弓营清册。',
  },
  ming_cavalry: {
    name: '明军骑营 · 边镇战骑（王宣/赵梦麟部）',
    shortName: '骑营战骑',
    role: '无马铠北方战马机动护翼（游戏机制：按 C 冲锋 +26 冲击伤，锋矢阵增 35% 撞击伤与士气震慑，专任驱散绕翼后金骑兵）。',
    evidenceTag: '【合理复原】',
    note: '【合理复原】普通无马铠北方战马配短枪或腰刀，不按后世重甲骑兵制式演绎。',
  },
  ming_wagon_artillery: {
    name: '明军车营 · 佛郎机炮车（偏厢战车）',
    shortName: '车营炮车',
    role: '偏厢战车架设佛郎机子母炮（游戏机制：64m 铁弹 0.72 高破甲 + 4.8m 溅射轰散巴牙喇重步与寨门，按 V 切 36m 虎蹲霰弹；驻阵庇护 11.5m 内友军）。',
    evidenceTag: '【合理复原 · 游戏改编】',
    note: '【史实与边界】辽东边军按戚继光、孙承宗一脉设车营以偏厢车配佛郎机/虎蹲炮以车为城；第一关西路因杜松强渡浑河将重车滞留河西，本单位现投放于演武校场供克制演练（严禁红夷炮与对称后金炮队）。',
  },
  laterjin_archer: {
    name: '后金八旗 · 披甲弓步兵',
    shortName: '八旗弓步',
    role: '毛缘护耳遮发盔，先以高密度齐射消耗明军前排与士气（游戏机制：入夜「明兵举火」获得 +28% 暗射命中与伤害）。',
    evidenceTag: '【合理复原】',
    note: '【合理复原】盔内护耳垂披遮发，严守 1619 断代红线，无清中后期官服与发式。',
  },
  laterjin_heavy_melee: {
    name: '后金八旗 · 巴牙喇重甲护军',
    shortName: '巴牙喇重步',
    role: '双层实用铁叶札甲配重型长柄战刀（游戏机制：高护甲显著抗普通弓矢，需以火绳鸟铳高破甲铅弹重创）。',
    evidenceTag: '【合理复原】',
    note: '【合理复原】1619 年实战甲胄粗犷实用（非后期大阅绸缎甲）；当时尚无 1631 年始建的汉军「乌真超哈」炮营。',
  },
  laterjin_cavalry: {
    name: '后金八旗 · 精锐旗骑',
    shortName: '八旗旗骑',
    role: '无马铠北方战马骑射游击兼具白刃冲锋（游戏机制：优先绕翼切入孤立远程营，遇长枪/明骑护翼则盘马避锋）。',
    evidenceTag: '【合理复原】',
    note: '【史实记载】1615 年确立八旗制；本关骑兵外观按 1619 无马铠战马做【合理复原】。',
  },
};
