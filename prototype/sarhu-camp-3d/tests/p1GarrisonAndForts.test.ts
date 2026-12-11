import assert from 'node:assert/strict';
import test from 'node:test';
import { RtsInputController } from '../src/engine/inputController';
import { CAMPAIGN_CAMP_DRESSING } from '../src/shared/campaignCampDressing';
import {
  FORT_GATE_CLEARANCE_M,
  FORT_PLATFORM_HEIGHT_M,
  FORT_TOWER_DECK_HEIGHT_M,
  FORT_TOWER_DEFAULT_GARRISON,
  FORT_TOWER_MAX_GARRISON,
  pointInPolygonXZ,
} from '../src/shared/campaignFortProfile';
import {
  TACTICAL_FLAG,
  getSarhuBakedTerrain,
  sampleTerrainHeight,
  setActiveScenario,
  type BattleEvent,
} from '../src/shared/contracts';
import {
  computeRampartAssignments,
  getFortificationsForScenario,
  hitTestFortificationForOrder,
  selectBestFriendlyFortForGarrison,
} from '../src/shared/fortifications';
import {
  LEVEL1_CAPTURE_POINTS,
  LEVEL1_FORT_EAST_PASS,
  LEVEL1_FORT_SUZI_CAMP,
} from '../src/shared/level1Campaign';
import { DOCTRINE_GEOMETRY_TUNING } from '../src/sim/combatTuning';
import { COMPANY_PASSAGE_TUNING, passageKindAt } from '../src/sim/companyFormations';
import {
  BattleSimulation,
  FORT_COVER_MORALE_MUL,
  FORT_COVER_RANGED_TAKEN_MUL,
  RAMPART_RANGED_DMG_MUL,
  RAMPART_RANGE_MUL,
  TOWER_RANGE_MUL,
} from '../src/sim/simulation';

function stepSim(sim: BattleSimulation, seconds: number, dt = 0.05): BattleEvent[] {
  const steps = Math.max(1, Math.round(seconds / dt));
  const events: BattleEvent[] = [];
  for (let i = 0; i < steps; i++) {
    const evs = sim.stepOnly(dt);
    for (let j = 0; j < evs.length; j++) events.push(evs[j]);
  }
  return events;
}

function relocateSquadMembers(
  sq: {
    centerX: number;
    centerZ: number;
    targetX: number;
    targetZ: number;
    members: Array<{
      alive: boolean;
      x: number;
      y: number;
      z: number;
      slotX: number;
      slotZ: number;
      onWall: boolean;
      onTowerSlot: boolean;
      wallElevation: number;
      garrisonClimbing: boolean;
      dismounting: boolean;
      dismountFortId: string | null;
      rampPhase: string;
      rampLaneIdx: number;
    }>;
  },
  cx: number,
  cz: number,
  spacing = 0.85,
  cols = 10,
): void {
  const alive = sq.members.filter((m) => m.alive);
  const rows = Math.ceil(alive.length / cols);
  for (let i = 0; i < alive.length; i++) {
    const m = alive[i];
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = cx + (col - (cols - 1) * 0.5) * spacing;
    const z = cz + (row - (rows - 1) * 0.5) * spacing;
    m.x = x;
    m.z = z;
    m.y = sampleTerrainHeight(x, z);
    m.slotX = x;
    m.slotZ = z;
    m.onWall = false;
    m.onTowerSlot = false;
    m.wallElevation = 0;
    m.garrisonClimbing = false;
    m.dismounting = false;
    m.dismountFortId = null;
    m.rampPhase = 'none';
    m.rampLaneIdx = -1;
  }
  sq.centerX = cx;
  sq.centerZ = cz;
  sq.targetX = cx;
  sq.targetZ = cz;
}

