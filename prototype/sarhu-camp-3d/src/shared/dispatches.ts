/**
 * 1619 萨尔浒山留营受攻 3D 交战 Demo · 历史战报、结算文案与兵种考据标注
 * 编制：明史顾问（game2）
 * 说明：严格区分【史实】/【推论】/【合理复原】/【玩法改编】，杜松不同时出现在留营与吉林崖，
 *       吉林崖仅以场外战报呈现；不编造无依据的武器口径、射程、射速或史实编制人数。
 */

import type { BattleOutcome, DispatchReport, UnitType } from '../shared/contracts';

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
 * 随对局推进触发的 5 条场内外战报（0s / 18s / 42s / 72s / 105s）
 * 注：时间压缩与触发节奏属【玩法改编】关卡配置，不代表分钟级史实同步线。
 */
export const DISPATCH_TIMELINE: DispatchReport[] = [
  {
    id: 'disp-000-briefing',
    timeSec: 0,
    tag: '史实背景',
    title: '【史实背景】西路分兵：萨尔浒山留营与界凡相隔',
    body: '1619 年（万历四十七年 / 天命四年）旧历三月初一（格里历候选 4 月 14 日）。西路总兵杜松率主力渡河进迫界凡（吉林崖，非现代吉林省），萨尔浒山留营驻守高地与攻崖主力分兵相隔；杜松本人不在本营。你在此指挥留营内匿名局部编队——守阵并沿通路保存局部兵力属【玩法改编】，不改写历史总败局。',
  },
  {
    id: 'disp-018-contact',
    timeSec: 18,
    tag: '战报',
    title: '【战报】北东林缘接敌：后金步战先射后逼',
    body: '东北与正北疏落林缘出现后金步战甲兵，先以弓矢压制木栅前沿，继而借土石坡面逼近营界。请保持长兵正面与编队秩序，切勿在坡地林缘散乱追击。（本切片交战节奏与来敌批次属【玩法改编】时间压缩。）',
  },
  {
    id: 'disp-042-jilincliff-silent',
    timeSec: 42,
    tag: '战报',
    title: '【战报】吉林崖方向失联：渡口斥候未返',
    body: '界凡—吉林崖方向仅见远空隐约烟尘，先前派往渡口联络的斥候迄今未归，与杜松攻崖主力暂失音讯。本切片不另开吉林崖可玩战场，留营编队须立足当前山坡独立应对，切忌孤军下坡接应。',
  },
  {
    id: 'disp-072-jilincliff-worsening',
    timeSec: 72,
    tag: '战报',
    title: '【战报】界凡战况恶化，留营营界承压加重',
    body: '远方断续传来界凡方向攻崖受阻、战局恶化之讯，西路两处分兵已难互相策应。同时后金后续步战力量持续压向萨尔浒山营界缺口，留营阵线吃紧；请密切留意各队秩序状态，择机收拢队形。',
    urgent: true,
  },
  {
    id: 'disp-105-withdraw-window',
    timeSec: 105,
    tag: '玩法改编',
    title: '【玩法改编】阵线难久持：把握西南通路撤离窗口',
    body: '留营正面与侧翼持续受压，久守恐致全线溃散。请趁局部编队仍保秩序，下达「脱离 / 沿通路撤离」令，沿西南山脊预设通路保存有生力量。注：沿预设通路局部脱离属【玩法改编】关卡目标，非史料已证突围奇迹，1619 年西路军在历史上的总败局不变。',
    urgent: true,
  },
];

/**
 * 结算界面文案（EVACUATED_PARTIAL / OVERRUN）
 * 强制声明：局部保存兵力撤离属【玩法改编】，1619 年西路军历史总败局不变。
 */
export const OUTCOME_COPY: Record<FinalBattleOutcome, OutcomeCopy> = {
  EVACUATED_PARTIAL: {
    badge: '【玩法改编】局部脱离达成',
    title: '局部编队已沿预设通路撤出',
    body: '在留营营界持续受压之际，你稳住了局部阵线秩序，将部分匿名编队沿西南山脊预设通路带离接战区，完成了本切片的战术验证目标。',
    historicalNote:
      '【玩法改编说明】保存局部兵力并沿预设通路撤离属于关卡玩法改编，并非史料证实的英雄突围，亦不构成扭转战局。【史实】1619 年（万历四十七年 / 天命四年）旧历三月初一，明西路军在萨尔浒山留营与界凡（吉林崖）分兵受挫，西路军在历史上的总败局不变。',
  },
  OVERRUN: {
    badge: '【玩法改编】留营局部失守',
    title: '留营阵线溃散，未能组织脱离',
    body: '受压编队秩序瓦解，未能在被冲散前沿西南预设通路撤出局部兵力。可重整部署，利用留营高地与林缘遮蔽稳住阵脚，趁编队尚未溃散时尽早下达脱离令。',
    historicalNote:
      '【史实与玩法边界】本切片以匿名局部编队的秩序维持与脱离为【玩法改编】验证目标，不复原西路全军兵额或分钟级战程。无论局部编队能否撤出，1619 年明西路军在萨尔浒之战中的历史总败局不变。',
  },
};

/**
 * 首张切片三类步兵占位的规范中文名称、简短定位与证据分层标注
 */
export const UNIT_LORE_LABELS: Record<UnitType, UnitLoreLabel> = {
  ming_spearman: {
    name: '明军长兵近战',
    shortName: '明军长兵',
    role: '无盾窄尖长枪近战阵列，用于稳住留营正面、抵御冲击与掩护撤离通路。',
    evidenceTag: '【合理复原】占位',
    note: '首张切片收束为无盾长枪剪影以利阵线识别，非历史定装，亦非「戚家军」专属编制；暗朱红为战术队色，不代表已证统一军服。',
  },
  ming_matchlock: {
    name: '明军火器（火绳鸟铳）',
    shortName: '明军火器',
    role: '少量前装火绳鸟铳远程占位，以短促齐射与白灰硝烟压制来敌，装填期脆弱。',
    evidenceTag: '【合理复原】占位',
    note: '史料对西路火器位置与数量记载存在张力，本队仅作保守火绳机占位，非燧发或近代步枪；不设红夷大炮，不编造口径、射程与射速。',
  },
  laterjin_archer: {
    name: '后金弓箭兼近战甲兵',
    shortName: '后金弓步',
    role: '先以弓矢消耗压制、接敌后改换腰刀近战的双功能步战编队，非纯射手。',
    evidenceTag: '【合理复原】占位',
    note: '采用寒地盔帽遮发与布面/铁叶保守轮廓，无清中后期辫发官服与乾隆复刻御用甲，不全员重甲；靛青为识别队色，不代表标准八旗旗色。',
  },
};
