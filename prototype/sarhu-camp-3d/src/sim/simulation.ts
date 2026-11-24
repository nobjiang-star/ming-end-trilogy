/**
 * 模块：simulation（ADR-021 / ADR-022 360x360 七兵种步骑大军团纯 TS RTS 仿真引擎）
 * 职责：
 *  1. 玩家北岸千人先锋 9 队（1,000 人/骑 @ scaleRatio=1.0；500 人/骑 @ scaleRatio=0.5）
 *     + 浑河/苏子河半渡与萨尔浒山南岸大营 3 队（240 @ 1.0；120 @ 0.5）
 *     + 后金八旗 6->10 队（1,160 @ 1.0；580 @ 0.5）；
 *  2. O(1) 空间哈希严格 1:1 索引对齐 + 整型避让 + 每 4 帧槽位重算分摊；
 *  3. 骑兵冲锋爆发（+16 伤害 & 士气剧震）、长枪正面 2.2x 反骑、刀牌 0.62 抗箭、
 *     鸟铳 44m 射程（Stage4 狂风起沙 -32% 装填/命中）与入夜「明兵举火」暗射 +28%；
 *  4. 支持右键拖拽拉阵型线（issueMoveLine）与全选先锋（selectAllMingSquads）。
 */
import {
  WORLD,
  isCavalryUnit,
  isInCampZone,
  isInForestZone,
  isInRiverFord,
  isOnJilinCliff,
  isOnWithdrawalPath,
  sampleTerrainHeight,
  sampleTerrainSlope,
  smoothStep,
  type BattleEvent,
  type BattleOutcome,
  type BattleRating,
  type DispatchReport,
  type Faction,
  type FormationShape,
  type OrderState,
  type SimulationState,
  type SoldierAnimState,
  type SoldierSnapshot,
  type SquadCommand,
  type SquadSnapshot,
  type TacticalObjective,
  type UnitType,
  type Vec2,
} from '../shared/contracts';
import { DISPATCH_TIMELINE } from '../shared/dispatches';
import {
  INITIAL_JIN_SQUADS,
  LaterJinAIController,
  REINFORCEMENT_WAVES,
  type AiSquadDirective,
  type AiSquadView,
  type JinSquadSpawnSpec,
} from './aiController';
import {
  SpatialSeparationGrid,
  clamp,
  computeFormationSlots,
  computeLineFormationTargets,
  computeMultiSquadTargets,
  computeSquadCohesion,
  computeTerrainSpeedFactor,
  computeUnstuckNudgeInto,
  fastIsInForest,
  fastSampleSlope,
  hypot,
  lerpAngle,
  normalizeAngle,
  nudgeToSafeTerrain,
  resolvePalisadeCollision,
  safeAtan2,
  steerAroundTerrain,
  type CohesionSample,
  type FormationSlot,
  type SeparationBody,
  type SquadMoveTarget,
} from './formations';

interface UnitProfile {
  maxHp: number;
  moveSpeed: number;
  meleeDamage: number;
  meleeInterval: number;
  meleeRange: number;
  rangedRange: number;
  rangedMinRange: number;
  frontMeleeDefense: number;
  holdMeleeDefense: number;
  arrowDefense: number;
}

const UNIT_PROFILES: Record<UnitType, UnitProfile> = {
  ming_spearman: {
    maxHp: 116,
    moveSpeed: 3.7,
    meleeDamage: 16.5,
    meleeInterval: 1.3,
    meleeRange: 2.55,
    rangedRange: 0,
    rangedMinRange: 0,
    frontMeleeDefense: 0.4,
    holdMeleeDefense: 0.56,
    arrowDefense: 0.16,
  },
  ming_shield_guard: {
    maxHp: 132,
    moveSpeed: 3.85,
    meleeDamage: 17.0,
    meleeInterval: 1.26,
    meleeRange: 2.1,
    rangedRange: 0,
    rangedMinRange: 0,
    frontMeleeDefense: 0.45,
    holdMeleeDefense: 0.6,
    arrowDefense: 0.62,
  },
  ming_matchlock: {
    maxHp: 78,
    moveSpeed: 3.45,
    meleeDamage: 7.5,
    meleeInterval: 1.55,
    meleeRange: 1.7,
    rangedRange: 44.0,
    rangedMinRange: 6.0,
    frontMeleeDefense: 0.08,
    holdMeleeDefense: 0.16,
    arrowDefense: 0.1,
  },
  ming_cavalry: {
    maxHp: 156,
    moveSpeed: 7.6,
    meleeDamage: 21.5,
    meleeInterval: 1.18,
    meleeRange: 2.65,
    rangedRange: 0,
    rangedMinRange: 0,
    frontMeleeDefense: 0.22,
    holdMeleeDefense: 0.3,
    arrowDefense: 0.18,
  },
  laterjin_archer: {
    maxHp: 96,
    moveSpeed: 4.35,
    meleeDamage: 15.5,
    meleeInterval: 1.25,
    meleeRange: 2.0,
    rangedRange: 31.0,
    rangedMinRange: 6.5,
    frontMeleeDefense: 0.18,
    holdMeleeDefense: 0.28,
    arrowDefense: 0.14,
  },
  laterjin_heavy_melee: {
    maxHp: 148,
    moveSpeed: 3.4,
    meleeDamage: 22.5,
    meleeInterval: 1.32,
    meleeRange: 2.25,
    rangedRange: 0,
    rangedMinRange: 0,
    frontMeleeDefense: 0.46,
    holdMeleeDefense: 0.56,
    arrowDefense: 0.36,
  },
  laterjin_cavalry: {
    maxHp: 150,
    moveSpeed: 8.1,
    meleeDamage: 21.0,
    meleeInterval: 1.18,
    meleeRange: 2.65,
    rangedRange: 24.0,
    rangedMinRange: 7.5,
    frontMeleeDefense: 0.2,
    holdMeleeDefense: 0.28,
    arrowDefense: 0.16,
  },
};

interface InternalSoldier {
  id: string;
  squadId: string;
  squadRef: InternalSquad;
  faction: Faction;
  unitType: UnitType;
  isCavalry: boolean;
  x: number;
  y: number;
  z: number;
  facing: number;
  alive: boolean;
  hp: number;
  maxHp: number;
  slotX: number;
  slotZ: number;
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
  fireAnimTimer: number;
  aimAnimTimer: number;
  stuckTimer: number;
  routAngleOffset: number;
  hitRecoil: number;
  knockVx: number;
  knockVz: number;
}

interface InternalSquad {
  id: string;
  name: string;
  faction: Faction;
  unitType: UnitType;
  isCavalry: boolean;
  command: SquadCommand;
  formationShape: FormationShape;
  customCols: number | null;
  attackTargetSquadId: string | null;
  fireAtWill: boolean;
  chargeReadyRatio: number;
  chargeSurgeTimer: number;
  orderState: OrderState;
  morale: number;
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
  withdrawWaypointIdx: number;
  timeSinceDamage: number;
  flankPressureThisStep: number;
  meleeRatio: number;
  clashEventCooldown: number;
  chargeEventCooldown: number;
  aiPreferMelee: boolean;
  aiTargetSquadId: string | null;
  isVanguardPlayer: boolean;
  slotUpdateTick: number;
  members: InternalSoldier[];
}

interface PendingVolleyImpact {
  remainingSec: number;
  kind: 'matchlock' | 'arrow';
  attackerSquadId: string;
  attackerFaction: Faction;
  attackerX: number;
  attackerY: number;
  attackerZ: number;
  targetSquadId: string;
  shooterCount: number;
}

const MATCHLOCK_RELOAD_SEC = 7.5;
const JIN_ARCHER_COOLDOWN_SEC = 3.85;
const JIN_CAVALRY_BOW_COOLDOWN_SEC = 4.65;
const ROUT_RALLY_THRESHOLD = 30;
const CHARGE_SPEED_RATIO_THRESHOLD = 0.65;
const CHARGE_BONUS_DAMAGE = 16.0;
const SPEARMAN_ANTI_CAV_MULT = 2.2;
const MATCHLOCK_HEAVY_PEN = 1.35;
const CAV_CHARGE_EVENT_CD = 8.0;

export class BattleSimulation {
  private readonly dispatchSource: DispatchReport[];
  private readonly ai = new LaterJinAIController();
  private readonly separationGrid = new SpatialSeparationGrid();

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
  private battleStage = 2;
  private jilinReinforcementTriggered = false;
  private obj1Done = false;
  private obj2Done = false;
  private forceWave3 = false;
  private objectiveText = '目标一：率先锋东仰吉林崖，挫败前哨后金二队或歼敌 35%';
  private windSandIntensity = 0;
  private nightTorchIntensity = 0;

  private readonly squads: InternalSquad[] = [];
  private readonly squadMap = new Map<string, InternalSquad>();
  private readonly soldiers: InternalSoldier[] = [];
  private readonly pendingImpacts: PendingVolleyImpact[] = [];
  private readonly triggeredReports: DispatchReport[] = [];
  private readonly triggeredReportIds = new Set<string>();
  private readonly frameEvents: BattleEvent[] = [];

  // 可复用零 GC 缓冲
  private readonly aliveSqSoldiersScratch: InternalSoldier[] = [];
  private readonly formationSlotsScratch: FormationSlot[] = [];
  private readonly separationBodiesBuffer: SeparationBody[] = [];
  private readonly cohesionSamplesScratch: CohesionSample[] = [];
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

