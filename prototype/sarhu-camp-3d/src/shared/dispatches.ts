/**
 * 1619 萨尔浒之战（西路杜松军浑河血战）· 五阶段历史战报、悲壮结局文案与七兵种考据标注
 * 依据：ADR-021 & docs/history/sarhu-west-route-dusong-source-v1.md（邮箱史料考据）。
 * 严守红线：辽东边军使用「车营、步营、骑营」（非京师三大营）；后金为八旗/「巴牙喇」护军
 * （严禁 1631 年才建的「乌真超哈」、严禁「关宁铁骑」、严禁清辫与马铠）。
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
 * 随战局推进触发的 5 条核心史实—玩法战报（0s / 15s / 42s / 75s / 105s）
 */
export const DISPATCH_TIMELINE: DispatchReport[] = [
  {
    id: 'disp-000-stage1-2',
    timeSec: 0,
    tag: '阶段二·强渡分兵',
    title: '【强渡浑河】杜松斥谏催渡：「岂可畏一水而误首功！」',
    body: '万历四十七年三月初一（1619-04-14）上午，西路主将杜松冒雪急进抵浑河—苏子河交汇渡口。春潮冰融水急无桥，部将劝待车营重炮全渡再战，杜松怒斥强渡，弃重炮车营于河西，留一部驻浑河南岸萨尔浒山，亲率王宣、赵梦麟及你指挥的千人精锐前锋渡过苏子河，于界藩山吉林崖下列阵！',
  },
  {
    id: 'disp-015-half-crossing-ambush',
    timeSec: 15,
    tag: '阶段三·半渡受袭',
    title: '【努尔哈赤决断】「凭尔几路来，我只一路去！」半渡主力遭突袭',
    body: '界藩山吉林崖守军据险死守。努尔哈赤采纳代善、皇太极之策：派两旗精锐据守吉林崖正面牵制我军先锋，亲率六旗主力（含双层重甲「巴牙喇」护军）突袭正在浑河/苏子河渡口半渡的明军后续队伍与南岸萨尔浒山大营！',
    urgent: true,
  },
  {
    id: 'disp-042-stage4-wind-sand',
    timeSec: 42,
    tag: '阶段四·天变起沙',
    title: '【午后天变】辽东忽起狂风，黄沙蔽日，火器烟雾倒灌！',
    body: '战至午后，战场突起狂风、黄沙蔽日！大风导致我军步营与车营火绳鸟铳硝烟倒灌、视线受阻，装填与瞄准效率大跌（命中下降 32%）。河中半渡友军已在湍急浮冰河水中遭八旗铁骑截断覆没，南岸萨尔浒山大营危在旦夕！',
    urgent: true,
  },
  {
    id: 'disp-075-stage4-night-torches',
    timeSec: 75,
    tag: '阶段四·明兵举火',
    title: '【入夜惨剧】「明兵举火」暴露目标，南岸萨尔浒大营火光冲天！',
    body: '天色入夜转暗，明军为看清敌军在阵中点起火把（《清实录》载「明兵举火」），反在明处彻底暴露，遭暗处八旗弓手轮番攒射（命中与伤害 +28%）！身后浑河南岸萨尔浒山大营火光冲天、喊杀渐息——南岸大营已全军覆没，我军后路彻底断绝！',
    urgent: true,
  },
  {
    id: 'disp-105-stage5-encirclement',
    timeSec: 105,
    tag: '阶段五·四面合围',
    title: '【绝境死战】六旗北渡苏子河合围吉林崖，三总兵死战不退！',
    body: '努尔哈赤攻破萨尔浒山后挥师北渡苏子河，与吉林崖守军对我千人先锋形成四面铁桶合围！总兵杜松、王宣、赵梦麟誓死不退，率残部在界藩山下与浑河畔迎击八旗巴牙喇与铁骑的最后总攻！',
    urgent: true,
  },
];

/**
 * 结算界面文案（EVACUATED_PARTIAL / OVERRUN）
 */
