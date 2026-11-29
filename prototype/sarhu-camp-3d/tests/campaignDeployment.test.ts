import assert from 'node:assert/strict';
import test from 'node:test';
import { BattleSimulation } from '../src/sim/simulation';
import { campaignDeploymentSlots, CampaignDeploymentPreview } from '../src/engine/campaignDeployment';
import { FixedTimestepClock } from '../src/engine/fixedTimestep';
import { computeFormationSlots, fastIsInForest, fastSampleSlope } from '../src/sim/formations';

for (const multi of [false, true]) {
  test(`campaign preview matches issued destination slots (${multi ? 'three squads' : 'single squad'})`, () => {
    const sim = new BattleSimulation(undefined, .5, 'sarhu');
    if (multi) sim.selectAllMingSquads();
    else sim.selectSquads(['ming-shield-1'], false);
    const before = sim.getState().squads;
    const a = {x: -112, z: 16}, b = {x: -82, z: 15};
    const slots = campaignDeploymentSlots(before, a, b);
    assert.equal(slots.length, multi ? 400 : 100);
    assert.ok(before.filter(s => s.selected).every(s => s.command === 'HOLD_FORMATION'));
    sim.issueMoveLine(a, b);
    const expected = sim.getState().squads.filter(s => s.selected).flatMap(s => computeFormationSlots({
      count: s.aliveCount, centerX: s.targetX, centerZ: s.targetZ, facing: s.facing,
      command: s.command, formationShape: s.formationShape, customCols: s.customCols, unitType: s.unitType,
      orderState: s.orderState, slope: fastSampleSlope(s.targetX, s.targetZ), inForest: fastIsInForest(s.targetX, s.targetZ),
    }));
    assert.deepEqual(slots, expected);
    const preview = new CampaignDeploymentPreview();
    preview.show(slots);
    assert.equal(preview.points.geometry.drawRange.count, expected.length);
    preview.show([]);
    assert.equal(preview.points.visible, false);
    preview.dispose();
  });
}

test('0.3× yields three seconds of fixed-step simulation in ten wall-clock seconds', () => {
  for (const fps of [30, 60, 120]) {
    const clock = new FixedTimestepClock(.05);
    let steps = 0;
    for (let i = 0; i < fps * 10; i++) steps += clock.advance(1 / fps, .3).steps;
    assert.equal(steps, 60);
  }
});
