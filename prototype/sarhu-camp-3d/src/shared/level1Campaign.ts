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
  imageUrl: string;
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

// 顶栏舆图使用单独的军中行程简图，三幕镜头取景于实时战场。
export const LEVEL1_TACTICAL_MAP_URL = './cutscenes/level1_tactical_map.png';

// 两个地面任务点沿用既有事件键，位置与 FIELD_ORDERS 对齐。
export const LEVEL1_CAPTURE_POINTS: readonly Level1CapturePointDef[] = [
  {
    id: 'cp_suzi_ford',
    fortId: '',
    name: '渡河接应',
    shortLabel: '① 渡河接应',
    x: -108,
    z: 18,
    radius: 36,
    captureDurationSec: 8,
  },
  {
    id: 'cp_east_pass',
    fortId: '',
    name: '东岸集结',
    shortLabel: '② 东岸集结',
    x: -34,
    z: 36,
    radius: 42,
    captureDurationSec: 12,
  },
];

/** 台词和报信人均为拟写。史实旁白的逐项出处见 2026-11-29 第一关三幕史顾稿。 */
export const LEVEL1_CUTSCENES: readonly Level1CutsceneDef[] = [
  {
    id: 'intro_crossing', act: 1, title: '第一幕 · 强渡浑河',
    imageUrl: './cutscenes/act1_hun_river_crossing.jpg',
    subtitle: '万历四十七年旧历三月初一（公历 1619 年 4 月 14 日）',
    historicalTag: '【玩法改编】',
    lines: [
      { speaker: '旁白', roleTitle: '随军者事后所述',
        cameraPose: { x: -206, z: -24, dist: 136, yaw: -0.68, pitch: 0.64 }, historicalTag: '【史实】',
        text: '杜松所部出抚顺关。随军的李守良等人后来回忆，队伍过河才到一半，山下便有敌兵出现。' },
      { speaker: '渡河军士', roleTitle: '西岸', historicalTag: '【玩法改编】',
        text: '四路人马都已出塞。杜总兵传令：偏厢车留在河西，先锋今日渡河！千总，过了水，把旗举高些。' },
      { speaker: '先锋千总（你）', roleTitle: '浅滩接应', historicalTag: '【玩法改编】',
        text: '先遣四队，随我抢滩！逼退滩头守哨，就在①接应点举旗。叫西岸的弟兄认准这面旗。' },
    ],
  },
  {
    id: 'act2_seize_pass', act: 2, title: '第二幕 · 先锋抢关',
    imageUrl: './cutscenes/act2_vanguard_seize_pass.jpg',
    subtitle: '后队抵达西岸 · 争东坡高地',
    historicalTag: '【玩法改编】',
    lines: [
      { speaker: '掌旗军士', roleTitle: '东岸浅滩', cameraPose: { x: -108, z: 18, dist: 116, yaw: -0.76, pitch: 0.66 }, historicalTag: '【玩法改编】',
        text: '杜总兵领主力北趋吉林崖了。千总，看东坡！坡脊上都是八旗人马。咱们的鸟铳手、游骑还在西岸等旗。' },
      { speaker: '先锋千总（你）', roleTitle: '东坡集结', historicalTag: '【玩法改编】',
        text: '接后队过河，一道争东坡高地！旗立在②集结点。各队到了报数，看看还有谁在河上。' },
    ],
  },
  {
    id: 'act3_jilin_beacon', act: 3, title: '第三幕 · 烽火惊变',
    imageUrl: './cutscenes/act3_jilin_beacon_encirclement.jpg',
    subtitle: '吉林崖来报 · 河口听令',
    historicalTag: '【玩法改编】',
    lines: [
      { speaker: '报信军士', roleTitle: '吉林崖方向来人', cameraPose: { x: -34, z: 36, dist: 132, yaw: -0.76, pitch: 0.64 }, historicalTag: '【玩法改编】',
        text: '崖下来报！努尔哈赤分了两旗援吉林崖，六旗正扑萨尔浒大营。暮色里举火的地方，都是咱们的营帐。' },
      { speaker: '先锋千总（你）', roleTitle: '河口西撤 · R 鸣金', historicalTag: '【玩法改编】',
        text: '鸣金！要撤的认西岸的旗。留下的随我断后，接应弟兄；若能破围，就把人一队队带回来！' },
    ],
  },
];

export function getLevel1Cutscene(id: string): Level1CutsceneDef | undefined {
  return LEVEL1_CUTSCENES.find((c) => c.id === id);
}
