import './ui/styles.css';
import * as THREE from 'three';
import {
  BattlePostPipeline,
  MORNING_SUN_DIR,
  createEnhancedEarlySpringSky,
  createLiaodongOvercastEnvironment,
  installHeightFogShaderPatch,
  tryLoadManifestHdri,
  type EnhancedSkyHandle,
  type IblEnvironmentHandle,
} from './assets/atmosphereAndPost';
import { InstancedArmyRenderer } from './assets/instancedArmy';
import {
  buildBattlefieldEnvironment,
  buildTrainingEnvironment,
  type BattlefieldEnv,
} from './assets/terrainAndProps';
import { getAssetTextures, type AssetTextureSet } from './assets/textures';
import {
  createSoldierRig,
  updateSoldierRig,
  type SoldierRig,
} from './assets/unitModels';
import { BattleVfxManager, type CommandPulseKind } from './assets/vfx';
import { BattleSoundEngine, type SoundEngineStatus } from './audio/soundEngine';
import { RtsCameraController } from './engine/cameraController';
import { TypedEventBus } from './engine/eventBus';
import { RtsInputController } from './engine/inputController';
import {
  ANIM_STATE_LIST,
  SOLDIER_FLOAT_STRIDE,
  UNIT_TYPE_LIST,
  decodeAlive,
  decodeAnimIndex,
  decodeAttackVariant,
  decodeFaction,
  decodeHitFlash,
  decodeUnitTypeIndex,
  decodeUpperYawRad,
  decodeWeaponState,
  type SoldierRenderBuffer,
} from './engine/renderBuffer';
import { getScenarioConfig } from './engine/scenarioRegistry';
import {
  SyncSimulationClient,
  WorkerSimulationClient,
  type ISimulationClient,
  type SimClientMode,
} from './engine/simClient';
import {
  WORLD,
  type BattleEvent,
  type FormationShape,
  type PerformanceTier,
  type ScenarioId,
  type SimulationState,
  type SoldierSnapshot,
  type SquadCommand,
  type UnitType,
} from './shared/contracts';
import { resolveOrderLine, resolveOrderPoint } from './sim/formations';
import { HudController } from './ui/hud';
import {
  TutorialController,
  type TutorialMode,
  type TutorialSnapshot,
} from './ui/tutorial';
import {
  BenchmarkController,
  getFixedShotPreset,
  type BenchResult,
} from './qa/benchmarkAndShots';

const TIER_STORAGE_KEY = 'sarhu_perf_tier_v2';

const INSPECT_UNIT_ORDER: readonly UnitType[] = [
  'ming_spearman',
  'ming_shield_guard',
  'ming_matchlock',
  'ming_cavalry',
  'laterjin_archer',
  'laterjin_heavy_melee',
  'laterjin_cavalry',
];

const SHAPE_CYCLE_ORDER: readonly FormationShape[] = ['line', 'dense', 'loose', 'special'];

const SCENARIO_ENV_BUILDERS: Record<
  ScenarioId,
  (scene: THREE.Scene, textures: AssetTextureSet) => BattlefieldEnv
> = {
  sarhu: buildBattlefieldEnvironment,
  training: buildTrainingEnvironment,
};

function isValidTier(raw: string | null): raw is PerformanceTier {
  return raw === 'smooth' || raw === 'standard' || raw === 'ultra' || raw === 'grand7000';
}

function detectInitialTier(): PerformanceTier {
  try {
    const saved = window.localStorage.getItem(TIER_STORAGE_KEY);
    if (isValidTier(saved)) return saved;
  } catch {
    // 忽略受限存储异常
  }
  const cores = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 4) : 4;
  return cores <= 2 ? 'smooth' : 'standard';
}

function tierToScaleRatio(tier: PerformanceTier): number {
  if (tier === 'smooth') return 0.25;
  if (tier === 'standard') return 0.5;
  if (tier === 'grand7000') return 3.0;
  return 1.0;
}

interface InspectRigState {
  unitType: UnitType;
  keyIdx: number;
  rig: SoldierRig;
}

interface InspectPick {
  keyIdx: number;
  snapshot: SoldierSnapshot;
}

interface AppEventMap extends Record<string, unknown> {
  'scenario:changed': { from: ScenarioId; to: ScenarioId };
  'outcome:changed': { scenario: ScenarioId; outcome: SimulationState['outcome'] };
  'tier:changed': { tier: PerformanceTier };
}

interface DemoDebugApi {
  getState: () => SimulationState;
  getFps: () => number;
  getTier: () => PerformanceTier;
  setTier: (tier: PerformanceTier) => void;
  setCamera: (x: number, z: number, dist?: number, yaw?: number, pitch?: number) => void;
  setInspectUnit: (unitType: UnitType | null) => boolean;
  selectAllVanguard: () => void;
  setFormationShape: (shape: FormationShape) => void;
  toggleFireAtWill: () => boolean;
  issueAttackSquad: (targetSquadId: string, forceCharge?: boolean) => void;
  issueCharge: () => void;
  fastForward: (seconds: number) => SimulationState;
  setPaused: (paused: boolean) => void;
  setSimSpeed: (speed: 1 | 2 | 4) => void;
  getSimSpeed: () => number;
  restart: () => void;
  goToShot: (shotIndex: number) => boolean;
  getBenchResult: () => BenchResult | null;
  getAudioStatus: () => SoundEngineStatus;
  startTutorial: (mode?: Exclude<TutorialMode, 'hidden'>) => void;
  stopTutorial: () => void;
  getTutorialState: () => TutorialSnapshot;
  getScenario: () => ScenarioId;
  switchScenario: (scenario: ScenarioId, startTutorial?: boolean) => void;
  getSimMode: () => SimClientMode;
  getRenderStats: () => {
    drawCalls: number;
    triangles: number;
    lod0: number;
    lod1: number;
    lod2: number;
    culled: number;
    dpr: number;
    simHz: number;
  };
}

declare global {
  interface Window {
    __SARHU_DEMO__?: DemoDebugApi;
  }
}

class SarhuBattleApp {
  private readonly canvas: HTMLCanvasElement;
  private readonly selectionBoxEl: HTMLElement;
  private readonly hudRoot: HTMLElement;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly skyHandle: EnhancedSkyHandle;
  private iblHandle: IblEnvironmentHandle;
  private readonly baseEnvIntensity = 0.68;
  private readonly postPipeline: BattlePostPipeline;
  private readonly disablePost: boolean;
  private readonly forcePost: boolean;
  private readonly disableGtao: boolean;
  private readonly disableDrs: boolean;
  private dprScale = 1.0;
  private drsHighMsFrames = 0;
  private drsLowMsFrames = 0;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;

  private readonly textures: AssetTextureSet;
  private env: BattlefieldEnv;
  private scenario: ScenarioId = 'sarhu';
  private readonly armyRenderer: InstancedArmyRenderer;
  private readonly inspectGroup = new THREE.Group();
  private inspectRigState: InspectRigState | null = null;
  private inspectForcedUnitType: UnitType | null = null;
  private readonly inspectSnapScratch: SoldierSnapshot = {
    id: '',
    squadId: '',
    faction: 'ming',
    unitType: 'ming_spearman',
    x: 0,
    y: 0,
    z: 0,
    facing: 0,
    alive: true,
    hpRatio: 1,
    anim: 'idle',
    animTime: 0,
    inMelee: false,
    slope: 0,
    inForest: false,
    inFord: false,
    speedRatio: 0,
    hitRecoil: 0,
  };

  private readonly vfx: BattleVfxManager;
  private readonly sound: BattleSoundEngine;
  private simClient: ISimulationClient;
  private readonly hud: HudController;
  private readonly tutorial: TutorialController;
  private readonly cameraCtrl: RtsCameraController;
  private readonly inputCtrl: RtsInputController;
  private readonly events = new TypedEventBus<AppEventMap>();

  private tier: PerformanceTier;
  private fpsAvg = 60;
  private bench: BenchmarkController | null = null;

  private hoveredSquadId: string | null = null;
  private inspectedEnemySquadId: string | null = null;
  private readonly customControlGroups = new Map<number, string[]>();
  private attackMoveMode = false;
  private lockFormationMode = false;
  private worldBannersHidden = false;
  private finaleCinematicTimer = 0;
  private lastSimOutcome: SimulationState['outcome'] = 'ONGOING';
  private readonly prevObjectiveDoneIds = new Set<string>();
  private simSpeed: 1 | 2 | 4 = 1;
  private readonly substepEventsScratch: BattleEvent[] = [];
  private briefingOpen = false;
  private canResumeFromModeSelect = false;
  private tutorialAutoPaused = false;
  private tutorialPanAccum = 0;
  private tutorialRotAccum = 0;

  private lastFrameTime = performance.now();
  private rafId = 0;
  private renderDirty = true;

  constructor() {
    installHeightFogShaderPatch();

    const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement | null;
    const selBox = document.getElementById('selection-box');
    const hudRoot = document.getElementById('hud-root');
    if (!canvas || !selBox || !hudRoot) {
      throw new Error('Missing root HTML elements for Sarhu Battle App.');
    }
    this.canvas = canvas;
    this.selectionBoxEl = selBox;
    this.hudRoot = hudRoot;

    const initParams = new URLSearchParams(window.location.search);
    this.disablePost = initParams.get('post') === '0';
    this.forcePost = initParams.get('post') === '1';
    this.disableGtao = initParams.get('gtao') !== '1';
    this.disableDrs = initParams.get('nodrs') === '1';
    this.tier = detectInitialTier();

    const preferSyncMode =
      initParams.get('worker') === '0' ||
      initParams.has('shot') ||
      initParams.has('ff') ||
      initParams.get('bench') === '1';

    // 1. WebGL2 渲染器
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = this.tier !== 'smooth';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // 2. 场景、天光、IBL、高度雾与后期管线
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#b5c0ca');
    this.scene.fog = new THREE.FogExp2(0xb5c0ca, 0.00085);

    this.camera = new THREE.PerspectiveCamera(
      44,
      Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight),
      0.6,
      1450,
    );

    this.skyHandle = createEnhancedEarlySpringSky(MORNING_SUN_DIR);
    this.scene.add(this.skyHandle.mesh);

