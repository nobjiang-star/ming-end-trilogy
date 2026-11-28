import assert from 'node:assert/strict';
import test from 'node:test';
import { BattleSimulation, type CannonImpactFeedback } from '../src/sim/simulation';
import { TRAINING_WORLD } from '../src/shared/contracts';

const rangeFlags = ['train-wagon', 'train-fire', 'train-arch'] as const;

test('whole-force defense dresses five distinct ranks, covers the front, and moves as a footprint', () => {
  const sim = new BattleSimulation(undefined, 1, 'training');
  sim.selectSquads(['train-shield', 'train-spear']);
  sim.setTrainingPosture('defend');
  assert.ok(sim.getState().squads.every(s => s.command === 'HOLD_FORMATION'));
  sim.selectAllMingSquads();
  sim.issueMove(80, 25);
  sim.issueMove(90, 5, undefined, {appendWaypoint: true});
  sim.setTrainingPosture('defend');
  for (let i = 0; i < 1600; i++) {
    sim.stepOnly(.05);
    if (i % 20 === 0 && sim.getMetaStateWithoutSoldiers().squads.every(s => s.command === 'HOLD_FORMATION')) break;
  }
  const squads = sim.getState().squads;
  assert.ok(squads.every(s => s.command === 'HOLD_FORMATION' && Math.hypot(s.centerX - s.targetX, s.centerZ - s.targetZ) < 3.1));
  const byId = (id: string) => squads.find(s => s.id === id)!;
  const rows = ['train-shield', 'train-spear', 'train-arch', 'train-fire', 'train-wagon'].map(byId);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i-1].centerX > rows[i].centerX);
  assert.ok(byId('train-cav').centerZ < byId('train-fire').centerZ);
  assert.ok(byId('train-cav-2').centerZ > byId('train-fire-2').centerZ);
  for (const [id, range] of [['train-fire', 46], ['train-arch', 44], ['train-wagon', 64]] as const) {
    const s = byId(id);
    assert.ok(Math.hypot(s.centerX - rows[0].centerX - 3, s.centerZ - rows[0].centerZ) < range);
  }
  sim.issueMove(999, 999, Math.PI / 4);
  const moved = sim.getState().squads;
  assert.ok(moved.every(s => Math.abs(s.targetX) <= TRAINING_WORLD.playableHalfX - 17 && Math.abs(s.targetZ) <= TRAINING_WORLD.playableHalfZ - 17));
  for (let i = 1; i < squads.length; i++) {
    const apart = (a: typeof squads) => Math.hypot(a[i].targetX-a[0].targetX, a[i].targetZ-a[0].targetZ);
    assert.ok(Math.abs(apart(moved) - apart(squads)) < 1e-5);
  }
});

for (const id of rangeFlags) {
  test(`${id} fires at nearest in range, honors orders, resumes when released`, () => {
    const sim = new BattleSimulation(undefined, 1, 'training');
    const sq = sim['squadMap'].get(id)!;
    sim.selectSquads([id]);
    sim['createSquad']('far', '远靶', 'laterjin', 'laterjin_heavy_melee', 8, sq.centerX+31, sq.centerZ, 0, 'STOP', 0, false);
    sim['createSquad']('near', '近靶', 'laterjin', 'laterjin_archer', 8, sq.centerX+26, sq.centerZ, 0, 'STOP', 0, false);
    const fire = () => {
      sq.volleyReady = 1; sq.volleyCooldown = 0; sq.rankCooldowns.fill(0);
      sim['pendingImpacts'].length = 0;
      sim['updateRangedCombat'](.05);
      return sim['pendingImpacts'].find(v => v.attackerSquadId === id);
    };
    assert.equal(fire()?.targetSquadId, 'near');
    if (id === 'train-fire') {
      assert.ok(sq.members.filter(m => m.unitType === 'ming_shield_guard').every(m => m.fireAnimTimer === 0));
    }
    if (id !== 'train-fire') {
      assert.equal(sim.issueGroundFire(sq.centerX+19, sq.centerZ), 1);
      assert.equal(fire()?.targetSquadId, null);
      assert.equal(fire()?.targetSquadId, 'near');
    }
    sim.issueAttackSquad('far');
    assert.equal(fire()?.targetSquadId, 'far');
    const far = sim['squadMap'].get('far')!;
    far.centerX += 80;
    assert.equal(fire(), undefined);
    far.aliveCount = 0;
    sim['updateSquadNavigationAndEvac'](.05);
    assert.equal(fire()?.targetSquadId, 'near');
    sim.toggleFireAtWill();
    assert.equal(fire(), undefined);
  });
}

test('a single cannon hits multiple soldiers across flags inside the impact radius', () => {
  const sim = new BattleSimulation(undefined, 1, 'training');
  const sq = sim['squadMap'].get('train-wagon')!;
  for (const m of sq.members.slice(1)) if (m.unitType === 'ming_wagon_artillery') m.alive = false;
  sim.selectSquads([sq.id]);
  const x = sq.centerX + 25, z = sq.centerZ;
  for (const id of ['one', 'two']) {
    sim['createSquad'](id, id, 'laterjin', 'laterjin_heavy_melee', 3, x, z, 0, 'STOP', 0, false);
    sim['squadMap'].get(id)!.members.forEach((m, i) => { m.x = x + [0, 1, 15][i]; m.z = z; });
  }
  const victims = ['one', 'two'].flatMap(id => sim['squadMap'].get(id)!.members);
  const hp = victims.map(m => m.hp);
  assert.equal(sim.issueGroundFire(x, z), 1);
  sim['updateMingWagonArtillerySquad'](sq, .05);
  sim['updatePendingImpacts'](2);
  const impact = sim.drainFrameEvents().find(e => e.type === 'cannon_impact') as CannonImpactFeedback;
  assert.equal(impact.count, 1);
  assert.equal(impact.hitCount, 4);
  assert.deepEqual(victims.map((m, i) => m.hp < hp[i]), [true, true, false, true, true, false]);
});
