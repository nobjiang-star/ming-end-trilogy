// ============================================================================
// 模块：SarhuSimulation（零渲染依赖 RTS 核心交战仿真引擎）
// 职责：管理 52 明（3 队无盾长兵 + 1 队少量火绳枪）vs 后金 5 波非对称交战、
//       士气秩序四态（稳/摇/危/溃，溃散拒令须脱战重整）、8 类事件派发与局部撤离胜负判定。
// ============================================================================
using System;
using System.Collections.Generic;
using SarhuCamp.Core;
using UnityEngine;

namespace SarhuCamp.Sim
{
    /// <summary>
    /// 萨尔浒山留营受攻 —— 编队制 RTS 纯 C# 战术模拟引擎（零 MonoBehaviour / 渲染依赖）。
    /// 严格遵循 SarhuCamp.Core 合约、地形数学采样与明史顾问审定的分层战报时间轴。
    /// </summary>
    public class SarhuSimulation
    {
        private struct UnitProfile
        {
            public float maxHp;
            public float moveSpeed;
            public float meleeDamage;
            public float meleeInterval;
            public float meleeRange;
            public float rangedRange;
            public float rangedMinRange;
            public float frontMeleeDefense;
            public float holdMeleeDefense;
            public float arrowDefense;
        }

        private sealed class InternalSoldier
        {
            public string id;
            public string squadId;
            public Faction faction;
            public UnitType unitType;
            public float x;
            public float y;
            public float z;
            public float facing;
            public bool alive;
            public float hp;
            public float maxHp;
            public float slotX;
            public float slotZ;
            public SoldierAnimState anim;
            public float animTime;
            public bool inMelee;
            public float slope;
            public bool inForest;
            public float meleeCooldown;
            public float fireAnimTimer;
            public float aimAnimTimer;
            public float stuckTimer;
            public float routAngleOffset;
        }

        private sealed class InternalSquad
        {
            public string id;
            public string name;
            public Faction faction;
            public UnitType unitType;
            public SquadCommand command;
            public OrderState orderState;
            public float morale;
            public float cohesion;
            public int initialCount;
            public int aliveCount;
            public float centerX;
            public float centerY;
            public float centerZ;
            public float targetX;
            public float targetZ;
            public float facing;
            public bool selected;
            public bool evacuated;
            public bool inCamp;
            public bool inForest;
            public bool onWithdrawalPath;
            public float volleyReady; // 0..1（火绳枪装填进度）
            public float volleyCooldown; // 后金弓手齐射间隔
            public int withdrawWaypointIdx;
            public float timeSinceDamage;
            public float flankPressureThisStep;
            public float meleeRatio;
            public float clashEventCooldown;
            public bool aiPreferMelee;
            public string aiTargetSquadId;
        }

        private enum VolleyKind
        {
            Matchlock,
            Arrow
        }

        private sealed class PendingVolleyImpact
        {
            public float remainingSec;
            public VolleyKind kind;
            public string attackerSquadId;
            public Faction attackerFaction;
            public float attackerX;
            public float attackerY;
            public float attackerZ;
            public string targetSquadId;
            public int shooterCount;
        }

        private const float MatchlockReloadSec = 7.5f;
        private const float JinArrowCooldownSec = 3.85f;
        private const float RoutRallyThreshold = 30f;

        private static readonly UnitProfile MingSpearmanProfile = new UnitProfile
        {
            maxHp = 112f,
            moveSpeed = 3.7f,
            meleeDamage = 16.5f,
            meleeInterval = 1.32f,
            meleeRange = 2.35f,
            rangedRange = 0f,
            rangedMinRange = 0f,
            frontMeleeDefense = 0.40f,
            holdMeleeDefense = 0.56f,
            arrowDefense = 0.16f
        };

        private static readonly UnitProfile MingMatchlockProfile = new UnitProfile
        {
            maxHp = 76f,
            moveSpeed = 3.45f,
            meleeDamage = 7.5f,
            meleeInterval = 1.55f,
            meleeRange = 1.70f,
            rangedRange = 35.5f,
            rangedMinRange = 5.5f,
            frontMeleeDefense = 0.08f,
            holdMeleeDefense = 0.16f,
            arrowDefense = 0.10f
        };

        private static readonly UnitProfile LaterJinArcherProfile = new UnitProfile
        {
            maxHp = 96f,
            moveSpeed = 4.35f,
            meleeDamage = 15.5f,
            meleeInterval = 1.25f,
            meleeRange = 1.95f,
            rangedRange = 29.0f,
            rangedMinRange = 6.5f,
            frontMeleeDefense = 0.18f,
            holdMeleeDefense = 0.28f,
            arrowDefense = 0.14f
        };

        private readonly List<DispatchReport> dispatchSource = new List<DispatchReport>(8);
        private readonly SarhuLaterJinAI ai = new SarhuLaterJinAI();

        private float timeSec;
        private bool paused;
        private BattleOutcome outcome = BattleOutcome.Ongoing;
        private int evacuatedSoldiers;
        private int evacuatedSquads;
        private int mingInitial;
        private int jinInitial;
        private int waveIndex = 1;

        private readonly List<InternalSquad> squads = new List<InternalSquad>(12);
        private readonly Dictionary<string, InternalSquad> squadMap = new Dictionary<string, InternalSquad>(12);
        private readonly List<InternalSoldier> soldiers = new List<InternalSoldier>(128);
        private readonly List<PendingVolleyImpact> pendingImpacts = new List<PendingVolleyImpact>(16);
        private readonly List<DispatchReport> triggeredReports = new List<DispatchReport>(8);
        private readonly HashSet<string> triggeredReportIds = new HashSet<string>();
        private readonly List<BattleEvent> frameEvents = new List<BattleEvent>(64);

        // 每帧可复用临时缓冲，减少 GC 分配
        private readonly List<AiSquadView> aiViewsBuffer = new List<AiSquadView>(12);
        private readonly List<InternalSoldier> squadSoldiersBuffer = new List<InternalSoldier>(24);
        private readonly List<FormationSlot> formationSlotsBuffer = new List<FormationSlot>(24);
        private readonly List<SeparationBody> separationBodiesBuffer = new List<SeparationBody>(128);
        private readonly List<CohesionSample> cohesionSamplesBuffer = new List<CohesionSample>(24);
        private readonly List<InternalSquad> newlyRoutedBuffer = new List<InternalSquad>(8);
        private readonly List<InternalSquad> obeyingSquadsBuffer = new List<InternalSquad>(8);
        private readonly List<Vector2> multiSquadCentersBuffer = new List<Vector2>(8);
        private readonly HashSet<string> selectIdSetBuffer = new HashSet<string>();

        private uint rngState = 16190301u;

        public SarhuSimulation(IReadOnlyList<DispatchReport> dispatches = null)
        {
            IReadOnlyList<DispatchReport> source = (dispatches != null && dispatches.Count > 0)
                ? dispatches
                : SarhuDispatches.Timeline;

            for (int i = 0; i < source.Count; i++)
            {
                dispatchSource.Add(source[i]);
            }
            dispatchSource.Sort((a, b) => a.timeSec.CompareTo(b.timeSec));
            Reset();
        }

        // ==================== 公开控制 API ====================

        /// <summary>重置整场战斗至初始态势</summary>
        public void Reset()
        {
            timeSec = 0f;
            paused = false;
            outcome = BattleOutcome.Ongoing;
            evacuatedSoldiers = 0;
            evacuatedSquads = 0;
            mingInitial = 0;
            jinInitial = 0;
            waveIndex = 1;
            rngState = 16190301u;

            squads.Clear();
            squadMap.Clear();
            soldiers.Clear();
            pendingImpacts.Clear();
            triggeredReports.Clear();
            triggeredReportIds.Clear();
            frameEvents.Clear();

            ai.Reset();
            SpawnInitialForces();
            ProcessDispatches();
        }

        public void TogglePause()
        {
            paused = !paused;
        }

        public void SetPaused(bool p)
        {
            paused = p;
        }

        /// <summary>按 ID 集合选中明军在场编队</summary>
        public void SelectSquads(IReadOnlyList<string> ids, bool additive = false)
        {
            selectIdSetBuffer.Clear();
            if (ids != null)
            {
                for (int i = 0; i < ids.Count; i++)
                {
                    if (!string.IsNullOrEmpty(ids[i]))
                    {
                        selectIdSetBuffer.Add(ids[i]);
                    }
                }
            }

            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad squad = squads[i];
                if (squad.faction != Faction.Ming || squad.evacuated || squad.aliveCount <= 0)
                {
                    squad.selected = false;
                    continue;
                }

                if (selectIdSetBuffer.Contains(squad.id))
                {
                    squad.selected = true;
                }
                else if (!additive)
                {
                    squad.selected = false;
                }
            }
        }

