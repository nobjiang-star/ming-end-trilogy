import { LEVEL1_CAPTURE_POINTS } from '../shared/level1Campaign';
import * as THREE from 'three';
import { inspectionButton, inspectionSlots, showSelectedModels } from './unitModelInspection';
import { FIELD_GUIDE } from '../shared/trainingRoster';
import { getScenarioConfig } from '../engine/scenarioRegistry';
import {
  CLIFF_ROCK_SLOPE,
  SARHU_CORRIDOR_SEGMENTS,
  TACTICAL_FLAG,
  TRAINING_WORLD,
  WORLD,
  distToPath,
  isInCampZone,
  isInRiverFord,
  sampleRiverSignedDist,
  sampleSnowMask,
  sampleTerrainHeight,
  sampleTerrainSlope,
  type FormationShape,
  type OrderState,
  type PerformanceTier,
  type ScenarioId,
  type SimulationState,
  type SquadCommand,
  type SquadSnapshot,
  type UnitType,
} from '../shared/contracts';
import { OUTCOME_COPY, UNIT_LORE_LABELS } from '../shared/dispatches';
import { UNIT_COUNTER_PROFILES, evaluateTacticalMatchup } from '../shared/unitCounters';
import {
  getFortificationsForScenario,
  type FortificationKind,
  type FortificationRuntimeState,
} from '../shared/fortifications';

export interface HudCallbacks {
  onSelectSquad: (squadId: string, additive: boolean, focusCamera?: boolean) => void;
  onSelectSameType: (unitType: UnitType) => void;
  onSelectAllVanguard: () => void;
  onCommand: (cmd: SquadCommand) => void;
  onSelectFort?: (fortId: string, focusCamera?: boolean) => void;
  onGarrisonFort?: (fortId: string) => void;
  onSetFormationShape: (shape: FormationShape) => void;
  onToggleFireAtWill: () => void;
  onToggleFireMode: () => void;
  onToggleAttackMoveMode: () => void;
  onToggleGroundFire: () => void;
  onStartOpposition: () => void;
  onTrainingPosture: (posture: 'march' | 'defend' | 'attack') => void;
  onToggleLockFormation: () => void;
  onToggleWorldBanners: () => void;
  onTogglePause: () => void;
  onCycleSimSpeed: () => void;
  onStartTraining: (freePractice?: boolean) => void;
  onStartCampaign: () => void;
  onResumeCurrentMode: () => void;
  onOpenModeSelect: () => void;
  onToggleTutorial: () => void;
  onSwitchScenario: (scenario: ScenarioId) => void;
  onAttackSquad: (enemySquadId: string) => void;
  onInspectEnemy: (enemySquadId: string | null, focusCamera?: boolean) => void;
  onRestart: (skipConfirm?: boolean) => void;
  onToggleMute: () => void;
  onFocusCamp: () => void;
  onFocusFords: () => void;
  onFocusVanguard: () => void;
  onSetTier: (tier: PerformanceTier) => void;
  onMinimapNavigate: (worldX: number, worldZ: number) => void;
  onMinimapRightClick: (worldX: number, worldZ: number, appendWaypoint: boolean) => void;
  onMinimapLandmark: (worldX: number, worldZ: number, dist: number) => void;
  onSkipFinale: () => void;
  onToggleTacticalMap?: () => void;
}

export interface HudPerfInfo {
  fps: number;
  tier: PerformanceTier;
  simSpeed?: number;
  inspectedEnemy?: SquadSnapshot | null;
  finaleActive?: boolean;
  hoveredSquadId?: string | null;
  hoveredFortId?: string | null;
  selectedFortId?: string | null;
  attackMoveMode?: boolean;
  groundFireMode?: boolean;
  lockFormationMode?: boolean;
  worldBannersHidden?: boolean;
}

const TF_MAP = TACTICAL_FLAG as Record<string, number>;
const TF_ON_RAMPART = TF_MAP.ON_RAMPART ?? 1 << 10;
const TF_FORT_COVER = TF_MAP.FORT_COVER ?? 1 << 11;
const TF_GATE_SYNERGY = TF_MAP.GATE_SYNERGY ?? 1 << 12;
const TF_FORD_VULNERABLE = TF_MAP.FORD_VULNERABLE ?? 1 << 13;
const TF_FOREST_COVER = TF_MAP.FOREST_COVER ?? 1 << 14;
const TF_LOS_OBSTRUCTED = TF_MAP.LOS_OBSTRUCTED ?? 1 << 15;
const TF_EXPOSED_ALERT = TF_MAP.EXPOSED_ALERT ?? 1 << 16;
const TF_SCREENED_COVER = TF_MAP.SCREENED_COVER ?? 1 << 17;

const FORT_KIND_LABEL: Record<FortificationKind, string> = {
  earth_palisade: '土垣',
  watchtower: '敌台',
  earthwork_redoubt: '护垒',
  gatehouse: '关门',
};

const ORDER_TEXT: Record<OrderState, string> = {
  STEADY: '阵脚稳固',
  SHAKEN: '军心微动',
  WAVERING: '阵形动摇',
  ROUTED: '溃散奔走',
};

const COMMAND_TEXT: Record<string, string> = {
  HOLD_FORMATION: '守阵',
  GARRISON: '登墙守垒',
  MOVE: '行军',
  ATTACK: '集火',
  CHARGE: '冲锋',
  STOP: '止步',
  WITHDRAW: '突围',
};

const SHAPE_LABEL: Record<FormationShape, string> = {
  line: '横阵',
  dense: '密阵',
  loose: '散阵',
  special: '圆/锋矢',
};

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

type HudSimulationState = Omit<SimulationState, 'soldiers'>;

function getStageLabel(state: HudSimulationState): string {
  if (state.scenario === 'training') {
    return '千总校场·会操';
  }
  return state.campaignAct === 3 ? '第三幕·烽火惊变' : state.campaignAct === 2 ? '第二幕·先锋抢关' : '第一幕·强渡浑河';
}

function unitEmblemSvg(unitType: UnitType): string {
  switch (unitType as string) {
    case 'ming_spearman':
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M14 2 L16.8 9 L14 11 L11.2 9 Z" fill="currentColor"/>
        <line x1="14" y1="8" x2="14" y2="26" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
        <path d="M10 15 Q14 13 18 15" fill="none" stroke="currentColor" stroke-width="1.5"/>
      </svg>`;
    case 'ming_shield_guard':
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <circle cx="13" cy="15" r="8" fill="none" stroke="currentColor" stroke-width="2.1"/>
        <circle cx="13" cy="15" r="2.2" fill="currentColor"/>
        <path d="M21 5 L23 19 L19.5 19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
      </svg>`;
    case 'ming_matchlock':
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M4 17 L18 11 L24 8.5" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
        <path d="M4 17 L6.5 22 L10 18.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
        <circle cx="24.5" cy="8" r="2.2" fill="currentColor" opacity="0.75"/>
      </svg>`;
    case 'ming_archer':
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M17 4 C9 9 9 19 17 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
        <line x1="17" y1="4.5" x2="17" y2="23.5" stroke="currentColor" stroke-width="1.2" opacity="0.75"/>
        <line x1="7" y1="14" x2="24" y2="14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        <path d="M20 11 L25 14 L20 17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
      </svg>`;
    case 'ming_cavalry':
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M6 21 L9 14 L15 11 L20 7 L23 10 L19 14 L21 21" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
        <line x1="6" y1="7" x2="23" y2="17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
      </svg>`;
    case 'ming_wagon_artillery':
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <rect x="4" y="9" width="7" height="10" rx="1" fill="none" stroke="currentColor" stroke-width="1.8"/>
        <path d="M9 12 L24 9 L24 13 L9 15 Z" fill="currentColor" opacity="0.88"/>
        <circle cx="11" cy="20" r="4.2" fill="none" stroke="currentColor" stroke-width="1.9"/>
        <circle cx="11" cy="20" r="1.2" fill="currentColor"/>
      </svg>`;
    case 'laterjin_archer':
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M17 4 C9 9 9 19 17 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
        <line x1="17" y1="4.5" x2="17" y2="23.5" stroke="currentColor" stroke-width="1.2" opacity="0.75"/>
        <line x1="7" y1="14" x2="24" y2="14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        <path d="M20 11 L25 14 L20 17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
      </svg>`;
    case 'laterjin_heavy_melee':
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M7 23 L19 9 L23 5 L20 11 L10 23 Z" fill="currentColor" opacity="0.88"/>
        <line x1="6" y1="22" x2="22" y2="6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        <rect x="11" y="13" width="6" height="8" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/>
      </svg>`;
    case 'laterjin_cavalry':
    default:
      return `<svg viewBox="0 0 28 28" aria-hidden="true">
        <path d="M15 4 C8 8 8 16 14 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>
        <path d="M6 23 L11 16 L18 15 L23 22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        <line x1="9" y1="12" x2="24" y2="10" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>
      </svg>`;
  }
}