test('P1 §1: one formal gate per camp, east south bypass passageKindAt !== gate, and GATE_MAX_ABREAST=2 only on formal gate', () => {
  setActiveScenario('sarhu');
  const forts = getFortificationsForScenario('sarhu');
  assert.equal(forts.length, 2);

  for (const camp of CAMPAIGN_CAMP_DRESSING) {
    assert.equal(camp.gateAngles.length, 1, `${camp.id} must expose exactly 1 formal gate angle`);
  }
  for (const fort of forts) {
    const gates = fort.wallSegments.filter((s) => s.isGate);
    assert.equal(gates.length, 1, `${fort.id} must have exactly 1 formal gate segment`);
  }

  // 唯一正式门（门楣三开间 24m）判为 'gate'
  assert.equal(FORT_GATE_CLEARANCE_M, 24);
  assert.equal(COMPANY_PASSAGE_TUNING.GATE_MAX_ABREAST, 2);
  assert.equal(passageKindAt(-122.174, 18), 'gate');
  assert.equal(passageKindAt(18.914, 56), 'gate');

  // 东坡南侧天然缓坡迂回道：passageKindAt 不得判 'gate'，且辽东轻骑可通行
  const terrain = getSarhuBakedTerrain();
  for (const pt of [
    { x: 36, z: 85 },
    { x: 40, z: 86 },
    { x: 32, z: 84 },
  ]) {
    assert.notEqual(
      passageKindAt(pt.x, pt.z),
      'gate',
      `east south bypass (${pt.x},${pt.z}) must not be classified as gate`,
    );
    assert.equal(
      terrain.isPassable(pt.x, pt.z, true),
      true,
      `east south bypass (${pt.x},${pt.z}) must stay passable for cavalry`,
    );
  }
});

test('P1 §2.4 & §3: computeRampartAssignments prefers towerSlots (cap 20, max 24) then double-rank rampart; combat mul constants locked', () => {
  setActiveScenario('sarhu');
  const forts = getFortificationsForScenario('sarhu');
  const suzi = forts.find((f) => f.id === LEVEL1_FORT_SUZI_CAMP)!;
  const east = forts.find((f) => f.id === LEVEL1_FORT_EAST_PASS)!;
  assert.ok(suzi && east);

  // 渡口营 1 座箭台：15 人全部优先上箭台（6.50m）
  const s15 = computeRampartAssignments(suzi, 15);
  assert.equal(s15.length, 15);
  assert.equal(s15.filter((s) => s.isTower && s.yOffset === FORT_TOWER_DECK_HEIGHT_M).length, 15);

  // 渡口营 80 人：先填箭台默认 20 人，余下 60 人上夯土马道（3.00m），全员有墙位且无 NaN
  const s80 = computeRampartAssignments(suzi, 80);
  assert.equal(s80.length, 80);
  assert.equal(s80.filter((s) => s.isTower).length, FORT_TOWER_DEFAULT_GARRISON);
  assert.equal(s80.filter((s) => !s.isTower && s.yOffset === FORT_PLATFORM_HEIGHT_M).length, 60);
  for (const sl of s80) {
    assert.ok(Number.isFinite(sl.x) && Number.isFinite(sl.z) && Number.isFinite(sl.yOffset));
  }

  // 渡口营超满 260 人：箭台封顶 maxCap=24，溢出落地面预备队（yOffset=0）
  const s260 = computeRampartAssignments(suzi, 260);
  assert.equal(s260.filter((s) => s.isTower).length, FORT_TOWER_MAX_GARRISON);
  assert.ok(s260.some((s) => s.yOffset === 0));

  // 东坡要隘 2 座箭台：40 人填满两座箭台（每座 20），132 人全部上箭台(40)+马道(92)
  const e40 = computeRampartAssignments(east, 40);
  assert.equal(e40.filter((s) => s.isTower).length, 40);
  const e132 = computeRampartAssignments(east, 132);
  assert.equal(e132.filter((s) => s.isTower).length, 40);
  assert.equal(e132.filter((s) => !s.isTower && s.yOffset === FORT_PLATFORM_HEIGHT_M).length, 92);

  // 锁定战斗乘子常数
  assert.equal(FORT_COVER_RANGED_TAKEN_MUL, 0.55);
  assert.equal(FORT_COVER_MORALE_MUL, 0.70);
  assert.equal(TOWER_RANGE_MUL, 1.38);
  assert.equal(RAMPART_RANGE_MUL, 1.28);
  assert.equal(RAMPART_RANGED_DMG_MUL, 1.2);
  assert.equal(DOCTRINE_GEOMETRY_TUNING.LOS_HEIGHT_ADVANTAGE_M, 1.8);

  // 右键命中区分：墙/箭台 -> 'wall'，坡脚/营内 -> 'interior_or_ramp'
  assert.equal(hitTestFortificationForOrder(suzi, suzi.towerSlots![0].x, suzi.towerSlots![0].z), 'wall');
  assert.equal(
    hitTestFortificationForOrder(suzi, suzi.rampLanes![0].foot.x, suzi.rampLanes![0].foot.z),
    'interior_or_ramp',
  );
  assert.equal(hitTestFortificationForOrder(suzi, suzi.center.x, suzi.center.z), 'interior_or_ramp');
});

