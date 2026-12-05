import test from 'node:test';
import assert from 'node:assert/strict';
import { BattleSimulation } from '../src/sim/simulation';
import { WORLD, getMapRegion, isDeepWater, isInRiverFord, sampleTerrainHeight } from '../src/shared/contracts';
import { LEVEL1_CAPTURE_POINTS, LEVEL1_VANGUARD_ALL_TOTAL } from '../src/shared/level1Campaign';

for (const chargeFirst of [false, true]) {
  test(`All 1000 opening infantry + 120 Liaodong cavalry cross safely on a ground charge (C ${chargeFirst ? 'before' : 'after'} move)`, () => {
    const sim = new BattleSimulation(undefined, 1, 'sarhu');
    const opening = sim.getState().soldiers.filter(s => s.faction === 'ming');
    assert.equal(opening.length, LEVEL1_VANGUARD_ALL_TOTAL);
    const positions = new Map(opening.map(s => [s.id, { x: s.x, z: s.z }]));
    const ford = LEVEL1_CAPTURE_POINTS[0];
    sim.selectAllMingSquads();
    if (chargeFirst) sim.issueCommand('CHARGE');
    sim.issueMove(ford.x, ford.z);
    if (!chargeFirst) sim.issueCommand('CHARGE');
    const cmds = sim.getState().squads.filter(s => s.isVanguardPlayer).map(s => s.command);
    if (chargeFirst) {
      // 先按 C 再指定落点：近战与轻骑进入待冲状态后随右键落地；鸟铳仍走行军。
      assert.ok(cmds.every((c) => c === 'MOVE' || c === 'CHARGE'), `unexpected commands ${cmds.join(',')}`);
    } else {
      // 五队混编（每队盾/枪冲锋、铳行军）+ 1 支直属辽东轻骑冲锋，共 16 支子队/营。
      assert.deepEqual(
        cmds,
        [...Array.from({ length: 5 }, () => ['CHARGE', 'CHARGE', 'MOVE'] as const).flat(), 'CHARGE'],
      );
    }
    for (let second = 1; second <= 120; second++) {
      for (let frame = 0; frame < 20; frame++) sim.stepOnly(.05);
      for (const s of sim.getState().soldiers) {
        const last = positions.get(s.id);
        if (!last) continue;
        const fording = isInRiverFord(s.x, s.z);
        const nearShallow =
          Math.hypot(s.x - WORLD.suziConfluenceFord.x, s.z - WORLD.suziConfluenceFord.z) <
          WORLD.suziConfluenceFord.radius + 14;
        assert.ok((!isDeepWater(s.x, s.z) || fording || nearShallow), `${s.id} deep water at ${second}s`);
        if (!s.alive) continue;
        assert.ok(Math.abs(s.y - sampleTerrainHeight(s.x, s.z)) < .03, `terrain height ${s.id}`);
        const maxStep = s.unitType === 'ming_liaodong_cavalry' ? 6.15 : 2.56;
        assert.ok(Math.hypot(s.x - last.x, s.z - last.z) <= maxStep, `position jump ${s.id}`);
        last.x = s.x;
        last.z = s.z;
      }
    }
    const end = sim.getState().soldiers.filter((s) => s.faction === 'ming');
    const alive = end.filter((s) => s.alive);
    assert.ok(alive.length >= 900, `too many losses crossing/fighting the ford garrison: ${alive.length}`);
    const arrived = alive.filter(
      (s) =>
        getMapRegion(s.x, s.z) === 'east_peninsula' &&
        Math.hypot(s.x - ford.x, s.z - ford.z) <= 72,
    );
    assert.ok(
      arrived.length >= 800,
      `too few reached the east-bank ford camp: ${arrived.length}/${alive.length}`,
    );
  });
}
