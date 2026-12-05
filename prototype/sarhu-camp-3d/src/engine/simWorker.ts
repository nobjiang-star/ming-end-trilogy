import {
  setActiveScenario,
  type BattleEvent,
  type FormationShape,
  type ScenarioId,
  type SimulationState,
  type SquadCommand,
  type TrainingDrillId,
  type Vec2,
} from '../shared/contracts';
import { invalidateTerrainCache } from '../sim/formations';
import { BattleSimulation } from '../sim/simulation';
import { createSoldierRenderBuffer, type SoldierRenderBuffer } from './renderBuffer';

export type WorkerSimAction =
  | { kind: 'selectSquads'; ids: string[]; additive: boolean }
  | { kind: 'selectAllMingSquads' }
  | {
      kind: 'issueMove';
      worldX: number;
      worldZ: number;
      facing?: number;
      appendWaypoint?: boolean;
      preserveFormation?: boolean;
      attackMove?: boolean;
    }
  | { kind: 'issueGroundFire'; x: number; z: number }
  | { kind: 'startTrainingOpposition' }
  | { kind: 'setTrainingPosture'; posture: 'march' | 'defend' | 'attack' }
  | { kind: 'issueMoveLine'; start: Vec2; end: Vec2 }
  | { kind: 'issueCommand'; cmd: SquadCommand; targetFortId?: string }
  | { kind: 'clearSelectedGarrison'; destX?: number; destZ?: number }
  | { kind: 'issueRallyDrum' }
  | { kind: 'issueAttackSquad'; targetSquadId: string; forceCharge?: boolean }
  | { kind: 'setFormationShape'; shape: FormationShape }
  | { kind: 'toggleFireAtWill' }
  | { kind: 'toggleFireMode' }
  | { kind: 'setFireMode'; mode: 'RANK_FIRE' | 'SALVO_FIRE' }
  | { kind: 'setPaused'; paused: boolean }
  | { kind: 'togglePause' }
  | { kind: 'reset'; scaleRatio: number; scenario: ScenarioId; defaultSelected?: string[] }
  | { kind: 'loadTrainingDrill'; drillId: TrainingDrillId; epoch: number };

export type SimWorkerRequest =
  | {
      type: 'INIT';
      scaleRatio: number;
      scenario: ScenarioId;
      epoch: number;
      defaultSelected?: string[];
    }
  | {
      type: 'STEP';
      steps: number;
      fixedDt: number;
      epoch: number;
    }
  | {
      type: 'CMD';
      epoch: number;
      action: WorkerSimAction;
    }
  | {
      type: 'RECYCLE_BUFFER';
      floats: ArrayBuffer;
      flags: ArrayBuffer;
      soldierIndices: ArrayBuffer;
      squadIndices: ArrayBuffer;
    };

export interface SimWorkerFrameResponse {
  type: 'FRAME';
  epoch: number;
  simMs: number;
  isCommandAck?: boolean;
  isReset?: boolean;
  meta: Omit<SimulationState, 'soldiers'>;
  events: BattleEvent[];
  count: number;
  capacity: number;
  floats: ArrayBuffer;
  flags: ArrayBuffer;
  soldierIndices: ArrayBuffer;
  squadIndices: ArrayBuffer;
}

const workerScope = self as unknown as {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<SimWorkerRequest>) => void) | null;
};

let sim: BattleSimulation | null = null;
let currentEpoch = 0;
let defaultBufCapacity = 2600;
const spareBuffers: SoldierRenderBuffer[] = [];

function acquireBuffer(): SoldierRenderBuffer {
  const reused = spareBuffers.pop();
  if (reused && reused.floats.buffer.byteLength > 0 && reused.capacity >= defaultBufCapacity) {
    return reused;
  }
  return createSoldierRenderBuffer(defaultBufCapacity);
}

function sendFrame(
  simMs: number,
  events: BattleEvent[],
  isCommandAck = false,
  isReset = false,
): void {
  if (!sim) return;
  const buf = acquireBuffer();
  sim.packRenderBuffer(buf);
  const meta = sim.getMetaStateWithoutSoldiers();
  const msg: SimWorkerFrameResponse = {
    type: 'FRAME',
    epoch: currentEpoch,
    simMs,
    isCommandAck,
    isReset,
    meta,
    events,
    count: buf.count,
    capacity: buf.capacity,
    floats: buf.floats.buffer as ArrayBuffer,
    flags: buf.flags.buffer as ArrayBuffer,
    soldierIndices: buf.soldierIndices.buffer as ArrayBuffer,
    squadIndices: buf.squadIndices.buffer as ArrayBuffer,
  };
  workerScope.postMessage(msg, [
    msg.floats,
    msg.flags,
    msg.soldierIndices,
    msg.squadIndices,
  ]);
}

