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
  CLIFF_ROCK_SLOPE,
  COMBAT_MAIN_SLOPE,
  MAX_CAVALRY_SLOPE,
  MAX_INFANTRY_SLOPE,
  PASS_MASK,
  SARHU_CORRIDOR_SEGMENTS,
  SARHU_OPENING,
  TACTICAL_FLAG,
  TRAINING_WORLD,
  WORLD,
  getSarhuBakedTerrain,
  type BattleEvent,
  isDeepWater,
  isInRiverFord,
  isInWagonCover,
  isMidSlopeForUnit,
  sampleRiverSignedDist,
  sampleTerrainHeight,
  sampleTerrainPassMask,
  sampleTerrainSlope,
  sarhuOpeningT,
  setActiveScenario,
} from '../src/shared/contracts';
import {
  doesPathCrossRiver,
  getFortificationsForScenario,
  selectBestFriendlyFortForGarrison,
} from '../src/shared/fortifications';
import {
  INITIAL_JIN_SQUADS,
  OPENING_AMBUSH_JIN_IDS,
  REINFORCEMENT_WAVES,
} from '../src/sim/aiController';
import {
  assignMatchlockRankBands,
  evaluateSquadLosState,
  evaluateSquadScreenState,
  getMatchlockLosOutputMultiplier,
  type DoctrineSquadView,
} from '../src/sim/combatDoctrine';
import {
  DOCTRINE_GEOMETRY_TUNING,
  FORD_STALL_TUNING,
  MATCHLOCK_TUNING,
  MING_ARCHER_TUNING,
  SCREEN_TUNING,
} from '../src/sim/combatTuning';
import {
  computeLineFormationTargets,
  computePreserveFormationTargets,
  computeTerrainSpeedFactor,
  invalidateTerrainCache,
  isTraversableTarget,
  resolveOrderLine,
  resolveOrderPoint,
  resolvePalisadeCollision,
} from '../src/sim/formations';
import { BattleSimulation } from '../src/sim/simulation';
import { UNIT_PROFILES } from '../src/sim/unitProfiles';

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
    assert.ok(Math.abs(buf.floats[fBase] - Math.fround(s.x)) < 1e-5);
    assert.ok(Math.abs(buf.floats[fBase + 1] - Math.fround(s.y)) < 1e-5);
    assert.ok(Math.abs(buf.floats[fBase + 2] - Math.fround(s.z)) < 1e-5);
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
  assert.equal(t1.mingInitial, 200);
  assert.equal(t1.jinInitial, 220);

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
    const isCav = sp.unitType === 'laterjin_cavalry';
    assert.equal(
      isTraversableTarget(sp.spawnX, sp.spawnZ, isCav),
      true,
      `${sp.id} spawn (${sp.spawnX},${sp.spawnZ}) must be traversable for ${sp.unitType}`,
    );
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

  // 1. 混编自动分层拉阵：前排盾枪、二线火铳退后、两翼骑兵（960m 东半岛台地开阔坐标）
  const vx = WORLD.vanguardCenter.x;
  const vz = WORLD.vanguardCenter.z;
  const centers = [
    { x: vx, z: vz - 10 },
    { x: vx, z: vz },
    { x: vx - 6, z: vz - 4 },
    { x: vx + 2, z: vz - 16 },
    { x: vx + 2, z: vz + 16 },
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
    { x: vx + 24, z: vz - 18 },
    { x: vx + 24, z: vz + 18 },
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
    const rearIds = new Set([
      'ming-spear-3',
      'ming-fire-1',
      'ming-fire-2',
      'ming-arch-1',
      'ming-arch-2',
      'ming-cav-1',
      'ming-cav-2',
    ]);
    const tOf = (s: { centerX: number; centerZ: number }) => sarhuOpeningT(s.centerX, s.centerZ);
    const front = van.filter((s) => frontIds.has(s.id));
    const rear = van.filter((s) => rearIds.has(s.id));
    assert.equal(front.length, 4);
    assert.equal(rear.length, 7);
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
        gap >= 55 && gap <= 95,
        `sarhu 960m rear ${r.id} expected 55–95m behind front shields, got ${gap.toFixed(1)}`,
      );
    }
    const maxCavT = Math.max(...van.filter((s) => s.unitType === 'ming_cavalry').map(tOf));
    const maxFireT = Math.max(...van.filter((s) => s.unitType === 'ming_matchlock').map(tOf));
    const maxArchT = Math.max(...van.filter((s) => s.unitType === 'ming_archer').map(tOf));
    assert.ok(maxCavT < shieldT - 3.0, `sarhu: cavalry must not lead shields (${maxCavT} vs ${shieldT})`);
    assert.ok(maxFireT < shieldT - 3.0, `sarhu: matchlocks must not lead shields (${maxFireT} vs ${shieldT})`);
    assert.ok(maxArchT < shieldT - 3.0, `sarhu: archers must not lead shields (${maxArchT} vs ${shieldT})`);
  }

  // 2. 锁阵整体平移保持相对偏移
  const preserved = computePreserveFormationTargets(
    [
      { x: vx, z: vz - 6 },
      { x: vx - 10, z: vz + 6 },
    ],
    vx + 20,
    vz,
  );
  assert.ok(preserved[0].x - preserved[1].x > 7.5);
  assert.ok(preserved[1].z - preserved[0].z > 8.5);

  // 3. 河西滞留重车掩体判定（960m 统一坐标）
  assert.equal(
    isInWagonCover(WORLD.strandedWagonsCenter.x, WORLD.strandedWagonsCenter.z),
    true,
  );
  assert.equal(isInWagonCover(WORLD.vanguardCenter.x, WORLD.vanguardCenter.z), false);

  // 4. 演武校场：分层轮放鸟铳 (<5s 开火)、路径点队列、推进接敌 & tacticalFlags 导出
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

  // 推进接敌并检视鸟铳分层轮放（开局 fire 初始装填 0.95，停步后 0.5s 内首轮 + ~3.6s 后第二轮）
  let matchlockVolleys = 0;
  for (let i = 0; i < Math.ceil(14 / 0.05); i++) {
    train.tick(0.05, 1);
    const evs: BattleEvent[] = [];
    train.drainEvents(evs);
    for (const ev of evs) {
      if (ev.type === 'matchlock_volley') matchlockVolleys += 1;
    }
  }
  assert.ok(matchlockVolleys >= 2, `Expected >=2 staggered matchlock volleys within 14s, got ${matchlockVolleys}`);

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
  if (
    halfNorth.aliveCount >= 10 &&
    halfNorth.centerX >= SARHU_OPENING.halfCrossingRescueMinX &&
    !halfNorth.inFord
  ) {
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
    ['ming-arch-1', 'ming_archer'],
    ['ming-arch-2', 'ming_archer'],
    ['ming-cav-1', 'ming_cavalry'],
    ['ming-cav-2', 'ming_cavalry'],
  ] as const;
  const vanguard = meta0.squads.filter((s) => s.faction === 'ming' && s.isVanguardPlayer);
  assert.equal(vanguard.length, 11);
  for (const [id, unitType] of expected) {
    const sq = vanguard.find((s) => s.id === id);
    assert.ok(sq, `missing ${id}`);
    assert.equal(sq!.unitType, unitType);
    assert.equal(sq!.isVanguardPlayer, true);
    assert.equal(isDeepWater(sq!.centerX, sq!.centerZ), false);
    assert.equal(isTraversableTarget(sq!.centerX, sq!.centerZ, sq!.isCavalry), true);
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

test('Phase 1: 960m baked 512x512 terrain, infantry >24deg & cavalry >20deg hard slope redline, mid-slope slowdown, downhill-only push & order truncation', () => {
  setActiveScenario('sarhu');
  invalidateTerrainCache();

  // 1. 960m 工程网格与 512x512 烘焙高度图/双通行掩码校验
  assert.equal(WORLD.size, 960);
  assert.equal(WORLD.half, 480);
  assert.equal(WORLD.renderSpan, 1020);
  assert.equal(WORLD.corridorHalfZ, 360);

  const baked = getSarhuBakedTerrain();
  assert.equal(baked.gridSize, 512);
  assert.equal(baked.heights.length, 512 * 512);
  assert.equal(baked.slopes.length, 512 * 512);
  assert.equal(baked.passMask.length, 512 * 512);

  // 五段纵深白盒地标全部位于可通行缓坡（≤ 16°）
  assert.equal(SARHU_CORRIDOR_SEGMENTS.length, 5);
  for (const seg of SARHU_CORRIDOR_SEGMENTS) {
    assert.equal(isDeepWater(seg.center.x, seg.center.z), false, `${seg.id} in deep water`);
    assert.equal(isTraversableTarget(seg.center.x, seg.center.z, false), true, `${seg.id} infantry blocked`);
    assert.equal(isTraversableTarget(seg.center.x, seg.center.z, true), true, `${seg.id} cavalry blocked`);
    const s = sampleTerrainSlope(seg.center.x, seg.center.z);
    assert.ok(s <= 0.29, `${seg.id} slope ${s.toFixed(3)} exceeds 16deg main combat slope`);
  }

  // 2. 检索真实地图上的 >24° 崖壁（吉林崖/外围断崖）、20°–24° 中坡（步通骑禁）与 ≥32° 岩壁
  let foundInfantryBlockedCliff: { x: number; z: number; slope: number } | null = null;
  let foundCavOnlyBlockedMidSlope: { x: number; z: number; slope: number } | null = null;
  let foundRockCliff32: { x: number; z: number; slope: number } | null = null;

  for (let z = -430; z <= 430; z += 4) {
    for (let x = -430; x <= 430; x += 4) {
      if (isDeepWater(x, z)) continue;
      const sl = sampleTerrainSlope(x, z);
      const mask = sampleTerrainPassMask(x, z);
      if (!foundRockCliff32 && sl >= CLIFF_ROCK_SLOPE && Math.hypot(x - WORLD.jilinCliffCenter.x, z - WORLD.jilinCliffCenter.z) < WORLD.jilinCliffRadius + 15) {
        foundRockCliff32 = { x, z, slope: sl };
        assert.ok((mask & PASS_MASK.CLIFF_ROCK) !== 0, 'Jilin cliff >=32deg must set CLIFF_ROCK mask');
      }
      if (!foundInfantryBlockedCliff && sl > MAX_INFANTRY_SLOPE + 0.05) {
        foundInfantryBlockedCliff = { x, z, slope: sl };
      }
      if (
        !foundCavOnlyBlockedMidSlope &&
        sl > MAX_CAVALRY_SLOPE + 0.01 &&
        sl <= MAX_INFANTRY_SLOPE - 0.008 &&
        (mask & PASS_MASK.INFANTRY) !== 0 &&
        (mask & PASS_MASK.CAVALRY) === 0
      ) {
        foundCavOnlyBlockedMidSlope = { x, z, slope: sl };
      }
    }
  }

  assert.ok(foundRockCliff32, 'Expected >=32deg rock cliff around Jilin Cliff landmark');
  assert.ok(foundInfantryBlockedCliff, 'Expected >24deg hard-impassable cliff on 960m map');
  assert.ok(foundCavOnlyBlockedMidSlope, 'Expected 20deg-24deg flank slope passable by infantry but blocked for cavalry');

  // 3. 步兵 >24° 硬不可通行 & 骑兵 >20° 硬不可通行严格验证
  assert.equal(
    isTraversableTarget(foundInfantryBlockedCliff!.x, foundInfantryBlockedCliff!.z, false),
    false,
    'Infantry must NOT traverse >24deg slope',
  );
  assert.equal(
    isTraversableTarget(foundInfantryBlockedCliff!.x, foundInfantryBlockedCliff!.z, true),
    false,
    'Cavalry must NOT traverse >24deg slope',
  );
  assert.equal(
    isTraversableTarget(foundCavOnlyBlockedMidSlope!.x, foundCavOnlyBlockedMidSlope!.z, false),
    true,
    'Infantry should traverse 20deg-24deg mid-slope (slowed, no charge)',
  );
  assert.equal(
    isTraversableTarget(foundCavOnlyBlockedMidSlope!.x, foundCavOnlyBlockedMidSlope!.z, true),
    false,
    'Cavalry must NOT traverse >20deg slope',
  );

  // 4. 中坡减速判定（高于可作战主坡面 15°，低于硬不可通行）
  assert.equal(isMidSlopeForUnit(COMBAT_MAIN_SLOPE + 0.05, false), true);
  assert.equal(isMidSlopeForUnit(COMBAT_MAIN_SLOPE + 0.05, true), true);
  const flatInfSpd = computeTerrainSpeedFactor(0, 0, 0.05, false, false, 'ming', 'ming_spearman');
  const midInfSpd = computeTerrainSpeedFactor(0, 0, 0.4, false, false, 'ming', 'ming_spearman');
  assert.ok(midInfSpd < flatInfSpd * 0.72, `Expected mid-slope infantry slowdown: ${midInfSpd} vs ${flatInfSpd}`);
  const flatCavSpd = computeTerrainSpeedFactor(0, 0, 0.05, false, false, 'ming', 'ming_cavalry');
  const midCavSpd = computeTerrainSpeedFactor(0, 0, 0.34, false, false, 'ming', 'ming_cavalry');
  assert.ok(midCavSpd < flatCavSpd * 0.65, `Expected mid-slope cavalry slowdown: ${midCavSpd} vs ${flatCavSpd}`);

  // 5. 推挤防翻越悬崖 & 仅允许下坡滑出
  const cliffPt = foundRockCliff32!;
  const cliffH = sampleTerrainHeight(cliffPt.x, cliffPt.z);
  // 试图向吉林崖高处推挤：高度不得上升
  const toTopX = WORLD.jilinCliffCenter.x - cliffPt.x;
  const toTopZ = WORLD.jilinCliffCenter.z - cliffPt.z;
  const toTopLen = Math.hypot(toTopX, toTopZ) || 1;
  const pushedInf = resolvePalisadeCollision(
    cliffPt.x + (toTopX / toTopLen) * 1.5,
    cliffPt.z + (toTopZ / toTopLen) * 1.5,
    cliffPt.x,
    cliffPt.z,
    0.22,
    false,
  );
  assert.ok(
    sampleTerrainHeight(pushedInf.x, pushedInf.z) <= cliffH + 1e-3,
    'Pushing on impassable cliff must never climb uphill',
  );

  // 骑兵从可通行区试图冲入 >20° 陡坡：被阻挡不得进入不可通行区
  const cavBlocked = foundCavOnlyBlockedMidSlope!;
  const cavSafeNear = resolveOrderPoint(cavBlocked.x, cavBlocked.z, true);
  assert.equal(cavSafeNear.truncated, true);
  assert.equal(isTraversableTarget(cavSafeNear.point.x, cavSafeNear.point.z, true), true);

  // 6. 右键单点与拖线碰到吉林崖断崖必须截断并吸附到最近可通行点
  const cliffOrder = resolveOrderPoint(WORLD.jilinCliffCenter.x, WORLD.jilinCliffCenter.z, false);
  assert.equal(cliffOrder.truncated, true, 'Right-clicking Jilin cliff landmark must truncate and snap');
  // 吉林崖顶外围被 ≥32° 崖壁包围，拖线从高地穿过崖壁必被截断
  const dragIntoCliff = resolveOrderLine(
    { x: WORLD.highlandCenter.x, z: WORLD.highlandCenter.z },
    { x: WORLD.jilinCliffCenter.x, z: WORLD.jilinCliffCenter.z },
    false,
  );
  assert.equal(dragIntoCliff.truncated, true, 'Dragging formation line across Jilin cliff must truncate');
  assert.equal(
    isTraversableTarget(dragIntoCliff.validEnd.x, dragIntoCliff.validEnd.z, false),
    true,
    'Truncated line validEnd must remain traversable',
  );
  assert.equal(
    isTraversableTarget(cliffOrder.point.x, cliffOrder.point.z, false),
    true,
    'Snapped order point must be traversable',
  );
});

test('Phase 1: Training ground regression freeze (size, key points, procedural terrain & no rivers)', () => {
  setActiveScenario('sarhu');
  invalidateTerrainCache();
  const sarhuOriginH = sampleTerrainHeight(0, 0);

  setActiveScenario('training');
  invalidateTerrainCache();

  // 训练场关键尺寸与点位未漂移
  assert.equal(TRAINING_WORLD.playableHalfX, 100);
  assert.equal(TRAINING_WORLD.playableHalfZ, 78);
  assert.equal(TRAINING_WORLD.minimapHalf, 100);
  assert.deepEqual(TRAINING_WORLD.mingBaseCenter, { x: -58, z: 0 });
  assert.deepEqual(TRAINING_WORLD.mingSpawnCenter, { x: -26, z: 0 });
  assert.deepEqual(TRAINING_WORLD.enemyCampCenter, { x: 52, z: 0 });

  // 训练场继续走原程序化地形，无河道阻隔
  assert.equal(sampleRiverSignedDist(0, 0), 999);
  assert.equal(isDeepWater(0, 0), false);
  const trainCenterH = sampleTerrainHeight(0, 0);
  const trainBaseH = sampleTerrainHeight(TRAINING_WORLD.mingBaseCenter.x, TRAINING_WORLD.mingBaseCenter.z);
  const trainCampH = sampleTerrainHeight(TRAINING_WORLD.enemyCampCenter.x, TRAINING_WORLD.enemyCampCenter.z);
  assert.ok(trainCenterH >= 3.5 && trainCenterH <= 4.8, `training (0,0) height drifted: ${trainCenterH}`);
  assert.ok(trainBaseH >= 4.8 && trainBaseH <= 5.6, `training base height drifted: ${trainBaseH}`);
  assert.ok(trainCampH >= 5.0 && trainCampH <= 6.0, `training camp height drifted: ${trainCampH}`);

  // 切回 sarhu 再切回 training 保证两端互不污染
  setActiveScenario('sarhu');
  assert.ok(Math.abs(sampleTerrainHeight(0, 0) - sarhuOriginH) < 1e-6);
  setActiveScenario('training');
  assert.ok(Math.abs(sampleTerrainHeight(0, 0) - trainCenterH) < 1e-6);
});

test('Doctrine Test 2: matchlock LOS occlusion (OBSTRUCTED vs flank/highland CLEAR >=50% output diff) and archer arc bypass', () => {
  // 1. 营级射界纯函数判定：密阵正挡 OBSTRUCTED vs 翼侧 CLEAR vs 高地 Δh >= 1.8m CLEAR vs 步弓曲射 CLEAR
  const makeDocSq = (
    overrides: Partial<DoctrineSquadView> &
      Pick<DoctrineSquadView, 'id' | 'faction' | 'unitType' | 'centerX' | 'centerZ'>,
  ): DoctrineSquadView => ({
    centerY: 5.0,
    facing: Math.PI * 0.5,
    aliveCount: 40,
    formationShape: 'dense',
    orderState: 'STEADY',
    isCavalry: false,
    evacuated: false,
    isAmbient: false,
    ...overrides,
  });

  const enemy = makeDocSq({
    id: 'jin-target',
    faction: 'laterjin',
    unitType: 'laterjin_heavy_melee',
    centerX: 20,
    centerZ: 0,
    facing: -Math.PI * 0.5,
  });
  const frontShield = makeDocSq({
    id: 'ming-front',
    faction: 'ming',
    unitType: 'ming_shield_guard',
    centerX: 0,
    centerZ: 0,
    formationShape: 'dense',
  });
  const matchlockBlocked = makeDocSq({
    id: 'ming-gun',
    faction: 'ming',
    unitType: 'ming_matchlock',
    centerX: -14,
    centerZ: 0,
    centerY: 5.0,
  });
  const matchlockFlank = makeDocSq({
    ...matchlockBlocked,
    centerZ: 14,
  });
  const matchlockHighland = makeDocSq({
    ...matchlockBlocked,
    centerY: 5.0 + DOCTRINE_GEOMETRY_TUNING.LOS_HEIGHT_ADVANTAGE_M,
  });
  const archerBehind = makeDocSq({
    id: 'ming-arch',
    faction: 'ming',
    unitType: 'ming_archer',
    centerX: -18,
    centerZ: 0,
    centerY: 5.0,
  });

  const losBlocked = evaluateSquadLosState(matchlockBlocked, enemy, [
    matchlockBlocked,
    frontShield,
    enemy,
  ]);
  const losFlank = evaluateSquadLosState(matchlockFlank, enemy, [
    matchlockFlank,
    frontShield,
    enemy,
  ]);
  const losHighland = evaluateSquadLosState(matchlockHighland, enemy, [
    matchlockHighland,
    frontShield,
    enemy,
  ]);
  const losArcher = evaluateSquadLosState(archerBehind, enemy, [
    archerBehind,
    frontShield,
    enemy,
  ]);

  assert.equal(losBlocked, 'OBSTRUCTED');
  assert.equal(losFlank, 'CLEAR');
  assert.equal(losHighland, 'CLEAR');
  assert.equal(losArcher, 'CLEAR');
  assert.equal(getMatchlockLosOutputMultiplier('OBSTRUCTED'), MATCHLOCK_TUNING.OBSTRUCTED_OUTPUT_MUL);
  assert.ok(
    MATCHLOCK_TUNING.OBSTRUCTED_OUTPUT_MUL <= 0.5,
    `OBSTRUCTED_OUTPUT_MUL must be <= 0.5, got ${MATCHLOCK_TUNING.OBSTRUCTED_OUTPUT_MUL}`,
  );

  // 2. 真实仿真对比：平地被己方密阵刀盾正挡 vs 移出侧翼，鸟铳有效射击/输出差 >= 50%，步弓全程不受阻持续曲射
  const runLosScenario = (flankClear: boolean) => {
    setActiveScenario('training');
    invalidateTerrainCache();
    const client = new SyncSimulationClient(0.5, 'training', 0.05);
    client.setPaused(false);
    // 将长枪、骑兵与车营炮车移离射击通道，确保仅考察 train-shield 对 train-fire / train-arch 的遮挡
    client.selectSquads(['train-spear'], false);
    client.issueMove(-45, -36);
    client.selectSquads(['train-cav'], false);
    client.issueMove(-45, 36);
    client.selectSquads(['train-wagon'], false);
    client.toggleFireAtWill();
    client.issueMove(-74, 44);

    // 刀盾停在 (4, 0) 密阵正挡或侧移至 (4, -22) 留出射击通道
    client.selectSquads(['train-shield'], false);
    client.setFormationShape('dense');
    client.issueMove(4, flankClear ? -22 : 0);

    // 鸟铳停在 (-8, 0) 对齐东方敌军，步弓停在 (-12, 0) 隔前排曲射
    client.selectSquads(['train-fire'], false);
    client.issueMove(-8, 0);
    client.selectSquads(['train-arch'], false);
    client.issueMove(-12, 0);

    // 先推进 8s 让部队到位就位，再统计随后 16s 的射界与输出
    for (let i = 0; i < Math.ceil(8 / 0.05); i++) {
      client.tick(0.05, 1);
      const discard: BattleEvent[] = [];
      client.drainEvents(discard);
    }

    let matchlockShots = 0;
    let archerVolleys = 0;
    let sawObstructed = false;
    let sawClear = false;
    let archerEverObstructed = false;

    for (let i = 0; i < Math.ceil(16 / 0.05); i++) {
      client.tick(0.05, 1);
      const evs: BattleEvent[] = [];
      client.drainEvents(evs);
      for (const ev of evs) {
        if (ev.type === 'matchlock_volley' && ev.squadId === 'train-fire') {
          matchlockShots += ev.count;
        } else if (ev.type === 'arrow_volley' && ev.squadId === 'train-arch') {
          archerVolleys += 1;
          assert.equal(ev.fireMode, 'ARC_FIRE');
        }
      }
      if (i % 5 === 0) {
        const meta = client.getMetaState();
        const fireSq = meta.squads.find((s) => s.id === 'train-fire')!;
        const archSq = meta.squads.find((s) => s.id === 'train-arch')!;
        if (fireSq.losState === 'OBSTRUCTED') sawObstructed = true;
        if (fireSq.losState === 'CLEAR') sawClear = true;
        if (archSq.losState === 'OBSTRUCTED') archerEverObstructed = true;
      }
    }

    const endMeta = client.getMetaState();
    const archEnd = endMeta.squads.find((s) => s.id === 'train-arch')!;
    return {
      matchlockShots,
      archerVolleys,
      sawObstructed,
      sawClear,
      archerEverObstructed,
      archerQuiver: archEnd.quiverRatio,
    };
  };

  const blockedRun = runLosScenario(false);
  const clearRun = runLosScenario(true);

  assert.equal(blockedRun.sawObstructed, true, 'Expected train-fire to enter OBSTRUCTED behind dense shield');
  assert.equal(clearRun.sawClear, true, 'Expected train-fire to achieve CLEAR on open flank');
  assert.ok(clearRun.matchlockShots > 0, 'Expected clear-flank matchlock to fire shots');
  assert.ok(
    blockedRun.matchlockShots <= clearRun.matchlockShots * 0.5,
    `Expected OBSTRUCTED matchlock output <= 50% of CLEAR: blocked=${blockedRun.matchlockShots} vs clear=${clearRun.matchlockShots}`,
  );
  assert.equal(blockedRun.archerEverObstructed, false, 'ming_archer must never become OBSTRUCTED by frontline allies');
  assert.ok(blockedRun.archerVolleys >= 3, `Expected ming_archer to sustain arc volleys behind shield, got ${blockedRun.archerVolleys}`);
  assert.ok(blockedRun.archerQuiver < 1.0, `Expected ming_archer quiverRatio to decrease, got ${blockedRun.archerQuiver}`);
});

test('Doctrine Test 3: matchlock vs archer tactical division (heavy armor AP & morale shock vs behind-line arc sustainability)', () => {
  // 1. 静态数值与 combatTuning.ts 严格对齐断言
  assert.equal(UNIT_PROFILES.ming_archer.maxHp, MING_ARCHER_TUNING.MAX_HP);
  assert.equal(UNIT_PROFILES.ming_archer.armor, MING_ARCHER_TUNING.ARMOR);
  assert.equal(UNIT_PROFILES.ming_archer.moveSpeed, MING_ARCHER_TUNING.MOVE_SPEED);
  assert.equal(UNIT_PROFILES.ming_archer.rangedRange, MING_ARCHER_TUNING.RANGED_RANGE_M);
  assert.equal(UNIT_PROFILES.ming_archer.rangedMinRange, MING_ARCHER_TUNING.RANGED_MIN_RANGE_M);
  assert.equal(UNIT_PROFILES.ming_archer.rangedDamage, MING_ARCHER_TUNING.RANGED_DAMAGE);
  assert.equal(UNIT_PROFILES.ming_archer.armorPen, MING_ARCHER_TUNING.ARMOR_PEN);
  assert.equal(MING_ARCHER_TUNING.QUIVER_SIZE, 36);
  assert.equal(UNIT_PROFILES.ming_matchlock.armorPen, MATCHLOCK_TUNING.ARMOR_PEN);
  assert.ok(
    UNIT_PROFILES.ming_matchlock.armorPen > UNIT_PROFILES.ming_archer.armorPen * 2.5,
    'Matchlock armorPen must vastly exceed archer armorPen',
  );

  // 2. 真实仿真对比：相同射距打击寨门重步守卫（laterjin_heavy_melee，armor=34）
  const measureAgainstHeavy = (shooterId: 'train-fire' | 'train-arch') => {
    setActiveScenario('training');
    invalidateTerrainCache();
    const client = new SyncSimulationClient(0.5, 'training', 0.05);
    client.setPaused(false);
    // 将近战友军驻守北侧拦截敌骑且不与寨门重步混战，纯净测量单发远程对重甲伤害与士气震慑
    client.selectSquads(['train-shield'], false);
    client.issueMove(-2, -20);
    client.selectSquads(['train-spear'], false);
    client.issueMove(-8, -26);
    client.selectSquads(['train-cav'], false);
    client.issueMove(-14, -34);
    const otherRanged = shooterId === 'train-fire' ? 'train-arch' : 'train-fire';
    client.selectSquads([otherRanged], false);
    client.issueMove(-72, 42);
    client.selectSquads(['train-wagon'], false);
    client.toggleFireAtWill();
    client.issueMove(-74, 44);

    client.selectSquads([shooterId], false);
    if (shooterId === 'train-fire') {
      client.setFireMode('SALVO_FIRE');
    }
    client.toggleFireAtWill(); // 停火就位，防止预热行军提前消耗弹药或震慑靶队
    client.issueMove(6, 10);

    for (let i = 0; i < Math.ceil(22 / 0.05); i++) {
      client.tick(0.05, 1);
      const discard: BattleEvent[] = [];
      client.drainEvents(discard);
    }
    client.selectSquads(['train-shield', 'train-spear', 'train-cav'], false);
    client.issueCommand('HOLD_FORMATION');
    client.selectSquads([shooterId], false);
    client.toggleFireAtWill();
    client.issueAttackSquad('train-jin-gate');

    const beforeHeavy = client.getMetaState().squads.find((s) => s.id === 'train-jin-gate')!;
    const beforeHpTotal = client
      .getFullState()
      .soldiers.filter((s) => s.squadId === 'train-jin-gate' && s.alive)
      .reduce((sum, s) => sum + s.hpRatio * UNIT_PROFILES.laterjin_heavy_melee.maxHp * 0.56, 0);

    let totalShots = 0;
    let minHeavyMorale = beforeHeavy.morale;
    for (let i = 0; i < Math.ceil(16 / 0.05); i++) {
      client.tick(0.05, 1);
      const evs: BattleEvent[] = [];
      client.drainEvents(evs);
      for (const ev of evs) {
        if (ev.squadId === shooterId && (ev.type === 'matchlock_volley' || ev.type === 'arrow_volley')) {
          totalShots += ev.count;
        }
      }
      const curHeavy = client.getMetaState().squads.find((s) => s.id === 'train-jin-gate')!;
      if (curHeavy.morale < minHeavyMorale) minHeavyMorale = curHeavy.morale;
    }

    const afterHpTotal = client
      .getFullState()
      .soldiers.filter((s) => s.squadId === 'train-jin-gate' && s.alive)
      .reduce((sum, s) => sum + s.hpRatio * UNIT_PROFILES.laterjin_heavy_melee.maxHp * 0.56, 0);
    const dmgDealt = Math.max(0, beforeHpTotal - afterHpTotal);
    const moraleDrop = Math.max(0, beforeHeavy.morale - minHeavyMorale);
    const shooterMeta = client.getMetaState().squads.find((s) => s.id === shooterId)!;
    return {
      totalShots,
      dmgDealt,
      dmgPerShot: totalShots > 0 ? dmgDealt / totalShots : 0,
      moraleDropPerShot: totalShots > 0 ? moraleDrop / totalShots : 0,
      quiverRatio: shooterMeta.quiverRatio,
    };
  };

  const gunStats = measureAgainstHeavy('train-fire');
  const archStats = measureAgainstHeavy('train-arch');

  assert.ok(gunStats.totalShots > 0 && archStats.totalShots > 0, 'Both ranged units must fire at heavy target');
  assert.ok(
    gunStats.dmgPerShot > archStats.dmgPerShot * 2.0,
    `Expected matchlock dmg/shot against heavy armor > 2x archer: gun=${gunStats.dmgPerShot.toFixed(2)} vs arch=${archStats.dmgPerShot.toFixed(2)}`,
  );
  assert.ok(
    gunStats.moraleDropPerShot > archStats.moraleDropPerShot * 1.5,
    `Expected matchlock morale shock/shot against heavy armor > 1.5x archer: gun=${gunStats.moraleDropPerShot.toFixed(3)} vs arch=${archStats.moraleDropPerShot.toFixed(3)}`,
  );
  assert.ok(archStats.quiverRatio < 1.0, 'Expected ming_archer to consume real quiver arrows');

  // C9：校验步弓 3.2–7m 死区修复（敌军在 5.5m 内自动拔刀近战，无射不出也砍不到的死区）
  setActiveScenario('training');
  invalidateTerrainCache();
  const c9Sim = new BattleSimulation(undefined, 0.5, 'training');
  c9Sim.setPaused(false);
  const rawSquads = (c9Sim as unknown as {
    squads: Array<{
      id: string;
      centerX: number;
      centerZ: number;
      targetX: number;
      targetZ: number;
      command: string;
      members: Array<{
        alive: boolean;
        x: number;
        z: number;
        weaponState: 0 | 1;
        inMelee: boolean;
      }>;
    }>;
  }).squads;
  const archRaw = rawSquads.find((s) => s.id === 'train-arch')!;
  const jinGateRaw = rawSquads.find((s) => s.id === 'train-jin-gate')!;
  archRaw.centerX = 0;
  archRaw.centerZ = 20;
  archRaw.targetX = 0;
  archRaw.targetZ = 20;
  archRaw.command = 'HOLD_FORMATION';
  for (const m of archRaw.members) {
    m.x = 0;
    m.z = 20;
  }
  jinGateRaw.centerX = 5.5;
  jinGateRaw.centerZ = 20;
  jinGateRaw.targetX = 5.5;
  jinGateRaw.targetZ = 20;
  for (const m of jinGateRaw.members) {
    m.x = 5.5;
    m.z = 20;
  }
  for (let i = 0; i < 40; i++) c9Sim.stepOnly(0.05);
  const drewSaber = archRaw.members.some((m) => m.alive && m.weaponState === 1);
  assert.equal(drewSaber, true, 'C9: ming_archer must draw saber when enemy is within 5.5m (no 3.2–7m dead zone)');
});

test('Doctrine Test 4: matchlock RANK_FIRE (sticky depth-row waves + C2 cooldown & remnant fix) vs SALVO_FIRE', () => {
  // 1. 校验 assignMatchlockRankBands 按真实纵深横排划分前/中/后班次（非 i % 3 隔列点射）
  const grid: { x: number; z: number; alive: boolean; slotRank: number }[] = [];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 10; col++) {
      grid.push({ x: 10 - row * 2, z: (col - 4.5) * 1.2, alive: true, slotRank: 0 });
    }
  }
  const orderScratch: number[] = [];
  const projScratch: number[] = [];
  assignMatchlockRankBands(grid, Math.PI * 0.5, MATCHLOCK_TUNING.RANK_COUNT, orderScratch, projScratch);

  const avgXByRank = [0, 0, 0];
  const countByRank = [0, 0, 0];
  for (const m of grid) {
    avgXByRank[m.slotRank] += m.x;
    countByRank[m.slotRank] += 1;
  }
  assert.deepEqual(countByRank, [10, 10, 10]);
  assert.ok(avgXByRank[0] / 10 > avgXByRank[1] / 10 + 1.5);
  assert.ok(avgXByRank[1] / 10 > avgXByRank[2] / 10 + 1.5);

  // 2. 真实仿真对比：RANK_FIRE（平稳多班错峰）vs SALVO_FIRE（大峰值 + 长装填低谷）
  const recordCadence = (mode: 'RANK_FIRE' | 'SALVO_FIRE') => {
    setActiveScenario('training');
    invalidateTerrainCache();
    const client = new SyncSimulationClient(0.5, 'training', 0.05);
    client.setPaused(false);
    client.selectSquads(['train-shield'], false);
    client.issueMove(6, -12);
    client.selectSquads(['train-spear'], false);
    client.issueMove(0, -20);
    client.selectSquads(['train-cav'], false);
    client.issueMove(-4, -30);
    client.selectSquads(['train-arch'], false);
    client.issueMove(-68, 42);

    client.selectSquads(['train-fire'], false);
    client.setFireMode(mode);
    client.issueMove(4, 12);

    const volleys: Array<{ t: number; count: number; rankIndex?: number }> = [];
    for (let i = 0; i < Math.ceil(48 / 0.05); i++) {
      client.tick(0.05, 1);
      const t = client.getMetaState().timeSec;
      const evs: BattleEvent[] = [];
      client.drainEvents(evs);
      for (const ev of evs) {
        if (ev.type === 'matchlock_volley' && ev.squadId === 'train-fire') {
          volleys.push({ t, count: ev.count, rankIndex: ev.rankIndex });
        }
      }
    }
    return volleys;
  };

  const rankVolleys = recordCadence('RANK_FIRE');
  const salvoVolleys = recordCadence('SALVO_FIRE');

  assert.ok(
    rankVolleys.length >= 4,
    `Expected RANK_FIRE to emit >=4 staggered waves, got ${rankVolleys.length}`,
  );
  assert.ok(
    salvoVolleys.length >= 2,
    `Expected SALVO_FIRE to emit >=2 salvos, got ${salvoVolleys.length}`,
  );

  const distinctRanks = new Set(rankVolleys.map((v) => v.rankIndex));
  assert.ok(distinctRanks.size >= 3, `Expected RANK_FIRE to cycle all 3 depth ranks, saw ${[...distinctRanks]}`);

  const maxRankBurst = Math.max(...rankVolleys.map((v) => v.count));
  const firstSalvoPeak = salvoVolleys[0].count;
  assert.ok(
    firstSalvoPeak >= maxRankBurst * 2.0,
    `Expected SALVO_FIRE peak (${firstSalvoPeak}) >= 2x RANK_FIRE single-rank burst (${maxRankBurst})`,
  );

  const rankGap = rankVolleys[1].t - rankVolleys[0].t;
  const salvoGap = salvoVolleys[1].t - salvoVolleys[0].t;
  assert.ok(
    salvoGap > rankGap * 2.2 && salvoGap >= MATCHLOCK_TUNING.SALVO_RELOAD_SEC * 0.78,
    `Expected SALVO_FIRE reload trough (${salvoGap.toFixed(1)}s) >> RANK_FIRE gap (${rankGap.toFixed(1)}s)`,
  );

  // 3. C2 回归：残编 (<6 人) 在 RANK_FIRE 下不得绕过本班装填冷却导致 3 倍射速飙升
  setActiveScenario('training');
  invalidateTerrainCache();
  const remSim = new BattleSimulation(undefined, 0.5, 'training');
  remSim.setPaused(false);
  const remSquads = (remSim as unknown as {
    squads: Array<{
      id: string;
      centerX: number;
      centerZ: number;
      targetX: number;
      targetZ: number;
      ranksDirty: boolean;
      members: Array<{ alive: boolean; x: number; z: number; slotRank: number }>;
    }>;
  }).squads;
  const remFire = remSquads.find((s) => s.id === 'train-fire')!;
  remFire.members.forEach((m, idx) => {
    if (idx >= 4) m.alive = false;
    else {
      m.x = 6;
      m.z = 12 + idx * 1.1;
    }
  });
  remFire.centerX = 6;
  remFire.centerZ = 13.5;
  remFire.targetX = 6;
  remFire.targetZ = 13.5;
  remFire.ranksDirty = true;
  let remnantShots = 0;
  for (let i = 0; i < Math.ceil(16 / 0.05); i++) {
    remSim.stepOnly(0.05);
    const evs = remSim.getMetaStateWithoutSoldiers().events;
    for (const ev of evs) {
      if (ev.type === 'matchlock_volley' && ev.squadId === 'train-fire') {
        remnantShots += ev.count;
      }
    }
  }
  // 4 人在 16s 内即使按单人 ~9.6s 满装填最多射 2 轮 (=8 发)，绝不可能像旧 bug 那样每 3.6s 齐射 4 人 (=20 发)
  assert.ok(
    remnantShots <= 10,
    `C2: remnant <6 matchlock squad must not spike fire rate (expected <=10 shots in 16s, got ${remnantShots})`,
  );
});

