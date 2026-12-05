import assert from 'node:assert/strict';
import test from 'node:test';
import { BattleSimulation } from '../src/sim/simulation';
import { isDeepWater, isInRiverFord, sampleTerrainSlope } from '../src/shared/contracts';
import {
  LEVEL1_VANGUARD_LINE_COLS,
  LEVEL1_VANGUARD_PER_COMPANY,
  STANDARD_BEARER_ID,
} from '../src/shared/level1Campaign';

function advanceSec(sim: BattleSimulation, sec: number): void {
  const steps = Math.round(sec / 0.05);
  for (let i = 0; i < steps; i++) {
    sim.stepOnly(0.05);
  }
}

/**
 * 清理开局无关部队，只保留远端持旗兵锚点（>250m 外）以确保主回归夹具严格在 45m 帅旗光环外，
 * 同时避免其他友军或守军干扰。
 */
function isolateOpenFieldAwayFromBanner(sim: BattleSimulation): { x: number; z: number } {
  const squads = sim['squads'];
  for (const sq of squads) {
    if (sq.id === 'ming-vanguard-1-shield') {
      // 保留 1 名持旗兵 STANDARD_BEARER_ID 停驻远端西岸，解除 companyId 避免与测试队共享前排存活率
      sq.companyId = null;
      sq.command = 'STOP';
      sq.centerX = -320;
      sq.centerZ = 20;
      sq.targetX = -320;
      sq.targetZ = 20;
      for (const m of sq.members) {
        if (m.id === STANDARD_BEARER_ID) {
          m.alive = true;
          m.x = -320;
          m.z = 20;
          m.slotX = -320;
          m.slotZ = 20;
        } else {
          m.alive = false;
          m.hp = 0;
        }
      }
      sq.aliveCount = 1;
      continue;
    }
    sq.evacuated = true;
    sq.aliveCount = 0;
    for (const m of sq.members) {
      m.alive = false;
      m.hp = 0;
    }
  }
  sim['updateBannerAnchor']();

  // 选取东岸开阔平地（非涉渡、非深水、坡度缓、距远端帅旗 > 250m）
  const arena = { x: -8, z: 24 };
  assert.equal(isInRiverFord(arena.x, arena.z), false, 'test arena must not be in river ford');
  assert.equal(isDeepWater(arena.x, arena.z), false, 'test arena must not be in deep water');
  assert.ok(sampleTerrainSlope(arena.x, arena.z) <= 0.17, 'test arena must be flat open ground');
  return arena;
}

