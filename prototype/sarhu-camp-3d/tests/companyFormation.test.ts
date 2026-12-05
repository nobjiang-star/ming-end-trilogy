import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SyncSimulationClient } from '../src/engine/simClient';
import {
  COMPANY_PASSAGE_TUNING,
  buildCampaignSpine,
  detectPathConstriction,
  envelopeWidthAt,
  estimateCompanyFullWidth,
  fillSpineEnvelope,
  groupCompaniesById,
  lastConstrictionArc,
  layoutCompanyAnchors,
  planCompanyLineFormation,
  planCompanyLockFormation,
  planCompanyPointFormation,
  spineHasDeepWater,
  spineVisitsFordableCircle,
  totalLayoutWidth,
  type CampaignSpine,
  type CompanyFormationPlan,
  type FormationSquadHint,
} from '../src/sim/companyFormations';
import { computeLineFormationTargets } from '../src/sim/formations';
import {
  WORLD,
  setActiveScenario,
} from '../src/shared/contracts';
import {
  LEVEL1_VANGUARD_COMPANY_COUNT,
  LEVEL1_VANGUARD_COMPANY_LABELS,
  level1VanguardCompanyId,
  level1VanguardSubunitId,
} from '../src/shared/level1Campaign';
import { expandCompanySelectionIds } from '../src/shared/squadSelection';
import { BattleSimulation } from '../src/sim/simulation';

function vanguardHints(sim: BattleSimulation): {
  centers: { x: number; z: number }[];
  types: import('../src/shared/contracts').UnitType[];
  counts: number[];
  hints: FormationSquadHint[];
  selected: ReturnType<BattleSimulation['getState']>['squads'];
} {
  const selected = sim
    .getState()
    .squads.filter((s) => s.isVanguardPlayer && s.aliveCount > 0);
  return {
    centers: selected.map((s) => ({ x: s.centerX, z: s.centerZ })),
    types: selected.map((s) => s.unitType),
    counts: selected.map((s) => s.initialCount),
    hints: selected.map((s) => ({
      companyId: s.companyId,
      authorizedCount: s.initialCount,
      formationShape: s.formationShape,
    })),
    selected,
  };
}


type MarchView = {
  narrowed: boolean;
  passageCleared: boolean;
  destX: number;
  destZ: number;
  spine: CampaignSpine;
  envelope: number[];
  fullAbreastWidth: number;
  plan: CompanyFormationPlan;
  lanes: Map<string, { ax: number; az: number; nx: number; nz: number; half: number }>;
};

function campaignMarchOf(sim: BattleSimulation): MarchView | null {
  return (sim as unknown as { campaignMarch: MarchView | null }).campaignMarch;
}

function uniqueLaneSpread(march: MarchView): { minPair: number; width: number; count: number } {
  const pts = [...march.lanes.values()];
  let minPair = Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.ax);
    maxX = Math.max(maxX, p.ax);
    minZ = Math.min(minZ, p.az);
    maxZ = Math.max(maxZ, p.az);
    for (const q of pts) {
      if (p === q) continue;
      minPair = Math.min(minPair, Math.hypot(p.ax - q.ax, p.az - q.az));
    }
  }
  return {
    minPair: Number.isFinite(minPair) ? minPair : 0,
    width: Math.max(maxX - minX, maxZ - minZ),
    count: pts.length,
  };
}

function stepUntil(
  sim: BattleSimulation,
  pred: () => boolean,
  maxSteps = 480,
  dt = 0.2,
): number {
  let n = 0;
  while (n < maxSteps && !pred()) {
    sim.step(dt);
    n++;
  }
  return n;
}