test('Doctrine Test 5: calibrated SCREEN_BAND (with hysteresis & Sarhu opening) and SCREENED vs EXPOSED cavalry charge', () => {
  // 1. C1 校准后的掩护扇区几何判定与迟滞防抖校验
  assert.ok(
    DOCTRINE_GEOMETRY_TUNING.SCREEN_BAND_MIN_M <= 6.0,
    `SCREEN_BAND_MIN_M must cover 8m auto-layer spacing, got ${DOCTRINE_GEOMETRY_TUNING.SCREEN_BAND_MIN_M}`,
  );
  assert.ok(
    DOCTRINE_GEOMETRY_TUNING.SCREEN_BAND_MAX_M >= 94.0,
    `SCREEN_BAND_MAX_M must cover Sarhu opening 62–94m depth, got ${DOCTRINE_GEOMETRY_TUNING.SCREEN_BAND_MAX_M}`,
  );
  assert.equal(DOCTRINE_GEOMETRY_TUNING.SCREEN_HALF_ANGLE_DEG, 55.0);
  assert.equal(SCREEN_TUNING.SCREENED_MORALE_DECAY_MUL, 0.65);
  assert.equal(SCREEN_TUNING.EXPOSED_CAV_CHARGE_MORALE_MUL_MATCHLOCK, 1.8);
  assert.equal(SCREEN_TUNING.EXPOSED_CAV_CHARGE_MORALE_MUL_ARCHER, 1.5);

  const makeView = (
    overrides: Partial<DoctrineSquadView> &
      Pick<DoctrineSquadView, 'id' | 'faction' | 'unitType' | 'centerX' | 'centerZ'>,
  ): DoctrineSquadView => ({
    centerY: 5.0,
    facing: Math.PI * 0.5,
    aliveCount: 32,
    formationShape: 'line',
    orderState: 'STEADY',
    isCavalry: false,
    evacuated: false,
    isAmbient: false,
    ...overrides,
  });

  const gun = makeView({ id: 'gun', faction: 'ming', unitType: 'ming_matchlock', centerX: 0, centerZ: 0 });
  const jinCav = makeView({
    id: 'jcav',
    faction: 'laterjin',
    unitType: 'laterjin_cavalry',
    centerX: 120,
    centerZ: 0,
    isCavalry: true,
  });
  const spearClose = makeView({
    id: 'spear-close',
    faction: 'ming',
    unitType: 'ming_spearman',
    centerX: 8,
    centerZ: 1,
  });
  const spearSarhuDepth = makeView({
    id: 'spear-sarhu',
    faction: 'ming',
    unitType: 'ming_spearman',
    centerX: 72,
    centerZ: 4,
  });
  const spearTooFar = makeView({
    id: 'spear-far',
    faction: 'ming',
    unitType: 'ming_spearman',
    centerX: 108,
    centerZ: 0,
  });
  const spearBehind = makeView({
    id: 'spear-back',
    faction: 'ming',
    unitType: 'ming_spearman',
    centerX: -14,
    centerZ: 0,
  });

  assert.equal(evaluateSquadScreenState(gun, [gun, spearClose, jinCav]).screenState, 'SCREENED');
  assert.equal(evaluateSquadScreenState(gun, [gun, spearSarhuDepth, jinCav]).screenState, 'SCREENED');
  assert.equal(evaluateSquadScreenState(gun, [gun, spearTooFar, jinCav]).screenState, 'EXPOSED');
  assert.equal(evaluateSquadScreenState(gun, [gun, spearBehind, jinCav]).screenState, 'EXPOSED');

  // 迟滞校验：处于边界外扩缓冲带内的前排，当 prevScreenState === 'SCREENED' 时保持 SCREENED 不抖动
  const spearHyst = makeView({
    id: 'spear-hyst',
    faction: 'ming',
    unitType: 'ming_spearman',
    centerX: DOCTRINE_GEOMETRY_TUNING.SCREEN_BAND_MAX_M + 1.5,
    centerZ: 0,
  });
  assert.equal(
    evaluateSquadScreenState(gun, [gun, spearHyst, jinCav], 'SCREENED').screenState,
    'SCREENED',
  );
  assert.equal(
    evaluateSquadScreenState(gun, [gun, spearHyst, jinCav], 'EXPOSED').screenState,
    'EXPOSED',
  );

  // 萨尔浒默认开局不动：所有 4 支明军远程营（ming-fire-1/2, ming-arch-1/2）必须稳定判 SCREENED、无 EXPOSED_ALERT
  setActiveScenario('sarhu');
  invalidateTerrainCache();
  const openingClient = new SyncSimulationClient(0.5, 'sarhu', 0.05);
  openingClient.setPaused(false);
  for (let i = 0; i < 20; i++) openingClient.tick(0.05, 1);
  const openingMeta = openingClient.getMetaState();
  for (const id of ['ming-fire-1', 'ming-fire-2', 'ming-arch-1', 'ming-arch-2']) {
    const sq = openingMeta.squads.find((s) => s.id === id)!;
    assert.equal(sq.screenState, 'SCREENED', `Sarhu opening ${id} must be SCREENED, got ${sq.screenState}`);
    assert.equal(
      (sq.tacticalFlags & TACTICAL_FLAG.EXPOSED_ALERT) !== 0,
      false,
      `Sarhu opening ${id} must not trigger EXPOSED_ALERT`,
    );
  }

  // 2. 真实仿真对比：同等敌骑冲击下，EXPOSED 孤立鸟铳营比 SCREENED 有前排护阵营士气崩溃显著更快
  const runCavChargeTrial = (withScreen: boolean) => {
    setActiveScenario('training');
    invalidateTerrainCache();
    const client = new SyncSimulationClient(0.5, 'training', 0.05);
    client.setPaused(false);
    client.selectSquads(['train-arch', 'train-wagon'], false);
    client.issueMove(-74, 44);

    client.selectSquads(['train-fire'], false);
    client.toggleFireAtWill();
    client.issueMove(-2, 0);

    if (withScreen) {
      client.selectSquads(['train-spear'], false);
      client.setFormationShape('dense');
      client.issueMove(-16, 6);
      client.selectSquads(['train-shield'], false);
      client.setFormationShape('dense');
      client.issueMove(10, 0);
      client.selectSquads(['train-cav'], false);
      client.issueMove(-4, -14);
    } else {
      for (const id of ['train-spear', 'train-shield', 'train-cav']) {
        client.selectSquads([id], false);
        client.issueMove(-74, 44);
      }
    }

    let sawExpectedScreenState = false;
    let firstRoutSec: number | null = null;
    let minFireMorale = 100;

    for (let i = 0; i < Math.ceil(65 / 0.05); i++) {
      client.tick(0.05, 1);
      if (i % 5 === 0) {
        const meta = client.getMetaState();
        const fireSq = meta.squads.find((s) => s.id === 'train-fire')!;
        if (meta.timeSec >= 18 && meta.timeSec <= 40) {
          if (withScreen && fireSq.screenState === 'SCREENED') sawExpectedScreenState = true;
          if (!withScreen && fireSq.screenState === 'EXPOSED') sawExpectedScreenState = true;
        }
        if (fireSq.morale < minFireMorale) minFireMorale = fireSq.morale;
        if (firstRoutSec === null && (fireSq.orderState === 'ROUTED' || fireSq.morale <= 22)) {
          firstRoutSec = meta.timeSec;
        }
      }
    }

    const endFire = client.getMetaState().squads.find((s) => s.id === 'train-fire')!;
    return {
      sawExpectedScreenState,
      firstRoutSec,
      minFireMorale,
      endMorale: endFire.morale,
      endAlive: endFire.aliveCount,
    };
  };

  const exposedTrial = runCavChargeTrial(false);
  const screenedTrial = runCavChargeTrial(true);

  assert.equal(exposedTrial.sawExpectedScreenState, true, 'Expected isolated train-fire to enter EXPOSED');
  assert.equal(screenedTrial.sawExpectedScreenState, true, 'Expected spear-covered train-fire to enter SCREENED');
  assert.ok(
    exposedTrial.firstRoutSec !== null,
    `Expected EXPOSED matchlock to rout under unscreened cavalry charge (minMorale=${exposedTrial.minFireMorale.toFixed(1)})`,
  );
  assert.ok(
    screenedTrial.minFireMorale > exposedTrial.minFireMorale + 20 &&
      (screenedTrial.firstRoutSec === null || screenedTrial.firstRoutSec > exposedTrial.firstRoutSec! + 8),
    `Expected SCREENED matchlock to hold morale far better than EXPOSED: screened(min=${screenedTrial.minFireMorale.toFixed(1)}, rout=${screenedTrial.firstRoutSec}) vs exposed(min=${exposedTrial.minFireMorale.toFixed(1)}, rout=${exposedTrial.firstRoutSec})`,
  );
});

