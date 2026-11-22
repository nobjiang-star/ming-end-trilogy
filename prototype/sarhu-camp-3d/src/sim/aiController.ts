import {
  WORLD,
  isInForestZone,
  type Faction,
  type OrderState,
  type SquadCommand,
  type UnitType,
} from '../shared/contracts';
import { clampToWorld, nudgeOutOfPalisade } from './formations';

/** 后金编队战术角色 */
export type JinTacticalRole =
  | 'front_harass'
  | 'north_pressure'
  | 'east_flank'
  | 'flank_envelop'
  | 'pursuit_cutoff';

/** 后金单队当前 AI 战术阶段 */
export type JinAiMode =
  | 'HOLD_IN_FOREST'
  | 'ADVANCE_SKIRMISH'
  | 'VOLLEY_PRESSURE'
  | 'MELEE_CHARGE'
  | 'PURSUIT_CUTOFF';

/** 供 AI 读取的编队只读视图（解耦 Simulation 内部实现） */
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
  evacuated: boolean;
  inCamp: boolean;
  inForest: boolean;
  onWithdrawalPath: boolean;
  meleeRatio: number; // 处于近战接敌状态的单兵占比 0..1
}

/** 后金编队生成规格（初始部署与增援波次共用） */
export interface JinSquadSpawnSpec {
  id: string;
  name: string;
  count: number;
  spawnX: number;
  spawnZ: number;
  facing: number;
  role: JinTacticalRole;
  activationDelaySec: number;
  waveIndex: number;
}

/** AI 每步输出给模拟器的单队指令 */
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
  volleysFired: number;
  chargeCommitTimer: number;
  targetSquadId: string | null;
  rethinkCooldown: number;
  flankSign: number; // -1 或 +1，侧翼包抄偏向
}

/** 开局部署的 3 支后金弓箭兼近战编队（共 42 人，分波施压） */
export const INITIAL_JIN_SQUADS: readonly JinSquadSpawnSpec[] = [
  {
    id: 'jin-van-1',
    name: '后金前锋甲队',
    count: 14,
    spawnX: 21,
    spawnZ: -24,
    facing: -0.96,
    role: 'front_harass',
    activationDelaySec: 0,
    waveIndex: 1,
  },
  {
    id: 'jin-van-2',
    name: '后金北坡乙队',
    count: 14,
    spawnX: -6,
    spawnZ: -35,
    facing: 0.14,
    role: 'north_pressure',
    activationDelaySec: 6.5,
    waveIndex: 1,
  },
  {
    id: 'jin-flank-3',
    name: '后金东翼丙队',
    count: 14,
    spawnX: 31,
    spawnZ: -7,
    facing: -1.18,
    role: 'east_flank',
    activationDelaySec: 14.0,
    waveIndex: 1,
  },
];

/** 38s 与 72s 从东北/北侧林缘增援的 2 支侧翼包抄编队 */
interface ScheduledWave {
  triggerTimeSec: number;
  waveIndex: number;
  spec: JinSquadSpawnSpec;
}

const REINFORCEMENT_WAVES: readonly ScheduledWave[] = [
  {
    triggerTimeSec: 38,
    waveIndex: 2,
    spec: {
      id: 'jin-reinf-4',
      name: '后金林缘援队·丁',
      count: 12,
      spawnX: 35,
      spawnZ: -35,
      facing: -0.88,
      role: 'flank_envelop',
      activationDelaySec: 0,
      waveIndex: 2,
    },
  },
  {
    triggerTimeSec: 72,
    waveIndex: 3,
    spec: {
      id: 'jin-reinf-5',
      name: '后金北岭援队·戊',
      count: 12,
      spawnX: -25,
      spawnZ: -39,
      facing: 0.25,
      role: 'pursuit_cutoff',
      activationDelaySec: 0,
      waveIndex: 3,
    },
  },
];

/**
 * 后金分级战术 AI 控制器：
 * - 先在林缘/中距离放箭齐射压制明军秩序
 * - 察觉明军阵线动摇（SHAKEN/WAVERING/ROUTED）或拉近至近距后拔刀突击
 * - 侦测玩家下达撤离令时，分兵追击并压迫西南撤离通路，考验玩家长兵断后取舍
 */
