import assert from 'node:assert/strict';
import test from 'node:test';
import { DirectionalLight, PerspectiveCamera, Vector3 } from 'three';
import { RtsCameraController } from '../src/engine/cameraController';
import { TypedEventBus } from '../src/engine/eventBus';
import { FixedTimestepClock } from '../src/engine/fixedTimestep';
import {
  ANIM_STATE_LIST,
  SOLDIER_FLOAT_STRIDE,
  UNIT_TYPE_LIST,
  UNIT_TYPE_TO_INDEX,
  UPPER_YAW_OCTANT_RAD,
  createSoldierRenderBuffer,
  decodeAlive,
  decodeAnimIndex,
  decodeAttackVariant,
  decodeFaction,
  decodeHitFlash,
  decodeUnitTypeIndex,
  decodeUpperYawOctant,
  decodeUpperYawRad,
  decodeWeaponState,
  dequantizeUpperYawOctant,
  encodeSoldierFlags,
  ensureRenderBufferCapacity,
  packSnapshotsToRenderBuffer,
  quantizeUpperYawOctant,
} from '../src/engine/renderBuffer';
import { SCENARIO_REGISTRY, getScenarioConfig } from '../src/engine/scenarioRegistry';
import {
  VOICE_SCRIPT_CATALOG,
  VoiceDirector,
  type VoicePlayRequest,
} from '../src/audio/voiceDirector';
import { SyncSimulationClient } from '../src/engine/simClient';
import { expandCompanySelectionIds, isSquadSelectableForCommand } from '../src/shared/squadSelection';
import { level1VanguardCompanyId, level1VanguardSubunitId } from '../src/shared/level1Campaign';
import { LaterJinAIController, type AiSquadView } from '../src/sim/aiController';
import {
  computeLineFormationTargets,
  computeMultiSquadTargets,
  getMaxTraversableSlope,
  isTraversableTarget,
  resolvePalisadeCollision,
  resolvePalisadeCollisionInto,
} from '../src/sim/formations';
import { BattleSimulation } from '../src/sim/simulation';
import { UNIT_PROFILES } from '../src/sim/unitProfiles';
import {
  TRAINING_WORLD,
  WORLD,
  isArtilleryUnit,
  isCavalryUnit,
  isDeepWater,
  isMingUnit,
  sampleTerrainHeight,
  setActiveScenario,
  type Faction,
  type SoldierSnapshot,
} from '../src/shared/contracts';

test('TypedEventBus delivers on/once/off/clear reliably without mutation hazards', () => {
  interface TestEvents extends Record<string, unknown> {
    tick: number;
    done: { label: string };
  }
  const bus = new TypedEventBus<TestEvents>();
  const log: number[] = [];

  const offTick = bus.on('tick', (n) => {
    log.push(n);
    if (n === 2) offTick();
  });

  let onceCount = 0;
  let onceLabel = '';
  bus.once('done', (p) => {
    onceCount++;
    onceLabel = p.label;
  });

  bus.emit('tick', 1);
  bus.emit('tick', 2);
  bus.emit('tick', 3);
  bus.emit('done', { label: 'sarhu' });
  bus.emit('done', { label: 'ignored' });

  assert.deepEqual(log, [1, 2]);
  assert.equal(onceCount, 1);
  assert.equal(onceLabel, 'sarhu');

  bus.clear();
  bus.emit('tick', 99);
  assert.deepEqual(log, [1, 2]);
});

test('FixedTimestepClock maintains 1x/2x/4x speed parity and clamps spiral of death', () => {
  const clock = new FixedTimestepClock(0.05, 0.1, 8);

  const r1 = clock.advance(0.025, 1);
  assert.equal(r1.steps, 0);
  assert.ok(Math.abs(r1.alpha - 0.5) < 1e-6);

  const r2 = clock.advance(0.025, 1);
  assert.equal(r2.steps, 1);
  assert.ok(r2.alpha < 1e-5);

  const rFast = clock.advance(0.05, 4);
  assert.equal(rFast.steps, 4);

  const rSpiral = clock.advance(5.0, 4);
  assert.equal(rSpiral.steps, 8);
  assert.ok(rSpiral.alpha >= 0 && rSpiral.alpha <= 1);

  clock.reset();
  assert.equal(clock.getAccumulator(), 0);
});

test('SoldierRenderBuffer preserves all bit-packed combinations, floats, and capacity growth', () => {
  const factions: readonly Faction[] = ['ming', 'laterjin'];
  for (let u = 0; u < UNIT_TYPE_LIST.length; u++) {
    for (let a = 0; a < ANIM_STATE_LIST.length; a++) {
      for (const alive of [true, false]) {
        for (const faction of factions) {
          const fl = encodeSoldierFlags(u, a, alive, faction);
          assert.equal(decodeUnitTypeIndex(fl), u);
          assert.equal(decodeAnimIndex(fl), a);
          assert.equal(decodeAlive(fl), alive);
          assert.equal(decodeFaction(fl), faction);
        }
      }
    }
  }

  const buf = createSoldierRenderBuffer(4);
  assert.equal(buf.capacity, 64);

  const snaps: SoldierSnapshot[] = [];
  for (let i = 0; i < 130; i++) {
    snaps.push({
      id: `s-${i}`,
      squadId: i % 2 === 0 ? 'sq-a' : 'sq-b',
      faction: i % 2 === 0 ? 'ming' : 'laterjin',
      unitType: UNIT_TYPE_LIST[i % UNIT_TYPE_LIST.length],
      x: i * 0.5,
      y: 1.25,
      z: -i * 0.25,
      facing: 1.5,
      alive: i % 5 !== 0,
      hpRatio: 1,
      anim: ANIM_STATE_LIST[i % ANIM_STATE_LIST.length],
      animTime: i * 0.1,
      inMelee: false,
      slope: 0,
      inForest: false,
      inFord: false,
      speedRatio: 1,
      hitRecoil: 0.2,
    });
  }

  const sqMap = new Map<string, number>([
    ['sq-a', 0],
    ['sq-b', 1],
  ]);
  packSnapshotsToRenderBuffer(snaps, buf, sqMap);

  assert.equal(buf.count, 130);
  assert.ok(buf.capacity >= 130);

  ensureRenderBufferCapacity(buf, 400);
  assert.ok(buf.capacity >= 400);
  assert.equal(buf.count, 130);
  assert.equal(buf.floats[129 * SOLDIER_FLOAT_STRIDE], 129 * 0.5);
  assert.equal(buf.squadIndices[129], 1);
});