test('S1 Regression: evacuation settlement triggers EVACUATED_PARTIAL when >=30% evacuated and remaining active squads are withdrawing, but NOT while frontline is still fighting', () => {
  setActiveScenario('sarhu');
  invalidateTerrainCache();

  const setupEvacScenario = (remainingAllWithdrawing: boolean) => {
    const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
    sim.setPaused(false);
    const internals = sim as unknown as {
      evacuatedSoldiers: number;
      squads: Array<{
        id: string;
        faction: string;
        isVanguardPlayer: boolean;
        evacuated: boolean;
        command: string;
        orderState: string;
        members: Array<{ alive: boolean }>;
      }>;
    };

    const vanguard = internals.squads.filter((s) => s.faction === 'ming' && s.isVanguardPlayer);
    assert.equal(vanguard.length, 11);

    // 6 营已避出（确保 evacRatio >= 0.30 且剩余未避出人数仍远高于坍缩阈值）
    let evacCount = 0;
    for (let i = 0; i < 6; i++) {
      const sq = vanguard[i];
      sq.evacuated = true;
      sq.command = 'WITHDRAW';
      evacCount += sq.members.filter((m) => m.alive).length;
    }
    internals.evacuatedSoldiers = evacCount;

    for (let i = 6; i < vanguard.length; i++) {
      vanguard[i].evacuated = false;
      vanguard[i].orderState = 'STEADY';
      vanguard[i].command = remainingAllWithdrawing ? 'WITHDRAW' : 'HOLD_FORMATION';
    }

    sim.stepOnly(0.05);
    return sim.getMetaStateWithoutSoldiers();
  };

  const settled = setupEvacScenario(true);
  assert.ok(
    settled.evacuatedSoldiers / settled.mingInitial >= 0.3,
    `Expected evacRatio >= 0.30, got ${(settled.evacuatedSoldiers / settled.mingInitial).toFixed(2)}`,
  );
  assert.equal(
    settled.outcome,
    'EVACUATED_PARTIAL',
    `S1: Expected EVACUATED_PARTIAL when >=30% evacuated and all remaining active squads withdrawing, got ${settled.outcome}`,
  );

  const stillFighting = setupEvacScenario(false);
  assert.equal(
    stillFighting.outcome,
    'ONGOING',
    `S1 control: Must stay ONGOING when frontline squads are still fighting (not withdrawing), got ${stillFighting.outcome}`,
  );
});

