/**
 * 第一关《先锋渡浑河》（1619 萨尔浒西路·杜松部）重构单一事实源（ADR-054 / 2026-12-01 官方三幕口径）
 * 零 Three.js 依赖，供主线程 UI/过场播放器与 Web Worker 仿真核共享。
 * 严格遵守 1619 史料红线与四层标注规范（【史实】【推论】【合理复原】【玩法改编】）。
 */

export type Level1CutsceneId =
  | 'intro_crossing'
  | 'act2_seize_pass'
  | 'act3_jilin_beacon';

export interface CutsceneCameraPose {
  x: number;
  z: number;
  dist: number;
  yaw: number;
  pitch: number;
}

export type Level1IntroSegment = 'hun_river_establishing' | 'suzi_realtime';

export interface CutsceneDialogueLine {
  speaker: string;
  roleTitle: string;
  historicalTag: string;
  text: string;
  cameraPose?: CutsceneCameraPose;
  /** intro_crossing 两段结构：浑河定场口播 / 苏子河实时口播。画面暂用实时战场，不挂禁用静帧。 */
  segment?: Level1IntroSegment;
  /** 可选远处传令：声源在浑河西岸后队，不出镜、不进千总口。 */
  offscreenDispatch?: boolean;
}

export interface Level1CutsceneDef {
  id: Level1CutsceneId;
  act: 1 | 2 | 3;
  title: string;
  subtitle: string;
  historicalTag: string;
  lines: readonly CutsceneDialogueLine[];
}

export interface Level1CapturePointDef {
  id: string;
  fortId: string;
  name: string;
  shortLabel: string;
  x: number;
  z: number;
  radius: number;
  captureDurationSec: number;
}

export interface Level1RouteDef {
  id: 'frontal_assault' | 'south_flank';
  label: string;
  targetPointId: 'cp_east_pass';
  description: string;
  waypoints: readonly { x: number; z: number }[];
}

/** 第二幕抢占同一座「东坡土垒要隘」的两条行军路径（【玩法改编】） */
export const LEVEL1_ACT2_ROUTES: readonly Level1RouteDef[] = [
  {
    id: 'frontal_assault',
    label: '正面强攻',
    targetPointId: 'cp_east_pass',
    description: '自木栅渡口营沿东坡正道直插东坡土垒要隘，路程较短但正对敌前哨兵锋。',
    waypoints: [
      { x: -108, z: 18 },
      { x: -36, z: 30 },
      { x: 36, z: 56 },
    ],
  },
  {
    id: 'south_flank',
    label: '南侧迂回',
    targetPointId: 'cp_east_pass',
    description: '自木栅渡口营南折绕经南麓缓坡，避开正面直撞，从南侧合围抢占同一座东坡土垒要隘。',
    waypoints: [
      { x: -108, z: 18 },
      // 夺营后经己方工事穿出折线东缘（东墙已封闭，靠 owner 通行），再南折走天然缓坡迂回道合围同一东坡要隘。
      // 保留 z>=100 南摆点以满足结构红测；中段更直以在 420s 内收拢入圈（不改 480/12s/2:1 门槛）。
      { x: 8, z: 36 },
      { x: 44, z: 108 },
      { x: 36, z: 56 },
    ],
  },
];

// 顶栏舆图使用单独的军中行程简图，三幕镜头取景于实时战场。
export const LEVEL1_TACTICAL_MAP_URL = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" width="960" height="540">
  <rect width="960" height="540" fill="#e8dcc1"/>
  <path d="M448 -20 Q330 100 399 225 T389 560" fill="none" stroke="#9baead" stroke-width="70"/>
  <g fill="none" stroke-linecap="round" stroke-width="4">
    <path d="M234 246 Q329 216 480 244" stroke="#81503c"/>
    <path d="M480 244 Q572 222 686 218 m-15 -6 15 6 -12 12" stroke="#81503c"/>
    <path d="M480 244 Q544 352 630 342 T692 232 m-13 10 13 -10 7 15" stroke="#5b6f52" stroke-dasharray="10 6"/>
    <path d="M474 260 Q380 330 286 356 m12 -11 -12 11 15 6" stroke="#44595c" stroke-dasharray="7 6"/>
  </g>
  <g fill="#51362b"><circle cx="480" cy="244" r="8"/><circle cx="694" cy="216" r="8"/></g>
  <g font-family="serif" fill="#332f29" font-size="22">
    <text x="128" y="212">浑河西岸待渡（重车滞留）</text>
    <text x="418" y="282">① 木栅渡口营</text>
    <text x="548" y="206" font-size="18" fill="#81503c">正面强攻</text>
    <text x="536" y="372" font-size="18" fill="#46593e">南侧迂回</text>
    <text x="614" y="176">② 东坡土垒要隘</text>
    <text x="176" y="114" font-size="20" fill="#7c2f26">③ 吉林崖烽火 · 南岸大营告急</text>
    <text x="234" y="392" font-size="18" fill="#44595c">可按 R 残部突围</text>
    <text x="480" y="468" text-anchor="middle" font-size="19">苏子河木栅渡口营与东坡土垒要隘双路进军示意 · 不计比例</text>
  </g>