        /// <summary>按世界坐标点选最近的明军在场编队，返回选中编队 ID 或 null</summary>
        public string SelectSquadAt(float worldX, float worldZ, bool additive = false)
        {
            if (float.IsNaN(worldX) || float.IsNaN(worldZ)) return null;

            InternalSquad bestSquad = null;
            float bestDist = float.PositiveInfinity;

            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad squad = squads[i];
                if (squad.faction != Faction.Ming || squad.evacuated || squad.aliveCount <= 0) continue;

                float centerDist = SarhuFormations.Hypot(squad.centerX - worldX, squad.centerZ - worldZ);
                float effectiveDist = centerDist <= 8.5f ? centerDist : float.PositiveInfinity;

                for (int j = 0; j < soldiers.Count; j++)
                {
                    InternalSoldier s = soldiers[j];
                    if (!s.alive || !string.Equals(s.squadId, squad.id, StringComparison.Ordinal)) continue;
                    float d = SarhuFormations.Hypot(s.x - worldX, s.z - worldZ);
                    if (d <= 2.6f && d < effectiveDist)
                    {
                        effectiveDist = d;
                    }
                }

                if (effectiveDist < bestDist)
                {
                    bestDist = effectiveDist;
                    bestSquad = squad;
                }
            }

            if (bestSquad == null)
            {
                if (!additive)
                {
                    for (int i = 0; i < squads.Count; i++) squads[i].selected = false;
                }
                return null;
            }

