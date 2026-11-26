import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SOLDIER_FLOAT_STRIDE,
  UNIT_TYPE_LIST,
  createSoldierRenderBuffer,
  decodeAlive,
  decodeAttackVariant,
  decodeHitFlash,
  decodeUnitTypeIndex,
  decodeUpperYawOctant,
  decodeWeaponState,
  quantizeUpperYawOctant,
} from '../src/engine/renderBuffer';
import { SyncSimulationClient } from '../src/engine/simClient';
import {
  SARHU_OPENING,
  TACTICAL_FLAG,
  type BattleEvent,
  isDeepWater,
  isInWagonCover,
  sarhuOpeningT,
  setActiveScenario,
} from '../src/shared/contracts';
import {
  INITIAL_JIN_SQUADS,
  OPENING_AMBUSH_JIN_IDS,
  REINFORCEMENT_WAVES,
} from '../src/sim/aiController';
import {
  computeLineFormationTargets,
  computePreserveFormationTargets,
  invalidateTerrainCache,
  isTraversableTarget,
} from '../src/sim/formations';
import { BattleSimulation } from '../src/sim/simulation';

test('BattleSimulation.stepOnly + packRenderBuffer match full getState() soldier parity', () => {
  setActiveScenario('sarhu');
  invalidateTerrainCache();

  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.setPaused(false);
  sim.selectAllMingSquads();
  sim.issueCommand('ATTACK');

  for (let i = 0; i < 20; i++) {
    sim.stepOnly(0.05);
  }

  const full = sim.getState();
  const meta = sim.getMetaStateWithoutSoldiers();
  const buf = createSoldierRenderBuffer(2600);
  sim.packRenderBuffer(buf);

  assert.equal(buf.count, full.soldiers.length);
  assert.equal(meta.mingAlive, full.mingAlive);
  assert.equal(meta.jinAlive, full.jinAlive);
  assert.equal(meta.squads.length, full.squads.length);

  for (let i = 0; i < full.soldiers.length; i++) {
    const s = full.soldiers[i];
    const fBase = i * SOLDIER_FLOAT_STRIDE;
    const fl = buf.flags[i];
    assert.ok(Math.abs(buf.floats[fBase] - s.x) < 1e-5);
    assert.ok(Math.abs(buf.floats[fBase + 1] - s.y) < 1e-5);
    assert.ok(Math.abs(buf.floats[fBase + 2] - s.z) < 1e-5);
    assert.equal(decodeAlive(fl), s.alive);
    assert.equal(UNIT_TYPE_LIST[decodeUnitTypeIndex(fl)], s.unitType);
    assert.equal(decodeWeaponState(fl), s.weaponState ?? 0);
    assert.equal(decodeAttackVariant(fl), s.attackVariant ?? 0);
    assert.equal(decodeHitFlash(fl), Boolean(s.hitFlash));
    assert.equal(decodeUpperYawOctant(fl), quantizeUpperYawOctant(s.upperYawRad ?? 0));
  }
});

test('Training scenario completes TRAINING_VICTORY with 0 NaN and 0 deepWater violations', () => {
  const client = new SyncSimulationClient(0.5, 'training', 0.05);
  const initMeta = client.getMetaState();
  // ADR-045：校验敌军木寨内必有常驻守军（>=2 队守在寨墙半径 28m 内）
  const innerGarrison = initMeta.squads.filter(
    (s) =>
      s.faction === 'laterjin' &&
      Math.hypot(s.centerX - 52, s.centerZ) <= 28,
  );
  assert.ok(innerGarrison.length >= 2, `Expected >=2 inside-fortress defenders, got ${innerGarrison.length}`);

  client.setPaused(false);
  client.selectAllMingSquads();
  client.issueMove(52, 0);

  let switched = false;
  for (let t = 0; t < Math.ceil(180 / 0.05); t++) {
    client.tick(0.05, 1);
    const meta = client.getMetaState();
    if (!switched && meta.timeSec >= 5) {
      client.selectAllMingSquads();
      client.issueCommand('ATTACK');
      switched = true;
    }
    if (meta.outcome !== 'ONGOING') break;
  }

  const finalState = client.getFullState();
  assert.equal(finalState.scenario, 'training');
  assert.equal(finalState.outcome, 'TRAINING_VICTORY');
  assert.ok(finalState.timeSec <= 180);
  assert.equal(finalState.trainingCampCapture, 1);

  for (const s of finalState.soldiers) {
    assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z));
    if (s.alive) {
      assert.equal(isDeepWater(s.x, s.z), false);
    }
  }
});