function shiftVanguardTo(sim: BattleSimulation, x: number, z: number): void {
  const internal = (sim as unknown as { squads: Array<{
    isVanguardPlayer?: boolean;
    centerX: number;
    centerZ: number;
    targetX: number;
    targetZ: number;
    members: Array<{ x: number; z: number; slotX: number; slotZ: number }>;
  }> }).squads;
  const vanguard = internal.filter((s) => s.isVanguardPlayer);
  const ax = vanguard.reduce((n, s) => n + s.centerX, 0) / Math.max(1, vanguard.length);
  const az = vanguard.reduce((n, s) => n + s.centerZ, 0) / Math.max(1, vanguard.length);
  const dx = x - ax;
  const dz = z - az;
  for (const sq of vanguard) {
    sq.centerX += dx;
    sq.centerZ += dz;
    sq.targetX += dx;
    sq.targetZ += dz;
    for (const m of sq.members) {
      m.x += dx;
      m.z += dz;
      m.slotX += dx;
      m.slotZ += dz;
    }
  }
}

test('Companies are grouped by official index, not selection array order', () => {
  const shuffled = [4, 1, 0, 3, 2].flatMap((i) =>
    (['matchlock', 'shield', 'spear'] as const).map((role, ri) => ({
      index: i * 3 + ri,
      companyId: level1VanguardCompanyId(i),
      unitType:
        role === 'shield'
          ? ('ming_shield_guard' as const)
          : role === 'spear'
            ? ('ming_spearman' as const)
            : ('ming_matchlock' as const),
      authorizedCount: role === 'matchlock' ? 40 : 80,
      center: { x: i, z: 0 },
    })),
  );
  const groups = groupCompaniesById(shuffled);
  assert.deepEqual(
    groups.map((g) => g.companyIndex),
    [1, 2, 3, 4, 5],
  );
  assert.ok(groups.every((g) => g.complete));
});

test('Short drag line compresses or stacks and does not keep a 95-118m front', () => {
  const companyW = estimateCompanyFullWidth();
  const fiveWide = totalLayoutWidth(
    layoutCompanyAnchors(5, 140, 'open', companyW),
    companyW,
  );
  const short = layoutCompanyAnchors(5, 36, 'open', companyW);
  const shortW = totalLayoutWidth(short, companyW);
  assert.ok(fiveWide > 80, `full abreast should be wide, got ${fiveWide.toFixed(1)}`);
  assert.ok(
    shortW < 80,
    `short 36m line must not keep a ~95-118m front, got ${shortW.toFixed(1)}`,
  );
  assert.ok(
    short.some((a) => a.rank >= 1) || shortW <= 36 + companyW,
    'short line should stack ranks or fit the line',
  );
});

test('Passage layout uses 3-abreast at fords and 2-abreast at gates (初版待测 constants) and 3-abreast fits ford circle', () => {
  assert.equal(COMPANY_PASSAGE_TUNING.FORD_MAX_ABREAST, 3);
  assert.equal(COMPANY_PASSAGE_TUNING.GATE_MAX_ABREAST, 2);
  assert.equal(COMPANY_PASSAGE_TUNING.GATE_COMPANY_WIDTH_CAP_M, 10.5);
  assert.equal(COMPANY_PASSAGE_TUNING.COLUMN_STAGGER_M, 22);
  const companyW = estimateCompanyFullWidth();
  const ford = layoutCompanyAnchors(5, 80, 'ford', companyW);
  const gate = layoutCompanyAnchors(5, 80, 'gate', companyW);
  assert.equal(Math.max(...ford.map((a) => a.file)) + 1 <= 3, true);
  assert.ok(ford.some((a) => a.rank >= 1), 'ford should stagger rear companies');
  assert.equal(Math.max(...gate.map((a) => a.file)) + 1 <= 2, true);
  assert.ok(gate.every((a) => a.widthCap === COMPANY_PASSAGE_TUNING.GATE_COMPANY_WIDTH_CAP_M));
  // 3 队并排包络须落入新可涉圆（直径 80 m）
  const threeAbreastEnvelope = totalLayoutWidth(ford, companyW);
  const fordDiameter = WORLD.suziConfluenceFord.radius * 2;
  assert.equal(fordDiameter, 80);
  assert.ok(
    threeAbreastEnvelope <= fordDiameter,
    `3-abreast ford envelope (${threeAbreastEnvelope.toFixed(1)}m) must fit ford diameter (${fordDiameter}m)`,
  );
});

