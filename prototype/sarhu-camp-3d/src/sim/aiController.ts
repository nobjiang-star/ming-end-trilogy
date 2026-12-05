/**
 * 模块：aiController（ADR-021 / ADR-044 八旗精骑主导协同战术 AI 与四波次合围演进）
 * 支持自适应 scaleRatio（0.5 流畅/千人档 420→920 人 / 1.0 大战档 840→1,840 人），
 * 依据 docs/design/明末1619军阵排布与战法设计方案.md 第 2.3 节：八旗骑兵占 52.2%，巴牙喇重步 27.2%，弓步 20.6%。
 */
import {
  WORLD,
  getMapRegion,
  type CapturePointState,
  type Faction,
  type OrderState,
  type SquadCommand,
  type SquadScreenState,
  type UnitType,
} from '../shared/contracts';
import { AI_FLANK_TUNING } from './combatTuning';
import {
  fastIsInForest,
  hypot,
  nudgeToSafeTerrain,
  safeAtan2,
} from './formations';

export type JinTacticalRole =
  | 'front_harass'
  | 'north_pressure'
  | 'east_flank'
  | 'flank_envelop'
  | 'pursuit_cutoff'
  | 'fort_garrison';

export type JinAiMode =
  | 'RETAKE_POINT'
  | 'HOLD_WORKS'
  | 'PATROL_WORKS'
  | 'HOLD_IN_FOREST'
  | 'ADVANCE_SKIRMISH'
  | 'VOLLEY_PRESSURE'
  | 'MELEE_CHARGE'
  | 'FLANK_MANEUVER'
  | 'PURSUIT_CUTOFF'
  | 'SKIRMISH_ORBIT'
  | 'PARTHIAN_KITE'
  | 'FLANK_HARASS'
  | 'SABER_CHARGE'
  | 'DISENGAGE_REGROUP';

export interface AiSquadView {
  id: string;
  faction: Faction;
  unitType: UnitType;
  command: SquadCommand;
  orderState: OrderState;
  morale: number;
  aliveCount: number;
  initialCount: number;
  centerX: number;
  centerZ: number;
  facing: number;
  evacuated: boolean;
  inCamp: boolean;
  inForest: boolean;
  inFord: boolean;
  onWithdrawalPath: boolean;
  meleeRatio: number;
  isVanguardPlayer?: boolean;
  quiverRatio?: number;
  meleeBoggedSec?: number;
  garrisonFortId?: string | null;
  onWallRatio?: number;
  screenState?: SquadScreenState;
}

export interface JinSquadSpawnSpec {
  id: string;
  name: string;
  unitType: UnitType;
  count: number;
  spawnX: number;
  spawnZ: number;
  facing: number;
  role: JinTacticalRole;
  activationDelaySec: number;
  waveIndex: number;
  /** Optional detachment duty, assigned only to designated campaign reinforcements. */
  retakePriority?: 'cp_suzi_ford' | 'cp_east_pass';
  /** Inner-ring loop used by a garrison patrol detachment; omitted for troops that only hold the works. */
  patrolWaypoints?: readonly { x: number; z: number }[];
}

export interface AiSquadDirective {
  squadId: string;
  mode: JinAiMode;
  command: SquadCommand;
  targetX: number;
  targetZ: number;
  facing: number;
  preferMelee: boolean;
  targetSquadId: string | null;
  targetFortId?: string | null;
  weaponMode?: 0 | 1;
  orbitSpeedMul?: number;
}

export interface AiUpdateResult {
  newSpawns: JinSquadSpawnSpec[];
  waveIndex: number;
  directives: Map<string, AiSquadDirective>;
}

interface JinSquadMemory {
  retakePriority?: JinSquadSpawnSpec['retakePriority'];
  role: JinTacticalRole;
  mode: JinAiMode;
  activationTimeSec: number;
  spawnX: number;
  spawnZ: number;
  volleysFired: number;
  chargeCommitTimer: number;
  cavStateTimer: number;
  orbitAngle: number;
  orbitDir: 1 | -1;
  targetSquadId: string | null;
  flankSign: number;
  patrolWaypoints?: readonly { x: number; z: number }[];
  patrolIndex: number;
  patrolLaps: number;
}

/**
 * 开局部署的后金八旗初始 7 支大军（ADR-044 方案 A：100+120+140+120+160+120+80 = 840 @ 1.0x | 420 @ 0.5x）
 * 吉林崖正面 5 队 = 640 (0.5x: 320)，萨尔浒南岸 2 队 = 200 (0.5x: 100)，开局即含 3 支旗骑 420 骑
 * 东半岛五队开局可见、待「先行军遇袭」才压上；南岸两队仍走原延迟。
 */
export const OPENING_AMBUSH_JIN_IDS: readonly string[] = [
  'jin-arch-1',
  'jin-heavy-1',
  'jin-cav-1',
  'jin-heavy-2',
  'jin-cav-1b',
];

export const INITIAL_JIN_SQUADS: readonly JinSquadSpawnSpec[] = [
  {
    id: 'jin-arch-1',
    name: '正白旗 · 东坡前哨弓营',
    unitType: 'laterjin_archer',
    count: 100,
    spawnX: 90,
    spawnZ: -24,
    facing: -1.45,
    role: 'front_harass',
    activationDelaySec: 40,
    waveIndex: 1,
  },
  {
    id: 'jin-heavy-1',
    name: '镶白旗 · 东坡前哨巴牙喇',
    unitType: 'laterjin_heavy_melee',
    count: 120,
    spawnX: 82,
    spawnZ: -6,
    facing: -1.55,
    role: 'north_pressure',
    activationDelaySec: 40,
    waveIndex: 1,
  },
  {
    id: 'jin-cav-1',
    name: '镶黄旗 · 浑河渡口旗骑',
    unitType: 'laterjin_cavalry',
    count: 140,
    spawnX: 72,
    spawnZ: -38,
    facing: -1.8,
    role: 'flank_envelop',
    activationDelaySec: 40,
    waveIndex: 1,
  },
  {
    id: 'jin-heavy-2',
    name: '正黄旗 · 东坡南翼重步',
    unitType: 'laterjin_heavy_melee',
    count: 120,
    spawnX: 88,
    spawnZ: 30,
    facing: -1.65,
    role: 'east_flank',
    activationDelaySec: 40,
    waveIndex: 1,
  },
  {
    id: 'jin-cav-1b',
    name: '正蓝旗 · 东坡南翼驰射旗骑',
    unitType: 'laterjin_cavalry',
    count: 160,
    spawnX: 92,
    spawnZ: 54,
    facing: -1.75,
    role: 'flank_envelop',
    activationDelaySec: 40,
    waveIndex: 1,
  },
  {
    id: 'jin-cav-2',
    name: '正红旗 · 苏子河截渡旗骑',
    unitType: 'laterjin_cavalry',
    count: 120,
    spawnX: -70,
    spawnZ: 224,
    facing: -1.2,
    role: 'flank_envelop',
    activationDelaySec: 85,
    waveIndex: 1,
  },
  {
    id: 'jin-arch-2',
    name: '镶红旗 · 萨尔浒攻坚弓营',
    unitType: 'laterjin_archer',
    count: 80,
    spawnX: -148,
    spawnZ: 248,
    facing: -0.9,
    role: 'front_harass',
    activationDelaySec: 110,
    waveIndex: 1,
  },
];

/**
 * 大战7000（grand7000）追加的后金八旗 4 支主力（260+240+200+200 = 900），
 * 与 2.5× 缩放的初始 7 队（2,100）合计开局同场 3,000 后金主力。
 */
export const GRAND7000_EXTRA_JIN_SQUADS: readonly JinSquadSpawnSpec[] = [
  {
    id: 'jin-g7-cav-east',
    name: '正黄旗 · 界藩东麓精骑',
    unitType: 'laterjin_cavalry',
    count: 260,
    spawnX: 168,
    spawnZ: -48,
    facing: -1.65,
    role: 'flank_envelop',
    activationDelaySec: 45,
    waveIndex: 1,
  },
  {
    id: 'jin-g7-heavy-mid',
    name: '镶黄旗 · 吉林崖前锋巴牙喇',
    unitType: 'laterjin_heavy_melee',
    count: 240,
    spawnX: 158,
    spawnZ: 8,
    facing: -1.58,
    role: 'north_pressure',
    activationDelaySec: 45,
    waveIndex: 1,
  },
  {
    id: 'jin-g7-arch-east',
    name: '正蓝旗 · 东山高地长弓营',
    unitType: 'laterjin_archer',
    count: 200,
    spawnX: 174,
    spawnZ: 44,
    facing: -1.68,
    role: 'front_harass',
    activationDelaySec: 50,
    waveIndex: 1,
  },
  {
    id: 'jin-g7-cav-south',
    name: '镶蓝旗 · 浑河南岸游骑',
    unitType: 'laterjin_cavalry',
    count: 200,
    spawnX: 32,
    spawnZ: 188,
    facing: -0.95,
    role: 'east_flank',
    activationDelaySec: 75,
    waveIndex: 1,
  },
];

