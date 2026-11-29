import { TRAINING_WORLD, WORLD, type ScenarioId } from '../shared/contracts';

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
    squadRailTitle: '渡河先锋',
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
      x: -215,
      z: 25,
      dist: 86,
      yaw: -0.78,
      pitch: 0.64,
    },
    focusBookmarks: {
      vanguard: { x: -215, z: 25, dist: 86 },
      fords: { x: WORLD.suziConfluenceFord.x, z: WORLD.suziConfluenceFord.z, dist: 136 },
      camp: { ...WORLD.evacZone, dist: 110 },
    },
    minimapLandmarks: [
      { id: 'ford', label: '河口', title: '定位浑河浅滩', ...WORLD.suziConfluenceFord, dist: 125 },
      { id: 'valley', label: '溪谷', title: '定位东岸溪谷', ...WORLD.midValleyCenter, dist: 135 },
      { id: 'jilin', label: '吉林崖', title: '远望吉林崖', ...WORLD.jilinCliffCenter, dist: 165 },
      { id: 'withdrawal', label: '退路', title: '定位西撤浅滩', ...WORLD.evacZone, dist: 110 },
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
    title: '辽东校场 · 千总会操',
    squadRailTitle: '千总十阵',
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
      x: TRAINING_WORLD.mingSpawnCenter.x,
      z: 0,
      dist: 155,
      yaw: -Math.PI / 2,
      pitch: 0.82,
    },
    focusBookmarks: {
      vanguard: {
        x: TRAINING_WORLD.mingSpawnCenter.x,
        z: TRAINING_WORLD.mingSpawnCenter.z,
        dist: 155,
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
        title: '定位千总十阵方阵',
        x: TRAINING_WORLD.mingSpawnCenter.x,
        z: TRAINING_WORLD.mingSpawnCenter.z,
        dist: 155,
      },
      {
        id: 'train_camp',
        label: '界旗',
        title: '定位东侧露天会操界旗',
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
