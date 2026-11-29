import test from 'node:test';
import assert from 'node:assert/strict';
import { OUTCOME_COPY } from '../src/shared/dispatches';
import { BattleSimulation } from '../src/sim/simulation';
import {
  LEVEL1_CAPTURE_POINTS,
  LEVEL1_CUTSCENES,
  getLevel1Cutscene,
} from '../src/shared/level1Campaign';

const FORBIDDEN_1619_TERMS = [
  '红夷炮',
  '红夷大炮',
  '关宁铁骑',
  '乌真超哈',
  '三大营',
  '神机营',
  '鞑子',
  '戚家军',
  '三叠阵',
  '楔形阵',
  '孙承宗',
];

test('ADR-054: Level 1 campaign defines 3 cutscenes, 2 capture points, and obeys 1619 historical redlines', () => {
  assert.equal(LEVEL1_CUTSCENES.length, 3);
  assert.equal(LEVEL1_CAPTURE_POINTS.length, 2);
  assert.ok(getLevel1Cutscene('intro_crossing'));
  assert.ok(getLevel1Cutscene('act2_seize_pass'));
  assert.ok(getLevel1Cutscene('act3_jilin_beacon'));

  const allText = LEVEL1_CUTSCENES.flatMap((c) => [
    c.title,
    c.subtitle,
    c.historicalTag,
    ...c.lines.flatMap((l) => [l.speaker, l.roleTitle, l.historicalTag, l.text]),
  ]).join('\n');

  for (const term of FORBIDDEN_1619_TERMS) {
    assert.equal(
      allText.includes(term),
      false,
      `Level 1 campaign text must not contain forbidden 1619 term: ${term}`,
    );
  }
});

test('ADR-054: Level 1 capture points initialize cleanly in sarhu and stay isolated from training', () => {
  const sarhuSim = new BattleSimulation(undefined, 0.5, 'sarhu');
  const s0 = sarhuSim.getState();
  assert.equal(s0.campaignAct, 1);
  assert.equal(s0.capturePoints?.length, 2);
  assert.equal(s0.capturePoints?.[0].id, 'cp_suzi_ford');
  assert.equal(s0.capturePoints?.[1].id, 'cp_east_pass');
  assert.equal(s0.capturePoints?.[0].owner, 'neutral');

  const trainSim = new BattleSimulation(undefined, 0.5, 'training');
  const t0 = trainSim.getState();
  assert.equal(t0.capturePoints?.length ?? 0, 0);
});

test('three field orders finish by actual movement, rear echelon assembly and a westward withdrawal', () => {
  const sim = new BattleSimulation(undefined, .5, 'sarhu');
  const scenes: string[] = [];
  const advance = (until: () => boolean, seconds: number) => {
    for (let i = 0; i < seconds * 20 && !until(); i++) {
      for (const event of sim.stepOnly(.05)) if (event.cutsceneId) scenes.push(event.cutsceneId);
    }
    assert.ok(until(), JSON.stringify(sim.getState().objectives));
  };
  for (const [i, point] of LEVEL1_CAPTURE_POINTS.entries()) {
    assert.equal(point.fortId, '');
    sim.selectAllMingSquads();
    sim.issueMove(point.x, point.z);
    advance(() => sim['campaignAct'] === i + 2, 240);
    assert.equal(sim.getState().objectives[i].status, 'done');
    assert.equal(sim.getState().mingInitial, 320);
  }
  assert.deepEqual(scenes, ['act2_seize_pass', 'act3_jilin_beacon']);
  assert.equal(sim.getState().reports.filter(r => r.theater === 'distant-jilin').length, 1);
  sim.selectAllMingSquads();
  sim.issueCommand('WITHDRAW');
  advance(() => sim['outcome'] !== 'ONGOING', 650);
  const end = sim.getState();
  assert.equal(end.outcome, 'EVACUATED_PARTIAL');
  assert.ok(end.evacuatedSoldiers >= 96);
  assert.deepEqual(end.objectives.map(o => o.status), ['done', 'done', 'done']);
  sim.reset(.5, 'sarhu');
  assert.equal(sim.getState().mingInitial, 200);
  assert.equal(sim.getState().campaignAct, 1);
  assert.equal(sim['arrivedOnEastBank'].size, 0);
  assert.equal(sim['returnedAfterReport'], 0);
});