test('P1 §2.1 & §1: ownership sync on capture/loss, gateBreached starts false, triggers on formal-gate melee breach, resets false on flip', () => {
  const sim = new BattleSimulation(undefined, 1.0, 'sarhu', 'campaign');
  const initState = sim.getState();

  // 开局两寨均归 laterjin，且绝不因 maxHp==0 判成 gateBreached=true
  for (const f of initState.fortifications) {
    assert.equal(f.ownerFaction, 'laterjin');
    assert.equal(f.gateBreached, false, `${f.id} must start with gateBreached=false`);
  }
  assert.equal(
    selectBestFriendlyFortForGarrison('sarhu', -108, 18, initState.fortifications),
    null,
  );

  // 清空渡口营守军并将足够明军先遣放入 cp_suzi_ford 完成占领
  const squadMap = (sim as any).squadMap as Map<string, any>;
  for (const id of ['jin-ford-garrison', 'jin-ford-patrol', 'jin-ford-skirmish-cav']) {
    const sq = squadMap.get(id);
    if (sq) {
      for (const m of sq.members) m.alive = false;
    }
  }
  const fordCp = LEVEL1_CAPTURE_POINTS[0];
  for (const id of [
    'ming-vanguard-1-shield',
    'ming-vanguard-1-spear',
    'ming-vanguard-2-shield',
    'ming-vanguard-2-spear',
  ]) {
    relocateSquadMembers(squadMap.get(id), fordCp.x, fordCp.z, 0.9, 10);
  }
  stepSim(sim, 9.0);

  const afterCapture = sim.getState();
  const suziCp = afterCapture.capturePoints!.find((c) => c.id === 'cp_suzi_ford')!;
  const suziFortSt = afterCapture.fortifications.find((f) => f.id === LEVEL1_FORT_SUZI_CAMP)!;
  const suziDef = (sim as any).fortDefMap.get(LEVEL1_FORT_SUZI_CAMP);
  assert.equal(suziCp.owner, 'ming');
  assert.equal(suziFortSt.ownerFaction, 'ming');
  assert.equal(suziDef.faction, 'ming');
  assert.equal(suziFortSt.gateBreached, false, 'gateBreached must reset false on ownership change');

  // 夺营后 selectBestFriendlyFortForGarrison 必须能选中渡口营
  const picked = selectBestFriendlyFortForGarrison(
    'sarhu',
    fordCp.x,
    fordCp.z,
    afterCapture.fortifications,
  );
  assert.ok(picked);
  assert.equal(picked.fort.id, LEVEL1_FORT_SUZI_CAMP);

  // 敌近战进入渡口营正式门内侧营区 -> gateBreached=true
  const jinFord = squadMap.get('jin-ford-garrison');
  jinFord.members[0].alive = true;
  jinFord.members[0].hp = 175;
  jinFord.members[0].x = -118.5;
  jinFord.members[0].z = 18.0;
  jinFord.members[0].y = sampleTerrainHeight(-118.5, 18.0);
  jinFord.members[0].onWall = false;
  jinFord.orderState = 'STEADY';
  jinFord.aliveCount = 1;
  assert.equal(pointInPolygonXZ(suziDef.polylineVerts, -118.5, 18.0), true);
  stepSim(sim, 0.1);
  assert.equal(
    sim.getState().fortifications.find((f) => f.id === LEVEL1_FORT_SUZI_CAMP)!.gateBreached,
    true,
    'enemy melee inside formal gate interior must set gateBreached=true',
  );

  // 失守回滚：清走明军并让后金重夺 cp_suzi_ford -> ownerFaction 回滚为 laterjin 且 gateBreached 复位 false
  for (const id of [
    'ming-vanguard-1-shield',
    'ming-vanguard-1-spear',
    'ming-vanguard-2-shield',
    'ming-vanguard-2-spear',
  ]) {
    relocateSquadMembers(squadMap.get(id), -210, 18, 0.9, 10);
  }
  for (let i = 0; i < 65; i++) {
    jinFord.members[i].alive = true;
    jinFord.members[i].hp = 175;
  }
  relocateSquadMembers(jinFord, fordCp.x, fordCp.z, 0.9, 10);
  stepSim(sim, 9.0);
  const afterLoss = sim.getState();
  const suziFortLost = afterLoss.fortifications.find((f) => f.id === LEVEL1_FORT_SUZI_CAMP)!;
  assert.equal(suziFortLost.ownerFaction, 'laterjin');
  assert.equal(suziDef.faction, 'laterjin');
  assert.equal(suziFortLost.gateBreached, false);
});

