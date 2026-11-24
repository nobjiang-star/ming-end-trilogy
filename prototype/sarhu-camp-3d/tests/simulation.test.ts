import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SOLDIER_FLOAT_STRIDE,
  UNIT_TYPE_LIST,
  createSoldierRenderBuffer,
  decodeAlive,
  decodeUnitTypeIndex,
} from '../src/engine/renderBuffer';
import { SyncSimulationClient } from '../src/engine/simClient';
import { isDeepWater, setActiveScenario } from '../src/shared/contracts';
import { invalidateTerrainCache } from '../src/sim/formations';
import { BattleSimulation } from '../src/sim/simulation';

test('BattleSimulation.stepOnly + packRenderBuffer match full getState() soldier parity', () => {
  setActiveScenario('sarhu');
  invalidateTerrainCache();

  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.setPaused(false);
  sim.selectAllMingSquads();
  sim.issueCommand('ATTACK');

  for (let i = 0; i < 20; i++) {
    sim.stepOnly(0.05);
  }

  const full = sim.getState();
  const meta = sim.getMetaStateWithoutSoldiers();
  const buf = createSoldierRenderBuffer(2600);
  sim.packRenderBuffer(buf);

  assert.equal(buf.count, full.soldiers.length);
  assert.equal(meta.mingAlive, full.mingAlive);
  assert.equal(meta.jinAlive, full.jinAlive);
  assert.equal(meta.squads.length, full.squads.length);

  for (let i = 0; i < full.soldiers.length; i++) {
    const s = full.soldiers[i];
    const fBase = i * SOLDIER_FLOAT_STRIDE;
    const fl = buf.flags[i];
    assert.ok(Math.abs(buf.floats[fBase] - s.x) < 1e-5);
    assert.ok(Math.abs(buf.floats[fBase + 1] - s.y) < 1e-5);
    assert.ok(Math.abs(buf.floats[fBase + 2] - s.z) < 1e-5);
    assert.equal(decodeAlive(fl), s.alive);
    assert.equal(UNIT_TYPE_LIST[decodeUnitTypeIndex(fl)], s.unitType);
  }
});

test('Training scenario completes TRAINING_VICTORY with 0 NaN and 0 deepWater violations', () => {
  const client = new SyncSimulationClient(0.5, 'training', 0.05);
  client.setPaused(false);
  client.selectAllMingSquads();
  client.issueMove(48, 0);

  let switched = false;
  for (let t = 0; t < Math.ceil(180 / 0.05); t++) {
    client.tick(0.05, 1);
    const meta = client.getMetaState();
    if (!switched && meta.timeSec >= 5) {
      client.selectAllMingSquads();
      client.issueCommand('ATTACK');
      switched = true;
    }
    if (meta.outcome !== 'ONGOING') break;
  }

  const finalState = client.getFullState();
  assert.equal(finalState.scenario, 'training');
  assert.equal(finalState.outcome, 'TRAINING_VICTORY');
  assert.ok(finalState.timeSec <= 180);
  assert.equal(finalState.trainingCampCapture, 1);

  for (const s of finalState.soldiers) {
    assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z));
    if (s.alive) {
      assert.equal(isDeepWater(s.x, s.z), false);
    }
  }
});

test('Repeated scenario switching preserves exact Sarhu force counts at 0.5x and 1.0x', () => {
  const client = new SyncSimulationClient(0.5, 'sarhu');
  const s1 = client.getMetaState();
  assert.equal(s1.scenario, 'sarhu');
  assert.equal(s1.mingInitial, 501);
  assert.equal(s1.halfCrossingInitial, 120);
  assert.equal(s1.jinInitial, 261);

  client.reset(0.5, 'training');
  const t1 = client.getMetaState();
  assert.equal(t1.scenario, 'training');
  assert.equal(t1.mingInitial, 122);
  assert.equal(t1.jinInitial, 60);

  client.reset(0.5, 'sarhu');
  const s2 = client.getMetaState();
  assert.equal(s2.scenario, 'sarhu');
  assert.equal(s2.mingInitial, 501);
  assert.equal(s2.halfCrossingInitial, 120);
  assert.equal(s2.jinInitial, 261);

  client.reset(1.0, 'sarhu');
  const sUltra = client.getMetaState();
  assert.equal(sUltra.mingInitial, 1000);
  assert.equal(sUltra.halfCrossingInitial, 240);
  assert.equal(sUltra.jinInitial, 520);
});