test('S2 Regression: stalled Later Jin squad in Suzi ford triggers breakout and moves toward dry landing point after timeout', () => {
  setActiveScenario('sarhu');
  invalidateTerrainCache();

  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.setPaused(false);
  const internals = sim as unknown as {
    squads: Array<{
      id: string;
      faction: string;
      centerX: number;
      centerZ: number;
      targetX: number;
      targetZ: number;
      inFord: boolean;
      fordStallSec: number;
      fordAnchorX: number;
      fordAnchorZ: number;
      fordBreakoutTimer: number;
      members: Array<{ alive: boolean; x: number; z: number }>;
    }>;
  };

  const jinHeavy = internals.squads.find((s) => s.faction === 'laterjin' && s.id === 'jin-heavy-1')!;
  assert.ok(jinHeavy, 'Expected jin-heavy-1 in sarhu scenario');

  const fx = WORLD.suziSouthFord.x;
  const fz = WORLD.suziSouthFord.z;
  assert.equal(isInRiverFord(fx, fz), true, 'Expected suziSouthFord center to be inside ford');

  // 将该营置于浅滩并卡住目标点在浅滩原地
  jinHeavy.centerX = fx;
  jinHeavy.centerZ = fz;
  jinHeavy.fordAnchorX = fx;
  jinHeavy.fordAnchorZ = fz;
  jinHeavy.targetX = fx;
  jinHeavy.targetZ = fz;
  for (const m of jinHeavy.members) {
    m.x = fx;
    m.z = fz;
  }

  // 推进超过 FORD_STALL_TUNING.STALL_TIMEOUT_SEC，期间故意不让其自行提前离开浅滩，校验超时后强制切出干地登陆目标
  const steps = Math.ceil((FORD_STALL_TUNING.STALL_TIMEOUT_SEC + 4.0) / 0.05);
  let breakoutTriggered = false;
  for (let i = 0; i < steps; i++) {
    if (!breakoutTriggered) {
      jinHeavy.targetX = fx;
      jinHeavy.targetZ = fz;
      for (const m of jinHeavy.members) {
        m.x = fx;
        m.z = fz;
      }
    }
    sim.stepOnly(0.05);
    if (jinHeavy.fordBreakoutTimer > 0) {
      breakoutTriggered = true;
    }
  }

  assert.equal(breakoutTriggered, true, 'S2: Expected stalled Jin squad in ford to trigger ford breakout');
  assert.equal(
    isDeepWater(jinHeavy.targetX, jinHeavy.targetZ),
    false,
    'S2: Breakout landing target must not be deep water',
  );
  assert.ok(
    Math.hypot(jinHeavy.targetX - fx, jinHeavy.targetZ - fz) >= 8.0,
    `S2: Breakout landing target must move away from stalled ford (${jinHeavy.targetX.toFixed(1)}, ${jinHeavy.targetZ.toFixed(1)})`,
  );

  // 继续推进 8s 验证营队实际离开浅滩卡点
  for (let i = 0; i < Math.ceil(8 / 0.05); i++) {
    sim.stepOnly(0.05);
  }
  const movedDist = Math.hypot(jinHeavy.centerX - fx, jinHeavy.centerZ - fz);
  assert.ok(
    movedDist >= 3.0,
    `S2: Expected Jin squad to physically move away from ford stall point after breakout, moved=${movedDist.toFixed(2)}m`,
  );
});

