/**
 * 模块：simulation（ADR-021 / ADR-022 360x360 七兵种步骑大军团纯 TS RTS 仿真引擎）
 * 职责：
 *  1. 玩家北岸千人先锋 9 队（1,000 人/骑 @ scaleRatio=1.0；500 人/骑 @ scaleRatio=0.5）
 *     + 浑河/苏子河半渡与萨尔浒山南岸大营 3 队（240 @ 1.0；120 @ 0.5）
 *     + 后金八旗 7->15 队（840->1,840 @ 1.0；420->920 @ 0.5，骑兵占比 52.2%）；
 *  2. O(1) 空间哈希严格 1:1 索引对齐 + 整型避让 + 每 4 帧槽位重算分摊；
 *  3. 骑兵冲锋爆发（+16 伤害 & 士气剧震）、长枪正面 2.2x 反骑、刀牌 0.62 抗箭、
 *     鸟铳 44m 射程（Stage4 狂风起沙 -32% 装填/命中）与入夜「明兵举火」暗射 +28%；
 *  4. 支持右键拖拽拉阵型线（issueMoveLine）与全选先锋（selectAllMingSquads）。
 */
import {
  ANIM_STATE_TO_INDEX,
  SOLDIER_FLOAT_STRIDE,
  UNIT_TYPE_TO_INDEX,
  encodeSoldierFlags,
  ensureRenderBufferCapacity,
  quantizeUpperYawOctant,
  type SoldierRenderBuffer,
} from '../engine/renderBuffer';
import {
  TACTICAL_FLAG,
  SARHU_OPENING,
  TRAINING_WORLD,
  WORLD,
  getMapRegion,
  getMaxTraversableSlope,
  isArtilleryUnit,
  isCavalryUnit,
  isDeepWater,
  isMidSlopeForUnit,
  sarhuOpeningPoint,
  sarhuOpeningT,
  isInCampZone,
  isInForestZone,
  isInRiverFord,
  isOnJilinCliff,
  isOnWithdrawalPath,
  sampleRiverSignedDist,
  sampleTerrainHeight,
  sampleTerrainSlope,
  setActiveScenario,
  smoothStep,
  type BattleEvent,
  type BattleOutcome,
  type BattleRating, CapturePointState,
  type DispatchReport,
  type Faction,
  type FormationShape,
  type FortificationRuntimeState,
  type OrderState,
  type RangedFireMode,
  type ScenarioId,
  type SimulationState,
  type SoldierAnimState,
  type SoldierSnapshot,
  type SquadCommand,
  type SquadLosState,
  type SquadScreenState,
  type SquadSnapshot,
  type TacticalObjective,
  type TrainingDrillId,
  type UnitType,
  type Vec2,
} from '../shared/contracts';
import {
  computeRampartAssignments,
  findFortificationAt,
  getFortificationWallElevation,
  getFortificationsForScenario,
  resolveWallCollision,
  selectBestFriendlyFortForGarrison,
  type FortificationDef,
  type RampartSlot,
} from '../shared/fortifications';
import { LEVEL1_CAPTURE_POINTS } from '../shared/level1Campaign';
import {
  assignMatchlockRankBands,
  evaluateSquadLosState,
  evaluateSquadScreenState,
  getMatchlockLosOutputMultiplier,
} from './combatDoctrine';
import {
  DOCTRINE_GEOMETRY_TUNING,
  FORD_STALL_TUNING,
  FORMATION_COMBAT_TUNING,
  MATCHLOCK_TUNING,
  MING_ARCHER_TUNING,
  SCREEN_TUNING,
  VFX_ARCHER_TUNING,
  WAGON_ARTILLERY_TUNING,
  getGroundFireRange,
} from './combatTuning';
import {
  DISPATCH_TIMELINE,
  TRAINING_DISPATCHES,
  makeHalfCrossingRescuedDispatch,
  makeSarhuCampFallenDispatch,
  makeVanguardAmbushDispatch,
} from '../shared/dispatches';
import {
  GRAND7000_EXTRA_JIN_SQUADS,
  INITIAL_JIN_SQUADS,
  LaterJinAIController,
  REINFORCEMENT_WAVES,
  type AiSquadDirective,
  type AiSquadView,
  type JinAiMode,
  type JinSquadSpawnSpec,
} from './aiController';
import {
  SpatialSeparationGrid,
  clamp,
  computeFormationSlots,
  computeLineFormationTargets,
  computeMultiSquadTargets,
  computePreserveFormationTargets,
  computeTerrainSpeedFactor,
  computeUnstuckNudgeInto,
  fastIsInForest,
  fastSampleSlope,
  hypot,
  invalidateTerrainCache,
  isTraversableTarget,
  angleDiff,
  lerpAngle,
  normalizeAngle,
  nudgeToSafeTerrain,
  resolvePalisadeCollisionInto,
  safeAtan2,
  steerAroundTerrain,
  type FormationSlot,
  type SeparationBody,
  type SquadMoveTarget,
} from './formations';
import { DEPLOYMENT_HINT, POSTURE_GUIDE, DEFENSE_STATIONS, FIELD_GUIDE, fieldGuideRange, TRAINING_ASSEMBLY, TRAINING_COLUMNS, TRAINING_DRILLS, TRAINING_ROSTER, TRAINING_STRENGTH, trainingMemberType, type TrainingPosture } from '../shared/trainingRoster';
import { crossesScreen, type CampaignScreen } from '../shared/campaignScreen';
import { CampaignRoutes } from './campaignRoutes';
import { UNIT_PROFILES, type UnitProfile } from './unitProfiles';

interface InternalSoldier {
  simIndex: number;
  wagonReforming?: boolean;
  id: string;
  squadId: string;
  squadRef: InternalSquad;
  faction: Faction;
  unitType: UnitType;
  isCavalry: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  facing: number;
  alive: boolean;
  hp: number;
  maxHp: number;
  slotX: number;
  slotZ: number;
  slotRank: number;
  anim: SoldierAnimState;
  animTime: number;
  inMelee: boolean;
  slope: number;
  inForest: boolean;
  inFord: boolean;
  speedRatio: number;
  chargeMomentumTimer: number;
  chargeAnimTimer: number;
  chargeRearmTimer: number;
  chargeImpactReady: boolean;
  meleeCooldown: number;
  meleeWindupTimer: number;
  pendingTarget: InternalSoldier | null;
  hitstunTimer: number;
  fireAnimTimer: number;
  aimAnimTimer: number;
  stuckTimer: number;
  routAngleOffset: number;
  hitRecoil: number;
  knockVx: number;
  knockVz: number;
  knockHeavy: boolean;
  weaponState: 0 | 1;
  weaponSwitchTimer: number;
  arrowsLeft: number;
  shootCooldown: number;
  upperYawRad: number;
  attackVariant: number;
  hitFlashTimer: number;
  sepX: number;
  sepZ: number;
  onWall: boolean;
  wallElevation: number;
  garrisonClimbing: boolean;
  dismounting: boolean;
  dismountFortId: string | null;
  rampartSlotX: number;
  rampartSlotZ: number;
  rampartYOffset: number;
  rampartFacing: number;
  rampartCoverCos: number;
}

const CAMPAIGN_LOADS_PER_MEMBER = 12;

interface InternalSquad {
  squadIndex: number;
  id: string;
  name: string;
  faction: Faction;
  unitType: UnitType;
  isCavalry: boolean;
  command: SquadCommand;
  trainingPosture?: TrainingPosture;
  practicedPostures?: Set<TrainingPosture>;
  marchedOut?: boolean;
  formationShape: FormationShape;
  customCols: number | null;
  attackTargetSquadId: string | null;
  groundFireTarget?: Vec2;
  fireAtWill: boolean;
  chargeReadyRatio: number;
  chargeSurgeTimer: number;
  awaitingChargeDestination?: boolean;
  orderState: OrderState;
  orderStateLockTimer: number;
  routedDurationSec: number;
  resumeWithdrawAfterRally: boolean;
  morale: number;
  fatigue: number;
  cohesion: number;
  initialCount: number;
  aliveCount: number;
  centerX: number;
  centerY: number;
  centerZ: number;
  targetX: number;
  targetZ: number;
  facing: number;
  selected: boolean;
  evacuated: boolean;
  inCamp: boolean;
  inForest: boolean;
  inFord: boolean;
  onWithdrawalPath: boolean;
  volleyReady: number;
  volleyCooldown: number;
  losState: SquadLosState;
  screenState: SquadScreenState;
  exposedAlert: boolean;
  fireMode: RangedFireMode;
  rankCooldowns: [number, number, number];
  ranksAssignedFacing: number;
  ranksDirty: boolean;
  fordStallSec: number;
  fordAnchorX: number;
  fordAnchorZ: number;
  fordBreakoutTimer: number;
  fordBreakoutTargetX: number;
  fordBreakoutTargetZ: number;
  withdrawWaypointIdx: number;
  timeSinceDamage: number;
  lossRate4s: number;
  gunShockCooldown: number;
  gunVolleyBurstCount: number;
  gunVolleyBurstWindow: number;
  flankPressureThisStep: number;
  meleeRatio: number;
  clashEventCooldown: number;
  chargeEventCooldown: number;
  aiMode: JinAiMode;
  aiPreferMelee: boolean;
  aiWeaponMode: 0 | 1;
  aiOrbitSpeedMul: number;
  aiTargetSquadId: string | null;
  quiverRatio: number;
  /** Finite abstract supplies for a campaign matchlock formation. */
  fieldLoads?: number;
  meleeBoggedSec: number;
  cavalryVolleyBatchTimer: number;
  cavalryPendingVolleyShots: number;
  cavalryPendingVolleyTargetId: string | null;
  cavalryPendingAccuracySum: number;
  isVanguardPlayer: boolean;
  waypoints: (Vec2 & { facing?: number })[];
  attackMove: boolean;
  attackMoveResumePt: Vec2 | null;
  volleyRankIndex: number;
  tacticalFlags: number;
  shieldScreenedCached: boolean;
  spearSupportedCached: boolean;
  hadFlankPressure: boolean;
  slotUpdateTick: number;
  isAmbient: boolean;
  nearestEnemyDist: number;
  garrisonFortId: string | null;
  garrisonRampAssignments: RampartSlot[];
  garrisonAssignedAliveCount: number;
  onWallCount: number;
  gateSynergyCached: boolean;
  nearFortBounds: boolean;
  attackingFortId: string | null;
  members: InternalSoldier[];
}

interface PendingVolleyImpact {
  remainingSec: number;
  kind: 'matchlock' | 'arrow' | 'cannon';
  attackerSquadId: string;
  attackerFaction: Faction;
  attackerX: number;
  attackerY: number;
  attackerZ: number;
  targetSquadId: string | null;
  shooterCount: number;
  accuracyMul?: number;
  isOverhead?: boolean;
  focusFireGateFortId?: string | null;
  fireMode?: RangedFireMode;
  losOutputMul?: number;
  targetX?: number;
  targetZ?: number;
  splashRadius?: number;
  maxHits?: number;
  moraleShock?: number;
}

export interface CannonImpactFeedback extends BattleEvent {
  type: 'cannon_impact';
  groundFire: boolean;
  hitCount: number;
  damageDealt: number;
  moraleLoss: number;
}

interface FortBounds {
  id: string;
  cx: number;
  cz: number;
  halfSpan: number;
}

const JIN_ARCHER_COOLDOWN_SEC = 4.8;
const ROUT_RALLY_THRESHOLD = 34;
const CHARGE_SPEED_RATIO_THRESHOLD = 0.85;
const CAV_CHARGE_EVENT_CD = 10.0;
const UPHILL_SLOPE_THRESHOLD = Math.tan((10 * Math.PI) / 180); // ~0.1763 (10°)

// The markers name stretches of shoreline and hillside. Crossing a line counts
// immediately, including soldiers who march past the map marker.
const LANDING_STRENGTH = 60;
const SLOPE_STRENGTH = 100;
const REAR_STRENGTH = 40;
const REAR_SCREEN_TRIGGER = 48;
const FINAL_WAVE_AFTER_REPORT_SEC = 45;
const APPROACH_DEPTH = 26;
const CORRIDOR_HALF_WIDTH = 60;
const LANDING_GUARD = 'jin-arch-1';
const CAMPAIGN_REAR: ReadonlyArray<readonly [string, string, UnitType, number, number]> = [
  ['ming-fire-1', '后队·鸟铳', 'ming_matchlock', -43, 8],
  ['ming-cav-1', '后队·游骑', 'ming_cavalry', -61, 19],
  ['ming-spear-2', '后队·长枪', 'ming_spearman', -69, -7],
  ['ming-shield-2', '后队·刀牌', 'ming_shield_guard', -85, 18],
];
const REAR_IDS = new Set(CAMPAIGN_REAR.map(([id]) => id));
const CROSSING_ORDER = '选中先遣四队，经浅滩前往①渡河接应';
const MUSTER_ORDER = '后队已到河西，重新全选并前往②东岸集结';
const WITHDRAW_ORDER = '吉林崖远报已至，可按 R 沿浅滩西撤，也可留阵击溃围军';

export class BattleSimulation {
  private readonly dispatchSource: DispatchReport[];
  private activeDispatches: DispatchReport[];
  private readonly ai = new LaterJinAIController();
  private readonly separationGrid = new SpatialSeparationGrid();

  private scenario: ScenarioId = 'sarhu';
  private postureStep = 0;
  private guideIndex = 0;
  private guideEnd = 0;
  private trainingEnemyArrivalSec: number | null = null;
  private trainingCampCapture = 0;
  private jointDefense = false;
  private trainingOrdered = false;
  private trainingDrillId: TrainingDrillId | null = null;
  private trainingDrillCleared = false;
  private trainingDrillFailed = false;
  private scaleRatio = 1.0;
  private timeSec = 0;
  private paused = false;
  private outcome: BattleOutcome = 'ONGOING';
  private evacuatedSoldiers = 0;
  private evacuatedSquads = 0;
  private mingInitial = 0;
  private halfCrossingInitial = 0;
  private jinInitial = 0;
  private wave1InitialJin = 0;
  private totalExpectedJin = 0;
  private jinKills = 0;
  private waveIndex = 1;
  private beaconTime = 0;
  private battleStage = 2;
  private jilinReinforcementTriggered = false;
  private capturePoints: CapturePointState[] = [];
  private readonly fieldCounts = LEVEL1_CAPTURE_POINTS.map(() => ({ ming: 0, rear: 0, jin: 0 }));

  private readonly arrivedOnEastBank = new Set<InternalSoldier>();
  private returnedAfterReport = 0;
  private campaignAct = 1;
  private triggeredCutscenes = new Set<string>();
  private openingAmbushTriggered = false;
  private obj1Done = false;
  private obj2Done = false;
  private forceWave3 = false;
  private forceWave4 = false;
  private sarhuCampFallen = false;
  private objectiveText = '目标一：沿河口—台地进军轴列阵推进。后金前哨可见，尚未接战';
  private windSandIntensity = 0;
  private nightTorchIntensity = 0;
  private noCombatSec = 0;
  private stalemateWarning: string | null = null;

  private readonly squads: InternalSquad[] = [];
  private readonly squadMap = new Map<string, InternalSquad>();
  private readonly soldiers: InternalSoldier[] = [];
  private readonly pendingImpacts: PendingVolleyImpact[] = [];
  private readonly triggeredReports: DispatchReport[] = [];
  private readonly triggeredReportIds = new Set<string>();
  private readonly frameEvents: BattleEvent[] = [];
  private fortDefs: FortificationDef[] = [];
  private readonly fortDefMap = new Map<string, FortificationDef>();
  private readonly fortBounds: FortBounds[] = [];
  private readonly fortStates: FortificationRuntimeState[] = [];
  private readonly fortStateMap = new Map<string, FortificationRuntimeState>();
  private readonly breachedFortIds = new Set<string>();
  private readonly fortOutputCache: FortificationRuntimeState[] = [];

  // 可复用零 GC 缓冲
  private readonly aliveSqSoldiersScratch: InternalSoldier[] = [];
  private readonly rankOrderScratch: number[] = [];
  private readonly rankProjScratch: number[] = [];
  private readonly clusterIdxScratch: number[] = [];
  private readonly clusterDistScratch: number[] = [];
  private readonly formationSlotsScratch: FormationSlot[] = [];
  private readonly separationBodiesBuffer: SeparationBody[] = [];
  private readonly squadsOutCache: SquadSnapshot[] = [];
  private readonly soldiersOutCache: SoldierSnapshot[] = [];
  private readonly aiViewsCache: AiSquadView[] = [];
  private readonly objectivesCache: TacticalObjective[] = [
    { id: 'obj-1', title: '破敌前哨', detail: '', status: 'active', progressText: '' },
    { id: 'obj-2', title: '狂风稳阵', detail: '', status: 'active', progressText: '' },
    { id: 'obj-3', title: '破围或西渡', detail: '', status: 'active', progressText: '' },
  ];
  private readonly sepForceScratch: Vec2 = { x: 0, z: 0 };
  private readonly unstuckScratch: Vec2 = { x: 0, z: 0 };
  private readonly collisionOutScratch: Vec2 = { x: 0, z: 0 };
  private readonly nearestIndexScratch = { index: -1, dist: Infinity };
  private readonly findEnemyOutScratch: { enemy: InternalSoldier | null; dist: number } = {
    enemy: null,
    dist: Infinity,
  };
  private simTick = 0;

  private fieldScreen?: CampaignScreen;
  private campaignRoutes?: CampaignRoutes;
  private rngState = 16190301;

  constructor(
    dispatches?: DispatchReport[],
    scaleRatio = 1.0,
    scenario: ScenarioId = 'sarhu',
    private readonly deployment: 'campaign' | 'mass-benchmark' = 'campaign',
  ) {
    const source = dispatches && dispatches.length > 0 ? dispatches : DISPATCH_TIMELINE;
    this.dispatchSource = [...source].sort((a, b) => a.timeSec - b.timeSec);
    this.activeDispatches = this.dispatchSource;
    this.reset(scaleRatio, scenario);
  }

  public getScaleRatio(): number {
    return this.scaleRatio;
  }

  public getScenario(): ScenarioId {
    return this.scenario;
  }

  public reset(scaleRatio?: number, scenario?: ScenarioId): void {
    this.resetBattle(scaleRatio, scenario, null);
  }

  private resetBattle(scaleRatio: number | undefined, scenario: ScenarioId | undefined, drill: TrainingDrillId | null): void {
    if (scaleRatio !== undefined) {
      this.scaleRatio = clamp(scaleRatio, 0.25, 3.0);
    }
    if (scenario !== undefined) {
      this.scenario = scenario;
    }

    setActiveScenario(this.scenario);
    this.fieldScreen = undefined;
    this.campaignRoutes = this.scenario === 'sarhu' && this.deployment === 'campaign' ? new CampaignRoutes() : undefined;
    invalidateTerrainCache();

    this.timeSec = 0;
    this.simTick = 0;
    this.paused = false;
    this.outcome = 'ONGOING';
    this.trainingCampCapture = 0;
    this.jointDefense = false;
    this.trainingOrdered = false;
    this.postureStep = 0;
    this.trainingDrillId = drill;
    this.trainingEnemyArrivalSec = null;
    [this.guideIndex, this.guideEnd] = fieldGuideRange(drill);
    this.trainingDrillCleared = false;
    this.trainingDrillFailed = false;
    this.evacuatedSoldiers = 0;
    this.evacuatedSquads = 0;
    this.mingInitial = 0;
    this.halfCrossingInitial = 0;
    this.jinInitial = 0;
    this.wave1InitialJin = 0;
    this.totalExpectedJin = 0;
    this.jinKills = 0;
    this.waveIndex = 1;
    this.beaconTime = 0;
    this.battleStage = 2;
    this.jilinReinforcementTriggered = false;
    this.campaignAct = 1;
    this.triggeredCutscenes.clear();

    this.arrivedOnEastBank.clear();
    this.returnedAfterReport = 0;
    for (const counts of this.fieldCounts) counts.ming = counts.rear = counts.jin = 0;
    this.capturePoints =
      this.scenario === 'sarhu'
        ? LEVEL1_CAPTURE_POINTS.map((cp) => ({
            id: cp.id,
            fortId: cp.fortId,
            name: cp.name,
            shortLabel: cp.shortLabel,
            x: cp.x,
            z: cp.z,
            radius: cp.radius,
            owner: 'neutral',
            progress: 0,
            contested: false,
          }))
        : [];
    this.openingAmbushTriggered = false;
    this.obj1Done = false;
    this.obj2Done = false;
    this.forceWave3 = false;
    this.forceWave4 = false;
    this.sarhuCampFallen = false;
    this.objectiveText =
      this.scenario === 'training'
        ? (drill ? TRAINING_DRILLS[drill].text : POSTURE_GUIDE[0].text)
        : '目标一：沿河口—台地进军轴列阵推进。后金前哨可见，尚未接战';
    this.windSandIntensity = 0;
    this.nightTorchIntensity = 0;
    this.noCombatSec = 0;
    this.stalemateWarning = null;
    this.rngState = 16190301;

    this.squads.length = 0;
    this.squadMap.clear();
    this.soldiers.length = 0;
    this.pendingImpacts.length = 0;
    this.triggeredReports.length = 0;
    this.triggeredReportIds.clear();
    this.frameEvents.length = 0;
    this.separationBodiesBuffer.length = 0;
    this.squadsOutCache.length = 0;
    this.soldiersOutCache.length = 0;
    this.aiViewsCache.length = 0;

    this.initFortifications();

    this.ai.reset(this.scaleRatio);
    if (this.scenario === 'training') {
      this.activeDispatches = TRAINING_DISPATCHES;
      this.spawnTrainingForces();
      this.wave1InitialJin = this.jinInitial;
      this.totalExpectedJin = this.jinInitial;
    } else if (this.deployment === 'campaign') {
      this.activeDispatches = [{ id: 'ford-orders', timeSec: 0, tag: '渡口军令', theater: 'player',
        title: '【玩法改编】重车留在河西，先遣四队候令',
        body: `${CROSSING_ORDER}。先遣上岸迫退守哨后，后队四阵在河西候令。` }];
      this.objectiveText = CROSSING_ORDER;
      this.spawnCrossingEchelon(false);
      this.wave1InitialJin = this.jinInitial;
      this.totalExpectedJin = this.jinInitial + 640 + 520;
      this.updateSquadDoctrineStates();
      this.refreshSquadStats();
    } else {
      this.activeDispatches = this.dispatchSource;
      this.spawnInitialForces();
      this.wave1InitialJin = this.jinInitial;
      const waveScale = this.scaleRatio >= 2.5 ? 1.0 : this.scaleRatio;
      let extraJin = 0;
      for (const w of REINFORCEMENT_WAVES) {
        extraJin += Math.max(12, Math.round(w.spec.count * waveScale));
      }
      this.totalExpectedJin = this.wave1InitialJin + extraJin;
    }
    if (this.scenario === 'training' && this.guideIndex < this.guideEnd) this.objectiveText = FIELD_GUIDE[this.guideIndex].text;
    this.processDispatches();
  }

  /**
   * 演武训练场六幕实战教学加载器：按幕预设克制演练双方阵位，独立隔离不干扰第一关萨尔浒。
   */
  public loadTrainingDrill(drillId: TrainingDrillId): void {
    this.resetBattle(undefined, 'training', drillId);
    if (!this.guideEnd) this.objectiveText = TRAINING_DRILLS[drillId].text;
    this.selectSquads(TRAINING_DRILLS[drillId].squads);
  }

  private isDrillSquad(id: string): boolean {
    if (!this.trainingDrillId) return true;
    const ids: readonly string[] = TRAINING_DRILLS[this.trainingDrillId].squads;
    return ids.includes(id);
  }

  public setTrainingPosture(posture: TrainingPosture): void {
    if (this.scenario !== 'training' || this.outcome !== 'ONGOING') return;
    const selected = this.collectObeyingSelectedMingSquads();
    if (!selected.length) return;
    const deploy = posture === 'defend' && this.isWholeTrainingForce(selected);
    if (deploy || posture !== 'defend') this.jointDefense = deploy;
    for (const sq of selected) {
      this.clearSquadGarrison(sq);
      sq.groundFireTarget = undefined;
      if (sq.trainingPosture !== posture && isArtilleryUnit(sq.unitType)) {
        for (const m of sq.members) if (isArtilleryUnit(m.unitType)) m.wagonReforming = true;
      }
      sq.trainingPosture = posture;
      sq.tacticalFlags &= ~(TACTICAL_FLAG.BRACED | TACTICAL_FLAG.ATTACK_MOVE);
      sq.practicedPostures?.add(posture);
      sq.customCols = TRAINING_COLUMNS[posture];
      // The dense combat modifier is earned once the new personal slots are occupied.
      sq.formationShape = 'line';
      sq.ranksDirty = true;
      sq.slotUpdateTick = 0;
      sq.attackTargetSquadId = null;
      sq.attackMove = posture === 'attack' && sq.command === 'MOVE';
      if (sq.attackMove) sq.tacticalFlags |= TACTICAL_FLAG.ATTACK_MOVE;
      sq.attackMoveResumePt = sq.attackMove ? { x: sq.targetX, z: sq.targetZ } : null;
      if (sq.command !== 'MOVE') {
        sq.command = 'HOLD_FORMATION';
        sq.targetX = sq.centerX;
        sq.targetZ = sq.centerZ;
        sq.waypoints.length = 0;
      }
    }
    if (deploy) {
      const mean = (squads: InternalSquad[], axis: 'centerX' | 'centerZ') =>
        squads.reduce((sum, sq) => sum + sq[axis], 0) / squads.length;
      const x = mean(selected, 'centerX'), z = mean(selected, 'centerZ');
      const enemies = this.squads.filter(sq => sq.faction === 'laterjin' && sq.aliveCount && !sq.evacuated && sq.orderState !== 'ROUTED');
      const facing = enemies.length
        ? safeAtan2(mean(enemies, 'centerX') - x, mean(enemies, 'centerZ') - z, Math.PI / 2)
        : Math.PI / 2;
      for (const sq of selected) sq.waypoints.length = 0;
      this.applyMoveTargets(selected, this.trainingMoveTargets(selected, x, z, facing));
    }
    if (!this.trainingDrillId && this.trainingEnemyArrivalSec === null &&
        POSTURE_GUIDE[this.postureStep]?.posture === posture && this.isWholeTrainingForce(selected)) {
      this.postureStep++;
      this.objectiveText = POSTURE_GUIDE[this.postureStep]?.text ?? DEPLOYMENT_HINT;
    }
    this.trainingOrdered = true;
  }

  public togglePause(): void {
    this.paused = !this.paused;
  }

  public setPaused(p: boolean): void {
    this.paused = p;
  }

  public getPaused(): boolean {
    return this.paused;
  }

  public getOutcome(): BattleOutcome {
    return this.outcome;
  }

  public selectAllMingSquads(): void {
    for (const sq of this.squads) {
      sq.selected =
        sq.faction === 'ming' && sq.isVanguardPlayer && this.isDrillSquad(sq.id) && !sq.evacuated && sq.aliveCount > 0;
    }
  }

  public selectSquads(ids: readonly string[], additive = false): void {
    const idSet = new Set(ids);
    for (const sq of this.squads) {
      if (sq.faction !== 'ming' || !sq.isVanguardPlayer || !this.isDrillSquad(sq.id) || sq.evacuated || sq.aliveCount <= 0) {
        sq.selected = false;
        continue;
      }
      if (idSet.has(sq.id)) sq.selected = true;
      else if (!additive) sq.selected = false;
    }
  }

  public selectSquadAt(worldX: number, worldZ: number, additive = false): string | null {
    if (Number.isNaN(worldX) || Number.isNaN(worldZ)) return null;

    let bestSquad: InternalSquad | null = null;
    let bestDist = Infinity;

    for (const sq of this.squads) {
      if (sq.faction !== 'ming' || !sq.isVanguardPlayer || !this.isDrillSquad(sq.id) || sq.evacuated || sq.aliveCount <= 0) {
        continue;
      }
      const centerDist = hypot(sq.centerX - worldX, sq.centerZ - worldZ);
      const centerRadius = Math.max(14.5, Math.sqrt(sq.aliveCount) * (sq.isCavalry ? 1.75 : 1.35));
      let effectiveDist = centerDist <= centerRadius ? centerDist : Infinity;

      for (const s of sq.members) {
        if (!s.alive) continue;
        const d = hypot(s.x - worldX, s.z - worldZ);
        if (d <= 4.0 && d < effectiveDist) effectiveDist = d;
      }

      if (effectiveDist < bestDist) {
        bestDist = effectiveDist;
        bestSquad = sq;
      }
    }

    if (!bestSquad) {
      if (!additive) {
        for (const sq of this.squads) sq.selected = false;
      }
      return null;
    }

    if (!additive) {
      for (const sq of this.squads) sq.selected = sq.id === bestSquad.id;
    } else {
      bestSquad.selected = true;
    }
    return bestSquad.id;
  }

  public selectSquadsInRect(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    additive = false,
  ): void {
    const x0 = Math.min(minX, maxX);
    const x1 = Math.max(minX, maxX);
    const z0 = Math.min(minZ, maxZ);
    const z1 = Math.max(minZ, maxZ);

    const picked: string[] = [];
    for (const sq of this.squads) {
      if (sq.faction !== 'ming' || !sq.isVanguardPlayer || !this.isDrillSquad(sq.id) || sq.evacuated || sq.aliveCount <= 0) {
        continue;
      }
      if (sq.centerX >= x0 && sq.centerX <= x1 && sq.centerZ >= z0 && sq.centerZ <= z1) {
        picked.push(sq.id);
        continue;
      }
      let inside = 0;
      for (const s of sq.members) {
        if (s.alive && s.x >= x0 && s.x <= x1 && s.z >= z0 && s.z <= z1) inside++;
      }
      if (inside >= Math.max(1, ((sq.aliveCount + 3) / 4) | 0)) {
        picked.push(sq.id);
      }
    }
    this.selectSquads(picked, additive);
  }

  public findSquadAt(
    worldX: number,
    worldZ: number,
    factionFilter?: Faction,
  ): SquadSnapshot | null {
    if (Number.isNaN(worldX) || Number.isNaN(worldZ)) return null;
    let bestSquad: InternalSquad | null = null;
    let bestDist = Infinity;

    for (const sq of this.squads) {
      if (sq.evacuated || sq.aliveCount <= 0) continue;
      if (factionFilter && sq.faction !== factionFilter) continue;

      const centerDist = hypot(sq.centerX - worldX, sq.centerZ - worldZ);
      const centerRadius = Math.max(15.5, Math.sqrt(sq.aliveCount) * (sq.isCavalry ? 1.85 : 1.45));
      let effectiveDist = centerDist <= centerRadius ? centerDist : Infinity;

      for (const s of sq.members) {
        if (!s.alive) continue;
        const d = hypot(s.x - worldX, s.z - worldZ);
        if (d <= 4.5 && d < effectiveDist) effectiveDist = d;
      }

      if (effectiveDist < bestDist) {
        bestDist = effectiveDist;
        bestSquad = sq;
      }
    }

    return bestSquad ? this.toSquadSnapshot(bestSquad) : null;
  }

  public issueMove(
    worldX: number,
    worldZ: number,
    facing?: number,
    options?: {
      appendWaypoint?: boolean;
      preserveFormation?: boolean;
      attackMove?: boolean;
    },
  ): void {
    if (Number.isNaN(worldX) || Number.isNaN(worldZ)) return;
    const obeying = this.collectObeyingSelectedMingSquads();
    if (obeying.length === 0) return;
    for (const sq of obeying) sq.groundFireTarget = undefined;
    if (this.scenario === 'training') this.trainingOrdered = true;

    const centers: Vec2[] = obeying.map((sq) => ({ x: sq.centerX, z: sq.centerZ }));
    const unitTypes = obeying.map((sq) => sq.unitType);
    const squadCounts = obeying.map((sq) => sq.aliveCount);
    const targets = obeying.every(sq => sq.trainingPosture)
      ? this.trainingMoveTargets(obeying, worldX, worldZ, facing)
      : options?.preserveFormation
      ? computePreserveFormationTargets(centers, worldX, worldZ, facing, unitTypes, squadCounts)
      : computeMultiSquadTargets(centers, worldX, worldZ, facing, unitTypes, squadCounts);

    if (options?.appendWaypoint) {
      const count = Math.min(obeying.length, targets.length);
      for (let i = 0; i < count; i++) {
        const sq = obeying[i];
        const tgt = targets[i];
        this.clearSquadGarrison(sq);
        sq.attackTargetSquadId = null;
        sq.resumeWithdrawAfterRally = false;
        const movingNow =
          sq.command === 'MOVE' && hypot(sq.targetX - sq.centerX, sq.targetZ - sq.centerZ) > 2.5;
        if (movingNow) {
          if (sq.waypoints.length < 6) {
            sq.waypoints.push({ x: tgt.x, z: tgt.z, facing: sq.trainingPosture ? tgt.facing : undefined });
          }
          if (sq.attackMove) {
            sq.attackMoveResumePt = { x: tgt.x, z: tgt.z };
          }
          this.frameEvents.push({
            type: 'command_issued',
            x: tgt.x,
            y: sampleTerrainHeight(tgt.x, tgt.z),
            z: tgt.z,
            faction: 'ming',
            command: 'MOVE',
            squadId: sq.id,
          });
        } else {
          sq.waypoints.length = 0;
          sq.customCols = null;
          sq.attackMove = Boolean(options?.attackMove);
          sq.attackMoveResumePt = sq.attackMove ? { x: tgt.x, z: tgt.z } : null;
          this.applyMoveTargets([sq], [tgt]);
        }
      }
      return;
    }

    for (const sq of obeying) {
      this.clearSquadGarrison(sq);
      sq.attackTargetSquadId = null;
      sq.customCols = null;
      sq.waypoints.length = 0;
      sq.attackMove = Boolean(options?.attackMove);
      sq.attackMoveResumePt = null;
    }

    this.applyMoveTargets(obeying, targets);
    if (options?.attackMove) {
      for (let i = 0; i < obeying.length && i < targets.length; i++) {
        obeying[i].attackMoveResumePt = { x: targets[i].x, z: targets[i].z };
      }
    }
  }

  private isWholeTrainingForce(selected: InternalSquad[]): boolean {
    return selected.length > 1 && selected.length === this.squads.filter(sq =>
      sq.trainingPosture && sq.aliveCount > 0 && !sq.evacuated && sq.orderState !== 'ROUTED').length;
  }

  // Translate the selected layout as a single footprint. Clamp the footprint as a whole
  // so flank formations retain their distinct routes even for an order on the map edge.
  private trainingMoveTargets(squads: InternalSquad[], x: number, z: number, facing?: number): SquadMoveTarget[] {
    const homes = squads.map(sq => TRAINING_ROSTER[sq.squadIndex]);
    const mean = (values: number[]) => values.reduce((sum, n) => sum + n, 0) / values.length;
    const angle = facing ?? safeAtan2(x - mean(squads.map(s => s.centerX)), z - mean(squads.map(s => s.centerZ)), squads[0].facing);
    const stations = this.jointDefense && this.isWholeTrainingForce(squads) ? homes.map(home => {
      const [forward, left] = DEFENSE_STATIONS[home.id];
      return { x: forward * Math.sin(angle) + left * Math.cos(angle),
        z: forward * Math.cos(angle) - left * Math.sin(angle) };
    }) : homes;
    const cx = mean(stations.map(h => h.x));
    const cz = mean(stations.map(h => h.z));
    const xs = stations.map(h => h.x - cx);
    const zs = stations.map(h => h.z - cz);
    // A rotated mounted block needs up to 17 m from centre to corner.
    const margin = stations === homes ? 16 : 18;
    const hx = TRAINING_WORLD.playableHalfX - margin;
    const hz = TRAINING_WORLD.playableHalfZ - margin;
    const ax = clamp(x, -hx - Math.min(...xs), hx - Math.max(...xs));
    const az = clamp(z, -hz - Math.min(...zs), hz - Math.max(...zs));
    return stations.map((_, i) => ({ x: ax + xs[i], z: az + zs[i], facing: angle }));
  }

  public issueMoveLine(startWorld: Vec2, endWorld: Vec2): void {
    const obeying = this.collectObeyingSelectedMingSquads();
    if (obeying.length === 0) return;
    for (const sq of obeying) {
      this.clearSquadGarrison(sq);
      sq.attackTargetSquadId = null;
      sq.waypoints.length = 0;
      sq.attackMove = false;
      sq.attackMoveResumePt = null;
      sq.tacticalFlags &= ~TACTICAL_FLAG.ATTACK_MOVE;
    }
    if (obeying.every(sq => sq.trainingPosture)) {
      const x = (startWorld.x + endWorld.x) / 2;
      const z = (startWorld.z + endWorld.z) / 2;
      const dx = endWorld.x - startWorld.x;
      const dz = endWorld.z - startWorld.z;
      const side = (x - obeying[0].centerX) * -dz + (z - obeying[0].centerZ) * dx < 0 ? -1 : 1;
      this.applyMoveTargets(obeying, this.trainingMoveTargets(obeying, x, z, safeAtan2(-side * dz, side * dx, obeying[0].facing)));
      return;
    }
    const singleSpacing = obeying.length === 1 && obeying[0].isCavalry ? 2.2 : 1.38;
    const centers: Vec2[] = obeying.map((sq) => ({ x: sq.centerX, z: sq.centerZ }));
    const unitTypes = obeying.map((sq) => sq.unitType);
    const squadCounts = obeying.map((sq) => sq.aliveCount);
    const targets = computeLineFormationTargets(
      centers,
      startWorld,
      endWorld,
      singleSpacing,
      unitTypes,
      squadCounts,
    );
    this.applyMoveTargets(obeying, targets);
  }