interface ScheduledReinforcement {
  triggerTimeSec: number;
  triggerOnJilin?: boolean;
  waveIndex: number;
  spec: JinSquadSpawnSpec;
}

/** 第 2 波（330s / 推进东高地 +420）、第 3 波（750s 狂风渡口南岸 +340）与第 4 波（1140s 入夜合围 +240），四波次累计 1,840 @ 1.0x | 920 @ 0.5x */
export const REINFORCEMENT_WAVES: readonly ScheduledReinforcement[] = [
  {
    triggerTimeSec: 330,
    triggerOnJilin: true,
    waveIndex: 2,
    spec: {
      id: 'jin-cav-2b',
      name: '正白旗 · 界藩东麓驰援旗骑',
      unitType: 'laterjin_cavalry',
      count: 160,
      spawnX: 338,
      spawnZ: -42,
      facing: -1.65,
      role: 'flank_envelop',
      activationDelaySec: 0,
      waveIndex: 2,
    },
  },
  {
    triggerTimeSec: 330,
    triggerOnJilin: true,
    waveIndex: 2,
    spec: {
      id: 'jin-heavy-3',
      retakePriority: 'cp_east_pass',
      name: '正蓝旗 · 东山巴牙喇援军',
      unitType: 'laterjin_heavy_melee',
      count: 140,
      spawnX: 324,
      spawnZ: -8,
      facing: -1.7,
      role: 'east_flank',
      activationDelaySec: 0,
      waveIndex: 2,
    },
  },
  {
    triggerTimeSec: 330,
    triggerOnJilin: true,
    waveIndex: 2,
    spec: {
      id: 'jin-arch-3',
      name: '镶蓝旗 · 吉林崖东援弓营',
      unitType: 'laterjin_archer',
      count: 120,
      spawnX: 330,
      spawnZ: 26,
      facing: -1.6,
      role: 'north_pressure',
      activationDelaySec: 0,
      waveIndex: 2,
    },
  },
  {
    triggerTimeSec: 750,
    waveIndex: 3,
    spec: {
      id: 'jin-cav-3',
      retakePriority: 'cp_suzi_ford',
      name: '正黄旗 · 渡口截杀旗骑',
      unitType: 'laterjin_cavalry',
      count: 160,
      spawnX: -120,
      spawnZ: 290,
      facing: -0.6,
      role: 'pursuit_cutoff',
      activationDelaySec: 0,
      waveIndex: 3,
    },
  },
  {
    triggerTimeSec: 750,
    waveIndex: 3,
    spec: {
      id: 'jin-cav-3b',
      name: '正红旗 · 浑河突袭精骑',
      unitType: 'laterjin_cavalry',
      count: 100,
      spawnX: 10,
      spawnZ: 260,
      facing: -0.5,
      role: 'flank_envelop',
      activationDelaySec: 0,
      waveIndex: 3,
    },
  },
  {
    triggerTimeSec: 750,
    waveIndex: 3,
    spec: {
      id: 'jin-arch-4',
      name: '镶红旗 · 南岸压制弓营',
      unitType: 'laterjin_archer',
      count: 80,
      spawnX: -45,
      spawnZ: 285,
      facing: -0.5,
      role: 'front_harass',
      activationDelaySec: 0,
      waveIndex: 3,
    },
  },
  {
    triggerTimeSec: 1140,
    waveIndex: 4,
    spec: {
      id: 'jin-cav-4',
      name: '镶蓝旗 · 河口合围精骑',
      unitType: 'laterjin_cavalry',
      count: 120,
      spawnX: -195,
      spawnZ: 225,
      facing: 0.4,
      role: 'pursuit_cutoff',
      activationDelaySec: 0,
      waveIndex: 4,
    },
  },
  {
    triggerTimeSec: 1140,
    waveIndex: 4,
    spec: {
      id: 'jin-heavy-4',
      name: '正红旗 · 北渡合围巴牙喇',
      unitType: 'laterjin_heavy_melee',
      count: 120,
      spawnX: -36,
      spawnZ: -190,
      facing: 0.1,
      role: 'east_flank',
      activationDelaySec: 0,
      waveIndex: 4,
    },
  },
];

export class LaterJinAIController {
  private readonly memories = new Map<string, JinSquadMemory>();
  private readonly spawnedReinforcementIds = new Set<string>();
  private currentWaveIndex = 1;
  private scaleRatio = 1.0;

  public reset(scaleRatio = 1.0): void {
    this.scaleRatio = scaleRatio;
    this.memories.clear();
    this.spawnedReinforcementIds.clear();
    this.currentWaveIndex = 1;
    for (const spec of INITIAL_JIN_SQUADS) {
      this.registerSquad(spec, 0);
    }
    if (this.scaleRatio >= 2.5) {
      for (const spec of GRAND7000_EXTRA_JIN_SQUADS) {
        this.registerSquad(spec, 0);
      }
    }
  }

  public triggerOpeningAmbush(nowSec: number): void {
    const stagger: Record<string, number> = {
      'jin-arch-1': 0,
      'jin-heavy-1': 2,
      'jin-cav-1': 4,
      'jin-heavy-2': 6,
      'jin-cav-1b': 8,
    };
    for (const id of OPENING_AMBUSH_JIN_IDS) {
      const mem = this.memories.get(id);
      if (!mem) continue;
      mem.activationTimeSec = Math.min(mem.activationTimeSec, nowSec + (stagger[id] ?? 0));
    }
  }

  public registerSquad(spec: JinSquadSpawnSpec, nowSec: number): void {
    const flankSign = spec.spawnZ >= 0 || spec.role === 'east_flank' ? 1 : -1;
    this.memories.set(spec.id, {
      retakePriority: spec.retakePriority,
      role: spec.role,
      mode: spec.activationDelaySec > 0 ? 'HOLD_IN_FOREST' : spec.unitType === 'laterjin_cavalry' ? 'SKIRMISH_ORBIT' : 'ADVANCE_SKIRMISH',
      activationTimeSec: nowSec + spec.activationDelaySec,
      spawnX: spec.spawnX,
      spawnZ: spec.spawnZ,
      volleysFired: 0,
      chargeCommitTimer: 0,
      cavStateTimer: 0,
      orbitAngle: Math.atan2(spec.spawnZ, spec.spawnX),
      orbitDir: 1,
      targetSquadId: null,
      flankSign,
      patrolWaypoints: spec.patrolWaypoints,
      patrolIndex: 0,
      patrolLaps: 0,
    });
  }

  public notifyVolleyFired(squadId: string): void {
    const mem = this.memories.get(squadId);
    if (mem) mem.volleysFired += 1;
  }

  public getWaveIndex(): number {
    return this.currentWaveIndex;
  }