test('S3 Regression: Garrison auto-selection avoids cross-river forts when a same-bank friendly fort exists', () => {
  setActiveScenario('sarhu');
  invalidateTerrainCache();

  const mingForts = getFortificationsForScenario('sarhu').filter((f) => f.faction === 'ming');
  assert.ok(mingForts.length >= 2, 'Expected multiple Ming forts on sarhu map');

  const eastFort = mingForts.find((f) => f.id === 'east_slope_redoubt')!;
  const westFort = mingForts.find((f) => f.id === 'sarhu_east_palisade')!;
  assert.ok(eastFort && westFort, 'Expected east_slope_redoubt and sarhu_east_palisade');

  // 构造东半岛靠近苏子河东岸的点（z=120 处苏子河中心约 x=-99，故 x=-40 为苏子河东岸干地）
  const probeEast = { x: -40, z: 120 };
  const crossesToWest = doesPathCrossRiver(probeEast.x, probeEast.z, westFort.center.x, westFort.center.z, 'sarhu');
  const crossesToEast = doesPathCrossRiver(probeEast.x, probeEast.z, eastFort.center.x, eastFort.center.z, 'sarhu');
  assert.equal(crossesToWest, true, 'Expected path from east bank to west camp palisade to cross river');
  assert.equal(crossesToEast, false, 'Expected path on east bank to east slope redoubt not to cross river');

  // 构造一个模拟场景：对岸营垒更近（110m，位于河西 x=-150），同岸营垒稍远（180m，位于河东 x=140）
  const nearCrossFort = {
    ...westFort,
    id: 'mock_near_cross_river',
    center: { x: -150, z: 120 },
  };
  const farSameBankFort = {
    ...eastFort,
    id: 'mock_far_same_bank',
    center: { x: 140, z: 120 },
  };
  assert.equal(
    doesPathCrossRiver(probeEast.x, probeEast.z, nearCrossFort.center.x, nearCrossFort.center.z, 'sarhu'),
    true,
  );
  assert.equal(
    doesPathCrossRiver(probeEast.x, probeEast.z, farSameBankFort.center.x, farSameBankFort.center.z, 'sarhu'),
    false,
  );

  const pickedSameBank = selectBestFriendlyFortForGarrison(
    'sarhu',
    probeEast.x,
    probeEast.z,
    [],
    [nearCrossFort, farSameBankFort],
  );
  assert.ok(pickedSameBank);
  assert.equal(
    pickedSameBank!.fort.id,
    'mock_far_same_bank',
    `S3: Must choose same-bank fort over closer cross-river fort, got ${pickedSameBank!.fort.id}`,
  );
  assert.equal(pickedSameBank!.crossesRiver, false);

  // 仅当同岸无任何友军营垒时，才允许选对岸营垒并标出 crossesRiver=true
  const pickedFallback = selectBestFriendlyFortForGarrison(
    'sarhu',
    probeEast.x,
    probeEast.z,
    [],
    [nearCrossFort],
  );
  assert.ok(pickedFallback);
  assert.equal(pickedFallback!.fort.id, 'mock_near_cross_river');
  assert.equal(pickedFallback!.crossesRiver, true);
});

