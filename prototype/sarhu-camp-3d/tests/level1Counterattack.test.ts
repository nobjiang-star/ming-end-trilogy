import assert from 'node:assert/strict';
import test from 'node:test';
import { setActiveScenario, type CapturePointState } from '../src/shared/contracts';
import { LEVEL1_CAPTURE_POINTS ,
  level1VanguardSubunitId,
} from '../src/shared/level1Campaign';
import { LaterJinAIController, type AiSquadView, type AiSquadDirective } from '../src/sim/aiController';
import { isTraversableTarget } from '../src/sim/formations';
import { BattleSimulation } from '../src/sim/simulation';

function view(id: string, unitType: AiSquadView['unitType'], centerX: number, centerZ: number): AiSquadView {
  return {
    id, unitType, centerX, centerZ, faction: unitType.startsWith('ming') ? 'ming' : 'laterjin',
    command: 'MOVE', orderState: 'STEADY', morale: 90, aliveCount: 40, initialCount: 40,
    facing: 0, evacuated: false, inCamp: false, inForest: false, inFord: false,
    onWithdrawalPath: false, meleeRatio: 0,
  };
}

function assertEntering(order: AiSquadDirective | undefined, cp: CapturePointState, mounted: boolean) {
  assert.ok(order);
  assert.equal(order.mode, 'RETAKE_POINT');
  assert.ok(Math.hypot(order.targetX - cp.x, order.targetZ - cp.z) < cp.radius);
  assert.ok(isTraversableTarget(order.targetX, order.targetZ, mounted));
}

function heldPoints(): CapturePointState[] {
  return LEVEL1_CAPTURE_POINTS.map(cp => ({ ...cp, owner: 'ming', progress: 1, contested: false }));
}

test('Only designated wave 2/3 detachments retake Ming points, release them and leave pursuit active', () => {
  setActiveScenario('sarhu');
  const ai = new LaterJinAIController();
  ai.reset(.5);
  const points = heldPoints();
  const [ford, pass] = points;
  const ming = view('withdrawing', 'ming_spearman', -200, -70);
  ming.command = 'WITHDRAW';
  const units = [ming, view('jin-cav-1', 'laterjin_cavalry', 50, 0)];
  const update = (t: number, jilin = false) => ai.update(.05, t, units, jilin, false, false, points);
  const retakers = (dirs: Map<string, AiSquadDirective>) => [...dirs.values()].filter(d => d.mode === 'RETAKE_POINT');
  assert.equal(retakers(update(1).directives).length, 0);
  const second = update(330, true);
  assert.equal(second.waveIndex, 2);
  assert.equal(second.newSpawns.length, 3);
  for (const s of second.newSpawns) units.push(view(s.id, s.unitType, s.spawnX, s.spawnZ));
  assertEntering(update(331).directives.get('jin-heavy-3'), pass, false);
  pass.owner = 'neutral';
  assertEntering(update(332).directives.get('jin-heavy-3'), ford, false);
  pass.owner = 'ming';
  const third = update(750);
  assert.equal(third.waveIndex, 3);
  assert.equal(third.newSpawns.length, 3);
  for (const s of third.newSpawns) units.push(view(s.id, s.unitType, s.spawnX, s.spawnZ));
  const both = update(751);
  assertEntering(both.directives.get('jin-heavy-3'), pass, false);
  assertEntering(both.directives.get('jin-cav-3'), ford, true);
  assert.equal(retakers(both.directives).length, 2);
  assert.ok([...both.directives.values()].some(d => d.mode === 'PURSUIT_CUTOFF'));
  const guard = view('pass-guard', 'ming_spearman', pass.x + 20, pass.z);
  units.push(guard);
  pass.contested = true;
  assert.equal(update(752).directives.get('jin-heavy-3')?.targetSquadId, guard.id);
  units.find(s => s.id === 'jin-heavy-3')!.orderState = 'ROUTED';
  ford.owner = 'laterjin';
  assertEntering(update(753).directives.get('jin-cav-3'), pass, true);
  pass.owner = 'laterjin';
  assert.equal(retakers(update(754).directives).length, 0);
  const fourth = update(1140);
  assert.equal(fourth.waveIndex, 4);
  assert.equal(fourth.newSpawns.length, 2);
  assert.equal(update(1141).newSpawns.length, 0);
});

for (const [squadId, pointId] of [['jin-heavy-3', 'cp_east_pass'], ['jin-cav-3', 'cp_suzi_ford']] as const) {
  test(`${squadId} physically recaptures ${pointId} in the campaign simulation`, () => {
    const sim = new BattleSimulation(undefined, .5, 'sarhu');
    // Isolate a vacated point but leave the detachment at its actual reinforcement spawn.
    const cp = sim['capturePoints'].find(p => p.id === pointId)!;
    cp.owner = 'ming';
    cp.progress = 1;
    sim['campaignAct'] = 3;
    sim['beaconTime'] = 10000; // Keep later waves out of this isolated recapture fixture.
    sim['jilinReinforcementTriggered'] = true;
    sim['forceWave3'] = squadId === 'jin-cav-3';
    sim['updateAI'](.05);
    const detachment = sim['squadMap'].get(squadId)!;
    for (const sq of sim['squads']) {
      if (sq !== detachment && sq.id !== level1VanguardSubunitId(0, 'shield')) sq.evacuated = true;
    }
    const observer = sim['squadMap'].get(level1VanguardSubunitId(0, 'shield'))!;
    for (const soldier of observer.members) {
      soldier.x += -305 - observer.centerX;
      soldier.z -= observer.centerZ;
    }
    observer.centerX = observer.targetX = -305;
    observer.centerZ = observer.targetZ = 0;
    assert.ok(Math.hypot(detachment.centerX - cp.x, detachment.centerZ - cp.z) > 200);
    sim.setPaused(false);
    sim.stepOnly(.05);
    assert.equal(cp.owner, 'ming');
    assert.equal(detachment.aiMode, 'RETAKE_POINT');
    for (let i = 0; i < 10000 && cp.owner === 'ming'; i++) sim.stepOnly(.05);
    assert.equal(cp.owner, 'laterjin');
    assert.equal(cp.progress, 0);
    sim.stepOnly(.05);
    assert.notEqual(detachment.aiMode, 'RETAKE_POINT');
    sim.reset(.5, 'training');
    assert.deepEqual(sim.getState().capturePoints, []);
    assert.ok(!sim.getState().squads.some(s => s.id === squadId));
  });
}
