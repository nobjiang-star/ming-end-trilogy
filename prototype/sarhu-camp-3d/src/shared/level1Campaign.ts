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
export const LEVEL1_TACTICAL_MAP_URL = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" width="960" height="540">
  <rect width="960" height="540" fill="#e8dcc1"/>
  <path d="M448 -20 Q330 100 399 225 T389 560" fill="none" stroke="#9baead" stroke-width="70"/>
  <g fill="none" stroke-linecap="round" stroke-width="4">
    <path d="M234 246 Q329 216 480 244 L644 192 m-16 -4 16 4 -9 14" stroke="#81503c"/>
    <path d="M650 224 Q602 323 288 347 m12 -12 -12 12 15 7" stroke="#44595c" stroke-dasharray="9 6"/>
  </g>
  <g fill="#51362b"><circle cx="480" cy="244" r="7"/><circle cx="650" cy="190" r="7"/></g>
  <g font-family="serif" fill="#332f29" font-size="25">
    <text x="188" y="213">河西待渡</text><text x="464" y="282">① 渡河接应</text>
    <text x="612" y="159">② 东岸集结</text><text x="216" y="387">③ 西撤</text>
    <text x="480" y="450" text-anchor="middle" font-size="19">【玩法改编】河口行程示意 · 不计比例</text>
  </g>
</svg>`);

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
    id: 'intro_crossing', act: 1, title: '第一幕 · 渡河接应',
    subtitle: '万历四十七年旧历三月初一（公历 1619 年 4 月 14 日）',
    historicalTag: '【玩法改编】',
    lines: [
      { speaker: '旁白', roleTitle: '随军者事后所述', cameraPose: { x: -206, z: -24, dist: 136, yaw: -0.68, pitch: 0.64 }, historicalTag: '【史实】',
        text: '杜松所部出抚顺关。随军的李守良等人后来回忆，队伍过河才到一半，山下便有敌兵出现。' },
      { speaker: '渡河军士', roleTitle: '西岸', historicalTag: '【玩法改编】',
        text: '水声大，隔岸喊什么都听不真。千总，到了那头，把旗举高些！' },
      { speaker: '先锋千总（你）', roleTitle: '浅滩接应', historicalTag: '【玩法改编】',
        text: '好。先过的人随我到浅滩那头，把旗立稳。后队望见旗，就知道往哪儿走。' },
    ],
  },
  {
    id: 'act2_seize_pass', act: 2, title: '第二幕 · 东岸集结',
    subtitle: '浅滩已有接应 · 后队抵达西岸',
    historicalTag: '【玩法改编】',
    lines: [
      { speaker: '掌旗军士', roleTitle: '东岸浅滩', cameraPose: { x: -108, z: 18, dist: 116, yaw: -0.76, pitch: 0.66 }, historicalTag: '【玩法改编】',
        text: '西岸的弟兄看见旗了！千总，才上岸的都在水边找本队，脚下已经挤不开了。' },
      { speaker: '先锋千总（你）', roleTitle: '东坡集结', historicalTag: '【玩法改编】',
        text: '旗带上东坡，给后头的人腾块干地。各队到了把名点一遍，缺谁，报给我。' },
    ],
  },
  {
    id: 'act3_jilin_beacon', act: 3, title: '第三幕 · 远报西撤',
    subtitle: '吉林崖来报 · 河口听令',
    historicalTag: '【玩法改编】',
    lines: [
      { speaker: '报信军士', roleTitle: '吉林崖方向来人', cameraPose: { x: -34, z: 36, dist: 132, yaw: -0.76, pitch: 0.64 }, historicalTag: '【玩法改编】',
        text: '我是从崖下回来的。路上都是散下来的弟兄。我问杜总兵在哪儿，没人答得上。' },
      { speaker: '先锋千总（你）', roleTitle: '河口西撤 · R 鸣金', historicalTag: '【玩法改编】',
        text: '把旗转向河西。来时是谁在岸上等你们，如今就去接谁。一个队过完，再收一面旗。' },
    ],
  },
];

export function getLevel1Cutscene(id: string): Level1CutsceneDef | undefined {
  return LEVEL1_CUTSCENES.find((c) => c.id === id);
}
