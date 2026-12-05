import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVEL1_HOLD_PASS_ORDER, VOICE_SCRIPT_CATALOG, VoiceDirector, clipKeyForCommand, isLevel1HoldPassContext } from '../src/audio/voiceDirector';
import {
  DISPATCH_TIMELINE,
  LEVEL1_BREAKOUT_ENDING_LINES,
  LEVEL1_HOLD_ENDING_LINES,
  LEVEL1_OUTCOME_LINE_TAGS,
  OUTCOME_COPY,
  makeVanguardAmbushDispatch,
} from '../src/shared/dispatches';
import { setActiveScenario, WORLD } from '../src/shared/contracts';
import { CAMPAIGN_CAMP_DRESSING } from '../src/shared/campaignCampDressing';
import { resolveWallCollision } from '../src/shared/fortifications';
import { MAX_INFANTRY_SLOPE, sarhuIsDeepWater } from '../src/shared/sarhuTerrain';
import { fastSampleSlope } from '../src/sim/formations';
import { BattleSimulation } from '../src/sim/simulation';
import {
  LEVEL1_ACT2_ROUTES,
  LEVEL1_CAPTURE_POINTS,
  LEVEL1_CUTSCENES,
  LEVEL1_FORD_REQUIRED,
  LEVEL1_GARRISON_FORD,
  LEVEL1_GARRISON_HOLD_FORD,
  LEVEL1_GARRISON_HOLD_PASS,
  LEVEL1_GARRISON_PASS,
  LEVEL1_GARRISON_PATROL,
  LEVEL1_FORT_EAST_PASS,
  LEVEL1_FORT_SUZI_CAMP,
  LEVEL1_OPENING_JIN_TOTAL,
  LEVEL1_PASS_REQUIRED,
  LEVEL1_SKIRMISHER_FORD,
  LEVEL1_SKIRMISHER_PASS,
  LEVEL1_TACTICAL_MAP_URL,
  LEVEL1_VANGUARD_ALL_TOTAL,
  LEVEL1_VANGUARD_CAVALRY_COUNT,
  LEVEL1_VANGUARD_CAVALRY_ID,
  LEVEL1_VANGUARD_COUNTS,
  LEVEL1_VANGUARD_PLAYABLE_IDS,
  LEVEL1_VANGUARD_TOTAL,
  LEVEL1_VANGUARD_SUBUNIT_IDS,
  LEVEL1_VANGUARD_COMPANY_COUNT,
  getLevel1Cutscene,
  level1VanguardSubunitId,
} from '../src/shared/level1Campaign';
import {
  AFTERNOON_SAND_LINE,
  SOUTH_SHORE_DUST_LINE,
  SOUTH_SHORE_OMEN_ORIGIN,
  resolveCampaignStoryOmens,
} from '../src/shared/campaignStoryOmens';

const FORBIDDEN_1619_TERMS = [
  '红夷炮',
  '红夷大炮',
  '关宁铁骑',
  '乌真超哈',
  '三大营',
  '神机营',
  '鞑子',
  '龙旗',
  '戏曲武将',
  '戚家军',
  '三叠阵',
  '楔形阵',
  '孙承宗',
];