  public update(
    dt: number,
    timeSec: number,
    squads: readonly AiSquadView[],
    jilinTriggered = false,
    forceWave3 = false,
    forceWave4 = false,
    capturePoints: readonly CapturePointState[] = [],
    storySchedule = false,
  ): AiUpdateResult {
    const newSpawns: JinSquadSpawnSpec[] = [];

    for (const wave of REINFORCEMENT_WAVES) {
      const fired = storySchedule
        ? (wave.waveIndex === 2 ? jilinTriggered : wave.waveIndex === 3 ? forceWave3 : forceWave4)
        :
        wave.waveIndex === 2
          ? (wave.triggerOnJilin ? jilinTriggered : timeSec >= wave.triggerTimeSec) ||
            forceWave3 ||
            forceWave4
          : wave.waveIndex === 3
            ? timeSec >= wave.triggerTimeSec || forceWave3 || forceWave4
            : timeSec >= wave.triggerTimeSec || forceWave4;
      if (fired && !this.spawnedReinforcementIds.has(wave.spec.id)) {
        this.spawnedReinforcementIds.add(wave.spec.id);
        if (wave.waveIndex > this.currentWaveIndex) {
          this.currentWaveIndex = wave.waveIndex;
        }
        const waveScale = this.scaleRatio >= 2.5 ? 1.0 : this.scaleRatio;
        const scaledSpec: JinSquadSpawnSpec = {
          ...wave.spec,
          count: Math.max(12, Math.round(wave.spec.count * waveScale)),
        };
        this.registerSquad(scaledSpec, timeSec);
        newSpawns.push(scaledSpec);
      }
    }

    const mingActive: AiSquadView[] = [];
    const jinActive: AiSquadView[] = [];
    for (let i = 0; i < squads.length; i++) {
      const sq = squads[i];
      if (sq.evacuated || sq.aliveCount <= 0) continue;
      if (sq.faction === 'ming') mingActive.push(sq);
      else jinActive.push(sq);
    }

    const directives = new Map<string, AiSquadDirective>();
    if (mingActive.length === 0 || jinActive.length === 0) {
      return { newSpawns, waveIndex: this.currentWaveIndex, directives };
    }

    const withdrawingMing = mingActive.filter(
      (m) =>
        m.command === 'WITHDRAW' ||
        (m.onWithdrawalPath && m.centerX < WORLD.strandedWagonsCenter.x - 10),
    );

    // Reserve at most one active detachment per Ming-held point. Match preferred
    // fronts first, then use an available detachment for an otherwise uncovered point.
    const retakes = new Map<string, CapturePointState>();
    const heldPoints = capturePoints.filter(cp => cp.owner === 'ming' &&
      (cp.id === 'cp_east_pass' || cp.id === 'cp_suzi_ford'));
    const bridgeheadEstablished = storySchedule && heldPoints.some(cp => cp.id === 'cp_suzi_ford');
    if (heldPoints.length) {
      const available = jinActive.filter(sq => {
        const mem = this.memories.get(sq.id);
        return mem?.retakePriority && timeSec >= mem.activationTimeSec && sq.orderState !== 'ROUTED';
      });
      for (const preferredOnly of [true, false]) {
        for (const cp of heldPoints) {
          if ([...retakes.values()].includes(cp)) continue;
          const index = available.findIndex(sq =>
            !preferredOnly || this.memories.get(sq.id)?.retakePriority === cp.id);
          if (index < 0) continue;
          retakes.set(available.splice(index, 1)[0].id, cp);
        }
      }
    }

    const pursuerIds = new Set<string>();
    if (withdrawingMing.length > 0) {
      const candidates = jinActive
        .filter((j) => {
          const mem = this.memories.get(j.id);
          return (
            !retakes.has(j.id) && j.orderState !== 'ROUTED' &&
            j.meleeRatio < 0.45 &&
            mem !== undefined &&
            timeSec >= mem.activationTimeSec
          );
        })
        .sort(
          (a, b) =>
            this.computePursuitFitness(a, withdrawingMing[0]) -
            this.computePursuitFitness(b, withdrawingMing[0]),
        );

      const maxPursuers =
        withdrawingMing.length >= 3 ? 3 : withdrawingMing.length >= 2 ? 2 : 1;
      for (let i = 0; i < Math.min(maxPursuers, candidates.length); i++) {
        pursuerIds.add(candidates[i].id);
      }
    }

    for (const jin of jinActive) {
      let mem = this.memories.get(jin.id);
      if (!mem) {
        mem = {
          role: 'front_harass',
          mode: jin.unitType === 'laterjin_cavalry' ? 'SKIRMISH_ORBIT' : 'ADVANCE_SKIRMISH',
          activationTimeSec: 0,
          spawnX: jin.centerX,
          spawnZ: jin.centerZ,
          volleysFired: 0,
          chargeCommitTimer: 0,
          cavStateTimer: 0,
          orbitAngle: 0,
          orbitDir: 1,
          targetSquadId: null,
          flankSign: 1,
          patrolIndex: 0,
          patrolLaps: 0,
        };
        this.memories.set(jin.id, mem);
      }

      if (mem.chargeCommitTimer > 0) {
        mem.chargeCommitTimer = Math.max(0, mem.chargeCommitTimer - dt);
      }
      mem.cavStateTimer += dt;

      if (jin.orderState === 'ROUTED') {
        mem.chargeCommitTimer = 0;
        continue;
      }

      // The campaign lookout stays put until the crossing is established.
      // Then its usual skirmish AI puts pressure on the arriving rear ranks.
      if (bridgeheadEstablished && mem.activationTimeSec === Infinity) mem.activationTimeSec = timeSec;
      if (timeSec < mem.activationTimeSec && mem.role !== 'fort_garrison') {
        mem.mode = 'HOLD_IN_FOREST';
        const nearestMing = this.pickNearest(jin, mingActive);
        directives.set(jin.id, {
          squadId: jin.id,
          mode: 'HOLD_IN_FOREST',
          command: 'HOLD_FORMATION',
          targetX: mem.spawnX,
          targetZ: mem.spawnZ,
          facing: safeAtan2(
            nearestMing.centerX - jin.centerX,
            nearestMing.centerZ - jin.centerZ,
            jin.facing,
          ),
          preferMelee: false,
          targetSquadId: nearestMing.id,
        });
        continue;
      }

      if (mem.role === 'fort_garrison') {
        directives.set(jin.id, this.planHoldWorks(jin, mem, mingActive, capturePoints));
        continue;
      }

      const point = retakes.get(jin.id);
      if (point) {
        // Approach inside the scoring radius on the spawn-facing side, outside
        // the earthwork itself. Only engage defenders still within the objective.
        const approach = safeAtan2(mem.spawnX - point.x, mem.spawnZ - point.z, jin.facing);
        const defenders = mingActive.filter(sq => sq.isVanguardPlayer !== false &&
          hypot(sq.centerX - point.x, sq.centerZ - point.z) <= point.radius);
        const defender = point.contested && defenders.length ? this.pickNearest(jin, defenders) : null;
        const goal = nudgeToSafeTerrain(
          defender?.centerX ?? point.x + Math.sin(approach) * point.radius * 0.6,
          defender?.centerZ ?? point.z + Math.cos(approach) * point.radius * 0.6,
          0.9, jin.unitType === 'laterjin_cavalry',
        );
        this.switchMode(mem, 'RETAKE_POINT');
        mem.targetSquadId = defender?.id ?? null;
        directives.set(jin.id, {
          squadId: jin.id, mode: 'RETAKE_POINT', command: 'MOVE', targetX: goal.x, targetZ: goal.z,
          facing: safeAtan2(goal.x - jin.centerX, goal.z - jin.centerZ, jin.facing),
          preferMelee: true, targetSquadId: mem.targetSquadId, weaponMode: 1, orbitSpeedMul: 1,
        });
        continue;
      }

      if (pursuerIds.has(jin.id) && withdrawingMing.length > 0) {
        directives.set(jin.id, this.planPursuit(jin, mem, withdrawingMing, mingActive));
        continue;
      }

      if (jin.unitType === 'laterjin_heavy_melee') {
        directives.set(jin.id, this.planHeavyMeleeAssault(jin, mem, mingActive, timeSec));
      } else if (jin.unitType === 'laterjin_cavalry') {
        directives.set(jin.id, this.planCavalryManeuver(jin, mem, mingActive, timeSec));
      } else {
        directives.set(jin.id, this.planArcherSkirmish(jin, mem, mingActive, timeSec));
      }
    }

    return { newSpawns, waveIndex: this.currentWaveIndex, directives };
  }

