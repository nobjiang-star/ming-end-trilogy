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
import {
  TRAINING_WORLD,
  WORLD,
  sampleTerrainHeight,
  setActiveScenario,
  type BattleEvent,
  type FormationShape,
  type PerformanceTier,
  type ScenarioId,
  type SimulationState,
  type SoldierSnapshot,
  type SquadCommand,
  type SquadSnapshot,
  type UnitType,
  type Vec2,
} from './shared/contracts';
import { invalidateTerrainCache } from './sim/formations';
import { BattleSimulation } from './sim/simulation';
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

function isValidTier(raw: string | null): raw is PerformanceTier {
  return raw === 'smooth' || raw === 'standard' || raw === 'ultra';
}

function detectInitialTier(): PerformanceTier {
  try {
    const saved = window.localStorage.getItem(TIER_STORAGE_KEY);
    if (isValidTier(saved)) return saved;
  } catch {
    // 忽略隐私模式或受限环境下的 localStorage 异常
  }
  const cores = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency || 4) : 4;
  return cores <= 2 ? 'smooth' : 'standard';
}

function tierToScaleRatio(tier: PerformanceTier): number {
  return tier === 'smooth' ? 0.25 : tier === 'standard' ? 0.5 : 1.0;
}

interface InspectRigState {
  unitType: UnitType;
  soldierId: string;
  rig: SoldierRig;
}

