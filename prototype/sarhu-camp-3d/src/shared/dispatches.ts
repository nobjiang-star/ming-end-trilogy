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
 * 按第一关战术图四大爆发点编排的五幕战报（30 分钟史实推演口径：0s 开场 + 动态/330s 仰攻触发 + 750s 狂风 + 1140s 夜火 + 1440s 合围）
 */
export const DISPATCH_TIMELINE: DispatchReport[] = [
  {
    id: 'disp-000-flashpoint1',
    timeSec: 0,
    tag: '爆发点一·先行军推进',
    title: '【玩法改编】先行军已过苏子河口，后继沿进军轴展开',
    body: '你部九营均在苏子河交汇浅滩至东半岛台地的进军轴上：前列四营抵近接触位，后继五营拉开纵深。后金前哨在东坡林缘可见，但尚未压上。吉林崖仍在东北远方，此处不是崖下战场，部队也并未传送。',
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
    tag: '爆发点三·狂风起沙',
    title: '【午后天变】辽东忽起狂风黄沙，努尔哈赤八旗驰向南岸与河口！',
    body: '午后狂风骤起、黄沙蔽日，火绳鸟铳硝烟倒灌，装填与命中下降 32%！与此同时，后金正黄旗铁骑与正红旗弓营自南岸切入截击，河口半渡友军仍可接应归队！',
    urgent: true,
  },
  {
    id: 'disp-075-flashpoint3-night',
    timeSec: 1140,
    tag: '爆发点三·明兵举火',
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
    tag: '演武校场 · 攻寨军令',
    title: '【新军合操】统率五营方阵，演练登墙守垒与破寨协同！',
    body: '本演武校场备有长枪、藤牌刀盾、火绳鸟铳、步营弓手与边镇精骑五营方阵。可右键西侧【演武木寨墙】或按 G 演练登墙俯射，并击溃东侧五队假想敌进占敌军木寨旗台。',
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
    role: '2.8m 窄尖长枪方阵；按 H 守阵或结圆阵时，对正面冲锋八旗铁骑造成 2.35 倍动能拒马反制与失衡硬直。',
    evidenceTag: '【辽东步营建制】',
    note: '按戚继光《纪效新书》《练兵实纪》辽东边防野战体系，步营由长枪、刀盾、火铳协同结阵推进，无大盾。',
  },
  ming_shield_guard: {
    name: '明军步营 · 藤牌刀盾兵（防矢护阵）',
    shortName: '步营刀盾',
    role: '木/藤圆盾正面高概率格挡矢石（64% 格挡减伤 72%）并掩护后排火铳减矢 35%；结密阵/圆阵可抗合围。',
    evidenceTag: '【辽东步营建制】',
    note: '参考《练兵实纪》圆牌腰刀手，专任抵御后金密箭压制与白刃近战护阵。',
  },
  ming_matchlock: {
    name: '明军车/步营 · 火绳鸟铳队',
    shortName: '车步火铳',
    role: '44m 射程（登墙/高地增程）三段击轮射（约每 3.8s 一轮破甲齐射）；狂风起沙与涉渡时装填受限，可依托营垒遮风稳射重创巴牙喇。',
    evidenceTag: '【车步协同】',
    note: '杜松强渡时重型偏厢车与大将军炮/大型佛郎机炮滞留河西，过河先锋仅携轻型火绳鸟铳（非红夷炮，非京师三大营）。',
  },
  ming_archer: {
    name: '明军步营 · 弓手（抛射登墙）',
    shortName: '步营弓手',
    role: '46m 抛物线曲射，可越过友军盾墙与营墙持续齐射且不受狂风黄沙减益；登墙或据高地俯射射程与伤害大增，受女墙掩护减免正面矢伤。',
    evidenceTag: '【辽东步营建制】',
    note: '头戴明式笠形铁盔、身着红边棉甲/甲裙、持角弓腰佩腰刀，依《练兵实纪》步营弓弩手常置盾枪之后曲射压制，亦最宜登垒守垛。',
  },
  ming_cavalry: {
    name: '明军骑营 · 边镇精骑（王宣/赵梦麟部）',
    shortName: '骑营战骑',
    role: '高速机动突击骑营；按 C 或右键点敌冲锋（+26 冲击伤），切换「锋矢阵」再增 35% 撞击伤与剧烈士气震慑，善两翼护肩反截击八旗游射旗骑。',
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