test('Repeated scenario switching preserves exact Sarhu force counts at 0.5x and 1.0x', () => {
  const client = new SyncSimulationClient(0.5, 'sarhu');
  const s1 = client.getMetaState();
  assert.equal(s1.scenario, 'sarhu');
  assert.equal(s1.mingInitial, 501);
  assert.equal(s1.halfCrossingInitial, 120);
  assert.equal(s1.jinInitial, 420);

  client.reset(0.5, 'training');
  const t1 = client.getMetaState();
  assert.equal(t1.scenario, 'training');
  assert.equal(t1.mingInitial, 122);
  assert.equal(t1.jinInitial, 100);

  client.reset(0.5, 'sarhu');
  const s2 = client.getMetaState();
  assert.equal(s2.scenario, 'sarhu');
  assert.equal(s2.mingInitial, 501);
  assert.equal(s2.halfCrossingInitial, 120);
  assert.equal(s2.jinInitial, 420);

  client.reset(1.0, 'sarhu');
  const sUltra = client.getMetaState();
  assert.equal(sUltra.mingInitial, 1000);
  assert.equal(sUltra.halfCrossingInitial, 240);
  assert.equal(sUltra.jinInitial, 840);

  // ADR-044 方案 A：四波次总编制 1,840 @ 1.0x（骑兵占 52.2% >= 50%）且全生成点不落深水
  const allJinSpecs = [...INITIAL_JIN_SQUADS, ...REINFORCEMENT_WAVES.map((w) => w.spec)];
  const totalJin1x = allJinSpecs.reduce((sum, sp) => sum + sp.count, 0);
  const cavJin1x = allJinSpecs
    .filter((sp) => sp.unitType === 'laterjin_cavalry')
    .reduce((sum, sp) => sum + sp.count, 0);
  assert.equal(totalJin1x, 1840);
  assert.ok(cavJin1x / totalJin1x >= 0.5, `Expected Later Jin cavalry >= 50%, got ${cavJin1x}/${totalJin1x}`);
  for (const sp of allJinSpecs) {
    assert.equal(isDeepWater(sp.spawnX, sp.spawnZ), false, `${sp.id} spawn in deepWater`);
  }
});

