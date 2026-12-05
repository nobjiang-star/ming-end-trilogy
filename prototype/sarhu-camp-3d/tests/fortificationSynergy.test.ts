import assert from 'node:assert/strict';
import test from 'node:test';
import { UNIT_TYPE_LIST, UNIT_TYPE_TO_INDEX } from '../src/engine/renderBuffer';
import { SyncSimulationClient } from '../src/engine/simClient';
import {
  getActivePalisadeArcs,
  TACTICAL_FLAGS,
  isMingUnit,
  setActiveScenario,
  type BattleEvent,
} from '../src/shared/contracts';
import {
  findFortificationAt,
  getFortificationWallElevation,
  getFortificationsForScenario,
  resolveWallCollision,
} from '../src/shared/fortifications';
import { computeTerrainSpeedFactor, invalidateTerrainCache, isBlockedByPalisade, steerAroundPalisade } from '../src/sim/formations';
import { LEVEL1_FORT_EAST_PASS, LEVEL1_FORT_SUZI_CAMP } from '../src/shared/level1Campaign';
import { BattleSimulation } from '../src/sim/simulation';
import { UNIT_PROFILES } from '../src/sim/unitProfiles';

test('ming_archer profile, 16-bit renderBuffer slot 7, and a single ordered archer volley on the open range', () => {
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

  client.loadTrainingDrill('drill_fire_archer');
  client.setPaused(false);
  client.selectSquads(['train-arch'], false);
  client.issueGroundFire(trainArch.centerX + 24, trainArch.centerZ);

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
  assert.equal(archVolleys, 1, 'One accepted ground order should fire one volley');
  assert.equal(client.getMetaState().trainingDrillCleared, false, 'A shot before reaching the archer flag cannot complete the lesson');
});

test('Training has open ground at the former gate, wall and all four palisade arcs', () => {
  const client = new SyncSimulationClient(0.5, 'training', 0.05);
  assert.deepEqual(getFortificationsForScenario('training'), []);
  assert.deepEqual(client.getMetaState().fortifications, []);
  assert.deepEqual(getActivePalisadeArcs(), []);
  const oldWalls = [-2.2, -0.8, 0.8, 2.2].map(a => ({
    x: 52 + 28 * Math.cos(a), z: 28 * Math.sin(a),
  }));
  for (const { x, z } of [{ x: -44, z: 25 }, { x: -44, z: 16 }, ...oldWalls]) {
    assert.equal(findFortificationAt('training', x, z), null);
    assert.equal(getFortificationWallElevation('training', x, z), 0);
    assert.deepEqual(resolveWallCollision('training', x, z, 0.8), { x, z, collided: false, hitGateFortId: null });
    assert.equal(isBlockedByPalisade(x, z, 1.2), false);
    assert.deepEqual(steerAroundPalisade(52, 0, x, z), { x, z });
  }
  client.selectSquads(['train-arch'], false);
  client.issueMove(-44, 25);
  const arch = client.getMetaState().squads.find(s => s.id === 'train-arch')!;
  assert.equal(arch.command, 'MOVE');
  assert.equal(arch.garrisonFortId, null);
  assert.equal(arch.tacticalFlags & (TACTICAL_FLAGS.ON_RAMPART | TACTICAL_FLAGS.FORT_COVER), 0);
});