test('Garrison fixes: Shift+Move dismounts cleanly, wall archers keep garrison on focus-fire/HOLD, and report SCREENED', () => {
  setActiveScenario('training');
  invalidateTerrainCache();
  const sim = new BattleSimulation(undefined, 0.5, 'training');
  const fort = getFortificationsForScenario('training')[0];
  sim.setPaused(false);
  sim.selectSquads(['train-arch'], false);
  sim.issueCommand('GARRISON', fort.id);

  for (let i = 0; i < Math.ceil(16 / 0.05); i++) {
    sim.stepOnly(0.05);
  }
  const mounted = sim.getMetaStateWithoutSoldiers().squads.find((s) => s.id === 'train-arch')!;
  assert.equal(mounted.garrisonFortId, fort.id);
  assert.ok((mounted.tacticalFlags & TACTICAL_FLAG.ON_RAMPART) !== 0);
  assert.equal(mounted.screenState, 'SCREENED', 'Mounted fort garrison must not report EXPOSED');

  // 1. Focus-firing an enemy within rampart range keeps the squad mounted on the wall
  const jinTarget = sim.getMetaStateWithoutSoldiers().squads.find((s) => s.faction === 'laterjin' && s.aliveCount > 0)!;
  const internals = sim as unknown as {
    squadMap: Map<string, { centerX: number; centerZ: number; members: Array<{ x: number; z: number; alive: boolean }> }>;
    halfCrossingInitial: number;
    mingInitial: number;
    waveIndex: number;
    jilinReinforcementTriggered: boolean;
    forceWave3: boolean;
  };
  const jinRaw = internals.squadMap.get(jinTarget.id)!;
  jinRaw.centerX = fort.center.x + 35;
  jinRaw.centerZ = fort.center.z;
  for (const m of jinRaw.members) {
    if (!m.alive) continue;
    m.x = jinRaw.centerX;
    m.z = jinRaw.centerZ;
  }
  sim.selectSquads(['train-arch'], false);
  sim.issueAttackSquad(jinTarget.id);
  const afterAttack = sim.getMetaStateWithoutSoldiers().squads.find((s) => s.id === 'train-arch')!;
  assert.equal(afterAttack.garrisonFortId, fort.id, 'Wall ranged squad must stay garrisoned when focus-firing in range');
  assert.equal(afterAttack.attackTargetSquadId, jinTarget.id);

  // 2. Pressing H (HOLD_FORMATION) while mounted keeps wall garrison intact
  sim.issueCommand('HOLD_FORMATION');
  const afterHold = sim.getMetaStateWithoutSoldiers().squads.find((s) => s.id === 'train-arch')!;
  assert.equal(afterHold.garrisonFortId, fort.id, 'Wall ranged squad must stay garrisoned on HOLD_FORMATION');

  // 3. Shift+Right-click (appendWaypoint: true) clears garrison and dismounts smoothly without levitating
  sim.issueMove(-10, 4, undefined, { appendWaypoint: true });
  const afterShiftMove = sim.getMetaStateWithoutSoldiers().squads.find((s) => s.id === 'train-arch')!;
  assert.equal(afterShiftMove.garrisonFortId, null, 'Shift+Move must clear garrisonFortId');
  assert.equal(afterShiftMove.command, 'MOVE');
  for (let i = 0; i < Math.ceil(16 / 0.05); i++) {
    sim.stepOnly(0.05);
  }
  const fullAfter = sim.getState();
  const stillOnWall = fullAfter.soldiers.filter((s) => s.squadId === 'train-arch' && s.alive && s.onWall);
  assert.equal(stillOnWall.length, 0, 'Shift+Move off wall must dismount all soldiers');
});

