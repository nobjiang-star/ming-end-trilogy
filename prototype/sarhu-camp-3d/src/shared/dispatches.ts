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

// 时间与事件键兼容现有仿真。战地传话均为拟写。
export const DISPATCH_TIMELINE: DispatchReport[] = [
  {
    id: 'disp-000-flashpoint1',
    timeSec: 0,
    tag: '渡口军令',
    title: '先遣各营强渡苏子河木栅渡口营',
    body: '车营火器滞留浑河西岸，过不来。先遣各营涉渡浅滩抢占东岸木栅渡口营。',
    theater: 'player',
  },
  {
    id: 'disp-020-flashpoint2',
    timeSec: 330,
    tag: '吉林崖烽火 · 萨尔浒急报',
    title: '吉林崖烽火已起，南岸萨尔浒大营告急',
    body: '南岸急报与崖下散兵传来消息：萨尔浒山大营遭八旗猛攻，杜总兵主力失联。东坡各队就地固守或择机突围。',
    urgent: true,
    theater: 'distant-jilin',
  },
  {
    id: 'disp-045-flashpoint3-wind',
    timeSec: 750,
    tag: '河口传话',
    title: '暮风起沙，传令辨清认旗',
    body: '风沙渐紧、水边难辨旗号。各队紧随素色或镶边认旗，勿使建制散乱。',
    urgent: true,
  },
  {
    id: 'disp-075-flashpoint3-night',
    timeSec: 1140,
    tag: '河口传话',
    title: '天色渐暗，照应掉队官兵',
    body: '暮色里已难辨认旗。相识的应一声，呼应身边官兵收拢阵脚。',
    urgent: true,
  },
  {
    id: 'disp-100-flashpoint4-confluence',
    timeSec: 1440,
    tag: '突围军令',
    title: '合围渐紧，可按 R 沿西南撤离路线突围',
    body: '若要保存残部，选中各队按 R 鸣金沿西南撤离路线突围；突围出的东岸兵员将另行清点。',
    urgent: true,
  },
];

export function makeVanguardAmbushDispatch(timeSec: number): DispatchReport {
  return {
    id: 'disp-dyn-vanguard-ambush',
    timeSec,
    tag: '东坡土垒要隘',
    title: '先锋在东坡遇敌接战',
    body: '东坡土垒要隘方向已有敌军兵马压近，正面与南侧均可迎击或迂回抢占。',
    urgent: true,
    theater: 'player',
  };
}

export function makeHalfCrossingRescuedDispatch(timeSec: number, squadName: string): DispatchReport {
  return {
    id: `disp-dyn-half-rescued-${squadName}`,
    timeSec,
    tag: '渡口归建',
    title: `${squadName} 已过河归建`,
    body: '该队已踏上东岸并归入指挥，现在可以点选调度。',
    urgent: false,
    theater: 'player',
  };
}

export function makeSarhuCampFallenDispatch(timeSec: number): DispatchReport {
  return {
    id: 'disp-dyn-sarhu-camp-fallen',
    timeSec,
    tag: '萨尔浒大营急报',
    title: '南岸萨尔浒大营已陷，主力失散',
    body: '自萨尔浒山方向奔来的人报称，南岸大营与西路主力已陷于八旗重围，我部仅余东岸残兵自谋固守或突围。',
    urgent: true,
  };
}

export const TRAINING_DISPATCHES: DispatchReport[] = [
  {
    id: 'disp-train-000',
    timeSec: 0,
    tag: '演武校场 · 千总点兵',
    title: '千总点将，十阵听令',
    body: '你以千总身份指挥十个把总方阵，每阵一百人，车辆另计。可在空场练习变阵、部署弓炮。点「开始迎敌」后，敌军十阵共一千人从东侧入场。',
  },
];

/** 死守断后结局定稿字幕，须逐字上屏。 */
export const LEVEL1_HOLD_ENDING_LINES = [
  '东坡要隘再守得住，',
  '南岸萨尔浒大营仍告失陷。',
  '大营举火，反被暗处所射。',
  '吉林崖下，杜军亦遭合围。',
  '万历四十七年三月初一，',
  '杜松、王宣、赵梦麟皆死。',
  '西路军主力覆灭于此。',
] as const;

/** 按 R 沿西南撤离路线突围结局定稿字幕，须逐字上屏。 */
export const LEVEL1_BREAKOUT_ENDING_LINES = [
  '残部沿西南撤离路线突围。',
  '浑河春寒，溺死者众。',
  '杜松、王宣、赵梦麟皆死。',
  '西路军主力仍告覆灭。',
  '此一退，不改当日总败局。',
] as const;

/** 结局各句标注，仅存文案表，不跟到结算屏幕。 */
export const LEVEL1_OUTCOME_LINE_TAGS: Readonly<Record<string, string>> = {
  '东坡要隘再守得住，': '【玩法改编】',
  '南岸萨尔浒大营仍告失陷。': '【史实】',
  '大营举火，反被暗处所射。': '【史实】',
  '吉林崖下，杜军亦遭合围。': '【史实】',
  '万历四十七年三月初一，': '【史实】',
  '杜松、王宣、赵梦麟皆死。': '【史实】',
  '西路军主力覆灭于此。': '【史实】',
  '残部沿西南撤离路线突围。': '【玩法改编】',
  '浑河春寒，溺死者众。': '【史实】',
  '西路军主力仍告覆灭。': '【史实】',
  '此一退，不改当日总败局。': '【玩法改编】',
};

