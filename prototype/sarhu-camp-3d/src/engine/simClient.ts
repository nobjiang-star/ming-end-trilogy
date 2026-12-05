import {
  setActiveScenario,
  type BattleEvent,
  type Faction,
  type FormationShape,
  type RangedFireMode,
  type ScenarioId,
  type SimulationState,
  type SoldierSnapshot,
  type SquadCommand,
  type SquadSnapshot,
  type TrainingDrillId,
  type Vec2,
} from '../shared/contracts';
import { expandCompanySelectionIds, isSquadSelectableForCommand } from '../shared/squadSelection';
import { invalidateTerrainCache } from '../sim/formations';
import { BattleSimulation } from '../sim/simulation';
import { FixedTimestepClock } from './fixedTimestep';
import {
  ANIM_STATE_LIST,
  SOLDIER_FLOAT_STRIDE,
  UNIT_TYPE_LIST,
  copySoldierRenderBuffer,
  createSoldierRenderBuffer,
  decodeAlive,
  decodeAnimIndex,
  decodeAttackVariant,
  decodeFaction,
  decodeHitFlash,
  decodeUnitTypeIndex,
  decodeUpperYawRad,
  decodeWeaponState,
  type SoldierRenderBuffer,
} from './renderBuffer';
import { getScenarioConfig } from './scenarioRegistry';
import type { SimWorkerFrameResponse, SimWorkerRequest, WorkerSimAction } from './simWorker';


export type SimClientMode = 'worker' | 'sync';

export interface MoveOrderOptions {
  appendWaypoint?: boolean;
  preserveFormation?: boolean;
  attackMove?: boolean;
}

export interface ISimulationClient {
  readonly mode: SimClientMode;
  getMetaState(): Omit<SimulationState, 'soldiers'>;
  getFullState(): SimulationState;
  getRenderBuffer(): SoldierRenderBuffer;
  getPrevRenderBuffer(): SoldierRenderBuffer;
  getRenderAlpha(): number;
  getLastSimMs(): number;
  drainEvents(out: BattleEvent[]): void;
  tick(rawDt: number, simSpeed: 1 | 2 | 4): boolean;

  selectSquads(squadIds: string[], additive?: boolean): void;
  selectAllMingSquads(): void;
  selectSquadAt(worldX: number, worldZ: number, additive?: boolean): string | null;
  findSquadAt(worldX: number, worldZ: number, factionFilter?: Faction): SquadSnapshot | null;

  issueMove(worldX: number, worldZ: number, facing?: number, options?: MoveOrderOptions): void;
  issueGroundFire(x: number, z: number): void;
  startTrainingOpposition(): void;
  setTrainingPosture(posture: 'march' | 'defend' | 'attack'): void;
  issueMoveLine(start: Vec2, end: Vec2): void;
  issueCommand(cmd: SquadCommand, targetFortId?: string): void;
  clearSelectedGarrison(destX?: number, destZ?: number): void;
  issueRallyDrum(): boolean;
  issueAttackSquad(targetSquadId: string, forceCharge?: boolean): void;
  setFormationShape(shape: FormationShape): void;
  toggleFireAtWill(): boolean;
  toggleFireMode(): RangedFireMode;
  setFireMode(mode: 'RANK_FIRE' | 'SALVO_FIRE'): void;
  setPaused(paused: boolean): void;
  togglePause(): void;
  reset(scaleRatio?: number, scenario?: ScenarioId): void;
  loadTrainingDrill(drillId: TrainingDrillId): void;

  getScaleRatio(): number;
  getScenario(): ScenarioId;
  dispose(): void;
}

/**
 * 基于当前队列坐标与 SoA RenderBuffer 在主线程执行 O(N) 精准兵团点选/悬停探测，
 * 确保 Worker 模式下鼠标拾取零往返延迟且与 BattleSimulation 判定半径完全一致。
 */