test('Later Jin cavalry performs mobile left-arc archery with upperYawRad twist and switches to saber under ADR-033 speed cap', () => {
  const trainClient = new SyncSimulationClient(0.5, 'training', 0.05);
  trainClient.setPaused(false);
  trainClient.selectAllMingSquads();
  trainClient.issueCommand('HOLD_FORMATION');

  let observedCavVolleys = 0;
  let observedMovingTwist = false;
  let observedSaberMode = false;
  let observedSaberAnim = false;
  let observedRichMeleeEvent = false;
  let observedTypedDownEvent = false;
  let prevPos = new Map<string, { x: number; z: number }>();

  for (let step = 0; step < Math.ceil(45 / 0.05); step++) {
    trainClient.tick(0.05, 1);
    const evs: BattleEvent[] = [];
    trainClient.drainEvents(evs);
    for (const ev of evs) {
      if (ev.type === 'arrow_volley' && ev.squadId === 'train-jin-cav') {
        observedCavVolleys += 1;
      } else if (ev.type === 'melee_clash') {
        assert.ok(ev.unitType !== undefined && Number.isFinite(ev.facing ?? NaN));
        observedRichMeleeEvent = true;
      } else if (ev.type === 'soldier_down') {
        assert.ok(ev.unitType !== undefined);
        observedTypedDownEvent = true;
      }
    }

    if (step === Math.floor(24 / 0.05)) {
      trainClient.selectAllMingSquads();
      trainClient.issueCommand('ATTACK');
    }

    const st = trainClient.getFullState();
    const nextPos = new Map<string, { x: number; z: number }>();
    for (const s of st.soldiers) {
      assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z));
      if (!s.alive) continue;
      assert.equal(isDeepWater(s.x, s.z), false);
      if (s.unitType !== 'laterjin_cavalry') continue;

      assert.ok(s.speedRatio * 3.7 <= 6.21, `training speedRatio*3.7 exceeded 6.2: ${s.speedRatio * 3.7}`);
      const prev = prevPos.get(s.id);
      if (prev && s.hitRecoil < 0.05 && !s.hitFlash) {
        const dispSpeed = Math.hypot(s.x - prev.x, s.z - prev.z) / 0.05;
        assert.ok(dispSpeed <= 6.25, `training step speed exceeded 6.25: ${dispSpeed}`);
      }
      nextPos.set(s.id, { x: s.x, z: s.z });

      if ((s.weaponState ?? 0) === 0 && s.speedRatio > 0.2 && Math.abs(s.upperYawRad ?? 0) > 0.35) {
        observedMovingTwist = true;
      }
      if ((s.weaponState ?? 0) === 1) {
        observedSaberMode = true;
      }
      if (s.anim === 'draw_saber' || s.anim === 'charge' || s.anim === 'melee') {
        observedSaberAnim = true;
      }
    }
    prevPos = nextPos;
  }

  assert.ok(observedCavVolleys >= 1, 'Expected training laterjin_cavalry to fire mobile arrow volleys');
  assert.ok(observedMovingTwist, 'Expected moving laterjin_cavalry with bow to exhibit upperYawRad twist');
  assert.ok(observedSaberMode, 'Expected laterjin_cavalry to draw saber (weaponState === 1)');
  assert.ok(observedSaberAnim, 'Expected laterjin_cavalry to enter saber draw/charge/melee anim');
  assert.ok(observedRichMeleeEvent, 'Expected melee_clash events to carry V2.2 unitType & facing metadata');
  assert.ok(observedTypedDownEvent, 'Expected soldier_down events to carry V2.2 unitType metadata');

  const sarhuClient = new SyncSimulationClient(0.5, 'sarhu', 0.05);
  sarhuClient.setPaused(false);
  sarhuClient.selectAllMingSquads();
  sarhuClient.issueCommand('HOLD_FORMATION');

  let sarhuCavVolleys = 0;
  let sarhuMovingTwist = false;
  let prevSarhuPos = new Map<string, { x: number; z: number }>();

  for (let step = 0; step < Math.ceil(50 / 0.05); step++) {
    sarhuClient.tick(0.05, 1);
    const evs: BattleEvent[] = [];
    sarhuClient.drainEvents(evs);
    for (const ev of evs) {
      if (ev.type === 'arrow_volley' && ev.squadId?.includes('cav')) {
        sarhuCavVolleys += 1;
      }
    }
    if (step % 4 === 0 || step === Math.ceil(50 / 0.05) - 1) {
      const st = sarhuClient.getFullState();
      const nextPos = new Map<string, { x: number; z: number }>();
      for (const s of st.soldiers) {
        assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z));
        if (!s.alive) continue;
        assert.equal(isDeepWater(s.x, s.z), false);
        if (s.unitType !== 'laterjin_cavalry') continue;
        assert.ok(s.speedRatio * 3.7 <= 6.21, `sarhu speedRatio*3.7 exceeded 6.2: ${s.speedRatio * 3.7}`);
        const prev = prevSarhuPos.get(s.id);
        if (prev && s.hitRecoil < 0.05 && !s.hitFlash) {
          const dispSpeed = Math.hypot(s.x - prev.x, s.z - prev.z) / 0.2;
          assert.ok(dispSpeed <= 6.25, `sarhu dispSpeed exceeded 6.25: ${dispSpeed}`);
        }
        nextPos.set(s.id, { x: s.x, z: s.z });
        if ((s.weaponState ?? 0) === 0 && s.speedRatio > 0.2 && Math.abs(s.upperYawRad ?? 0) > 0.35) {
          sarhuMovingTwist = true;
        }
      }
      prevSarhuPos = nextPos;
    }
  }

  assert.ok(sarhuCavVolleys >= 1 || sarhuMovingTwist, 'Expected sarhu laterjin_cavalry skirmish archery activity');
});