  /**
   * 城寨守军凭险据守（P1 §4）：
   *  - 东坡弓手（jin-pass-garrison / 巡逻结束后的 jin-pass-patrol）：自动 GARRISON，先填箭台（cap 20 / max 24）再上夯土马道朝外射击；
   *  - 渡口重步（jin-ford-garrison / patrol）：卡住正式门内侧（约 2.8m）与鹿角缺口，绝不登墙；
   *  - 两寨 50 游骑：在营外翼侧袭扰接近之敌，严禁追过浑河西岸（严格保持 centerX > -170）或盲冲渡口；
   *  - 营寨被明军占领后：墙上后金守军紧急下墙撤出，不再当作该营友军驻防。
   */
  private planHoldWorks(
    jin: AiSquadView,
    mem: JinSquadMemory,
    mingActive: readonly AiSquadView[],
    capturePoints: readonly CapturePointState[],
  ): AiSquadDirective {
    const home =
      capturePoints.find((p) => hypot(p.x - mem.spawnX, p.z - mem.spawnZ) <= 68) ?? {
        id: '',
        fortId: '',
        name: '',
        shortLabel: '',
        x: mem.spawnX,
        z: mem.spawnZ,
        radius: 28,
        owner: 'laterjin' as const,
        progress: 0,
        contested: false,
      };
    const fortLostToMing = home.owner === 'ming';
    const leash = (home.radius ?? 28) + (jin.unitType === 'laterjin_cavalry' ? 40 : 18);
    // 严格约束：50 游骑与营寨守军绝不追过浑河西岸（保持 centerX > -170）
    const WEST_HUN_CLAMP_X = -158;

    // 1. 营寨已易手给明军：墙上守军立即紧急下墙撤离，停止该营驻防
    if (fortLostToMing) {
      this.switchMode(mem, 'HOLD_WORKS');
      const retreatRawX = Math.max(WEST_HUN_CLAMP_X, home.x + 52);
      const retreatRawZ = home.z + (jin.unitType === 'laterjin_cavalry' ? 18 : 0);
      const retreat = nudgeToSafeTerrain(retreatRawX, retreatRawZ, 1.0, jin.unitType === 'laterjin_cavalry');
      const localEast = mingActive.filter(
        (sq) => sq.centerX > -168 && hypot(sq.centerX - jin.centerX, sq.centerZ - jin.centerZ) <= 34,
      );
      const nearThreat = localEast.length > 0 ? this.pickNearest(jin, localEast) : null;
      const stillOnLostWall =
        Boolean(home.fortId && jin.garrisonFortId === home.fortId) || (jin.onWallRatio ?? 0) > 0;
      if (stillOnLostWall || !nearThreat) {
        return {
          squadId: jin.id,
          mode: 'HOLD_WORKS',
          command: 'MOVE',
          targetX: Math.max(WEST_HUN_CLAMP_X, retreat.x),
          targetZ: retreat.z,
          facing: safeAtan2(retreat.x - jin.centerX, retreat.z - jin.centerZ, jin.facing),
          preferMelee: false,
          targetSquadId: null,
          targetFortId: null,
          weaponMode: jin.unitType === 'laterjin_cavalry' ? 0 : undefined,
          orbitSpeedMul: 1.15,
        };
      }
      const engageGoal = nudgeToSafeTerrain(
        Math.max(WEST_HUN_CLAMP_X, nearThreat.centerX),
        nearThreat.centerZ,
        0.9,
        jin.unitType === 'laterjin_cavalry',
      );
      return {
        squadId: jin.id,
        mode: 'HOLD_WORKS',
        command: jin.unitType === 'laterjin_archer' ? 'HOLD_FORMATION' : 'MOVE',
        targetX: Math.max(WEST_HUN_CLAMP_X, engageGoal.x),
        targetZ: engageGoal.z,
        facing: safeAtan2(nearThreat.centerX - jin.centerX, nearThreat.centerZ - jin.centerZ, jin.facing),
        preferMelee: jin.unitType === 'laterjin_heavy_melee',
        targetSquadId: nearThreat.id,
        targetFortId: null,
        weaponMode: jin.unitType === 'laterjin_cavalry' ? 0 : undefined,
        orbitSpeedMul: 1.05,
      };
    }

    // 2. 50 外围游骑：在营外翼侧袭扰接近之敌，不追过浑河西岸（centerX > -170），不盲冲浅滩
    if (jin.unitType === 'laterjin_cavalry') {
      const eastBankLocal = mingActive.filter(
        (sq) =>
          sq.centerX > -165 &&
          !sq.inFord &&
          hypot(sq.centerX - home.x, sq.centerZ - home.z) <= leash,
      );
      const cavThreat = eastBankLocal.length > 0 ? this.pickNearest(jin, eastBankLocal) : null;
      const flankAnchor = nudgeToSafeTerrain(
        Math.max(WEST_HUN_CLAMP_X, mem.spawnX),
        mem.spawnZ,
        1.0,
        true,
      );
      if (cavThreat) {
        this.switchMode(mem, 'FLANK_HARASS');
        const dx = jin.centerX - cavThreat.centerX;
        const dz = jin.centerZ - cavThreat.centerZ;
        const d = Math.max(0.1, hypot(dx, dz));
        const ux = dx / d;
        const uz = dz / d;
        // 营外 22m 游射绕翼点，严格限制在河东侧（x >= WEST_HUN_CLAMP_X）
        const desiredX = Math.max(WEST_HUN_CLAMP_X, cavThreat.centerX + ux * 22 + uz * 10 * mem.orbitDir);
        const desiredZ = cavThreat.centerZ + uz * 22 - ux * 10 * mem.orbitDir;
        const safeFlank = nudgeToSafeTerrain(desiredX, desiredZ, 1.2, true);
        return {
          squadId: jin.id,
          mode: 'FLANK_HARASS',
          command: 'MOVE',
          targetX: Math.max(WEST_HUN_CLAMP_X, safeFlank.x),
          targetZ: safeFlank.z,
          facing: safeAtan2(safeFlank.x - jin.centerX, safeFlank.z - jin.centerZ, jin.facing),
          preferMelee: false,
          targetSquadId: cavThreat.id,
          targetFortId: null,
          weaponMode: 0,
          orbitSpeedMul: 1.08,
        };
      }
      this.switchMode(mem, 'HOLD_WORKS');
      const drifted = hypot(jin.centerX - flankAnchor.x, jin.centerZ - flankAnchor.z) > 10;
      return {
        squadId: jin.id,
        mode: 'HOLD_WORKS',
        command: drifted ? 'MOVE' : 'HOLD_FORMATION',
        targetX: Math.max(WEST_HUN_CLAMP_X, flankAnchor.x),
        targetZ: flankAnchor.z,
        facing: safeAtan2(home.x - jin.centerX, home.z - jin.centerZ, -Math.PI / 2),
        preferMelee: false,
        targetSquadId: null,
        targetFortId: null,
        weaponMode: 0,
        orbitSpeedMul: 1.0,
      };
    }

    const local = mingActive.filter(
      (sq) => sq.centerX > -165 && hypot(sq.centerX - home.x, sq.centerZ - home.z) <= leash,
    );
    const threat = local.length > 0 ? this.pickNearest(jin, local) : null;
    const hold = nudgeToSafeTerrain(mem.spawnX, mem.spawnZ, 0.9, false);
    const faceX = threat ? threat.centerX : mem.spawnX + Math.sin(jin.facing);
    const faceZ = threat ? threat.centerZ : mem.spawnZ + Math.cos(jin.facing);

    // 3. 东坡弓手（jin-pass-garrison / 巡逻结束后的 jin-pass-patrol）：自动 GARRISON 登箭台与夯土马道朝外射击
    if (jin.unitType === 'laterjin_archer') {
      const route = mem.patrolWaypoints;
      if (route && route.length > 0 && !threat && mem.patrolLaps < 1) {
        this.switchMode(mem, 'PATROL_WORKS');
        let idx = ((mem.patrolIndex % route.length) + route.length) % route.length;
        let dest = nudgeToSafeTerrain(route[idx].x, route[idx].z, 0.9, false);
        if (hypot(dest.x - jin.centerX, dest.z - jin.centerZ) <= 5.2) {
          const nextIdx = (idx + 1) % route.length;
          if (nextIdx === 0) mem.patrolLaps += 1;
          mem.patrolIndex = nextIdx;
          idx = nextIdx;
          dest = nudgeToSafeTerrain(route[idx].x, route[idx].z, 0.9, false);
        }
        if (mem.patrolLaps < 1) {
          return {
            squadId: jin.id,
            mode: 'PATROL_WORKS',
            command: 'MOVE',
            targetX: dest.x,
            targetZ: dest.z,
            facing: safeAtan2(dest.x - jin.centerX, dest.z - jin.centerZ, jin.facing),
            preferMelee: false,
            targetSquadId: null,
            targetFortId: null,
            orbitSpeedMul: 0.42,
          };
        }
      }
      this.switchMode(mem, 'HOLD_WORKS');
      if (home.fortId) {
        return {
          squadId: jin.id,
          mode: 'HOLD_WORKS',
          command: 'GARRISON',
          targetX: home.x,
          targetZ: home.z,
          facing: safeAtan2(faceX - jin.centerX, faceZ - jin.centerZ, -Math.PI / 2),
          preferMelee: false,
          targetSquadId: threat?.id ?? null,
          targetFortId: home.fortId,
          orbitSpeedMul: 1,
        };
      }
    }

    // 4. 渡口重步（刀/巴牙喇）：守正式门内侧（约 2.8m）与鹿角缺口，绝不登墙
    if (threat) {
      this.switchMode(mem, 'HOLD_WORKS');
      const close = hypot(threat.centerX - jin.centerX, threat.centerZ - jin.centerZ) <= 22;
      return {
        squadId: jin.id,
        mode: 'HOLD_WORKS',
        command: close ? 'ATTACK' : 'MOVE',
        targetX: Math.max(WEST_HUN_CLAMP_X, close ? threat.centerX : hold.x),
        targetZ: close ? threat.centerZ : hold.z,
        facing: safeAtan2(faceX - jin.centerX, faceZ - jin.centerZ, jin.facing),
        preferMelee: true,
        targetSquadId: threat.id,
        targetFortId: null,
        orbitSpeedMul: 1,
      };
    }

    const route = mem.patrolWaypoints;
    if (route && route.length > 0) {
      this.switchMode(mem, 'PATROL_WORKS');
      let idx = ((mem.patrolIndex % route.length) + route.length) % route.length;
      let dest = nudgeToSafeTerrain(route[idx].x, route[idx].z, 0.9, false);
      if (hypot(dest.x - jin.centerX, dest.z - jin.centerZ) <= 5.2) {
        const nextIdx = (idx + 1) % route.length;
        if (nextIdx === 0) mem.patrolLaps += 1;
        mem.patrolIndex = nextIdx;
        idx = nextIdx;
        dest = nudgeToSafeTerrain(route[idx].x, route[idx].z, 0.9, false);
      }
      return {
        squadId: jin.id,
        mode: 'PATROL_WORKS',
        command: 'MOVE',
        targetX: dest.x,
        targetZ: dest.z,
        facing: safeAtan2(dest.x - jin.centerX, dest.z - jin.centerZ, jin.facing),
        preferMelee: false,
        targetSquadId: null,
        targetFortId: null,
        orbitSpeedMul: 0.42,
      };
    }

    this.switchMode(mem, 'HOLD_WORKS');
    // 渡口近战守军默认卡在正西正式门内侧约 2.8m 处守门（不登墙）
    const gateHold =
      home.id === 'cp_suzi_ford'
        ? nudgeToSafeTerrain(-119.35, 18.0, 0.5, false)
        : hold;
    const drifted = hypot(jin.centerX - gateHold.x, jin.centerZ - gateHold.z) > 6;
    return {
      squadId: jin.id,
      mode: 'HOLD_WORKS',
      command: drifted ? 'MOVE' : 'HOLD_FORMATION',
      targetX: gateHold.x,
      targetZ: gateHold.z,
      facing: -Math.PI / 2,
      preferMelee: true,
      targetSquadId: null,
      targetFortId: null,
      orbitSpeedMul: 1,
    };
  }

