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
    tag: '河口军令',
    title: '【玩法改编】先遣抢滩，东岸举旗',
    body: '先遣三队过浅滩，在①接应点立旗。后队在河西望旗候令。',
    theater: 'player',
  },
  {
    id: 'disp-020-flashpoint2',
    timeSec: 330,
    tag: '吉林崖远报',
    title: '【玩法改编】崖下有败兵回来',
    body: '来人只见崖下队伍散开，杜总兵下落未明。河口传令，各队沿浅滩西撤。',
    urgent: true,
    theater: 'distant-jilin',
  },
  {
    id: 'disp-045-flashpoint3-wind',
    timeSec: 750,
    tag: '河口传话',
    title: '【玩法改编】水边看不清队旗',
    body: '浅滩上传话的人回来了。认得本队的往本队去，走散的先跟最近的旗走。',
    urgent: true,
  },
  {
    id: 'disp-075-flashpoint3-night',
    timeSec: 1140,
    tag: '河口传话',
    title: '【玩法改编】天色渐暗，照应掉队的人',
    body: '暮色里已难辨旗色。相识的应一声，叫身边的人也跟得上。',
    urgent: true,
  },
  {
    id: 'disp-100-flashpoint4-confluence',
    timeSec: 1440,
    tag: '河口军令',
    title: '【玩法改编】西撤仍走浅滩',
    body: '要撤的队伍听金声向西。选中本队按 R 下令，撤出的人另行清点。',
    urgent: true,
  },
];

export function makeVanguardAmbushDispatch(timeSec: number): DispatchReport {
  return {
    id: 'disp-dyn-vanguard-ambush',
    timeSec,
    tag: '东坡前哨',
    title: '【玩法改编】先行军在东坡遇敌',
    body: '坡上有人马逼近。报的是眼前这片坡地，吉林崖的消息尚未到。',
    urgent: true,
    theater: 'player',
  };
}

export function makeHalfCrossingRescuedDispatch(timeSec: number, squadName: string): DispatchReport {
  return {
    id: `disp-dyn-half-rescued-${squadName}`,
    timeSec,
    tag: '河口接应',
    title: `【玩法改编】${squadName} 已归队`,
    body: '后队已登岸。点选归队的弟兄，与先锋同往②东岸集结点，争东坡高地。',
    urgent: false,
    theater: 'player',
  };
}

export function makeSarhuCampFallenDispatch(timeSec: number): DispatchReport {
  return {
    id: 'disp-dyn-sarhu-camp-fallen',
    timeSec,
    tag: '萨尔浒山远报',
    title: '【玩法改编】山上那一路也败了',
    body: '从萨尔浒山方向回来的人说，原先聚在山上的明兵已经散了。河口各队就地清点人数。',
    urgent: true,
  };
}

export const TRAINING_DISPATCHES: DispatchReport[] = [
  {
    id: 'disp-train-000',
    timeSec: 0,
    tag: '演武校场 · 千总点兵',
    title: '千总点将，十阵听令',
    body: '【玩法改编】你以千总身份指挥十个把总方阵，每阵一百人，车辆另计。可在空场练习变阵、部署弓炮。点「开始迎敌」后，敌军十阵共一千人从东侧入场。',
  },
];

const CAMPAIGN_OUTCOME_NOTE = '【史实】杜松阵亡，1619 年西路军历史总败局不变。【玩法改编】结算只记本局先锋的遭遇。';

export const OUTCOME_COPY: Record<FinalBattleOutcome, OutcomeCopy> = {
  TRAINING_VICTORY: {
    badge: '【新军操演 · 会操告捷】',
    title: '东侧会操完毕，十阵收旗！',
    body: '东侧界旗集结完毕。可继续演练，或开赴第一关《先锋渡浑河》！',
    historicalNote:
      '【演武边界声明】「辽东演武校场 · 千总会操」属【玩法改编】独立操作训练场，无水体阻隔与天变减益；正式第一关对应万历四十七年（1619）的杜松西路战事。',
  },
  TACTICAL_BREAKTHROUGH: {
    badge: '【玩法改编】局部解围',
    title: '河口的敌兵退了',
    body: '眼前的敌兵已经退开。你部得以重新点名，远处的军情仍由来人传报。',
    historicalNote: CAMPAIGN_OUTCOME_NOTE,
  },
  EVACUATED_PARTIAL: {
    badge: '【玩法改编】局部撤离',
    title: '西岸点名，有人应声',
    body: '已有兵员撤出河口。点得出来的，是你这一部回来的人。',
    historicalNote: CAMPAIGN_OUTCOME_NOTE,
  },
  OVERRUN: {
    badge: '【玩法改编】先锋失散',
    title: '收队的旗再也聚不起人了',
    body: '河口各队失去联络，本次未能撤出兵员。',
    historicalNote: CAMPAIGN_OUTCOME_NOTE,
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
    note: '把鸟铳手编为单独可选队伍，便于玩家调度。',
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