</svg>`);

/** 战役先遣编制：由刀牌 80、长枪 80、鸟铳 40（共 200）按同一 2:2:1 扩大 5 倍至约 1000 人。后队火器仍滞浑河西岸，不加入指挥。 */
export const LEVEL1_VANGUARD_COUNTS = {
  shield: 400,
  spear: 400,
  matchlock: 200,
} as const;
export const LEVEL1_VANGUARD_TOTAL =
  LEVEL1_VANGUARD_COUNTS.shield + LEVEL1_VANGUARD_COUNTS.spear + LEVEL1_VANGUARD_COUNTS.matchlock;

/** 先遣改为五队混编，每队仍按 2:2:1（80 刀牌 + 80 长枪 + 40 鸟铳 = 200），合计 1000。 */
export const LEVEL1_VANGUARD_COMPANY_COUNT = 5;
export const LEVEL1_VANGUARD_PER_COMPANY = {
  shield: 80,
  spear: 80,
  matchlock: 40,
} as const;
export const LEVEL1_VANGUARD_COMPANY_LABELS = [
  '先遣第一队',
  '先遣第二队',
  '先遣第三队',
  '先遣第四队',
  '先遣第五队',
] as const;
export type Level1VanguardRole = 'shield' | 'spear' | 'matchlock';

export function level1VanguardCompanyId(index: number): string {
  return `ming-vanguard-${index + 1}`;
}

export function level1VanguardSubunitId(index: number, role: Level1VanguardRole): string {
  return `${level1VanguardCompanyId(index)}-${role}`;
}

export const LEVEL1_VANGUARD_COMPANY_IDS: readonly string[] = Array.from(
  { length: LEVEL1_VANGUARD_COMPANY_COUNT },
  (_, i) => level1VanguardCompanyId(i),
);

export const LEVEL1_VANGUARD_SUBUNIT_IDS: readonly string[] = LEVEL1_VANGUARD_COMPANY_IDS.flatMap(
  (_id, i) =>
    (['shield', 'spear', 'matchlock'] as const).map((role) => level1VanguardSubunitId(i, role)),
);

/** 先锋千总持旗兵 ID（与 campaignCommandStandard.ts 共享，零 Three.js 依赖） */
export const STANDARD_BEARER_ID = 'ming-vanguard-1-shield-s1';

/** 先锋直属辽东轻骑（无马铠，不并入五队，不占过滩并排位） */
export const LEVEL1_VANGUARD_CAVALRY_ID = 'ming-liaodong-cav-1';
export const LEVEL1_VANGUARD_CAVALRY_LABEL = '辽东轻骑';
export const LEVEL1_VANGUARD_CAVALRY_COUNT = 120;
/** 战役开局可指挥先遣全员（先遣五队 1000 + 直属辽东轻骑 120 = 1120） */
export const LEVEL1_VANGUARD_ALL_TOTAL = LEVEL1_VANGUARD_TOTAL + LEVEL1_VANGUARD_CAVALRY_COUNT;
export const LEVEL1_VANGUARD_PLAYABLE_IDS: readonly string[] = [
  ...LEVEL1_VANGUARD_SUBUNIT_IDS,
  LEVEL1_VANGUARD_CAVALRY_ID,
];

/** 每队内兵种子队横阵列宽：80 人可读，且五队并排仍能列队过浅滩。 */
export const LEVEL1_VANGUARD_LINE_COLS = 14;
/** 占领门槛按原 60/200、96/200 比例随五队编制放大。 */
export const LEVEL1_FORD_REQUIRED = Math.round(LEVEL1_VANGUARD_TOTAL * (60 / 200));
export const LEVEL1_PASS_REQUIRED = Math.round(LEVEL1_VANGUARD_TOTAL * (96 / 200));
/** 两寨开局编制：渡口营 200（守军 150 近战 + 外围游骑 50），东坡要隘 200（守军 150 弓步 + 外围游骑 50）。 */
export const LEVEL1_GARRISON_FORD = 150;
export const LEVEL1_GARRISON_PASS = 150;
/** 每寨抽 18 人沿营内圈巡逻，其余贴工事据守；两数之和为 150。 */
export const LEVEL1_GARRISON_PATROL = 18;
export const LEVEL1_GARRISON_HOLD_FORD = LEVEL1_GARRISON_FORD - LEVEL1_GARRISON_PATROL;
export const LEVEL1_GARRISON_HOLD_PASS = LEVEL1_GARRISON_PASS - LEVEL1_GARRISON_PATROL;
/** 两寨外围袭扰游骑（属开局编制，非新增援波）。 */
export const LEVEL1_SKIRMISHER_FORD = 50;
export const LEVEL1_SKIRMISHER_PASS = 50;
export const LEVEL1_OPENING_JIN_TOTAL =
  LEVEL1_GARRISON_FORD + LEVEL1_SKIRMISHER_FORD + LEVEL1_GARRISON_PASS + LEVEL1_SKIRMISHER_PASS;
/** 原战役后金增援倍率 0.25，随先遣 5 倍放大，避免只加我军。 */
export const LEVEL1_CAMPAIGN_JIN_SCALE = 0.25 * 5;
export const LEVEL1_FORT_SUZI_CAMP = 'fort_suzi_palisade_camp';
export const LEVEL1_FORT_EAST_PASS = 'fort_east_pass_earthwork';

// 两个地面任务点沿用既有事件键，位置与 FIELD_ORDERS 对齐。
export const LEVEL1_CAPTURE_POINTS: readonly Level1CapturePointDef[] = [
  {
    id: 'cp_suzi_ford',
    fortId: LEVEL1_FORT_SUZI_CAMP,
    name: '木栅渡口营',
    shortLabel: '① 木栅渡口营',
    x: -108,
    z: 18,
    radius: 36,
    captureDurationSec: 8,
  },
  {
    id: 'cp_east_pass',
    fortId: LEVEL1_FORT_EAST_PASS,
    name: '东坡土垒要隘',
    shortLabel: '② 东坡土垒要隘',
    x: 36,
    z: 56,
    radius: 42,
    captureDurationSec: 12,
  },
];

/** 第一关三幕定稿对白（开发者已确认）。historicalTag 仅作文案脚注，不得上屏。 */
export const LEVEL1_CUTSCENES: readonly Level1CutsceneDef[] = [
  {
    id: 'intro_crossing',
    act: 1,
    title: '第一幕 · 强渡苏子河木栅渡口营',
    subtitle: '万历四十七年旧历三月初一（公历 1619 年 4 月 14 日）· 浑河西岸重车滞留 · 先锋涉渡',
    historicalTag: '【玩法改编】',
    lines: [
      {
        speaker: '旁白',
        roleTitle: '浑河定场',
        segment: 'hun_river_establishing',
        cameraPose: { x: -206, z: -24, dist: 136, yaw: -0.68, pitch: 0.64 },
        historicalTag: '【史实】',
        text: '二月二十九日，杜军出抚顺关。',
      },
      {
        speaker: '旁白',
        roleTitle: '浑河定场',
        segment: 'hun_river_establishing',
        historicalTag: '【史实】',
        text: '三月初一，兵临浑河渡口。',
      },
      {
        speaker: '旁白',
        roleTitle: '浑河定场',
        segment: 'hun_river_establishing',
        historicalTag: '【史实】',
        text: '各路尚未会师，西路已经先到。',
      },
      {
        speaker: '旁白',
        roleTitle: '浑河定场',
        segment: 'hun_river_establishing',
        historicalTag: '【史实】',
        text: '浑河水急，且无桥梁。',
      },
      {
        speaker: '旁白',
        roleTitle: '浑河定场',
        segment: 'hun_river_establishing',
        historicalTag: '【审美复原变体 · 玩法改编】',
        text: '岸上残雪湿泥，河面尽是融冰。',
      },
      {
        speaker: '旁白',
        roleTitle: '浑河定场',
        segment: 'hun_river_establishing',
        historicalTag: '【史实】',
        text: '车营火器，滞留浑河西岸。',
      },
      {
        speaker: '旁白',
        roleTitle: '浑河定场',
        segment: 'hun_river_establishing',
        historicalTag: '【史实】',
        text: '一部留守南岸萨尔浒山。',
      },
      {
        speaker: '旁白',
        roleTitle: '浑河定场',
        segment: 'hun_river_establishing',
        historicalTag: '【史实】',
        text: '精锐再渡苏子河。',
      },
      {
        speaker: '旁白',
        roleTitle: '苏子河渡口',
        segment: 'suzi_realtime',
        cameraPose: { x: -108, z: 18, dist: 124, yaw: -0.76, pitch: 0.66 },
        historicalTag: '【玩法改编】',
        text: '先锋前出东岸，要夺木栅渡口营。',
      },
      {
        speaker: '渡河军士',
        roleTitle: '浅滩涉渡',
        segment: 'suzi_realtime',
        historicalTag: '【审美复原变体 · 玩法改编】',
        text: '河里尽是融冰浊流。',
      },
      {
        speaker: '渡河军士',
        roleTitle: '浅滩涉渡',
        segment: 'suzi_realtime',
        historicalTag: '【审美复原变体 · 玩法改编】',
        text: '冰面踩不得。',
      },
      {
        speaker: '渡河军士',
        roleTitle: '浅滩涉渡',
        segment: 'suzi_realtime',
        historicalTag: '【史实】',
        text: '车营过不去，还在浑河西岸。',
      },
      {
        speaker: '渡河军士',
        roleTitle: '浅滩涉渡',
        segment: 'suzi_realtime',
        historicalTag: '【玩法改编】',
        text: '我们是先遣，主力不在渡口。',
      },
      {
        speaker: '渡河军士',
        roleTitle: '浅滩涉渡',
        segment: 'suzi_realtime',
        historicalTag: '【玩法改编】',
        text: '千总，东岸有座木栅渡口营。',
      },
      {
        speaker: '渡河军士',
        roleTitle: '浅滩涉渡',
        segment: 'suzi_realtime',
        historicalTag: '【玩法改编】',
        text: '我们怎么打？',
      },
      {
        speaker: '远处劝阻',
        roleTitle: '浑河西岸后队',
        segment: 'suzi_realtime',
        offscreenDispatch: true,
        historicalTag: '【合理复原】',
        text: '友军未至，不宜弃车强渡。',
      },
      {
        speaker: '远处传令',
        roleTitle: '浑河西岸后队',
        segment: 'suzi_realtime',
        offscreenDispatch: true,
        historicalTag: '【合理复原】',
        text: '今日正建功之时，岂可畏水误功！',
      },
      {
        speaker: '先锋千总（你）',
        roleTitle: '浅滩强渡',
        segment: 'suzi_realtime',
        historicalTag: '【玩法改编】',
        text: '轻兵涉渡，重车不动。',
      },
      {
        speaker: '先锋千总（你）',
        roleTitle: '浅滩强渡',
        segment: 'suzi_realtime',
        historicalTag: '【玩法改编】',
        text: '先遣各营，踩实浅滩涉渡。',
      },
      {
        speaker: '先锋千总（你）',
        roleTitle: '浅滩强渡',
        segment: 'suzi_realtime',
        historicalTag: '【玩法改编】',
        text: '先把东岸木栅渡口营夺下来！',
      },
    ],
  },
  {
    id: 'act2_seize_pass',
    act: 2,
    title: '第二幕 · 抢占东坡土垒要隘',
    subtitle: '木栅渡口营已稳 · 正面强攻或南侧迂回直取东坡土垒要隘',
    historicalTag: '【玩法改编】',
    lines: [
      {
        speaker: '斥候',
        roleTitle: '木栅渡口营',
        cameraPose: { x: -108, z: 18, dist: 124, yaw: -0.76, pitch: 0.66 },
        historicalTag: '【玩法改编】',
        text: '渡口营已经立住脚。',
      },
      {
        speaker: '斥候',
        roleTitle: '木栅渡口营',
        historicalTag: '【史实】',
        text: '后队火器仍滞浑河西岸，过不来。',
      },
      {
        speaker: '斥候',
        roleTitle: '木栅渡口营',
        historicalTag: '【玩法改编】',
        text: '寨里守兵不多，精锐不在这。',
      },
      {
        speaker: '斥候',
        roleTitle: '木栅渡口营',
        historicalTag: '【玩法改编】',
        text: '尘头在南岸，不像只守这寨。',
      },
      {
        speaker: '斥候',
        roleTitle: '木栅渡口营',
        historicalTag: '【史实】',
        text: '后金是把精锐先压西路。',
      },
      {
        speaker: '斥候',
        roleTitle: '木栅渡口营',
        historicalTag: '【玩法改编】',
        text: '南岸大营还在，吉林崖尚未见烽火。',
      },
      {
        speaker: '斥候',
        roleTitle: '木栅渡口营',
        historicalTag: '【玩法改编】',
        text: '前方东坡有一座土垒要隘。',
      },
      {
        speaker: '斥候',
        roleTitle: '木栅渡口营',
        historicalTag: '【玩法改编】',
        text: '可从正道直攻，也可南侧迂回。',
      },
      {
        speaker: '先锋千总（你）',
        roleTitle: '东坡夺隘',
        cameraPose: { x: 36, z: 56, dist: 140, yaw: -0.76, pitch: 0.64 },
        historicalTag: '【玩法改编】',
        text: '不必干等后队齐聚！',
      },
      {
        speaker: '先锋千总（你）',
        roleTitle: '东坡夺隘',
        historicalTag: '【合理复原】',
        text: '没有车营掩护，只有轻兵。',
      },
      {
        speaker: '先锋千总（你）',
        roleTitle: '东坡夺隘',
        historicalTag: '【玩法改编】',
        text: '前锋即可分进或合击。',
      },
      {
        speaker: '先锋千总（你）',
        roleTitle: '东坡夺隘',
        historicalTag: '【玩法改编】',
        text: '无论正面还是南侧迂回，',
      },
      {
        speaker: '先锋千总（你）',
        roleTitle: '东坡夺隘',
        historicalTag: '【玩法改编】',
        text: '务必一鼓拿下东坡要隘！',
      },
    ],
  },
  {
    id: 'act3_jilin_beacon',
    act: 3,
    title: '第三幕 · 南岸萨尔浒大营告急与吉林崖烽火',
    subtitle: '吉林崖烽火骤起 · 萨尔浒大营告急 · 固守断后或残部突围',
    historicalTag: '【玩法改编】',
    lines: [
      {
        speaker: '报信',
        roleTitle: '南岸急报',
        cameraPose: { x: -76, z: -90, dist: 165, yaw: -0.62, pitch: 0.62 },
        historicalTag: '【合理复原】',
        text: '千总，吉林崖方向烽火已起！',
      },
      {
        speaker: '报信',
        roleTitle: '南岸急报',
        historicalTag: '【史实】',
        text: '南岸萨尔浒大营告急。',
      },
      {
        speaker: '报信',
        roleTitle: '南岸急报',
        historicalTag: '【史实】',
        text: '午后风沙大起。',
      },
      {
        speaker: '报信',
        roleTitle: '南岸急报',
        historicalTag: '【玩法改编】',
        text: '两处军情几乎同时到。',
      },
      {
        speaker: '报信',
        roleTitle: '南岸急报',
        historicalTag: '【史实】',
        text: '八旗大军压上。',
      },
      {
        speaker: '报信',
        roleTitle: '南岸急报',
        historicalTag: '【合理复原】',
        text: '一部去援吉林崖，大部压大营。',
      },
      {
        speaker: '报信',
        roleTitle: '南岸急报',
        historicalTag: '【玩法改编】',
        text: '杜总兵主力，消息断绝！',
      },
      {
        speaker: '先锋千总（你）',
        roleTitle: '东坡临危',
        cameraPose: { x: 36, z: 56, dist: 136, yaw: -0.76, pitch: 0.64 },
        historicalTag: '【推论】',
        text: '四面合围将成。',
      },
      {
        speaker: '先锋千总（你）',
        roleTitle: '东坡临危',
        historicalTag: '【玩法改编】',
        text: '或死守东坡，迟滞敌锋；',
      },
      {
        speaker: '先锋千总（你）',
        roleTitle: '东坡临危',
        historicalTag: '【玩法改编】',
        text: '或按 R，沿西南撤离路线突围。',
      },
      {
        speaker: '先锋千总（你）',
        roleTitle: '东坡临危',
        historicalTag: '【推论】',
        text: '西路大局已经难回。',
      },
      {
        speaker: '先锋千总（你）',
        roleTitle: '东坡临危',
        historicalTag: '【玩法改编】',
        text: '尽力多带弟兄，活着出去。',
      },
    ],
  },
];

export function getLevel1Cutscene(id: string): Level1CutsceneDef | undefined {
  return LEVEL1_CUTSCENES.find((c) => c.id === id);
}
