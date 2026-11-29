import test from 'node:test';
import assert from 'node:assert/strict';
import { BattleSimulation } from '../src/sim/simulation';
import { getMapRegion, isDeepWater, sampleTerrainHeight } from '../src/shared/contracts';
import { LEVEL1_CAPTURE_POINTS } from '../src/shared/level1Campaign';

for (const chargeFirst of [false, true]) {
  test(`Opening formation uses traversable ground on a ground charge (C ${chargeFirst ? 'before' : 'after'} move)`, () => {
    const sim = new BattleSimulation(undefined, 1, 'sarhu');
    const opening = sim.getState().soldiers.filter(s => s.faction === 'ming');
    assert.equal(opening.length, 400);
    const positions = new Map(opening.map(s => [s.id, { x: s.x, z: s.z }]));
    const ford = LEVEL1_CAPTURE_POINTS[0];
    sim.selectAllMingSquads();
    if (chargeFirst) sim.issueCommand('CHARGE');
    sim.issueMove(ford.x, ford.z);
    if (!chargeFirst) sim.issueCommand('CHARGE');
    assert.deepEqual(sim.getState().squads.filter(s => s.isVanguardPlayer).map(s => s.command), ['CHARGE', 'CHARGE', 'MOVE', 'CHARGE']);
    for (let second = 1; second <= 120; second++) {
      for (let frame = 0; frame < 20; frame++) sim.stepOnly(.05);
      for (const s of sim.getState().soldiers) {
        const last = positions.get(s.id);
        if (!last || !s.alive) continue;
        assert.ok(s.alive && !isDeepWater(s.x, s.z), `${s.id} at ${second}s`);
        assert.ok(Math.abs(s.y - sampleTerrainHeight(s.x, s.z)) < .03, `terrain height ${s.id}`);
        assert.ok(Math.hypot(s.x - last.x, s.z - last.z) <= (s.unitType === 'ming_cavalry' ? 12 : 4), `position jump ${s.id}`);
        last.x = s.x;
        last.z = s.z;
      }
    }
    assert.ok([...positions.values()].filter(p => getMapRegion(p.x,p.z) === 'east_peninsula').length >= 100);
  });
}