test('P1 §2.3 & §5: 80 matchlocks mount Suzi camp via ramp within 10s (no instant snap), fire elevated 火铳白烟, and dismount via ramp within 10s', () => {
  const sim = new BattleSimulation(undefined, 1.0, 'sarhu', 'campaign');
  const squadMap = (sim as any).squadMap as Map<string, any>;

  // 模拟已夺占渡口营（所有权转 ming）并清除渡口营原守军
  (sim as any).syncFortOwnership(LEVEL1_FORT_SUZI_CAMP, 'ming');
  for (const id of ['jin-ford-garrison', 'jin-ford-patrol', 'jin-ford-skirmish-cav']) {
    const sq = squadMap.get(id);
    if (sq) for (const m of sq.members) m.alive = false;
  }

  // 80 名鸟铳夹具（两队鸟铳子队 40+40=80，不改战役编制）置于营内地面
  const m1 = squadMap.get('ming-vanguard-1-matchlock');
  const m2 = squadMap.get('ming-vanguard-2-matchlock');
  relocateSquadMembers(m1, -108, 16, 0.85, 8);
  relocateSquadMembers(m2, -108, 20, 0.85, 8);

  // 仅选中这 80 名鸟铳下达 GARRISON
  for (const sq of squadMap.values()) sq.selected = false;
  m1.selected = true;
  m2.selected = true;
  sim.issueCommand('GARRISON', LEVEL1_FORT_SUZI_CAMP);

  // 1 tick 后不得近距瞬切全员 onWall（已取消 distToRamp<=6.6 / distToSlot<=4.5 瞬切）
  stepSim(sim, 0.05);
  const earlyOnWall = [...m1.members, ...m2.members].filter((m: any) => m.alive && m.onWall).length;
  assert.equal(earlyOnWall, 0, 'soldiers must walk along rampLanes rather than snapping onWall immediately');

  // 10s 内 80 名鸟铳全部经斜坡走上箭台(6.50m)或夯土马道(3.00m)
  stepSim(sim, 9.95);
  const all80 = [...m1.members, ...m2.members].filter((m: any) => m.alive);
  assert.equal(all80.length, 80);
  const onWall80 = all80.filter((m: any) => m.onWall);
  assert.equal(onWall80.length, 80, `all 80 matchlocks must be onWall within 10s, got ${onWall80.length}`);
  assert.ok(
    all80.some((m: any) => m.onTowerSlot && m.wallElevation >= FORT_TOWER_DECK_HEIGHT_M - 0.1),
    'tower slots must be populated at 6.50m elevation',
  );
  assert.ok(
    all80.some((m: any) => !m.onTowerSlot && m.wallElevation >= FORT_PLATFORM_HEIGHT_M - 0.1),
    'rampart slots must be populated at 3.00m elevation',
  );

  // TOWER_RANGE_MUL 1.38 按 towerSlot 触发（渡口营 kind 为 earth_palisade，非 watchtower）
  const towerSq = m1.onTowerCount > 0 ? m1 : m2;
  assert.equal((sim as any).getRampartRangeMul(towerSq), TOWER_RANGE_MUL);
  assert.ok((towerSq.tacticalFlags & TACTICAL_FLAG.ON_RAMPART) !== 0);
  assert.ok((towerSq.tacticalFlags & TACTICAL_FLAG.FORT_COVER) !== 0);

  // 墙头鸟铳向营外目标射击：火铳白烟事件 y 必须为墙头/箭台高程
  const jinTarget = squadMap.get('jin-ford-garrison');
  for (let i = 0; i < 40; i++) {
    jinTarget.members[i].alive = true;
    jinTarget.members[i].hp = 175;
  }
  jinTarget.orderState = 'STEADY';
  relocateSquadMembers(jinTarget, -148, 18, 1.1, 8);
  m1.volleyReady = 1.0;
  m1.rankCooldowns = [0, 0, 0];
  m2.volleyReady = 1.0;
  m2.rankCooldowns = [0, 0, 0];
  const fireEvents = stepSim(sim, 4.0);
  const volleyEv = fireEvents.find(
    (e) => e.type === 'matchlock_volley' && (e.squadId === m1.id || e.squadId === m2.id),
  );
  assert.ok(volleyEv, 'garrisoned matchlocks must emit matchlock_volley event');
  assert.ok(
    volleyEv.y >= sampleTerrainHeight(volleyEv.x, volleyEv.z) + 2.5,
    `火铳白烟 y=${volleyEv.y.toFixed(2)} must reflect wall/tower elevation`,
  );

  // 清走靶子，测试再按 G 下墙：不得瞬移，10s 内 80 人全部沿斜坡离墙着地
  for (const m of jinTarget.members) m.alive = false;
  sim.clearSelectedGarrison();
  stepSim(sim, 0.05);
  const stillUpAfter1Tick = all80.filter((m: any) => m.onWall || m.wallElevation > 0.1).length;
  assert.ok(stillUpAfter1Tick > 0, 'dismount must walk down ramp rather than teleporting to ground');

  stepSim(sim, 9.95);
  const stillElevated = all80.filter((m: any) => m.onWall || m.wallElevation > 0.01).length;
  assert.equal(stillElevated, 0, `all 80 matchlocks must descend to ground within 10s, still elevated=${stillElevated}`);

  // 近战（刀牌/长枪）与骑兵严禁登墙
  const sh1 = squadMap.get('ming-vanguard-1-shield');
  const cav = squadMap.get('ming-liaodong-cav-1');
  relocateSquadMembers(sh1, -108, 18, 0.9, 10);
  for (const sq of squadMap.values()) sq.selected = false;
  sh1.selected = true;
  cav.selected = true;
  sim.issueCommand('GARRISON', LEVEL1_FORT_SUZI_CAMP);
  stepSim(sim, 3.0);
  assert.equal(sh1.onWallCount, 0, 'melee shield guard must defend gate, never mount walls');
  assert.equal(cav.onWallCount, 0, 'cavalry must escort outside gate, never mount walls');
});