test('Select-all line across the ford keeps mixed blocks, narrows mid-crossing, then expands', () => {
  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.selectAllMingSquads();
  const { centers, types, hints, selected } = vanguardHints(sim);
  const ford = WORLD.suziConfluenceFord;
  const from = { x: ford.x - 90, z: ford.z };
  const to = { x: ford.x + 90, z: ford.z };
  const planned = planCompanyLineFormation(centers, types, hints, from, to, 1.38);
  assert.ok(planned);
  // At destination in the open, more than two companies may stand abreast.
  const destRanks0 = planned.plan.companies.filter((c) => c.layout.rank === 0).length;
  assert.ok(destRanks0 >= 2);

  const spine = buildCampaignSpine(from, to);
  const env: number[] = [];
  fillSpineEnvelope(spine, planned.plan.totalWidth || 120, env);
  const midArc = spine.length * 0.5;
  const midW = envelopeWidthAt(spine, env, midArc, 8);
  const companyW = estimateCompanyFullWidth();
  assert.ok(
    midW <= companyW * COMPANY_PASSAGE_TUNING.FORD_MAX_ABREAST +
      (COMPANY_PASSAGE_TUNING.FORD_MAX_ABREAST - 1) * COMPANY_PASSAGE_TUNING.COMPANY_GAP_M + 4,
    `mid-ford corridor should fit at most three companies, got ${midW.toFixed(1)}`,
  );
  assert.ok(
    midW <= WORLD.suziConfluenceFord.radius * 2,
    `mid-ford envelope (${midW.toFixed(1)}m) must fit new ford diameter (${WORLD.suziConfluenceFord.radius * 2}m)`,
  );

  const fwdX = Math.sin(planned.plan.facing);
  const fwdZ = Math.cos(planned.plan.facing);
  for (let i = 0; i < LEVEL1_VANGUARD_COMPANY_COUNT; i++) {
    const sh = selected.findIndex((s) => s.id === level1VanguardSubunitId(i, 'shield'));
    const sp = selected.findIndex((s) => s.id === level1VanguardSubunitId(i, 'spear'));
    const fr = selected.findIndex((s) => s.id === level1VanguardSubunitId(i, 'matchlock'));
    const proj = (idx: number) => planned.targets[idx].x * fwdX + planned.targets[idx].z * fwdZ;
    assert.ok(proj(sh) > proj(sp) && proj(sp) > proj(fr), `company ${i + 1} must stay mixed (shield-spear-matchlock)`);
  }
});

test('Selecting two companies does not move the other three', () => {
  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.selectSquads([level1VanguardCompanyId(0), level1VanguardCompanyId(1)], false);
  const before = new Map(
    sim
      .getState()
      .squads.filter((s) => s.isVanguardPlayer)
      .map((s) => [s.id, { x: s.centerX, z: s.centerZ, tx: s.targetX ?? s.centerX, tz: s.targetZ ?? s.centerZ }]),
  );
  const dest = { x: WORLD.suziConfluenceFord.x - 40, z: WORLD.suziConfluenceFord.z + 40 };
  sim.issueMove(dest.x, dest.z);
  const after = sim.getState().squads.filter((s) => s.isVanguardPlayer);
  for (const sq of after) {
    const prev = before.get(sq.id)!;
    const moved = Math.hypot((sq.targetX ?? sq.centerX) - prev.tx, (sq.targetZ ?? sq.centerZ) - prev.tz);
    if (sq.companyId === level1VanguardCompanyId(0) || sq.companyId === level1VanguardCompanyId(1)) {
      assert.ok(moved > 2, `${sq.id} should have a new target`);
    } else {
      assert.ok(moved < 0.8, `${sq.id} must stay put, drifted ${moved.toFixed(2)}`);
    }
  }
});