test('Training default low-angle camera frames foreground dais, midground squads, and eastern horizon within 25-35 deg pitch', () => {
  const client = new SyncSimulationClient(1, 'training', 0.05);
  client.loadTrainingDrill('basics');
  const state = client.getFullState();
  const ming = state.soldiers.filter(s => s.faction === 'ming');
  assert.equal(new Set(ming.map(s => s.squadId)).size, 10);
  assert.equal(ming.length, 1000);
  const { playableHalfX, playableHalfZ, mingBaseCenter, enemyCampCenter } = TRAINING_WORLD;
  // The western shed reaches 6.4m behind the platform centre, the steps 6.2m in front.
  assert.ok(mingBaseCenter.x - 6.4 > -playableHalfX);
  for (const s of ming) {
    assert.ok(s.x > mingBaseCenter.x + 6.2 + 2, `${s.squadId} overlaps the dais`);
    assert.ok(Math.abs(s.x) < playableHalfX - 2 && Math.abs(s.z) < playableHalfZ - 2);
  }

  const trainingCfg = getScenarioConfig('training');
  const pitchDeg = (trainingCfg.defaultCamera.pitch * 180) / Math.PI;
  assert.ok(
    pitchDeg >= 25 && pitchDeg <= 35,
    `training defaultCamera.pitch (${pitchDeg.toFixed(1)} deg) must be in 25-35 deg`,
  );
  assert.ok(trainingCfg.cameraLimits.maxDist >= 180);

  const coreSquadIds = new Set([
    'train-wagon',
    'train-shield',
    'train-spear',
    'train-spear-2',
    'train-fire',
    'train-fire-2',
  ]);
  const coreSoldiers = ming.filter(s => coreSquadIds.has(s.squadId));

  for (const aspect of [16 / 9, 16 / 10, 4 / 3]) {
    const camera = new PerspectiveCamera(44, aspect, 0.6, 1450);
    new RtsCameraController({
      camera,
      sunLight: new DirectionalLight(),
      sunDir: new Vector3(1, 1, 0),
      onDirty() {},
      onPostResize() {},
    }).resetToScenario(trainingCfg);
    camera.updateMatrixWorld();

    // 前景：西侧点将台与炮械整备区
    const daisNdc = new Vector3(
      mingBaseCenter.x,
      sampleTerrainHeight(mingBaseCenter.x, mingBaseCenter.z) + 2,
      mingBaseCenter.z,
    ).project(camera);
    assert.ok(
      Math.abs(daisNdc.x) < 0.95 && Math.abs(daisNdc.y) < 0.95 && daisNdc.z < 1,
      `western dais outside default view at aspect ${aspect}`,
    );

    const ordNdc = new Vector3(
      mingBaseCenter.x - 3,
      sampleTerrainHeight(mingBaseCenter.x - 3, mingBaseCenter.z - 16) + 1.5,
      mingBaseCenter.z - 16,
    ).project(camera);
    assert.ok(
      Math.abs(ordNdc.x) < 0.95 && Math.abs(ordNdc.y) < 0.95 && ordNdc.z < 1,
      `artillery prep shed outside default view at aspect ${aspect}`,
    );

    // 中景：核心阵列（车炮、牌枪、鸟铳）
    for (const s of coreSoldiers) {
      const ndc = new Vector3(s.x, s.y + 2, s.z).project(camera);
      assert.ok(
        Math.abs(ndc.x) < 0.95 && Math.abs(ndc.y) < 0.95 && ndc.z < 1,
        `core soldier ${s.squadId} outside default view at aspect ${aspect}`,
      );
    }

    // 远景：东侧会操界旗与山麓林缘
    const musterNdc = new Vector3(
      enemyCampCenter.x,
      sampleTerrainHeight(enemyCampCenter.x, enemyCampCenter.z) + 2,
      enemyCampCenter.z,
    ).project(camera);
    assert.ok(
      Math.abs(musterNdc.x) < 0.95 && Math.abs(musterNdc.y) < 0.95 && musterNdc.z < 1,
      `eastern muster line outside default view at aspect ${aspect}`,
    );

    const rimForestNdc = new Vector3(120, sampleTerrainHeight(120, 0) + 4, 0).project(camera);
    assert.ok(
      Math.abs(rimForestNdc.x) < 0.95 && Math.abs(rimForestNdc.y) < 0.98 && rimForestNdc.z < 1,
      `eastern pine forest rim outside default view at aspect ${aspect}`,
    );
  }
});

test('ScenarioRegistry provides consistent configs for sarhu and training scenarios', () => {
  const sarhu = getScenarioConfig('sarhu');
  const training = getScenarioConfig('training');

  assert.equal(SCENARIO_REGISTRY.sarhu.id, 'sarhu');
  assert.equal(training.id, 'training');
  assert.equal(sarhu.allowWithdraw, true);
  assert.equal(training.allowWithdraw, false);
  assert.equal(sarhu.showEnterBattleBtn, false);
  assert.equal(training.showEnterBattleBtn, true);
  assert.equal(sarhu.tutorialModeOnF1, 'reference');
  assert.equal(training.tutorialModeOnF1, 'steps');
  assert.equal(sarhu.minimapHalfSpan, 480);
  assert.equal(training.minimapHalfSpan, 100);
  assert.deepEqual(training.cameraBounds, { maxX: 92, maxZ: 70 });
  assert.equal(sarhu.cameraLimits.minDist, 22);
  assert.equal(sarhu.cameraLimits.maxDist, 240);
  assert.ok(sarhu.minimapLandmarks.length >= 3 && sarhu.minimapLandmarks.length <= 5);
  assert.ok(sarhu.defaultSelectedSquadIds.length >= 1);
  assert.ok(training.defaultSelectedSquadIds.length >= 1);
});