test('P1 §4 & §5: east pass archers auto-GARRISON towers/rampart (>=60% onWall) and fire outward; skirmish cav stays east (centerX > -170); capture evicts jin off wall', () => {
  const sim = new BattleSimulation(undefined, 1.0, 'sarhu', 'campaign');
  const squadMap = (sim as any).squadMap as Map<string, any>;

  // 在东坡西门外 19m 处放置明军侦察目标（处于东坡箭台/马道射程内）
  const probe = squadMap.get('ming-vanguard-5-shield');
  relocateSquadMembers(probe, 0, 56, 1.0, 10);

  const evs = stepSim(sim, 10.0);
  const passArchers = squadMap.get('jin-pass-garrison');
  const fordMelee = squadMap.get('jin-ford-garrison');
  const fordCav = squadMap.get('jin-ford-skirmish-cav');
  const passCav = squadMap.get('jin-pass-skirmish-cav');

  const onWallRatio = passArchers.onWallCount / Math.max(1, passArchers.aliveCount);
  assert.ok(
    onWallRatio >= 0.6,
    `jin-pass-garrison must auto-GARRISON >=60% onWall within 10s, got ${(onWallRatio * 100).toFixed(1)}%`,
  );
  assert.ok(passArchers.onTowerCount > 0, 'east pass archers must fill towerSlots first');

  const archerFire = evs.filter(
    (e) => e.type === 'arrow_volley' && e.squadId === 'jin-pass-garrison',
  );
  assert.ok(archerFire.length > 0, 'east pass archers must fire outward from walls/towers');

  // 渡口近战绝不登墙
  assert.equal(fordMelee.onWallCount, 0, 'ford melee must hold gate/abatis, never mount walls');
  // 50 游骑绝不追过浑河西岸（centerX > -170）
  assert.ok(fordCav.centerX > -170, `ford skirmish cav crossed west of Hun: ${fordCav.centerX}`);
  assert.ok(passCav.centerX > -170, `pass skirmish cav crossed west of Hun: ${passCav.centerX}`);

  // 明军夺取东坡后：后金守军紧急下墙撤离，不再驻防东坡
  const eastCp = (sim as any).capturePoints.find((c: any) => c.id === 'cp_east_pass');
  eastCp.owner = 'ming';
  eastCp.progress = 1;
  (sim as any).syncFortOwnership(LEVEL1_FORT_EAST_PASS, 'ming');
  stepSim(sim, 10.0);
  assert.equal(passArchers.garrisonFortId, null, 'lost fort must stop laterjin garrison');
  assert.equal(passArchers.onWallCount, 0, 'laterjin archers must descend off wall after capture');
});