const SHAPE_CYCLE_ORDER: readonly FormationShape[] = ['line', 'dense', 'loose', 'special'];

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
  private readonly disableGtao: boolean;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;

  private readonly shadowBasisUp = new THREE.Vector3(0, 1, 0);
  private readonly shadowRight = new THREE.Vector3();
  private readonly shadowUp = new THREE.Vector3();
  private readonly shadowTargetSnapped = new THREE.Vector3();

  private readonly textures: AssetTextureSet;
  private env: BattlefieldEnv;
  private scenario: ScenarioId = 'sarhu';
  private readonly armyRenderer: InstancedArmyRenderer;
  private readonly inspectGroup = new THREE.Group();
  private inspectRigState: InspectRigState | null = null;
  private inspectForcedUnitType: UnitType | null = null;

  private readonly vfx: BattleVfxManager;
  private readonly sound: BattleSoundEngine;
  private readonly sim: BattleSimulation;
  private readonly hud: HudController;
  private readonly tutorial: TutorialController;

  private tier: PerformanceTier;
  private fpsAvg = 60;
  private bench: BenchmarkController | null = null;

  // 摄像机轨道控制状态（开局聚焦东半岛杜松先锋与吉林崖对峙前线）
  private camTarget = new THREE.Vector3(64, sampleTerrainHeight(64, -12), -12);
  private camDist = 64;
  private camYaw = -0.58;
  private camPitch = 0.56;
  private inspectMode = false;
  private savedCamState = {
    x: 64,
    z: -12,
    dist: 64,
    yaw: -0.58,
    pitch: 0.56,
  };

  // 键鼠交互、开局简报、微震动与终局运镜状态
  private readonly keysDown = new Set<string>();
  private pointerMode: 'none' | 'left' | 'right' | 'middle' | 'orbit' = 'none';
  private pointerStartX = 0;
  private pointerStartY = 0;
  private pointerLastX = 0;
  private pointerLastY = 0;
  private pointerMovedDist = 0;
  private rightDragStartWorld: Vec2 | null = null;
  private rightDragLineActive = false;
  private lastDigitKey = '';
  private lastDigitTime = 0;
  private hoveredSquad: SquadSnapshot | null = null;
  private inspectedEnemySquadId: string | null = null;
  private lastHoverCheckMs = 0;
  private finaleCinematicTimer = 0;
  private lastSimOutcome: SimulationState['outcome'] = 'ONGOING';
  private readonly prevObjectiveDoneIds = new Set<string>();
  private simSpeed: 1 | 2 | 4 = 1;
  private readonly substepEventsScratch: BattleEvent[] = [];
  private briefingOpen = false;
  private tutorialAutoPaused = false;
  private tutorialPanAccum = 0;
  private tutorialRotAccum = 0;
  private suppressAutoTutorial = false;
  private shakeTimeLeft = 0;
  private shakeIntensity = 0;

  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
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
    this.disableGtao = initParams.get('gtao') !== '1';
    this.tier = detectInitialTier();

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

    // 2. 场景与初春阴天雪野 IBL + 低角度晨光 + 河谷高度雾
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#b5c0ca');
    this.scene.fog = new THREE.FogExp2(0xb5c0ca, 0.002);

    this.camera = new THREE.PerspectiveCamera(
      44,
      Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight),
      0.4,
      900,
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
    this.sunLight.position.copy(this.camTarget).addScaledVector(MORNING_SUN_DIR, 190);
    this.sunLight.castShadow = this.tier !== 'smooth';
    const initShadowRes = this.tier === 'ultra' ? 2048 : 1024;
    this.sunLight.shadow.mapSize.set(initShadowRes, initShadowRes);
    this.sunLight.shadow.camera.left = -70;
    this.sunLight.shadow.camera.right = 70;
    this.sunLight.shadow.camera.top = 70;
    this.sunLight.shadow.camera.bottom = -70;
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 420;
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

    // 3. 贴图、地形、42 批次实例化大军、特效与音效
    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.textures = getAssetTextures(maxAniso);
    this.env = buildBattlefieldEnvironment(this.scene, this.textures);
    this.armyRenderer = new InstancedArmyRenderer(this.textures);
    this.scene.add(this.armyRenderer.group);
    this.inspectGroup.name = 'inspect_hero_layer';
    this.scene.add(this.inspectGroup);

    this.vfx = new BattleVfxManager(this.scene, this.textures);
    this.sound = new BattleSoundEngine();

    // 4. 仿真引擎 & HUD
    this.sim = new BattleSimulation(undefined, tierToScaleRatio(this.tier));
    this.selectDefaultFrontSquads();
    this.hud = new HudController(this.hudRoot, {
      onSelectSquad: (id, additive) => {
        this.sound.unlock();
        this.inspectedEnemySquadId = null;
        this.sim.selectSquads([id], additive);
        const sq = this.sim.getState().squads.find((s) => s.id === id);
        if (sq) {
          this.sound.playUnitSelect(1, sq.isCavalry);
          if (!additive) {
            this.focusWorld(sq.centerX, sq.centerZ, Math.min(this.camDist, 72));
          }
        }
        this.tutorial.notifyAction('select_squad');
        this.refreshHudNow();
      },
      onSelectAllVanguard: () => {
        this.sound.unlock();
        this.inspectedEnemySquadId = null;
        this.sim.selectAllMingSquads();
        const selCount = this.sim
          .getState()
          .squads.filter((s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer).length;
        this.sound.playUnitSelect(Math.max(1, selCount), false);
        this.tutorial.notifyAction('select_squad');
        this.refreshHudNow();
      },
      onCommand: (cmd: SquadCommand) => {
        this.sound.unlock();
        const hadSel = this.hasSelectedMingSquad();
        this.sim.issueCommand(cmd);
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
      },
      onSetFormationShape: (shape: FormationShape) => {
        this.sound.unlock();
        const hadSel = this.hasSelectedMingSquad();
        this.sim.setFormationShape(shape);
        this.sound.playFormationSwitch(shape);
        this.pulseSelectedSquads('hold');
        if (hadSel) {
          this.tutorial.notifyAction('formation_shape');
        }
        this.refreshHudNow();
      },
      onToggleFireAtWill: () => {
        this.sound.unlock();
        const hadSel = this.hasSelectedMingSquad();
        const enabled = this.sim.toggleFireAtWill();
        this.sound.playFireToggle(enabled);
        if (hadSel) {
          this.tutorial.notifyAction('tactical_cmd');
        }
        this.refreshHudNow();
      },
      onTogglePause: () => {
        if (this.briefingOpen) {
          this.startBattle('auto');
          return;
        }
        this.sound.unlock();
        this.tutorialAutoPaused = false;
        this.sim.togglePause();
        const st = this.sim.getState();
        this.tutorial.syncMeta({
          paused: st.paused,
          simSpeed: this.simSpeed,
          scenario: this.scenario,
          captureProgress: st.trainingCampCapture,
        });
        this.refreshHudNow();
      },
      onCycleSimSpeed: () => {
        this.sound.unlock();
        this.cycleSimSpeed(1);
      },
      onStartBattle: () => {
        this.startBattle('auto');
      },
      onStartBattleAlt: () => {
        this.startBattle(this.tutorial.hasCompletedBefore() ? 'tutorial' : 'direct');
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
        if (!this.hasSelectedMingSquad()) {
          this.selectDefaultFrontSquads();
        }
        this.sim.issueAttackSquad(enemySquadId);
        const enemy = this.sim.getState().squads.find((s) => s.id === enemySquadId);
        if (enemy) {
          this.vfx.spawnCommandPulse(enemy.centerX, enemy.centerZ, 'attack');
        }
        this.tutorial.notifyAction('attack_order');
        this.refreshHudNow();
      },
      onInspectEnemy: (enemySquadId) => {
        this.sound.unlock();
        if (enemySquadId) {
          this.sim.selectSquads([], false);
          this.inspectedEnemySquadId = enemySquadId;
          const sq = this.sim.getState().squads.find((s) => s.id === enemySquadId);
          if (sq) {
            this.focusWorld(sq.centerX, sq.centerZ, Math.min(this.camDist, 72));
          }
        } else {
          this.inspectedEnemySquadId = null;
        }
        this.refreshHudNow();
      },
      onRestart: () => {
        this.restartBattle();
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
        this.exitInspectIfActive();
        if (this.scenario === 'training') {
          this.focusWorld(
            TRAINING_WORLD.mingSpawnCenter.x,
            TRAINING_WORLD.mingSpawnCenter.z,
            64,
          );
        } else {
          this.focusWorld(64, -12, 68);
        }
        this.tutorial.notifyAction('camera_move');
      },
      onFocusFords: () => {
        this.exitInspectIfActive();
        if (this.scenario === 'training') {
          this.focusWorld(
            TRAINING_WORLD.enemyCampCenter.x,
            TRAINING_WORLD.enemyCampCenter.z,
            64,
          );
        } else {
          this.focusWorld(-10, 8, 96);
        }
        this.tutorial.notifyAction('camera_move');
      },
      onFocusCamp: () => {
        this.exitInspectIfActive();
        if (this.scenario === 'training') {
          this.focusWorld(
            TRAINING_WORLD.mingBaseCenter.x,
            TRAINING_WORLD.mingBaseCenter.z,
            68,
          );
        } else {
          this.focusWorld(WORLD.campCenter.x, WORLD.campCenter.z, 86);
        }
        this.tutorial.notifyAction('camera_move');
      },
      onSetTier: (tier) => {
        this.setTier(tier, true);
      },
      onMinimapNavigate: (wx, wz) => {
        this.exitInspectIfActive();
        this.focusWorld(wx, wz);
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
          if (this.tutorialAutoPaused && this.sim.getState().paused) {
            this.sim.setPaused(false);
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
          if (this.sim.getState().paused) {
            this.sim.setPaused(false);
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
    this.hud.setScenarioMode(this.scenario);
    this.hud.setBriefingTutorialState(this.tutorial.hasCompletedBefore());

    // 应用初始性能档位但不重复 reset
    this.applyTierGraphics(this.tier);
    this.onResize();
    this.updateCameraTransform();
    this.bindInputListeners();
    this.installDebugApi();

    // 首帧同步场景、实例化单位与 HUD，并支持可选 URL 参数（?tier=&ff=&inspect=&pause=&shot=&bench=）
    this.applyUrlQueryParams();
    this.syncVisuals(this.sim.getState(), 0.016, true);
    this.renderFrame();
    this.renderDirty = false;

    this.lastFrameTime = performance.now();
    this.loop(this.lastFrameTime);
  }

  private selectDefaultFrontSquads(): void {
    if (this.scenario === 'training') {
      this.sim.selectSquads(['train-spear', 'train-shield'], false);
    } else {
      this.sim.selectSquads(['ming-spear-1', 'ming-spear-2', 'ming-shield-1'], false);
    }
  }

  private getCameraBounds(): { maxX: number; maxZ: number } {
    return this.scenario === 'training'
      ? { maxX: 92, maxZ: 70 }
      : { maxX: 162, maxZ: 162 };
  }

  private resetCameraToScenarioDefault(): void {
    if (this.scenario === 'training') {
      const p = TRAINING_WORLD.mingSpawnCenter;
      this.camTarget.set(p.x + 12, sampleTerrainHeight(p.x + 12, p.z), p.z);
      this.camDist = 66;
      this.camYaw = -1.28;
      this.camPitch = 0.54;
    } else {
      this.camTarget.set(64, sampleTerrainHeight(64, -12), -12);
      this.camDist = 64;
      this.camYaw = -0.58;
      this.camPitch = 0.56;
    }
    this.updateCameraTransform();
  }

  private switchScenario(
    nextScenario: ScenarioId,
    opts: { startTutorial?: boolean; showBriefing?: boolean } = {},
  ): void {
    this.bench?.dispose();
    this.bench = null;
    this.tutorial.close('closed', false, false);
    this.tutorialAutoPaused = false;
    this.hud.setTutorialActiveState(false);
    this.exitInspectIfActive();
    this.inspectedEnemySquadId = null;
    this.hoveredSquad = null;
    this.vfx.setHoveredSquad(null);
    this.vfx.resetTransientState();
    this.vfx.setFormationPreview(false, { x: 0, z: 0 }, { x: 0, z: 0 }, 0);
    this.shakeTimeLeft = 0;
    this.finaleCinematicTimer = 0;
    this.lastSimOutcome = 'ONGOING';
    this.simSpeed = 1;
    this.armyRenderer.resetTransientState();

    if (this.scenario !== nextScenario) {
      this.env.dispose();
      this.scenario = nextScenario;
      setActiveScenario(nextScenario);
      invalidateTerrainCache();
      this.env =
        nextScenario === 'training'
          ? buildTrainingEnvironment(this.scene, this.textures)
          : buildBattlefieldEnvironment(this.scene, this.textures);
    } else {
      setActiveScenario(nextScenario);
      invalidateTerrainCache();
    }

    this.sim.reset(tierToScaleRatio(this.tier), nextScenario);
    this.selectDefaultFrontSquads();
    const st = this.sim.getState();
    this.syncObjectiveBaseline(st);
    this.hud.setScenarioMode(nextScenario);
    this.hud.resetVisualCaches();
    this.resetCameraToScenarioDefault();

    if (opts.showBriefing) {
      this.briefingOpen = true;
      this.hud.showBriefing(true);
      this.sim.setPaused(true);
    } else {
      this.briefingOpen = false;
      this.hud.showBriefing(false);
      if (opts.startTutorial && nextScenario === 'training') {
        this.sim.setPaused(true);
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
        this.sim.setPaused(false);
      }
    }

    this.env.setCaptureState?.(st.trainingCampCapture, st.outcome === 'TRAINING_VICTORY');
    this.syncVisuals(this.sim.getState(), 0.016, true);
    this.renderFrame();
    this.renderDirty = false;
  }

  private hasSelectedMingSquad(): boolean {
    return this.sim
      .getState()
      .squads.some(
        (s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer && s.aliveCount > 0,
      );
  }

  private ensureHasSelectedMingSquad(): void {
    if (this.hasSelectedMingSquad()) return;
    this.selectDefaultFrontSquads();
    if (!this.hasSelectedMingSquad()) {
      this.sim.selectAllMingSquads();
    }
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
    if (this.sim.getState().outcome !== 'ONGOING') {
      return;
    }
    this.exitInspectIfActive();
    const st = this.sim.getState();
    if (this.scenario === 'training') {
      const wasPaused = st.paused;
      if (!wasPaused) {
        this.sim.setPaused(true);
        this.tutorialAutoPaused = true;
      } else {
        this.tutorialAutoPaused = false;
      }
      this.tutorial.start('steps', {
        paused: this.sim.getState().paused,
        simSpeed: this.simSpeed,
        scenario: 'training',
        captureProgress: st.trainingCampCapture,
      });
    } else {
      // 萨尔浒实战中按 F1 / 引导仅打开不暂停的键位速查卡（可由此转入校场）
      this.tutorialAutoPaused = false;
      this.tutorial.start('reference', {
        paused: st.paused,
        simSpeed: this.simSpeed,
        scenario: 'sarhu',
        captureProgress: 0,
      });
    }
    this.hud.setTutorialActiveState(this.tutorial.isActive());
    this.refreshHudNow();
  }

  private syncObjectiveBaseline(state: SimulationState): void {
    this.prevObjectiveDoneIds.clear();
    for (const obj of state.objectives) {
      if (obj.status === 'done') this.prevObjectiveDoneIds.add(obj.id);
    }
  }

  private startBattle(mode: 'auto' | 'tutorial' | 'direct' = 'auto'): void {
    if (mode === 'direct' && !this.tutorial.hasCompletedBefore()) {
      this.tutorial.markCompletedBefore();
      this.hud.setBriefingTutorialState(true);
    }
    const enterTraining =
      mode === 'tutorial' ||
      (mode === 'auto' &&
        !this.suppressAutoTutorial &&
        !this.tutorial.hasCompletedBefore());

    this.sound.unlock();
    this.sound.startAmbience();
    if (enterTraining) {
      this.switchScenario('training', {
        startTutorial: true,
        showBriefing: false,
      });
      return;
    }

    this.briefingOpen = false;
    this.hud.showBriefing(false);
    this.sound.playBattleStart();
    this.syncObjectiveBaseline(this.sim.getState());
    this.tutorialAutoPaused = false;
    this.sim.setPaused(false);
    this.refreshHudNow();
  }

  private pulseSelectedSquads(kind: CommandPulseKind): void {
    const sel = this.sim
      .getState()
      .squads.filter((s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer && s.aliveCount > 0);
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
    if (params.get('tutorial') === '0') {
      this.suppressAutoTutorial = true;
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
      this.sim.setPaused(true);
      this.syncVisuals(this.sim.getState(), 0.016, true);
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
      this.sim.setPaused(true);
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
        this.sim.setPaused(true);
        this.tutorialAutoPaused = true;
        this.tutorial.start('steps', {
          paused: true,
          simSpeed: this.simSpeed,
          scenario: 'training',
          captureProgress: this.sim.getState().trainingCampCapture,
        });
        this.hud.setTutorialActiveState(true);
      }
      this.renderDirty = true;
      return;
    }
    if (params.get('scenario') === 'training') {
      if (params.get('tutorial') !== '0' && params.get('hud') !== '0') {
        this.sim.setPaused(true);
        this.tutorialAutoPaused = true;
        this.tutorial.start('steps', {
          paused: true,
          simSpeed: this.simSpeed,
          scenario: 'training',
          captureProgress: this.sim.getState().trainingCampCapture,
        });
        this.hud.setTutorialActiveState(true);
      } else {
        this.sim.setPaused(false);
      }
      this.renderDirty = true;
      return;
    }
    if (params.get('hud') !== '0' && params.get('pause') !== '0') {
      this.briefingOpen = true;
      this.sim.setPaused(true);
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
    this.tutorial.close('closed', false, false);
    this.tutorialAutoPaused = false;
    this.hud.setTutorialActiveState(false);
    this.briefingOpen = false;
    this.hud.showBriefing(false);
    this.exitInspectIfActive();
    this.inspectedEnemySquadId = null;
    this.hoveredSquad = null;
    this.vfx.setHoveredSquad(null);
    this.vfx.resetTransientState();
    this.shakeTimeLeft = 0;
    this.finaleCinematicTimer = 0;
    this.lastSimOutcome = 'ONGOING';
    this.simSpeed = 1;
    this.armyRenderer.resetTransientState();
    this.sim.reset(tierToScaleRatio(this.tier), 'sarhu');
    this.hud.resetVisualCaches();
    this.vfx.setFormationPreview(false, { x: 0, z: 0 }, { x: 0, z: 0 }, 0);

    let st = this.sim.getState();
    const ffSec = overrideFastForwardSec ?? preset.fastForwardSec;
    if (ffSec > 0) {
      const steps = Math.max(1, Math.round(ffSec / 0.05));
      for (let i = 0; i < steps; i++) {
        st = this.sim.step(0.05);
        if (st.outcome !== 'ONGOING') break;
      }
    }
    const targetPos = preset.resolveTarget?.(st) ?? preset.target;
    this.camYaw = preset.yaw;
    this.camPitch = preset.pitch;
    this.focusWorld(targetPos.x, targetPos.z, preset.dist);
    this.sim.setPaused(true);
    this.syncObjectiveBaseline(st);
    this.syncVisuals(st, 0.016, true);
    this.renderDirty = true;
    return true;
  }

  private startBenchmark(durationSec: number): void {
    if (this.scenario !== 'sarhu') {
      this.switchScenario('sarhu', { showBriefing: false });
    }
    this.bench?.dispose();
    this.tutorial.close('closed', false, false);
    this.tutorialAutoPaused = false;
    this.hud.setTutorialActiveState(false);
    this.briefingOpen = false;
    this.hud.showBriefing(false);
    this.exitInspectIfActive();
    this.vfx.resetTransientState();
    this.shakeTimeLeft = 0;
    this.finaleCinematicTimer = 0;
    this.lastSimOutcome = 'ONGOING';
    this.simSpeed = 1;
    this.armyRenderer.resetTransientState();
    this.sim.reset(tierToScaleRatio(this.tier), 'sarhu');
    this.syncObjectiveBaseline(this.sim.getState());
    this.sim.setPaused(false);
    this.hud.resetVisualCaches();
    this.camTarget.set(64, sampleTerrainHeight(64, -12), -12);
    this.camDist = 64;
    this.camYaw = -0.58;
    this.camPitch = 0.56;
    this.updateCameraTransform();
    this.bench = new BenchmarkController(durationSec, this.tier);
    this.syncVisuals(this.sim.getState(), 0.016, true);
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

    const dprCap = tier === 'smooth' ? 1.25 : tier === 'standard' ? 1.5 : 2.0;
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);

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
    this.renderer.shadowMap.needsUpdate = true;

    this.postPipeline.applyConfig({
      tier,
      width: window.innerWidth,
      height: window.innerHeight,
      dpr,
      disablePost: this.disablePost,
      disableGtao: this.disableGtao,
    });
    this.updateSunShadowCamera();
  }

  public setTier(tier: PerformanceTier, resetIfScaleChanged = true): void {
    const prevScale = this.sim.getScaleRatio();
    const nextScale = tierToScaleRatio(tier);
    this.applyTierGraphics(tier);

    if (resetIfScaleChanged && Math.abs(prevScale - nextScale) > 0.01) {
      this.exitInspectIfActive();
      this.vfx.resetTransientState();
      this.shakeTimeLeft = 0;
      this.armyRenderer.resetTransientState();
      this.sim.reset(nextScale, this.scenario);
      this.selectDefaultFrontSquads();
      this.syncObjectiveBaseline(this.sim.getState());
      if (this.briefingOpen || this.tutorialAutoPaused) {
        this.sim.setPaused(true);
      }
      this.hud.resetVisualCaches();
      this.vfx.setFormationPreview(false, { x: 0, z: 0 }, { x: 0, z: 0 }, 0);
    }
    const curState = this.sim.getState();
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
    this.hoveredSquad = null;
    this.vfx.setHoveredSquad(null);
    this.vfx.resetTransientState();
    this.shakeTimeLeft = 0;
    this.finaleCinematicTimer = 0;
    this.lastSimOutcome = 'ONGOING';
    this.simSpeed = 1;
    this.armyRenderer.resetTransientState();
    this.sim.reset(tierToScaleRatio(this.tier), this.scenario);
    this.selectDefaultFrontSquads();
    const st = this.sim.getState();
    this.syncObjectiveBaseline(st);
    this.sim.setPaused(false);
    this.hud.resetVisualCaches();
    this.vfx.setFormationPreview(false, { x: 0, z: 0 }, { x: 0, z: 0 }, 0);
    this.env.setCaptureState?.(0, false);
    this.resetCameraToScenarioDefault();
    this.syncVisuals(st, 0.016, true);
    this.renderDirty = true;
  }

  private exitInspectIfActive(): void {
    if (!this.inspectMode) return;
    this.inspectMode = false;
    this.inspectForcedUnitType = null;
    if (this.inspectRigState) {
      this.inspectRigState.rig.root.visible = false;
    }
    this.hud.setInspectState(false);
    this.camTarget.set(
      this.savedCamState.x,
      sampleTerrainHeight(this.savedCamState.x, this.savedCamState.z),
      this.savedCamState.z,
    );
    this.camDist = this.savedCamState.dist;
    this.camYaw = this.savedCamState.yaw;
    this.camPitch = this.savedCamState.pitch;
    this.updateCameraTransform();
  }

  private pickInspectSoldier(
    state: SimulationState,
    preferredUnitType: UnitType | null,
  ): SoldierSnapshot | null {
    if (preferredUnitType) {
      const match = state.soldiers.find((s) => s.alive && s.unitType === preferredUnitType);
      if (match) return match;
    }
    const selectedSquad = state.squads.find((s) => s.selected && s.aliveCount > 0);
    if (selectedSquad) {
      const member = state.soldiers.find((s) => s.alive && s.squadId === selectedSquad.id);
      if (member) return member;
    }
    return state.soldiers.find((s) => s.alive) ?? null;
  }

  private toggleInspectMode(forcedUnitType: UnitType | null = null): boolean {
    if (!forcedUnitType && this.inspectMode) {
      this.exitInspectIfActive();
      return false;
    }

    const state = this.sim.getState();
    const targetSoldier = this.pickInspectSoldier(state, forcedUnitType);
    if (!targetSoldier) return false;

    if (!this.inspectMode) {
      this.savedCamState = {
        x: this.camTarget.x,
        z: this.camTarget.z,
        dist: this.camDist,
        yaw: this.camYaw,
        pitch: this.camPitch,
      };
    }

    this.inspectMode = true;
    this.inspectForcedUnitType = forcedUnitType ?? targetSoldier.unitType;
    this.ensureInspectHeroRig(targetSoldier.unitType, targetSoldier.id);
    this.camTarget.set(targetSoldier.x, targetSoldier.y + 1.15, targetSoldier.z);
    this.camDist = targetSoldier.unitType.endsWith('_cavalry') ? 6.8 : 5.4;
    this.camPitch = 0.28;
    this.camYaw = targetSoldier.facing + 0.52;
    this.updateCameraTransform();
    this.hud.setInspectState(true, targetSoldier.unitType);
    this.syncVisuals(state, 0.016, true);
    return true;
  }

  private ensureInspectHeroRig(unitType: UnitType, soldierId: string): InspectRigState {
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
      this.inspectRigState = { unitType, soldierId, rig };
    } else {
      this.inspectRigState.soldierId = soldierId;
    }
    this.inspectRigState.rig.root.visible = true;
    return this.inspectRigState;
  }

  private focusWorld(x: number, z: number, dist?: number): void {
    const bounds = this.getCameraBounds();
    const cx = Math.max(-bounds.maxX, Math.min(bounds.maxX, x));
    const cz = Math.max(-bounds.maxZ, Math.min(bounds.maxZ, z));
    this.camTarget.set(cx, sampleTerrainHeight(cx, cz), cz);
    if (dist !== undefined) {
      this.camDist = Math.max(6, Math.min(185, dist));
    }
    this.updateCameraTransform();
  }

  private updateSunShadowCamera(): void {
    if (!this.sunLight.castShadow) return;

    const shadowRes = Math.max(512, this.sunLight.shadow.mapSize.x || 1024);
    const halfSpan = THREE.MathUtils.clamp(this.camDist * 0.85, 40, 80);
    const texelSize = (halfSpan * 2) / shadowRes;

    this.shadowRight.crossVectors(this.shadowBasisUp, MORNING_SUN_DIR).normalize();
    this.shadowUp.crossVectors(MORNING_SUN_DIR, this.shadowRight).normalize();

    const rx = Math.round(this.camTarget.dot(this.shadowRight) / texelSize) * texelSize;
    const ry = Math.round(this.camTarget.dot(this.shadowUp) / texelSize) * texelSize;
    const rz = this.camTarget.dot(MORNING_SUN_DIR);

    this.shadowTargetSnapped
      .set(0, 0, 0)
      .addScaledVector(this.shadowRight, rx)
      .addScaledVector(this.shadowUp, ry)
      .addScaledVector(MORNING_SUN_DIR, rz);

    const cam = this.sunLight.shadow.camera;
    cam.left = -halfSpan;
    cam.right = halfSpan;
    cam.top = halfSpan;
    cam.bottom = -halfSpan;
    cam.updateProjectionMatrix();

    this.sunLight.target.position.copy(this.shadowTargetSnapped);
    this.sunLight.position
      .copy(this.shadowTargetSnapped)
      .addScaledVector(MORNING_SUN_DIR, 190);
    this.sunLight.target.updateMatrixWorld();
  }

  private renderFrame(): void {
    if (this.shakeTimeLeft > 0) {
      const ratio = this.shakeTimeLeft / 0.16;
      const amp = this.shakeIntensity * ratio;
      const t = performance.now() * 0.075;
      const ox = Math.sin(t * 1.7) * amp;
      const oy = Math.cos(t * 2.3) * amp * 0.65;
      const oz = Math.sin(t * 1.3 + 1.1) * amp;
      this.camera.position.x += ox;
      this.camera.position.y += oy;
      this.camera.position.z += oz;
      this.postPipeline.render();
      this.camera.position.x -= ox;
      this.camera.position.y -= oy;
      this.camera.position.z -= oz;
      return;
    }
    this.postPipeline.render();
  }

  private updateCameraTransform(): void {
    const horiz = Math.cos(this.camPitch) * this.camDist;
    const vert = Math.sin(this.camPitch) * this.camDist;
    const ox = Math.sin(this.camYaw) * horiz;
    const oz = Math.cos(this.camYaw) * horiz;
    this.camera.position.set(
      this.camTarget.x + ox,
      this.camTarget.y + vert,
      this.camTarget.z + oz,
    );
    this.camera.lookAt(this.camTarget);
    this.updateSunShadowCamera();
    this.renderDirty = true;
  }

  private pickWorldPoint(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObject(this.env.terrainMesh, false);
    if (hits.length > 0) return hits[0].point;

    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const out = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(plane, out);
  }

  private computePreviewFacing(state: SimulationState, start: Vec2, end: Vec2): number {
    const selected = state.squads.filter(
      (s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer && s.aliveCount > 0,
    );
    const lx = end.x - start.x;
    const lz = end.z - start.z;
    const len = Math.hypot(lx, lz);
    if (len < 1e-3) return 1.57;

    let avgX = start.x;
    let avgZ = start.z;
    if (selected.length > 0) {
      avgX = selected.reduce((sum, s) => sum + s.centerX, 0) / selected.length;
      avgZ = selected.reduce((sum, s) => sum + s.centerZ, 0) / selected.length;
    }

    const rightX = lx / len;
    const rightZ = lz / len;
    let fwdX = -rightZ;
    let fwdZ = rightX;

    const midX = (start.x + end.x) * 0.5;
    const midZ = (start.z + end.z) * 0.5;
    const pushX = midX - avgX;
    const pushZ = midZ - avgZ;
    const pushLen = Math.hypot(pushX, pushZ);
    const flip = pushLen > 3.0 ? fwdX * pushX + fwdZ * pushZ < 0 : fwdX < -0.05;
    if (flip) {
      fwdX = -fwdX;
      fwdZ = -fwdZ;
    }
    return Math.atan2(fwdX, fwdZ);
  }

  private onResize(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const dprCap = this.tier === 'smooth' ? 1.25 : this.tier === 'standard' ? 1.5 : 2.0;
    const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.postPipeline.setSize(w, h, dpr);
    this.updateSunShadowCamera();
    this.renderDirty = true;
  }

  private bindInputListeners(): void {
    window.addEventListener('resize', () => this.onResize());
    this.canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

    this.canvas.addEventListener('pointerdown', (ev) => {
      this.sound.unlock();
      this.pointerStartX = ev.clientX;
      this.pointerStartY = ev.clientY;
      this.pointerLastX = ev.clientX;
      this.pointerLastY = ev.clientY;
      this.pointerMovedDist = 0;

      if (ev.button === 1 || (ev.button === 0 && ev.altKey)) {
        this.pointerMode = 'middle';
        this.canvas.setPointerCapture(ev.pointerId);
        return;
      }
      if (ev.button === 0) {
        this.pointerMode = 'left';
        this.canvas.setPointerCapture(ev.pointerId);
        return;
      }
      if (ev.button === 2) {
        if (this.inspectMode) {
          this.pointerMode = 'orbit';
          this.canvas.setPointerCapture(ev.pointerId);
          return;
        }
        this.pointerMode = 'right';
        this.rightDragLineActive = false;
        const pt = this.pickWorldPoint(ev.clientX, ev.clientY);
        this.rightDragStartWorld = pt ? { x: pt.x, z: pt.z } : null;
        this.canvas.setPointerCapture(ev.pointerId);
      }
    });

    this.canvas.addEventListener('pointermove', (ev) => {
      if (this.pointerMode === 'none') {
        const nowMs = performance.now();
        if (nowMs - this.lastHoverCheckMs >= 45 && !this.inspectMode) {
          this.lastHoverCheckMs = nowMs;
          const pt = this.pickWorldPoint(ev.clientX, ev.clientY);
          const hovered = pt ? this.sim.findSquadAt(pt.x, pt.z) : null;
          this.hoveredSquad = hovered;
          this.vfx.setHoveredSquad(hovered ? hovered.id : null);
          const hasMingSel = this.sim
            .getState()
            .squads.some((s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer && s.aliveCount > 0);
          this.canvas.classList.toggle(
            'cursor-attack',
            Boolean(hasMingSel && hovered && hovered.faction === 'laterjin'),
          );
          if (this.sim.getState().paused) this.renderDirty = true;
        }
        return;
      }
      const dx = ev.clientX - this.pointerLastX;
      const dy = ev.clientY - this.pointerLastY;
      this.pointerLastX = ev.clientX;
      this.pointerLastY = ev.clientY;
      this.pointerMovedDist += Math.hypot(dx, dy);

      if (this.pointerMode === 'middle' || this.pointerMode === 'orbit') {
        this.camYaw -= dx * 0.0055;
        this.camPitch = Math.max(0.24, Math.min(1.38, this.camPitch + dy * 0.005));
        this.tutorialRotAccum += Math.abs(dx) * 0.0055 + Math.abs(dy) * 0.005;
        if (this.tutorialRotAccum >= 0.12) {
          this.tutorialRotAccum = 0;
          this.tutorial.notifyAction('camera_zoom_or_rotate');
        }
        this.updateCameraTransform();
        return;
      }

      if (this.pointerMode === 'left' && this.pointerMovedDist > 8) {
        const left = Math.min(this.pointerStartX, ev.clientX);
        const top = Math.min(this.pointerStartY, ev.clientY);
        const width = Math.abs(ev.clientX - this.pointerStartX);
        const height = Math.abs(ev.clientY - this.pointerStartY);
        this.selectionBoxEl.classList.remove('hidden');
        this.selectionBoxEl.style.left = `${left}px`;
        this.selectionBoxEl.style.top = `${top}px`;
        this.selectionBoxEl.style.width = `${width}px`;
        this.selectionBoxEl.style.height = `${height}px`;
        return;
      }

      if (this.pointerMode === 'right' && this.rightDragStartWorld) {
        const pt = this.pickWorldPoint(ev.clientX, ev.clientY);
        if (!pt) return;
        const worldSpan = Math.hypot(
          pt.x - this.rightDragStartWorld.x,
          pt.z - this.rightDragStartWorld.z,
        );
        if (worldSpan >= 4.0) {
          this.rightDragLineActive = true;
          const endPt: Vec2 = { x: pt.x, z: pt.z };
          const curState = this.sim.getState();
          const facing = this.computePreviewFacing(
            curState,
            this.rightDragStartWorld,
            endPt,
          );
          const sel = curState.squads.filter(
            (s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer && s.aliveCount > 0,
          );
          let depthM = 0;
          if (sel.length === 1) {
            const unitSp = sel[0].isCavalry ? 2.2 : 1.38;
            const cols = Math.max(4, Math.min(40, Math.round(worldSpan / unitSp)));
            const rows = Math.ceil(sel[0].aliveCount / cols);
            depthM = rows * (sel[0].isCavalry ? 2.55 : 1.32);
          }
          this.vfx.setFormationPreview(true, this.rightDragStartWorld, endPt, facing, depthM);
          this.renderDirty = true;
        } else if (this.rightDragLineActive) {
          this.rightDragLineActive = false;
          this.vfx.setFormationPreview(false, { x: 0, z: 0 }, { x: 0, z: 0 }, 0);
          this.renderDirty = true;
        }
      }
    });

    this.canvas.addEventListener('pointerup', (ev) => {
      if (this.pointerMode === 'none') return;
      const mode = this.pointerMode;
      this.pointerMode = 'none';
      if (this.canvas.hasPointerCapture(ev.pointerId)) {
        this.canvas.releasePointerCapture(ev.pointerId);
      }

      if (mode === 'left') {
        this.selectionBoxEl.classList.add('hidden');
        if (this.finaleCinematicTimer > 0) {
          this.finaleCinematicTimer = 0;
          this.refreshHudNow();
          return;
        }
        if (this.pointerMovedDist <= 8) {
          const pt = this.pickWorldPoint(ev.clientX, ev.clientY);
          if (pt) {
            const hitMing = this.sim.selectSquadAt(pt.x, pt.z, ev.shiftKey);
            if (hitMing) {
              this.inspectedEnemySquadId = null;
              const sel = this.sim
                .getState()
                .squads.filter((s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer);
              this.sound.playUnitSelect(sel.length, sel.some((s) => s.isCavalry));
              this.tutorial.notifyAction('select_squad');
            } else {
              const hitEnemy = this.sim.findSquadAt(pt.x, pt.z, 'laterjin');
              this.inspectedEnemySquadId = hitEnemy ? hitEnemy.id : null;
            }
          }
        } else {
          const left = Math.min(this.pointerStartX, ev.clientX);
          const right = Math.max(this.pointerStartX, ev.clientX);
          const top = Math.min(this.pointerStartY, ev.clientY);
          const bottom = Math.max(this.pointerStartY, ev.clientY);
          const rect = this.canvas.getBoundingClientRect();
          const tmpVec = new THREE.Vector3();
          const st = this.sim.getState();

          const insideCounts = new Map<string, number>();
          for (let i = 0; i < st.soldiers.length; i++) {
            const s = st.soldiers[i];
            if (!s.alive || s.faction !== 'ming') continue;
            tmpVec.set(s.x, s.y + 0.8, s.z).project(this.camera);
            if (tmpVec.z > 1) continue;
            const sx = rect.left + (tmpVec.x * 0.5 + 0.5) * rect.width;
            const sy = rect.top + (-tmpVec.y * 0.5 + 0.5) * rect.height;
            if (sx >= left && sx <= right && sy >= top && sy <= bottom) {
              insideCounts.set(s.squadId, (insideCounts.get(s.squadId) ?? 0) + 1);
            }
          }

          const selectedIds: string[] = [];
          for (const sq of st.squads) {
            if (sq.faction !== 'ming' || !sq.isVanguardPlayer || sq.aliveCount <= 0) continue;
            tmpVec.set(sq.centerX, sq.centerY + 1.0, sq.centerZ).project(this.camera);
            const sx = rect.left + (tmpVec.x * 0.5 + 0.5) * rect.width;
            const sy = rect.top + (-tmpVec.y * 0.5 + 0.5) * rect.height;
            const centerIn = tmpVec.z <= 1 && sx >= left && sx <= right && sy >= top && sy <= bottom;
            const memberHits = insideCounts.get(sq.id) ?? 0;
            const threshold = Math.max(1, Math.min(4, Math.ceil(sq.aliveCount * 0.12)));
            if (centerIn || memberHits >= threshold) {
              selectedIds.push(sq.id);
            }
          }
          if (selectedIds.length > 0 || !ev.shiftKey) {
            this.sim.selectSquads(selectedIds, ev.shiftKey);
            if (selectedIds.length > 0) {
              this.inspectedEnemySquadId = null;
              const sel = st.squads.filter((s) => selectedIds.includes(s.id));
              this.sound.playUnitSelect(sel.length, sel.some((s) => s.isCavalry));
              this.tutorial.notifyAction('select_squad');
            }
          }
        }
        this.refreshHudNow();
      } else if (mode === 'right') {
        const startWorld = this.rightDragStartWorld;
        const wasLine = this.rightDragLineActive;
        this.rightDragStartWorld = null;
        this.rightDragLineActive = false;
        this.vfx.setFormationPreview(false, { x: 0, z: 0 }, { x: 0, z: 0 }, 0);

        const pt = this.pickWorldPoint(ev.clientX, ev.clientY);
        if (pt) {
          const hadSel = this.hasSelectedMingSquad();
          if (wasLine && startWorld && Math.hypot(pt.x - startWorld.x, pt.z - startWorld.z) >= 4.0) {
            this.sim.issueMoveLine(startWorld, { x: pt.x, z: pt.z });
            this.vfx.spawnCommandPulse(
              (startWorld.x + pt.x) * 0.5,
              (startWorld.z + pt.z) * 0.5,
              'move',
            );
            if (hadSel) this.tutorial.notifyAction('move_line');
          } else {
            const enemyTarget = this.sim.findSquadAt(pt.x, pt.z, 'laterjin');
            if (enemyTarget) {
              this.sim.issueAttackSquad(enemyTarget.id);
              this.vfx.spawnCommandPulse(enemyTarget.centerX, enemyTarget.centerZ, 'attack');
              if (hadSel) this.tutorial.notifyAction('attack_order');
            } else {
              this.sim.issueMove(pt.x, pt.z);
              this.vfx.spawnCommandPulse(pt.x, pt.z, 'move');
              if (hadSel) this.tutorial.notifyAction('move_order');
            }
          }
          this.refreshHudNow();
        }
      }
    });

    this.canvas.addEventListener(
      'wheel',
      (ev) => {
        ev.preventDefault();
        const factor = 1 + Math.sign(ev.deltaY) * 0.1;
        this.camDist = Math.max(4.2, Math.min(185, this.camDist * factor));
        this.updateCameraTransform();
        this.tutorial.notifyAction('camera_zoom_or_rotate');
      },
      { passive: false },
    );

    window.addEventListener('keydown', (ev) => {
      if (
        ev.target instanceof HTMLInputElement ||
        ev.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      if ((ev.ctrlKey || ev.metaKey) && ev.code === 'KeyA') {
        ev.preventDefault();
        this.sound.unlock();
        this.sim.selectAllMingSquads();
        this.sound.playUnitSelect(2, false);
        this.tutorial.notifyAction('select_squad');
        this.refreshHudNow();
        return;
      }

      this.keysDown.add(ev.code);

      if (ev.code.startsWith('Digit') && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        const num = Number(ev.code.slice(5));
        if (num >= 1 && num <= 9) {
          this.sound.unlock();
          const playerSquads = this.sim
            .getState()
            .squads.filter((s) => s.faction === 'ming' && s.isVanguardPlayer);
          const targetSq = playerSquads[num - 1];
          if (targetSq) {
            this.sim.selectSquads([targetSq.id], ev.shiftKey);
            this.sound.playUnitSelect(1, targetSq.isCavalry);
            const now = performance.now();
            if (this.lastDigitKey === ev.code && now - this.lastDigitTime < 360) {
              this.exitInspectIfActive();
              this.focusWorld(targetSq.centerX, targetSq.centerZ, Math.min(this.camDist, 72));
            }
            this.lastDigitKey = ev.code;
            this.lastDigitTime = now;
            this.tutorial.notifyAction('select_squad');
            this.refreshHudNow();
          }
          return;
        }
      }

      switch (ev.code) {
        case 'F1':
          ev.preventDefault();
          this.openTutorialMidGame();
          break;
        case 'Enter':
          if (this.briefingOpen) {
            ev.preventDefault();
            this.startBattle('auto');
          }
          break;
        case 'Space':
          ev.preventDefault();
          if (this.briefingOpen) {
            this.startBattle('auto');
            break;
          }
          this.sound.unlock();
          if (this.finaleCinematicTimer > 0) {
            this.finaleCinematicTimer = 0;
          } else {
            this.tutorialAutoPaused = false;
            this.sim.togglePause();
            const curSt = this.sim.getState();
            this.tutorial.syncMeta({
              paused: curSt.paused,
              simSpeed: this.simSpeed,
              scenario: this.scenario,
              captureProgress: curSt.trainingCampCapture,
            });
          }
          this.refreshHudNow();
          break;
        case 'KeyH': {
          this.sound.unlock();
          const hadSel = this.hasSelectedMingSquad();
          this.sim.issueCommand('HOLD_FORMATION');
          this.pulseSelectedSquads('hold');
          if (hadSel) this.tutorial.notifyAction('tactical_cmd');
          this.refreshHudNow();
          break;
        }
        case 'KeyC': {
          this.sound.unlock();
          const hadSel = this.hasSelectedMingSquad();
          this.sim.issueCommand('CHARGE');
          this.pulseSelectedSquads('attack');
          if (hadSel) {
            this.tutorial.notifyAction('tactical_cmd');
            this.tutorial.notifyAction('attack_order');
          }
          this.refreshHudNow();
          break;
        }
        case 'KeyT': {
          this.sound.unlock();
          const hadSel = this.hasSelectedMingSquad();
          this.sim.issueCommand('ATTACK');
          this.pulseSelectedSquads('attack');
          if (hadSel) {
            this.tutorial.notifyAction('tactical_cmd');
            this.tutorial.notifyAction('attack_order');
          }
          this.refreshHudNow();
          break;
        }
        case 'KeyX': {
          this.sound.unlock();
          const hadSel = this.hasSelectedMingSquad();
          this.sim.issueCommand('STOP');
          this.pulseSelectedSquads('move');
          if (hadSel) this.tutorial.notifyAction('tactical_cmd');
          this.refreshHudNow();
          break;
        }
        case 'KeyR': {
          if (this.scenario === 'training') break;
          this.sound.unlock();
          const hadSel = this.hasSelectedMingSquad();
          this.sim.issueCommand('WITHDRAW');
          this.pulseSelectedSquads('withdraw');
          if (hadSel) this.tutorial.notifyAction('tactical_cmd');
          this.refreshHudNow();
          break;
        }
        case 'KeyZ': {
          this.sound.unlock();
          const sel = this.sim
            .getState()
            .squads.filter((s) => s.selected && s.faction === 'ming' && s.isVanguardPlayer);
          if (sel.length > 0) {
            const idx = SHAPE_CYCLE_ORDER.indexOf(sel[0].formationShape);
            const nextShape = SHAPE_CYCLE_ORDER[(idx + 1) % SHAPE_CYCLE_ORDER.length];
            this.sim.setFormationShape(nextShape);
            this.sound.playFormationSwitch(nextShape);
            this.tutorial.notifyAction('formation_shape');
            this.refreshHudNow();
          }
          break;
        }
        case 'KeyN': {
          this.sound.unlock();
          const hadSel = this.hasSelectedMingSquad();
          const enabled = this.sim.toggleFireAtWill();
          this.sound.playFireToggle(enabled);
          if (hadSel) this.tutorial.notifyAction('tactical_cmd');
          this.refreshHudNow();
          break;
        }
        case 'KeyV':
          this.sound.unlock();
          this.toggleInspectMode();
          break;
        case 'KeyF':
          this.exitInspectIfActive();
          if (this.scenario === 'training') {
            this.focusWorld(
              TRAINING_WORLD.mingSpawnCenter.x,
              TRAINING_WORLD.mingSpawnCenter.z,
              64,
            );
          } else {
            this.focusWorld(WORLD.vanguardCenter.x, WORLD.vanguardCenter.z, 88);
          }
          this.tutorial.notifyAction('camera_move');
          break;
        case 'KeyG':
          this.exitInspectIfActive();
          if (this.scenario === 'training') {
            this.focusWorld(
              TRAINING_WORLD.enemyCampCenter.x,
              TRAINING_WORLD.enemyCampCenter.z,
              64,
            );
          } else {
            this.focusWorld(-10, 8, 96);
          }
          this.tutorial.notifyAction('camera_move');
          break;
        case 'KeyB':
          this.exitInspectIfActive();
          if (this.scenario === 'training') {
            this.focusWorld(
              TRAINING_WORLD.mingBaseCenter.x,
              TRAINING_WORLD.mingBaseCenter.z,
              68,
            );
          } else {
            this.focusWorld(WORLD.campCenter.x, WORLD.campCenter.z, 86);
          }
          this.tutorial.notifyAction('camera_move');
          break;
        case 'BracketRight':
          this.sound.unlock();
          this.cycleSimSpeed(1);
          break;
        case 'BracketLeft':
          this.sound.unlock();
          this.cycleSimSpeed(-1);
          break;
      }
    });

    window.addEventListener('keyup', (ev) => {
      this.keysDown.delete(ev.code);
    });

    window.addEventListener('blur', () => {
      this.keysDown.clear();
    });
  }

  private updateCameraControls(dt: number): void {
    const panSpeed = (0.65 * this.camDist + 16) * dt;
    const rotSpeed = 1.45 * dt;
    let moved = false;

    if (this.keysDown.has('KeyQ')) {
      this.camYaw += rotSpeed;
      this.tutorialRotAccum += rotSpeed;
      moved = true;
    }
    if (this.keysDown.has('KeyE')) {
      this.camYaw -= rotSpeed;
      this.tutorialRotAccum += rotSpeed;
      moved = true;
    }
    if (this.tutorialRotAccum >= 0.12) {
      this.tutorialRotAccum = 0;
      this.tutorial.notifyAction('camera_zoom_or_rotate');
    }

    let fwd = 0;
    let right = 0;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) fwd += 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) fwd -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) right += 1;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) right -= 1;

    if (!this.inspectMode && (fwd !== 0 || right !== 0)) {
      const len = Math.hypot(fwd, right);
      fwd /= len;
      right /= len;
      const forwardX = -Math.sin(this.camYaw);
      const forwardZ = -Math.cos(this.camYaw);
      const rightX = Math.cos(this.camYaw);
      const rightZ = -Math.sin(this.camYaw);

      const bounds = this.getCameraBounds();
      const nx = Math.max(
        -bounds.maxX,
        Math.min(bounds.maxX, this.camTarget.x + (forwardX * fwd + rightX * right) * panSpeed),
      );
      const nz = Math.max(
        -bounds.maxZ,
        Math.min(bounds.maxZ, this.camTarget.z + (forwardZ * fwd + rightZ * right) * panSpeed),
      );
      this.camTarget.set(nx, sampleTerrainHeight(nx, nz), nz);
      this.tutorialPanAccum += panSpeed;
      if (this.tutorialPanAccum >= 6.0) {
        this.tutorialPanAccum = 0;
        this.tutorial.notifyAction('camera_move');
      }
      moved = true;
    }

    if (moved) {
      this.updateCameraTransform();
    }
  }

  private cycleSimSpeed(dir: 1 | -1 = 1): void {
    const order: readonly (1 | 2 | 4)[] = [1, 2, 4];
    const idx = order.indexOf(this.simSpeed);
    const nextIdx =
      dir > 0 ? (idx + 1) % order.length : Math.max(0, idx - 1);
    this.simSpeed = order[nextIdx];
    const curSt = this.sim.getState();
    this.tutorial.syncMeta({
      paused: curSt.paused,
      simSpeed: this.simSpeed,
      scenario: this.scenario,
      captureProgress: curSt.trainingCampCapture,
    });
    this.refreshHudNow();
  }

  private syncVisuals(
    state: SimulationState,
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

    let hiddenSoldierId: string | null = null;
    if (this.inspectMode) {
      let hero = this.inspectRigState
        ? state.soldiers.find(
            (s) => s.id === this.inspectRigState?.soldierId && s.alive,
          ) ?? null
        : null;
      if (!hero) {
        hero = this.pickInspectSoldier(state, this.inspectForcedUnitType);
      }
      if (hero) {
        const rigState = this.ensureInspectHeroRig(hero.unitType, hero.id);
        updateSoldierRig(rigState.rig, hero, dt);
        hiddenSoldierId = hero.id;
        this.camTarget.set(hero.x, hero.y + 1.1, hero.z);
        this.updateCameraTransform();
      } else if (this.inspectRigState) {
        this.inspectRigState.rig.root.visible = false;
      }
    } else if (this.inspectRigState) {
      this.inspectRigState.rig.root.visible = false;
    }

    const events = substepEvents ?? state.events;
    this.armyRenderer.update(state.soldiers, hiddenSoldierId, dt, state.timeSec, this.camera);
    this.vfx.spawnFromEvents(events);
    this.vfx.update(dt, state, this.camera.position);

    if (!state.paused && events.length > 0 && !this.inspectMode) {
      for (const ev of events) {
        if (ev.type === 'matchlock_volley' || ev.type === 'cavalry_charge') {
          const dist = Math.hypot(
            ev.x - this.camera.position.x,
            ev.z - this.camera.position.z,
          );
          if (dist < 95) {
            this.shakeTimeLeft = 0.16;
            this.shakeIntensity = Math.max(
              this.shakeIntensity,
              ev.type === 'cavalry_charge' ? 0.34 : 0.24,
            );
          }
        }
      }
    }

    this.sound.updateListener(this.camTarget.x, this.camTarget.z, this.camYaw, this.camDist);
    this.sound.setWindIntensity(state.windSandIntensity);
    this.sound.updateBattlefieldBeds(dt, state);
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
        inspectMode: this.inspectMode,
        hoveredSquadId: this.hoveredSquad?.id ?? null,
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
    const state = this.sim.getState();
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
        inspectMode: this.inspectMode,
        hoveredSquadId: this.hoveredSquad?.id ?? null,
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
    if (this.shakeTimeLeft > 0) {
      this.shakeTimeLeft = Math.max(0, this.shakeTimeLeft - dt);
      if (this.shakeTimeLeft === 0) {
        this.shakeIntensity = 0;
      }
      this.renderDirty = true;
    }

    if (this.finaleCinematicTimer > 0) {
      this.finaleCinematicTimer = Math.max(0, this.finaleCinematicTimer - dt);
      const cf = WORLD.confluenceCenter;
      this.camTarget.set(cf.x, sampleTerrainHeight(cf.x, cf.z) + 1.5, cf.z);
      this.camDist = THREE.MathUtils.lerp(this.camDist, 54, Math.min(1, dt * 1.4));
      this.camPitch = THREE.MathUtils.lerp(this.camPitch, 0.44, Math.min(1, dt * 1.4));
      this.camYaw += 0.24 * dt;
      this.updateCameraTransform();
      const state = this.sim.getState();
      this.syncVisuals(state, dt, this.finaleCinematicTimer <= 0);
      this.renderFrame();
      this.renderDirty = false;
      return;
    }

    this.updateCameraControls(dt);
    const cur = this.sim.getState();
    if (cur.paused && !this.renderDirty) {
      return;
    }
    if (cur.paused) {
      this.syncVisuals(cur, 0, false);
      this.renderFrame();
      this.renderDirty = false;
      return;
    }

    const simT0 = performance.now();
    this.substepEventsScratch.length = 0;
    let state = cur;
    for (let s = 0; s < this.simSpeed; s++) {
      state = this.sim.step(dt);
      for (let e = 0; e < state.events.length; e++) {
        this.substepEventsScratch.push(state.events[e]);
      }
      if (state.outcome !== 'ONGOING') break;
    }
    const simMs = performance.now() - simT0;
    if (
      this.lastSimOutcome === 'ONGOING' &&
      state.outcome === 'OVERRUN' &&
      this.scenario === 'sarhu'
    ) {
      this.finaleCinematicTimer = 4.5;
    }
    const outcomeChanged = state.outcome !== this.lastSimOutcome;
    if (outcomeChanged && state.outcome !== 'ONGOING') {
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
    const visualDt = Math.min(0.16, dt * this.simSpeed);
    this.syncVisuals(state, visualDt, outcomeChanged, this.substepEventsScratch);
    this.renderFrame();
    const renderMs = performance.now() - renderT0;
    this.renderDirty = false;

    if (this.bench && !this.bench.isDone()) {
      const benchDt = Math.max(0.0005, Math.min(rawDt, 2.0));
      if (this.bench.recordFrame(benchDt, simMs, renderMs, this.tier)) {
        this.sim.setPaused(true);
        this.refreshHudNow();
      }
    }
  };

  private installDebugApi(): void {
    window.__SARHU_DEMO__ = {
      getState: () => this.sim.getState(),
      getFps: () => Math.round(this.fpsAvg * 10) / 10,
      getTier: () => this.tier,
      setTier: (tier: PerformanceTier) => this.setTier(tier, true),
      setCamera: (x: number, z: number, dist?: number, yaw?: number, pitch?: number) => {
        this.exitInspectIfActive();
        if (yaw !== undefined) this.camYaw = yaw;
        if (pitch !== undefined) this.camPitch = Math.max(0.24, Math.min(1.38, pitch));
        this.focusWorld(x, z, dist);
      },
      setInspectUnit: (unitType: UnitType | null) => {
        if (unitType === null) {
          this.exitInspectIfActive();
          return false;
        }
        return this.toggleInspectMode(unitType);
      },
      selectAllVanguard: () => {
        this.sim.selectAllMingSquads();
        this.refreshHudNow();
      },
      setFormationShape: (shape: FormationShape) => {
        this.sim.setFormationShape(shape);
        this.refreshHudNow();
      },
      toggleFireAtWill: () => {
        const next = this.sim.toggleFireAtWill();
        this.refreshHudNow();
        return next;
      },
      issueAttackSquad: (targetSquadId: string, forceCharge = false) => {
        this.sim.issueAttackSquad(targetSquadId, forceCharge);
        this.refreshHudNow();
      },
      issueCharge: () => {
        this.sim.issueCommand('CHARGE');
        this.refreshHudNow();
      },
      fastForward: (seconds: number) => {
        const wasPaused = this.sim.getState().paused;
        if (wasPaused) this.sim.setPaused(false);
        const steps = Math.max(1, Math.round(Math.max(0, seconds) / 0.05));
        let st = this.sim.getState();
        for (let i = 0; i < steps; i++) {
          st = this.sim.step(0.05);
          if (st.outcome !== 'ONGOING') break;
        }
        if (wasPaused) this.sim.setPaused(true);
        st = this.sim.getState();
        this.finaleCinematicTimer = 0;
        this.lastSimOutcome = st.outcome;
        this.syncObjectiveBaseline(st);
        this.syncVisuals(st, 0.05, true);
        this.renderFrame();
        this.renderDirty = false;
        return st;
      },
      setPaused: (paused: boolean) => {
        this.sim.setPaused(paused);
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
        const st = this.sim.getState();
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
    };
  }
}

new SarhuBattleApp();