test('2026-12-01 Official 3-act structure: 3 cutscenes, 2 open-camp points, dual Act 2 routes, and 1619 compliance', () => {
  assert.equal(LEVEL1_CUTSCENES.length, 3);
  assert.equal(LEVEL1_CAPTURE_POINTS.length, 2);
  assert.equal(LEVEL1_ACT2_ROUTES.length, 2);

  const act1 = getLevel1Cutscene('intro_crossing');
  const act2 = getLevel1Cutscene('act2_seize_pass');
  const act3 = getLevel1Cutscene('act3_jilin_beacon');
  assert.ok(act1 && act2 && act3);
  assert.match(act1.title, /木栅渡口营/);
  assert.match(act2.title, /东坡土垒要隘/);
  assert.match(act3.title, /萨尔浒大营告急.*吉林崖烽火/);

  const [ford, eastPass] = LEVEL1_CAPTURE_POINTS;
  assert.equal(ford.id, 'cp_suzi_ford');
  assert.equal(ford.name, '木栅渡口营');
  assert.equal(ford.fortId, LEVEL1_FORT_SUZI_CAMP);
  assert.equal(eastPass.id, 'cp_east_pass');
  assert.equal(eastPass.name, '东坡土垒要隘');
  assert.equal(eastPass.fortId, LEVEL1_FORT_EAST_PASS);
  assert.deepEqual({ x: eastPass.x, z: eastPass.z }, { x: 36, z: 56 });

  const frontal = LEVEL1_ACT2_ROUTES.find((r) => r.id === 'frontal_assault');
  const south = LEVEL1_ACT2_ROUTES.find((r) => r.id === 'south_flank');
  assert.ok(frontal && south);
  assert.equal(frontal.targetPointId, 'cp_east_pass');
  assert.equal(south.targetPointId, 'cp_east_pass');
  assert.deepEqual(frontal.waypoints.at(-1), { x: eastPass.x, z: eastPass.z });
  assert.deepEqual(south.waypoints.at(-1), { x: eastPass.x, z: eastPass.z });
  assert.ok(south.waypoints.some((wp) => wp.z >= 100), 'Southern flanking route must swing south');

  for (const cs of LEVEL1_CUTSCENES) {
    assert.equal(
      cs.lines.some((l) => l.historicalTag.includes('占位') || l.historicalTag.includes('待开发者确认')),
      false,
      `${cs.id} must no longer carry placeholder tags`,
    );
  }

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

const PUNCT_RE = /[「」『』《》【】（）()，。、；：！？,.!?;:\-—…·\s]/g;
const CANONICAL_HUN_WEST = '浑河西岸';
const CANONICAL_SUZI_WEST = '苏子河西岸';

function spokenLength(text: string): number {
  return text.replace(PUNCT_RE, '').length;
}

function playerFacingWithoutCanonicalBanks(text: string): string {
  return text.replaceAll(CANONICAL_HUN_WEST, 'HUN_WEST').replaceAll(CANONICAL_SUZI_WEST, 'SUZI_WEST');
}

const FINAL_INTRO = [
  '二月二十九日，杜军出抚顺关。',
  '三月初一，兵临浑河渡口。',
  '各路尚未会师，西路已经先到。',
  '浑河水急，且无桥梁。',
  '岸上残雪湿泥，河面尽是融冰。',
  '车营火器，滞留浑河西岸。',
  '一部留守南岸萨尔浒山。',
  '精锐再渡苏子河。',
  '先锋前出东岸，要夺木栅渡口营。',
  '河里尽是融冰浊流。',
  '冰面踩不得。',
  '车营过不去，还在浑河西岸。',
  '我们是先遣，主力不在渡口。',
  '千总，东岸有座木栅渡口营。',
  '我们怎么打？',
  '友军未至，不宜弃车强渡。',
  '今日正建功之时，岂可畏水误功！',
  '轻兵涉渡，重车不动。',
  '先遣各营，踩实浅滩涉渡。',
  '先把东岸木栅渡口营夺下来！',
] as const;

const FINAL_ACT2 = [
  '渡口营已经立住脚。',
  '后队火器仍滞浑河西岸，过不来。',
  '寨里守兵不多，精锐不在这。',
  '尘头在南岸，不像只守这寨。',
  '后金是把精锐先压西路。',
  '南岸大营还在，吉林崖尚未见烽火。',
  '前方东坡有一座土垒要隘。',
  '可从正道直攻，也可南侧迂回。',
  '不必干等后队齐聚！',
  '没有车营掩护，只有轻兵。',
  '前锋即可分进或合击。',
  '无论正面还是南侧迂回，',
  '务必一鼓拿下东坡要隘！',
] as const;

const FINAL_ACT3 = [
  '千总，吉林崖方向烽火已起！',
  '南岸萨尔浒大营告急。',
  '午后风沙大起。',
  '两处军情几乎同时到。',
  '八旗大军压上。',
  '一部去援吉林崖，大部压大营。',
  '杜总兵主力，消息断绝！',
  '四面合围将成。',
  '或死守东坡，迟滞敌锋；',
  '或按 R，沿西南撤离路线突围。',
  '西路大局已经难回。',
  '尽力多带弟兄，活着出去。',
] as const;

test('Finalized Level 1 cutscene, gong orders, and ending subtitles match the approved copy', () => {
  const intro = getLevel1Cutscene('intro_crossing')!;
  const act2 = getLevel1Cutscene('act2_seize_pass')!;
  const act3 = getLevel1Cutscene('act3_jilin_beacon')!;
  assert.deepEqual(intro.lines.map((l) => l.text), [...FINAL_INTRO]);
  assert.deepEqual(act2.lines.map((l) => l.text), [...FINAL_ACT2]);
  assert.deepEqual(act3.lines.map((l) => l.text), [...FINAL_ACT3]);

  const hun = intro.lines.filter((l) => l.segment === 'hun_river_establishing');
  const suzi = intro.lines.filter((l) => l.segment === 'suzi_realtime');
  assert.deepEqual(hun.map((l) => l.text), [...FINAL_INTRO.slice(0, 8)]);
  assert.deepEqual(suzi.map((l) => l.text), [...FINAL_INTRO.slice(8)]);
  assert.ok(suzi[0].text === '先锋前出东岸，要夺木栅渡口营。');
  const offscreen = intro.lines.filter((l) => l.offscreenDispatch);
  assert.deepEqual(offscreen.map((l) => l.text), [
    '友军未至，不宜弃车强渡。',
    '今日正建功之时，岂可畏水误功！',
  ]);
  assert.equal(offscreen[0]?.speaker, '远处劝阻');
  assert.equal(offscreen[0]?.roleTitle, '浑河西岸后队');
  assert.equal(offscreen[1]?.speaker, '远处传令');
  const questionIdx = intro.lines.findIndex((l) => l.text === '我们怎么打？');
  assert.equal(intro.lines[questionIdx + 1]?.text, '友军未至，不宜弃车强渡。');
  assert.equal(intro.lines[questionIdx + 2]?.text, '今日正建功之时，岂可畏水误功！');
  assert.equal(intro.lines[questionIdx + 3]?.text, '轻兵涉渡，重车不动。');

  const expectedTags: Record<string, string> = {
    '二月二十九日，杜军出抚顺关。': '【史实】',
    '三月初一，兵临浑河渡口。': '【史实】',
    '各路尚未会师，西路已经先到。': '【史实】',
    '浑河水急，且无桥梁。': '【史实】',
    '岸上残雪湿泥，河面尽是融冰。': '【审美复原变体 · 玩法改编】',
    '车营火器，滞留浑河西岸。': '【史实】',
    '一部留守南岸萨尔浒山。': '【史实】',
    '精锐再渡苏子河。': '【史实】',
    '先锋前出东岸，要夺木栅渡口营。': '【玩法改编】',
    '河里尽是融冰浊流。': '【审美复原变体 · 玩法改编】',
    '冰面踩不得。': '【审美复原变体 · 玩法改编】',
    '车营过不去，还在浑河西岸。': '【史实】',
    '我们是先遣，主力不在渡口。': '【玩法改编】',
    '千总，东岸有座木栅渡口营。': '【玩法改编】',
    '我们怎么打？': '【玩法改编】',
    '友军未至，不宜弃车强渡。': '【合理复原】',
    '今日正建功之时，岂可畏水误功！': '【合理复原】',
    '轻兵涉渡，重车不动。': '【玩法改编】',
    '先遣各营，踩实浅滩涉渡。': '【玩法改编】',
    '先把东岸木栅渡口营夺下来！': '【玩法改编】',
    '渡口营已经立住脚。': '【玩法改编】',
    '后队火器仍滞浑河西岸，过不来。': '【史实】',
    '寨里守兵不多，精锐不在这。': '【玩法改编】',
    '尘头在南岸，不像只守这寨。': '【玩法改编】',
    '后金是把精锐先压西路。': '【史实】',
    '南岸大营还在，吉林崖尚未见烽火。': '【玩法改编】',
    '前方东坡有一座土垒要隘。': '【玩法改编】',
    '可从正道直攻，也可南侧迂回。': '【玩法改编】',
    '不必干等后队齐聚！': '【玩法改编】',
    '没有车营掩护，只有轻兵。': '【合理复原】',
    '前锋即可分进或合击。': '【玩法改编】',
    '无论正面还是南侧迂回，': '【玩法改编】',
    '务必一鼓拿下东坡要隘！': '【玩法改编】',
    '千总，吉林崖方向烽火已起！': '【合理复原】',
    '南岸萨尔浒大营告急。': '【史实】',
    '午后风沙大起。': '【史实】',
    '两处军情几乎同时到。': '【玩法改编】',
    '八旗大军压上。': '【史实】',
    '一部去援吉林崖，大部压大营。': '【合理复原】',
    '杜总兵主力，消息断绝！': '【玩法改编】',
    '四面合围将成。': '【推论】',
    '或死守东坡，迟滞敌锋；': '【玩法改编】',
    '或按 R，沿西南撤离路线突围。': '【玩法改编】',
    '西路大局已经难回。': '【推论】',
    '尽力多带弟兄，活着出去。': '【玩法改编】',
  };
  for (const line of [...intro.lines, ...act2.lines, ...act3.lines]) {
    assert.equal(line.historicalTag, expectedTags[line.text], line.text);
    assert.ok(spokenLength(line.text) <= 22, `${line.text} exceeds 22 spoken characters`);
  }

  const screenText = LEVEL1_CUTSCENES.flatMap((c) => [
    c.title,
    c.subtitle,
    ...c.lines.flatMap((l) => [l.speaker, l.roleTitle, l.text]),
  ]).join('\n');
  assert.equal(screenText.includes('【'), false, 'player-facing cutscene fields must not carry annotation brackets');
  assert.equal(screenText.includes('去校场'), false);

  const playerCopy = playerFacingWithoutCanonicalBanks(screenText);
  for (const term of ['对岸', '河西', '大炮', '先遣三队', '李守良', '鞑子', '覆没', '两旗', '六旗', '向渡口突围', '经浅滩向西撤']) {
    assert.equal(playerCopy.includes(term), false, `player-facing cutscene copy still has ${term}`);
  }

  const withdraw = VOICE_SCRIPT_CATALOG.ming.disengage!;
  assert.deepEqual(withdraw.lines, [
    '鸣金收队！掩护残部突围！',
    '护住残部，沿西南撤离路线突围！',
    '浅滩湿滑，别走冰面！',
  ]);
  assert.equal(withdraw.lines.includes('护住残部，向渡口突围！'), false);
  assert.equal(LEVEL1_HOLD_PASS_ORDER.line, '死守要隘！迟滞敌锋！');
  assert.equal(VOICE_SCRIPT_CATALOG.ming.order_brace!.lines.includes(LEVEL1_HOLD_PASS_ORDER.line), false);

  const holdNote = OUTCOME_COPY.TACTICAL_BREAKTHROUGH.historicalNote;
  const breakNote = OUTCOME_COPY.EVACUATED_PARTIAL.historicalNote;
  for (const line of LEVEL1_HOLD_ENDING_LINES) {
    assert.ok(holdNote.includes(line), line);
    assert.equal(LEVEL1_OUTCOME_LINE_TAGS[line] === undefined, false, line);
  }
  for (const line of LEVEL1_BREAKOUT_ENDING_LINES) {
    assert.ok(breakNote.includes(line), line);
    assert.equal(LEVEL1_OUTCOME_LINE_TAGS[line] === undefined, false, line);
  }
  assert.equal(OUTCOME_COPY.TACTICAL_BREAKTHROUGH.body, '');
  assert.equal(OUTCOME_COPY.EVACUATED_PARTIAL.body, '');
  assert.equal(holdNote.includes('【'), false);
  assert.equal(breakNote.includes('【'), false);
  assert.equal(holdNote.includes('覆没'), false);
  assert.equal(breakNote.includes('覆没'), false);
  assert.equal(OUTCOME_COPY.OVERRUN.badge.includes('覆没'), false);
  assert.ok(OUTCOME_COPY.OVERRUN.historicalNote.includes('西路军主力覆灭'));
  assert.ok(OUTCOME_COPY.OVERRUN.historicalNote.includes('总败局不变'));

  assert.equal(isLevel1HoldPassContext('sarhu', 3), true);
  assert.equal(isLevel1HoldPassContext('sarhu', 1), false);
  assert.equal(isLevel1HoldPassContext('sarhu', 2), false);
  assert.equal(isLevel1HoldPassContext('training', 3), false);
  assert.equal(clipKeyForCommand('HOLD_FORMATION', 'sarhu', 3), 'order_hold_pass');
  assert.equal(clipKeyForCommand('HOLD_FORMATION', 'sarhu', 1), 'order_brace');
  assert.equal(clipKeyForCommand('HOLD_FORMATION', 'sarhu', 2), 'order_brace');
  assert.equal(clipKeyForCommand('HOLD_FORMATION', 'training', 3), 'order_brace');
  assert.equal(clipKeyForCommand('WITHDRAW', 'sarhu', 3), 'disengage');
  assert.deepEqual(VOICE_SCRIPT_CATALOG.ming.order_hold_pass!.lines, [LEVEL1_HOLD_PASS_ORDER.line]);

  const issued = { type: 'command_issued' as const, command: 'HOLD_FORMATION' as const, x: 0, y: 0, z: 0, squadId: 'ming-vanguard-1-shield' };
  const emitted: { clipKey: string }[] = [];
  const director = new VoiceDirector((req) => emitted.push(req), () => 0.31);
  director.setCampaignContext('sarhu', 3);
  director.handleEvents([issued], 0, 0, 1000);
  assert.equal(emitted[0]?.clipKey, 'order_hold_pass');
  director.reset();
  emitted.length = 0;
  director.setCampaignContext('training', 3);
  director.handleEvents([issued], 0, 0, 1000);
  assert.equal(emitted[0]?.clipKey, 'order_brace');
  director.reset();
  emitted.length = 0;
  director.setCampaignContext('sarhu', 2);
  director.handleEvents([issued], 0, 0, 1000);
  assert.equal(emitted[0]?.clipKey, 'order_brace');

  assert.deepEqual([...LEVEL1_HOLD_ENDING_LINES], [
    '东坡要隘再守得住，',
    '南岸萨尔浒大营仍告失陷。',
    '大营举火，反被暗处所射。',
    '吉林崖下，杜军亦遭合围。',
    '万历四十七年三月初一，',
    '杜松、王宣、赵梦麟皆死。',
    '西路军主力覆灭于此。',
  ]);
  assert.deepEqual([...LEVEL1_BREAKOUT_ENDING_LINES], [
    '残部沿西南撤离路线突围。',
    '浑河春寒，溺死者众。',
    '杜松、王宣、赵梦麟皆死。',
    '西路军主力仍告覆灭。',
    '此一退，不改当日总败局。',
  ]);
  assert.ok(LEVEL1_HOLD_ENDING_LINES.includes('杜松、王宣、赵梦麟皆死。'));
  assert.ok(LEVEL1_BREAKOUT_ENDING_LINES.includes('杜松、王宣、赵梦麟皆死。'));
  assert.ok(LEVEL1_HOLD_ENDING_LINES.some((l) => l.includes('西路军主力覆灭')));
  assert.ok(LEVEL1_BREAKOUT_ENDING_LINES.some((l) => l.includes('西路军主力') && l.includes('覆灭')));

  assert.equal(OUTCOME_COPY.TACTICAL_BREAKTHROUGH.title, '死守断后结算');
  assert.equal(OUTCOME_COPY.EVACUATED_PARTIAL.title, '残部突围结算');
  assert.equal(OUTCOME_COPY.OVERRUN.title, '先锋失散结算');
});

test('Player-facing campaign copy no longer uses retired wording', () => {
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  const state = sim.getState();
  const openingReport = state.reports.map((r) => `${r.title}\n${r.body}`).join('\n');
  const mapSvg = decodeURIComponent(LEVEL1_TACTICAL_MAP_URL.replace('data:image/svg+xml;charset=utf-8,', ''));
  const dispatchCopy = [
    ...DISPATCH_TIMELINE.flatMap((d) => [d.title, d.body]),
    makeVanguardAmbushDispatch(0).title,
    state.objectiveText,
    openingReport,
    mapSvg,
  ].join('\n');
  const screened = playerFacingWithoutCanonicalBanks(dispatchCopy);
  for (const term of ['对岸', '河西', '先遣三队', '向渡口突围', '经浅滩突围', '经浅滩向西撤', '覆没', '两旗', '六旗', '后队已抵河西待命', '候令', '再抵', '将在浑河西岸候令', '后队鸟铳与游骑将']) {
    assert.equal(screened.includes(term), false, `retired wording still present: ${term}`);
  }
  assert.ok(state.objectiveText.includes('先遣各营'));
  assert.ok(state.objectiveText.includes('浑河西岸'));
  assert.ok(state.reports[0]?.body.includes('后队火器仍滞浑河西岸，过不来'));
  assert.ok(DISPATCH_TIMELINE[0].body.includes('车营火器滞留浑河西岸，过不来'));
  assert.equal(state.reports[0]?.title.includes('【'), false);
  assert.equal(mapSvg.includes('【玩法改编】'), false);
  assert.equal(mapSvg.includes('浑河西岸待渡'), true);
});

test('Level 1 opening removes ming_archer from playable campaign while preserving 1000 vanguard counts and training isolation', () => {
  const sarhuSim = new BattleSimulation(undefined, 0.5, 'sarhu');
  const s0 = sarhuSim.getState();
  assert.equal(s0.campaignAct, 1);
  assert.equal(s0.mingInitial, LEVEL1_VANGUARD_ALL_TOTAL);
  assert.equal(s0.capturePoints?.length, 2);
  assert.equal(s0.capturePoints?.[0].id, 'cp_suzi_ford');
  assert.equal(s0.capturePoints?.[1].id, 'cp_east_pass');
  assert.equal(s0.capturePoints?.[0].owner, 'neutral');
  const playableMing = s0.squads.filter((sq) => sq.faction === 'ming' && sq.isVanguardPlayer);
  assert.equal(playableMing.length, LEVEL1_VANGUARD_COMPANY_COUNT * 3 + 1);
  assert.ok(playableMing.every((sq) => sq.unitType !== 'ming_archer'), 'Campaign vanguard must not spawn ming_archer');
  assert.ok(playableMing.every((sq) => sq.unitType !== 'ming_wagon_artillery'), 'Campaign must not grant wagon artillery');
  const infantryPlayable = playableMing.filter((sq) => sq.unitType !== 'ming_liaodong_cavalry');
  assert.ok(infantryPlayable.every((sq) => Boolean(sq.companyId)), 'Campaign vanguard infantry subunits must bind to mixed companies');
  const liaodongCav = playableMing.find((sq) => sq.id === LEVEL1_VANGUARD_CAVALRY_ID)!;
  assert.ok(liaodongCav && liaodongCav.unitType === 'ming_liaodong_cavalry' && !liaodongCav.companyId);
  const byType: Record<string, number> = {};
  for (const sq of playableMing) byType[sq.unitType] = (byType[sq.unitType] ?? 0) + sq.aliveCount;
  assert.deepEqual(byType, {
    ming_shield_guard: LEVEL1_VANGUARD_COUNTS.shield,
    ming_spearman: LEVEL1_VANGUARD_COUNTS.spear,
    ming_matchlock: LEVEL1_VANGUARD_COUNTS.matchlock,
    ming_liaodong_cavalry: LEVEL1_VANGUARD_CAVALRY_COUNT,
  });

  const trainSim = new BattleSimulation(undefined, 0.5, 'training');
  const t0 = trainSim.getState();
  assert.equal(t0.capturePoints?.length ?? 0, 0);
  assert.ok(t0.squads.some((sq) => sq.id === 'train-arch' && sq.unitType === 'ming_archer'));
});

test('Act 2 frontal assault completes the east pass without waiting for rear echelon', () => {
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  const scenes: string[] = [];
  const advance = (until: () => boolean, seconds: number) => {
    for (let i = 0; i < seconds * 20 && !until(); i++) {
      for (const event of sim.stepOnly(0.05)) if (event.cutsceneId) scenes.push(event.cutsceneId);
    }
    assert.ok(until(), JSON.stringify(sim.getState().objectives));
  };

  const [ford, eastPass] = LEVEL1_CAPTURE_POINTS;
  sim.selectAllMingSquads();
  sim.issueMove(ford.x, ford.z);
  advance(() => sim['campaignAct'] === 2, 240);
  assert.equal(sim.getState().mingInitial, LEVEL1_VANGUARD_ALL_TOTAL);
  assert.equal(
    sim.getState().squads.filter((s) => s.faction === 'ming' && s.isVanguardPlayer).length,
    LEVEL1_VANGUARD_COMPANY_COUNT * 3 + 1,
  );
  assert.equal(sim.getState().squads.some((s) => s.id === 'ming-fire-1' || s.id === 'ming-cav-1'), false);

  // Command the opening mixed companies + Liaodong cavalry via the frontal route. No rear echelon is added after the ford.
  sim.selectSquads(LEVEL1_VANGUARD_PLAYABLE_IDS);
  sim.issueMove(eastPass.x, eastPass.z);
  advance(() => sim['campaignAct'] === 3, 240);

  const state = sim.getState();
  assert.deepEqual(scenes, ['act2_seize_pass', 'act3_jilin_beacon']);
  assert.equal(state.objectives[0].status, 'done');
  assert.equal(state.objectives[1].status, 'done');
  assert.equal(state.reports.filter((r) => r.theater === 'distant-jilin').length, 1);
  assert.equal(state.mingInitial, LEVEL1_VANGUARD_ALL_TOTAL);
  assert.equal(state.squads.some((s) => s.id === 'ming-fire-1' || s.id === 'ming-cav-1'), false);
});

test('Act 2 southern flank route completes the same east pass and Act 3 supports remnant breakout', () => {
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  const scenes: string[] = [];
  const advance = (until: () => boolean, seconds: number) => {
    for (let i = 0; i < seconds * 20 && !until(); i++) {
      for (const event of sim.stepOnly(0.05)) if (event.cutsceneId) scenes.push(event.cutsceneId);
    }
    assert.ok(until(), JSON.stringify(sim.getState().objectives));
  };

  const [ford] = LEVEL1_CAPTURE_POINTS;
  sim.selectAllMingSquads();
  sim.issueMove(ford.x, ford.z);
  advance(() => sim['campaignAct'] === 2, 240);
  assert.equal(sim.getState().objectives[0].status, 'done');
  assert.equal(sim.getState().mingInitial, LEVEL1_VANGUARD_ALL_TOTAL);
  assert.equal(sim.getState().squads.some((s) => s.id === 'ming-fire-1' || s.id === 'ming-cav-1'), false);

  // Vanguard marches along the southern flanking waypoints to the SAME cp_east_pass.
  const southRoute = LEVEL1_ACT2_ROUTES.find((r) => r.id === 'south_flank')!;
  const legWaypoints = southRoute.waypoints.slice(1);
  sim.selectSquads(LEVEL1_VANGUARD_PLAYABLE_IDS);
  for (const [idx, wp] of legWaypoints.entries()) {
    sim.issueMove(wp.x, wp.z, undefined, { appendWaypoint: idx > 0 });
  }
  advance(() => sim['campaignAct'] === 3, 420);
  assert.equal(sim.getState().objectives[1].status, 'done');
  assert.deepEqual(scenes, ['act2_seize_pass', 'act3_jilin_beacon']);

  // 夺渡后不再刷可指挥后队挡在渡口，从东坡全程撤回会被后续后金切断。
  // 把仍存活的先遣放到既有西南撤离路线上，验证第三幕残部突围结算仍成立。
  const evac = WORLD.evacZone;
  for (const id of LEVEL1_VANGUARD_PLAYABLE_IDS) {
    const squad = sim['squadMap'].get(id)!;
    for (const soldier of squad.members) {
      if (!soldier.alive) continue;
      soldier.x = evac.x;
      soldier.z = evac.z;
    }
    squad.centerX = evac.x;
    squad.centerZ = evac.z;
    squad.targetX = evac.x;
    squad.targetZ = evac.z;
  }
  sim.selectAllMingSquads();
  sim.issueCommand('WITHDRAW');
  advance(() => sim['outcome'] !== 'ONGOING', 60);
  const end = sim.getState();
  assert.equal(end.outcome, 'EVACUATED_PARTIAL');
  assert.ok(end.evacuatedSoldiers >= Math.ceil(LEVEL1_VANGUARD_ALL_TOTAL * 0.3));
  assert.deepEqual(end.objectives.map((o) => o.status), ['done', 'done', 'done']);

  sim.reset(0.5, 'sarhu');
  assert.equal(sim.getState().mingInitial, LEVEL1_VANGUARD_ALL_TOTAL);
  assert.equal(sim.getState().campaignAct, 1);
  assert.equal(sim['arrivedOnEastBank'].size, 0);
  assert.equal(sim['returnedAfterReport'], 0);
});

test('field orders require sustained strength and 2:1 local enemy ratio without rearRequired lock', () => {
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  const [ford, eastPass] = sim['capturePoints'];
  const placeSquad = (id: string, n: number, point = ford) => {
    sim['squadMap'].get(id)!.members.forEach((s, i) => {
      s.x = i < n ? point.x : -300;
      s.z = point.z;
    });
  };
  const placeMing = (n: number, point = ford, unitType?: string) => {
    let left = n;
    for (const id of LEVEL1_VANGUARD_SUBUNIT_IDS) {
      const sq = sim['squadMap'].get(id)!;
      if (unitType && sq.unitType !== unitType) continue;
      for (const s of sq.members) {
        if (left > 0) {
          s.x = point.x;
          s.z = point.z;
          left--;
        } else {
          s.x = -300;
          s.z = point.z;
        }
      }
    }
  };
  const parkMingExcept = (keepTypes: readonly string[], point = ford) => {
    for (const id of LEVEL1_VANGUARD_SUBUNIT_IDS) {
      const sq = sim['squadMap'].get(id)!;
      if (keepTypes.includes(sq.unitType)) continue;
      for (const s of sq.members) {
        s.x = -300;
        s.z = point.z;
      }
    }
  };
  const tick = (seconds: number) => {
    for (let i = 0; i < seconds * 20; i++) sim['updateLevel1CapturePoints'](0.05);
  };
  placeMing(40);
  tick(25);
  assert.equal(ford.progress, 0);
  placeMing(LEVEL1_FORD_REQUIRED);
  tick(5);
  assert.ok(ford.progress > 0.5);
  placeMing(LEVEL1_FORD_REQUIRED - 1);
  tick(1);
  assert.equal(ford.progress, 0);
  placeMing(LEVEL1_FORD_REQUIRED);
  tick(8.1);
  assert.equal(sim['campaignAct'], 2);

  // 480 vanguard-only soldiers (0 rear soldiers) against 241 enemies -> insufficient (<2:1).
  placeMing(300, eastPass, 'ming_shield_guard');
  placeMing(180, eastPass, 'ming_spearman');
  parkMingExcept(['ming_shield_guard', 'ming_spearman'], eastPass);
  placeSquad(LEVEL1_VANGUARD_CAVALRY_ID, 0, eastPass);
  sim['jilinReinforcementTriggered'] = true;
  sim['updateAI'](0.05);
  placeSquad('jin-ford-garrison', 65, eastPass);
  placeSquad('jin-ford-patrol', 18, eastPass);
  placeSquad('jin-ford-skirmish-cav', 0, eastPass);
  placeSquad('jin-pass-garrison', 0, eastPass);
  placeSquad('jin-pass-patrol', 18, eastPass);
  placeSquad('jin-pass-skirmish-cav', 0, eastPass);
  placeSquad('jin-heavy-3', 140, eastPass);
  tick(13);
  assert.equal(eastPass.contested, true);
  assert.equal(eastPass.progress, 0, '480:241 is insufficient');

  // 480 vanguard-only soldiers against 240 enemies -> 2:1 holds for 12s and completes Act 2.
  placeSquad('jin-heavy-3', 139, eastPass);
  tick(12.1);
  assert.equal(sim['campaignAct'], 3, '480:240 is sufficient without rear echelon');
  assert.equal(sim.getState().mingInitial, LEVEL1_VANGUARD_ALL_TOTAL);
  assert.equal(sim.getState().squads.some((s) => s.id === 'ming-fire-1' || s.id === 'ming-cav-1'), false);
});

test('early R physically saves troops but cannot complete the three-act orders', () => {
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.selectAllMingSquads();
  sim.issueCommand('WITHDRAW');
  for (let i = 0; i < 16000 && sim['outcome'] === 'ONGOING'; i++) sim.stepOnly(0.05);
  const end = sim.getState();
  assert.equal(end.outcome, 'EVACUATED_PARTIAL');
  assert.equal(end.campaignAct, 1);
  assert.ok(end.evacuatedSoldiers >= Math.ceil(LEVEL1_VANGUARD_TOTAL * 0.3));
  assert.ok(end.objectives.every((o) => o.status === 'failed'));
});

test('wiping out the last enemy wave or evacuating soldiers who never crossed cannot satisfy Act 3 breakout', () => {
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim['campaignAct'] = 3;
  sim['waveIndex'] = 4;
  for (const sq of sim['squads']) if (sq.faction === 'laterjin') sq.aliveCount = 0;
  sim['evaluateOutcome']();
  assert.equal(sim['outcome'], 'ONGOING');
  sim.selectAllMingSquads();
  sim.issueCommand('WITHDRAW');
  for (let i = 0; i < 16000 && sim['outcome'] === 'ONGOING'; i++) sim.stepOnly(0.05);
  assert.equal(sim['outcome'], 'EVACUATED_PARTIAL');
  assert.equal(sim['returnedAfterReport'], 0);
  assert.equal(sim.getState().objectives[2].status, 'failed');

  sim.reset(0.5, 'sarhu');
  for (const sq of sim['squads']) if (sq.isVanguardPlayer) sq.aliveCount = 0;
  sim['evaluateOutcome']();
  assert.equal(sim['outcome'], 'OVERRUN');
});

test('All campaign endings state the destruction of the west-route main army and unchanged historical defeat', () => {
  assert.ok(OUTCOME_COPY.TACTICAL_BREAKTHROUGH.historicalNote.includes('西路军主力覆灭于此。'));
  assert.ok(OUTCOME_COPY.EVACUATED_PARTIAL.historicalNote.includes('西路军主力仍告覆灭。'));
  assert.ok(OUTCOME_COPY.EVACUATED_PARTIAL.historicalNote.includes('不改当日总败局。'));
  assert.ok(OUTCOME_COPY.OVERRUN.historicalNote.includes('西路军主力覆灭'));
  assert.ok(OUTCOME_COPY.OVERRUN.historicalNote.includes('总败局不变'));
  for (const outcome of ['TACTICAL_BREAKTHROUGH', 'EVACUATED_PARTIAL', 'OVERRUN'] as const) {
    const copy = `${OUTCOME_COPY[outcome].badge}\n${OUTCOME_COPY[outcome].title}\n${OUTCOME_COPY[outcome].body}\n${OUTCOME_COPY[outcome].historicalNote}`;
    assert.equal(copy.includes('覆没'), false, outcome);
    assert.equal(copy.includes('向渡口突围'), false, outcome);
    assert.equal(copy.includes('【史实】') || copy.includes('【玩法改编】'), false, outcome);
  }
});

test('All campaign tiers wait on the west bank until orders arrive, regardless of the battle clock', () => {
  for (const scale of [0.25, 0.5, 1, 3]) {
    const sim = new BattleSimulation(undefined, scale, 'sarhu');
    sim['timeSec'] = 1500;
    const before = sim.getState();
    for (let i = 0; i < 100; i++) sim.stepOnly(0.05);
    const state = sim.getState();
    assert.equal(state.soldiers.length, LEVEL1_VANGUARD_ALL_TOTAL + LEVEL1_OPENING_JIN_TOTAL);
    assert.equal(state.campaignAct, 1);
    assert.equal(state.waveIndex, 1);
    assert.deepEqual(state.capturePoints, before.capturePoints);
    assert.ok(state.squads.filter((s) => s.isVanguardPlayer).every((s) => s.command === 'HOLD_FORMATION'));
    assert.ok(state.squads.filter((s) => s.isVanguardPlayer).every((s) => s.centerX < -198));
    assert.equal(state.jinKills, 0);
    assert.equal(state.reports.length, 1);
  }
});

test('garrison patrols walk the inner loop and cancel into HOLD_WORKS when Ming enters the leash', () => {
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  const fordPatrol = sim['squadMap'].get('jin-ford-patrol')!;
  const passPatrol = sim['squadMap'].get('jin-pass-patrol')!;
  const fordHold = sim['squadMap'].get('jin-ford-garrison')!;
  const passHold = sim['squadMap'].get('jin-pass-garrison')!;
  const fordSkirmish = sim['squadMap'].get('jin-ford-skirmish-cav')!;
  const passSkirmish = sim['squadMap'].get('jin-pass-skirmish-cav')!;
  assert.equal(fordPatrol.aliveCount, LEVEL1_GARRISON_PATROL);
  assert.equal(passPatrol.aliveCount, LEVEL1_GARRISON_PATROL);
  assert.equal(fordHold.aliveCount, LEVEL1_GARRISON_HOLD_FORD);
  assert.equal(passHold.aliveCount, LEVEL1_GARRISON_HOLD_PASS);
  assert.equal(fordSkirmish.aliveCount, LEVEL1_SKIRMISHER_FORD);
  assert.equal(passSkirmish.aliveCount, LEVEL1_SKIRMISHER_PASS);
  assert.equal(fordPatrol.aliveCount + fordHold.aliveCount, LEVEL1_GARRISON_FORD);
  assert.equal(passPatrol.aliveCount + passHold.aliveCount, LEVEL1_GARRISON_PASS);
  assert.equal(fordPatrol.aliveCount + fordHold.aliveCount + fordSkirmish.aliveCount, 200);
  assert.equal(passPatrol.aliveCount + passHold.aliveCount + passSkirmish.aliveCount, 200);

  setActiveScenario('sarhu');
  for (const camp of CAMPAIGN_CAMP_DRESSING) {
    for (const wp of camp.patrolWaypoints) {
      assert.equal(sarhuIsDeepWater(wp.x, wp.z), false, `patrol wp ${wp.x},${wp.z} is deep water`);
      assert.ok(fastSampleSlope(wp.x, wp.z) <= MAX_INFANTRY_SLOPE, `patrol wp ${wp.x},${wp.z} is too steep`);
      assert.equal(resolveWallCollision('sarhu', wp.x, wp.z, 0.8).collided, false, `patrol wp ${wp.x},${wp.z} is inside a wall`);
    }
  }

  const fordStart = { x: fordPatrol.centerX, z: fordPatrol.centerZ };
  const passStart = { x: passPatrol.centerX, z: passPatrol.centerZ };
  for (let i = 0; i < 14 * 20; i++) sim.stepOnly(0.05);
  assert.equal(fordPatrol.aiMode, 'PATROL_WORKS');
  assert.equal(passPatrol.aiMode, 'PATROL_WORKS');
  assert.equal(fordPatrol.command, 'MOVE');
  assert.equal(passPatrol.command, 'MOVE');
  const fordTravel = Math.hypot(fordPatrol.centerX - fordStart.x, fordPatrol.centerZ - fordStart.z);
  const passTravel = Math.hypot(passPatrol.centerX - passStart.x, passPatrol.centerZ - passStart.z);
  assert.ok(fordTravel > 3, `Ford patrol should leave its start, travelled ${fordTravel.toFixed(2)}`);
  assert.ok(passTravel > 3, `Pass patrol should leave its start, travelled ${passTravel.toFixed(2)}`);

  const [ford] = LEVEL1_CAPTURE_POINTS;
  const shield = sim['squadMap'].get(level1VanguardSubunitId(0, 'shield'))!;
  for (const s of shield.members) {
    if (!s.alive) continue;
    s.x = ford.x;
    s.z = ford.z;
  }
  shield.centerX = ford.x;
  shield.centerZ = ford.z;
  for (let i = 0; i < 3 * 20; i++) sim.stepOnly(0.05);

  assert.equal(fordPatrol.aiMode, 'HOLD_WORKS');
  assert.equal(passPatrol.aiMode, 'PATROL_WORKS');
  const leash = (ford.radius ?? 36) + 16;
  const fordHome = Math.hypot(fordPatrol.centerX - ford.x, fordPatrol.centerZ - ford.z);
  assert.ok(fordHome <= leash, `Ford patrol must stay by the works, dist ${fordHome.toFixed(1)}`);
  assert.ok(fordPatrol.centerX > -170, 'Ford patrol must not abandon the camp and chase to the Hun River bank');
});

test('South-shore story omens time dust and afternoon sand without spawning new troops', () => {
  assert.equal(SOUTH_SHORE_OMEN_ORIGIN.x, -275);
  assert.equal(SOUTH_SHORE_OMEN_ORIGIN.z, 210);
  assert.equal(AFTERNOON_SAND_LINE, '午后风沙大起。');
  assert.equal(SOUTH_SHORE_DUST_LINE, '尘头在南岸，不像只守这寨。');

  const hun = resolveCampaignStoryOmens({
    scenario: 'sarhu',
    campaignAct: 1,
    cutsceneId: 'intro_crossing',
    introSegment: 'hun_river_establishing',
  });
  assert.equal(hun.southShoreDust, false);
  assert.equal(hun.afternoonSand, false);

  const suzi = resolveCampaignStoryOmens({
    scenario: 'sarhu',
    campaignAct: 1,
    cutsceneId: 'intro_crossing',
    introSegment: 'suzi_realtime',
  });
  assert.equal(suzi.southShoreDust, true);
  assert.equal(suzi.afternoonSand, false);

  const act2 = resolveCampaignStoryOmens({
    scenario: 'sarhu',
    campaignAct: 2,
  });
  assert.equal(act2.southShoreDust, true);

  const act3BeforeSand = resolveCampaignStoryOmens({
    scenario: 'sarhu',
    campaignAct: 3,
    cutsceneId: 'act3_jilin_beacon',
    cutsceneReachedAfternoonSand: false,
  });
  assert.equal(act3BeforeSand.afternoonSand, false);
  assert.equal(act3BeforeSand.southShoreDust, false);

  const act3Sand = resolveCampaignStoryOmens({
    scenario: 'sarhu',
    campaignAct: 3,
    cutsceneId: 'act3_jilin_beacon',
    cutsceneReachedAfternoonSand: true,
  });
  assert.equal(act3Sand.afternoonSand, true);

  const act3Play = resolveCampaignStoryOmens({
    scenario: 'sarhu',
    campaignAct: 3,
    act3Finished: true,
  });
  assert.equal(act3Play.afternoonSand, true);
  assert.equal(act3Play.southShoreDust, false);

  const hold = resolveCampaignStoryOmens({
    scenario: 'sarhu',
    campaignAct: 3,
    act3Finished: true,
    outcomeId: 'TACTICAL_BREAKTHROUGH',
  });
  assert.equal(hold.holdEndingVolley, true);

  const training = resolveCampaignStoryOmens({
    scenario: 'training',
    campaignAct: 3,
    cutscenesDisabled: true,
    outcomeId: 'TACTICAL_BREAKTHROUGH',
  });
  assert.equal(training.southShoreDust, false);
  assert.equal(training.afternoonSand, false);
  assert.equal(training.holdEndingVolley, false);
});

test('Campaign objective badges and details do not screen four-layer provenance tags', () => {
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  const state = sim.getState();
  const tags = ['【玩法改编 · 初版待测】', '【玩法改编】', '【史实】', '【推论】', '【合理复原】', '【审美复原变体'];
  assert.ok(state.objectives && state.objectives.length >= 3);
  for (const obj of state.objectives) {
    const screened = `${obj.title}\n${obj.detail}\n${obj.progressText}`;
    for (const tag of tags) {
      assert.equal(screened.includes(tag), false, `${obj.id} still screens tag ${tag}: ${screened}`);
    }
  }
  for (const tag of tags) {
    assert.equal(state.objectiveText.includes(tag), false, `objectiveText still screens tag ${tag}`);
  }
});