test('16-bit SoldierRenderBuffer flags round-trip all V2.1a fields without bit collisions', () => {
  for (let u = 0; u < UNIT_TYPE_LIST.length; u++) {
    for (let a = 0; a < ANIM_STATE_LIST.length; a++) {
      for (const alive of [false, true]) {
        for (const faction of ['ming', 'laterjin'] as const) {
          for (const weaponState of [0, 1] as const) {
            for (let variant = 0; variant < 4; variant++) {
              for (let octant = 0; octant < 8; octant++) {
                for (const hitFlash of [false, true]) {
                  const fl = encodeSoldierFlags(
                    u,
                    a,
                    alive,
                    faction,
                    weaponState,
                    variant,
                    octant,
                    hitFlash
                  );
                  assert.equal(decodeUnitTypeIndex(fl), u);
                  assert.equal(decodeAnimIndex(fl), a);
                  assert.equal(decodeAlive(fl), alive);
                  assert.equal(decodeFaction(fl), faction);
                  assert.equal(decodeWeaponState(fl), weaponState);
                  assert.equal(decodeAttackVariant(fl), variant);
                  assert.equal(decodeUpperYawOctant(fl), octant);
                  assert.ok(Math.abs(decodeUpperYawRad(fl) - UPPER_YAW_OCTANT_RAD[octant]) < 1e-6);
                  assert.equal(decodeHitFlash(fl), hitFlash);
                }
              }
            }
          }
        }
      }
    }
  }

  assert.equal(quantizeUpperYawOctant(0.05), 0);
  assert.equal(quantizeUpperYawOctant(-0.08), 0);
  assert.equal(quantizeUpperYawOctant(0.75), 1);
  assert.equal(quantizeUpperYawOctant(1.45), 2);
  assert.equal(quantizeUpperYawOctant(2.05), 3);
  assert.equal(quantizeUpperYawOctant(2.62), 4);
  assert.equal(quantizeUpperYawOctant(-0.68), 5);
  assert.equal(quantizeUpperYawOctant(-1.35), 6);
  assert.equal(quantizeUpperYawOctant(-2.15), 7);
  assert.ok(dequantizeUpperYawOctant(2) > 1.3 && dequantizeUpperYawOctant(7) < -2.0);

  const buf = createSoldierRenderBuffer(4);
  packSnapshotsToRenderBuffer(
    [
      {
        id: 'jin-cav-0',
        squadId: 'jin-cav',
        faction: 'laterjin',
        unitType: 'laterjin_cavalry',
        isCavalry: true,
        x: 10,
        y: 2,
        z: -5,
        facing: 0.4,
        alive: true,
        hpRatio: 0.9,
        anim: 'aim',
        animTime: 0.25,
        inMelee: false,
        slope: 0.1,
        inForest: false,
        inFord: false,
        speedRatio: 0.85,
        hitRecoil: 0,
        weaponState: 1,
        attackVariant: 3,
        upperYawRad: 1.43,
        hitFlash: true,
      },
    ],
    buf,
    new Map([['jin-cav', 0]])
  );
  const packedFl = buf.flags[0];
  assert.equal(decodeWeaponState(packedFl), 1);
  assert.equal(decodeAttackVariant(packedFl), 3);
  assert.equal(decodeUpperYawOctant(packedFl), 2);
  assert.equal(decodeHitFlash(packedFl), true);
  assert.ok(Math.abs(buf.floats[4] - 0.25) < 1e-6);
});

test('VoiceDirector enforces <= 10 concurrency cap, L1/L2 eviction, cooldowns, 45m cutoff, and clean 1619 scripts', () => {
  const emitted: VoicePlayRequest[] = [];
  let rngStep = 0;
  const director = new VoiceDirector(
    (req) => emitted.push(req),
    () => {
      rngStep = (rngStep + 1) % 10;
      return rngStep / 10;
    },
  );

  // 1. 洪水压测：连续触发 > 16 个不同方阵的 L3 近景与 L2 齐吼，并发数严格 <= 10 且 L3 <= 4
  for (let i = 0; i < 8; i++) {
    director.tryEmitL3('ming', 'melee_bark', 22 + i * 2, 0, 22 + i * 2, 1000 + i * 400, `sq-l3-${i}`);
  }
  assert.ok(director.getStats(3800).activeByLayer.l3 <= 4);

  for (let i = 0; i < 6; i++) {
    director.tryEmitL2Single('laterjin', 'saber_charge', 25, i * 6, 30, 3900, `sq-l2-${i}`);
  }
  const stAfterL2 = director.getStats(3900);
  assert.ok(stAfterL2.activeTotal <= 10, `activeTotal exceeded 10: ${stAfterL2.activeTotal}`);

  // 2. L1 军令全局冷却 1200ms、同词冷却 2800ms，且能抢占挤出最远 L3
  assert.equal(director.tryEmitL1('ming', 'order_brace', 0, 0, 0, 0, 4000, 'sq-1'), true);
  assert.equal(director.tryEmitL1('ming', 'order_march', 0, 0, 0, 0, 4600, 'sq-1'), false);
  assert.equal(director.tryEmitL1('ming', 'order_brace', 0, 0, 0, 0, 5600, 'sq-1'), false);
  assert.equal(director.tryEmitL1('ming', 'order_brace', 0, 0, 0, 0, 6900, 'sq-1'), true);

  // 3. L3 > 45m 硬静音截止、同队 2200ms 冷却及焦点 20m 内 350ms 最小间隔
  director.reset();
  assert.equal(director.tryEmitL3('ming', 'pain_grunt', 46, 0, 46, 10000, 'sq-far'), false);
  assert.equal(director.tryEmitL3('ming', 'melee_bark', 5, 0, 5, 10000, 'sq-near-1'), true);
  assert.equal(director.tryEmitL3('ming', 'melee_bark', 6, 0, 6, 10200, 'sq-near-2'), false);
  assert.equal(director.tryEmitL3('ming', 'melee_bark', 5, 0, 5, 11500, 'sq-near-1'), false);
  assert.equal(director.tryEmitL3('ming', 'melee_bark', 6, 0, 6, 10450, 'sq-near-2'), true);

  // 4. L2 齐吼 9000ms 同队冷却 + 错峰延迟 [0..120ms]
  director.reset();
  emitted.length = 0;
  assert.equal(director.tryEmitL2Staggered('laterjin', 'saber_charge', 18, 0, 18, 20000, 'jin-cav', 3), true);
  assert.equal(director.tryEmitL2Staggered('laterjin', 'saber_charge', 18, 0, 18, 25000, 'jin-cav', 3), false);
  assert.equal(emitted.length, 3);
  for (const r of emitted) {
    assert.ok(r.playbackRate >= 0.92 && r.playbackRate <= 1.09);
    assert.ok(r.delaySec >= 0 && r.delaySec <= 0.125);
  }

  // 5. 1619 史实词表无禁词检查
  const allScripts = JSON.stringify(VOICE_SCRIPT_CATALOG);
  for (const bad of ['鞑子', 'Uraghša', 'Afaha', 'Ere jakan']) {
    assert.equal(allScripts.includes(bad), false);
  }
});