export function findSquadHitFromBuffer(
  squads: readonly SquadSnapshot[],
  buf: SoldierRenderBuffer,
  worldX: number,
  worldZ: number,
  maxCenterDist: number,
  maxMemberDist: number,
  factionFilter?: Faction,
  playerOnly = false,
): SquadSnapshot | null {
  if (Number.isNaN(worldX) || Number.isNaN(worldZ)) return null;
  let bestSquad: SquadSnapshot | null = null;
  let bestDist = Infinity;

  const floats = buf.floats;
  const flags = buf.flags;
  const sqIdxs = buf.squadIndices;

  for (let sIdx = 0; sIdx < squads.length; sIdx++) {
    const sq = squads[sIdx];
    if (sq.evacuated || sq.aliveCount <= 0) continue;
    if (factionFilter && sq.faction !== factionFilter) continue;
    if (playerOnly && (!sq.isVanguardPlayer || sq.faction !== 'ming')) continue;

    const scaleCoeff = playerOnly
      ? (sq.isCavalry ? 1.75 : 1.35)
      : (sq.isCavalry ? 1.85 : 1.45);
    const centerRadius = Math.max(maxCenterDist, Math.sqrt(sq.aliveCount) * scaleCoeff);
    const cDist = Math.hypot(sq.centerX - worldX, sq.centerZ - worldZ);
    let eff = cDist <= centerRadius ? cDist : Infinity;

    for (let i = 0; i < buf.count; i++) {
      if (sqIdxs[i] !== sIdx || !decodeAlive(flags[i])) continue;
      const fBase = i * SOLDIER_FLOAT_STRIDE;
      const d = Math.hypot(floats[fBase] - worldX, floats[fBase + 2] - worldZ);
      if (d <= maxMemberDist && d < eff) {
        eff = d;
      }
    }

    if (eff < bestDist) {
      bestDist = eff;
      bestSquad = sq;
    }
  }
  return bestSquad;
}

/**
 * 同步仿真客户端：直接驱动本地 BattleSimulation + FixedTimestepClock，
 * 每帧无论 2×/4× 执行多少子步仅执行 1 次 RenderBuffer 打包与状态提取。
 * 用于 `?worker=0`、`?shot=`、`?ff=`、`?bench=1` 与单元测试。
 */
export class SyncSimulationClient implements ISimulationClient {
  public readonly mode: SimClientMode = 'sync';
  public readonly sim: BattleSimulation;
  private readonly clock: FixedTimestepClock;
  private readonly prevRenderBuffer: SoldierRenderBuffer;
  private readonly renderBuffer: SoldierRenderBuffer;
  private renderAlpha = 1;
  private readonly pendingEvents: BattleEvent[] = [];
  private metaState: Omit<SimulationState, 'soldiers'>;
  private lastSimMs = 0;

  constructor(scaleRatio = 0.5, scenario: ScenarioId = 'sarhu', fixedDt = 0.05,
    deployment: 'campaign' | 'mass-benchmark' = 'campaign') {
    const initCap = scaleRatio >= 2.5 ? 8192 : 2600;
    this.prevRenderBuffer = createSoldierRenderBuffer(initCap);
    this.renderBuffer = createSoldierRenderBuffer(initCap);
    setActiveScenario(scenario);
    invalidateTerrainCache();
    this.sim = new BattleSimulation(undefined, scaleRatio, scenario, deployment);
    this.clock = new FixedTimestepClock(fixedDt, 0.1, 4);
    this.sim.packRenderBuffer(this.renderBuffer);
    copySoldierRenderBuffer(this.renderBuffer, this.prevRenderBuffer);
    this.renderAlpha = 1;
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
  }

  public getMetaState(): Omit<SimulationState, 'soldiers'> {
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
    return this.metaState;
  }

  public getFullState(): SimulationState {
    return this.sim.getState();
  }

  public getRenderBuffer(): SoldierRenderBuffer {
    return this.renderBuffer;
  }

  public getPrevRenderBuffer(): SoldierRenderBuffer {
    return this.prevRenderBuffer;
  }

  public getRenderAlpha(): number {
    return this.sim.getPaused() || this.sim.getOutcome() !== 'ONGOING' ? 1 : this.renderAlpha;
  }

  public getLastSimMs(): number {
    return this.lastSimMs;
  }

  public drainEvents(out: BattleEvent[]): void {
    for (let i = 0; i < this.pendingEvents.length; i++) {
      out.push(this.pendingEvents[i]);
    }
    this.pendingEvents.length = 0;
  }