test('Sarhu former gates and ramparts are open to troops, while terrain effects still apply', () => {
  setActiveScenario('sarhu');
  invalidateTerrainCache();
  const sarhuForts = getFortificationsForScenario('sarhu');
  assert.deepEqual(sarhuForts.map((f) => f.id).sort(), [LEVEL1_FORT_EAST_PASS, LEVEL1_FORT_SUZI_CAMP].sort());
  assert.ok(sarhuForts.every((f) => f.faction === 'laterjin' && (f.kind === 'earth_palisade' || f.kind === 'earthwork_redoubt')));
  assert.deepEqual(getFortificationsForScenario('training'), []);
  assert.deepEqual(getActivePalisadeArcs(), []);
  // Open ground well away from the two field works stays clear.
  for (const [x, z] of [[-234, 192], [-282, 168], [-130, -24], [180, 180]]) {
    assert.equal(findFortificationAt('sarhu', x, z, 12), null);
    assert.equal(getFortificationWallElevation('sarhu', x, z), 0);
    assert.deepEqual(resolveWallCollision('sarhu', x, z, 1.2), { x, z, collided: false, hitGateFortId: null });
  }
  // Courtyard interiors are walkable; the palisade body itself still collides (open gates are not stone gatehouses).
  const pass = sarhuForts.find((f) => f.id === LEVEL1_FORT_EAST_PASS)!;
  assert.equal(findFortificationAt('sarhu', pass.center.x, pass.center.z, 12)?.id, LEVEL1_FORT_EAST_PASS);
  assert.equal(resolveWallCollision('sarhu', pass.center.x, pass.center.z, 1.2).collided, false);

  // Verify windstorm differentiation & forest cavalry speed modifier
  const cavForest = computeTerrainSpeedFactor(0, 0, 0.02, true, false, 'laterjin', 'laterjin_cavalry');
  assert.ok(Math.abs(cavForest - 0.72) < 0.02, `Expected -28% forest cavalry speed (0.72), got ${cavForest}`);

  // Verify tactical flags exported cleanly on Sarhu terrain features
  const sim = new BattleSimulation(undefined, 0.5, 'sarhu', 'mass-benchmark');
  const st = sim.getMetaStateWithoutSoldiers();
  assert.deepEqual(st.fortifications.map((f) => f.id).sort(), [LEVEL1_FORT_EAST_PASS, LEVEL1_FORT_SUZI_CAMP].sort());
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

test('Open-ground archers retain windstorm immunity', () => {
  setActiveScenario('sarhu');
  const sarhuSim = new BattleSimulation(undefined, 0.5, 'sarhu', 'mass-benchmark') as any;
  const arch1 = sarhuSim.squadMap.get('ming-arch-1');
  // ming_archer volley cooldown ticks down identically regardless of windSandIntensity
  arch1.volleyCooldown = 3.0;
  sarhuSim.windSandIntensity = 1.0;
  sarhuSim.updateMingArcherSquad(arch1, 0.5);
  assert.ok(Math.abs(arch1.volleyCooldown - 2.5) < 1e-6, 'ming_archer must be immune to windstorm reload penalty');
});

test('Sarhu grand7000 opens with archer spacing and no wall bonuses at the former redoubt', () => {
  const client = new SyncSimulationClient(3.0, 'sarhu', 0.05, 'mass-benchmark');
  const meta0 = client.getMetaState();
  const fire1 = meta0.squads.find((s) => s.id === 'ming-fire-1')!;
  const arch1 = meta0.squads.find((s) => s.id === 'ming-arch-1')!;
  const fireArchDist = Math.hypot(fire1.centerX - arch1.centerX, fire1.centerZ - arch1.centerZ);
  assert.ok(fireArchDist >= 18, `Expected ming-arch-1 >= 18m behind ming-fire-1, got ${fireArchDist.toFixed(1)}m`);
  assert.ok(arch1.centerX < fire1.centerX, 'Expected ming-arch-1 behind (west of) ming-fire-1');

  client.selectSquads(['ming-arch-1'], false);
  client.issueMove(-130, -24);
  const state = client.getFullState();
  assert.equal(state.squads.find(s => s.id === 'ming-arch-1')!.command, 'MOVE');
  assert.deepEqual(state.fortifications.map((f) => f.id).sort(), [LEVEL1_FORT_EAST_PASS, LEVEL1_FORT_SUZI_CAMP].sort());
  assert.ok(state.squads.every(s => !s.garrisonFortId && !s.onWallCount));
  assert.ok(state.soldiers.every(s => !s.onWall));
  assert.ok(state.squads.every(s => !(s.tacticalFlags & (TACTICAL_FLAGS.FORT_COVER | TACTICAL_FLAGS.ON_RAMPART | TACTICAL_FLAGS.GATE_SYNERGY))));
});
