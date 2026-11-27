import { SARHU_CORRIDOR_SEGMENTS, TRAINING_WORLD, WORLD, type ScenarioId } from '../shared/contracts';

export interface CameraBookmark {
  readonly x: number;
  readonly z: number;
  readonly dist: number;
}

export interface MinimapLandmarkBookmark extends CameraBookmark {
  readonly id: string;
  readonly label: string;
  readonly title: string;
}

export interface CameraLimitsConfig {
  readonly minDist: number;
  readonly maxDist: number;
  readonly minPitch: number;
  readonly maxPitch: number;
  readonly highAltStartDist: number;
  readonly highAltMinPitch: number;
  readonly shadowHalfMin: number;
  readonly shadowHalfMax: number;
  readonly shadowDistMul: number;
}

export interface CameraDefaultPose {
  readonly x: number;
  readonly z: number;
  readonly dist: number;
  readonly yaw: number;
  readonly pitch: number;
}

/**
 * 声明式场景元数据注册表（完全脱离 DOM / Three.js 依赖，Worker 与单元测试共用）。
 */
export interface ScenarioConfig {
  readonly id: ScenarioId;
  readonly title: string;
  readonly squadRailTitle: string;
  readonly minimapHalfSpan: number;
  readonly cameraBounds: { readonly maxX: number; readonly maxZ: number };
  readonly cameraLimits: CameraLimitsConfig;
  readonly defaultCamera: CameraDefaultPose;
  readonly focusBookmarks: {
    readonly vanguard: CameraBookmark;
    readonly fords: CameraBookmark;
    readonly camp: CameraBookmark;
  };
  readonly minimapLandmarks: readonly MinimapLandmarkBookmark[];
  readonly defaultSelectedSquadIds: readonly string[];
  readonly allowWithdraw: boolean;
  readonly showEnterBattleBtn: boolean;
  readonly tutorialModeOnF1: 'steps' | 'reference';
  readonly useFinaleCinematic: boolean;
}

