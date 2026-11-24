import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SOLDIER_FLOAT_STRIDE,
  UNIT_TYPE_LIST,
  createSoldierRenderBuffer,
  decodeAlive,
  decodeAttackVariant,
  decodeHitFlash,
  decodeUnitTypeIndex,
  decodeUpperYawOctant,
  decodeWeaponState,
  quantizeUpperYawOctant,
} from '../src/engine/renderBuffer';
import { SyncSimulationClient } from '../src/engine/simClient';
import { type BattleEvent, isDeepWater, setActiveScenario } from '../src/shared/contracts';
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
    assert.equal(decodeWeaponState(fl), s.weaponState ?? 0);
    assert.equal(decodeAttackVariant(fl), s.attackVariant ?? 0);
    assert.equal(decodeHitFlash(fl), Boolean(s.hitFlash));
    assert.equal(decodeUpperYawOctant(fl), quantizeUpperYawOctant(s.upperYawRad ?? 0));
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

test('Later Jin cavalry performs mobile left-arc archery with upperYawRad twist and switches to saber under ADR-033 speed cap', () => {
  const trainClient = new SyncSimulationClient(0.5, 'training', 0.05);
  trainClient.setPaused(false);
  trainClient.selectAllMingSquads();
  trainClient.issueCommand('HOLD_FORMATION');

  let observedCavVolleys = 0;
  let observedMovingTwist = false;
  let observedSaberMode = false;
  let observedSaberAnim = false;
  let prevPos = new Map<string, { x: number; z: number }>();

  for (let step = 0; step < Math.ceil(45 / 0.05); step++) {
    trainClient.tick(0.05, 1);
    const evs: BattleEvent[] = [];
    trainClient.drainEvents(evs);
    for (const ev of evs) {
      if (ev.type === 'arrow_volley' && ev.squadId === 'train-jin-cav') {
        observedCavVolleys += 1;
      }
    }

    if (step === Math.floor(24 / 0.05)) {
      trainClient.selectAllMingSquads();
      trainClient.issueCommand('ATTACK');
    }

    const st = trainClient.getFullState();
    const nextPos = new Map<string, { x: number; z: number }>();
    for (const s of st.soldiers) {
      assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z));
      if (!s.alive) continue;
      assert.equal(isDeepWater(s.x, s.z), false);
      if (s.unitType !== 'laterjin_cavalry') continue;

      assert.ok(s.speedRatio * 3.7 <= 6.21, `training speedRatio*3.7 exceeded 6.2: ${s.speedRatio * 3.7}`);
      const prev = prevPos.get(s.id);
      if (prev && s.hitRecoil < 0.05 && !s.hitFlash) {
        const dispSpeed = Math.hypot(s.x - prev.x, s.z - prev.z) / 0.05;
        assert.ok(dispSpeed <= 6.25, `training step speed exceeded 6.25: ${dispSpeed}`);
      }
      nextPos.set(s.id, { x: s.x, z: s.z });

      if ((s.weaponState ?? 0) === 0 && s.speedRatio > 0.2 && Math.abs(s.upperYawRad ?? 0) > 0.35) {
        observedMovingTwist = true;
      }
      if ((s.weaponState ?? 0) === 1) {
        observedSaberMode = true;
      }
      if (s.anim === 'draw_saber' || s.anim === 'charge' || s.anim === 'melee') {
        observedSaberAnim = true;
      }
    }
    prevPos = nextPos;
  }

  assert.ok(observedCavVolleys >= 1, 'Expected training laterjin_cavalry to fire mobile arrow volleys');
  assert.ok(observedMovingTwist, 'Expected moving laterjin_cavalry with bow to exhibit upperYawRad twist');
  assert.ok(observedSaberMode, 'Expected laterjin_cavalry to draw saber (weaponState === 1)');
  assert.ok(observedSaberAnim, 'Expected laterjin_cavalry to enter saber draw/charge/melee anim');

  const sarhuClient = new SyncSimulationClient(0.5, 'sarhu', 0.05);
  sarhuClient.setPaused(false);
  sarhuClient.selectAllMingSquads();
  sarhuClient.issueCommand('HOLD_FORMATION');

  let sarhuCavVolleys = 0;
  let sarhuMovingTwist = false;
  let prevSarhuPos = new Map<string, { x: number; z: number }>();

  for (let step = 0; step < Math.ceil(50 / 0.05); step++) {
    sarhuClient.tick(0.05, 1);
    const evs: BattleEvent[] = [];
    sarhuClient.drainEvents(evs);
    for (const ev of evs) {
      if (ev.type === 'arrow_volley' && ev.squadId?.includes('cav')) {
        sarhuCavVolleys += 1;
      }
    }
    if (step % 4 === 0 || step === Math.ceil(50 / 0.05) - 1) {
      const st = sarhuClient.getFullState();
      const nextPos = new Map<string, { x: number; z: number }>();
      for (const s of st.soldiers) {
        assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z));
        if (!s.alive) continue;
        assert.equal(isDeepWater(s.x, s.z), false);
        if (s.unitType !== 'laterjin_cavalry') continue;
        assert.ok(s.speedRatio * 3.7 <= 6.21, `sarhu speedRatio*3.7 exceeded 6.2: ${s.speedRatio * 3.7}`);
        const prev = prevSarhuPos.get(s.id);
        if (prev && s.hitRecoil < 0.05 && !s.hitFlash) {
          const dispSpeed = Math.hypot(s.x - prev.x, s.z - prev.z) / 0.2;
          assert.ok(dispSpeed <= 6.25, `sarhu dispSpeed exceeded 6.25: ${dispSpeed}`);
        }
        nextPos.set(s.id, { x: s.x, z: s.z });
        if ((s.weaponState ?? 0) === 0 && s.speedRatio > 0.2 && Math.abs(s.upperYawRad ?? 0) > 0.35) {
          sarhuMovingTwist = true;
        }
      }
      prevSarhuPos = nextPos;
    }
  }

  assert.ok(sarhuCavVolleys >= 1 || sarhuMovingTwist, 'Expected sarhu laterjin_cavalry skirmish archery activity');
});