test('ADR-041: mixed line auto-layering, preserve-formation move, waypoints, attack-move, 3-rank matchlocks, tacticalFlags & wagon cover', () => {
  setActiveScenario('sarhu');
  invalidateTerrainCache();

  // 1. 混编自动分层拉阵：前排盾枪、二线火铳退后 ~9m、两翼骑兵
  const centers = [
    { x: 40, z: -10 },
    { x: 40, z: 0 },
    { x: 35, z: -4 },
    { x: 42, z: -16 },
    { x: 42, z: 16 },
  ];
  const types = [
    'ming_shield_guard',
    'ming_spearman',
    'ming_matchlock',
    'ming_cavalry',
    'ming_cavalry',
  ] as const;
  const layered = computeLineFormationTargets(
    centers,
    { x: 58, z: -18 },
    { x: 58, z: 18 },
    1.38,
    types,
  );
  assert.equal(layered.length, 5);
  // ADR-042 四层自动分层（向东 +X 面向）：盾(0m) > 枪(-6m) > 火铳(-14m)，两翼骑兵居外翼且退缩步阵后(-15m)
  assert.ok(layered[0].x > layered[1].x + 4.0, `Expected shield ahead of spear: ${layered[0].x} vs ${layered[1].x}`);
  assert.ok(layered[1].x > layered[2].x + 5.5, `Expected spear ahead of matchlock: ${layered[1].x} vs ${layered[2].x}`);
  assert.ok(layered[2].x < layered[0].x - 5.0, `Expected matchlock behind shield: ${layered[2].x} vs ${layered[0].x}`);
  assert.ok(layered[2].x < layered[1].x - 5.0, `Expected matchlock behind spear: ${layered[2].x} vs ${layered[1].x}`);
  assert.ok(layered[3].x < layered[0].x - 4.0 && layered[4].x < layered[0].x - 4.0, 'Expected wing cavalry behind front shield line');
  // 两翼骑兵应在横向两端
  const cavZs = [layered[3].z, layered[4].z].sort((a, b) => a - b);
  assert.ok(cavZs[0] < Math.min(layered[0].z, layered[1].z) - 4.0);
  assert.ok(cavZs[1] > Math.max(layered[0].z, layered[1].z) + 4.0);

  // 1b. ADR-042 开局纵深：演武校场仍为四层；萨尔浒改为先行+后继，前列盾仍在枪前，骑/铳不得超前刀盾
  {
    const sc = new SyncSimulationClient(0.5, 'training', 0.05);
    const van = sc.getMetaState().squads.filter((s) => s.faction === 'ming' && s.isVanguardPlayer);
    const proj = (ut: string) => van.filter((s) => s.unitType === ut).map((s) => s.centerX);
    const minShield = Math.min(...proj('ming_shield_guard'));
    const maxSpear = Math.max(...proj('ming_spearman'));
    const maxFire = Math.max(...proj('ming_matchlock'));
    const maxCav = Math.max(...proj('ming_cavalry'));
    assert.ok(minShield > maxSpear + 2.5, `training: expected shield ahead of spear (${minShield} vs ${maxSpear})`);
    assert.ok(maxSpear > maxFire + 4.0, `training: expected spear ahead of matchlock (${maxSpear} vs ${maxFire})`);
    assert.ok(maxCav < minShield - 3.0, `training: expected cavalry never ahead of shield (${maxCav} vs ${minShield})`);
  }
  {
    const sc = new SyncSimulationClient(0.5, 'sarhu', 0.05);
    const van = sc.getMetaState().squads.filter((s) => s.faction === 'ming' && s.isVanguardPlayer);
    const frontIds = new Set(['ming-shield-1', 'ming-shield-2', 'ming-spear-1', 'ming-spear-2']);
    const rearIds = new Set(['ming-spear-3', 'ming-fire-1', 'ming-fire-2', 'ming-cav-1', 'ming-cav-2']);
    const tOf = (s: { centerX: number; centerZ: number }) => sarhuOpeningT(s.centerX, s.centerZ);
    const front = van.filter((s) => frontIds.has(s.id));
    const rear = van.filter((s) => rearIds.has(s.id));
    assert.equal(front.length, 4);
    assert.equal(rear.length, 5);
    const shieldT = Math.min(
      ...front.filter((s) => s.unitType === 'ming_shield_guard').map(tOf),
    );
    const frontSpearT = Math.max(...front.filter((s) => s.unitType === 'ming_spearman').map(tOf));
    assert.ok(
      shieldT > frontSpearT + 2.5,
      `sarhu front: expected shield ahead of spear (${shieldT} vs ${frontSpearT})`,
    );
    for (const r of rear) {
      const gap = shieldT - tOf(r);
      assert.ok(
        gap >= 34 && gap <= 72,
        `sarhu rear ${r.id} expected 35–70m behind front shields, got ${gap.toFixed(1)}`,
      );
    }
    const maxCavT = Math.max(...van.filter((s) => s.unitType === 'ming_cavalry').map(tOf));
    const maxFireT = Math.max(...van.filter((s) => s.unitType === 'ming_matchlock').map(tOf));
    assert.ok(maxCavT < shieldT - 3.0, `sarhu: cavalry must not lead shields (${maxCavT} vs ${shieldT})`);
    assert.ok(maxFireT < shieldT - 3.0, `sarhu: matchlocks must not lead shields (${maxFireT} vs ${shieldT})`);
  }

  // 2. 锁阵整体平移保持相对偏移
  const preserved = computePreserveFormationTargets(
    [
      { x: 40, z: -6 },
      { x: 30, z: 6 },
    ],
    60,
    0,
  );
  assert.ok(preserved[0].x - preserved[1].x > 7.5);
  assert.ok(preserved[1].z - preserved[0].z > 8.5);

  // 3. 河西滞留重车掩体判定
  assert.equal(isInWagonCover(-50, 14), true);
  assert.equal(isInWagonCover(44, -4), false);

  // 4. 演武校场：三段击鸟铳 (<5s 开火)、路径点队列、推进接敌 & tacticalFlags 导出
  const train = new SyncSimulationClient(0.5, 'training', 0.05);
  train.setPaused(false);
  train.selectSquads(['train-fire'], false);
  train.issueMove(-20, 0, undefined, { attackMove: true });
  train.issueMove(-6, 0, undefined, { appendWaypoint: true });
  train.issueMove(10, 0, undefined, { appendWaypoint: true });

  const metaWithWp = train.getMetaState();
  const fireSqInit = metaWithWp.squads.find((s) => s.id === 'train-fire')!;
  assert.ok((fireSqInit.tacticalFlags & TACTICAL_FLAG.ATTACK_MOVE) !== 0);
  assert.equal(fireSqInit.waypoints.length, 2);

  // 推进接敌并检视鸟铳三段击（开局 fire 初始装填 0.95，停步后 0.5s 内首轮 + ~4s 后第二轮）
  let matchlockVolleys = 0;
  for (let i = 0; i < Math.ceil(14 / 0.05); i++) {
    train.tick(0.05, 1);
    const evs: BattleEvent[] = [];
    train.drainEvents(evs);
    for (const ev of evs) {
      if (ev.type === 'matchlock_volley') matchlockVolleys += 1;
    }
  }
  assert.ok(matchlockVolleys >= 2, `Expected >=2 3-rank matchlock volleys within 14s, got ${matchlockVolleys}`);

  const metaAfter = train.getMetaState();
  const spearSq = metaAfter.squads.find((s) => s.id === 'train-spear')!;
  assert.ok((spearSq.tacticalFlags & TACTICAL_FLAG.BRACED) !== 0);
  assert.ok(Number.isFinite(spearSq.fatigue) && spearSq.fatigue >= 0 && spearSq.fatigue <= 1);

  // 5. 萨尔浒半渡友军归建验证（护送或静待 ming-half-north 跨过交汇浅滩登岸东半岛）
  const sarhu = new SyncSimulationClient(0.5, 'sarhu', 0.05);
  sarhu.setPaused(false);
  for (let i = 0; i < Math.ceil(45 / 0.05); i++) {
    sarhu.tick(0.05, 1);
  }
  const sMeta = sarhu.getMetaState();
  const halfNorth = sMeta.squads.find((s) => s.id === 'ming-half-north')!;
  if (halfNorth.aliveCount >= 10 && halfNorth.centerX >= 30 && !halfNorth.inFord) {
    assert.equal(halfNorth.isVanguardPlayer, true);
  }
});