test('P0 morale rout guard: full 200-man mixed company vs 50 frontal charging laterjin_cavalry survives 5s without routing (outside banner aura, no rally drum)', () => {
  const sim = new BattleSimulation(undefined, 1, 'sarhu');
  const arena = isolateOpenFieldAwayFromBanner(sim);

  const facingEast = Math.PI / 2;
  const fwdX = Math.sin(facingEast);
  const fwdZ = Math.cos(facingEast);
  const companyId = 'ming-vanguard-1';
  const per = LEVEL1_VANGUARD_PER_COMPANY;

  sim['createSquad'](
    'test-v1-shield',
    '测试先遣·刀牌',
    'ming',
    'ming_shield_guard',
    per.shield,
    arena.x,
    arena.z,
    facingEast,
    'HOLD_FORMATION',
    0,
    true,
    arena.x,
    arena.z,
    false,
    LEVEL1_VANGUARD_LINE_COLS,
    companyId,
  );
  sim['createSquad'](
    'test-v1-spear',
    '测试先遣·长枪',
    'ming',
    'ming_spearman',
    per.spear,
    arena.x - 10 * fwdX,
    arena.z - 10 * fwdZ,
    facingEast,
    'HOLD_FORMATION',
    0,
    true,
    arena.x - 10 * fwdX,
    arena.z - 10 * fwdZ,
    false,
    LEVEL1_VANGUARD_LINE_COLS,
    companyId,
  );
  sim['createSquad'](
    'test-v1-matchlock',
    '测试先遣·鸟铳',
    'ming',
    'ming_matchlock',
    per.matchlock,
    arena.x - 20 * fwdX,
    arena.z - 20 * fwdZ,
    facingEast,
    'HOLD_FORMATION',
    0,
    true,
    arena.x - 20 * fwdX,
    arena.z - 20 * fwdZ,
    false,
    LEVEL1_VANGUARD_LINE_COLS,
    companyId,
  );

  // 50 名后金骑兵置于明军正面近距、面朝西正面 CHARGE 突击，确保第一秒内接战
  const cavX = arena.x + 8 * fwdX;
  const cavZ = arena.z + 8 * fwdZ;
  sim['createSquad'](
    'test-jin-cav',
    '测试后金游骑',
    'laterjin',
    'laterjin_cavalry',
    50,
    cavX,
    cavZ,
    -facingEast,
    'CHARGE',
    0,
    false,
    arena.x,
    arena.z,
    false,
    null,
    null,
  );

  const shield = sim['squadMap'].get('test-v1-shield')!;
  const spear = sim['squadMap'].get('test-v1-spear')!;
  const matchlock = sim['squadMap'].get('test-v1-matchlock')!;
  const cav = sim['squadMap'].get('test-jin-cav')!;

  cav.attackTargetSquadId = shield.id;
  cav.aiMode = 'FLANK_CHARGE';
  cav.aiPreferMelee = true;
  cav.aiWeaponMode = 1;
  cav.aiTargetSquadId = shield.id;
  for (const m of cav.members) {
    m.weaponState = 1;
    m.chargeImpactReady = true;
    m.chargeMomentumTimer = 2.0;
    m.speedRatio = 1.1;
  }

  sim['updateSquadDoctrineStates']();
  sim['refreshSquadStats']();
  sim['updateBannerAnchor']();

  // 主断言必须在 45m 帅旗光环之外，且不按擂鼓
  for (const sq of [shield, spear, matchlock]) {
    assert.equal(sq.orderState, 'STEADY');
    assert.equal(sq.fatigue, 0);
    assert.equal(sim['isNearSarhuBanner'](sq), false, `${sq.id} must be outside 45m banner aura`);
  }

  let firstContactSec = Infinity;
  for (let step = 1; step <= 100; step++) {
    const events = sim.stepOnly(0.05);
    const t = step * 0.05;
    if (
      firstContactSec === Infinity &&
      (events.some((e) => e.type === 'cavalry_charge' || e.type === 'melee_clash') ||
        shield.combatEngagedSec > 0 ||
        shield.meleeRatio > 0)
    ) {
      firstContactSec = t;
    }
  }

  assert.ok(
    firstContactSec <= 1.0,
    `frontal cavalry contact must happen within 1.0s, got ${firstContactSec}s`,
  );

  for (const sq of [shield, spear, matchlock]) {
    assert.notEqual(
      sq.orderState,
      'ROUTED',
      `${sq.id} must not be ROUTED after 5s frontal 50-cav charge (morale=${sq.morale.toFixed(1)})`,
    );
    assert.ok(sq.aliveCount > 0, `${sq.id} must have aliveCount > 0`);
  }
});

test('P0 non-melee CHARGE fatigue cap 0.55 on flat ground avoids >0.65 fatigue morale drain', () => {
  const sim = new BattleSimulation(undefined, 1, 'sarhu');
  const arena = isolateOpenFieldAwayFromBanner(sim);
  sim['createSquad'](
    'test-charge-runner',
    '测试抢滩刀牌',
    'ming',
    'ming_shield_guard',
    80,
    arena.x,
    arena.z,
    Math.PI / 2,
    'CHARGE',
    0,
    true,
    arena.x + 80,
    arena.z,
  );
  const sq = sim['squadMap'].get('test-charge-runner')!;
  sq.fatigue = 0.52;
  const startMorale = sq.morale;

  advanceSec(sim, 6.0);

  assert.ok(sq.fatigue <= 0.55 + 1e-6, `out-of-melee CHARGE fatigue must cap at 0.55, got ${sq.fatigue}`);
  assert.ok(sq.morale >= startMorale, `capped fatigue must not drain morale (${startMorale} -> ${sq.morale})`);
});