test('ADR-047: SyncSimulationClient runs 20Hz fixedDt with double-buffered interpolation and zero-GC collision parity', () => {
  setActiveScenario('sarhu');
  const client = new SyncSimulationClient(0.5, 'sarhu');
  assert.equal(client.getRenderAlpha(), 1);
  assert.equal(client.getPrevRenderBuffer().count, client.getRenderBuffer().count);

  client.setPaused(false);
  client.selectAllMingSquads();
  client.issueCommand('ATTACK');

  // Step 25ms (< 50ms fixedDt): 0 sim steps, alpha ≈ 0.5
  const stepped1 = client.tick(0.025, 1);
  assert.equal(stepped1, false);
  assert.ok(Math.abs(client.getRenderAlpha() - 0.5) < 1e-5);

  // Step another 35ms (total 60ms >= 50ms): 1 sim step, prev buffer snapshot retained
  const stepped2 = client.tick(0.035, 1);
  assert.equal(stepped2, true);
  assert.ok(client.getRenderAlpha() >= 0 && client.getRenderAlpha() <= 1);
  assert.equal(client.getPrevRenderBuffer().count, client.getRenderBuffer().count);

  // Reset restores alpha = 1
  client.reset(0.5, 'sarhu');
  assert.equal(client.getRenderAlpha(), 1);

  // Verify resolvePalisadeCollisionInto matches resolvePalisadeCollision
  const out = { x: 0, z: 0 };
  const samples = [
    [-26, 6, -27, 6, 0.22, false],
    [-275, 245, -275, 244, 0.45, true],
    [-210, -40, -210, -70, 0.22, false],
    [392, -124, 385, -120, 0.22, false],
  ] as const;
  for (const [x, z, px, pz, m, cav] of samples) {
    const ref = resolvePalisadeCollision(x, z, px, pz, m, cav);
    resolvePalisadeCollisionInto(x, z, px, pz, m, cav, out);
    assert.ok(Math.abs(out.x - ref.x) < 1e-9 && Math.abs(out.z - ref.z) < 1e-9);
  }
});

test('grand7000 spawns 3000 Ming + 3000 Jin + 1000 ambient/allies = 7000 units with valid terrain & 20Hz stepping', () => {
  setActiveScenario('sarhu');
  const sim = new BattleSimulation(undefined, 3.0, 'sarhu', 'mass-benchmark');
  const initState = sim.getState();

  assert.equal(initState.mingInitial, 3000);
  assert.equal(initState.jinInitial, 3000);
  assert.equal(initState.halfCrossingInitial, 1000);
  assert.equal(initState.soldiers.length, 7000);

  let deepWaterCount = 0;
  let steepSlopeCount = 0;
  let nanCount = 0;
  for (const s of initState.soldiers) {
    if (!Number.isFinite(s.x) || !Number.isFinite(s.y) || !Number.isFinite(s.z)) {
      nanCount++;
      continue;
    }
    if (isDeepWater(s.x, s.z)) deepWaterCount++;
    if (s.slope > getMaxTraversableSlope(isCavalryUnit(s.unitType)) + 0.015) {
      steepSlopeCount++;
    }
  }
  assert.equal(nanCount, 0, 'grand7000 spawn has NaN positions');
  assert.equal(deepWaterCount, 0, `grand7000 spawn has ${deepWaterCount} soldiers in deep water`);
  assert.equal(steepSlopeCount, 0, `grand7000 spawn has ${steepSlopeCount} soldiers exceeding slope cap`);

  const ambientSquads = initState.squads.filter((sq) => sq.id.startsWith('amb-'));
  assert.ok(ambientSquads.length === 5);
  for (const sq of ambientSquads) {
    assert.equal(sq.isAmbient, true);
    assert.equal(sq.isVanguardPlayer, false);
  }

  sim.setPaused(false);
  sim.selectAllMingSquads();
  sim.issueCommand('ATTACK');
  for (let i = 0; i < 60; i++) {
    sim.stepOnly(0.05);
  }

  const buf = createSoldierRenderBuffer(8192);
  sim.packRenderBuffer(buf);
  assert.equal(buf.count, 7000);
  for (let i = 0; i < buf.count; i++) {
    const b = i * SOLDIER_FLOAT_STRIDE;
    assert.ok(Number.isFinite(buf.floats[b]) && Number.isFinite(buf.floats[b + 2]));
  }
  const afterMeta = sim.getMetaStateWithoutSoldiers();
  for (const sq of afterMeta.squads) {
    if (sq.id.startsWith('amb-')) {
      assert.equal(sq.isVanguardPlayer, false);
    }
  }
});