  public tick(rawDt: number, simSpeed: 1 | 2 | 4): boolean {
    if (this.sim.getPaused() || this.sim.getOutcome() !== 'ONGOING') {
      this.renderAlpha = 1;
      return false;
    }
    const { steps, fixedDt, alpha } = this.clock.advance(rawDt, simSpeed);
    this.renderAlpha = alpha;
    if (steps <= 0) return false;

    const t0 = performance.now();
    copySoldierRenderBuffer(this.renderBuffer, this.prevRenderBuffer);
    for (let s = 0; s < steps; s++) {
      const evs = this.sim.stepOnly(fixedDt);
      for (let j = 0; j < evs.length; j++) {
        this.pendingEvents.push(evs[j]);
      }
      if (this.sim.getOutcome() !== 'ONGOING') {
        this.renderAlpha = 1;
        break;
      }
    }
    this.sim.packRenderBuffer(this.renderBuffer);
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
    this.lastSimMs = performance.now() - t0;
    return true;
  }

  public fastForward(seconds: number): SimulationState {
    const wasPaused = this.sim.getPaused();
    if (wasPaused) this.sim.setPaused(false);
    const steps = Math.max(1, Math.round(Math.max(0, seconds) / 0.05));
    for (let i = 0; i < steps; i++) {
      this.sim.stepOnly(0.05);
      if (this.sim.getOutcome() !== 'ONGOING') break;
    }
    if (wasPaused) this.sim.setPaused(true);
    this.clock.reset();
    this.pendingEvents.length = 0;
    this.sim.packRenderBuffer(this.renderBuffer);
    copySoldierRenderBuffer(this.renderBuffer, this.prevRenderBuffer);
    this.renderAlpha = 1;
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
    return this.sim.getState();
  }

  public selectSquads(squadIds: string[], additive = false): void {
    this.sim.selectSquads(squadIds, additive);
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
  }

  public selectAllMingSquads(): void {
    this.sim.selectAllMingSquads();
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
  }

  public selectSquadAt(worldX: number, worldZ: number, additive = false): string | null {
    const id = this.sim.selectSquadAt(worldX, worldZ, additive);
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
    return id;
  }

  public findSquadAt(worldX: number, worldZ: number, factionFilter?: Faction): SquadSnapshot | null {
    return this.sim.findSquadAt(worldX, worldZ, factionFilter);
  }

  private flushCommandEvents(): void {
    const evs = this.sim.drainFrameEvents();
    for (let i = 0; i < evs.length; i++) {
      this.pendingEvents.push(evs[i]);
    }
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
  }

  public issueMove(
    worldX: number,
    worldZ: number,
    facing?: number,
    options?: MoveOrderOptions,
  ): void {
    this.sim.issueMove(worldX, worldZ, facing, options);
    this.flushCommandEvents();
  }

  public issueGroundFire(x: number, z: number): void {
    this.sim.issueGroundFire(x, z);
    this.flushCommandEvents();
  }

  public startTrainingOpposition(): void {
    this.sim.startTrainingOpposition();
    this.flushCommandEvents();
  }

  public setTrainingPosture(posture: 'march' | 'defend' | 'attack'): void {
    this.sim.setTrainingPosture(posture);
    this.flushCommandEvents();
  }

  public issueMoveLine(start: Vec2, end: Vec2): void {
    this.sim.issueMoveLine(start, end);
    this.flushCommandEvents();
  }

  public issueCommand(cmd: SquadCommand, targetFortId?: string): void {
    this.sim.issueCommand(cmd, targetFortId);
    this.flushCommandEvents();
  }

  public clearSelectedGarrison(destX?: number, destZ?: number): void {
    this.sim.clearSelectedGarrison(destX, destZ);
    this.flushCommandEvents();
  }

  public issueAttackSquad(targetSquadId: string, forceCharge = false): void {
    this.sim.issueAttackSquad(targetSquadId, forceCharge);
    this.flushCommandEvents();
  }

  public setFormationShape(shape: FormationShape): void {
    this.sim.setFormationShape(shape);
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
  }

  public toggleFireAtWill(): boolean {
    const next = this.sim.toggleFireAtWill();
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
    return next;
  }

