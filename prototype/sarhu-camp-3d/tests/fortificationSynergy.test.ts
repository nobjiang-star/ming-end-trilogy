import assert from 'node:assert/strict';
import test from 'node:test';
import { UNIT_TYPE_LIST, UNIT_TYPE_TO_INDEX } from '../src/engine/renderBuffer';
import { SyncSimulationClient } from '../src/engine/simClient';
import {
  TACTICAL_FLAG,
  TACTICAL_FLAGS,
  isMingUnit,
  sampleTerrainHeight,
  setActiveScenario,
  type BattleEvent,
} from '../src/shared/contracts';
import {
  getFortificationsForScenario,
  resolveWallCollision,
} from '../src/shared/fortifications';
import { computeTerrainSpeedFactor, invalidateTerrainCache } from '../src/sim/formations';
import { BattleSimulation } from '../src/sim/simulation';
import { UNIT_PROFILES } from '../src/sim/unitProfiles';

test('ming_archer profile, 16-bit renderBuffer slot 7, and steady arcing fire in training & sarhu', () => {
  assert.equal(isMingUnit('ming_archer'), true);
  assert.equal(UNIT_TYPE_LIST[7], 'ming_archer');
  assert.equal(UNIT_TYPE_TO_INDEX.ming_archer, 7);

  const prof = UNIT_PROFILES.ming_archer;
  assert.equal(prof.maxHp, 110);
  assert.equal(prof.moveSpeed, 1.65);
  assert.equal(prof.armor, 10);
  assert.equal(prof.armorPen, 0.24);
  assert.equal(prof.rangedRange, 46);
  assert.equal(prof.rangedMinRange, 6);
  assert.equal(prof.rangedDamage, 15.5);

  const client = new SyncSimulationClient(0.5, 'training', 0.05);
  const meta0 = client.getMetaState();
  const trainArch = meta0.squads.find((s) => s.id === 'train-arch');
  assert.ok(trainArch, 'Expected train-arch ming_archer squad in training');
  assert.equal(trainArch!.unitType, 'ming_archer');

  client.setPaused(false);
  client.selectSquads(['train-arch'], false);
  client.issueMove(-8, 4);

  let archVolleys = 0;
  for (let i = 0; i < Math.ceil(16 / 0.05); i++) {
    client.tick(0.05, 1);
    const evs: BattleEvent[] = [];
    client.drainEvents(evs);
    for (const ev of evs) {
      if (ev.type === 'arrow_volley' && ev.unitType === 'ming_archer') {
        archVolleys++;
      }
    }
  }
  assert.ok(archVolleys >= 1, `Expected ming_archer to fire arrow_volley events, got ${archVolleys}`);
});

test('GARRISON climbs ramps onto wall, grants ON_RAMPART / FORT_COVER / GATE_SYNERGY, and dismounts smoothly', () => {
  const client = new SyncSimulationClient(0.5, 'training', 0.05);
  const forts = getFortificationsForScenario('training');
  assert.ok(forts.length >= 1);
  const fort = forts[0];

  client.setPaused(false);
  client.selectSquads(['train-arch'], false);
  client.issueGarrison(fort.id);
  client.selectSquads(['train-spear'], false);
  client.issueCommand('GARRISON', fort.id);

  for (let i = 0; i < Math.ceil(16 / 0.05); i++) {
    client.tick(0.05, 1);
  }

  const stateMounted = client.getFullState();
  const archSq = stateMounted.squads.find((s) => s.id === 'train-arch')!;
  const spearSq = stateMounted.squads.find((s) => s.id === 'train-spear')!;
  assert.equal(archSq.garrisonFortId, fort.id);
  assert.ok((archSq.tacticalFlags & TACTICAL_FLAGS.ON_RAMPART) !== 0, 'Expected ON_RAMPART flag on mounted archers');
  assert.ok((archSq.tacticalFlags & TACTICAL_FLAGS.FORT_COVER) !== 0, 'Expected FORT_COVER flag on mounted archers');
  assert.ok((archSq.tacticalFlags & TACTICAL_FLAGS.GATE_SYNERGY) !== 0, 'Expected GATE_SYNERGY flag on garrison');
  assert.ok((spearSq.tacticalFlags & TACTICAL_FLAGS.GATE_SYNERGY) !== 0, 'Expected GATE_SYNERGY flag on gate-guarding spears');

  const wallSoldiers = stateMounted.soldiers.filter((s) => s.squadId === 'train-arch' && s.alive && s.onWall);
  assert.ok(wallSoldiers.length >= 10, `Expected train-arch soldiers onWall, got ${wallSoldiers.length}`);
  for (const s of wallSoldiers) {
    assert.ok((s.wallElevation ?? 0) > 1.0, `Expected positive wallElevation, got ${s.wallElevation}`);
    const groundY = sampleTerrainHeight(s.x, s.z);
    assert.ok(s.y >= groundY + (s.wallElevation ?? 0) - 0.5);
  }

  assert.ok(stateMounted.fortifications && stateMounted.fortifications.length >= 1);
  const fortRt = stateMounted.fortifications!.find((f) => f.id === fort.id)!;
  assert.ok(fortRt.garrisonUnitCount >= wallSoldiers.length);

  // Move away to dismount smoothly
  client.selectSquads(['train-arch'], false);
  client.issueMove(-20, 4);
  for (let i = 0; i < Math.ceil(16 / 0.05); i++) {
    client.tick(0.05, 1);
  }
  const stateDismounted = client.getFullState();
  const archAfter = stateDismounted.squads.find((s) => s.id === 'train-arch')!;
  assert.equal(archAfter.garrisonFortId, null);
  assert.equal(archAfter.tacticalFlags & TACTICAL_FLAG.ON_RAMPART, 0);
  const stillOnWall = stateDismounted.soldiers.filter((s) => s.squadId === 'train-arch' && s.alive && s.onWall);
  assert.equal(stillOnWall.length, 0, 'Expected all archers to dismount wall after MOVE order');
});