    this.iblHandle = createLiaodongOvercastEnvironment(this.renderer, MORNING_SUN_DIR);
    this.scene.environment = this.iblHandle.texture;
    this.scene.environmentIntensity = this.baseEnvIntensity;
    void tryLoadManifestHdri(this.renderer, (rt) => {
      this.iblHandle.dispose();
      this.iblHandle = {
        envRT: rt,
        texture: rt.texture,
        dispose: () => rt.dispose(),
      };
      this.scene.environment = rt.texture;
      this.renderDirty = true;
    });

    this.hemiLight = new THREE.HemisphereLight('#b8cadb', '#5b5044', 0.62);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#ffe6c4', 2.65);
    this.sunLight.castShadow = this.tier !== 'smooth';
    const initShadowRes = this.tier === 'ultra' ? 2048 : 1024;
    this.sunLight.shadow.mapSize.set(initShadowRes, initShadowRes);
    this.sunLight.shadow.camera.left = -120;
    this.sunLight.shadow.camera.right = 120;
    this.sunLight.shadow.camera.top = 120;
    this.sunLight.shadow.camera.bottom = -120;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 920;
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.035;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.rimLight = new THREE.DirectionalLight('#7c96b2', 0.44);
    this.rimLight.position.set(-130, 52, -95);
    this.scene.add(this.rimLight);

    this.postPipeline = new BattlePostPipeline(
      this.renderer,
      this.scene,
      this.camera,
      () => {
        this.renderDirty = true;
      },
    );

    this.cameraCtrl = new RtsCameraController({
      camera: this.camera,
      sunLight: this.sunLight,
      sunDir: MORNING_SUN_DIR,
      onDirty: () => {
        this.renderDirty = true;
      },
      onPostResize: (w, h, dpr) => {
        this.postPipeline.applyConfig({
          tier: this.tier,
          width: w,
          height: h,
          dpr,
          disablePost: this.disablePost,
          disableGtao: this.disableGtao,
          forcePost: this.forcePost,
        });
      },
    });

    // 3. 贴图、地形、56 批次实例化大军、特效与音效
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.textures = getAssetTextures(maxAniso);
    this.env = SCENARIO_ENV_BUILDERS[this.scenario](this.scene, this.textures);
    this.armyRenderer = new InstancedArmyRenderer(this.textures);
    this.scene.add(this.armyRenderer.group);
    this.inspectGroup.name = 'inspect_hero_layer';
    this.scene.add(this.inspectGroup);

    this.vfx = new BattleVfxManager(this.scene, this.textures);
    this.sound = new BattleSoundEngine();

    // 4. 仿真客户端（默认离主线程 Web Worker + Transferable SoA；QA 参数切换 Sync 模式）
    const initScale = tierToScaleRatio(this.tier);
    this.simClient = this.createSimulationClient(preferSyncMode, initScale, this.scenario);
    this.selectDefaultFrontSquads();