export class LaterJinAIController {
  private memories = new Map<string, JinSquadMemory>();
  private spawnedWaves = new Set<number>();
  private currentWaveIndex = 1;

  public reset(): void {
    this.memories.clear();
    this.spawnedWaves.clear();
    this.currentWaveIndex = 1;
    for (const spec of INITIAL_JIN_SQUADS) {
      this.registerSquad(spec, 0);
    }
  }

  public registerSquad(spec: JinSquadSpawnSpec, nowSec: number): void {
    const flankSign =
      spec.role === 'east_flank' || spec.role === 'flank_envelop' ? 1 : -1;
    this.memories.set(spec.id, {
      role: spec.role,
      mode: spec.activationDelaySec > 0 ? 'HOLD_IN_FOREST' : 'ADVANCE_SKIRMISH',
      activationTimeSec: nowSec + spec.activationDelaySec,
      volleysFired: 0,
      chargeCommitTimer: 0,
      targetSquadId: null,
      rethinkCooldown: 0,
      flankSign,
    });
  }

  /** 由模拟器在后金编队完成一次箭雨齐射时回调，驱动「齐射削弱 → 拔刀突击」节奏 */
  public notifyVolleyFired(squadId: string): void {
    const mem = this.memories.get(squadId);
    if (mem) {
      mem.volleysFired += 1;
    }
  }

  public getWaveIndex(): number {
    return this.currentWaveIndex;
  }

