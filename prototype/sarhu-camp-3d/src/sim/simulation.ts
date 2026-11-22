import {
  WORLD,
  isInCampZone,
  isInForestZone,
  isOnWithdrawalPath,
  sampleTerrainHeight,
  sampleTerrainSlope,
  type BattleEvent,
  type BattleOutcome,
  type DispatchReport,
  type Faction,
  type OrderState,
  type SimulationState,
  type SoldierAnimState,
  type SoldierSnapshot,
  type SquadCommand,
  type SquadSnapshot,
  type UnitType,
} from '../shared/contracts';
import {
  INITIAL_JIN_SQUADS,
  LaterJinAIController,
  type AiSquadDirective,
  type AiSquadView,
  type JinSquadSpawnSpec,
} from './aiController';
import {
  clamp,
  clampToWorld,
  computeFormationSlots,
  computeMultiSquadTargets,
  computeSeparationForce,
  computeSquadCohesion,
  computeTerrainSpeedFactor,
  lerpAngle,
  normalizeAngle,
  nudgeOutOfPalisade,
  resolvePalisadeCollision,
  steerAroundPalisade,
  type SeparationBody,
} from './formations';

/**
 * 默认战报时间轴（轻量化合规兜底，可由外部注入明史顾问审定的 DISPATCH_TIMELINE 覆盖）：
 * - 明确区分【史实背景】【战报】【玩法改编】
 * - 吉林崖战况仅以远方战报呈现，不展开第二战场，不将局部撤离宣称为史实突围奇迹
 */
const DEFAULT_DISPATCHES: readonly DispatchReport[] = [
  {
    id: 'disp-00',
    timeSec: 0,
    tag: '史实背景',
    title: '萨尔浒山留营受警',
    body: '万历四十七年（1619）三月初一，西路明军分兵攻吉林崖，萨尔浒山留营面临后金兵逼近。你指挥留营局部编队，须维持秩序并择机沿西南通路保存兵力【玩法改编】。',
  },
  {
    id: 'disp-18',
    timeSec: 18,
    tag: '战报',
    title: '东北林缘箭雨压迫营口',
    body: '林缘后金弓手展开齐射消耗北东营口守兵秩序。长兵保持编队可减轻动摇，营内高坡火器队可择机齐射压制来敌。',
  },
  {
    id: 'disp-42',
    timeSec: 42,
    tag: '战报',
    title: '吉林崖方向战声愈急',
    body: '远方吉林崖音讯渐断，东北深林又有后金偏师增援包抄。留营受压递增，须留意各队秩序与撤离通路。',
    urgent: true,
  },
  {
    id: 'disp-72',
    timeSec: 72,
    tag: '战报',
    title: '前军失利传闻动摇营心',
    body: '吉林崖前锋受挫消息传来，北岭后金援军正向西侧迂回施压。尚存秩序的编队可下达「撤离」沿西南坡道脱离，溃散者须脱战整顿。',
    urgent: true,
  },
  {
    id: 'disp-105',
    timeSec: 105,
    tag: '玩法改编',
    title: '合围渐紧·局部保全为上',
    body: '历史总败局非留营局部所能扭转。请以长兵短促断后掩护，尽速令可战编队经西南撤离出口保全兵力【玩法改编】。',
    urgent: true,
  },
];

interface UnitProfile {
  maxHp: number;
  moveSpeed: number;
  meleeDamage: number;
  meleeInterval: number;
  meleeRange: number;
  rangedRange: number;
  rangedMinRange: number;
  frontMeleeDefense: number;
  holdMeleeDefense: number;
  arrowDefense: number;
}

const UNIT_PROFILES: Record<UnitType, UnitProfile> = {
  ming_spearman: {
    maxHp: 112,
    moveSpeed: 3.7,
    meleeDamage: 16.5,
    meleeInterval: 1.32,
    meleeRange: 2.35,
    rangedRange: 0,
    rangedMinRange: 0,
    frontMeleeDefense: 0.4,
    holdMeleeDefense: 0.56,
    arrowDefense: 0.16,
  },
  ming_matchlock: {
    maxHp: 76,
    moveSpeed: 3.45,
    meleeDamage: 7.5,
    meleeInterval: 1.55,
    meleeRange: 1.7,
    rangedRange: 35.5,
    rangedMinRange: 5.5,
    frontMeleeDefense: 0.08,
    holdMeleeDefense: 0.16,
    arrowDefense: 0.1,
  },
  laterjin_archer: {
    maxHp: 96,
    moveSpeed: 4.35,
    meleeDamage: 15.5,
    meleeInterval: 1.25,
    meleeRange: 1.95,
    rangedRange: 29.0,
    rangedMinRange: 6.5,
    frontMeleeDefense: 0.18,
    holdMeleeDefense: 0.28,
    arrowDefense: 0.14,
  },
};

interface InternalSoldier {
  id: string;
  squadId: string;
  faction: Faction;
  unitType: UnitType;
  x: number;
  y: number;
  z: number;
  facing: number;
  alive: boolean;
  hp: number;
  maxHp: number;
  slotX: number;
  slotZ: number;
  anim: SoldierAnimState;
  animTime: number;
  inMelee: boolean;
  slope: number;
  inForest: boolean;
  meleeCooldown: number;
  fireAnimTimer: number;
  aimAnimTimer: number;
  stuckTimer: number;
  routAngleOffset: number;
}

interface InternalSquad {
  id: string;
  name: string;
  faction: Faction;
  unitType: UnitType;
  command: SquadCommand;
  orderState: OrderState;
  morale: number;
  cohesion: number;
  initialCount: number;
  aliveCount: number;
  centerX: number;
  centerY: number;
  centerZ: number;
  targetX: number;
  targetZ: number;
  facing: number;
  selected: boolean;
  evacuated: boolean;
  inCamp: boolean;
  inForest: boolean;
  onWithdrawalPath: boolean;
  volleyReady: number; // 0..1（火绳枪装填进度）
  volleyCooldown: number; // 后金弓手齐射间隔
  withdrawWaypointIdx: number;
  timeSinceDamage: number;
  flankPressureThisStep: number;
  meleeRatio: number;
  clashEventCooldown: number;
  aiPreferMelee: boolean;
  aiTargetSquadId: string | null;
}

interface PendingVolleyImpact {
  remainingSec: number;
  kind: 'matchlock' | 'arrow';
  attackerSquadId: string;
  attackerFaction: Faction;
  attackerX: number;
  attackerY: number;
  attackerZ: number;
  targetSquadId: string;
  shooterCount: number;
}

const MATCHLOCK_RELOAD_SEC = 7.5;
const JIN_ARROW_COOLDOWN_SEC = 3.85;
const ROUT_RALLY_THRESHOLD = 30;

/**
 * 萨尔浒山留营受攻 —— 编队制 RTS 纯逻辑模拟引擎（零 Three.js 依赖）
 */
export class BattleSimulation {
  private readonly dispatchSource: DispatchReport[];
  private readonly ai = new LaterJinAIController();

  private timeSec = 0;
  private paused = false;
  private outcome: BattleOutcome = 'ONGOING';
  private evacuatedSoldiers = 0;
  private evacuatedSquads = 0;
  private mingInitial = 0;
  private jinInitial = 0;
  private waveIndex = 1;

  private squads: InternalSquad[] = [];
  private squadMap = new Map<string, InternalSquad>();
  private soldiers: InternalSoldier[] = [];
  private pendingImpacts: PendingVolleyImpact[] = [];
  private triggeredReports: DispatchReport[] = [];
  private triggeredReportIds = new Set<string>();
  private frameEvents: BattleEvent[] = [];

  private rngState = 16190301;

  constructor(dispatches?: DispatchReport[]) {
    const source = dispatches && dispatches.length > 0 ? dispatches : DEFAULT_DISPATCHES;
    this.dispatchSource = [...source].sort((a, b) => a.timeSec - b.timeSec);
    this.reset();
  }