  private planHeavyMeleeAssault(
    jin: AiSquadView,
    mem: JinSquadMemory,
    mingActive: readonly AiSquadView[],
    timeSec: number,
  ): AiSquadDirective {
    const target = this.selectTargetForHeavy(jin, mem, mingActive, timeSec);
    mem.targetSquadId = target.id;

    const dx = target.centerX - jin.centerX;
    const dz = target.centerZ - jin.centerZ;
    const dist = hypot(dx, dz);
    const facing = safeAtan2(dx, dz, jin.facing);
    const safe = nudgeToSafeTerrain(target.centerX, target.centerZ, 0.9);

    // 巴牙喇重步节奏压迫：距 >14m 且目标尚稳固时稳阵压近以省体力，抵近 <=14m 或目标动摇再拔刀冲锋爆发
    const steadyAdvance = dist > 14.0 && target.orderState === 'STEADY';
    const mode: JinAiMode = steadyAdvance ? 'ADVANCE_SKIRMISH' : 'MELEE_CHARGE';
    mem.mode = mode;

    return {
      squadId: jin.id,
      mode,
      command: 'MOVE',
      targetX: safe.x,
      targetZ: safe.z,
      facing,
      preferMelee: true,
      targetSquadId: target.id,
    };
  }

  private switchMode(mem: JinSquadMemory, nextMode: JinAiMode): void {
    if (mem.mode !== nextMode) {
      mem.mode = nextMode;
      mem.cavStateTimer = 0;
    }
  }

  private findNearestCavalryThreat(
    jin: AiSquadView,
    mingActive: readonly AiSquadView[],
  ): AiSquadView | null {
    let best: AiSquadView | null = null;
    let bestDist = Infinity;
    for (const m of mingActive) {
      if (m.orderState === 'ROUTED') continue;
      const d = hypot(m.centerX - jin.centerX, m.centerZ - jin.centerZ);
      const isBracedSpearThreat =
        m.unitType === 'ming_spearman' &&
        (m.command === 'HOLD_FORMATION' || m.command === 'STOP') &&
        d < AI_FLANK_TUNING.SCREEN_AVOID_RADIUS_M;
      const isCavChargeThreat =
        (m.unitType === 'ming_cavalry' || m.unitType === 'ming_liaodong_cavalry') &&
        d < AI_FLANK_TUNING.SCREEN_AVOID_RADIUS_M - 2.0;
      if ((isBracedSpearThreat || isCavChargeThreat) && d < bestDist) {
        bestDist = d;
        best = m;
      }
    }
    return best;
  }

  private isTargetIsolated(target: AiSquadView, mingActive: readonly AiSquadView[]): boolean {
    const isMingRanged =
      target.unitType === 'ming_matchlock' || target.unitType === 'ming_archer';
    if (isMingRanged && target.screenState === 'SCREENED') {
      return false;
    }
    if (isMingRanged && target.screenState === 'EXPOSED') {
      return true;
    }
    for (const m of mingActive) {
      if (m.id === target.id || m.orderState === 'ROUTED') continue;
      if (
        m.unitType === 'ming_spearman' ||
        m.unitType === 'ming_shield_guard' ||
        m.unitType === 'ming_cavalry' ||
        m.unitType === 'ming_liaodong_cavalry'
      ) {
        if (hypot(m.centerX - target.centerX, m.centerZ - target.centerZ) < 16.0) {
          return false;
        }
      }
    }
    return true;
  }

  private computeOrbitWaypoint(
    jin: AiSquadView,
    mem: JinSquadMemory,
    target: AiSquadView,
    ux: number,
    uz: number,
    dist: number,
    desiredRadius: number,
  ): { x: number; z: number } {
    const radialErr = dist - desiredRadius;
    const leadArc = 16.0;
    const tryDir = (dir: 1 | -1) => {
      const txDir = uz * dir;
      const tzDir = -ux * dir;
      const rawX = jin.centerX + txDir * leadArc - ux * Math.max(-10, Math.min(10, radialErr * 0.72));
      const rawZ = jin.centerZ + tzDir * leadArc - uz * Math.max(-10, Math.min(10, radialErr * 0.72));
      return nudgeToSafeTerrain(rawX, rawZ, 1.3, true);
    };

    const primary = tryDir(mem.orbitDir);
    if (hypot(primary.x - jin.centerX, primary.z - jin.centerZ) >= 6.0) {
      return primary;
    }

    const flipped: 1 | -1 = mem.orbitDir === 1 ? -1 : 1;
    const secondary = tryDir(flipped);
    if (hypot(secondary.x - jin.centerX, secondary.z - jin.centerZ) >= 6.0) {
      mem.orbitDir = flipped;
      return secondary;
    }

    const fallbackAway = nudgeToSafeTerrain(
      target.centerX + ux * desiredRadius,
      target.centerZ + uz * desiredRadius,
      1.3,
      true,
    );
    return fallbackAway;
  }