  private applyMoveTargets(obeying: InternalSquad[], targets: SquadMoveTarget[]): void {
    if (this.scenario === 'training' && obeying.length > 0) {
      this.trainingOrdered = true;
    }
    const count = Math.min(obeying.length, targets.length);
    for (let i = 0; i < count; i++) {
      const sq = obeying[i];
      const tgt = targets[i];
      sq.groundFireTarget = undefined;
      sq.command = sq.awaitingChargeDestination ? 'CHARGE' : 'MOVE';
      sq.awaitingChargeDestination = false;
      sq.resumeWithdrawAfterRally = false;
      sq.targetX = tgt.x;
      sq.targetZ = tgt.z;
      sq.facing = tgt.facing;
      if (sq.trainingPosture) {
        sq.customCols = TRAINING_COLUMNS[sq.trainingPosture];
        sq.attackMove = sq.trainingPosture === 'attack';
        sq.attackMoveResumePt = sq.attackMove ? { x: tgt.x, z: tgt.z } : null;
      } else if (tgt.customCols !== undefined) {
        sq.customCols = tgt.customCols;
        if (sq.formationShape === 'special') sq.formationShape = 'line';
      } else {
        sq.customCols = null;
      }
      sq.withdrawWaypointIdx = 0;
      sq.slotUpdateTick = 0;
      if (sq.attackMove) sq.tacticalFlags |= TACTICAL_FLAG.ATTACK_MOVE;
      else sq.tacticalFlags &= ~TACTICAL_FLAG.ATTACK_MOVE;

      this.frameEvents.push({
        type: 'command_issued',
        x: tgt.x,
        y: sampleTerrainHeight(tgt.x, tgt.z),
        z: tgt.z,
        faction: 'ming',
        command: sq.command,
        squadId: sq.id,
      });
    }
  }

  /** 单次校场点射。合法目标覆盖待发指令，已离弦/出膛的齐射继续飞行。 */
  public issueGroundFire(x: number, z: number): number {
    if (this.scenario !== 'training' || this.outcome !== 'ONGOING' ||
        !Number.isFinite(x) || !Number.isFinite(z) ||
        Math.abs(x) > TRAINING_WORLD.playableHalfX || Math.abs(z) > TRAINING_WORLD.playableHalfZ) return 0;

    let accepted = 0;
    for (const sq of this.collectObeyingSelectedMingSquads()) {
      if (sq.unitType !== 'ming_archer' && sq.unitType !== 'ming_wagon_artillery') continue;
      if (!this.inGroundFireRange(sq, x, z)) continue;
      if (!sq.members.some(s => s.alive && s.unitType === sq.unitType &&
          (s.unitType !== 'ming_archer' || s.arrowsLeft > 0))) continue;
      if (isArtilleryUnit(sq.unitType)) for (const m of sq.members) m.wagonReforming = false;
      sq.groundFireTarget = { x, z };
      sq.attackTargetSquadId = null;
      sq.waypoints.length = 0;
      sq.attackMove = false;
      sq.attackMoveResumePt = null;
      sq.tacticalFlags &= ~TACTICAL_FLAG.ATTACK_MOVE;
      sq.resumeWithdrawAfterRally = false;
      if (!sq.garrisonFortId) {
        sq.command = 'HOLD_FORMATION';
        sq.targetX = sq.centerX;
        sq.targetZ = sq.centerZ;
      }
      this.frameEvents.push({ type: 'command_issued', command: 'ATTACK', squadId: sq.id,
        faction: 'ming', x, y: sampleTerrainHeight(x, z), z });
      accepted++;
    }
    if (accepted) this.trainingOrdered = true;
    return accepted;
  }

  private inGroundFireRange(sq: InternalSquad, x: number, z: number): boolean {
    const range = getGroundFireRange(sq.unitType, sq.fireMode);
    const d = hypot(x - sq.centerX, z - sq.centerZ);
    return range !== null && d >= range.min && d <= range.max;
  }

  public issueAttackSquad(targetSquadId: string, forceCharge = false): void {
    const tgt = this.squadMap.get(targetSquadId);
    if (!tgt || tgt.faction !== 'laterjin' || tgt.evacuated || tgt.aliveCount <= 0) return;

    const obeying = this.collectObeyingSelectedMingSquads();
    if (obeying.length === 0) return;
    if (this.scenario === 'training') this.trainingOrdered = true;

    for (const sq of obeying) {
      sq.awaitingChargeDestination = false;
      sq.groundFireTarget = undefined;
      const isRangedMing =
        sq.unitType === 'ming_matchlock' ||
        sq.unitType === 'ming_wagon_artillery' ||
        (sq.unitType === 'ming_archer' && sq.quiverRatio > 0);
      const dx = tgt.centerX - sq.centerX;
      const dz = tgt.centerZ - sq.centerZ;
      const distToTarget = hypot(dx, dz);
      const garrisonFort =
        sq.command === 'GARRISON' && sq.garrisonFortId !== null
          ? this.fortDefMap.get(sq.garrisonFortId)
          : undefined;
      const keepWallGarrison = Boolean(
        isRangedMing &&
          garrisonFort &&
          sq.onWallCount > 0 &&
          distToTarget <=
            UNIT_PROFILES[sq.unitType].rangedRange *
              (garrisonFort.kind === 'watchtower' ? 1.38 : 1.28) +
              12.0,
      );

      if (keepWallGarrison) {
        sq.attackTargetSquadId = targetSquadId;
        sq.waypoints.length = 0;
        sq.attackMove = false;
        sq.attackMoveResumePt = null;
        sq.tacticalFlags &= ~TACTICAL_FLAG.ATTACK_MOVE;
        sq.resumeWithdrawAfterRally = false;
        sq.facing = safeAtan2(dx, dz, sq.facing);
        this.frameEvents.push({
          type: 'command_issued',
          x: tgt.centerX,
          y: sampleTerrainHeight(tgt.centerX, tgt.centerZ),
          z: tgt.centerZ,
          faction: 'ming',
          command: 'ATTACK',
          squadId: sq.id,
        });
        continue;
      }

      this.clearSquadGarrison(sq);
      sq.attackTargetSquadId = targetSquadId;
      sq.waypoints.length = 0;
      sq.attackMove = false;
      sq.attackMoveResumePt = null;
      sq.tacticalFlags &= ~TACTICAL_FLAG.ATTACK_MOVE;
      sq.resumeWithdrawAfterRally = false;
      sq.slotUpdateTick = 0;
      // 鸟铳与有箭步弓严禁盲目肉搏冲锋：收到 CHARGE 自动降级为 ATTACK（推进至有效射程停步开火）
      sq.command = isRangedMing
        ? 'ATTACK'
        : forceCharge || sq.isCavalry
          ? 'CHARGE'
          : 'ATTACK';
      if (sq.command === 'CHARGE') {
        sq.chargeSurgeTimer = 5.5;
      }
      sq.facing = safeAtan2(dx, dz, sq.facing);

      if (isRangedMing) {
        const holdRange =
          sq.unitType === 'ming_wagon_artillery'
            ? sq.fireMode === 'SALVO_FIRE'
              ? 33.0
              : 58.0
            : sq.unitType === 'ming_archer'
              ? 42.0
              : 39.0;
        if (distToTarget <= holdRange || (this.scenario === 'training' && isArtilleryUnit(sq.unitType))) {
          sq.targetX = sq.centerX;
          sq.targetZ = sq.centerZ;
        } else {
          const ratio = (distToTarget - (holdRange - 4.0)) / Math.max(1, distToTarget);
          sq.targetX = sq.centerX + dx * ratio;
          sq.targetZ = sq.centerZ + dz * ratio;
        }
      } else {
        sq.targetX = tgt.centerX;
        sq.targetZ = tgt.centerZ;
      }

      this.frameEvents.push({
        type: 'command_issued',
        x: tgt.centerX,
        y: sampleTerrainHeight(tgt.centerX, tgt.centerZ),
        z: tgt.centerZ,
        faction: 'ming',
        command: sq.command,
        squadId: sq.id,
      });
    }
  }

  public setFormationShape(shape: FormationShape): void {
    if (this.scenario === 'training' && this.squads[0]?.trainingPosture) {
      this.setTrainingPosture(shape === 'dense' ? 'defend' : shape === 'loose' ? 'march' : 'attack');
      return;
    }
    const obeying = this.collectObeyingSelectedMingSquads();
    if (obeying.length === 0) return;
    if (this.scenario === 'training') this.trainingOrdered = true;
    for (const sq of obeying) {
      sq.formationShape = shape;
      sq.groundFireTarget = undefined;
      sq.customCols = null;
      sq.slotUpdateTick = 0;
      if (sq.unitType === 'ming_matchlock') sq.ranksDirty = true;
    }
  }

  public toggleFireAtWill(): boolean {
    const selected = this.collectObeyingSelectedMingSquads().filter(
      (s) =>
        s.unitType === 'ming_matchlock' ||
        s.unitType === 'ming_archer' ||
        s.unitType === 'ming_wagon_artillery',
    );
    if (selected.length === 0) return true;
    if (this.scenario === 'training') this.trainingOrdered = true;
    const next = !selected.every((s) => s.fireAtWill);
    for (const sq of selected) {
      sq.fireAtWill = next;
      sq.groundFireTarget = undefined;
    }
    return next;
  }

  /**
   * 切换选中火绳鸟铳营或车营火炮的射击模式（鸟铳：分层轮放 ↔ 齐射爆发；炮车：佛郎机铁弹 ↔ 虎蹲霰弹）【游戏改编】
   * 步弓营只读 ARC_FIRE，不受此开关改写。
   */
  public toggleFireMode(): RangedFireMode {
    const selected = this.collectObeyingSelectedMingSquads().filter(
      (s) => s.unitType === 'ming_matchlock' || s.unitType === 'ming_wagon_artillery',
    );
    if (selected.length === 0) return 'RANK_FIRE';
    if (this.scenario === 'training') this.trainingOrdered = true;
    const next: 'RANK_FIRE' | 'SALVO_FIRE' = selected.every((s) => s.fireMode === 'SALVO_FIRE')
      ? 'RANK_FIRE'
      : 'SALVO_FIRE';
    this.setFireMode(next);
    return next;
  }

  public setFireMode(mode: 'RANK_FIRE' | 'SALVO_FIRE'): void {
    const selected = this.collectObeyingSelectedMingSquads().filter(
      (s) => s.unitType === 'ming_matchlock' || s.unitType === 'ming_wagon_artillery',
    );
    if (selected.length === 0) return;
    if (this.scenario === 'training') this.trainingOrdered = true;
    for (const sq of selected) {
      if (sq.fireMode === mode) continue;
      sq.fireMode = mode;
      sq.groundFireTarget = undefined;
      if (sq.unitType === 'ming_wagon_artillery') {
        sq.volleyReady = Math.min(sq.volleyReady, 0.72);
        const reloadSec =
          mode === 'SALVO_FIRE'
            ? WAGON_ARTILLERY_TUNING.CANISTER_RELOAD_SEC
            : WAGON_ARTILLERY_TUNING.IRON_RELOAD_SEC;
        sq.volleyCooldown = Math.max(0, (1 - sq.volleyReady) * reloadSec);
        continue;
      }
      if (mode === 'SALVO_FIRE') {
        // 切至齐射时需等当前各班整备齐备，不赠送免费瞬发连射
        sq.volleyReady = Math.min(sq.volleyReady, 0.72);
        const remSalvo = Math.max(0, (1 - sq.volleyReady) * MATCHLOCK_TUNING.SALVO_RELOAD_SEC);
        sq.rankCooldowns[0] = Math.min(sq.rankCooldowns[0], remSalvo);
        sq.rankCooldowns[1] = Math.min(sq.rankCooldowns[1], remSalvo);
        sq.rankCooldowns[2] = Math.min(sq.rankCooldowns[2], remSalvo);
      } else {
        // 切回分层轮放时按当前班次顺序错峰初始化，且不免费清零刚打空的冷却
        const stepCd = MATCHLOCK_TUNING.RANK_FIRE_INTERVAL_SEC;
        const baseCd = Math.max(0, (1 - sq.volleyReady) * stepCd);
        sq.volleyRankIndex = 0;
        sq.rankCooldowns[0] = Math.max(baseCd, Math.min(sq.rankCooldowns[0], stepCd));
        sq.rankCooldowns[1] = Math.max(baseCd + stepCd, Math.min(sq.rankCooldowns[1], stepCd * 2));
        sq.rankCooldowns[2] = Math.max(
          baseCd + stepCd * 2,
          Math.min(sq.rankCooldowns[2], MATCHLOCK_TUNING.RANK_RELOAD_SEC),
        );
      }
    }
  }

  public issueCommand(cmd: SquadCommand, targetFortId?: string): void {
    // Routed soldiers keep fleeing. A selected detachment remembers the recall
    // and joins the west road from its actual rally position.
    if (this.campaignRoutes && cmd === 'WITHDRAW') {
      for (const sq of this.squads) {
        if (sq.selected && sq.isVanguardPlayer && sq.orderState === 'ROUTED' && !sq.evacuated) {
          sq.resumeWithdrawAfterRally = true;
        }
      }
    }
    const obeying = this.collectObeyingSelectedMingSquads();
    if (obeying.length === 0) return;
    if (this.scenario === 'training') this.trainingOrdered = true;

    for (const sq of obeying) {
      sq.groundFireTarget = undefined;
      sq.slotUpdateTick = 0;
      sq.waypoints.length = 0;
      sq.attackMove = false;
      sq.attackMoveResumePt = null;
      sq.tacticalFlags &= ~TACTICAL_FLAG.ATTACK_MOVE;
      sq.awaitingChargeDestination = false;
      sq.resumeWithdrawAfterRally = cmd === 'WITHDRAW';

      if (cmd === 'GARRISON') {
        const fort = this.resolveTargetFriendlyFort(sq, targetFortId);
        if (!fort) continue;
        if (sq.isCavalry || isArtilleryUnit(sq.unitType)) {
          // 骑兵与偏厢炮车严禁登墙：在垒外门侧机动护卫/布阵
          this.clearSquadGarrison(sq);
          sq.attackTargetSquadId = null;
          sq.command = 'MOVE';
          const outPt = nudgeToSafeTerrain(
            fort.center.x + Math.sin(fort.facing) * (fort.radius + 9.0),
            fort.center.z + Math.cos(fort.facing) * (fort.radius + 9.0),
            1.0,
            true,
          );
          sq.targetX = outPt.x;
          sq.targetZ = outPt.z;
          sq.facing = fort.facing;
        } else if (sq.unitType === 'ming_archer' || sq.unitType === 'ming_matchlock') {
          if (sq.garrisonFortId && sq.garrisonFortId !== fort.id) {
            this.clearSquadGarrison(sq);
          }
          sq.attackTargetSquadId = null;
          sq.command = 'GARRISON';
          sq.garrisonFortId = fort.id;
          const aliveList: InternalSoldier[] = [];
          for (let j = 0; j < sq.members.length; j++) {
            if (sq.members[j].alive) aliveList.push(sq.members[j]);
          }
          this.assignSortedRampartSlots(sq, fort, aliveList);
          for (let j = 0; j < aliveList.length; j++) {
            const m = aliveList[j];
            m.dismounting = false;
            m.dismountFortId = null;
            m.garrisonClimbing = true;
          }
          sq.targetX = fort.center.x;
          sq.targetZ = fort.center.z;
          sq.facing = fort.facing;
        } else {
          // 长枪 / 刀盾：于城门/壁足内侧结阵守门（不登马道）
          this.clearSquadGarrison(sq);
          sq.attackTargetSquadId = null;
          sq.command = 'GARRISON';
          sq.garrisonFortId = fort.id;
          const gatePt = this.getFortGateDefensePoint(fort);
          sq.targetX = gatePt.x;
          sq.targetZ = gatePt.z;
          sq.facing = fort.facing;
        }

        this.frameEvents.push({
          type: 'command_issued',
          x: sq.targetX,
          y: sampleTerrainHeight(sq.targetX, sq.targetZ) + (sq.unitType === 'ming_archer' || sq.unitType === 'ming_matchlock' ? fort.wallHeight : 0),
          z: sq.targetZ,
          faction: 'ming',
          command: sq.command,
          targetFortId: fort.id,
          squadId: sq.id,
        });
        continue;
      }

      const keepWallHold =
        cmd === 'HOLD_FORMATION' &&
        (sq.unitType === 'ming_archer' || sq.unitType === 'ming_matchlock') &&
        sq.command === 'GARRISON' &&
        sq.garrisonFortId !== null &&
        sq.onWallCount > 0;

      if (keepWallHold) {
        sq.attackTargetSquadId = null;
        const threat = this.findNearestEnemySquad(sq, 90);
        if (threat) {
          sq.facing = safeAtan2(threat.centerX - sq.centerX, threat.centerZ - sq.centerZ, sq.facing);
        }
        this.frameEvents.push({
          type: 'command_issued',
          x: sq.centerX,
          y: sq.centerY,
          z: sq.centerZ,
          faction: 'ming',
          command: 'HOLD_FORMATION',
          squadId: sq.id,
        });
        continue;
      }

      this.clearSquadGarrison(sq);
      if (cmd === 'HOLD_FORMATION') {
        sq.attackTargetSquadId = null;
        sq.command = 'HOLD_FORMATION';
        sq.targetX = sq.centerX;
        sq.targetZ = sq.centerZ;
        const threat = this.findNearestEnemySquad(sq, 90);
        if (threat) {
          sq.facing = safeAtan2(threat.centerX - sq.centerX, threat.centerZ - sq.centerZ, sq.facing);
        }
        if (this.campaignRoutes && !this.fieldScreen && this.campaignAct >= 2 &&
            sq.unitType === 'ming_spearman' && !sq.inFord && sq.meleeRatio === 0 &&
            getMapRegion(sq.centerX, sq.centerZ) === 'east_peninsula') {
          this.fieldScreen = { x: sq.centerX, z: sq.centerZ, facing: sq.facing, expires: this.timeSec + 90 };
        }
      } else if (cmd === 'STOP') {
        if (isArtilleryUnit(sq.unitType)) for (const m of sq.members) m.wagonReforming = false;
        sq.attackTargetSquadId = null;
        sq.command = 'STOP';
        sq.targetX = sq.centerX;
        sq.targetZ = sq.centerZ;
      } else if (cmd === 'MOVE') {
        sq.attackTargetSquadId = null;
        sq.command = 'MOVE';
      } else if (cmd === 'ATTACK' || cmd === 'CHARGE') {
        const isRangedMing =
          sq.unitType === 'ming_matchlock' ||
          sq.unitType === 'ming_wagon_artillery' ||
          (sq.unitType === 'ming_archer' && sq.quiverRatio > 0);
        const effectiveCmd: SquadCommand =
          cmd === 'CHARGE' && isRangedMing ? 'ATTACK' : cmd;
        const curTgt = sq.attackTargetSquadId ? this.squadMap.get(sq.attackTargetSquadId) : null;
        const groundCharge = this.campaignRoutes && cmd === 'CHARGE' && !curTgt &&
          (sq.command === 'MOVE' || sq.command === 'CHARGE');
        const threat = groundCharge ? null :
          curTgt && !curTgt.evacuated && curTgt.aliveCount > 0
            ? curTgt
            : this.findNearestEnemySquad(sq, this.campaignRoutes && cmd === 'CHARGE' ? 60 : 150);
        if (threat) {
          sq.attackTargetSquadId = threat.id;
          sq.command = effectiveCmd;
          if (effectiveCmd === 'CHARGE') sq.chargeSurgeTimer = 5.5;
          sq.facing = safeAtan2(threat.centerX - sq.centerX, threat.centerZ - sq.centerZ, sq.facing);
          const holdRange =
            sq.unitType === 'ming_wagon_artillery'
              ? sq.fireMode === 'SALVO_FIRE'
                ? 33
                : 58
              : sq.unitType === 'ming_archer'
                ? 42
                : 39;
          if (isRangedMing && hypot(threat.centerX - sq.centerX, threat.centerZ - sq.centerZ) <= holdRange) {
            sq.targetX = sq.centerX;
            sq.targetZ = sq.centerZ;
          } else {
            sq.targetX = threat.centerX;
            sq.targetZ = threat.centerZ;
          }
        } else if (this.campaignRoutes && cmd === 'CHARGE') {
          sq.awaitingChargeDestination = !groundCharge && !isRangedMing;
          sq.command = groundCharge ? (isRangedMing ? 'MOVE' : 'CHARGE') : 'HOLD_FORMATION';
        } else {
          sq.command = 'MOVE';
        }
      } else if (cmd === 'WITHDRAW') {
        sq.attackTargetSquadId = null;
        if (this.scenario === 'training') {
          sq.resumeWithdrawAfterRally = false;
          sq.command = 'MOVE';
          sq.targetX = TRAINING_WORLD.mingSpawnCenter.x;
          sq.targetZ = TRAINING_WORLD.mingSpawnCenter.z;
          sq.facing = 1.57;
        } else {
          sq.command = 'WITHDRAW';
          const wpIdx = this.pickEntryWithdrawalWaypoint(sq.centerX, sq.centerZ);
          sq.withdrawWaypointIdx = wpIdx;
          const wp = WORLD.withdrawalWaypoints[wpIdx];
          sq.targetX = wp.x;
          sq.targetZ = wp.z;
          sq.facing = safeAtan2(wp.x - sq.centerX, wp.z - sq.centerZ, sq.facing);
        }
      }

      this.frameEvents.push({
        type: 'command_issued',
        x: sq.targetX,
        y: sampleTerrainHeight(sq.targetX, sq.targetZ),
        z: sq.targetZ,
        faction: 'ming',
        command: sq.command,
        squadId: sq.id,
      });
    }
  }

  public drainFrameEvents(): BattleEvent[] {
    if (this.frameEvents.length === 0) return [];
    const out = [...this.frameEvents];
    this.frameEvents.length = 0;
    return out;
  }

  public stepOnly(dt: number): readonly BattleEvent[] {
    this.frameEvents.length = 0;
    const safeDt = Number.isNaN(dt) || !Number.isFinite(dt) ? 0 : clamp(dt, 0, 0.05);

    if (this.paused || this.outcome !== 'ONGOING' || safeDt <= 0) {
      return this.frameEvents;
    }

    if (this.scenario === 'training') {
      this.stepTrainingInternal(safeDt);
      return this.frameEvents;
    }

    this.stepSarhuInternal(safeDt);
    return this.frameEvents;
  }

  public step(dt: number): SimulationState {
    this.stepOnly(dt);
    return this.getState();
  }

  private updateFieldOrder(index: number, cp: CapturePointState): void {
    if (cp.owner === 'ming') return;
    const landing = index === 0;
    const counts = this.fieldCounts[index];
    counts.ming = counts.rear = counts.jin = 0;
    for (const sq of this.squads) {
      if (sq.evacuated || sq.isAmbient || sq.orderState === 'ROUTED' || sq.command === 'WITHDRAW') continue;
      const guard = sq.id === LANDING_GUARD || sq.id === 'jin-cav-1';
      if (!sq.isVanguardPlayer && !guard) continue;
      const rear = REAR_IDS.has(sq.id);
      for (const soldier of sq.members) {
        if (!soldier.alive || Math.abs(soldier.z - cp.z) > CORRIDOR_HALF_WIDTH || soldier.x < cp.x - APPROACH_DEPTH) continue;
        if (guard) {
          if (landing && soldier.x <= cp.x + 32) counts.jin++;
        } else if (getMapRegion(soldier.x, soldier.z) === 'east_peninsula' && !isInRiverFord(soldier.x, soldier.z)) {
          counts.ming++;
          if (rear) counts.rear++;
        }
      }
    }
    cp.contested = landing && counts.ming > 0 && counts.jin > 0;
    if (landing) {
      const defeated = [LANDING_GUARD, 'jin-cav-1'].reduce((sum, id) => {
        const guard = this.squadMap.get(id)!;
        return sum + guard.initialCount - (guard.orderState === 'ROUTED' ? 0 : guard.aliveCount);
      }, 0);
      cp.progress = Math.min(1, counts.ming / LANDING_STRENGTH, defeated / 143);
    } else {
      if (counts.rear >= REAR_SCREEN_TRIGGER) this.forceWave3 = true;
      cp.progress = Math.min(1, counts.ming / SLOPE_STRENGTH, counts.rear / REAR_STRENGTH, this.jinKills / 300);
    }
    if (cp.progress === 1) cp.owner = 'ming';
  }

  private updateLevel1CapturePoints(dt: number): void {
    if (this.scenario !== 'sarhu' || this.capturePoints.length === 0) return;

    for (let i = 0; i < this.capturePoints.length; i++) {
      const cp = this.capturePoints[i];
      if (this.deployment === 'campaign' && i === 1 && this.campaignAct < 2) continue;
      if (this.deployment === 'campaign') {
        this.updateFieldOrder(i, cp);
        continue;
      }
      const def = LEVEL1_CAPTURE_POINTS[i];
      const rSq = cp.radius * cp.radius;
      let mingCount = 0;
      let jinCount = 0;

      for (const soldier of this.soldiers) {
        if (!soldier.alive) continue;
        const sq = this.squadMap.get(soldier.squadId);
        if (!sq || sq.evacuated || sq.isAmbient) continue;
        const dx = soldier.x - cp.x;
        const dz = soldier.z - cp.z;
        if (dx * dx + dz * dz <= rSq) {
          if (soldier.faction === 'ming') mingCount++;
          else jinCount++;
        }
      }

      cp.contested = mingCount > 0 && jinCount > 0;
      const dur = def ? def.captureDurationSec : 8;
      if (mingCount > 0 && jinCount === 0) {
        cp.progress = Math.min(1, cp.progress + dt / dur);
        if (cp.progress >= 1) {
          cp.owner = 'ming';
        }
      } else if (jinCount > 0 && mingCount === 0) {
        cp.progress = Math.max(0, cp.progress - dt / (dur * 1.25));
        if (cp.progress <= 0) {
          cp.owner = 'laterjin';
        }
      }
    }

    const fordCaptured = this.capturePoints.some(
      (cp) => cp.id === 'cp_suzi_ford' && cp.owner === 'ming',
    );
    if (
      !this.triggeredCutscenes.has('act2_seize_pass') &&
      (fordCaptured || (this.deployment === 'mass-benchmark' && this.openingAmbushTriggered && this.jinKills >= 25))
    ) {
      if (this.deployment === 'campaign') {
        this.obj1Done = true;
        this.spawnCrossingEchelon(true);
      }
      this.triggeredCutscenes.add('act2_seize_pass');
      this.campaignAct = Math.max(this.campaignAct, 2);
      this.frameEvents.push({
        type: 'story_cutscene',
        cutsceneId: 'act2_seize_pass',
        x: this.capturePoints[1].x,
        y: 0,
        z: this.capturePoints[1].z,
        faction: 'ming',
      });
    }

    if (
      !this.triggeredCutscenes.has('act3_jilin_beacon') &&
      (this.deployment === 'campaign' ? this.campaignAct === 2 && this.capturePoints[1]?.owner === 'ming' : this.jilinReinforcementTriggered || this.waveIndex >= 2)
    ) {
      if (this.deployment === 'campaign') {
        this.obj2Done = this.jilinReinforcementTriggered = true;
        this.beaconTime = this.timeSec;
        this.activeDispatches.push({ id: 'westward-orders', timeSec: this.timeSec, tag: '吉林崖远报',
          title: '远报传至，先锋奉令西撤', theater: 'distant-jilin', urgent: true, body: WITHDRAW_ORDER });
      }
      this.triggeredCutscenes.add('act3_jilin_beacon');
      this.campaignAct = Math.max(this.campaignAct, 3);
      this.frameEvents.push({
        type: 'story_cutscene',
        cutsceneId: 'act3_jilin_beacon',
        x: -76,
        y: 0,
        z: -90,
        faction: 'laterjin',
      });
    }
  }

  private stepSarhuInternal(safeDt: number): void {
    this.updateLevel1CapturePoints(safeDt);
    this.timeSec += safeDt;
    this.simTick++;

    if (this.deployment === 'campaign') {
      const sinceBeacon = this.timeSec - this.beaconTime;
      this.battleStage = this.campaignAct + 1;
      if (this.campaignAct === 3) {
        if (!this.forceWave4) {
          this.forceWave4 = sinceBeacon >= FINAL_WAVE_AFTER_REPORT_SEC ||
            this.squads.some(sq => sq.isVanguardPlayer && !sq.evacuated && sq.aliveCount > 0 && sq.command === 'WITHDRAW');
        }
        this.nightTorchIntensity = smoothStep(60, 155, sinceBeacon);
      }
      this.objectiveText = this.campaignAct === 1 ? CROSSING_ORDER : this.campaignAct === 2 ? MUSTER_ORDER : WITHDRAW_ORDER;
      this.advanceField(safeDt);
      return;
    }

    // 评估目标 1（破敌前哨）与动态触发第 2 波援军
    const obj1KillTarget = Math.max(1, Math.ceil(this.wave1InitialJin * 0.35));
    let defeatedInitJin = 0;
    let vanguardAliveNow = 0;
    let curJinFighting = 0;
    for (let i = 0; i < this.squads.length; i++) {
      const sq = this.squads[i];
      if (sq.faction === 'ming' && sq.isVanguardPlayer && !sq.evacuated) {
        vanguardAliveNow += sq.aliveCount;
      } else if (sq.faction === 'laterjin') {
        if (!sq.evacuated && sq.orderState !== 'ROUTED') {
          curJinFighting += sq.aliveCount;
        }
        if (
          INITIAL_JIN_SQUADS.some((sp) => sp.id === sq.id) &&
          (sq.aliveCount <= 0 || sq.orderState === 'ROUTED')
        ) {
          defeatedInitJin++;
        }
      }
    }

    if (!this.obj1Done && (defeatedInitJin >= 2 || this.jinKills >= obj1KillTarget)) {
      this.obj1Done = true;
      this.jilinReinforcementTriggered = true;
      for (const sq of this.squads) {
        if (sq.faction === 'ming' && sq.isVanguardPlayer && !sq.evacuated && sq.aliveCount > 0) {
          this.applyMoraleDelta(sq, 12);
        }
      }
    }

    const obj2KillTarget = Math.max(1, Math.ceil(this.totalExpectedJin * 0.45));
    const vanguardRatio = vanguardAliveNow / Math.max(1, this.mingInitial);
    if (
      !this.obj2Done &&
      ((this.timeSec >= 1140 && vanguardRatio >= 0.45) || this.jinKills >= obj2KillTarget)
    ) {
      this.obj2Done = true;
    }

    if (!this.jilinReinforcementTriggered) {
      if (this.timeSec >= 330) {
        this.jilinReinforcementTriggered = true;
      } else if (this.openingAmbushTriggered && this.timeSec >= 60) {
        for (const sq of this.squads) {
          if (sq.faction === 'ming' && sq.isVanguardPlayer && !sq.evacuated && sq.aliveCount > 0) {
            const nearCliff =
              hypot(sq.centerX - WORLD.jilinCliffCenter.x, sq.centerZ - WORLD.jilinCliffCenter.z) <=
                WORLD.jilinCliffRadius + 48 &&
              sq.centerZ <= WORLD.jilinCliffCenter.z + 65;
            if (sarhuOpeningT(sq.centerX, sq.centerZ) >= SARHU_OPENING.jilinApproachT || nearCliff) {
              this.jilinReinforcementTriggered = true;
              break;
            }
          }
        }
      }
    }

    if (this.jilinReinforcementTriggered && this.waveIndex === 2 && curJinFighting <= 4) {
      this.forceWave3 = true;
    }
    if (this.waveIndex === 3 && curJinFighting <= 4) {
      this.forceWave4 = true;
    }

    // 半渡友军安全登岸东半岛后归入先锋指挥（盘活河口渡口战略博弈）
    if (this.timeSec >= 20) {
      for (let i = 0; i < this.squads.length; i++) {
        const sq = this.squads[i];
        if (
          sq.faction === 'ming' &&
          !sq.isVanguardPlayer &&
          !sq.isAmbient &&
          sq.id !== 'ming-sarhu-camp' &&
          !sq.evacuated &&
          sq.aliveCount >= 10 &&
          sq.orderState !== 'ROUTED' &&
          sq.centerX >= SARHU_OPENING.halfCrossingRescueMinX &&
          !sq.inFord
        ) {
          sq.isVanguardPlayer = true;
          sq.command = 'HOLD_FORMATION';
          sq.targetX = sq.centerX;
          sq.targetZ = sq.centerZ;
          this.mingInitial += sq.aliveCount;
          this.halfCrossingInitial = Math.max(0, this.halfCrossingInitial - sq.aliveCount);
          const rep = makeHalfCrossingRescuedDispatch(this.timeSec, sq.name);
          if (!this.triggeredReportIds.has(rep.id)) {
            this.triggeredReportIds.add(rep.id);
            this.triggeredReports.push(rep);
            this.frameEvents.push({
              type: 'report_added',
              x: sq.centerX,
              y: sq.centerY,
              z: sq.centerZ,
            });
          }
          for (const ally of this.squads) {
            if (ally.faction === 'ming' && ally.isVanguardPlayer && !ally.evacuated && ally.aliveCount > 0) {
              this.applyMoraleDelta(ally, 6);
            }
          }
        }
      }
    }

    // 西南萨尔浒山大营真实失守检测（1140s 为最晚兜底）
    if (!this.sarhuCampFallen) {
      const campSq = this.squadMap.get('ming-sarhu-camp');
      if ((campSq && campSq.aliveCount <= 0) || this.timeSec >= 1140) {
        this.sarhuCampFallen = true;
        const rep = makeSarhuCampFallenDispatch(this.timeSec);
        if (!this.triggeredReportIds.has(rep.id)) {
          this.triggeredReportIds.add(rep.id);
          this.triggeredReports.push(rep);
          this.frameEvents.push({
            type: 'report_added',
            x: WORLD.campCenter.x,
            y: sampleTerrainHeight(WORLD.campCenter.x, WORLD.campCenter.z),
            z: WORLD.campCenter.z,
          });
        }
        for (const ally of this.squads) {
          if (ally.faction === 'ming' && ally.isVanguardPlayer && !ally.evacuated && ally.aliveCount > 0) {
            this.applyMoraleDelta(ally, -6);
          }
        }
      }
    }

    if (this.timeSec >= 1440) {
      this.battleStage = 5;
      this.objectiveText = '目标三：八旗合围！击溃在场八旗主力（破围）或按 R 撤出 30% 西渡抚顺关';
    } else if (this.timeSec >= 1140) {
      this.battleStage = 4;
      this.objectiveText = '目标三：入夜「明兵举火」萨尔浒营覆灭！防暗箭攒射，择机破围或按 R 西渡';
    } else if (this.timeSec >= 750) {
      this.battleStage = 4;
      this.objectiveText = '目标二：狂风起沙削弱鸟铳，努尔哈赤六旗扑向南岸！稳阵抗敌至 19:00';
    } else if (this.jilinReinforcementTriggered) {
      this.battleStage = 3;
      this.objectiveText = '目标二：正东二旗援军驰上吉林崖！H 守阵拒骑、Z 变阵协同破敌';
    } else if (this.openingAmbushTriggered) {
      this.battleStage = 2;
      this.objectiveText =
        '目标一：先行军遇袭【玩法改编】！前列展开接敌，击溃前哨 2 队或歼敌 35%';
    } else {
      this.battleStage = 2;
      this.objectiveText = '目标一：沿河口—台地进军轴列阵推进。后金前哨可见，尚未接战';
    }

    this.windSandIntensity = smoothStep(750, 840, this.timeSec);
    this.nightTorchIntensity = smoothStep(1140, 1260, this.timeSec);

    this.evaluateOpeningAmbush();
    this.advanceField(safeDt);
  }

  private advanceField(safeDt: number): void {
    this.processDispatches();
    if (this.simTick === 1 || this.simTick % DOCTRINE_GEOMETRY_TUNING.EVAL_INTERVAL_TICKS === 0) {
      this.updateSquadDoctrineStates();
    }
    this.updateAI(safeDt);
    this.updateSquadNavigationAndEvac(safeDt);
    this.updatePendingImpacts(safeDt);
    this.updateSoldiersMovement(safeDt);
    this.updateRangedCombat(safeDt);
    this.updateMeleeCombat(safeDt);
    this.updateMoraleAndOrder(safeDt);
    this.refreshSquadStats();
    this.updateStalemateTracker(safeDt);
    this.evaluateOutcome();
  }

  private stepTrainingInternal(safeDt: number): void {
    this.timeSec += safeDt;
    this.simTick++;
    this.battleStage = 2;
    this.windSandIntensity = 0;
    this.nightTorchIntensity = 0;

    this.processDispatches();
    if (this.simTick === 1 || this.simTick % DOCTRINE_GEOMETRY_TUNING.EVAL_INTERVAL_TICKS === 0) {
      this.updateSquadDoctrineStates();
    }
    const musterOnly = this.trainingDrillId === 'final_assault';
    this.updateTrainingAI();
    this.updateSquadNavigationAndEvac(safeDt);
    for (const impact of this.pendingImpacts) {
      if (impact.targetSquadId === null && impact.remainingSec <= safeDt) {
        const shooter = this.squadMap.get(impact.attackerSquadId);
        const step = this.guideIndex < this.guideEnd ? FIELD_GUIDE[this.guideIndex] : undefined;
        if (step?.kind === 'fire' && shooter?.id === step.squad && impact.targetX !== undefined && impact.targetZ !== undefined &&
            hypot(impact.targetX - step.x, impact.targetZ - step.z) <= 4) this.advanceFieldGuide();
      }
    }
    this.updatePendingImpacts(safeDt);
    this.updateSoldiersMovement(safeDt);
    if (!musterOnly) {
      this.updateRangedCombat(safeDt);
      this.updateMeleeCombat(safeDt);
      this.updateMoraleAndOrder(safeDt);
    }
    this.refreshSquadStats();
    this.evaluateTrainingOutcome();
  }

