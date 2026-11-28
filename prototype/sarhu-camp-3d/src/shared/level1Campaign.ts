/**
 * 第一关《先锋渡浑河》（1619 萨尔浒西路·杜松部）重构单一事实源（ADR-054）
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

export interface CutsceneDialogueLine {
  speaker: string;
  roleTitle: string;
  historicalTag: string;
  text: string;
  cameraPose?: CutsceneCameraPose;
}

export interface Level1CutsceneDef {
  id: Level1CutsceneId;
  act: 1 | 2 | 3;
  title: string;
  subtitle: string;
  imageUrl: string;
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

export const LEVEL1_TACTICAL_MAP_URL = './cutscenes/level1_tactical_map.png';

/**
 * 第一关先锋千总核心抢占据点（与 src/shared/fortifications.ts 同源坐标）
 */
export const LEVEL1_CAPTURE_POINTS: readonly Level1CapturePointDef[] = [
  {
    id: 'cp_suzi_ford',
    fortId: 'suzi_ford_redoubt',
    name: '苏子河口渡口堡',
    shortLabel: '① 渡口堡',
    x: -130,
    z: -24,
    radius: 44,
    captureDurationSec: 8,
  },
  {
    id: 'cp_east_pass',
    fortId: 'east_slope_redoubt',
    name: '东坡要隘关口',
    shortLabel: '② 东坡要隘',
    x: 36,
    z: 56,
    radius: 46,
    captureDurationSec: 10,
  },
];

/**
 * 第一关三幕宽银幕过场动画剧本与镜头关键帧
 */
export const LEVEL1_CUTSCENES: readonly Level1CutsceneDef[] = [
  {
    id: 'intro_crossing',
    act: 1,
    title: '第一幕 · 强渡浑河',
    subtitle: '万历四十七年旧历三月初一（公历 1619 年 4 月 14 日）· 辰时',
    imageUrl: './cutscenes/act1_hun_river_crossing.jpg',
    historicalTag: '【史实框架 · 玩法改编】',
    lines: [
      {
        speaker: '战史旁白',
        roleTitle: '萨尔浒西路 · 浑河交汇口',
        historicalTag: '【史实】',
        text: '万历四十七年旧历三月初一（公历 1619 年 4 月 14 日），山海关总兵杜松率西路大军出抚顺关急进，抢在南北诸路之先抵达浑河岸边。',
        cameraPose: { x: -240, z: 18, dist: 168, yaw: -0.68, pitch: 0.56 },
      },
      {
        speaker: '杜松',
        roleTitle: '山海关总兵 · 西路主将',
        historicalTag: '【史实人物 · 对白改编】',
        text: '浑河春汛冰水湍急，偏厢重车一时陷于河西泥淖！然界藩吉林崖石垒未成，岂可坐失战机——先锋千总听令，随本帅轻兵强渡，先夺东岸渡口堡与东坡要隘！',
        cameraPose: { x: -165, z: -26, dist: 138, yaw: -0.78, pitch: 0.58 },
      },
      {
        speaker: '先锋千总（你）',
        roleTitle: '西路前锋营千总',
        historicalTag: '【玩法改编】',
        text: '末将领命！刀牌、长枪在前护住火绳鸟铳与步弓，火速抢占苏子河口渡口堡，掩护半渡弟兄登岸站稳脚跟！',
        cameraPose: { x: -110, z: -12, dist: 152, yaw: -0.78, pitch: 0.64 },
      },
    ],
  },
  {
    id: 'act2_seize_pass',
    act: 2,
    title: '第二幕 · 先锋抢关',
    subtitle: '渡口初定 · 强夺东坡要隘',
    imageUrl: './cutscenes/act2_vanguard_seize_pass.jpg',
    historicalTag: '【玩法改编】',
    lines: [
      {
        speaker: '前哨塘报',
        roleTitle: '西路斥候',
        historicalTag: '【玩法改编】',
        text: '禀千总！苏子河口渡口桥头已稳，半渡友军正加速归建！然杜大帅已率中军沿北岸直趋吉林崖，东坡高地惊现八旗游骑旗号，正欲反扑截断我军腰腹！',
        cameraPose: { x: 24, z: 48, dist: 145, yaw: -0.82, pitch: 0.58 },
      },
      {
        speaker: '先锋千总（你）',
        roleTitle: '西路前锋营千总',
        historicalTag: '【玩法改编】',
        text: '绝不可放敌骑压住河口！全军前推强夺东坡要隘关口，步弓与鸟铳即刻登墙占高施射，长枪密阵卡死木栅关门！',
        cameraPose: { x: 36, z: 56, dist: 128, yaw: -0.74, pitch: 0.62 },
      },
    ],
  },
  {
    id: 'act3_jilin_beacon',
    act: 3,
    title: '第三幕 · 烽火惊变',
    subtitle: '吉林崖急报 · 八旗六旗合围',
    imageUrl: './cutscenes/act3_jilin_beacon_encirclement.jpg',
    historicalTag: '【史实节点 · 玩法改编】',
    lines: [
      {
        speaker: '急马夜不收',
        roleTitle: '后方塘报',
        historicalTag: '【史实 · 远方战报】',
        text: '千总大事不好！建州主力已分六旗猛扑南岸萨尔浒山大营，另以两旗驰援东北吉林崖！杜大帅在崖下陷入苦战，南岸大营烽烟大起！',
        cameraPose: { x: -135, z: -48, dist: 195, yaw: -0.58, pitch: 0.52 },
      },
      {
        speaker: '战局抉择',
        roleTitle: '暮色举火 · 死守或突围',
        historicalTag: '【推论 · 玩法改编】',
        text: '暮色将沉、朔风渐厉，八旗重甲巴牙喇已自东、南两翼合围河口要隘。列阵举火血战破围，抑或按 R 键鸣金沿西南浅滩掩护残部西撤——抉择就在眼前！（历史西路总败局不变）',
        cameraPose: { x: -44, z: 10, dist: 162, yaw: -0.78, pitch: 0.64 },
      },
    ],
  },
];

export function getLevel1Cutscene(id: string): Level1CutsceneDef | undefined {
  return LEVEL1_CUTSCENES.find((c) => c.id === id);
}