  private planCavalryManeuver(
    jin: AiSquadView,
    mem: JinSquadMemory,
    mingActive: readonly AiSquadView[],
    timeSec: number,
  ): AiSquadDirective {
    const target = this.selectTargetForCavalry(jin, mem, mingActive, timeSec);
    mem.targetSquadId = target.id;

    const dx = target.centerX - jin.centerX;
    const dz = target.centerZ - jin.centerZ;
    const dist = hypot(dx, dz);
    const toTargetFacing = safeAtan2(dx, dz, jin.facing);

    const toJinX = jin.centerX - target.centerX;
    const toJinZ = jin.centerZ - target.centerZ;
    const invLen = dist > 0.01 ? 1 / dist : 0;
    const ux = invLen > 0 ? toJinX * invLen : -Math.sin(toTargetFacing);
    const uz = invLen > 0 ? toJinZ * invLen : -Math.cos(toTargetFacing);

    const tFwdX = Math.sin(target.facing);
    const tFwdZ = Math.cos(target.facing);
    const inFrontDot = tFwdX * ux + tFwdZ * uz;

    const targetBracedSpear =
      target.unitType === 'ming_spearman' &&
      target.orderState !== 'ROUTED' &&
      (target.command === 'HOLD_FORMATION' || target.command === 'STOP');
    const frontalBracedSpear = targetBracedSpear && inFrontDot > 0.2;

    const quiverRatio = jin.quiverRatio ?? 1.0;
    const boggedSec = jin.meleeBoggedSec ?? 0;
    const nearestThreat = this.findNearestCavalryThreat(jin, mingActive);
    const targetIsolated = this.isTargetIsolated(target, mingActive);
    const targetIsMingRanged =
      target.unitType === 'ming_matchlock' || target.unitType === 'ming_archer';
    const targetExposedRanged = targetIsMingRanged && target.screenState === 'EXPOSED';
    const targetScreenedRanged = targetIsMingRanged && target.screenState === 'SCREENED';

    // 若目标远程营重新获得长枪/明骑掩护（SCREENED），立刻中止未接战的切后冲锋，收敛回游射避锋【游戏改编】
    if (targetScreenedRanged && mem.mode === 'SABER_CHARGE' && jin.meleeRatio < 0.25) {
      mem.chargeCommitTimer = 0;
    }

    // 1. 脱离重整态（带滞回退出）
    const shouldEnterDisengage =
      (boggedSec >= 7.0 && target.morale > 45) || (jin.morale < 35 && jin.meleeRatio >= 0.15);
    const shouldStayDisengage =
      mem.mode === 'DISENGAGE_REGROUP' &&
      mem.cavStateTimer < 9.0 &&
      (dist <= 32 || jin.morale <= 45 || mem.cavStateTimer < 1.5);

    if (shouldEnterDisengage || shouldStayDisengage) {
      this.switchMode(mem, 'DISENGAGE_REGROUP');
      mem.chargeCommitTimer = 0;
      const sx = mem.spawnX - jin.centerX;
      const sz = mem.spawnZ - jin.centerZ;
      const sLen = hypot(sx, sz);
      const escX = sLen > 1 ? sx / sLen : ux;
      const escZ = sLen > 1 ? sz / sLen : uz;
      const safeRetreat = nudgeToSafeTerrain(
        jin.centerX + (ux * 0.7 + escX * 0.3) * 24,
        jin.centerZ + (uz * 0.7 + escZ * 0.3) * 24,
        1.4,
        true,
      );
      return {
        squadId: jin.id,
        mode: 'DISENGAGE_REGROUP',
        command: 'MOVE',
        targetX: safeRetreat.x,
        targetZ: safeRetreat.z,
        facing: safeAtan2(safeRetreat.x - jin.centerX, safeRetreat.z - jin.centerZ, jin.facing),
        preferMelee: false,
        targetSquadId: target.id,
        weaponMode: 0,
        orbitSpeedMul: 1.28,
      };
    }

    // 2. 归弓拔刀决死突击态（严格过滤正面拒马长枪、登墙守军与受掩护的 SCREENED 远程营；优先切入 EXPOSED 孤立远程营）
    const exposedRangedCutCharge =
      targetExposedRanged && nearestThreat === null && dist < 34.0;
    const chargeOpportunity =
      !frontalBracedSpear &&
      !(target.garrisonFortId && (target.onWallRatio ?? 0) > 0.35) &&
      (!targetScreenedRanged ||
        target.orderState === 'ROUTED' ||
        target.morale < 32 ||
        quiverRatio <= 0.12) &&
      (target.morale < 42 ||
        target.orderState === 'WAVERING' ||
        target.orderState === 'ROUTED' ||
        exposedRangedCutCharge ||
        (targetIsMingRanged && targetIsolated && dist < 34 && nearestThreat === null) ||
        (!targetBracedSpear && inFrontDot < -0.25 && dist < 32 && nearestThreat === null) ||
        quiverRatio <= 0.15 ||
        jin.meleeRatio >= 0.32);
    const staySaberCharge =
      mem.mode === 'SABER_CHARGE' &&
      mem.chargeCommitTimer > 0 &&
      !targetScreenedRanged &&
      !(frontalBracedSpear && jin.meleeRatio < 0.25);

    if (chargeOpportunity || staySaberCharge) {
      this.switchMode(mem, 'SABER_CHARGE');
      if (mem.chargeCommitTimer <= 0) mem.chargeCommitTimer = 6.5;

      const sideLead = dist > 14 && dist < 52 ? 6.0 * mem.flankSign : 0;
      const perpX = dist > 0.1 ? -dz / dist : 0;
      const perpZ = dist > 0.1 ? dx / dist : 0;
      const safeCharge = nudgeToSafeTerrain(
        target.centerX + perpX * sideLead,
        target.centerZ + perpZ * sideLead,
        1.0,
        true,
      );

      return {
        squadId: jin.id,
        mode: 'SABER_CHARGE',
        command: 'CHARGE',
        targetX: safeCharge.x,
        targetZ: safeCharge.z,
        facing: toTargetFacing,
        preferMelee: true,
        targetSquadId: target.id,
        weaponMode: 1,
        orbitSpeedMul: 1.56,
      };
    }

    // 3. 遇枪/护翼明骑后撤盘马回射（带 26m / 2s 滞回）
    const shouldEnterKite =
      quiverRatio > 0.08 &&
      ((frontalBracedSpear && dist < 23.0) ||
        nearestThreat !== null ||
        (targetScreenedRanged && dist < 24.0) ||
        (dist < 14.0 && target.orderState !== 'ROUTED'));
    const shouldStayKite =
      mem.mode === 'PARTHIAN_KITE' &&
      quiverRatio > 0.08 &&
      (dist < 26.0 || mem.cavStateTimer < 2.0);

    if (shouldEnterKite || shouldStayKite) {
      this.switchMode(mem, 'PARTHIAN_KITE');
      const refThreat = nearestThreat ?? target;
      const rx = jin.centerX - refThreat.centerX;
      const rz = jin.centerZ - refThreat.centerZ;
      const rLen = Math.max(0.1, hypot(rx, rz));
      const rux = rx / rLen;
      const ruz = rz / rLen;
      const primaryX = jin.centerX + rux * 18 + ruz * 9 * mem.orbitDir;
      const primaryZ = jin.centerZ + ruz * 18 - rux * 9 * mem.orbitDir;
      let safeKite = nudgeToSafeTerrain(primaryX, primaryZ, 1.3, true);
      if (hypot(safeKite.x - jin.centerX, safeKite.z - jin.centerZ) < 6.0) {
        mem.orbitDir = mem.orbitDir === 1 ? -1 : 1;
        safeKite = nudgeToSafeTerrain(
          jin.centerX + rux * 18 + ruz * 9 * mem.orbitDir,
          jin.centerZ + ruz * 18 - rux * 9 * mem.orbitDir,
          1.3,
          true,
        );
      }

      return {
        squadId: jin.id,
        mode: 'PARTHIAN_KITE',
        command: 'MOVE',
        targetX: safeKite.x,
        targetZ: safeKite.z,
        facing: safeAtan2(safeKite.x - jin.centerX, safeKite.z - jin.centerZ, jin.facing),
        preferMelee: false,
        targetSquadId: target.id,
        weaponMode: 0,
        orbitSpeedMul: 1.18,
      };
    }

    // 4. 针对 EXPOSED 明军远程营主动绕翼切后（或侧翼高速掠射）【游戏改编】
    if (
      targetExposedRanged &&
      nearestThreat === null &&
      !(target.garrisonFortId && (target.onWallRatio ?? 0) > 0.35) &&
      dist <= AI_FLANK_TUNING.FLANK_CUT_MAX_DIST_M
    ) {
      this.switchMode(mem, 'FLANK_HARASS');
      const perpX = dist > 0.1 ? -dz / dist : 0;
      const perpZ = dist > 0.1 ? dx / dist : 0;
      const flankBias =
        dist > 38 ? AI_FLANK_TUNING.FLANK_OFFSET_M : AI_FLANK_TUNING.FLANK_OFFSET_M * 0.55;
      const rearLead = -tFwdX * 8.0;
      const rearLeadZ = -tFwdZ * 8.0;
      const cutGoal = nudgeToSafeTerrain(
        target.centerX + perpX * flankBias * mem.flankSign + rearLead,
        target.centerZ + perpZ * flankBias * mem.flankSign + rearLeadZ,
        1.2,
        true,
      );
      return {
        squadId: jin.id,
        mode: 'FLANK_HARASS',
        command: 'MOVE',
        targetX: cutGoal.x,
        targetZ: cutGoal.z,
        facing: safeAtan2(cutGoal.x - jin.centerX, cutGoal.z - jin.centerZ, toTargetFacing),
        preferMelee: dist < 36,
        targetSquadId: target.id,
        weaponMode: dist < 34 ? 1 : 0,
        orbitSpeedMul: 1.24,
      };
    }

    if (quiverRatio > 0.15 && inFrontDot < 0.25 && dist <= 34.0 && !targetScreenedRanged) {
      this.switchMode(mem, 'FLANK_HARASS');
      const flankPt = this.computeOrbitWaypoint(jin, mem, target, ux, uz, dist, 20.0);
      return {
        squadId: jin.id,
        mode: 'FLANK_HARASS',
        command: 'MOVE',
        targetX: flankPt.x,
        targetZ: flankPt.z,
        facing: safeAtan2(flankPt.x - jin.centerX, flankPt.z - jin.centerZ, jin.facing),
        preferMelee: false,
        targetSquadId: target.id,
        weaponMode: 0,
        orbitSpeedMul: 1.22,
      };
    }

    // 5. 默认主态：左倾绕阵游射（目标落在马体左侧 45°..125° 最佳射界）
    this.switchMode(mem, 'SKIRMISH_ORBIT');
    const orbitPt =
      dist > 34.0
        ? nudgeToSafeTerrain(
            target.centerX + ux * 24 + uz * 10 * mem.orbitDir,
            target.centerZ + uz * 24 - ux * 10 * mem.orbitDir,
            1.3,
            true,
          )
        : this.computeOrbitWaypoint(jin, mem, target, ux, uz, dist, 25.0);

    return {
      squadId: jin.id,
      mode: 'SKIRMISH_ORBIT',
      command: 'MOVE',
      targetX: orbitPt.x,
      targetZ: orbitPt.z,
      facing: safeAtan2(orbitPt.x - jin.centerX, orbitPt.z - jin.centerZ, jin.facing),
      preferMelee: false,
      targetSquadId: target.id,
      weaponMode: 0,
      orbitSpeedMul: 1.08,
    };
  }