test('Sarhu wave early-trigger ignores routed stragglers and half-crossing rescue updates halfCrossingInitial', () => {
  setActiveScenario('sarhu');
  invalidateTerrainCache();
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  sim.setPaused(false);

  const internals = sim as unknown as {
    timeSec: number;
    waveIndex: number;
    jilinReinforcementTriggered: boolean;
    forceWave3: boolean;
    halfCrossingInitial: number;
    mingInitial: number;
    squads: Array<{
      id: string;
      faction: string;
      isVanguardPlayer: boolean;
      isAmbient: boolean;
      evacuated: boolean;
      aliveCount: number;
      orderState: string;
      centerX: number;
      centerZ: number;
      inFord: boolean;
      members: Array<{ alive: boolean; x: number; z: number; inFord: boolean }>;
    }>;
  };

  // 1. Half-crossing rescue deducts halfCrossingInitial when adding to mingInitial
  const halfBefore = internals.halfCrossingInitial;
  const mingBefore = internals.mingInitial;
  const halfSq = internals.squads.find(
    (s) => s.faction === 'ming' && !s.isVanguardPlayer && !s.isAmbient && s.id !== 'ming-sarhu-camp' && s.aliveCount >= 10,
  )!;
  assert.ok(halfSq, 'Expected a half-crossing Ming squad');
  const rescuedCount = halfSq.aliveCount;
  internals.timeSec = 25;
  halfSq.centerX = SARHU_OPENING.halfCrossingRescueMinX + 10;
  halfSq.inFord = false;
  for (const m of halfSq.members) {
    m.x = halfSq.centerX;
    m.inFord = false;
  }
  sim.stepOnly(0.05);
  assert.equal(halfSq.isVanguardPlayer, true);
  assert.equal(internals.mingInitial, mingBefore + rescuedCount);
  assert.equal(internals.halfCrossingInitial, Math.max(0, halfBefore - rescuedCount));

  // 2. Wave 3 early-trigger ignores routed Later Jin squads even if >4 routed stragglers remain
  internals.waveIndex = 2;
  internals.jilinReinforcementTriggered = true;
  internals.forceWave3 = false;
  for (const sq of internals.squads) {
    if (sq.faction === 'laterjin' && sq.aliveCount > 0) {
      sq.orderState = 'ROUTED';
    }
  }
  sim.stepOnly(0.05);
  assert.equal(
    internals.forceWave3,
    true,
    'Wave 3 early trigger must count only fighting enemies, ignoring >4 routed stragglers',
  );
});