  private rngState = 16190301;

  constructor(dispatches?: DispatchReport[], scaleRatio = 1.0) {
    const source = dispatches && dispatches.length > 0 ? dispatches : DISPATCH_TIMELINE;
    this.dispatchSource = [...source].sort((a, b) => a.timeSec - b.timeSec);
    this.reset(scaleRatio);
  }

  public getScaleRatio(): number {
    return this.scaleRatio;
  }

  public reset(scaleRatio?: number): void {
    if (scaleRatio !== undefined) {
      this.scaleRatio = clamp(scaleRatio, 0.25, 1.0);
    }

    this.timeSec = 0;
    this.paused = false;
    this.outcome = 'ONGOING';
    this.evacuatedSoldiers = 0;
    this.evacuatedSquads = 0;
    this.mingInitial = 0;
    this.halfCrossingInitial = 0;
    this.jinInitial = 0;
    this.wave1InitialJin = 0;
    this.totalExpectedJin = 0;
    this.jinKills = 0;
    this.waveIndex = 1;
    this.battleStage = 2;
    this.jilinReinforcementTriggered = false;
    this.obj1Done = false;
    this.obj2Done = false;
    this.forceWave3 = false;
    this.objectiveText = '目标一：率先锋东仰吉林崖，挫败前哨后金二队或歼敌 35%';
    this.windSandIntensity = 0;
    this.nightTorchIntensity = 0;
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

    this.ai.reset(this.scaleRatio);
    this.spawnInitialForces();
    this.wave1InitialJin = this.jinInitial;
    let extraJin = 0;
    for (const w of REINFORCEMENT_WAVES) {
      extraJin += Math.max(12, Math.round(w.spec.count * this.scaleRatio));
    }
    this.totalExpectedJin = this.wave1InitialJin + extraJin;
    this.processDispatches();
  }

  public togglePause(): void {
    this.paused = !this.paused;
  }

  public setPaused(p: boolean): void {
    this.paused = p;
  }

  public selectAllMingSquads(): void {
    for (const sq of this.squads) {
      sq.selected =
        sq.faction === 'ming' && sq.isVanguardPlayer && !sq.evacuated && sq.aliveCount > 0;
    }
  }