  private writeSquadSnapshotInto(sq: InternalSquad, target?: SquadSnapshot): SquadSnapshot {
    const out: SquadSnapshot = target ?? ({} as SquadSnapshot);
    out.id = sq.id;
    out.name = sq.name;
    out.faction = sq.faction;
    out.unitType = sq.unitType;
    out.isCavalry = sq.isCavalry;
    out.command = sq.command;
    out.trainingPosture = sq.trainingPosture;
    out.formationShape = sq.formationShape;
    out.customCols = sq.customCols;
    out.attackTargetSquadId = sq.attackTargetSquadId;
    out.fireAtWill = sq.fireAtWill;
    out.chargeReadyRatio = sq.isCavalry ? clamp(sq.chargeReadyRatio, 0, 1) : 0;
    out.orderState = sq.orderState;
    out.morale = Math.round(sq.morale * 10) * 0.1;
    out.fatigue = Math.round(sq.fatigue * 100) * 0.01;
    out.cohesion = Math.round(sq.cohesion * 100) * 0.01;
    out.fieldLoadRatio = sq.fieldLoads === undefined ? undefined : Math.round(100 * sq.fieldLoads / (sq.initialCount * CAMPAIGN_LOADS_PER_MEMBER)) / 100;
    out.quiverRatio = Math.round(sq.quiverRatio * 100) * 0.01;
    out.tacticalFlags = sq.tacticalFlags;
    out.waypoints = sq.waypoints.length > 0 ? sq.waypoints.map((w) => ({ x: w.x, z: w.z })) : [];
    out.aliveCount = sq.aliveCount;
    out.initialCount = sq.initialCount;
    out.centerX = sq.centerX;
    out.centerY = sq.centerY;
    out.centerZ = sq.centerZ;
    out.targetX = sq.targetX;
    out.targetZ = sq.targetZ;
    out.facing = sq.facing;
    out.selected = sq.selected;
    out.evacuated = sq.evacuated;
    out.inCamp = sq.inCamp;
    out.inForest = sq.inForest;
    out.inFord = sq.inFord;
    out.onWithdrawalPath = sq.onWithdrawalPath;
    out.volleyReady =
      sq.unitType === 'ming_matchlock' ||
      sq.unitType === 'ming_archer' ||
      sq.unitType === 'ming_wagon_artillery'
        ? clamp(sq.volleyReady, 0, 1)
        : 0;
    out.losState = sq.losState;
    out.screenState = sq.screenState;
    out.fireMode = sq.fireMode;
    out.isVanguardPlayer = sq.isVanguardPlayer;
    out.isAmbient = sq.isAmbient;
    out.garrisonFortId = sq.garrisonFortId;
    return out;
  }

  private toSquadSnapshot(sq: InternalSquad): SquadSnapshot {
    return this.writeSquadSnapshotInto(sq);
  }

  private computeMetaState(): Omit<SimulationState, 'soldiers'> {
    let mingAlive = 0;
    let halfCrossingAlive = 0;
    let jinAlive = 0;
    let defeatedInitJin = 0;

    const sqLen = this.squads.length;
    if (this.squadsOutCache.length !== sqLen) {
      this.squadsOutCache.length = sqLen;
    }
    for (let i = 0; i < sqLen; i++) {
      const sq = this.squads[i];
      if (sq.faction === 'ming' && !sq.evacuated) {
        if (sq.isVanguardPlayer) mingAlive += sq.aliveCount;
        else halfCrossingAlive += sq.aliveCount;
      }
      if (sq.faction === 'laterjin' && !sq.evacuated) {
        jinAlive += sq.aliveCount;
        if (
          INITIAL_JIN_SQUADS.some((sp) => sp.id === sq.id) &&
          (sq.aliveCount <= 0 || sq.orderState === 'ROUTED')
        ) {
          defeatedInitJin++;
        }
      }

      this.squadsOutCache[i] = this.writeSquadSnapshotInto(sq, this.squadsOutCache[i]);
    }

    let battleRating: BattleRating = '丙';
    const [o1, o2, o3] = this.objectivesCache;
    if (this.scenario === 'training') {
      o1.title = '千总点兵';
      o1.detail = '十个把总方阵，每阵一百人';
      o1.status = 'done';
      o1.progressText = `${mingAlive} / ${this.mingInitial}`;
      o2.title = '本幕军令';
      o2.detail = this.guideEnd ? this.objectiveText : TRAINING_DRILLS[this.trainingDrillId ?? 'final_assault'].text;
      o2.status = this.trainingDrillCleared ? 'done' : 'active';
      o2.progressText = this.trainingOrdered ? '已传令' : '待传令';
      o3.title = '会操考核';
      o3.detail = this.objectiveText;
      o3.status = this.trainingDrillCleared ? 'done' : 'active';
      o3.progressText = `${Math.round(this.trainingCampCapture * 100)}%`;
      if (!this.trainingDrillId) {
        o2.title = '练习变阵';
        o2.detail = POSTURE_GUIDE[this.postureStep]?.text ?? DEPLOYMENT_HINT;
        o2.progressText = `${this.postureStep}/${POSTURE_GUIDE.length}`;
        o2.status = this.postureStep === POSTURE_GUIDE.length ? 'done' : 'active';
        o3.title = '对练敌军';
        o3.progressText = this.trainingEnemyArrivalSec === null ? '等候迎敌令' : `${jinAlive} / ${this.jinInitial}`;
      }
      if (this.outcome === 'TRAINING_VICTORY') {
        battleRating = mingAlive / Math.max(1, this.mingInitial) >= 0.65 ? '甲' : '乙';
      }
    } else if (this.deployment === 'campaign') {
      for (const [i, point] of LEVEL1_CAPTURE_POINTS.entries()) {
        const o = this.objectivesCache[i];
        const count = this.fieldCounts[i];
        const done = i === 0 ? this.obj1Done : this.obj2Done;
        o.title = point.name;
        o.detail = i === 0 ? `先遣${LANDING_STRENGTH}人登上东岸，击溃或歼灭至少143名守军`
          : `后队从河西开拔，至少${REAR_STRENGTH}名后队与先遣合计${SLOPE_STRENGTH}人到达东坡，累计歼敌300`;
        o.status = done ? 'done' : this.outcome === 'ONGOING' ? 'active' : 'failed';
        o.progressText = done ? '已完成' : i === 0 ? `到岸${count.ming}/${LANDING_STRENGTH} · 滩头守哨${count.jin}人`
          : this.campaignAct === 1 ? '待渡河接应' : `到坡${count.ming}/${SLOPE_STRENGTH} · 后队${count.rear}/${REAR_STRENGTH}`;
      }
      const afterReport = this.returnedAfterReport;
      const required = Math.ceil(this.mingInitial * 0.3);
      const breakthrough = this.outcome === 'TACTICAL_BREAKTHROUGH';
      const complete = breakthrough || (this.campaignAct === 3 && this.outcome === 'EVACUATED_PARTIAL' && afterReport >= required);
      o3.title = '远报西撤或留阵破围';
      o3.detail = '远报后可按 R 撤回登过东岸的兵员，须达投入兵力三成，余队撤离或断后至最后。也可留阵迎战三波援军，直至围军全溃。';
      o3.status = complete ? 'done' : this.outcome === 'ONGOING' ? 'active' : 'failed';
      o3.progressText = breakthrough ? '围军全溃，局部破围' : this.campaignAct === 3 ? `远报后撤出 ${afterReport}/${required}人 · 敌援${this.waveIndex - 1}/3波`
        : this.outcome === 'ONGOING' ? '待吉林崖远报' : `提前撤回 ${this.evacuatedSoldiers}人`;
      battleRating = complete ? '甲' : this.evacuatedSoldiers >= required ? '乙' : '丙';
    } else {
      const obj1KillTarget = Math.max(1, Math.ceil(this.wave1InitialJin * 0.35));
      const obj2KillTarget = Math.max(1, Math.ceil(this.totalExpectedJin * 0.45));
      const evacRatio = this.evacuatedSoldiers / Math.max(1, this.mingInitial);

      const fordCp = this.capturePoints.find((c) => c.id === 'cp_suzi_ford');
      const passCp = this.capturePoints.find((c) => c.id === 'cp_east_pass');
      const fordPct = fordCp ? Math.round(fordCp.progress * 100) : 0;
      const passPct = passCp ? Math.round(passCp.progress * 100) : 0;

      o1.title = '抢渡破哨';
      o1.detail = `夺占渡口堡(${fordPct}%)并击溃 2 支先头后金或歼敌 ${obj1KillTarget}`;
      o1.status = this.obj1Done
        ? 'done'
        : this.outcome === 'OVERRUN'
          ? 'failed'
          : 'active';
      o1.progressText = this.obj1Done
        ? '已达成'
        : `${Math.min(2, defeatedInitJin)}/2队 · ${Math.min(this.jinKills, obj1KillTarget)}/${obj1KillTarget}歼敌`;

      o2.title = '夺隘稳阵';
      o2.detail = `控守东坡要隘(${passPct}%) · 19:00 存留 ≥45% 或总歼敌 ${obj2KillTarget}`;
      o2.status = this.obj2Done
        ? 'done'
        : this.outcome === 'OVERRUN' || (this.timeSec >= 1440 && !this.obj2Done && mingAlive / Math.max(1, this.mingInitial) < 0.45)
          ? 'failed'
          : 'active';
      const mCur = Math.min(19, Math.floor(this.timeSec / 60));
      const sCur = this.timeSec >= 1140 ? 0 : Math.floor(this.timeSec % 60);
      const clkStr = `${String(mCur).padStart(2, '0')}:${String(sCur).padStart(2, '0')}`;
      o2.progressText = this.obj2Done
        ? '已达成'
        : `${clkStr}/19:00 · ${Math.min(this.jinKills, obj2KillTarget)}/${obj2KillTarget}`;

      o3.title = '破围或西渡';
      o3.detail = '击溃全部八旗主力 或 按R撤出≥30%先锋';
      o3.status =
        this.outcome === 'TACTICAL_BREAKTHROUGH' ||
        (this.outcome === 'EVACUATED_PARTIAL' && evacRatio >= 0.3)
          ? 'done'
          : this.outcome === 'OVERRUN' || (this.outcome === 'EVACUATED_PARTIAL' && evacRatio < 0.3)
            ? 'failed'
            : 'active';
      o3.progressText =
        o3.status === 'done'
          ? this.outcome === 'TACTICAL_BREAKTHROUGH'
            ? '血战破围'
            : `西渡${Math.round(evacRatio * 100)}%`
          : `余敌${jinAlive} · 撤${Math.round(evacRatio * 100)}%`;

      const doneCount =
        (o1.status === 'done' ? 1 : 0) +
        (o2.status === 'done' ? 1 : 0) +
        (o3.status === 'done' ? 1 : 0);
      const preservedRatio = (mingAlive + this.evacuatedSoldiers) / Math.max(1, this.mingInitial);
      if (
        doneCount >= 3 ||
        (this.outcome === 'TACTICAL_BREAKTHROUGH' && doneCount >= 2) ||
        (doneCount >= 2 && preservedRatio >= 0.45)
      ) {
        battleRating = '甲';
      } else if (doneCount >= 2 || evacRatio >= 0.3 || this.jinKills >= obj2KillTarget) {
        battleRating = '乙';
      }
    }

    return {
      scenario: this.scenario,
      campaignProgress: this.campaignRoutes ? {
        landed: this.fieldCounts[0].ming, landingDefenders: this.fieldCounts[0].jin,
        onSlope: this.fieldCounts[1].ming, rearOnSlope: this.fieldCounts[1].rear,
        returnedAfterReport: this.returnedAfterReport, requiredReturn: Math.ceil(.3 * this.mingInitial),
      } : undefined,
      fieldGuideIndex: this.scenario === 'training' && this.guideIndex < this.guideEnd ? this.guideIndex : undefined,
      trainingCampCapture: this.trainingCampCapture,
      trainingDrillId: this.trainingDrillId,
      trainingDrillCleared: this.trainingDrillCleared,
      trainingDrillFailed: this.trainingDrillFailed,
      timeSec: this.timeSec,
      paused: this.paused,
      outcome: this.outcome,
      evacuatedSoldiers: this.evacuatedSoldiers,
      evacuatedSquads: this.evacuatedSquads,
      mingAlive,
      mingInitial: this.mingInitial,
      halfCrossingAlive,
      halfCrossingInitial: this.halfCrossingInitial,
      jinAlive,
      jinInitial: this.jinInitial,
      jinKills: this.jinKills,
      waveIndex: this.waveIndex,
      battleStage: this.battleStage,
      jilinReinforcementTriggered: this.jilinReinforcementTriggered,
      openingAmbushTriggered: this.openingAmbushTriggered,
      objectiveText: this.objectiveText,
      windSandIntensity: this.windSandIntensity,
      nightTorchIntensity: this.nightTorchIntensity,
      scaleRatio: this.scaleRatio,
      objectives: this.objectivesCache,
      battleRating,
      stalemateWarning: this.stalemateWarning,
      squads: this.squadsOutCache,
      fortifications: this.fortOutputCache,
      fieldScreen: this.fieldScreen && this.fieldScreen.expires > this.timeSec ? { ...this.fieldScreen } : undefined,
      capturePoints: this.capturePoints.map((c) => ({ ...c })),
      campaignAct: this.campaignAct,
      reports: [...this.triggeredReports],
      events: [...this.frameEvents],
    };
  }

  public getMetaStateWithoutSoldiers(): Omit<SimulationState, 'soldiers'> {
    return this.computeMetaState();
  }

  public packRenderBuffer(out: SoldierRenderBuffer): SoldierRenderBuffer {
    const len = this.soldiers.length;
    ensureRenderBufferCapacity(out, len);
    const floats = out.floats;
    const flags = out.flags;
    const indices = out.soldierIndices;
    const sqIndices = out.squadIndices;

    let write = 0;
    for (let i = 0; i < len; i++) {
      const s = this.soldiers[i];
      if (s.squadRef.evacuated) continue;
      const fBase = write * SOLDIER_FLOAT_STRIDE;
      floats[fBase] = s.x;
      floats[fBase + 1] = s.y;
      floats[fBase + 2] = s.z;
      floats[fBase + 3] = s.facing;
      floats[fBase + 4] = s.animTime;
      floats[fBase + 5] = s.hitRecoil;

      flags[write] = encodeSoldierFlags(
        UNIT_TYPE_TO_INDEX[s.unitType],
        ANIM_STATE_TO_INDEX[s.anim],
        s.alive,
        s.faction,
        s.weaponState,
        s.attackVariant,
        s.upperYawRad === 0 ? 0 : quantizeUpperYawOctant(s.upperYawRad),
        s.hitFlashTimer > 0,
      );
      indices[write] = s.simIndex;
      sqIndices[write] = s.squadRef.squadIndex;
      write++;
    }
    out.count = write;
    return out;
  }

  public getState(): SimulationState {
    const meta = this.computeMetaState();
    let sWrite = 0;
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      if (s.squadRef.evacuated) continue;
      let snap = this.soldiersOutCache[sWrite];
      if (!snap) {
        snap = {} as SoldierSnapshot;
        this.soldiersOutCache[sWrite] = snap;
      }
      snap.id = s.id;
      snap.squadId = s.squadId;
      snap.faction = s.faction;
      snap.unitType = s.unitType;
      snap.x = s.x;
      snap.y = s.y;
      snap.z = s.z;
      snap.facing = s.facing;
      snap.alive = s.alive;
      snap.hpRatio = s.alive && s.maxHp > 0 ? clamp(s.hp / s.maxHp, 0, 1) : 0;
      snap.anim = s.anim;
      snap.animTime = s.animTime;
      snap.inMelee = s.inMelee;
      snap.slope = s.slope;
      snap.inForest = s.inForest;
      snap.inFord = s.inFord;
      snap.speedRatio = s.alive ? clamp(s.speedRatio, 0, 1.6) : 0;
      snap.hitRecoil = s.alive ? clamp(s.hitRecoil, 0, 1) : 0;
      snap.weaponState = s.weaponState;
      snap.attackVariant = s.attackVariant;
      snap.upperYawRad = s.upperYawRad;
      snap.hitFlash = s.alive && s.hitFlashTimer > 0;
      snap.onWall = s.onWall;
      snap.wallElevation = s.wallElevation;
      sWrite++;
    }
    this.soldiersOutCache.length = sWrite;