test('Sarhu opening vanguard depth, contact gap, delayed ambush and training spawn freeze', () => {
  setActiveScenario('training');
  invalidateTerrainCache();
  const train = new SyncSimulationClient(0.5, 'training', 0.05);
  const trainSq = train.getMetaState().squads;
  const trainShield = trainSq.find((s) => s.id === 'train-shield')!;
  assert.ok(Math.abs(trainShield.centerX + 20) < 1.5 && Math.abs(trainShield.centerZ) < 1.5);
  assert.equal(train.getMetaState().openingAmbushTriggered, false);

  setActiveScenario('sarhu');
  invalidateTerrainCache();
  const client = new SyncSimulationClient(0.5, 'sarhu', 0.05);
  const meta0 = client.getMetaState();

  const expected = [
    ['ming-shield-1', 'ming_shield_guard'],
    ['ming-shield-2', 'ming_shield_guard'],
    ['ming-spear-1', 'ming_spearman'],
    ['ming-spear-2', 'ming_spearman'],
    ['ming-spear-3', 'ming_spearman'],
    ['ming-fire-1', 'ming_matchlock'],
    ['ming-fire-2', 'ming_matchlock'],
    ['ming-cav-1', 'ming_cavalry'],
    ['ming-cav-2', 'ming_cavalry'],
  ] as const;
  const vanguard = meta0.squads.filter((s) => s.faction === 'ming' && s.isVanguardPlayer);
  assert.equal(vanguard.length, 9);
  for (const [id, unitType] of expected) {
    const sq = vanguard.find((s) => s.id === id);
    assert.ok(sq, `missing ${id}`);
    assert.equal(sq!.unitType, unitType);
    assert.equal(sq!.isVanguardPlayer, true);
    assert.equal(isDeepWater(sq!.centerX, sq!.centerZ), false);
    assert.equal(isTraversableTarget(sq!.centerX, sq!.centerZ), true);
  }

  const front = vanguard.filter((s) =>
    ['ming-shield-1', 'ming-shield-2', 'ming-spear-1', 'ming-spear-2'].includes(s.id),
  );
  const peninsulaJin = meta0.squads.filter((s) => OPENING_AMBUSH_JIN_IDS.includes(s.id));
  let minGap = Infinity;
  for (const f of front) {
    for (const j of peninsulaJin) {
      minGap = Math.min(minGap, Math.hypot(f.centerX - j.centerX, f.centerZ - j.centerZ));
    }
  }
  assert.ok(minGap >= 25, `t=0 front-to-Jin center gap ${minGap.toFixed(1)}m, expected >= 25`);

  assert.equal(meta0.openingAmbushTriggered, false);
  assert.equal(
    meta0.reports.some((r) => r.id === 'disp-dyn-vanguard-ambush'),
    false,
  );

  client.setPaused(false);
  for (let i = 0; i < Math.ceil(2 / 0.05); i++) client.tick(0.05, 1);
  const meta2 = client.getMetaState();
  assert.equal(meta2.openingAmbushTriggered, false);
  assert.ok(meta2.timeSec < SARHU_OPENING.ambushTimeSec);
  const earlySoldiers = client.getFullState().soldiers;
  const meleeCount = earlySoldiers.filter((s) => s.alive && s.inMelee).length;
  assert.equal(meleeCount, 0, `expected no melee at t≈2s, got ${meleeCount}`);

  for (let i = 0; i < Math.ceil(26 / 0.05); i++) {
    client.tick(0.05, 1);
    if (client.getMetaState().openingAmbushTriggered) break;
  }
  const metaAmbush = client.getMetaState();
  assert.equal(metaAmbush.openingAmbushTriggered, true);
  assert.ok(metaAmbush.timeSec >= 15 && metaAmbush.timeSec <= 40);
  const ambushReport = metaAmbush.reports.find((r) => r.id === 'disp-dyn-vanguard-ambush');
  assert.ok(ambushReport, 'expected 先行军遇袭 dispatch');
  assert.ok(ambushReport!.title.includes('【玩法改编】'));
  assert.equal(ambushReport!.theater, 'player');
  const jilinReport = metaAmbush.reports.find((r) => r.id === 'disp-020-flashpoint2');
  assert.equal(jilinReport, undefined, 'Jilin cliff dispatch must not fire at opening ambush');
  assert.ok(
    metaAmbush.reports.some((r) => r.theater === 'player'),
    'player-locale reports should exist at ambush',
  );
});