test('Anti-jamming crossing squads, dynamic grand7000 spacing, large-squad findSquadAt, and 1619 doctrine fixes', () => {
  // 1. Two friendly squads crossing head-on pass each other smoothly without deadlocking
  setActiveScenario('training');
  const trainSim = new BattleSimulation(undefined, 0.5, 'training');
  trainSim.setPaused(false);
  // Swap two actual parade-ground slots along the same lane.
  const opening = trainSim.getMetaStateWithoutSoldiers().squads;
  const { centerX: ax, centerZ: az } = opening.find(s => s.id === 'train-shield')!;
  const { centerX: bx, centerZ: bz } = opening.find(s => s.id === 'train-spear')!;
  assert.ok(Math.hypot(ax - bx, az - bz) > 20);
  trainSim.selectSquads(['train-shield'], false);
  trainSim.issueMove(bx, bz);
  trainSim.selectSquads(['train-spear'], false);
  trainSim.issueMove(ax, az);
  for (let i = 0; i < Math.ceil(35 / 0.05); i++) trainSim.stepOnly(0.05);
  const afterCross = trainSim.getMetaStateWithoutSoldiers();
  const shieldCross = afterCross.squads.find(s => s.id === 'train-shield')!;
  const spearCross = afterCross.squads.find(s => s.id === 'train-spear')!;
  assert.ok(Math.hypot(shieldCross.centerX - bx, shieldCross.centerZ - bz) < 5.5);
  assert.ok(Math.hypot(spearCross.centerX - ax, spearCross.centerZ - az) < 5.5);

  // 2. Dynamic multi-squad spacing scales cleanly for 390-man grand7000 squads & keeps mixed-arms depth
  setActiveScenario('sarhu');
  const mixedCenters = [
    { x: -30, z: -15 },
    { x: -30, z: 15 },
    { x: -50, z: 0 },
    { x: -55, z: -28 },
    { x: -55, z: 28 },
  ];
  const mixedTypes = [
    'ming_shield_guard',
    'ming_spearman',
    'ming_matchlock',
    'ming_cavalry',
    'ming_cavalry',
  ] as const;
  const grandCounts = [360, 390, 315, 240, 240];
  const grandTargets = computeMultiSquadTargets(
    mixedCenters,
    10,
    0,
    Math.PI * 0.5,
    mixedTypes,
    grandCounts,
  );
  assert.equal(grandTargets.length, 5);
  // Shield & spear in front, matchlock behind (>= 8m), cavalry behind & on wings
  const frontAvgX = (grandTargets[0].x + grandTargets[1].x) * 0.5;
  assert.ok(
    grandTargets[2].x < frontAvgX - 7.5,
    `Expected matchlock behind front melee: ${grandTargets[2].x.toFixed(1)} vs ${frontAvgX.toFixed(1)}`,
  );
  assert.ok(
    grandTargets[3].x < frontAvgX - 5.5 && grandTargets[4].x < frontAvgX - 5.5,
    'Expected wing cavalry behind front line',
  );
  // No two 390-man targets should collapse on top of each other
  for (let i = 0; i < grandTargets.length; i++) {
    for (let j = i + 1; j < grandTargets.length; j++) {
      const d = Math.hypot(grandTargets[i].x - grandTargets[j].x, grandTargets[i].z - grandTargets[j].z);
      assert.ok(d >= 12.0, `Grand7000 squad targets ${i} and ${j} too close: ${d.toFixed(1)}m`);
    }
  }

  // 3. Large 390-man enemy squad targeting via findSquadAt hits reliably across the full body
  const grandSim = new BattleSimulation(undefined, 3.0, 'sarhu', 'mass-benchmark');
  const grandMeta = grandSim.getMetaStateWithoutSoldiers();
  const bigJin = grandMeta.squads.find((s) => s.faction === 'laterjin' && s.aliveCount >= 300)!;
  assert.ok(bigJin, 'Expected a >=300 soldier Later Jin squad in grand7000');
  const edgeHit = grandSim.findSquadAt(bigJin.centerX + 19.0, bigJin.centerZ + 6.0, 'laterjin');
  assert.ok(edgeHit !== null, 'Expected findSquadAt to hit large enemy squad 20m off center');

  // 4. 1619 doctrine profile & mechanics checks
  assert.equal(UNIT_PROFILES.ming_spearman.shieldBlockProb, 0);
  assert.equal(UNIT_PROFILES.laterjin_archer.shieldBlockProb, 0);
  assert.equal(UNIT_PROFILES.laterjin_cavalry.shieldBlockProb, 0);
  assert.equal(UNIT_PROFILES.laterjin_heavy_melee.armor, 34);
  assert.equal(UNIT_PROFILES.laterjin_archer.rangedRange, 38.0);

  // Test combat doctrine on the campaign, where active enemies are present.
  const docSim = new BattleSimulation(undefined, 0.5, 'sarhu', 'mass-benchmark');
  docSim.setPaused(false);
  docSim.selectSquads(['ming-fire-1'], false);
  docSim.issueAttackSquad('jin-arch-1', true);
  docSim.issueCommand('CHARGE');
  const fireAfterCharge = docSim.getMetaStateWithoutSoldiers().squads.find(s => s.id === 'ming-fire-1')!;
  assert.equal(fireAfterCharge.command, 'ATTACK', 'ming_matchlock CHARGE must downgrade to ATTACK');

  // Advance to bow range and verify that real volleys consume Later Jin arrows.
  docSim.selectSquads(['ming-spear-1'], false);
  docSim.issueAttackSquad('jin-arch-1');
  const getArcher = () => docSim.getMetaStateWithoutSoldiers().squads.find(s => s.id === 'jin-arch-1')!;
  for (let i = 0; i < 1800 && getArcher().quiverRatio >= 1; i++) docSim.stepOnly(0.1);
  const jinArchAfter = getArcher();
  assert.ok(
    jinArchAfter.quiverRatio < 1.0,
    `Expected Later Jin foot archer quiverRatio to drop after volleys, got ${jinArchAfter.quiverRatio}`,
  );
});