  public toggleFireMode(): RangedFireMode {
    const next = this.sim.toggleFireMode();
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
    return next;
  }

  public setFireMode(mode: 'RANK_FIRE' | 'SALVO_FIRE'): void {
    this.sim.setFireMode(mode);
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
  }

  public issueRallyDrum(): boolean {
    const ok = this.sim.issueRallyDrum();
    this.flushCommandEvents();
    return ok;
  }

  public setPaused(paused: boolean): void {
    this.sim.setPaused(paused);
    if (paused) this.clock.reset();
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
  }

  public togglePause(): void {
    this.sim.togglePause();
    if (this.sim.getPaused()) this.clock.reset();
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
  }

  public reset(scaleRatio?: number, scenario?: ScenarioId): void {
    const targetScenario = scenario ?? this.sim.getScenario();
    setActiveScenario(targetScenario);
    invalidateTerrainCache();
    this.clock.reset();
    this.pendingEvents.length = 0;
    this.sim.reset(scaleRatio, targetScenario);
    this.sim.packRenderBuffer(this.renderBuffer);
    copySoldierRenderBuffer(this.renderBuffer, this.prevRenderBuffer);
    this.renderAlpha = 1;
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
  }

  public loadTrainingDrill(drillId: TrainingDrillId): void {
    setActiveScenario('training');
    invalidateTerrainCache();
    this.clock.reset();
    this.pendingEvents.length = 0;
    this.sim.loadTrainingDrill(drillId);
    this.sim.packRenderBuffer(this.renderBuffer);
    copySoldierRenderBuffer(this.renderBuffer, this.prevRenderBuffer);
    this.renderAlpha = 1;
    this.metaState = this.sim.getMetaStateWithoutSoldiers();
  }

  public getScaleRatio(): number {
    return this.sim.getScaleRatio();
  }

  public getScenario(): ScenarioId {
    return this.sim.getScenario();
  }

  public dispose(): void {
    this.pendingEvents.length = 0;
  }
}

/**
 * 离主线程 Web Worker 异步仿真客户端：
 * 后台独立线程以固定步长推进物理/AI/避让，通过零拷贝 Transferable SoldierRenderBuffer 与主线程乒乓交换缓冲。
 */
export class WorkerSimulationClient implements ISimulationClient {
  public readonly mode: SimClientMode = 'worker';
  private readonly worker: Worker;
  private readonly clock = new FixedTimestepClock(0.05, 0.1, 4);
  private readonly pendingEvents: BattleEvent[] = [];
  private prevRenderBuffer: SoldierRenderBuffer;
  private renderBuffer: SoldierRenderBuffer;
  private currFrameTimeMs = performance.now();
  private lastSimSpeed: 1 | 2 | 4 = 1;
  private metaState: Omit<SimulationState, 'soldiers'>;
  private epoch = 1;
  private scaleRatio: number;
  private scenario: ScenarioId;
  private lastSimMs = 0;
  private inFlightFrames = 0;
  private frameDirty = false;
  private disposed = false;

