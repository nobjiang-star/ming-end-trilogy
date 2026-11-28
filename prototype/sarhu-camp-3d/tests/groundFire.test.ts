import assert from 'node:assert/strict';
import test from 'node:test';
import { BattleSimulation, type CannonImpactFeedback } from '../src/sim/simulation';
import { getGroundFireRange } from '../src/sim/combatTuning';
import type { BattleEvent } from '../src/shared/contracts';

const bow = 'train-arch';
const battery = 'train-wagon';
function setup(id: string) {
  const sim = new BattleSimulation(undefined, 1, 'training');
  const sq = sim['squadMap'].get(id)!;
  sim.selectSquads([id]);
  sq.fireAtWill = false;
  sq.volleyCooldown = 0;
  return { sim, sq, x: sq.centerX + 26, z: sq.centerZ };
}
function advance(sim: BattleSimulation, steps: number) {
  const events: BattleEvent[] = [];
  for (let i = 0; i < steps; i++) events.push(...sim.stepOnly(0.05));
  return events;
}

for (const id of [bow, battery]) {
  const fire = id === bow ? 'arrow_volley' : 'cannon_fire';
  test(`${id}: one delayed volley at the last valid point; empty ground still receives fire`, () => {
    const { sim, sq, x, z } = setup(id);
    const shooter = sq.members.find(m => m.unitType === sq.unitType)!;
    const ammo = shooter.arrowsLeft;
    sq.volleyCooldown = 0.4;
    sim.selectSquads([id, 'train-shield']);
    const shield = sim['squadMap'].get('train-shield')!;
    const oldOrder = shield.command;
    assert.equal(sim.issueGroundFire(x - 4, z), 1);
    assert.equal(sim.issueGroundFire(x, z), 1);
    assert.equal(sim.issueGroundFire(Infinity, z), 0);
    assert.equal(sim.issueGroundFire(sq.centerX, sq.centerZ), 0);
    assert.equal(shield.command, oldOrder);
    assert.equal(advance(sim, 4).filter(e => e.type === fire).length, 0);
    const events = advance(sim, 140);
    const shots = events.filter(e => e.type === fire && e.squadId === id);
    assert.equal(shots.length, 1);
    assert.deepEqual([shots[0].targetX, shots[0].targetZ], [x, z]);
    if (id === bow) {
      assert.equal(shots[0].count, 80);
      assert.equal(shooter.arrowsLeft, ammo - 1);
      assert.ok(sq.members.filter(m => m.unitType === 'ming_shield_guard').every(m => m.arrowsLeft === 0));
    } else {
      assert.equal(shots[0].count, 10);
      const impact = events.find(e => e.type === 'cannon_impact') as CannonImpactFeedback;
      assert.ok(impact && events.indexOf(impact) > events.indexOf(shots[0]));
      assert.deepEqual([impact.x, impact.z, impact.hitCount, impact.damageDealt, impact.moraleLoss], [x, z, 0, 0, 0]);
    }
  });

  test(`${id}: damage samples enemy positions at arrival, including late entrants`, () => {
    const { sim, sq, x, z } = setup(id);
    sim['createSquad']('targets', '靶队', 'laterjin', 'laterjin_heavy_melee', 2, x + 25, z, 0, 'STOP', 0, false);
    const targets = sim['squadMap'].get('targets')!;
    const [leaver, entrant] = targets.members;
    leaver.x = x; leaver.z = z;
    entrant.x = x + 20; entrant.z = z;
    const hp = entrant.hp;
    const ally = sq.members[1];
    ally.x = x; ally.z = z;
    const allyHp = ally.hp;
    assert.equal(sim.issueGroundFire(x, z), 1);
    sim['updateRangedCombat'](0.05);
    sim.issueMove(sq.centerX, sq.centerZ + 15);
    sim['updatePendingImpacts'](0.05);
    assert.equal(leaver.hp, hp);
    leaver.x = x - 20;
    entrant.x = x;
    const morale = targets.morale;
    sim['updatePendingImpacts'](2);
    assert.ok(entrant.hp < hp);
    assert.equal(leaver.hp, hp);
    assert.equal(ally.hp, allyHp);
    if (id === battery) {
      const impact = sim.drainFrameEvents().find(e => e.type === 'cannon_impact') as CannonImpactFeedback;
      assert.equal(impact.hitCount, 1);
      assert.equal(impact.damageDealt, hp - entrant.hp);
      assert.equal(impact.moraleLoss, morale - targets.morale);
      assert.ok(impact.moraleLoss > 0);
    }
  });
}

test('movement, formation, stop and attack orders cancel an unfired shot', () => {
  const { sim, sq, x, z } = setup(bow);
  sim['createSquad']('target', '靶队', 'laterjin', 'laterjin_heavy_melee', 1, x, z, 0, 'STOP', 0, false);
  for (const cancel of [
    () => sim.issueMove(x, z), () => sim.issueMove(x, z, undefined, { appendWaypoint: true }),
    () => sim.issueMoveLine({ x, z }, { x: x + 8, z }), () => sim.issueCommand('STOP'),
    () => sim.setTrainingPosture('defend'), () => sim.issueAttackSquad('target'),
  ]) {
    sq.volleyCooldown = 1;
    assert.equal(sim.issueGroundFire(x, z), 1);
    cancel();
    assert.equal(sq.groundFireTarget, undefined);
    sim['updateRangedCombat'](0.05);
    assert.equal(sim['pendingImpacts'].length, 0);
  }
});

test('range limits include endpoints for bows and both cannon modes; sarhu rejects the command', () => {
  for (const id of [bow, battery]) {
    const { sim, sq } = setup(id);
    for (const mode of ['RANK_FIRE', 'SALVO_FIRE'] as const) {
      sim.setFireMode(mode);
      const range = getGroundFireRange(sq.unitType, sq.fireMode)!;
      for (const [distance, accepted] of [[range.min - 0.1, 0], [range.min, 1], [range.max, 1], [range.max + 0.1, 0]]) {
        assert.equal(sim.issueGroundFire(sq.centerX + distance, sq.centerZ), accepted);
      }
    }
  }
  const sim = new BattleSimulation(undefined, 0.25, 'sarhu');
  sim.selectAllMingSquads();
  assert.equal(sim.issueGroundFire(0, 0), 0);
});

test('ten vehicles stay parked through nearby movement and firing, then roll on a move order', () => {
  const { sim, sq, x, z } = setup(battery);
  const vehicles = sq.members.filter(m => m.unitType === 'ming_wagon_artillery');
  assert.equal(vehicles.length, 10);
  const poses = () => vehicles.map(m => [m.x, m.z, m.facing]);
  const parked = poses();
  sim['createSquad']('crossing', '横穿靶', 'laterjin', 'laterjin_heavy_melee', 2, x, z - 10, 0, 'MOVE', 0, false, x, z + 10);
  assert.equal(sim.issueGroundFire(x, z), 1);
  const events = advance(sim, 200);
  assert.ok(events.some(e => e.type === 'cannon_fire' && e.count === 10));
  assert.deepEqual(poses(), parked);
  sim.issueMove(x, z);
  advance(sim, 20);
  assert.ok(vehicles.some((m, i) => Math.hypot(m.x - parked[i][0], m.z - parked[i][1]) > 0.05));
});