  /** 重置整场战斗至初始态势 */
  public reset(): void {
    this.timeSec = 0;
    this.paused = false;
    this.outcome = 'ONGOING';
    this.evacuatedSoldiers = 0;
    this.evacuatedSquads = 0;
    this.mingInitial = 0;
    this.jinInitial = 0;
    this.waveIndex = 1;
    this.rngState = 16190301;

    this.squads = [];
    this.squadMap.clear();
    this.soldiers = [];
    this.pendingImpacts = [];
    this.triggeredReports = [];
    this.triggeredReportIds.clear();
    this.frameEvents = [];

    this.ai.reset();
    this.spawnInitialForces();
    this.processDispatches();
  }

  public togglePause(): void {
    this.paused = !this.paused;
  }

  public setPaused(p: boolean): void {
    this.paused = p;
  }

  /** 按 ID 选中明军在场编队 */
  public selectSquads(ids: string[], additive = false): void {
    const idSet = new Set(ids);
    for (const squad of this.squads) {
      if (squad.faction !== 'ming' || squad.evacuated || squad.aliveCount <= 0) {
        squad.selected = false;
        continue;
      }
      if (idSet.has(squad.id)) {
        squad.selected = true;
      } else if (!additive) {
        squad.selected = false;
      }
    }
  }

  /** 按世界坐标点选最近的明军编队 */
  public selectSquadAt(worldX: number, worldZ: number, additive = false): string | null {
    let bestSquad: InternalSquad | null = null;
    let bestDist = Infinity;

    for (const squad of this.squads) {
      if (squad.faction !== 'ming' || squad.evacuated || squad.aliveCount <= 0) continue;

      const centerDist = Math.hypot(squad.centerX - worldX, squad.centerZ - worldZ);
      let effectiveDist = centerDist <= 8.5 ? centerDist : Infinity;

      // 同时检测是否直接点中编队内任一单兵
      for (let i = 0; i < this.soldiers.length; i++) {
        const s = this.soldiers[i];
        if (!s.alive || s.squadId !== squad.id) continue;
        const d = Math.hypot(s.x - worldX, s.z - worldZ);
        if (d <= 2.6 && d < effectiveDist) {
          effectiveDist = d;
        }
      }

      if (effectiveDist < bestDist) {
        bestDist = effectiveDist;
        bestSquad = squad;
      }
    }

    if (!bestSquad) {
      if (!additive) {
        for (const sq of this.squads) sq.selected = false;
      }
      return null;
    }

    if (!additive) {
      for (const sq of this.squads) {
        sq.selected = sq.id === bestSquad.id;
      }
    } else {
      bestSquad.selected = true;
    }
    return bestSquad.id;
  }

  /** 框选矩形范围内的明军在场编队 */
  public selectSquadsInRect(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    additive = false,
  ): void {
    const x0 = Math.min(minX, maxX);
    const x1 = Math.max(minX, maxX);
    const z0 = Math.min(minZ, maxZ);
    const z1 = Math.max(minZ, maxZ);

    const picked: string[] = [];
    for (const squad of this.squads) {
      if (squad.faction !== 'ming' || squad.evacuated || squad.aliveCount <= 0) continue;

      const centerIn =
        squad.centerX >= x0 &&
        squad.centerX <= x1 &&
        squad.centerZ >= z0 &&
        squad.centerZ <= z1;

      if (centerIn) {
        picked.push(squad.id);
        continue;
      }

      let insideCount = 0;
      for (let i = 0; i < this.soldiers.length; i++) {
        const s = this.soldiers[i];
        if (!s.alive || s.squadId !== squad.id) continue;
        if (s.x >= x0 && s.x <= x1 && s.z >= z0 && s.z <= z1) {
          insideCount++;
        }
      }
      if (insideCount > 0 && insideCount >= Math.max(1, Math.ceil(squad.aliveCount * 0.25))) {
        picked.push(squad.id);
      }
    }

    this.selectSquads(picked, additive);
  }

  /** 下达移动指令（多队选中时自动横向错开目标点，避免重叠堆叠） */
  public issueMove(x: number, z: number, facing?: number): void {
    const obeying = this.squads.filter(
      (s) =>
        s.faction === 'ming' &&
        s.selected &&
        !s.evacuated &&
        s.aliveCount > 0 &&
        s.orderState !== 'ROUTED',
    );
    if (obeying.length === 0) return;

    const clampedDest = clampToWorld(x, z);
    const targets = computeMultiSquadTargets(
      obeying.map((s) => ({ x: s.centerX, z: s.centerZ })),
      clampedDest.x,
      clampedDest.z,
      facing,
    );

    for (let i = 0; i < obeying.length; i++) {
      const sq = obeying[i];
      const tgt = targets[i];
      sq.command = 'MOVE';
      sq.targetX = tgt.x;
      sq.targetZ = tgt.z;
      sq.facing = tgt.facing;
      sq.withdrawWaypointIdx = 0;

      this.emitEvent({
        type: 'command_issued',
        x: tgt.x,
        y: sampleTerrainHeight(tgt.x, tgt.z),
        z: tgt.z,
        faction: 'ming',
        command: 'MOVE',
        squadId: sq.id,
      });
    }
  }

  /** 下达编队级战术指令：MOVE / STOP / HOLD_FORMATION / WITHDRAW */
  public issueCommand(cmd: SquadCommand): void {
    const obeying = this.squads.filter(
      (s) =>
        s.faction === 'ming' &&
        s.selected &&
        !s.evacuated &&
        s.aliveCount > 0 &&
        s.orderState !== 'ROUTED',
    );
    if (obeying.length === 0) return;

    for (const sq of obeying) {
      if (cmd === 'HOLD_FORMATION') {
        sq.command = 'HOLD_FORMATION';
        sq.targetX = sq.centerX;
        sq.targetZ = sq.centerZ;
        // 若附近有敌军，保持编队时自动将正面转向最近威胁
        const threat = this.findNearestEnemySquad(sq, 48);
        if (threat) {
          sq.facing = Math.atan2(threat.centerX - sq.centerX, threat.centerZ - sq.centerZ);
        }
      } else if (cmd === 'STOP') {
        sq.command = 'STOP';
        sq.targetX = sq.centerX;
        sq.targetZ = sq.centerZ;
      } else if (cmd === 'MOVE') {
        sq.command = 'MOVE';
      } else if (cmd === 'WITHDRAW') {
        // 仅 STEADY / SHAKEN / WAVERING 可受令沿西南撤离通路有序撤出
        sq.command = 'WITHDRAW';
        const wpIdx = this.pickEntryWithdrawalWaypoint(sq.centerX, sq.centerZ);
        sq.withdrawWaypointIdx = wpIdx;
        const wp = WORLD.withdrawalWaypoints[wpIdx];
        sq.targetX = wp.x;
        sq.targetZ = wp.z;
        sq.facing = Math.atan2(wp.x - sq.centerX, wp.z - sq.centerZ);
      }

      this.emitEvent({
        type: 'command_issued',
        x: sq.targetX,
        y: sampleTerrainHeight(sq.targetX, sq.targetZ),
        z: sq.targetZ,
        faction: 'ming',
        command: cmd,
        squadId: sq.id,
      });
    }
  }

  /** 推进一帧逻辑模拟，返回最新 SimulationState 快照 */
  public step(dt: number): SimulationState {
    this.frameEvents = [];
    const safeDt = clamp(dt, 0, 0.05);

    if (this.paused || this.outcome !== 'ONGOING' || safeDt <= 0) {
      return this.getState();
    }

    this.timeSec += safeDt;

    // 1. 战报时间轴
    this.processDispatches();

    // 2. 后金分级 AI 与定时林缘增援波次
    this.updateAI(safeDt);

    // 3. 更新编队航点、撤离通路推进与成功撤出判定
    this.updateSquadNavigationAndEvac();

    // 4. 更新延迟弹道落地（箭雨 / 火绳枪齐射命中结算）
    this.updatePendingImpacts(safeDt);

    // 5. 计算编队槽位与单兵移动、避让、木栅绕行、地形采样
    this.updateSoldiersMovement(safeDt);

    // 6. 远程齐射（明军火绳枪、后金弓手）
    this.updateRangedCombat(safeDt);

    // 7. 近战格斗（长兵正面拒敌、侧背惩罚、近战碰撞事件）
    this.updateMeleeCombat(safeDt);

    // 8. 士气与秩序状态机（稳固/动摇/摇摆/溃散与脱战整队）
    this.updateMoraleAndOrder(safeDt);

    // 9. 重算编队重心、紧密度与战场胜负状态
    this.refreshSquadStats();
    this.evaluateOutcome();

    return this.getState();
  }