  constructor(
    scaleRatio = 0.5,
    scenario: ScenarioId = 'sarhu',
    onWorkerFrame?: () => void,
  ) {
    const initCap = scaleRatio >= 2.5 ? 8192 : 2600;
    this.prevRenderBuffer = createSoldierRenderBuffer(initCap);
    this.renderBuffer = createSoldierRenderBuffer(initCap);
    this.scaleRatio = scaleRatio;
    this.scenario = scenario;
    setActiveScenario(scenario);
    invalidateTerrainCache();

    // 同步构造首帧基线快照与 SoA 缓冲，保证页面首帧立即可渲染、无空帧闪烁
    const bootstrap = new BattleSimulation(undefined, scaleRatio, scenario);
    const defaultSel = getScenarioConfig(scenario).defaultSelectedSquadIds;
    bootstrap.selectSquads([...defaultSel], false);
    bootstrap.packRenderBuffer(this.renderBuffer);
    copySoldierRenderBuffer(this.renderBuffer, this.prevRenderBuffer);
    this.currFrameTimeMs = performance.now();
    this.metaState = bootstrap.getMetaStateWithoutSoldiers();

    this.worker = new Worker(new URL('./simWorker.ts', import.meta.url), {
      type: 'module',
    });

    this.worker.onmessage = (ev: MessageEvent<SimWorkerFrameResponse>) => {
      const msg = ev.data;
      if (!msg || msg.type !== 'FRAME') return;
      this.inFlightFrames = Math.max(0, this.inFlightFrames - 1);

      if (this.disposed || msg.epoch !== this.epoch) {
        this.recycleRawBuffers(msg.floats, msg.flags, msg.soldierIndices, msg.squadIndices);
        return;
      }

      const recycledBuf = this.prevRenderBuffer;
      if (msg.isCommandAck) {
        // 指令回执仅更新元状态与事件队列，不替换 prevRenderBuffer / currFrameTimeMs，消除 50ms 插值顿挫
        const oldCurrBuf = this.renderBuffer;
        this.renderBuffer = {
          count: msg.count,
          capacity: msg.capacity,
          floats: new Float32Array(msg.floats),
          flags: new Uint32Array(msg.flags),
          soldierIndices: new Uint32Array(msg.soldierIndices),
          squadIndices: new Uint8Array(msg.squadIndices),
        };
        this.recycleRawBuffers(
          oldCurrBuf.floats.buffer as ArrayBuffer,
          oldCurrBuf.flags.buffer as ArrayBuffer,
          oldCurrBuf.soldierIndices.buffer as ArrayBuffer,
          oldCurrBuf.squadIndices.buffer as ArrayBuffer,
        );
      } else {
        this.prevRenderBuffer = this.renderBuffer;
        this.renderBuffer = {
          count: msg.count,
          capacity: msg.capacity,
          floats: new Float32Array(msg.floats),
          flags: new Uint32Array(msg.flags),
          soldierIndices: new Uint32Array(msg.soldierIndices),
          squadIndices: new Uint8Array(msg.squadIndices),
        };
        if (msg.isReset) {
          copySoldierRenderBuffer(this.renderBuffer, this.prevRenderBuffer);
        }
        this.currFrameTimeMs = performance.now();
        this.recycleRawBuffers(
          recycledBuf.floats.buffer as ArrayBuffer,
          recycledBuf.flags.buffer as ArrayBuffer,
          recycledBuf.soldierIndices.buffer as ArrayBuffer,
          recycledBuf.squadIndices.buffer as ArrayBuffer,
        );
      }

      this.metaState = msg.meta;
      this.lastSimMs = msg.simMs;
      for (let i = 0; i < msg.events.length; i++) {
        this.pendingEvents.push(msg.events[i]);
      }
      this.frameDirty = true;
      onWorkerFrame?.();
    };

    const initMsg: SimWorkerRequest = {
      type: 'INIT',
      scaleRatio,
      scenario,
      epoch: this.epoch,
      defaultSelected: [...defaultSel],
    };
    this.inFlightFrames++;
    this.worker.postMessage(initMsg);
  }

  private recycleRawBuffers(
    floats: ArrayBuffer,
    flags: ArrayBuffer,
    soldierIndices: ArrayBuffer,
    squadIndices: ArrayBuffer,
  ): void {
    if (
      this.disposed ||
      floats.byteLength === 0 ||
      flags.byteLength === 0 ||
      soldierIndices.byteLength === 0 ||
      squadIndices.byteLength === 0
    ) {
      return;
    }
    const recycleMsg: SimWorkerRequest = {
      type: 'RECYCLE_BUFFER',
      floats,
      flags,
      soldierIndices,
      squadIndices,
    };
    this.worker.postMessage(recycleMsg, [floats, flags, soldierIndices, squadIndices]);
  }

  private postAction(action: WorkerSimAction): void {
    if (this.disposed) return;
    const msg: SimWorkerRequest = {
      type: 'CMD',
      epoch: this.epoch,
      action,
    };
    this.inFlightFrames++;
    this.worker.postMessage(msg);
  }

  public getMetaState(): Omit<SimulationState, 'soldiers'> {
    return this.metaState;
  }