  public update(dt: number, timeSec: number, squads: readonly AiSquadView[]): AiUpdateResult {
    const newSpawns: JinSquadSpawnSpec[] = [];

    // 1. 检查定时林缘增援波次（38s、72s）
    for (const wave of REINFORCEMENT_WAVES) {
      if (timeSec >= wave.triggerTimeSec && !this.spawnedWaves.has(wave.waveIndex)) {
        this.spawnedWaves.add(wave.waveIndex);
        this.currentWaveIndex = Math.max(this.currentWaveIndex, wave.waveIndex);
        this.registerSquad(wave.spec, timeSec);
        newSpawns.push(wave.spec);
      }
    }

    const mingActive = squads.filter(
      (s) => s.faction === 'ming' && !s.evacuated && s.aliveCount > 0,
    );
    const jinActive = squads.filter(
      (s) => s.faction === 'laterjin' && !s.evacuated && s.aliveCount > 0,
    );

    const directives = new Map<string, AiSquadDirective>();
    if (mingActive.length === 0 || jinActive.length === 0) {
      return { newSpawns, waveIndex: this.currentWaveIndex, directives };
    }

    // 2. 侦测玩家是否正在沿西南通路撤离
    const withdrawingMing = mingActive.filter(
      (s) => s.command === 'WITHDRAW' || (s.onWithdrawalPath && s.centerX < -24 && s.centerZ > 22),
    );

    // 为追击撤离挑选最合适的 1~2 支机动后金编队（优先未陷入肉搏、侧翼/截击角色）
    const pursuerIds = new Set<string>();
    if (withdrawingMing.length > 0) {
      const candidates = jinActive
        .filter((j) => {
          const mem = this.memories.get(j.id);
          return (
            j.orderState !== 'ROUTED' &&
            mem !== undefined &&
            timeSec >= mem.activationTimeSec &&
            j.meleeRatio < 0.45
          );
        })
        .sort((a, b) => {
          const scoreA = this.computePursuitFitness(a, withdrawingMing[0]);
          const scoreB = this.computePursuitFitness(b, withdrawingMing[0]);
          return scoreA - scoreB;
        });

      const maxPursuers = withdrawingMing.length >= 2 || jinActive.length >= 4 ? 2 : 1;
      for (let i = 0; i < Math.min(maxPursuers, candidates.length); i++) {
        pursuerIds.add(candidates[i].id);
      }
    }

    // 3. 逐队生成战术指令
    for (const jin of jinActive) {
      let mem = this.memories.get(jin.id);
      if (!mem) {
        mem = {
          role: 'front_harass',
          mode: 'ADVANCE_SKIRMISH',
          activationTimeSec: 0,
          volleysFired: 0,
          chargeCommitTimer: 0,
          targetSquadId: null,
          rethinkCooldown: 0,
          flankSign: 1,
        };
        this.memories.set(jin.id, mem);
      }

      if (mem.chargeCommitTimer > 0) {
        mem.chargeCommitTimer = Math.max(0, mem.chargeCommitTimer - dt);
      }
      if (mem.rethinkCooldown > 0) {
        mem.rethinkCooldown = Math.max(0, mem.rethinkCooldown - dt);
      }

      // 溃散态交给模拟器自身脱战逃逸逻辑，AI 暂不下达进攻指令
      if (jin.orderState === 'ROUTED') {
        mem.chargeCommitTimer = 0;
        continue;
      }

      // 初始分波潜伏等待
      if (timeSec < mem.activationTimeSec) {
        mem.mode = 'HOLD_IN_FOREST';
        const nearestMing = this.pickNearest(jin, mingActive);
        const facing = Math.atan2(
          nearestMing.centerX - jin.centerX,
          nearestMing.centerZ - jin.centerZ,
        );
        directives.set(jin.id, {
          squadId: jin.id,
          mode: 'HOLD_IN_FOREST',
          command: 'HOLD_FORMATION',
          targetX: jin.centerX,
          targetZ: jin.centerZ,
          facing,
          preferMelee: false,
          targetSquadId: nearestMing.id,
        });
        continue;
      }

      // 3a. 追击撤离通路逻辑
      if (pursuerIds.has(jin.id) && withdrawingMing.length > 0) {
        const directive = this.planPursuit(jin, mem, withdrawingMing, mingActive);
        directives.set(jin.id, directive);
        continue;
      }

      // 3b. 选取目标明军编队（带轻微粘性防止目标频繁抖动）
      const target = this.selectTarget(jin, mem, mingActive);
      mem.targetSquadId = target.id;

      const dx = target.centerX - jin.centerX;
      const dz = target.centerZ - jin.centerZ;
      const dist = Math.hypot(dx, dz);
      const facing = Math.atan2(dx, dz);

      // 3c. 判断是否应转入「拔刀近战突击」
      const shouldCharge = this.shouldCommitMeleeCharge(jin, mem, target, dist);
      if (shouldCharge) {
        mem.mode = 'MELEE_CHARGE';
        if (mem.chargeCommitTimer <= 0) {
          mem.chargeCommitTimer = 7.5;
        }
        // 冲锋时略微朝明军侧翼切入，增强侧击威胁
        const sideOffset =
          dist > 7.5 && target.unitType === 'ming_spearman' && target.command === 'HOLD_FORMATION'
            ? 3.8 * mem.flankSign
            : 0;
        const perpX = dist > 0.1 ? -dz / dist : 0;
        const perpZ = dist > 0.1 ? dx / dist : 0;
        const rawX = target.centerX + perpX * sideOffset;
        const rawZ = target.centerZ + perpZ * sideOffset;
        const safe = nudgeOutOfPalisade(rawX, rawZ, 0.9);

        directives.set(jin.id, {
          squadId: jin.id,
          mode: 'MELEE_CHARGE',
          command: 'MOVE',
          targetX: safe.x,
          targetZ: safe.z,
          facing,
          preferMelee: true,
          targetSquadId: target.id,
        });
        continue;
      }

      // 3d. 林缘/中距离弓箭齐射压制阶段
      const preferredDist = this.getPreferredSkirmishDistance(mem.role, target);
      if (dist <= preferredDist + 4.0 && dist >= 11.5) {
        mem.mode = 'VOLLEY_PRESSURE';
        // 若对手正在逼近且己方尚在射程边缘，可略向林缘/后侧微调保持射界
        let holdX = jin.centerX;
        let holdZ = jin.centerZ;
        if (dist < 14.5 && target.unitType === 'ming_spearman' && !isInForestZone(jin.centerX, jin.centerZ)) {
          const backX = jin.centerX - (dx / (dist || 1)) * 4.5;
          const backZ = jin.centerZ - (dz / (dist || 1)) * 4.5;
          const safeBack = clampToWorld(backX, backZ);
          holdX = safeBack.x;
          holdZ = safeBack.z;
        }
        directives.set(jin.id, {
          squadId: jin.id,
          mode: 'VOLLEY_PRESSURE',
          command: holdX === jin.centerX && holdZ === jin.centerZ ? 'STOP' : 'MOVE',
          targetX: holdX,
          targetZ: holdZ,
          facing,
          preferMelee: false,
          targetSquadId: target.id,
        });
      } else {
        // 机动逼近至理想弓箭齐射位置（东翼/北坡带有一定侧翼包抄弧度）
        mem.mode = 'ADVANCE_SKIRMISH';
        const nx = dist > 0.1 ? dx / dist : 0;
        const nz = dist > 0.1 ? dz / dist : 1;
        const flankArc =
          mem.role === 'east_flank' || mem.role === 'flank_envelop'
            ? 8.5 * mem.flankSign
            : mem.role === 'north_pressure'
              ? -5.0
              : 0;
        const perpX = -nz;
        const perpZ = nx;

        const standX = target.centerX - nx * preferredDist + perpX * flankArc;
        const standZ = target.centerZ - nz * preferredDist + perpZ * flankArc;
        const safe = nudgeOutOfPalisade(standX, standZ, 1.2);

        directives.set(jin.id, {
          squadId: jin.id,
          mode: 'ADVANCE_SKIRMISH',
          command: 'MOVE',
          targetX: safe.x,
          targetZ: safe.z,
          facing,
          preferMelee: false,
          targetSquadId: target.id,
        });
      }
    }

    return { newSpawns, waveIndex: this.currentWaveIndex, directives };
  }