test('Doctrine Test 1: ming_archer (index 7) renderBuffer round-trip and 5-layer mixed formation without deadlock or deep water', () => {
  // 1. 协议位宽与 index 7/8/9 严格校验：unitTypeIdx (0..9) 写入 Uint32Array 无越界、不破坏 0..7 既有组合
  assert.equal(UNIT_TYPE_LIST.length, 10);
  assert.equal(UNIT_TYPE_LIST[7], 'ming_archer');
  assert.equal(UNIT_TYPE_TO_INDEX.ming_archer, 7);
  assert.equal(UNIT_TYPE_LIST[8], 'ming_wagon_artillery');
  assert.equal(UNIT_TYPE_TO_INDEX.ming_wagon_artillery, 8);
  assert.equal(UNIT_TYPE_LIST[9], 'ming_liaodong_cavalry');
  assert.equal(UNIT_TYPE_TO_INDEX.ming_liaodong_cavalry, 9);
  assert.equal(isMingUnit('ming_archer'), true);
  assert.equal(isMingUnit('ming_wagon_artillery'), true);
  assert.equal(isMingUnit('ming_liaodong_cavalry'), true);
  assert.equal(isArtilleryUnit('ming_wagon_artillery'), true);

  for (let a = 0; a < ANIM_STATE_LIST.length; a++) {
    for (const alive of [false, true]) {
      for (const weaponState of [0, 1] as const) {
        for (let variant = 0; variant < 4; variant++) {
          for (let octant = 0; octant < 8; octant++) {
            for (const hitFlash of [false, true]) {
              const fl = encodeSoldierFlags(
                7,
                a,
                alive,
                'ming',
                weaponState,
                variant,
                octant,
                hitFlash,
              );
              assert.equal(decodeUnitTypeIndex(fl), 7);
              assert.equal(decodeAnimIndex(fl), a);
              assert.equal(decodeAlive(fl), alive);
              assert.equal(decodeFaction(fl), 'ming');
              assert.equal(decodeWeaponState(fl), weaponState);
              assert.equal(decodeAttackVariant(fl), variant);
              assert.equal(decodeUpperYawOctant(fl), octant);
              assert.equal(decodeHitFlash(fl), hitFlash);
            }
          }
        }
      }
    }
  }

  const archerBuf = createSoldierRenderBuffer(8);
  packSnapshotsToRenderBuffer(
    [
      {
        id: 'ming-arch-test-0',
        squadId: 'ming-arch-1',
        faction: 'ming',
        unitType: 'ming_archer',
        x: 12.5,
        y: 3.2,
        z: -4.0,
        facing: 1.57,
        alive: true,
        hpRatio: 0.85,
        anim: 'melee',
        animTime: 0.4,
        inMelee: true,
        slope: 0.05,
        inForest: false,
        inFord: false,
        speedRatio: 0.2,
        hitRecoil: 0,
        weaponState: 1,
        attackVariant: 2,
        upperYawRad: 0.72,
        hitFlash: false,
      },
    ],
    archerBuf,
    new Map([['ming-arch-1', 5]]),
  );
  assert.equal(decodeUnitTypeIndex(archerBuf.flags[0]), 7);
  assert.equal(UNIT_TYPE_LIST[decodeUnitTypeIndex(archerBuf.flags[0])], 'ming_archer');
  assert.equal(decodeWeaponState(archerBuf.flags[0]), 1);
  assert.equal(decodeAttackVariant(archerBuf.flags[0]), 2);

  // 2. 五兵种混编（盾/枪/铳/弓/骑）单点移动与拖线拉阵走统一 5 层分层：
  // 刀盾(0m) > 长枪(-6m) > 鸟铳(-14m) > 步弓(-20m)，两翼骑兵(-16m)居中后外翼
  setActiveScenario('sarhu');
  const vx = WORLD.vanguardCenter.x;
  const vz = WORLD.vanguardCenter.z;
  const mixedCenters = [
    { x: vx, z: vz - 8 },
    { x: vx - 4, z: vz + 4 },
    { x: vx - 12, z: vz - 4 },
    { x: vx - 18, z: vz + 2 },
    { x: vx - 14, z: vz - 24 },
    { x: vx - 14, z: vz + 24 },
  ];
  const mixedTypes = [
    'ming_shield_guard',
    'ming_spearman',
    'ming_matchlock',
    'ming_archer',
    'ming_cavalry',
    'ming_cavalry',
  ] as const;
  const mixedCounts = [110, 114, 86, 65, 70, 70];

  const moveTargets = computeMultiSquadTargets(
    mixedCenters,
    vx + 22,
    vz,
    Math.PI * 0.5,
    mixedTypes,
    mixedCounts,
  );
  const lineTargets = computeLineFormationTargets(
    mixedCenters,
    { x: vx + 22, z: vz - 22 },
    { x: vx + 22, z: vz + 22 },
    1.38,
    mixedTypes,
    mixedCounts,
  );

  for (const [label, targets] of [
    ['multiMove', moveTargets],
    ['dragLine', lineTargets],
  ] as const) {
    assert.equal(targets.length, 6, `${label}: expected 6 targets`);
    assert.ok(
      targets[0].x > targets[1].x + 3.5,
      `${label}: shield must lead spear (${targets[0].x.toFixed(1)} vs ${targets[1].x.toFixed(1)})`,
    );
    assert.ok(
      targets[1].x > targets[2].x + 4.5,
      `${label}: spear must lead matchlock (${targets[1].x.toFixed(1)} vs ${targets[2].x.toFixed(1)})`,
    );
    assert.ok(
      targets[2].x > targets[3].x + 3.5,
      `${label}: matchlock must lead archer (${targets[2].x.toFixed(1)} vs ${targets[3].x.toFixed(1)})`,
    );
    assert.ok(
      targets[4].x < targets[0].x - 6.0 && targets[5].x < targets[0].x - 6.0,
      `${label}: wing cavalry must stay behind front shield line`,
    );
    const cavZs = [targets[4].z, targets[5].z].sort((a, b) => a - b);
    const infMinZ = Math.min(targets[0].z, targets[1].z, targets[2].z, targets[3].z);
    const infMaxZ = Math.max(targets[0].z, targets[1].z, targets[2].z, targets[3].z);
    assert.ok(cavZs[0] < infMinZ - 3.0 && cavZs[1] > infMaxZ + 3.0, `${label}: cavalry must guard outer wings`);

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      const isCav = isCavalryUnit(mixedTypes[i]);
      assert.equal(isDeepWater(t.x, t.z), false, `${label}: target ${i} fell into deep water`);
      assert.equal(isTraversableTarget(t.x, t.z, isCav), true, `${label}: target ${i} untraversable`);
      for (let j = i + 1; j < targets.length; j++) {
        const sep = Math.hypot(t.x - targets[j].x, t.z - targets[j].z);
        assert.ok(sep >= 4.5, `${label}: squads ${i} and ${j} collapsed (${sep.toFixed(1)}m)`);
      }
    }
  }

  // 3. 萨尔浒十一营混编下达推进指令 10 秒：保留 11 营（1.0x=1000, 0.5x=501）、无卡死、无 NaN、无落深水
  const fullSim = new BattleSimulation(undefined, 1.0, 'sarhu', 'mass-benchmark');
  assert.equal(fullSim.getMetaStateWithoutSoldiers().mingInitial, 1000);
  const sarhuSim = new BattleSimulation(undefined, 0.5, 'sarhu', 'mass-benchmark');
  assert.equal(sarhuSim.getMetaStateWithoutSoldiers().mingInitial, 501);
  sarhuSim.setPaused(false);
  sarhuSim.selectAllMingSquads();
  sarhuSim.issueMove(vx + 36, vz - 6);
  for (let i = 0; i < Math.ceil(10 / 0.05); i++) {
    sarhuSim.stepOnly(0.05);
  }
  const stateAfter = sarhuSim.getState();
  const vanguardAfter = stateAfter.squads.filter((s) => s.faction === 'ming' && s.isVanguardPlayer);
  assert.equal(vanguardAfter.length, 11);
  for (const s of stateAfter.soldiers) {
    assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z));
    if (s.alive) assert.equal(isDeepWater(s.x, s.z), false);
  }
});