  public getFullState(): SimulationState {
    // 仅在调试 API `__SARHU_DEMO__.getState()` 显式调用时按需组装兼容快照
    const soldiers: SoldierSnapshot[] = new Array(this.renderBuffer.count);
    const floats = this.renderBuffer.floats;
    const flags = this.renderBuffer.flags;
    const indices = this.renderBuffer.soldierIndices;
    const sqIdxs = this.renderBuffer.squadIndices;
    const squads = this.metaState.squads;

    for (let i = 0; i < this.renderBuffer.count; i++) {
      const fBase = i * SOLDIER_FLOAT_STRIDE;
      const fl = flags[i];
      const sq = squads[sqIdxs[i]];
      soldiers[i] = {
        id: `s-${indices[i]}`,
        squadId: sq ? sq.id : '',
        faction: decodeFaction(fl),
        unitType: UNIT_TYPE_LIST[decodeUnitTypeIndex(fl)] ?? 'ming_spearman',
        x: floats[fBase],
        y: floats[fBase + 1],
        z: floats[fBase + 2],
        facing: floats[fBase + 3],
        alive: decodeAlive(fl),
        hpRatio: decodeAlive(fl) ? 1 : 0,
        anim: ANIM_STATE_LIST[decodeAnimIndex(fl)] ?? 'idle',
        animTime: floats[fBase + 4],
        inMelee: false,
        slope: 0,
        inForest: false,
        inFord: false,
        speedRatio: 1,
        hitRecoil: floats[fBase + 5],
        weaponState: decodeWeaponState(fl),
        attackVariant: decodeAttackVariant(fl),
        upperYawRad: decodeUpperYawRad(fl),
        hitFlash: decodeHitFlash(fl),
      };
    }

    return {
      ...this.metaState,
      soldiers,
    };
  }

  public getRenderBuffer(): SoldierRenderBuffer {
    return this.renderBuffer;
  }

  public getPrevRenderBuffer(): SoldierRenderBuffer {
    return this.prevRenderBuffer;
  }

  public getRenderAlpha(): number {
    if (this.metaState.paused || this.metaState.outcome !== 'ONGOING') return 1;
    const intervalMs = 50 / this.lastSimSpeed;
    const t = (performance.now() - this.currFrameTimeMs) / intervalMs;
    return t < 0 ? 0 : t > 1 ? 1 : t;
  }

  public getLastSimMs(): number {
    return this.lastSimMs;
  }

  public drainEvents(out: BattleEvent[]): void {
    for (let i = 0; i < this.pendingEvents.length; i++) {
      out.push(this.pendingEvents[i]);
    }
    this.pendingEvents.length = 0;
  }

  public tick(rawDt: number, simSpeed: 1 | 2 | 4): boolean {
    this.lastSimSpeed = simSpeed;
    const arrived = this.frameDirty;
    this.frameDirty = false;

    if (!this.metaState.paused && this.metaState.outcome === 'ONGOING') {
      const { steps, fixedDt } = this.clock.advance(rawDt, simSpeed);
      if (steps > 0 && this.inFlightFrames < 2 && !this.disposed) {
        this.inFlightFrames++;
        const stepMsg: SimWorkerRequest = {
          type: 'STEP',
          steps,
          fixedDt,
          epoch: this.epoch,
        };
        this.worker.postMessage(stepMsg);
      }
    }
    return arrived;
  }

  public selectSquads(squadIds: string[], additive = false): void {
    const idSet = new Set(expandCompanySelectionIds(this.metaState.squads, squadIds));
    for (let i = 0; i < this.metaState.squads.length; i++) {
      const sq = this.metaState.squads[i];
      if (!isSquadSelectableForCommand(sq)) {
        sq.selected = false;
        continue;
      }
      if (idSet.has(sq.id)) sq.selected = true;
      else if (!additive) sq.selected = false;
    }
    this.postAction({ kind: 'selectSquads', ids: squadIds, additive });
  }

  public selectAllMingSquads(): void {
    for (let i = 0; i < this.metaState.squads.length; i++) {
      const sq = this.metaState.squads[i];
      sq.selected = isSquadSelectableForCommand(sq);
    }
    this.postAction({ kind: 'selectAllMingSquads' });
  }