test('P1 §3: fortCoverMul=0.55 on wall and fortCoverMoraleMul=0.70 strictly gated on onWall/FORT_COVER (ADR-053 training isolated)', () => {
  const sim = new BattleSimulation(undefined, 1.0, 'sarhu', 'campaign');
  const squadMap = (sim as any).squadMap as Map<string, any>;

  // 置于帅旗 45m 光环外并设 EXPOSED，隔离无关士气乘子
  const groundSq = squadMap.get('ming-vanguard-3-shield');
  const wallSq = squadMap.get('ming-vanguard-4-shield');
  relocateSquadMembers(groundSq, 120, -120, 1.0, 10);
  relocateSquadMembers(wallSq, 150, -120, 1.0, 10);
  groundSq.morale = 80;
  wallSq.morale = 80;
  groundSq.onWallCount = 0;
  groundSq.tacticalFlags = 0;
  wallSq.onWallCount = 10;
  wallSq.tacticalFlags = TACTICAL_FLAG.ON_RAMPART | TACTICAL_FLAG.FORT_COVER;

  (sim as any).applyMoraleLoss(groundSq, -6.0);
  (sim as any).applyMoraleLoss(wallSq, -6.0);

  const groundLoss = 80 - groundSq.morale;
  const wallLoss = 80 - wallSq.morale;
  assert.ok(Math.abs(groundLoss - 6.0) < 1e-6, `ground unit must not receive 0.70 morale cover, got loss=${groundLoss}`);
  assert.ok(Math.abs(wallLoss - 4.2) < 1e-6, `onWall unit must receive 0.70 morale cover (4.2), got loss=${wallLoss}`);

  // ADR-053：演武校场无工事，fortCoverMoraleMul 不对 training 部队生效
  const trainSim = new BattleSimulation(undefined, 1.0, 'training');
  assert.deepEqual(getFortificationsForScenario('training'), []);
  const trainSq = (trainSim as any).squads.find((s: any) => s.faction === 'ming');
  trainSq.morale = 80;
  trainSq.onWallCount = 10;
  trainSq.tacticalFlags = TACTICAL_FLAG.FORT_COVER;
  // 清掉 defend+dense，避免再叠 ×0.8；只保留 training 基础 ×0.55，断言未误乘 fortCover 0.70（否则会变成 3.85）
  trainSq.trainingPosture = 'attack';
  trainSq.formationShape = 'line';
  (trainSim as any).applyMoraleLoss(trainSq, -10.0);
  const trainLoss = 80 - trainSq.morale;
  assert.ok(Math.abs(trainLoss - 5.5) < 1e-6, `training morale loss must not apply fortCoverMoraleMul=0.70, got ${trainLoss}`);
});