  /** 获取当前只读快照（与 src/shared/contracts.ts 完全一致） */
  public getState(): SimulationState {
    let mingAlive = 0;
    let jinAlive = 0;

    const squadSnapshots: SquadSnapshot[] = this.squads.map((sq) => {
      if (sq.faction === 'ming' && !sq.evacuated) mingAlive += sq.aliveCount;
      if (sq.faction === 'laterjin' && !sq.evacuated) jinAlive += sq.aliveCount;

      return {
        id: sq.id,
        name: sq.name,
        faction: sq.faction,
        unitType: sq.unitType,
        command: sq.command,
        orderState: sq.orderState,
        morale: Math.round(sq.morale * 10) / 10,
        cohesion: Math.round(sq.cohesion * 100) / 100,
        aliveCount: sq.aliveCount,
        initialCount: sq.initialCount,
        centerX: sq.centerX,
        centerY: sq.centerY,
        centerZ: sq.centerZ,
        targetX: sq.targetX,
        targetZ: sq.targetZ,
        facing: sq.facing,
        selected: sq.selected,
        evacuated: sq.evacuated,
        inCamp: sq.inCamp,
        inForest: sq.inForest,
        onWithdrawalPath: sq.onWithdrawalPath,
        volleyReady: sq.unitType === 'ming_matchlock' ? clamp(sq.volleyReady, 0, 1) : 0,
      };
    });

    // 已成功撤离的编队单兵不再渲染于场上，避免被误读为阵亡或滞留
    const soldierSnapshots: SoldierSnapshot[] = [];
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      const sq = this.squadMap.get(s.squadId);
      if (sq && sq.evacuated) continue;
      soldierSnapshots.push({
        id: s.id,
        squadId: s.squadId,
        faction: s.faction,
        unitType: s.unitType,
        x: s.x,
        y: s.y,
        z: s.z,
        facing: s.facing,
        alive: s.alive,
        hpRatio: s.alive ? clamp(s.hp / s.maxHp, 0, 1) : 0,
        anim: s.anim,
        animTime: s.animTime,
        inMelee: s.inMelee,
        slope: s.slope,
        inForest: s.inForest,
      });
    }