  public selectSquadAt(worldX: number, worldZ: number, additive = false): string | null {
    const hit = findSquadHitFromBuffer(
      this.metaState.squads,
      this.renderBuffer,
      worldX,
      worldZ,
      14.5,
      4.0,
      'ming',
      true,
    );
    if (!hit) {
      if (!additive) {
        this.selectSquads([], false);
      }
      return null;
    }
    this.selectSquads([hit.id], additive);
    return hit.companyId ?? hit.id;
  }

  public findSquadAt(worldX: number, worldZ: number, factionFilter?: Faction): SquadSnapshot | null {
    return findSquadHitFromBuffer(
      this.metaState.squads,
      this.renderBuffer,
      worldX,
      worldZ,
      15.5,
      4.5,
      factionFilter,
      false,
    );
  }

  public issueMove(
    worldX: number,
    worldZ: number,
    facing?: number,
    options?: MoveOrderOptions,
  ): void {
    this.postAction({
      kind: 'issueMove',
      worldX,
      worldZ,
      facing,
      appendWaypoint: options?.appendWaypoint,
      preserveFormation: options?.preserveFormation,
      attackMove: options?.attackMove,
    });
  }

  public issueGroundFire(x: number, z: number): void {
    this.postAction({ kind: 'issueGroundFire', x, z });
  }

  public startTrainingOpposition(): void {
    this.postAction({ kind: 'startTrainingOpposition' });
  }

  public setTrainingPosture(posture: 'march' | 'defend' | 'attack'): void {
    this.postAction({ kind: 'setTrainingPosture', posture });
  }

  public issueMoveLine(start: Vec2, end: Vec2): void {
    this.postAction({ kind: 'issueMoveLine', start, end });
  }

  public issueCommand(cmd: SquadCommand, targetFortId?: string): void {
    this.postAction({ kind: 'issueCommand', cmd, targetFortId });
  }

  public clearSelectedGarrison(destX?: number, destZ?: number): void {
    this.postAction({ kind: 'clearSelectedGarrison', destX, destZ });
  }

  public issueAttackSquad(targetSquadId: string, forceCharge = false): void {
    this.postAction({ kind: 'issueAttackSquad', targetSquadId, forceCharge });
  }

  public setFormationShape(shape: FormationShape): void {
    for (let i = 0; i < this.metaState.squads.length; i++) {
      const sq = this.metaState.squads[i];
      if (sq.selected && sq.faction === 'ming' && sq.isVanguardPlayer && !sq.evacuated && sq.aliveCount > 0) {
        sq.formationShape = shape;
      }
    }
    this.postAction({ kind: 'setFormationShape', shape });
  }

  public toggleFireAtWill(): boolean {
    let anyTarget = false;
    let allEnabled = true;
    for (let i = 0; i < this.metaState.squads.length; i++) {
      const sq = this.metaState.squads[i];
      if (
        sq.selected &&
        sq.faction === 'ming' &&
        sq.isVanguardPlayer &&
        !sq.evacuated &&
        sq.aliveCount > 0 &&
        (sq.unitType === 'ming_matchlock' ||
          sq.unitType === 'ming_archer' ||
          sq.unitType === 'ming_wagon_artillery')
      ) {
        anyTarget = true;
        if (!sq.fireAtWill) allEnabled = false;
      }
    }
    const next = anyTarget ? !allEnabled : true;
    for (let i = 0; i < this.metaState.squads.length; i++) {
      const sq = this.metaState.squads[i];
      if (
        sq.selected &&
        (sq.unitType === 'ming_matchlock' ||
          sq.unitType === 'ming_archer' ||
          sq.unitType === 'ming_wagon_artillery')
      ) {
        sq.fireAtWill = next;
      }
    }
    this.postAction({ kind: 'toggleFireAtWill' });
    return next;
  }

