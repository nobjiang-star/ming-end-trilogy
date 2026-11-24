/**
 * 模块：aiController（ADR-021 八旗多兵种协同战术 AI 与三波次合围演进）
 * 支持自适应 scaleRatio（0.5 流畅档 580 人 / 1.0 标准极清档 1,160 人），
 * 严格保持巴牙喇重步强攻、八旗铁骑侧翼迂回、弓步齐射暗射与合围逻辑。
 */
import {
  WORLD,
  getMapRegion,
  type Faction,
  type OrderState,
  type SquadCommand,
  type UnitType,
} from '../shared/contracts';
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
  | 'pursuit_cutoff';

export type JinAiMode =
  | 'HOLD_IN_FOREST'
  | 'ADVANCE_SKIRMISH'
  | 'VOLLEY_PRESSURE'
  | 'MELEE_CHARGE'
  | 'FLANK_MANEUVER'
  | 'PURSUIT_CUTOFF';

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
}

export interface AiUpdateResult {
  newSpawns: JinSquadSpawnSpec[];
  waveIndex: number;
  directives: Map<string, AiSquadDirective>;
}

interface JinSquadMemory {
  role: JinTacticalRole;
  mode: JinAiMode;
  activationTimeSec: number;
  spawnX: number;
  spawnZ: number;
  volleysFired: number;
  chargeCommitTimer: number;
  targetSquadId: string | null;
  flankSign: number;
}

/** 开局部署的后金八旗初始 6 支大军（90+85+80+85+80+100 = 520 @ scaleRatio=1.0） */
export const INITIAL_JIN_SQUADS: readonly JinSquadSpawnSpec[] = [
  {
    id: 'jin-arch-1',
    name: '正白旗 · 吉林崖西坡弓营',
    unitType: 'laterjin_archer',
    count: 90,
    spawnX: 96,
    spawnZ: -24,
    facing: -1.45,
    role: 'front_harass',
    activationDelaySec: 0,
    waveIndex: 1,
  },
  {
    id: 'jin-heavy-1',
    name: '镶白旗 · 吉林崖守军巴牙喇',
    unitType: 'laterjin_heavy_melee',
    count: 85,
    spawnX: 88,
    spawnZ: -12,
    facing: -1.55,
    role: 'north_pressure',
    activationDelaySec: 15,
    waveIndex: 1,
  },
  {
    id: 'jin-cav-1',
    name: '镶黄旗 · 浑河渡口铁骑',
    unitType: 'laterjin_cavalry',
    count: 80,
    spawnX: 88,
    spawnZ: -28,
    facing: -1.8,
    role: 'flank_envelop',
    activationDelaySec: 35,
    waveIndex: 1,
  },
  {
    id: 'jin-heavy-2',
    name: '正黄旗 · 吉林崖南翼重步',
    unitType: 'laterjin_heavy_melee',
    count: 85,
    spawnX: 90,
    spawnZ: 10,
    facing: -1.65,
    role: 'east_flank',
    activationDelaySec: 55,
    waveIndex: 1,
  },
  {
    id: 'jin-cav-2',
    name: '正红旗 · 苏子河截渡铁骑',
    unitType: 'laterjin_cavalry',
    count: 80,
    spawnX: 44,
    spawnZ: 96,
    facing: -1.2,
    role: 'flank_envelop',
    activationDelaySec: 90,
    waveIndex: 1,
  },
  {
    id: 'jin-arch-2',
    name: '镶红旗 · 萨尔浒攻坚弓营',
    unitType: 'laterjin_archer',
    count: 100,
    spawnX: 16,
    spawnZ: 112,
    facing: -0.9,
    role: 'front_harass',
    activationDelaySec: 120,
    waveIndex: 1,
  },
];

interface ScheduledReinforcement {
  triggerTimeSec: number;
  triggerOnJilin?: boolean;
  waveIndex: number;
  spec: JinSquadSpawnSpec;
}