  public selectSquads(ids: readonly string[], additive = false): void {
    const idSet = new Set(ids);
    for (const sq of this.squads) {
      if (sq.faction !== 'ming' || !sq.isVanguardPlayer || sq.evacuated || sq.aliveCount <= 0) {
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
      if (sq.faction !== 'ming' || !sq.isVanguardPlayer || sq.evacuated || sq.aliveCount <= 0) {
        continue;
      }
      const centerDist = hypot(sq.centerX - worldX, sq.centerZ - worldZ);
      let effectiveDist = centerDist <= 14.5 ? centerDist : Infinity;

      for (const s of sq.members) {
        if (!s.alive) continue;
        const d = hypot(s.x - worldX, s.z - worldZ);
        if (d <= 3.5 && d < effectiveDist) effectiveDist = d;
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
      if (sq.faction !== 'ming' || !sq.isVanguardPlayer || sq.evacuated || sq.aliveCount <= 0) {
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
      let effectiveDist = centerDist <= 15.5 ? centerDist : Infinity;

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

    return bestSquad ? this.toSquadSnapshot(bestSquad) : null;
  }

  public issueMove(worldX: number, worldZ: number, facing?: number): void {
    if (Number.isNaN(worldX) || Number.isNaN(worldZ)) return;
    const obeying = this.collectObeyingSelectedMingSquads();
    if (obeying.length === 0) return;

    for (const sq of obeying) {
      sq.attackTargetSquadId = null;
      sq.customCols = null;
    }

    const centers: Vec2[] = obeying.map((sq) => ({ x: sq.centerX, z: sq.centerZ }));
    const targets = computeMultiSquadTargets(centers, worldX, worldZ, facing);
    this.applyMoveTargets(obeying, targets);
  }

  public issueMoveLine(startWorld: Vec2, endWorld: Vec2): void {
    const obeying = this.collectObeyingSelectedMingSquads();
    if (obeying.length === 0) return;
    for (const sq of obeying) {
      sq.attackTargetSquadId = null;
    }
    const singleSpacing = obeying.length === 1 && obeying[0].isCavalry ? 2.2 : 1.38;
    const centers: Vec2[] = obeying.map((sq) => ({ x: sq.centerX, z: sq.centerZ }));
    const targets = computeLineFormationTargets(centers, startWorld, endWorld, singleSpacing);
    this.applyMoveTargets(obeying, targets);
  }

  private applyMoveTargets(obeying: InternalSquad[], targets: SquadMoveTarget[]): void {
    const count = Math.min(obeying.length, targets.length);
    for (let i = 0; i < count; i++) {
      const sq = obeying[i];
      const tgt = targets[i];
      sq.command = 'MOVE';
      sq.targetX = tgt.x;
      sq.targetZ = tgt.z;
      sq.facing = tgt.facing;
      if (tgt.customCols !== undefined) {
        sq.customCols = tgt.customCols;
        if (sq.formationShape === 'special') sq.formationShape = 'line';
      } else {
        sq.customCols = null;
      }
      sq.withdrawWaypointIdx = 0;
      sq.slotUpdateTick = 0;

      this.frameEvents.push({
        type: 'command_issued',
        x: tgt.x,
        y: sampleTerrainHeight(tgt.x, tgt.z),
        z: tgt.z,
        faction: 'ming',
        command: 'MOVE',
        squadId: sq.id,
      });
    }
  }

  public issueAttackSquad(targetSquadId: string, forceCharge = false): void {
    const tgt = this.squadMap.get(targetSquadId);
    if (!tgt || tgt.faction !== 'laterjin' || tgt.evacuated || tgt.aliveCount <= 0) return;

    const obeying = this.collectObeyingSelectedMingSquads();
    if (obeying.length === 0) return;

    for (const sq of obeying) {
      sq.attackTargetSquadId = targetSquadId;
      sq.slotUpdateTick = 0;
      sq.command = forceCharge || sq.isCavalry ? 'CHARGE' : 'ATTACK';
      if (sq.command === 'CHARGE') {
        sq.chargeSurgeTimer = 5.5;
      }
      const dx = tgt.centerX - sq.centerX;
      const dz = tgt.centerZ - sq.centerZ;
      sq.facing = safeAtan2(dx, dz, sq.facing);

      if (sq.unitType === 'ming_matchlock') {
        const d = hypot(dx, dz);
        if (d <= 39.0) {
          sq.targetX = sq.centerX;
          sq.targetZ = sq.centerZ;
        } else {
          const ratio = (d - 35.0) / Math.max(1, d);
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
    const obeying = this.collectObeyingSelectedMingSquads();
    if (obeying.length === 0) return;
    for (const sq of obeying) {
      sq.formationShape = shape;
      sq.customCols = null;
      sq.slotUpdateTick = 0;
    }
  }

  public toggleFireAtWill(): boolean {
    const selected = this.collectObeyingSelectedMingSquads().filter(
      (s) => s.unitType === 'ming_matchlock',
    );
    if (selected.length === 0) return true;
    const next = !selected.every((s) => s.fireAtWill);
    for (const sq of selected) {
      sq.fireAtWill = next;
    }
    return next;
  }

  public issueCommand(cmd: SquadCommand): void {
    const obeying = this.collectObeyingSelectedMingSquads();
    if (obeying.length === 0) return;

    for (const sq of obeying) {
      sq.slotUpdateTick = 0;
      if (cmd === 'HOLD_FORMATION') {
        sq.attackTargetSquadId = null;
        sq.command = 'HOLD_FORMATION';
        sq.targetX = sq.centerX;
        sq.targetZ = sq.centerZ;
        const threat = this.findNearestEnemySquad(sq, 90);
        if (threat) {
          sq.facing = safeAtan2(threat.centerX - sq.centerX, threat.centerZ - sq.centerZ, sq.facing);
        }
      } else if (cmd === 'STOP') {
        sq.attackTargetSquadId = null;
        sq.command = 'STOP';
        sq.targetX = sq.centerX;
        sq.targetZ = sq.centerZ;
      } else if (cmd === 'MOVE') {
        sq.attackTargetSquadId = null;
        sq.command = 'MOVE';
      } else if (cmd === 'ATTACK' || cmd === 'CHARGE') {
        const curTgt = sq.attackTargetSquadId ? this.squadMap.get(sq.attackTargetSquadId) : null;
        const threat =
          curTgt && !curTgt.evacuated && curTgt.aliveCount > 0
            ? curTgt
            : this.findNearestEnemySquad(sq, 150);
        if (threat) {
          sq.attackTargetSquadId = threat.id;
          sq.command = cmd;
          if (cmd === 'CHARGE') sq.chargeSurgeTimer = 5.5;
          sq.facing = safeAtan2(threat.centerX - sq.centerX, threat.centerZ - sq.centerZ, sq.facing);
          if (sq.unitType === 'ming_matchlock' && hypot(threat.centerX - sq.centerX, threat.centerZ - sq.centerZ) <= 39) {
            sq.targetX = sq.centerX;
            sq.targetZ = sq.centerZ;
          } else {
            sq.targetX = threat.centerX;
            sq.targetZ = threat.centerZ;
          }
        } else {
          sq.command = 'MOVE';
        }
      } else if (cmd === 'WITHDRAW') {
        sq.attackTargetSquadId = null;
        sq.command = 'WITHDRAW';
        const wpIdx = this.pickEntryWithdrawalWaypoint(sq.centerX, sq.centerZ);
        sq.withdrawWaypointIdx = wpIdx;
        const wp = WORLD.withdrawalWaypoints[wpIdx];
        sq.targetX = wp.x;
        sq.targetZ = wp.z;
        sq.facing = safeAtan2(wp.x - sq.centerX, wp.z - sq.centerZ, sq.facing);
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

  public step(dt: number): SimulationState {
    this.frameEvents.length = 0;
    const safeDt = Number.isNaN(dt) || !Number.isFinite(dt) ? 0 : clamp(dt, 0, 0.05);

    if (this.paused || this.outcome !== 'ONGOING' || safeDt <= 0) {
      return this.getState();
    }

    this.timeSec += safeDt;

    // 评估目标 1（破敌前哨）与动态触发第 2 波援军
    const obj1KillTarget = Math.max(1, Math.ceil(this.wave1InitialJin * 0.35));
    let defeatedInitJin = 0;
    let vanguardAliveNow = 0;
    let curJinAlive = 0;
    for (let i = 0; i < this.squads.length; i++) {
      const sq = this.squads[i];
      if (sq.faction === 'ming' && sq.isVanguardPlayer && !sq.evacuated) {
        vanguardAliveNow += sq.aliveCount;
      } else if (sq.faction === 'laterjin') {
        curJinAlive += sq.aliveCount;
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
      ((this.timeSec >= 115 && vanguardRatio >= 0.45) || this.jinKills >= obj2KillTarget)
    ) {
      this.obj2Done = true;
    }

    if (!this.jilinReinforcementTriggered) {
      if (this.timeSec >= 45) {
        this.jilinReinforcementTriggered = true;
      } else {
        for (const sq of this.squads) {
          if (sq.faction === 'ming' && sq.isVanguardPlayer && !sq.evacuated && sq.aliveCount > 0) {
            if (
              hypot(sq.centerX - WORLD.jilinCliffCenter.x, sq.centerZ - WORLD.jilinCliffCenter.z) <=
              50
            ) {
              this.jilinReinforcementTriggered = true;
              break;
            }
          }
        }
      }
    }

    if (this.jilinReinforcementTriggered && this.waveIndex < 3 && curJinAlive <= 4) {
      this.forceWave3 = true;
    }

    if (this.timeSec >= 140) {
      this.battleStage = 5;
      this.objectiveText = '目标三：八旗合围！击溃在场八旗主力（破围）或按 R 撤出 30% 西渡抚顺关';
    } else if (this.timeSec >= 115) {
      this.battleStage = 4;
      this.objectiveText = '目标三：入夜「明兵举火」萨尔浒营覆灭！防暗箭攒射，择机破围或按 R 西渡';
    } else if (this.timeSec >= 85) {
      this.battleStage = 4;
      this.objectiveText = '目标二：狂风起沙削弱鸟铳，努尔哈赤六旗扑向南岸！稳阵抗敌至 115s';
    } else if (this.jilinReinforcementTriggered) {
      this.battleStage = 3;
      this.objectiveText = '目标二：正东二旗援军驰上吉林崖！H 守阵拒骑、Z 变阵协同破敌';
    } else {
      this.battleStage = 2;
      this.objectiveText = '目标一：东仰吉林崖，击溃前哨 2 队或歼敌 35%（触发先锋士气振奋）';
    }

    this.windSandIntensity = smoothStep(85, 98, this.timeSec);
    this.nightTorchIntensity = smoothStep(115, 130, this.timeSec);

    this.processDispatches();
    this.updateAI(safeDt);
    this.updateSquadNavigationAndEvac(safeDt);
    this.updatePendingImpacts(safeDt);
    this.updateSoldiersMovement(safeDt);
    this.updateRangedCombat(safeDt);
    this.updateMeleeCombat(safeDt);
    this.updateMoraleAndOrder(safeDt);
    this.refreshSquadStats();
    this.evaluateOutcome();

    return this.getState();
  }

  private writeSquadSnapshotInto(sq: InternalSquad, target?: SquadSnapshot): SquadSnapshot {
    const out: SquadSnapshot = target ?? ({} as SquadSnapshot);
    out.id = sq.id;
    out.name = sq.name;
    out.faction = sq.faction;
    out.unitType = sq.unitType;
    out.isCavalry = sq.isCavalry;
    out.command = sq.command;
    out.formationShape = sq.formationShape;
    out.customCols = sq.customCols;
    out.attackTargetSquadId = sq.attackTargetSquadId;
    out.fireAtWill = sq.fireAtWill;
    out.chargeReadyRatio = sq.isCavalry ? clamp(sq.chargeReadyRatio, 0, 1) : 0;
    out.orderState = sq.orderState;
    out.morale = Math.round(sq.morale * 10) * 0.1;
    out.cohesion = Math.round(sq.cohesion * 100) * 0.01;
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
    out.volleyReady = sq.unitType === 'ming_matchlock' ? clamp(sq.volleyReady, 0, 1) : 0;
    out.isVanguardPlayer = sq.isVanguardPlayer;
    return out;
  }

  private toSquadSnapshot(sq: InternalSquad): SquadSnapshot {
    return this.writeSquadSnapshotInto(sq);
  }

  public getState(): SimulationState {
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
      sWrite++;
    }
    this.soldiersOutCache.length = sWrite;

    const obj1KillTarget = Math.max(1, Math.ceil(this.wave1InitialJin * 0.35));
    const obj2KillTarget = Math.max(1, Math.ceil(this.totalExpectedJin * 0.45));
    const evacRatio = this.evacuatedSoldiers / Math.max(1, this.mingInitial);

    const o1 = this.objectivesCache[0];
    o1.title = '破敌前哨';
    o1.detail = `击溃 2 支先头后金或歼敌 ${obj1KillTarget}（先锋士气+12）`;
    o1.status = this.obj1Done
      ? 'done'
      : this.outcome === 'OVERRUN'
        ? 'failed'
        : 'active';
    o1.progressText = this.obj1Done
      ? '已达成'
      : `${Math.min(2, defeatedInitJin)}/2队 · ${Math.min(this.jinKills, obj1KillTarget)}/${obj1KillTarget}歼敌`;

    const o2 = this.objectivesCache[1];
    o2.title = '狂风稳阵';
    o2.detail = `115s 时存留 ≥45% 先锋或总歼敌 ${obj2KillTarget}`;
    o2.status = this.obj2Done
      ? 'done'
      : this.outcome === 'OVERRUN' || (this.timeSec >= 140 && !this.obj2Done && mingAlive / Math.max(1, this.mingInitial) < 0.45)
        ? 'failed'
        : 'active';
    o2.progressText = this.obj2Done
      ? '已达成'
      : `${Math.min(115, Math.floor(this.timeSec))}/115s · ${Math.min(this.jinKills, obj2KillTarget)}/${obj2KillTarget}`;

    const o3 = this.objectivesCache[2];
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
    let battleRating: BattleRating = '丙';
    if (
      doneCount >= 3 ||
      (this.outcome === 'TACTICAL_BREAKTHROUGH' && doneCount >= 2) ||
      (doneCount >= 2 && preservedRatio >= 0.45)
    ) {
      battleRating = '甲';
    } else if (doneCount >= 2 || evacRatio >= 0.3 || this.jinKills >= obj2KillTarget) {
      battleRating = '乙';
    }

    return {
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
      objectiveText: this.objectiveText,
      windSandIntensity: this.windSandIntensity,
      nightTorchIntensity: this.nightTorchIntensity,
      scaleRatio: this.scaleRatio,
      objectives: this.objectivesCache,
      battleRating,
      squads: this.squadsOutCache,
      soldiers: this.soldiersOutCache,
      reports: [...this.triggeredReports],
      events: [...this.frameEvents],
    };
  }

  // ==================== 初始部署 ====================

  private scaledCount(baseCount: number): number {
    return Math.max(10, Math.round(baseCount * this.scaleRatio));
  }

  private spawnInitialForces(): void {
    // 1. 玩家可指挥的东半岛先锋战阵（9 队 = 1,000 @ 1.0 | 501 @ 0.5 | 251 @ 0.25），避开河岸陡崖直指界藩吉林崖
    this.createSquad('ming-spear-1', '步营·前锋长枪左营', 'ming', 'ming_spearman', this.scaledCount(130), 58, -12, 1.88, 'HOLD_FORMATION', 0, true);
    this.createSquad('ming-spear-2', '步营·中坚长枪正营', 'ming', 'ming_spearman', this.scaledCount(130), 60, -2, 1.92, 'HOLD_FORMATION', 0, true);
    this.createSquad('ming-spear-3', '步营·前锋长枪右营', 'ming', 'ming_spearman', this.scaledCount(130), 60, 10, 1.96, 'HOLD_FORMATION', 0, true);

    this.createSquad('ming-shield-1', '步营·藤牌刀盾左营', 'ming', 'ming_shield_guard', this.scaledCount(120), 50, -8, 1.90, 'HOLD_FORMATION', 0, true);
    this.createSquad('ming-shield-2', '步营·藤牌刀盾右营', 'ming', 'ming_shield_guard', this.scaledCount(120), 48, 3, 1.94, 'HOLD_FORMATION', 0, true);

    this.createSquad('ming-fire-1', '步营·火绳鸟铳左营', 'ming', 'ming_matchlock', this.scaledCount(105), 42, -2, 1.92, 'HOLD_FORMATION', 0.9, true);
    this.createSquad('ming-fire-2', '车营·偏厢火铳右营', 'ming', 'ming_matchlock', this.scaledCount(105), 40, 4, 1.94, 'HOLD_FORMATION', 0.9, true);

    this.createSquad('ming-cav-1', '骑营·王宣宣大精骑', 'ming', 'ming_cavalry', this.scaledCount(80), 64, -12, 1.88, 'HOLD_FORMATION', 0, true);
    this.createSquad('ming-cav-2', '骑营·赵梦麟延绥骑', 'ming', 'ming_cavalry', this.scaledCount(80), 56, 20, 1.98, 'HOLD_FORMATION', 0, true);

    // 2. 苏子河交汇浅滩半渡友军 & 西南萨尔浒山大营（3 队 = 240 @ 1.0 | 120 @ 0.5）
    this.createSquad('ming-half-north', '苏子河半渡后继步营', 'ming', 'ming_spearman', this.scaledCount(80), 14, 14, 1.15, 'MOVE', 0, false, 36, -2);
    this.createSquad('ming-half-south', '河西涉渡车步营', 'ming', 'ming_matchlock', this.scaledCount(80), -18, 16, 1.35, 'MOVE', 0.35, false, 20, 12);
    this.createSquad('ming-sarhu-camp', '萨尔浒山南岸大营', 'ming', 'ming_shield_guard', this.scaledCount(80), -34, 102, 2.15, 'HOLD_FORMATION', 0, false);

    // 3. 后金八旗初始 6 支大军（520 @ 1.0 | 260 @ 0.5）
    for (const spec of INITIAL_JIN_SQUADS) {
      this.spawnJinSquad({
        ...spec,
        count: this.scaledCount(spec.count),
      });
    }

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
  ): void {
    const safeCenter = nudgeToSafeTerrain(x, z, 0.8);
    const centerY = sampleTerrainHeight(safeCenter.x, safeCenter.z);
    const slope = sampleTerrainSlope(safeCenter.x, safeCenter.z);
    const inForest = isInForestZone(safeCenter.x, safeCenter.z);
    const inFord = isInRiverFord(safeCenter.x, safeCenter.z);
    const safeFacing = normalizeAngle(facing);
    const isCav = isCavalryUnit(unitType);

    const squad: InternalSquad = {
      id,
      name,
      faction,
      unitType,
      isCavalry: isCav,
      command,
      formationShape: 'line',
      customCols: null,
      attackTargetSquadId: null,
      fireAtWill: true,
      chargeReadyRatio: isCav ? 1 : 0,
      chargeSurgeTimer: 0,
      orderState: 'STEADY',
      morale: faction === 'ming' ? 88 : 86,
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
      volleyCooldown: 1.4 + this.nextRand() * 1.4,
      withdrawWaypointIdx: 0,
      timeSinceDamage: 10,
      flankPressureThisStep: 0,
      meleeRatio: 0,
      clashEventCooldown: 0,
      chargeEventCooldown: 0,
      aiPreferMelee: unitType === 'laterjin_heavy_melee',
      aiTargetSquadId: null,
      isVanguardPlayer: faction === 'ming' && isVanguardPlayer,
      slotUpdateTick: this.squads.length & 3,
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
        orderState: 'STEADY',
        slope,
        inForest,
      },
      this.formationSlotsScratch,
    );

    const profile = UNIT_PROFILES[unitType];
    const braceInit =
      (unitType === 'ming_spearman' || unitType === 'ming_shield_guard') &&
      command === 'HOLD_FORMATION';

    for (let i = 0; i < count; i++) {
      const slot = this.formationSlotsScratch[i];
      const sy = sampleTerrainHeight(slot.x, slot.z);
      const soldier: InternalSoldier = {
        id: `${id}-s${i + 1}`,
        squadId: id,
        squadRef: squad,
        faction,
        unitType,
        isCavalry: isCav,
        x: slot.x,
        y: sy,
        z: slot.z,
        facing: safeFacing,
        alive: true,
        hp: faction === 'ming' && !isVanguardPlayer ? profile.maxHp * 0.52 : profile.maxHp,
        maxHp: profile.maxHp,
        slotX: slot.x,
        slotZ: slot.z,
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
        meleeCooldown: this.nextRand() * 0.4,
        fireAnimTimer: 0,
        aimAnimTimer: 0,
        stuckTimer: 0,
        routAngleOffset: (this.nextRand() - 0.5) * 0.85,
        hitRecoil: 0,
        knockVx: 0,
        knockVz: 0,
      };
      this.soldiers.push(soldier);
      squad.members.push(soldier);
    }
  }

  // ==================== 战报与 AI ====================

  private processDispatches(): void {
    for (const report of this.dispatchSource) {
      const triggered =
        report.id === 'disp-020-flashpoint2'
          ? this.jilinReinforcementTriggered
          : this.timeSec >= report.timeSec;
      if (triggered && !this.triggeredReportIds.has(report.id)) {
        this.triggeredReportIds.add(report.id);
        this.triggeredReports.push(report);
        const c = WORLD.vanguardCenter;
        this.frameEvents.push({
          type: 'report_added',
          x: c.x,
          y: sampleTerrainHeight(c.x, c.z),
          z: c.z,
        });
      }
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
    }

    const result = this.ai.update(
      dt,
      this.timeSec,
      this.aiViewsCache,
      this.jilinReinforcementTriggered,
      this.forceWave3,
    );
    this.waveIndex = result.waveIndex;

    for (const spec of result.newSpawns) {
      this.spawnJinSquad(spec);
    }

    for (const [id, dir] of result.directives.entries()) {
      const sq = this.squadMap.get(id);
      if (!sq || sq.evacuated || sq.aliveCount <= 0 || sq.orderState === 'ROUTED') continue;
      this.applyDirective(sq, dir);
    }
  }

  private applyDirective(sq: InternalSquad, dir: AiSquadDirective): void {
    sq.command = dir.command;
    sq.targetX = dir.targetX;
    sq.targetZ = dir.targetZ;
    sq.facing = dir.facing;
    sq.aiPreferMelee = dir.preferMelee;
    sq.aiTargetSquadId = dir.targetSquadId;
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
      if (sq.chargeSurgeTimer > 0) {
        sq.chargeSurgeTimer = Math.max(0, sq.chargeSurgeTimer - dt);
      }

      if (sq.faction === 'ming' && sq.orderState !== 'ROUTED') {
        if (sq.attackTargetSquadId) {
          const tgt = this.squadMap.get(sq.attackTargetSquadId);
          if (!tgt || tgt.evacuated || tgt.aliveCount <= 0) {
            sq.attackTargetSquadId = null;
            sq.command = 'HOLD_FORMATION';
            sq.targetX = sq.centerX;
            sq.targetZ = sq.centerZ;
            const near = this.findNearestEnemySquad(sq, 90);
            if (near) {
              sq.facing = safeAtan2(near.centerX - sq.centerX, near.centerZ - sq.centerZ, sq.facing);
            }
          } else {
            const dx = tgt.centerX - sq.centerX;
            const dz = tgt.centerZ - sq.centerZ;
            const d = hypot(dx, dz);
            sq.facing = safeAtan2(dx, dz, sq.facing);
            if (sq.unitType === 'ming_matchlock') {
              const effMax = isOnJilinCliff(sq.centerX, sq.centerZ) ? 50.0 : 41.0;
              if (d <= effMax - 2.0) {
                sq.targetX = sq.centerX;
                sq.targetZ = sq.centerZ;
              } else {
                const ratio = (d - (effMax - 5.0)) / Math.max(1, d);
                sq.targetX = sq.centerX + dx * ratio;
                sq.targetZ = sq.centerZ + dz * ratio;
              }
            } else {
              sq.targetX = tgt.centerX;
              sq.targetZ = tgt.centerZ;
            }
          }
        } else if (sq.command === 'MOVE') {
          const distToDest = hypot(sq.targetX - sq.centerX, sq.targetZ - sq.centerZ);
          if (distToDest <= 1.45) {
            sq.command = 'HOLD_FORMATION';
            sq.targetX = sq.centerX;
            sq.targetZ = sq.centerZ;
            const near = this.findNearestEnemySquad(sq, 90);
            if (near) {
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
        if (hypot(sq.centerX - evac.x, sq.centerZ - evac.z) <= evac.radius * 0.92 || inEvac >= halfAlive) {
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

  private updateSoldiersMovement(dt: number): void {
    // 1. 编队槽位计算（每 4 帧分摊，命令/生成帧立刻更新）
    for (let i = 0; i < this.squads.length; i++) {
      const sq = this.squads[i];
      if (sq.evacuated || sq.aliveCount <= 0) continue;

      if (sq.chargeEventCooldown > 0) {
        sq.chargeEventCooldown = Math.max(0, sq.chargeEventCooldown - dt);
      }

      const aliveList = this.collectAliveFromSquad(sq);
      if (aliveList.length === 0) continue;

      if (sq.orderState === 'ROUTED') {
        const threat = this.findNearestEnemySquad(sq, 110);
        const fleeAngle = threat
          ? safeAtan2(sq.centerX - threat.centerX, sq.centerZ - threat.centerZ, sq.facing)
          : sq.faction === 'ming'
            ? -2.35
            : 1.15;
        const homePt = sq.faction === 'ming' ? WORLD.evacZone : WORLD.eastReinforcePass;
        const homeAngle = safeAtan2(homePt.x - sq.centerX, homePt.z - sq.centerZ, fleeAngle);
        const blendedAngle = lerpAngle(fleeAngle, homeAngle, 0.45);
        sq.facing = blendedAngle;

        if ((sq.slotUpdateTick++ & 3) === 0) {
          for (let j = 0; j < aliveList.length; j++) {
            const s = aliveList[j];
            const a = normalizeAngle(blendedAngle + s.routAngleOffset);
            const goal = nudgeToSafeTerrain(s.x + Math.sin(a) * 18, s.z + Math.cos(a) * 18, 0.5);
            s.slotX = goal.x;
            s.slotZ = goal.z;
          }
        }
        continue;
      }

      if ((sq.slotUpdateTick++ & 3) === 0) {
        const steerPt = steerAroundTerrain(sq.centerX, sq.centerZ, sq.targetX, sq.targetZ);
        const distToSteer = hypot(steerPt.x - sq.centerX, steerPt.z - sq.centerZ);

        let anchorX = sq.targetX;
        let anchorZ = sq.targetZ;
        let moveFacing = sq.facing;

        if (
          sq.command === 'MOVE' ||
          sq.command === 'WITHDRAW' ||
          sq.command === 'ATTACK' ||
          sq.command === 'CHARGE'
        ) {
          if (distToSteer > 0.9) {
            const leadDist = Math.min(distToSteer, sq.isCavalry ? 9.0 : 5.8);
            const invDist = 1 / distToSteer;
            anchorX = sq.centerX + (steerPt.x - sq.centerX) * invDist * leadDist;
            anchorZ = sq.centerZ + (steerPt.z - sq.centerZ) * invDist * leadDist;
            if (distToSteer > 2.8) {
              moveFacing = safeAtan2(steerPt.x - sq.centerX, steerPt.z - sq.centerZ, sq.facing);
            }
          }
        }

        computeFormationSlots(
          {
            count: aliveList.length,
            centerX: anchorX,
            centerZ: anchorZ,
            facing: moveFacing,
            unitType: sq.unitType,
            command: sq.command,
            formationShape: sq.formationShape,
            customCols: sq.customCols,
            orderState: sq.orderState,
            slope: fastSampleSlope(anchorX, anchorZ),
            inForest: fastIsInForest(anchorX, anchorZ),
          },
          this.formationSlotsScratch,
        );

        for (let j = 0; j < aliveList.length; j++) {
          aliveList[j].slotX = this.formationSlotsScratch[j].x;
          aliveList[j].slotZ = this.formationSlotsScratch[j].z;
        }
      }
    }

    // 2. 构建严格 1:1 对齐的零 GC 空间哈希网格
    const nSoldiers = this.soldiers.length;
    if (this.separationBodiesBuffer.length !== nSoldiers) {
      this.separationBodiesBuffer.length = nSoldiers;
    }
    for (let i = 0; i < nSoldiers; i++) {
      const s = this.soldiers[i];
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
      }
    }
    this.separationGrid.build(this.separationBodiesBuffer);

    // 3. 单兵/单骑位置积分与贴地
    for (let i = 0; i < nSoldiers; i++) {
      const s = this.soldiers[i];
      const sq = s.squadRef;
      if (sq.evacuated) continue;

      if (!s.alive) {
        s.anim = 'dead';
        s.inMelee = false;
        s.speedRatio = 0;
        continue;
      }

      s.animTime += dt;
      if (s.fireAnimTimer > 0) s.fireAnimTimer = Math.max(0, s.fireAnimTimer - dt);
      if (s.aimAnimTimer > 0) s.aimAnimTimer = Math.max(0, s.aimAnimTimer - dt);
      if (s.chargeAnimTimer > 0) s.chargeAnimTimer = Math.max(0, s.chargeAnimTimer - dt);
      if (s.chargeMomentumTimer > 0) s.chargeMomentumTimer = Math.max(0, s.chargeMomentumTimer - dt);
      if (s.hitRecoil > 0) s.hitRecoil = Math.max(0, s.hitRecoil - dt * 3.8);
      if (s.knockVx !== 0 || s.knockVz !== 0) {
        const kDecay = Math.exp(-7.5 * dt);
        s.knockVx *= kDecay;
        s.knockVz *= kDecay;
        if (Math.abs(s.knockVx) < 0.03) s.knockVx = 0;
        if (Math.abs(s.knockVz) < 0.03) s.knockVz = 0;
      }

      const profile = UNIT_PROFILES[s.unitType];
      const prevX = s.x;
      const prevZ = s.z;

      const engageRadius = this.computeEngageRadius(sq, s.unitType);
      let nearbyEnemy: InternalSoldier | null = null;
      let nearbyDist = Infinity;
      if (engageRadius > 0) {
        const found = this.findNearestEnemySoldier(s, engageRadius);
        nearbyEnemy = found.enemy;
        nearbyDist = found.dist;
      }

      const wasInMelee = s.inMelee;
      s.inMelee = nearbyEnemy !== null && nearbyDist <= profile.meleeRange + 0.6;

      let goalX = s.slotX;
      let goalZ = s.slotZ;
      if (nearbyEnemy && sq.orderState !== 'ROUTED' && sq.command !== 'WITHDRAW') {
        const allowLockEnemy = !(
          s.isCavalry &&
          s.faction === 'laterjin' &&
          !sq.aiPreferMelee &&
          nearbyDist > 3.6
        );
        if (allowLockEnemy) {
          goalX = nearbyEnemy.x;
          goalZ = nearbyEnemy.z;
        }
      }

      const toGoalX = goalX - s.x;
      const toGoalZ = goalZ - s.z;
      const goalDist = hypot(toGoalX, toGoalZ);

      let dirX = 0;
      let dirZ = 0;
      if (nearbyEnemy && s.inMelee && goalDist <= profile.meleeRange * 0.85) {
        dirX = 0;
        dirZ = 0;
      } else if (goalDist > 0.25) {
        const pullScale = Math.min(1, goalDist / (s.isCavalry ? 2.2 : 1.4));
        const invGoalDist = 1 / goalDist;
        dirX = toGoalX * invGoalDist * pullScale;
        dirZ = toGoalZ * invGoalDist * pullScale;
      }

      this.separationGrid.computeSeparationForceInto(
        this.separationBodiesBuffer[i],
        this.separationBodiesBuffer,
        this.sepForceScratch,
      );
      const sepWeight = s.isCavalry ? 0.62 : 0.55;
      computeUnstuckNudgeInto(dirX, dirZ, s.stuckTimer, goalDist, i, this.unstuckScratch);

      const vx = dirX + this.sepForceScratch.x * sepWeight + this.unstuckScratch.x;
      const vz = dirZ + this.sepForceScratch.z * sepWeight + this.unstuckScratch.z;

      const speedFactor = computeTerrainSpeedFactor(
        s.x,
        s.z,
        s.slope,
        s.inForest,
        s.inFord,
        s.faction,
        s.unitType,
      );

      let stateSpeedMul = 1.0;
      if (sq.orderState === 'ROUTED') stateSpeedMul = 1.18;
      else if (sq.command === 'CHARGE') stateSpeedMul = s.isCavalry ? 1.24 : 1.18;
      else if (sq.command === 'WITHDRAW') stateSpeedMul = 1.04;
      else if (sq.command === 'HOLD_FORMATION' && !s.inMelee) stateSpeedMul = 0.86;

      if (sq.formationShape === 'dense' && sq.orderState !== 'ROUTED') stateSpeedMul *= 0.84;
      else if (sq.formationShape === 'special' && !s.isCavalry && sq.orderState !== 'ROUTED') {
        stateSpeedMul *= 0.62;
      }

      const chargingApproach =
        s.isCavalry &&
        sq.orderState !== 'ROUTED' &&
        sq.command !== 'WITHDRAW' &&
        ((nearbyEnemy !== null && !s.inMelee && nearbyDist <= 14 && s.speedRatio >= CHARGE_SPEED_RATIO_THRESHOLD) ||
          (sq.command === 'CHARGE' && s.speedRatio >= 0.45 && !s.inMelee));
      if (chargingApproach) stateSpeedMul *= 1.12;

      const maxSpeed = profile.moveSpeed * speedFactor * stateSpeedMul;
      const vMag = hypot(vx, vz);
      let actualSpeed = 0;

      let stepX = s.knockVx * dt;
      let stepZ = s.knockVz * dt;
      if (vMag > 0.06) {
        const scale = (Math.min(1, vMag) * maxSpeed) / vMag;
        stepX += vx * scale * dt;
        stepZ += vz * scale * dt;
      }
      if (Math.abs(stepX) > 1e-5 || Math.abs(stepZ) > 1e-5) {
        const resolved = resolvePalisadeCollision(
          s.x + stepX,
          s.z + stepZ,
          prevX,
          prevZ,
          s.isCavalry ? 0.45 : 0.22,
        );
        s.x = resolved.x;
        s.z = resolved.z;
        actualSpeed = dt > 1e-5 ? hypot(s.x - prevX, s.z - prevZ) / dt : 0;
      }

      s.speedRatio =
        profile.moveSpeed > 0.01 ? clamp(actualSpeed / profile.moveSpeed, 0, 1.6) : 0;

      if (s.isCavalry) {
        const minChargeRatio = sq.command === 'CHARGE' ? 0.45 : CHARGE_SPEED_RATIO_THRESHOLD;
        if (!s.inMelee && s.speedRatio >= minChargeRatio && sq.orderState !== 'ROUTED') {
          s.chargeMomentumTimer = 0.9;
          if (!s.chargeImpactReady) {
            s.chargeRearmTimer += dt;
            const neededSec = sq.command === 'CHARGE' ? 1.15 : 1.6;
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

      if (goalDist > 2.2 && !s.inMelee && actualSpeed < 0.35) {
        s.stuckTimer += dt;
      } else {
        s.stuckTimer = Math.max(0, s.stuckTimer - dt * 2.0);
      }

      s.y = sampleTerrainHeight(s.x, s.z);
      s.slope = fastSampleSlope(s.x, s.z);
      s.inForest = fastIsInForest(s.x, s.z);
      s.inFord = isInRiverFord(s.x, s.z);

      let desiredFacing = sq.facing;
      if (nearbyEnemy && sq.orderState !== 'ROUTED') {
        desiredFacing = safeAtan2(nearbyEnemy.x - s.x, nearbyEnemy.z - s.z, s.facing);
      } else if (actualSpeed > 0.55) {
        desiredFacing = safeAtan2(s.x - prevX, s.z - prevZ, s.facing);
      }
      const turnRate = s.inMelee ? 7.5 : s.isCavalry ? 4.4 : 5.2;
      s.facing = lerpAngle(s.facing, desiredFacing, turnRate * dt);

      if (sq.orderState === 'ROUTED') s.anim = 'rout';
      else if (s.chargeAnimTimer > 0 || chargingApproach) s.anim = 'charge';
      else if (s.inMelee) s.anim = 'melee';
      else if (s.fireAnimTimer > 0) s.anim = 'fire';
      else if (s.aimAnimTimer > 0) s.anim = 'aim';
      else if (actualSpeed > 0.5) s.anim = 'march';
      else if (s.unitType === 'ming_matchlock' && sq.volleyReady < 0.84) s.anim = 'reload';
      else if (
        (s.unitType === 'ming_spearman' || s.unitType === 'ming_shield_guard') &&
        sq.command === 'HOLD_FORMATION'
      ) {
        s.anim = 'brace';
      } else {
        s.anim = 'idle';
      }
    }
  }

  private computeEngageRadius(sq: InternalSquad, unitType: UnitType): number {
    if (sq.orderState === 'ROUTED') return 0;
    if (sq.command === 'WITHDRAW') return 2.25;

    switch (unitType) {
      case 'ming_matchlock':
        return 2.6;
      case 'ming_cavalry':
        return sq.command === 'CHARGE' || sq.attackTargetSquadId
          ? 12.0
          : sq.command === 'HOLD_FORMATION'
            ? 5.2
            : 8.5;
      case 'laterjin_cavalry':
        return sq.aiPreferMelee ? 10.5 : 3.8;
      case 'laterjin_heavy_melee':
        return 6.2;
      case 'laterjin_archer':
        return sq.aiPreferMelee ? 5.5 : 3.2;
      default:
        return sq.command === 'HOLD_FORMATION' ? 3.6 : 4.6;
    }
  }

  // ==================== 远程齐射 ====================

  private updateRangedCombat(dt: number): void {
    for (const sq of this.squads) {
      if (sq.evacuated || sq.aliveCount <= 0 || sq.orderState === 'ROUTED') continue;
      if (sq.unitType === 'ming_matchlock') {
        this.updateMatchlockSquad(sq, dt);
      } else if (sq.unitType === 'laterjin_archer' || sq.unitType === 'laterjin_cavalry') {
        this.updateJinRangedSquad(sq, dt);
      }
    }
  }

  private updateMatchlockSquad(sq: InternalSquad, dt: number): void {
    const distToTarget = hypot(sq.targetX - sq.centerX, sq.targetZ - sq.centerZ);
    const isMoving =
      (sq.command === 'MOVE' ||
        sq.command === 'WITHDRAW' ||
        sq.command === 'ATTACK' ||
        sq.command === 'CHARGE') &&
      distToTarget > 3.0;

    if (sq.meleeRatio >= 0.3) {
      sq.volleyReady = Math.max(0, sq.volleyReady - dt * 0.08);
      return;
    }

    const windReloadPenalty = 1 - this.windSandIntensity * 0.32;
    const reloadRate =
      (isMoving ? 0.2 / MATCHLOCK_RELOAD_SEC : 1.0 / MATCHLOCK_RELOAD_SEC) * windReloadPenalty;
    sq.volleyReady = clamp(sq.volleyReady + reloadRate * dt, 0, 1);

    if (isMoving) return;
    if (!sq.fireAtWill && !sq.attackTargetSquadId) return;

    const prof = UNIT_PROFILES.ming_matchlock;
    const effMaxRange = prof.rangedRange * (isOnJilinCliff(sq.centerX, sq.centerZ) ? 1.2 : 1.0);
    let target: InternalSquad | null = null;
    if (sq.attackTargetSquadId) {
      const locked = this.squadMap.get(sq.attackTargetSquadId);
      if (locked && !locked.evacuated && locked.aliveCount > 0) {
        const d = hypot(locked.centerX - sq.centerX, locked.centerZ - sq.centerZ);
        if (d >= prof.rangedMinRange && d <= effMaxRange) target = locked;
      }
    }
    if (!target) {
      target = this.findBestRangedTarget(sq, prof.rangedMinRange, effMaxRange);
    }
    if (!target) return;

    const aimFacing = safeAtan2(target.centerX - sq.centerX, target.centerZ - sq.centerZ, sq.facing);
    sq.facing = lerpAngle(sq.facing, aimFacing, 2.8 * dt);

    const aliveList = this.collectAliveFromSquad(sq);
    if (sq.volleyReady >= 0.85 && sq.volleyReady < 1.0) {
      for (const s of aliveList) {
        if (!s.inMelee) s.aimAnimTimer = Math.max(s.aimAnimTimer, 0.35);
      }
    }

    if (sq.volleyReady >= 1.0) {
      let shooters = 0;
      for (const s of aliveList) {
        if (!s.inMelee) {
          shooters++;
          s.fireAnimTimer = 0.58;
          s.facing = aimFacing;
        }
      }
      if (shooters === 0) return;

      sq.volleyReady = 0;
      this.frameEvents.push({
        type: 'matchlock_volley',
        x: sq.centerX,
        y: sq.centerY + 1.3,
        z: sq.centerZ,
        targetX: target.centerX,
        targetY: target.centerY + 1.0,
        targetZ: target.centerZ,
        faction: 'ming',
        count: shooters,
        squadId: sq.id,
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
        if (!s.inMelee) s.aimAnimTimer = Math.max(s.aimAnimTimer, 0.3);
      }
    }

    if (sq.volleyCooldown <= 0) {
      let shooters = 0;
      for (const s of aliveList) {
        if (!s.inMelee) {
          shooters++;
          s.fireAnimTimer = 0.48;
          if (!sq.isCavalry) s.facing = aimFacing;
        }
      }
      if (shooters === 0) return;

      const baseCd = sq.isCavalry ? JIN_CAVALRY_BOW_COOLDOWN_SEC : JIN_ARCHER_COOLDOWN_SEC;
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
        remainingSec: 0.45,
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

  private resolveVolleyImpact(imp: PendingVolleyImpact): void {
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

    const elevationBonus = clamp((imp.attackerY - targetSq.centerY) * 0.035, -0.1, 0.2);
    const forestCover = targetSq.inForest ? 0.74 : 1.0;
    const cliffCover = isOnJilinCliff(targetSq.centerX, targetSq.centerZ) ? 0.82 : 1.0;
    const shapeArrowCover =
      targetSq.formationShape === 'loose'
        ? 0.62
        : targetSq.formationShape === 'dense'
          ? 0.85
          : 1.0;

    if (imp.kind === 'matchlock') {
      const windHitPenalty = 1 - this.windSandIntensity * 0.32;
      const baseHitChance = clamp(
        (0.46 + elevationBonus) * forestCover * cliffCover * shapeArrowCover * windHitPenalty,
        0.16,
        0.68,
      );
      const heavyPen = targetSq.unitType === 'laterjin_heavy_melee' ? MATCHLOCK_HEAVY_PEN : 1.0;
      let hits = 0;

      for (let shot = 0; shot < imp.shooterCount; shot++) {
        if (this.nextRand() > baseHitChance) continue;
        const victim = this.pickFrontRankVictim(aliveList, imp.attackerX, imp.attackerZ);
        if (!victim || !victim.alive) continue;
        hits++;
        const dmg = (26 + this.nextRand() * 14) * heavyPen;
        this.applySoldierDamage(victim, targetSq, dmg);
        if (victim.alive) {
          victim.hitRecoil = Math.max(victim.hitRecoil, 0.78);
          const pdx = victim.x - imp.attackerX;
          const pdz = victim.z - imp.attackerZ;
          const pdLen = hypot(pdx, pdz) || 1;
          victim.knockVx += (pdx / pdLen) * 1.1;
          victim.knockVz += (pdz / pdLen) * 1.1;
        }
      }

      const hitRatio = hits / Math.max(12, targetSq.initialCount);
      let shock = 5.5 + hitRatio * 52.0;
      if (targetSq.unitType === 'laterjin_heavy_melee') shock *= 0.85;
      if (isFlankOrRear) shock *= 1.3;
      if (targetSq.command === 'HOLD_FORMATION') shock *= 0.75;
      this.applyMoraleDelta(targetSq, -shock);
      targetSq.timeSinceDamage = 0;
    } else {
      const profile = UNIT_PROFILES[targetSq.unitType];
      const effectiveArrowDef = isFlankOrRear ? profile.arrowDefense * 0.35 : profile.arrowDefense;
      const holdCover = targetSq.command === 'HOLD_FORMATION' ? 0.78 : 1.0;
      const nightTorchBonus = 1 + this.nightTorchIntensity * 0.28;
      const shieldScreenMul =
        imp.attackerFaction === 'laterjin' &&
        targetSq.faction === 'ming' &&
        targetSq.unitType !== 'ming_shield_guard' &&
        this.hasMingShieldScreenBetween(
          imp.attackerX,
          imp.attackerZ,
          targetSq.centerX,
          targetSq.centerZ,
        )
          ? 0.65
          : 1.0;

      const baseHitChance = clamp(
        (0.34 + elevationBonus) *
          forestCover *
          cliffCover *
          shapeArrowCover *
          holdCover *
          shieldScreenMul *
          (1 - effectiveArrowDef) *
          nightTorchBonus,
        0.09,
        0.62,
      );
      let hits = 0;

      for (let shot = 0; shot < imp.shooterCount; shot++) {
        if (this.nextRand() > baseHitChance) continue;
        const victim = this.pickFrontRankVictim(aliveList, imp.attackerX, imp.attackerZ);
        if (!victim || !victim.alive) continue;
        hits++;
        const dmg = (9.0 + this.nextRand() * 4.5) * (isFlankOrRear ? 1.25 : 1.0) * nightTorchBonus;
        this.applySoldierDamage(victim, targetSq, dmg);
        if (victim.alive) {
          victim.hitRecoil = Math.max(victim.hitRecoil, 0.68);
        }
      }

      const hitRatio = hits / Math.max(12, targetSq.initialCount);
      let shock = 2.5 + hitRatio * 36.0;
      if (targetSq.unitType === 'ming_shield_guard' && !isFlankOrRear) shock *= 0.48;
      if (targetSq.command === 'HOLD_FORMATION') shock *= 0.62;
      if (isFlankOrRear) shock *= 1.42;
      if (targetSq.command === 'WITHDRAW') shock *= 1.12;
      this.applyMoraleDelta(targetSq, -shock);
      targetSq.timeSinceDamage = 0;
    }
  }

  // ==================== 近战格斗、骑兵冲锋 & 长枪 2.2x 反骑 ====================

  private updateMeleeCombat(dt: number): void {
    for (const sq of this.squads) {
      sq.flankPressureThisStep = 0;
      if (sq.clashEventCooldown > 0) {
        sq.clashEventCooldown = Math.max(0, sq.clashEventCooldown - dt);
      }
    }

    for (let i = 0; i < this.soldiers.length; i++) {
      const attacker = this.soldiers[i];
      if (!attacker.alive) continue;
      const atkSq = attacker.squadRef;
      if (atkSq.evacuated || atkSq.orderState === 'ROUTED') continue;

      if (attacker.meleeCooldown > 0) {
        attacker.meleeCooldown -= dt;
        continue;
      }

      const profile = UNIT_PROFILES[attacker.unitType];
      const { enemy: defender } = this.findNearestEnemySoldier(attacker, profile.meleeRange);
      if (!defender) continue;
      const defSq = defender.squadRef;
      if (defSq.evacuated) continue;

      attacker.meleeCooldown = profile.meleeInterval * (0.88 + this.nextRand() * 0.24);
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

      const defProfile = UNIT_PROFILES[defender.unitType];
      let dmg = profile.meleeDamage * (0.85 + this.nextRand() * 0.3);
      dmg *= 1 + clamp((attacker.y - defender.y) * 0.06, -0.12, 0.14);

      if (attacker.unitType === 'ming_spearman' && atkSq.command === 'HOLD_FORMATION') dmg *= 1.15;
      if (!attacker.isCavalry && atkSq.chargeSurgeTimer > 0) dmg *= 1.28;
      if (atkSq.orderState === 'WAVERING') dmg *= 0.82;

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
        (defInfCircle || (dot > 0.25 && facingDot < -0.25))
      ) {
        bracedSpearCounter = true;
        attacker.chargeImpactReady = false;
        attacker.chargeMomentumTimer = 0;
        attacker.chargeRearmTimer = 0;
        attacker.hitRecoil = 1.0;
        if (toAtkLen > 1e-4) {
          attacker.knockVx += toAtkX * invLen * 4.2;
          attacker.knockVz += toAtkZ * invLen * 4.2;
        }

        const counterDmg =
          UNIT_PROFILES.ming_spearman.meleeDamage *
          SPEARMAN_ANTI_CAV_MULT *
          (0.9 + this.nextRand() * 0.2);
        this.applySoldierDamage(attacker, atkSq, counterDmg);
        this.applyMoraleDelta(atkSq, -2.6);
        atkSq.timeSinceDamage = 0;
        dmg *= 0.45;
      } else if (isCavalryChargeStrike) {
        attacker.chargeImpactReady = false;
        attacker.chargeMomentumTimer = 0;
        attacker.chargeRearmTimer = 0;
        attacker.chargeAnimTimer = 0.72;
        const wedgeBonus = atkSq.formationShape === 'special' ? 1.35 : 1.0;
        dmg += CHARGE_BONUS_DAMAGE * wedgeBonus;

        defender.hitRecoil = 1.0;
        defender.knockVx += atkFwdX * 5.6;
        defender.knockVz += atkFwdZ * 5.6;
        let splashed = 0;
        for (let m = 0; m < defSq.members.length && splashed < 2; m++) {
          const nb = defSq.members[m];
          if (!nb.alive || nb === defender) continue;
          const ndx = nb.x - defender.x;
          const ndz = nb.z - defender.z;
          if (ndx * ndx + ndz * ndz <= 5.76) {
            nb.hitRecoil = Math.max(nb.hitRecoil, 0.85);
            nb.knockVx += atkFwdX * 4.8;
            nb.knockVz += atkFwdZ * 4.8;
            splashed++;
          }
        }

        const flankOrRear = !defInfCircle && dot <= 0.35;
        const shockMul = atkSq.formationShape === 'special' ? 1.4 : 1.0;
        this.applyMoraleDelta(defSq, -(flankOrRear ? 10.0 : 5.5) * shockMul);
        if (flankOrRear) defSq.flankPressureThisStep += 2.2 * shockMul;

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

      if (!attacker.alive) continue;

      if (attacker.unitType === 'ming_spearman' && defender.isCavalry) {
        dmg *= atkSq.command === 'HOLD_FORMATION' ? 1.55 : 1.35;
      }

      const shapeDefBonus =
        defSq.formationShape === 'dense' ? 0.14 : defSq.formationShape === 'loose' ? -0.14 : 0;
      const cliffDefBonus = isOnJilinCliff(defSq.centerX, defSq.centerZ) ? 0.18 : 0;

      if (defInfCircle || dot > 0.35) {
        const baseRed =
          defSq.command === 'HOLD_FORMATION'
            ? defProfile.holdMeleeDefense
            : defProfile.frontMeleeDefense;
        const defRed = clamp(baseRed + shapeDefBonus + cliffDefBonus, 0.04, 0.8);
        dmg *= 1 - defRed;
      } else if (dot > -0.35) {
        dmg *= 1.42 * (1 - cliffDefBonus * 0.5);
        defSq.flankPressureThisStep += 1.0;
      } else {
        dmg *= 1.72 * (1 - cliffDefBonus * 0.5);
        defSq.flankPressureThisStep += 1.75;
      }

      if (defSq.orderState === 'ROUTED') dmg *= 1.35;

      this.applySoldierDamage(defender, defSq, dmg);
      if (defender.alive && !isCavalryChargeStrike) {
        defender.hitRecoil = Math.max(defender.hitRecoil, 0.7);
        if (toAtkLen > 1e-4) {
          defender.knockVx -= toAtkX * invLen * 1.6;
          defender.knockVz -= toAtkZ * invLen * 1.6;
        }
      }
      defSq.timeSinceDamage = 0;

      if (!bracedSpearCounter) {
        let meleeMoraleHit =
          defInfCircle || dot > 0.35 ? 0.38 : dot > -0.35 ? 1.35 : 2.05;
        if (!attacker.isCavalry && atkSq.chargeSurgeTimer > 0) meleeMoraleHit += 0.55;
        if (defSq.command === 'HOLD_FORMATION' && (defInfCircle || dot > 0.35)) {
          meleeMoraleHit *= 0.55;
        }
        if (defender.unitType === 'ming_matchlock') meleeMoraleHit *= 1.85;
        this.applyMoraleDelta(defSq, -meleeMoraleHit);
      }

      if (atkSq.clashEventCooldown <= 0) {
        atkSq.clashEventCooldown = 0.65;
        const midX = (attacker.x + defender.x) * 0.5;
        const midZ = (attacker.z + defender.z) * 0.5;
        this.frameEvents.push({
          type: 'melee_clash',
          x: midX,
          y: sampleTerrainHeight(midX, midZ) + 1.0,
          z: midZ,
          faction: attacker.faction,
          squadId: atkSq.id,
        });
      }
    }
  }

  private applySoldierDamage(soldier: InternalSoldier, squad: InternalSquad, damage: number): void {
    if (!soldier.alive || Number.isNaN(damage) || damage <= 0) return;
    soldier.hp -= damage;
    if (soldier.hp <= 0) {
      soldier.hp = 0;
      soldier.alive = false;
      soldier.inMelee = false;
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
      });

      const sizeScale = clamp(24 / Math.max(12, squad.initialCount), 0.22, 1.45);
      let casualtyShock = 3.2 * sizeScale;
      if (squad.command === 'HOLD_FORMATION') casualtyShock *= 0.7;
      this.applyMoraleDelta(squad, -casualtyShock);
    }
  }

  // ==================== 士气与秩序四态状态机 ====================

  private updateMoraleAndOrder(dt: number): void {
    const newlyRouted: InternalSquad[] = [];

    for (const sq of this.squads) {
      if (sq.evacuated || sq.aliveCount <= 0) continue;

      sq.timeSinceDamage += dt;
      const prevOrder = sq.orderState;

      if (sq.flankPressureThisStep > 0) {
        const flankDrain = Math.min(7.5, sq.flankPressureThisStep * 2.1);
        this.applyMoraleDelta(sq, -flankDrain * dt);
      }

      const nearestEnemy = this.findNearestEnemySquad(sq, 42);
      const nearestDist = nearestEnemy
        ? hypot(nearestEnemy.centerX - sq.centerX, nearestEnemy.centerZ - sq.centerZ)
        : 999;

      const strengthRatio = sq.aliveCount / Math.max(1, sq.initialCount);
      const recoveryMul = strengthRatio < 0.35 ? 0.55 : 1.0;

      if (sq.orderState === 'ROUTED') {
        if (sq.faction === 'laterjin' && this.timeSec >= 85) {
          if (nearestDist > 14.0 && sq.timeSinceDamage > 2.0) {
            this.applyMoraleDelta(sq, 4.8 * recoveryMul * dt);
          } else if (nearestDist > 9.5 && sq.timeSinceDamage > 3.0) {
            this.applyMoraleDelta(sq, 2.4 * recoveryMul * dt);
          }
        } else if (nearestDist > 18.0 && sq.timeSinceDamage > 2.5) {
          this.applyMoraleDelta(sq, 3.6 * recoveryMul * dt);
        } else if (nearestDist > 11.5 && sq.timeSinceDamage > 3.5) {
          this.applyMoraleDelta(sq, 1.8 * recoveryMul * dt);
        }
      } else {
        if (sq.command === 'HOLD_FORMATION' && sq.meleeRatio < 0.35) {
          const holdRegen = (sq.timeSinceDamage > 2.0 ? 2.8 : 1.0) * recoveryMul;
          this.applyMoraleDelta(sq, holdRegen * dt);
        } else if (sq.timeSinceDamage > 4.0 && nearestDist > 16.0) {
          this.applyMoraleDelta(sq, 1.85 * recoveryMul * dt);
        }

        if (sq.faction === 'ming' && sq.inCamp && sq.flankPressureThisStep <= 0) {
          this.applyMoraleDelta(sq, 0.75 * recoveryMul * dt);
        }
        if (sq.faction === 'laterjin' && this.timeSec >= 85) {
          const bannerPush = sq.unitType === 'laterjin_heavy_melee' ? 1.8 : 1.1;
          this.applyMoraleDelta(sq, bannerPush * dt);
        }
      }

      const nextOrder = this.computeOrderState(sq.morale, prevOrder);
      if (nextOrder !== prevOrder) {
        sq.orderState = nextOrder;
        if (nextOrder === 'ROUTED') {
          newlyRouted.push(sq);
          sq.command = 'MOVE';
        } else if (prevOrder === 'ROUTED' && nextOrder === 'WAVERING') {
          sq.command = 'STOP';
          sq.targetX = sq.centerX;
          sq.targetZ = sq.centerZ;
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
        if (d <= 32.0) {
          const shock = ally.command === 'HOLD_FORMATION' ? 6.0 : 9.5;
          this.applyMoraleDelta(ally, -shock);
        }
      }
    }
  }

  private computeOrderState(morale: number, current: OrderState): OrderState {
    if (current === 'ROUTED') {
      return morale >= ROUT_RALLY_THRESHOLD ? 'WAVERING' : 'ROUTED';
    }
    if (morale >= 68) return 'STEADY';
    if (morale >= 40) return 'SHAKEN';
    if (morale >= 18) return 'WAVERING';
    return 'ROUTED';
  }

  private applyMoraleDelta(sq: InternalSquad, delta: number): void {
    if (Number.isNaN(delta) || !Number.isFinite(delta)) return;
    sq.morale = clamp(sq.morale + delta, 0, 100);
  }

  // ==================== 统计与胜负评估 ====================

  private refreshSquadStats(): void {
    for (const sq of this.squads) {
      if (sq.evacuated) continue;
      let alive = 0;
      let sumX = 0;
      let sumZ = 0;
      let meleeCnt = 0;
      let fordCnt = 0;
      let chargeReadyCnt = 0;
      this.cohesionSamplesScratch.length = 0;

      for (let i = 0; i < sq.members.length; i++) {
        const s = sq.members[i];
        if (!s.alive) continue;
        alive++;
        sumX += s.x;
        sumZ += s.z;
        if (s.inMelee) meleeCnt++;
        if (s.inFord) fordCnt++;
        if (s.chargeImpactReady) chargeReadyCnt++;
        this.cohesionSamplesScratch.push({
          x: s.x,
          z: s.z,
          slotX: s.slotX,
          slotZ: s.slotZ,
          alive: true,
        });
      }

      sq.aliveCount = alive;
      if (alive > 0) {
        sq.centerX = sumX / alive;
        sq.centerZ = sumZ / alive;
        sq.centerY = sampleTerrainHeight(sq.centerX, sq.centerZ);
        sq.inCamp = isInCampZone(sq.centerX, sq.centerZ);
        sq.inForest = fastIsInForest(sq.centerX, sq.centerZ);
        sq.inFord = isInRiverFord(sq.centerX, sq.centerZ) || fordCnt * 3 >= alive;
        sq.onWithdrawalPath = isOnWithdrawalPath(sq.centerX, sq.centerZ);
        sq.cohesion = computeSquadCohesion(this.cohesionSamplesScratch);
        sq.meleeRatio = meleeCnt / alive;
        sq.chargeReadyRatio = sq.isCavalry ? chargeReadyCnt / alive : 0;
      } else {
        sq.selected = false;
        sq.cohesion = 0;
        sq.meleeRatio = 0;
        sq.chargeReadyRatio = 0;
        sq.inFord = false;
      }
    }
  }

  private evaluateOutcome(): void {
    let vanguardAlive = 0;
    let vanguardFighting = 0;
    let jinAlive = 0;
    let jinFighting = 0;

    for (const sq of this.squads) {
      if (sq.evacuated || sq.aliveCount <= 0) continue;
      if (sq.faction === 'ming' && sq.isVanguardPlayer) {
        vanguardAlive += sq.aliveCount;
        if (sq.orderState !== 'ROUTED') vanguardFighting += sq.aliveCount;
      } else if (sq.faction === 'laterjin') {
        jinAlive += sq.aliveCount;
        if (sq.orderState !== 'ROUTED') jinFighting += sq.aliveCount;
      }
    }

    if (this.waveIndex >= 3 && (jinAlive === 0 || jinFighting === 0)) {
      this.outcome = 'TACTICAL_BREAKTHROUGH';
      return;
    }

    const collapseThreshold = Math.max(12, Math.round(85 * this.scaleRatio));
    if (
      vanguardAlive === 0 ||
      (this.timeSec >= 150 && vanguardFighting === 0 && vanguardAlive < collapseThreshold)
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

  private hasMingShieldScreenBetween(
    ax: number,
    az: number,
    bx: number,
    bz: number,
  ): boolean {
    const abx = bx - ax;
    const abz = bz - az;
    const abLenSq = abx * abx + abz * abz;
    if (abLenSq < 4.0) return false;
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
      if (dx * dx + dz * dz <= 81.0) {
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
      if (from.unitType === 'ming_matchlock' && sq.unitType === 'laterjin_heavy_melee') {
        score -= 9;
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
      const found = this.separationGrid.findNearestEnemyIndex(
        self.x,
        self.z,
        self.faction,
        maxRange,
        this.separationBodiesBuffer,
      );
      if (found.index >= 0 && found.index < this.soldiers.length) {
        const enemy = this.soldiers[found.index];
        if (enemy.alive && enemy.faction !== self.faction) {
          return { enemy, dist: found.dist };
        }
      }
      return { enemy: null, dist: Infinity };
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
    return {
      enemy: best,
      dist: best ? Math.sqrt(bestDistSq) : Infinity,
    };
  }

  private nextRand(): number {
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return this.rngState / 0x100000000;
  }
}