test('Wagon Artillery fires cannon_fire/cannon_impact within 64m, V-toggles canister, radiates WAGON_COVER, and suffers under unscreened cavalry', () => {
  setActiveScenario('training');
  invalidateTerrainCache();

  // 1. 铁弹轰击重甲 + 车营掩护光环
  const client = new SyncSimulationClient(0.5, 'training', 0.05);
  client.loadTrainingDrill('drill_wagon_artillery');
  client.selectSquads(['train-spear'], false);
  client.issueMove(12, -16, undefined, { attackMove: true });

  const cannonEvents: BattleEvent[] = [];
  let sawWagonCover = false;
  let sawIronImpact = false;
  for (let i = 0; i < Math.ceil(18 / 0.05); i++) {
    client.tick(0.05, 1);
    const batch: BattleEvent[] = [];
    client.drainEvents(batch);
    for (const ev of batch) {
      if (ev.type === 'cannon_fire' || ev.type === 'cannon_impact') {
        cannonEvents.push(ev);
        if (ev.type === 'cannon_impact' && (ev.splashRadius ?? 0) >= 3.0) {
          sawIronImpact = true;
        }
      }
    }
    if (i === 10) {
      const fireSq = client.getMetaState().squads.find((s) => s.id === 'train-fire');
      if (fireSq && (fireSq.tacticalFlags & TACTICAL_FLAG.WAGON_COVER) !== 0) {
        sawWagonCover = true;
      }
    }
  }

  assert.ok(
    cannonEvents.some((e) => e.type === 'cannon_fire'),
    'Expected Ming wagon artillery to emit cannon_fire',
  );
  assert.equal(sawIronImpact, true, 'Expected cannon_impact event with iron splash radius');
  assert.equal(sawWagonCover, true, 'Expected nearby train-fire to receive TACTICAL_FLAG.WAGON_COVER');

  // 2. V 切换虎蹲霰弹 (SALVO_FIRE, 36m)
  client.selectSquads(['train-wagon'], false);
  client.toggleFireMode();
  const wagonMetaAfterToggle = client.getMetaState().squads.find((s) => s.id === 'train-wagon')!;
  assert.equal(wagonMetaAfterToggle.fireMode, 'SALVO_FIRE');

  // 3. 无步兵护翼时，敌骑冲撞暴露炮车导致快速溃退或重创
  const exposedClient = new SyncSimulationClient(0.5, 'training', 0.05);
  exposedClient.loadTrainingDrill('drill_wagon_artillery');
  exposedClient.selectSquads(['train-spear', 'train-fire'], false);
  exposedClient.issueMove(-74, 44);
  let wagonMoraleMin = 100;
  let wagonRoutedOrDead = false;
  for (let i = 0; i < Math.ceil(45 / 0.05); i++) {
    exposedClient.tick(0.05, 1);
    if (i % 5 === 0) {
      const w = exposedClient.getMetaState().squads.find((s) => s.id === 'train-wagon')!;
      if (w.morale < wagonMoraleMin) wagonMoraleMin = w.morale;
      if (w.orderState === 'ROUTED' || w.aliveCount <= 1 || w.morale <= 25) {
        wagonRoutedOrDead = true;
      }
    }
  }
  assert.equal(
    wagonRoutedOrDead,
    true,
    `Expected unscreened wagon artillery to rout or suffer collapse under cavalry charge (minMorale=${wagonMoraleMin.toFixed(1)})`,
  );
});

test('Training 6-Drill Progression: all 6 drills load cleanly, drills 2-5 clear with tactical orders, and final_assault wins', () => {
  setActiveScenario('training');
  invalidateTerrainCache();

  // 1. 全六幕切换无 NaN、无深水、兵种与标题匹配
  const client = new SyncSimulationClient(0.5, 'training', 0.05);
  const allDrills = [
    'basics',
    'drill_shield_spear',
    'drill_fire_archer',
    'drill_cavalry',
    'drill_wagon_artillery',
    'final_assault',
  ] as const;

  for (const drillId of allDrills) {
    client.loadTrainingDrill(drillId);
    const st = client.getFullState();
    assert.equal(st.trainingDrillId, drillId);
    assert.equal(st.trainingDrillCleared, false);
    assert.equal(st.trainingDrillFailed, false);
    for (const s of st.soldiers) {
      assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z), `${drillId}: NaN coord`);
      if (s.alive) assert.equal(isDeepWater(s.x, s.z), false, `${drillId}: deep water spawn`);
    }
  }

  // 2. 幕二 盾枪合练 -> 清场
  client.loadTrainingDrill('drill_shield_spear');
  client.selectSquads(['train-shield'], false);
  client.setFormationShape('dense');
  client.issueMove(12, -2, undefined, { attackMove: true });
  client.selectSquads(['train-spear'], false);
  client.issueMove(14, -8, undefined, { attackMove: true });
  let cleared2 = false;
  for (let i = 0; i < Math.ceil(65 / 0.05); i++) {
    client.tick(0.05, 1);
    if (client.getMetaState().trainingDrillCleared) {
      cleared2 = true;
      break;
    }
  }
  assert.equal(cleared2, true, 'Expected drill_shield_spear to clear');

  // 3. 幕三 鸟铳步弓 -> 拉出侧射清场
  client.loadTrainingDrill('drill_fire_archer');
  client.selectSquads(['train-fire'], false);
  client.issueMove(-12, -16);
  client.selectSquads(['train-shield'], false);
  client.issueMove(10, 0, undefined, { attackMove: true });
  client.selectSquads(['train-arch'], false);
  client.issueMove(18, 12, undefined, { attackMove: true });
  let cleared3 = false;
  for (let i = 0; i < Math.ceil(70 / 0.05); i++) {
    client.tick(0.05, 1);
    if (client.getMetaState().trainingDrillCleared) {
      cleared3 = true;
      break;
    }
  }
  assert.equal(cleared3, true, 'Expected drill_fire_archer to clear');

  // 4. 幕四 骑兵绕翼 -> 锋矢冲敌弓清场
  client.loadTrainingDrill('drill_cavalry');
  client.selectSquads(['train-spear'], false);
  client.issueMove(8, 8, undefined, { attackMove: true });
  client.selectSquads(['train-cav'], false);
  client.setFormationShape('wedge');
  client.issueAttackSquad('drill-jin-arch', true);
  let cleared4 = false;
  for (let i = 0; i < Math.ceil(65 / 0.05); i++) {
    client.tick(0.05, 1);
    if (client.getMetaState().trainingDrillCleared) {
      cleared4 = true;
      break;
    }
  }
  assert.equal(cleared4, true, 'Expected drill_cavalry to clear');

  // 5. 幕五 车营炮车 + 护翼长枪 -> 清场
  client.loadTrainingDrill('drill_wagon_artillery');
  client.selectSquads(['train-spear'], false);
  client.issueMove(14, -14, undefined, { attackMove: true });
  client.selectSquads(['train-fire'], false);
  client.issueMove(12, 4, undefined, { attackMove: true });
  let cleared5 = false;
  for (let i = 0; i < Math.ceil(85 / 0.05); i++) {
    client.tick(0.05, 1);
    if (client.getMetaState().trainingDrillCleared) {
      cleared5 = true;
      break;
    }
  }
  assert.equal(cleared5, true, 'Expected drill_wagon_artillery to clear');

  // 6. 幕六 总攻合练 -> 推进夺旗获胜
  client.loadTrainingDrill('final_assault');
  assert.equal(client.getMetaState().mingInitial, 200);
  client.selectAllMingSquads();
  client.issueMove(TRAINING_WORLD.enemyCampCenter.x, TRAINING_WORLD.enemyCampCenter.z, undefined, {
    attackMove: true,
  });
  let wonFinal = false;
  for (let i = 0; i < Math.ceil(165 / 0.05); i++) {
    client.tick(0.05, 1);
    if (i === 1000 || i === 1800) {
      client.selectAllMingSquads();
      client.issueMove(TRAINING_WORLD.enemyCampCenter.x, TRAINING_WORLD.enemyCampCenter.z, undefined, {
        attackMove: true,
      });
    }
    if (client.getMetaState().outcome === 'TRAINING_VICTORY') {
      wonFinal = true;
      break;
    }
  }
  assert.equal(wonFinal, true, 'Expected final_assault to reach TRAINING_VICTORY');
});