test('field orders require sustained strength and rear arrivals under local enemy pressure', () => {
  const sim = new BattleSimulation(undefined, .5, 'sarhu');
  const [ford, rally] = sim['capturePoints'];
  const place = (id: string, n: number, point = ford) => {
    sim['squadMap'].get(id)!.members.forEach((s, i) => {
      s.x = i < n ? point.x : -300;
      s.z = point.z;
    });
  };
  const tick = (seconds: number) => {
    for (let i = 0; i < seconds * 20; i++) sim['updateLevel1CapturePoints'](.05);
  };
  place('ming-shield-1', 8);
  tick(25);
  assert.equal(ford.progress, 0);
  place('ming-shield-1', 60);
  tick(5);
  assert.ok(ford.progress > .5);
  place('ming-shield-1', 59);
  tick(1);
  assert.equal(ford.progress, 0);
  place('ming-shield-1', 60);
  tick(8.1);
  assert.equal(sim['campaignAct'], 2);
  place('ming-shield-1', 80, rally);
  place('ming-spear-1', 30, rally);
  place('ming-fire-1', 23, rally);
  tick(15);
  assert.equal(rally.progress, 0);
  place('ming-spear-1', 0, rally);
  place('ming-shield-1', 72, rally);
  place('ming-fire-1', 24, rally);
  const lookout = sim['squads'].find(s => s.faction === 'laterjin')!;
  place(lookout.id, 20, rally);
  // Simulate enemy reinforcements without starting the field/navigation loop.
  sim['jilinReinforcementTriggered'] = true;
  sim['updateAI'](.05);
  place('jin-heavy-3', 29, rally);
  tick(13);
  assert.equal(rally.contested, true);
  assert.equal(rally.progress, 0, '96:49 is insufficient');
  place('jin-heavy-3', 28, rally);
  tick(12.1);
  assert.equal(sim['campaignAct'], 3, '96:48 is sufficient');
  assert.equal(sim.getState().mingInitial, 320);
});

test('early R physically saves troops but cannot complete the three-act orders', () => {
  const sim = new BattleSimulation(undefined, .5, 'sarhu');
  sim.selectAllMingSquads();
  sim.issueCommand('WITHDRAW');
  for (let i = 0; i < 6000 && sim['outcome'] === 'ONGOING'; i++) sim.stepOnly(.05);
  const end = sim.getState();
  assert.equal(end.outcome, 'EVACUATED_PARTIAL');
  assert.equal(end.campaignAct, 1);
  assert.ok(end.evacuatedSoldiers >= 60);
  assert.ok(end.objectives.every(o => o.status === 'failed'));
});

test('wiping out the last enemy wave or evacuating soldiers who never crossed cannot satisfy the westward order', () => {
  const sim = new BattleSimulation(undefined, .5, 'sarhu');
  sim['campaignAct'] = 3;
  sim['waveIndex'] = 4;
  for (const sq of sim['squads']) if (sq.faction === 'laterjin') sq.aliveCount = 0;
  sim['evaluateOutcome']();
  assert.equal(sim['outcome'], 'ONGOING');
  sim.selectAllMingSquads();
  sim.issueCommand('WITHDRAW');
  for (let i = 0; i < 6000 && sim['outcome'] === 'ONGOING'; i++) sim.stepOnly(.05);
  assert.equal(sim['outcome'], 'EVACUATED_PARTIAL');
  assert.equal(sim['returnedAfterReport'], 0);
  assert.equal(sim.getState().objectives[2].status, 'failed');

  sim.reset(.5, 'sarhu');
  for (const sq of sim['squads']) if (sq.isVanguardPlayer) sq.aliveCount = 0;
  sim['evaluateOutcome']();
  assert.equal(sim['outcome'], 'OVERRUN');
});

test('All campaign endings retain the historical outcome, including a local breakthrough or withdrawal', () => {
  for (const outcome of ['TACTICAL_BREAKTHROUGH', 'EVACUATED_PARTIAL', 'OVERRUN'] as const) {
    assert.ok(OUTCOME_COPY[outcome].historicalNote.includes('1619 年西路军历史总败局不变'), outcome);
  }
});

test('All campaign tiers wait on the west bank until orders arrive, regardless of the battle clock', () => {
  for (const scale of [.25, .5, 1, 3]) {
    const sim = new BattleSimulation(undefined, scale, 'sarhu');
    sim['timeSec'] = 1500;
    const before = sim.getState();
    for (let i = 0; i < 100; i++) sim.stepOnly(.05);
    const state = sim.getState();
    assert.equal(state.soldiers.length, 220);
    assert.equal(state.campaignAct, 1);
    assert.equal(state.waveIndex, 1);
    assert.deepEqual(state.capturePoints, before.capturePoints);
    assert.ok(state.squads.every(s => s.command === 'HOLD_FORMATION'));
    assert.ok(state.squads.filter(s => s.isVanguardPlayer).every(s => s.centerX < -198));
    assert.equal(state.jinKills, 0);
    assert.equal(state.reports.length, 1);
  }
});