    this.hud = new HudController(this.hudRoot, {
      onSelectSquad: (id, additive, focusCamera = false) => {
        this.sound.unlock();
        this.simClient.selectSquads([id], additive);
        const sq = this.simClient.getMetaState().squads.find((s) => s.id === id);
        if (sq) {
          this.sound.playUnitSelect(1, sq.isCavalry);
          if (focusCamera && !additive) {
            this.cameraCtrl.focusWorld(
              sq.centerX,
              sq.centerZ,
              getScenarioConfig(this.scenario).cameraBounds,
              Math.min(this.cameraCtrl.dist, 72),
            );
          }
        }
        this.tutorial.notifyAction('select_squad');
        this.refreshHudNow();
      },
      onSelectSameType: (unitType) => {
        this.selectAllOfUnitType(unitType);
      },
      onSelectAllVanguard: () => {
        this.sound.unlock();
        this.inspectedEnemySquadId = null;
        this.simClient.selectAllMingSquads();
        const selCount = this.simClient
          .getMetaState()
          .squads.filter((s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer).length;
        this.sound.playUnitSelect(Math.max(1, selCount), false);
        this.tutorial.notifyAction('select_squad');
        this.refreshHudNow();
      },
      onCommand: (cmd: SquadCommand) => {
        this.executeTacticalCommand(cmd);
      },
      onSetFormationShape: (shape: FormationShape) => {
        this.sound.unlock();
        if (this.checkSelectedAllRoutedAndNotify()) return;
        const hadSel = this.hasSelectedMingSquad();
        this.simClient.setFormationShape(shape);
        this.sound.playFormationSwitch(shape);
        this.pulseSelectedSquads('hold');
        if (hadSel) {
          this.tutorial.notifyAction('formation_shape');
        }
        this.refreshHudNow();
      },
      onToggleFireAtWill: () => {
        this.toggleFireAction();
      },
      onToggleAttackMoveMode: () => {
        this.toggleAttackMoveMode();
      },
      onToggleLockFormation: () => {
        this.toggleLockFormationMode();
      },
      onToggleWorldBanners: () => {
        this.toggleWorldBanners();
      },
      onTogglePause: () => {
        if (this.briefingOpen) {
          if (this.canResumeFromModeSelect) {
            this.resumeFromModeSelect();
          } else {
            this.startBattle('direct');
          }
          return;
        }
        this.togglePauseAction();
      },
      onCycleSimSpeed: () => {
        this.sound.unlock();
        this.cycleSimSpeed(1);
      },
      onStartTraining: () => {
        this.startBattle('tutorial');
      },
      onStartCampaign: () => {
        this.startBattle('direct');
      },
      onResumeCurrentMode: () => {
        this.resumeFromModeSelect();
      },
      onOpenModeSelect: () => {
        this.openModeSelect();
      },
      onToggleTutorial: () => {
        this.openTutorialMidGame();
      },
      onSwitchScenario: (scenario) => {
        this.sound.unlock();
        this.sound.startAmbience();
        this.switchScenario(scenario, {
          startTutorial: scenario === 'training',
          showBriefing: false,
        });
        if (scenario === 'sarhu') {
          this.sound.playBattleStart();
        }
      },
      onAttackSquad: (enemySquadId) => {
        this.sound.unlock();
        if (this.briefingOpen) return;
        if (this.checkSelectedAllRoutedAndNotify()) return;
        if (!this.hasSelectedMingSquad()) {
          this.selectDefaultFrontSquads();
        }
        this.simClient.issueAttackSquad(enemySquadId);
        const enemy = this.simClient.getMetaState().squads.find((s) => s.id === enemySquadId);
        if (enemy) {
          this.vfx.spawnCommandPulse(enemy.centerX, enemy.centerZ, 'attack');
        }
        this.tutorial.notifyAction('attack_order');
        this.refreshHudNow();
      },
      onInspectEnemy: (enemySquadId, focusCamera = false) => {
        this.sound.unlock();
        // 只读侦察敌情：保留玩家当前明军选中状态，仅在双击时聚焦镜头
        this.inspectedEnemySquadId = enemySquadId;
        if (enemySquadId && focusCamera) {
          const sq = this.simClient.getMetaState().squads.find((s) => s.id === enemySquadId);
          if (sq) {
            this.cameraCtrl.focusWorld(
              sq.centerX,
              sq.centerZ,
              getScenarioConfig(this.scenario).cameraBounds,
              Math.min(this.cameraCtrl.dist, 72),
            );
          }
        }
        this.refreshHudNow();
      },
      onRestart: (skipConfirm = false) => {
        this.requestRestartBattle(Boolean(skipConfirm));
      },
      onToggleMute: () => {
        this.sound.unlock();
        this.sound.setMuted(!this.sound.isMuted());
        this.hud.setMutedState(this.sound.isMuted());
      },
      onToggleInspect: () => {
        this.toggleInspectMode();
      },
      onCycleInspectUnit: (delta) => {
        this.cycleInspectUnit(delta);
      },
      onFocusVanguard: () => {
        this.focusBookmark('vanguard');
      },
      onFocusFords: () => {
        this.focusBookmark('fords');
      },
      onFocusCamp: () => {
        this.focusBookmark('camp');
      },
      onSetTier: (tier) => {
        this.requestSetTier(tier);
      },
      onMinimapNavigate: (wx, wz) => {
        this.exitInspectIfActive();
        this.cameraCtrl.focusWorld(wx, wz, getScenarioConfig(this.scenario).cameraBounds);
        this.tutorial.notifyAction('camera_move');
      },
      onMinimapRightClick: (wx, wz, appendWaypoint) => {
        this.sound.unlock();
        if (this.briefingOpen) return;
        if (this.checkSelectedAllRoutedAndNotify()) return;
        const hadSel = this.hasSelectedMingSquad();
        const res = resolveOrderPoint(wx, wz, this.selectedHasCavalry());
        this.simClient.issueMove(res.point.x, res.point.z, undefined, {
          appendWaypoint,
          preserveFormation: this.lockFormationMode,
        });
        if (res.truncated) {
          this.vfx.spawnCommandPulse(res.rawPoint.x, res.rawPoint.z, 'blocked');
          this.hud.showToast('目标点为峭壁或深水不可通行，已吸附至最近可通行区', 'warn');
        }
        this.vfx.spawnCommandPulse(res.point.x, res.point.z, 'move');
        if (hadSel) this.tutorial.notifyAction('move_order');
        this.refreshHudNow();
      },
      onMinimapLandmark: (wx, wz, dist) => {
        this.exitInspectIfActive();
        this.cameraCtrl.focusWorld(wx, wz, getScenarioConfig(this.scenario).cameraBounds, dist);
        this.tutorial.notifyAction('camera_move');
      },
      onSkipFinale: () => {
        this.finaleCinematicTimer = 0;
        this.refreshHudNow();
      },
    });

    this.tutorial = new TutorialController(this.hudRoot, {
      onStepEnter: (stepId) => {
        this.tutorialPanAccum = 0;
        this.tutorialRotAccum = 0;
        if (stepId === 'select') {
          this.hud.expandSquadRail();
        } else if (
          stepId === 'move' ||
          stepId === 'formation' ||
          stepId === 'capture_camp'
        ) {
          if (this.tutorialAutoPaused && this.simClient.getMetaState().paused) {
            this.simClient.setPaused(false);
            this.tutorialAutoPaused = false;
          }
          this.ensureHasSelectedMingSquad();
          this.refreshHudNow();
        }
        this.hud.setTutorialActiveState(true);
      },
      onStepCompleted: (_stepId, isFinal) => {
        this.sound.playTutorialStep(isFinal);
      },
      onClose: (reason, resetSpeedTo1x) => {
        this.hud.setTutorialActiveState(false);
        if (resetSpeedTo1x && this.simSpeed > 1) {
          this.simSpeed = 1;
        }
        if (this.tutorialAutoPaused || reason === 'finished') {
          if (this.simClient.getMetaState().paused) {
            this.simClient.setPaused(false);
          }
          this.tutorialAutoPaused = false;
        }
        this.hud.setBriefingTutorialState(this.tutorial.hasCompletedBefore());
        this.refreshHudNow();
      },
      onEnterBattle: () => {
        this.sound.unlock();
        this.sound.startAmbience();
        this.sound.playBattleStart();
        this.switchScenario('sarhu', { showBriefing: false });
      },
      onEnterTraining: () => {
        this.sound.unlock();
        this.sound.startAmbience();
        this.switchScenario('training', {
          startTutorial: true,
          showBriefing: false,
        });
      },
    });

    this.inputCtrl = new RtsInputController(this.selectionBoxEl, {
      getCanvas: () => this.canvas,
      getCamera: () => this.camera,
      getTerrainMesh: () => this.env.terrainMesh,
      getScenarioConfig: () => getScenarioConfig(this.scenario),
      getState: () => this.simClient.getMetaState(),
      getRenderBuffer: () => this.simClient.getRenderBuffer(),
      isBriefingOpen: () => this.briefingOpen,
      isInspectMode: () => this.cameraCtrl.inspectMode,
      isFinaleActive: () => this.finaleCinematicTimer > 0,
      isAttackMoveMode: () => this.attackMoveMode,
      findSquadAt: (wx, wz, faction) => this.simClient.findSquadAt(wx, wz, faction),

      onUnlockAudio: () => this.sound.unlock(),
      onStartBriefing: () => this.startBattle('direct'),
      onSkipFinale: () => {
        this.finaleCinematicTimer = 0;
        this.refreshHudNow();
      },
      onResize: () => this.cameraCtrl.handleResize(this.renderer, this.tier, this.dprScale),
      onRenderDirty: () => {
        this.renderDirty = true;
      },
      onHoverSquad: (hovered, hasMingSel) => {
        this.hoveredSquadId = hovered ? hovered.id : null;
        this.vfx.setHoveredSquad(this.hoveredSquadId);
        this.canvas.classList.toggle(
          'cursor-attack',
          Boolean(hasMingSel && hovered && hovered.faction === 'laterjin'),
        );
        if (this.simClient.getMetaState().paused) this.renderDirty = true;
      },
      onFormationPreview: (active, start, end, facing, depthM) => {
        if (!active) {
          this.vfx.setFormationPreview(false, start, end, facing, depthM, null);
          return;
        }
        const resolved = resolveOrderLine(start, end, this.selectedHasCavalry());
        const blockedTail = resolved.truncated
          ? { from: resolved.validEnd, to: resolved.rawEnd }
          : null;
        this.vfx.setFormationPreview(
          true,
          resolved.validStart,
          resolved.validEnd,
          facing,
          depthM,
          blockedTail,
        );
      },
      onOrbitDrag: (dx, dy) => {
        const rot = this.cameraCtrl.applyOrbitDrag(dx, dy);
        this.tutorialRotAccum += rot;
        if (this.tutorialRotAccum >= 0.12) {
          this.tutorialRotAccum = 0;
          this.tutorial.notifyAction('camera_zoom_or_rotate');
        }
      },
      onWheelZoom: (deltaY) => {
        this.cameraCtrl.applyWheelZoom(deltaY);
        this.tutorial.notifyAction('camera_zoom_or_rotate');
      },
      onLeftClickWorld: (pt, shiftKey) => {
        const hitMing = this.simClient.selectSquadAt(pt.x, pt.z, shiftKey);
        if (hitMing) {
          this.inspectedEnemySquadId = null;
          const sel = this.simClient
            .getMetaState()
            .squads.filter((s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer);
          this.sound.playUnitSelect(
            sel.length,
            sel.some((s) => s.isCavalry),
          );
          this.tutorial.notifyAction('select_squad');
        } else {
          const hitEnemy = this.simClient.findSquadAt(pt.x, pt.z, 'laterjin');
          this.inspectedEnemySquadId = hitEnemy ? hitEnemy.id : null;
        }
        this.refreshHudNow();
      },
      onLeftDoubleClickWorld: (pt) => {
        const hitMing = this.simClient.findSquadAt(pt.x, pt.z, 'ming');
        if (hitMing && hitMing.isVanguardPlayer) {
          this.selectAllOfUnitType(hitMing.unitType);
          return;
        }
        const hitEnemy = this.simClient.findSquadAt(pt.x, pt.z, 'laterjin');
        if (hitEnemy) {
          this.inspectedEnemySquadId = hitEnemy.id;
          this.cameraCtrl.focusWorld(
            hitEnemy.centerX,
            hitEnemy.centerZ,
            getScenarioConfig(this.scenario).cameraBounds,
            Math.min(this.cameraCtrl.dist, 72),
          );
          this.refreshHudNow();
        }
      },
      onBoxSelectSquads: (selectedIds, additive) => {
        this.simClient.selectSquads(selectedIds, additive);
        if (selectedIds.length > 0) {
          this.inspectedEnemySquadId = null;
          const idSet = new Set(selectedIds);
          const sel = this.simClient.getMetaState().squads.filter((s) => idSet.has(s.id));
          this.sound.playUnitSelect(
            sel.length,
            sel.some((s) => s.isCavalry),
          );
          this.tutorial.notifyAction('select_squad');
        }
        this.refreshHudNow();
      },
      onRightDragLine: (startWorld, endPt) => {
        if (this.checkSelectedAllRoutedAndNotify()) return;
        const hadSel = this.hasSelectedMingSquad();
        const resolved = resolveOrderLine(startWorld, endPt, this.selectedHasCavalry());
        this.simClient.issueMoveLine(resolved.validStart, resolved.validEnd);
        if (resolved.truncated) {
          this.vfx.spawnCommandPulse(resolved.rawEnd.x, resolved.rawEnd.z, 'blocked');
          this.hud.showToast('拉阵线触及不可通行区，已截断并吸附至可通行边界', 'warn');
        }
        this.vfx.spawnCommandPulse(
          (resolved.validStart.x + resolved.validEnd.x) * 0.5,
          (resolved.validStart.z + resolved.validEnd.z) * 0.5,
          'move',
        );
        if (hadSel) this.tutorial.notifyAction('move_line');
        this.refreshHudNow();
      },
      onRightClickAttack: (enemyTarget) => {
        if (this.checkSelectedAllRoutedAndNotify()) return;
        const hadSel = this.hasSelectedMingSquad();
        this.simClient.issueAttackSquad(enemyTarget.id);
        this.vfx.spawnCommandPulse(enemyTarget.centerX, enemyTarget.centerZ, 'attack');
        if (hadSel) this.tutorial.notifyAction('attack_order');
        this.refreshHudNow();
      },
      onRightClickMove: (pt, opts) => {
        if (this.checkSelectedAllRoutedAndNotify()) return;
        const hadSel = this.hasSelectedMingSquad();
        const res = resolveOrderPoint(pt.x, pt.z, this.selectedHasCavalry());
        this.simClient.issueMove(res.point.x, res.point.z, undefined, {
          appendWaypoint: opts.appendWaypoint,
          preserveFormation: opts.preserveFormation || this.lockFormationMode,
        });
        if (res.truncated) {
          this.vfx.spawnCommandPulse(res.rawPoint.x, res.rawPoint.z, 'blocked');
          this.hud.showToast('目标点为峭壁或深水不可通行，已吸附至最近可通行区', 'warn');
        }
        this.vfx.spawnCommandPulse(res.point.x, res.point.z, 'move');
        if (hadSel) this.tutorial.notifyAction('move_order');
        this.refreshHudNow();
      },
      onAttackMoveOrder: (pt) => {
        this.setAttackMoveMode(false);
        if (this.checkSelectedAllRoutedAndNotify()) return;
        const hadSel = this.hasSelectedMingSquad();
        const res = resolveOrderPoint(pt.x, pt.z, this.selectedHasCavalry());
        this.simClient.issueMove(res.point.x, res.point.z, undefined, {
          attackMove: true,
          preserveFormation: this.lockFormationMode,
        });
        if (res.truncated) {
          this.vfx.spawnCommandPulse(res.rawPoint.x, res.rawPoint.z, 'blocked');
        }
        this.vfx.spawnCommandPulse(res.point.x, res.point.z, 'attack');
        if (hadSel) this.tutorial.notifyAction('move_order');
        this.refreshHudNow();
      },
      onSelectAllMing: () => {
        this.inspectedEnemySquadId = null;
        this.simClient.selectAllMingSquads();
        this.sound.playUnitSelect(2, false);
        this.tutorial.notifyAction('select_squad');
        this.refreshHudNow();
      },
      onSaveControlGroup: (groupIdx) => {
        const sel = this.simClient
          .getMetaState()
          .squads.filter(
            (s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer && s.aliveCount > 0,
          );
        if (sel.length === 0) {
          this.sound.playCommandReject();
          this.hud.showToast('请先选中我军方阵再设置编组', 'warn');
          return;
        }
        this.customControlGroups.set(
          groupIdx,
          sel.map((s) => s.id),
        );
        this.sound.playUnitSelect(sel.length, sel.some((s) => s.isCavalry));
        this.hud.showToast(`已编入【${groupIdx + 1} 号军阵】（${sel.length} 营）`, 'good');
      },
      onSelectDigitSquad: (idx, additive, doubleTap) => {
        const meta = this.simClient.getMetaState();
        const savedIds = this.customControlGroups.get(idx);
        if (savedIds && savedIds.length > 0) {
          const aliveSet = new Set(
            meta.squads
              .filter(
                (s) =>
                  s.faction === 'ming' &&
                  s.isVanguardPlayer &&
                  !s.evacuated &&
                  s.aliveCount > 0 &&
                  savedIds.includes(s.id),
              )
              .map((s) => s.id),
          );
          if (aliveSet.size > 0) {
            this.inspectedEnemySquadId = null;
            this.simClient.selectSquads([...aliveSet], additive);
            const picked = meta.squads.filter((s) => aliveSet.has(s.id));
            this.sound.playUnitSelect(picked.length, picked.some((s) => s.isCavalry));
            if (doubleTap) {
              this.exitInspectIfActive();
              const cx = picked.reduce((a, s) => a + s.centerX, 0) / picked.length;
              const cz = picked.reduce((a, s) => a + s.centerZ, 0) / picked.length;
              this.cameraCtrl.focusWorld(
                cx,
                cz,
                getScenarioConfig(this.scenario).cameraBounds,
                Math.min(this.cameraCtrl.dist, 72),
              );
            }
            this.tutorial.notifyAction('select_squad');
            this.refreshHudNow();
            return;
          }
        }

        const playerSquads = meta.squads.filter(
          (s) => s.faction === 'ming' && s.isVanguardPlayer,
        );
        const targetSq = playerSquads[idx];
        if (!targetSq) return;
        this.inspectedEnemySquadId = null;
        this.simClient.selectSquads([targetSq.id], additive);
        this.sound.playUnitSelect(1, targetSq.isCavalry);
        if (doubleTap) {
          this.exitInspectIfActive();
          this.cameraCtrl.focusWorld(
            targetSq.centerX,
            targetSq.centerZ,
            getScenarioConfig(this.scenario).cameraBounds,
            Math.min(this.cameraCtrl.dist, 72),
          );
        }
        this.tutorial.notifyAction('select_squad');
        this.refreshHudNow();
      },
      onCommandKey: (cmd) => this.executeTacticalCommand(cmd),
      onCycleFormationShape: () => {
        if (this.checkSelectedAllRoutedAndNotify()) return;
        const sel = this.simClient
          .getMetaState()
          .squads.filter((s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer);
        if (sel.length === 0) return;
        const idx = SHAPE_CYCLE_ORDER.indexOf(sel[0].formationShape);
        const nextShape = SHAPE_CYCLE_ORDER[(idx + 1) % SHAPE_CYCLE_ORDER.length];
        this.simClient.setFormationShape(nextShape);
        this.sound.playFormationSwitch(nextShape);
        this.tutorial.notifyAction('formation_shape');
        this.refreshHudNow();
      },
      onToggleFireAtWill: () => this.toggleFireAction(),
      onToggleAttackMoveMode: () => this.toggleAttackMoveMode(),
      onToggleLockFormation: () => this.toggleLockFormationMode(),
      onToggleWorldBanners: () => this.toggleWorldBanners(),
      onEscape: () => this.handleEscape(),
      onToggleInspect: () => this.toggleInspectMode(),
      onTogglePause: () => this.togglePauseAction(),
      onToggleTutorial: () => this.openTutorialMidGame(),
      onCycleSimSpeed: (dir) => this.cycleSimSpeed(dir),
      onFocusBookmark: (bm) => this.focusBookmark(bm),
    });

    this.hud.setScenarioMode(this.scenario);
    this.hud.setBriefingTutorialState(this.tutorial.hasCompletedBefore());

    this.applyTierGraphics(this.tier);
    this.cameraCtrl.resetToScenario(getScenarioConfig(this.scenario));
    this.cameraCtrl.handleResize(this.renderer, this.tier, this.dprScale);
    this.installDebugApi();

    this.applyUrlQueryParams();
    this.syncVisuals(this.simClient.getMetaState(), 0.016, true);
    this.renderFrame();
    this.renderDirty = false;

    window.addEventListener('beforeunload', () => this.dispose());
    this.lastFrameTime = performance.now();
    this.loop(this.lastFrameTime);
  }

  private createSimulationClient(
    syncOnly: boolean,
    scaleRatio: number,
    scenario: ScenarioId,
  ): ISimulationClient {
    if (!syncOnly && typeof Worker !== 'undefined') {
      try {
        return new WorkerSimulationClient(scaleRatio, scenario, () => {
          this.renderDirty = true;
        });
      } catch {
        // 环境限制无法拉起 Module Worker 时透明退化为同线程 SyncSimulationClient
      }
    }
    return new SyncSimulationClient(scaleRatio, scenario);
  }

  private ensureSyncClient(): SyncSimulationClient {
    if (this.simClient instanceof SyncSimulationClient) {
      return this.simClient;
    }
    const prevScale = this.simClient.getScaleRatio();
    const prevScenario = this.simClient.getScenario();
    this.simClient.dispose();
    const syncClient = new SyncSimulationClient(prevScale, prevScenario);
    this.simClient = syncClient;
    return syncClient;
  }

  private dispose(): void {
    if (this.rafId) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.inputCtrl.dispose();
    this.bench?.dispose();
    this.simClient.dispose();
    this.sound.dispose();
    this.env.dispose();
    this.events.clear();
  }

  private selectDefaultFrontSquads(): void {
    const ids = getScenarioConfig(this.scenario).defaultSelectedSquadIds;
    this.simClient.selectSquads([...ids], false);
  }

  private hasSelectedMingSquad(): boolean {
    return this.simClient
      .getMetaState()
      .squads.some(
        (s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer && s.aliveCount > 0,
      );
  }

  private selectedHasCavalry(): boolean {
    return this.simClient
      .getMetaState()
      .squads.some(
        (s) =>
          s.selected &&
          s.faction === 'ming' &&
          s.isVanguardPlayer &&
          s.aliveCount > 0 &&
          s.isCavalry,
      );
  }

  private ensureHasSelectedMingSquad(): void {
    if (this.hasSelectedMingSquad()) return;
    this.selectDefaultFrontSquads();
    if (!this.hasSelectedMingSquad()) {
      this.simClient.selectAllMingSquads();
    }
  }

  private checkSelectedAllRoutedAndNotify(): boolean {
    const selected = this.simClient
      .getMetaState()
      .squads.filter(
        (s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer && !s.evacuated && s.aliveCount > 0,
      );
    if (selected.length > 0 && selected.every((s) => s.orderState === 'ROUTED')) {
      this.sound.playCommandReject();
      this.hud.showToast('所选军营已溃散，脱离敌军后方可重整受令', 'warn');
      return true;
    }
    return false;
  }

  private selectAllOfUnitType(unitType: UnitType): void {
    this.sound.unlock();
    const matches = this.simClient
      .getMetaState()
      .squads.filter(
        (s) =>
          s.faction === 'ming' &&
          s.isVanguardPlayer &&
          !s.evacuated &&
          s.aliveCount > 0 &&
          s.unitType === unitType,
      );
    if (matches.length === 0) return;
    this.inspectedEnemySquadId = null;
    this.simClient.selectSquads(
      matches.map((s) => s.id),
      false,
    );
    this.sound.playUnitSelect(matches.length, matches[0].isCavalry);
    this.tutorial.notifyAction('select_squad');
    this.hud.showToast(`已选中同兵种全部 ${matches.length} 营`, 'info');
    this.refreshHudNow();
  }

  private setAttackMoveMode(active: boolean): void {
    this.attackMoveMode = active;
    this.canvas.classList.toggle('cursor-attack-move', active);
    this.refreshHudNow();
  }

  private toggleAttackMoveMode(): void {
    if (!this.hasSelectedMingSquad()) {
      this.sound.playCommandReject();
      this.hud.showToast('请先选中我军方阵再启用推进接敌', 'warn');
      return;
    }
    this.setAttackMoveMode(!this.attackMoveMode);
    if (this.attackMoveMode) {
      this.hud.showToast('推进接敌模式：左键点击目标地面行军并自动迎敌', 'info');
    }
  }

  private toggleLockFormationMode(): void {
    this.lockFormationMode = !this.lockFormationMode;
    this.hud.showToast(
      this.lockFormationMode ? '锁阵推进已开启：保持多营当前相对站位整体移动' : '锁阵推进已关闭',
      'info',
    );
    this.refreshHudNow();
  }

  private toggleWorldBanners(): void {
    this.worldBannersHidden = !this.worldBannersHidden;
    this.hud.showToast(
      this.worldBannersHidden ? '已隐藏悬浮旗牌（按 ~ 恢复）' : '已显示悬浮旗牌',
      'info',
    );
    this.refreshHudNow();
  }

  private handleEscape(): void {
    if (this.hud.isConfirmOpen()) {
      this.hud.closeConfirmModal();
      return;
    }
    if (this.briefingOpen && this.canResumeFromModeSelect) {
      this.resumeFromModeSelect();
      return;
    }
    if (this.tutorial.isActive()) {
      this.tutorial.close('closed', false, true);
      return;
    }
    if (this.attackMoveMode) {
      this.setAttackMoveMode(false);
      return;
    }
    if (this.cameraCtrl.inspectMode) {
      this.exitInspectIfActive();
      return;
    }
    if (this.inspectedEnemySquadId !== null) {
      this.inspectedEnemySquadId = null;
      this.refreshHudNow();
      return;
    }
    if (this.hasSelectedMingSquad()) {
      this.simClient.selectSquads([], false);
      this.refreshHudNow();
    }
  }

  private requestSetTier(tier: PerformanceTier): void {
    const st = this.simClient.getMetaState();
    const scaleChanged = Math.abs(this.simClient.getScaleRatio() - tierToScaleRatio(tier)) > 0.01;
    if (scaleChanged && st.timeSec > 5 && st.outcome === 'ONGOING') {
      const label =
        tier === 'smooth'
          ? '流畅600'
          : tier === 'standard'
            ? '千人1200'
            : tier === 'grand7000'
              ? '大战7000（3000v3000+1000）'
              : '大战2400';
      this.hud.showConfirmModal(
        `切换至【${label}】档位？`,
        '切换同屏兵力规模需要重开当前战局，现有战果将不会保留。',
        '确认切换并重开',
        () => this.setTier(tier, true),
      );
      return;
    }
    this.setTier(tier, true);
  }

  private requestRestartBattle(skipConfirm = false): void {
    const st = this.simClient.getMetaState();
    if (!skipConfirm && st.timeSec > 5 && st.outcome === 'ONGOING') {
      this.hud.showConfirmModal(
        '确认重开本局？',
        '当前战局正在进行中，重开后将重置所有兵力与进度。',
        '确认重开',
        () => this.restartBattle(),
      );
      return;
    }
    this.restartBattle();
  }

  private executeTacticalCommand(cmd: SquadCommand): void {
    this.sound.unlock();
    if (cmd === 'WITHDRAW' && !getScenarioConfig(this.scenario).allowWithdraw) return;
    if (this.checkSelectedAllRoutedAndNotify()) return;
    const hadSel = this.hasSelectedMingSquad();
    this.simClient.issueCommand(cmd);
    this.pulseSelectedSquads(
      cmd === 'HOLD_FORMATION'
        ? 'hold'
        : cmd === 'WITHDRAW'
          ? 'withdraw'
          : cmd === 'ATTACK' || cmd === 'CHARGE'
            ? 'attack'
            : 'move',
    );
    if (hadSel) {
      this.tutorial.notifyAction('tactical_cmd');
      if (cmd === 'ATTACK' || cmd === 'CHARGE') {
        this.tutorial.notifyAction('attack_order');
      }
    }
    this.refreshHudNow();
  }

  private toggleFireAction(): void {
    this.sound.unlock();
    if (this.checkSelectedAllRoutedAndNotify()) return;
    const hadSel = this.hasSelectedMingSquad();
    const enabled = this.simClient.toggleFireAtWill();
    this.sound.playFireToggle(enabled);
    if (hadSel) this.tutorial.notifyAction('tactical_cmd');
    this.refreshHudNow();
  }

  private togglePauseAction(): void {
    this.sound.unlock();
    this.tutorialAutoPaused = false;
    this.simClient.togglePause();
    const st = this.simClient.getMetaState();
    this.tutorial.syncMeta({
      paused: st.paused,
      simSpeed: this.simSpeed,
      scenario: this.scenario,
      captureProgress: st.trainingCampCapture,
    });
    this.refreshHudNow();
  }

  private focusBookmark(which: 'vanguard' | 'fords' | 'camp'): void {
    this.exitInspectIfActive();
    const cfg = getScenarioConfig(this.scenario);
    const bm = cfg.focusBookmarks[which];
    this.cameraCtrl.focusWorld(bm.x, bm.z, cfg.cameraBounds, bm.dist);
    this.tutorial.notifyAction('camera_move');
  }

  private openTutorialMidGame(): void {
    this.sound.unlock();
    if (this.briefingOpen) {
      this.startBattle('tutorial');
      return;
    }
    if (this.tutorial.isActive()) {
      this.tutorial.close('closed', false, true);
      return;
    }
    const st = this.simClient.getMetaState();
    if (st.outcome !== 'ONGOING') {
      return;
    }
    this.exitInspectIfActive();

    const cfg = getScenarioConfig(this.scenario);
    if (cfg.tutorialModeOnF1 === 'steps') {
      if (!st.paused) {
        this.simClient.setPaused(true);
        this.tutorialAutoPaused = true;
      } else {
        this.tutorialAutoPaused = false;
      }
      this.tutorial.start('steps', {
        paused: this.simClient.getMetaState().paused,
        simSpeed: this.simSpeed,
        scenario: this.scenario,
        captureProgress: st.trainingCampCapture,
      });
    } else {
      this.tutorialAutoPaused = false;
      this.tutorial.start('reference', {
        paused: st.paused,
        simSpeed: this.simSpeed,
        scenario: this.scenario,
        captureProgress: 0,
      });
    }
    this.hud.setTutorialActiveState(this.tutorial.isActive());
    this.refreshHudNow();
  }

  private switchScenario(
    nextScenario: ScenarioId,
    opts: { startTutorial?: boolean; showBriefing?: boolean } = {},
  ): void {
    const prevScenario = this.scenario;
    this.bench?.dispose();
    this.bench = null;
    this.tutorial.close('closed', false, false);
    this.tutorialAutoPaused = false;
    this.hud.setTutorialActiveState(false);
    this.exitInspectIfActive();
    this.inspectedEnemySquadId = null;
    this.hoveredSquadId = null;
    this.customControlGroups.clear();
    this.setAttackMoveMode(false);
    this.vfx.setHoveredSquad(null);
    this.vfx.resetTransientState();
    this.vfx.setFormationPreview(false, { x: 0, z: 0 }, { x: 0, z: 0 }, 0);
    this.cameraCtrl.clearShake();
    this.finaleCinematicTimer = 0;
    this.lastSimOutcome = 'ONGOING';
    this.simSpeed = 1;
    this.armyRenderer.resetTransientState();
    this.sound.resetTransientVoices();

    this.simClient.reset(tierToScaleRatio(this.tier), nextScenario);
    if (prevScenario !== nextScenario) {
      this.env.dispose();
      this.scenario = nextScenario;
      this.env = SCENARIO_ENV_BUILDERS[nextScenario](this.scene, this.textures);
      this.events.emit('scenario:changed', { from: prevScenario, to: nextScenario });
    }

    this.selectDefaultFrontSquads();
    const st = this.simClient.getMetaState();
    this.syncObjectiveBaseline(st);
    this.hud.setScenarioMode(nextScenario);
    this.hud.resetVisualCaches();
    this.cameraCtrl.resetToScenario(getScenarioConfig(nextScenario));

    if (opts.showBriefing) {
      this.canResumeFromModeSelect = false;
      this.briefingOpen = true;
      this.hud.showModeSelect(true, false);
      this.simClient.setPaused(true);
    } else {
      this.canResumeFromModeSelect = false;
      this.briefingOpen = false;
      this.hud.showModeSelect(false, false);
      if (opts.startTutorial && nextScenario === 'training') {
        this.simClient.setPaused(true);
        this.tutorialAutoPaused = true;
        this.tutorial.start('steps', {
          paused: true,
          simSpeed: this.simSpeed,
          scenario: nextScenario,
          captureProgress: st.trainingCampCapture,
        });
        this.hud.setTutorialActiveState(this.tutorial.isActive());
      } else {
        this.tutorialAutoPaused = false;
        this.simClient.setPaused(false);
      }
    }

    this.env.setCaptureState?.(st.trainingCampCapture, st.outcome === 'TRAINING_VICTORY');
    this.syncVisuals(this.simClient.getMetaState(), 0.016, true);
    this.renderFrame();
    this.renderDirty = false;
  }

  private syncObjectiveBaseline(state: Omit<SimulationState, 'soldiers'>): void {
    this.prevObjectiveDoneIds.clear();
    for (const obj of state.objectives) {
      if (obj.status === 'done') this.prevObjectiveDoneIds.add(obj.id);
    }
  }

  private openModeSelect(): void {
    this.sound.unlock();
    this.tutorial.close('closed', false, false);
    this.tutorialAutoPaused = false;
    this.hud.setTutorialActiveState(false);
    this.exitInspectIfActive();
    const st = this.simClient.getMetaState();
    const canResume = st.timeSec > 0.5 && st.outcome === 'ONGOING';
    this.canResumeFromModeSelect = canResume;
    this.briefingOpen = true;
    this.simClient.setPaused(true);
    this.hud.showModeSelect(true, canResume);
    this.refreshHudNow();
  }

  private resumeFromModeSelect(): void {
    if (!this.briefingOpen) return;
    this.sound.unlock();
    this.briefingOpen = false;
    this.canResumeFromModeSelect = false;
    this.hud.showModeSelect(false, false);
    this.simClient.setPaused(false);
    this.refreshHudNow();
  }

  private startBattle(mode: 'auto' | 'tutorial' | 'direct' = 'direct'): void {
    const enterTraining = mode === 'tutorial';
    if (!enterTraining && !this.tutorial.hasCompletedBefore()) {
      this.tutorial.markCompletedBefore();
      this.hud.setBriefingTutorialState(true);
    }

    this.sound.unlock();
    this.sound.startAmbience();
    if (enterTraining) {
      this.switchScenario('training', {
        startTutorial: true,
        showBriefing: false,
      });
      return;
    }

    const st = this.simClient.getMetaState();
    if (this.scenario !== 'sarhu' || st.timeSec > 0.5 || st.outcome !== 'ONGOING') {
      this.switchScenario('sarhu', {
        startTutorial: false,
        showBriefing: false,
      });
      this.sound.playBattleStart();
      return;
    }

    this.canResumeFromModeSelect = false;
    this.briefingOpen = false;
    this.hud.showModeSelect(false, false);
    this.sound.playBattleStart();
    this.syncObjectiveBaseline(st);
    this.tutorialAutoPaused = false;
    this.simClient.setPaused(false);
    this.refreshHudNow();
  }

  private pulseSelectedSquads(kind: CommandPulseKind): void {
    const sel = this.simClient
      .getMetaState()
      .squads.filter(
        (s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer && s.aliveCount > 0,
      );
    if (sel.length === 0) return;
    const cx = sel.reduce((sum, s) => sum + s.centerX, 0) / sel.length;
    const cz = sel.reduce((sum, s) => sum + s.centerZ, 0) / sel.length;
    this.vfx.spawnCommandPulse(cx, cz, kind);
  }

  private applyUrlQueryParams(): void {
    const params = new URLSearchParams(window.location.search);
    if (params.get('hud') === '0') {
      this.hudRoot.style.display = 'none';
    }
    const tierParam = params.get('tier');
    if (isValidTier(tierParam) && tierParam !== this.tier) {
      this.setTier(tierParam, true);
    }
    if (params.get('scenario') === 'training') {
      this.switchScenario('training', {
        startTutorial: false,
        showBriefing: false,
      });
    }
    const ffParam = Number(params.get('ff'));
    const overrideFfSec =
      Number.isFinite(ffParam) && ffParam > 0 ? Math.min(180, ffParam) : undefined;
    const shotParam = Number(params.get('shot'));
    if (Number.isInteger(shotParam) && shotParam >= 1 && shotParam <= 5) {
      this.briefingOpen = false;
      this.hud.showBriefing(false);
      this.applyFixedShot(shotParam, overrideFfSec);
      return;
    }
    if (overrideFfSec !== undefined) {
      this.briefingOpen = false;
      this.hud.showBriefing(false);
      window.__SARHU_DEMO__?.fastForward(overrideFfSec);
      return;
    }
    const inspectParam = params.get('inspect');
    if (inspectParam && INSPECT_UNIT_ORDER.includes(inspectParam as UnitType)) {
      this.briefingOpen = false;
      this.hud.showBriefing(false);
      this.toggleInspectMode(inspectParam as UnitType);
      this.simClient.setPaused(true);
      this.syncVisuals(this.simClient.getMetaState(), 0.016, true);
      return;
    }
    if (params.get('bench') === '1') {
      this.briefingOpen = false;
      this.hud.showBriefing(false);
      const benchSecRaw = Number(params.get('benchSec'));
      const benchSec =
        Number.isFinite(benchSecRaw) && benchSecRaw > 0 ? Math.min(300, benchSecRaw) : 60;
      this.startBenchmark(benchSec);
      return;
    }
    if (params.get('pause') === '1') {
      this.briefingOpen = false;
      this.hud.showBriefing(false);
      this.simClient.setPaused(true);
      this.renderDirty = true;
      return;
    }
    if (params.get('tutorial') === '1' && params.get('hud') !== '0') {
      if (this.scenario !== 'training') {
        this.switchScenario('training', {
          startTutorial: true,
          showBriefing: false,
        });
      } else {
        this.briefingOpen = false;
        this.hud.showBriefing(false);
        this.simClient.setPaused(true);
        this.tutorialAutoPaused = true;
        this.tutorial.start('steps', {
          paused: true,
          simSpeed: this.simSpeed,
          scenario: 'training',
          captureProgress: this.simClient.getMetaState().trainingCampCapture,
        });
        this.hud.setTutorialActiveState(true);
      }
      this.renderDirty = true;
      return;
    }
    if (params.get('scenario') === 'training') {
      if (params.get('tutorial') !== '0' && params.get('hud') !== '0') {
        this.simClient.setPaused(true);
        this.tutorialAutoPaused = true;
        this.tutorial.start('steps', {
          paused: true,
          simSpeed: this.simSpeed,
          scenario: 'training',
          captureProgress: this.simClient.getMetaState().trainingCampCapture,
        });
        this.hud.setTutorialActiveState(true);
      } else {
        this.simClient.setPaused(false);
      }
      this.renderDirty = true;
      return;
    }
    if (params.get('hud') !== '0' && params.get('pause') !== '0') {
      this.briefingOpen = true;
      this.simClient.setPaused(true);
      this.hud.showBriefing(true);
    }
    this.renderDirty = true;
  }

  public applyFixedShot(shotIndex: number, overrideFastForwardSec?: number): boolean {
    const preset = getFixedShotPreset(shotIndex);
    if (!preset) return false;
    if (this.scenario !== 'sarhu') {
      this.switchScenario('sarhu', { showBriefing: false });
    }
    const syncClient = this.ensureSyncClient();
    this.tutorial.close('closed', false, false);
    this.tutorialAutoPaused = false;
    this.hud.setTutorialActiveState(false);
    this.briefingOpen = false;
    this.hud.showBriefing(false);
    this.exitInspectIfActive();
    this.inspectedEnemySquadId = null;
    this.hoveredSquadId = null;
    this.customControlGroups.clear();
    this.setAttackMoveMode(false);
    this.vfx.setHoveredSquad(null);
    this.vfx.resetTransientState();
    this.cameraCtrl.clearShake();
    this.finaleCinematicTimer = 0;
    this.lastSimOutcome = 'ONGOING';
    this.simSpeed = 1;
    this.armyRenderer.resetTransientState();
    this.sound.resetTransientVoices();
    syncClient.reset(tierToScaleRatio(this.tier), 'sarhu');
    this.selectDefaultFrontSquads();
    this.hud.resetVisualCaches();
    this.vfx.setFormationPreview(false, { x: 0, z: 0 }, { x: 0, z: 0 }, 0);

    const ffSec = overrideFastForwardSec ?? preset.fastForwardSec;
    if (ffSec > 0) {
      syncClient.fastForward(ffSec);
    }
    const st = syncClient.getFullState();
    const targetPos = preset.resolveTarget?.(st) ?? preset.target;
    this.cameraCtrl.setExplicitPose(
      targetPos.x,
      targetPos.z,
      getScenarioConfig('sarhu').cameraBounds,
      preset.dist,
      preset.yaw,
      preset.pitch,
    );
    syncClient.setPaused(true);
    this.syncObjectiveBaseline(st);
    this.syncVisuals(st, 0.016, true);
    this.renderDirty = true;
    return true;
  }

  private startBenchmark(durationSec: number): void {
    if (this.scenario !== 'sarhu') {
      this.switchScenario('sarhu', { showBriefing: false });
    }
    const syncClient = this.ensureSyncClient();
    this.bench?.dispose();
    this.tutorial.close('closed', false, false);
    this.tutorialAutoPaused = false;
    this.hud.setTutorialActiveState(false);
    this.briefingOpen = false;
    this.hud.showBriefing(false);
    this.exitInspectIfActive();
    this.vfx.resetTransientState();
    this.cameraCtrl.clearShake();
    this.finaleCinematicTimer = 0;
    this.lastSimOutcome = 'ONGOING';
    this.simSpeed = 1;
    this.armyRenderer.resetTransientState();
    this.sound.resetTransientVoices();
    syncClient.reset(tierToScaleRatio(this.tier), 'sarhu');
    this.selectDefaultFrontSquads();
    this.syncObjectiveBaseline(syncClient.getMetaState());
    syncClient.setPaused(false);
    this.hud.resetVisualCaches();
    this.cameraCtrl.resetToScenario(getScenarioConfig('sarhu'));
    this.bench = new BenchmarkController(durationSec, this.tier);
    this.syncVisuals(syncClient.getMetaState(), 0.016, true);
    this.renderDirty = true;
  }

  private cycleInspectUnit(delta: -1 | 1): void {
    const curUnit =
      this.inspectForcedUnitType ?? this.inspectRigState?.unitType ?? INSPECT_UNIT_ORDER[0];
    const idx = INSPECT_UNIT_ORDER.indexOf(curUnit);
    const safeIdx = idx >= 0 ? idx : 0;
    const nextIdx =
      (safeIdx + delta + INSPECT_UNIT_ORDER.length) % INSPECT_UNIT_ORDER.length;
    this.toggleInspectMode(INSPECT_UNIT_ORDER[nextIdx]);
  }

  private applyTierGraphics(tier: PerformanceTier): void {
    this.tier = tier;
    try {
      window.localStorage.setItem(TIER_STORAGE_KEY, tier);
    } catch {
      // ignore
    }

    const shadowsEnabled = tier !== 'smooth';
    this.renderer.shadowMap.enabled = shadowsEnabled;
    this.sunLight.castShadow = shadowsEnabled;
    const targetShadowSize = tier === 'ultra' ? 2048 : 1024;
    if (this.sunLight.shadow.mapSize.x !== targetShadowSize) {
      this.sunLight.shadow.mapSize.set(targetShadowSize, targetShadowSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }
    this.armyRenderer.setCastShadow(tier === 'ultra');
    this.armyRenderer.setLodProfile(tier === 'grand7000' ? 'grand7000' : 'default');
    this.renderer.shadowMap.needsUpdate = true;
    this.cameraCtrl.handleResize(this.renderer, tier, this.dprScale);
  }

  public setTier(tier: PerformanceTier, resetIfScaleChanged = true): void {
    const prevScale = this.simClient.getScaleRatio();
    const nextScale = tierToScaleRatio(tier);
    this.applyTierGraphics(tier);
    this.events.emit('tier:changed', { tier });

    if (resetIfScaleChanged && Math.abs(prevScale - nextScale) > 0.01) {
      this.exitInspectIfActive();
      this.vfx.resetTransientState();
      this.cameraCtrl.clearShake();
      this.armyRenderer.resetTransientState();
      this.sound.resetTransientVoices();
      this.simClient.reset(nextScale, this.scenario);
      this.selectDefaultFrontSquads();
      this.syncObjectiveBaseline(this.simClient.getMetaState());
      if (this.briefingOpen || this.tutorialAutoPaused) {
        this.simClient.setPaused(true);
      }
      this.hud.resetVisualCaches();
      this.vfx.setFormationPreview(false, { x: 0, z: 0 }, { x: 0, z: 0 }, 0);
    }
    const curState = this.simClient.getMetaState();
    this.env.setCaptureState?.(
      curState.trainingCampCapture,
      curState.outcome === 'TRAINING_VICTORY',
    );
    this.syncVisuals(curState, 0.016, true);
    this.renderDirty = true;
  }

  private restartBattle(): void {
    this.sound.unlock();
    this.sound.startAmbience();
    if (this.scenario === 'sarhu') {
      this.sound.playBattleStart();
    }
    this.tutorial.close('closed', false, false);
    this.tutorialAutoPaused = false;
    this.hud.setTutorialActiveState(false);
    this.briefingOpen = false;
    this.hud.showBriefing(false);
    this.exitInspectIfActive();
    this.inspectedEnemySquadId = null;
    this.hoveredSquadId = null;
    this.customControlGroups.clear();
    this.setAttackMoveMode(false);
    this.vfx.setHoveredSquad(null);
    this.vfx.resetTransientState();
    this.cameraCtrl.clearShake();
    this.finaleCinematicTimer = 0;
    this.lastSimOutcome = 'ONGOING';
    this.simSpeed = 1;
    this.armyRenderer.resetTransientState();
    this.sound.resetTransientVoices();
    this.simClient.reset(tierToScaleRatio(this.tier), this.scenario);
    this.selectDefaultFrontSquads();
    const st = this.simClient.getMetaState();
    this.syncObjectiveBaseline(st);
    this.simClient.setPaused(false);
    this.hud.resetVisualCaches();
    this.vfx.setFormationPreview(false, { x: 0, z: 0 }, { x: 0, z: 0 }, 0);
    this.env.setCaptureState?.(0, false);
    this.cameraCtrl.resetToScenario(getScenarioConfig(this.scenario));
    this.syncVisuals(st, 0.016, true);
    this.renderDirty = true;
  }

  private exitInspectIfActive(): void {
    if (!this.cameraCtrl.exitInspect()) return;
    this.inspectForcedUnitType = null;
    if (this.inspectRigState) {
      this.inspectRigState.rig.root.visible = false;
    }
    this.hud.setInspectState(false);
  }

  private pickInspectFromBuffer(
    state: Omit<SimulationState, 'soldiers'>,
    buf: SoldierRenderBuffer,
    preferredUnitType: UnitType | null,
    forcedKeyIdx: number | null = null,
  ): InspectPick | null {
    const selectedSquad = state.squads.find((s) => s.selected && s.aliveCount > 0);
    const floats = buf.floats;
    const flags = buf.flags;
    const keyIndices = buf.soldierIndices;
    const sqIdxs = buf.squadIndices;

    let chosenSlot = -1;
    let firstAliveSlot = -1;
    let selectedSlot = -1;
    let unitTypeSlot = -1;

    for (let i = 0; i < buf.count; i++) {
      const fl = flags[i];
      if (!decodeAlive(fl)) continue;
      if (firstAliveSlot < 0) firstAliveSlot = i;

      if (forcedKeyIdx !== null && keyIndices[i] === forcedKeyIdx) {
        chosenSlot = i;
        break;
      }

      const uType = UNIT_TYPE_LIST[decodeUnitTypeIndex(fl)];
      if (preferredUnitType && uType === preferredUnitType && unitTypeSlot < 0) {
        unitTypeSlot = i;
      }
      const sq = state.squads[sqIdxs[i]];
      if (selectedSquad && sq && sq.id === selectedSquad.id && selectedSlot < 0) {
        selectedSlot = i;
      }
    }

    if (chosenSlot < 0) {
      chosenSlot =
        unitTypeSlot >= 0
          ? unitTypeSlot
          : selectedSlot >= 0
            ? selectedSlot
            : firstAliveSlot;
    }
    if (chosenSlot < 0) return null;

    const fl = flags[chosenSlot];
    const fBase = chosenSlot * SOLDIER_FLOAT_STRIDE;
    const sq = state.squads[sqIdxs[chosenSlot]];
    const keyIdx = keyIndices[chosenSlot];

    const snap = this.inspectSnapScratch;
    snap.id = `s-${keyIdx}`;
    snap.squadId = sq ? sq.id : '';
    snap.faction = decodeFaction(fl);
    snap.unitType = UNIT_TYPE_LIST[decodeUnitTypeIndex(fl)] ?? 'ming_spearman';
    snap.x = floats[fBase];
    snap.y = floats[fBase + 1];
    snap.z = floats[fBase + 2];
    snap.facing = floats[fBase + 3];
    snap.alive = true;
    snap.hpRatio = 1;
    snap.anim = ANIM_STATE_LIST[decodeAnimIndex(fl)] ?? 'idle';
    snap.animTime = floats[fBase + 4];
    snap.hitRecoil = floats[fBase + 5];
    snap.speedRatio =
      snap.anim === 'march' ||
      snap.anim === 'charge' ||
      snap.anim === 'rout' ||
      (snap.unitType === 'laterjin_cavalry' &&
        (snap.anim === 'aim' || snap.anim === 'fire' || snap.anim === 'reload'))
        ? 1
        : 0;
    snap.weaponState = decodeWeaponState(fl);
    snap.attackVariant = decodeAttackVariant(fl);
    snap.upperYawRad = decodeUpperYawRad(fl);
    snap.hitFlash = decodeHitFlash(fl);

    return { keyIdx, snapshot: snap };
  }

  private toggleInspectMode(forcedUnitType: UnitType | null = null): boolean {
    if (!forcedUnitType && this.cameraCtrl.inspectMode) {
      this.exitInspectIfActive();
      return false;
    }

    const state = this.simClient.getMetaState();
    const pick = this.pickInspectFromBuffer(
      state,
      this.simClient.getRenderBuffer(),
      forcedUnitType,
    );
    if (!pick) return false;

    const hero = pick.snapshot;
    this.inspectForcedUnitType = forcedUnitType ?? hero.unitType;
    this.ensureInspectHeroRig(hero.unitType, pick.keyIdx);
    this.cameraCtrl.enterInspect(
      hero.x,
      hero.y,
      hero.z,
      hero.facing,
      hero.unitType.endsWith('_cavalry'),
    );
    this.hud.setInspectState(true, hero.unitType);
    this.syncVisuals(state, 0.016, true);
    return true;
  }

  private ensureInspectHeroRig(unitType: UnitType, keyIdx: number): InspectRigState {
    if (!this.inspectRigState || this.inspectRigState.unitType !== unitType) {
      if (this.inspectRigState) {
        this.inspectGroup.remove(this.inspectRigState.rig.root);
      }
      const rig = createSoldierRig(unitType, 17, this.textures, 'high');
      rig.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = this.tier !== 'smooth';
          obj.receiveShadow = true;
        }
      });
      this.inspectGroup.add(rig.root);
      this.inspectRigState = { unitType, keyIdx, rig };
    } else {
      this.inspectRigState.keyIdx = keyIdx;
    }
    this.inspectRigState.rig.root.visible = true;
    return this.inspectRigState;
  }

  private renderFrame(): void {
    this.cameraCtrl.renderWithPost(() => {
      this.postPipeline.render();
    });
  }

  private cycleSimSpeed(dir: 1 | -1 = 1): void {
    const order: readonly (1 | 2 | 4)[] = [1, 2, 4];
    const idx = order.indexOf(this.simSpeed);
    const nextIdx =
      dir > 0 ? (idx + 1) % order.length : Math.max(0, idx - 1);
    this.simSpeed = order[nextIdx];
    const curSt = this.simClient.getMetaState();
    this.tutorial.syncMeta({
      paused: curSt.paused,
      simSpeed: this.simSpeed,
      scenario: this.scenario,
      captureProgress: curSt.trainingCampCapture,
    });
    this.refreshHudNow();
  }

  private syncVisuals(
    state: Omit<SimulationState, 'soldiers'>,
    dt: number,
    forceHud = false,
    substepEvents?: BattleEvent[],
  ): void {
    this.env.update(state.timeSec);
    this.env.setCaptureState?.(
      state.trainingCampCapture,
      state.outcome === 'TRAINING_VICTORY',
    );
    this.env.applyStageAtmosphere(
      state.battleStage,
      state.windSandIntensity,
      state.nightTorchIntensity,
      {
        scene: this.scene,
        skyUpdater: this.skyHandle.applyAtmosphere,
        setNightGradeMix: (m) => this.postPipeline.setNightMix(m),
        baseEnvIntensity: this.baseEnvIntensity,
        sunLight: this.sunLight,
        hemiLight: this.hemiLight,
        rimLight: this.rimLight,
      },
    );

    const renderBuf = this.simClient.getRenderBuffer();
    let hiddenSoldierKeyIdx = -1;

    if (this.cameraCtrl.inspectMode) {
      const pick = this.pickInspectFromBuffer(
        state,
        renderBuf,
        this.inspectForcedUnitType,
        this.inspectRigState?.keyIdx ?? null,
      );
      if (pick) {
        const rigState = this.ensureInspectHeroRig(pick.snapshot.unitType, pick.keyIdx);
        updateSoldierRig(rigState.rig, pick.snapshot, dt);
        hiddenSoldierKeyIdx = pick.keyIdx;
        this.cameraCtrl.followInspectTarget(
          pick.snapshot.x,
          pick.snapshot.y,
          pick.snapshot.z,
        );
      } else if (this.inspectRigState) {
        this.inspectRigState.rig.root.visible = false;
      }
    } else if (this.inspectRigState) {
      this.inspectRigState.rig.root.visible = false;
    }

    const events = substepEvents ?? state.events;
    this.armyRenderer.updateFromBuffer(
      renderBuf,
      hiddenSoldierKeyIdx,
      dt,
      state.timeSec,
      this.camera,
      this.simClient.getPrevRenderBuffer(),
      this.simClient.getRenderAlpha(),
    );
    this.vfx.spawnFromEvents(events, this.camera.position);
    this.vfx.update(dt, state, this.camera.position);

    if (!state.paused && events.length > 0 && !this.cameraCtrl.inspectMode) {
      for (const ev of events) {
        if (ev.type === 'matchlock_volley' || ev.type === 'cavalry_charge') {
          const dist = Math.hypot(
            ev.x - this.camera.position.x,
            ev.z - this.camera.position.z,
          );
          if (dist < 95) {
            this.cameraCtrl.triggerShake(
              ev.type === 'cavalry_charge' ? 0.34 : 0.24,
              0.16,
            );
          }
        }
      }
    }

    this.sound.updateListener(
      this.cameraCtrl.target.x,
      this.cameraCtrl.target.z,
      this.cameraCtrl.yaw,
      this.cameraCtrl.dist,
    );
    this.sound.setWindIntensity(state.windSandIntensity);
    this.sound.updateBattlefieldBeds(dt, state, renderBuf);
    this.sound.playEvents(events);

    if (!state.paused && !this.briefingOpen && state.timeSec > 0.1) {
      let playedObjectiveBell = false;
      for (const obj of state.objectives) {
        if (obj.status === 'done' && !this.prevObjectiveDoneIds.has(obj.id)) {
          this.prevObjectiveDoneIds.add(obj.id);
          if (!playedObjectiveBell) {
            this.sound.playObjectiveComplete();
            playedObjectiveBell = true;
          }
        }
      }
    }

    const inspectedEnemy = this.inspectedEnemySquadId
      ? state.squads.find(
          (s) => s.id === this.inspectedEnemySquadId && !s.evacuated && s.aliveCount > 0,
        ) ?? null
      : null;

    this.hud.update(
      state,
      this.camera,
      {
        fps: this.fpsAvg,
        tier: this.tier,
        simSpeed: this.simSpeed,
        inspectedEnemy,
        finaleActive: this.finaleCinematicTimer > 0,
        inspectMode: this.cameraCtrl.inspectMode,
        hoveredSquadId: this.hoveredSquadId,
        attackMoveMode: this.attackMoveMode,
        lockFormationMode: this.lockFormationMode,
        worldBannersHidden: this.worldBannersHidden,
      },
      forceHud,
    );
    this.tutorial.syncMeta({
      paused: state.paused,
      simSpeed: this.simSpeed,
      scenario: state.scenario,
      captureProgress: state.trainingCampCapture,
    });
  }

  private refreshHudNow(): void {
    this.renderDirty = true;
    const state = this.simClient.getMetaState();
    const inspectedEnemy = this.inspectedEnemySquadId
      ? state.squads.find(
          (s) => s.id === this.inspectedEnemySquadId && !s.evacuated && s.aliveCount > 0,
        ) ?? null
      : null;
    this.hud.update(
      state,
      this.camera,
      {
        fps: this.fpsAvg,
        tier: this.tier,
        simSpeed: this.simSpeed,
        inspectedEnemy,
        finaleActive: this.finaleCinematicTimer > 0,
        inspectMode: this.cameraCtrl.inspectMode,
        hoveredSquadId: this.hoveredSquadId,
        attackMoveMode: this.attackMoveMode,
        lockFormationMode: this.lockFormationMode,
        worldBannersHidden: this.worldBannersHidden,
      },
      true,
    );
    this.tutorial.syncMeta({
      paused: state.paused,
      simSpeed: this.simSpeed,
      scenario: state.scenario,
      captureProgress: state.trainingCampCapture,
    });
  }

  private loop = (now: number): void => {
    this.rafId = window.requestAnimationFrame(this.loop);
    const rawDt = (now - this.lastFrameTime) / 1000;
    this.lastFrameTime = now;

    if (rawDt > 0.002 && rawDt < 0.25) {
      const instFps = 1 / rawDt;
      this.fpsAvg = this.fpsAvg * 0.9 + instFps * 0.1;
    }

    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    this.cameraCtrl.updateShake(dt);

    if (this.finaleCinematicTimer > 0) {
      this.finaleCinematicTimer = Math.max(0, this.finaleCinematicTimer - dt);
      const cf = WORLD.confluenceCenter;
      this.cameraCtrl.stepFinaleOrbit(dt, cf.x, cf.z);
      const state = this.simClient.getMetaState();
      this.syncVisuals(state, dt, this.finaleCinematicTimer <= 0);
      this.renderFrame();
      this.renderDirty = false;
      return;
    }

    const camStep = this.cameraCtrl.updateKeyboardControls(
      this.inputCtrl.keysDown,
      dt,
      getScenarioConfig(this.scenario).cameraBounds,
    );
    const camMoved = this.cameraCtrl.updateSmooth(dt);
    if (camStep.rotatedRad > 0) {
      this.tutorialRotAccum += camStep.rotatedRad;
      if (this.tutorialRotAccum >= 0.12) {
        this.tutorialRotAccum = 0;
        this.tutorial.notifyAction('camera_zoom_or_rotate');
      }
    }
    if (camStep.pannedDist > 0) {
      this.tutorialPanAccum += camStep.pannedDist;
      if (this.tutorialPanAccum >= 6.0) {
        this.tutorialPanAccum = 0;
        this.tutorial.notifyAction('camera_move');
      }
    }

    const stepped = this.simClient.tick(dt, this.simSpeed);
    const state = this.simClient.getMetaState();

    if (state.paused && !stepped && !this.renderDirty && !camMoved) {
      return;
    }

    this.substepEventsScratch.length = 0;
    this.simClient.drainEvents(this.substepEventsScratch);

    if (
      this.lastSimOutcome === 'ONGOING' &&
      state.outcome === 'OVERRUN' &&
      getScenarioConfig(this.scenario).useFinaleCinematic
    ) {
      this.finaleCinematicTimer = 4.5;
    }
    const outcomeChanged = state.outcome !== this.lastSimOutcome;
    if (outcomeChanged && state.outcome !== 'ONGOING') {
      this.events.emit('outcome:changed', {
        scenario: this.scenario,
        outcome: state.outcome,
      });
      this.sound.playOutcomeStinger(state.outcome);
      if (state.outcome === 'TRAINING_VICTORY') {
        this.tutorial.markCompletedBefore();
        this.hud.setBriefingTutorialState(true);
      }
      if (this.tutorial.isActive()) {
        this.tutorial.close(
          state.outcome === 'TRAINING_VICTORY' ? 'finished' : 'closed',
          false,
          false,
        );
        this.tutorialAutoPaused = false;
        this.hud.setTutorialActiveState(false);
      }
    }
    this.lastSimOutcome = state.outcome;

    const renderT0 = performance.now();
    const visualDt = state.paused ? 0 : Math.min(0.16, dt * this.simSpeed);
    this.syncVisuals(state, visualDt, outcomeChanged, this.substepEventsScratch);
    this.renderFrame();
    const renderMs = performance.now() - renderT0;
    this.renderDirty = false;

    if (this.bench && !this.bench.isDone() && !state.paused) {
      const benchDt = Math.max(0.0005, Math.min(rawDt, 2.0));
      const lod = this.armyRenderer.getLodStats();
      const extraLine =
        `DC=${this.renderer.info.render.calls} tris=${(this.renderer.info.render.triangles / 1000).toFixed(0)}k ` +
        `LOD=${lod.lod0}/${lod.lod1}/${lod.lod2} cull=${lod.culled} u=${this.simClient.getRenderBuffer().count} ` +
        `dpr=${this.renderer.getPixelRatio().toFixed(2)}`;
      if (this.bench.recordFrame(benchDt, this.simClient.getLastSimMs(), renderMs, this.tier, extraLine)) {
        this.simClient.setPaused(true);
        this.refreshHudNow();
      }
    }

    if (!this.disableDrs && !state.paused && !this.cameraCtrl.inspectMode && !this.bench) {
      const frameMs = rawDt * 1000;
      if (frameMs > 16.2) {
        this.drsHighMsFrames++;
        this.drsLowMsFrames = 0;
        if (this.drsHighMsFrames >= 24 && this.dprScale > 0.72) {
          this.drsHighMsFrames = 0;
          this.dprScale = Math.max(0.72, Math.round((this.dprScale - 0.08) * 100) / 100);
          this.cameraCtrl.handleResize(this.renderer, this.tier, this.dprScale);
        }
      } else if (frameMs < 11.5) {
        this.drsLowMsFrames++;
        this.drsHighMsFrames = 0;
        if (this.drsLowMsFrames >= 75 && this.dprScale < 1.0) {
          this.drsLowMsFrames = 0;
          this.dprScale = Math.min(1.0, Math.round((this.dprScale + 0.06) * 100) / 100);
          this.cameraCtrl.handleResize(this.renderer, this.tier, this.dprScale);
        }
      } else {
        this.drsHighMsFrames = 0;
        this.drsLowMsFrames = 0;
      }
    }
  };

  private installDebugApi(): void {
    window.__SARHU_DEMO__ = {
      getState: () => this.simClient.getFullState(),
      getFps: () => Math.round(this.fpsAvg * 10) / 10,
      getTier: () => this.tier,
      setTier: (tier: PerformanceTier) => this.setTier(tier, true),
      setCamera: (x: number, z: number, dist?: number, yaw?: number, pitch?: number) => {
        this.exitInspectIfActive();
        this.cameraCtrl.setExplicitPose(
          x,
          z,
          getScenarioConfig(this.scenario).cameraBounds,
          dist,
          yaw,
          pitch,
        );
      },
      setInspectUnit: (unitType: UnitType | null) => {
        if (unitType === null) {
          this.exitInspectIfActive();
          return false;
        }
        return this.toggleInspectMode(unitType);
      },
      selectAllVanguard: () => {
        this.simClient.selectAllMingSquads();
        this.refreshHudNow();
      },
      setFormationShape: (shape: FormationShape) => {
        this.simClient.setFormationShape(shape);
        this.refreshHudNow();
      },
      toggleFireAtWill: () => {
        const next = this.simClient.toggleFireAtWill();
        this.refreshHudNow();
        return next;
      },
      issueAttackSquad: (targetSquadId: string, forceCharge = false) => {
        this.simClient.issueAttackSquad(targetSquadId, forceCharge);
        this.refreshHudNow();
      },
      issueCharge: () => {
        this.simClient.issueCommand('CHARGE');
        this.refreshHudNow();
      },
      fastForward: (seconds: number) => {
        const syncClient = this.ensureSyncClient();
        const st = syncClient.fastForward(seconds);
        this.finaleCinematicTimer = 0;
        this.lastSimOutcome = st.outcome;
        this.syncObjectiveBaseline(st);
        this.syncVisuals(st, 0.05, true);
        this.renderFrame();
        this.renderDirty = false;
        return st;
      },
      setPaused: (paused: boolean) => {
        this.simClient.setPaused(paused);
        this.refreshHudNow();
      },
      setSimSpeed: (speed: 1 | 2 | 4) => {
        this.simSpeed = speed === 2 || speed === 4 ? speed : 1;
        this.refreshHudNow();
      },
      getSimSpeed: () => this.simSpeed,
      restart: () => {
        this.restartBattle();
      },
      goToShot: (shotIndex: number) => this.applyFixedShot(shotIndex),
      getBenchResult: () => (this.bench ? this.bench.getResult() : null),
      getAudioStatus: () => this.sound.getStatus(),
      startTutorial: (mode: Exclude<TutorialMode, 'hidden'> = 'steps') => {
        if (mode === 'steps' && this.scenario !== 'training') {
          this.switchScenario('training', {
            startTutorial: true,
            showBriefing: false,
          });
          return;
        }
        this.briefingOpen = false;
        this.hud.showBriefing(false);
        this.exitInspectIfActive();
        const st = this.simClient.getMetaState();
        this.tutorial.start(mode, {
          paused: st.paused,
          simSpeed: this.simSpeed,
          scenario: this.scenario,
          captureProgress: st.trainingCampCapture,
        });
        this.hud.setTutorialActiveState(this.tutorial.isActive());
        this.refreshHudNow();
      },
      stopTutorial: () => {
        this.tutorial.close('closed', false, true);
      },
      getTutorialState: () => this.tutorial.getSnapshot(),
      getScenario: () => this.scenario,
      switchScenario: (scenario: ScenarioId, startTutorial = false) => {
        this.switchScenario(scenario, {
          startTutorial,
          showBriefing: false,
        });
      },
      getSimMode: () => this.simClient.mode,
      getRenderStats: () => ({
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        ...this.armyRenderer.getLodStats(),
        dpr: Math.round(this.renderer.getPixelRatio() * 100) / 100,
        simHz: 20,
      }),
    };
  }
}

new SarhuBattleApp();