test('Doctrine Test 6: LaterJinAIController flanks EXPOSED Ming ranged squad and converges to skirmish/avoid when SCREENED', () => {
  setActiveScenario('sarhu');

  const makeView = (
    overrides: Partial<AiSquadView> &
      Pick<AiSquadView, 'id' | 'faction' | 'unitType' | 'centerX' | 'centerZ'>,
  ): AiSquadView => ({
    facing: overrides.faction === 'ming' ? Math.PI * 0.5 : -Math.PI * 0.5,
    aliveCount: 60,
    initialCount: 60,
    morale: 75,
    orderState: 'STEADY',
    command: 'HOLD_FORMATION',
    meleeRatio: 0,
    inCamp: false,
    onWithdrawalPath: false,
    evacuated: false,
    quiverRatio: 0.9,
    isVanguardPlayer: overrides.faction === 'ming',
    screenState: 'SCREENED',
    ...overrides,
  });

  // Case A: 明军鸟铳处于 EXPOSED 孤立状态 -> 后金骑兵优先锁敌并绕翼切后（FLANK_HARASS）
  const aiExposed = new LaterJinAIController();
  aiExposed.reset(1.0, false);
  aiExposed.registerSquad(
    {
      id: 'jin-cav-test',
      name: '测试旗骑',
      unitType: 'laterjin_cavalry',
      count: 80,
      spawnX: 52,
      spawnZ: 8,
      facing: -Math.PI * 0.5,
      role: 'flank_envelop',
      activationDelaySec: 0,
      waveIndex: 1,
    },
    0,
  );

  const exposedSquads: AiSquadView[] = [
    makeView({
      id: 'ming-shield-far',
      faction: 'ming',
      unitType: 'ming_shield_guard',
      centerX: -12,
      centerZ: -44,
    }),
    makeView({
      id: 'ming-fire-exposed',
      faction: 'ming',
      unitType: 'ming_matchlock',
      centerX: 12,
      centerZ: 8,
      screenState: 'EXPOSED',
    }),
    makeView({
      id: 'jin-cav-test',
      faction: 'laterjin',
      unitType: 'laterjin_cavalry',
      centerX: 52,
      centerZ: 8,
    }),
  ];

  const resExposed = aiExposed.update(0.5, 50, exposedSquads);
  const dirExposed = resExposed.directives.get('jin-cav-test');
  assert.ok(dirExposed, 'Expected AI directive for exposed scenario');
  assert.equal(
    dirExposed!.targetSquadId,
    'ming-fire-exposed',
    `Expected Jin cavalry to prioritize EXPOSED matchlock, got ${dirExposed!.targetSquadId}`,
  );
  assert.equal(
    dirExposed!.mode,
    'FLANK_HARASS',
    `Expected Jin cavalry to flank-cut EXPOSED matchlock (FLANK_HARASS), got ${dirExposed!.mode}`,
  );

  // Case B: 明军补齐长枪护翼且远程营恢复 SCREENED -> 后金骑兵收敛为拉扯/避锋
  const aiScreened = new LaterJinAIController();
  aiScreened.reset(1.0, false);
  aiScreened.registerSquad(
    {
      id: 'jin-cav-test',
      name: '测试旗骑',
      unitType: 'laterjin_cavalry',
      count: 80,
      spawnX: 46,
      spawnZ: 8,
      facing: -Math.PI * 0.5,
      role: 'flank_envelop',
      activationDelaySec: 0,
      waveIndex: 1,
    },
    0,
  );

  const screenedSquads: AiSquadView[] = [
    makeView({
      id: 'ming-spear-screen',
      faction: 'ming',
      unitType: 'ming_spearman',
      centerX: 28,
      centerZ: 8,
      command: 'HOLD_FORMATION',
    }),
    makeView({
      id: 'ming-fire-screened',
      faction: 'ming',
      unitType: 'ming_matchlock',
      centerX: 12,
      centerZ: 8,
      screenState: 'SCREENED',
    }),
    makeView({
      id: 'jin-cav-test',
      faction: 'laterjin',
      unitType: 'laterjin_cavalry',
      centerX: 46,
      centerZ: 8,
    }),
  ];

  const resScreened = aiScreened.update(0.5, 50, screenedSquads);
  const dirScreened = resScreened.directives.get('jin-cav-test');
  assert.ok(dirScreened, 'Expected AI directive for screened scenario');
  assert.ok(
    dirScreened!.mode === 'PARTHIAN_KITE' || dirScreened!.mode === 'SKIRMISH_ORBIT',
    `Expected Jin cavalry to converge to PARTHIAN_KITE/SKIRMISH_ORBIT when SCREENED, got ${dirScreened!.mode}`,
  );
  assert.equal(dirScreened!.preferMelee, false, 'Screened target must deter reckless melee cut-in');

  // Case C: 对孤立步弓（ming_archer EXPOSED）同样触发绕翼切后；补明骑护翼后转为避锋拉扯
  const aiArcher = new LaterJinAIController();
  aiArcher.reset(1.0, false);
  aiArcher.registerSquad(
    {
      id: 'jin-cav-arch-test',
      name: '测试游骑',
      unitType: 'laterjin_cavalry',
      count: 80,
      spawnX: 48,
      spawnZ: -10,
      facing: -Math.PI * 0.5,
      role: 'east_flank',
      activationDelaySec: 0,
      waveIndex: 1,
    },
    0,
  );
  const resArchExposed = aiArcher.update(0.5, 50, [
    makeView({
      id: 'ming-arch-exposed',
      faction: 'ming',
      unitType: 'ming_archer',
      centerX: 10,
      centerZ: -10,
      screenState: 'EXPOSED',
    }),
    makeView({
      id: 'jin-cav-arch-test',
      faction: 'laterjin',
      unitType: 'laterjin_cavalry',
      centerX: 48,
      centerZ: -10,
    }),
  ]);
  assert.equal(resArchExposed.directives.get('jin-cav-arch-test')?.mode, 'FLANK_HARASS');

  const resArchEscorted = aiArcher.update(0.5, 52, [
    makeView({
      id: 'ming-arch-exposed',
      faction: 'ming',
      unitType: 'ming_archer',
      centerX: 10,
      centerZ: -10,
      screenState: 'SCREENED',
    }),
    makeView({
      id: 'ming-cav-escort',
      faction: 'ming',
      unitType: 'ming_cavalry',
      centerX: 28,
      centerZ: -10,
    }),
    makeView({
      id: 'jin-cav-arch-test',
      faction: 'laterjin',
      unitType: 'laterjin_cavalry',
      centerX: 46,
      centerZ: -10,
    }),
  ]);
  const escMode = resArchEscorted.directives.get('jin-cav-arch-test')?.mode;
  assert.ok(
    escMode === 'PARTHIAN_KITE' || escMode === 'SKIRMISH_ORBIT',
    `Expected escort Ming cavalry to force Jin cav back to PARTHIAN_KITE/SKIRMISH_ORBIT, got ${escMode}`,
  );
});

test('SyncSimulationClient drains command_issued events immediately on orders without waiting for step', () => {
  const client = new SyncSimulationClient(0.5, 'training', 0.05);
  client.selectSquads(['train-spear'], false);
  client.issueMove(-15, 0);
  client.issueCommand('HOLD_FORMATION');

  const events: Array<{ type: string; command?: string }> = [];
  client.drainEvents(events as any);
  assert.ok(
    events.some((e) => e.type === 'command_issued' && e.command === 'MOVE'),
    'Expected command_issued MOVE event from SyncSimulationClient',
  );
  assert.ok(
    events.some((e) => e.type === 'command_issued' && e.command === 'HOLD_FORMATION'),
    'Expected command_issued HOLD_FORMATION event from SyncSimulationClient',
  );
});