test('Casualties keep official slots and do not let neighbors slide into the gap', () => {
  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.selectAllMingSquads();
  const { centers, types, hints, selected } = vanguardHints(sim);
  const facing = 1.55;
  const dest = { x: WORLD.suziConfluenceFord.x - 70, z: WORLD.suziConfluenceFord.z };
  const before = planCompanyPointFormation(centers, types, hints, dest.x, dest.z, facing)!;
  const rightX = Math.cos(before.plan.facing);
  const rightZ = -Math.sin(before.plan.facing);
  const latOf = (companyIndex: number) => {
    const c = before.plan.companies.find((p) => p.companyIndex === companyIndex)!;
    return c.destX * rightX + c.destZ * rightZ;
  };
  const gap12 = Math.abs(latOf(1) - latOf(2));
  const gap23 = Math.abs(latOf(2) - latOf(3));

  // Wipe half of company 2 shield in the live sim; planner still uses authorized counts.
  const shield2 = sim['squadMap'].get(level1VanguardSubunitId(1, 'shield'))!;
  let killed = 0;
  for (const m of shield2.members) {
    if (killed >= 40) break;
    m.alive = false;
    killed++;
  }
  shield2.aliveCount = shield2.members.filter((m) => m.alive).length;
  const afterHints = selected.map((s) => ({
    companyId: s.companyId,
    authorizedCount: s.initialCount,
    formationShape: s.formationShape,
  }));
  const after = planCompanyPointFormation(centers, types, afterHints, dest.x, dest.z, facing)!;
  const latOf2 = (companyIndex: number) => {
    const c = after.plan.companies.find((p) => p.companyIndex === companyIndex)!;
    return c.destX * rightX + c.destZ * rightZ;
  };
  assert.ok(Math.abs(Math.abs(latOf2(1) - latOf2(2)) - gap12) < 0.8, 'company 1-2 gap must stay reserved');
  assert.ok(Math.abs(Math.abs(latOf2(2) - latOf2(3)) - gap23) < 0.8, 'company 2-3 gap must stay reserved');

  // Dead slots stay bound to member index: remaining member 40 should not inherit slot 0.
  sim.stepOnly(0.05);
  const still = shield2.members[40];
  const firstDead = shield2.members[0];
  assert.equal(firstDead.alive, false);
  assert.equal(still.alive, true);
  assert.ok(
    Math.hypot(still.slotX - firstDead.slotX, still.slotZ - firstDead.slotZ) > 0.4,
    'survivor must not be compacted into a dead slot',
  );
});

test('Lock formation rotates around the centroid with shield still on the new front', () => {
  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.selectAllMingSquads();
  const { centers, types, hints, selected } = vanguardHints(sim);
  const dest = { x: WORLD.suziConfluenceFord.x, z: WORLD.suziConfluenceFord.z + 80 };
  const facings = selected.map((s) => s.facing);
  const planned = planCompanyLockFormation(centers, types, hints, dest.x, dest.z, facings);
  assert.ok(planned);
  const fwdX = Math.sin(planned.plan.facing);
  const fwdZ = Math.cos(planned.plan.facing);
  for (let i = 0; i < LEVEL1_VANGUARD_COMPANY_COUNT; i++) {
    const sh = selected.findIndex((s) => s.id === level1VanguardSubunitId(i, 'shield'));
    const fr = selected.findIndex((s) => s.id === level1VanguardSubunitId(i, 'matchlock'));
    const proj = (idx: number) => planned.targets[idx].x * fwdX + planned.targets[idx].z * fwdZ;
    assert.ok(proj(sh) > proj(fr), `locked company ${i + 1}: shield must stay on the new front`);
  }
  // Company left-right follows official index in the new right axis, not a world-X resort.
  const rightX = Math.cos(planned.plan.facing);
  const rightZ = -Math.sin(planned.plan.facing);
  const lats = planned.plan.companies.map((c) => ({ i: c.companyIndex, lat: c.destX * rightX + c.destZ * rightZ }));
  lats.sort((a, b) => a.lat - b.lat);
  assert.deepEqual(
    lats.map((c) => c.i),
    [1, 2, 3, 4, 5],
  );
});