workerScope.onmessage = (ev: MessageEvent<SimWorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === 'RECYCLE_BUFFER') {
    if (
      msg.floats.byteLength > 0 &&
      msg.flags.byteLength > 0 &&
      msg.soldierIndices.byteLength > 0 &&
      msg.squadIndices.byteLength > 0 &&
      spareBuffers.length < 4
    ) {
      spareBuffers.push({
        count: 0,
        capacity: msg.flags.byteLength >>> 2,
        floats: new Float32Array(msg.floats),
        flags: new Uint32Array(msg.flags),
        soldierIndices: new Uint32Array(msg.soldierIndices),
        squadIndices: new Uint8Array(msg.squadIndices),
      });
    }
    return;
  }

  if (msg.type === 'INIT') {
    currentEpoch = msg.epoch;
    defaultBufCapacity = msg.scaleRatio >= 2.5 ? 8192 : 2600;
    spareBuffers.length = 0;
    setActiveScenario(msg.scenario);
    invalidateTerrainCache();
    sim = new BattleSimulation(undefined, msg.scaleRatio, msg.scenario);
    if (msg.defaultSelected && msg.defaultSelected.length > 0) {
      sim.selectSquads(msg.defaultSelected, false);
    }
    sendFrame(0, [], false, true);
    return;
  }

  if (!sim) return;
  if (
    msg.epoch !== currentEpoch &&
    !(
      msg.type === 'CMD' &&
      (msg.action.kind === 'reset' || msg.action.kind === 'loadTrainingDrill')
    )
  ) {
    return;
  }

  if (msg.type === 'STEP') {
    const t0 = performance.now();
    const collectedEvents: BattleEvent[] = [];
    for (let i = 0; i < msg.steps; i++) {
      const stepEvents = sim.stepOnly(msg.fixedDt);
      for (let j = 0; j < stepEvents.length; j++) {
        collectedEvents.push(stepEvents[j]);
      }
      if (sim.getOutcome() !== 'ONGOING') break;
    }
    const simMs = performance.now() - t0;
    sendFrame(simMs, collectedEvents, false, false);
    return;
  }

  if (msg.type === 'CMD') {
    const a = msg.action;
    let isReset = false;
    switch (a.kind) {
      case 'selectSquads':
        sim.selectSquads(a.ids, a.additive);
        break;
      case 'selectAllMingSquads':
        sim.selectAllMingSquads();
        break;
      case 'issueMove':
        sim.issueMove(a.worldX, a.worldZ, a.facing, {
          appendWaypoint: a.appendWaypoint,
          preserveFormation: a.preserveFormation,
          attackMove: a.attackMove,
        });
        break;
      case 'issueGroundFire':
        sim.issueGroundFire(a.x, a.z);
        break;
      case 'startTrainingOpposition':
        sim.startTrainingOpposition();
        break;
      case 'setTrainingPosture':
        sim.setTrainingPosture(a.posture);
        break;
      case 'issueMoveLine':
        sim.issueMoveLine(a.start, a.end);
        break;
      case 'issueCommand':
        sim.issueCommand(a.cmd, a.targetFortId);
        break;
      case 'clearSelectedGarrison':
        sim.clearSelectedGarrison(a.destX, a.destZ);
        break;
      case 'issueRallyDrum':
        sim.issueRallyDrum();
        break;
      case 'issueAttackSquad':
        sim.issueAttackSquad(a.targetSquadId, a.forceCharge);
        break;
      case 'setFormationShape':
        sim.setFormationShape(a.shape);
        break;
      case 'toggleFireAtWill':
        sim.toggleFireAtWill();
        break;
      case 'toggleFireMode':
        sim.toggleFireMode();
        break;
      case 'setFireMode':
        sim.setFireMode(a.mode);
        break;
      case 'setPaused':
        sim.setPaused(a.paused);
        break;
      case 'togglePause':
        sim.togglePause();
        break;
      case 'reset':
        isReset = true;
        currentEpoch = msg.epoch;
        defaultBufCapacity = a.scaleRatio >= 2.5 ? 8192 : 2600;
        spareBuffers.length = 0;
        setActiveScenario(a.scenario);
        invalidateTerrainCache();
        sim.reset(a.scaleRatio, a.scenario);
        if (a.defaultSelected && a.defaultSelected.length > 0) {
          sim.selectSquads(a.defaultSelected, false);
        }
        break;
      case 'loadTrainingDrill':
        isReset = true;
        currentEpoch = a.epoch;
        spareBuffers.length = 0;
        setActiveScenario('training');
        invalidateTerrainCache();
        sim.loadTrainingDrill(a.drillId);
        break;
    }
    const cmdEvents = isReset ? [] : sim.drainFrameEvents();
    sendFrame(0, cmdEvents, !isReset, isReset);
  }
};