function cmdIconSvg(cmd: string): string {
  switch (cmd) {
    case 'HOLD_FORMATION':
      return `<svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 4 H19 V12 C19 16.5 12 20 12 20 C12 20 5 16.5 5 12 Z" fill="none" stroke="currentColor" stroke-width="1.8"/>
        <line x1="12" y1="6" x2="12" y2="17" stroke="currentColor" stroke-width="1.6"/>
      </svg>`;
    case 'GARRISON':
      return `<svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 20 V11 H8 V14 H10 V11 H14 V14 H16 V11 H20 V20 Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
        <path d="M12 3 V10 M9 6 L12 3 L15 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
    case 'CHARGE':
      return `<svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 17 L16 7 L19 10 L10 19 Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
        <path d="M13 5 H19 V11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
      </svg>`;
    case 'ATTACK':
      return `<svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="1.7"/>
        <line x1="12" y1="3" x2="12" y2="21" stroke="currentColor" stroke-width="1.5"/>
        <line x1="3" y1="12" x2="21" y2="12" stroke="currentColor" stroke-width="1.5"/>
      </svg>`;
    case 'MOVE':
      return `<svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 12 H18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        <path d="M13 7 L19 12 L13 17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
    case 'STOP':
      return `<svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="6" y="6" width="12" height="12" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/>
      </svg>`;
    case 'WITHDRAW':
      return `<svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M19 6 V11 C19 14 16 15 12 15 H6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        <path d="M10 11 L5 15 L10 19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
    default:
      return '';
  }
}

function worldToMinimapPx(
  wx: number,
  wz: number,
  size: number,
  halfSpan = WORLD.half,
): { x: number; y: number } {
  const span = halfSpan * 2;
  const nx = (wx + halfSpan) / span;
  const ny = (wz + halfSpan) / span;
  return { x: nx * size, y: ny * size };
}

function minimapPxToWorld(
  mx: number,
  my: number,
  size: number,
  halfSpan = WORLD.half,
): { x: number; z: number } {
  const span = halfSpan * 2;
  const nx = Math.max(0, Math.min(1, mx / size));
  const ny = Math.max(0, Math.min(1, my / size));
  return {
    x: nx * span - halfSpan,
    z: ny * span - halfSpan,
  };
}

interface WorldBannerNode {
  el: HTMLButtonElement;
  role: 'ming' | 'ally' | 'jin';
  squadId: string;
  unitType: UnitType;
  countEl: HTMLElement;
  hpFillEl: HTMLElement;
  moraleFillEl: HTMLElement;
  stateEl: HTMLElement;
  badgesEl: HTMLElement;
  downX: number;
  downY: number;
  wasDragged: boolean;
  lastSummary: string;
  lastPx: number;
  lastPy: number;
  lastVisible: boolean;
}

interface FortBannerNode {
  el: HTMLButtonElement;
  fortId: string;
  hpFillEl: HTMLElement;
  gateEl: HTMLElement;
  garrisonEl: HTMLElement;
  downX: number;
  downY: number;
  wasDragged: boolean;
  lastSummary: string;
  lastPx: number;
  lastPy: number;
  lastVisible: boolean;
}

interface BannerLayoutSlot {
  node: { lastPx: number; lastPy: number; el: HTMLElement };
  px: number;
  py: number;
  halfW: number;
  height: number;
  priority: number;
}

export class HudController {
  private readonly root: HTMLElement;
  private readonly callbacks: HudCallbacks;

  private readonly elWorldBanners: HTMLElement;
  private readonly elTopbarTitle: HTMLElement;
  private readonly elTopbarBadge: HTMLElement;
  private readonly elStage: HTMLElement;
  private readonly elStartOpposition: HTMLButtonElement;
  private readonly elGuideMark: HTMLElement;
  private readonly elObjectivesBar: HTMLElement;
  private readonly elObjective: HTMLElement;
  private readonly elMingLabel: HTMLElement;
  private readonly elMingStat: HTMLElement;
  private readonly elHalfItem: HTMLElement;
  private readonly elHalfStat: HTMLElement;
  private readonly elJinLabel: HTMLElement;
  private readonly elJinStat: HTMLElement;
  private readonly elKillsStat: HTMLElement;
  private readonly elClock: HTMLElement;
  private readonly elFps: HTMLElement;
  private readonly elTierSmoothBtn: HTMLButtonElement;
  private readonly elTierStandardBtn: HTMLButtonElement;
  private readonly elTierUltraBtn: HTMLButtonElement;
  private readonly elTierGrand7000Btn: HTMLButtonElement;
  private readonly elFocusVanguardBtn: HTMLButtonElement;
  private readonly elFocusFordsBtn: HTMLButtonElement;
  private readonly elFocusCampBtn: HTMLButtonElement;
  private readonly elEnterBattleBtn: HTMLButtonElement;
  private readonly elSimSpeedBtn: HTMLButtonElement;
  private readonly elPauseBtn: HTMLButtonElement;
  private readonly elTutorialBtn: HTMLButtonElement;
  private readonly elSettingsToggleBtn: HTMLButtonElement;
  private readonly elSettingsPopover: HTMLElement;
  private readonly elBannersToggleBtn: HTMLButtonElement;
  private readonly elMuteBtn: HTMLButtonElement;
  private readonly elFinaleBanner: HTMLElement;
  private readonly elToast: HTMLElement;
  private readonly elConfirmOverlay: HTMLElement;
  private readonly elConfirmModal: HTMLElement;
  private readonly elSquadRail: HTMLElement;
  private readonly elRailTitle: HTMLElement;
  private readonly elSquadRailToggleBtn: HTMLButtonElement;
  private readonly elSelectionCard: HTMLElement;
  private readonly elSelectionDetails: HTMLElement;
  private readonly elSelectedModels: HTMLElement;
  private readonly elReportScroll: HTMLElement;
  private readonly elReportToast: HTMLElement;
  private readonly elReportList: HTMLElement;
  private readonly elReportCount: HTMLElement;
  private readonly elPlayerLocale: HTMLElement;
  private readonly elMinimapTitle: HTMLElement;
  private readonly elMinimapScale: HTMLElement;
  private readonly elMinimapLandmarks: HTMLElement;
  private readonly elLegendMingLabel: HTMLElement;
  private readonly elLegendAlly: HTMLElement;
  private readonly elLegendJinLabel: HTMLElement;
  private readonly elLegendPathLabel: HTMLElement;
  private readonly elMinimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D;
  private minimapBaseCanvas: HTMLCanvasElement;
  private currentScenario: ScenarioId = 'sarhu';
  private readonly elBriefingOverlay: HTMLElement;
  private readonly elTrainingRecBadge: HTMLElement;
  private readonly elResumeModeBtn: HTMLButtonElement;
  private readonly elStartTrainingBtn: HTMLButtonElement;
  private readonly elStartCampaignBtn: HTMLButtonElement;
  private readonly elOutcomeOverlay: HTMLElement;
  private readonly elOutcomeModal: HTMLElement;
  private readonly cmdButtons: Record<
    'HOLD_FORMATION' | 'GARRISON' | 'CHARGE' | 'ATTACK' | 'STOP' | 'WITHDRAW',
    HTMLButtonElement
  >;
  private readonly shapeButtons: Record<FormationShape, HTMLButtonElement>;
  private readonly elFireModeBtn: HTMLButtonElement;
  private readonly elFireToggleBtn: HTMLButtonElement;
  private readonly elAttackMoveBtn: HTMLButtonElement;
  private readonly elLockFormationBtn: HTMLButtonElement;
  private readonly elChargeBadge: HTMLElement;

  private readonly squadCardEls = new Map<string, HTMLButtonElement>();
  private readonly worldBannerEls = new Map<string, WorldBannerNode>();
  private readonly fortBannerEls = new Map<string, FortBannerNode>();
  private readonly attackFlashTimers = new Map<string, number>();
  private readonly fortFlashTimers = new Map<string, number>();
  private readonly activeBannerIdsScratch = new Set<string>();
  private readonly activeFortIdsScratch = new Set<string>();
  private readonly bannerLayoutScratch: BannerLayoutSlot[] = [];
  private renderedReportIds = new Set<string>();
  private reportToastTimer: number | null = null;
  private toastTimer: number | null = null;
  private confirmCallback: (() => void) | null = null;
  private lastOutcome: SimulationState['outcome'] = 'ONGOING';
  private lastSelectionSig = '';
  private lastObjectivesSig = '';
  private lastHudUpdateMs = -1000;
  private lastReportCount = -1;
  private lastOutcomeRendered = '';
  private lastPausedRendered: boolean | null = null;
  private lastTierRendered: PerformanceTier | null = null;
  private lastEnemyIdRendered = '';
  private lastFinaleRendered = false;
  private lastEvacuatedRendered = -1;
  private lastStalemateWarn: string | null = null;
  private draggingMinimap = false;

  private readonly rayGroundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -2.5);
  private readonly tmpNdc = new THREE.Vector2();
  private readonly tmpHit = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();
  private readonly tmpRay = new THREE.Raycaster();

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    this.root = root;
    this.callbacks = callbacks;

    this.root.innerHTML = `
      <div class="world-banners-layer" data-el="world-banners"></div>

      <header class="hud-topbar woodblock-panel">
        <span class="corner-ornament tl"></span>
        <span class="corner-ornament tr"></span>
        <span class="corner-ornament bl"></span>
        <span class="corner-ornament br"></span>

        <div class="topbar-brand">
          <h1 class="topbar-title" data-el="topbar-title">1619 萨尔浒·浑河</h1>
          <span class="seal-badge filled" data-el="topbar-badge">玩法改编</span>
        </div>

        <div class="topbar-stats">
          <span class="stat-stage" data-el="stage">爆发点一·先行军推进</span>
          <span class="stat-item"><span class="stat-dot ming"></span><span data-el="ming-label">先锋</span> <span class="stat-value" data-el="ming-stat">500/500</span></span>
          <span class="stat-item" data-el="half-item"><span class="stat-dot evac"></span>友军 <span class="stat-value" data-el="half-stat">120/120</span></span>
          <span class="stat-item"><span class="stat-dot jin"></span><span data-el="jin-label">八旗</span> <span class="stat-value" data-el="jin-stat">420</span></span>
          <span class="stat-item">歼敌 <span class="stat-value" data-el="kills-stat">0</span></span>
          <span class="stat-clock" data-el="clock">00:00</span>
          <span class="stat-fps" data-el="fps">-- FPS</span>
        </div>

        <div class="topbar-controls">
          <button type="button" class="hud-btn" data-action="focus-vanguard" title="定位东半岛先锋 [F]">先锋F</button>
          <button type="button" class="hud-btn" data-action="tactical-map" title="打开战役态势舆图">舆图</button>
          <button type="button" class="hud-btn" data-action="focus-fords" title="定位浑河—苏子河交汇渡口与西岸重炮 [Alt+G]">河口</button>
          <button type="button" class="hud-btn" data-action="focus-camp" title="定位西南萨尔浒山大营 [B]">大营B</button>
          <button type="button" class="hud-btn" data-action="select-all" title="全选先锋营队 [Ctrl+A]">全选</button>
          <button type="button" class="hud-btn" data-action="sim-speed" title="切换战斗流速 1x/2x/4x [ ] ]">1×</button>
          <button type="button" class="hud-btn" data-action="pause" title="暂停/继续 [Space]">暂停</button>
          <button type="button" class="hud-btn" data-action="tutorial" title="兵种克制图谱与实战演武引导 [F1]">图谱/引导</button>
          <button type="button" class="hud-btn battle-jump-btn hidden" data-action="enter-battle" title="结束演武直接进入第一关萨尔浒实战">进入实战</button>
          <div class="settings-wrap">
            <button type="button" class="hud-btn" data-action="toggle-settings" title="展开画质档位、旗牌、音效与重开设置">军务 ⚙</button>
            <div class="settings-popover woodblock-panel hidden" data-el="settings-popover">
              <span class="corner-ornament tl"></span>
              <span class="corner-ornament tr"></span>
              <span class="corner-ornament bl"></span>
              <span class="corner-ornament br"></span>
              <div class="settings-section-label">同屏兵力与画质档位</div>
              <div class="tier-group" title="按设备性能实时切换画质与兵力规模">
                <button type="button" class="tier-btn" data-tier="smooth">流畅</button>
                <button type="button" class="tier-btn active" data-tier="standard">标准</button>
                <button type="button" class="tier-btn" data-tier="ultra">精细</button>
                <button type="button" class="tier-btn" data-tier="grand7000">广域</button>
              </div>
              <div class="settings-section-label">战局与视听选项</div>
              <div class="settings-actions-grid">
                <button type="button" class="hud-btn" data-action="toggle-banners" title="显隐战场悬浮旗牌 [~]">旗牌:开</button>
                <button type="button" class="hud-btn" data-action="mute" title="开关战场音效">音:开</button>
                <button type="button" class="hud-btn" data-action="restart" title="重开本战局">重开</button>
                <button type="button" class="hud-btn settings-wide-btn" data-action="open-mode-select" title="返回模式选择，独立切换新手训练营或第一关战役">切换模式（训练营 / 战役）</button>
              </div>
            </div>
          </div>
        </div>
      </header>

      <div class="field-guide-mark hidden" data-el="guide-mark" aria-hidden="true"><span></span></div>
      <div class="hud-objectives-bar" data-el="objectives-bar"></div>
      <div class="hud-toast hidden" data-el="toast"></div>

      <div class="finale-caption-banner hidden" data-el="finale-banner">
        【爆发点四 · 河口南北合围】三总兵死战殉国，残部堕入深急浑河…（点击或按 Space 立即结案）
      </div>

      <aside class="hud-squad-rail" data-el="squad-rail" aria-label="编队列表">
        <div class="rail-header">
          <span data-el="rail-title">先锋十一营</span>
          <button type="button" class="rail-toggle-btn" data-action="toggle-rail">收起</button>
        </div>
      </aside>

      <section class="hud-selection-card woodblock-panel empty-hidden" data-el="selection-card" aria-label="选中单位状态">
        <div data-el="selected-models"></div>
        <div data-el="selection-details"></div>
      </section>

      <nav class="hud-command-dock" aria-label="战术指令与阵法栏">
        <div class="formation-strip">
          <button type="button" class="shape-btn" data-posture="march" title="收拢队列，加快行军">快速行军</button>
          <button type="button" class="shape-btn" data-posture="defend" title="全选时结全军防御阵：盾、枪、弓、铳、炮依次布列，骑兵分守两翼。部分选中时各阵自行收紧。">防御</button>
          <button type="button" class="shape-btn" data-posture="attack" title="展开攻击阵形">攻击</button>
          <button type="button" class="shape-btn hidden" data-action="start-opposition" title="布阵时间不限。准备好后，让东侧十个敌阵入场。">开始迎敌</button>
          <button type="button" class="shape-btn" data-action="ground-fire" title="选中弓手或炮车，左键点地射击一轮。Esc 取消">指定地面</button>
          <button type="button" class="shape-btn active" data-shape="line" title="一字横阵：明军标准作战正阵，利火绳鸟铳展开射界与长枪正面列阵 [Z 轮换]">横阵(Z)</button>
          <button type="button" class="shape-btn" data-shape="dense" title="密阵（厚阵）：收紧列距，长枪拒马+35%、圆牌叠盾抗箭并强化前排掩护；但移速降，无盾长枪与火铳易遭箭雨且火铳装填略慢">密阵</button>
          <button type="button" class="shape-btn" data-shape="loose" title="散阵（疏队）：疏散队形大幅减轻八旗箭雨(-32%)且移速+12%；但抗冲击与长枪拒马大减，忌正面迎撞骑兵或巴牙喇">散阵</button>
          <button type="button" class="shape-btn" data-shape="special" title="步兵结四面圆阵防八旗合围背刺（360°拒马，移速降）；骑兵结锋矢（锥形）阵凿穿冲锋（冲击伤+35%、震慑+40%）">圆/锋矢</button>
          <button type="button" class="shape-btn tactical-toggle" data-action="toggle-attack-move" title="推进接敌：行军中遇敌自动停步迎敌/齐射 [M]">推进(M)</button>
          <button type="button" class="shape-btn tactical-toggle" data-action="toggle-lock-formation" title="锁阵推进：保持多营当前相对阵型整体推进 [L 或 Ctrl+右键]">锁阵(L)</button>
          <button type="button" class="shape-btn fire-mode-btn hidden" data-action="toggle-fire-mode" title="切换火绳鸟铳火力模式：分层轮放（按纵深错峰持续压制）/ 齐射爆发（全营同步齐射破甲震慑）[V]">分层轮放(V)</button>
          <button type="button" class="shape-btn fire-btn hidden" data-action="toggle-fire" title="远程营自由射击 / 停火蓄弹（鸟铳近距破甲高，涉水与狂风均减效）[N]">自由射击(N)</button>
          <span class="charge-pill hidden" data-el="charge-badge">冲锋蓄满</span>
        </div>

        <div class="command-panel woodblock-panel">
          <span class="corner-ornament tl"></span>
          <span class="corner-ornament tr"></span>
          <span class="corner-ornament bl"></span>
          <span class="corner-ornament br"></span>

          <button type="button" class="cmd-btn" data-cmd="HOLD_FORMATION">
            <span class="cmd-hotkey">H</span>
            <span class="cmd-icon">${cmdIconSvg('HOLD_FORMATION')}</span>
            <span class="cmd-label">守阵拒骑</span>
            <span class="cmd-subkey">拒骑·叠盾·稳阵</span>
          </button>
          <button type="button" class="cmd-btn garrison-cmd" data-cmd="GARRISON" title="指令所选弓手/火铳登墙俯射，长枪/刀盾护门协同（自动择近友军营垒）[G]">
            <span class="cmd-hotkey">G</span>
            <span class="cmd-icon">${cmdIconSvg('GARRISON')}</span>
            <span class="cmd-label">登墙守垒</span>
            <span class="cmd-subkey">弓铳登墙·步营护门</span>
          </button>
          <button type="button" class="cmd-btn charge-cmd" data-cmd="CHARGE">
            <span class="cmd-hotkey">C</span>
            <span class="cmd-icon">${cmdIconSvg('CHARGE')}</span>
            <span class="cmd-label">全速冲锋</span>
            <span class="cmd-subkey">骑营凿穿·步营突击</span>
          </button>
          <button type="button" class="cmd-btn attack-cmd" data-cmd="ATTACK">
            <span class="cmd-hotkey">T</span>
            <span class="cmd-icon">${cmdIconSvg('ATTACK')}</span>
            <span class="cmd-label">集火索敌</span>
            <span class="cmd-subkey">右键敌阵亦直攻</span>
          </button>
          <button type="button" class="cmd-btn" data-cmd="STOP">
            <span class="cmd-hotkey">X</span>
            <span class="cmd-icon">${cmdIconSvg('STOP')}</span>
            <span class="cmd-label">就地止步</span>
            <span class="cmd-subkey">停步装填/待命</span>
          </button>
          <button type="button" class="cmd-btn withdraw-cmd" data-cmd="WITHDRAW">
            <span class="cmd-hotkey">R</span>
            <span class="cmd-icon">${cmdIconSvg('WITHDRAW')}</span>
            <span class="cmd-label">西渡撤避</span>
            <span class="cmd-subkey">回抚顺关【改编】</span>
          </button>
        </div>
        <div class="control-hint-bar">
          左键点兵/框选 · 右键营垒/G登墙守垒 · 右键空地行军/拉阵 · 右键敌阵进攻 · V轮放/齐射 · L锁阵 · M推进 · Z变阵 · Space暂停
        </div>
      </nav>

      <aside class="hud-report-scroll collapsed" data-el="report-scroll" aria-label="军情简报卷轴">
        <div class="scroll-roller"></div>
        <div class="scroll-body">
          <div class="scroll-header">
            <span class="scroll-title">军情卷轴 (<span data-el="report-count">0</span>)</span>
            <button type="button" class="scroll-toggle" data-action="toggle-scroll">展卷</button>
          </div>
          <div class="player-locale" data-el="player-locale">玩家所在：苏子河口—东半岛进军轴</div>
          <div class="report-toast hidden" data-el="report-toast"></div>
          <div class="objective-strip" data-el="objective">爆发点一：沿进军轴列阵推进，后金前哨尚未压上</div>
          <div class="report-list" data-el="report-list"></div>
        </div>
        <div class="scroll-roller"></div>
      </aside>

      <section class="hud-minimap-panel woodblock-panel" aria-label="浑河—苏子河交汇舆图">
        <span class="corner-ornament tl"></span>
        <span class="corner-ornament tr"></span>
        <span class="corner-ornament bl"></span>
        <span class="corner-ornament br"></span>
        <div class="minimap-head">
          <span class="minimap-title" data-el="minimap-title">萨尔浒—界藩舆图</span>
          <span data-el="minimap-scale">960m · 北↑</span>
        </div>
        <div class="minimap-canvas-wrap">
          <canvas class="minimap-canvas" width="220" height="220" data-el="minimap"></canvas>
          <span class="minimap-compass">北</span>
        </div>
        <div class="minimap-landmarks" data-el="minimap-landmarks" aria-label="关键地标快捷切镜"></div>
        <div class="minimap-legend">
          <span class="legend-item"><span class="legend-swatch ming"></span><span data-el="legend-ming-label">先锋</span></span>
          <span class="legend-item" data-el="legend-ally"><span class="legend-swatch ally"></span>友军</span>
          <span class="legend-item"><span class="legend-swatch jin"></span><span data-el="legend-jin-label">八旗</span></span>
          <span class="legend-item"><span class="legend-swatch path"></span><span data-el="legend-path-label">浅滩/退路</span></span>
        </div>
      </section>

      <div class="hud-briefing-overlay hidden" data-el="briefing-overlay">
        <div class="briefing-modal mode-select-modal woodblock-panel">
          <span class="corner-ornament tl"></span>
          <span class="corner-ornament tr"></span>
          <span class="corner-ornament bl"></span>
          <span class="corner-ornament br"></span>
          <div class="briefing-head">
            <div class="mode-head-tags">
              <span class="seal-badge filled">万历四十七年（1619）· 辽东</span>
              <span class="seal-badge">第一关 Demo · 请择模式出征</span>
            </div>
            <button type="button" class="hud-btn hidden" data-action="resume-current-mode">继续当前战局</button>
          </div>
          <h2 class="briefing-title">辽东风云 · 演武与萨尔浒抉择</h2>

          <div class="mode-cards-grid">
            <section class="mode-card training" data-mode-card="training">
              <div class="mode-card-badges">
                <span class="seal-badge ink">新手训练营</span>
                <span class="seal-badge filled" data-el="training-rec-badge">首次推荐</span>
              </div>
              <h3 class="mode-card-title">千总演武校场 · 十阵会操</h3>
              <div class="mode-card-meta">千总领十阵 · 每阵一位把总，编额百人【玩法改编】</div>
              <ul class="briefing-points mode-card-points">
                <li><strong>变阵演练</strong>：在空场练习行军、攻击与防御。布好弓阵和炮位后，自行下令迎敌。</li>
                <li><strong>明军车营·佛郎机炮车</strong>：64m 铁弹破甲溅射、V 键切 36m 虎蹲霰弹，驻阵庇护 11.5m 内步兵。</li>
                <li><strong>编制出处</strong>：《练兵实纪》载千总、把总等职，各部辖额有别。校场取十阵百人，方便点兵与换阵。</li>
              </ul>
              <button type="button" class="briefing-alt-btn mode-cta-btn" data-action="free-practice">进入校场 · 练习变阵</button>
              <button type="button" class="briefing-alt-btn mode-cta-btn" data-action="start-training">选修 · 六幕专项操练</button>
            </section>

            <section class="mode-card campaign" data-mode-card="sarhu">
              <div class="mode-card-badges">
                <span class="seal-badge filled">第一关战役</span>
                <span class="seal-badge">【玩法改编】可破围 / 可西渡</span>
              </div>
              <h3 class="mode-card-title">第一关 · 先锋渡浑河</h3>
              <div class="mode-card-meta">河西先遣二百人待令。夺渡口接后队，抢东坡候烽报。</div>
              <ul class="briefing-points mode-card-points">
                <li><strong>明军五兵种协同</strong>：圆牌刀盾遮矢、长枪 2.35× 拒马、火绳鸟铳分层轮放/齐射、<strong>步营弓手</strong>高抛越阵曲射、游骑护翼。</li>
                <li><strong>抢占两关</strong>：率先锋进入渡口堡和东坡要隘的占领圈。换旗后留兵守关，留意后金援军反扑。</li>
                <li><strong>双线破局抉择</strong>：坚守破围立功，或按 <strong>R 键西渡抚顺关</strong>保存残部。</li>
              </ul>
              <button type="button" class="briefing-start-btn mode-cta-btn" data-action="start-campaign">进入第一关战役</button>
            </section>
          </div>

          <div class="briefing-note">
            注：辽东山野初春覆雪与半封冻浅滩属【审美复原变体 · 玩法改编】；东岸战术破围与西渡撤避均不改变 1619 年西路杜松军历史总败局。
          </div>
        </div>
      </div>

      <div class="hud-confirm-overlay hidden" data-el="confirm-overlay">
        <div class="confirm-modal woodblock-panel" data-el="confirm-modal"></div>
      </div>

      <div class="hud-outcome-overlay hidden" data-el="outcome-overlay">
        <div class="outcome-modal woodblock-panel" data-el="outcome-modal"></div>
      </div>
    `;

    this.elWorldBanners = this.q('[data-el="world-banners"]');
    this.elTopbarTitle = this.q('[data-el="topbar-title"]');
    this.elTopbarBadge = this.q('[data-el="topbar-badge"]');
    this.elStage = this.q('[data-el="stage"]');
    this.elStartOpposition = this.q<HTMLButtonElement>('[data-action="start-opposition"]');
    this.elStartOpposition.addEventListener('click', () => this.callbacks.onStartOpposition());
    this.elGuideMark = this.q('[data-el="guide-mark"]');
    this.elObjectivesBar = this.q('[data-el="objectives-bar"]');
    this.elObjectivesBar.addEventListener('click', event => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-point]');
      const point = LEVEL1_CAPTURE_POINTS.find(cp => cp.id === button?.dataset.point);
      if (point) this.callbacks.onMinimapLandmark(point.x, point.z, 72);
    });
    this.elObjective = this.q('[data-el="objective"]');
    this.elMingLabel = this.q('[data-el="ming-label"]');
    this.elMingStat = this.q('[data-el="ming-stat"]');
    this.elHalfItem = this.q('[data-el="half-item"]');
    this.elHalfStat = this.q('[data-el="half-stat"]');
    this.elJinLabel = this.q('[data-el="jin-label"]');
    this.elJinStat = this.q('[data-el="jin-stat"]');
    this.elKillsStat = this.q('[data-el="kills-stat"]');
    this.elClock = this.q('[data-el="clock"]');
    this.elFps = this.q('[data-el="fps"]');
    this.elTierSmoothBtn = this.q<HTMLButtonElement>('[data-tier="smooth"]');
    this.elTierStandardBtn = this.q<HTMLButtonElement>('[data-tier="standard"]');
    this.elTierUltraBtn = this.q<HTMLButtonElement>('[data-tier="ultra"]');
    this.elTierGrand7000Btn = this.q<HTMLButtonElement>('[data-tier="grand7000"]');
    this.elFocusVanguardBtn = this.q<HTMLButtonElement>('[data-action="focus-vanguard"]');
    this.elFocusFordsBtn = this.q<HTMLButtonElement>('[data-action="focus-fords"]');
    this.elFocusCampBtn = this.q<HTMLButtonElement>('[data-action="focus-camp"]');
    this.elEnterBattleBtn = this.q<HTMLButtonElement>('[data-action="enter-battle"]');
    this.elSimSpeedBtn = this.q<HTMLButtonElement>('[data-action="sim-speed"]');
    this.elPauseBtn = this.q<HTMLButtonElement>('[data-action="pause"]');
    this.elTutorialBtn = this.q<HTMLButtonElement>('[data-action="tutorial"]');
    this.elSettingsToggleBtn = this.q<HTMLButtonElement>('[data-action="toggle-settings"]');
    this.elSettingsPopover = this.q('[data-el="settings-popover"]');
    this.elBannersToggleBtn = this.q<HTMLButtonElement>('[data-action="toggle-banners"]');
    this.elMuteBtn = this.q<HTMLButtonElement>('[data-action="mute"]');
    this.elFinaleBanner = this.q('[data-el="finale-banner"]');
    this.elToast = this.q('[data-el="toast"]');
    this.elConfirmOverlay = this.q('[data-el="confirm-overlay"]');
    this.elConfirmModal = this.q('[data-el="confirm-modal"]');
    this.elSquadRail = this.q('[data-el="squad-rail"]');
    this.elRailTitle = this.q('[data-el="rail-title"]');
    this.elSquadRailToggleBtn = this.q<HTMLButtonElement>('[data-action="toggle-rail"]');
    this.elSelectionCard = this.q('[data-el="selection-card"]');
    this.elSelectionDetails = this.q('[data-el="selection-details"]');
    this.elSelectedModels = this.q('[data-el="selected-models"]');
    if (inspectionSlots.length) {
      const group = document.createElement('div');
      group.className = 'model-library';
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', '兵模近检视');
      for (const unit of inspectionSlots) {
        group.append(inspectionButton(unit));
        this.elSelectedModels.append(inspectionButton(unit));
      }
      this.elSettingsPopover.append(group);
    }
    this.elReportScroll = this.q('[data-el="report-scroll"]');
    this.elReportToast = this.q('[data-el="report-toast"]');
    this.elReportList = this.q('[data-el="report-list"]');
    this.elReportCount = this.q('[data-el="report-count"]');
    this.elPlayerLocale = this.q('[data-el="player-locale"]');
    this.elMinimapTitle = this.q('[data-el="minimap-title"]');
    this.elMinimapScale = this.q('[data-el="minimap-scale"]');
    this.elMinimapLandmarks = this.q('[data-el="minimap-landmarks"]');
    this.elLegendMingLabel = this.q('[data-el="legend-ming-label"]');
    this.elLegendAlly = this.q('[data-el="legend-ally"]');
    this.elLegendJinLabel = this.q('[data-el="legend-jin-label"]');
    this.elLegendPathLabel = this.q('[data-el="legend-path-label"]');
    this.elMinimapCanvas = this.q<HTMLCanvasElement>('[data-el="minimap"]');
    const ctx = this.elMinimapCanvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable for minimap.');
    this.minimapCtx = ctx;
    this.minimapBaseCanvas = this.bakeMinimapTerrainBase(220, 'sarhu');

    this.elBriefingOverlay = this.q('[data-el="briefing-overlay"]');
    this.elTrainingRecBadge = this.q('[data-el="training-rec-badge"]');
    this.elResumeModeBtn = this.q<HTMLButtonElement>('[data-action="resume-current-mode"]');
    this.elStartTrainingBtn = this.q<HTMLButtonElement>('[data-action="start-training"]');
    this.elStartCampaignBtn = this.q<HTMLButtonElement>('[data-action="start-campaign"]');
    this.elOutcomeOverlay = this.q('[data-el="outcome-overlay"]');
    this.elOutcomeModal = this.q('[data-el="outcome-modal"]');

    this.cmdButtons = {
      HOLD_FORMATION: this.q<HTMLButtonElement>('[data-cmd="HOLD_FORMATION"]'),
      GARRISON: this.q<HTMLButtonElement>('[data-cmd="GARRISON"]'),
      CHARGE: this.q<HTMLButtonElement>('[data-cmd="CHARGE"]'),
      ATTACK: this.q<HTMLButtonElement>('[data-cmd="ATTACK"]'),
      STOP: this.q<HTMLButtonElement>('[data-cmd="STOP"]'),
      WITHDRAW: this.q<HTMLButtonElement>('[data-cmd="WITHDRAW"]'),
    };

    this.shapeButtons = {
      line: this.q<HTMLButtonElement>('[data-shape="line"]'),
      dense: this.q<HTMLButtonElement>('[data-shape="dense"]'),
      loose: this.q<HTMLButtonElement>('[data-shape="loose"]'),
      special: this.q<HTMLButtonElement>('[data-shape="special"]'),
    };

    this.elFireModeBtn = this.q<HTMLButtonElement>('[data-action="toggle-fire-mode"]');
    this.elFireToggleBtn = this.q<HTMLButtonElement>('[data-action="toggle-fire"]');
    this.elAttackMoveBtn = this.q<HTMLButtonElement>('[data-action="toggle-attack-move"]');
    this.elLockFormationBtn = this.q<HTMLButtonElement>('[data-action="toggle-lock-formation"]');
    this.elChargeBadge = this.q('[data-el="charge-badge"]');

    this.bindEvents();
  }

  private q<T extends Element = HTMLElement>(selector: string): T {
    const node = this.root.querySelector(selector);
    if (!node) throw new Error(`Missing HUD node: ${selector}`);
    return node as T;
  }

  /** 一次性预烘焙舆图底图（支持萨尔浒 360m 与独立训练场 192m） */
  private bakeMinimapTerrainBase(
    size: number,
    scenario: ScenarioId = 'sarhu',
  ): HTMLCanvasElement {
    const base = document.createElement('canvas');
    base.width = size;
    base.height = size;
    const ctx = base.getContext('2d');
    if (!ctx) return base;

    const halfSpan = scenario === 'training' ? TRAINING_WORLD.minimapHalf : WORLD.half;
    const span = halfSpan * 2;
    const img = ctx.createImageData(size, size);
    const data = img.data;
    const stepWorld = span / size;

    for (let py = 0; py < size; py++) {
      const wz = (py + 0.5) * stepWorld - halfSpan;
      for (let px = 0; px < size; px++) {
        const wx = (px + 0.5) * stepWorld - halfSpan;
        const idx = (py * size + px) * 4;
        const signedRiver = sampleRiverSignedDist(wx, wz);

        let r = 216;
        let g = 201;
        let b = 172;

        if (scenario === 'sarhu' && signedRiver < 0) {
          if (isInRiverFord(wx, wz)) {
            r = 168;
            g = 152;
            b = 122;
          } else {
            const edgeIce = signedRiver > -2.5 ? 0.25 : 0;
            r = 80 + edgeIce * 110;
            g = 114 + edgeIce * 96;
            b = 136 + edgeIce * 80;
          }
        } else {
          const h = sampleTerrainHeight(wx, wz);
          const slope = sampleTerrainSlope(wx, wz);
          const dProbe = scenario === 'training' ? 2.4 : 4.5;
          const hx = sampleTerrainHeight(wx + dProbe, wz) - sampleTerrainHeight(wx - dProbe, wz);
          const hz = sampleTerrainHeight(wx, wz + dProbe) - sampleTerrainHeight(wx, wz - dProbe);
          const shade = Math.max(-24, Math.min(24, (-hx - hz) * (scenario === 'training' ? 2.1 : 1.35)));
          const snow = sampleSnowMask(wx, wz);
          const elevTone = Math.max(-12, Math.min(18, h * (scenario === 'training' ? 0.45 : 0.25)));

          if (scenario === 'sarhu' && slope >= CLIFF_ROCK_SLOPE) {
            r = 76 + shade * 0.7;
            g = 82 + shade * 0.7;
            b = 90 + shade * 0.7;
          } else {
            r = 214 - snow * 18 + shade + elevTone;
            g = 199 - snow * 6 + shade + elevTone;
            b = 168 + snow * 44 + shade + elevTone * 0.7;

            const roadPad = scenario === 'training' ? 5.5 : 10.5;
            const onRoad =
              scenario === 'training'
                ? distToPath(wx, wz, TRAINING_WORLD.drillRoad) < roadPad
                : distToPath(wx, wz, WORLD.fushunNorthRoad) < roadPad ||
                  distToPath(wx, wz, WORLD.fushunSouthRoad) < roadPad;
            if (onRoad) {
              r *= 0.9;
              g *= 0.87;
              b *= 0.82;
            }

            if (scenario === 'training' && isInCampZone(wx, wz)) {
              r *= 0.92;
              g *= 0.88;
              b *= 0.82;
            }

            const bankGlow = scenario === 'sarhu' && signedRiver < 3.2 ? 0.85 : 1.0;
            r *= bankGlow;
            g *= bankGlow;
            b *= bankGlow;
          }
        }

        data[idx] = Math.max(0, Math.min(255, r));
        data[idx + 1] = Math.max(0, Math.min(255, g));
        data[idx + 2] = Math.max(0, Math.min(255, b));
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    if (scenario === 'training') {
      ctx.save();
      // 演武驰道虚线
      ctx.strokeStyle = 'rgba(140, 107, 63, 0.72)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      TRAINING_WORLD.drillRoad.forEach((wp, i) => {
        const p = worldToMinimapPx(wp.x, wp.z, size, halfSpan);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);

      // 西侧点将台
      const baseP = worldToMinimapPx(
        TRAINING_WORLD.mingBaseCenter.x,
        TRAINING_WORLD.mingBaseCenter.z,
        size,
        halfSpan,
      );
      ctx.fillStyle = 'rgba(157, 43, 34, 0.85)';
      ctx.fillRect(baseP.x - 5, baseP.y - 6, 10, 12);

      // 东侧会操界旗木栅与占领圈
      const campP = worldToMinimapPx(
        TRAINING_WORLD.enemyCampCenter.x,
        TRAINING_WORLD.enemyCampCenter.z,
        size,
        halfSpan,
      );
      const capR = (TRAINING_WORLD.captureRadius / span) * size;
      ctx.fillStyle = 'rgba(40, 70, 102, 0.14)';
      ctx.beginPath();
      ctx.arc(campP.x, campP.y, capR, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#5a3f28';
      ctx.lineWidth = 2.2;
      // 南北靶架小标
      ctx.fillStyle = 'rgba(130, 96, 52, 0.75)';
      for (const sz of [-32, 32]) {
        const tp = worldToMinimapPx(0, sz, size, halfSpan);
        ctx.fillRect(tp.x - 10, tp.y - 1.5, 20, 3);
      }

      ctx.font = 'bold 10px "PingFang SC", "Noto Serif SC", serif';
      ctx.fillStyle = 'rgba(44, 34, 24, 0.92)';
      ctx.fillText('点将台', Math.max(4, baseP.x - 15), baseP.y - 11);
      ctx.fillText('演武驰道', size * 0.42, size * 0.46);
      ctx.fillText('会操旗', Math.min(size - 44, campP.x - 20), campP.y - capR - 6);
      ctx.restore();
      return base;
    }

    // 1. 西向退避虚线与抚顺关撤离域【玩法改编】
    ctx.save();
    ctx.strokeStyle = 'rgba(184, 134, 46, 0.92)';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    WORLD.withdrawalWaypoints.forEach((wp, i) => {
      const p = worldToMinimapPx(wp.x, wp.z, size);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    const evacP = worldToMinimapPx(WORLD.evacZone.x, WORLD.evacZone.z, size);
    ctx.lineTo(evacP.x, evacP.y);
    ctx.stroke();
    ctx.setLineDash([]);

    const evacR = (WORLD.evacZone.radius / WORLD.size) * size;
    ctx.fillStyle = 'rgba(200, 146, 50, 0.2)';
    ctx.beginPath();
    ctx.arc(evacP.x, evacP.y, evacR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(155, 110, 32, 0.85)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 2. 西南萨尔浒山大营木栅轮廓 (-34, 102)
    const campP = worldToMinimapPx(WORLD.campCenter.x, WORLD.campCenter.z, size);
    const campR = (WORLD.campRadius / WORLD.size) * size;
    ctx.fillStyle = 'rgba(157, 43, 34, 0.08)';
    ctx.beginPath();
    ctx.arc(campP.x, campP.y, campR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#5a3f28';
    ctx.lineWidth = 2;
    for (const arc of WORLD.palisadeArcs) {
      const rPx = (arc.radius / WORLD.size) * size;
      ctx.beginPath();
      ctx.arc(campP.x, campP.y, rPx, arc.startAngle, arc.endAngle);
      ctx.stroke();
    }

    // 3. 河西岸泥滩滞留重车/重炮标识 (-50, 14)
    const wagonP = worldToMinimapPx(
      WORLD.strandedWagonsCenter.x,
      WORLD.strandedWagonsCenter.z,
      size,
    );
    ctx.fillStyle = 'rgba(98, 66, 36, 0.9)';
    for (let r = -1; r <= 1; r++) {
      for (let c = -1; c <= 1; c++) {
        ctx.fillRect(wagonP.x + c * 4 - 1.2, wagonP.y + r * 3.2 - 1, 2.4, 2);
      }
    }

    // 4. 正西抚顺关关门小标 (-154, 18)
    const gateP = worldToMinimapPx(WORLD.fushunGateCenter.x, WORLD.fushunGateCenter.z, size);
    ctx.fillStyle = '#5c3c28';
    ctx.fillRect(gateP.x - 3, gateP.y - 4, 6, 8);

    // 5. 正东两河夹角半岛 · 吉林崖远方地标轮廓
    const jilinP = worldToMinimapPx(
      WORLD.jilinCliffCenter.x,
      WORLD.jilinCliffCenter.z,
      size,
    );
    const jilinR = Math.max(10, (WORLD.jilinCliffRadius / WORLD.size) * size);
    ctx.strokeStyle = 'rgba(42, 62, 88, 0.82)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(jilinP.x, jilinP.y, jilinR, 0, Math.PI * 2);
    ctx.stroke();

    // 5b. 阶段 1 五段走廊纵深白盒地标编号点（1–5）
    for (const seg of SARHU_CORRIDOR_SEGMENTS) {
      const sp = worldToMinimapPx(seg.center.x, seg.center.z, size);
      ctx.fillStyle = 'rgba(250, 244, 232, 0.92)';
      ctx.strokeStyle = '#7c2e22';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = 'bold 7.5px monospace';
      ctx.fillStyle = '#5c2017';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${seg.index}`, sp.x, sp.y + 0.3);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // 6. 单一清晰中文地标标注
    ctx.font = 'bold 9px "PingFang SC", "Noto Serif SC", serif';
    ctx.fillStyle = 'rgba(38, 28, 18, 0.92)';
    ctx.fillText('抚顺关', Math.max(3, gateP.x - 2), gateP.y - 8);
    ctx.fillText('重炮', Math.max(4, wagonP.x - 10), wagonP.y - 7);
    ctx.fillText('萨尔浒营', Math.max(4, campP.x - 18), Math.min(size - 5, campP.y + campR + 10));
    ctx.fillText('吉林崖', Math.min(size - 32, jilinP.x - 14), Math.max(11, jilinP.y - jilinR - 3));
    const conP = worldToMinimapPx(WORLD.suziConfluenceFord.x, WORLD.suziConfluenceFord.z, size);
    ctx.fillStyle = 'rgba(66, 50, 32, 0.92)';
    ctx.fillText('交汇渡', Math.max(3, conP.x - 12), conP.y + 12);
    ctx.restore();

    return base;
  }

  private bindEvents(): void {
    this.elTierSmoothBtn.addEventListener('click', () => this.callbacks.onSetTier('smooth'));
    this.elTierStandardBtn.addEventListener('click', () => this.callbacks.onSetTier('standard'));
    this.elTierUltraBtn.addEventListener('click', () => this.callbacks.onSetTier('ultra'));
    this.elTierGrand7000Btn.addEventListener('click', () => this.callbacks.onSetTier('grand7000'));

    this.q('[data-action="focus-vanguard"]').addEventListener('click', () => {
      this.callbacks.onFocusVanguard();
    });
    this.q('[data-action="tactical-map"]').addEventListener('click', () => this.callbacks.onToggleTacticalMap?.());
    this.q('[data-action="focus-fords"]').addEventListener('click', () => {
      this.callbacks.onFocusFords();
    });
    this.q('[data-action="focus-camp"]').addEventListener('click', () => {
      this.callbacks.onFocusCamp();
    });
    this.q('[data-action="select-all"]').addEventListener('click', () => {
      this.callbacks.onSelectAllVanguard();
    });
    this.elSimSpeedBtn.addEventListener('click', () => this.callbacks.onCycleSimSpeed());
    this.elPauseBtn.addEventListener('click', () => this.callbacks.onTogglePause());
    this.q('[data-action="restart"]').addEventListener('click', () => {
      this.closeSettingsPopover();
      this.callbacks.onRestart(false);
    });
    this.elTutorialBtn.addEventListener('click', () => this.callbacks.onToggleTutorial());
    this.elSettingsToggleBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const willOpen = this.elSettingsPopover.classList.contains('hidden');
      this.elSettingsPopover.classList.toggle('hidden', !willOpen);
      this.elSettingsToggleBtn.classList.toggle('active', willOpen);
    });
    this.elBannersToggleBtn.addEventListener('click', () => {
      this.callbacks.onToggleWorldBanners();
    });
    document.addEventListener('pointerdown', (ev) => {
      const t = ev.target as HTMLElement | null;
      if (!t?.closest('.settings-wrap')) {
        this.closeSettingsPopover();
      }
    });
    this.elEnterBattleBtn.addEventListener('click', () => {
      this.callbacks.onSwitchScenario('sarhu');
    });
    this.elMuteBtn.addEventListener('click', () => this.callbacks.onToggleMute());
    this.elFinaleBanner.addEventListener('click', () => this.callbacks.onSkipFinale());

    (Object.keys(this.cmdButtons) as (keyof typeof this.cmdButtons)[]).forEach((cmd) => {
      this.cmdButtons[cmd].addEventListener('click', () =>
        this.callbacks.onCommand(cmd as SquadCommand),
      );
    });

    (Object.keys(this.shapeButtons) as FormationShape[]).forEach((shape) => {
      this.shapeButtons[shape].addEventListener('click', () => {
        this.callbacks.onSetFormationShape(shape);
      });
    });

    for (const posture of ['march', 'defend', 'attack'] as const) {
      this.q(`[data-posture="${posture}"]`).addEventListener('click', () => this.callbacks.onTrainingPosture(posture));
    }
    this.q('[data-action="ground-fire"]').addEventListener('click', () => this.callbacks.onToggleGroundFire());
    this.elFireModeBtn.addEventListener('click', () => {
      this.callbacks.onToggleFireMode();
    });
    this.elFireToggleBtn.addEventListener('click', () => {
      this.callbacks.onToggleFireAtWill();
    });
    this.elAttackMoveBtn.addEventListener('click', () => {
      this.callbacks.onToggleAttackMoveMode();
    });
    this.elLockFormationBtn.addEventListener('click', () => {
      this.callbacks.onToggleLockFormation();
    });

    const toggleScrollBtn = this.q<HTMLButtonElement>('[data-action="toggle-scroll"]');
    toggleScrollBtn.addEventListener('click', () => {
      const collapsed = this.elReportScroll.classList.toggle('collapsed');
      toggleScrollBtn.textContent = collapsed ? '展卷' : '收卷';
      if (!collapsed) {
        this.elReportToast.classList.add('hidden');
      }
    });

    this.elReportToast.addEventListener('click', () => {
      this.elReportScroll.classList.remove('collapsed');
      toggleScrollBtn.textContent = '收卷';
      this.elReportToast.classList.add('hidden');
    });

    this.elSquadRailToggleBtn.addEventListener('click', () => {
      const collapsed = this.elSquadRail.classList.toggle('collapsed');
      this.elSquadRailToggleBtn.textContent = collapsed ? '展开' : '收起';
    });

    this.q('[data-action="open-mode-select"]').addEventListener('click', () => {
      this.closeSettingsPopover();
      this.callbacks.onOpenModeSelect();
    });
    this.elStartTrainingBtn.addEventListener('click', () => {
      this.callbacks.onStartTraining();
    });
    this.q('[data-action="free-practice"]').addEventListener('click', () => {
      this.callbacks.onStartTraining(true);
    });
    this.elStartCampaignBtn.addEventListener('click', () => {
      this.callbacks.onStartCampaign();
    });
    this.elResumeModeBtn.addEventListener('click', () => {
      this.callbacks.onResumeCurrentMode();
    });

    const navFromPointer = (ev: PointerEvent) => {
      const rect = this.elMinimapCanvas.getBoundingClientRect();
      const mx = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * this.elMinimapCanvas.width;
      const my = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * this.elMinimapCanvas.height;
      const mapHalf =
        this.currentScenario === 'training' ? TRAINING_WORLD.minimapHalf : WORLD.half;
      const w = minimapPxToWorld(mx, my, this.elMinimapCanvas.width, mapHalf);
      this.callbacks.onMinimapNavigate(w.x, w.z);
    };
    this.elMinimapCanvas.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      this.draggingMinimap = true;
      this.elMinimapCanvas.setPointerCapture(ev.pointerId);
      navFromPointer(ev);
    });
    this.elMinimapCanvas.addEventListener('pointermove', (ev) => {
      if (this.draggingMinimap) navFromPointer(ev);
    });
    this.elMinimapCanvas.addEventListener('pointerup', (ev) => {
      if (this.draggingMinimap) {
        this.draggingMinimap = false;
        this.elMinimapCanvas.releasePointerCapture(ev.pointerId);
      }
    });
    this.elMinimapCanvas.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      const rect = this.elMinimapCanvas.getBoundingClientRect();
      const mx = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * this.elMinimapCanvas.width;
      const my = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * this.elMinimapCanvas.height;
      const mapHalf =
        this.currentScenario === 'training' ? TRAINING_WORLD.minimapHalf : WORLD.half;
      const w = minimapPxToWorld(mx, my, this.elMinimapCanvas.width, mapHalf);
      this.callbacks.onMinimapRightClick(w.x, w.z, ev.shiftKey);
    });
  }

  public closeSettingsPopover(): void {
    this.elSettingsPopover.classList.add('hidden');
    this.elSettingsToggleBtn.classList.remove('active');
  }

  public showToast(text: string, tone: 'info' | 'warn' | 'good' = 'info'): void {
    this.elToast.textContent = text;
    this.elToast.className = `hud-toast ${tone}`;
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.elToast.classList.add('hidden');
      this.toastTimer = null;
    }, 2400);
  }

  public isConfirmOpen(): boolean {
    return !this.elConfirmOverlay.classList.contains('hidden');
  }

  public closeConfirmModal(): void {
    this.confirmCallback = null;
    this.elConfirmOverlay.classList.add('hidden');
    this.elConfirmModal.innerHTML = '';
  }

  public showConfirmModal(
    title: string,
    desc: string,
    confirmLabel: string,
    onConfirm: () => void,
  ): void {
    this.confirmCallback = onConfirm;
    this.elConfirmModal.innerHTML = `
      <span class="corner-ornament tl"></span>
      <span class="corner-ornament tr"></span>
      <span class="corner-ornament bl"></span>
      <span class="corner-ornament br"></span>
      <h3 class="confirm-title">${title}</h3>
      <p class="confirm-desc">${desc}</p>
      <div class="confirm-actions">
        <button type="button" class="hud-btn" data-confirm-action="cancel">取消</button>
        <button type="button" class="hud-btn active" data-confirm-action="ok">${confirmLabel}</button>
      </div>
    `;
    this.elConfirmOverlay.classList.remove('hidden');
    this.elConfirmModal
      .querySelector('[data-confirm-action="cancel"]')
      ?.addEventListener('click', () => this.closeConfirmModal());
    this.elConfirmModal
      .querySelector('[data-confirm-action="ok"]')
      ?.addEventListener('click', () => {
        const cb = this.confirmCallback;
        this.closeConfirmModal();
        cb?.();
      });
  }

  public setMutedState(muted: boolean): void {
    this.elMuteBtn.textContent = muted ? '音:关' : '音:开';
    this.elMuteBtn.classList.toggle('active', muted);
  }

  public flashAttackTarget(squadId: string): void {
    const node = this.worldBannerEls.get(squadId);
    if (!node) return;
    const prevTimer = this.attackFlashTimers.get(squadId);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
    }
    node.el.classList.remove('attack-ordered');
    // 强制重排以重启红框闪烁动画
    void node.el.offsetWidth;
    node.el.classList.add('attack-ordered');
    const timerId = window.setTimeout(() => {
      node.el.classList.remove('attack-ordered');
      this.attackFlashTimers.delete(squadId);
    }, 650);
    this.attackFlashTimers.set(squadId, timerId);
  }

  public flashFortTarget(fortId: string): void {
    const node = this.fortBannerEls.get(fortId);
    if (!node) return;
    const prevTimer = this.fortFlashTimers.get(fortId);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
    }
    node.el.classList.remove('fort-garrison-ordered');
    void node.el.offsetWidth;
    node.el.classList.add('fort-garrison-ordered');
    const timerId = window.setTimeout(() => {
      node.el.classList.remove('fort-garrison-ordered');
      this.fortFlashTimers.delete(fortId);
    }, 850);
    this.fortFlashTimers.set(fortId, timerId);
  }

  public showBriefing(visible: boolean): void {
    this.showModeSelect(visible, false);
  }

  public showModeSelect(visible: boolean, canResumeCurrent = false): void {
    this.elBriefingOverlay.classList.toggle('hidden', !visible);
    this.elResumeModeBtn.classList.toggle('hidden', !canResumeCurrent);
  }

  public setBriefingTutorialState(completedBefore: boolean): void {
    this.elTrainingRecBadge.textContent = completedBefore ? '可随时复训' : '首次推荐';
    this.elTrainingRecBadge.classList.toggle('filled', !completedBefore);
  }

  public setScenarioMode(scenario: ScenarioId): void {
    this.currentScenario = scenario;
    const cfg = getScenarioConfig(scenario);
    const isTraining = scenario === 'training';
    this.root.dataset.scenario = scenario;
    this.q('.control-hint-bar').textContent = isTraining
      ? '1–0 点阵 · Ctrl+A 全选后点防御可合阵 · 右键行军 · 弓炮选「指定地面」后左键点射 · Esc 取消'
      : '左键点兵/框选 · 右键营垒/G登墙守垒 · 右键空地行军/拉阵 · 右键敌阵进攻 · V轮放/齐射 · L锁阵 · M推进 · Z变阵 · Space暂停';
    this.minimapBaseCanvas = this.bakeMinimapTerrainBase(220, scenario);

    this.elTopbarTitle.textContent = cfg.title;
    this.elTopbarBadge.textContent = isTraining ? '新手训练场' : '玩法改编';
    this.elMingLabel.textContent = isTraining ? '我军' : '先锋';
    this.elHalfItem.classList.toggle('hidden', isTraining);
    this.elJinLabel.textContent = isTraining ? '靶队' : '八旗';

    this.elFocusVanguardBtn.textContent = isTraining ? '我军F' : '先锋F';
    this.elFocusVanguardBtn.title = isTraining ? '定位西侧我军方阵 [F]' : '定位东半岛先锋 [F]';
    this.elFocusFordsBtn.textContent = isTraining ? '会操旗' : '河口';
    this.elFocusFordsBtn.title = isTraining
      ? '定位东侧会操界旗 [Alt+G]'
      : '定位浑河—苏子河交汇渡口与西岸重炮 [Alt+G]';
    this.q('[data-action="tactical-map"]').classList.toggle('hidden', isTraining);
    this.elFocusCampBtn.classList.toggle('hidden', isTraining);
    this.elEnterBattleBtn.classList.toggle('hidden', !cfg.showEnterBattleBtn);

    this.elRailTitle.textContent = cfg.squadRailTitle;
    this.elMinimapTitle.textContent = isTraining ? '演武校场舆图' : '萨尔浒—界藩舆图';
    this.root
      .querySelector('.hud-minimap-panel')
      ?.setAttribute('aria-label', isTraining ? '演武校场舆图' : '浑河—苏子河交汇舆图');
    this.elMinimapScale.textContent = `${cfg.minimapHalfSpan * 2}m · 北↑`;
    this.renderMinimapLandmarks(cfg.minimapLandmarks);
    this.elLegendMingLabel.textContent = isTraining ? '我军' : '先锋';
    this.elLegendAlly.classList.toggle('hidden', isTraining);
    this.elLegendJinLabel.textContent = isTraining ? '靶队' : '八旗';
    this.elLegendPathLabel.textContent = isTraining ? '驰道' : '浅滩/退路';

    const withdrawSub = this.cmdButtons.WITHDRAW.querySelector('.cmd-subkey');
    if (withdrawSub) {
      withdrawSub.textContent = cfg.allowWithdraw ? '回抚顺关【改编】' : '正式战可用';
    }
  }

  private renderMinimapLandmarks(
    landmarks: ReturnType<typeof getScenarioConfig>['minimapLandmarks'],
  ): void {
    this.elMinimapLandmarks.innerHTML = '';
    for (const lm of landmarks) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'minimap-landmark-btn';
      btn.dataset.landmark = lm.id;
      btn.textContent = lm.label;
      btn.title = lm.title;
      btn.addEventListener('click', () => {
        this.callbacks.onMinimapLandmark(lm.x, lm.z, lm.dist);
      });
      this.elMinimapLandmarks.appendChild(btn);
    }
  }

  public setTutorialActiveState(active: boolean): void {
    this.elTutorialBtn.classList.toggle('active', active);
  }

  public expandSquadRail(): void {
    if (this.elSquadRail.classList.contains('collapsed')) {
      this.elSquadRail.classList.remove('collapsed');
      this.elSquadRailToggleBtn.textContent = '收起';
    }
  }

  public resetVisualCaches(): void {
    this.renderedReportIds.clear();
    this.elReportList.innerHTML = '';
    this.elReportToast.classList.add('hidden');
    if (this.reportToastTimer !== null) {
      window.clearTimeout(this.reportToastTimer);
      this.reportToastTimer = null;
    }
    this.squadCardEls.clear();
    for (const timerId of this.attackFlashTimers.values()) {
      window.clearTimeout(timerId);
    }
    this.attackFlashTimers.clear();
    for (const timerId of this.fortFlashTimers.values()) {
      window.clearTimeout(timerId);
    }
    this.fortFlashTimers.clear();
    for (const node of this.worldBannerEls.values()) {
      node.el.remove();
    }
    this.worldBannerEls.clear();
    for (const node of this.fortBannerEls.values()) {
      node.el.remove();
    }
    this.fortBannerEls.clear();
    const header = this.elSquadRail.querySelector('.rail-header');
    this.elSquadRail.innerHTML = '';
    if (header) this.elSquadRail.appendChild(header);
    this.lastOutcome = 'ONGOING';
    this.lastOutcomeRendered = '';
    this.lastSelectionSig = '';
    this.lastObjectivesSig = '';
    this.lastReportCount = -1;
    this.lastEnemyIdRendered = '';
    this.lastFinaleRendered = false;
    this.lastEvacuatedRendered = -1;
    this.lastStalemateWarn = null;
    this.lastHudUpdateMs = -1000;
    this.elOutcomeOverlay.classList.add('hidden');
    this.elFinaleBanner.classList.add('hidden');
  }

  public update(
    state: HudSimulationState,
    camera: THREE.PerspectiveCamera,
    perfInfo: HudPerfInfo,
    force = false,
  ): void {
    // 3D 世界编队旗牌每帧无节流投影刷新，避免转镜掉帧脱节
    this.updateWorldBanners(state, camera, perfInfo);
    const guide = state.fieldGuideIndex === undefined ? undefined : FIELD_GUIDE[state.fieldGuideIndex];
    if (guide) {
      this.tmpProj.set(guide.x, sampleTerrainHeight(guide.x, guide.z) + 0.05, guide.z).project(camera);
      this.elGuideMark.style.left = `${50 + this.tmpProj.x * 50}%`;
      this.elGuideMark.style.top = `${50 - this.tmpProj.y * 50}%`;
      this.elGuideMark.classList.toggle('hidden', Math.abs(this.tmpProj.z) > 1);
      this.elGuideMark.classList.toggle('fire', guide.kind === 'fire');
      const label = this.elGuideMark.firstElementChild!;
      if (label.textContent !== guide.label) label.textContent = guide.label;
    } else this.elGuideMark.classList.add('hidden');

    const selectedSquads = state.squads.filter((s) => s.selected);
    const selSig = selectedSquads
      .map(
        (s) =>
          `${s.id}:${s.trainingPosture ?? ''}:${s.command}:${s.formationShape}:${s.fireAtWill ? 1 : 0}:${s.fireMode ?? ''}:${s.losState ?? ''}:${s.screenState ?? ''}:${s.orderState}:${s.aliveCount}:${s.tacticalFlags}:${Math.round(s.fatigue * 20)}:${Math.round(s.quiverRatio * 20)}:${Math.round(s.volleyReady * 20)}:${s.attackTargetSquadId ?? ''}`,
      )
      .join('|');
    const objSig = state.objectives
      .map((o) => `${o.id}:${o.status}:${o.progressText}`)
      .join('|');
    const enemySnap = perfInfo.inspectedEnemy ?? null;
    const enemyId = enemySnap
      ? `${enemySnap.id}:${enemySnap.aliveCount}:${Math.round(enemySnap.quiverRatio * 20)}:${Math.round(enemySnap.morale)}:${enemySnap.tacticalFlags}`
      : '';
    const finaleActive = Boolean(perfInfo.finaleActive);
    const stalemateMsg = state.stalemateWarning ?? null;
    const now = performance.now();

    const urgentChange =
      force ||
      selSig !== this.lastSelectionSig ||
      objSig !== this.lastObjectivesSig ||
      enemyId !== this.lastEnemyIdRendered ||
      finaleActive !== this.lastFinaleRendered ||
      state.evacuatedSoldiers !== this.lastEvacuatedRendered ||
      stalemateMsg !== this.lastStalemateWarn ||
      state.reports.length !== this.lastReportCount ||
      state.outcome !== this.lastOutcomeRendered ||
      state.paused !== this.lastPausedRendered ||
      perfInfo.tier !== this.lastTierRendered;

    if (!urgentChange && now - this.lastHudUpdateMs < 100) {
      return;
    }

    if (stalemateMsg && stalemateMsg !== this.lastStalemateWarn) {
      this.showToast(stalemateMsg, 'warn');
    }

    this.lastHudUpdateMs = now;
    this.lastSelectionSig = selSig;
    this.lastObjectivesSig = objSig;
    this.lastEnemyIdRendered = enemyId;
    this.lastFinaleRendered = finaleActive;
    this.lastEvacuatedRendered = state.evacuatedSoldiers;
    this.lastStalemateWarn = stalemateMsg;
    this.lastReportCount = state.reports.length;
    this.lastOutcomeRendered = state.outcome;
    this.lastPausedRendered = state.paused;
    this.lastTierRendered = perfInfo.tier;

    this.elStartOpposition.classList.toggle('hidden', state.scenario !== 'training' || Boolean(state.trainingDrillId) || state.jinInitial > 0 || state.outcome !== 'ONGOING');
    this.elStage.textContent = getStageLabel(state);
    this.elObjective.textContent = stalemateMsg
      ? `${state.objectiveText} · ⚠ ${stalemateMsg}`
      : state.objectiveText;
    if (state.scenario === 'training') {
      this.elPlayerLocale.textContent = '玩家所在：辽东演武校场';
      this.elPlayerLocale.classList.add('training');
    } else {
      this.elPlayerLocale.textContent = state.campaignAct === 1 ? '军令：从河西浅滩渡河，右键①渡口堡' : state.campaignAct === 2 ? '军令：后队到岸，右键②东坡要隘' : '军令：守住要隘，或鸣金西撤';
      this.elPlayerLocale.classList.remove('training');
    }
    // S5：存在已避出兵力时清晰拆分「在场 · 已撤 / 初始」，避免撤出被误读为阵亡
    this.elMingStat.textContent =
      state.evacuatedSoldiers > 0
        ? `在场 ${state.mingAlive} · 已撤 ${state.evacuatedSoldiers} / 初始 ${state.mingInitial}`
        : `${state.mingAlive}/${state.mingInitial}`;
    this.elHalfStat.textContent = `${state.halfCrossingAlive}/${state.halfCrossingInitial}`;
    this.elJinStat.textContent = `${state.jinAlive}`;
    this.elKillsStat.textContent = `${state.jinKills}`;
    this.elClock.textContent = formatClock(state.timeSec);
    this.elFps.textContent = perfInfo.fps > 0 ? `${Math.round(perfInfo.fps)} FPS` : '-- FPS';

    this.elTierSmoothBtn.classList.toggle('active', perfInfo.tier === 'smooth');
    this.elTierStandardBtn.classList.toggle('active', perfInfo.tier === 'standard');
    this.elTierUltraBtn.classList.toggle('active', perfInfo.tier === 'ultra');
    this.elTierGrand7000Btn.classList.toggle('active', perfInfo.tier === 'grand7000');

    const simSpeed = perfInfo.simSpeed ?? 2;
    this.elSimSpeedBtn.textContent = `${simSpeed}×`;
    this.elSimSpeedBtn.classList.toggle('active', simSpeed > 1);
    this.elPauseBtn.textContent = state.paused ? '继续' : '暂停';
    this.elPauseBtn.classList.toggle('active', state.paused);
    this.elFinaleBanner.classList.toggle('hidden', !finaleActive);

    this.updateObjectivesBar(state);
    const playerSquads = state.squads.filter(
      (s) => s.faction === 'ming' && s.isVanguardPlayer,
    );
    this.updateSquadRail(playerSquads, state.scenario);
    this.updateSelectionCard(state.squads, perfInfo.inspectedEnemy ?? null);
    this.updateCommandDock(state.squads, state.scenario, perfInfo);
    this.updateReports(state);
    this.drawMinimap(state, camera);

    const displayOutcome = finaleActive ? 'ONGOING' : state.outcome;
    if (displayOutcome !== this.lastOutcome) {
      this.lastOutcome = displayOutcome;
      this.renderOutcomeModal(state, displayOutcome);
    }
  }

  private updateObjectivesBar(state: HudSimulationState): void {
    this.elObjectivesBar.innerHTML = state.objectives
      .map((obj, index) => {
        const point = state.scenario === 'sarhu' ? LEVEL1_CAPTURE_POINTS[index] : undefined;
        const mark = obj.status === 'done' ? '✓' : obj.status === 'failed' ? '✕' : '○';
        return `<${point ? `button type="button" data-point="${point.id}"` : 'div'} class="obj-pill ${obj.status}" title="${obj.detail}${point ? '（点击定位）' : ''}">
          <span class="obj-pill-mark">${mark}</span>
          <span class="obj-pill-title">${obj.title}</span>
          <span class="obj-pill-progress">${obj.progressText}</span>
        </${point ? 'button' : 'div'}>`;
      })
      .join('');
  }

  private buildBannerBadgesHtml(
    sq: SquadSnapshot,
    matchupHint: string,
  ): string {
    // C5：严格按优先级排序：克制提示 > 侧背 > 孤立预警 > 半渡/举火/风沙 > 射界受阻 > 营垒/地形/掩护等正向增益，最多 3 枚
    const tags: string[] = [];
    const f = sq.tacticalFlags;
    if (matchupHint) {
      const cls =
        matchupHint.includes('劣势') ||
        matchupHint.includes('防') ||
        matchupHint.includes('险')
          ? 'warn'
          : 'counter';
      tags.push(`<span class="wb-tag ${cls}">${matchupHint}</span>`);
    }
    if (f & TACTICAL_FLAG.FLANKED) tags.push('<span class="wb-tag warn">⚠侧背</span>');
    if (f & TF_EXPOSED_ALERT) tags.push('<span class="wb-tag warn">⚠孤立预警</span>');
    if ((f & TF_FORD_VULNERABLE) || sq.inFord) {
      tags.push('<span class="wb-tag warn">🌊半渡受击</span>');
    }
    if (f & TACTICAL_FLAG.NIGHT_TORCH) tags.push('<span class="wb-tag warn">🔥举火</span>');
    if (f & TACTICAL_FLAG.WIND_PENALTY) tags.push('<span class="wb-tag warn">💨风沙</span>');
    if (f & TF_LOS_OBSTRUCTED) tags.push('<span class="wb-tag warn">⛔射界受阻</span>');

    if (tags.length < 3 && (f & TF_ON_RAMPART)) {
      tags.push('<span class="wb-tag synergy">🏯登墙俯射</span>');
    }
    if (tags.length < 3 && (f & TF_FORT_COVER)) {
      tags.push('<span class="wb-tag synergy">🧱女墙掩护</span>');
    }
    if (tags.length < 3 && (f & TF_GATE_SYNERGY)) {
      tags.push('<span class="wb-tag synergy">⛩守门协同</span>');
    }
    if (tags.length < 3 && (f & TACTICAL_FLAG.HIGH_GROUND)) {
      tags.push('<span class="wb-tag synergy">⛰居高临下</span>');
    }
    if (tags.length < 3 && ((f & TF_FOREST_COVER) || sq.inForest)) {
      tags.push(
        sq.isCavalry
          ? '<span class="wb-tag warn">🌲林木阻骑</span>'
          : '<span class="wb-tag synergy">🌲林木阻骑</span>',
      );
    }
    if (tags.length < 3 && (f & TF_SCREENED_COVER)) {
      tags.push('<span class="wb-tag synergy">🛡前排掩护</span>');
    }
    if (tags.length < 3 && (f & TACTICAL_FLAG.CAV_QUIVER_LOW)) {
      tags.push('<span class="wb-tag">🏹箭少</span>');
    }
    if (tags.length < 3 && (f & TACTICAL_FLAG.FATIGUED)) {
      tags.push('<span class="wb-tag warn">疲</span>');
    }
    if (tags.length < 3 && (f & TACTICAL_FLAG.BRACED)) {
      tags.push('<span class="wb-tag">⚔拒马</span>');
    }
    if (tags.length < 3 && (f & TACTICAL_FLAG.SHIELD_SCREEN)) {
      tags.push('<span class="wb-tag">🛡盾屏</span>');
    }
    if (tags.length < 3 && (f & TACTICAL_FLAG.WAGON_COVER)) {
      tags.push('<span class="wb-tag">🛞车掩</span>');
    }
    if (tags.length < 3 && (f & TACTICAL_FLAG.ATTACK_MOVE)) {
      tags.push('<span class="wb-tag">推进</span>');
    }
    return tags.slice(0, 3).join('');
  }

  private updateWorldBanners(
    state: HudSimulationState,
    camera: THREE.PerspectiveCamera,
    perfInfo: HudPerfInfo,
  ): void {
    if (perfInfo.worldBannersHidden) {
      this.elWorldBanners.classList.add('hidden');
      return;
    }
    this.elWorldBanners.classList.remove('hidden');

    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const railCollapsed = this.elSquadRail.classList.contains('collapsed');
    // S7：为左侧 11 营编队栏留出安全避让区，防止 3D 旗牌侵入编队列表
    const leftSafeX = railCollapsed ? 52 : Math.min(vw * 0.28, 206);
    const camX = camera.position.x;
    const camY = camera.position.y;
    const camZ = camera.position.z;
    const activeIds = this.activeBannerIdsScratch;
    activeIds.clear();
    this.bannerLayoutScratch.length = 0;

    let hasSpear = false;
    let hasMatchlock = false;
    let hasArcher = false;
    let hasCav = false;
    let hasShield = false;
    let hasWagon = false;
    const selectedMingTypes: UnitType[] = [];
    for (let i = 0; i < state.squads.length; i++) {
      const s = state.squads[i];
      if (!s.selected || s.faction !== 'ming' || !s.isVanguardPlayer || s.aliveCount <= 0) continue;
      if (!selectedMingTypes.includes(s.unitType)) selectedMingTypes.push(s.unitType);
      if (s.unitType === 'ming_spearman') hasSpear = true;
      else if (s.unitType === 'ming_matchlock') hasMatchlock = true;
      else if ((s.unitType as string) === 'ming_archer') hasArcher = true;
      else if (s.unitType === 'ming_cavalry') hasCav = true;
      else if (s.unitType === 'ming_shield_guard') hasShield = true;
      else if (s.unitType === 'ming_wagon_artillery') hasWagon = true;
    }
    const anyMingSel = hasSpear || hasMatchlock || hasArcher || hasCav || hasShield || hasWagon;
    const anyMingInfantrySel = hasSpear || hasMatchlock || hasArcher || hasShield;
    this.root.classList.toggle('has-ming-sel', anyMingSel);
    this.root.classList.toggle('has-ming-infantry-sel', anyMingInfantrySel);

    for (const sq of state.squads) {
      if (sq.evacuated || sq.aliveCount <= 0 || sq.isAmbient) continue;
      activeIds.add(sq.id);

      let node = this.worldBannerEls.get(sq.id);
      if (!node) {
        const role: 'ming' | 'ally' | 'jin' =
          sq.faction === 'laterjin' ? 'jin' : sq.isVanguardPlayer ? 'ming' : 'ally';
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `world-banner ${role}`;
        el.dataset.squadId = sq.id;
        el.dataset.role = role;
        const lore = UNIT_LORE_LABELS[sq.unitType] ?? { shortName: '步营弓手' };
        el.innerHTML = `
          <div class="wb-top">
            <span class="wb-name"><span class="wb-dot"></span>${state.scenario === 'training' && role === 'ming' ? sq.name.replace('把总 · ', ' · ') : lore.shortName}</span>
            <span class="wb-count"></span>
          </div>
          <div class="wb-bars">
            <div class="wb-bar-track"><div class="wb-hp-fill"></div></div>
            <div class="wb-bar-track"><div class="wb-morale-fill"></div></div>
          </div>
          <div class="wb-state"></div>
          <div class="wb-badges"></div>
        `;
        const createdNode: WorldBannerNode = {
          el,
          role,
          squadId: sq.id,
          unitType: sq.unitType,
          countEl: el.querySelector('.wb-count') as HTMLElement,
          hpFillEl: el.querySelector('.wb-hp-fill') as HTMLElement,
          moraleFillEl: el.querySelector('.wb-morale-fill') as HTMLElement,
          stateEl: el.querySelector('.wb-state') as HTMLElement,
          badgesEl: el.querySelector('.wb-badges') as HTMLElement,
          downX: 0,
          downY: 0,
          wasDragged: false,
          lastSummary: '',
          lastPx: Number.NaN,
          lastPy: Number.NaN,
          lastVisible: true,
        };
        el.addEventListener('pointerdown', (ev) => {
          createdNode.downX = ev.clientX;
          createdNode.downY = ev.clientY;
          createdNode.wasDragged = false;
        });
        el.addEventListener('pointerup', (ev) => {
          createdNode.wasDragged =
            Math.hypot(ev.clientX - createdNode.downX, ev.clientY - createdNode.downY) > 10;
        });
        el.addEventListener('click', (ev) => {
          if (createdNode.wasDragged) return;
          ev.preventDefault();
          ev.stopPropagation();
          if (createdNode.role === 'ming') {
            this.callbacks.onSelectSquad(sq.id, ev.shiftKey, false);
          } else {
            this.callbacks.onInspectEnemy(sq.id, false);
          }
        });
        el.addEventListener('dblclick', (ev) => {
          if (createdNode.wasDragged) return;
          ev.preventDefault();
          ev.stopPropagation();
          if (createdNode.role === 'ming') {
            this.callbacks.onSelectSameType(createdNode.unitType);
          } else {
            this.callbacks.onInspectEnemy(sq.id, true);
          }
        });
        el.addEventListener('contextmenu', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          // 真实鼠标右键由 RtsInputController 在 pointerup 统一处理（兼容 macOS 与拖曳拉阵）；
          // 仅对无 pointerup 的合成 contextmenu 事件兜底触发攻击。
          if (!ev.isTrusted && createdNode.role === 'jin') {
            this.callbacks.onAttackSquad(sq.id);
          }
        });

        node = createdNode;
        this.worldBannerEls.set(sq.id, node);
        this.elWorldBanners.appendChild(el);
      }

      // 动态更新友军被接应归建后的 role 样式
      const actualRole: 'ming' | 'ally' | 'jin' =
        sq.faction === 'laterjin' ? 'jin' : sq.isVanguardPlayer ? 'ming' : 'ally';
      if (node.role !== actualRole) {
        node.role = actualRole;
        node.el.dataset.role = actualRole;
        node.el.classList.remove('ming', 'ally', 'jin');
        node.el.classList.add(actualRole);
      }

      this.tmpProj.set(sq.centerX, sq.centerY + 4.0, sq.centerZ).project(camera);
      const nx = this.tmpProj.x * 0.5 + 0.5;
      const ny = -this.tmpProj.y * 0.5 + 0.5;
      if (
        this.tmpProj.z < -1 ||
        this.tmpProj.z > 1 ||
        nx < -0.04 ||
        nx > 1.04 ||
        ny < -0.02 ||
        ny > 1.05
      ) {
        if (node.lastVisible) {
          node.lastVisible = false;
          node.el.style.display = 'none';
        }
        continue;
      }

      if (!node.lastVisible) {
        node.lastVisible = true;
        node.el.style.display = '';
      }

      const hpPct = Math.max(0, Math.min(100, Math.round((sq.aliveCount / Math.max(1, sq.initialCount)) * 100)));
      const moralePct = Math.max(0, Math.min(100, Math.round(sq.morale)));
      const isInspected = perfInfo.inspectedEnemy?.id === sq.id;
      const isHovered = perfInfo.hoveredSquadId === sq.id;
      const isRouted = sq.orderState === 'ROUTED';
      const hasCriticalAlert =
        (sq.tacticalFlags & (TACTICAL_FLAG.FLANKED | TF_EXPOSED_ALERT | TF_LOS_OBSTRUCTED)) !== 0;
      const camDist = Math.hypot(sq.centerX - camX, sq.centerY - camY, sq.centerZ - camZ);
      // S7：远距且非选中/非悬停/非预警旗牌按距离逐级降级（compact / dot-only），避免 18+ 营交汇堆叠
      const lodTier =
        sq.selected || isInspected || isHovered || isRouted || hasCriticalAlert
          ? 0
          : camDist > 290
            ? 2
            : camDist > 180
              ? 1
              : 0;
      const halfW = lodTier === 2 ? 20 : lodTier === 1 ? 38 : 48;
      const bannerH = lodTier === 2 ? 18 : lodTier === 1 ? 26 : 44;
      const px = Math.max(leftSafeX + halfW, Math.min(vw - halfW - 10, Math.round(nx * vw)));
      const py = Math.max(88, Math.min(vh - 118, Math.round(ny * vh)));
      this.bannerLayoutScratch.push({
        node,
        px,
        py,
        halfW,
        height: bannerH,
        priority: sq.selected || isHovered ? 3 : hasCriticalAlert || isRouted ? 2 : 1,
      });

      const stateText = isRouted
        ? '溃散'
        : (sq.tacticalFlags & TF_ON_RAMPART)
          ? '登墙守垒'
          : sq.inFord
            ? '涉渡'
            : sq.faction === 'ming' && !sq.isVanguardPlayer
              ? '友军'
              : (COMMAND_TEXT[sq.command] ?? '待命');
      const matchupHint =
        actualRole === 'jin' && anyMingSel && (isHovered || isInspected)
          ? evaluateTacticalMatchup(selectedMingTypes, sq.unitType).badge
          : '';
      const isAttackHover = actualRole === 'jin' && anyMingSel && isHovered;
      const summary = `${sq.aliveCount}|${hpPct}|${moralePct}|${stateText}|${sq.selected ? 1 : 0}|${isInspected ? 1 : 0}|${isHovered ? 1 : 0}|${isAttackHover ? 1 : 0}|${isRouted ? 1 : 0}|${sq.tacticalFlags}|${sq.inFord ? 1 : 0}|${sq.inForest ? 1 : 0}|${matchupHint}|${lodTier}`;
      if (summary !== node.lastSummary) {
        node.lastSummary = summary;
        node.countEl.textContent = `${sq.aliveCount}`;
        node.hpFillEl.style.width = `${hpPct}%`;
        node.moraleFillEl.style.width = `${moralePct}%`;
        node.stateEl.textContent = stateText;
        node.badgesEl.innerHTML = this.buildBannerBadgesHtml(sq, matchupHint);
        node.el.classList.toggle('selected', sq.selected || isInspected);
        node.el.classList.toggle('hovered', isHovered);
        node.el.classList.toggle('attack-hover', isAttackHover);
        node.el.classList.toggle('routed', isRouted);
        node.el.classList.toggle('compact', lodTier === 1);
        node.el.classList.toggle('dot-only', lodTier === 2);
        node.el.title =
          actualRole === 'jin'
            ? anyMingSel
              ? `右键进攻【${sq.name}】· 左键查看敌情`
              : `左键查看敌情【${sq.name}】`
            : actualRole === 'ming'
              ? `左键选中【${sq.name}】· 双击全选同类`
              : sq.name;
      }
    }

    // 世界空间营垒悬浮旗牌（名称、城门耐久条、登墙人数、可左/右键点击目标）
    const activeFortIds = this.activeFortIdsScratch;
    activeFortIds.clear();
    const forts = getFortificationsForScenario(state.scenario);
    const fortStates =
      (state as { fortifications?: FortificationRuntimeState[] }).fortifications ?? [];

    for (let i = 0; i < forts.length; i++) {
      const fort = forts[i];
      activeFortIds.add(fort.id);
      const rt = fortStates.find((fs) => fs.id === fort.id);
      const maxHp = rt?.maxHp ?? fort.maxHp;
      const hp = rt?.hp ?? fort.maxHp;
      const hpPct = Math.max(0, Math.min(100, Math.round((hp / Math.max(1, maxHp)) * 100)));
      const breached = rt?.gateBreached ?? false;
      const garrisonCount = rt?.garrisonUnitCount ?? 0;

      let fNode = this.fortBannerEls.get(fort.id);
      if (!fNode) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'world-banner fort';
        el.dataset.fortId = fort.id;
        el.dataset.role = 'fort';
        el.innerHTML = `
          <div class="wb-top">
            <span class="wb-name"><span class="wb-fort-kind">${FORT_KIND_LABEL[fort.kind]}</span>${fort.name}</span>
          </div>
          <div class="wb-bars">
            <div class="wb-bar-track"><div class="wb-fort-hp-fill"></div></div>
          </div>
          <div class="wb-fort-meta">
            <span class="wb-fort-gate"></span>
            <span class="wb-fort-garrison"></span>
          </div>
        `;
        const createdFort: FortBannerNode = {
          el,
          fortId: fort.id,
          hpFillEl: el.querySelector('.wb-fort-hp-fill') as HTMLElement,
          gateEl: el.querySelector('.wb-fort-gate') as HTMLElement,
          garrisonEl: el.querySelector('.wb-fort-garrison') as HTMLElement,
          downX: 0,
          downY: 0,
          wasDragged: false,
          lastSummary: '',
          lastPx: Number.NaN,
          lastPy: Number.NaN,
          lastVisible: true,
        };
        el.addEventListener('pointerdown', (ev) => {
          createdFort.downX = ev.clientX;
          createdFort.downY = ev.clientY;
          createdFort.wasDragged = false;
        });
        el.addEventListener('pointerup', (ev) => {
          createdFort.wasDragged =
            Math.hypot(ev.clientX - createdFort.downX, ev.clientY - createdFort.downY) > 10;
        });
        el.addEventListener('click', (ev) => {
          if (createdFort.wasDragged) return;
          ev.preventDefault();
          ev.stopPropagation();
          this.callbacks.onSelectFort?.(fort.id, false);
        });
        el.addEventListener('dblclick', (ev) => {
          if (createdFort.wasDragged) return;
          ev.preventDefault();
          ev.stopPropagation();
          this.callbacks.onSelectFort?.(fort.id, true);
        });
        el.addEventListener('contextmenu', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (!ev.isTrusted) {
            this.callbacks.onGarrisonFort?.(fort.id);
          }
        });
        fNode = createdFort;
        this.fortBannerEls.set(fort.id, fNode);
        this.elWorldBanners.appendChild(el);
      }

      const wy = sampleTerrainHeight(fort.center.x, fort.center.z) + fort.wallHeight + 2.8;
      this.tmpProj.set(fort.center.x, wy, fort.center.z).project(camera);
      const nx = this.tmpProj.x * 0.5 + 0.5;
      const ny = -this.tmpProj.y * 0.5 + 0.5;
      if (
        this.tmpProj.z < -1 ||
        this.tmpProj.z > 1 ||
        nx < -0.05 ||
        nx > 1.05 ||
        ny < -0.02 ||
        ny > 1.05
      ) {
        if (fNode.lastVisible) {
          fNode.lastVisible = false;
          fNode.el.style.display = 'none';
        }
        continue;
      }

      if (!fNode.lastVisible) {
        fNode.lastVisible = true;
        fNode.el.style.display = '';
      }
      const fortHalfW = 58;
      const px = Math.max(leftSafeX + fortHalfW, Math.min(vw - fortHalfW - 10, Math.round(nx * vw)));
      const py = Math.max(88, Math.min(vh - 118, Math.round(ny * vh)));
      this.bannerLayoutScratch.push({
        node: fNode,
        px,
        py,
        halfW: fortHalfW,
        height: 44,
        priority: 2,
      });

      const isHovered = perfInfo.hoveredFortId === fort.id;
      const isSelected = perfInfo.selectedFortId === fort.id;
      const garrisonHover = anyMingInfantrySel && isHovered && fort.faction === 'ming';
      const gateText = breached ? '城门已破' : `城门完整 ${hpPct}%`;
      const garrisonSquadCount = rt?.garrisonSquadIds.length ?? 0;
      const garrisonText =
        garrisonCount > 0
          ? `登墙 ${garrisonCount} 人`
          : garrisonSquadCount > 0
            ? `集结守垒 (${garrisonSquadCount} 营)`
            : '可登墙守垒';
      const summary = `${hpPct}|${breached ? 1 : 0}|${garrisonCount}|${garrisonSquadCount}|${isHovered ? 1 : 0}|${isSelected ? 1 : 0}|${garrisonHover ? 1 : 0}`;
      if (summary !== fNode.lastSummary) {
        fNode.lastSummary = summary;
        fNode.hpFillEl.style.width = `${hpPct}%`;
        fNode.gateEl.textContent = gateText;
        fNode.garrisonEl.textContent = garrisonText;
        fNode.el.classList.toggle('breached', breached);
        fNode.el.classList.toggle('hovered', isHovered);
        fNode.el.classList.toggle('selected', isSelected);
        fNode.el.classList.toggle('fort-garrison-hover', garrisonHover);
        fNode.el.classList.toggle('garrisoned', garrisonCount > 0);
        fNode.el.title =
          fort.faction === 'ming' && anyMingInfantrySel
            ? `右键【${fort.name}】指令步营登墙守垒 · 左键聚焦`
            : `${fort.name}（${fort.description}）`;
      }
    }

    // S7：多轮二维防重叠排斥 + 左侧安全区钳制，避免 18+ 营交汇或拉高镜头时旗牌互叠与遮挡左侧编队栏
    const layout = this.bannerLayoutScratch;
    layout.sort((a, b) => b.priority - a.priority || b.py - a.py);
    for (let iter = 0; iter < 5; iter++) {
      for (let i = 0; i < layout.length; i++) {
        const cur = layout[i];
        for (let j = 0; j < i; j++) {
          const prev = layout[j];
          const minDx = cur.halfW + prev.halfW + 6;
          const minDy = Math.max(cur.height, prev.height) + 6;
          const dx = cur.px - prev.px;
          const dy = cur.py - prev.py;
          if (Math.abs(dx) < minDx && Math.abs(dy) < minDy) {
            const overlapX = minDx - Math.abs(dx);
            const overlapY = minDy - Math.abs(dy);
            if (overlapY <= overlapX * 0.9) {
              const pushUp = prev.py - minDy;
              cur.py = pushUp >= 84 ? pushUp : Math.min(vh - 126, prev.py + minDy);
            } else {
              const dirX = dx >= 0 ? 1 : -1;
              cur.px = Math.max(
                leftSafeX + cur.halfW,
                Math.min(vw - cur.halfW - 12, cur.px + dirX * Math.min(overlapX + 4, 48)),
              );
            }
          }
        }
        cur.px = Math.max(leftSafeX + cur.halfW, Math.min(vw - cur.halfW - 12, cur.px));
        cur.py = Math.max(84, Math.min(vh - 126, cur.py));
      }
    }
    for (let i = 0; i < layout.length; i++) {
      const cur = layout[i];
      const rx = Math.round(cur.px);
      const ry = Math.round(cur.py);
      if (rx !== cur.node.lastPx || ry !== cur.node.lastPy) {
        cur.node.lastPx = rx;
        cur.node.lastPy = ry;
        cur.node.el.style.transform = `translate3d(${rx}px, ${ry}px, 0) translate(-50%, -100%)`;
      }
    }

    for (const [id, node] of this.worldBannerEls.entries()) {
      if (!activeIds.has(id) && node.lastVisible) {
        node.lastVisible = false;
        node.el.style.display = 'none';
      }
    }
    for (const [id, fNode] of this.fortBannerEls.entries()) {
      if (!activeFortIds.has(id) && fNode.lastVisible) {
        fNode.lastVisible = false;
        fNode.el.style.display = 'none';
      }
    }
  }

  private updateSquadRail(playerSquads: SquadSnapshot[], scenario: ScenarioId = 'sarhu'): void {
    this.elRailTitle.textContent =
      scenario === 'training'
        ? `千总 · ${playerSquads.length} 阵`
        : `先锋 ${playerSquads.length} 营`;
    playerSquads.forEach((sq, idx) => {
      let btn = this.squadCardEls.get(sq.id);
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'squad-mini-card';
        btn.dataset.unitType = sq.unitType;
        btn.innerHTML = `
          <div class="mini-icon">${unitEmblemSvg(sq.unitType)}</div>
          <div class="mini-meta">
            <div class="mini-name"></div>
            <div class="mini-sub">
              <span class="mini-count"></span>
              <span class="ford-badge hidden">涉渡</span>
              <span class="mini-alert-tag hidden"></span>
            </div>
          </div>
          <div class="mini-right">
            <span class="order-pill"></span>
          </div>
        `;
        btn.addEventListener('click', (ev) => {
          this.callbacks.onSelectSquad(sq.id, ev.shiftKey, true);
        });
        btn.addEventListener('dblclick', () => {
          this.callbacks.onSelectSameType(sq.unitType);
        });
        this.squadCardEls.set(sq.id, btn);
        this.elSquadRail.appendChild(btn);
      }

      const wiped = sq.aliveCount <= 0 && !sq.evacuated;
      btn.classList.toggle('selected', sq.selected);
      btn.classList.toggle('evacuated', sq.evacuated);
      btn.classList.toggle('routed', sq.orderState === 'ROUTED' && !wiped && !sq.evacuated);
      btn.classList.toggle('wiped', wiped);

      const lore = UNIT_LORE_LABELS[sq.unitType];
      const nameEl = btn.querySelector('.mini-name') as HTMLElement;
      const countEl = btn.querySelector('.mini-count') as HTMLElement;
      const fordEl = btn.querySelector('.ford-badge') as HTMLElement;
      const alertEl = btn.querySelector('.mini-alert-tag') as HTMLElement;
      const pillEl = btn.querySelector('.order-pill') as HTMLElement;

      // 保持自然序号 1..N，并在 tooltip 标明第 10 营对应快捷键 0
      nameEl.textContent = scenario === 'training' ? sq.name.replace('把总 · ', ' · ') : `${idx + 1}. ${lore.shortName}`;
      btn.title =
        idx < 9
          ? `${sq.name} · 快捷键 ${idx + 1}（双击定焦）· 双击卡片全选同类`
          : idx === 9
            ? `${sq.name} · 快捷键 0（双击定焦）· 双击卡片全选同类`
            : `${sq.name} · 点击选中聚焦 · 可按 Ctrl+0–9 自定义编组`;
      const postureLabel = sq.trainingPosture === 'march' ? '行军' : sq.trainingPosture === 'attack' ? '攻击' : '防御';
      const strength = `${sq.aliveCount}/${sq.initialCount}`;
      countEl.textContent = sq.evacuated ? '已避出' : scenario === 'training' ? `${strength} · ${postureLabel}` : strength;
      fordEl.classList.toggle('hidden', !sq.inFord || wiped);

      const isRangedMing =
        sq.unitType === 'ming_matchlock' || sq.unitType === 'ming_archer';
      if (!wiped && !sq.evacuated && isRangedMing && sq.screenState === 'EXPOSED') {
        alertEl.textContent = '孤立';
        alertEl.className = 'mini-alert-tag exposed';
      } else if (
        !wiped &&
        !sq.evacuated &&
        sq.unitType === 'ming_matchlock' &&
        sq.losState === 'OBSTRUCTED'
      ) {
        alertEl.textContent = '受阻';
        alertEl.className = 'mini-alert-tag obstructed';
      } else {
        alertEl.textContent = '';
        alertEl.className = 'mini-alert-tag hidden';
      }

      if (sq.evacuated) {
        pillEl.className = 'order-pill EVAC';
        pillEl.textContent = '避出';
      } else if (wiped) {
        pillEl.className = 'order-pill ROUTED';
        pillEl.textContent = '力竭';
      } else {
        pillEl.className = `order-pill ${sq.orderState}`;
        pillEl.textContent =
          scenario === 'sarhu' && sq.inCamp ? '守营' : ORDER_TEXT[sq.orderState];
      }
    });
  }

  private updateSelectionCard(
    squads: SquadSnapshot[],
    inspectedEnemy: SquadSnapshot | null,
  ): void {
    const selected = squads.filter((s) => s.selected);
    const primaryList = selected.length > 0 ? selected : inspectedEnemy ? [inspectedEnemy] : [];

    if (primaryList.length === 0) {
      this.elSelectionCard.classList.add('empty-hidden');
      return;
    }
    this.elSelectionCard.classList.remove('empty-hidden');
    if (inspectionSlots.length && this.currentScenario === 'sarhu') {
      const types = primaryList.map(s => s.unitType);
      if (inspectedEnemy) types.push(inspectedEnemy.unitType);
      showSelectedModels(this.elSelectedModels, types);
    }

    const isEnemyPreview = selected.length === 0 && inspectedEnemy !== null;
    const primary = primaryList[0];
    const lore = UNIT_LORE_LABELS[primary.unitType] ?? {
      name: '明军步营 · 弓手（笠盔角弓）',
      shortName: '步营弓手',
      role: '高抛越墙弧射，不受狂风沙尘减益，善登土垣敌台俯射压制。',
      evidenceTag: '【辽东步营建制】',
      note: '',
    };
    const totalAlive = primaryList.reduce((sum, s) => sum + s.aliveCount, 0);
    const totalInit = primaryList.reduce((sum, s) => sum + s.initialCount, 0);
    const avgMorale = Math.round(
      primaryList.reduce((sum, s) => sum + s.morale, 0) / primaryList.length,
    );
    const avgFatiguePct = Math.round(
      (primaryList.reduce((sum, s) => sum + s.fatigue, 0) / primaryList.length) * 100,
    );
    const avgCohesionPct = Math.round(
      (primaryList.reduce((sum, s) => sum + s.cohesion, 0) / primaryList.length) * 100,
    );

    const litCount =
      primary.orderState === 'STEADY'
        ? 3
        : primary.orderState === 'SHAKEN'
          ? 2
          : primary.orderState === 'WAVERING'
            ? 1
            : 0;
    const segClass =
      primary.orderState === 'STEADY'
        ? 'lit-steady'
        : primary.orderState === 'SHAKEN'
          ? 'lit-shaken'
          : primary.orderState === 'WAVERING'
            ? 'lit-wavering'
            : 'lit-routed';

    const showReload =
      primary.unitType === 'ming_matchlock' || primary.unitType === 'ming_wagon_artillery';
    const reloadPct = Math.round(primary.volleyReady * 100);
    const showQuiver =
      primary.unitType === 'laterjin_archer' ||
      primary.unitType === 'laterjin_cavalry' ||
      (primary.unitType as string) === 'ming_archer';
    const quiverPct = Math.round(primary.quiverRatio * 100);

    const statusTags: Array<{ text: string; tone?: 'warn' | 'good' }> = [];
    if (isEnemyPreview) {
      statusTags.push({ text: '敌情只读' });
    } else if (primaryList.length === 1) {
      statusTags.push(
        primary.orderState === 'ROUTED'
          ? { text: '溃散奔走', tone: 'warn' }
          : { text: COMMAND_TEXT[primary.command] ?? '待命' },
      );
      statusTags.push({ text: SHAPE_LABEL[primary.formationShape] });
    }
    if (primaryList.length === 1 && primary.trainingPosture && (primary.unitType === 'ming_archer' || primary.unitType === 'ming_matchlock')) {
      statusTags.push({ text: `编额：80${primary.unitType === 'ming_archer' ? '弓手' : '铳手'} · 20刀牌护卫` });
    }
    if (primary.isCavalry) statusTags.push({ text: '无铠战骑' });
    const f = primary.tacticalFlags;
    if (primary.unitType === 'ming_matchlock') {
      const isSalvo = primary.fireMode === 'SALVO_FIRE';
      statusTags.push({
        text: isSalvo ? (reloadPct >= 99 ? '齐射爆发' : '齐射装填') : '分层轮放',
        tone: isSalvo ? 'warn' : 'good',
      });
      if (primary.losState === 'OBSTRUCTED') {
        statusTags.push({ text: '射界受阻', tone: 'warn' });
      } else if (primary.losState === 'PARTIAL') {
        statusTags.push({ text: '射界偏狭', tone: 'warn' });
      }
    } else if (primary.unitType === 'ming_wagon_artillery') {
      const isCanister = primary.fireMode === 'SALVO_FIRE';
      statusTags.push({
        text: isCanister ? '虎蹲霰弹 36m' : '佛郎机铁弹 64m',
        tone: isCanister ? 'warn' : 'good',
      });
    } else if (primary.unitType === 'ming_archer') {
      statusTags.push({ text: '高抛曲射', tone: 'good' });
    }
    if (
      primary.faction === 'ming' &&
      (primary.unitType === 'ming_matchlock' ||
        primary.unitType === 'ming_archer' ||
        primary.unitType === 'ming_wagon_artillery')
    ) {
      if (primary.screenState === 'EXPOSED') {
        statusTags.push({ text: '孤立预警', tone: 'warn' });
      } else if (primary.screenState === 'SCREENED') {
        statusTags.push({ text: '前排掩护', tone: 'good' });
      }
    }
    if (f & TACTICAL_FLAG.BRACED) statusTags.push({ text: '拒马就绪', tone: 'good' });
    if (f & TACTICAL_FLAG.SHIELD_SCREEN) statusTags.push({ text: '盾屏掩护', tone: 'good' });
    if (f & TACTICAL_FLAG.WAGON_COVER) statusTags.push({ text: '重车掩体', tone: 'good' });
    if (f & TACTICAL_FLAG.FLANKED) statusTags.push({ text: '侧背受敌', tone: 'warn' });
    if (f & TACTICAL_FLAG.WIND_PENALTY) statusTags.push({ text: '狂风降效', tone: 'warn' });
    if (f & TACTICAL_FLAG.NIGHT_TORCH) statusTags.push({ text: '举火暴露', tone: 'warn' });

    // Plus 兵种 × 营垒 × 地形协同胶囊（选中面板显性展示）
    const synergyPills: Array<{ label: string; tone: 'good' | 'warn'; tip: string }> = [];
    if (f & TF_ON_RAMPART) {
      synergyPills.push({
        label: '登墙俯射',
        tone: 'good',
        tip: '登墙射程 +28%（敌台 +38%）、伤害 +20%、免骑兵正面践踏',
      });
    }
    if (f & TF_FORT_COVER) {
      synergyPills.push({
        label: '女墙掩护',
        tone: 'good',
        tip: '墙上依托女墙垛口，正面来袭远程伤害 -55%',
      });
    }
    if (f & TF_GATE_SYNERGY) {
      synergyPills.push({
        label: '守门协同',
        tone: 'good',
        tip: '城门未破16m内步营士气与抗冲 +20%，墙上集火攻门敌军 +15%',
      });
    }
    if (f & TACTICAL_FLAG.HIGH_GROUND) {
      synergyPills.push({
        label: '居高临下',
        tone: 'good',
        tip: '高差≥3.5m：射程 +22%、俯冲近战伤害 +25%',
      });
    }
    if ((f & TF_FORD_VULNERABLE) || primary.inFord) {
      synergyPills.push({
        label: '半渡受击',
        tone: 'warn',
        tip: '浅滩涉渡受远程伤害 +25%，骑兵与火铳效力大减',
      });
    }
    if ((f & TF_FOREST_COVER) || primary.inForest) {
      synergyPills.push({
        label: '林木阻骑',
        tone: primary.isCavalry ? 'warn' : 'good',
        tip: '林木遮蔽步弓受射伤 -30%；骑兵移速 -28%、冲锋威力 -40%',
      });
    }
    const synergyHtml =
      synergyPills.length > 0
        ? `<div class="sel-synergy-row">${synergyPills
            .map(
              (p) =>
                `<span class="syn-pill ${p.tone}" title="${p.tip}">${p.label}</span>`,
            )
            .join('')}</div>`
        : '';

    const selectedTypes = selected.map((s) => s.unitType);
    const enemyPeekHtml =
      !isEnemyPreview && inspectedEnemy
        ? (() => {
            const mu = evaluateTacticalMatchup(selectedTypes, inspectedEnemy.unitType);
            return `<div class="sel-multi-note">
             <span>侦察：${inspectedEnemy.name} (${inspectedEnemy.aliveCount}) · 士气 ${Math.round(inspectedEnemy.morale)}% · <strong>${mu.badge}</strong>（${mu.detail}）${
               inspectedEnemy.unitType === 'laterjin_archer' ||
               inspectedEnemy.unitType === 'laterjin_cavalry'
                 ? ` · 箭囊 ${Math.round(inspectedEnemy.quiverRatio * 100)}%`
                 : ''
             }</span>
           </div>`;
          })()
        : '';

    const cProf = UNIT_COUNTER_PROFILES[primary.unitType];
    const counterStripHtml = cProf
      ? `<div class="sel-counter-strip">
          <div class="sel-counter-row">
            ${cProf.strongAgainst
              .map(
                (r) =>
                  `<span class="sel-counter-pill strong" title="${r.reason}">克制：${r.label}</span>`,
              )
              .join('')}
            ${cProf.weakAgainst
              .map(
                (r) =>
                  `<span class="sel-counter-pill weak" title="${r.reason}">忌惮：${r.label}</span>`,
              )
              .join('')}
          </div>
          <div class="sel-counter-tip">${cProf.keyTip}</div>
        </div>`
      : '';

    this.elSelectionDetails.innerHTML = `
      <span class="corner-ornament tl"></span>
      <span class="corner-ornament tr"></span>
      <span class="corner-ornament bl"></span>
      <span class="corner-ornament br"></span>

      <div class="sel-header">
        <div class="sel-emblem ${primary.faction === 'laterjin' ? 'jin' : ''}">
          ${unitEmblemSvg(primary.unitType)}
        </div>
        <div class="sel-titles">
          <div class="sel-name-row">
            <span class="sel-name">${primaryList.length > 1 ? `协同 ${primaryList.length} 营` : primary.name}</span>
            <span class="sel-strength">${totalAlive}/${totalInit}</span>
          </div>
          <div class="sel-tags-row">
            <span class="sel-layer-tag">${lore.evidenceTag}</span>
            ${statusTags
              .slice(0, 6)
              .map(
                (t) =>
                  `<span class="ford-badge${t.tone ? ` ${t.tone}` : ''}">${t.text}</span>`,
              )
              .join('')}
          </div>
          ${synergyHtml}
        </div>
      </div>

      <div class="sel-divider"></div>

      <div>
        <div class="order-block-label">
          <span>军心秩序 · ${avgMorale}%</span>
          <span class="order-state-text ${primary.orderState}">${ORDER_TEXT[primary.orderState]}</span>
        </div>
        <div class="order-segments">
          <div class="order-seg ${litCount >= 1 ? segClass : ''}"></div>
          <div class="order-seg ${litCount >= 2 ? segClass : ''}"></div>
          <div class="order-seg ${litCount >= 3 ? segClass : ''}"></div>
        </div>
        <div class="order-caption">${lore.role}</div>
        ${counterStripHtml}
        ${lore.note ? `<div class="order-note">${lore.note}</div>` : ''}
      </div>

      <div class="sel-metrics-row">
        <div class="sel-metric-box">
          <div class="sel-metric-head"><span>疲劳</span><span>${avgFatiguePct}%</span></div>
          <div class="sel-metric-track"><div class="sel-metric-fill fatigue" style="width:${avgFatiguePct}%"></div></div>
        </div>
        <div class="sel-metric-box">
          <div class="sel-metric-head"><span>整齐度</span><span>${avgCohesionPct}%</span></div>
          <div class="sel-metric-track"><div class="sel-metric-fill" style="width:${avgCohesionPct}%"></div></div>
        </div>
      </div>

      ${
        showReload && !isEnemyPreview
          ? `
        <div class="reload-section">
          <div class="reload-head">
            <span>${
              primary.unitType === 'ming_wagon_artillery'
                ? `车营火炮 (${primary.fireMode === 'SALVO_FIRE' ? '虎蹲霰弹 36m' : '佛郎机铁弹 64m'} · ${primary.fireAtWill ? '自由轰击' : '停火待命'})`
                : `前装火绳鸟铳 (${primary.fireMode === 'SALVO_FIRE' ? '齐射爆发' : '分层轮放'} · ${primary.fireAtWill ? '自由射击' : '停火蓄弹'})`
            }</span>
            <span>${
              reloadPct >= 99
                ? primary.unitType === 'ming_wagon_artillery'
                  ? primary.fireMode === 'SALVO_FIRE'
                    ? '霰弹就绪'
                    : '铁弹就绪'
                  : primary.fireMode === 'SALVO_FIRE'
                    ? '齐射就绪'
                    : '轮放就绪'
                : `${reloadPct}%`
            }</span>
          </div>
          <div class="reload-track">
            <div class="reload-fill ${reloadPct >= 99 ? 'ready' : ''}" style="width: ${reloadPct}%"></div>
          </div>
        </div>
      `
          : ''
      }

      ${
        showQuiver
          ? `
        <div class="reload-section">
          <div class="reload-head">
            <span>${(primary.unitType as string) === 'ming_archer' ? '步营箭囊余量' : '八旗箭囊余量'}</span>
            <span>${quiverPct}%</span>
          </div>
          <div class="reload-track">
            <div class="sel-metric-fill quiver" style="width: ${quiverPct}%"></div>
          </div>
        </div>
      `
          : ''
      }

      ${
        enemyPeekHtml ||
        (primaryList.length > 1
          ? `<div class="sel-multi-note">右键拖拽自动分层拉阵 · Ctrl+右键/L锁阵推进</div>`
          : isEnemyPreview
            ? `<div class="sel-multi-note">选中我军后右键点此敌阵可直接追击集火或冲锋</div>`
            : '')
      }
    `;
  }

  private updateCommandDock(
    squads: SquadSnapshot[],
    scenario: ScenarioId = this.currentScenario,
    perfInfo?: HudPerfInfo,
  ): void {
    const selectedMing = squads.filter(
      (s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer && s.aliveCount > 0,
    );
    const hasSelection = selectedMing.length > 0;
    const activeCmd =
      hasSelection && selectedMing.every((s) => s.command === selectedMing[0].command)
        ? selectedMing[0].command
        : null;
    const activeShape =
      hasSelection && selectedMing.every((s) => s.formationShape === selectedMing[0].formationShape)
        ? selectedMing[0].formationShape
        : null;

    const hasFriendlyFort = getFortificationsForScenario(scenario).some(
      (f) => f.faction === 'ming',
    );
    const hasInfantry = selectedMing.some(
      (s) => !s.isCavalry && s.unitType !== 'ming_wagon_artillery',
    );

    (Object.keys(this.cmdButtons) as (keyof typeof this.cmdButtons)[]).forEach((cmd) => {
      const btn = this.cmdButtons[cmd];
      const disabledInScenario = cmd === 'WITHDRAW' && scenario === 'training';
      const disabledGarrison = cmd === 'GARRISON' && (!hasInfantry || !hasFriendlyFort);
      btn.disabled = !hasSelection || disabledInScenario || disabledGarrison;
      btn.classList.toggle(
        'active',
        hasSelection && !disabledInScenario && !disabledGarrison && (activeCmd as string) === cmd,
      );
    });

    (Object.keys(this.shapeButtons) as FormationShape[]).forEach((shape) => {
      const btn = this.shapeButtons[shape];
      btn.disabled = !hasSelection;
      btn.classList.toggle('active', hasSelection && activeShape === shape);
    });

    if (hasSelection && selectedMing.every((s) => !s.isCavalry)) {
      this.shapeButtons.special.textContent = '圆阵(四面)';
    } else if (hasSelection && selectedMing.every((s) => s.isCavalry)) {
      this.shapeButtons.special.textContent = '锋矢阵';
    } else {
      this.shapeButtons.special.textContent = '圆/锋矢';
    }

    if (scenario === 'training') {
      for (const posture of ['march', 'defend', 'attack'] as const) {
        const btn = this.q<HTMLButtonElement>(`[data-posture="${posture}"]`);
        btn.disabled = !hasSelection;
        btn.setAttribute('aria-pressed', String(hasSelection && selectedMing.every(s => s.trainingPosture === posture)));
      }
      const fire = this.q<HTMLButtonElement>('[data-action="ground-fire"]');
      fire.disabled = !selectedMing.some(s => s.unitType === 'ming_archer' || s.unitType === 'ming_wagon_artillery');
      fire.setAttribute('aria-pressed', String(Boolean(perfInfo?.groundFireMode)));
    }
    this.elAttackMoveBtn.disabled = !hasSelection;
    this.elAttackMoveBtn.classList.toggle('active', Boolean(perfInfo?.attackMoveMode));
    this.elLockFormationBtn.disabled = !hasSelection;
    this.elLockFormationBtn.classList.toggle('active', Boolean(perfInfo?.lockFormationMode));
    this.elBannersToggleBtn.textContent = perfInfo?.worldBannersHidden ? '旗牌:隐' : '旗牌:开';
    this.elBannersToggleBtn.classList.toggle('active', Boolean(perfInfo?.worldBannersHidden));

    const modeToggleables = selectedMing.filter(
      (s) => s.unitType === 'ming_matchlock' || s.unitType === 'ming_wagon_artillery',
    );
    if (modeToggleables.length > 0) {
      this.elFireModeBtn.classList.remove('hidden');
      const allSalvo = modeToggleables.every((s) => s.fireMode === 'SALVO_FIRE');
      const allRank = modeToggleables.every((s) => s.fireMode !== 'SALVO_FIRE');
      const onlyWagon = modeToggleables.every((s) => s.unitType === 'ming_wagon_artillery');
      const onlyMatchlock = modeToggleables.every((s) => s.unitType === 'ming_matchlock');
      this.elFireModeBtn.classList.toggle('salvo', allSalvo);
      this.elFireModeBtn.classList.toggle('mixed', !allSalvo && !allRank);
      if (onlyWagon) {
        this.elFireModeBtn.textContent = allSalvo
          ? '虎蹲霰弹(V)'
          : allRank
            ? '佛郎机铁弹(V)'
            : '混合弹种(V)';
      } else if (onlyMatchlock) {
        this.elFireModeBtn.textContent = allSalvo
          ? '齐射爆发(V)'
          : allRank
            ? '分层轮放(V)'
            : '混合模式(V)';
      } else {
        this.elFireModeBtn.textContent = allSalvo
          ? '爆发/霰弹(V)'
          : allRank
            ? '轮放/铁弹(V)'
            : '混合模式(V)';
      }
    } else {
      this.elFireModeBtn.classList.add('hidden');
      this.elFireModeBtn.classList.remove('salvo', 'mixed');
    }

    const rangedMing = selectedMing.filter(
      (s) =>
        s.unitType === 'ming_matchlock' ||
        s.unitType === 'ming_archer' ||
        s.unitType === 'ming_wagon_artillery',
    );
    if (rangedMing.length > 0) {
      this.elFireToggleBtn.classList.remove('hidden');
      const firing = rangedMing.every((s) => s.fireAtWill);
      this.elFireToggleBtn.classList.toggle('hold', !firing);
      this.elFireToggleBtn.textContent = firing ? '自由射击(N)' : '停火蓄弹(N)';
    } else {
      this.elFireToggleBtn.classList.add('hidden');
    }

    const cavs = selectedMing.filter((s) => s.isCavalry);
    if (cavs.length > 0) {
      this.elChargeBadge.classList.remove('hidden');
      const pct = Math.round(
        (cavs.reduce((sum, s) => sum + s.chargeReadyRatio, 0) / cavs.length) * 100,
      );
      this.elChargeBadge.textContent = pct >= 85 ? '冲锋蓄满' : `蓄势 ${pct}%`;
    } else {
      this.elChargeBadge.classList.add('hidden');
    }
  }

  private updateReports(state: HudSimulationState): void {
    this.elReportCount.textContent = `${state.reports.length}`;
    let newestReport = null as SimulationState['reports'][number] | null;
    for (const rep of state.reports) {
      if (this.renderedReportIds.has(rep.id)) continue;
      this.renderedReportIds.add(rep.id);
      newestReport = rep;
      const item = document.createElement('div');
      item.className = `report-item${rep.urgent ? ' urgent' : ''}`;
      const theaterLabel =
        rep.theater === 'distant-jilin' ? '远方吉林崖战报' : '玩家所在';
      item.innerHTML = `
        <div class="report-head">
          <span class="seal-badge ${rep.urgent ? 'filled' : ''}">${rep.tag}</span>
          <span class="seal-badge ${rep.theater === 'distant-jilin' ? 'ink' : ''}">${theaterLabel}</span>
          <span class="report-time">${formatClock(rep.timeSec)}</span>
        </div>
        <div class="report-title">${rep.title}</div>
        <div class="report-body">${rep.body}</div>
      `;
      this.elReportList.prepend(item);
    }

    if (
      newestReport &&
      state.timeSec > 0.5 &&
      this.elReportScroll.classList.contains('collapsed')
    ) {
      const toastTheater =
        newestReport.theater === 'distant-jilin' ? '远方吉林崖战报' : '玩家所在';
      this.elReportToast.innerHTML = `
        <div class="report-toast-head">
          <span class="seal-badge ${newestReport.urgent ? 'filled' : ''}">${newestReport.tag}</span>
          <span class="seal-badge ${newestReport.theater === 'distant-jilin' ? 'ink' : ''}">${toastTheater}</span>
          <span>点击展卷</span>
        </div>
        <div class="report-toast-title">${newestReport.title}</div>
      `;
      this.elReportToast.classList.remove('hidden');
      if (this.reportToastTimer !== null) {
        window.clearTimeout(this.reportToastTimer);
      }
      this.reportToastTimer = window.setTimeout(() => {
        this.elReportToast.classList.add('hidden');
        this.reportToastTimer = null;
      }, 5000);
    }
  }

  private drawMinimap(state: HudSimulationState, camera: THREE.PerspectiveCamera): void {
    const ctx = this.minimapCtx;
    const size = this.elMinimapCanvas.width;
    const mapHalf = getScenarioConfig(state.scenario).minimapHalfSpan;
    ctx.drawImage(this.minimapBaseCanvas, 0, 0);

    if (state.scenario === 'training' && state.trainingCampCapture > 0.01) {
      const campP = worldToMinimapPx(
        TRAINING_WORLD.enemyCampCenter.x,
        TRAINING_WORLD.enemyCampCenter.z,
        size,
        mapHalf,
      );
      const capR = (TRAINING_WORLD.captureRadius / (mapHalf * 2)) * size;
      ctx.strokeStyle =
        state.trainingCampCapture >= 1 ? '#cf4938' : '#e0aa3e';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(
        campP.x,
        campP.y,
        capR,
        -Math.PI * 0.5,
        -Math.PI * 0.5 + Math.PI * 2 * Math.min(1, state.trainingCampCapture),
      );
      ctx.stroke();
    }

    if (state.scenario === 'sarhu' && state.nightTorchIntensity > 0.05) {
      ctx.fillStyle = `rgba(18, 24, 38, ${state.nightTorchIntensity * 0.36})`;
      ctx.fillRect(0, 0, size, size);
      const campP = worldToMinimapPx(WORLD.campCenter.x, WORLD.campCenter.z, size, mapHalf);
      ctx.fillStyle = `rgba(255, 110, 32, ${state.nightTorchIntensity * 0.6})`;
      ctx.beginPath();
      ctx.arc(campP.x, campP.y, 12, 0, Math.PI * 2);
      ctx.fill();
    }

    // 第一关先锋抢占据点进度环（ADR-054）
    if (state.scenario === 'sarhu' && state.capturePoints && state.capturePoints.length > 0) {
      for (const cp of state.capturePoints) {
        const cpPx = worldToMinimapPx(cp.x, cp.z, size, mapHalf);
        const capR = Math.max(7, (cp.radius / (mapHalf * 2)) * size);
        ctx.strokeStyle = 'rgba(248, 232, 198, 0.35)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(cpPx.x, cpPx.y, capR, 0, Math.PI * 2);
        ctx.stroke();

        if (cp.progress > 0.01) {
          ctx.strokeStyle = cp.contested ? '#f59e0b' : cp.owner === 'ming' ? '#cf4938' : '#e0aa3e';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.arc(
            cpPx.x,
            cpPx.y,
            capR,
            -Math.PI * 0.5,
            -Math.PI * 0.5 + Math.PI * 2 * Math.min(1, cp.progress),
          );
          ctx.stroke();
        }
      }
    }

    // 营垒与敌台实时态势叠加
    const miniForts = getFortificationsForScenario(state.scenario);
    const miniFortStates =
      (state as { fortifications?: FortificationRuntimeState[] }).fortifications ?? [];
    for (const fort of miniForts) {
      const fp = worldToMinimapPx(fort.center.x, fort.center.z, size, mapHalf);
      const rt = miniFortStates.find((fs) => fs.id === fort.id);
      const breached = rt?.gateBreached ?? false;
      const garrisoned = (rt?.garrisonUnitCount ?? 0) > 0;
      ctx.save();
      ctx.translate(fp.x, fp.y);
      ctx.rotate(-fort.facing);
      ctx.fillStyle = breached
        ? 'rgba(186, 54, 42, 0.85)'
        : garrisoned
          ? '#4fc76c'
          : '#d6a44b';
      ctx.strokeStyle = '#2d1e12';
      ctx.lineWidth = 1;
      if (fort.kind === 'watchtower') {
        ctx.fillRect(-3.5, -3.5, 7, 7);
        ctx.strokeRect(-3.5, -3.5, 7, 7);
      } else {
        ctx.fillRect(-6, -2.5, 12, 5);
        ctx.strokeRect(-6, -2.5, 12, 5);
      }
      ctx.restore();
    }

    for (const sq of state.squads) {
      if (sq.aliveCount <= 0 || sq.evacuated) continue;
      if (sq.faction === 'ming' && sq.selected) {
        const p = worldToMinimapPx(sq.centerX, sq.centerZ, size, mapHalf);
        const t = worldToMinimapPx(sq.targetX, sq.targetZ, size, mapHalf);
        ctx.strokeStyle =
          sq.command === 'ATTACK' || sq.command === 'CHARGE'
            ? 'rgba(232, 86, 70, 0.92)'
            : 'rgba(218, 174, 72, 0.9)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(t.x, t.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    for (const sq of state.squads) {
      if (sq.aliveCount <= 0 || sq.evacuated) continue;
      const p = worldToMinimapPx(sq.centerX, sq.centerZ, size, mapHalf);
      const rad = Math.max(3, Math.min(6.2, 2.6 + Math.sqrt(sq.aliveCount) * 0.24));

      if (sq.faction === 'ming') {
        if (sq.selected) {
          ctx.strokeStyle = '#f2c968';
          ctx.lineWidth = 2;
          ctx.strokeRect(p.x - rad - 2, p.y - rad - 2, (rad + 2) * 2, (rad + 2) * 2);
        }
        ctx.fillStyle = sq.isVanguardPlayer ? '#9d2b22' : '#c58a34';
        ctx.fillRect(p.x - rad, p.y - rad, rad * 2, rad * 2);
        ctx.strokeStyle = '#f5eedf';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(p.x - rad, p.y - rad, rad * 2, rad * 2);
      } else {
        const a = sq.facing;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(-a);
        ctx.fillStyle = sq.unitType === 'laterjin_heavy_melee' ? '#142642' : '#1e3a5f';
        ctx.beginPath();
        ctx.moveTo(0, rad + 1.5);
        ctx.lineTo(-rad, -rad);
        ctx.lineTo(rad, -rad);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#d9e3ec';
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.restore();
      }
    }

    const guide = state.fieldGuideIndex === undefined ? undefined : FIELD_GUIDE[state.fieldGuideIndex];
    if (guide) {
      const p = worldToMinimapPx(guide.x, guide.z, size, mapHalf);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
      ctx.strokeStyle = guide.kind === 'fire' ? '#ff764c' : '#ffdc5e';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    const corners: [number, number][] = [
      [-1, 1],
      [1, 1],
      [1, -1],
      [-1, -1],
    ];
    const pts: { x: number; y: number }[] = [];
    const maxRayProj = Math.max(mapHalf * 1.4, camera.far * 0.65);
    for (const [nx, ny] of corners) {
      this.tmpNdc.set(nx, ny);
      this.tmpRay.setFromCamera(this.tmpNdc, camera);
      const hit = this.tmpRay.ray.intersectPlane(this.rayGroundPlane, this.tmpHit);
      let wx: number;
      let wz: number;
      if (hit && hit.distanceTo(camera.position) <= maxRayProj) {
        wx = hit.x;
        wz = hit.z;
      } else {
        const dir = this.tmpRay.ray.direction;
        const hLen = Math.hypot(dir.x, dir.z) || 1;
        wx = camera.position.x + (dir.x / hLen) * maxRayProj;
        wz = camera.position.z + (dir.z / hLen) * maxRayProj;
      }
      const clampedX = Math.max(-mapHalf, Math.min(mapHalf, wx));
      const clampedZ = Math.max(-mapHalf, Math.min(mapHalf, wz));
      pts.push(worldToMinimapPx(clampedX, clampedZ, size, mapHalf));
    }
    if (pts.length === 4) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.lineTo(pts[2].x, pts[2].y);
      ctx.lineTo(pts[3].x, pts[3].y);
      ctx.closePath();
      ctx.strokeStyle = 'rgba(255, 250, 236, 0.72)';
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(42, 33, 24, 0.92)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.restore();
    }
  }

  private renderOutcomeModal(
    state: HudSimulationState,
    displayOutcome: SimulationState['outcome'],
  ): void {
    if (displayOutcome === 'ONGOING') {
      this.elOutcomeOverlay.classList.add('hidden');
      return;
    }

    const copy = displayOutcome === 'TRAINING_VICTORY' && !state.trainingDrillId
      ? { ...OUTCOME_COPY.TRAINING_VICTORY, badge: '校场对练', title: '对练告捷', body: '敌军各阵已退，校场对练结束。' }
      : OUTCOME_COPY[displayOutcome];
    const isTrainingOutcome =
      displayOutcome === 'TRAINING_VICTORY' || state.scenario === 'training';
    const isTrainingVictory = displayOutcome === 'TRAINING_VICTORY';
    const isBreakthrough = displayOutcome === 'TACTICAL_BREAKTHROUGH';
    const isPartial =
      displayOutcome === 'EVACUATED_PARTIAL' || isBreakthrough || isTrainingVictory;
    const sealChar = isTrainingVictory ? '克' : state.battleRating;
    const ratingText = isTrainingVictory
      ? state.battleRating === '甲'
        ? '甲等·整军有方'
        : '乙等·稳扎稳打'
      : state.battleRating === '甲'
        ? '甲等·胆略绝伦'
        : state.battleRating === '乙'
          ? '乙等·死战有章'
          : '丙等·浴血苦斗';

    const metricLabels = isTrainingOutcome
      ? ['演武用时', '演武余部', '击破靶队']
      : ['先锋鏖战时长', '北岸先锋余部', '累计歼灭八旗'];

    const actionsHtml = isTrainingOutcome
      ? `<button type="button" class="outcome-secondary-btn" data-el="outcome-mode-select">返回模式选择</button>
         <button type="button" class="outcome-secondary-btn" data-el="outcome-restart">再练一局</button>
         <button type="button" class="outcome-restart-btn" data-el="outcome-enter-battle">开赴第一关战役</button>`
      : `<button type="button" class="outcome-secondary-btn" data-el="outcome-mode-select">返回模式选择</button>
         <button type="button" class="outcome-restart-btn" data-el="outcome-restart">再战浑河</button>`;

    const survivorsText =
      !isTrainingOutcome && state.evacuatedSoldiers > 0
        ? `在场 ${state.mingAlive} + 已撤 ${state.evacuatedSoldiers} / ${state.mingInitial}`
        : `${state.mingAlive}/${state.mingInitial}`;

    this.elOutcomeModal.innerHTML = `
      <span class="corner-ornament tl"></span>
      <span class="corner-ornament tr"></span>
      <span class="corner-ornament bl"></span>
      <span class="corner-ornament br"></span>

      <div class="outcome-eyebrow">
        <span class="seal-badge ${isPartial ? 'gold' : 'filled'}">${copy.badge}</span>
        <span class="seal-badge">${ratingText}</span>
      </div>

      <div class="outcome-head-row">
        <div class="rating-seal grade-${state.battleRating}">${sealChar}</div>
        <h2 class="outcome-title ${isPartial ? 'partial' : 'overrun'}">${copy.title}</h2>
      </div>

      <div class="outcome-history-note">${copy.historicalNote}</div>

      <p class="outcome-desc">${copy.body}</p>

      <div class="outcome-objectives-list">
        ${state.objectives
          .map(
            (obj) => `
          <div class="outcome-obj-item ${obj.status}">
            <strong>${obj.status === 'done' ? '✓' : '○'} ${obj.title}</strong>
            <span>${obj.progressText}</span>
          </div>
        `,
          )
          .join('')}
      </div>

      <div class="outcome-summary-grid">
        <div class="outcome-metric">
          <div class="outcome-metric-label">${metricLabels[0]}</div>
          <div class="outcome-metric-val">${formatClock(state.timeSec)}</div>
        </div>
        <div class="outcome-metric">
          <div class="outcome-metric-label">${metricLabels[1]}</div>
          <div class="outcome-metric-val">${survivorsText}</div>
        </div>
        <div class="outcome-metric">
          <div class="outcome-metric-label">${metricLabels[2]}</div>
          <div class="outcome-metric-val">${state.jinKills}</div>
        </div>
      </div>

      <div class="outcome-actions">${actionsHtml}</div>
    `;

    this.elOutcomeOverlay.classList.remove('hidden');
    this.q('[data-el="outcome-restart"]').addEventListener('click', () => {
      this.callbacks.onRestart(true);
    });
    const modeSelectBtn = this.elOutcomeModal.querySelector('[data-el="outcome-mode-select"]');
    if (modeSelectBtn) {
      modeSelectBtn.addEventListener('click', () => {
        this.elOutcomeOverlay.classList.add('hidden');
        this.callbacks.onOpenModeSelect();
      });
    }
    const enterBattleBtn = this.elOutcomeModal.querySelector('[data-el="outcome-enter-battle"]');
    if (enterBattleBtn) {
      enterBattleBtn.addEventListener('click', () => {
        this.callbacks.onSwitchScenario('sarhu');
      });
    }
  }
}