  private computePursuitFitness(jin: AiSquadView, withdrawing: AiSquadView): number {
    const mem = this.memories.get(jin.id);
    const dist = Math.hypot(jin.centerX - withdrawing.centerX, jin.centerZ - withdrawing.centerZ);
    const roleBonus =
      mem?.role === 'pursuit_cutoff'
        ? -24
        : mem?.role === 'flank_envelop'
          ? -15
          : mem?.role === 'east_flank'
            ? -8
            : 0;
    return dist + roleBonus + jin.meleeRatio * 28;
  }

  /**
   * 追击撤离通路：
   * 若明军留有断后长兵在前方 11.5m 阻拦，会被迫与断后队接战，
   * 从而让玩家「长兵断后 + 主力撤离」的战术取舍真正生效。
   */
  private planPursuit(
    jin: AiSquadView,
    mem: JinSquadMemory,
    withdrawingMing: readonly AiSquadView[],
    allMing: readonly AiSquadView[],
  ): AiSquadDirective {
    mem.mode = 'PURSUIT_CUTOFF';

    // 检查是否有明军断后部队（未撤离、长兵）挡在近处
    let blocker: AiSquadView | null = null;
    let blockerDist = Infinity;
    for (const m of allMing) {
      if (m.command === 'WITHDRAW') continue;
      const d = Math.hypot(m.centerX - jin.centerX, m.centerZ - jin.centerZ);
      if (d < 11.5 && d < blockerDist) {
        blockerDist = d;
        blocker = m;
      }
    }

    if (blocker) {
      const dx = blocker.centerX - jin.centerX;
      const dz = blocker.centerZ - jin.centerZ;
      return {
        squadId: jin.id,
        mode: 'MELEE_CHARGE',
        command: 'MOVE',
        targetX: blocker.centerX,
        targetZ: blocker.centerZ,
        facing: Math.atan2(dx, dz),
        preferMelee: true,
        targetSquadId: blocker.id,
      };
    }

    // 追击最靠近营区/最易截住的撤离编队，并预判其沿西南撤离通路的前置截击点
    const target = this.pickNearest(jin, withdrawingMing);
    const dist = Math.hypot(target.centerX - jin.centerX, target.centerZ - jin.centerZ);
    const evac = WORLD.evacZone;
    const toEvacX = evac.x - target.centerX;
    const toEvacZ = evac.z - target.centerZ;
    const toEvacLen = Math.hypot(toEvacX, toEvacZ) || 1;

    // 截击提前量：向撤离出口方向偏前 7m 拦截
    const lead = dist > 10 ? Math.min(8.5, dist * 0.35) : 0;
    const intercept = nudgeOutOfPalisade(
      target.centerX + (toEvacX / toEvacLen) * lead,
      target.centerZ + (toEvacZ / toEvacLen) * lead,
      1.0,
    );

    const preferMelee =
      dist < 15.5 ||
      target.orderState === 'WAVERING' ||
      target.orderState === 'ROUTED' ||
      target.unitType === 'ming_matchlock';

    return {
      squadId: jin.id,
      mode: 'PURSUIT_CUTOFF',
      command: 'MOVE',
      targetX: intercept.x,
      targetZ: intercept.z,
      facing: Math.atan2(target.centerX - jin.centerX, target.centerZ - jin.centerZ),
      preferMelee,
      targetSquadId: target.id,
    };
  }