    return {
      ...meta,
      soldiers: this.soldiersOutCache,
    };
  }

  // ==================== 初始部署 ====================

  private scaledCount(baseCount: number): number {
    return Math.max(10, Math.round(baseCount * this.scaleRatio));
  }

  private spawnTrainingForces(): void {
    for (const flag of TRAINING_ROSTER) {
      this.createSquad(flag.id, flag.name, 'ming', flag.unitType, TRAINING_STRENGTH,
        flag.x, flag.z, Math.PI / 2, 'HOLD_FORMATION', 1, true);
    }
    this.selectAllMingSquads();
    this.updateSquadDoctrineStates();
    this.refreshSquadStats();
  }

  public startTrainingOpposition(): void {
    if (this.scenario !== 'training' || this.trainingDrillId || this.outcome !== 'ONGOING' ||
        this.trainingEnemyArrivalSec !== null) return;
    this.trainingEnemyArrivalSec = this.timeSec;
    // Ten hundred-strong flags, retaining the previous 2:4:4 melee/bow/cavalry mix.
    const ranks: UnitType[][] = [
      ['laterjin_heavy_melee', 'laterjin_cavalry', 'laterjin_heavy_melee', 'laterjin_archer', 'laterjin_cavalry'],
      ['laterjin_cavalry', 'laterjin_archer', 'laterjin_archer', 'laterjin_archer', 'laterjin_cavalry'],
    ];
    for (const [column, rank] of ranks.entries()) {
      for (const [lane, type] of rank.entries()) {
        const index = column * rank.length + lane;
        this.createSquad(index === 1 ? 'train-jin-cav' : `train-jin-line-${index}`,
          `假想敌 · 第${index + 1}阵`, 'laterjin', type, TRAINING_STRENGTH,
          47 + column * 19, (lane - 2) * 28, -Math.PI / 2, 'HOLD_FORMATION', 0, false);
      }
    }
    this.wave1InitialJin = this.totalExpectedJin = this.jinInitial;
    this.objectiveText = '敌军十阵已从东侧入场。';
  }

  /** 【玩法改编】河西先遣四队候令，滩头让出后再投入六支后队。 */
  private spawnCrossingEchelon(reserve: boolean): void {
    const ford = WORLD.suziConfluenceFord;
    const muster = (id: string, name: string, unit: UnitType, count: number, dx: number, dz: number) =>
      this.createSquad(id, name, 'ming', unit, count, ford.x + dx, ford.z + dz,
        1.55, 'HOLD_FORMATION', 0, true);
    if (reserve) {
      for (const [id, name, unit, dx, dz] of CAMPAIGN_REAR) {
        const count = unit === 'ming_matchlock' ? 200 : unit === 'ming_cavalry' ? 100 : 150;
        muster(id, name, unit, count, dx, dz);
      }
      return;
    }
    muster('ming-shield-1', '先遣·刀牌', 'ming_shield_guard', 100, -46, -5);
    muster('ming-spear-1', '先遣·长枪', 'ming_spearman', 120, -65, 0);
    muster('ming-arch-1', '先遣·步弓', 'ming_archer', 80, -81, 7);
    muster('ming-cav-front', '先遣·辽东轻骑', 'ming_cavalry', 100, -58, -26);
    for (const [spec, count, x, z] of [[INITIAL_JIN_SQUADS[0], 120, -102, 19],
      [INITIAL_JIN_SQUADS[2], 140, -86, 28]] as const) {
      const defender = { ...spec, count, spawnX: x, spawnZ: z, activationDelaySec: Infinity };
      this.spawnJinSquad(defender);
      this.ai.registerSquad(defender, 0);
    }
  }

  private spawnInitialForces(): void {
    const face = SARHU_OPENING.facing;
    const frontShieldT = SARHU_OPENING.frontShieldT;
    const frontSpearT = SARHU_OPENING.frontSpearT;
    const p = (t: number, lateral: number) => sarhuOpeningPoint(t, lateral);
    const isGrand7000 = this.scaleRatio >= 2.5;
    const latMul = isGrand7000 ? 1.45 : 1.0;

    // 1. 玩家可指挥的十一营（3,000 @ grand7000 | 1,000 @ 1.0 | 501 @ 0.5 | 251 @ 0.25），开局均可立刻下令
    const shL = p(frontShieldT, -19 * latMul);
    const shR = p(frontShieldT, 19 * latMul);
    this.createSquad('ming-shield-1', '步营·圆牌刀盾左营', 'ming', 'ming_shield_guard', this.scaledCount(110), shL.x, shL.z, face - 0.04, 'HOLD_FORMATION', 0, true);
    this.createSquad('ming-shield-2', '步营·圆牌刀盾右营', 'ming', 'ming_shield_guard', this.scaledCount(110), shR.x, shR.z, face + 0.04, 'HOLD_FORMATION', 0, true);

    const spL = p(frontSpearT, -18 * latMul);
    const spR = p(frontSpearT, 18 * latMul);
    this.createSquad('ming-spear-1', '步营·前锋长枪左营', 'ming', 'ming_spearman', this.scaledCount(114), spL.x, spL.z, face - 0.06, 'HOLD_FORMATION', 0, true);
    this.createSquad('ming-spear-2', '步营·中坚长枪正营', 'ming', 'ming_spearman', this.scaledCount(114), spR.x, spR.z, face + 0.02, 'HOLD_FORMATION', 0, true);

    const spRear = p(SARHU_OPENING.rearSpearT, 0);
    const fireL = p(SARHU_OPENING.rearFireT, -16 * latMul);
    const fireR = p(SARHU_OPENING.rearFireT, 16 * latMul);
    const archL = p(SARHU_OPENING.rearArchT, -12 * latMul);
    const archR = p(SARHU_OPENING.rearArchT, 12 * latMul);
    const cavL = p(SARHU_OPENING.rearCavT, -29 * latMul);
    const cavR = p(SARHU_OPENING.rearCavT, 29 * latMul);
    this.createSquad('ming-spear-3', '步营·前锋长枪右营', 'ming', 'ming_spearman', this.scaledCount(110), spRear.x, spRear.z, face, 'HOLD_FORMATION', 0, true);
    this.createSquad('ming-fire-1', '步营·火绳鸟铳左营', 'ming', 'ming_matchlock', this.scaledCount(86), fireL.x, fireL.z, face - 0.02, 'HOLD_FORMATION', 0.9, true);
    this.createSquad('ming-fire-2', '车营·下车鸟铳右营', 'ming', 'ming_matchlock', this.scaledCount(86), fireR.x, fireR.z, face + 0.04, 'HOLD_FORMATION', 0.9, true);
    this.createSquad('ming-arch-1', '步营·左翼弓手营', 'ming', 'ming_archer', this.scaledCount(65), archL.x, archL.z, face - 0.03, 'HOLD_FORMATION', 0, true);
    this.createSquad('ming-arch-2', '步营·右翼弓手营', 'ming', 'ming_archer', this.scaledCount(65), archR.x, archR.z, face + 0.03, 'HOLD_FORMATION', 0, true);
    this.createSquad('ming-cav-1', '骑营·王宣保定精骑', 'ming', 'ming_cavalry', this.scaledCount(70), cavL.x, cavL.z, face - 0.08, 'HOLD_FORMATION', 0, true);
    this.createSquad('ming-cav-2', '骑营·赵梦麟宣大精骑', 'ming', 'ming_cavalry', this.scaledCount(70), cavR.x, cavR.z, face + 0.08, 'HOLD_FORMATION', 0, true);

    // 2. 苏子河交汇浅滩半渡友军 & 西南萨尔浒山大营（grand7000 为 480 + 520 散兵/溃兵/外围友军 = 1,000）
    const fordC = WORLD.suziConfluenceFord;
    const allyCount = Math.max(10, Math.round(80 * (isGrand7000 ? 2.0 : this.scaleRatio)));
    this.createSquad(
      'ming-half-north',
      '苏子河半渡后继步营',
      'ming',
      'ming_spearman',
      allyCount,
      fordC.x - 16,
      fordC.z + 20,
      1.32,
      'MOVE',
      0,
      false,
      fordC.x + 58,
      fordC.z + 14,
    );
    this.createSquad(
      'ming-half-south',
      '河西涉渡车步营',
      'ming',
      'ming_matchlock',
      allyCount,
      fordC.x - 62,
      fordC.z + 8,
      1.42,
      'MOVE',
      0.35,
      false,
      fordC.x - 4,
      fordC.z + 10,
    );
    this.createSquad(
      'ming-sarhu-camp',
      '萨尔浒山南岸大营',
      'ming',
      'ming_shield_guard',
      allyCount,
      WORLD.campCenter.x,
      WORLD.campCenter.z,
      2.15,
      'HOLD_FORMATION',
      0,
      false,
    );

    if (isGrand7000) {
      this.createSquad(
        'amb-ming-straggler-1',
        '浑河西岸散卒',
        'ming',
        'ming_spearman',
        120,
        fordC.x - 100,
        fordC.z - 28,
        1.48,
        'MOVE',
        0,
        false,
        fordC.x - 28,
        fordC.z + 6,
        true,
      );
      this.createSquad(
        'amb-ming-straggler-2',
        '苏子河涉渡辎重护兵',
        'ming',
        'ming_shield_guard',
        110,
        fordC.x - 78,
        fordC.z + 44,
        1.3,
        'MOVE',
        0,
        false,
        fordC.x - 12,
        fordC.z + 24,
        true,
      );
      this.createSquad(
        'amb-ming-routed-1',
        '河滩溃散残兵',
        'ming',
        'ming_spearman',
        90,
        fordC.x - 32,
        fordC.z + 96,
        -2.2,
        'WITHDRAW',
        0,
        false,
        WORLD.evacZone.x,
        WORLD.evacZone.z,
        true,
      );
      const routedSq = this.squadMap.get('amb-ming-routed-1');
      if (routedSq) {
        routedSq.orderState = 'ROUTED';
        routedSq.morale = 24;
      }
      this.createSquad(
        'amb-ming-camp-east',
        '萨尔浒营外哨步卒',
        'ming',
        'ming_matchlock',
        100,
        WORLD.campCenter.x + 65,
        WORLD.campCenter.z - 30,
        1.8,
        'HOLD_FORMATION',
        0.7,
        false,
        undefined,
        undefined,
        true,
      );
      this.createSquad(
        'amb-ming-rear-cav',
        '抚顺关西路游哨散骑',
        'ming',
        'ming_cavalry',
        100,
        fordC.x - 125,
        fordC.z + 12,
        1.52,
        'MOVE',
        0,
        false,
        fordC.x - 42,
        fordC.z + 8,
        true,
      );
    }

    // 3. 后金八旗主力（grand7000 开局 7 队×2.5 + 4 追加营 = 3,000；标准 840 @ 1.0 | 420 @ 0.5）
    const jinScale = isGrand7000 ? 2.5 : this.scaleRatio;
    for (const spec of INITIAL_JIN_SQUADS) {
      this.spawnJinSquad({
        ...spec,
        count: Math.max(10, Math.round(spec.count * jinScale)),
      });
    }
    if (isGrand7000) {
      for (const spec of GRAND7000_EXTRA_JIN_SQUADS) {
        this.spawnJinSquad({ ...spec });
      }
    }

    this.updateSquadDoctrineStates();
    this.refreshSquadStats();
  }

  private spawnJinSquad(spec: JinSquadSpawnSpec): void {
    this.createSquad(
      spec.id,
      spec.name,
      'laterjin',
      spec.unitType,
      spec.count,
      spec.spawnX,
      spec.spawnZ,
      spec.facing,
      'MOVE',
      0,
      false,
    );
  }

  private createSquad(
    id: string,
    name: string,
    faction: Faction,
    unitType: UnitType,
    count: number,
    x: number,
    z: number,
    facing: number,
    command: SquadCommand,
    initialVolleyReady: number,
    isVanguardPlayer = true,
    overrideTargetX?: number,
    overrideTargetZ?: number,
    isAmbient = false,
  ): void {
    const isCav = isCavalryUnit(unitType);
    const safeCenter = nudgeToSafeTerrain(x, z, 0.8, isCav);
    const centerY = sampleTerrainHeight(safeCenter.x, safeCenter.z);
    const slope = sampleTerrainSlope(safeCenter.x, safeCenter.z);
    const inForest = isInForestZone(safeCenter.x, safeCenter.z);
    const inFord = isInRiverFord(safeCenter.x, safeCenter.z);
    const safeFacing = normalizeAngle(facing);

    const profile = UNIT_PROFILES[unitType];
    const startMorale = clamp(profile.moraleBase + (faction === 'ming' ? 10 : 8), 55, 95);

    const training = this.scenario === 'training' && count === TRAINING_STRENGTH &&
      TRAINING_ROSTER.some(flag => flag.id === id);
    const squad: InternalSquad = {
      squadIndex: this.squads.length,
      id,
      name,
      faction,
      unitType,
      isCavalry: isCav,
      command,
      trainingPosture: training ? 'defend' : undefined,
      practicedPostures: training ? new Set() : undefined,
      formationShape: training ? 'dense' : 'line',
      customCols: training ? TRAINING_COLUMNS.defend : null,
      attackTargetSquadId: null,
      fireAtWill: true,
      chargeReadyRatio: isCav ? 1 : 0,
      chargeSurgeTimer: 0,
      orderState: 'STEADY',
      orderStateLockTimer: 0,
      routedDurationSec: 0,
      resumeWithdrawAfterRally: false,
      morale: startMorale,
      fatigue: 0,
      cohesion: 0.96,
      initialCount: count,
      aliveCount: count,
      centerX: safeCenter.x,
      centerY,
      centerZ: safeCenter.z,
      targetX: overrideTargetX ?? safeCenter.x,
      targetZ: overrideTargetZ ?? safeCenter.z,
      facing: safeFacing,
      selected: false,
      evacuated: false,
      inCamp: isInCampZone(safeCenter.x, safeCenter.z),
      inForest,
      inFord,
      onWithdrawalPath: isOnWithdrawalPath(safeCenter.x, safeCenter.z),
      volleyReady: initialVolleyReady,
      volleyCooldown:
        unitType === 'ming_archer'
          ? Math.max(0, (1 - initialVolleyReady) * MING_ARCHER_TUNING.FIRE_INTERVAL_SEC)
          : unitType === 'ming_wagon_artillery'
            ? Math.max(0, (1 - initialVolleyReady) * WAGON_ARTILLERY_TUNING.IRON_RELOAD_SEC)
            : 1.8 + this.nextRand() * 1.8,
      losState: 'CLEAR',
      screenState: 'SCREENED',
      exposedAlert: false,
      fireMode:
        unitType === 'ming_matchlock' || unitType === 'ming_wagon_artillery'
          ? 'RANK_FIRE'
          : unitType === 'ming_archer'
            ? 'ARC_FIRE'
            : 'NONE',
      rankCooldowns:
        unitType === 'ming_matchlock'
          ? [
              Math.max(0, (1 - initialVolleyReady) * MATCHLOCK_TUNING.RANK_FIRE_INTERVAL_SEC),
              MATCHLOCK_TUNING.RANK_FIRE_INTERVAL_SEC,
              MATCHLOCK_TUNING.RANK_FIRE_INTERVAL_SEC * 2,
            ]
          : [0, 0, 0],
      ranksAssignedFacing: safeFacing,
      ranksDirty: false,
      fordStallSec: 0,
      fordAnchorX: safeCenter.x,
      fordAnchorZ: safeCenter.z,
      fordBreakoutTimer: 0,
      fordBreakoutTargetX: safeCenter.x,
      fordBreakoutTargetZ: safeCenter.z,
      withdrawWaypointIdx: 0,
      timeSinceDamage: 10,
      lossRate4s: 0,
      gunShockCooldown: 0,
      gunVolleyBurstCount: 0,
      gunVolleyBurstWindow: 0,
      flankPressureThisStep: 0,
      meleeRatio: 0,
      clashEventCooldown: 0,
      chargeEventCooldown: 0,
      aiMode: unitType === 'laterjin_cavalry' ? 'SKIRMISH_ORBIT' : 'ADVANCE_SKIRMISH',
      aiPreferMelee: unitType === 'laterjin_heavy_melee',
      aiWeaponMode: unitType === 'laterjin_heavy_melee' ? 1 : 0,
      aiOrbitSpeedMul: 1.0,
      aiTargetSquadId: null,
      fieldLoads: this.campaignRoutes && unitType === 'ming_matchlock' ? count * CAMPAIGN_LOADS_PER_MEMBER : undefined,
      quiverRatio:
        unitType === 'laterjin_cavalry' ||
        unitType === 'laterjin_archer' ||
        unitType === 'ming_archer'
          ? 1.0
          : 0,
      meleeBoggedSec: 0,
      cavalryVolleyBatchTimer: 0,
      cavalryPendingVolleyShots: 0,
      cavalryPendingVolleyTargetId: null,
      cavalryPendingAccuracySum: 0,
      isVanguardPlayer: faction === 'ming' && isVanguardPlayer,
      waypoints: [],
      attackMove: false,
      attackMoveResumePt: null,
      volleyRankIndex: 0,
      tacticalFlags: 0,
      shieldScreenedCached: false,
      spearSupportedCached: false,
      hadFlankPressure: false,
      slotUpdateTick: this.squads.length & 3,
      isAmbient,
      nearestEnemyDist: 999,
      garrisonFortId: null,
      garrisonRampAssignments: [],
      garrisonAssignedAliveCount: 0,
      onWallCount: 0,
      gateSynergyCached: false,
      nearFortBounds: true,
      attackingFortId: null,
      members: [],
    };

    this.squads.push(squad);
    this.squadMap.set(squad.id, squad);

    if (faction === 'ming') {
      if (isVanguardPlayer) this.mingInitial += count;
      else this.halfCrossingInitial += count;
    } else {
      this.jinInitial += count;
    }

    computeFormationSlots(
      {
        count,
        centerX: safeCenter.x,
        centerZ: safeCenter.z,
        facing: safeFacing,
        unitType,
        command,
        trainingPosture: squad.trainingPosture,
        orderState: 'STEADY',
        slope,
        inForest,
      },
      this.formationSlotsScratch,
    );

    const braceInit =
      (unitType === 'ming_spearman' || unitType === 'ming_shield_guard') &&
      command === 'HOLD_FORMATION';

    for (let i = 0; i < count; i++) {
      const slot = this.formationSlotsScratch[i];
      const sy = sampleTerrainHeight(slot.x, slot.z);
      const memberType = training ? trainingMemberType(unitType, i) : unitType;
      const memberHp = UNIT_PROFILES[memberType].maxHp;
      const soldier: InternalSoldier = {
        simIndex: this.soldiers.length,
        id: `${id}-s${i + 1}`,
        squadId: id,
        squadRef: squad,
        faction,
        unitType: memberType,
        isCavalry: isCav,
        x: slot.x,
        y: sy,
        z: slot.z,
        vx: 0,
        vz: 0,
        facing: safeFacing,
        alive: true,
        hp: faction === 'ming' && !isVanguardPlayer ? memberHp * 0.52 : memberHp,
        maxHp: memberHp,
        slotX: slot.x,
        slotZ: slot.z,
        slotRank: slot.rank % MATCHLOCK_TUNING.RANK_COUNT,
        anim: braceInit ? 'brace' : 'idle',
        animTime: this.nextRand() * 2.5,
        inMelee: false,
        slope: fastSampleSlope(slot.x, slot.z),
        inForest: fastIsInForest(slot.x, slot.z),
        inFord: isInRiverFord(slot.x, slot.z),
        speedRatio: 0,
        chargeMomentumTimer: 0,
        chargeAnimTimer: 0,
        chargeRearmTimer: 0,
        chargeImpactReady: isCav,
        meleeCooldown: this.nextRand() * 0.6,
        meleeWindupTimer: 0,
        pendingTarget: null,
        hitstunTimer: 0,
        fireAnimTimer: 0,
        aimAnimTimer: 0,
        stuckTimer: 0,
        routAngleOffset: (this.nextRand() - 0.5) * 0.85,
        hitRecoil: 0,
        knockVx: 0,
        knockVz: 0,
        knockHeavy: false,
        weaponState: 0,
        weaponSwitchTimer: 0,
        arrowsLeft:
          unitType === 'laterjin_cavalry'
            ? 24
            : unitType === 'laterjin_archer'
              ? 30
              : memberType === 'ming_archer'
                ? MING_ARCHER_TUNING.QUIVER_SIZE
                : 0,
        shootCooldown: unitType === 'laterjin_cavalry' ? this.nextRand() * 2.2 : 0,
        upperYawRad: 0,
        attackVariant: braceInit ? 2 : 0,
        hitFlashTimer: 0,
        sepX: 0,
        sepZ: 0,
        onWall: false,
        wallElevation: 0,
        garrisonClimbing: false,
        dismounting: false,
        dismountFortId: null,
        rampartSlotX: slot.x,
        rampartSlotZ: slot.z,
        rampartYOffset: 0,
        rampartFacing: safeFacing,
        rampartCoverCos: 0.4,
      };
      this.soldiers.push(soldier);
      squad.members.push(soldier);
    }

    if (unitType === 'ming_matchlock') {
      assignMatchlockRankBands(
        squad.members,
        safeFacing,
        MATCHLOCK_TUNING.RANK_COUNT,
        this.rankOrderScratch,
        this.rankProjScratch,
      );
      squad.ranksAssignedFacing = safeFacing;
      squad.ranksDirty = false;
    }
  }

  // ==================== 战报与 AI ====================

  private evaluateOpeningAmbush(): void {
    if (this.scenario !== 'sarhu' || this.openingAmbushTriggered) return;

    let crossedForwardLine = false;
    for (let i = 0; i < this.squads.length; i++) {
      const sq = this.squads[i];
      if (
        sq.id !== 'ming-shield-1' &&
        sq.id !== 'ming-shield-2' &&
        sq.id !== 'ming-spear-1' &&
        sq.id !== 'ming-spear-2'
      ) {
        continue;
      }
      if (sq.evacuated || sq.aliveCount <= 0) continue;
      if (sarhuOpeningT(sq.centerX, sq.centerZ) >= SARHU_OPENING.ambushLineT) {
        crossedForwardLine = true;
        break;
      }
    }

    if (!crossedForwardLine && this.timeSec < SARHU_OPENING.ambushTimeSec) return;

    this.openingAmbushTriggered = true;
    this.ai.triggerOpeningAmbush(this.timeSec);
    const rep = makeVanguardAmbushDispatch(this.timeSec);
    if (!this.triggeredReportIds.has(rep.id)) {
      this.triggeredReportIds.add(rep.id);
      this.triggeredReports.push(rep);
      const front = sarhuOpeningPoint(SARHU_OPENING.frontShieldT, 0);
      this.frameEvents.push({
        type: 'report_added',
        x: front.x,
        y: sampleTerrainHeight(front.x, front.z),
        z: front.z,
      });
    }
  }

  private processDispatches(): void {
    const c =
      this.scenario === 'training' ? TRAINING_WORLD.mingSpawnCenter : WORLD.vanguardCenter;
    for (const report of this.activeDispatches) {
      const triggered =
        report.id === 'disp-020-flashpoint2'
          ? this.jilinReinforcementTriggered
          : this.timeSec >= report.timeSec;
      if (triggered && !this.triggeredReportIds.has(report.id)) {
        this.triggeredReportIds.add(report.id);
        this.triggeredReports.push(report);
        this.frameEvents.push({
          type: 'report_added',
          x: c.x,
          y: sampleTerrainHeight(c.x, c.z),
          z: c.z,
        });
      }
    }
  }

  private findNearestMingForTraining(from: InternalSquad): InternalSquad | null {
    let best: InternalSquad | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < this.squads.length; i++) {
      const sq = this.squads[i];
      if (sq.faction !== 'ming' || sq.evacuated || sq.aliveCount <= 0) continue;
      if (sq.orderState === 'ROUTED') continue;
      const d = hypot(sq.centerX - from.centerX, sq.centerZ - from.centerZ);
      if (d < bestDist) {
        bestDist = d;
        best = sq;
      }
    }
    if (best) return best;
    for (let i = 0; i < this.squads.length; i++) {
      const sq = this.squads[i];
      if (sq.faction !== 'ming' || sq.evacuated || sq.aliveCount <= 0) continue;
      const d = hypot(sq.centerX - from.centerX, sq.centerZ - from.centerZ);
      if (d < bestDist) {
        bestDist = d;
        best = sq;
      }
    }
    return best;
  }

  private updateTrainingAI(): void {
    // In the marksmanship lessons the sparring formations hold their marked ground.
    if (this.trainingDrillId || this.jinInitial === 0) return;
    const sparringSec = this.timeSec - (this.trainingEnemyArrivalSec ?? 0);
    let mingCrossedMid = false;
    for (let i = 0; i < this.squads.length; i++) {
      const sq = this.squads[i];
      if (sq.faction === 'ming' && !sq.evacuated && sq.aliveCount > 0 && sq.centerX > -6) {
        mingCrossedMid = true;
        break;
      }
    }

    for (let i = 0; i < this.squads.length; i++) {
      const sq = this.squads[i];
      if (sq.faction !== 'laterjin' || sq.evacuated || sq.aliveCount <= 0 || sq.orderState === 'ROUTED') {
        continue;
      }
      const tgt = this.findNearestMingForTraining(sq);
      if (!tgt) continue;

      const dist = hypot(tgt.centerX - sq.centerX, tgt.centerZ - sq.centerZ);
      const underAttack = sq.aliveCount < sq.initialCount || sq.timeSinceDamage < 4.0;

      if (sq.id.startsWith('train-jin-line-') && (this.guideIndex >= this.guideEnd || mingCrossedMid || underAttack)) {
        sq.command = 'ATTACK';
        sq.aiTargetSquadId = tgt.id;
        sq.targetX = tgt.centerX;
        sq.targetZ = tgt.centerZ;
        sq.facing = safeAtan2(tgt.centerX - sq.centerX, tgt.centerZ - sq.centerZ, sq.facing);
        continue;
      }
      if (sq.id === 'train-jin-arch' || sq.id === 'train-jin-south-arch') {
        const homeX = sq.id === 'train-jin-south-arch' ? 18 : 15;
        const homeZ = sq.id === 'train-jin-south-arch' ? 12 : -5;
        if (dist <= 10.5) {
          sq.command = 'ATTACK';
          sq.aiPreferMelee = true;
          sq.aiTargetSquadId = tgt.id;
          sq.targetX = tgt.centerX;
          sq.targetZ = tgt.centerZ;
          sq.facing = safeAtan2(tgt.centerX - sq.centerX, tgt.centerZ - sq.centerZ, -1.57);
        } else if (dist <= 34 || underAttack) {
          sq.command = 'HOLD_FORMATION';
          sq.aiPreferMelee = false;
          sq.aiTargetSquadId = tgt.id;
          sq.targetX = sq.centerX;
          sq.targetZ = sq.centerZ;
          sq.facing = safeAtan2(tgt.centerX - sq.centerX, tgt.centerZ - sq.centerZ, -1.57);
        } else {
          sq.command = 'HOLD_FORMATION';
          sq.aiPreferMelee = false;
          sq.aiTargetSquadId = null;
          sq.targetX = homeX;
          sq.targetZ = homeZ;
          sq.facing = -1.57;
        }
      } else if (sq.unitType === 'laterjin_heavy_melee' && dist <= 13) {
        sq.command = 'ATTACK';
        sq.aiTargetSquadId = tgt.id;
        sq.targetX = tgt.centerX;
        sq.targetZ = tgt.centerZ;
      } else if (sq.id === 'train-jin-cav') {
        const shouldSaberCharge =
          (dist <= 13.5 && sq.quiverRatio <= 0.88) ||
          tgt.orderState === 'WAVERING' ||
          tgt.orderState === 'ROUTED' ||
          sq.meleeRatio >= 0.25 ||
          sparringSec >= 32;

        if (shouldSaberCharge) {
          sq.aiMode = 'SABER_CHARGE';
          sq.aiWeaponMode = 1;
          sq.aiOrbitSpeedMul = 1.48;
          sq.command = 'CHARGE';
          sq.aiPreferMelee = true;
          sq.aiTargetSquadId = tgt.id;
          sq.targetX = tgt.centerX;
          sq.targetZ = tgt.centerZ;
          sq.facing = safeAtan2(tgt.centerX - sq.centerX, tgt.centerZ - sq.centerZ, -1.65);
        } else if (mingCrossedMid || sparringSec >= 8 || underAttack || dist <= 32) {
          // 训练场巡哨轻骑先行左倾绕射，体现游射机动感后再伺机拔刀冲阵
          const rx = sq.centerX - tgt.centerX;
          const rz = sq.centerZ - tgt.centerZ;
          const rLen = Math.max(0.1, hypot(rx, rz));
          const ux = rx / rLen;
          const uz = rz / rLen;
          const orbitGoal = nudgeToSafeTerrain(
            sq.centerX + uz * 14 - ux * ((dist - 22) * 0.5),
            sq.centerZ - ux * 14 - uz * ((dist - 22) * 0.5),
            1.0,
          );
          sq.aiMode = 'SKIRMISH_ORBIT';
          sq.aiWeaponMode = 0;
          sq.aiOrbitSpeedMul = 1.08;
          sq.command = 'MOVE';
          sq.aiPreferMelee = false;
          sq.aiTargetSquadId = tgt.id;
          sq.targetX = orbitGoal.x;
          sq.targetZ = orbitGoal.z;
          sq.facing = safeAtan2(orbitGoal.x - sq.centerX, orbitGoal.z - sq.centerZ, -1.65);
        } else {
          sq.aiMode = 'SKIRMISH_ORBIT';
          sq.aiWeaponMode = 0;
          sq.aiOrbitSpeedMul = 1.0;
          sq.command = 'HOLD_FORMATION';
          sq.aiPreferMelee = false;
          sq.aiTargetSquadId = null;
          sq.targetX = 26;
          sq.targetZ = -24;
          sq.facing = -1.65;
        }
      }
    }
  }

  private initFortifications(): void {
    this.fortDefs = getFortificationsForScenario(this.scenario);
    this.fortDefMap.clear();
    this.fortBounds.length = 0;
    this.fortStates.length = 0;
    this.fortStateMap.clear();
    this.breachedFortIds.clear();
    this.fortOutputCache.length = 0;

    for (let i = 0; i < this.fortDefs.length; i++) {
      const def = this.fortDefs[i];
      this.fortDefMap.set(def.id, def);
      let maxDist = def.radius + 12;
      for (let s = 0; s < def.wallSegments.length; s++) {
        const seg = def.wallSegments[s];
        const da = hypot(seg.ax - def.center.x, seg.az - def.center.z);
        const db = hypot(seg.bx - def.center.x, seg.bz - def.center.z);
        if (da + seg.thickness + 6 > maxDist) maxDist = da + seg.thickness + 6;
        if (db + seg.thickness + 6 > maxDist) maxDist = db + seg.thickness + 6;
      }
      this.fortBounds.push({
        id: def.id,
        cx: def.center.x,
        cz: def.center.z,
        halfSpan: maxDist,
      });
      const st: FortificationRuntimeState = {
        id: def.id,
        hp: def.maxHp,
        maxHp: def.maxHp,
        gateBreached: def.maxHp <= 0,
        garrisonSquadIds: [],
        garrisonUnitCount: 0,
        ownerFaction: def.faction,
      };
      if (st.gateBreached) this.breachedFortIds.add(def.id);
      this.fortStates.push(st);
      this.fortStateMap.set(def.id, st);
      this.fortOutputCache.push({
        id: st.id,
        hp: st.hp,
        maxHp: st.maxHp,
        gateBreached: st.gateBreached,
        garrisonSquadIds: [],
        garrisonUnitCount: 0,
        ownerFaction: st.ownerFaction,
      });
    }
  }

  private clearSquadGarrison(sq: InternalSquad): void {
    const prevFortId = sq.garrisonFortId;
    sq.garrisonFortId = null;
    sq.garrisonRampAssignments = [];
    sq.garrisonAssignedAliveCount = 0;
    for (let i = 0; i < sq.members.length; i++) {
      const m = sq.members[i];
      m.garrisonClimbing = false;
      if (m.onWall) {
        m.dismounting = true;
        m.dismountFortId = prevFortId;
      } else {
        m.dismounting = false;
        m.dismountFortId = null;
      }
    }
  }

  private resolveTargetFriendlyFort(sq: InternalSquad, targetFortId?: string): FortificationDef | null {
    if (targetFortId) {
      const explicit = this.fortDefMap.get(targetFortId);
      if (explicit && explicit.faction === sq.faction) return explicit;
    }
    if (sq.faction === 'ming') {
      const picked = selectBestFriendlyFortForGarrison(
        this.scenario,
        sq.centerX,
        sq.centerZ,
        this.fortStates,
        this.fortDefs,
      );
      if (picked) return picked.fort;
    }
    let best: FortificationDef | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < this.fortDefs.length; i++) {
      const f = this.fortDefs[i];
      if (f.faction !== sq.faction) continue;
      const d = hypot(f.center.x - sq.centerX, f.center.z - sq.centerZ);
      if (d < bestDist) {
        bestDist = d;
        best = f;
      }
    }
    return best;
  }

  private getFortGateSegmentCenter(fort: FortificationDef): Vec2 {
    for (let i = 0; i < fort.wallSegments.length; i++) {
      const seg = fort.wallSegments[i];
      if (seg.isGate) {
        return { x: (seg.ax + seg.bx) * 0.5, z: (seg.az + seg.bz) * 0.5 };
      }
    }
    return { x: fort.center.x, z: fort.center.z };
  }

  private getFortGateDefensePoint(fort: FortificationDef): Vec2 {
    const gc = this.getFortGateSegmentCenter(fort);
    const fwdX = Math.sin(fort.facing);
    const fwdZ = Math.cos(fort.facing);
    // 守门刀盾/长枪驻守在城门内侧紧贴门洞处（距门中心约 2.8m 内侧）
    return nudgeToSafeTerrain(gc.x - fwdX * 2.8, gc.z - fwdZ * 2.8, 0.5, false);
  }

  /** 将女墙高处槽位优先分配给已在墙上或距离营垒最近的士兵，避免后排预备队抢先堵塞马道口 */
  private assignSortedRampartSlots(
    sq: InternalSquad,
    fort: FortificationDef,
    aliveList: InternalSoldier[],
  ): void {
    const rawAssignments = computeRampartAssignments(fort, aliveList.length);
    const ranked: Array<{ aliveIdx: number; score: number }> = new Array(aliveList.length);
    for (let j = 0; j < aliveList.length; j++) {
      const m = aliveList[j];
      const dx = m.x - fort.center.x;
      const dz = m.z - fort.center.z;
      const dSq = dx * dx + dz * dz;
      ranked[j] = { aliveIdx: j, score: m.onWall ? -1e9 + dSq : dSq };
    }
    ranked.sort((a, b) => a.score - b.score);

    const ordered: RampartSlot[] = new Array(aliveList.length);
    for (let k = 0; k < ranked.length; k++) {
      const slot = rawAssignments[k] ?? rawAssignments[rawAssignments.length - 1];
      const aIdx = ranked[k].aliveIdx;
      ordered[aIdx] = slot;
      const m = aliveList[aIdx];
      m.rampartSlotX = slot.x;
      m.rampartSlotZ = slot.z;
      m.rampartYOffset = slot.yOffset;
      m.rampartFacing = slot.facing;
      m.rampartCoverCos = slot.coverCos;
      m.slotX = slot.x;
      m.slotZ = slot.z;
    }
    sq.garrisonRampAssignments = ordered;
    sq.garrisonAssignedAliveCount = aliveList.length;
  }

  private pickNearestRampPoint(fort: FortificationDef, x: number, z: number): Vec2 {
    if (fort.rampPoints.length === 0) return fort.center;
    let best = fort.rampPoints[0];
    let bestSq = (best.x - x) * (best.x - x) + (best.z - z) * (best.z - z);
    for (let i = 1; i < fort.rampPoints.length; i++) {
      const rp = fort.rampPoints[i];
      const dSq = (rp.x - x) * (rp.x - x) + (rp.z - z) * (rp.z - z);
      if (dSq < bestSq) {
        bestSq = dSq;
        best = rp;
      }
    }
    return best;
  }

  /** 若士兵位于营垒外围正面/侧翼，先导引至城门内侧或敞口后翼外缘，防止顶死在闭弧前墙外 */
  private computeFortExteriorBypassGoal(
    fort: FortificationDef,
    sx: number,
    sz: number,
    rampPt?: Vec2,
  ): Vec2 | null {
    const cx = fort.center.x;
    const cz = fort.center.z;
    const fwdX = Math.sin(fort.facing);
    const fwdZ = Math.cos(fort.facing);
    const rightX = Math.cos(fort.facing);
    const rightZ = -Math.sin(fort.facing);
    const relFwd = (sx - cx) * fwdX + (sz - cz) * fwdZ;
    const relRight = (sx - cx) * rightX + (sz - cz) * rightZ;
    const distToCenter = hypot(sx - cx, sz - cz);

    if (fort.kind === 'earth_palisade') {
      if (rampPt) {
        const rampFwd = (rampPt.x - cx) * fwdX + (rampPt.z - cz) * fwdZ;
        if (rampFwd < -1.0 && relFwd > -1.0) {
          const gatePt = this.getFortGateSegmentCenter(fort);
          return { x: gatePt.x - fwdX * 2.5, z: gatePt.z - fwdZ * 2.5 };
        }
      }
      return null;
    }

    const rearEntryThreshold = -fort.radius * 0.54;
    if (relFwd > rearEntryThreshold && distToCenter >= fort.radius * 0.68) {
      const sideSign = relRight >= 0 ? 1 : -1;
      const flankDist = fort.radius * 0.84;
      return {
        x: cx + rightX * (sideSign * flankDist) + fwdX * (-fort.radius * 0.60),
        z: cz + rightZ * (sideSign * flankDist) + fwdZ * (-fort.radius * 0.60),
      };
    }
    return null;
  }

  private isNearAnyFortBounds(x: number, z: number): boolean {
    for (let i = 0; i < this.fortBounds.length; i++) {
      const b = this.fortBounds[i];
      if (Math.abs(x - b.cx) <= b.halfSpan && Math.abs(z - b.cz) <= b.halfSpan) {
        return true;
      }
    }
    return false;
  }

  private findFortAtPosition(x: number, z: number, extraPad = 14): FortificationDef | null {
    return findFortificationAt(this.scenario, x, z, extraPad);
  }

  private damageFortGate(fortId: string, dmg: number, attackerX: number, attackerZ: number): void {
    const st = this.fortStateMap.get(fortId);
    if (!st || st.gateBreached || st.maxHp <= 0) return;
    st.hp = Math.max(0, st.hp - dmg);
    const def = this.fortDefMap.get(fortId);
    const gc = def ? this.getFortGateSegmentCenter(def) : { x: attackerX, z: attackerZ };
    this.frameEvents.push({
      type: 'melee_clash',
      x: gc.x,
      y: sampleTerrainHeight(gc.x, gc.z) + 1.4,
      z: gc.z,
      targetX: gc.x,
      targetY: sampleTerrainHeight(gc.x, gc.z) + 1.2,
      targetZ: gc.z,
      faction: 'laterjin',
      unitType: 'laterjin_heavy_melee',
      heavyHit: true,
    });
    if (st.hp <= 0) {
      st.hp = 0;
      st.gateBreached = true;
      this.breachedFortIds.add(fortId);
    }
  }

  private updateAI(dt: number): void {
    const sqLen = this.squads.length;
    if (this.aiViewsCache.length !== sqLen) {
      this.aiViewsCache.length = sqLen;
    }
    for (let i = 0; i < sqLen; i++) {
      const sq = this.squads[i];
      let v = this.aiViewsCache[i];
      if (!v) {
        v = {} as AiSquadView;
        this.aiViewsCache[i] = v;
      }
      v.id = sq.id;
      v.faction = sq.faction;
      v.unitType = sq.unitType;
      v.command = sq.command;
      v.orderState = sq.orderState;
      v.morale = sq.morale;
      v.aliveCount = sq.aliveCount;
      v.initialCount = sq.initialCount;
      v.centerX = sq.centerX;
      v.centerZ = sq.centerZ;
      v.facing = sq.facing;
      v.evacuated = sq.evacuated;
      v.inCamp = sq.inCamp;
      v.inForest = sq.inForest;
      v.inFord = sq.inFord;
      v.onWithdrawalPath = sq.onWithdrawalPath;
      v.meleeRatio = sq.meleeRatio;
      v.isVanguardPlayer = sq.isVanguardPlayer;
      v.quiverRatio = sq.quiverRatio;
      v.meleeBoggedSec = sq.meleeBoggedSec;
      v.garrisonFortId = sq.garrisonFortId;
      v.onWallRatio = sq.aliveCount > 0 ? sq.onWallCount / sq.aliveCount : 0;
      v.screenState = sq.screenState;
    }

    const result = this.ai.update(
      dt,
      this.timeSec,
      this.aiViewsCache,
      this.campaignRoutes ? this.obj1Done : this.jilinReinforcementTriggered,
      this.forceWave3,
      this.forceWave4,
      this.capturePoints,
      this.deployment === 'campaign',
    );
    this.waveIndex = result.waveIndex;

    for (const spec of result.newSpawns) {
      this.spawnJinSquad(spec);
    }

    for (const [id, dir] of result.directives.entries()) {
      const sq = this.squadMap.get(id);
      if (!sq || sq.evacuated || sq.aliveCount <= 0 || sq.orderState === 'ROUTED') continue;
      if (sq.fordBreakoutTimer > 0) {
        // S2 涉渡滞留强行登陆脱困期间，保持可登陆/接敌目标，不被常态 AI 重新拉回浅滩死锁
        sq.command = 'MOVE';
        sq.targetX = sq.fordBreakoutTargetX;
        sq.targetZ = sq.fordBreakoutTargetZ;
        sq.facing = safeAtan2(sq.targetX - sq.centerX, sq.targetZ - sq.centerZ, sq.facing);
        sq.aiPreferMelee = sq.unitType === 'laterjin_heavy_melee' || sq.quiverRatio <= 0.15;
        continue;
      }
      if (this.campaignRoutes && sq.id === 'jin-cav-1' && this.campaignAct === 1 && this.fieldCounts[0].ming > 0) {
        this.applyDirective(sq, { ...dir, mode: 'MELEE_CHARGE', command: 'CHARGE',
          targetX: -108, targetZ: 18, facing: -1.6, preferMelee: true, targetSquadId: null });
        continue;
      }
      this.applyDirective(sq, dir);
    }
  }

  private applyDirective(sq: InternalSquad, dir: AiSquadDirective): void {
    sq.aiMode = dir.mode;
    sq.command = dir.mode === 'MELEE_CHARGE' || dir.mode === 'SABER_CHARGE' ? 'CHARGE' : dir.command;
    sq.targetX = dir.targetX;
    sq.targetZ = dir.targetZ;
    sq.facing = dir.facing;
    sq.aiPreferMelee = dir.preferMelee;
    sq.aiTargetSquadId = dir.targetSquadId;
    if (dir.weaponMode !== undefined) sq.aiWeaponMode = dir.weaponMode;
    if (dir.orbitSpeedMul !== undefined) sq.aiOrbitSpeedMul = dir.orbitSpeedMul;

    // 巴牙喇重步攻击登墙/守垒明军时，若前方营垒城门未破，主动指向城门破门或绕翼
    sq.attackingFortId = null;
    if (sq.unitType === 'laterjin_heavy_melee' && dir.targetSquadId) {
      const tgt = this.squadMap.get(dir.targetSquadId);
      if (tgt && tgt.garrisonFortId) {
        const fort = this.fortDefMap.get(tgt.garrisonFortId);
        const fst = this.fortStateMap.get(tgt.garrisonFortId);
        if (fort && fst && !fst.gateBreached) {
          const hasGate = fort.wallSegments.some((s) => s.isGate);
          if (hasGate) {
            sq.attackingFortId = fort.id;
            const gatePt = this.getFortGateSegmentCenter(fort);
            sq.targetX = gatePt.x;
            sq.targetZ = gatePt.z;
            sq.facing = safeAtan2(gatePt.x - sq.centerX, gatePt.z - sq.centerZ, sq.facing);
          } else {
            // 无门野战垒（如护滩垒/烽燧垒）：从侧翼包绕
            const flankAngle = fort.facing + ((sq.squadIndex & 1) === 0 ? 1.65 : -1.65);
            const flankPt = nudgeToSafeTerrain(
              fort.center.x + Math.sin(flankAngle) * (fort.radius + 7),
              fort.center.z + Math.cos(flankAngle) * (fort.radius + 7),
              0.8,
              false,
            );
            sq.targetX = flankPt.x;
            sq.targetZ = flankPt.z;
          }
        }
      }
    }
  }

  // ==================== 撤离通路导航 ====================

  private pickEntryWithdrawalWaypoint(x: number, z: number): number {
    const wps = WORLD.withdrawalWaypoints;
    if (wps.length === 0) return 0;
    const evac = WORLD.evacZone;
    const distToEvac = hypot(x - evac.x, z - evac.z);

    let bestIdx = 0;
    let bestScore = Infinity;
    for (let i = 0; i < wps.length; i++) {
      const wpDistToEvac = hypot(wps[i].x - evac.x, wps[i].z - evac.z);
      if (wpDistToEvac > distToEvac + 8.0 && i < wps.length - 1) continue;
      const d = hypot(wps[i].x - x, wps[i].z - z);
      if (d < bestScore) {
        bestScore = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  private updateSquadNavigationAndEvac(dt: number): void {
    const wps = WORLD.withdrawalWaypoints;
    const evac = WORLD.evacZone;

    for (const sq of this.squads) {
      if (sq.evacuated || sq.aliveCount <= 0) continue;
      if (this.campaignRoutes && sq.isVanguardPlayer && sq.orderState !== 'ROUTED' && sq.command !== 'WITHDRAW') {
        const ford = this.capturePoints[0];
        for (const soldier of sq.members) {
          if (soldier.alive && soldier.x >= ford.x - APPROACH_DEPTH && !this.arrivedOnEastBank.has(soldier) &&
              getMapRegion(soldier.x, soldier.z) === 'east_peninsula' && !isInRiverFord(soldier.x, soldier.z)) {
            this.arrivedOnEastBank.add(soldier);
          }
        }
      }
      if (sq.chargeSurgeTimer > 0) {
        sq.chargeSurgeTimer = Math.max(0, sq.chargeSurgeTimer - dt);
      }

      if (sq.faction === 'ming' && sq.orderState !== 'ROUTED') {
        if (sq.command === 'GARRISON') {
          const fort = sq.garrisonFortId ? this.fortDefMap.get(sq.garrisonFortId) : undefined;
          if (!fort) {
            this.clearSquadGarrison(sq);
            sq.command = 'HOLD_FORMATION';
            sq.targetX = sq.centerX;
            sq.targetZ = sq.centerZ;
          } else if (sq.unitType === 'ming_archer' || sq.unitType === 'ming_matchlock') {
            sq.targetX = fort.center.x;
            sq.targetZ = fort.center.z;
            sq.facing = fort.facing;
          } else {
            const gatePt = this.getFortGateDefensePoint(fort);
            sq.targetX = gatePt.x;
            sq.targetZ = gatePt.z;
            sq.facing = fort.facing;
          }
        } else if (sq.attackTargetSquadId) {
          const tgt = this.squadMap.get(sq.attackTargetSquadId);
          if (!tgt || tgt.evacuated || tgt.aliveCount <= 0) {
            sq.attackTargetSquadId = null;
            if (sq.attackMove && sq.attackMoveResumePt) {
              sq.command = 'MOVE';
              sq.targetX = sq.attackMoveResumePt.x;
              sq.targetZ = sq.attackMoveResumePt.z;
              sq.facing = safeAtan2(sq.targetX - sq.centerX, sq.targetZ - sq.centerZ, sq.facing);
            } else {
              sq.command = 'HOLD_FORMATION';
              sq.targetX = sq.centerX;
              sq.targetZ = sq.centerZ;
              const near = this.findNearestEnemySquad(sq, 90);
              if (near) {
                sq.facing = safeAtan2(near.centerX - sq.centerX, near.centerZ - sq.centerZ, sq.facing);
              }
            }
          } else {
            const dx = tgt.centerX - sq.centerX;
            const dz = tgt.centerZ - sq.centerZ;
            const d = hypot(dx, dz);
            sq.facing = safeAtan2(dx, dz, sq.facing);
            if (this.scenario === 'training' && isArtilleryUnit(sq.unitType)) {
              sq.targetX = sq.centerX;
              sq.targetZ = sq.centerZ;
            } else if (sq.unitType === 'ming_matchlock' || sq.unitType === 'ming_archer') {
              const baseEff = sq.unitType === 'ming_archer' ? 43.0 : 41.0;
              const effMax = isOnJilinCliff(sq.centerX, sq.centerZ) ? baseEff * 1.2 : baseEff;
              // 射程滞回：进入射程即稳步停射，仅目标拉远超 effMax+2 时再跟进
              if (d <= effMax) {
                sq.targetX = sq.centerX;
                sq.targetZ = sq.centerZ;
              } else if (d > effMax + 2.0) {
                const ratio = (d - (effMax - 5.0)) / Math.max(1, d);
                sq.targetX = sq.centerX + dx * ratio;
                sq.targetZ = sq.centerZ + dz * ratio;
              }
            } else {
              sq.targetX = tgt.centerX;
              sq.targetZ = tgt.centerZ;
            }
          }
        } else if (sq.command === 'MOVE' || (this.campaignRoutes && sq.command === 'CHARGE')) {
          if (sq.attackMove && this.trainingDrillId !== 'final_assault') {
            const detectRange =
              sq.unitType === 'ming_matchlock' || sq.unitType === 'ming_archer'
                ? isOnJilinCliff(sq.centerX, sq.centerZ)
                  ? 52.0
                  : 43.0
                : 18.0;
            const nearThreat = this.findNearestEnemySquad(sq, sq.trainingPosture === 'attack' ? 12 : detectRange);
            if (nearThreat && nearThreat.orderState !== 'ROUTED') {
              if (!sq.attackMoveResumePt) {
                sq.attackMoveResumePt = { x: sq.targetX, z: sq.targetZ };
              }
              sq.attackTargetSquadId = nearThreat.id;
              sq.command = 'ATTACK';
              sq.facing = safeAtan2(
                nearThreat.centerX - sq.centerX,
                nearThreat.centerZ - sq.centerZ,
                sq.facing,
              );
              if (sq.unitType === 'ming_matchlock' || sq.unitType === 'ming_archer') {
                sq.targetX = sq.centerX;
                sq.targetZ = sq.centerZ;
              } else {
                sq.targetX = nearThreat.centerX;
                sq.targetZ = nearThreat.centerZ;
              }
              continue;
            }
          }

          const distToDest = hypot(sq.targetX - sq.centerX, sq.targetZ - sq.centerZ);
          const arrivalRadius = clamp(1.6 + Math.sqrt(sq.aliveCount) * 0.14, 1.8, 4.6);
          const waypointRadius = Math.max(3.8, arrivalRadius + 1.8);
          if (sq.waypoints.length > 0 && distToDest <= waypointRadius) {
            const nextWp = sq.waypoints.shift()!;
            sq.targetX = nextWp.x;
            sq.targetZ = nextWp.z;
            if (sq.attackMove) {
              sq.attackMoveResumePt = { x: nextWp.x, z: nextWp.z };
            }
            sq.facing = nextWp.facing ?? safeAtan2(nextWp.x - sq.centerX, nextWp.z - sq.centerZ, sq.facing);
          } else if (distToDest <= arrivalRadius && (!sq.trainingPosture || sq.cohesion >= 0.8)) {
            sq.waypoints.length = 0;
            sq.attackMove = false;
            sq.attackMoveResumePt = null;
            sq.command = 'HOLD_FORMATION';
            if (!sq.trainingPosture) {
              sq.targetX = sq.centerX;
              sq.targetZ = sq.centerZ;
            }
            if (sq.unitType === 'ming_matchlock') sq.ranksDirty = true;
            const near = this.findNearestEnemySquad(sq, 90);
            if (near && !sq.trainingPosture) {
              sq.facing = safeAtan2(near.centerX - sq.centerX, near.centerZ - sq.centerZ, sq.facing);
            }
          }
        }
      }

      if (sq.faction === 'ming' && sq.command === 'WITHDRAW' && sq.orderState !== 'ROUTED') {
        const clampedIdx = clamp(sq.withdrawWaypointIdx, 0, wps.length - 1) | 0;
        const wp = wps[clampedIdx];
        if (hypot(sq.centerX - wp.x, sq.centerZ - wp.z) < 11.0 && sq.withdrawWaypointIdx < wps.length - 1) {
          sq.withdrawWaypointIdx += 1;
        }
        const activeWp = wps[clamp(sq.withdrawWaypointIdx, 0, wps.length - 1) | 0];
        sq.targetX = activeWp.x;
        sq.targetZ = activeWp.z;
        if (hypot(activeWp.x - sq.centerX, activeWp.z - sq.centerZ) > 1.8) {
          sq.facing = safeAtan2(activeWp.x - sq.centerX, activeWp.z - sq.centerZ, sq.facing);
        }

        let inEvac = 0;
        for (const s of sq.members) {
          if (s.alive && hypot(s.x - evac.x, s.z - evac.z) <= evac.radius) inEvac++;
        }
        const halfAlive = (sq.aliveCount + 1) >> 1;
        const hasArrived = this.campaignRoutes && sq.isVanguardPlayer
          ? inEvac === sq.aliveCount
          : hypot(sq.centerX - evac.x, sq.centerZ - evac.z) <= evac.radius * 0.92 || inEvac >= halfAlive;
        if (hasArrived) {
          if (!sq.isVanguardPlayer || sq.isAmbient) {
            sq.command = 'STOP';
            sq.targetX = sq.centerX;
            sq.targetZ = sq.centerZ;
            continue;
          }
          sq.evacuated = true;
          sq.selected = false;
          this.evacuatedSquads += 1;
          this.evacuatedSoldiers += sq.aliveCount;
          this.frameEvents.push({
            type: 'squad_evacuated',
            x: evac.x,
            y: sampleTerrainHeight(evac.x, evac.z),
            z: evac.z,
            faction: 'ming',
            count: sq.aliveCount,
            squadId: sq.id,
          });
        }
      }
    }

    if (this.scenario === 'sarhu') {
      this.updateJinFordUnstuck(dt);
    }
  }

  /**
   * S2 涉渡僵持防卡河逻辑【游戏改编】：
   * 当后金营队在浅滩/河岸边停滞超过 STALL_TIMEOUT_SEC 且未入近战时，
   * 强制寻最近可登陆干地岸点或可接敌明军营队改道登陆，避免残敌无限卡河。
   */
  private findDryLandingPoint(
    fromX: number,
    fromZ: number,
    biasX: number,
    biasZ: number,
    isCav: boolean,
  ): Vec2 {
    const dirX = biasX - fromX;
    const dirZ = biasZ - fromZ;
    const dirLen = hypot(dirX, dirZ) || 1;
    const ux = dirX / dirLen;
    const uz = dirZ / dirLen;

    let bestPt: Vec2 | null = null;
    let bestScore = Infinity;

    const radii = [18, 30, 44, 60];
    for (let ri = 0; ri < radii.length; ri++) {
      const r = radii[ri];
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        const cx = fromX + Math.cos(ang) * r;
        const cz = fromZ + Math.sin(ang) * r;
        if (isDeepWater(cx, cz) || isInRiverFord(cx, cz)) continue;
        if (!isTraversableTarget(cx, cz, isCav)) continue;
        const toGoalDist = hypot(biasX - cx, biasZ - cz);
        const alignDot = ((cx - fromX) * ux + (cz - fromZ) * uz) / Math.max(1, r);
        const score = r * 0.45 + toGoalDist * 0.65 - alignDot * 16.0;
        if (score < bestScore) {
          bestScore = score;
          bestPt = { x: cx, z: cz };
        }
      }
      if (bestPt) return bestPt;
    }

    // 兜底：选东岸安全台地或交汇口东岸登陆点
    const eastLanding = nudgeToSafeTerrain(
      WORLD.suziConfluenceFord.x + 56,
      WORLD.suziConfluenceFord.z + 8,
      2.0,
      isCav,
    );
    return eastLanding;
  }

  private updateJinFordUnstuck(dt: number): void {
    for (let i = 0; i < this.squads.length; i++) {
      const sq = this.squads[i];
      if (sq.faction !== 'laterjin' || sq.evacuated || sq.aliveCount <= 0 || sq.orderState === 'ROUTED') {
        continue;
      }

      if (sq.fordBreakoutTimer > 0) {
        sq.fordBreakoutTimer = Math.max(0, sq.fordBreakoutTimer - dt);
        const distBreakout = hypot(sq.fordBreakoutTargetX - sq.centerX, sq.fordBreakoutTargetZ - sq.centerZ);
        if (!sq.inFord && distBreakout <= 8.5) {
          // 成功登岸，立刻转攻最近明军
          sq.fordBreakoutTimer = 0;
          const nearMing = this.findNearestEnemySquad(sq, 500);
          if (nearMing) {
            sq.command = 'MOVE';
            sq.targetX = nearMing.centerX;
            sq.targetZ = nearMing.centerZ;
            sq.aiTargetSquadId = nearMing.id;
          }
        }
        continue;
      }

      const nearWater = sq.inFord || sampleRiverSignedDist(sq.centerX, sq.centerZ) < 10.0;
      if (nearWater && sq.meleeRatio < 0.08) {
        const moved = hypot(sq.centerX - sq.fordAnchorX, sq.centerZ - sq.fordAnchorZ);
        if (moved >= FORD_STALL_TUNING.STALL_MOVE_EPS_M) {
          sq.fordAnchorX = sq.centerX;
          sq.fordAnchorZ = sq.centerZ;
          sq.fordStallSec = 0;
        } else {
          sq.fordStallSec += dt;
          if (sq.fordStallSec >= FORD_STALL_TUNING.STALL_TIMEOUT_SEC) {
            const nearMing = this.findNearestEnemySquad(sq, 600);
            const biasX = nearMing ? nearMing.centerX : WORLD.vanguardCenter.x;
            const biasZ = nearMing ? nearMing.centerZ : WORLD.vanguardCenter.z;
            const landing = this.findDryLandingPoint(
              sq.centerX,
              sq.centerZ,
              biasX,
              biasZ,
              sq.isCavalry,
            );
            sq.fordBreakoutTargetX = landing.x;
            sq.fordBreakoutTargetZ = landing.z;
            sq.fordBreakoutTimer = FORD_STALL_TUNING.BREAKOUT_COMMIT_SEC;
            sq.fordStallSec = 0;
            sq.fordAnchorX = sq.centerX;
            sq.fordAnchorZ = sq.centerZ;
            sq.command = 'MOVE';
            sq.targetX = landing.x;
            sq.targetZ = landing.z;
            sq.facing = safeAtan2(landing.x - sq.centerX, landing.z - sq.centerZ, sq.facing);
            sq.slotUpdateTick = 0;
          }
        }
      } else {
        sq.fordStallSec = Math.max(0, sq.fordStallSec - dt * 2.0);
        sq.fordAnchorX = sq.centerX;
        sq.fordAnchorZ = sq.centerZ;
      }
    }
  }

  // ==================== 单兵运动、空间哈希严格 1:1 对齐 & 贴地 ====================

  private collectAliveFromSquad(sq: InternalSquad): InternalSoldier[] {
    const buf = this.aliveSqSoldiersScratch;
    buf.length = 0;
    for (let i = 0; i < sq.members.length; i++) {
      const m = sq.members[i];
      if (m.alive) buf.push(m);
    }
    return buf;
  }

  private updateSquadNearestEnemyDistances(): void {
    const nSq = this.squads.length;
    for (let i = 0; i < nSq; i++) {
      const a = this.squads[i];
      if (a.evacuated || a.aliveCount <= 0) {
        a.nearestEnemyDist = 999;
        continue;
      }
      let bestSqDist = 999 * 999;
      for (let j = 0; j < nSq; j++) {
        const b = this.squads[j];
        if (b.faction === a.faction || b.evacuated || b.aliveCount <= 0) continue;
        const dx = b.centerX - a.centerX;
        const dz = b.centerZ - a.centerZ;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestSqDist) bestSqDist = dSq;
      }
      a.nearestEnemyDist = Math.sqrt(bestSqDist);
    }
  }

  private updateSoldiersMovement(dt: number): void {
    this.updateSquadNearestEnemyDistances();
    const nSoldiers = this.soldiers.length;
    const isGrandCrowd = nSoldiers > 3000;
    const tierARadius = isGrandCrowd ? 58 : 88;
    const isTraining = this.scenario === 'training';

    // 1. 编队槽位计算（千人档每 4 帧分摊；万人/7000人档静止营放宽至每 12 帧、机动营每 6 帧）
    for (let i = 0; i < this.squads.length; i++) {
      const sq = this.squads[i];
      if (sq.evacuated || sq.aliveCount <= 0) continue;

      if (sq.chargeEventCooldown > 0) {
        sq.chargeEventCooldown = Math.max(0, sq.chargeEventCooldown - dt);
      }

      const aliveList = this.collectAliveFromSquad(sq);
      if (aliveList.length === 0) continue;

      if (sq.orderState === 'ROUTED') {
        if (sq.garrisonFortId) {
          this.clearSquadGarrison(sq);
        }
        const threat = this.findNearestEnemySquad(sq, 110);
        const fleeAngle = threat
          ? safeAtan2(sq.centerX - threat.centerX, sq.centerZ - threat.centerZ, sq.facing)
          : sq.faction === 'ming'
            ? -2.35
            : 1.15;
        const homePt =
          this.scenario === 'training'
            ? sq.faction === 'ming'
              ? TRAINING_WORLD.mingBaseCenter
              : TRAINING_WORLD.enemyCampCenter
            : sq.faction === 'ming'
              ? WORLD.evacZone
              : WORLD.eastReinforcePass;
        const homeAngle = safeAtan2(homePt.x - sq.centerX, homePt.z - sq.centerZ, fleeAngle);
        const blendedAngle = lerpAngle(fleeAngle, homeAngle, 0.45);
        sq.facing = blendedAngle;

        if ((sq.slotUpdateTick++ & 3) === 0) {
          for (let j = 0; j < aliveList.length; j++) {
            const s = aliveList[j];
            const a = normalizeAngle(blendedAngle + s.routAngleOffset);
            const goal = nudgeToSafeTerrain(
              s.x + Math.sin(a) * 18,
              s.z + Math.cos(a) * 18,
              0.5,
              s.isCavalry,
            );
            s.slotX = goal.x;
            s.slotZ = goal.z;
          }
        }
        continue;
      }

      if (
        sq.command === 'GARRISON' &&
        sq.garrisonFortId &&
        (sq.unitType === 'ming_archer' || sq.unitType === 'ming_matchlock')
      ) {
        const fort = this.fortDefMap.get(sq.garrisonFortId);
        if (fort) {
          if (
            sq.garrisonRampAssignments.length !== aliveList.length ||
            sq.garrisonAssignedAliveCount !== aliveList.length
          ) {
            this.assignSortedRampartSlots(sq, fort, aliveList);
          } else {
            const assign = sq.garrisonRampAssignments;
            for (let j = 0; j < aliveList.length; j++) {
              const s = aliveList[j];
              const slot = assign[j];
              if (slot) {
                s.rampartSlotX = slot.x;
                s.rampartSlotZ = slot.z;
                s.rampartYOffset = slot.yOffset;
                s.rampartFacing = slot.facing;
                s.rampartCoverCos = slot.coverCos;
                s.slotX = slot.x;
                s.slotZ = slot.z;
              }
            }
          }
          continue;
        }
      }

      const slotPeriod = isGrandCrowd
        ? sq.command === 'HOLD_FORMATION' || sq.command === 'STOP'
          ? 12
          : 6
        : 4;
      const tickMod = sq.slotUpdateTick++;
      const shouldRecomputeSlots =
        slotPeriod === 4 ? (tickMod & 3) === 0 : tickMod % slotPeriod === 0;
      if (shouldRecomputeSlots) {
        const individualRoute = this.campaignRoutes && sq.isVanguardPlayer;
        let refX = sq.centerX;
        let refZ = sq.centerZ;
        if (
          (sq.command === 'MOVE' ||
            sq.command === 'WITHDRAW' ||
            sq.command === 'ATTACK' ||
            sq.command === 'CHARGE') &&
          !individualRoute && !sq.trainingPosture && aliveList.length > 0
        ) {
          const cnt = aliveList.length;
          const stride = cnt > 48 ? (cnt >> 5) : 1;
          let sampleCnt = 0;
          for (let j = 0; j < cnt; j += stride) {
            this.clusterIdxScratch[sampleCnt] = j;
            this.clusterDistScratch[j] = hypot(
              aliveList[j].x - sq.targetX,
              aliveList[j].z - sq.targetZ,
            );
            sampleCnt++;
          }
          this.clusterIdxScratch.length = sampleCnt;
          const dArr = this.clusterDistScratch;
          for (let a = 1; a < sampleCnt; a++) {
            const key = this.clusterIdxScratch[a];
            const keyD = dArr[key];
            let b = a - 1;
            while (b >= 0 && dArr[this.clusterIdxScratch[b]] > keyD) {
              this.clusterIdxScratch[b + 1] = this.clusterIdxScratch[b];
              b--;
            }
            this.clusterIdxScratch[b + 1] = key;
          }
          const pivotIdx = this.clusterIdxScratch[Math.min(sampleCnt - 1, Math.floor(sampleCnt * 0.25))];
          const pivot = aliveList[pivotIdx];
          let sumX = 0;
          let sumZ = 0;
          let cCnt = 0;
          for (let j = 0; j < cnt; j += stride) {
            const m = aliveList[j];
            const pdx = m.x - pivot.x;
            const pdz = m.z - pivot.z;
            if (pdx * pdx + pdz * pdz <= 400) {
              sumX += m.x;
              sumZ += m.z;
              cCnt++;
            }
          }
          if (cCnt > 0) {
            refX = sumX / cCnt;
            refZ = sumZ / cCnt;
          }
        }


        let anchorX = sq.targetX;
        let anchorZ = sq.targetZ;
        let moveFacing = sq.facing;

        if (!individualRoute && (sq.command === 'MOVE' || sq.command === 'WITHDRAW' ||
          sq.command === 'ATTACK' || sq.command === 'CHARGE')) {
          const steerPt = steerAroundTerrain(refX, refZ, sq.targetX, sq.targetZ, sq.isCavalry);
          const distToSteer = hypot(steerPt.x - refX, steerPt.z - refZ);
          if (distToSteer > 0.9) {
            const leadDist = Math.min(distToSteer, sq.isCavalry ? 12.0 : 8.5);
            const invDist = 1 / distToSteer;
            anchorX = refX + (steerPt.x - refX) * invDist * leadDist;
            anchorZ = refZ + (steerPt.z - refZ) * invDist * leadDist;
            if (distToSteer > 2.8 && !sq.trainingPosture) {
              moveFacing = safeAtan2(steerPt.x - refX, steerPt.z - refZ, sq.facing);
            }
          }
        }

        const wagonCrews = sq.trainingPosture && isArtilleryUnit(sq.unitType);
        computeFormationSlots(
          {
            count: wagonCrews ? sq.members.length : aliveList.length,
            centerX: anchorX,
            centerZ: anchorZ,
            facing: moveFacing,
            unitType: sq.unitType,
            command: sq.command,
            trainingPosture: sq.trainingPosture,
            formationShape: sq.formationShape,
            customCols: sq.customCols,
            orderState: sq.orderState,
            slope: fastSampleSlope(anchorX, anchorZ),
            inForest: fastIsInForest(anchorX, anchorZ),
          },
          this.formationSlotsScratch,
        );

        for (let j = 0; j < aliveList.length; j++) {
          const m = aliveList[j];
          const index = wagonCrews ? m.simIndex - sq.members[0].simIndex : j;
          const slot = this.formationSlotsScratch[index];
          const next = individualRoute ? this.campaignRoutes!.waypoint(m.x, m.z, slot.x, slot.z,
            sq.targetX, sq.targetZ, m.isCavalry) : slot;
          m.slotX = next.x;
          m.slotZ = next.z;
        }
      }
    }

    // 2. 构建严格 1:1 对齐的零 GC 空间哈希网格（含质量与实时速度）
    if (this.separationBodiesBuffer.length !== nSoldiers) {
      this.separationBodiesBuffer.length = nSoldiers;
    }
    for (let i = 0; i < nSoldiers; i++) {
      const s = this.soldiers[i];
      const prof = UNIT_PROFILES[s.unitType];
      const activeInGrid = s.alive && !s.squadRef.evacuated;
      let body = this.separationBodiesBuffer[i];
      if (!body) {
        body = {
          id: s.id,
          index: i,
          x: s.x,
          z: s.z,
          alive: activeInGrid,
          faction: s.faction,
          inMelee: s.inMelee,
          isCavalry: s.isCavalry,
          squadIndex: s.squadRef.squadIndex,
          mass: prof.mass,
          vx: s.vx,
          vz: s.vz,
        };
        this.separationBodiesBuffer[i] = body;
      } else {
        body.id = s.id;
        body.index = i;
        body.x = s.x;
        body.z = s.z;
        body.alive = activeInGrid;
        body.faction = s.faction;
        body.inMelee = s.inMelee;
        body.isCavalry = s.isCavalry;
        body.squadIndex = s.squadRef.squadIndex;
        body.mass = prof.mass;
        body.vx = s.vx;
        body.vz = s.vz;
      }
    }
    this.separationGrid.build(this.separationBodiesBuffer);

    // 3. 单兵/单骑位置积分、质量排斥、地形坡度动能与贴地
    for (let i = 0; i < nSoldiers; i++) {
      const s = this.soldiers[i];
      const sq = s.squadRef;
      if (sq.evacuated) continue;

      if (!s.alive) {
        s.anim = 'dead';
        s.inMelee = false;
        s.speedRatio = 0;
        s.vx = 0;
        s.vz = 0;
        s.pendingTarget = null;
        continue;
      }

      s.animTime += dt;
      if (s.fireAnimTimer > 0) s.fireAnimTimer = Math.max(0, s.fireAnimTimer - dt);
      if (s.aimAnimTimer > 0) s.aimAnimTimer = Math.max(0, s.aimAnimTimer - dt);
      if (s.chargeAnimTimer > 0) s.chargeAnimTimer = Math.max(0, s.chargeAnimTimer - dt);
      if (s.chargeMomentumTimer > 0) s.chargeMomentumTimer = Math.max(0, s.chargeMomentumTimer - dt);
      if (s.hitstunTimer > 0) s.hitstunTimer = Math.max(0, s.hitstunTimer - dt);
      if (s.weaponSwitchTimer > 0) s.weaponSwitchTimer = Math.max(0, s.weaponSwitchTimer - dt);
      if (s.hitFlashTimer > 0) s.hitFlashTimer = Math.max(0, s.hitFlashTimer - dt);
      if (s.hitRecoil > 0) s.hitRecoil = Math.max(0, s.hitRecoil - dt * 3.8);
      if (s.knockVx !== 0 || s.knockVz !== 0) {
        const kDecay = Math.exp((s.knockHeavy ? -5.8 : -8.0) * dt);
        s.knockVx *= kDecay;
        s.knockVz *= kDecay;
        const knockMag = hypot(s.knockVx, s.knockVz);
        if (knockMag < 0.28) {
          s.knockVx = 0;
          s.knockVz = 0;
          s.knockHeavy = false;
        } else {
          s.hitRecoil = Math.max(s.hitRecoil, clamp(knockMag / 4.2, 0.06, 1));
        }
      }

      const profile = UNIT_PROFILES[s.unitType];
      const prevX = s.x;
      const prevZ = s.z;

      const isTierA = isTraining || sq.nearestEnemyDist <= tierARadius || sq.meleeRatio > 0;
      const engageRadius = isTierA && this.trainingDrillId !== 'final_assault' ? this.computeEngageRadius(sq, s.unitType) : 0;
      let nearbyEnemy: InternalSoldier | null = null;
      let nearbyDist = Infinity;
      if (engageRadius > 0) {
        const found = this.findNearestEnemySoldier(s, engageRadius);
        nearbyEnemy = found.enemy;
        nearbyDist = found.dist;
      }

      const wasInMelee = s.inMelee;
      s.inMelee = nearbyEnemy !== null && nearbyDist <= profile.meleeRange + 0.6;

      const holding = sq.command === 'HOLD_FORMATION' || sq.command === 'STOP';
      const trainingWagon = isTraining && isArtilleryUnit(s.unitType);
      const slotDistance = holding && (trainingWagon || (sq.trainingPosture && s.isCavalry))
        ? hypot(s.slotX - s.x, s.slotZ - s.z) : Infinity;
      if (trainingWagon && sq.orderState !== 'ROUTED') {
        if (sq.command === 'MOVE' || sq.command === 'WITHDRAW') s.wagonReforming = true;
        else if (!s.wagonReforming || !holding || slotDistance <= 0.25) {
          if (s.wagonReforming && holding) s.facing = lerpAngle(s.facing, sq.facing, 2.2 * dt);
          s.wagonReforming = holding && s.wagonReforming && Math.abs(angleDiff(s.facing, sq.facing)) > 0.001;
          s.vx = s.vz = s.sepX = s.sepZ = s.knockVx = s.knockVz = 0;
          s.speedRatio = s.stuckTimer = 0;
          s.anim = s.fireAnimTimer > 0 ? 'fire' : 'idle';
          continue;
        }
      }

      // 后金弓骑/弓步双武器切换（0=弓，1=腰刀；0.40s 拔刀硬直 / 0.45s 归弓 + 滞回防抖）
      if (s.unitType === 'laterjin_cavalry') {
        let wantWeapon: 0 | 1 = s.weaponState;
        if (s.inMelee || sq.aiWeaponMode === 1 || nearbyDist < 7.0) {
          wantWeapon = 1;
        } else if (
          nearbyDist > 11.5 &&
          sq.aiWeaponMode === 0 &&
          s.arrowsLeft > 0
        ) {
          wantWeapon = 0;
        } else if (s.arrowsLeft <= 0 && nearbyDist < 24.0) {
          wantWeapon = 1;
        }
        if (wantWeapon !== s.weaponState && s.weaponSwitchTimer <= 0) {
          s.weaponState = wantWeapon;
          s.weaponSwitchTimer = wantWeapon === 1 ? 0.4 : 0.45;
          if (wantWeapon === 1) {
            s.fireAnimTimer = 0;
            s.aimAnimTimer = 0;
          }
        }
      } else if (s.unitType === 'laterjin_archer') {
        s.weaponState = s.inMelee || s.meleeWindupTimer > 0 || s.arrowsLeft <= 0 ? 1 : 0;
      } else if (s.unitType === 'ming_archer') {
        // C9: 明军步弓近敌（< AUTO_SABER_DIST_M=7m）自动拔腰刀入近战，消除 3.2–7m 死区；箭尽亦拔刀【游戏改编】
        s.weaponState =
          s.inMelee ||
          s.meleeWindupTimer > 0 ||
          (!s.onWall && nearbyDist < MING_ARCHER_TUNING.AUTO_SABER_DIST_M) ||
          s.arrowsLeft <= 0
            ? 1
            : 0;
      }

      let goalX = s.slotX;
      let goalZ = s.slotZ;
      let isIntermediateGoal = false;
      const isRampartGarrison =
        sq.command === 'GARRISON' &&
        sq.garrisonFortId !== null &&
        (s.unitType === 'ming_archer' || s.unitType === 'ming_matchlock');
      const garrisonFort = isRampartGarrison && sq.garrisonFortId
        ? this.fortDefMap.get(sq.garrisonFortId)
        : undefined;

      if (s.dismounting) {
        const dFort = s.dismountFortId
          ? this.fortDefMap.get(s.dismountFortId)
          : this.findFortAtPosition(s.x, s.z, 14);
        if (!dFort) {
          s.onWall = false;
          s.dismounting = false;
          s.dismountFortId = null;
          s.wallElevation = 0;
        } else {
          const rampPt = this.pickNearestRampPoint(dFort, s.x, s.z);
          const distRamp = hypot(rampPt.x - s.x, rampPt.z - s.z);
          const distFort = hypot(dFort.center.x - s.x, dFort.center.z - s.z);
          if (distRamp <= 2.4 || distFort > dFort.radius + 12.0) {
            s.onWall = false;
            s.dismounting = false;
            s.dismountFortId = null;
            s.wallElevation = 0;
          } else {
            goalX = rampPt.x;
            goalZ = rampPt.z;
          }
        }
      } else if (isRampartGarrison && garrisonFort) {
        const rampPt = this.pickNearestRampPoint(garrisonFort, s.x, s.z);
        const bypass = !s.onWall
          ? this.computeFortExteriorBypassGoal(garrisonFort, s.x, s.z, rampPt)
          : null;

        if (bypass) {
          goalX = bypass.x;
          goalZ = bypass.z;
          isIntermediateGoal = true;
          s.garrisonClimbing = false;
        } else if (s.rampartYOffset <= 0.25) {
          s.onWall = false;
          s.garrisonClimbing = false;
          s.wallElevation = 0;
          goalX = s.rampartSlotX;
          goalZ = s.rampartSlotZ;
        } else if (s.onWall) {
          s.garrisonClimbing = false;
          goalX = s.rampartSlotX;
          goalZ = s.rampartSlotZ;
        } else {
          const distToRamp = hypot(rampPt.x - s.x, rampPt.z - s.z);
          const distToSlot = hypot(s.rampartSlotX - s.x, s.rampartSlotZ - s.z);
          const fwdX = Math.sin(garrisonFort.facing);
          const fwdZ = Math.cos(garrisonFort.facing);
          const relFwd = (s.x - garrisonFort.center.x) * fwdX + (s.z - garrisonFort.center.z) * fwdZ;
          const distToCenter = hypot(s.x - garrisonFort.center.x, s.z - garrisonFort.center.z);
          const insideCourtyard = distToCenter <= garrisonFort.radius * 0.78 && relFwd <= 0.5;
          s.garrisonClimbing = distToRamp <= 8.8 || distToSlot <= 5.5 || insideCourtyard;
          if (distToRamp <= 6.6 || distToSlot <= 4.5) {
            s.onWall = true;
            s.garrisonClimbing = false;
            goalX = s.rampartSlotX;
            goalZ = s.rampartSlotZ;
          } else {
            goalX = rampPt.x;
            goalZ = rampPt.z;
            isIntermediateGoal = true;
          }
        }
      } else if (sq.command === 'GARRISON' && sq.garrisonFortId !== null && !s.isCavalry) {
        const gFort = this.fortDefMap.get(sq.garrisonFortId);
        if (gFort) {
          const bypass = this.computeFortExteriorBypassGoal(gFort, s.x, s.z);
          if (bypass) {
            goalX = bypass.x;
            goalZ = bypass.z;
            isIntermediateGoal = true;
          }
        }
      } else if (nearbyEnemy && sq.orderState !== 'ROUTED' && sq.command !== 'WITHDRAW') {
        const allowLockEnemy = !(
          s.isCavalry &&
          s.faction === 'laterjin' &&
          !sq.aiPreferMelee &&
          nearbyDist > 3.6
        );
        if (!trainingWagon && allowLockEnemy && (!sq.trainingPosture || sq.trainingPosture === 'attack')) {
          goalX = nearbyEnemy.x;
          goalZ = nearbyEnemy.z;
        }
      }

      let toGoalX = goalX - s.x;
      let toGoalZ = goalZ - s.z;
      let goalDist = hypot(toGoalX, toGoalZ);
      if (goalDist > 12.0 && s.stuckTimer > 1.1 && !s.inMelee && ((i + this.simTick) & 7) === 0) {
        const indGoal = steerAroundTerrain(s.x, s.z, goalX, goalZ, s.isCavalry);
        goalX = indGoal.x;
        goalZ = indGoal.z;
        toGoalX = goalX - s.x;
        toGoalZ = goalZ - s.z;
        goalDist = hypot(toGoalX, toGoalZ);
      }

      let dirX = 0;
      let dirZ = 0;
      if (nearbyEnemy && s.inMelee && goalDist <= profile.meleeRange * 0.85) {
        dirX = 0;
        dirZ = 0;
      } else if (goalDist > 0.22) {
        const pullScale = isIntermediateGoal
          ? 1.0
          : Math.min(1, goalDist / (s.isCavalry ? 2.2 : 1.35));
        const invGoalDist = 1 / goalDist;
        dirX = toGoalX * invGoalDist * pullScale;
        dirZ = toGoalZ * invGoalDist * pullScale;
      }

      const needSepNow = isGrandCrowd
        ? s.inMelee || (isTierA ? ((i + this.simTick) & 1) === 0 : (i + this.simTick) % 3 === 0)
        : isTierA || ((i + this.simTick) & 1) === 0;
      if (needSepNow) {
        this.separationGrid.computeSeparationForceInto(
          this.separationBodiesBuffer[i],
          this.separationBodiesBuffer,
          this.sepForceScratch,
        );
        s.sepX = this.sepForceScratch.x;
        s.sepZ = this.sepForceScratch.z;
      } else {
        this.sepForceScratch.x = s.sepX;
        this.sepForceScratch.z = s.sepZ;
      }
      const sepWeight =
        s.onWall || isRampartGarrison
          ? 0.2
          : s.isCavalry
            ? 0.65
            : 0.6;
      computeUnstuckNudgeInto(dirX, dirZ, s.stuckTimer, goalDist, i, this.unstuckScratch);

      // 阵列深排前顶抗压感（line / dense 接敌或远距推进时沿阵面法向提供稳重顶推；临近落点时取消以防越位挤成一团）
      let rankPushX = 0;
      let rankPushZ = 0;
      if (
        (sq.command === 'ATTACK' ||
          sq.command === 'CHARGE' ||
          (sq.command === 'MOVE' && goalDist > 5.0)) &&
        (sq.formationShape === 'line' || sq.formationShape === 'dense') &&
        sq.orderState !== 'ROUTED'
      ) {
        const pushAmp = (sq.formationShape === 'dense' ? 0.24 : 0.14) * sq.cohesion;
        rankPushX = Math.sin(sq.facing) * pushAmp;
        rankPushZ = Math.cos(sq.facing) * pushAmp;
      }

      // Ease avoidance out on the final approach to an assigned slot. Otherwise a parked
      // neighbour can continually push a mounted unit back across the march threshold.
      const dressing = sq.trainingPosture && holding && sq.orderState !== 'ROUTED' &&
        (trainingWagon || (s.isCavalry && !nearbyEnemy));
      const avoidance = dressing ? clamp((slotDistance - 0.45) / 2.5, 0, 1) : 1;
      const vx = dirX + rankPushX + (this.sepForceScratch.x * sepWeight + this.unstuckScratch.x) * avoidance;
      const vz = dirZ + rankPushZ + (this.sepForceScratch.z * sepWeight + this.unstuckScratch.z) * avoidance;

      const vMag = hypot(vx, vz);
      let dirSlope = 0;
      if (vMag > 0.08 && (!isGrandCrowd || s.inMelee)) {
        const ux = vx / vMag;
        const uz = vz / vMag;
        dirSlope =
          (sampleTerrainHeight(s.x + ux * 0.65, s.z + uz * 0.65) -
            sampleTerrainHeight(s.x - ux * 0.65, s.z - uz * 0.65)) *
          0.7692;
      }

      const speedFactor = computeTerrainSpeedFactor(
        s.x,
        s.z,
        s.slope,
        s.inForest,
        s.inFord,
        s.faction,
        s.unitType,
        profile.fordSpeedMul,
        vMag > 0.08 ? dirSlope : undefined,
      );

      // 中坡（> 可作战主坡面 15°）减速并严格禁止冲锋
      const slopeForbidsCharge =
        isMidSlopeForUnit(s.slope, s.isCavalry) ||
        s.slope > getMaxTraversableSlope(s.isCavalry);

      let stateSpeedMul = 1.0;
      if (sq.orderState === 'ROUTED') stateSpeedMul = 1.22;
      else if (sq.command === 'CHARGE' && !slopeForbidsCharge)
        stateSpeedMul = s.isCavalry ? 1.45 : 1.28;
      else if (sq.command === 'GARRISON' && !s.onWall && !s.inMelee)
        stateSpeedMul = s.rampartYOffset > 0.25 ? 1.65 : 0.85;
      else if (sq.command === 'WITHDRAW') stateSpeedMul = 1.04;
      else if (sq.command === 'HOLD_FORMATION' && !s.inMelee) stateSpeedMul = 0.86;

      if (sq.formationShape === 'dense' && sq.orderState !== 'ROUTED') stateSpeedMul *= 0.78;
      else if (sq.formationShape === 'loose' && sq.orderState !== 'ROUTED') stateSpeedMul *= 1.12;
      else if (sq.formationShape === 'special' && sq.orderState !== 'ROUTED') {
        stateSpeedMul *= s.isCavalry ? 1.06 : 0.55;
      }

      if (sq.trainingPosture === 'march') stateSpeedMul *= 1.55;
      if (sq.orderState === 'SHAKEN') stateSpeedMul *= 0.9;
      else if (sq.orderState === 'WAVERING') stateSpeedMul *= 0.8;
      stateSpeedMul *= 1 - 0.16 * sq.fatigue;

      if (s.unitType === 'laterjin_cavalry' && sq.orderState !== 'ROUTED') {
        stateSpeedMul *= sq.aiOrbitSpeedMul;
        if (this.fieldScreen && this.fieldScreen.expires > this.timeSec && crossesScreen(s.x, s.z, this.fieldScreen)) {
          stateSpeedMul *= 0.58;
          s.chargeImpactReady = false;
          s.chargeRearmTimer = 0;
        }
      }

      const chargingApproach =
        !slopeForbidsCharge &&
        s.isCavalry &&
        sq.orderState !== 'ROUTED' &&
        sq.command !== 'WITHDRAW' &&
        (s.faction !== 'laterjin' || s.weaponState === 1) &&
        ((nearbyEnemy !== null && !s.inMelee && nearbyDist <= 14 && s.speedRatio >= CHARGE_SPEED_RATIO_THRESHOLD) ||
          (sq.command === 'CHARGE' && s.speedRatio >= 0.65 && !s.inMelee));
      if (chargingApproach && sq.command !== 'CHARGE') stateSpeedMul *= 1.25;

      const hardSpeedCap = s.isCavalry
        ? sq.command === 'CHARGE' && !slopeForbidsCharge
          ? 6.1
          : s.unitType === 'laterjin_cavalry' && sq.aiWeaponMode === 0
            ? 4.95
            : 4.4
        : sq.command === 'CHARGE' && !slopeForbidsCharge
          ? 2.55
          : 2.15;
      const maxSpeed = Math.min(hardSpeedCap, profile.moveSpeed * speedFactor * stateSpeedMul);
      let actualSpeed = 0;

      let stepX = s.knockVx * dt;
      let stepZ = s.knockVz * dt;
      if (vMag > 0.06) {
        const hitMoveScale = s.hitstunTimer > 0 ? 0.35 : 1.0;
        const scale = (Math.min(1, vMag) * maxSpeed * hitMoveScale) / vMag;
        stepX += vx * scale * dt;
        stepZ += vz * scale * dt;
      }
      if (s.hitRecoil < 0.05) {
        const capDist = hardSpeedCap * dt;
        const stepDist = hypot(stepX, stepZ);
        if (stepDist > capDist && stepDist > 1e-6) {
          const clampMul = capDist / stepDist;
          stepX *= clampMul;
          stepZ *= clampMul;
        }
      }
      if (Math.abs(stepX) > 1e-5 || Math.abs(stepZ) > 1e-5) {
        if (s.onWall) {
          s.x = prevX + stepX;
          s.z = prevZ + stepZ;
        } else {
          resolvePalisadeCollisionInto(
            s.x + stepX,
            s.z + stepZ,
            prevX,
            prevZ,
            s.isCavalry ? 0.45 : 0.22,
            s.isCavalry,
            this.collisionOutScratch,
          );
          s.x = this.collisionOutScratch.x;
          s.z = this.collisionOutScratch.z;

          if (
            sq.nearFortBounds &&
            !s.garrisonClimbing &&
            !s.dismounting &&
            this.isNearAnyFortBounds(s.x, s.z)
          ) {
            const allowGate = s.faction === 'ming' && !s.isCavalry;
            const wallRes = resolveWallCollision(
              this.scenario,
              s.x,
              s.z,
              s.isCavalry ? 0.45 : 0.22,
              this.breachedFortIds,
              allowGate,
            );
            if (wallRes.collided) {
              s.x = wallRes.x;
              s.z = wallRes.z;
              if (
                s.faction === 'laterjin' &&
                !s.isCavalry &&
                wallRes.hitGateFortId &&
                s.meleeCooldown <= 0 &&
                sq.orderState !== 'ROUTED'
              ) {
                const prof = UNIT_PROFILES[s.unitType];
                s.meleeCooldown = prof.meleeInterval;
                s.inMelee = true;
                const gateDmg = s.unitType === 'laterjin_heavy_melee' ? 32 : 12;
                this.damageFortGate(wallRes.hitGateFortId, gateDmg, s.x, s.z);
              }
            }
          }
        }
        actualSpeed = dt > 1e-5 ? hypot(s.x - prevX, s.z - prevZ) / dt : 0;
        s.vx = (s.x - prevX) / Math.max(dt, 1e-4);
        s.vz = (s.z - prevZ) / Math.max(dt, 1e-4);
      } else {
        s.vx = 0;
        s.vz = 0;
      }

      s.speedRatio =
        profile.moveSpeed > 0.01 ? clamp(actualSpeed / profile.moveSpeed, 0, 1.8) : 0;

      if (s.isCavalry) {
        if (slopeForbidsCharge) {
          s.chargeMomentumTimer = 0;
          s.chargeImpactReady = false;
          s.chargeRearmTimer = 0;
        } else {
          const minChargeRatio = sq.command === 'CHARGE' ? 0.72 : CHARGE_SPEED_RATIO_THRESHOLD;
          if (!s.inMelee && s.speedRatio >= minChargeRatio && sq.orderState !== 'ROUTED') {
            s.chargeMomentumTimer = 1.1;
            if (!s.chargeImpactReady) {
              s.chargeRearmTimer += dt;
              const neededSec = sq.command === 'CHARGE' ? 1.4 : 2.0;
              if (s.chargeRearmTimer >= neededSec) {
                s.chargeImpactReady = true;
                s.chargeRearmTimer = 0;
              }
            }

            if (chargingApproach && sq.chargeEventCooldown <= 0 && nearbyEnemy) {
              sq.chargeEventCooldown = CAV_CHARGE_EVENT_CD;
              this.frameEvents.push({
                type: 'cavalry_charge',
                x: sq.centerX,
                y: sq.centerY + 1.4,
                z: sq.centerZ,
                targetX: nearbyEnemy.x,
                targetY: nearbyEnemy.y + 1.0,
                targetZ: nearbyEnemy.z,
                faction: sq.faction,
                count: sq.aliveCount,
                squadId: sq.id,
              });
            }
          } else if (!s.inMelee && wasInMelee) {
            s.chargeRearmTimer = 0;
          }
        }
      }

      if (goalDist > 2.2 && !s.inMelee && actualSpeed < 0.26) {
        s.stuckTimer += dt;
      } else {
        s.stuckTimer = Math.max(0, s.stuckTimer - dt * 2.0);
      }

      if (s.onWall) {
        let targetElev = s.rampartYOffset > 0
          ? s.rampartYOffset
          : getFortificationWallElevation(this.scenario, s.x, s.z, sq.garrisonFortId ?? undefined);
        if (s.dismounting) {
          const dFort = s.dismountFortId
            ? this.fortDefMap.get(s.dismountFortId)
            : this.findFortAtPosition(s.x, s.z, 14);
          if (dFort) {
            const rampPt = this.pickNearestRampPoint(dFort, s.x, s.z);
            const distRamp = hypot(rampPt.x - s.x, rampPt.z - s.z);
            const fullH = s.rampartYOffset > 0 ? s.rampartYOffset : dFort.wallHeight;
            targetElev =
              distRamp > 4.2 ? fullH : fullH * clamp((distRamp - 1.6) / 2.6, 0, 1);
          } else {
            targetElev = 0;
          }
        } else if (isRampartGarrison && garrisonFort) {
          const fullH = targetElev;
          const rampPt = this.pickNearestRampPoint(garrisonFort, s.x, s.z);
          const rampToSlot = Math.max(
            2.0,
            hypot(s.rampartSlotX - rampPt.x, s.rampartSlotZ - rampPt.z),
          );
          const alongRamp =
            ((s.x - rampPt.x) * (s.rampartSlotX - rampPt.x) +
              (s.z - rampPt.z) * (s.rampartSlotZ - rampPt.z)) /
            rampToSlot;
          const distToSlot = hypot(s.rampartSlotX - s.x, s.rampartSlotZ - s.z);
          if (distToSlot > 4.5 && alongRamp < 3.0) {
            targetElev = fullH * clamp((alongRamp + 3.5) / 6.5, 0.42, 1.0);
          }
        }
        const stepElev = dt * 6.5;
        if (s.wallElevation < targetElev) {
          s.wallElevation = Math.min(targetElev, s.wallElevation + stepElev);
        } else if (s.wallElevation > targetElev) {
          s.wallElevation = Math.max(targetElev, s.wallElevation - stepElev);
        }
        s.y = sampleTerrainHeight(s.x, s.z) + s.wallElevation;
        s.slope = 0;
        s.inForest = false;
        s.inFord = false;
      } else {
        s.wallElevation = 0;
        if (actualSpeed > 0.01) {
          s.y = sampleTerrainHeight(s.x, s.z);
          s.slope = fastSampleSlope(s.x, s.z);
          if (!isGrandCrowd || ((i + this.simTick) & 1) === 0) {
            s.inForest = fastIsInForest(s.x, s.z);
            s.inFord = isInRiverFord(s.x, s.z);
          }
        }
      }

      let desiredFacing = sq.facing;
      const isJinCavSkirmishing =
        s.unitType === 'laterjin_cavalry' &&
        sq.aiWeaponMode === 0 &&
        !s.inMelee &&
        sq.orderState !== 'ROUTED';

      if (isJinCavSkirmishing) {
        if (actualSpeed > 0.24) {
          desiredFacing = safeAtan2(s.x - prevX, s.z - prevZ, sq.facing);
        }
      } else if (s.onWall && !s.dismounting && actualSpeed <= 0.24) {
        desiredFacing = s.rampartFacing;
      } else if (nearbyEnemy && sq.orderState !== 'ROUTED') {
        desiredFacing = safeAtan2(nearbyEnemy.x - s.x, nearbyEnemy.z - s.z, s.facing);
      } else if (actualSpeed > 0.24 && (!dressing || slotDistance > 1.2)) {
        desiredFacing = safeAtan2(s.x - prevX, s.z - prevZ, s.facing);
      }
      const turnRate = s.inMelee ? 5.2 : s.isCavalry ? 3.2 : 3.4;
      s.facing = lerpAngle(s.facing, desiredFacing, turnRate * dt);

      if (
        s.upperYawRad !== 0 &&
        (s.unitType !== 'laterjin_cavalry' || s.weaponState === 1 || sq.orderState === 'ROUTED')
      ) {
        s.upperYawRad = dampUpperYaw(s.upperYawRad, 0, dt);
      }

      if (sq.orderState === 'ROUTED') {
        s.anim = 'rout';
        s.attackVariant = 0;
      } else if (s.unitType === 'laterjin_cavalry' && s.weaponSwitchTimer > 0 && !s.inMelee) {
        s.anim = 'draw_saber';
        s.attackVariant = 3;
      } else if (
        s.chargeAnimTimer > 0 ||
        chargingApproach ||
        (sq.command === 'CHARGE' &&
          !s.inMelee &&
          (s.unitType !== 'laterjin_cavalry' || s.weaponState === 1) &&
          actualSpeed > profile.moveSpeed * 1.02)
      ) {
        s.anim = 'charge';
        s.attackVariant = 1;
      } else if (s.inMelee || s.meleeWindupTimer > 0) {
        s.anim = 'melee';
        s.attackVariant = s.unitType === 'laterjin_heavy_melee' ? 1 : 0;
      } else if (s.hitstunTimer > 0 && s.hitRecoil > 0.45) {
        s.anim = 'hit_stagger';
        s.attackVariant = 0;
      } else if (s.fireAnimTimer > 0) {
        s.anim = 'fire';
        s.attackVariant = 0;
      } else if (
        s.aimAnimTimer > 0 ||
        (s.unitType === 'laterjin_cavalry' &&
          s.weaponState === 0 &&
          sq.aiWeaponMode === 0 &&
          s.arrowsLeft > 0 &&
          actualSpeed > 0.35 &&
          (sq.aiMode === 'SKIRMISH_ORBIT' ||
            sq.aiMode === 'PARTHIAN_KITE' ||
            sq.aiMode === 'FLANK_HARASS'))
      ) {
        s.anim = 'aim';
        s.attackVariant = 0;
      } else if (actualSpeed > 0.22) {
        s.anim = 'march';
        s.attackVariant = 0;
      } else if (
        (s.unitType === 'ming_matchlock' &&
          (sq.fireMode === 'SALVO_FIRE'
            ? sq.volleyReady < 0.85
            : sq.rankCooldowns[s.slotRank % MATCHLOCK_TUNING.RANK_COUNT] > 0.85)) ||
        (s.unitType === 'ming_wagon_artillery' && sq.volleyReady < 0.85)
      ) {
        // 通条在膛装填态 / 炮车装填态：严禁与开火动作并存
        s.anim = 'reload';
        s.attackVariant = 3;
      } else if (
        (s.unitType === 'ming_spearman' || s.unitType === 'ming_shield_guard') &&
        (sq.command === 'HOLD_FORMATION' || sq.command === 'GARRISON')
      ) {
        s.anim = 'brace';
        s.attackVariant = 2;
      } else {
        s.anim = 'idle';
        s.attackVariant = 0;
      }
    }
  }

  private computeEngageRadius(sq: InternalSquad, unitType: UnitType): number {
    if (sq.orderState === 'ROUTED') return 0;
    if (sq.command === 'WITHDRAW') return 2.25;

    switch (unitType) {
      case 'ming_matchlock':
        return 2.6;
      case 'ming_wagon_artillery':
        return 2.0;
      case 'ming_archer':
        // C9: 对齐 AUTO_SABER_DIST_M (7m)，消除最小射程与拔刀阈值间不射不拔刀死区
        return Math.max(MING_ARCHER_TUNING.AUTO_SABER_DIST_M, 7.2);
      case 'ming_cavalry':
        return sq.command === 'CHARGE' || sq.attackTargetSquadId
          ? 12.0
          : sq.command === 'HOLD_FORMATION'
            ? 5.2
            : 8.5;
      case 'laterjin_cavalry':
        return sq.aiPreferMelee || sq.aiWeaponMode === 1 ? 10.5 : 3.8;
      case 'laterjin_heavy_melee':
        return 6.2;
      case 'laterjin_archer':
        return sq.aiPreferMelee ? 5.5 : 3.2;
      default:
        return sq.command === 'HOLD_FORMATION' ? 3.6 : 4.6;
    }
  }

  // ==================== 4Hz 营级射界与前排掩护判定 & 远程齐射 ====================

  private updateSquadDoctrineStates(): void {
    for (let i = 0; i < this.squads.length; i++) {
      const sq = this.squads[i];
      if (sq.evacuated || sq.aliveCount <= 0) {
        sq.losState = 'CLEAR';
        sq.screenState = 'SCREENED';
        sq.exposedAlert = false;
        continue;
      }
      if (
        sq.faction === 'ming' &&
        (sq.unitType === 'ming_matchlock' ||
          sq.unitType === 'ming_archer' ||
          sq.unitType === 'ming_wagon_artillery')
      ) {
        const prof = UNIT_PROFILES[sq.unitType];
        const rampartMul = this.getRampartRangeMul(sq);
        const effMaxRange =
          sq.unitType === 'ming_matchlock' && isOnJilinCliff(sq.centerX, sq.centerZ)
            ? prof.rangedRange * rampartMul * 1.2
            : prof.rangedRange * rampartMul;
        let target: InternalSquad | null = null;
        if (sq.attackTargetSquadId) {
          const locked = this.squadMap.get(sq.attackTargetSquadId);
          if (locked && !locked.evacuated && locked.aliveCount > 0) {
            target = locked;
          }
        }
        if (!target) {
          target = this.findBestRangedTarget(sq, prof.rangedMinRange, effMaxRange + 12.0);
        }
        sq.losState = evaluateSquadLosState(sq, target, this.squads);
        if (sq.onWallCount > 0) {
          sq.screenState = 'SCREENED';
          sq.exposedAlert = false;
        } else {
          const scr = evaluateSquadScreenState(
            sq,
            this.squads,
            this.simTick > 0 ? sq.screenState : undefined,
          );
          sq.screenState = scr.screenState;
          sq.exposedAlert = scr.exposedAlert;
        }
      } else {
        sq.losState = 'CLEAR';
        sq.screenState = 'SCREENED';
        sq.exposedAlert = false;
      }
    }
  }

  private updateRangedCombat(dt: number): void {
    for (const sq of this.squads) {
      if (sq.evacuated || sq.aliveCount <= 0 || sq.orderState === 'ROUTED') {
        sq.groundFireTarget = undefined;
        continue;
      }
      if (sq.groundFireTarget && !this.inGroundFireRange(sq, sq.groundFireTarget.x, sq.groundFireTarget.z)) {
        sq.groundFireTarget = undefined;
      }
      if (sq.unitType === 'ming_matchlock') {
        this.updateMatchlockSquad(sq, dt);
      } else if (sq.unitType === 'ming_archer') {
        this.updateMingArcherSquad(sq, dt);
      } else if (sq.unitType === 'ming_wagon_artillery') {
        this.updateMingWagonArtillerySquad(sq, dt);
      } else if (sq.unitType === 'laterjin_archer') {
        this.updateJinRangedSquad(sq, dt);
      } else if (sq.unitType === 'laterjin_cavalry') {
        this.updateJinCavalryArchery(sq, dt);
      }
    }
  }

  private updateMingWagonArtillerySquad(sq: InternalSquad, dt: number): void {
    const isCanister = sq.fireMode === 'SALVO_FIRE';
    const maxRange = isCanister
      ? WAGON_ARTILLERY_TUNING.CANISTER_RANGE_M
      : WAGON_ARTILLERY_TUNING.IRON_RANGE_M;
    const minRange = isCanister
      ? WAGON_ARTILLERY_TUNING.CANISTER_MIN_RANGE_M
      : WAGON_ARTILLERY_TUNING.IRON_MIN_RANGE_M;
    const reloadSec = isCanister
      ? WAGON_ARTILLERY_TUNING.CANISTER_RELOAD_SEC
      : WAGON_ARTILLERY_TUNING.IRON_RELOAD_SEC;

    const distToTarget = hypot(sq.targetX - sq.centerX, sq.targetZ - sq.centerZ);
    const isMoving =
      (sq.command === 'MOVE' ||
        sq.command === 'WITHDRAW' ||
        sq.command === 'ATTACK' ||
        sq.command === 'CHARGE') &&
      distToTarget > 3.0;

    if (sq.trainingPosture && sq.members.some(m => m.alive && m.wagonReforming)) return;
    const parked = this.scenario === 'training' && sq.command !== 'MOVE' && sq.command !== 'WITHDRAW';
    if ((parked || !isMoving) && sq.meleeRatio < 0.5) {
      sq.volleyCooldown = Math.max(0, sq.volleyCooldown - dt);
    }
    sq.volleyReady = clamp(1 - sq.volleyCooldown / reloadSec, 0, 1);

    if ((!parked && isMoving) || sq.meleeRatio >= 0.5) return;
    const ground = sq.groundFireTarget;
    if (!ground && !sq.fireAtWill && !sq.attackTargetSquadId) return;

    const target = ground ? null : this.chooseRangedTarget(sq, minRange, maxRange, false);
    if (!ground && !target) return;

    const tx = ground?.x ?? target!.centerX;
    const tz = ground?.z ?? target!.centerZ;
    const aimFacing = safeAtan2(tx - sq.centerX, tz - sq.centerZ, sq.facing);
    if (!parked) sq.facing = lerpAngle(sq.facing, aimFacing, 2.2 * dt);

    const aliveList = this.collectAliveFromSquad(sq);
    if (sq.volleyCooldown <= 0.6 && sq.volleyCooldown > 0) {
      for (let i = 0; i < aliveList.length; i++) {
        const s = aliveList[i];
        if (isArtilleryUnit(s.unitType) && !s.inMelee) s.aimAnimTimer = Math.max(s.aimAnimTimer, 0.35);
      }
    }

    if (sq.volleyCooldown <= 0) {
      let shooters = 0;
      let originX = 0, originY = 0, originZ = 0;
      for (let i = 0; i < aliveList.length; i++) {
        const s = aliveList[i];
        if (isArtilleryUnit(s.unitType) && !s.inMelee) {
          shooters++;
          originX += s.x;
          originY += s.y;
          originZ += s.z;
          s.fireAnimTimer = 0.68;
          if (!parked) s.facing = aimFacing;
        }
      }
      if (shooters === 0) return;
      sq.groundFireTarget = undefined;
      originX /= shooters;
      originY /= shooters;
      originZ /= shooters;

      sq.volleyCooldown = reloadSec + (this.nextRand() - 0.5) * 0.3;
      sq.volleyReady = 0;

      const scatter = isCanister ? 1.8 : 2.2;
      const ix = ground ? tx : tx + (this.nextRand() - 0.5) * scatter;
      const iz = ground ? tz : tz + (this.nextRand() - 0.5) * scatter;
      const dist = hypot(ix - originX, iz - originZ);
      const splashRadius = isCanister
        ? WAGON_ARTILLERY_TUNING.CANISTER_SPLASH_RADIUS_M
        : WAGON_ARTILLERY_TUNING.IRON_SPLASH_RADIUS_M;

      this.frameEvents.push({
        type: 'cannon_fire',
        x: originX + Math.sin(aimFacing) * 1.9,
        y: originY + 1.35,
        z: originZ + Math.cos(aimFacing) * 1.9,
        targetX: ix,
        targetY: sampleTerrainHeight(ix, iz),
        targetZ: iz,
        faction: 'ming',
        unitType: 'ming_wagon_artillery',
        count: shooters,
        squadId: sq.id,
        fireMode: sq.fireMode,
        facing: aimFacing,
        splashRadius,
      });

      this.pendingImpacts.push({
        remainingSec: isCanister
          ? clamp(dist / 52.0, 0.2, 0.75)
          : clamp(dist / 36.0, 0.32, 1.55),
        kind: 'cannon',
        attackerSquadId: sq.id,
        attackerFaction: 'ming',
        attackerX: sq.centerX,
        attackerY: sq.centerY,
        attackerZ: sq.centerZ,
        targetSquadId: target?.id ?? null,
        shooterCount: shooters,
        fireMode: sq.fireMode,
        targetX: ix,
        targetZ: iz,
        splashRadius,
        maxHits: isCanister
          ? WAGON_ARTILLERY_TUNING.CANISTER_MAX_HITS
          : WAGON_ARTILLERY_TUNING.IRON_MAX_HITS,
        moraleShock: isCanister
          ? WAGON_ARTILLERY_TUNING.CANISTER_MORALE_SHOCK
          : WAGON_ARTILLERY_TUNING.IRON_MORALE_SHOCK,
      });
    }
  }

  private getRampartRangeMul(sq: InternalSquad): number {
    if (sq.onWallCount <= 0 || !sq.garrisonFortId) return 1.0;
    const fort = this.fortDefMap.get(sq.garrisonFortId);
    return fort?.kind === 'watchtower' ? 1.38 : 1.28;
  }

  private getHighGroundReachMul(attackerSq: InternalSquad, targetSq: InternalSquad): number {
    const dy = attackerSq.centerY - targetSq.centerY;
    if (dy >= 3.5) {
      return 1 + clamp(0.12 + ((dy - 3.5) / 10.0) * 0.1, 0.12, 0.22);
    }
    if (isOnJilinCliff(attackerSq.centerX, attackerSq.centerZ)) {
      return 1.2;
    }
    return 1.0;
  }

  private isTargetThreateningFortGate(fortId: string, targetSq: InternalSquad): boolean {
    if (targetSq.attackingFortId === fortId) return true;
    const fort = this.fortDefMap.get(fortId);
    if (!fort) return false;
    const gc = this.getFortGateSegmentCenter(fort);
    return hypot(targetSq.centerX - gc.x, targetSq.centerZ - gc.z) <= 18.0;
  }

  /** The rear echelon can restock at the landing after it has been secured. */
  private atFieldSupply(sq: InternalSquad): boolean {
    const landing = this.capturePoints[0];
    return !!this.campaignRoutes && this.campaignAct >= 2 && landing?.owner === 'ming' &&
      !landing.contested && !sq.inFord && sq.timeSinceDamage >= 4 && sq.meleeRatio === 0 &&
      (sq.command === 'STOP' || sq.command === 'HOLD_FORMATION') &&
      hypot(sq.centerX - landing.x, sq.centerZ - landing.z) <= landing.radius;
  }

  private updateMingArcherSquad(sq: InternalSquad, dt: number): void {
    // 步弓曲射不受狂风黄沙减益（ADR-049 测试契约）
    sq.volleyCooldown = Math.max(0, sq.volleyCooldown - dt);
    const baseInterval = MING_ARCHER_TUNING.FIRE_INTERVAL_SEC;
    sq.volleyReady =
      sq.quiverRatio > 0 ? clamp(1 - sq.volleyCooldown / baseInterval, 0, 1) : 0;

    // 在友军营垒或大营内缓慢补箭，维持守垒长期齐射（上限对齐 QUIVER_SIZE）
    if (this.campaignRoutes ? this.atFieldSupply(sq) : (sq.onWallCount > 0 || sq.garrisonFortId || sq.inCamp)) {
      for (let i = 0; i < sq.members.length; i++) {
        const m = sq.members[i];
        if (m.alive && m.unitType === 'ming_archer' && m.arrowsLeft < MING_ARCHER_TUNING.QUIVER_SIZE && (this.simTick & 15) === (i & 15)) {
          m.arrowsLeft++;
        }
      }
    }

    const distToTarget = hypot(sq.targetX - sq.centerX, sq.targetZ - sq.centerZ);
    const isMoving =
      sq.onWallCount === 0 &&
      (sq.command === 'MOVE' ||
        sq.command === 'WITHDRAW' ||
        sq.command === 'ATTACK' ||
        sq.command === 'CHARGE') &&
      distToTarget > 3.0;

    if (isMoving || sq.meleeRatio >= 0.35 || sq.quiverRatio <= 0) return;
    const ground = sq.groundFireTarget;
    if (!ground && !sq.fireAtWill && !sq.attackTargetSquadId) return;

    const prof = UNIT_PROFILES.ming_archer;
    const rampartMul = this.getRampartRangeMul(sq);
    const target = ground ? null : this.chooseRangedTarget(sq, prof.rangedMinRange, prof.rangedRange * rampartMul, true);
    if (!ground && !target) return;
    const tx = ground?.x ?? target!.centerX;
    const tz = ground?.z ?? target!.centerZ;

    const gateFocus =
      target !== null &&
      sq.onWallCount > 0 &&
      sq.garrisonFortId !== null &&
      this.isTargetThreateningFortGate(sq.garrisonFortId, target);

    const aimFacing = safeAtan2(tx - sq.centerX, tz - sq.centerZ, sq.facing);
    sq.facing = lerpAngle(sq.facing, aimFacing, 3.0 * dt);

    const aliveList = this.collectAliveFromSquad(sq);
    if (sq.volleyCooldown <= 0.55 && sq.volleyCooldown > 0) {
      for (let i = 0; i < aliveList.length; i++) {
        const s = aliveList[i];
        if (!s.inMelee && s.weaponState === 0 && s.arrowsLeft > 0) {
          s.aimAnimTimer = Math.max(s.aimAnimTimer, 0.32);
        }
      }
    }

    if (sq.volleyCooldown <= 0) {
      let shooters = 0;
      let wallShooters = 0;
      let wallX = 0;
      let wallY = 0;
      let wallZ = 0;
      for (let i = 0; i < aliveList.length; i++) {
        const s = aliveList[i];
        if (!s.inMelee && s.weaponState === 0 && s.arrowsLeft > 0) {
          shooters++;
          s.arrowsLeft = Math.max(0, s.arrowsLeft - 1);
          s.fireAnimTimer = 0.46;
          s.facing = aimFacing;
          if (s.onWall) {
            wallShooters++;
            wallX += s.x;
            wallY += s.y;
            wallZ += s.z;
          }
        }
      }
      if (shooters === 0) return;

      const rateMul = gateFocus ? 1.15 : 1.0;
      sq.groundFireTarget = undefined;
      sq.volleyCooldown = (baseInterval + (this.nextRand() - 0.5) * 0.24) / rateMul;
      sq.volleyReady = 0;
      const dist = hypot(tx - sq.centerX, tz - sq.centerZ);
      const originX = wallShooters > 0 ? wallX / wallShooters : sq.centerX;
      const originY = (wallShooters > 0 ? wallY / wallShooters : sq.centerY) + 1.55;
      const originZ = wallShooters > 0 ? wallZ / wallShooters : sq.centerZ;
      const scrumAccMul =
        target && target.meleeRatio >= 0.2 ? MING_ARCHER_TUNING.MELEE_SCRUM_ACCURACY_MUL : 1.0;
      const lineMul =
        sq.formationShape === 'line' ? FORMATION_COMBAT_TUNING.LINE_RANGED_OUTPUT_MUL : 1.0;
      const arcHeight = clamp(
        dist * 0.28,
        VFX_ARCHER_TUNING.ARC_APEX_MIN_M,
        VFX_ARCHER_TUNING.ARC_APEX_MAX_M,
      );

      this.frameEvents.push({
        type: 'arrow_volley',
        x: originX,
        y: originY,
        z: originZ,
        targetX: tx,
        targetY: ground ? sampleTerrainHeight(tx, tz) : target!.centerY + 1.0,
        targetZ: tz,
        faction: 'ming',
        unitType: 'ming_archer',
        count: shooters,
        squadId: sq.id,
        fireMode: 'ARC_FIRE',
        arcHeight,
      });

      this.pendingImpacts.push({
        // 指定点取高抛箭池的中心弹道飞行时间，视觉散布的单箭略有先后。
        remainingSec: ground
          ? clamp(dist / 18.5, 0.72, 2.05)
          : clamp(dist / VFX_ARCHER_TUNING.ARC_ARROW_SPEED_MPS, 0.42, 1.45),
        kind: 'arrow',
        attackerSquadId: sq.id,
        attackerFaction: 'ming',
        attackerX: sq.centerX,
        attackerY: sq.centerY,
        attackerZ: sq.centerZ,
        targetSquadId: target?.id ?? null,
        targetX: ground?.x,
        targetZ: ground?.z,
        shooterCount: shooters,
        accuracyMul: (sq.inFord ? 0.8 : 1.0) * (gateFocus ? 1.15 : 1.0) * scrumAccMul * lineMul,
        isOverhead: true,
        focusFireGateFortId: gateFocus ? sq.garrisonFortId : null,
        fireMode: 'ARC_FIRE',
      });
    }
  }

  private updateJinCavalryArchery(sq: InternalSquad, dt: number): void {
    sq.cavalryVolleyBatchTimer += dt;
    const prof = UNIT_PROFILES.laterjin_cavalry;
    const target =
      sq.aiTargetSquadId
        ? (() => {
            const locked = this.squadMap.get(sq.aiTargetSquadId);
            if (locked && !locked.evacuated && locked.aliveCount > 0) {
              const d = hypot(locked.centerX - sq.centerX, locked.centerZ - sq.centerZ);
              if (d >= prof.rangedMinRange && d <= prof.rangedRange) return locked;
            }
            return this.findBestRangedTarget(sq, prof.rangedMinRange, prof.rangedRange);
          })()
        : this.findBestRangedTarget(sq, prof.rangedMinRange, prof.rangedRange);

    const aliveList = this.collectAliveFromSquad(sq);
    const canShootMode = sq.aiWeaponMode === 0 && !sq.aiPreferMelee;

    for (let i = 0; i < aliveList.length; i++) {
      const s = aliveList[i];
      if (s.shootCooldown > 0) s.shootCooldown = Math.max(0, s.shootCooldown - dt);

      if (!target || !canShootMode || s.weaponState === 1 || s.weaponSwitchTimer > 0 || s.inMelee || s.arrowsLeft <= 0) {
        s.upperYawRad = dampUpperYaw(s.upperYawRad, 0, dt);
        continue;
      }

      const tx = target.centerX - s.x;
      const tz = target.centerZ - s.z;
      const d = hypot(tx, tz);
      if (d < prof.rangedMinRange || d > prof.rangedRange + 3.0) {
        s.upperYawRad = dampUpperYaw(s.upperYawRad, 0, dt);
        continue;
      }

      const aimFacing = safeAtan2(tx, tz, s.facing);
      const relYaw = normalizeAngle(aimFacing - s.facing);
      // 限制骑手上身扭转物理舒适区 [-145°, +155°]
      const clampedRelYaw = clamp(relYaw, -2.53, 2.71);
      s.upperYawRad = dampUpperYaw(s.upperYawRad, clampedRelYaw, dt);

      if (s.shootCooldown <= 0.45 && s.shootCooldown > 0) {
        s.aimAnimTimer = Math.max(s.aimAnimTimer, 0.25);
      }

      if (s.shootCooldown <= 0) {
        // 右侧逆手盲区 (-150° ~ -20°) 命中衰减 -45%，左侧与左后驰射全精度
        const inLeftOrFrontArc = relYaw >= -0.35 && relYaw <= 2.65;
        const acc = inLeftOrFrontArc ? 1.0 : 0.55;
        s.arrowsLeft = Math.max(0, s.arrowsLeft - 1);
        s.fireAnimTimer = 0.45;
        s.shootCooldown = 2.8 + this.nextRand() * 0.55;

        sq.cavalryPendingVolleyShots += 1;
        sq.cavalryPendingAccuracySum += acc;
        sq.cavalryPendingVolleyTargetId = target.id;
      }
    }

    if (
      sq.cavalryVolleyBatchTimer >= 0.35 &&
      sq.cavalryPendingVolleyShots > 0 &&
      sq.cavalryPendingVolleyTargetId
    ) {
      const batchTarget = this.squadMap.get(sq.cavalryPendingVolleyTargetId);
      const shots = sq.cavalryPendingVolleyShots;
      const avgAcc = clamp(sq.cavalryPendingAccuracySum / shots, 0.45, 1.0);
      sq.cavalryVolleyBatchTimer = 0;
      sq.cavalryPendingVolleyShots = 0;
      sq.cavalryPendingAccuracySum = 0;
      sq.cavalryPendingVolleyTargetId = null;

      if (batchTarget && !batchTarget.evacuated && batchTarget.aliveCount > 0) {
        const dist = hypot(batchTarget.centerX - sq.centerX, batchTarget.centerZ - sq.centerZ);
        this.ai.notifyVolleyFired(sq.id);
        this.frameEvents.push({
          type: 'arrow_volley',
          x: sq.centerX,
          y: sq.centerY + 2.0,
          z: sq.centerZ,
          targetX: batchTarget.centerX,
          targetY: batchTarget.centerY + 1.0,
          targetZ: batchTarget.centerZ,
          faction: 'laterjin',
          count: shots,
          squadId: sq.id,
        });
        this.pendingImpacts.push({
          remainingSec: clamp(dist / 26, 0.35, 1.45),
          kind: 'arrow',
          attackerSquadId: sq.id,
          attackerFaction: 'laterjin',
          attackerX: sq.centerX,
          attackerY: sq.centerY,
          attackerZ: sq.centerZ,
          targetSquadId: batchTarget.id,
          shooterCount: shots,
          accuracyMul: avgAcc,
        });
      }
    }
  }

  private updateMatchlockSquad(sq: InternalSquad, dt: number): void {
    if (sq.fieldLoads !== undefined) {
      const capacity = sq.initialCount * CAMPAIGN_LOADS_PER_MEMBER;
      if (sq.fieldLoads < capacity && this.atFieldSupply(sq)) {
        sq.fieldLoads = Math.min(capacity, sq.fieldLoads + sq.aliveCount * 0.4 * dt);
      }
      if (sq.fieldLoads < 1) return;
    }
    const distToTarget = hypot(sq.targetX - sq.centerX, sq.targetZ - sq.centerZ);
    const isMoving =
      sq.onWallCount === 0 &&
      (sq.command === 'MOVE' ||
        sq.command === 'WITHDRAW' ||
        sq.command === 'ATTACK' ||
        sq.command === 'CHARGE') &&
      distToTarget > 3.0;

    // 处于前排掩护（SCREENED）时装填不易被打断；孤立（EXPOSED）接敌则大幅打断装填【游戏改编】
    const meleeInterruptThreshold = sq.screenState === 'SCREENED' ? 0.42 : 0.25;
    if (sq.meleeRatio >= meleeInterruptThreshold) {
      const decayRate =
        sq.screenState === 'SCREENED'
          ? 0.08 * SCREEN_TUNING.SCREENED_RELOAD_INTERRUPT_MUL
          : 0.14;
      sq.volleyReady = Math.max(0, sq.volleyReady - dt * decayRate);
      return;
    }

    const effWind =
      this.windSandIntensity * (sq.garrisonFortId !== null || sq.inCamp ? 0.5 : 1.0);
    const windReloadPenalty = 1 - effWind * 0.22;
    // C1: 以 screenState 为唯一前排掩护权威，避免与旧 shieldScreenedCached 矛盾
    const screenSteadyMul =
      sq.screenState === 'SCREENED'
        ? 1.08
        : sq.flankPressureThisStep > 0 || sq.meleeRatio > 0.08
          ? 0.72
          : 1.0;
    const shapeReloadMul =
      sq.formationShape === 'dense'
        ? FORMATION_COMBAT_TUNING.DENSE_MATCHLOCK_RELOAD_MUL
        : sq.formationShape === 'special'
          ? FORMATION_COMBAT_TUNING.SPECIAL_MATCHLOCK_RELOAD_MUL
          : 1.0;
    const fordReloadMul = sq.inFord ? 0.4 : 1.0;
    const moveReloadMul = isMoving ? 0.2 : 1.0;
    const totalReloadMul =
      moveReloadMul * windReloadPenalty * screenSteadyMul * shapeReloadMul * fordReloadMul;

    const cycleSec =
      sq.fireMode === 'SALVO_FIRE'
        ? MATCHLOCK_TUNING.SALVO_RELOAD_SEC
        : MATCHLOCK_TUNING.RANK_FIRE_INTERVAL_SEC;
    const reloadRate = totalReloadMul / cycleSec;
    sq.volleyReady = clamp(sq.volleyReady + reloadRate * dt, 0, 1);

    for (let r = 0; r < MATCHLOCK_TUNING.RANK_COUNT; r++) {
      if (sq.rankCooldowns[r] > 0) {
        sq.rankCooldowns[r] = Math.max(0, sq.rankCooldowns[r] - dt * totalReloadMul);
      }
    }

    if (isMoving) return;
    if (!sq.fireAtWill && !sq.attackTargetSquadId) return;

    const prof = UNIT_PROFILES.ming_matchlock;
    const rampartMul = this.getRampartRangeMul(sq);
    const windRangeMul = 1 - effWind * 0.22;
    const target = this.chooseRangedTarget(sq, prof.rangedMinRange, prof.rangedRange * rampartMul * windRangeMul, true);
    if (!target) return;

    const gateFocus =
      sq.onWallCount > 0 &&
      sq.garrisonFortId !== null &&
      this.isTargetThreateningFortGate(sq.garrisonFortId, target);
    if (gateFocus) {
      sq.volleyReady = clamp(sq.volleyReady + reloadRate * 0.15 * dt, 0, 1);
      for (let r = 0; r < MATCHLOCK_TUNING.RANK_COUNT; r++) {
        if (sq.rankCooldowns[r] > 0) {
          sq.rankCooldowns[r] = Math.max(0, sq.rankCooldowns[r] - dt * totalReloadMul * 0.15);
        }
      }
    }

    const aimFacing = safeAtan2(target.centerX - sq.centerX, target.centerZ - sq.centerZ, sq.facing);
    sq.facing = lerpAngle(sq.facing, aimFacing, 2.8 * dt);

    // C2: 存活士兵 slotRank 保持粘滞，仅在阵型/到位或朝向大幅偏转且非临射状态时重排，严禁每 0.5s 或 volleyReady>=0.8 全排重洗
    const facingDelta = Math.abs(normalizeAngle(sq.facing - sq.ranksAssignedFacing));
    if (
      (sq.ranksDirty || facingDelta > MATCHLOCK_TUNING.RANK_REASSIGN_FACING_RAD) &&
      sq.volleyReady < 0.75
    ) {
      assignMatchlockRankBands(
        sq.members,
        sq.facing,
        MATCHLOCK_TUNING.RANK_COUNT,
        this.rankOrderScratch,
        this.rankProjScratch,
      );
      sq.ranksAssignedFacing = sq.facing;
      sq.ranksDirty = false;
    }

    const aliveList = this.collectAliveFromSquad(sq);
    const aliveLen = aliveList.length;
    const isSalvo = sq.fireMode === 'SALVO_FIRE';
    const activeRank = sq.volleyRankIndex % MATCHLOCK_TUNING.RANK_COUNT;
    // C2: 残营 <6 人仍保留分班节奏（不再取消分班改 3.6s 全员齐射导致人均火力暴涨 ~3 倍）
    const useRankSplit = !isSalvo;

    const rankReady = isSalvo
      ? sq.rankCooldowns[0] <= 0 && sq.rankCooldowns[1] <= 0 && sq.rankCooldowns[2] <= 0
      : sq.rankCooldowns[activeRank] <= 0;

    if (sq.volleyReady >= 0.8 && sq.volleyReady < 1.0) {
      for (let i = 0; i < aliveLen; i++) {
        const s = aliveList[i];
        if (
          !s.inMelee &&
          (!useRankSplit || (s.slotRank === activeRank && sq.rankCooldowns[activeRank] <= 0.85))
        ) {
          s.aimAnimTimer = Math.max(s.aimAnimTimer, 0.35);
        }
      }
    }

    // C2: 开火前强制检查 rankCooldowns[slotRank] <= 0 且 volleyReady >= 1.0
    if (sq.volleyReady >= 1.0 && rankReady) {
      // 实时复核当前射界状态，避免 4Hz 窗口滞后影响开火瞬间
      sq.losState = evaluateSquadLosState(sq, target, this.squads);
      const losMul = getMatchlockLosOutputMultiplier(sq.losState);
      const lineMul =
        sq.formationShape === 'line' ? FORMATION_COMBAT_TUNING.LINE_RANGED_OUTPUT_MUL : 1.0;

      // 统计本班可射人数（C2: 严禁当前班全员近战/无人时跨班回退打其他班）
      let eligibleCount = 0;
      for (let i = 0; i < aliveLen; i++) {
        const s = aliveList[i];
        if (s.unitType === 'ming_matchlock' && !s.inMelee && (!useRankSplit || s.slotRank === activeRank)) {
          eligibleCount++;
        }
      }
      if (eligibleCount === 0) {
        if (useRankSplit) {
          // 当前班无人或全员近战：仅轮转至下一班等待其自身冷却就绪，绝不跨班提前借射
          sq.volleyRankIndex = (activeRank + 1) % MATCHLOCK_TUNING.RANK_COUNT;
        }
        return;
      }

      const maxShooters =
        sq.losState === 'OBSTRUCTED'
          ? Math.max(1, Math.floor(eligibleCount * MATCHLOCK_TUNING.OBSTRUCTED_FLANK_SHOOTER_CAP))
          : sq.losState === 'PARTIAL'
            ? Math.max(1, Math.round(eligibleCount * 0.82))
            : eligibleCount;

      let shooters = 0;
      let wallShooters = 0;
      let wallX = 0;
      let wallY = 0;
      let wallZ = 0;
      const shotLimit = sq.fieldLoads === undefined ? maxShooters : Math.min(maxShooters, Math.floor(sq.fieldLoads));
      for (let i = 0; i < aliveLen && shooters < shotLimit; i++) {
        const s = aliveList[i];
        if (s.unitType === 'ming_matchlock' && !s.inMelee && (!useRankSplit || s.slotRank === activeRank)) {
          shooters++;
          s.fireAnimTimer = MATCHLOCK_TUNING.FIRE_ANIM_DURATION_SEC;
          s.facing = aimFacing;
          if (s.onWall) {
            wallShooters++;
            wallX += s.x;
            wallY += s.y;
            wallZ += s.z;
          }
        }
      }
      if (shooters === 0) return;
      if (sq.fieldLoads !== undefined) sq.fieldLoads -= shooters;

      sq.volleyReady = 0;
      if (isSalvo) {
        sq.rankCooldowns[0] = MATCHLOCK_TUNING.SALVO_RELOAD_SEC;
        sq.rankCooldowns[1] = MATCHLOCK_TUNING.SALVO_RELOAD_SEC;
        sq.rankCooldowns[2] = MATCHLOCK_TUNING.SALVO_RELOAD_SEC;
      } else {
        sq.rankCooldowns[activeRank] = MATCHLOCK_TUNING.RANK_RELOAD_SEC;
        sq.volleyRankIndex = (activeRank + 1) % MATCHLOCK_TUNING.RANK_COUNT;
      }

      // 分层轮放时将烟雾中心按排次略微错峰偏移，登墙时保留城墙高程
      const rankDepthOffset = isSalvo || wallShooters > 0 ? 0 : (1 - activeRank) * 1.4;
      const baseX = wallShooters > 0 ? wallX / wallShooters : sq.centerX;
      const baseY = wallShooters > 0 ? wallY / wallShooters : sq.centerY;
      const baseZ = wallShooters > 0 ? wallZ / wallShooters : sq.centerZ;
      const emitX = baseX + Math.sin(sq.facing) * rankDepthOffset;
      const emitZ = baseZ + Math.cos(sq.facing) * rankDepthOffset;

      this.frameEvents.push({
        type: 'matchlock_volley',
        x: emitX,
        y: baseY + 1.3,
        z: emitZ,
        targetX: target.centerX,
        targetY: target.centerY + 1.0,
        targetZ: target.centerZ,
        faction: 'ming',
        count: shooters,
        squadId: sq.id,
        unitType: 'ming_matchlock',
        fireMode: sq.fireMode,
        rankIndex: isSalvo ? undefined : activeRank,
      });

      this.pendingImpacts.push({
        remainingSec: 0.16,
        kind: 'matchlock',
        attackerSquadId: sq.id,
        attackerFaction: 'ming',
        attackerX: sq.centerX,
        attackerY: sq.centerY,
        attackerZ: sq.centerZ,
        targetSquadId: target.id,
        shooterCount: shooters,
        accuracyMul: (sq.inFord ? 0.65 : 1.0) * (gateFocus ? 1.15 : 1.0) * lineMul,
        isOverhead: sq.onWallCount > 0,
        focusFireGateFortId: gateFocus ? sq.garrisonFortId : null,
        fireMode: sq.fireMode,
        losOutputMul: losMul,
      });
    }
  }

  private updateJinRangedSquad(sq: InternalSquad, dt: number): void {
    sq.volleyCooldown = Math.max(0, sq.volleyCooldown - dt);
    if (sq.meleeRatio >= 0.25) return;

    const prof = UNIT_PROFILES[sq.unitType];
    const target = this.findBestRangedTarget(sq, prof.rangedMinRange, prof.rangedRange);
    if (!target) return;

    const dist = hypot(target.centerX - sq.centerX, target.centerZ - sq.centerZ);
    if (sq.aiPreferMelee && dist < (sq.isCavalry ? 15.5 : 12.5)) return;

    const aimFacing = safeAtan2(target.centerX - sq.centerX, target.centerZ - sq.centerZ, sq.facing);
    const aliveList = this.collectAliveFromSquad(sq);

    if (sq.volleyCooldown <= 0.72 && sq.volleyCooldown > 0) {
      for (const s of aliveList) {
        if (!s.inMelee && s.arrowsLeft > 0) s.aimAnimTimer = Math.max(s.aimAnimTimer, 0.3);
      }
    }

    if (sq.volleyCooldown <= 0) {
      let shooters = 0;
      for (const s of aliveList) {
        if (!s.inMelee && s.arrowsLeft > 0) {
          shooters++;
          s.arrowsLeft = Math.max(0, s.arrowsLeft - 1);
          s.fireAnimTimer = 0.48;
          if (!sq.isCavalry) s.facing = aimFacing;
        }
      }
      if (shooters === 0) return;

      const baseCd = JIN_ARCHER_COOLDOWN_SEC;
      sq.volleyCooldown = baseCd + (this.nextRand() - 0.5) * 0.65;
      this.ai.notifyVolleyFired(sq.id);

      this.frameEvents.push({
        type: 'arrow_volley',
        x: sq.centerX,
        y: sq.centerY + (sq.isCavalry ? 2.0 : 1.5),
        z: sq.centerZ,
        targetX: target.centerX,
        targetY: target.centerY + 1.0,
        targetZ: target.centerZ,
        faction: 'laterjin',
        count: shooters,
        squadId: sq.id,
      });

      this.pendingImpacts.push({
        remainingSec: clamp(dist / 26, 0.45, 1.55),
        kind: 'arrow',
        attackerSquadId: sq.id,
        attackerFaction: 'laterjin',
        attackerX: sq.centerX,
        attackerY: sq.centerY,
        attackerZ: sq.centerZ,
        targetSquadId: target.id,
        shooterCount: shooters,
      });
    }
  }

  private updatePendingImpacts(dt: number): void {
    for (let i = this.pendingImpacts.length - 1; i >= 0; i--) {
      const imp = this.pendingImpacts[i];
      imp.remainingSec -= dt;
      if (imp.remainingSec > 0) continue;
      this.pendingImpacts.splice(i, 1);
      this.resolveVolleyImpact(imp);
    }
  }

  private resolveGroundArrows(imp: PendingVolleyImpact): void {
    const radiusSq = MING_ARCHER_TUNING.GROUND_VOLLEY_RADIUS_M ** 2;
    let remaining = imp.shooterCount;
    for (const sq of this.squads) {
      if (sq.evacuated || sq.faction === imp.attackerFaction) continue;
      for (const s of sq.members) {
        if (!s.alive || (s.x - imp.targetX!) ** 2 + (s.z - imp.targetZ!) ** 2 > radiusSq) continue;
        const armor = UNIT_PROFILES[s.unitType].armor;
        const reduction = 36 / (36 + armor * (1 - MING_ARCHER_TUNING.ARMOR_PEN));
        const heavyCover = armor >= 30 ? 0.36 : armor >= 24 ? 0.62 : 1;
        this.applySoldierDamage(s, sq, MING_ARCHER_TUNING.RANGED_DAMAGE * reduction * heavyCover);
        sq.timeSinceDamage = 0;
        if (--remaining === 0) return;
      }
    }
  }

  private resolveCannonImpact(imp: PendingVolleyImpact): void {
    const ix = imp.targetX!;
    const iz = imp.targetZ!;
    const iy = sampleTerrainHeight(ix, iz);
    const isCanister = imp.fireMode === 'SALVO_FIRE';
    const splashRadius =
      imp.splashRadius ??
      (isCanister
        ? WAGON_ARTILLERY_TUNING.CANISTER_SPLASH_RADIUS_M
        : WAGON_ARTILLERY_TUNING.IRON_SPLASH_RADIUS_M);
    const baseDmg = isCanister
      ? WAGON_ARTILLERY_TUNING.CANISTER_DAMAGE
      : WAGON_ARTILLERY_TUNING.IRON_DAMAGE;
    const armorPen = isCanister
      ? WAGON_ARTILLERY_TUNING.CANISTER_ARMOR_PEN
      : WAGON_ARTILLERY_TUNING.IRON_ARMOR_PEN;
    const maxTotalHits = Math.max(
      1,
      imp.shooterCount *
        (imp.maxHits ??
          (isCanister ? WAGON_ARTILLERY_TUNING.CANISTER_MAX_HITS : WAGON_ARTILLERY_TUNING.IRON_MAX_HITS)),
    );
    const baseShock =
      imp.moraleShock ??
      (isCanister
        ? WAGON_ARTILLERY_TUNING.CANISTER_MORALE_SHOCK
        : WAGON_ARTILLERY_TUNING.IRON_MORALE_SHOCK);

    const impact: CannonImpactFeedback = {
      type: 'cannon_impact',
      x: ix,
      y: iy + 0.4,
      z: iz,
      faction: imp.attackerFaction,
      unitType: 'ming_wagon_artillery',
      count: imp.shooterCount,
      squadId: imp.attackerSquadId,
      fireMode: imp.fireMode,
      splashRadius,
      groundFire: imp.targetSquadId === null,
      hitCount: 0, damageDealt: 0, moraleLoss: 0,
    };
    const hitSquadSet = new Set<InternalSquad>();
    for (let sIdx = 0; sIdx < this.squads.length && impact.hitCount < maxTotalHits; sIdx++) {
      const sq = this.squads[sIdx];
      if (sq.faction === imp.attackerFaction || sq.evacuated || sq.aliveCount <= 0) continue;

      const defProf = UNIT_PROFILES[sq.unitType];
      const aEff = Math.max(0, defProf.armor * (1 - armorPen));
      const rArmor = aEff / (aEff + 36);
      const denseClusterMul =
        sq.formationShape === 'dense' || sq.formationShape === 'special' ? 1.18 : 1.0;

      for (let m = 0; m < sq.members.length && impact.hitCount < maxTotalHits; m++) {
        const v = sq.members[m];
        if (!v.alive) continue;
        const dx = v.x - ix;
        const dz = v.z - iz;
        const d = Math.hypot(dx, dz);
        if (d > splashRadius) continue;

        impact.hitCount++;
        hitSquadSet.add(sq);
        const falloff = 1.0 - 0.45 * (d / Math.max(0.5, splashRadius));
        const dmg =
          baseDmg * falloff * denseClusterMul * (1 - rArmor) * (0.85 + this.nextRand() * 0.3);
        const hpBefore = v.hp;
        const moraleBefore = sq.morale;
        this.applySoldierDamage(v, sq, dmg);
        impact.damageDealt += hpBefore - v.hp;
        impact.moraleLoss += moraleBefore - sq.morale;
        if (v.alive) {
          v.hitRecoil = 1.0;
          v.hitstunTimer = Math.max(v.hitstunTimer, 0.28);
          const invD = d > 1e-3 ? 1 / d : 0;
          const push = isCanister ? 2.1 : 2.8;
          v.knockVx += (invD > 0 ? dx * invD : Math.sin(sq.facing + Math.PI)) * push;
          v.knockVz += (invD > 0 ? dz * invD : Math.cos(sq.facing + Math.PI)) * push;
          v.knockHeavy = true;
        }
      }
    }

    for (const hitSq of hitSquadSet) {
      const heavyMul = hitSq.unitType === 'laterjin_heavy_melee' ? 1.35 : 1.0;
      const volleyScale = 0.65 + 0.35 * clamp(imp.shooterCount / 4, 0.5, 1.5);
      const moraleBefore = hitSq.morale;
      this.applyMoraleDelta(hitSq, -baseShock * heavyMul * volleyScale);
      impact.moraleLoss += moraleBefore - hitSq.morale;
      hitSq.timeSinceDamage = 0;
    }

    // 炮火轰击临近未破木寨门（2.8× 破门伤）
    for (let f = 0; f < this.fortDefs.length; f++) {
      const fDef = this.fortDefs[f];
      const fSt = this.fortStates[f];
      if (fDef.faction === imp.attackerFaction || fSt.gateBreached) continue;
      const gc = this.getFortGateSegmentCenter(fDef);
      if (hypot(gc.x - ix, gc.z - iz) <= splashRadius + 5.0) {
        this.damageFortGate(
          fDef.id,
          baseDmg * WAGON_ARTILLERY_TUNING.GATE_DAMAGE_MUL * Math.max(1, imp.shooterCount * 0.45),
          ix,
          iz,
        );
      }
    }
    this.frameEvents.push(impact);
  }

  private resolveVolleyImpact(imp: PendingVolleyImpact): void {
    if (imp.kind === 'cannon') return this.resolveCannonImpact(imp);
    if (imp.targetSquadId === null) {
      if (imp.kind === 'arrow') this.resolveGroundArrows(imp);
      return;
    }
    const targetSq = this.squadMap.get(imp.targetSquadId);
    if (!targetSq || targetSq.evacuated || targetSq.aliveCount <= 0) return;

    const aliveList = this.collectAliveFromSquad(targetSq);
    const targetCount = aliveList.length;
    if (targetCount === 0) return;

    const toAtkX = imp.attackerX - targetSq.centerX;
    const toAtkZ = imp.attackerZ - targetSq.centerZ;
    const toAtkLen = hypot(toAtkX, toAtkZ);
    const invLen = toAtkLen > 1e-4 ? 1 / toAtkLen : 0;
    const fwdX = Math.sin(targetSq.facing);
    const fwdZ = Math.cos(targetSq.facing);
    const facingDot = fwdX * (toAtkX * invLen) + fwdZ * (toAtkZ * invLen);
    const infCircle = targetSq.formationShape === 'special' && !targetSq.isCavalry;
    const isFlankOrRear = !infCircle && facingDot < 0.3;

    const atkSq = this.squadMap.get(imp.attackerSquadId);
    const elevationBonus = clamp((imp.attackerY - targetSq.centerY) * 0.035, -0.1, 0.2);
    const forestRangedDmgMul =
      !targetSq.isCavalry && targetSq.inForest ? 0.7 : 1.0;
    const fordVulnerableMul =
      targetSq.inFord && (!atkSq || !atkSq.inFord) ? 1.25 : 1.0;
    const rampartDmgMul = atkSq && atkSq.onWallCount > 0 ? 1.2 : 1.0;
    const cliffCover = isOnJilinCliff(targetSq.centerX, targetSq.centerZ) ? 0.82 : 1.0;
    const atkDist = clamp(hypot(targetSq.centerX - imp.attackerX, targetSq.centerZ - imp.attackerZ), 4, 64);
    const shapeArrowCover =
      targetSq.formationShape === 'loose'
        ? FORMATION_COMBAT_TUNING.LOOSE_ARROW_TAKEN_MUL
        : targetSq.formationShape === 'dense'
          ? FORMATION_COMBAT_TUNING.DENSE_UNSHIELDED_ARROW_TAKEN_MUL
          : targetSq.formationShape === 'special'
            ? FORMATION_COMBAT_TUNING.SPECIAL_UNSHIELDED_ARROW_TAKEN_MUL
            : 1.0;

    if (imp.kind === 'matchlock') {
      const gunProf = UNIT_PROFILES.ming_matchlock;
      const defProf = UNIT_PROFILES[targetSq.unitType];
      const isSalvo = imp.fireMode === 'SALVO_FIRE';
      const effWind =
        this.windSandIntensity * (atkSq && (atkSq.garrisonFortId !== null || atkSq.inCamp) ? 0.5 : 1.0);
      const windHitPenalty = 1 - effWind * 0.22;
      const tDist = clamp((atkDist - gunProf.rangedMinRange) / (gunProf.rangedRange - gunProf.rangedMinRange), 0, 1);
      const kDist = 1.18 + (0.68 - 1.18) * tDist;
      const basePen = gunProf.armorPen + (isSalvo ? MATCHLOCK_TUNING.SALVO_ARMOR_PEN_BONUS : 0);
      const penEff = clamp(basePen * (1.25 + (0.55 - 1.25) * clamp(atkDist / 44, 0, 1)), 0.15, 0.9);
      const aEff = Math.max(0, defProf.armor * (1 - penEff));
      const rArmor = aEff / (aEff + 36);
      const losHitMul = imp.losOutputMul !== undefined ? clamp(0.45 + imp.losOutputMul * 0.55, 0.55, 1.0) : 1.0;
      const baseHitChance = clamp(
        (0.46 + elevationBonus) *
          cliffCover *
          shapeArrowCover *
          windHitPenalty *
          losHitMul *
          (imp.accuracyMul ?? 1.0),
        0.1,
        0.74,
      );
      let hits = 0;

      for (let shot = 0; shot < imp.shooterCount; shot++) {
        if (this.nextRand() > baseHitChance) continue;
        const victim = this.pickFrontRankVictim(aliveList, imp.attackerX, imp.attackerZ);
        if (!victim || !victim.alive) continue;
        hits++;
        const fortCoverMul = victim.onWall && !isFlankOrRear ? 0.45 : 1.0;
        const dmg =
          gunProf.rangedDamage *
          (isSalvo ? MATCHLOCK_TUNING.SALVO_DAMAGE_MUL : 1.0) *
          kDist *
          rampartDmgMul *
          fordVulnerableMul *
          forestRangedDmgMul *
          fortCoverMul *
          (1 - rArmor) *
          (0.86 + this.nextRand() * 0.28);
        this.applySoldierDamage(victim, targetSq, dmg);
        if (victim.alive) {
          victim.hitRecoil = Math.max(victim.hitRecoil, 0.78);
          victim.hitstunTimer = Math.max(victim.hitstunTimer, 0.14);
          const pdx = victim.x - imp.attackerX;
          const pdz = victim.z - imp.attackerZ;
          const pdLen = hypot(pdx, pdz) || 1;
          victim.knockVx += (pdx / pdLen) * 1.1;
          victim.knockVz += (pdz / pdLen) * 1.1;
        }
      }

      if (hits > 0) {
        const hitRatio = hits / Math.max(12, targetSq.initialCount);
        const modeShockMul = isSalvo
          ? MATCHLOCK_TUNING.SALVO_MORALE_SHOCK_MUL
          : MATCHLOCK_TUNING.RANK_MORALE_SHOCK_MUL;
        let shock = hitRatio * 28.0 * modeShockMul;
        if (hits >= 3 && targetSq.gunShockCooldown <= 0) {
          shock += isSalvo ? 6.8 : 4.5;
          targetSq.gunShockCooldown = 5.5;
        }
        if (targetSq.unitType === 'laterjin_cavalry' && atkDist <= 35.0 && hits >= 2) {
          shock += 6.5;
        }
        // 火绳鸟铳高破甲铅弹专克巴牙喇重甲，提供显著士气震慑【游戏平衡初值】
        if (targetSq.unitType === 'laterjin_heavy_melee') {
          shock *= MATCHLOCK_TUNING.HEAVY_ARMOR_SHOCK_MUL;
        }
        if (isFlankOrRear) shock *= 1.3;
        if (targetSq.command === 'HOLD_FORMATION') shock *= 0.78;
        this.applyMoraleDelta(targetSq, -shock);
        targetSq.timeSinceDamage = 0;
      }
    } else {
      const defProf = UNIT_PROFILES[targetSq.unitType];
      const atkUnit = atkSq ? atkSq.unitType : 'laterjin_archer';
      const atkProf = UNIT_PROFILES[atkUnit];
      const aEff = Math.max(0, defProf.armor * (1 - atkProf.armorPen));
      const rArmor = aEff / (aEff + 36);
      // 1619 审校 §3.1 B：巴牙喇双层铁叶重甲(>=30)显著抗普通弓矢（高抛曲射平动能更低），凸显火绳鸟铳破甲定位【游戏平衡初值】
      const heavyArrowMit =
        defProf.armor >= 30 ? (imp.isOverhead ? 0.36 : 0.55) : defProf.armor >= 24 ? 0.62 : 1.0;

      // 圆牌刀盾叠牌抗箭：密阵/圆阵/守阵正面受箭享叠牌减伤加成，并提升格挡概率【游戏平衡初值】
      const shieldOverlapBrace =
        targetSq.unitType === 'ming_shield_guard' &&
        (targetSq.formationShape === 'dense' ||
          targetSq.formationShape === 'special' ||
          targetSq.command === 'HOLD_FORMATION') &&
        (!isFlankOrRear || infCircle);
      const effArrowShapeCover = shieldOverlapBrace
        ? targetSq.formationShape === 'dense'
          ? FORMATION_COMBAT_TUNING.DENSE_SHIELD_ARROW_TAKEN_MUL
          : FORMATION_COMBAT_TUNING.SPECIAL_SHIELD_ARROW_TAKEN_MUL
        : shapeArrowCover;
      const effShieldBlockProb = shieldOverlapBrace
        ? Math.min(0.85, defProf.shieldBlockProb * 1.15)
        : defProf.shieldBlockProb;

      const holdCover = targetSq.command === 'HOLD_FORMATION' ? 0.78 : 1.0;
      const wagonCoverMul =
        this.hasDynamicWagonCover(targetSq)
          ? 0.75
          : 1.0;
      const nightTorchBonus =
        imp.attackerFaction === 'laterjin' ? 1 + this.nightTorchIntensity * 0.28 : 1.0;
      const shieldScreenMul =
        imp.attackerFaction === 'laterjin' &&
        targetSq.faction === 'ming' &&
        targetSq.unitType !== 'ming_shield_guard' &&
        targetSq.onWallCount === 0
          ? this.computeMingShieldScreenMul(
              imp.attackerX,
              imp.attackerZ,
              targetSq.centerX,
              targetSq.centerZ,
            )
          : 1.0;

      const baseHitChance = clamp(
        (0.36 + elevationBonus) *
          cliffCover *
          effArrowShapeCover *
          holdCover *
          wagonCoverMul *
          shieldScreenMul *
          nightTorchBonus *
          (imp.accuracyMul ?? 1.0),
        0.08,
        0.72,
      );
      let hits = 0;

      for (let shot = 0; shot < imp.shooterCount; shot++) {
        if (this.nextRand() > baseHitChance) continue;
        const victim = this.pickFrontRankVictim(aliveList, imp.attackerX, imp.attackerZ);
        if (!victim || !victim.alive) continue;
        hits++;
        const fortCoverMul = victim.onWall && !isFlankOrRear ? 0.45 : 1.0;
        let dmg =
          atkProf.rangedDamage *
          rampartDmgMul *
          fordVulnerableMul *
          forestRangedDmgMul *
          fortCoverMul *
          (1 - rArmor) *
          heavyArrowMit *
          (isFlankOrRear ? 1.25 : 1.0) *
          nightTorchBonus *
          (0.85 + this.nextRand() * 0.3);
        if ((!isFlankOrRear || infCircle) && this.nextRand() < effShieldBlockProb) {
          dmg *= 1 - defProf.shieldBlockRed;
        }
        this.applySoldierDamage(victim, targetSq, dmg);
        if (victim.alive) {
          victim.hitRecoil = Math.max(victim.hitRecoil, 0.68);
        }
      }

      if (hits > 0) {
        const hitRatio = hits / Math.max(12, targetSq.initialCount);
        let shock = 1.6 + hitRatio * 24.0;
        if (atkUnit === 'ming_archer') {
          // 明军步弓主打持续曲射消耗，单轮士气震慑显著低于鸟铳【游戏平衡初值】
          shock *= MING_ARCHER_TUNING.MORALE_SHOCK_BASE;
        }
        if (targetSq.unitType === 'ming_shield_guard' && !isFlankOrRear) shock *= 0.48;
        if (targetSq.unitType === 'ming_spearman' && targetSq.shieldScreenedCached) shock *= 0.85;
        if (targetSq.command === 'HOLD_FORMATION') shock *= 0.62;
        if (isFlankOrRear) shock *= 1.42;
        if (targetSq.command === 'WITHDRAW') shock *= 1.12;
        this.applyMoraleDelta(targetSq, -shock);
        targetSq.timeSinceDamage = 0;
      }
    }
  }

  // ==================== 近战格斗（前摇击中结算 + 护甲穿甲 + 长枪动能拒马） ====================

  private updateMeleeCombat(dt: number): void {
    for (const sq of this.squads) {
      sq.flankPressureThisStep = 0;
      if (sq.clashEventCooldown > 0) {
        sq.clashEventCooldown = Math.max(0, sq.clashEventCooldown - dt);
      }
    }

    const meleeSkipDist = this.soldiers.length > 3000 ? 58 : 88;
    const allowMeleeSkip = this.scenario !== 'training';

    for (let i = 0; i < this.soldiers.length; i++) {
      const attacker = this.soldiers[i];
      if (!attacker.alive) continue;
      const atkSq = attacker.squadRef;
      if (atkSq.evacuated || atkSq.orderState === 'ROUTED') {
        attacker.meleeWindupTimer = 0;
        attacker.pendingTarget = null;
        continue;
      }

      if (attacker.hitstunTimer > 0 && attacker.meleeWindupTimer <= 0) {
        continue;
      }

      const profile = UNIT_PROFILES[attacker.unitType];
      if (attacker.meleeWindupTimer > 0) {
        attacker.meleeWindupTimer -= dt;
        attacker.inMelee = true;
        if (attacker.meleeWindupTimer > 0) continue;

        const target = attacker.pendingTarget;
        attacker.pendingTarget = null;
        if (!target || !target.alive || target.squadRef.evacuated) continue;
        const tDist = hypot(target.x - attacker.x, target.z - attacker.z);
        if (tDist > profile.meleeRange + 0.95) continue;

        attacker.meleeCooldown = profile.meleeInterval * (0.88 + this.nextRand() * 0.24);
        this.resolveMeleeStrike(attacker, target, profile);
        continue;
      }

      if (attacker.meleeCooldown > 0) {
        attacker.meleeCooldown -= dt;
        continue;
      }

      if (allowMeleeSkip && atkSq.nearestEnemyDist > meleeSkipDist && atkSq.meleeRatio === 0) {
        continue;
      }

      const { enemy: defender } = this.findNearestEnemySoldier(attacker, profile.meleeRange);
      if (!defender) continue;
      const defSq = defender.squadRef;
      if (defSq.evacuated) continue;

      const isCavChargeReady =
        attacker.isCavalry &&
        attacker.chargeImpactReady &&
        (attacker.chargeMomentumTimer > 0 || attacker.speedRatio >= CHARGE_SPEED_RATIO_THRESHOLD);
      attacker.pendingTarget = defender;
      attacker.meleeWindupTimer = isCavChargeReady ? 0.16 : profile.meleeWindupSec;
      attacker.inMelee = true;
      defender.inMelee = true;
    }
  }

  private resolveMeleeStrike(
    attacker: InternalSoldier,
    defender: InternalSoldier,
    profile: UnitProfile,
  ): void {
    // 登墙守军免疫地面骑兵正面践踏冲撞
    if (attacker.isCavalry && defender.onWall) return;
    if (!attacker.onWall && defender.onWall && Math.abs(attacker.y - defender.y) > 2.2) return;

    const atkSq = attacker.squadRef;
    const defSq = defender.squadRef;
    attacker.inMelee = true;
    defender.inMelee = true;

    const toAtkX = attacker.x - defender.x;
    const toAtkZ = attacker.z - defender.z;
    const toAtkLen = hypot(toAtkX, toAtkZ);
    const invLen = toAtkLen > 1e-4 ? 1 / toAtkLen : 0;
    const defFwdX = Math.sin(defender.facing);
    const defFwdZ = Math.cos(defender.facing);
    const dot = defFwdX * (toAtkX * invLen) + defFwdZ * (toAtkZ * invLen);

    const atkFwdX = Math.sin(attacker.facing);
    const atkFwdZ = Math.cos(attacker.facing);
    const facingDot = atkFwdX * defFwdX + atkFwdZ * defFwdZ;

    // 命中检定
    const pHit = clamp(
      0.8 + 0.08 * dot - 0.12 * atkSq.fatigue + 0.06 * atkSq.cohesion,
      0.42,
      0.96,
    );

    const defProfile = UNIT_PROFILES[defender.unitType];
    const vCav = hypot(attacker.vx, attacker.vz) || profile.moveSpeed * attacker.speedRatio;
    const isCavalryChargeStrike =
      attacker.isCavalry &&
      attacker.chargeImpactReady &&
      (attacker.chargeMomentumTimer > 0 || attacker.speedRatio >= CHARGE_SPEED_RATIO_THRESHOLD);

    let bracedSpearCounter = false;
    const defInfCircle = defSq.formationShape === 'special' && !defSq.isCavalry;
    const spearBraced =
      defSq.command === 'HOLD_FORMATION' || defSq.command === 'STOP' || defInfCircle;

    if (
      attacker.isCavalry &&
      defender.unitType === 'ming_spearman' &&
      spearBraced &&
      defSq.orderState !== 'ROUTED' &&
      (defInfCircle || (dot > 0.35 && facingDot < -0.25))
    ) {
      bracedSpearCounter = true;
      attacker.chargeImpactReady = false;
      attacker.chargeMomentumTimer = 0;
      attacker.chargeRearmTimer = 0;
      attacker.hitRecoil = 1.0;

      const cosAlpha = clamp(-facingDot, 0.2, 1.0);
      const eRel = 0.5 * profile.mass * vCav * vCav * cosAlpha;
      const braceShape =
        defSq.formationShape === 'dense'
          ? FORMATION_COMBAT_TUNING.DENSE_SPEAR_ANTI_CAV_MUL
          : defSq.formationShape === 'special'
            ? FORMATION_COMBAT_TUNING.SPECIAL_SPEAR_ANTI_CAV_MUL
            : defSq.formationShape === 'loose'
              ? 0.65
              : 1.0;
      // 短长相卫：身处友军圆牌盾屏掩护内的长枪获得 +15% 拒骑协同稳固度
      const shieldSynergy = defSq.shieldScreenedCached ? 1.15 : 1.0;
      const kBrace =
        UNIT_PROFILES.ming_spearman.antiCavMultiplier *
        (0.75 + 0.45 * defSq.cohesion) *
        (1 - 0.35 * defSq.fatigue) *
        braceShape *
        shieldSynergy;
      const etaStop = clamp(0.32 + 0.055 * kBrace * (eRel / 6000), 0.28, 0.92);

      if (toAtkLen > 1e-4) {
        const pushBack = 2.0 + etaStop * 2.4;
        attacker.knockVx += toAtkX * invLen * pushBack;
        attacker.knockVz += toAtkZ * invLen * pushBack;
        attacker.knockHeavy = true;
      }
      if (etaStop > 0.7) {
        attacker.hitstunTimer = Math.max(attacker.hitstunTimer, 0.45);
      }

      const cavArmorEff = Math.max(0, profile.armor * (1 - UNIT_PROFILES.ming_spearman.armorPen));
      const cavArmorRed = cavArmorEff / (cavArmorEff + 36);
      const counterDmg =
        UNIT_PROFILES.ming_spearman.meleeDamage *
        kBrace *
        (0.6 + 0.8 * (vCav / 5.5)) *
        (1 - cavArmorRed);
      this.applySoldierDamage(attacker, atkSq, counterDmg);
      this.applyMoraleDelta(atkSq, -(1.8 + etaStop * 1.4));
      atkSq.timeSinceDamage = 0;
    }

    if (!attacker.alive) return;
    if (!bracedSpearCounter && !isCavalryChargeStrike && this.nextRand() > pHit) {
      return;
    }

    let dmg = profile.meleeDamage * (0.86 + this.nextRand() * 0.28);
    const dyMelee = attacker.y - defender.y;
    const downhillBonus = dyMelee >= 3.5 ? 1.25 : 1 + clamp(dyMelee * 0.06, -0.12, 0.14);
    dmg *= downhillBonus;
    dmg *= 1 - 0.18 * atkSq.fatigue;
    if (bracedSpearCounter) dmg *= 0.38;

    if (attacker.unitType === 'ming_spearman' && (atkSq.command === 'HOLD_FORMATION' || atkSq.command === 'GARRISON')) dmg *= 1.15;
    // 1619 短长相卫双向协同：圆牌刀盾营 14m 内有友军长枪支撑时近战伤 ×1.12
    if (attacker.unitType === 'ming_shield_guard' && atkSq.spearSupportedCached) dmg *= 1.12;
    if (!attacker.isCavalry && atkSq.chargeSurgeTimer > 0) dmg *= 1.22;
    if (atkSq.orderState === 'SHAKEN') dmg *= 0.92;
    else if (atkSq.orderState === 'WAVERING') dmg *= 0.82;

    if (isCavalryChargeStrike && !bracedSpearCounter) {
      attacker.chargeImpactReady = false;
      attacker.chargeMomentumTimer = 0;
      attacker.chargeRearmTimer = 0;
      attacker.chargeAnimTimer = 0.72;
      attacker.attackVariant = 1;
      // 浅滩半渡失去锋矢冲阵突破力；林木阻骑 -40% 冲锋威力；仰攻陡坡 >10° -35% 冲锋威力
      const wedgeBonus = atkSq.formationShape === 'special' && !attacker.inFord ? 1.35 : 1.0;
      const momentumScale = 0.55 + 0.45 * clamp(vCav / 5.5, 0.45, 1.3);
      const flankIntercept =
        attacker.unitType === 'ming_cavalry' && this.isAlliedInfantryThreatenedNear(defSq, 30.0);
      const uphillCavMul = attacker.slope > UPHILL_SLOPE_THRESHOLD && attacker.y < defender.y ? 0.65 : 1.0;
      const forestCavChargeMul = attacker.inForest ? 0.6 : 1.0;
      const fordCavChargeMul = attacker.inFord ? 0.55 : 1.0;
      const downhillCavMul = dyMelee >= 3.5 ? 1.25 : 1.0;
      const gateChargeResistMul = defSq.gateSynergyCached ? 0.8 : 1.0;
      const wagonChargeResistMul =
        defSq.faction === 'ming' &&
        !defSq.isCavalry &&
        defSq.unitType !== 'ming_wagon_artillery' &&
        (this.hasDynamicWagonCover(defSq))
          ? 0.78
          : 1.0;
      dmg +=
        profile.chargePower *
        wedgeBonus *
        momentumScale *
        (flankIntercept ? 1.25 : 1.0) *
        uphillCavMul *
        forestCavChargeMul *
        fordCavChargeMul *
        downhillCavMul *
        gateChargeResistMul *
        wagonChargeResistMul;
      // 后金旗骑拔刀高速冲锋破甲加成（1619 审校 §3.1 B：侧背/非守阵/动摇 +12.0，正面硬撞稳固守阵步兵仅 +5.0）
      if (attacker.unitType === 'laterjin_cavalry' && attacker.weaponState === 1 && vCav >= 4.55) {
        const frontalSolidHold =
          !defSq.isCavalry &&
          defSq.command === 'HOLD_FORMATION' &&
          defSq.orderState === 'STEADY' &&
          (defInfCircle || dot > 0.5736);
        dmg += frontalSolidHold ? 5.0 : 12.0;
      }

      defender.hitRecoil = 1.0;
      defender.hitstunTimer = Math.max(defender.hitstunTimer, 0.24);
      const kbVel = 3.0 * wedgeBonus;
      defender.knockVx += atkFwdX * kbVel;
      defender.knockVz += atkFwdZ * kbVel;
      defender.knockHeavy = true;

      let splashed = 0;
      for (let m = 0; m < defSq.members.length && splashed < 2; m++) {
        const nb = defSq.members[m];
        if (!nb.alive || nb === defender) continue;
        const ndx = nb.x - defender.x;
        const ndz = nb.z - defender.z;
        if (ndx * ndx + ndz * ndz <= 5.29) {
          nb.hitRecoil = Math.max(nb.hitRecoil, 0.85);
          nb.hitstunTimer = Math.max(nb.hitstunTimer, 0.2);
          nb.knockVx += atkFwdX * (kbVel * 0.82);
          nb.knockVz += atkFwdZ * (kbVel * 0.82);
          nb.knockHeavy = true;
          splashed++;
        }
      }

      const flankOrRear = !defInfCircle && dot <= 0.5736;
      let shockMul = (atkSq.formationShape === 'special' ? 1.4 : 1.0) * (flankIntercept ? 1.35 : 1.0);
      // 孤立（EXPOSED）远程营与车营遭骑兵冲锋时士气惩罚显著放大（鸟铳 ×1.80、步弓 ×1.50、炮车 ×2.0）【游戏平衡初值】
      if (defSq.screenState === 'EXPOSED') {
        if (defSq.unitType === 'ming_matchlock') {
          shockMul *= SCREEN_TUNING.EXPOSED_CAV_CHARGE_MORALE_MUL_MATCHLOCK;
        } else if (defSq.unitType === 'ming_archer') {
          shockMul *= SCREEN_TUNING.EXPOSED_CAV_CHARGE_MORALE_MUL_ARCHER;
        } else if (defSq.unitType === 'ming_wagon_artillery') {
          shockMul *= WAGON_ARTILLERY_TUNING.EXPOSED_CAV_MORALE_MUL;
        }
      }
      this.applyMoraleDelta(defSq, -(flankOrRear ? 8.5 : 4.5) * shockMul * (this.campaignRoutes ? 24 / Math.max(24, defSq.aliveCount) : 1));
      if (flankOrRear) defSq.flankPressureThisStep += 2.0 * shockMul;

      if (atkSq.chargeEventCooldown <= 0) {
        atkSq.chargeEventCooldown = CAV_CHARGE_EVENT_CD;
        this.frameEvents.push({
          type: 'cavalry_charge',
          x: attacker.x,
          y: attacker.y + 1.2,
          z: attacker.z,
          targetX: defender.x,
          targetY: defender.y + 1.0,
          targetZ: defender.z,
          faction: attacker.faction,
          count: atkSq.aliveCount,
          squadId: atkSq.id,
        });
      }
    }

    if (attacker.unitType === 'ming_spearman' && defender.isCavalry) {
      dmg *= atkSq.command === 'HOLD_FORMATION' ? 1.55 : 1.35;
    }
    // 1619 审校 §3.1 B：明军边骑马枪反截击八旗旗骑（乘 antiCavMultiplier 1.18，打弓射态再 ×1.15）
    if (attacker.unitType === 'ming_cavalry' && defender.unitType === 'laterjin_cavalry') {
      dmg *= profile.antiCavMultiplier;
      if (defender.weaponState === 0) dmg *= 1.15;
    }

    let mDir = 1.0;
    let blockScale = 1.0;
    if (defInfCircle) {
      mDir = dot >= 0.5736 ? 1.0 : 1.12;
      blockScale = 0.85;
    } else if (dot >= 0.5736) {
      mDir = 1.0;
      blockScale = 1.0;
    } else if (dot >= -0.5736) {
      mDir = 1.25;
      blockScale = 0.35;
      defSq.flankPressureThisStep += 1.0;
    } else {
      mDir = 1.5;
      blockScale = 0;
      defSq.flankPressureThisStep += 1.75;
    }

    const cliffDefCover = isOnJilinCliff(defSq.centerX, defSq.centerZ) ? 0.86 : 1.0;
    const denseBlockBonus = defSq.formationShape === 'dense' ? 1.14 : 1.0;
    // 巴牙喇重刀劈砍圆牌：使对方近战格挡概率 ×0.72
    const heavyAntiShieldMul = attacker.unitType === 'laterjin_heavy_melee' ? 0.72 : 1.0;
    let shieldMul = 1.0;
    if (
      !bracedSpearCounter &&
      blockScale > 0 &&
      (defInfCircle || dot >= defProfile.shieldHalfAngleCos) &&
      this.nextRand() < defProfile.shieldBlockProb * blockScale * denseBlockBonus * heavyAntiShieldMul
    ) {
      shieldMul = 1 - defProfile.shieldBlockRed;
    }

    const aEff = Math.max(0, defProfile.armor * (1 - profile.armorPen));
    const rArmor = aEff / (aEff + 36);
    // 疏散阵（loose）承受近战与骑兵冲锋伤害上升（与抗箭减伤构成战术代价闭环）【游戏平衡初值】
    const looseMeleePenalty =
      defSq.formationShape === 'loose'
        ? isCavalryChargeStrike
          ? FORMATION_COMBAT_TUNING.LOOSE_CHARGE_TAKEN_MUL
          : FORMATION_COMBAT_TUNING.LOOSE_MELEE_TAKEN_MUL
        : 1.0;
    dmg = dmg * mDir * (1 - rArmor) * shieldMul * cliffDefCover * looseMeleePenalty;
    if (defSq.orderState === 'ROUTED') dmg *= 1.35;

    this.applySoldierDamage(defender, defSq, dmg);
    if (defender.alive && !isCavalryChargeStrike) {
      defender.hitRecoil = Math.max(defender.hitRecoil, 0.68);
      defender.hitstunTimer = Math.max(defender.hitstunTimer, 0.12);
      if (toAtkLen > 1e-4) {
        defender.knockVx -= toAtkX * invLen * 1.05;
        defender.knockVz -= toAtkZ * invLen * 1.05;
      }
    }
    defSq.timeSinceDamage = 0;

    if (!bracedSpearCounter) {
      let meleeMoraleHit =
        defInfCircle || dot >= 0.5736 ? 0.26 : dot >= -0.5736 ? 1.1 : 1.75;
      if (!attacker.isCavalry && atkSq.chargeSurgeTimer > 0) meleeMoraleHit += 0.38;
      if (defSq.command === 'HOLD_FORMATION' && (defInfCircle || dot >= 0.5736)) {
        meleeMoraleHit *= 0.55;
      }
      if (defender.unitType === 'ming_spearman' && defSq.shieldScreenedCached) {
        meleeMoraleHit *= 0.85;
      }
      if (defender.unitType === 'ming_shield_guard' && defSq.spearSupportedCached) {
        meleeMoraleHit *= 0.85;
      }
      if (defSq.gateSynergyCached) {
        meleeMoraleHit *= 0.8;
      }
      if (defender.unitType === 'ming_matchlock') {
        meleeMoraleHit *= defSq.screenState === 'EXPOSED' ? 1.75 * SCREEN_TUNING.EXPOSED_MELEE_MORALE_MUL : 1.75;
      } else if (defender.unitType === 'ming_archer') {
        meleeMoraleHit *= defSq.screenState === 'EXPOSED' ? 1.35 * SCREEN_TUNING.EXPOSED_MELEE_MORALE_MUL : 1.25;
      }
      this.applyMoraleDelta(defSq, -meleeMoraleHit * (this.campaignRoutes ? 24 / Math.max(24, defSq.aliveCount) : 1));
    }

    if (atkSq.clashEventCooldown <= 0) {
      atkSq.clashEventCooldown = 0.42;
      const midX = (attacker.x + defender.x) * 0.5;
      const midZ = (attacker.z + defender.z) * 0.5;
      const shieldBlocked = shieldMul < 0.99;
      this.frameEvents.push({
        type: 'melee_clash',
        x: midX,
        y: sampleTerrainHeight(midX, midZ) + (attacker.isCavalry ? 1.55 : 1.15),
        z: midZ,
        targetX: defender.x,
        targetY: defender.y + 1.0,
        targetZ: defender.z,
        faction: attacker.faction,
        squadId: atkSq.id,
        unitType: attacker.unitType,
        weaponState: attacker.weaponState,
        blocked: shieldBlocked,
        heavyHit: isCavalryChargeStrike || attacker.unitType === 'laterjin_heavy_melee',
        facing: attacker.facing,
      });
    }
  }

  private applySoldierDamage(soldier: InternalSoldier, squad: InternalSquad, damage: number): void {
    if (!soldier.alive || Number.isNaN(damage) || damage <= 0) return;
    this.noCombatSec = 0;
    const dmg =
      this.scenario === 'training'
        ? damage * (soldier.faction === 'ming' ? 0.68 : 1.18)
        : this.campaignRoutes ? damage * (soldier.faction === 'laterjin' ? 3.2 : .95) : damage;
    soldier.hp -= dmg;
    if (soldier.hp > 0) {
      soldier.hitFlashTimer = 0.12;
      return;
    }
    if (soldier.hp <= 0) {
      soldier.hp = 0;
      soldier.alive = false;
      soldier.inMelee = false;
      soldier.meleeWindupTimer = 0;
      soldier.pendingTarget = null;
      soldier.speedRatio = 0;
      soldier.anim = 'dead';
      if (soldier.faction === 'laterjin') this.jinKills += 1;

      this.frameEvents.push({
        type: 'soldier_down',
        x: soldier.x,
        y: soldier.y,
        z: soldier.z,
        faction: soldier.faction,
        squadId: squad.id,
        unitType: soldier.unitType,
      });

      squad.lossRate4s = Math.min(1.0, squad.lossRate4s + 1 / Math.max(12, squad.initialCount));
      const sizeScale = clamp(24 / Math.max(12, squad.initialCount), 0.22, 1.45);
      let casualtyShock = 2.4 * sizeScale;
      if (squad.command === 'HOLD_FORMATION') casualtyShock *= 0.7;
      this.applyMoraleDelta(squad, -casualtyShock);
    }
  }

  // ==================== 6 维士气模型与迟滞状态机 ====================

  private updateMoraleAndOrder(dt: number): void {
    const newlyRouted: InternalSquad[] = [];
    const lossDecay = Math.exp(-dt / 2.2);
    const flagSquad = this.campaignRoutes ? this.squadMap.get('ming-shield-1') : undefined;
    const flag = flagSquad && !flagSquad.evacuated && flagSquad.orderState !== 'ROUTED' ? flagSquad.members[0] : undefined;

    for (const sq of this.squads) {
      if (sq.evacuated || sq.aliveCount <= 0) continue;

      const prof = UNIT_PROFILES[sq.unitType];
      sq.timeSinceDamage += dt;
      sq.lossRate4s *= lossDecay;
      sq.meleeBoggedSec =
        sq.meleeRatio >= 0.25
          ? sq.meleeBoggedSec + dt
          : Math.max(0, sq.meleeBoggedSec - dt * 1.5);
      if (sq.gunShockCooldown > 0) sq.gunShockCooldown = Math.max(0, sq.gunShockCooldown - dt);
      if (sq.orderStateLockTimer > 0) {
        sq.orderStateLockTimer = Math.max(0, sq.orderStateLockTimer - dt);
      }

      // 疲劳度累积与恢复（仰攻坡度 >10° 额外 +45% 疲劳消耗）
      const activeCombat = sq.meleeRatio > 0.08 || sq.command === 'CHARGE';
      const curSlope = fastSampleSlope(sq.centerX, sq.centerZ);
      const uphillFatigueMul = curSlope > UPHILL_SLOPE_THRESHOLD ? 1.45 : 1.0;
      if (activeCombat) {
        const slopeDrain = (1 + clamp(curSlope, 0, 0.6) * 1.2) * uphillFatigueMul;
        const rate = (sq.command === 'CHARGE' ? 0.022 : 0.011) * prof.fatigueRate * slopeDrain;
        sq.fatigue = clamp(sq.fatigue + rate * dt, 0, 1);
      } else if (sq.command === 'HOLD_FORMATION' || sq.command === 'STOP' || sq.command === 'GARRISON') {
        sq.fatigue = clamp(sq.fatigue - 0.015 * dt, 0, 1);
      } else {
        sq.fatigue = clamp(sq.fatigue + 0.003 * prof.fatigueRate * uphillFatigueMul * dt, 0, 1);
      }

      const prevOrder = sq.orderState;
      const isInfCircle = sq.formationShape === 'special' && !sq.isCavalry;

      // 1. 4 秒短时伤亡惩罚 / 低损稳阵回稳
      if (sq.lossRate4s > 0.002) {
        this.applyMoraleDelta(sq, -42.0 * sq.lossRate4s * dt);
      }

      // 2. 侧翼/背袭角扣减（圆阵减半）
      if (sq.flankPressureThisStep > 0) {
        const flankDrain = Math.min(6.5, sq.flankPressureThisStep * 1.9 * (isInfCircle ? 0.5 : 1.0));
        this.applyMoraleDelta(sq, -flankDrain * dt);
      }

      const nearestEnemy = this.findNearestEnemySquad(sq, 42);
      const nearestDist = nearestEnemy
        ? hypot(nearestEnemy.centerX - sq.centerX, nearestEnemy.centerZ - sq.centerZ)
        : 999;

      // 4. 敌方高速骑兵冲锋逼近 10m 内且未被长枪拒马阻滞 -> 恐慌压迫
      const isBracedSpear =
        sq.unitType === 'ming_spearman' &&
        (sq.command === 'HOLD_FORMATION' || sq.command === 'STOP' || isInfCircle);
      if (
        nearestEnemy &&
        nearestEnemy.isCavalry &&
        nearestEnemy.command === 'CHARGE' &&
        nearestDist <= 10.5 &&
        !isBracedSpear
      ) {
        this.applyMoraleDelta(sq, -2.8 * dt);
      }

      const strengthRatio = sq.aliveCount / Math.max(1, sq.initialCount);
      const recoveryMul = strengthRatio < 0.35 ? 0.55 : 1.0;

      if (sq.orderState === 'ROUTED') {
        sq.routedDurationSec += dt;
        // 追击抑制（12m 内有敌追兵 -> 暂停重整并额外扣士气）
        if (nearestDist < 12.0) {
          this.applyMoraleDelta(sq, -1.5 * dt);
        } else if (sq.faction === 'laterjin' && this.timeSec >= 750) {
          if (nearestDist > 14.0 && sq.timeSinceDamage > 2.5) {
            this.applyMoraleDelta(sq, 3.6 * recoveryMul * dt);
          }
        } else if (nearestDist > 16.0 && sq.timeSinceDamage > 2.5) {
          this.applyMoraleDelta(sq, 3.2 * recoveryMul * dt);
        }
      } else {
        sq.routedDurationSec = 0;

        if (sq.command === 'HOLD_FORMATION' && sq.meleeRatio < 0.35) {
          const holdRegen = (sq.timeSinceDamage > 2.5 ? 2.1 : 0.75) * recoveryMul;
          this.applyMoraleDelta(sq, holdRegen * dt);
        } else if (sq.lossRate4s <= 0.002 && sq.timeSinceDamage > 4.0 && nearestDist > 16.0) {
          this.applyMoraleDelta(sq, 1.45 * recoveryMul * dt);
        }

        // 6. 高地 / 大营 / 主将旗鼓光环加成 + 疲劳过重惩罚（仅助重整至稳态，不永久顶死 100）
        const highGroundMoraleY = this.scenario === 'training' ? 4.5 : 11.0;
        if (
          sq.centerY >= highGroundMoraleY &&
          sq.meleeRatio < 0.25 &&
          sq.morale < 85 &&
          sq.flankPressureThisStep <= 0
        ) {
          this.applyMoraleDelta(sq, 0.35 * recoveryMul * dt);
        }
        const nearBanner =
          this.scenario === 'training'
            ? sq.faction === 'ming'
              ? hypot(
                  sq.centerX - TRAINING_WORLD.mingBaseCenter.x,
                  sq.centerZ - TRAINING_WORLD.mingBaseCenter.z,
                ) <= 26
              : sq.inCamp
            : !!flag?.alive && hypot(sq.centerX - flag.x, sq.centerZ - flag.z) <= 40;
        if (sq.faction === 'ming' && nearBanner && sq.morale < 85 && sq.flankPressureThisStep <= 0) {
          this.applyMoraleDelta(sq, 0.45 * recoveryMul * dt);
        }
        if (
          sq.faction === 'ming' &&
          (this.hasDynamicWagonCover(sq)) &&
          sq.morale < 88 &&
          sq.flankPressureThisStep <= 0
        ) {
          this.applyMoraleDelta(sq, 0.9 * recoveryMul * dt);
        }
        if (sq.onWallCount > 0 && sq.morale < 92) {
          this.applyMoraleDelta(sq, 0.8 * recoveryMul * dt);
        }
        if (sq.gateSynergyCached && sq.morale < 90) {
          this.applyMoraleDelta(sq, 0.5 * recoveryMul * dt);
        }
        if (
          this.scenario === 'sarhu' &&
          sq.faction === 'laterjin' &&
          this.timeSec >= 750 &&
          sq.morale < 82
        ) {
          const bannerPush = sq.unitType === 'laterjin_heavy_melee' ? 0.45 : 0.28;
          this.applyMoraleDelta(sq, bannerPush * dt);
        }
        if (sq.fatigue > 0.65) {
          this.applyMoraleDelta(sq, -3.5 * (sq.fatigue - 0.65) * dt);
        }
      }

      const canRally =
        sq.orderState === 'ROUTED' &&
        sq.routedDurationSec >= 7.0 &&
        sq.timeSinceDamage >= 3.0 &&
        nearestDist >= 12.0;
      const nearCommander = flag?.alive && sq.faction === 'ming' && hypot(sq.centerX - flag.x, sq.centerZ - flag.z) <= 40;
      const nextOrder = this.computeOrderState(
        sq.morale + (nearCommander ? 12 : 0),
        prevOrder,
        sq.orderStateLockTimer,
        canRally,
      );
      if (nextOrder !== prevOrder) {
        sq.orderState = nextOrder;
        sq.orderStateLockTimer = 4.0;
        if (nextOrder === 'ROUTED') {
          sq.routedDurationSec = 0;
          newlyRouted.push(sq);
          sq.command = 'MOVE';
        } else if (prevOrder === 'ROUTED' && nextOrder === 'WAVERING') {
          sq.routedDurationSec = 0;
          if (sq.resumeWithdrawAfterRally) {
            sq.command = 'WITHDRAW';
            sq.withdrawWaypointIdx = this.pickEntryWithdrawalWaypoint(sq.centerX, sq.centerZ);
          } else {
            sq.command = 'STOP';
            sq.targetX = sq.centerX;
            sq.targetZ = sq.centerZ;
          }
        }

        this.frameEvents.push({
          type: 'order_changed',
          x: sq.centerX,
          y: sq.centerY + 1.8,
          z: sq.centerZ,
          faction: sq.faction,
          orderState: nextOrder,
          squadId: sq.id,
        });
      }
    }

    // 5. 友军溃败波及半径（28m 距离衰减权重）
    for (const routedSq of newlyRouted) {
      for (const ally of this.squads) {
        if (
          ally.id === routedSq.id ||
          ally.faction !== routedSq.faction ||
          ally.evacuated ||
          ally.aliveCount <= 0 ||
          ally.orderState === 'ROUTED'
        ) {
          continue;
        }
        const d = hypot(ally.centerX - routedSq.centerX, ally.centerZ - routedSq.centerZ);
        if (this.campaignRoutes && d <= 35) {
          this.applyMoraleDelta(ally, -18);
        } else if (d <= 28.0) {
          const distWeight = Math.max(0, 1 - d / 28.0);
          const holdMul = ally.command === 'HOLD_FORMATION' ? 0.72 : 1.0;
          this.applyMoraleDelta(ally, -5.5 * distWeight * holdMul);
        }
      }
    }
  }

  private computeOrderState(
    morale: number,
    current: OrderState,
    lockTimer: number,
    canRally: boolean,
  ): OrderState {
    if (current === 'ROUTED') {
      return canRally && morale >= ROUT_RALLY_THRESHOLD ? 'WAVERING' : 'ROUTED';
    }
    if (morale < 10) return 'ROUTED';
    if (lockTimer > 0) return current;

    switch (current) {
      case 'STEADY':
        return morale < 55 ? (morale < 35 ? (morale < 18 ? 'ROUTED' : 'WAVERING') : 'SHAKEN') : 'STEADY';
      case 'SHAKEN':
        if (morale >= 58) return 'STEADY';
        if (morale < 18) return 'ROUTED';
        if (morale < 35) return 'WAVERING';
        return 'SHAKEN';
      case 'WAVERING':
        if (morale >= 39) return 'SHAKEN';
        if (morale < 18) return 'ROUTED';
        return 'WAVERING';
    }
  }

  private applyMoraleDelta(sq: InternalSquad, delta: number): void {
    if (Number.isNaN(delta) || !Number.isFinite(delta)) return;
    let effDelta = delta;
    // 远程营在 SCREENED 前排掩护下负面士气衰减 ×0.65（-35%）【游戏平衡初值】
    if (
      effDelta < 0 &&
      sq.faction === 'ming' &&
      (sq.unitType === 'ming_matchlock' || sq.unitType === 'ming_archer') &&
      sq.screenState === 'SCREENED'
    ) {
      effDelta *= SCREEN_TUNING.SCREENED_MORALE_DECAY_MUL;
    }
    // 演武校场为我军新军提供轻量士气护持（0.55× 负向冲击），防止单一侧翼绕射引发全军连锁惊溃
    if (this.scenario === 'training' && sq.faction === 'ming' && effDelta < 0) {
      effDelta *= 0.55;
      if (sq.trainingPosture === 'defend' && sq.formationShape === 'dense') effDelta *= 0.8;
    }
    sq.morale = clamp(sq.morale + effDelta, 0, 100);
  }

  // ==================== 统计与胜负评估 ====================

  private refreshSquadStats(): void {
    for (let f = 0; f < this.fortStates.length; f++) {
      this.fortStates[f].garrisonSquadIds.length = 0;
      this.fortStates[f].garrisonUnitCount = 0;
    }

    for (const sq of this.squads) {
      if (sq.evacuated) continue;
      let alive = 0;
      let sumX = 0;
      let sumZ = 0;
      let sumY = 0;
      let meleeCnt = 0;
      let fordCnt = 0;
      let onWallCnt = 0;
      let chargeReadyCnt = 0;
      let arrowsSum = 0;
      let bowmen = 0;
      let slotDistSum = 0;

      for (let i = 0; i < sq.members.length; i++) {
        const s = sq.members[i];
        if (!s.alive) continue;
        alive++;
        sumX += s.x;
        sumZ += s.z;
        sumY += s.y;
        arrowsSum += s.arrowsLeft;
        if (s.unitType === 'ming_archer') bowmen++;
        if (s.inMelee) meleeCnt++;
        if (s.inFord) fordCnt++;
        if (s.onWall) onWallCnt++;
        if (s.chargeImpactReady) chargeReadyCnt++;
        const sdx = s.x - s.slotX;
        const sdz = s.z - s.slotZ;
        slotDistSum += Math.sqrt(sdx * sdx + sdz * sdz);
      }

      sq.aliveCount = alive;
      sq.onWallCount = onWallCnt;
      sq.hadFlankPressure = sq.flankPressureThisStep > 0;
      if (alive > 0) {
        sq.centerX = sumX / alive;
        sq.centerZ = sumZ / alive;
        sq.centerY = onWallCnt > 0 ? sumY / alive : sampleTerrainHeight(sq.centerX, sq.centerZ);
        sq.inCamp = isInCampZone(sq.centerX, sq.centerZ);
        sq.inForest = onWallCnt === 0 && fastIsInForest(sq.centerX, sq.centerZ);
        sq.inFord = onWallCnt === 0 && (isInRiverFord(sq.centerX, sq.centerZ) || fordCnt * 3 >= alive);
        sq.onWithdrawalPath = isOnWithdrawalPath(sq.centerX, sq.centerZ);
        sq.cohesion = clamp(1 - slotDistSum / (alive * 9.5), 0.08, 1.0);
        if (sq.trainingPosture === 'defend') {
          const holding = sq.command === 'STOP' || sq.command === 'HOLD_FORMATION';
          sq.formationShape = holding && sq.cohesion >= 0.8 ? 'dense' : 'line';
        }
        sq.meleeRatio = meleeCnt / alive;
        sq.chargeReadyRatio = sq.isCavalry ? chargeReadyCnt / alive : 0;
        sq.quiverRatio =
          sq.unitType === 'laterjin_cavalry'
            ? clamp(arrowsSum / Math.max(1, alive * 24), 0, 1)
            : sq.unitType === 'laterjin_archer'
              ? clamp(arrowsSum / Math.max(1, alive * 30), 0, 1)
              : sq.unitType === 'ming_archer'
                ? clamp(arrowsSum / Math.max(1, bowmen * MING_ARCHER_TUNING.QUIVER_SIZE), 0, 1)
                : 0;

        if (sq.garrisonFortId) {
          const fst = this.fortStateMap.get(sq.garrisonFortId);
          if (fst) {
            fst.garrisonSquadIds.push(sq.id);
            fst.garrisonUnitCount += onWallCnt;
          }
        }
        let nearFort = false;
        const sqMargin = Math.min(48, 12 + Math.sqrt(alive) * 2.2);
        for (let fb = 0; fb < this.fortBounds.length; fb++) {
          const b = this.fortBounds[fb];
          if (
            Math.abs(sq.centerX - b.cx) <= b.halfSpan + sqMargin &&
            Math.abs(sq.centerZ - b.cz) <= b.halfSpan + sqMargin
          ) {
            nearFort = true;
            break;
          }
        }
        sq.nearFortBounds = nearFort;
      } else {
        sq.selected = false;
        sq.cohesion = 0;
        sq.meleeRatio = 0;
        sq.chargeReadyRatio = 0;
        sq.quiverRatio = 0;
        sq.inFord = false;
        sq.onWallCount = 0;
        sq.garrisonFortId = null;
        sq.gateSynergyCached = false;
        sq.tacticalFlags = 0;
        sq.shieldScreenedCached = false;
        sq.spearSupportedCached = false;
      }
    }

    for (const sq of this.squads) {
      if (sq.evacuated || sq.aliveCount <= 0) continue;

      let flags = 0;
      const isCircle = sq.formationShape === 'special' && !sq.isCavalry;
      if (
        sq.unitType === 'ming_spearman' &&
        (!sq.trainingPosture || (sq.trainingPosture === 'defend' && sq.cohesion >= 0.8)) &&
        sq.orderState !== 'ROUTED' &&
        (sq.command === 'HOLD_FORMATION' || sq.command === 'STOP' || sq.command === 'GARRISON' || isCircle)
      ) {
        flags |= TACTICAL_FLAG.BRACED;
      }
      if (
        sq.faction === 'ming' &&
        (sq.unitType === 'ming_matchlock' ||
          sq.unitType === 'ming_archer' ||
          sq.unitType === 'ming_wagon_artillery')
      ) {
        // C1: 远程营以 screenState 为唯一前排掩护权威，避免与旧 18.5m 盾屏缓存矛盾
        sq.shieldScreenedCached = sq.screenState === 'SCREENED';
        sq.spearSupportedCached = false;
      } else if (sq.faction === 'ming' && sq.unitType !== 'ming_shield_guard') {
        let screened = false;
        const fwdX = Math.sin(sq.facing);
        const fwdZ = Math.cos(sq.facing);
        for (let j = 0; j < this.squads.length; j++) {
          const ally = this.squads[j];
          if (
            ally.faction !== 'ming' ||
            ally.unitType !== 'ming_shield_guard' ||
            ally.evacuated ||
            ally.aliveCount <= 0 ||
            ally.orderState === 'ROUTED'
          ) {
            continue;
          }
          const adx = ally.centerX - sq.centerX;
          const adz = ally.centerZ - sq.centerZ;
          const distSq = adx * adx + adz * adz;
          // 前排圆牌盾屏协同长枪（18.5m 内）
          if (distSq <= 18.5 * 18.5 && adx * fwdX + adz * fwdZ > 1.5) {
            screened = true;
            break;
          }
        }
        sq.shieldScreenedCached = screened;
        sq.spearSupportedCached = false;
        if (screened) flags |= TACTICAL_FLAG.SHIELD_SCREEN;
      } else if (sq.faction === 'ming' && sq.unitType === 'ming_shield_guard') {
        sq.shieldScreenedCached = false;
        // 1619 审校 §3.1 B（短长相卫：枪护盾）：14m 内有未溃散友军长枪支撑
        let spearSup = false;
        for (let j = 0; j < this.squads.length; j++) {
          const ally = this.squads[j];
          if (
            ally.faction !== 'ming' ||
            ally.unitType !== 'ming_spearman' ||
            ally.evacuated ||
            ally.aliveCount <= 0 ||
            ally.orderState === 'ROUTED'
          ) {
            continue;
          }
          const adx = ally.centerX - sq.centerX;
          const adz = ally.centerZ - sq.centerZ;
          if (adx * adx + adz * adz <= 196) {
            spearSup = true;
            break;
          }
        }
        sq.spearSupportedCached = spearSup;
      } else {
        sq.shieldScreenedCached = false;
        sq.spearSupportedCached = false;
      }

      // 守门协同（GATE_SYNERGY）：16m 内有完好/有守军的己方营垒城门
      let gateSyn = false;
      if (sq.faction === 'ming' && sq.orderState !== 'ROUTED') {
        for (let f = 0; f < this.fortDefs.length; f++) {
          const fDef = this.fortDefs[f];
          const fSt = this.fortStates[f];
          if (fDef.faction !== 'ming' || fSt.gateBreached) continue;
          const gc = this.getFortGateSegmentCenter(fDef);
          const dGate = hypot(sq.centerX - gc.x, sq.centerZ - gc.z);
          if (sq.onWallCount > 0 && sq.garrisonFortId === fDef.id) {
            gateSyn = true;
            break;
          }
          if (!sq.isCavalry && dGate <= 16.0 && (fSt.garrisonUnitCount > 0 || sq.garrisonFortId === fDef.id)) {
            gateSyn = true;
            break;
          }
        }
      }
      sq.gateSynergyCached = gateSyn;
      if (gateSyn) flags |= TACTICAL_FLAG.GATE_SYNERGY;

      if (sq.onWallCount > 0) {
        flags |= TACTICAL_FLAG.ON_RAMPART;
        flags |= TACTICAL_FLAG.FORT_COVER;
      }

      const highGroundY = this.scenario === 'training' ? 6.8 : 12.0;
      const nearEnemy = this.findNearestEnemySquad(sq, 64);
      const hasHeightAdvantage = nearEnemy !== null && sq.centerY - nearEnemy.centerY >= 3.5;
      if (isOnJilinCliff(sq.centerX, sq.centerZ) || sq.centerY >= highGroundY || hasHeightAdvantage) {
        flags |= TACTICAL_FLAG.HIGH_GROUND;
      }
      if (this.hasDynamicWagonCover(sq)) {
        flags |= TACTICAL_FLAG.WAGON_COVER;
      }
      if (sq.hadFlankPressure) {
        flags |= TACTICAL_FLAG.FLANKED;
      }
      if (sq.unitType === 'ming_matchlock' && this.windSandIntensity > 0.25) {
        flags |= TACTICAL_FLAG.WIND_PENALTY;
      }
      if (sq.faction === 'ming' && this.nightTorchIntensity > 0.25) {
        flags |= TACTICAL_FLAG.NIGHT_TORCH;
      }
      if (sq.fatigue > 0.65) {
        flags |= TACTICAL_FLAG.FATIGUED;
      }
      if (
        (sq.unitType === 'laterjin_cavalry' ||
          sq.unitType === 'laterjin_archer' ||
          sq.unitType === 'ming_archer') &&
        sq.quiverRatio <= 0.2
      ) {
        flags |= TACTICAL_FLAG.CAV_QUIVER_LOW;
      }
      if (sq.attackMove) {
        flags |= TACTICAL_FLAG.ATTACK_MOVE;
      }
      if (sq.inFord) {
        flags |= TACTICAL_FLAG.FORD_VULNERABLE;
      }
      if (sq.inForest) {
        flags |= TACTICAL_FLAG.FOREST_COVER;
      }
      if (sq.unitType === 'ming_matchlock' && sq.losState === 'OBSTRUCTED') {
        flags |= TACTICAL_FLAG.LOS_OBSTRUCTED;
      }
      if (
        sq.faction === 'ming' &&
        (sq.unitType === 'ming_matchlock' ||
          sq.unitType === 'ming_archer' ||
          sq.unitType === 'ming_wagon_artillery')
      ) {
        if (sq.screenState === 'SCREENED') {
          flags |= TACTICAL_FLAG.SCREENED_COVER;
        } else if (sq.exposedAlert) {
          flags |= TACTICAL_FLAG.EXPOSED_ALERT;
        }
      }
      sq.tacticalFlags = flags;
    }

    for (let f = 0; f < this.fortStates.length; f++) {
      const src = this.fortStates[f];
      const dst = this.fortOutputCache[f];
      dst.hp = src.hp;
      dst.maxHp = src.maxHp;
      dst.gateBreached = src.gateBreached;
      dst.garrisonUnitCount = src.garrisonUnitCount;
      dst.ownerFaction = src.ownerFaction;
      dst.garrisonSquadIds = [...src.garrisonSquadIds];
    }
  }

  private hasDynamicWagonCover(sq: InternalSquad): boolean {
    if (sq.faction !== 'ming' || sq.isCavalry || sq.evacuated || sq.aliveCount <= 0) {
      return false;
    }
    if (sq.unitType === 'ming_wagon_artillery') {
      return sq.command === 'HOLD_FORMATION' || sq.command === 'STOP';
    }
    const rSq =
      WAGON_ARTILLERY_TUNING.WAGON_COVER_AURA_RADIUS_M *
      WAGON_ARTILLERY_TUNING.WAGON_COVER_AURA_RADIUS_M;
    for (let i = 0; i < this.squads.length; i++) {
      const ally = this.squads[i];
      if (
        ally.unitType !== 'ming_wagon_artillery' ||
        ally.evacuated ||
        ally.aliveCount <= 0 ||
        ally.orderState === 'ROUTED'
      ) {
        continue;
      }
      if (hypot(ally.targetX - ally.centerX, ally.targetZ - ally.centerZ) > 3.5) {
        continue;
      }
      const dx = ally.centerX - sq.centerX;
      const dz = ally.centerZ - sq.centerZ;
      if (dx * dx + dz * dz <= rSq) return true;
    }
    return false;
  }

  private advanceFieldGuide(): void {
    this.guideIndex++;
    if (this.guideIndex < this.guideEnd) this.objectiveText = FIELD_GUIDE[this.guideIndex].text;

  }

  private evaluateTrainingOutcome(): void {
    if (this.trainingDrillCleared) return;
    const drill = this.trainingDrillId ?? 'final_assault';
    const active = TRAINING_DRILLS[drill].squads.map(id => this.squadMap.get(id)!);
    if (active.some(sq => !sq)) return;
    if (active.every(sq => sq.evacuated || !sq.aliveCount)) {
      this.trainingDrillFailed = true;
      this.outcome = 'OVERRUN';
      return;
    }
    if (this.guideIndex < this.guideEnd) {
      const step = FIELD_GUIDE[this.guideIndex];
      const squad = this.squadMap.get(step.squad)!;
      if (squad.aliveCount && step.kind === 'move' && squad.command === 'HOLD_FORMATION' &&
          hypot(squad.centerX - step.x, squad.centerZ - step.z) < 5 &&
          !squad.members.some(m => m.alive && m.wagonReforming)) this.advanceFieldGuide();
    }
    if (!this.trainingDrillId) {
      if (this.trainingEnemyArrivalSec === null) return;
      if (this.squads.every(s => s.faction !== 'laterjin' || !s.aliveCount || s.orderState === 'ROUTED')) {
        this.outcome = 'TRAINING_VICTORY';
        this.objectiveText = '对练获胜，敌军各阵已退。';
      }
      return;
    }
    let completed = 0;
    let required = active.length;
    for (const sq of active) {
      const home = TRAINING_ROSTER[sq.squadIndex];
      if (sq.trainingPosture === 'march' && sq.centerX >= home.x + 10) sq.marchedOut = true;
      const formed = sq.command === 'HOLD_FORMATION' && sq.cohesion >= 0.8;
      switch (drill) {
        case 'basics':
          if (sq.marchedOut) completed++;
          break;
        case 'drill_shield_spear':
          if (sq.practicedPostures?.has('defend') && sq.trainingPosture === 'defend' && formed &&
              hypot(sq.centerX, sq.centerZ - home.z) < 7) completed++;
          break;
        case 'drill_fire_archer':
        case 'drill_wagon_artillery':
        case 'drill_cavalry': {
          const [first] = fieldGuideRange(drill);
          required = this.guideEnd - first;
          completed = this.guideIndex - first;
          break;
        }
        case 'final_assault': {
          const lineX = TRAINING_ASSEMBLY.x + home.x - TRAINING_WORLD.mingSpawnCenter.x;
          if (sq.practicedPostures?.size === 3 && sq.trainingPosture === 'attack' && formed &&
              hypot(sq.centerX - lineX, sq.centerZ - home.z) < 8) completed++;
          break;
        }
      }
    }
    this.trainingCampCapture = Math.min(1, completed / required);
    if (completed >= required) {
      this.trainingDrillCleared = true;
      this.objectiveText = '本幕合练完成。';
      if (drill === 'final_assault') {
        this.objectiveText = '十阵已抵会操线，千总合练完成。';
        this.outcome = 'TRAINING_VICTORY';
      }
    }
  }

  private updateStalemateTracker(dt: number): void {
    if (this.scenario !== 'sarhu' || this.outcome !== 'ONGOING' || !this.openingAmbushTriggered) {
      this.noCombatSec = 0;
      this.stalemateWarning = null;
      return;
    }

    let anyActiveCombat = false;
    let jinAlive = 0;
    let jinInFord = false;
    let mingAlive = 0;
    for (let i = 0; i < this.squads.length; i++) {
      const sq = this.squads[i];
      if (sq.evacuated || sq.aliveCount <= 0) continue;
      if (sq.meleeRatio > 0) anyActiveCombat = true;
      if (sq.faction === 'laterjin') {
        jinAlive += sq.aliveCount;
        if (sq.inFord) jinInFord = true;
      } else if (sq.isVanguardPlayer) {
        mingAlive += sq.aliveCount;
      }
    }

    if (anyActiveCombat || this.frameEvents.some((e) => e.type === 'matchlock_volley' || e.type === 'arrow_volley' || e.type === 'melee_clash')) {
      this.noCombatSec = 0;
      this.stalemateWarning = null;
      return;
    }

    if (jinAlive > 0 && mingAlive > 0) {
      this.noCombatSec += dt;
      if (this.noCombatSec >= FORD_STALL_TUNING.STALEMATE_WARN_SEC) {
        this.stalemateWarning = jinInFord
          ? '残敌滞留浅滩，可主动出击（T/C）接敌或继续按 R 撤退'
          : '双方久未接战，可主动推进（M/T）接敌或按 R 撤退';
      } else {
        this.stalemateWarning = null;
      }
    } else {
      this.noCombatSec = 0;
      this.stalemateWarning = null;
    }
  }

  private evaluateOutcome(): void {
    let vanguardAlive = 0;
    let vanguardFighting = 0;
    let vanguardNonWithdrawingActive = 0;
    let jinAlive = 0;
    let jinFighting = 0;

    for (const sq of this.squads) {
      if (sq.evacuated || sq.aliveCount <= 0) continue;
      if (sq.faction === 'ming' && sq.isVanguardPlayer) {
        vanguardAlive += sq.aliveCount;
        if (sq.orderState !== 'ROUTED') {
          vanguardFighting += sq.aliveCount;
          if (sq.command !== 'WITHDRAW' && !sq.resumeWithdrawAfterRally) {
            vanguardNonWithdrawingActive += 1;
          }
        }
      } else if (sq.faction === 'laterjin') {
        jinAlive += sq.aliveCount;
        if (sq.orderState !== 'ROUTED') jinFighting += sq.aliveCount;
      }
    }

    if (this.deployment === 'campaign') {
      if (this.campaignAct === 3) {
        if (jinFighting === 0 && vanguardNonWithdrawingActive > 0 && this.waveIndex === 4 &&
            REINFORCEMENT_WAVES.every(wave => this.squadMap.has(wave.spec.id))) {
          this.outcome = 'TACTICAL_BREAKTHROUGH';
          return;
        }
        for (const event of this.frameEvents) {
          if (event.type !== 'squad_evacuated' || !event.squadId) continue;
          const squad = this.squadMap.get(event.squadId);
          if (!squad) continue;
          for (const s of squad.members) {
            if (s.alive && this.arrivedOnEastBank.delete(s)) this.returnedAfterReport++;
          }
        }
      }
      const saved = this.campaignAct === 3 ? this.returnedAfterReport : this.evacuatedSoldiers;
      if (vanguardAlive === 0 || (vanguardNonWithdrawingActive === 0 && saved >= Math.ceil(0.3 * this.mingInitial))) {
        this.outcome = this.evacuatedSoldiers > 0 ? 'EVACUATED_PARTIAL' : 'OVERRUN';
      }
      return;
    }
    if (this.waveIndex >= 4 && (jinAlive === 0 || jinFighting === 0)) {
      this.outcome = 'TACTICAL_BREAKTHROUGH';
      return;
    }

    // S1 独立撤离结算触发：已发起撤退且撤出比例 >= 30%，且场上不再有仍在前线死战（非撤退态）的活跃先锋营
    const evacRatio = this.evacuatedSoldiers / Math.max(1, this.mingInitial);
    if (
      this.evacuatedSoldiers > 0 &&
      evacRatio >= 0.3 &&
      vanguardNonWithdrawingActive === 0
    ) {
      this.outcome = 'EVACUATED_PARTIAL';
      return;
    }

    const collapseThreshold = Math.max(12, Math.round(85 * this.scaleRatio));
    if (
      vanguardAlive === 0 ||
      (this.timeSec >= 1500 && vanguardFighting === 0 && vanguardAlive < collapseThreshold)
    ) {
      this.outcome = this.evacuatedSoldiers > 0 ? 'EVACUATED_PARTIAL' : 'OVERRUN';
    }
  }

  private pickFrontRankVictim(
    aliveList: readonly InternalSoldier[],
    atkX: number,
    atkZ: number,
  ): InternalSoldier | null {
    const n = aliveList.length;
    if (n === 0) return null;
    let best: InternalSoldier | null = null;
    let bestDistSq = Infinity;
    const samples = Math.min(3, n);
    for (let k = 0; k < samples; k++) {
      const idx = Math.min(n - 1, (this.nextRand() * n) | 0);
      const cand = aliveList[idx];
      if (!cand.alive) continue;
      const dx = cand.x - atkX;
      const dz = cand.z - atkZ;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = cand;
      }
    }
    return best;
  }

  /**
   * 1619 审校 §3.1 B 动态盾屏护排：前排圆牌结阵(HOLD_FORMATION)或密阵(dense)时后排受箭命中 ×0.58（-42%）；
   * 移动或散阵(loose)时仅 ×0.78（-22%）；无遮挡返回 1.0。
   */
  private computeMingShieldScreenMul(
    ax: number,
    az: number,
    bx: number,
    bz: number,
  ): number {
    const abx = bx - ax;
    const abz = bz - az;
    const abLenSq = abx * abx + abz * abz;
    if (abLenSq < 4.0) return 1.0;
    let bestMul = 1.0;
    for (let i = 0; i < this.squads.length; i++) {
      const sq = this.squads[i];
      if (
        sq.faction !== 'ming' ||
        sq.unitType !== 'ming_shield_guard' ||
        sq.evacuated ||
        sq.aliveCount <= 0 ||
        sq.orderState === 'ROUTED'
      ) {
        continue;
      }
      const t = ((sq.centerX - ax) * abx + (sq.centerZ - az) * abz) / abLenSq;
      if (t <= 0.1 || t >= 0.92) continue;
      const px = ax + abx * t;
      const pz = az + abz * t;
      const dx = sq.centerX - px;
      const dz = sq.centerZ - pz;
      // ADR-042（M4）：抗箭盾屏走廊横向半宽 11.5m（132.25），覆盖双盾墙后方整条枪铳防线
      if (dx * dx + dz * dz <= 132.25) {
        const isTightScreen =
          sq.formationShape !== 'loose' &&
          (sq.command === 'HOLD_FORMATION' || sq.formationShape === 'dense');
        const mul = isTightScreen ? 0.58 : 0.78;
        if (mul < bestMul) bestMul = mul;
        if (bestMul <= 0.58) break;
      }
    }
    return bestMul;
  }

  /**
   * ADR-042（M6 两翼护肩拦截）：判断敌方是否逼近己方非溃散步/铳营 <= radius（30m）
   */
  private isAlliedInfantryThreatenedNear(enemySq: InternalSquad, radius: number): boolean {
    const rSq = radius * radius;
    for (let i = 0; i < this.squads.length; i++) {
      const ally = this.squads[i];
      if (
        ally.faction !== 'ming' ||
        ally.isCavalry ||
        ally.evacuated ||
        ally.aliveCount <= 0 ||
        ally.orderState === 'ROUTED'
      ) {
        continue;
      }
      const dx = enemySq.centerX - ally.centerX;
      const dz = enemySq.centerZ - ally.centerZ;
      if (dx * dx + dz * dz <= rSq) {
        return true;
      }
    }
    return false;
  }

  // ==================== 查询与伪随机数 ====================

  private collectObeyingSelectedMingSquads(): InternalSquad[] {
    const res: InternalSquad[] = [];
    for (const sq of this.squads) {
      if (
        sq.faction === 'ming' &&
        sq.isVanguardPlayer &&
        sq.selected &&
        !sq.evacuated &&
        sq.aliveCount > 0 &&
        sq.orderState !== 'ROUTED'
      ) {
        res.push(sq);
      }
    }
    return res;
  }

  private findNearestEnemySquad(from: InternalSquad, maxRange: number): InternalSquad | null {
    let best: InternalSquad | null = null;
    let bestDist = maxRange;
    for (const sq of this.squads) {
      if (sq.faction === from.faction || sq.evacuated || sq.aliveCount <= 0) continue;
      const d = hypot(sq.centerX - from.centerX, sq.centerZ - from.centerZ);
      if (d < bestDist) {
        bestDist = d;
        best = sq;
      }
    }
    return best;
  }

  private chooseRangedTarget(from: InternalSquad, min: number, max: number, heightBonus: boolean): InternalSquad | null {
    const distance = (sq: InternalSquad) => hypot(sq.centerX - from.centerX, sq.centerZ - from.centerZ);
    const inRange = (sq: InternalSquad, d: number) => d >= min &&
      d <= max * (heightBonus ? this.getHighGroundReachMul(from, sq) : 1);
    const locked = from.attackTargetSquadId && this.squadMap.get(from.attackTargetSquadId);
    if (locked && locked.aliveCount > 0 && !locked.evacuated) {
      if (inRange(locked, distance(locked))) return locked;
      if (from.trainingPosture) return null;
    }
    if (!from.trainingPosture) {
      const candidate = this.findBestRangedTarget(from, min, max * (heightBonus ? 1.22 : 1));
      return candidate && inRange(candidate, distance(candidate)) ? candidate : null;
    }
    if (!from.fireAtWill) return null;
    let nearest: InternalSquad | null = null;
    let best = Infinity;
    for (const sq of this.squads) {
      if (sq.faction === from.faction || sq.evacuated || sq.aliveCount <= 0) continue;
      const d = distance(sq);
      if (d < best && inRange(sq, d)) {
        nearest = sq;
        best = d;
      }
    }
    return nearest;
  }

  private findBestRangedTarget(
    from: InternalSquad,
    minRange: number,
    maxRange: number,
  ): InternalSquad | null {
    let best: InternalSquad | null = null;
    let bestScore = Infinity;

    for (const sq of this.squads) {
      if (sq.faction === from.faction || sq.evacuated || sq.aliveCount <= 0) continue;
      const d = hypot(sq.centerX - from.centerX, sq.centerZ - from.centerZ);
      if (d < minRange || d > maxRange) continue;

      let score = d;
      if (sq.orderState === 'ROUTED') score += 20;
      if (
        (from.unitType === 'ming_matchlock' || from.unitType === 'ming_wagon_artillery') &&
        sq.unitType === 'laterjin_heavy_melee'
      ) {
        score -= from.unitType === 'ming_wagon_artillery' ? 14 : 9;
      }
      if (from.faction === 'laterjin' && from.aiTargetSquadId && sq.id === from.aiTargetSquadId) {
        score -= 7;
      }

      if (score < bestScore) {
        bestScore = score;
        best = sq;
      }
    }
    return best;
  }

  private findNearestEnemySoldier(
    self: InternalSoldier,
    maxRange: number,
  ): { enemy: InternalSoldier | null; dist: number } {
    if (this.separationBodiesBuffer.length === this.soldiers.length && maxRange <= 32.0) {
      this.separationGrid.findNearestEnemyIndexInto(
        self.x,
        self.z,
        self.faction,
        maxRange,
        this.separationBodiesBuffer,
        this.nearestIndexScratch,
      );
      const foundIdx = this.nearestIndexScratch.index;
      if (foundIdx >= 0 && foundIdx < this.soldiers.length) {
        const enemy = this.soldiers[foundIdx];
        if (enemy.alive && enemy.faction !== self.faction) {
          this.findEnemyOutScratch.enemy = enemy;
          this.findEnemyOutScratch.dist = this.nearestIndexScratch.dist;
          return this.findEnemyOutScratch;
        }
      }
      this.findEnemyOutScratch.enemy = null;
      this.findEnemyOutScratch.dist = Infinity;
      return this.findEnemyOutScratch;
    }

    let best: InternalSoldier | null = null;
    let bestDistSq = maxRange * maxRange;
    for (let i = 0; i < this.soldiers.length; i++) {
      const other = this.soldiers[i];
      if (!other.alive || other.faction === self.faction || other.squadRef.evacuated) continue;
      const dx = other.x - self.x;
      const dz = other.z - self.z;
      if (Math.abs(dx) > maxRange || Math.abs(dz) > maxRange) continue;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = other;
      }
    }
    this.findEnemyOutScratch.enemy = best;
    this.findEnemyOutScratch.dist = best ? Math.sqrt(bestDistSq) : Infinity;
    return this.findEnemyOutScratch;
  }

  private nextRand(): number {
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return this.rngState / 0x100000000;
  }
}

function dampUpperYaw(current: number, target: number, dt: number): number {
  const diff = normalizeAngle(target - current);
  return normalizeAngle(current + diff * (1 - Math.exp(-8.5 * dt)));
}
