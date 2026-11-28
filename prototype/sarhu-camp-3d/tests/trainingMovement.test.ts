import assert from 'node:assert/strict';
import test from 'node:test';
import { BattleSimulation } from '../src/sim/simulation';

function parade(id: string) {
  const sim = new BattleSimulation(undefined, 1, 'training');
  sim.loadTrainingDrill('basics');
  sim.selectSquads([id]);
  const squad = sim['squadMap'].get(id)!;
  const advance = (ticks: number) => { for (let i = 0; i < ticks; i++) sim.stepOnly(.05); };
  return { sim, squad, advance };
}

test('mounted flag holds still for consecutive ticks at spawn and after a march', () => {
  const { sim, squad, advance } = parade('train-cav');
  const poses = () => squad.members.map(m => [m.x, m.z, m.facing, m.anim, m.speedRatio]);
  const verifyIdle = () => {
    const parked = poses();
    assert.ok(squad.members.every(m => m.anim === 'idle' && m.speedRatio === 0));
    for (let i = 0; i < 40; i++) { advance(1); assert.deepEqual(poses(), parked); }
  };
  verifyIdle();
  sim.setTrainingPosture('march');
  sim.issueMove(squad.centerX + 18, squad.centerZ);
  advance(60);
  assert.ok(squad.members.some(m => m.anim === 'march' && m.speedRatio > .2));
  advance(620);
  assert.equal(squad.command, 'HOLD_FORMATION');
  verifyIdle();
});

test('cart crews roll into two files on the march and deploy five abreast while stationary', () => {
  const { sim, squad, advance } = parade('train-wagon');
  const carts = squad.members.filter(m => m.unitType === 'ming_wagon_artillery');
  const verifyLayout = (files: number, width: number) => {
    const f = squad.facing;
    const project = (x: number, z: number) => [x * Math.cos(f) - z * Math.sin(f), x * Math.sin(f) + z * Math.cos(f)];
    const [left, front] = project(carts[0].x, carts[0].z);
    carts.forEach((cart, i) => {
      const [right, forward] = project(cart.x, cart.z);
      assert.ok(Math.abs(right - left - (i % files) * width) < .55, `cart ${i} file`);
      assert.ok(Math.abs(front - forward - Math.floor(i / files) * 6.8) < .55, `cart ${i} rank`);
    });
  };
  verifyLayout(5, 5.8);
  // One missing attendant must not move subsequent vehicles into infantry slots.
  squad.members[4].alive = false;
  sim.setTrainingPosture('march');
  sim.issueMove(-48, -12);
  advance(1000);
  assert.equal(squad.command, 'HOLD_FORMATION');
  verifyLayout(2, 5.8);
  sim.setTrainingPosture('attack');
  advance(900);
  verifyLayout(5, 7);
  const parked = carts.map(m => [m.x, m.z, m.facing]);
  advance(80);
  assert.deepEqual(carts.map(m => [m.x, m.z, m.facing]), parked);
});