  private selectTarget(
    jin: AiSquadView,
    mem: JinSquadMemory,
    mingActive: readonly AiSquadView[],
  ): AiSquadView {
    let best = mingActive[0];
    let bestScore = Infinity;

    for (const m of mingActive) {
      const dist = Math.hypot(m.centerX - jin.centerX, m.centerZ - jin.centerZ);
      let score = dist;

      // 偏好压制动摇或火器编队
      if (m.orderState === 'WAVERING') score -= 9;
      else if (m.orderState === 'SHAKEN') score -= 4;
      if (m.unitType === 'ming_matchlock') score -= 6;

      // 角色偏好：东翼与包抄队更偏向攻击南/东侧或撤离口方向单位
      if (mem.role === 'east_flank' && m.centerZ > 5) score -= 7;
      if (mem.role === 'pursuit_cutoff' && m.onWithdrawalPath) score -= 14;
      if (mem.role === 'front_harass' && m.centerZ < 4) score -= 6;

      // 目标粘性，避免反复横跳
      if (m.id === mem.targetSquadId) score -= 5.5;

      if (score < bestScore) {
        bestScore = score;
        best = m;
      }
    }

    return best;
  }

  private shouldCommitMeleeCharge(
    jin: AiSquadView,
    mem: JinSquadMemory,
    target: AiSquadView,
    dist: number,
  ): boolean {
    // 正在肉搏或冲锋锁定期内保持突击
    if (jin.meleeRatio >= 0.25) return true;
    if (mem.chargeCommitTimer > 0 && dist < 24) return true;

    // 己方已经动摇且未近身，先保持距离放箭而不是盲目硬撞长兵阵
    if (jin.orderState === 'WAVERING' && dist > 10.5) return false;

    // 明军已动摇/溃散 -> 趁乱拔刀猛冲！
    if (
      (target.orderState === 'WAVERING' || target.orderState === 'ROUTED') &&
      dist < 28
    ) {
      return true;
    }

    // 发现孤立/较近的明军火器队 -> 快速冲入近身废其装填！
    if (target.unitType === 'ming_matchlock' && dist < 24 && mem.volleysFired >= 1) {
      return true;
    }

    // 经过 2 轮以上箭雨削弱且明军已 SHAKEN -> 转入拔刀近战
    if (target.orderState === 'SHAKEN' && mem.volleysFired >= 2 && dist < 27) {
      return true;
    }

    // 经过 3 轮齐射后主动发起近战突击，推动战线变化
    if (mem.volleysFired >= 3 && dist < 26) {
      return true;
    }

    // 被明军拉近至 10.5m 内，自然拔刀迎战
    if (dist < 10.5) {
      return true;
    }

    return false;
  }

  private getPreferredSkirmishDistance(role: JinTacticalRole, target: AiSquadView): number {
    if (target.unitType === 'ming_matchlock') return 22.0;
    if (role === 'front_harass') return 20.5;
    if (role === 'north_pressure') return 22.0;
    return 19.5;
  }

  private pickNearest(from: AiSquadView, list: readonly AiSquadView[]): AiSquadView {
    let best = list[0];
    let bestD = Infinity;
    for (const item of list) {
      const d = Math.hypot(item.centerX - from.centerX, item.centerZ - from.centerZ);
      if (d < bestD) {
        bestD = d;
        best = item;
      }
    }
    return best;
  }
}
