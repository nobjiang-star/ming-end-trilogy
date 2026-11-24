import assert from 'node:assert/strict';
import test from 'node:test';
import { TypedEventBus } from '../src/engine/eventBus';
import { FixedTimestepClock } from '../src/engine/fixedTimestep';
import {
  ANIM_STATE_LIST,
  SOLDIER_FLOAT_STRIDE,
  UNIT_TYPE_LIST,
  createSoldierRenderBuffer,
  decodeAlive,
  decodeAnimIndex,
  decodeFaction,
  decodeUnitTypeIndex,
  encodeSoldierFlags,
  ensureRenderBufferCapacity,
  packSnapshotsToRenderBuffer,
} from '../src/engine/renderBuffer';
import { SCENARIO_REGISTRY, getScenarioConfig } from '../src/engine/scenarioRegistry';
import type { Faction, SoldierSnapshot } from '../src/shared/contracts';

test('TypedEventBus delivers on/once/off/clear reliably without mutation hazards', () => {
  interface TestEvents extends Record<string, unknown> {
    tick: number;
    done: { label: string };
  }
  const bus = new TypedEventBus<TestEvents>();
  const log: number[] = [];

  const offTick = bus.on('tick', (n) => {
    log.push(n);
    if (n === 2) offTick();
  });

  let onceCount = 0;
  let onceLabel = '';
  bus.once('done', (p) => {
    onceCount++;
    onceLabel = p.label;
  });

  bus.emit('tick', 1);
  bus.emit('tick', 2);
  bus.emit('tick', 3);
  bus.emit('done', { label: 'sarhu' });
  bus.emit('done', { label: 'ignored' });

  assert.deepEqual(log, [1, 2]);
  assert.equal(onceCount, 1);
  assert.equal(onceLabel, 'sarhu');

  bus.clear();
  bus.emit('tick', 99);
  assert.deepEqual(log, [1, 2]);
});

test('FixedTimestepClock maintains 1x/2x/4x speed parity and clamps spiral of death', () => {
  const clock = new FixedTimestepClock(0.05, 0.1, 8);

  const r1 = clock.advance(0.025, 1);
  assert.equal(r1.steps, 0);
  assert.ok(Math.abs(r1.alpha - 0.5) < 1e-6);

  const r2 = clock.advance(0.025, 1);
  assert.equal(r2.steps, 1);
  assert.ok(r2.alpha < 1e-5);

  const rFast = clock.advance(0.05, 4);
  assert.equal(rFast.steps, 4);

  const rSpiral = clock.advance(5.0, 4);
  assert.equal(rSpiral.steps, 8);
  assert.ok(rSpiral.alpha >= 0 && rSpiral.alpha <= 1);

  clock.reset();
  assert.equal(clock.getAccumulator(), 0);
});

test('SoldierRenderBuffer preserves all bit-packed combinations, floats, and capacity growth', () => {
  const factions: readonly Faction[] = ['ming', 'laterjin'];
  for (let u = 0; u < UNIT_TYPE_LIST.length; u++) {
    for (let a = 0; a < ANIM_STATE_LIST.length; a++) {
      for (const alive of [true, false]) {
        for (const faction of factions) {
          const fl = encodeSoldierFlags(u, a, alive, faction);
          assert.equal(decodeUnitTypeIndex(fl), u);
          assert.equal(decodeAnimIndex(fl), a);
          assert.equal(decodeAlive(fl), alive);
          assert.equal(decodeFaction(fl), faction);
        }
      }
    }
  }

  const buf = createSoldierRenderBuffer(4);
  assert.equal(buf.capacity, 64);

  const snaps: SoldierSnapshot[] = [];
  for (let i = 0; i < 130; i++) {
    snaps.push({
      id: `s-${i}`,
      squadId: i % 2 === 0 ? 'sq-a' : 'sq-b',
      faction: i % 2 === 0 ? 'ming' : 'laterjin',
      unitType: UNIT_TYPE_LIST[i % UNIT_TYPE_LIST.length],
      x: i * 0.5,
      y: 1.25,
      z: -i * 0.25,
      facing: 1.5,
      alive: i % 5 !== 0,
      hpRatio: 1,
      anim: ANIM_STATE_LIST[i % ANIM_STATE_LIST.length],
      animTime: i * 0.1,
      inMelee: false,
      slope: 0,
      inForest: false,
      inFord: false,
      speedRatio: 1,
      hitRecoil: 0.2,
    });
  }

  const sqMap = new Map<string, number>([
    ['sq-a', 0],
    ['sq-b', 1],
  ]);
  packSnapshotsToRenderBuffer(snaps, buf, sqMap);

  assert.equal(buf.count, 130);
  assert.ok(buf.capacity >= 130);

  ensureRenderBufferCapacity(buf, 400);
  assert.ok(buf.capacity >= 400);
  assert.equal(buf.count, 130);
  assert.equal(buf.floats[129 * SOLDIER_FLOAT_STRIDE], 129 * 0.5);
  assert.equal(buf.squadIndices[129], 1);
});

test('ScenarioRegistry provides consistent configs for sarhu and training scenarios', () => {
  const sarhu = getScenarioConfig('sarhu');
  const training = getScenarioConfig('training');

  assert.equal(SCENARIO_REGISTRY.sarhu.id, 'sarhu');
  assert.equal(training.id, 'training');
  assert.equal(sarhu.allowWithdraw, true);
  assert.equal(training.allowWithdraw, false);
  assert.equal(sarhu.showEnterBattleBtn, false);
  assert.equal(training.showEnterBattleBtn, true);
  assert.equal(sarhu.tutorialModeOnF1, 'reference');
  assert.equal(training.tutorialModeOnF1, 'steps');
  assert.ok(training.minimapHalfSpan < sarhu.minimapHalfSpan);
  assert.ok(sarhu.defaultSelectedSquadIds.length >= 1);
  assert.ok(training.defaultSelectedSquadIds.length >= 1);
});