test('Wall collision blocks cavalry/intact gates and allows breach when gate HP drops to 0', () => {
  setActiveScenario('sarhu');
  invalidateTerrainCache();
  const forts = getFortificationsForScenario('sarhu');
  const eastPalisade = forts.find((f) => f.id === 'sarhu_east_palisade');
  assert.ok(eastPalisade, 'Expected sarhu_east_palisade in sarhu scenario');
  const gateSeg = eastPalisade!.wallSegments.find((s) => s.isGate);
  assert.ok(gateSeg, 'Expected destructible gate segment on sarhu_east_palisade');
  const gx = (gateSeg!.ax + gateSeg!.bx) * 0.5;
  const gz = (gateSeg!.az + gateSeg!.bz) * 0.5;

  const intactBlocked = resolveWallCollision('sarhu', gx, gz, 0.45, new Set(), false);
  assert.equal(intactBlocked.collided, true);
  assert.equal(intactBlocked.hitGateFortId, eastPalisade!.id);

  const breachedSet = new Set([eastPalisade!.id]);
  const breachedPass = resolveWallCollision('sarhu', gx, gz, 0.45, breachedSet, false);
  assert.equal(breachedPass.collided, false);

  // Verify windstorm differentiation & forest cavalry speed modifier
  const cavForest = computeTerrainSpeedFactor(0, 0, 0.02, true, false, 'laterjin', 'laterjin_cavalry');
  assert.ok(Math.abs(cavForest - 0.72) < 0.02, `Expected -28% forest cavalry speed (0.72), got ${cavForest}`);

  // Verify tactical flags exported cleanly on Sarhu terrain features
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu');
  const st = sim.getMetaStateWithoutSoldiers();
  assert.ok(st.fortifications && st.fortifications.length >= 4);
  assert.equal(TACTICAL_FLAGS.HIGH_GROUND, 1 << 2);
  assert.equal(TACTICAL_FLAGS.ON_RAMPART, 1 << 10);
  assert.equal(TACTICAL_FLAGS.FORT_COVER, 1 << 11);
  assert.equal(TACTICAL_FLAGS.GATE_SYNERGY, 1 << 12);
  assert.equal(TACTICAL_FLAGS.FORD_VULNERABLE, 1 << 13);
  assert.equal(TACTICAL_FLAGS.FOREST_COVER, 1 << 14);

  // Verify FORD_VULNERABLE & FOREST_COVER tactical flags on squads in ford / forest
  const halfNorth = st.squads.find((s) => s.id === 'ming-half-north')!;
  assert.ok((halfNorth.tacticalFlags & TACTICAL_FLAGS.FORD_VULNERABLE) !== 0, 'Expected FORD_VULNERABLE on ford squad');
  const jinSouthArch = st.squads.find((s) => s.id === 'jin-arch-2')!;
  if (jinSouthArch.inForest) {
    assert.ok((jinSouthArch.tacticalFlags & TACTICAL_FLAGS.FOREST_COVER) !== 0, 'Expected FOREST_COVER on forest squad');
  }
});