test('P0 sarhu 45m banner aura (x0.75 loss, +1.0/s regen) & rally drum (+14, 5s immune, 45s CD) vs ADR-053 training isolation', () => {
  const sim = new BattleSimulation(undefined, 1, 'sarhu');
  const arena = isolateOpenFieldAwayFromBanner(sim);

  // 放在远端帅旗 (-320, 20) 20m 内（光环内）与 80m 外（光环外）
  sim['createSquad']('in-aura', '光环内队', 'ming', 'ming_shield_guard', 40, -300, 20, Math.PI / 2, 'STOP', 0, true);
  sim['createSquad']('out-aura', '光环外队', 'ming', 'ming_shield_guard', 40, arena.x, arena.z, Math.PI / 2, 'STOP', 0, true);
  sim['createSquad']('routed-in-aura', '已溃队', 'ming', 'ming_shield_guard', 40, -305, 20, Math.PI / 2, 'STOP', 0, true);
  sim['refreshSquadStats']();
  sim['updateBannerAnchor']();

  const inAura = sim['squadMap'].get('in-aura')!;
  const outAura = sim['squadMap'].get('out-aura')!;
  const routedInAura = sim['squadMap'].get('routed-in-aura')!;
  routedInAura.orderState = 'ROUTED';
  routedInAura.morale = 12;

  assert.equal(sim['isNearSarhuBanner'](inAura), true);
  assert.equal(sim['isNearSarhuBanner'](outAura), false);

  // 负向冲击：45m 内 ×0.75，45m 外 ×1.0
  inAura.morale = 90;
  outAura.morale = 90;
  sim['applyMoraleLoss'](inAura, -4);
  sim['applyMoraleLoss'](outAura, -4);
  assert.ok(Math.abs(inAura.morale - 87) < 0.05, `in-aura -4*0.75 -> 87, got ${inAura.morale}`);
  assert.ok(Math.abs(outAura.morale - 86) < 0.05, `out-aura -4*1.0 -> 86, got ${outAura.morale}`);

  // 非近战回稳：>=85 时光环内仍按 +1.0/s 回稳（取消 morale<85 限制）
  inAura.morale = 88;
  inAura.timeSinceDamage = 0; // 避免触发脱离回稳
  inAura.lossRate4s = 0.01;
  const beforeRegen = inAura.morale;
  sim['applyMoraleLoss'](inAura, 0); // no-op
  // 直接测 1s 无伤亡非近战
  inAura.lossRate4s = 0;
  inAura.timeSinceDamage = 0;
  inAura.morale = 88;
  advanceSec(sim, 1.0);
  assert.ok(inAura.morale > beforeRegen + 0.85, `sarhu banner aura should regen +1.0/s even above 85 (got ${inAura.morale})`);

  // 擂鼓稳阵：范围内 +14、5s 不新溃、45s CD；范围外无效；已溃不拉回
  inAura.morale = 20;
  inAura.orderState = 'WAVERING';
  inAura.orderStateLockTimer = 0;
  outAura.morale = 20;
  const routedMoraleBefore = routedInAura.morale;

  assert.equal(sim.getRallyDrumCd(), 0);
  assert.equal(sim.issueRallyDrum(), true);
  assert.equal(sim.issueRallyDrum(), false, 'global 45s CD must block immediate second drum');
  assert.ok(sim.getRallyDrumCd() > 44.5);
  assert.ok(Math.abs(inAura.morale - 34) < 0.05, `in-aura rally drum +14 -> 34, got ${inAura.morale}`);
  assert.equal(outAura.morale, 20, 'out-of-range squad must not receive rally drum');
  assert.equal(routedInAura.orderState, 'ROUTED', 'already ROUTED squad must not be rallied');
  assert.equal(routedInAura.morale, routedMoraleBefore, 'already ROUTED squad must not get rally morale');

  // 免疫期内即使士气跌至 0 且满足战损门闩，也不得新进入 ROUTED
  inAura.morale = 0;
  inAura.combatEngagedSec = 10;
  sim.stepOnly(0.05);
  assert.notEqual(inAura.orderState, 'ROUTED', 'routImmuneTimer must block entering ROUTED');

  // ADR-053：training 场景无擂鼓
  const trainSim = new BattleSimulation(undefined, 1, 'training');
  assert.equal(trainSim.issueRallyDrum(), false);
  assert.equal(trainSim.getRallyDrumCd(), 0);
});