  public toggleFireMode(): RangedFireMode {
    let anyModeToggleable = false;
    let allSalvo = true;
    for (let i = 0; i < this.metaState.squads.length; i++) {
      const sq = this.metaState.squads[i];
      if (
        sq.selected &&
        sq.faction === 'ming' &&
        sq.isVanguardPlayer &&
        !sq.evacuated &&
        sq.aliveCount > 0 &&
        (sq.unitType === 'ming_matchlock' || sq.unitType === 'ming_wagon_artillery')
      ) {
        anyModeToggleable = true;
        if (sq.fireMode !== 'SALVO_FIRE') allSalvo = false;
      }
    }
    const next: 'RANK_FIRE' | 'SALVO_FIRE' = anyModeToggleable
      ? allSalvo
        ? 'RANK_FIRE'
        : 'SALVO_FIRE'
      : 'RANK_FIRE';
    for (let i = 0; i < this.metaState.squads.length; i++) {
      const sq = this.metaState.squads[i];
      if (
        sq.selected &&
        (sq.unitType === 'ming_matchlock' || sq.unitType === 'ming_wagon_artillery')
      ) {
        sq.fireMode = next;
      }
    }
    this.postAction({ kind: 'toggleFireMode' });
    return next;
  }

  public setFireMode(mode: 'RANK_FIRE' | 'SALVO_FIRE'): void {
    for (let i = 0; i < this.metaState.squads.length; i++) {
      const sq = this.metaState.squads[i];
      if (
        sq.selected &&
        (sq.unitType === 'ming_matchlock' || sq.unitType === 'ming_wagon_artillery')
      ) {
        sq.fireMode = mode;
      }
    }
    this.postAction({ kind: 'setFireMode', mode });
  }

  public issueRallyDrum(): boolean {
    if (
      this.scenario !== 'sarhu' ||
      this.metaState.outcome !== 'ONGOING' ||
      (this.metaState.rallyDrumCd ?? 0) > 0
    ) {
      return false;
    }
    this.metaState.rallyDrumCd = 45;
    this.postAction({ kind: 'issueRallyDrum' });
    return true;
  }

  public setPaused(paused: boolean): void {
    this.metaState.paused = paused;
    if (paused) this.clock.reset();
    this.postAction({ kind: 'setPaused', paused });
  }

  public togglePause(): void {
    this.setPaused(!this.metaState.paused);
  }

  public reset(scaleRatio?: number, scenario?: ScenarioId): void {
    const nextScale = scaleRatio ?? this.scaleRatio;
    const nextScenario = scenario ?? this.scenario;
    this.scaleRatio = nextScale;
    this.scenario = nextScenario;
    this.epoch++;
    this.clock.reset();
    this.pendingEvents.length = 0;
    this.frameDirty = false;
    setActiveScenario(nextScenario);
    invalidateTerrainCache();

    // 同步重建基线快照，避免切图瞬间渲染旧图兵员
    const localSnap = new BattleSimulation(undefined, nextScale, nextScenario);
    const defaultSel = getScenarioConfig(nextScenario).defaultSelectedSquadIds;
    localSnap.selectSquads([...defaultSel], false);
    localSnap.packRenderBuffer(this.renderBuffer);
    copySoldierRenderBuffer(this.renderBuffer, this.prevRenderBuffer);
    this.currFrameTimeMs = performance.now();
    this.metaState = localSnap.getMetaStateWithoutSoldiers();

    this.postAction({
      kind: 'reset',
      scaleRatio: nextScale,
      scenario: nextScenario,
      defaultSelected: [...defaultSel],
    });
  }

  public loadTrainingDrill(drillId: TrainingDrillId): void {
    if (this.disposed) return;
    this.scenario = 'training';
    this.epoch++;
    this.clock.reset();
    this.pendingEvents.length = 0;
    this.frameDirty = false;
    setActiveScenario('training');
    invalidateTerrainCache();

    const localSnap = new BattleSimulation(undefined, this.scaleRatio, 'training');
    localSnap.loadTrainingDrill(drillId);
    localSnap.packRenderBuffer(this.renderBuffer);
    copySoldierRenderBuffer(this.renderBuffer, this.prevRenderBuffer);
    this.currFrameTimeMs = performance.now();
    this.metaState = localSnap.getMetaStateWithoutSoldiers();

    this.postAction({
      kind: 'loadTrainingDrill',
      drillId,
      epoch: this.epoch,
    });
  }

  public getScaleRatio(): number {
    return this.scaleRatio;
  }

  public getScenario(): ScenarioId {
    return this.scenario;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.pendingEvents.length = 0;
    this.worker.terminate();
  }
}