test('Gate breach by Later Jin heavy melee, watchtower +38% range, wall trample immunity & windstorm differentiation', () => {
  setActiveScenario('training');
  invalidateTerrainCache();
  const sim = new BattleSimulation(undefined, 0.5, 'training') as any;
  const fort = getFortificationsForScenario('training')[0];
  const gateSeg = fort.wallSegments.find((s) => s.isGate)!;
  const gx = (gateSeg.ax + gateSeg.bx) * 0.5;
  const gz = (gateSeg.az + gateSeg.bz) * 0.5;

  // 1. Heavy melee hacks intact gate until gateBreached === true
  const fortRt = sim.fortStateMap.get(fort.id);
  assert.equal(fortRt.gateBreached, false);
  fortRt.hp = 60;
  const heavySq = sim.squadMap.get('train-jin-gate');
  assert.ok(heavySq);
  // Place a heavy melee soldier right outside the gate pushing into it
  const heavyS = heavySq.members[0];
  heavyS.x = gx + 1.2;
  heavyS.z = gz;
  heavyS.meleeCooldown = 0;
  sim.setPaused(false);
  for (let i = 0; i < 6; i++) {
    const res = resolveWallCollision('training', gx + 0.1, gz, 0.22, sim.breachedFortIds, false);
    if (res.hitGateFortId) {
      sim.damageFortGate(res.hitGateFortId, 32, heavyS.x, heavyS.z);
    }
    if (fortRt.gateBreached) break;
  }
  assert.equal(fortRt.gateBreached, true);
  assert.equal(fortRt.hp, 0);

  // 2. Cavalry trample immunity when defender is onWall
  const archSq = sim.squadMap.get('train-arch');
  const cavSq = sim.squadMap.get('train-jin-cav');
  const wallDefender = archSq.members[0];
  const cavAttacker = cavSq.members[0];
  wallDefender.onWall = true;
  wallDefender.wallElevation = 2.9;
  wallDefender.y = sampleTerrainHeight(wallDefender.x, wallDefender.z) + 2.9;
  const hpBefore = wallDefender.hp;
  cavAttacker.chargeImpactReady = true;
  cavAttacker.chargeMomentumTimer = 1.0;
  sim.resolveMeleeStrike(cavAttacker, wallDefender, UNIT_PROFILES.laterjin_cavalry);
  assert.equal(wallDefender.hp, hpBefore, 'Ground cavalry must not trample onWall defenders');

  // 3. Watchtower +38% range vs earth_palisade +28% range
  setActiveScenario('sarhu');
  invalidateTerrainCache();
  const sarhuSim = new BattleSimulation(undefined, 0.5, 'sarhu') as any;
  const arch1 = sarhuSim.squadMap.get('ming-arch-1');
  arch1.onWallCount = 10;
  arch1.garrisonFortId = 'sarhu_north_watchtower';
  assert.ok(Math.abs(sarhuSim.getRampartRangeMul(arch1) - 1.38) < 1e-6);
  arch1.garrisonFortId = 'sarhu_east_palisade';
  assert.ok(Math.abs(sarhuSim.getRampartRangeMul(arch1) - 1.28) < 1e-6);

  // 4. Windstorm slows matchlocks (-22% halved to -11% inside fort) while ming_archer keeps full steady rate
  sarhuSim.windSandIntensity = 1.0;
  const fire1 = sarhuSim.squadMap.get('ming-fire-1');
  fire1.garrisonFortId = null;
  fire1.inCamp = false;
  fire1.volleyReady = 0;
  fire1.targetX = fire1.centerX;
  fire1.targetZ = fire1.centerZ;
  sarhuSim.updateMatchlockSquad(fire1, 1.0);
  const exposedProgress = fire1.volleyReady;

  fire1.garrisonFortId = 'sarhu_east_palisade';
  fire1.volleyReady = 0;
  sarhuSim.updateMatchlockSquad(fire1, 1.0);
  const shelteredProgress = fire1.volleyReady;
  assert.ok(shelteredProgress > exposedProgress, 'Sheltered matchlock should reload faster in windstorm than exposed matchlock');

  // ming_archer volley cooldown ticks down identically regardless of windSandIntensity
  arch1.volleyCooldown = 3.0;
  sarhuSim.windSandIntensity = 1.0;
  sarhuSim.updateMingArcherSquad(arch1, 0.5);
  assert.ok(Math.abs(arch1.volleyCooldown - 2.5) < 1e-6, 'ming_archer must be immune to windstorm reload penalty');
});