test('Wagon Artillery index 8 Uint32Array round-trip and 6-layer mixed formation layout', () => {
  for (let a = 0; a < ANIM_STATE_LIST.length; a++) {
    for (const alive of [false, true]) {
      for (const weaponState of [0, 1] as const) {
        const fl = encodeSoldierFlags(8, a, alive, 'ming', weaponState, 2, 5, true);
        assert.equal(decodeUnitTypeIndex(fl), 8);
        assert.equal(decodeAnimIndex(fl), a);
        assert.equal(decodeAlive(fl), alive);
        assert.equal(decodeFaction(fl), 'ming');
        assert.equal(decodeWeaponState(fl), weaponState);
        assert.equal(decodeAttackVariant(fl), 2);
        assert.equal(decodeUpperYawOctant(fl), 5);
        assert.equal(decodeHitFlash(fl), true);
      }
    }
  }

  const wagonBuf = createSoldierRenderBuffer(4);
  packSnapshotsToRenderBuffer(
    [
      {
        id: 'ming-wagon-test-0',
        squadId: 'train-wagon',
        faction: 'ming',
        unitType: 'ming_wagon_artillery',
        x: -26,
        y: 1.5,
        z: 0,
        facing: 1.57,
        alive: true,
        hpRatio: 1,
        anim: 'reload',
        animTime: 0.2,
        inMelee: false,
        slope: 0.02,
        inForest: false,
        inFord: false,
        speedRatio: 0,
        hitRecoil: 0,
        weaponState: 1,
        attackVariant: 1,
        upperYawRad: 0.35,
        hitFlash: false,
      },
    ],
    wagonBuf,
    new Map([['train-wagon', 0]]),
  );
  assert.equal(decodeUnitTypeIndex(wagonBuf.flags[0]), 8);
  assert.equal(UNIT_TYPE_LIST[decodeUnitTypeIndex(wagonBuf.flags[0])], 'ming_wagon_artillery');
  assert.equal(ANIM_STATE_LIST[decodeAnimIndex(wagonBuf.flags[0])], 'reload');
  assert.equal(decodeWeaponState(wagonBuf.flags[0]), 1);

  // 六层混编：盾 > 枪 > 铳 > 弓 > 炮车，骑兵居外翼
  setActiveScenario('training');
  const types = [
    'ming_shield_guard',
    'ming_spearman',
    'ming_matchlock',
    'ming_archer',
    'ming_wagon_artillery',
    'ming_cavalry',
    'ming_cavalry',
  ] as const;
  const counts = [28, 28, 24, 18, 6, 9, 9];
  const centers = [
    { x: -16, z: 0 },
    { x: -22, z: -2 },
    { x: -28, z: 2 },
    { x: -34, z: -4 },
    { x: -42, z: 0 },
    { x: -30, z: -22 },
    { x: -30, z: 22 },
  ];

  for (const [label, targets] of [
    ['multiMove6', computeMultiSquadTargets(centers, 6, 0, Math.PI * 0.5, types, counts)],
    [
      'dragLine6',
      computeLineFormationTargets(centers, { x: 6, z: -24 }, { x: 6, z: 24 }, 1.38, types, counts),
    ],
  ] as const) {
    assert.equal(targets.length, 7, `${label}: expected 7 targets`);
    assert.ok(targets[0].x > targets[1].x + 3.0, `${label}: shield ahead of spear`);
    assert.ok(targets[1].x > targets[2].x + 4.0, `${label}: spear ahead of matchlock`);
    assert.ok(targets[2].x > targets[3].x + 3.0, `${label}: matchlock ahead of archer`);
    assert.ok(targets[3].x > targets[4].x + 2.5, `${label}: archer ahead of wagon artillery`);
    const infMinZ = Math.min(targets[0].z, targets[1].z, targets[2].z, targets[3].z, targets[4].z);
    const infMaxZ = Math.max(targets[0].z, targets[1].z, targets[2].z, targets[3].z, targets[4].z);
    const cavZs = [targets[5].z, targets[6].z].sort((a, b) => a - b);
    assert.ok(cavZs[0] < infMinZ - 2.5 && cavZs[1] > infMaxZ + 2.5, `${label}: cav on outer wings`);
    for (let i = 0; i < targets.length; i++) {
      assert.equal(isDeepWater(targets[i].x, targets[i].z), false);
      assert.equal(isTraversableTarget(targets[i].x, targets[i].z, isCavalryUnit(types[i])), true);
    }
  }
});

test('Worker-style company expand and SyncSimulationClient select the same company IDs', () => {
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  const sync = new SyncSimulationClient(0.5, 'sarhu');
  const companyId = level1VanguardCompanyId(2);
  const shieldId = level1VanguardSubunitId(2, 'shield');
  const expected = [
    level1VanguardSubunitId(2, 'shield'),
    level1VanguardSubunitId(2, 'spear'),
    level1VanguardSubunitId(2, 'matchlock'),
  ];

  const snapshot = sim.getState().squads;
  const expanded = expandCompanySelectionIds(snapshot, [shieldId]);
  assert.deepEqual([...expanded].sort(), [...expected].sort());
  const byCompany = expandCompanySelectionIds(snapshot, [companyId]);
  assert.deepEqual([...byCompany].sort(), [...expected].sort());

  // Worker optimistic path uses the same helper and isDrillSelectable filter.
  const optimistic = snapshot.map((sq) => ({
    ...sq,
    selected: isSquadSelectableForCommand(sq) && expanded.includes(sq.id),
  }));
  const optimisticIds = optimistic.filter((sq) => sq.selected).map((sq) => sq.id).sort();
  assert.deepEqual(optimisticIds, [...expected].sort());

  sim.selectSquads([shieldId], false);
  const simIds = sim.getState().squads.filter((sq) => sq.selected).map((sq) => sq.id).sort();
  assert.deepEqual(simIds, [...expected].sort());

  sync.selectSquads([shieldId], false);
  const syncIds = sync.getMetaState().squads.filter((sq) => sq.selected).map((sq) => sq.id).sort();
  assert.deepEqual(syncIds, simIds);

  const shield = snapshot.find((sq) => sq.id === shieldId)!;
  const hitSync = sync.selectSquadAt(shield.centerX, shield.centerZ, false);
  const hitSim = sim.selectSquadAt(shield.centerX, shield.centerZ, false);
  assert.equal(hitSync, companyId);
  assert.equal(hitSim, companyId);
  assert.equal(hitSync, hitSim);

  const afterClick = sync.getMetaState().squads.filter((sq) => sq.selected).map((sq) => sq.id).sort();
  assert.deepEqual(afterClick, [...expected].sort());
  sync.dispose();
});

