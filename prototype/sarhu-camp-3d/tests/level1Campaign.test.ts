import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DISPATCH_TIMELINE, makeHalfCrossingRescuedDispatch, OUTCOME_COPY } from '../src/shared/dispatches';
import { BattleSimulation } from '../src/sim/simulation';
import {
  LEVEL1_CAPTURE_POINTS,
  LEVEL1_CUTSCENES,
  LEVEL1_TACTICAL_MAP_URL,
  getLevel1Cutscene,
} from '../src/shared/level1Campaign';

test('only the opening narration uses the ink plate; live camera and independent map assets resolve', () => {
  const [intro, muster, retreat] = LEVEL1_CUTSCENES;
  const plate = intro.lines[0].inkPlate!;
  assert.deepEqual(LEVEL1_CUTSCENES.flatMap(act => act.lines.filter(line => line.inkPlate)), [intro.lines[0]]);
  assert.equal(intro.subtitle, '万历四十七年旧历三月初一（公历 1619 年 4 月 14 日）');
  for (const act of LEVEL1_CUTSCENES) assert.ok(act.lines[0].cameraPose);
  const publicFile = (url: string) => readFileSync(join('public', url));
  const manifest = JSON.parse(publicFile('./cutscenes/manifest.json').toString());
  assert.equal(plate.src, manifest.cutscenes[0].openingPlate);
  assert.equal(publicFile(plate.src).toString('ascii', 8, 12), 'WEBP');
  assert.equal(LEVEL1_TACTICAL_MAP_URL, manifest.tacticalMap.source);
  assert.match(publicFile(LEVEL1_TACTICAL_MAP_URL).toString(), /抢滩接应[\s\S]+后队争高地[\s\S]+远报西撤/);
  assert.match(intro.lines.at(-1)!.text, /抢滩/);
  assert.match(muster.lines.at(-1)!.text, /后队.*高地/);
  assert.match(retreat.lines.at(-1)!.text, /鸣金.*西/);
  assert.match(DISPATCH_TIMELINE[0].title, /抢滩/);
  assert.match(makeHalfCrossingRescuedDispatch(1, '后队').body, /高地/);
});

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
  const waveTotals = new Map<number, number>([[1, sim.getState().jinInitial]]);
  let beachFired = false;
  const advance = (until: () => boolean, seconds: number) => {
    for (let i = 0; i < seconds * 20 && !until(); i++) {
      for (const event of sim.stepOnly(.05)) {
        if (event.cutsceneId) scenes.push(event.cutsceneId);
        if (event.squadId === 'jin-arch-1' && event.type === 'arrow_volley' && sim['campaignAct'] === 1) beachFired = true;
      }
      if (!waveTotals.has(sim['waveIndex'])) waveTotals.set(sim['waveIndex'], sim.getState().jinInitial);
    }
    assert.ok(until(), JSON.stringify(sim.getState().objectives));
  };
  for (const [i, point] of LEVEL1_CAPTURE_POINTS.entries()) {
    assert.equal(point.fortId, '');
    sim.selectAllMingSquads();
    sim.issueMove(point.x, point.z);
    advance(() => sim['campaignAct'] === i + 2, 240);
    assert.equal(sim.getState().objectives[i].status, 'done');
    assert.equal(sim.getState().mingInitial, 800);
  }
  assert.deepEqual(scenes, ['act2_seize_pass', 'act3_jilin_beacon']);
  assert.equal(sim.getState().reports.filter(r => r.theater === 'distant-jilin').length, 1);
  sim.selectAllMingSquads();
  sim.issueCommand('WITHDRAW');
  advance(() => sim['outcome'] !== 'ONGOING', 650);
  const end = sim.getState();
  assert.equal(end.outcome, 'EVACUATED_PARTIAL');
  assert.ok(beachFired, 'the shore guard actually fired on the crossing');
  assert.deepEqual([...waveTotals.values()], [20, 524, 932, 1220]);
  assert.ok(end.campaignProgress!.returnedAfterReport >= 240);
  assert.ok(end.evacuatedSoldiers >= end.campaignProgress!.returnedAfterReport);
  assert.deepEqual(end.objectives.map(o => o.status), ['done', 'done', 'done']);
  sim.reset(.5, 'sarhu');
  assert.equal(sim.getState().mingInitial, 200);
  assert.equal(sim.getState().campaignAct, 1);
  assert.equal(sim['arrivedOnEastBank'].size, 0);
  assert.equal(sim['returnedAfterReport'], 0);
});

test('landing needs a clear shore and slope muster needs real rear ranks, without a dwell timer', () => {
  const sim = new BattleSimulation(undefined, .5, 'sarhu');
  const [ford, slope] = sim['capturePoints'];
  const place = (id: string, n: number, point = ford) => {
    sim['squadMap'].get(id)!.members.forEach((s, i) => {
      s.x = i < n ? point.x : -300;
      s.z = point.z;
    });
  };
  const tick = () => sim['updateLevel1CapturePoints'](.05);
  place('ming-shield-1', 59);
  for (let i = 0; i < 300; i++) tick();
  assert.equal(sim['campaignAct'], 1);
  assert.equal(sim['landingGuardYielding'], false);
  place('ming-shield-1', 60);
  tick();
  assert.equal(ford.contested, true);
  assert.equal(sim['landingGuardYielding'], true);
  assert.equal(sim['campaignAct'], 1, 'the guard still occupies the beach');
  place('jin-arch-1', 20, slope);
  tick();
  assert.equal(sim['campaignAct'], 2);
  place('ming-shield-1', 80, slope);
  place('ming-spear-1', 80, slope);
  place('ming-fire-1', 100, slope);
  place('ming-cav-1', 19, slope);
  for (let i = 0; i < 300; i++) tick();
  assert.equal(sim['campaignAct'], 2);
  assert.equal(sim.getState().campaignProgress!.rearOnSlope, 119);
  place('ming-shield-1', 59, slope);
  place('ming-cav-1', 20, slope);
  tick();
  assert.equal(sim['campaignAct'], 2, '259 total has insufficient strength');
  place('ming-shield-1', 60, slope);
  tick();
  assert.equal(sim['campaignAct'], 3);
  assert.equal(sim.getState().mingInitial, 800);
});

test('a routed squad remembers a selected recall and joins the road after rally', () => {
  const sim = new BattleSimulation(undefined, .5, 'sarhu');
  const squad = sim['squadMap'].get('ming-spear-1')!;
  squad.orderState = 'ROUTED';
  squad.command = 'MOVE';
  sim.selectAllMingSquads();
  sim.issueCommand('WITHDRAW');
  assert.equal(squad.command, 'MOVE');
  assert.ok(squad.resumeWithdrawAfterRally);
  squad.routedDurationSec = 10;
  squad.timeSinceDamage = 10;
  squad.morale = 70;
  sim.stepOnly(.05);
  assert.equal(squad.command, 'WITHDRAW');
  assert.equal(squad.withdrawWaypointIdx, sim['pickEntryWithdrawalWaypoint'](squad.centerX, squad.centerZ));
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