test('P0 SCREENED OR: company front shield/spear >= 35% shields matchlock from frontal EXPOSED 1.8x cav shock, but not flank', () => {
  const sim = new BattleSimulation(undefined, 1, 'sarhu');
  const arena = isolateOpenFieldAwayFromBanner(sim);

  // 把盾牌放到离鸟铳几何掩护范围之外（>60m）但同 companyId，使几何结果为 EXPOSED，专门验证 OR 规则
  sim['createSquad']('c-shield', '刀牌', 'ming', 'ming_shield_guard', 80, arena.x - 45, arena.z + 45, Math.PI / 2, 'STOP', 0, true, undefined, undefined, false, null, 'co-or-test');
  sim['createSquad']('c-gun', '鸟铳', 'ming', 'ming_matchlock', 40, arena.x, arena.z, Math.PI / 2, 'STOP', 0, true, undefined, undefined, false, null, 'co-or-test');
  sim['createSquad']('c-cav', '敌骑', 'laterjin', 'laterjin_cavalry', 10, arena.x + 6, arena.z, -Math.PI / 2, 'CHARGE', 0, false);

  const gun = sim['squadMap'].get('c-gun')!;
  const cav = sim['squadMap'].get('c-cav')!;
  sim['updateSquadDoctrineStates']();
  assert.equal(gun.frontScreenByCompany, true);
  assert.equal(gun.geometricScreenState, 'EXPOSED');
  assert.equal(gun.screenState, 'SCREENED', 'frontal OR screen should clear EXPOSED when no flank threat');

  // 验证正面骑冲不吃 1.8x EXPOSED 连坐，且享受 SCREENED 0.65
  const startMorale = gun.morale;
  const attacker = cav.members[0];
  const defender = gun.members[0];
  const mockCavProfile = {
    moveSpeed: 6.5,
    mass: 650,
    meleeDamage: 1,
    armorPen: 0,
    chargePower: 0,
    antiCavMultiplier: 1,
    meleeRange: 2.2,
    meleeInterval: 1.0,
    meleeWindupSec: 0.2,
    rangedRange: 0,
    rangedMinRange: 0,
    rangedDamage: 0,
    armor: 10,
    shieldHalfAngleCos: 0.5,
    shieldBlockProb: 0,
    shieldBlockRed: 0,
    moraleBase: 75,
    fatigueRate: 1,
  } as never;
  attacker.x = defender.x + 1.2;
  attacker.z = defender.z;
  attacker.facing = -Math.PI / 2;
  defender.facing = Math.PI / 2;
  attacker.chargeImpactReady = true;
  attacker.chargeMomentumTimer = 1.0;
  attacker.speedRatio = 1.1;
  sim['resolveMeleeStrike'](attacker, defender, mockCavProfile);
  const frontDrop = startMorale - gun.morale;
  // 若吃 EXPOSED 1.8x，脉冲为 4.5*1.8=8.1（封顶 8.0）；不吃 EXPOSED 且 SCREENED 0.65，脉冲为 4.5*0.65=2.925
  assert.ok(frontDrop < 4.5, `frontal charge against company-screened matchlock must not apply EXPOSED 1.8x (drop=${frontDrop.toFixed(2)})`);

  // 验证侧背骑冲仍走几何判定（EXPOSED 1.8x 生效，且不享受前排 OR 的 0.65 减免，封顶 -14）
  sim['cavChargeMoraleCd'].clear();
  gun.morale = 90;
  gun.moraleLossThisSec = 0;
  gun.moraleLossFlankCavThisSec = false;
  attacker.x = defender.x - 1.2; // 从背后冲击（dot = -1）
  attacker.z = defender.z;
  attacker.facing = Math.PI / 2;
  attacker.chargeImpactReady = true;
  attacker.chargeMomentumTimer = 1.0;
  sim['resolveMeleeStrike'](attacker, defender, mockCavProfile);
  const rearDrop = 90 - gun.morale;
  // 8.5 * 1.8 = 15.3 -> 侧背骑冲单秒封顶 14
  assert.ok(rearDrop >= 13.5, `flank/rear charge against geometrically EXPOSED matchlock must still apply EXPOSED 1.8x (drop=${rearDrop.toFixed(2)})`);
});