test('Campaign company expand still binds a whole company; training line still uses type layers', () => {
  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  const all = sim.getState().squads;
  const one = expandCompanySelectionIds(all, [level1VanguardSubunitId(2, 'spear')]);
  assert.deepEqual(
    [...one].sort(),
    [
      level1VanguardSubunitId(2, 'shield'),
      level1VanguardSubunitId(2, 'spear'),
      level1VanguardSubunitId(2, 'matchlock'),
    ].sort(),
  );
  assert.equal(one.length, 3);

  // Training-style call without company hints still layers by unit type (校场隔离).
  const trainCenters = [
    { x: 0, z: 0 },
    { x: 8, z: 0 },
    { x: 16, z: 0 },
  ];
  const trainTypes = ['ming_shield_guard', 'ming_spearman', 'ming_matchlock'] as const;
  const line = computeLineFormationTargets(
    trainCenters,
    { x: -20, z: 20 },
    { x: 20, z: 20 },
    1.38,
    trainTypes,
    [80, 80, 40],
  );
  const facing = line[0].facing;
  const fwdX = Math.sin(facing);
  const fwdZ = Math.cos(facing);
  const proj = (i: number) => line[i].x * fwdX + line[i].z * fwdZ;
  assert.ok(proj(0) > proj(1) && proj(1) > proj(2), 'training mixed types may still form a type-layered line');
});