    return {
      timeSec: this.timeSec,
      paused: this.paused,
      outcome: this.outcome,
      evacuatedSoldiers: this.evacuatedSoldiers,
      evacuatedSquads: this.evacuatedSquads,
      mingAlive,
      mingInitial: this.mingInitial,
      jinAlive,
      jinInitial: this.jinInitial,
      waveIndex: this.waveIndex,
      squads: squadSnapshots,
      soldiers: soldierSnapshots,
      reports: [...this.triggeredReports],
      events: [...this.frameEvents],
    };
  }

  // ==================== 内部初始化 ====================

  private spawnInitialForces(): void {
    // 玩家（明军 4 支可独立操作编队，合计 52 人，严格仅长兵与少量火器两类）
    this.createSquad({
      id: 'ming-spear-1',
      name: '左翼长兵队',
      faction: 'ming',
      unitType: 'ming_spearman',
      count: 16,
      x: -4.5,
      z: -7.5,
      facing: 2.16,
      command: 'HOLD_FORMATION',
      initialVolleyReady: 0,
    });

    this.createSquad({
      id: 'ming-spear-2',
      name: '中营长兵队',
      faction: 'ming',
      unitType: 'ming_spearman',
      count: 16,
      x: -15.0,
      z: 2.0,
      facing: 2.48,
      command: 'HOLD_FORMATION',
      initialVolleyReady: 0,
    });

    this.createSquad({
      id: 'ming-spear-3',
      name: '后卫长兵队',
      faction: 'ming',
      unitType: 'ming_spearman',
      count: 12,
      x: -24.0,
      z: 20.5,
      facing: 1.98,
      command: 'HOLD_FORMATION',
      initialVolleyReady: 0,
    });

    this.createSquad({
      id: 'ming-fire-1',
      name: '留营火器队',
      faction: 'ming',
      unitType: 'ming_matchlock',
      count: 8,
      x: -9.5,
      z: 7.5,
      facing: 2.28,
      command: 'HOLD_FORMATION',
      initialVolleyReady: 0.78,
    });

    // 敌方（后金 3 支初始编队，合计 42 人，均为弓箭兼近战）
    for (const spec of INITIAL_JIN_SQUADS) {
      this.spawnJinSquad(spec);
    }

    this.refreshSquadStats();
  }

  private spawnJinSquad(spec: JinSquadSpawnSpec): void {
    this.createSquad({
      id: spec.id,
      name: spec.name,
      faction: 'laterjin',
      unitType: 'laterjin_archer',
      count: spec.count,
      x: spec.spawnX,
      z: spec.spawnZ,
      facing: spec.facing,
      command: 'MOVE',
      initialVolleyReady: 0,
    });
  }

  private createSquad(cfg: {
    id: string;
    name: string;
    faction: Faction;
    unitType: UnitType;
    count: number;
    x: number;
    z: number;
    facing: number;
    command: SquadCommand;
    initialVolleyReady: number;
  }): void {
    const safeCenter = nudgeOutOfPalisade(cfg.x, cfg.z, 0.8);
    const centerY = sampleTerrainHeight(safeCenter.x, safeCenter.z);
    const slope = sampleTerrainSlope(safeCenter.x, safeCenter.z);
    const inForest = isInForestZone(safeCenter.x, safeCenter.z);

    const squad: InternalSquad = {
      id: cfg.id,
      name: cfg.name,
      faction: cfg.faction,
      unitType: cfg.unitType,
      command: cfg.command,
      orderState: 'STEADY',
      morale: cfg.faction === 'ming' ? 88 : 86,
      cohesion: 0.96,
      initialCount: cfg.count,
      aliveCount: cfg.count,
      centerX: safeCenter.x,
      centerY,
      centerZ: safeCenter.z,
      targetX: safeCenter.x,
      targetZ: safeCenter.z,
      facing: normalizeAngle(cfg.facing),
      selected: false,
      evacuated: false,
      inCamp: isInCampZone(safeCenter.x, safeCenter.z),
      inForest,
      onWithdrawalPath: isOnWithdrawalPath(safeCenter.x, safeCenter.z),
      volleyReady: cfg.initialVolleyReady,
      volleyCooldown: 1.4 + this.nextRand() * 1.4,
      withdrawWaypointIdx: 0,
      timeSinceDamage: 10,
      flankPressureThisStep: 0,
      meleeRatio: 0,
      clashEventCooldown: 0,
      aiPreferMelee: false,
      aiTargetSquadId: null,
    };

    this.squads.push(squad);
    this.squadMap.set(squad.id, squad);

    if (cfg.faction === 'ming') this.mingInitial += cfg.count;
    else this.jinInitial += cfg.count;

    const slots = computeFormationSlots({
      count: cfg.count,
      centerX: safeCenter.x,
      centerZ: safeCenter.z,
      facing: squad.facing,
      unitType: cfg.unitType,
      command: cfg.command,
      orderState: 'STEADY',
      slope,
      inForest,
    });

    const profile = UNIT_PROFILES[cfg.unitType];
    for (let i = 0; i < cfg.count; i++) {
      const slot = slots[i];
      const sy = sampleTerrainHeight(slot.x, slot.z);
      const soldier: InternalSoldier = {
        id: `${cfg.id}-s${i + 1}`,
        squadId: cfg.id,
        faction: cfg.faction,
        unitType: cfg.unitType,
        x: slot.x,
        y: sy,
        z: slot.z,
        facing: squad.facing,
        alive: true,
        hp: profile.maxHp,
        maxHp: profile.maxHp,
        slotX: slot.x,
        slotZ: slot.z,
        anim:
          cfg.unitType === 'ming_spearman' && cfg.command === 'HOLD_FORMATION' ? 'brace' : 'idle',
        animTime: this.nextRand() * 2.5,
        inMelee: false,
        slope: sampleTerrainSlope(slot.x, slot.z),
        inForest: isInForestZone(slot.x, slot.z),
        meleeCooldown: this.nextRand() * 0.4,
        fireAnimTimer: 0,
        aimAnimTimer: 0,
        stuckTimer: 0,
        routAngleOffset: (this.nextRand() - 0.5) * 0.85,
      };
      this.soldiers.push(soldier);
    }
  }

  // ==================== 战报与 AI ====================

  private processDispatches(): void {
    for (const report of this.dispatchSource) {
      if (this.timeSec >= report.timeSec && !this.triggeredReportIds.has(report.id)) {
        this.triggeredReportIds.add(report.id);
        this.triggeredReports.push(report);
        this.emitEvent({
          type: 'report_added',
          x: WORLD.campCenter.x,
          y: sampleTerrainHeight(WORLD.campCenter.x, WORLD.campCenter.z),
          z: WORLD.campCenter.z,
        });
      }
    }
  }

  private updateAI(dt: number): void {
    const views: AiSquadView[] = this.squads.map((sq) => ({
      id: sq.id,
      faction: sq.faction,
      unitType: sq.unitType,
      command: sq.command,
      orderState: sq.orderState,
      morale: sq.morale,
      aliveCount: sq.aliveCount,
      initialCount: sq.initialCount,
      centerX: sq.centerX,
      centerZ: sq.centerZ,
      evacuated: sq.evacuated,
      inCamp: sq.inCamp,
      inForest: sq.inForest,
      onWithdrawalPath: sq.onWithdrawalPath,
      meleeRatio: sq.meleeRatio,
    }));

    const result = this.ai.update(dt, this.timeSec, views);
    this.waveIndex = result.waveIndex;

    for (const spec of result.newSpawns) {
      this.spawnJinSquad(spec);
    }

    result.directives.forEach((dir: AiSquadDirective, squadId: string) => {
      const sq = this.squadMap.get(squadId);
      if (!sq || sq.evacuated || sq.aliveCount <= 0 || sq.orderState === 'ROUTED') return;
      sq.command = dir.command;
      sq.targetX = dir.targetX;
      sq.targetZ = dir.targetZ;
      sq.facing = dir.facing;
      sq.aiPreferMelee = dir.preferMelee;
      sq.aiTargetSquadId = dir.targetSquadId;
    });
  }

  // ==================== 撤离通路导航与撤出判定 ====================

  private pickEntryWithdrawalWaypoint(x: number, z: number): number {
    const wps = WORLD.withdrawalWaypoints;
    let bestIdx = 0;
    let bestScore = Infinity;

    // 避免往回绕：优先选取距离近且更偏向西南撤离出口的航点
    const distToEvac = Math.hypot(x - WORLD.evacZone.x, z - WORLD.evacZone.z);
    for (let i = 0; i < wps.length; i++) {
      const wpDistToEvac = Math.hypot(wps[i].x - WORLD.evacZone.x, wps[i].z - WORLD.evacZone.z);
      // 跳过已经走过（比当前位置离出口更远超过 4m）的航点
      if (wpDistToEvac > distToEvac + 4.0 && i < wps.length - 1) continue;
      const d = Math.hypot(wps[i].x - x, wps[i].z - z);
      if (d < bestScore) {
        bestScore = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  private updateSquadNavigationAndEvac(): void {
    const wps = WORLD.withdrawalWaypoints;
    const evac = WORLD.evacZone;

    for (const sq of this.squads) {
      if (sq.evacuated || sq.aliveCount <= 0) continue;

      if (sq.faction === 'ming' && sq.command === 'WITHDRAW' && sq.orderState !== 'ROUTED') {
        const wp = wps[clamp(sq.withdrawWaypointIdx, 0, wps.length - 1)];
        const distToWp = Math.hypot(sq.centerX - wp.x, sq.centerZ - wp.z);
        if (distToWp < 6.0 && sq.withdrawWaypointIdx < wps.length - 1) {
          sq.withdrawWaypointIdx += 1;
        }
        const activeWp = wps[clamp(sq.withdrawWaypointIdx, 0, wps.length - 1)];
        sq.targetX = activeWp.x;
        sq.targetZ = activeWp.z;
        if (Math.hypot(activeWp.x - sq.centerX, activeWp.z - sq.centerZ) > 1.2) {
          sq.facing = Math.atan2(activeWp.x - sq.centerX, activeWp.z - sq.centerZ);
        }

        // 检查是否到达西南撤离出口区
        const distCenterToEvac = Math.hypot(sq.centerX - evac.x, sq.centerZ - evac.z);
        let inEvacSoldiers = 0;
        for (let i = 0; i < this.soldiers.length; i++) {
          const s = this.soldiers[i];
          if (!s.alive || s.squadId !== sq.id) continue;
          if (Math.hypot(s.x - evac.x, s.z - evac.z) <= evac.radius) {
            inEvacSoldiers++;
          }
        }

        if (distCenterToEvac <= evac.radius * 0.92 || inEvacSoldiers >= Math.ceil(sq.aliveCount * 0.5)) {
          sq.evacuated = true;
          sq.selected = false;
          this.evacuatedSquads += 1;
          this.evacuatedSoldiers += sq.aliveCount;

          this.emitEvent({
            type: 'squad_evacuated',
            x: evac.x,
            y: sampleTerrainHeight(evac.x, evac.z),
            z: evac.z,
            faction: 'ming',
            count: sq.aliveCount,
            squadId: sq.id,
          });
        }
      }
    }
  }

  // ==================== 编队槽位与单兵群体运动 ====================

  private updateSoldiersMovement(dt: number): void {
    // 按编队生成当前目标槽位
    for (const sq of this.squads) {
      if (sq.evacuated || sq.aliveCount <= 0) continue;

      const squadSoldiers = this.getAliveSquadSoldiers(sq.id);
      if (squadSoldiers.length === 0) continue;

      if (sq.orderState === 'ROUTED') {
        // 溃散态：单兵不受控四散逃离最近威胁
        const threat = this.findNearestEnemySquad(sq, 80);
        let fleeAngle: number;
        if (threat) {
          fleeAngle = Math.atan2(sq.centerX - threat.centerX, sq.centerZ - threat.centerZ);
        } else {
          fleeAngle = sq.faction === 'ming' ? -2.35 : 0.78;
        }
        // 轻微偏向己方安全侧（明军偏西南、后金偏东北林缘）
        const homeAngle =
          sq.faction === 'ming'
            ? Math.atan2(-52 - sq.centerX, 46 - sq.centerZ)
            : Math.atan2(48 - sq.centerX, -48 - sq.centerZ);
        const blendedAngle = lerpAngle(fleeAngle, homeAngle, 0.45);
        sq.facing = blendedAngle;

        for (let i = 0; i < squadSoldiers.length; i++) {
          const s = squadSoldiers[i];
          const a = normalizeAngle(blendedAngle + s.routAngleOffset);
          const goal = clampToWorld(s.x + Math.sin(a) * 14, s.z + Math.cos(a) * 14);
          s.slotX = goal.x;
          s.slotZ = goal.z;
        }
        continue;
      }

      // 编队级木栅绕行：若直线目标跨越木栅弧段，沿最近营口引导推进
      const steerPt = steerAroundPalisade(sq.centerX, sq.centerZ, sq.targetX, sq.targetZ);
      const distToSteer = Math.hypot(steerPt.x - sq.centerX, steerPt.z - sq.centerZ);

      // 队列锚点沿导航方向前移（而非瞬间跳到远处目标，保持编队整体行进可读性）
      let anchorX = sq.centerX;
      let anchorZ = sq.centerZ;
      let moveFacing = sq.facing;

      if (sq.command === 'MOVE' || sq.command === 'WITHDRAW') {
        if (distToSteer > 0.75) {
          const leadDist = Math.min(distToSteer, 4.6);
          anchorX = sq.centerX + ((steerPt.x - sq.centerX) / distToSteer) * leadDist;
          anchorZ = sq.centerZ + ((steerPt.z - sq.centerZ) / distToSteer) * leadDist;
          if (distToSteer > 2.4) {
            moveFacing = Math.atan2(steerPt.x - sq.centerX, steerPt.z - sq.centerZ);
          }
        } else {
          anchorX = sq.targetX;
          anchorZ = sq.targetZ;
        }
      } else {
        anchorX = sq.targetX;
        anchorZ = sq.targetZ;
      }

      const slots = computeFormationSlots({
        count: squadSoldiers.length,
        centerX: anchorX,
        centerZ: anchorZ,
        facing: moveFacing,
        unitType: sq.unitType,
        command: sq.command,
        orderState: sq.orderState,
        slope: sampleTerrainSlope(anchorX, anchorZ),
        inForest: isInForestZone(anchorX, anchorZ),
      });

      for (let i = 0; i < squadSoldiers.length; i++) {
        squadSoldiers[i].slotX = slots[i].x;
        squadSoldiers[i].slotZ = slots[i].z;
      }
    }

    // 准备单兵局部避让只读列表
    const bodies: SeparationBody[] = [];
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      if (!s.alive) continue;
      const sq = this.squadMap.get(s.squadId);
      if (sq && sq.evacuated) continue;
      bodies.push(s);
    }

    // 单兵速度积分、局部避让、近战贴靠、木栅滑动与动画状态更新
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      const sq = this.squadMap.get(s.squadId);
      if (!sq || sq.evacuated) continue;

      if (!s.alive) {
        s.anim = 'dead';
        s.inMelee = false;
        continue;
      }

      s.animTime += dt;
      if (s.fireAnimTimer > 0) s.fireAnimTimer = Math.max(0, s.fireAnimTimer - dt);
      if (s.aimAnimTimer > 0) s.aimAnimTimer = Math.max(0, s.aimAnimTimer - dt);

      const profile = UNIT_PROFILES[s.unitType];
      const prevX = s.x;
      const prevZ = s.z;

      // 寻找近距接敌对象（撤离中的明军尽量不主动追打，只在极近时被动自卫）
      const engageRadius =
        sq.orderState === 'ROUTED'
          ? 0
          : sq.command === 'WITHDRAW'
            ? 2.15
            : s.unitType === 'ming_matchlock'
              ? 2.6
              : s.unitType === 'laterjin_archer'
                ? sq.aiPreferMelee
                  ? 4.8
                  : 3.1
                : sq.command === 'HOLD_FORMATION'
                  ? 3.3
                  : 4.1;

      const nearbyEnemy = engageRadius > 0 ? this.findNearestEnemySoldier(s, engageRadius) : null;
      s.inMelee = nearbyEnemy !== null && nearbyEnemy.dist <= profile.meleeRange + 0.55;

      // 期望牵引向量（近战对象优先于编队槽位，除非正在撤离/溃散）
      let goalX = s.slotX;
      let goalZ = s.slotZ;
      if (nearbyEnemy && sq.orderState !== 'ROUTED' && sq.command !== 'WITHDRAW') {
        goalX = nearbyEnemy.soldier.x;
        goalZ = nearbyEnemy.soldier.z;
      }

      const toGoalX = goalX - s.x;
      const toGoalZ = goalZ - s.z;
      const goalDist = Math.hypot(toGoalX, toGoalZ);

      let dirX = 0;
      let dirZ = 0;
      if (nearbyEnemy && s.inMelee && goalDist <= profile.meleeRange * 0.85) {
        // 已处于肉搏距离内，稳住脚下不乱挤
        dirX = 0;
        dirZ = 0;
      } else if (goalDist > 0.25) {
        const pullScale = Math.min(1, goalDist / 1.4);
        dirX = (toGoalX / goalDist) * pullScale;
        dirZ = (toGoalZ / goalDist) * pullScale;
      }

      // 局部避让力，避免重叠堆叠
      const sep = computeSeparationForce(s, bodies);
      let vx = dirX * 1.0 + sep.x * 0.55;
      let vz = dirZ * 1.0 + sep.z * 0.55;

      // 堵塞恢复：若想前往槽位但被卡住超过 0.65s，施加切向绕行微推
      if (s.stuckTimer > 0.65 && goalDist > 1.8) {
        const sign = (i % 2 === 0 ? 1 : -1);
        vx += -dirZ * 0.85 * sign;
        vz += dirX * 0.85 * sign;
      }

      const speedFactor = computeTerrainSpeedFactor(s.x, s.z, s.slope, s.inForest, s.faction);
      const stateSpeedMul =
        sq.orderState === 'ROUTED'
          ? 1.18
          : sq.command === 'WITHDRAW'
            ? 1.04
            : sq.command === 'HOLD_FORMATION' && !s.inMelee
              ? 0.86
              : 1.0;

      const maxSpeed = profile.moveSpeed * speedFactor * stateSpeedMul;
      const vMag = Math.hypot(vx, vz);
      let actualSpeed = 0;
      if (vMag > 0.06) {
        const scale = Math.min(1, vMag) * maxSpeed / vMag;
        const stepX = vx * scale * dt;
        const stepZ = vz * scale * dt;
        const resolved = resolvePalisadeCollision(s.x + stepX, s.z + stepZ, prevX, prevZ, 0.22);
        s.x = resolved.x;
        s.z = resolved.z;
        actualSpeed = Math.hypot(s.x - prevX, s.z - prevZ) / dt;
      }

      // 更新堵塞计时器
      if (goalDist > 2.0 && !s.inMelee && actualSpeed < 0.35) {
        s.stuckTimer += dt;
      } else {
        s.stuckTimer = Math.max(0, s.stuckTimer - dt * 2.0);
      }

      // 地形高度、坡度与林缘实时采样（保证脚底零悬空）
      s.y = sampleTerrainHeight(s.x, s.z);
      s.slope = sampleTerrainSlope(s.x, s.z);
      s.inForest = isInForestZone(s.x, s.z);

      // 单兵平滑转向
      let desiredFacing = sq.facing;
      if (nearbyEnemy && sq.orderState !== 'ROUTED') {
        desiredFacing = Math.atan2(nearbyEnemy.soldier.x - s.x, nearbyEnemy.soldier.z - s.z);
      } else if (actualSpeed > 0.55) {
        desiredFacing = Math.atan2(s.x - prevX, s.z - prevZ);
      }
      const turnRate = s.inMelee ? 7.5 : 5.2;
      s.facing = lerpAngle(s.facing, desiredFacing, turnRate * dt);

      // 驱动单兵表现动画状态
      if (sq.orderState === 'ROUTED') {
        s.anim = 'rout';
      } else if (s.inMelee) {
        s.anim = 'melee';
      } else if (s.fireAnimTimer > 0) {
        s.anim = 'fire';
      } else if (s.aimAnimTimer > 0) {
        s.anim = 'aim';
      } else if (actualSpeed > 0.5) {
        s.anim = 'march';
      } else if (s.unitType === 'ming_matchlock' && sq.volleyReady < 0.84) {
        s.anim = 'reload';
      } else if (s.unitType === 'ming_spearman' && sq.command === 'HOLD_FORMATION') {
        s.anim = 'brace';
      } else {
        s.anim = 'idle';
      }
    }
  }

  // ==================== 远程齐射（明军火绳枪 & 后金弓箭） ====================

  private updateRangedCombat(dt: number): void {
    for (const sq of this.squads) {
      if (sq.evacuated || sq.aliveCount <= 0 || sq.orderState === 'ROUTED') continue;

      if (sq.unitType === 'ming_matchlock') {
        this.updateMatchlockSquad(sq, dt);
      } else if (sq.unitType === 'laterjin_archer') {
        this.updateJinArcherSquad(sq, dt);
      }
    }
  }

  private updateMatchlockSquad(sq: InternalSquad, dt: number): void {
    const profile = UNIT_PROFILES.ming_matchlock;
    const distToTarget = Math.hypot(sq.targetX - sq.centerX, sq.targetZ - sq.centerZ);
    const isMoving =
      (sq.command === 'MOVE' || sq.command === 'WITHDRAW') && distToTarget > 2.6;

    // 陷入近战时难以装填齐射
    if (sq.meleeRatio >= 0.3) {
      sq.volleyReady = Math.max(0, sq.volleyReady - dt * 0.08);
      return;
    }

    const reloadRate = isMoving ? 0.2 / MATCHLOCK_RELOAD_SEC : 1.0 / MATCHLOCK_RELOAD_SEC;
    sq.volleyReady = clamp(sq.volleyReady + reloadRate * dt, 0, 1);

    // 移动中不齐射，须止步或保持编队形成阵线
    if (isMoving) return;

    const target = this.findBestRangedTarget(sq, profile.rangedMinRange, profile.rangedRange);
    if (!target) return;

    // 自动面向射击目标
    const aimFacing = Math.atan2(target.centerX - sq.centerX, target.centerZ - sq.centerZ);
    sq.facing = lerpAngle(sq.facing, aimFacing, 2.8 * dt);

    const aliveSoldiers = this.getAliveSquadSoldiers(sq.id);
    if (sq.volleyReady >= 0.85 && sq.volleyReady < 1.0) {
      for (const s of aliveSoldiers) {
        if (!s.inMelee) s.aimAnimTimer = Math.max(s.aimAnimTimer, 0.35);
      }
    }

    if (sq.volleyReady >= 1.0) {
      let shooters = 0;
      for (const s of aliveSoldiers) {
        if (!s.inMelee) {
          shooters++;
          s.fireAnimTimer = 0.58;
          s.facing = aimFacing;
        }
      }
      if (shooters === 0) return;

      sq.volleyReady = 0;
      this.emitEvent({
        type: 'matchlock_volley',
        x: sq.centerX,
        y: sq.centerY + 1.3,
        z: sq.centerZ,
        targetX: target.centerX,
        targetY: target.centerY + 1.0,
        targetZ: target.centerZ,
        faction: 'ming',
        count: shooters,
        squadId: sq.id,
      });

      this.pendingImpacts.push({
        remainingSec: 0.14,
        kind: 'matchlock',
        attackerSquadId: sq.id,
        attackerFaction: 'ming',
        attackerX: sq.centerX,
        attackerY: sq.centerY,
        attackerZ: sq.centerZ,
        targetSquadId: target.id,
        shooterCount: shooters,
      });
    }
  }

  private updateJinArcherSquad(sq: InternalSquad, dt: number): void {
    const profile = UNIT_PROFILES.laterjin_archer;
    sq.volleyCooldown = Math.max(0, sq.volleyCooldown - dt);

    // 已大批陷入肉搏或正近距拔刀冲锋时停止放箭
    if (sq.meleeRatio >= 0.28) return;

    const target = this.findBestRangedTarget(sq, profile.rangedMinRange, profile.rangedRange);
    if (!target) return;

    const dist = Math.hypot(target.centerX - sq.centerX, target.centerZ - sq.centerZ);
    if (sq.aiPreferMelee && dist < 12.5) return;

    const aimFacing = Math.atan2(target.centerX - sq.centerX, target.centerZ - sq.centerZ);
    const aliveSoldiers = this.getAliveSquadSoldiers(sq.id);

    if (sq.volleyCooldown <= 0.72 && sq.volleyCooldown > 0) {
      for (const s of aliveSoldiers) {
        if (!s.inMelee) s.aimAnimTimer = Math.max(s.aimAnimTimer, 0.3);
      }
    }

    if (sq.volleyCooldown <= 0) {
      let shooters = 0;
      for (const s of aliveSoldiers) {
        if (!s.inMelee) {
          shooters++;
          s.fireAnimTimer = 0.48;
          s.facing = aimFacing;
        }
      }
      if (shooters === 0) return;

      sq.volleyCooldown = JIN_ARROW_COOLDOWN_SEC + (this.nextRand() - 0.5) * 0.65;
      this.ai.notifyVolleyFired(sq.id);

      this.emitEvent({
        type: 'arrow_volley',
        x: sq.centerX,
        y: sq.centerY + 1.5,
        z: sq.centerZ,
        targetX: target.centerX,
        targetY: target.centerY + 1.0,
        targetZ: target.centerZ,
        faction: 'laterjin',
        count: shooters,
        squadId: sq.id,
      });

      this.pendingImpacts.push({
        remainingSec: 0.45,
        kind: 'arrow',
        attackerSquadId: sq.id,
        attackerFaction: 'laterjin',
        attackerX: sq.centerX,
        attackerY: sq.centerY,
        attackerZ: sq.centerZ,
        targetSquadId: target.id,
        shooterCount: shooters,
      });
    }
  }

  private updatePendingImpacts(dt: number): void {
    for (let i = this.pendingImpacts.length - 1; i >= 0; i--) {
      const imp = this.pendingImpacts[i];
      imp.remainingSec -= dt;
      if (imp.remainingSec > 0) continue;

      this.pendingImpacts.splice(i, 1);
      this.resolveVolleyImpact(imp);
    }
  }

  private resolveVolleyImpact(imp: PendingVolleyImpact): void {
    const targetSq = this.squadMap.get(imp.targetSquadId);
    if (!targetSq || targetSq.evacuated || targetSq.aliveCount <= 0) return;

    const targetSoldiers = this.getAliveSquadSoldiers(targetSq.id);
    if (targetSoldiers.length === 0) return;

    // 计算来袭方向是否命中目标编队侧背
    const toAtkX = imp.attackerX - targetSq.centerX;
    const toAtkZ = imp.attackerZ - targetSq.centerZ;
    const toAtkLen = Math.hypot(toAtkX, toAtkZ) || 1;
    const fwdX = Math.sin(targetSq.facing);
    const fwdZ = Math.cos(targetSq.facing);
    const facingDot = fwdX * (toAtkX / toAtkLen) + fwdZ * (toAtkZ / toAtkLen);
    const isFlankOrRear = facingDot < 0.3;

    const elevationBonus = clamp((imp.attackerY - targetSq.centerY) * 0.04, -0.1, 0.18);
    const forestCover = targetSq.inForest ? 0.74 : 1.0;

    if (imp.kind === 'matchlock') {
      // 火绳枪齐射：对后金编队造成强秩序打击与可观杀伤
      const baseHitChance = clamp((0.48 + elevationBonus) * forestCover, 0.22, 0.68);
      let hits = 0;

      for (let shot = 0; shot < imp.shooterCount; shot++) {
        if (this.nextRand() > baseHitChance) continue;
        const victim = targetSoldiers[Math.floor(this.nextRand() * targetSoldiers.length)];
        if (!victim || !victim.alive) continue;
        hits++;
        const dmg = 26 + this.nextRand() * 14;
        this.applySoldierDamage(victim, targetSq, dmg);
      }

      // 烟火震慑与秩序打击（即使部分未命中，齐射白烟轰鸣仍显著冲击士气）
      let shock = 11.5 + hits * 3.1;
      if (isFlankOrRear) shock *= 1.3;
      if (targetSq.command === 'HOLD_FORMATION') shock *= 0.75;
      this.applyMoraleDelta(targetSq, -shock);
      targetSq.timeSinceDamage = 0;
    } else {
      // 后金弓箭齐射：持续消耗明军秩序并制造渐进伤亡
      const profile = UNIT_PROFILES[targetSq.unitType];
      const holdCover = targetSq.command === 'HOLD_FORMATION' ? 0.78 : 1.0;
      const baseHitChance = clamp(
        (0.33 + elevationBonus) * forestCover * holdCover * (1 - profile.arrowDefense),
        0.14,
        0.52,
      );
      let hits = 0;

      for (let shot = 0; shot < imp.shooterCount; shot++) {
        if (this.nextRand() > baseHitChance) continue;
        const victim = targetSoldiers[Math.floor(this.nextRand() * targetSoldiers.length)];
        if (!victim || !victim.alive) continue;
        hits++;
        const dmg = (9.0 + this.nextRand() * 4.5) * (isFlankOrRear ? 1.25 : 1.0);
        this.applySoldierDamage(victim, targetSq, dmg);
      }

      let shock = 3.4 + hits * 1.15;
      if (targetSq.command === 'HOLD_FORMATION') shock *= 0.62;
      if (isFlankOrRear) shock *= 1.42;
      if (targetSq.command === 'WITHDRAW') shock *= 1.12;
      this.applyMoraleDelta(targetSq, -shock);
      targetSq.timeSinceDamage = 0;
    }
  }

  // ==================== 近战格斗系统 ====================

  private updateMeleeCombat(dt: number): void {
    for (const sq of this.squads) {
      sq.flankPressureThisStep = 0;
      if (sq.clashEventCooldown > 0) {
        sq.clashEventCooldown = Math.max(0, sq.clashEventCooldown - dt);
      }
    }

    for (let i = 0; i < this.soldiers.length; i++) {
      const attacker = this.soldiers[i];
      if (!attacker.alive) continue;
      const atkSq = this.squadMap.get(attacker.squadId);
      if (!atkSq || atkSq.evacuated || atkSq.orderState === 'ROUTED') continue;

      if (attacker.meleeCooldown > 0) {
        attacker.meleeCooldown -= dt;
        continue;
      }

      const profile = UNIT_PROFILES[attacker.unitType];
      const found = this.findNearestEnemySoldier(attacker, profile.meleeRange);
      if (!found) continue;

      const defender = found.soldier;
      const defSq = this.squadMap.get(defender.squadId);
      if (!defSq || defSq.evacuated) continue;

      attacker.meleeCooldown = profile.meleeInterval * (0.88 + this.nextRand() * 0.24);
      attacker.inMelee = true;
      defender.inMelee = true;

      // 判定攻击方位（正面 / 侧翼 / 背后）
      const toAtkX = attacker.x - defender.x;
      const toAtkZ = attacker.z - defender.z;
      const toAtkLen = Math.hypot(toAtkX, toAtkZ) || 1;
      const defFwdX = Math.sin(defender.facing);
      const defFwdZ = Math.cos(defender.facing);
      const dot = defFwdX * (toAtkX / toAtkLen) + defFwdZ * (toAtkZ / toAtkLen);

      const defProfile = UNIT_PROFILES[defender.unitType];
      let dmg = profile.meleeDamage * (0.85 + this.nextRand() * 0.3);

      // 高地轻微优势
      const heightAdvantage = clamp((attacker.y - defender.y) * 0.08, -0.12, 0.14);
      dmg *= 1 + heightAdvantage;

      // 明军长兵在稳固阵线时正面拒敌更强
      if (attacker.unitType === 'ming_spearman' && atkSq.command === 'HOLD_FORMATION') {
        dmg *= 1.15;
      }
      if (atkSq.orderState === 'WAVERING') {
        dmg *= 0.82;
      }

      if (dot > 0.35) {
        // 正面受击
        const defRed =
          defSq.command === 'HOLD_FORMATION'
            ? defProfile.holdMeleeDefense
            : defProfile.frontMeleeDefense;
        dmg *= 1 - defRed;
      } else if (dot > -0.35) {
        // 侧翼受击
        dmg *= 1.42;
        defSq.flankPressureThisStep += 1.0;
      } else {
        // 背后受击
        dmg *= 1.72;
        defSq.flankPressureThisStep += 1.75;
      }

      // 溃散被追砍承受额外伤害
      if (defSq.orderState === 'ROUTED') {
        dmg *= 1.35;
      }

      this.applySoldierDamage(defender, defSq, dmg);
      defSq.timeSinceDamage = 0;

      // 轻微持续近战秩序消耗
      let meleeMoraleHit = dot > 0.35 ? 0.42 : dot > -0.35 ? 1.45 : 2.15;
      if (defSq.command === 'HOLD_FORMATION' && dot > 0.35) meleeMoraleHit *= 0.55;
      if (defender.unitType === 'ming_matchlock') meleeMoraleHit *= 1.85;
      this.applyMoraleDelta(defSq, -meleeMoraleHit);

      // 节流触发近战交锋事件（驱动火花与金铁交鸣空间音效）
      if (atkSq.clashEventCooldown <= 0) {
        atkSq.clashEventCooldown = 0.65;
        const midX = (attacker.x + defender.x) * 0.5;
        const midZ = (attacker.z + defender.z) * 0.5;
        this.emitEvent({
          type: 'melee_clash',
          x: midX,
          y: sampleTerrainHeight(midX, midZ) + 1.0,
          z: midZ,
          faction: attacker.faction,
          squadId: atkSq.id,
        });
      }
    }
  }

  private applySoldierDamage(
    soldier: InternalSoldier,
    squad: InternalSquad,
    damage: number,
  ): void {
    if (!soldier.alive) return;
    soldier.hp -= damage;
    if (soldier.hp <= 0) {
      soldier.hp = 0;
      soldier.alive = false;
      soldier.inMelee = false;
      soldier.anim = 'dead';

      this.emitEvent({
        type: 'soldier_down',
        x: soldier.x,
        y: soldier.y,
        z: soldier.z,
        faction: soldier.faction,
        squadId: squad.id,
      });

      // 单兵阵亡对所属编队的秩序打击（按编制规模归一化，避免小队瞬间崩盘或大队无感）
      const sizeScale = clamp(14 / Math.max(6, squad.initialCount), 0.8, 1.55);
      let casualtyShock = 3.5 * sizeScale;
      if (squad.command === 'HOLD_FORMATION') casualtyShock *= 0.7;
      this.applyMoraleDelta(squad, -casualtyShock);
    }
  }

  // ==================== 士气与秩序状态机 ====================

  private updateMoraleAndOrder(dt: number): void {
    const newlyRouted: InternalSquad[] = [];

    for (const sq of this.squads) {
      if (sq.evacuated || sq.aliveCount <= 0) continue;

      sq.timeSinceDamage += dt;
      const prevOrder = sq.orderState;

      // 1. 侧背压力与肉搏寡不敌众惩罚
      if (sq.flankPressureThisStep > 0) {
        const flankDrain = Math.min(6.5, sq.flankPressureThisStep * 2.1);
        this.applyMoraleDelta(sq, -flankDrain * dt);
      }

      const nearestEnemy = this.findNearestEnemySquad(sq, 30);
      const nearestDist = nearestEnemy
        ? Math.hypot(nearestEnemy.centerX - sq.centerX, nearestEnemy.centerZ - sq.centerZ)
        : 999;

      // 兵力残损拖累士气上限恢复
      const strengthRatio = sq.aliveCount / Math.max(1, sq.initialCount);
      const recoveryMul = strengthRatio < 0.35 ? 0.55 : 1.0;

      if (sq.orderState === 'ROUTED') {
        // 溃散编队脱离敌军接触后逐步恢复秩序，达到阈值方可重新受令整队
        if (nearestDist > 13.5 && sq.timeSinceDamage > 2.5) {
          this.applyMoraleDelta(sq, 3.6 * recoveryMul * dt);
        } else if (nearestDist > 9.0 && sq.timeSinceDamage > 3.5) {
          this.applyMoraleDelta(sq, 1.8 * recoveryMul * dt);
        }
      } else {
        // 保持编队与留营阵地提供秩序恢复与抗压缓冲
        if (sq.command === 'HOLD_FORMATION' && sq.meleeRatio < 0.35) {
          const holdRegen = (sq.timeSinceDamage > 2.0 ? 2.8 : 1.0) * recoveryMul;
          this.applyMoraleDelta(sq, holdRegen * dt);
        } else if (sq.timeSinceDamage > 4.0 && nearestDist > 12.0) {
          this.applyMoraleDelta(sq, 1.85 * recoveryMul * dt);
        }

        // 明军在留营营界内享有轻微阵地鼓舞
        if (sq.faction === 'ming' && sq.inCamp && sq.flankPressureThisStep <= 0) {
          this.applyMoraleDelta(sq, 0.75 * recoveryMul * dt);
        }
      }

      // 2. 更新秩序状态（带溃散重整滞回区间，防止 18 分附近抖动）
      const nextOrder = this.computeOrderState(sq.morale, prevOrder);
      if (nextOrder !== prevOrder) {
        sq.orderState = nextOrder;

        if (nextOrder === 'ROUTED') {
          newlyRouted.push(sq);
          sq.command = 'MOVE'; // 打断原先的保持编队或有序撤离
        } else if (prevOrder === 'ROUTED' && nextOrder === 'WAVERING') {
          // 脱战重整成功：止步待命，允许玩家重新下令整队或撤离
          sq.command = 'STOP';
          sq.targetX = sq.centerX;
          sq.targetZ = sq.centerZ;
        }

        this.emitEvent({
          type: 'order_changed',
          x: sq.centerX,
          y: sq.centerY + 1.8,
          z: sq.centerZ,
          faction: sq.faction,
          orderState: nextOrder,
          squadId: sq.id,
        });
      }
    }

    // 3. 友军溃散传染（24m 内同阵营编队受震动）
    for (const routedSq of newlyRouted) {
      for (const ally of this.squads) {
        if (
          ally.id === routedSq.id ||
          ally.faction !== routedSq.faction ||
          ally.evacuated ||
          ally.aliveCount <= 0 ||
          ally.orderState === 'ROUTED'
        ) {
          continue;
        }
        const d = Math.hypot(ally.centerX - routedSq.centerX, ally.centerZ - routedSq.centerZ);
        if (d <= 24.0) {
          const shock = ally.command === 'HOLD_FORMATION' ? 6.5 : 10.0;
          this.applyMoraleDelta(ally, -shock);
        }
      }
    }
  }

  private computeOrderState(morale: number, current: OrderState): OrderState {
    if (current === 'ROUTED') {
      return morale >= ROUT_RALLY_THRESHOLD ? 'WAVERING' : 'ROUTED';
    }
    if (morale >= 68) return 'STEADY';
    if (morale >= 40) return 'SHAKEN';
    if (morale >= 18) return 'WAVERING';
    return 'ROUTED';
  }

  private applyMoraleDelta(sq: InternalSquad, delta: number): void {
    sq.morale = clamp(sq.morale + delta, 0, 100);
  }

  // ==================== 统计刷新与胜负判定 ====================

  private refreshSquadStats(): void {
    for (const sq of this.squads) {
      if (sq.evacuated) continue;

      let alive = 0;
      let sumX = 0;
      let sumZ = 0;
      let meleeCnt = 0;
      const aliveList: InternalSoldier[] = [];

      for (let i = 0; i < this.soldiers.length; i++) {
        const s = this.soldiers[i];
        if (!s.alive || s.squadId !== sq.id) continue;
        alive++;
        sumX += s.x;
        sumZ += s.z;
        if (s.inMelee) meleeCnt++;
        aliveList.push(s);
      }

      sq.aliveCount = alive;
      if (alive > 0) {
        sq.centerX = sumX / alive;
        sq.centerZ = sumZ / alive;
        sq.centerY = sampleTerrainHeight(sq.centerX, sq.centerZ);
        sq.inCamp = isInCampZone(sq.centerX, sq.centerZ);
        sq.inForest = isInForestZone(sq.centerX, sq.centerZ);
        sq.onWithdrawalPath = isOnWithdrawalPath(sq.centerX, sq.centerZ);
        sq.cohesion = computeSquadCohesion(aliveList);
        sq.meleeRatio = meleeCnt / alive;
      } else {
        sq.selected = false;
        sq.cohesion = 0;
        sq.meleeRatio = 0;
      }
    }
  }

  private evaluateOutcome(): void {
    let mingOnField = 0;
    for (const sq of this.squads) {
      if (sq.faction === 'ming' && !sq.evacuated) {
        mingOnField += sq.aliveCount;
      }
    }

    // 局部保存撤离【玩法改编】：保存 >= 24 人，或已撤出至少 1 队(或 >=12 人)且场上无剩余明军
    if (
      this.evacuatedSoldiers >= 24 ||
      ((this.evacuatedSquads >= 1 || this.evacuatedSoldiers >= 12) && mingOnField === 0)
    ) {
      this.outcome = 'EVACUATED_PARTIAL';
      return;
    }

    // 明军全灭且无人撤出
    if (mingOnField === 0 && this.evacuatedSoldiers === 0) {
      this.outcome = 'OVERRUN';
    }
  }

  // ==================== 空间查询与工具 ====================

  private getAliveSquadSoldiers(squadId: string): InternalSoldier[] {
    const list: InternalSoldier[] = [];
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      if (s.alive && s.squadId === squadId) list.push(s);
    }
    return list;
  }

  private findNearestEnemySquad(from: InternalSquad, maxRange: number): InternalSquad | null {
    let best: InternalSquad | null = null;
    let bestDist = maxRange;
    for (const sq of this.squads) {
      if (sq.faction === from.faction || sq.evacuated || sq.aliveCount <= 0) continue;
      const d = Math.hypot(sq.centerX - from.centerX, sq.centerZ - from.centerZ);
      if (d < bestDist) {
        bestDist = d;
        best = sq;
      }
    }
    return best;
  }

  private findBestRangedTarget(
    from: InternalSquad,
    minRange: number,
    maxRange: number,
  ): InternalSquad | null {
    let best: InternalSquad | null = null;
    let bestScore = Infinity;

    for (const sq of this.squads) {
      if (sq.faction === from.faction || sq.evacuated || sq.aliveCount <= 0) continue;
      const d = Math.hypot(sq.centerX - from.centerX, sq.centerZ - from.centerZ);
      if (d < minRange || d > maxRange) continue;

      let score = d;
      // 优先射击尚未溃散的敌军主力
      if (sq.orderState === 'ROUTED') score += 18;
      if (from.faction === 'laterjin' && sq.id === from.aiTargetSquadId) score -= 7;
      if (score < bestScore) {
        bestScore = score;
        best = sq;
      }
    }
    return best;
  }

  private findNearestEnemySoldier(
    self: InternalSoldier,
    maxRange: number,
  ): { soldier: InternalSoldier; dist: number } | null {
    let best: InternalSoldier | null = null;
    let bestDistSq = maxRange * maxRange;

    for (let i = 0; i < this.soldiers.length; i++) {
      const other = this.soldiers[i];
      if (!other.alive || other.faction === self.faction) continue;
      const otherSq = this.squadMap.get(other.squadId);
      if (otherSq && otherSq.evacuated) continue;

      const dx = other.x - self.x;
      const dz = other.z - self.z;
      if (Math.abs(dx) > maxRange || Math.abs(dz) > maxRange) continue;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        best = other;
      }
    }

    return best ? { soldier: best, dist: Math.sqrt(bestDistSq) } : null;
  }

  private emitEvent(event: BattleEvent): void {
    this.frameEvents.push(event);
  }

  /** 确定性伪随机数 [0, 1) */
  private nextRand(): number {
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return this.rngState / 0x100000000;
  }
}