            if (!additive)
            {
                for (int i = 0; i < squads.Count; i++)
                {
                    squads[i].selected = string.Equals(squads[i].id, bestSquad.id, StringComparison.Ordinal);
                }
            }
            else
            {
                bestSquad.selected = true;
            }
            return bestSquad.id;
        }

        /// <summary>按世界 XZ 矩形框选明军在场编队</summary>
        public void SelectSquadsInRect(float minX, float maxX, float minZ, float maxZ, bool additive = false)
        {
            if (float.IsNaN(minX) || float.IsNaN(maxX) || float.IsNaN(minZ) || float.IsNaN(maxZ)) return;

            float x0 = Mathf.Min(minX, maxX);
            float x1 = Mathf.Max(minX, maxX);
            float z0 = Mathf.Min(minZ, maxZ);
            float z1 = Mathf.Max(minZ, maxZ);

            var picked = new List<string>(8);
            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad squad = squads[i];
                if (squad.faction != Faction.Ming || squad.evacuated || squad.aliveCount <= 0) continue;

                if (squad.centerX >= x0 && squad.centerX <= x1 && squad.centerZ >= z0 && squad.centerZ <= z1)
                {
                    picked.Add(squad.id);
                    continue;
                }

                int insideCount = 0;
                for (int j = 0; j < soldiers.Count; j++)
                {
                    InternalSoldier s = soldiers[j];
                    if (!s.alive || !string.Equals(s.squadId, squad.id, StringComparison.Ordinal)) continue;
                    if (s.x >= x0 && s.x <= x1 && s.z >= z0 && s.z <= z1) insideCount++;
                }

                int threshold = Math.Max(1, (squad.aliveCount + 3) / 4);
                if (insideCount >= threshold)
                {
                    picked.Add(squad.id);
                }
            }

            SelectSquads(picked, additive);
        }

        /// <summary>对已选中的非溃散明军编队下达移动指令（多队自动横向错开目标点）</summary>
        public void IssueMove(float worldX, float worldZ, float? facing = null)
        {
            if (float.IsNaN(worldX) || float.IsNaN(worldZ)) return;

            CollectObeyingSelectedMingSquads(obeyingSquadsBuffer);
            if (obeyingSquadsBuffer.Count == 0) return;

            Vector2 clampedDest = SarhuFormations.ClampToWorld(worldX, worldZ);
            multiSquadCentersBuffer.Clear();
            for (int i = 0; i < obeyingSquadsBuffer.Count; i++)
            {
                InternalSquad sq = obeyingSquadsBuffer[i];
                multiSquadCentersBuffer.Add(new Vector2(sq.centerX, sq.centerZ));
            }

            SquadMoveTarget[] targets = SarhuFormations.ComputeMultiSquadTargets(
                multiSquadCentersBuffer,
                clampedDest.x,
                clampedDest.y,
                facing);

            for (int i = 0; i < obeyingSquadsBuffer.Count; i++)
            {
                InternalSquad sq = obeyingSquadsBuffer[i];
                SquadMoveTarget tgt = targets[i];
                sq.command = SquadCommand.Move;
                sq.targetX = tgt.x;
                sq.targetZ = tgt.z;
                sq.facing = tgt.facing;
                sq.withdrawWaypointIdx = 0;

                EmitEvent(new BattleEvent
                {
                    type = BattleEventType.CommandIssued,
                    position = new Vector3(tgt.x, SarhuTerrainMath.SampleHeight(tgt.x, tgt.z), tgt.z),
                    hasTarget = false,
                    faction = Faction.Ming,
                    command = SquadCommand.Move,
                    squadId = sq.id
                });
            }
        }

        /// <summary>对已选中的非溃散明军编队下达战术指令（HoldFormation / Move / Stop / Withdraw）</summary>
        public void IssueCommand(SquadCommand cmd)
        {
            CollectObeyingSelectedMingSquads(obeyingSquadsBuffer);
            if (obeyingSquadsBuffer.Count == 0) return;

            for (int i = 0; i < obeyingSquadsBuffer.Count; i++)
            {
                InternalSquad sq = obeyingSquadsBuffer[i];
                if (cmd == SquadCommand.HoldFormation)
                {
                    sq.command = SquadCommand.HoldFormation;
                    sq.targetX = sq.centerX;
                    sq.targetZ = sq.centerZ;
                    InternalSquad threat = FindNearestEnemySquad(sq, 48f);
                    if (threat != null)
                    {
                        sq.facing = SarhuFormations.SafeAtan2(
                            threat.centerX - sq.centerX,
                            threat.centerZ - sq.centerZ,
                            sq.facing);
                    }
                }
                else if (cmd == SquadCommand.Stop)
                {
                    sq.command = SquadCommand.Stop;
                    sq.targetX = sq.centerX;
                    sq.targetZ = sq.centerZ;
                }
                else if (cmd == SquadCommand.Move)
                {
                    sq.command = SquadCommand.Move;
                }
                else if (cmd == SquadCommand.Withdraw)
                {
                    // 仅 Steady / Shaken / Wavering 可受令沿西南通路撤离；Routed 已被过滤拒绝撤离令
                    sq.command = SquadCommand.Withdraw;
                    int wpIdx = PickEntryWithdrawalWaypoint(sq.centerX, sq.centerZ);
                    sq.withdrawWaypointIdx = wpIdx;
                    Vector2 wp = SarhuWorld.WithdrawalWaypoints[wpIdx];
                    sq.targetX = wp.x;
                    sq.targetZ = wp.y;
                    sq.facing = SarhuFormations.SafeAtan2(wp.x - sq.centerX, wp.y - sq.centerZ, sq.facing);
                }

                EmitEvent(new BattleEvent
                {
                    type = BattleEventType.CommandIssued,
                    position = new Vector3(sq.targetX, SarhuTerrainMath.SampleHeight(sq.targetX, sq.targetZ), sq.targetZ),
                    hasTarget = false,
                    faction = Faction.Ming,
                    command = cmd,
                    squadId = sq.id
                });
            }
        }

        /// <summary>推进一帧逻辑模拟，返回最新 SimulationSnapshot</summary>
        public SimulationSnapshot Step(float dt)
        {
            frameEvents.Clear();
            float safeDt = (float.IsNaN(dt) || float.IsInfinity(dt)) ? 0f : SarhuFormations.Clamp(dt, 0f, 0.05f);

            if (paused || outcome != BattleOutcome.Ongoing || safeDt <= 0f)
            {
                return GetSnapshot();
            }

            timeSec += safeDt;

            // 1. 战报时间轴
            ProcessDispatches();

            // 2. 后金非对称战术 AI 与定时林缘增援波次
            UpdateAI(safeDt);

            // 3. 撤离通路航点推进与成功撤出判定
            UpdateSquadNavigationAndEvac();

            // 4. 延迟弹道落地结算（火绳枪齐射 / 后金箭雨）
            UpdatePendingImpacts(safeDt);

            // 5. 编队槽位计算、单兵群体运动、局部避让、木栅绕行与地形贴地采样
            UpdateSoldiersMovement(safeDt);

            // 6. 远程齐射（明军火绳枪、后金弓手）
            UpdateRangedCombat(safeDt);

            // 7. 近战格斗（长兵正面拒敌、侧背惩罚、近战交锋事件）
            UpdateMeleeCombat(safeDt);

            // 8. 士气与秩序四态状态机与友军溃散传染
            UpdateMoraleAndOrder(safeDt);

            // 9. 重算编队重心、紧密度并评估胜负结局
            RefreshSquadStats();
            EvaluateOutcome();

            return GetSnapshot();
        }

        /// <summary>生成当前只读仿真快照</summary>
        public SimulationSnapshot GetSnapshot()
        {
            var snap = new SimulationSnapshot
            {
                timeSec = timeSec,
                paused = paused,
                outcome = outcome,
                evacuatedSoldiers = evacuatedSoldiers,
                evacuatedSquads = evacuatedSquads,
                mingInitial = mingInitial,
                jinInitial = jinInitial,
                waveIndex = waveIndex
            };

            int mingAlive = 0;
            int jinAlive = 0;

            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                if (sq.faction == Faction.Ming && !sq.evacuated) mingAlive += sq.aliveCount;
                if (sq.faction == Faction.LaterJin && !sq.evacuated) jinAlive += sq.aliveCount;

                snap.squads.Add(new SquadSnapshot
                {
                    id = sq.id,
                    name = sq.name,
                    faction = sq.faction,
                    unitType = sq.unitType,
                    command = sq.command,
                    orderState = sq.orderState,
                    morale = Mathf.Round(sq.morale * 10f) * 0.1f,
                    cohesion = Mathf.Round(sq.cohesion * 100f) * 0.01f,
                    aliveCount = sq.aliveCount,
                    initialCount = sq.initialCount,
                    center = new Vector3(sq.centerX, sq.centerY, sq.centerZ),
                    target = new Vector2(sq.targetX, sq.targetZ),
                    facing = sq.facing,
                    selected = sq.selected,
                    evacuated = sq.evacuated,
                    inCamp = sq.inCamp,
                    inForest = sq.inForest,
                    onWithdrawalPath = sq.onWithdrawalPath,
                    volleyReady = sq.unitType == UnitType.MingMatchlock
                        ? SarhuFormations.Clamp(sq.volleyReady, 0f, 1f)
                        : 0f
                });
            }

            snap.mingAlive = mingAlive;
            snap.jinAlive = jinAlive;

            // 已撤离编队的单兵移出战场快照，避免被误读为阵亡或滞留
            for (int i = 0; i < soldiers.Count; i++)
            {
                InternalSoldier s = soldiers[i];
                if (squadMap.TryGetValue(s.squadId, out InternalSquad sq) && sq.evacuated) continue;

                snap.soldiers.Add(new SoldierSnapshot
                {
                    id = s.id,
                    squadId = s.squadId,
                    faction = s.faction,
                    unitType = s.unitType,
                    position = new Vector3(s.x, s.y, s.z),
                    facing = s.facing,
                    alive = s.alive,
                    hpRatio = s.alive && s.maxHp > 0f ? SarhuFormations.Clamp(s.hp / s.maxHp, 0f, 1f) : 0f,
                    anim = s.anim,
                    animTime = s.animTime,
                    inMelee = s.inMelee,
                    slope = s.slope,
                    inForest = s.inForest
                });
            }

            for (int i = 0; i < triggeredReports.Count; i++)
            {
                snap.reports.Add(triggeredReports[i]);
            }

            for (int i = 0; i < frameEvents.Count; i++)
            {
                snap.events.Add(frameEvents[i]);
            }

            return snap;
        }

        // ==================== 初始部署 ====================

        private void SpawnInitialForces()
        {
            // 明军 4 支可独立操作编队（合计 52 人，严格仅长兵 + 少量火器）
            CreateSquad(
                "ming-spear-1",
                "左翼长兵队",
                Faction.Ming,
                UnitType.MingSpearman,
                16,
                -4.5f,
                -7.5f,
                2.16f,
                SquadCommand.HoldFormation,
                0f);

            CreateSquad(
                "ming-spear-2",
                "中营长兵队",
                Faction.Ming,
                UnitType.MingSpearman,
                16,
                -15.0f,
                2.0f,
                2.48f,
                SquadCommand.HoldFormation,
                0f);

            CreateSquad(
                "ming-spear-3",
                "后卫长兵队",
                Faction.Ming,
                UnitType.MingSpearman,
                12,
                -24.0f,
                20.5f,
                1.98f,
                SquadCommand.HoldFormation,
                0f);

            CreateSquad(
                "ming-fire-1",
                "留营火器队",
                Faction.Ming,
                UnitType.MingMatchlock,
                8,
                -9.5f,
                7.5f,
                2.28f,
                SquadCommand.HoldFormation,
                0.78f);

            // 后金 3 支初始弓箭兼近战编队（合计 42 人）
            for (int i = 0; i < SarhuLaterJinAI.InitialJinSquads.Length; i++)
            {
                SpawnJinSquad(in SarhuLaterJinAI.InitialJinSquads[i]);
            }

            RefreshSquadStats();
        }

        private void SpawnJinSquad(in JinSquadSpawnSpec spec)
        {
            CreateSquad(
                spec.id,
                spec.name,
                Faction.LaterJin,
                UnitType.LaterJinArcher,
                spec.count,
                spec.spawnX,
                spec.spawnZ,
                spec.facing,
                SquadCommand.Move,
                0f);
        }

        private void CreateSquad(
            string id,
            string name,
            Faction faction,
            UnitType unitType,
            int count,
            float x,
            float z,
            float facing,
            SquadCommand command,
            float initialVolleyReady)
        {
            Vector2 safeCenter = SarhuFormations.NudgeOutOfPalisade(x, z, 0.8f);
            float centerY = SarhuTerrainMath.SampleHeight(safeCenter.x, safeCenter.y);
            float slope = SarhuTerrainMath.SampleSlope(safeCenter.x, safeCenter.y);
            bool inForest = SarhuTerrainMath.IsInForestZone(safeCenter.x, safeCenter.y);
            float safeFacing = SarhuFormations.NormalizeAngle(facing);

            var squad = new InternalSquad
            {
                id = id,
                name = name,
                faction = faction,
                unitType = unitType,
                command = command,
                orderState = OrderState.Steady,
                morale = faction == Faction.Ming ? 88f : 86f,
                cohesion = 0.96f,
                initialCount = count,
                aliveCount = count,
                centerX = safeCenter.x,
                centerY = centerY,
                centerZ = safeCenter.y,
                targetX = safeCenter.x,
                targetZ = safeCenter.y,
                facing = safeFacing,
                selected = false,
                evacuated = false,
                inCamp = SarhuTerrainMath.IsInCampZone(safeCenter.x, safeCenter.y),
                inForest = inForest,
                onWithdrawalPath = SarhuTerrainMath.IsOnWithdrawalPath(safeCenter.x, safeCenter.y),
                volleyReady = initialVolleyReady,
                volleyCooldown = 1.4f + NextRand() * 1.4f,
                withdrawWaypointIdx = 0,
                timeSinceDamage = 10f,
                flankPressureThisStep = 0f,
                meleeRatio = 0f,
                clashEventCooldown = 0f,
                aiPreferMelee = false,
                aiTargetSquadId = null
            };

            squads.Add(squad);
            squadMap[squad.id] = squad;

            if (faction == Faction.Ming) mingInitial += count;
            else jinInitial += count;

            var fParams = new FormationParams
            {
                count = count,
                centerX = safeCenter.x,
                centerZ = safeCenter.y,
                facing = safeFacing,
                unitType = unitType,
                command = command,
                orderState = OrderState.Steady,
                slope = slope,
                inForest = inForest
            };
            SarhuFormations.ComputeFormationSlots(in fParams, formationSlotsBuffer);

            UnitProfile profile = GetUnitProfile(unitType);
            for (int i = 0; i < count; i++)
            {
                FormationSlot slot = formationSlotsBuffer[i];
                float sy = SarhuTerrainMath.SampleHeight(slot.x, slot.z);
                soldiers.Add(new InternalSoldier
                {
                    id = id + "-s" + (i + 1),
                    squadId = id,
                    faction = faction,
                    unitType = unitType,
                    x = slot.x,
                    y = sy,
                    z = slot.z,
                    facing = safeFacing,
                    alive = true,
                    hp = profile.maxHp,
                    maxHp = profile.maxHp,
                    slotX = slot.x,
                    slotZ = slot.z,
                    anim = (unitType == UnitType.MingSpearman && command == SquadCommand.HoldFormation)
                        ? SoldierAnimState.Brace
                        : SoldierAnimState.Idle,
                    animTime = NextRand() * 2.5f,
                    inMelee = false,
                    slope = SarhuTerrainMath.SampleSlope(slot.x, slot.z),
                    inForest = SarhuTerrainMath.IsInForestZone(slot.x, slot.z),
                    meleeCooldown = NextRand() * 0.4f,
                    fireAnimTimer = 0f,
                    aimAnimTimer = 0f,
                    stuckTimer = 0f,
                    routAngleOffset = (NextRand() - 0.5f) * 0.85f
                });
            }
        }

        // ==================== 战报与 AI ====================

        private void ProcessDispatches()
        {
            for (int i = 0; i < dispatchSource.Count; i++)
            {
                DispatchReport report = dispatchSource[i];
                if (timeSec >= report.timeSec && !triggeredReportIds.Contains(report.id))
                {
                    triggeredReportIds.Add(report.id);
                    triggeredReports.Add(report);
                    Vector2 camp = SarhuWorld.CampCenter;
                    EmitEvent(new BattleEvent
                    {
                        type = BattleEventType.ReportAdded,
                        position = new Vector3(camp.x, SarhuTerrainMath.SampleHeight(camp.x, camp.y), camp.y),
                        hasTarget = false
                    });
                }
            }
        }

        private void UpdateAI(float dt)
        {
            aiViewsBuffer.Clear();
            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                aiViewsBuffer.Add(new AiSquadView
                {
                    id = sq.id,
                    faction = sq.faction,
                    unitType = sq.unitType,
                    command = sq.command,
                    orderState = sq.orderState,
                    morale = sq.morale,
                    aliveCount = sq.aliveCount,
                    initialCount = sq.initialCount,
                    centerX = sq.centerX,
                    centerZ = sq.centerZ,
                    evacuated = sq.evacuated,
                    inCamp = sq.inCamp,
                    inForest = sq.inForest,
                    onWithdrawalPath = sq.onWithdrawalPath,
                    meleeRatio = sq.meleeRatio
                });
            }

            AiUpdateResult result = ai.Update(dt, timeSec, aiViewsBuffer);
            waveIndex = result.WaveIndex;

            for (int i = 0; i < result.NewSpawns.Count; i++)
            {
                JinSquadSpawnSpec spec = result.NewSpawns[i];
                SpawnJinSquad(in spec);
            }

            foreach (KeyValuePair<string, AiSquadDirective> kv in result.Directives)
            {
                if (!squadMap.TryGetValue(kv.Key, out InternalSquad sq)) continue;
                if (sq.evacuated || sq.aliveCount <= 0 || sq.orderState == OrderState.Routed) continue;

                AiSquadDirective dir = kv.Value;
                sq.command = dir.command;
                sq.targetX = dir.targetX;
                sq.targetZ = dir.targetZ;
                sq.facing = dir.facing;
                sq.aiPreferMelee = dir.preferMelee;
                sq.aiTargetSquadId = dir.targetSquadId;
            }
        }

        // ==================== 撤离通路导航与撤出判定 ====================

        private static int PickEntryWithdrawalWaypoint(float x, float z)
        {
            Vector2[] wps = SarhuWorld.WithdrawalWaypoints;
            if (wps == null || wps.Length == 0) return 0;

            Vector2 evac = SarhuWorld.EvacCenter;
            int bestIdx = 0;
            float bestScore = float.PositiveInfinity;
            float distToEvac = SarhuFormations.Hypot(x - evac.x, z - evac.y);

            for (int i = 0; i < wps.Length; i++)
            {
                float wpDistToEvac = SarhuFormations.Hypot(wps[i].x - evac.x, wps[i].y - evac.y);
                if (wpDistToEvac > distToEvac + 4.0f && i < wps.Length - 1) continue;
                float d = SarhuFormations.Hypot(wps[i].x - x, wps[i].y - z);
                if (d < bestScore)
                {
                    bestScore = d;
                    bestIdx = i;
                }
            }
            return bestIdx;
        }

        private void UpdateSquadNavigationAndEvac()
        {
            Vector2[] wps = SarhuWorld.WithdrawalWaypoints;
            Vector2 evac = SarhuWorld.EvacCenter;
            float evacRadius = SarhuWorld.EvacRadius;

            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                if (sq.evacuated || sq.aliveCount <= 0) continue;

                if (sq.faction == Faction.Ming &&
                    sq.command == SquadCommand.Withdraw &&
                    sq.orderState != OrderState.Routed)
                {
                    int clampedIdx = Math.Max(0, Math.Min(sq.withdrawWaypointIdx, wps.Length - 1));
                    Vector2 wp = wps[clampedIdx];
                    float distToWp = SarhuFormations.Hypot(sq.centerX - wp.x, sq.centerZ - wp.y);
                    if (distToWp < 6.0f && sq.withdrawWaypointIdx < wps.Length - 1)
                    {
                        sq.withdrawWaypointIdx += 1;
                    }

                    int activeIdx = Math.Max(0, Math.Min(sq.withdrawWaypointIdx, wps.Length - 1));
                    Vector2 activeWp = wps[activeIdx];
                    sq.targetX = activeWp.x;
                    sq.targetZ = activeWp.y;
                    if (SarhuFormations.Hypot(activeWp.x - sq.centerX, activeWp.y - sq.centerZ) > 1.2f)
                    {
                        sq.facing = SarhuFormations.SafeAtan2(
                            activeWp.x - sq.centerX,
                            activeWp.y - sq.centerZ,
                            sq.facing);
                    }

                    float distCenterToEvac = SarhuFormations.Hypot(sq.centerX - evac.x, sq.centerZ - evac.y);
                    int inEvacSoldiers = 0;
                    for (int j = 0; j < soldiers.Count; j++)
                    {
                        InternalSoldier s = soldiers[j];
                        if (!s.alive || !string.Equals(s.squadId, sq.id, StringComparison.Ordinal)) continue;
                        if (SarhuFormations.Hypot(s.x - evac.x, s.z - evac.y) <= evacRadius)
                        {
                            inEvacSoldiers++;
                        }
                    }

                    int halfAlive = (sq.aliveCount + 1) / 2;
                    if (distCenterToEvac <= evacRadius * 0.92f || inEvacSoldiers >= halfAlive)
                    {
                        sq.evacuated = true;
                        sq.selected = false;
                        evacuatedSquads += 1;
                        evacuatedSoldiers += sq.aliveCount;

                        EmitEvent(new BattleEvent
                        {
                            type = BattleEventType.SquadEvacuated,
                            position = new Vector3(evac.x, SarhuTerrainMath.SampleHeight(evac.x, evac.y), evac.y),
                            hasTarget = false,
                            faction = Faction.Ming,
                            count = sq.aliveCount,
                            squadId = sq.id
                        });
                    }
                }
            }
        }

        // ==================== 编队槽位与单兵群体运动 ====================

        private void UpdateSoldiersMovement(float dt)
        {
            // 按编队生成当前帧单兵目标槽位
            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                if (sq.evacuated || sq.aliveCount <= 0) continue;

                CollectAliveSquadSoldiers(sq.id, squadSoldiersBuffer);
                if (squadSoldiersBuffer.Count == 0) continue;

                if (sq.orderState == OrderState.Routed)
                {
                    InternalSquad threat = FindNearestEnemySquad(sq, 80f);
                    float fleeAngle = threat != null
                        ? SarhuFormations.SafeAtan2(sq.centerX - threat.centerX, sq.centerZ - threat.centerZ, sq.facing)
                        : (sq.faction == Faction.Ming ? -2.35f : 0.78f);

                    float homeAngle = sq.faction == Faction.Ming
                        ? SarhuFormations.SafeAtan2(-52f - sq.centerX, 46f - sq.centerZ, fleeAngle)
                        : SarhuFormations.SafeAtan2(48f - sq.centerX, -48f - sq.centerZ, fleeAngle);

                    float blendedAngle = SarhuFormations.LerpAngle(fleeAngle, homeAngle, 0.45f);
                    sq.facing = blendedAngle;

                    for (int j = 0; j < squadSoldiersBuffer.Count; j++)
                    {
                        InternalSoldier s = squadSoldiersBuffer[j];
                        float a = SarhuFormations.NormalizeAngle(blendedAngle + s.routAngleOffset);
                        Vector2 goal = SarhuFormations.ClampToWorld(s.x + Mathf.Sin(a) * 14f, s.z + Mathf.Cos(a) * 14f);
                        s.slotX = goal.x;
                        s.slotZ = goal.y;
                    }
                    continue;
                }

                // 编队级木栅缺口引导绕行
                Vector2 steerPt = SarhuFormations.SteerAroundPalisade(sq.centerX, sq.centerZ, sq.targetX, sq.targetZ);
                float distToSteer = SarhuFormations.Hypot(steerPt.x - sq.centerX, steerPt.y - sq.centerZ);

                float anchorX = sq.targetX;
                float anchorZ = sq.targetZ;
                float moveFacing = sq.facing;

                if (sq.command == SquadCommand.Move || sq.command == SquadCommand.Withdraw)
                {
                    if (distToSteer > 0.75f)
                    {
                        float leadDist = Mathf.Min(distToSteer, 4.6f);
                        float invDist = 1f / distToSteer;
                        anchorX = sq.centerX + (steerPt.x - sq.centerX) * invDist * leadDist;
                        anchorZ = sq.centerZ + (steerPt.y - sq.centerZ) * invDist * leadDist;
                        if (distToSteer > 2.4f)
                        {
                            moveFacing = SarhuFormations.SafeAtan2(steerPt.x - sq.centerX, steerPt.y - sq.centerZ, sq.facing);
                        }
                    }
                    else
                    {
                        anchorX = sq.targetX;
                        anchorZ = sq.targetZ;
                    }
                }

                var fParams = new FormationParams
                {
                    count = squadSoldiersBuffer.Count,
                    centerX = anchorX,
                    centerZ = anchorZ,
                    facing = moveFacing,
                    unitType = sq.unitType,
                    command = sq.command,
                    orderState = sq.orderState,
                    slope = SarhuTerrainMath.SampleSlope(anchorX, anchorZ),
                    inForest = SarhuTerrainMath.IsInForestZone(anchorX, anchorZ)
                };
                SarhuFormations.ComputeFormationSlots(in fParams, formationSlotsBuffer);

                for (int j = 0; j < squadSoldiersBuffer.Count; j++)
                {
                    squadSoldiersBuffer[j].slotX = formationSlotsBuffer[j].x;
                    squadSoldiersBuffer[j].slotZ = formationSlotsBuffer[j].z;
                }
            }

            // 准备单兵局部避让列表
            separationBodiesBuffer.Clear();
            for (int i = 0; i < soldiers.Count; i++)
            {
                InternalSoldier s = soldiers[i];
                if (!s.alive) continue;
                if (squadMap.TryGetValue(s.squadId, out InternalSquad sq) && sq.evacuated) continue;
                separationBodiesBuffer.Add(new SeparationBody(s.id, s.x, s.z, s.alive, s.faction, s.inMelee));
            }

            // 单兵位置积分、避让、堵塞恢复、木栅滑动与表现状态
            for (int i = 0; i < soldiers.Count; i++)
            {
                InternalSoldier s = soldiers[i];
                if (!squadMap.TryGetValue(s.squadId, out InternalSquad sq) || sq.evacuated) continue;

                if (!s.alive)
                {
                    s.anim = SoldierAnimState.Dead;
                    s.inMelee = false;
                    continue;
                }

                s.animTime += dt;
                if (s.fireAnimTimer > 0f) s.fireAnimTimer = Mathf.Max(0f, s.fireAnimTimer - dt);
                if (s.aimAnimTimer > 0f) s.aimAnimTimer = Mathf.Max(0f, s.aimAnimTimer - dt);

                UnitProfile profile = GetUnitProfile(s.unitType);
                float prevX = s.x;
                float prevZ = s.z;

                float engageRadius;
                if (sq.orderState == OrderState.Routed) engageRadius = 0f;
                else if (sq.command == SquadCommand.Withdraw) engageRadius = 2.15f;
                else if (s.unitType == UnitType.MingMatchlock) engageRadius = 2.6f;
                else if (s.unitType == UnitType.LaterJinArcher) engageRadius = sq.aiPreferMelee ? 4.8f : 3.1f;
                else engageRadius = sq.command == SquadCommand.HoldFormation ? 3.3f : 4.1f;

                InternalSoldier nearbyEnemy = null;
                float nearbyDist = float.PositiveInfinity;
                if (engageRadius > 0f)
                {
                    nearbyEnemy = FindNearestEnemySoldier(s, engageRadius, out nearbyDist);
                }
                s.inMelee = nearbyEnemy != null && nearbyDist <= profile.meleeRange + 0.55f;

                float goalX = s.slotX;
                float goalZ = s.slotZ;
                if (nearbyEnemy != null && sq.orderState != OrderState.Routed && sq.command != SquadCommand.Withdraw)
                {
                    goalX = nearbyEnemy.x;
                    goalZ = nearbyEnemy.z;
                }

                float toGoalX = goalX - s.x;
                float toGoalZ = goalZ - s.z;
                float goalDist = SarhuFormations.Hypot(toGoalX, toGoalZ);

                float dirX = 0f;
                float dirZ = 0f;
                if (nearbyEnemy != null && s.inMelee && goalDist <= profile.meleeRange * 0.85f)
                {
                    dirX = 0f;
                    dirZ = 0f;
                }
                else if (goalDist > 0.25f)
                {
                    float pullScale = Mathf.Min(1f, goalDist / 1.4f);
                    float invGoalDist = 1f / goalDist;
                    dirX = toGoalX * invGoalDist * pullScale;
                    dirZ = toGoalZ * invGoalDist * pullScale;
                }

                var selfBody = new SeparationBody(s.id, s.x, s.z, s.alive, s.faction, s.inMelee);
                Vector2 sep = SarhuFormations.ComputeSeparationForce(in selfBody, separationBodiesBuffer);
                float vx = dirX + sep.x * 0.55f;
                float vz = dirZ + sep.y * 0.55f;

                // 堵塞恢复切向微推
                Vector2 unstuck = SarhuFormations.ComputeUnstuckNudge(dirX, dirZ, s.stuckTimer, goalDist, i);
                vx += unstuck.x;
                vz += unstuck.y;

                float speedFactor = SarhuFormations.ComputeTerrainSpeedFactor(s.x, s.z, s.slope, s.inForest, s.faction);
                float stateSpeedMul;
                if (sq.orderState == OrderState.Routed) stateSpeedMul = 1.18f;
                else if (sq.command == SquadCommand.Withdraw) stateSpeedMul = 1.04f;
                else if (sq.command == SquadCommand.HoldFormation && !s.inMelee) stateSpeedMul = 0.86f;
                else stateSpeedMul = 1.0f;

                float maxSpeed = profile.moveSpeed * speedFactor * stateSpeedMul;
                float vMag = SarhuFormations.Hypot(vx, vz);
                float actualSpeed = 0f;

                if (vMag > 0.06f)
                {
                    float scale = Mathf.Min(1f, vMag) * maxSpeed / vMag;
                    float stepX = vx * scale * dt;
                    float stepZ = vz * scale * dt;
                    Vector2 resolved = SarhuFormations.ResolvePalisadeCollision(s.x + stepX, s.z + stepZ, prevX, prevZ, 0.22f);
                    s.x = resolved.x;
                    s.z = resolved.y;
                    actualSpeed = dt > 1e-5f ? SarhuFormations.Hypot(s.x - prevX, s.z - prevZ) / dt : 0f;
                }

                if (goalDist > 2.0f && !s.inMelee && actualSpeed < 0.35f)
                {
                    s.stuckTimer += dt;
                }
                else
                {
                    s.stuckTimer = Mathf.Max(0f, s.stuckTimer - dt * 2.0f);
                }

                // 实时贴地采样
                s.y = SarhuTerrainMath.SampleHeight(s.x, s.z);
                s.slope = SarhuTerrainMath.SampleSlope(s.x, s.z);
                s.inForest = SarhuTerrainMath.IsInForestZone(s.x, s.z);

                // 平滑朝向
                float desiredFacing = sq.facing;
                if (nearbyEnemy != null && sq.orderState != OrderState.Routed)
                {
                    desiredFacing = SarhuFormations.SafeAtan2(nearbyEnemy.x - s.x, nearbyEnemy.z - s.z, s.facing);
                }
                else if (actualSpeed > 0.55f)
                {
                    desiredFacing = SarhuFormations.SafeAtan2(s.x - prevX, s.z - prevZ, s.facing);
                }
                float turnRate = s.inMelee ? 7.5f : 5.2f;
                s.facing = SarhuFormations.LerpAngle(s.facing, desiredFacing, turnRate * dt);

                // 表现动画状态机
                if (sq.orderState == OrderState.Routed) s.anim = SoldierAnimState.Rout;
                else if (s.inMelee) s.anim = SoldierAnimState.Melee;
                else if (s.fireAnimTimer > 0f) s.anim = SoldierAnimState.Fire;
                else if (s.aimAnimTimer > 0f) s.anim = SoldierAnimState.Aim;
                else if (actualSpeed > 0.5f) s.anim = SoldierAnimState.March;
                else if (s.unitType == UnitType.MingMatchlock && sq.volleyReady < 0.84f) s.anim = SoldierAnimState.Reload;
                else if (s.unitType == UnitType.MingSpearman && sq.command == SquadCommand.HoldFormation) s.anim = SoldierAnimState.Brace;
                else s.anim = SoldierAnimState.Idle;
            }
        }

        // ==================== 远程齐射（明军火绳枪 & 后金弓箭） ====================

        private void UpdateRangedCombat(float dt)
        {
            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                if (sq.evacuated || sq.aliveCount <= 0 || sq.orderState == OrderState.Routed) continue;

                if (sq.unitType == UnitType.MingMatchlock)
                {
                    UpdateMatchlockSquad(sq, dt);
                }
                else if (sq.unitType == UnitType.LaterJinArcher)
                {
                    UpdateJinArcherSquad(sq, dt);
                }
            }
        }

        private void UpdateMatchlockSquad(InternalSquad sq, float dt)
        {
            float distToTarget = SarhuFormations.Hypot(sq.targetX - sq.centerX, sq.targetZ - sq.centerZ);
            bool isMoving = (sq.command == SquadCommand.Move || sq.command == SquadCommand.Withdraw) && distToTarget > 2.6f;

            // 遭敌人突入近身时难以装填齐射
            if (sq.meleeRatio >= 0.30f)
            {
                sq.volleyReady = Mathf.Max(0f, sq.volleyReady - dt * 0.08f);
                return;
            }

            float reloadRate = isMoving ? (0.2f / MatchlockReloadSec) : (1.0f / MatchlockReloadSec);
            sq.volleyReady = SarhuFormations.Clamp(sq.volleyReady + reloadRate * dt, 0f, 1f);

            if (isMoving) return;

            InternalSquad target = FindBestRangedTarget(sq, MingMatchlockProfile.rangedMinRange, MingMatchlockProfile.rangedRange);
            if (target == null) return;

            float aimFacing = SarhuFormations.SafeAtan2(target.centerX - sq.centerX, target.centerZ - sq.centerZ, sq.facing);
            sq.facing = SarhuFormations.LerpAngle(sq.facing, aimFacing, 2.8f * dt);

            CollectAliveSquadSoldiers(sq.id, squadSoldiersBuffer);
            if (sq.volleyReady >= 0.85f && sq.volleyReady < 1.0f)
            {
                for (int i = 0; i < squadSoldiersBuffer.Count; i++)
                {
                    InternalSoldier s = squadSoldiersBuffer[i];
                    if (!s.inMelee) s.aimAnimTimer = Mathf.Max(s.aimAnimTimer, 0.35f);
                }
            }

            if (sq.volleyReady >= 1.0f)
            {
                int shooters = 0;
                for (int i = 0; i < squadSoldiersBuffer.Count; i++)
                {
                    InternalSoldier s = squadSoldiersBuffer[i];
                    if (!s.inMelee)
                    {
                        shooters++;
                        s.fireAnimTimer = 0.58f;
                        s.facing = aimFacing;
                    }
                }
                if (shooters == 0) return;

                sq.volleyReady = 0f;
                EmitEvent(new BattleEvent
                {
                    type = BattleEventType.MatchlockVolley,
                    position = new Vector3(sq.centerX, sq.centerY + 1.3f, sq.centerZ),
                    targetPosition = new Vector3(target.centerX, target.centerY + 1.0f, target.centerZ),
                    hasTarget = true,
                    faction = Faction.Ming,
                    count = shooters,
                    squadId = sq.id
                });

                pendingImpacts.Add(new PendingVolleyImpact
                {
                    remainingSec = 0.14f,
                    kind = VolleyKind.Matchlock,
                    attackerSquadId = sq.id,
                    attackerFaction = Faction.Ming,
                    attackerX = sq.centerX,
                    attackerY = sq.centerY,
                    attackerZ = sq.centerZ,
                    targetSquadId = target.id,
                    shooterCount = shooters
                });
            }
        }

        private void UpdateJinArcherSquad(InternalSquad sq, float dt)
        {
            sq.volleyCooldown = Mathf.Max(0f, sq.volleyCooldown - dt);

            if (sq.meleeRatio >= 0.28f) return;

            InternalSquad target = FindBestRangedTarget(sq, LaterJinArcherProfile.rangedMinRange, LaterJinArcherProfile.rangedRange);
            if (target == null) return;

            float dist = SarhuFormations.Hypot(target.centerX - sq.centerX, target.centerZ - sq.centerZ);
            if (sq.aiPreferMelee && dist < 12.5f) return;

            float aimFacing = SarhuFormations.SafeAtan2(target.centerX - sq.centerX, target.centerZ - sq.centerZ, sq.facing);
            CollectAliveSquadSoldiers(sq.id, squadSoldiersBuffer);

            if (sq.volleyCooldown <= 0.72f && sq.volleyCooldown > 0f)
            {
                for (int i = 0; i < squadSoldiersBuffer.Count; i++)
                {
                    InternalSoldier s = squadSoldiersBuffer[i];
                    if (!s.inMelee) s.aimAnimTimer = Mathf.Max(s.aimAnimTimer, 0.30f);
                }
            }

            if (sq.volleyCooldown <= 0f)
            {
                int shooters = 0;
                for (int i = 0; i < squadSoldiersBuffer.Count; i++)
                {
                    InternalSoldier s = squadSoldiersBuffer[i];
                    if (!s.inMelee)
                    {
                        shooters++;
                        s.fireAnimTimer = 0.48f;
                        s.facing = aimFacing;
                    }
                }
                if (shooters == 0) return;

                sq.volleyCooldown = JinArrowCooldownSec + (NextRand() - 0.5f) * 0.65f;
                ai.NotifyVolleyFired(sq.id);

                EmitEvent(new BattleEvent
                {
                    type = BattleEventType.ArrowVolley,
                    position = new Vector3(sq.centerX, sq.centerY + 1.5f, sq.centerZ),
                    targetPosition = new Vector3(target.centerX, target.centerY + 1.0f, target.centerZ),
                    hasTarget = true,
                    faction = Faction.LaterJin,
                    count = shooters,
                    squadId = sq.id
                });

                pendingImpacts.Add(new PendingVolleyImpact
                {
                    remainingSec = 0.45f,
                    kind = VolleyKind.Arrow,
                    attackerSquadId = sq.id,
                    attackerFaction = Faction.LaterJin,
                    attackerX = sq.centerX,
                    attackerY = sq.centerY,
                    attackerZ = sq.centerZ,
                    targetSquadId = target.id,
                    shooterCount = shooters
                });
            }
        }

        private void UpdatePendingImpacts(float dt)
        {
            for (int i = pendingImpacts.Count - 1; i >= 0; i--)
            {
                PendingVolleyImpact imp = pendingImpacts[i];
                imp.remainingSec -= dt;
                if (imp.remainingSec > 0f) continue;

                pendingImpacts.RemoveAt(i);
                ResolveVolleyImpact(imp);
            }
        }

        private void ResolveVolleyImpact(PendingVolleyImpact imp)
        {
            if (!squadMap.TryGetValue(imp.targetSquadId, out InternalSquad targetSq)) return;
            if (targetSq.evacuated || targetSq.aliveCount <= 0) return;

            CollectAliveSquadSoldiers(targetSq.id, squadSoldiersBuffer);
            int targetCount = squadSoldiersBuffer.Count;
            if (targetCount == 0) return;

            float toAtkX = imp.attackerX - targetSq.centerX;
            float toAtkZ = imp.attackerZ - targetSq.centerZ;
            float toAtkLen = SarhuFormations.Hypot(toAtkX, toAtkZ);
            float invLen = toAtkLen > 1e-4f ? 1f / toAtkLen : 0f;
            float fwdX = Mathf.Sin(targetSq.facing);
            float fwdZ = Mathf.Cos(targetSq.facing);
            float facingDot = fwdX * (toAtkX * invLen) + fwdZ * (toAtkZ * invLen);
            bool isFlankOrRear = facingDot < 0.30f;

            float elevationBonus = SarhuFormations.Clamp((imp.attackerY - targetSq.centerY) * 0.04f, -0.10f, 0.18f);
            float forestCover = targetSq.inForest ? 0.74f : 1.0f;

            if (imp.kind == VolleyKind.Matchlock)
            {
                // 火绳枪齐射：对后金编队造成强秩序打击与可观杀伤
                float baseHitChance = SarhuFormations.Clamp((0.48f + elevationBonus) * forestCover, 0.22f, 0.68f);
                int hits = 0;

                for (int shot = 0; shot < imp.shooterCount; shot++)
                {
                    if (NextRand() > baseHitChance) continue;
                    int victimIdx = Math.Min(targetCount - 1, (int)(NextRand() * targetCount));
                    InternalSoldier victim = squadSoldiersBuffer[victimIdx];
                    if (!victim.alive) continue;
                    hits++;
                    float dmg = 26f + NextRand() * 14f;
                    ApplySoldierDamage(victim, targetSq, dmg);
                }

                float shock = 11.5f + hits * 3.1f;
                if (isFlankOrRear) shock *= 1.30f;
                if (targetSq.command == SquadCommand.HoldFormation) shock *= 0.75f;
                ApplyMoraleDelta(targetSq, -shock);
                targetSq.timeSinceDamage = 0f;
            }
            else
            {
                // 后金弓箭齐射：持续消耗明军秩序并制造渐进伤亡
                UnitProfile profile = GetUnitProfile(targetSq.unitType);
                float holdCover = targetSq.command == SquadCommand.HoldFormation ? 0.78f : 1.0f;
                float baseHitChance = SarhuFormations.Clamp(
                    (0.33f + elevationBonus) * forestCover * holdCover * (1f - profile.arrowDefense),
                    0.14f,
                    0.52f);
                int hits = 0;

                for (int shot = 0; shot < imp.shooterCount; shot++)
                {
                    if (NextRand() > baseHitChance) continue;
                    int victimIdx = Math.Min(targetCount - 1, (int)(NextRand() * targetCount));
                    InternalSoldier victim = squadSoldiersBuffer[victimIdx];
                    if (!victim.alive) continue;
                    hits++;
                    float dmg = (9.0f + NextRand() * 4.5f) * (isFlankOrRear ? 1.25f : 1.0f);
                    ApplySoldierDamage(victim, targetSq, dmg);
                }

                float shock = 3.4f + hits * 1.15f;
                if (targetSq.command == SquadCommand.HoldFormation) shock *= 0.62f;
                if (isFlankOrRear) shock *= 1.42f;
                if (targetSq.command == SquadCommand.Withdraw) shock *= 1.12f;
                ApplyMoraleDelta(targetSq, -shock);
                targetSq.timeSinceDamage = 0f;
            }
        }

        // ==================== 近战格斗系统 ====================

        private void UpdateMeleeCombat(float dt)
        {
            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                sq.flankPressureThisStep = 0f;
                if (sq.clashEventCooldown > 0f)
                {
                    sq.clashEventCooldown = Mathf.Max(0f, sq.clashEventCooldown - dt);
                }
            }

            for (int i = 0; i < soldiers.Count; i++)
            {
                InternalSoldier attacker = soldiers[i];
                if (!attacker.alive) continue;
                if (!squadMap.TryGetValue(attacker.squadId, out InternalSquad atkSq)) continue;
                if (atkSq.evacuated || atkSq.orderState == OrderState.Routed) continue;

                if (attacker.meleeCooldown > 0f)
                {
                    attacker.meleeCooldown -= dt;
                    continue;
                }

                UnitProfile profile = GetUnitProfile(attacker.unitType);
                InternalSoldier defender = FindNearestEnemySoldier(attacker, profile.meleeRange, out _);
                if (defender == null) continue;
                if (!squadMap.TryGetValue(defender.squadId, out InternalSquad defSq) || defSq.evacuated) continue;

                attacker.meleeCooldown = profile.meleeInterval * (0.88f + NextRand() * 0.24f);
                attacker.inMelee = true;
                defender.inMelee = true;

                // 判定正面 / 侧翼 / 背后受击
                float toAtkX = attacker.x - defender.x;
                float toAtkZ = attacker.z - defender.z;
                float toAtkLen = SarhuFormations.Hypot(toAtkX, toAtkZ);
                float invLen = toAtkLen > 1e-4f ? 1f / toAtkLen : 0f;
                float defFwdX = Mathf.Sin(defender.facing);
                float defFwdZ = Mathf.Cos(defender.facing);
                float dot = defFwdX * (toAtkX * invLen) + defFwdZ * (toAtkZ * invLen);

                UnitProfile defProfile = GetUnitProfile(defender.unitType);
                float dmg = profile.meleeDamage * (0.85f + NextRand() * 0.30f);

                float heightAdvantage = SarhuFormations.Clamp((attacker.y - defender.y) * 0.08f, -0.12f, 0.14f);
                dmg *= 1f + heightAdvantage;

                if (attacker.unitType == UnitType.MingSpearman && atkSq.command == SquadCommand.HoldFormation)
                {
                    dmg *= 1.15f;
                }
                if (atkSq.orderState == OrderState.Wavering)
                {
                    dmg *= 0.82f;
                }

                if (dot > 0.35f)
                {
                    float defRed = defSq.command == SquadCommand.HoldFormation
                        ? defProfile.holdMeleeDefense
                        : defProfile.frontMeleeDefense;
                    dmg *= 1f - defRed;
                }
                else if (dot > -0.35f)
                {
                    dmg *= 1.42f;
                    defSq.flankPressureThisStep += 1.0f;
                }
                else
                {
                    dmg *= 1.72f;
                    defSq.flankPressureThisStep += 1.75f;
                }

                if (defSq.orderState == OrderState.Routed)
                {
                    dmg *= 1.35f;
                }

                ApplySoldierDamage(defender, defSq, dmg);
                defSq.timeSinceDamage = 0f;

                float meleeMoraleHit = dot > 0.35f ? 0.42f : (dot > -0.35f ? 1.45f : 2.15f);
                if (defSq.command == SquadCommand.HoldFormation && dot > 0.35f) meleeMoraleHit *= 0.55f;
                if (defender.unitType == UnitType.MingMatchlock) meleeMoraleHit *= 1.85f;
                ApplyMoraleDelta(defSq, -meleeMoraleHit);

                if (atkSq.clashEventCooldown <= 0f)
                {
                    atkSq.clashEventCooldown = 0.65f;
                    float midX = (attacker.x + defender.x) * 0.5f;
                    float midZ = (attacker.z + defender.z) * 0.5f;
                    EmitEvent(new BattleEvent
                    {
                        type = BattleEventType.MeleeClash,
                        position = new Vector3(midX, SarhuTerrainMath.SampleHeight(midX, midZ) + 1.0f, midZ),
                        hasTarget = false,
                        faction = attacker.faction,
                        squadId = atkSq.id
                    });
                }
            }
        }

        private void ApplySoldierDamage(InternalSoldier soldier, InternalSquad squad, float damage)
        {
            if (!soldier.alive) return;
            soldier.hp -= damage;
            if (soldier.hp <= 0f)
            {
                soldier.hp = 0f;
                soldier.alive = false;
                soldier.inMelee = false;
                soldier.anim = SoldierAnimState.Dead;

                EmitEvent(new BattleEvent
                {
                    type = BattleEventType.SoldierDown,
                    position = new Vector3(soldier.x, soldier.y, soldier.z),
                    hasTarget = false,
                    faction = soldier.faction,
                    squadId = squad.id
                });

                float sizeScale = SarhuFormations.Clamp(14f / Math.Max(6, squad.initialCount), 0.80f, 1.55f);
                float casualtyShock = 3.5f * sizeScale;
                if (squad.command == SquadCommand.HoldFormation) casualtyShock *= 0.70f;
                ApplyMoraleDelta(squad, -casualtyShock);
            }
        }

        // ==================== 士气与秩序状态机 ====================

        private void UpdateMoraleAndOrder(float dt)
        {
            newlyRoutedBuffer.Clear();

            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                if (sq.evacuated || sq.aliveCount <= 0) continue;

                sq.timeSinceDamage += dt;
                OrderState prevOrder = sq.orderState;

                // 1. 侧背受击压力消耗
                if (sq.flankPressureThisStep > 0f)
                {
                    float flankDrain = Mathf.Min(6.5f, sq.flankPressureThisStep * 2.1f);
                    ApplyMoraleDelta(sq, -flankDrain * dt);
                }

                InternalSquad nearestEnemy = FindNearestEnemySquad(sq, 30f);
                float nearestDist = nearestEnemy != null
                    ? SarhuFormations.Hypot(nearestEnemy.centerX - sq.centerX, nearestEnemy.centerZ - sq.centerZ)
                    : 999f;

                float strengthRatio = (float)sq.aliveCount / Math.Max(1, sq.initialCount);
                float recoveryMul = strengthRatio < 0.35f ? 0.55f : 1.0f;

                if (sq.orderState == OrderState.Routed)
                {
                    // 溃散编队脱战后逐步恢复秩序，达到 >=30 后重整为 Wavering
                    if (nearestDist > 13.5f && sq.timeSinceDamage > 2.5f)
                    {
                        ApplyMoraleDelta(sq, 3.6f * recoveryMul * dt);
                    }
                    else if (nearestDist > 9.0f && sq.timeSinceDamage > 3.5f)
                    {
                        ApplyMoraleDelta(sq, 1.8f * recoveryMul * dt);
                    }
                }
                else
                {
                    if (sq.command == SquadCommand.HoldFormation && sq.meleeRatio < 0.35f)
                    {
                        float holdRegen = (sq.timeSinceDamage > 2.0f ? 2.8f : 1.0f) * recoveryMul;
                        ApplyMoraleDelta(sq, holdRegen * dt);
                    }
                    else if (sq.timeSinceDamage > 4.0f && nearestDist > 12.0f)
                    {
                        ApplyMoraleDelta(sq, 1.85f * recoveryMul * dt);
                    }

                    // 留营阵地轻微鼓舞
                    if (sq.faction == Faction.Ming && sq.inCamp && sq.flankPressureThisStep <= 0f)
                    {
                        ApplyMoraleDelta(sq, 0.75f * recoveryMul * dt);
                    }
                }

                // 2. 四态切换与溃散滞回
                OrderState nextOrder = ComputeOrderState(sq.morale, prevOrder);
                if (nextOrder != prevOrder)
                {
                    sq.orderState = nextOrder;

                    if (nextOrder == OrderState.Routed)
                    {
                        newlyRoutedBuffer.Add(sq);
                        sq.command = SquadCommand.Move; // 打断保持编队或有序撤离
                    }
                    else if (prevOrder == OrderState.Routed && nextOrder == OrderState.Wavering)
                    {
                        // 脱战重整完毕，止步待命恢复受令
                        sq.command = SquadCommand.Stop;
                        sq.targetX = sq.centerX;
                        sq.targetZ = sq.centerZ;
                    }

                    EmitEvent(new BattleEvent
                    {
                        type = BattleEventType.OrderChanged,
                        position = new Vector3(sq.centerX, sq.centerY + 1.8f, sq.centerZ),
                        hasTarget = false,
                        faction = sq.faction,
                        orderState = nextOrder,
                        squadId = sq.id
                    });
                }
            }

            // 3. 友军溃散传染（24m 内同阵营非溃散编队受士气冲击）
            for (int r = 0; r < newlyRoutedBuffer.Count; r++)
            {
                InternalSquad routedSq = newlyRoutedBuffer[r];
                for (int i = 0; i < squads.Count; i++)
                {
                    InternalSquad ally = squads[i];
                    if (string.Equals(ally.id, routedSq.id, StringComparison.Ordinal) ||
                        ally.faction != routedSq.faction ||
                        ally.evacuated ||
                        ally.aliveCount <= 0 ||
                        ally.orderState == OrderState.Routed)
                    {
                        continue;
                    }

                    float d = SarhuFormations.Hypot(ally.centerX - routedSq.centerX, ally.centerZ - routedSq.centerZ);
                    if (d <= 24.0f)
                    {
                        float shock = ally.command == SquadCommand.HoldFormation ? 6.5f : 10.0f;
                        ApplyMoraleDelta(ally, -shock);
                    }
                }
            }
        }

        private static OrderState ComputeOrderState(float morale, OrderState current)
        {
            if (current == OrderState.Routed)
            {
                return morale >= RoutRallyThreshold ? OrderState.Wavering : OrderState.Routed;
            }
            if (morale >= 68f) return OrderState.Steady;
            if (morale >= 40f) return OrderState.Shaken;
            if (morale >= 18f) return OrderState.Wavering;
            return OrderState.Routed;
        }

        private static void ApplyMoraleDelta(InternalSquad sq, float delta)
        {
            if (float.IsNaN(delta) || float.IsInfinity(delta)) return;
            sq.morale = SarhuFormations.Clamp(sq.morale + delta, 0f, 100f);
        }

        // ==================== 统计刷新与胜负判定 ====================

        private void RefreshSquadStats()
        {
            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                if (sq.evacuated) continue;

                int alive = 0;
                float sumX = 0f;
                float sumZ = 0f;
                int meleeCnt = 0;
                cohesionSamplesBuffer.Clear();

                for (int j = 0; j < soldiers.Count; j++)
                {
                    InternalSoldier s = soldiers[j];
                    if (!s.alive || !string.Equals(s.squadId, sq.id, StringComparison.Ordinal)) continue;
                    alive++;
                    sumX += s.x;
                    sumZ += s.z;
                    if (s.inMelee) meleeCnt++;
                    cohesionSamplesBuffer.Add(new CohesionSample
                    {
                        x = s.x,
                        z = s.z,
                        slotX = s.slotX,
                        slotZ = s.slotZ,
                        alive = true
                    });
                }

                sq.aliveCount = alive;
                if (alive > 0)
                {
                    sq.centerX = sumX / alive;
                    sq.centerZ = sumZ / alive;
                    sq.centerY = SarhuTerrainMath.SampleHeight(sq.centerX, sq.centerZ);
                    sq.inCamp = SarhuTerrainMath.IsInCampZone(sq.centerX, sq.centerZ);
                    sq.inForest = SarhuTerrainMath.IsInForestZone(sq.centerX, sq.centerZ);
                    sq.onWithdrawalPath = SarhuTerrainMath.IsOnWithdrawalPath(sq.centerX, sq.centerZ);
                    sq.cohesion = SarhuFormations.ComputeSquadCohesion(cohesionSamplesBuffer);
                    sq.meleeRatio = (float)meleeCnt / alive;
                }
                else
                {
                    sq.selected = false;
                    sq.cohesion = 0f;
                    sq.meleeRatio = 0f;
                }
            }
        }

        private void EvaluateOutcome()
        {
            int mingOnField = 0;
            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                if (sq.faction == Faction.Ming && !sq.evacuated)
                {
                    mingOnField += sq.aliveCount;
                }
            }

            // 局部保存撤离【玩法改编】：保存 >= 24 人，或已撤出至少 1 队（或 >= 12 人）且场上无剩余明军
            if (evacuatedSoldiers >= 24 ||
                ((evacuatedSquads >= 1 || evacuatedSoldiers >= 12) && mingOnField == 0))
            {
                outcome = BattleOutcome.EvacuatedPartial;
                return;
            }

            // 全灭且无人撤出
            if (mingOnField == 0 && evacuatedSoldiers == 0)
            {
                outcome = BattleOutcome.Overrun;
            }
        }

        // ==================== 空间查询与工具 ====================

        private static UnitProfile GetUnitProfile(UnitType unitType)
        {
            switch (unitType)
            {
                case UnitType.MingSpearman: return MingSpearmanProfile;
                case UnitType.MingMatchlock: return MingMatchlockProfile;
                default: return LaterJinArcherProfile;
            }
        }

        private void CollectObeyingSelectedMingSquads(List<InternalSquad> output)
        {
            output.Clear();
            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                if (sq.faction == Faction.Ming &&
                    sq.selected &&
                    !sq.evacuated &&
                    sq.aliveCount > 0 &&
                    sq.orderState != OrderState.Routed)
                {
                    output.Add(sq);
                }
            }
        }

        private void CollectAliveSquadSoldiers(string squadId, List<InternalSoldier> output)
        {
            output.Clear();
            for (int i = 0; i < soldiers.Count; i++)
            {
                InternalSoldier s = soldiers[i];
                if (s.alive && string.Equals(s.squadId, squadId, StringComparison.Ordinal))
                {
                    output.Add(s);
                }
            }
        }

        private InternalSquad FindNearestEnemySquad(InternalSquad from, float maxRange)
        {
            InternalSquad best = null;
            float bestDist = maxRange;
            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                if (sq.faction == from.faction || sq.evacuated || sq.aliveCount <= 0) continue;
                float d = SarhuFormations.Hypot(sq.centerX - from.centerX, sq.centerZ - from.centerZ);
                if (d < bestDist)
                {
                    bestDist = d;
                    best = sq;
                }
            }
            return best;
        }

        private InternalSquad FindBestRangedTarget(InternalSquad from, float minRange, float maxRange)
        {
            InternalSquad best = null;
            float bestScore = float.PositiveInfinity;

            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                if (sq.faction == from.faction || sq.evacuated || sq.aliveCount <= 0) continue;
                float d = SarhuFormations.Hypot(sq.centerX - from.centerX, sq.centerZ - from.centerZ);
                if (d < minRange || d > maxRange) continue;

                float score = d;
                if (sq.orderState == OrderState.Routed) score += 18f;
                if (from.faction == Faction.LaterJin &&
                    !string.IsNullOrEmpty(from.aiTargetSquadId) &&
                    string.Equals(sq.id, from.aiTargetSquadId, StringComparison.Ordinal))
                {
                    score -= 7f;
                }

                if (score < bestScore)
                {
                    bestScore = score;
                    best = sq;
                }
            }
            return best;
        }

        private InternalSoldier FindNearestEnemySoldier(InternalSoldier self, float maxRange, out float dist)
        {
            InternalSoldier best = null;
            float bestDistSq = maxRange * maxRange;

            for (int i = 0; i < soldiers.Count; i++)
            {
                InternalSoldier other = soldiers[i];
                if (!other.alive || other.faction == self.faction) continue;
                if (squadMap.TryGetValue(other.squadId, out InternalSquad otherSq) && otherSq.evacuated) continue;

                float dx = other.x - self.x;
                float dz = other.z - self.z;
                if (Mathf.Abs(dx) > maxRange || Mathf.Abs(dz) > maxRange) continue;
                float dSq = dx * dx + dz * dz;
                if (dSq < bestDistSq)
                {
                    bestDistSq = dSq;
                    best = other;
                }
            }

            dist = best != null ? Mathf.Sqrt(bestDistSq) : float.PositiveInfinity;
            return best;
        }

        private void EmitEvent(in BattleEvent ev)
        {
            frameEvents.Add(ev);
        }

        /// <summary>确定性伪随机数，严格位于 [0, 1)</summary>
        private float NextRand()
        {
            unchecked
            {
                rngState = rngState * 1664525u + 1013904223u;
            }
            // 使用高 24 位除以 2^24，保证 float 精度下严格 < 1.0f
            return (rngState >> 8) * (1f / 16777216f);
        }
    }
}