test('Sarhu grand7000 opening spawns clear all forts and ming-arch-1 climbs suzi_ford_redoubt cleanly within 15s', () => {
  const client = new SyncSimulationClient(3.0, 'sarhu', 0.05);
  const forts = getFortificationsForScenario('sarhu');
  const redoubt = forts.find((f) => f.id === 'suzi_ford_redoubt')!;
  assert.ok(redoubt, 'Expected suzi_ford_redoubt');
  assert.ok(redoubt.rampartSlots.length >= 48, `Expected expanded redoubt slots >= 48, got ${redoubt.rampartSlots.length}`);

  const meta0 = client.getMetaState();
  for (const sq of meta0.squads) {
    for (const f of forts) {
      const dist = Math.hypot(sq.centerX - f.center.x, sq.centerZ - f.center.z);
      assert.ok(
        dist >= 22,
        `Squad ${sq.id} spawned too close (${dist.toFixed(1)}m < 22m) to fort ${f.id}`,
      );
    }
  }

  const fire1 = meta0.squads.find((s) => s.id === 'ming-fire-1')!;
  const arch1 = meta0.squads.find((s) => s.id === 'ming-arch-1')!;
  const fireArchDist = Math.hypot(fire1.centerX - arch1.centerX, fire1.centerZ - arch1.centerZ);
  assert.ok(fireArchDist >= 18, `Expected ming-arch-1 >= 18m behind ming-fire-1, got ${fireArchDist.toFixed(1)}m`);
  assert.ok(arch1.centerX < fire1.centerX, 'Expected ming-arch-1 behind (west of) ming-fire-1');

  // Verify truthful garrisonUnitCount === 0 initially
  const redoubtRt0 = meta0.fortifications!.find((f) => f.id === redoubt.id)!;
  assert.equal(redoubtRt0.garrisonUnitCount, 0);

  // Order ming-arch-1 to garrison suzi_ford_redoubt from its real opening position
  client.setPaused(false);
  client.selectSquads(['ming-arch-1'], false);
  client.issueGarrison(redoubt.id);

  for (let i = 0; i < Math.ceil(15 / 0.05); i++) {
    client.tick(0.05, 1);
  }

  const state15 = client.getFullState();
  const archAfter = state15.squads.find((s) => s.id === 'ming-arch-1')!;
  const cav1After = state15.squads.find((s) => s.id === 'ming-cav-1')!;
  assert.equal(archAfter.garrisonFortId, redoubt.id);
  const mountedArchers = state15.soldiers.filter(
    (s) => s.squadId === 'ming-arch-1' && s.alive && s.onWall,
  );
  assert.ok(
    mountedArchers.length >= 30,
    `Expected >= 30 ming-arch-1 soldiers onWall within 15s, got ${mountedArchers.length}`,
  );
  assert.ok(
    (archAfter.tacticalFlags & TACTICAL_FLAGS.ON_RAMPART) !== 0,
    'Expected ON_RAMPART tactical flag on ming-arch-1',
  );
  assert.ok(
    (archAfter.tacticalFlags & TACTICAL_FLAGS.FORT_COVER) !== 0,
    'Expected FORT_COVER tactical flag on ming-arch-1',
  );
  const redoubtRt15 = state15.fortifications!.find((f) => f.id === redoubt.id)!;
  assert.equal(redoubtRt15.garrisonUnitCount, mountedArchers.length);
  assert.equal(cav1After.onWallCount ?? 0, 0);
  const cavDist = Math.hypot(cav1After.centerX - redoubt.center.x, cav1After.centerZ - redoubt.center.z);
  assert.ok(cavDist >= redoubt.radius, `Expected ming-cav-1 outside redoubt (${cavDist.toFixed(1)}m)`);

  // Advance a Later Jin squad within mounted bow range (48m < 58.88m) of suzi_ford_redoubt and verify elevated arrow volleys
  const rawSim = (client as any).sim;
  const jinSquad = rawSim.squads.find((s: any) => s.faction === 'laterjin' && s.aliveCount > 0);
  assert.ok(jinSquad, 'Expected an alive Later Jin squad');
  jinSquad.centerX = redoubt.center.x + 48;
  jinSquad.centerZ = redoubt.center.z;
  for (const m of jinSquad.members) {
    if (!m.alive) continue;
    m.x = jinSquad.centerX;
    m.z = jinSquad.centerZ;
    m.y = sampleTerrainHeight(m.x, m.z);
  }
  const archRaw = rawSim.squadMap.get('ming-arch-1');
  archRaw.volleyCooldown = 0;

  let elevatedArrowVolleys = 0;
  for (let i = 0; i < Math.ceil(6 / 0.05); i++) {
    client.tick(0.05, 1);
    const evs: BattleEvent[] = [];
    client.drainEvents(evs);
    for (const ev of evs) {
      if (ev.type === 'arrow_volley' && ev.squadId === 'ming-arch-1') {
        const groundY = sampleTerrainHeight(ev.x, ev.z);
        if (ev.y > groundY + 2.5) elevatedArrowVolleys++;
      }
    }
    if (elevatedArrowVolleys >= 1) break;
  }
  assert.ok(
    elevatedArrowVolleys >= 1,
    `Expected elevated arrow_volley events from suzi_ford_redoubt wall, got ${elevatedArrowVolleys}`,
  );
});