/** 第 2 波（破敌前哨/推进吉林崖/330s 触发东路二旗援军 +320 @ 1.0）与第 3 波（750s/900s 六旗合围 +320 @ 1.0），总计 1,160 */
export const REINFORCEMENT_WAVES: readonly ScheduledReinforcement[] = [
  {
    triggerTimeSec: 330,
    triggerOnJilin: true,
    waveIndex: 2,
    spec: {
      id: 'jin-arch-3',
      name: '镶蓝旗 · 吉林崖东援弓营',
      unitType: 'laterjin_archer',
      count: 160,
      spawnX: 144,
      spawnZ: -28,
      facing: -1.6,
      role: 'north_pressure',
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
      name: '正蓝旗 · 东山巴牙喇援军',
      unitType: 'laterjin_heavy_melee',
      count: 160,
      spawnX: 142,
      spawnZ: -8,
      facing: -1.7,
      role: 'east_flank',
      activationDelaySec: 0,
      waveIndex: 2,
    },
  },
  {
    triggerTimeSec: 750,
    waveIndex: 3,
    spec: {
      id: 'jin-cav-3',
      name: '正黄旗 · 六旗合围铁骑',
      unitType: 'laterjin_cavalry',
      count: 160,
      spawnX: 8,
      spawnZ: 132,
      facing: -0.6,
      role: 'pursuit_cutoff',
      activationDelaySec: 0,
      waveIndex: 3,
    },
  },
  {
    triggerTimeSec: 900,
    waveIndex: 3,
    spec: {
      id: 'jin-arch-4',
      name: '正红旗 · 夜战暗射合围营',
      unitType: 'laterjin_archer',
      count: 160,
      spawnX: 34,
      spawnZ: 134,
      facing: -0.5,
      role: 'flank_envelop',
      activationDelaySec: 0,
      waveIndex: 3,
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
  }

  public registerSquad(spec: JinSquadSpawnSpec, nowSec: number): void {
    const flankSign = spec.spawnZ >= 0 || spec.role === 'east_flank' ? 1 : -1;
    this.memories.set(spec.id, {
      role: spec.role,
      mode: spec.activationDelaySec > 0 ? 'HOLD_IN_FOREST' : 'ADVANCE_SKIRMISH',
      activationTimeSec: nowSec + spec.activationDelaySec,
      spawnX: spec.spawnX,
      spawnZ: spec.spawnZ,
      volleysFired: 0,
      chargeCommitTimer: 0,
      targetSquadId: null,
      flankSign,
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
  ): AiUpdateResult {
    const newSpawns: JinSquadSpawnSpec[] = [];

    for (const wave of REINFORCEMENT_WAVES) {
      const fired = wave.triggerOnJilin
        ? jilinTriggered || forceWave3
        : timeSec >= wave.triggerTimeSec || forceWave3;
      if (fired && !this.spawnedReinforcementIds.has(wave.spec.id)) {
        this.spawnedReinforcementIds.add(wave.spec.id);
        if (wave.waveIndex > this.currentWaveIndex) {
          this.currentWaveIndex = wave.waveIndex;
        }
        const scaledSpec: JinSquadSpawnSpec = {
          ...wave.spec,
          count: Math.max(12, Math.round(wave.spec.count * this.scaleRatio)),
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
      (m) => m.command === 'WITHDRAW' || (m.onWithdrawalPath && m.centerX < -78 && m.centerZ > 30),
    );

    const pursuerIds = new Set<string>();
    if (withdrawingMing.length > 0) {
      const candidates = jinActive
        .filter((j) => {
          const mem = this.memories.get(j.id);
          return (
            j.orderState !== 'ROUTED' &&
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
          mode: 'ADVANCE_SKIRMISH',
          activationTimeSec: 0,
          spawnX: jin.centerX,
          spawnZ: jin.centerZ,
          volleysFired: 0,
          chargeCommitTimer: 0,
          targetSquadId: null,
          flankSign: 1,
        };
        this.memories.set(jin.id, mem);
      }

      if (mem.chargeCommitTimer > 0) {
        mem.chargeCommitTimer = Math.max(0, mem.chargeCommitTimer - dt);
      }

      if (jin.orderState === 'ROUTED') {
        mem.chargeCommitTimer = 0;
        continue;
      }

      if (timeSec < mem.activationTimeSec) {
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

  private planHeavyMeleeAssault(
    jin: AiSquadView,
    mem: JinSquadMemory,
    mingActive: readonly AiSquadView[],
    timeSec: number,
  ): AiSquadDirective {
    const target = this.selectTargetForHeavy(jin, mem, mingActive, timeSec);
    mem.targetSquadId = target.id;
    mem.mode = 'MELEE_CHARGE';

    const dx = target.centerX - jin.centerX;
    const dz = target.centerZ - jin.centerZ;
    const facing = safeAtan2(dx, dz, jin.facing);
    const safe = nudgeToSafeTerrain(target.centerX, target.centerZ, 0.9);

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
    const facing = safeAtan2(dx, dz, jin.facing);

    const targetBracedSpear =
      target.unitType === 'ming_spearman' &&
      target.orderState !== 'ROUTED' &&
      (target.command === 'HOLD_FORMATION' || target.command === 'STOP');

    if (targetBracedSpear && jin.meleeRatio < 0.25) {
      const toJinX = jin.centerX - target.centerX;
      const toJinZ = jin.centerZ - target.centerZ;
      const toJinLen = hypot(toJinX, toJinZ);
      const invLen = toJinLen > 0.01 ? 1 / toJinLen : 0;
      const tFwdX = Math.sin(target.facing);
      const tFwdZ = Math.cos(target.facing);
      const inFrontDot = tFwdX * (toJinX * invLen) + tFwdZ * (toJinZ * invLen);

      if (inFrontDot > 0.22 && dist > 6.5) {
        mem.mode = 'FLANK_MANEUVER';
        const tRightX = Math.cos(target.facing);
        const tRightZ = -Math.sin(target.facing);
        const rawX = target.centerX + tRightX * (20 * mem.flankSign) - tFwdX * 12;
        const rawZ = target.centerZ + tRightZ * (20 * mem.flankSign) - tFwdZ * 12;
        const safeFlank = nudgeToSafeTerrain(rawX, rawZ, 1.2);

        return {
          squadId: jin.id,
          mode: 'FLANK_MANEUVER',
          command: 'MOVE',
          targetX: safeFlank.x,
          targetZ: safeFlank.z,
          facing: safeAtan2(safeFlank.x - jin.centerX, safeFlank.z - jin.centerZ, facing),
          preferMelee: false,
          targetSquadId: target.id,
        };
      }
    }

    const juicyTarget =
      target.unitType === 'ming_matchlock' ||
      target.orderState === 'WAVERING' ||
      target.orderState === 'ROUTED' ||
      target.command === 'WITHDRAW' ||
      !targetBracedSpear;

    if (juicyTarget || jin.meleeRatio >= 0.2 || mem.chargeCommitTimer > 0 || dist < 14) {
      mem.mode = 'MELEE_CHARGE';
      if (mem.chargeCommitTimer <= 0) mem.chargeCommitTimer = 8.5;

      const sideLead = dist > 14 && dist < 55 ? 8.0 * mem.flankSign : 0;
      const perpX = dist > 0.1 ? -dz / dist : 0;
      const perpZ = dist > 0.1 ? dx / dist : 0;
      const safeCharge = nudgeToSafeTerrain(
        target.centerX + perpX * sideLead,
        target.centerZ + perpZ * sideLead,
        1.0,
      );

      return {
        squadId: jin.id,
        mode: 'MELEE_CHARGE',
        command: 'MOVE',
        targetX: safeCharge.x,
        targetZ: safeCharge.z,
        facing,
        preferMelee: true,
        targetSquadId: target.id,
      };
    }

    mem.mode = 'ADVANCE_SKIRMISH';
    const nx = dist > 0.1 ? dx / dist : 0;
    const nz = dist > 0.1 ? dz / dist : 1;
    const safeSkirm = nudgeToSafeTerrain(
      target.centerX - nx * 21 - nz * (12 * mem.flankSign),
      target.centerZ - nz * 21 + nx * (12 * mem.flankSign),
      1.2,
    );

    return {
      squadId: jin.id,
      mode: 'ADVANCE_SKIRMISH',
      command: 'MOVE',
      targetX: safeSkirm.x,
      targetZ: safeSkirm.z,
      facing,
      preferMelee: false,
      targetSquadId: target.id,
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
    const intercept = nudgeToSafeTerrain(
      target.centerX + toEvacX * invEvacLen * lead,
      target.centerZ + toEvacZ * invEvacLen * lead,
      1.0,
    );

    const preferMelee =
      jin.unitType !== 'laterjin_archer' ||
      dist < 18 ||
      target.orderState === 'WAVERING' ||
      target.orderState === 'ROUTED' ||
      target.unitType === 'ming_matchlock';

    return {
      squadId: jin.id,
      mode: 'PURSUIT_CUTOFF',
      command: 'MOVE',
      targetX: intercept.x,
      targetZ: intercept.z,
      facing: safeAtan2(target.centerX - jin.centerX, target.centerZ - jin.centerZ, jin.facing),
      preferMelee,
      targetSquadId: target.id,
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
        (timeSec >= 540 || m.aliveCount <= 18 || m.orderState === 'ROUTED' || m.centerX < -25)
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
      if (m.unitType === 'ming_matchlock') score -= 28;
      if (m.orderState === 'ROUTED' && m.isVanguardPlayer !== false) score -= 22;
      else if (m.orderState === 'WAVERING') score -= 16;
      else if (m.orderState === 'SHAKEN') score -= 6;
      if (m.command === 'WITHDRAW' || m.onWithdrawalPath) score -= 24;
      if (
        m.isVanguardPlayer === false &&
        (timeSec >= 540 || m.aliveCount <= 18 || m.orderState === 'ROUTED' || m.centerX < -25)
      ) {
        score += 220;
      }

      if (m.unitType === 'ming_spearman' && (m.command === 'HOLD_FORMATION' || m.command === 'STOP')) {
        score += 28;
      }
      if (
        mem.role === 'pursuit_cutoff' &&
        m.centerX < -45 &&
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
      if (m.unitType === 'ming_matchlock') score -= 10;
      if (m.unitType === 'ming_spearman') score -= 6;
      if (m.unitType === 'ming_shield_guard') score += 8;
      if (
        m.isVanguardPlayer === false &&
        (timeSec >= 540 || m.aliveCount <= 18 || m.orderState === 'ROUTED' || m.centerX < -25)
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
    if (jin.meleeRatio >= 0.25) return true;
    if (mem.chargeCommitTimer > 0 && dist < 26) return true;
    if (jin.orderState === 'WAVERING' && dist > 11.5) return false;
    if ((target.orderState === 'WAVERING' || target.orderState === 'ROUTED') && dist < 30) return true;
    if (target.unitType === 'ming_matchlock' && dist < 26 && mem.volleysFired >= 1) return true;
    if (target.orderState === 'SHAKEN' && mem.volleysFired >= 2 && dist < 28) return true;
    if (mem.volleysFired >= 3 && dist < 28) return true;
    return dist < 11.5;
  }

  private getPreferredSkirmishDistance(role: JinTacticalRole, target: AiSquadView): number {
    if (target.unitType === 'ming_matchlock') return 24.5;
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
