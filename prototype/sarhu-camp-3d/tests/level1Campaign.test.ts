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

test('ADR-054: Moving Ming vanguard into Suzi Ford Redoubt captures cp_suzi_ford and triggers act2_seize_pass cutscene', () => {
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.setPaused(false);

  const ford = LEVEL1_CAPTURE_POINTS[0];
  sim.selectSquads(['ming-cav-1', 'ming-cav-2', 'ming-arch-1'], false);
  sim.issueMove(ford.x, ford.z);

  let sawAct2Event = false;
  let captured = false;

  for (let i = 0; i < 1000; i++) {
    const state = sim.step(0.05);
    if (state.events.some((e) => e.type === 'story_cutscene' && e.cutsceneId === 'act2_seize_pass')) {
      sawAct2Event = true;
    }
    const cp = state.capturePoints?.find((c) => c.id === 'cp_suzi_ford');
    if (cp && cp.owner === 'ming' && cp.progress >= 1) {
      captured = true;
      break;
    }
  }

  assert.equal(captured, true, 'Ming vanguard should capture cp_suzi_ford within 50s');
  assert.equal(sawAct2Event, true, 'Capturing cp_suzi_ford should emit act2_seize_pass story_cutscene event');
  assert.ok((sim.getState().campaignAct ?? 1) >= 2);
});

test('All campaign endings retain the historical outcome, including a local breakthrough or withdrawal', () => {
  for (const outcome of ['TACTICAL_BREAKTHROUGH', 'EVACUATED_PARTIAL', 'OVERRUN'] as const) {
    assert.ok(OUTCOME_COPY[outcome].historicalNote.includes('1619 年西路军历史总败局不变'), outcome);
  }
});