export const SCENARIO_REGISTRY: Readonly<Record<ScenarioId, ScenarioConfig>> = {
  sarhu: {
    id: 'sarhu',
    title: '1619 萨尔浒·浑河',
    squadRailTitle: '先锋十一营',
    minimapHalfSpan: WORLD.half,
    cameraBounds: { maxX: 432, maxZ: 342 },
    cameraLimits: {
      minDist: 22,
      maxDist: 240,
      minPitch: 0.28,
      maxPitch: 1.38,
      highAltStartDist: 105,
      highAltMinPitch: 0.74,
      shadowHalfMin: 60,
      shadowHalfMax: 245,
      shadowDistMul: 1.15,
    },
    defaultCamera: {
      x: -44,
      z: 10,
      dist: 162,
      yaw: -0.78,
      pitch: 0.64,
    },
    focusBookmarks: {
      vanguard: { x: WORLD.vanguardCenter.x, z: WORLD.vanguardCenter.z, dist: 128 },
      fords: { x: WORLD.suziConfluenceFord.x, z: WORLD.suziConfluenceFord.z, dist: 136 },
      camp: { x: WORLD.campCenter.x, z: WORLD.campCenter.z, dist: 120 },
    },
    minimapLandmarks: [
      {
        id: 'ford_assembly',
        label: '渡口',
        title: `${SARHU_CORRIDOR_SEGMENTS[0].label} (${SARHU_CORRIDOR_SEGMENTS[0].rangeText})`,
        x: WORLD.suziConfluenceFord.x + 28,
        z: WORLD.suziConfluenceFord.z - 4,
        dist: 136,
      },
      {
        id: 'outpost_contact',
        label: '前哨',
        title: `${SARHU_CORRIDOR_SEGMENTS[1].label} (${SARHU_CORRIDOR_SEGMENTS[1].rangeText})`,
        x: WORLD.outpostCenter.x - 24,
        z: WORLD.outpostCenter.z,
        dist: 132,
      },
      {
        id: 'mid_valley',
        label: '溪谷',
        title: `${SARHU_CORRIDOR_SEGMENTS[2].label} (${SARHU_CORRIDOR_SEGMENTS[2].rangeText})`,
        x: WORLD.midValleyCenter.x,
        z: WORLD.midValleyCenter.z,
        dist: 158,
      },
      {
        id: 'highland_flanks',
        label: '高地',
        title: `${SARHU_CORRIDOR_SEGMENTS[3].label} (${SARHU_CORRIDOR_SEGMENTS[3].rangeText}) · 远望吉林崖`,
        x: WORLD.highlandCenter.x + 12,
        z: WORLD.highlandCenter.z - 14,
        dist: 170,
      },
      {
        id: 'camp_withdrawal',
        label: '大营',
        title: `${SARHU_CORRIDOR_SEGMENTS[4].label} (${SARHU_CORRIDOR_SEGMENTS[4].rangeText}) · 萨尔浒营与西渡轴`,
        x: WORLD.campCenter.x - 10,
        z: WORLD.campCenter.z - 40,
        dist: 165,
      },
    ],
    // ADR-042（docs/design/明末1619军阵排布与战法设计方案.md）：开局默认框选第1线刀盾与第2线左/中长枪核心
    defaultSelectedSquadIds: ['ming-shield-1', 'ming-shield-2', 'ming-spear-1', 'ming-spear-2'],
    allowWithdraw: true,
    showEnterBattleBtn: false,
    tutorialModeOnF1: 'reference',
    useFinaleCinematic: true,
  },
  training: {
    id: 'training',
    title: '辽东校场 · 新军演武',
    squadRailTitle: '演武五营',
    minimapHalfSpan: TRAINING_WORLD.minimapHalf,
    cameraBounds: { maxX: 92, maxZ: 70 },
    cameraLimits: {
      minDist: 4.2,
      maxDist: 185,
      minPitch: 0.24,
      maxPitch: 1.38,
      highAltStartDist: 999,
      highAltMinPitch: 0.24,
      shadowHalfMin: 40,
      shadowHalfMax: 95,
      shadowDistMul: 0.85,
    },
    defaultCamera: {
      x: TRAINING_WORLD.mingSpawnCenter.x + 12,
      z: TRAINING_WORLD.mingSpawnCenter.z,
      dist: 66,
      yaw: -1.28,
      pitch: 0.54,
    },
    focusBookmarks: {
      vanguard: {
        x: TRAINING_WORLD.mingSpawnCenter.x,
        z: TRAINING_WORLD.mingSpawnCenter.z,
        dist: 64,
      },
      fords: {
        x: TRAINING_WORLD.enemyCampCenter.x,
        z: TRAINING_WORLD.enemyCampCenter.z,
        dist: 64,
      },
      camp: {
        x: TRAINING_WORLD.mingBaseCenter.x,
        z: TRAINING_WORLD.mingBaseCenter.z,
        dist: 68,
      },
    },
    minimapLandmarks: [
      {
        id: 'train_base',
        label: '点将台',
        title: '定位西侧明军点将台',
        x: TRAINING_WORLD.mingBaseCenter.x,
        z: TRAINING_WORLD.mingBaseCenter.z,
        dist: 66,
      },
      {
        id: 'train_army',
        label: '我军',
        title: '定位演武五营方阵',
        x: TRAINING_WORLD.mingSpawnCenter.x,
        z: TRAINING_WORLD.mingSpawnCenter.z,
        dist: 64,
      },
      {
        id: 'train_camp',
        label: '敌寨',
        title: '定位东侧敌军木寨',
        x: TRAINING_WORLD.enemyCampCenter.x,
        z: TRAINING_WORLD.enemyCampCenter.z,
        dist: 66,
      },
    ],
    // ADR-042（docs/design/明末1619军阵排布与战法设计方案.md）：先盾后枪顺序默认点选
    defaultSelectedSquadIds: ['train-shield', 'train-spear'],
    allowWithdraw: false,
    showEnterBattleBtn: true,
    tutorialModeOnF1: 'steps',
    useFinaleCinematic: false,
  },
};

export function getScenarioConfig(scenario: ScenarioId): ScenarioConfig {
  return SCENARIO_REGISTRY[scenario];
}