const HOLD_ENDING_SUBTITLES = LEVEL1_HOLD_ENDING_LINES.join('<br>');
const BREAKOUT_ENDING_SUBTITLES = LEVEL1_BREAKOUT_ENDING_LINES.join('<br>');

export const OUTCOME_COPY: Record<FinalBattleOutcome, OutcomeCopy> = {
  TRAINING_VICTORY: {
    badge: '新军操演 · 会操告捷',
    title: '东侧会操完毕，十阵收旗！',
    body: '东侧界旗集结完毕。可继续演练，或开赴第一关《先锋渡浑河》！',
    historicalNote:
      '演武边界声明：「辽东演武校场 · 千总会操」属独立操作训练场（玩法改编），无水体阻隔与天变减益；正式第一关对应万历四十七年（1619）的杜松西路战事。',
  },
  // 定稿结局字幕写入 historicalNote（现有结算栏）；body 留空以免与该栏重复。
  TACTICAL_BREAKTHROUGH: {
    badge: '死守断后',
    title: '死守断后结算',
    body: '',
    historicalNote: HOLD_ENDING_SUBTITLES,
  },
  EVACUATED_PARTIAL: {
    badge: '残部突围',
    title: '残部突围结算',
    body: '',
    historicalNote: BREAKOUT_ENDING_SUBTITLES,
  },
  OVERRUN: {
    badge: '先锋失散',
    title: '先锋失散结算',
    body: '东岸先锋各队被八旗合围击散，未能沿西南撤离路线突围；西路军主力亦覆灭于萨尔浒。',
    historicalNote: '杜松、王宣、赵梦麟皆死。西路军主力覆灭。当日总败局不变。',
  },
};

export const UNIT_LORE_LABELS: Record<UnitType, UnitLoreLabel> = {
  ming_spearman: {
    name: '明军步兵 · 长枪手',
    shortName: '长枪手',
    role: '守阵时以长枪迎住正面来骑。',
    evidenceTag: '【合理复原】',
    note: '本关以无盾长枪表现长兵步卒。',
  },
  ming_shield_guard: {
    name: '明军步兵 · 刀牌手',
    shortName: '圆牌刀手',
    role: '圆牌在前遮护，近身用腰刀。',
    evidenceTag: '【合理复原】',
    note: '圆牌、腰刀取晚明军中形制，盾材与配发数量待考。',
  },
  ming_matchlock: {
    name: '明军步兵 · 火绳鸟铳手',
    shortName: '火绳鸟铳',
    role: '前装火绳鸟铳平射，出手前须留出射界。',
    evidenceTag: '【玩法改编】',
    note: '火绳鸟铳编在先遣各队后层，不单独编为可选队伍。',
  },
  ming_archer: {
    name: '明军步兵 · 步弓手',
    shortName: '步弓手',
    role: '从后列放箭，近身时换用佩刀。',
    evidenceTag: '【玩法改编】',
    note: '步弓单列成队，便于与鸟铳手分别调度。',
  },
  ming_cavalry: {
    name: '明军骑兵 · 辽东战骑',
    shortName: '辽东战骑',
    role: '机动接应，照看步队的侧翼。',
    evidenceTag: '【合理复原】',
    note: '本关采用普通无马铠战马。各队的将领归属待考。',
  },
  ming_liaodong_cavalry: {
    name: '明军骑兵 · 辽东轻骑',
    shortName: '辽东轻骑',
    role: '先锋直属轻骑翼，巡弋外侧翼、驱散外围游骑。',
    evidenceTag: '【合理复原】',
    note: '无马铠轻骑，不编入五队步兵小阵。',
  },
  ming_wagon_artillery: {
    name: '明军车营 · 佛郎机炮车',
    shortName: '演武炮车',
    role: '演武校场中可指定地面，驻车射击。',
    evidenceTag: '【玩法改编】',
    note: '炮车仅用于校场操演。西路渡河时的炮型与配属待考。',
  },
  laterjin_archer: {
    name: '后金步兵 · 披甲弓手',
    shortName: '披甲弓手',
    role: '披甲持弓，与同队步兵相互照应。',
    evidenceTag: '【合理复原】',
    note: '遮发护耳盔为本关外观选择，具体配发待考。',
  },
  laterjin_heavy_melee: {
    name: '后金步兵 · 重甲先锋',
    shortName: '重甲步兵',
    role: '披重甲近战，能承受较多正面压力。',
    evidenceTag: '【合理复原】',
    note: '本关将披重甲步战者列为一类，具体甲式与职名待考。',
  },
  laterjin_cavalry: {
    name: '后金骑兵 · 旗骑',
    shortName: '后金旗骑',
    role: '骑马随队转移，可绕向对方侧翼。',
    evidenceTag: '【合理复原】',
    note: '本关采用无马铠战马，各队旗色与配属待考。',
  },
};
