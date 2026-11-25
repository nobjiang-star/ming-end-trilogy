import { TRAINING_WORLD, WORLD, type ScenarioId } from '../shared/contracts';

export interface CameraBookmark {
  readonly x: number;
  readonly z: number;
  readonly dist: number;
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
  readonly defaultCamera: CameraDefaultPose;
  readonly focusBookmarks: {
    readonly vanguard: CameraBookmark;
    readonly fords: CameraBookmark;
    readonly camp: CameraBookmark;
  };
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
    squadRailTitle: '先锋九营',
    minimapHalfSpan: WORLD.half,
    cameraBounds: { maxX: 162, maxZ: 162 },
    defaultCamera: {
      x: 64,
      z: -12,
      dist: 64,
      yaw: -0.58,
      pitch: 0.56,
    },
    focusBookmarks: {
      vanguard: { x: 64, z: -12, dist: 68 },
      fords: { x: -10, z: 8, dist: 96 },
      camp: { x: WORLD.campCenter.x, z: WORLD.campCenter.z, dist: 86 },
    },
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
    squadRailTitle: '演武四营',
    minimapHalfSpan: TRAINING_WORLD.minimapHalf,
    cameraBounds: { maxX: 92, maxZ: 70 },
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