test('Worker-style Sync client and sim kernel agree on company drag targets after company expand', () => {
  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  const sync = new SyncSimulationClient(0.5, 'sarhu');
  const id = level1VanguardSubunitId(1, 'shield');
  sim.selectSquads([id], false);
  sync.selectSquads([id], false);
  const simSel = sim
    .getState()
    .squads.filter((s) => s.selected)
    .map((s) => s.id)
    .sort();
  const syncSel = sync
    .getMetaState()
    .squads.filter((s) => s.selected)
    .map((s) => s.id)
    .sort();
  assert.deepEqual(syncSel, simSel);
  assert.equal(simSel.length, 3);

  const start = { x: WORLD.suziConfluenceFord.x - 70, z: WORLD.suziConfluenceFord.z - 30 };
  const end = { x: WORLD.suziConfluenceFord.x - 70, z: WORLD.suziConfluenceFord.z + 30 };
  sim.issueMoveLine(start, end);
  sync.issueMoveLine(start, end);
  const simT = sim
    .getState()
    .squads.filter((s) => s.isVanguardPlayer)
    .map((s) => ({ id: s.id, tx: s.targetX, tz: s.targetZ, sel: s.selected }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const syncT = sync
    .getMetaState()
    .squads.filter((s) => s.isVanguardPlayer)
    .map((s) => ({ id: s.id, tx: s.targetX, tz: s.targetZ, sel: s.selected }))
    .sort((a, b) => a.id.localeCompare(b.id));
  for (let i = 0; i < simT.length; i++) {
    assert.equal(syncT[i].id, simT[i].id);
    assert.equal(syncT[i].sel, simT[i].sel);
    assert.ok(
      Math.hypot((syncT[i].tx ?? 0) - (simT[i].tx ?? 0), (syncT[i].tz ?? 0) - (simT[i].tz ?? 0)) < 0.2,
      `${simT[i].id} target mismatch`,
    );
  }
  sync.dispose();
});

test('Campaign F1 and company labels do not tell the player to form one 1000-man wall', () => {
  // tutorial CAMPAIGN items are inlined; read the source strings via labels already locked.
  assert.ok(LEVEL1_VANGUARD_COMPANY_LABELS[0] === '先遣第一队');
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.selectSquads([level1VanguardCompanyId(0)], false);
  const selected = sim.getState().squads.filter((s) => s.selected && s.isVanguardPlayer);
  assert.equal(selected.length, 3);
  assert.ok(selected.every((s) => s.companyId === level1VanguardCompanyId(0)));
  assert.ok(selected.every((s) => s.name === '先遣第一队'));
});


test('Point order from west bank to east open plans ranks for the ford, not five rank-0 dest lanes', () => {
  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.selectAllMingSquads();
  const { centers, types, hints } = vanguardHints(sim);
  const ford = WORLD.suziConfluenceFord;
  const destX = ford.x + 90;
  const destZ = ford.z;
  const planned = planCompanyPointFormation(centers, types, hints, destX, destZ);
  assert.ok(planned);
  assert.equal(planned.plan.pathKind, 'ford');
  const destRank0 = planned.plan.companies.filter((c) => c.layout.rank === 0).length;
  assert.equal(destRank0, 5);
  const passageKeys = new Set(planned.plan.companies.map((c) => `${c.passage.file}:${c.passage.rank}`));
  assert.equal(passageKeys.size, 5, 'each company must have its own passage file/rank');
  assert.ok(
    planned.plan.companies.some((c) => c.passage.rank > 0),
    'rear companies must stagger, not share the front anchors',
  );
  const maxFile = Math.max(...planned.plan.companies.map((c) => c.passage.file));
  assert.ok(maxFile <= COMPANY_PASSAGE_TUNING.FORD_MAX_ABREAST - 1);
});

test('Spine from west open to east open goes through the fordable circle and not deep water', () => {
  setActiveScenario('sarhu');
  const ford = WORLD.suziConfluenceFord;
  const from = { x: ford.x - 90, z: ford.z };
  const to = { x: ford.x + 90, z: ford.z };
  assert.equal(detectPathConstriction(from, to), 'ford');
  const spine = buildCampaignSpine(from, to);
  assert.ok(spineVisitsFordableCircle(spine, ford, 4), 'spine must enter the fordable circle');
  assert.equal(spineHasDeepWater(spine, 3), false);
  const env: number[] = [];
  fillSpineEnvelope(spine, 120, env);
  const last = lastConstrictionArc(spine, env, 120, estimateCompanyFullWidth());
  assert.ok(last > 0, 'ford exit must be marked on the spine for hysteresis');
});

test('Tick: west-to-east open crossing files companies, then holds column until the last tail clears', () => {
  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.selectAllMingSquads();
  const ford = WORLD.suziConfluenceFord;
  // 先遣开局已贴近浅滩西沿；先平移到可测过滩距离，终点取东岸开阔地、绕开木栅。
  shiftVanguardTo(sim, ford.x - 50, ford.z);
  const destX = ford.x + 40;
  const destZ = ford.z - 36;
  sim.issueMove(destX, destZ);

  const march0 = campaignMarchOf(sim);
  assert.ok(march0);
  assert.equal(march0.plan.pathKind, 'ford');
  assert.ok(spineVisitsFordableCircle(march0.spine, ford, 4));
  assert.equal(spineHasDeepWater(march0.spine, 3), false);
  const keys = new Set(march0.plan.companies.map((c) => `${c.passage.file}:${c.passage.rank}`));
  assert.equal(keys.size, 5);
  assert.ok(march0.narrowed, 'path crosses a ford, so the march starts queued');

  const inFord = () => {
    const squads = sim.getState().squads.filter((s) => s.isVanguardPlayer && s.aliveCount > 0);
    return squads.some((s) => Math.hypot(s.centerX - ford.x, s.centerZ - ford.z) <= ford.radius + 8);
  };
  const stepsToFord = stepUntil(sim, inFord, 800, 0.2);
  assert.ok(stepsToFord < 800, `vanguard never reached the ford in time (${stepsToFord} steps)`);

  const mid = campaignMarchOf(sim);
  assert.ok(mid);
  assert.ok(mid.narrowed || !mid.passageCleared, 'must stay in column while crossing');
  const midSpread = uniqueLaneSpread(mid);
  assert.equal(midSpread.count, 5);
  assert.ok(
    midSpread.minPair > 10,
    `companies must not share an anchor mid-ford (min pair ${midSpread.minPair.toFixed(1)}m)`,
  );
  assert.ok(
    midSpread.width < 70,
    `mid-ford front must stay about two companies wide, got ${midSpread.width.toFixed(1)}m`,
  );

  // 先头已过浅滩、后队仍在浅滩内：不得弹到约 117m 横排。
  stepUntil(
    sim,
    () => {
      const squads = sim.getState().squads.filter((s) => s.isVanguardPlayer && s.aliveCount > 0);
      const byCo = new Map<string, { x: number; z: number; n: number }>();
      for (const s of squads) {
        const id = s.companyId ?? s.id;
        const acc = byCo.get(id) ?? { x: 0, z: 0, n: 0 };
        acc.x += s.centerX;
        acc.z += s.centerZ;
        acc.n += 1;
        byCo.set(id, acc);
      }
      const centers = [...byCo.values()].map((c) => ({ x: c.x / c.n, z: c.z / c.n }));
      const ahead = centers.some((c) => c.x > ford.x + ford.radius + 6);
      const rear = centers.some((c) => Math.hypot(c.x - ford.x, c.z - ford.z) <= ford.radius + 10);
      return ahead && rear;
    },
    500,
    0.2,
  );
  const split = campaignMarchOf(sim);
  assert.ok(split);
  if (!split.passageCleared) {
    const splitSpread = uniqueLaneSpread(split);
    assert.ok(
      splitSpread.width < 80,
      `must not snap to a 117m line while a tail is still in the ford (width ${splitSpread.width.toFixed(1)}m)`,
    );
    assert.ok(splitSpread.minPair > 10);
  }
});

test('Tick: mid-ford click only retargets the spine and keeps the column', () => {
  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.selectAllMingSquads();
  const ford = WORLD.suziConfluenceFord;
  shiftVanguardTo(sim, ford.x - 50, ford.z);
  sim.issueMove(ford.x + 40, ford.z - 36);
  const reached = stepUntil(
    sim,
    () => {
      const squads = sim.getState().squads.filter((s) => s.isVanguardPlayer && s.aliveCount > 0);
      return squads.some((s) => Math.hypot(s.centerX - ford.x, s.centerZ - ford.z) <= ford.radius + 6);
    },
    800,
    0.2,
  );
  assert.ok(reached < 800, `vanguard never reached the ford in time (${reached} steps)`);
  const before = campaignMarchOf(sim);
  assert.ok(before);
  assert.ok(before.narrowed);
  const newDestX = ford.x + 55;
  const newDestZ = ford.z - 40;
  sim.issueMove(newDestX, newDestZ);
  const after = campaignMarchOf(sim);
  assert.ok(after);
  assert.ok(Math.abs(after.destX - newDestX) < 1 && Math.abs(after.destZ - newDestZ) < 1);
  assert.ok(after.narrowed && !after.passageCleared, 'must not pop into dest line mid-passage');
  const spread = uniqueLaneSpread(after);
  assert.equal(spread.count, 5);
  assert.ok(spread.minPair > 10, `retarget must keep unique column anchors, min pair ${spread.minPair.toFixed(1)}`);
  assert.ok(spread.width < 70, `retarget must not form a 117m line in the ford, width ${spread.width.toFixed(1)}`);
  sim.issueMove(ford.x + 70, ford.z - 48, undefined, { appendWaypoint: true });
  const appended = campaignMarchOf(sim);
  assert.ok(appended);
  assert.ok(Math.abs(appended.destX - (ford.x + 70)) < 1);
  assert.ok(appended.narrowed && !appended.passageCleared);
});

test('Tick: locked formation crossing a ford keeps company order and files instead of flipping lanes', () => {
  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.selectAllMingSquads();
  const ford = WORLD.suziConfluenceFord;
  const { centers, types, hints } = vanguardHints(sim);
  const facings = sim.getState().squads.filter((s) => s.isVanguardPlayer).map((s) => s.facing);
  const planned = planCompanyLockFormation(centers, types, hints, ford.x + 90, ford.z, facings);
  assert.ok(planned);
  assert.equal(planned.plan.pathKind, 'ford');
  const byId = new Map(planned.plan.companies.map((c) => [c.companyId, c]));
  const byLat = [...planned.plan.companies].sort((a, b) => a.layout.lat - b.layout.lat);
  assert.ok(byLat[0].passage.lat <= 0, 'leftmost company must stay on the left passage lane');
  assert.ok(byLat[byLat.length - 1].passage.lat >= 0 || byLat[byLat.length - 1].passage.file >= 0, 'rightmost company keeps official order');
  // 按原左右顺序填入 2 队并排：左、右、左、右… 不得把最左队改到右车道。
  assert.equal(byLat[0].passage.file, 0);
  assert.equal(byLat[1].passage.file, 1);
  const passageKeys = new Set(planned.plan.companies.map((c) => `${c.passage.file}:${c.passage.rank}`));
  assert.equal(passageKeys.size, 5);

  shiftVanguardTo(sim, ford.x - 50, ford.z);
  sim.issueMove(ford.x + 40, ford.z - 36, undefined, { preserveFormation: true });
  const lockReached = stepUntil(
    sim,
    () => {
      const squads = sim.getState().squads.filter((s) => s.isVanguardPlayer && s.aliveCount > 0);
      return squads.some((s) => Math.hypot(s.centerX - ford.x, s.centerZ - ford.z) <= ford.radius + 8);
    },
    800,
    0.2,
  );
  assert.ok(lockReached < 800, `locked companies never reached the ford in time (${lockReached} steps)`);
  const mid = campaignMarchOf(sim);
  assert.ok(mid);
  assert.ok(mid.narrowed);
  const midByLat = [...mid.plan.companies].sort((a, b) => {
    const da = byId.get(a.companyId)?.layout.lat ?? 0;
    const db = byId.get(b.companyId)?.layout.lat ?? 0;
    return da - db;
  });
  assert.equal(midByLat[0].passage.file, 0);
  assert.equal(midByLat[1].passage.file, 1);
  const spread = uniqueLaneSpread(mid);
  assert.ok(spread.minPair > 10);
  assert.ok(spread.width < 70);
});

test('Select-all HUD counts companies (已选 5 队), not 15 subunits, and grouping toast says 队', () => {
  const hud = readFileSync('src/ui/hud.ts', 'utf8');
  assert.ok(hud.includes('已选 ${primaryList.length} 队'));
  assert.ok(!hud.includes('已选 ${primaryList.length} 营'));
  assert.ok(!hud.includes('协同 ${primaryList.length} 营'));
  const main = readFileSync('src/main.ts', 'utf8');
  assert.ok(main.includes('companyCount} 队'));
  assert.ok(!main.includes('sel.length} 营'));
  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.selectAllMingSquads();
  const selected = sim.getState().squads.filter((s) => s.selected && s.isVanguardPlayer);
  const companies = new Set(selected.filter((s) => s.companyId).map((s) => s.companyId)).size;
  assert.equal(companies, 5);
  assert.ok(selected.some((s) => s.unitType === 'ming_liaodong_cavalry' && !s.companyId));
  assert.ok(selected.length >= 6);
});

test('Liaodong cavalry joins select-all on drag-line outer flank and takes no infantry ford lane', () => {
  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.selectAllMingSquads();
  const { centers, types, hints, selected } = vanguardHints(sim);
  const cavIdx = selected.findIndex((s) => s.unitType === 'ming_liaodong_cavalry');
  assert.ok(cavIdx >= 0, 'select-all must include ming_liaodong_cavalry');
  const ford = WORLD.suziConfluenceFord;
  const start = { x: ford.x - 80, z: ford.z - 60 };
  const end = { x: ford.x - 80, z: ford.z + 60 };
  const planned = planCompanyLineFormation(centers, types, hints, start, end, 1.38)!;
  assert.equal(planned.plan.companies.length, 5, 'Liaodong cavalry must not occupy a company abreast slot');
  const rightX = Math.cos(planned.plan.facing);
  const rightZ = -Math.sin(planned.plan.facing);
  const cavLat = planned.targets[cavIdx].x * rightX + planned.targets[cavIdx].z * rightZ;
  const infLats = planned.plan.companies.map((c) => c.destX * rightX + c.destZ * rightZ);
  const minInf = Math.min(...infLats);
  const maxInf = Math.max(...infLats);
  assert.ok(
    cavLat < minInf || cavLat > maxInf,
    `Liaodong cavalry must sit on the outer flank of the drag line (cav=${cavLat.toFixed(1)}, inf=[${minInf.toFixed(1)}, ${maxInf.toFixed(1)}])`,
  );
});