export const OUTCOME_COPY: Record<FinalBattleOutcome, OutcomeCopy> = {
  EVACUATED_PARTIAL: {
    badge: '【玩法改编】孤军局部突出合围',
    title: '残部暂避水畔，然大局难挽',
    body: '你在八旗铁桶合围之下保存了局部兵力暂离锋镝，完成了本切片的战术验证；然西路主力已在萨尔浒与浑河先后覆没，全局战势已不可逆。',
    historicalNote:
      '【史实与玩法边界】1619 年万历四十七年三月初一，明西路军杜松、王宣、赵梦麟全军覆没于萨尔浒—界藩吉林崖—浑河一带；局部保存兵力属【玩法改编】，不改变历史总败局。',
  },
  OVERRUN: {
    badge: '【历史终局】浑河血战 · 西路杜松军悲壮殉国',
    title: '界藩山下孤军力竭，三总兵战死，残部堕入春寒浑河',
    body: '面对后金八旗主力四面合围、狂风黄沙与入夜暗射，你指挥渡过苏子河的千人先锋步营、车营与骑营拼死结阵抵抗至最后一刻。主将杜松、保定总兵王宣、原任总兵赵梦麟皆在乱军中中箭阵亡，残部被八旗铁骑逼退至春寒浮冰的浑河与苏子河畔，全军覆没。',
    historicalNote:
      '【史实考据与勘误】1.《明实录》《清实录》《三朝辽事实录》载：杜松急于首功强渡浑河，重型车营滞后，又分兵萨尔浒山与界藩吉林崖，遭努尔哈赤集中六旗先破萨尔浒、再合围吉林崖，追杀二十余里，溺死浑河者不可胜计。2. 辽东边军实战编制为「车营、步营、骑营」（非京师三大营）；1619 年后金核心重甲突击力量为各旗「巴牙喇」护军，尚无 1631 年皇太极始建的汉军重炮「乌真超哈」。雪地半封冻冰河属【审美复原变体 · 玩法改编】。',
  },
};

/**
 * 七类实战步骑兵种考据标注
 */
export const UNIT_LORE_LABELS: Record<UnitType, UnitLoreLabel> = {
  ming_spearman: {
    name: '明军步营 · 长枪手（无盾拒骑）',
    shortName: '步营长枪',
    role: '2.8m 窄尖长枪方阵；保持编队（H）时对正面冲锋的八旗铁骑造成 2.2 倍反制重创。',
    evidenceTag: '【辽东步营建制】',
    note: '按戚继光、孙承宗一脉辽东边防野战体系，步营由长枪、刀盾、火铳协同结阵推进，无大盾。',
  },
  ming_shield_guard: {
    name: '明军步营 · 刀盾手（藤牌护阵）',
    shortName: '步营刀盾',
    role: '粗藤圆牌 + 明式腰刀；0.62 高防矢遮蔽，专责顶在前排护卫长枪与车营火器。',
    evidenceTag: '【辽东步营建制】',
    note: '抵御后金八旗弓手齐射的第一道屏障，入夜「明兵举火」遭暗射时尤为关键。',
  },
  ming_matchlock: {
    name: '明军步营/车营 · 火绳鸟铳手',
    shortName: '车步火铳',
    role: '前装火绳鸟铳线列破甲齐射（对巴牙喇重甲 1.35 倍破甲）；午后狂风起沙时装填与命中下降。',
    evidenceTag: '【辽东车步建制】',
    note: '杜松强渡浑河时重型火炮战车滞留河西，过河先锋仅携轻型火绳鸟铳与少量偏厢车（非京师三大营）。',
  },
  ming_cavalry: {
    name: '明军骑营 · 边镇精骑（王宣/赵梦麟部）',
    shortName: '骑营战骑',
    role: '山海关、宣府、大同、延绥边镇精锐战骑；机动策应两翼、反冲击八旗弓手。',
    evidenceTag: '【辽东骑营建制】',
    note: '普通无马铠北方战马配短枪腰刀；1619 年尚无后世成套「关宁铁骑」标签。',
  },
  laterjin_archer: {
    name: '后金八旗 · 骑步弓箭甲兵',
    shortName: '八旗弓兵',
    role: '先以重弓轮番齐射压制、接敌拔刀白刃战；入夜借明军火把光亮在暗处精准攒射。',
    evidenceTag: '【八旗制度考据】',
    note: '毛缘护耳实战铁盔遮蔽发式，无清中后期辫发；《清实录》载入夜「明兵举火」反致明军暴露大溃。',
  },
  laterjin_heavy_melee: {
    name: '后金八旗 · 巴牙喇重甲护军',
    shortName: '巴牙喇重步',
    role: '各旗挑选的双层重甲精锐（铁片札甲/熟牛皮甲/暗甲），持重刃长兵下马强攻破阵。',
    evidenceTag: '【八旗巴牙喇考据】',
    note: '1619 年实战甲胄粗犷实用（非乾隆大阅绸缎甲）；当时后金尚无「乌真超哈」汉军炮营（1631 年始建）。',
  },
  laterjin_cavalry: {
    name: '后金八旗 · 精锐旗骑',
    shortName: '八旗铁骑',
    role: '「兵民合一、上马骑射、下马步战」，趁狂风沙暴与夜色冲破明军车步缺口、追击堕河溃兵。',
    evidenceTag: '【八旗制度考据】',
    note: '无马铠北方实战战马，1615 年确立两黄两白两红两蓝八旗制，靠各旗战旗与局部甲衣配色识别。',
  },
};