  private planArcherSkirmish(
    jin: AiSquadView,
    mem: JinSquadMemory,
    mingActive: readonly AiSquadView[],
    timeSec: number,
  ): AiSquadDirective {
    const target = this.selectTargetForArcher(jin, mem, mingActive, timeSec);
    mem.targetSquadId = target.id;

    const dx = target.centerX - jin.centerX;
    const dz = target.centerZ - jin.centerZ;
    const dist = hypot(dx, dz);
    const facing = safeAtan2(dx, dz, jin.facing);

    if (this.shouldArcherCommitMelee(jin, mem, target, dist)) {
      mem.mode = 'MELEE_CHARGE';
      if (mem.chargeCommitTimer <= 0) mem.chargeCommitTimer = 7.5;

      const sideOffset =
        dist > 8.5 && target.unitType === 'ming_spearman' && target.command === 'HOLD_FORMATION'
          ? 4.5 * mem.flankSign
          : 0;
      const perpX = dist > 0.1 ? -dz / dist : 0;
      const perpZ = dist > 0.1 ? dx / dist : 0;
      const safe = nudgeToSafeTerrain(
        target.centerX + perpX * sideOffset,
        target.centerZ + perpZ * sideOffset,
        0.9,
      );

      return {
        squadId: jin.id,
        mode: 'MELEE_CHARGE',
        command: 'MOVE',
        targetX: safe.x,
        targetZ: safe.z,
        facing,
        preferMelee: true,
        targetSquadId: target.id,
      };
    }

    const preferredDist = this.getPreferredSkirmishDistance(mem.role, target);
    if (dist <= preferredDist + 4.5 && dist >= 12.5) {
      mem.mode = 'VOLLEY_PRESSURE';
      let holdX = jin.centerX;
      let holdZ = jin.centerZ;
      let stepBack = false;

      if (
        dist < 15.5 &&
        (target.unitType === 'ming_spearman' || target.unitType === 'ming_shield_guard') &&
        !fastIsInForest(jin.centerX, jin.centerZ)
      ) {
        const invDist = dist > 0.01 ? 1 / dist : 1;
        const safeBack = nudgeToSafeTerrain(
          jin.centerX - dx * invDist * 5.0,
          jin.centerZ - dz * invDist * 5.0,
          1.0,
        );
        holdX = safeBack.x;
        holdZ = safeBack.z;
        stepBack = true;
      }

      return {
        squadId: jin.id,
        mode: 'VOLLEY_PRESSURE',
        command: stepBack ? 'MOVE' : 'STOP',
        targetX: holdX,
        targetZ: holdZ,
        facing,
        preferMelee: false,
        targetSquadId: target.id,
      };
    }

    mem.mode = 'ADVANCE_SKIRMISH';
    const nx = dist > 0.1 ? dx / dist : 0;
    const nz = dist > 0.1 ? dz / dist : 1;
    const flankArc =
      mem.role === 'east_flank' || mem.role === 'flank_envelop'
        ? 10.0 * mem.flankSign
        : mem.role === 'north_pressure'
          ? -6.0
          : 0;

    let safeStand = nudgeToSafeTerrain(
      target.centerX - nx * preferredDist - nz * flankArc,
      target.centerZ - nz * preferredDist + nx * flankArc,
      1.2,
    );
    if (getMapRegion(safeStand.x, safeStand.z) !== getMapRegion(target.centerX, target.centerZ)) {
      safeStand = nudgeToSafeTerrain(target.centerX, target.centerZ, 1.2);
    }

    return {
      squadId: jin.id,
      mode: 'ADVANCE_SKIRMISH',
      command: 'MOVE',
      targetX: safeStand.x,
      targetZ: safeStand.z,
      facing,
      preferMelee: false,
      targetSquadId: target.id,
    };
  }

  private computePursuitFitness(jin: AiSquadView, withdrawing: AiSquadView): number {
    const dist = hypot(jin.centerX - withdrawing.centerX, jin.centerZ - withdrawing.centerZ);
    let bonus = 0;
    if (jin.unitType === 'laterjin_cavalry') bonus -= 42;
    const mem = this.memories.get(jin.id);
    if (mem) {
      if (mem.role === 'pursuit_cutoff') bonus -= 32;
      else if (mem.role === 'flank_envelop') bonus -= 16;
    }
    return dist + bonus + jin.meleeRatio * 34;
  }