test('P1 §0: RtsInputController splits bare KeyG -> onGarrisonToggle vs Alt+G -> fords bookmark, keeping KeyY 擂鼓 unchanged', () => {
  const prevWindow = (globalThis as any).window;
  const prevInput = (globalThis as any).HTMLInputElement;
  const prevTextarea = (globalThis as any).HTMLTextAreaElement;

  const winListeners = new Map<string, (ev: any) => void>();
  (globalThis as any).window = {
    addEventListener: (type: string, fn: (ev: any) => void) => winListeners.set(type, fn),
    removeEventListener: (type: string) => winListeners.delete(type),
  };
  (globalThis as any).HTMLInputElement = class {};
  (globalThis as any).HTMLTextAreaElement = class {};

  const fakeCanvas = {
    parentElement: null,
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
    hasPointerCapture: () => false,
    setPointerCapture() {},
    releasePointerCapture() {},
  } as unknown as HTMLCanvasElement;
  const fakeBox = { classList: { add() {}, remove() {} }, style: {} } as unknown as HTMLElement;

  let garrisonCalls = 0;
  let drumCalls = 0;
  const bookmarks: Array<[string, string]> = [];

  try {
    const ctrl = new RtsInputController(fakeBox, {
      getCanvas: () => fakeCanvas,
      getCamera: () => ({}) as any,
      getTerrainMesh: () => ({}) as any,
      getScenarioConfig: () => ({ id: 'sarhu', allowWithdraw: true }) as any,
      getState: () => ({ squads: [] }) as any,
      getRenderBuffer: () => ({ count: 0, floats: new Float32Array(0), flags: new Uint32Array(0), squadIndices: new Uint8Array(0) }) as any,
      isBriefingOpen: () => false,
      isFinaleActive: () => false,
      isAttackMoveMode: () => false,
      findSquadAt: () => null,
      onUnlockAudio: () => {},
      onStartBriefing: () => {},
      onSkipFinale: () => {},
      onResize: () => {},
      onRenderDirty: () => {},
      onHoverSquad: () => {},
      onFormationPreview: () => {},
      onOrbitDrag: () => {},
      onWheelZoom: () => {},
      onLeftClickWorld: () => {},
      onLeftDoubleClickWorld: () => {},
      onBoxSelectSquads: () => {},
      onRightClickMove: () => {},
      onAttackMoveOrder: () => {},
      onRightDragLine: () => {},
      onRightClickAttack: () => {},
      onSelectAllMing: () => {},
      onSelectDigitSquad: () => {},
      onSaveControlGroup: () => {},
      onCommandKey: () => {},
      onGarrisonToggle: () => {
        garrisonCalls++;
      },
      onRallyDrum: () => {
        drumCalls++;
      },
      onCycleFormationShape: () => {},
      onToggleFireAtWill: () => {},
      onToggleFireMode: () => {},
      onToggleAttackMoveMode: () => {},
      onToggleLockFormation: () => {},
      onToggleWorldBanners: () => {},
      onEscape: () => {},
      onTogglePause: () => {},
      onToggleTutorial: () => {},
      onCycleSimSpeed: () => {},
      onFocusBookmark: (bm, sc) => {
        bookmarks.push([bm, sc]);
      },
    });

    const onKeyDown = winListeners.get('keydown')!;
    assert.ok(onKeyDown);

    // 裸 KeyG -> 登墙守垒，不得飞河口书签
    onKeyDown({
      code: 'KeyG',
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      target: null,
      preventDefault() {},
    });
    assert.equal(garrisonCalls, 1);
    assert.equal(bookmarks.length, 0);

    // Alt+G -> 河口书签，不得误触登墙
    onKeyDown({
      code: 'KeyG',
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      target: null,
      preventDefault() {},
    });
    assert.equal(garrisonCalls, 1);
    assert.deepEqual(bookmarks, [['fords', 'sarhu']]);

    // KeyY 擂鼓稳阵保持不变
    onKeyDown({
      code: 'KeyY',
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      target: null,
      preventDefault() {},
    });
    assert.equal(drumCalls, 1);

    ctrl.dispose();
  } finally {
    (globalThis as any).window = prevWindow;
    (globalThis as any).HTMLInputElement = prevInput;
    (globalThis as any).HTMLTextAreaElement = prevTextarea;
  }
});