  private planPursuit(
    jin: AiSquadView,
    mem: JinSquadMemory,
    withdrawingMing: readonly AiSquadView[],
    allMing: readonly AiSquadView[],
  ): AiSquadDirective {
    mem.mode = 'PURSUIT_CUTOFF';

    let blocker: AiSquadView | null = null;
    let blockerDist = Infinity;
    for (const m of allMing) {
      if (m.command === 'WITHDRAW') continue;
      const d = hypot(m.centerX - jin.centerX, m.centerZ - jin.centerZ);
      if (d < 15.0 && d < blockerDist) {
        blockerDist = d;
        blocker = m;
      }
    }

    if (blocker) {
      const safeBlock = nudgeToSafeTerrain(blocker.centerX, blocker.centerZ, 0.9);
      return {
        squadId: jin.id,
        mode: 'MELEE_CHARGE',
        command: 'MOVE',
        targetX: safeBlock.x,
        targetZ: safeBlock.z,
        facing: safeAtan2(blocker.centerX - jin.centerX, blocker.centerZ - jin.centerZ, jin.facing),
        preferMelee: true,
        targetSquadId: blocker.id,
        weaponMode: 1,
        orbitSpeedMul: 1.4,
      };
    }

    const target = this.pickNearest(jin, withdrawingMing);
    const dist = hypot(target.centerX - jin.centerX, target.centerZ - jin.centerZ);
    const evac = WORLD.evacZone;
    const toEvacX = evac.x - target.centerX;
    const toEvacZ = evac.z - target.centerZ;
    const toEvacLen = hypot(toEvacX, toEvacZ);
    const invEvacLen = toEvacLen > 0.01 ? 1 / toEvacLen : 0;

    const lead = dist > 14 ? Math.min(16, dist * 0.35) : 0;
    const isCavJin = jin.unitType === 'laterjin_cavalry';
    const intercept = nudgeToSafeTerrain(
      target.centerX + toEvacX * invEvacLen * lead,
      target.centerZ + toEvacZ * invEvacLen * lead,
      1.0,
      isCavJin,
    );

    const preferMelee =
      jin.unitType !== 'laterjin_archer' ||
      dist < 18 ||
      target.orderState === 'WAVERING' ||
      target.orderState === 'ROUTED' ||
      target.unitType === 'ming_matchlock' ||
      target.unitType === 'ming_archer';
    const cavCloseOrDry =
      jin.unitType === 'laterjin_cavalry' && ((jin.quiverRatio ?? 1) <= 0.15 || dist < 16);

    return {
      squadId: jin.id,
      mode: 'PURSUIT_CUTOFF',
      command: 'MOVE',
      targetX: intercept.x,
      targetZ: intercept.z,
      facing: safeAtan2(target.centerX - jin.centerX, target.centerZ - jin.centerZ, jin.facing),
      preferMelee: jin.unitType === 'laterjin_cavalry' ? cavCloseOrDry : preferMelee,
      targetSquadId: target.id,
      weaponMode: cavCloseOrDry || jin.unitType !== 'laterjin_cavalry' ? 1 : 0,
      orbitSpeedMul: 1.38,
    };
  }

  private selectTargetForHeavy(
    jin: AiSquadView,
    mem: JinSquadMemory,
    mingActive: readonly AiSquadView[],
    timeSec: number,
  ): AiSquadView {
    let best = mingActive[0];
    let bestScore = Infinity;

    for (const m of mingActive) {
      let score = hypot(m.centerX - jin.centerX, m.centerZ - jin.centerZ);
      if (m.unitType === 'ming_shield_guard' || m.unitType === 'ming_spearman') score -= 12;
      if (m.inCamp) score -= 8;
      if (m.orderState === 'WAVERING') score -= 10;
      if (
        m.isVanguardPlayer === false &&
        (timeSec >= 540 ||
          m.aliveCount <= 18 ||
          m.orderState === 'ROUTED' ||
          m.centerX < WORLD.suziConfluenceFord.x - 15)
      ) {
        score += 220;
      }
      if (mem.role === 'north_pressure' && m.centerZ < 5) score -= 14;
      if (mem.role === 'east_flank' && m.centerZ > -5) score -= 14;
      if (m.id === mem.targetSquadId) score -= 8;

      if (score < bestScore) {
        bestScore = score;
        best = m;
      }
    }
    return best;
  }

  private selectTargetForCavalry(
    jin: AiSquadView,
    mem: JinSquadMemory,
    mingActive: readonly AiSquadView[],
    timeSec: number,
  ): AiSquadView {
    let best = mingActive[0];
    let bestScore = Infinity;

    for (const m of mingActive) {
      let score = hypot(m.centerX - jin.centerX, m.centerZ - jin.centerZ);
      const isMingRanged = m.unitType === 'ming_matchlock' || m.unitType === 'ming_archer';
      if (isMingRanged) {
        score -= m.unitType === 'ming_matchlock' ? 18 : 14;
        if (m.screenState === 'EXPOSED') {
          score -= AI_FLANK_TUNING.EXPOSED_RANGED_PRIORITY_BONUS;
        } else if (m.screenState === 'SCREENED') {
          // 受掩护的明军远程营降低切后冲动，转为外围游射或另寻破绽【游戏改编】
          score -= AI_FLANK_TUNING.SCREENED_RANGED_PENALTY;
        }
      }
      if (m.garrisonFortId && (m.onWallRatio ?? 0) > 0.3) score += 95;
      if (m.orderState === 'ROUTED' && m.isVanguardPlayer !== false) score -= 22;
      else if (m.orderState === 'WAVERING') score -= 16;
      else if (m.orderState === 'SHAKEN') score -= 6;
      if (m.command === 'WITHDRAW' || m.onWithdrawalPath) score -= 24;
      if (
        m.isVanguardPlayer === false &&
        (timeSec >= 540 ||
          m.aliveCount <= 18 ||
          m.orderState === 'ROUTED' ||
          m.centerX < WORLD.suziConfluenceFord.x - 15)
      ) {
        score += 220;
      }

      if (m.unitType === 'ming_spearman' && (m.command === 'HOLD_FORMATION' || m.command === 'STOP')) {
        score += 28;
      }
      if (
        mem.role === 'pursuit_cutoff' &&
        m.centerX < WORLD.suziConfluenceFord.x - 20 &&
        (m.isVanguardPlayer !== false || m.command === 'WITHDRAW')
      ) {
        score -= 16;
      }
      if (m.id === mem.targetSquadId) score -= 7;

      if (score < bestScore) {
        bestScore = score;
        best = m;
      }
    }
    return best;
  }

  private selectTargetForArcher(
    jin: AiSquadView,
    mem: JinSquadMemory,
    mingActive: readonly AiSquadView[],
    timeSec: number,
  ): AiSquadView {
    let best = mingActive[0];
    let bestScore = Infinity;

    for (const m of mingActive) {
      let score = hypot(m.centerX - jin.centerX, m.centerZ - jin.centerZ);
      if (m.orderState === 'WAVERING') score -= 10;
      else if (m.orderState === 'SHAKEN') score -= 5;
      if (m.unitType === 'ming_matchlock' || m.unitType === 'ming_archer') score -= 10;
      if (m.garrisonFortId && (m.onWallRatio ?? 0) > 0.25) score -= 12;
      if (m.unitType === 'ming_spearman') score -= 6;
      if (m.unitType === 'ming_shield_guard') score += 8;
      if (
        m.isVanguardPlayer === false &&
        (timeSec >= 540 ||
          m.aliveCount <= 18 ||
          m.orderState === 'ROUTED' ||
          m.centerX < WORLD.suziConfluenceFord.x - 15)
      ) {
        score += 220;
      }
      if (mem.role === 'north_pressure' && m.centerZ < 0) score -= 12;
      if (mem.role === 'flank_envelop' && m.centerZ > 10) score -= 12;
      if (m.id === mem.targetSquadId) score -= 6.5;

      if (score < bestScore) {
        bestScore = score;
        best = m;
      }
    }
    return best;
  }

  private shouldArcherCommitMelee(
    jin: AiSquadView,
    mem: JinSquadMemory,
    target: AiSquadView,
    dist: number,
  ): boolean {
    if (target.garrisonFortId && (target.onWallRatio ?? 0) > 0.3) return false;
    if ((jin.quiverRatio ?? 1) <= 0.05) return true;
    if (jin.meleeRatio >= 0.25) return true;
    if (mem.chargeCommitTimer > 0 && dist < 26) return true;
    if (jin.orderState === 'WAVERING' && dist > 11.5) return false;
    if ((target.orderState === 'WAVERING' || target.orderState === 'ROUTED') && dist < 30) return true;
    if (
      (target.unitType === 'ming_matchlock' || target.unitType === 'ming_archer') &&
      dist < 26 &&
      mem.volleysFired >= 1
    ) {
      return true;
    }
    if (target.orderState === 'SHAKEN' && mem.volleysFired >= 2 && dist < 28) return true;
    if (mem.volleysFired >= 3 && dist < 28) return true;
    return dist < 11.5;
  }

  private getPreferredSkirmishDistance(role: JinTacticalRole, target: AiSquadView): number {
    if (target.unitType === 'ming_matchlock' || target.unitType === 'ming_archer') return 24.5;
    if (role === 'north_pressure') return 24.0;
    if (role === 'front_harass') return 22.5;
    return 21.5;
  }

  private pickNearest(from: AiSquadView, list: readonly AiSquadView[]): AiSquadView {
    let best = list[0];
    let bestD = Infinity;
    for (const item of list) {
      const d = hypot(item.centerX - from.centerX, item.centerZ - from.centerZ);
      if (d < bestD) {
        bestD = d;
        best = item;
      }
    }
    return best;
  }
}
