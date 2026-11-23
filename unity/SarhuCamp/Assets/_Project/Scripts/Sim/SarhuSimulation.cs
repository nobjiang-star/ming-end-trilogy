// ============================================================================
// 模块：SarhuSimulation（ADR-020 360x360 雪寒山河 332 人/骑七兵种大军团 RTS 仿真引擎）
// 职责：
//   1. 明军 9 支编队（168 人/骑：长枪/刀牌/鸟铳/辽东游骑）vs 后金 10 支编队（164 人/骑：弓步/重步/游骑）；
//   2. 冰河双渡口与扩建木栅综合寻路 + O(N) SpatialSeparationGrid 群体避让；
//   3. 骑兵冲锋动量爆发（+16 撞击伤害 & 侧背 -10 士气剧震）、长枪正面 2.2x 反骑克制、
//      刀牌高抗箭（0.62）、鸟铳 44m 射程与 1.35x 破重甲穿甲；
//   4. 右键拖拽拉阵型线（IssueMoveLine）、全选（SelectAllMingSquads）、撤离通路与分层战报。
// ============================================================================
using System;
using System.Collections.Generic;
using SarhuCamp.Core;
using UnityEngine;

namespace SarhuCamp.Sim
{
    /// <summary>
    /// 萨尔浒山留营受攻（M2-Grand）—— 七兵种步骑大军团纯 C# 战术模拟引擎（零 MonoBehaviour / 渲染依赖）。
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
            public bool isCavalry;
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
            public bool inFord;
            public float speedRatio;
            public float chargeMomentumTimer;
            public float chargeAnimTimer;
            public float chargeRearmTimer;
            public bool chargeImpactReady;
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
            public bool isCavalry;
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
            public bool inFord;
            public bool onWithdrawalPath;
            public float volleyReady; // 0..1（火绳鸟铳装填进度）
            public float volleyCooldown; // 后金弓步/游骑齐射冷却
            public int withdrawWaypointIdx;
            public float timeSinceDamage;
            public float flankPressureThisStep;
            public float meleeRatio;
            public float clashEventCooldown;
            public float chargeEventCooldown;
            public bool aiPreferMelee;
            public string aiTargetSquadId;
            public bool isVanguardPlayer = true;
            public int slotUpdateTick;
            public readonly List<InternalSoldier> members = new List<InternalSoldier>(160);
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
        private const float JinArcherCooldownSec = 3.85f;
        private const float JinCavalryBowCooldownSec = 4.65f;
        private const float RoutRallyThreshold = 30f;
        private const float ChargeSpeedRatioThreshold = 0.65f;
        private const float ChargeBonusDamage = 16.0f;
        private const float SpearmanAntiCavalryMultiplier = 2.2f;
        private const float MatchlockHeavyArmorPenetration = 1.35f;
        private const float CavalryChargeEventCooldownSec = 8.0f;

        // ==================== 七兵种核心数值档案（ADR-020） ====================

        private static readonly UnitProfile MingSpearmanProfile = new UnitProfile
        {
            maxHp = 116f,
            moveSpeed = 3.70f,
            meleeDamage = 16.5f,
            meleeInterval = 1.30f,
            meleeRange = 2.55f,
            rangedRange = 0f,
            rangedMinRange = 0f,
            frontMeleeDefense = 0.40f,
            holdMeleeDefense = 0.56f,
            arrowDefense = 0.16f
        };

        private static readonly UnitProfile MingShieldGuardProfile = new UnitProfile
        {
            maxHp = 132f,
            moveSpeed = 3.85f,
            meleeDamage = 17.0f,
            meleeInterval = 1.26f,
            meleeRange = 2.10f,
            rangedRange = 0f,
            rangedMinRange = 0f,
            frontMeleeDefense = 0.45f,
            holdMeleeDefense = 0.60f,
            arrowDefense = 0.62f
        };

        private static readonly UnitProfile MingMatchlockProfile = new UnitProfile
        {
            maxHp = 78f,
            moveSpeed = 3.45f,
            meleeDamage = 7.5f,
            meleeInterval = 1.55f,
            meleeRange = 1.70f,
            rangedRange = 44.0f,
            rangedMinRange = 6.0f,
            frontMeleeDefense = 0.08f,
            holdMeleeDefense = 0.16f,
            arrowDefense = 0.10f
        };

        private static readonly UnitProfile MingCavalryProfile = new UnitProfile
        {
            maxHp = 156f,
            moveSpeed = 7.60f,
            meleeDamage = 21.5f,
            meleeInterval = 1.18f,
            meleeRange = 2.65f,
            rangedRange = 0f,
            rangedMinRange = 0f,
            frontMeleeDefense = 0.22f,
            holdMeleeDefense = 0.30f,
            arrowDefense = 0.18f
        };

        private static readonly UnitProfile LaterJinArcherProfile = new UnitProfile
        {
            maxHp = 96f,
            moveSpeed = 4.35f,
            meleeDamage = 15.5f,
            meleeInterval = 1.25f,
            meleeRange = 2.00f,
            rangedRange = 31.0f,
            rangedMinRange = 6.5f,
            frontMeleeDefense = 0.18f,
            holdMeleeDefense = 0.28f,
            arrowDefense = 0.14f
        };

        private static readonly UnitProfile LaterJinHeavyMeleeProfile = new UnitProfile
        {
            maxHp = 148f,
            moveSpeed = 3.40f,
            meleeDamage = 22.5f,
            meleeInterval = 1.32f,
            meleeRange = 2.25f,
            rangedRange = 0f,
            rangedMinRange = 0f,
            frontMeleeDefense = 0.46f,
            holdMeleeDefense = 0.56f,
            arrowDefense = 0.36f
        };

        private static readonly UnitProfile LaterJinCavalryProfile = new UnitProfile
        {
            maxHp = 150f,
            moveSpeed = 8.10f,
            meleeDamage = 21.0f,
            meleeInterval = 1.18f,
            meleeRange = 2.65f,
            rangedRange = 24.0f,
            rangedMinRange = 7.5f,
            frontMeleeDefense = 0.20f,
            holdMeleeDefense = 0.28f,
            arrowDefense = 0.16f
        };

        private readonly List<DispatchReport> dispatchSource = new List<DispatchReport>(8);
        private readonly SarhuLaterJinAI ai = new SarhuLaterJinAI();
        private readonly SpatialSeparationGrid separationGrid = new SpatialSeparationGrid();

        private float timeSec;
        private bool paused;
        private BattleOutcome outcome = BattleOutcome.Ongoing;
        private int evacuatedSoldiers;
        private int evacuatedSquads;
        private int mingInitial;
        private int halfCrossingInitial;
        private int jinInitial;
        private int jinKills;
        private int waveIndex = 1;
        private int battleStage = 2;
        private float windSandIntensity;
        private float nightTorchIntensity;

        private readonly List<InternalSquad> squads = new List<InternalSquad>(32);
        private readonly Dictionary<string, InternalSquad> squadMap = new Dictionary<string, InternalSquad>(32);
        private readonly List<InternalSoldier> soldiers = new List<InternalSoldier>(2560);
        private readonly List<PendingVolleyImpact> pendingImpacts = new List<PendingVolleyImpact>(48);
        private readonly List<DispatchReport> triggeredReports = new List<DispatchReport>(12);
        private readonly HashSet<string> triggeredReportIds = new HashSet<string>();
        private readonly List<BattleEvent> frameEvents = new List<BattleEvent>(128);

        // 每帧可复用临时缓冲，降低 2400 人大军团仿真 GC 压力
        private readonly List<AiSquadView> aiViewsBuffer = new List<AiSquadView>(32);
        private readonly List<InternalSoldier> squadSoldiersBuffer = new List<InternalSoldier>(180);
        private readonly List<FormationSlot> formationSlotsBuffer = new List<FormationSlot>(180);
        private readonly List<SeparationBody> separationBodiesBuffer = new List<SeparationBody>(2560);
        private readonly List<CohesionSample> cohesionSamplesBuffer = new List<CohesionSample>(180);
        private readonly List<InternalSquad> newlyRoutedBuffer = new List<InternalSquad>(16);
        private readonly List<InternalSquad> obeyingSquadsBuffer = new List<InternalSquad>(16);
        private readonly List<Vector2> multiSquadCentersBuffer = new List<Vector2>(16);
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

        public void Reset()
        {
            timeSec = 0f;
            paused = false;
            outcome = BattleOutcome.Ongoing;
            evacuatedSoldiers = 0;
            evacuatedSquads = 0;
            mingInitial = 0;
            halfCrossingInitial = 0;
            jinInitial = 0;
            jinKills = 0;
            waveIndex = 1;
            battleStage = 2;
            windSandIntensity = 0f;
            nightTorchIntensity = 0f;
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

        /// <summary>一键全选所有在场未撤离的玩家千人先锋编队</summary>
        public void SelectAllMingSquads()
        {
            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad squad = squads[i];
                squad.selected = squad.faction == Faction.Ming && squad.isVanguardPlayer && !squad.evacuated && squad.aliveCount > 0;
            }
        }

        /// <summary>按 ID 集合选中明军先锋在场编队</summary>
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
                if (squad.faction != Faction.Ming || !squad.isVanguardPlayer || squad.evacuated || squad.aliveCount <= 0)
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

        /// <summary>按世界坐标点选最近的明军在场编队</summary>
        public string SelectSquadAt(float worldX, float worldZ, bool additive = false)
        {
            if (float.IsNaN(worldX) || float.IsNaN(worldZ)) return null;

            InternalSquad bestSquad = null;
            float bestDist = float.PositiveInfinity;

            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad squad = squads[i];
                if (squad.faction != Faction.Ming || !squad.isVanguardPlayer || squad.evacuated || squad.aliveCount <= 0) continue;

                float centerDist = SarhuFormations.Hypot(squad.centerX - worldX, squad.centerZ - worldZ);
                float effectiveDist = centerDist <= 14.5f ? centerDist : float.PositiveInfinity;

                for (int j = 0; j < squad.members.Count; j++)
                {
                    InternalSoldier s = squad.members[j];
                    if (!s.alive) continue;
                    float d = SarhuFormations.Hypot(s.x - worldX, s.z - worldZ);
                    if (d <= 3.5f && d < effectiveDist)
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

            var picked = new List<string>(12);
            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad squad = squads[i];
                if (squad.faction != Faction.Ming || !squad.isVanguardPlayer || squad.evacuated || squad.aliveCount <= 0) continue;

                if (squad.centerX >= x0 && squad.centerX <= x1 && squad.centerZ >= z0 && squad.centerZ <= z1)
                {
                    picked.Add(squad.id);
                    continue;
                }

                int insideCount = 0;
                for (int j = 0; j < squad.members.Count; j++)
                {
                    InternalSoldier s = squad.members[j];
                    if (!s.alive) continue;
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

        /// <summary>对已选中的非溃散明军编队下达移动指令（自动避开深水绝壁并横向错开）</summary>
        public void IssueMove(float worldX, float worldZ, float? facing = null)
        {
            if (float.IsNaN(worldX) || float.IsNaN(worldZ)) return;

            CollectObeyingSelectedMingSquads(obeyingSquadsBuffer);
            if (obeyingSquadsBuffer.Count == 0) return;

            multiSquadCentersBuffer.Clear();
            for (int i = 0; i < obeyingSquadsBuffer.Count; i++)
            {
                InternalSquad sq = obeyingSquadsBuffer[i];
                multiSquadCentersBuffer.Add(new Vector2(sq.centerX, sq.centerZ));
            }

            SquadMoveTarget[] targets = SarhuFormations.ComputeMultiSquadTargets(
                multiSquadCentersBuffer,
                worldX,
                worldZ,
                facing);

            ApplyMoveTargetsToObeyingSquads(targets);
        }

        /// <summary>
        /// 右键拖拽拉阵型线指令：按拖拽起终点将已选非溃散明军编队横向展开并统一面向。
        /// </summary>
        public void IssueMoveLine(Vector2 startWorld, Vector2 endWorld)
        {
            if (float.IsNaN(startWorld.x) || float.IsNaN(startWorld.y) ||
                float.IsNaN(endWorld.x) || float.IsNaN(endWorld.y))
            {
                return;
            }

            CollectObeyingSelectedMingSquads(obeyingSquadsBuffer);
            if (obeyingSquadsBuffer.Count == 0) return;

            multiSquadCentersBuffer.Clear();
            for (int i = 0; i < obeyingSquadsBuffer.Count; i++)
            {
                InternalSquad sq = obeyingSquadsBuffer[i];
                multiSquadCentersBuffer.Add(new Vector2(sq.centerX, sq.centerZ));
            }

            SquadMoveTarget[] targets = SarhuFormations.ComputeLineFormationTargets(
                multiSquadCentersBuffer,
                startWorld,
                endWorld);

            ApplyMoveTargetsToObeyingSquads(targets);
        }

        private void ApplyMoveTargetsToObeyingSquads(SquadMoveTarget[] targets)
        {
            int count = Math.Min(obeyingSquadsBuffer.Count, targets.Length);
            for (int i = 0; i < count; i++)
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
                    InternalSquad threat = FindNearestEnemySquad(sq, 90f);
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

            // 0. 五阶段时间轴与狂风黄沙 / 入夜「明兵举火」状态演进（ADR-021 邮箱史料）
            if (timeSec >= 105f) battleStage = 5;
            else if (timeSec >= 42f) battleStage = 4;
            else if (timeSec >= 15f) battleStage = 3;
            else battleStage = 2;

            windSandIntensity = SarhuTerrainMath.SmoothStep(42f, 54f, timeSec);
            nightTorchIntensity = SarhuTerrainMath.SmoothStep(75f, 88f, timeSec);

            // 1. 战报时间轴
            ProcessDispatches();

            // 2. 后金多兵种协同 AI 与定时波次增援
            UpdateAI(safeDt);

            // 3. 撤离通路航点推进与撤出判定
            UpdateSquadNavigationAndEvac();

            // 4. 延迟弹道落地结算（鸟铳穿甲齐射 / 后金箭雨）
            UpdatePendingImpacts(safeDt);

            // 5. 七兵种编队槽位、冰河渡口/木栅寻路、空间哈希 O(N) 避让与骑兵冲锋态
            UpdateSoldiersMovement(safeDt);

            // 6. 远程齐射（明军鸟铳 44m、后金步弓 31m、后金游骑游射 24m）
            UpdateRangedCombat(safeDt);

            // 7. 近战格斗（骑兵冲锋爆发、长枪正面 2.2x 反骑、侧背士气打击）
            UpdateMeleeCombat(safeDt);

            // 8. 士气与秩序四态状态机与溃散传染
            UpdateMoraleAndOrder(safeDt);

            // 9. 重算编队重心、紧密度、涉渡状态并评估结局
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
                halfCrossingInitial = halfCrossingInitial,
                jinInitial = jinInitial,
                jinKills = jinKills,
                waveIndex = waveIndex,
                battleStage = battleStage,
                windSandIntensity = windSandIntensity,
                nightTorchIntensity = nightTorchIntensity
            };

            int mingAlive = 0;
            int halfCrossingAlive = 0;
            int jinAlive = 0;

            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                if (sq.faction == Faction.Ming && !sq.evacuated)
                {
                    if (sq.isVanguardPlayer) mingAlive += sq.aliveCount;
                    else halfCrossingAlive += sq.aliveCount;
                }
                if (sq.faction == Faction.LaterJin && !sq.evacuated) jinAlive += sq.aliveCount;

                snap.squads.Add(new SquadSnapshot
                {
                    id = sq.id,
                    name = sq.name,
                    faction = sq.faction,
                    unitType = sq.unitType,
                    isCavalry = sq.isCavalry,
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
                    inFord = sq.inFord,
                    onWithdrawalPath = sq.onWithdrawalPath,
                    volleyReady = sq.unitType == UnitType.MingMatchlock
                        ? SarhuFormations.Clamp(sq.volleyReady, 0f, 1f)
                        : 0f,
                    isVanguardPlayer = sq.isVanguardPlayer
                });
            }

            snap.mingAlive = mingAlive;
            snap.halfCrossingAlive = halfCrossingAlive;
            snap.jinAlive = jinAlive;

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
                    inForest = s.inForest,
                    inFord = s.inFord,
                    speedRatio = s.alive ? SarhuFormations.Clamp(s.speedRatio, 0f, 1.6f) : 0f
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

        // ==================== 初始部署（玩家北岸千人先锋 9 队 1000 人 + 浑河半渡与南岸留营 3 队 240 人 + 后金八旗 520->1160 人） ====================

        private void SpawnInitialForces()
        {
            // 1. 玩家可指挥的杜松过河千人先锋战阵（已渡过苏子河，于界藩山吉林崖下开阔台地列好三线战阵，合计 1,000 人/骑）
            // 前排中坚：步营长枪 3 营（130 x 3 = 390 人）
            CreateSquad("ming-spear-1", "步营·前锋长枪左营", Faction.Ming, UnitType.MingSpearman, 130, 64f, -34f, 1.54f, SquadCommand.HoldFormation, 0f, true);
            CreateSquad("ming-spear-2", "步营·中坚长枪正营", Faction.Ming, UnitType.MingSpearman, 130, 66f, -8f,  1.57f, SquadCommand.HoldFormation, 0f, true);
            CreateSquad("ming-spear-3", "步营·前锋长枪右营", Faction.Ming, UnitType.MingSpearman, 130, 64f, 18f,  1.60f, SquadCommand.HoldFormation, 0f, true);

            // 前排抗箭屏护：步营藤牌刀盾 2 营（120 x 2 = 240 人）
            CreateSquad("ming-shield-1", "步营·藤牌刀盾左营", Faction.Ming, UnitType.MingShieldGuard, 120, 48f, -22f, 1.55f, SquadCommand.HoldFormation, 0f, true);
            CreateSquad("ming-shield-2", "步营·藤牌刀盾右营", Faction.Ming, UnitType.MingShieldGuard, 120, 48f, 8f,   1.58f, SquadCommand.HoldFormation, 0f, true);

            // 二线破甲火力：步营/车营火绳鸟铳 2 营（105 x 2 = 210 人；重炮滞留河西未至）
            CreateSquad("ming-fire-1", "步营·火绳鸟铳左营", Faction.Ming, UnitType.MingMatchlock, 105, 32f, -20f, 1.55f, SquadCommand.HoldFormation, 0.90f, true);
            CreateSquad("ming-fire-2", "车营·偏厢火铳右营", Faction.Ming, UnitType.MingMatchlock, 105, 32f, 8f,   1.58f, SquadCommand.HoldFormation, 0.90f, true);

            // 两翼机动策应：骑营王宣、赵梦麟边镇战骑 2 营（80 x 2 = 160 骑）
            CreateSquad("ming-cav-1", "骑营·王宣宣大精骑", Faction.Ming, UnitType.MingCavalry, 80, 46f, -54f, 1.38f, SquadCommand.HoldFormation, 0f, true);
            CreateSquad("ming-cav-2", "骑营·赵梦麟延绥骑", Faction.Ming, UnitType.MingCavalry, 80, 46f, 36f,  1.75f, SquadCommand.HoldFormation, 0f, true);

            // 2. 正在浑河/苏子河渡口半渡的后续主力 & 南岸萨尔浒山留营友军（3 队 = 240 人，开局遭后金六旗主力半渡突袭覆没！）
            CreateSquad("ming-half-north", "浑河半渡后继步营", Faction.Ming, UnitType.MingSpearman, 80, -8f, -52f, 1.50f, SquadCommand.Move, 0f, false);
            CreateSquad("ming-half-south", "苏子河半渡车步营", Faction.Ming, UnitType.MingMatchlock, 80, -6f, 54f,  1.45f, SquadCommand.Move, 0.35f, false);
            CreateSquad("ming-sarhu-camp", "萨尔浒山南岸大营", Faction.Ming, UnitType.MingShieldGuard, 80, -66f, 92f, 0.85f, SquadCommand.HoldFormation, 0f, false);

            // 3. 后金八旗初始 6 支大军（520 人/骑，后续 42s/75s 两波再增援 640 人/骑 -> 总 1,160 人/骑）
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
                spec.unitType,
                spec.count,
                spec.spawnX,
                spec.spawnZ,
                spec.facing,
                SquadCommand.Move,
                0f,
                false);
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
            float initialVolleyReady,
            bool isVanguardPlayer = true)
        {
            Vector2 safeCenter = SarhuFormations.NudgeToSafeTerrain(x, z, 0.8f);
            float centerY = SarhuTerrainMath.SampleHeight(safeCenter.x, safeCenter.y);
            float slope = SarhuTerrainMath.SampleSlope(safeCenter.x, safeCenter.y);
            bool inForest = SarhuTerrainMath.IsInForestZone(safeCenter.x, safeCenter.y);
            bool inFord = SarhuTerrainMath.IsInRiverFord(safeCenter.x, safeCenter.y);
            float safeFacing = SarhuFormations.NormalizeAngle(facing);
            bool isCav = SarhuUnitRules.IsCavalry(unitType);

            var squad = new InternalSquad
            {
                id = id,
                name = name,
                faction = faction,
                unitType = unitType,
                isCavalry = isCav,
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
                inFord = inFord,
                onWithdrawalPath = SarhuTerrainMath.IsOnWithdrawalPath(safeCenter.x, safeCenter.y),
                volleyReady = initialVolleyReady,
                volleyCooldown = 1.4f + NextRand() * 1.4f,
                withdrawWaypointIdx = 0,
                timeSinceDamage = 10f,
                flankPressureThisStep = 0f,
                meleeRatio = 0f,
                clashEventCooldown = 0f,
                chargeEventCooldown = 0f,
                aiPreferMelee = unitType == UnitType.LaterJinHeavyMelee,
                aiTargetSquadId = null,
                isVanguardPlayer = faction == Faction.Ming && isVanguardPlayer
            };

            squads.Add(squad);
            squadMap[squad.id] = squad;

            if (faction == Faction.Ming)
            {
                if (isVanguardPlayer) mingInitial += count;
                else halfCrossingInitial += count;
            }
            else
            {
                jinInitial += count;
            }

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
                bool braceInit = (unitType == UnitType.MingSpearman || unitType == UnitType.MingShieldGuard) &&
                                 command == SquadCommand.HoldFormation;

                var newSoldier = new InternalSoldier
                {
                    id = id + "-s" + (i + 1),
                    squadId = id,
                    faction = faction,
                    unitType = unitType,
                    isCavalry = isCav,
                    x = slot.x,
                    y = sy,
                    z = slot.z,
                    facing = safeFacing,
                    alive = true,
                    hp = (faction == Faction.Ming && !isVanguardPlayer) ? profile.maxHp * 0.52f : profile.maxHp,
                    maxHp = profile.maxHp,
                    slotX = slot.x,
                    slotZ = slot.z,
                    anim = braceInit ? SoldierAnimState.Brace : SoldierAnimState.Idle,
                    animTime = NextRand() * 2.5f,
                    inMelee = false,
                    slope = SarhuTerrainMath.SampleSlope(slot.x, slot.z),
                    inForest = SarhuTerrainMath.IsInForestZone(slot.x, slot.z),
                    inFord = SarhuTerrainMath.IsInRiverFord(slot.x, slot.z),
                    speedRatio = 0f,
                    chargeMomentumTimer = 0f,
                    chargeAnimTimer = 0f,
                    chargeRearmTimer = 0f,
                    chargeImpactReady = isCav,
                    meleeCooldown = NextRand() * 0.4f,
                    fireAnimTimer = 0f,
                    aimAnimTimer = 0f,
                    stuckTimer = 0f,
                    routAngleOffset = (NextRand() - 0.5f) * 0.85f
                };
                soldiers.Add(newSoldier);
                squad.members.Add(newSoldier);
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
                    facing = sq.facing,
                    evacuated = sq.evacuated,
                    inCamp = sq.inCamp,
                    inForest = sq.inForest,
                    inFord = sq.inFord,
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
                if (wpDistToEvac > distToEvac + 8.0f && i < wps.Length - 1) continue;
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
                    if (distToWp < 11.0f && sq.withdrawWaypointIdx < wps.Length - 1)
                    {
                        sq.withdrawWaypointIdx += 1;
                    }

                    int activeIdx = Math.Max(0, Math.Min(sq.withdrawWaypointIdx, wps.Length - 1));
                    Vector2 activeWp = wps[activeIdx];
                    sq.targetX = activeWp.x;
                    sq.targetZ = activeWp.y;
                    if (SarhuFormations.Hypot(activeWp.x - sq.centerX, activeWp.y - sq.centerZ) > 1.8f)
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

        // ==================== 编队槽位、地形渡口寻路与空间哈希避让 ====================

        private void UpdateSoldiersMovement(float dt)
        {
            // 1. 按编队生成当前帧单兵槽位（经冰河双渡口 & 木栅综合地形绕行）
            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                if (sq.evacuated || sq.aliveCount <= 0) continue;

                if (sq.chargeEventCooldown > 0f)
                {
                    sq.chargeEventCooldown = Mathf.Max(0f, sq.chargeEventCooldown - dt);
                }

                CollectAliveSquadSoldiers(sq.id, squadSoldiersBuffer);
                if (squadSoldiersBuffer.Count == 0) continue;

                if (sq.orderState == OrderState.Routed)
                {
                    InternalSquad threat = FindNearestEnemySquad(sq, 110f);
                    float fleeAngle = threat != null
                        ? SarhuFormations.SafeAtan2(sq.centerX - threat.centerX, sq.centerZ - threat.centerZ, sq.facing)
                        : (sq.faction == Faction.Ming ? -2.35f : 1.15f);

                    Vector2 homePt = sq.faction == Faction.Ming
                        ? SarhuWorld.EvacCenter
                        : new Vector2(138f, -24f);
                    float homeAngle = SarhuFormations.SafeAtan2(homePt.x - sq.centerX, homePt.y - sq.centerZ, fleeAngle);
                    float blendedAngle = SarhuFormations.LerpAngle(fleeAngle, homeAngle, 0.45f);
                    sq.facing = blendedAngle;

                    for (int j = 0; j < squadSoldiersBuffer.Count; j++)
                    {
                        InternalSoldier s = squadSoldiersBuffer[j];
                        float a = SarhuFormations.NormalizeAngle(blendedAngle + s.routAngleOffset);
                        Vector2 goal = SarhuFormations.NudgeToSafeTerrain(s.x + Mathf.Sin(a) * 18f, s.z + Mathf.Cos(a) * 18f, 0.5f);
                        s.slotX = goal.x;
                        s.slotZ = goal.y;
                    }
                    continue;
                }

                // 冰河深水双渡口 + 扩建留营木栅综合绕行引导
                Vector2 steerPt = SarhuFormations.SteerAroundTerrain(sq.centerX, sq.centerZ, sq.targetX, sq.targetZ);
                float distToSteer = SarhuFormations.Hypot(steerPt.x - sq.centerX, steerPt.y - sq.centerZ);

                float anchorX = sq.targetX;
                float anchorZ = sq.targetZ;
                float moveFacing = sq.facing;

                if (sq.command == SquadCommand.Move || sq.command == SquadCommand.Withdraw)
                {
                    if (distToSteer > 0.9f)
                    {
                        float leadDist = Mathf.Min(distToSteer, sq.isCavalry ? 9.0f : 5.8f);
                        float invDist = 1f / distToSteer;
                        anchorX = sq.centerX + (steerPt.x - sq.centerX) * invDist * leadDist;
                        anchorZ = sq.centerZ + (steerPt.y - sq.centerZ) * invDist * leadDist;
                        if (distToSteer > 2.8f)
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

                if ((sq.slotUpdateTick++ & 3) == 0)
                {
                    var fParams = new FormationParams
                    {
                        count = squadSoldiersBuffer.Count,
                        centerX = anchorX,
                        centerZ = anchorZ,
                        facing = moveFacing,
                        unitType = sq.unitType,
                        command = sq.command,
                        orderState = sq.orderState,
                        slope = SarhuFormations.FastSampleSlope(anchorX, anchorZ),
                        inForest = SarhuFormations.FastIsInForest(anchorX, anchorZ)
                    };
                    SarhuFormations.ComputeFormationSlots(in fParams, formationSlotsBuffer);

                    for (int j = 0; j < squadSoldiersBuffer.Count; j++)
                    {
                        squadSoldiersBuffer[j].slotX = formationSlotsBuffer[j].x;
                        squadSoldiersBuffer[j].slotZ = formationSlotsBuffer[j].z;
                    }
                }
            }

            // 2. 构建零 GC 空间哈希网格（严格保持 separationBodiesBuffer 与 soldiers 1:1 索引对齐，确保阵亡后仍走 O(1) 哈希索敌）
            separationBodiesBuffer.Clear();
            for (int i = 0; i < soldiers.Count; i++)
            {
                InternalSoldier s = soldiers[i];
                bool activeInGrid = s.alive && (!squadMap.TryGetValue(s.squadId, out InternalSquad sq) || !sq.evacuated);
                separationBodiesBuffer.Add(new SeparationBody(s.id, s.x, s.z, activeInGrid, s.faction, s.inMelee, s.isCavalry, i));
            }
            separationGrid.Build(separationBodiesBuffer);

            // 3. 单兵/单骑位置积分、空间避让、骑兵冲锋动量、涉渡与实时贴地
            for (int i = 0; i < soldiers.Count; i++)
            {
                InternalSoldier s = soldiers[i];
                if (!squadMap.TryGetValue(s.squadId, out InternalSquad sq) || sq.evacuated) continue;

                if (!s.alive)
                {
                    s.anim = SoldierAnimState.Dead;
                    s.inMelee = false;
                    s.speedRatio = 0f;
                    continue;
                }

                s.animTime += dt;
                if (s.fireAnimTimer > 0f) s.fireAnimTimer = Mathf.Max(0f, s.fireAnimTimer - dt);
                if (s.aimAnimTimer > 0f) s.aimAnimTimer = Mathf.Max(0f, s.aimAnimTimer - dt);
                if (s.chargeAnimTimer > 0f) s.chargeAnimTimer = Mathf.Max(0f, s.chargeAnimTimer - dt);
                if (s.chargeMomentumTimer > 0f) s.chargeMomentumTimer = Mathf.Max(0f, s.chargeMomentumTimer - dt);

                UnitProfile profile = GetUnitProfile(s.unitType);
                float prevX = s.x;
                float prevZ = s.z;

                float engageRadius = ComputeEngageRadius(sq, s.unitType);
                InternalSoldier nearbyEnemy = null;
                float nearbyDist = float.PositiveInfinity;
                if (engageRadius > 0f)
                {
                    nearbyEnemy = FindNearestEnemySoldier(s, engageRadius, out nearbyDist);
                }

                bool wasInMelee = s.inMelee;
                s.inMelee = nearbyEnemy != null && nearbyDist <= profile.meleeRange + 0.6f;

                float goalX = s.slotX;
                float goalZ = s.slotZ;
                if (nearbyEnemy != null && sq.orderState != OrderState.Routed && sq.command != SquadCommand.Withdraw)
                {
                    // 骑兵侧切绕行阶段（aiPreferMelee == false）不提前被正面长枪吸进肉搏
                    bool allowLockEnemy = !(s.isCavalry && s.faction == Faction.LaterJin && !sq.aiPreferMelee && nearbyDist > 3.6f);
                    if (allowLockEnemy)
                    {
                        goalX = nearbyEnemy.x;
                        goalZ = nearbyEnemy.z;
                    }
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
                    float pullScale = Mathf.Min(1f, goalDist / (s.isCavalry ? 2.2f : 1.4f));
                    float invGoalDist = 1f / goalDist;
                    dirX = toGoalX * invGoalDist * pullScale;
                    dirZ = toGoalZ * invGoalDist * pullScale;
                }

                var selfBody = new SeparationBody(s.id, s.x, s.z, s.alive, s.faction, s.inMelee, s.isCavalry, i);
                Vector2 sep = separationGrid.ComputeSeparationForce(in selfBody, separationBodiesBuffer);
                float sepWeight = s.isCavalry ? 0.62f : 0.55f;
                float vx = dirX + sep.x * sepWeight;
                float vz = dirZ + sep.y * sepWeight;

                Vector2 unstuck = SarhuFormations.ComputeUnstuckNudge(dirX, dirZ, s.stuckTimer, goalDist, i);
                vx += unstuck.x;
                vz += unstuck.y;

                float speedFactor = SarhuFormations.ComputeTerrainSpeedFactor(
                    s.x, s.z, s.slope, s.inForest, s.inFord, s.faction, s.unitType);

                float stateSpeedMul;
                if (sq.orderState == OrderState.Routed) stateSpeedMul = 1.18f;
                else if (sq.command == SquadCommand.Withdraw) stateSpeedMul = 1.04f;
                else if (sq.command == SquadCommand.HoldFormation && !s.inMelee) stateSpeedMul = 0.86f;
                else stateSpeedMul = 1.0f;

                // 骑兵冲刺逼近敌军时提速爆发（1.12x）
                bool chargingApproach = s.isCavalry &&
                                        sq.orderState != OrderState.Routed &&
                                        sq.command != SquadCommand.Withdraw &&
                                        nearbyEnemy != null &&
                                        !s.inMelee &&
                                        nearbyDist <= 14f &&
                                        s.speedRatio >= ChargeSpeedRatioThreshold;
                if (chargingApproach)
                {
                    stateSpeedMul *= 1.12f;
                }

                float maxSpeed = profile.moveSpeed * speedFactor * stateSpeedMul;
                float vMag = SarhuFormations.Hypot(vx, vz);
                float actualSpeed = 0f;

                if (vMag > 0.06f)
                {
                    float scale = Mathf.Min(1f, vMag) * maxSpeed / vMag;
                    float stepX = vx * scale * dt;
                    float stepZ = vz * scale * dt;
                    Vector2 resolved = SarhuFormations.ResolvePalisadeCollision(
                        s.x + stepX, s.z + stepZ, prevX, prevZ, s.isCavalry ? 0.45f : 0.22f);
                    s.x = resolved.x;
                    s.z = resolved.y;
                    actualSpeed = dt > 1e-5f ? SarhuFormations.Hypot(s.x - prevX, s.z - prevZ) / dt : 0f;
                }

                s.speedRatio = profile.moveSpeed > 0.01f
                    ? SarhuFormations.Clamp(actualSpeed / profile.moveSpeed, 0f, 1.6f)
                    : 0f;

                // 骑兵冲锋动量蓄积与冲锋号角事件
                if (s.isCavalry)
                {
                    if (!s.inMelee && s.speedRatio >= ChargeSpeedRatioThreshold && sq.orderState != OrderState.Routed)
                    {
                        s.chargeMomentumTimer = 0.90f;
                        if (!s.chargeImpactReady)
                        {
                            s.chargeRearmTimer += dt;
                            if (s.chargeRearmTimer >= 1.6f)
                            {
                                s.chargeImpactReady = true;
                                s.chargeRearmTimer = 0f;
                            }
                        }

                        if (chargingApproach && sq.chargeEventCooldown <= 0f)
                        {
                            sq.chargeEventCooldown = CavalryChargeEventCooldownSec;
                            EmitEvent(new BattleEvent
                            {
                                type = BattleEventType.CavalryCharge,
                                position = new Vector3(sq.centerX, sq.centerY + 1.4f, sq.centerZ),
                                targetPosition = new Vector3(nearbyEnemy.x, nearbyEnemy.y + 1.0f, nearbyEnemy.z),
                                hasTarget = true,
                                faction = sq.faction,
                                count = sq.aliveCount,
                                squadId = sq.id
                            });
                        }
                    }
                    else if (!s.inMelee && wasInMelee)
                    {
                        s.chargeRearmTimer = 0f;
                    }
                }

                if (goalDist > 2.2f && !s.inMelee && actualSpeed < 0.35f)
                {
                    s.stuckTimer += dt;
                }
                else
                {
                    s.stuckTimer = Mathf.Max(0f, s.stuckTimer - dt * 2.0f);
                }

                // 实时地形采样（精确高度贴地 + O(1) 缓存坡度/林缘 + 石滩浅渡）
                s.y = SarhuTerrainMath.SampleHeight(s.x, s.z);
                s.slope = SarhuFormations.FastSampleSlope(s.x, s.z);
                s.inForest = SarhuFormations.FastIsInForest(s.x, s.z);
                s.inFord = SarhuTerrainMath.IsInRiverFord(s.x, s.z);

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
                float turnRate = s.inMelee ? 7.5f : (s.isCavalry ? 4.4f : 5.2f);
                s.facing = SarhuFormations.LerpAngle(s.facing, desiredFacing, turnRate * dt);

                // 表现动画状态机
                if (sq.orderState == OrderState.Routed) s.anim = SoldierAnimState.Rout;
                else if (s.chargeAnimTimer > 0f || chargingApproach) s.anim = SoldierAnimState.Charge;
                else if (s.inMelee) s.anim = SoldierAnimState.Melee;
                else if (s.fireAnimTimer > 0f) s.anim = SoldierAnimState.Fire;
                else if (s.aimAnimTimer > 0f) s.anim = SoldierAnimState.Aim;
                else if (actualSpeed > 0.5f) s.anim = SoldierAnimState.March;
                else if (s.unitType == UnitType.MingMatchlock && sq.volleyReady < 0.84f) s.anim = SoldierAnimState.Reload;
                else if ((s.unitType == UnitType.MingSpearman || s.unitType == UnitType.MingShieldGuard) &&
                         sq.command == SquadCommand.HoldFormation) s.anim = SoldierAnimState.Brace;
                else s.anim = SoldierAnimState.Idle;
            }
        }

        private static float ComputeEngageRadius(InternalSquad sq, UnitType unitType)
        {
            if (sq.orderState == OrderState.Routed) return 0f;
            if (sq.command == SquadCommand.Withdraw) return 2.25f;

            switch (unitType)
            {
                case UnitType.MingMatchlock:
                    return 2.6f;
                case UnitType.MingCavalry:
                    return sq.command == SquadCommand.HoldFormation ? 5.2f : 8.5f;
                case UnitType.LaterJinCavalry:
                    return sq.aiPreferMelee ? 10.5f : 3.8f;
                case UnitType.LaterJinHeavyMelee:
                    return 6.2f;
                case UnitType.LaterJinArcher:
                    return sq.aiPreferMelee ? 5.5f : 3.2f;
                default: // MingSpearman / MingShieldGuard
                    return sq.command == SquadCommand.HoldFormation ? 3.6f : 4.6f;
            }
        }

        // ==================== 远程齐射（鸟铳 44m 穿甲、步弓 31m、游骑游射 24m） ====================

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
                else if (sq.unitType == UnitType.LaterJinArcher || sq.unitType == UnitType.LaterJinCavalry)
                {
                    UpdateJinRangedSquad(sq, dt);
                }
            }
        }

        private void UpdateMatchlockSquad(InternalSquad sq, float dt)
        {
            float distToTarget = SarhuFormations.Hypot(sq.targetX - sq.centerX, sq.targetZ - sq.centerZ);
            bool isMoving = (sq.command == SquadCommand.Move || sq.command == SquadCommand.Withdraw) && distToTarget > 3.0f;

            if (sq.meleeRatio >= 0.30f)
            {
                sq.volleyReady = Mathf.Max(0f, sq.volleyReady - dt * 0.08f);
                return;
            }

            // 阶段四午后辽东忽起狂风黄沙蔽日：火药烟雾倒灌导致火绳鸟铳装填效率下降 32%
            float windReloadPenalty = 1f - windSandIntensity * 0.32f;
            float reloadRate = (isMoving ? (0.2f / MatchlockReloadSec) : (1.0f / MatchlockReloadSec)) * windReloadPenalty;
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
                    remainingSec = 0.16f,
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

        private void UpdateJinRangedSquad(InternalSquad sq, float dt)
        {
            sq.volleyCooldown = Mathf.Max(0f, sq.volleyCooldown - dt);
            if (sq.meleeRatio >= 0.25f) return;

            UnitProfile profile = GetUnitProfile(sq.unitType);
            InternalSquad target = FindBestRangedTarget(sq, profile.rangedMinRange, profile.rangedRange);
            if (target == null) return;

            float dist = SarhuFormations.Hypot(target.centerX - sq.centerX, target.centerZ - sq.centerZ);
            // 后金游骑或弓步贴近拔刀冲锋时停射拔刀
            if (sq.aiPreferMelee && dist < (sq.isCavalry ? 15.5f : 12.5f)) return;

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
                        if (!sq.isCavalry) s.facing = aimFacing;
                    }
                }
                if (shooters == 0) return;

                float baseCd = sq.isCavalry ? JinCavalryBowCooldownSec : JinArcherCooldownSec;
                sq.volleyCooldown = baseCd + (NextRand() - 0.5f) * 0.65f;
                ai.NotifyVolleyFired(sq.id);

                EmitEvent(new BattleEvent
                {
                    type = BattleEventType.ArrowVolley,
                    position = new Vector3(sq.centerX, sq.centerY + (sq.isCavalry ? 2.0f : 1.5f), sq.centerZ),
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

            float elevationBonus = SarhuFormations.Clamp((imp.attackerY - targetSq.centerY) * 0.035f, -0.10f, 0.20f);
            float forestCover = targetSq.inForest ? 0.74f : 1.0f;

            if (imp.kind == VolleyKind.Matchlock)
            {
                // 鸟铳齐射：强秩序打击 + 对后金巴牙喇重甲先锋 1.35x 穿甲加成；阶段四狂风黄沙时命中率下降 32%
                float windHitPenalty = 1f - windSandIntensity * 0.32f;
                float baseHitChance = SarhuFormations.Clamp((0.46f + elevationBonus) * forestCover * windHitPenalty, 0.16f, 0.68f);
                float heavyPen = targetSq.unitType == UnitType.LaterJinHeavyMelee ? MatchlockHeavyArmorPenetration : 1.0f;
                int hits = 0;

                for (int shot = 0; shot < imp.shooterCount; shot++)
                {
                    if (NextRand() > baseHitChance) continue;
                    int victimIdx = Math.Min(targetCount - 1, (int)(NextRand() * targetCount));
                    InternalSoldier victim = squadSoldiersBuffer[victimIdx];
                    if (!victim.alive) continue;
                    hits++;
                    float dmg = (26f + NextRand() * 14f) * heavyPen;
                    ApplySoldierDamage(victim, targetSq, dmg);
                }

                float shock = 10.5f + hits * 2.4f;
                if (targetSq.unitType == UnitType.LaterJinHeavyMelee) shock *= 1.15f;
                if (isFlankOrRear) shock *= 1.30f;
                if (targetSq.command == SquadCommand.HoldFormation) shock *= 0.75f;
                ApplyMoraleDelta(targetSq, -shock);
                targetSq.timeSinceDamage = 0f;
            }
            else
            {
                // 后金八旗弓箭齐射：阶段四/五入夜「明兵举火」时，明军身处明处暴露，八旗暗处射明处命中与伤害提升 28%
                UnitProfile profile = GetUnitProfile(targetSq.unitType);
                float effectiveArrowDef = isFlankOrRear ? profile.arrowDefense * 0.35f : profile.arrowDefense;
                float holdCover = targetSq.command == SquadCommand.HoldFormation ? 0.78f : 1.0f;
                float nightTorchBonus = 1f + nightTorchIntensity * 0.28f;
                float baseHitChance = SarhuFormations.Clamp(
                    (0.34f + elevationBonus) * forestCover * holdCover * (1f - effectiveArrowDef) * nightTorchBonus,
                    0.09f,
                    0.62f);
                int hits = 0;

                for (int shot = 0; shot < imp.shooterCount; shot++)
                {
                    if (NextRand() > baseHitChance) continue;
                    int victimIdx = Math.Min(targetCount - 1, (int)(NextRand() * targetCount));
                    InternalSoldier victim = squadSoldiersBuffer[victimIdx];
                    if (!victim.alive) continue;
                    hits++;
                    float dmg = (9.0f + NextRand() * 4.5f) * (isFlankOrRear ? 1.25f : 1.0f) * nightTorchBonus;
                    ApplySoldierDamage(victim, targetSq, dmg);
                }

                float shock = 3.2f + hits * 1.05f;
                if (targetSq.unitType == UnitType.MingShieldGuard && !isFlankOrRear) shock *= 0.48f;
                if (targetSq.command == SquadCommand.HoldFormation) shock *= 0.62f;
                if (isFlankOrRear) shock *= 1.42f;
                if (targetSq.command == SquadCommand.Withdraw) shock *= 1.12f;
                ApplyMoraleDelta(targetSq, -shock);
                targetSq.timeSinceDamage = 0f;
            }
        }

        // ==================== 近战格斗、骑兵冲锋爆发与长枪反骑克制 ====================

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

                float atkFwdX = Mathf.Sin(attacker.facing);
                float atkFwdZ = Mathf.Cos(attacker.facing);
                float facingDot = atkFwdX * defFwdX + atkFwdZ * defFwdZ; // 迎面相撞时 < -0.25

                UnitProfile defProfile = GetUnitProfile(defender.unitType);
                float dmg = profile.meleeDamage * (0.85f + NextRand() * 0.30f);

                float heightAdvantage = SarhuFormations.Clamp((attacker.y - defender.y) * 0.06f, -0.12f, 0.14f);
                dmg *= 1f + heightAdvantage;

                if (attacker.unitType == UnitType.MingSpearman && atkSq.command == SquadCommand.HoldFormation)
                {
                    dmg *= 1.15f;
                }
                if (atkSq.orderState == OrderState.Wavering)
                {
                    dmg *= 0.82f;
                }

                // 骑兵冲锋动量判定 & 明军长枪 2.2x 正面反骑克制
                bool isCavalryChargeStrike = attacker.isCavalry &&
                                             attacker.chargeImpactReady &&
                                             (attacker.chargeMomentumTimer > 0f || attacker.speedRatio >= ChargeSpeedRatioThreshold);
                bool bracedSpearCounter = false;

                if (attacker.isCavalry &&
                    defender.unitType == UnitType.MingSpearman &&
                    (defSq.command == SquadCommand.HoldFormation || defSq.command == SquadCommand.Stop) &&
                    defSq.orderState != OrderState.Routed &&
                    dot > 0.25f &&
                    facingDot < -0.25f)
                {
                    // 骑兵正面撞击严阵以待的明军长枪阵：取消冲锋加伤并遭受 2.2 倍反制重创！
                    bracedSpearCounter = true;
                    attacker.chargeImpactReady = false;
                    attacker.chargeMomentumTimer = 0f;
                    attacker.chargeRearmTimer = 0f;

                    float counterDmg = MingSpearmanProfile.meleeDamage * SpearmanAntiCavalryMultiplier * (0.90f + NextRand() * 0.20f);
                    ApplySoldierDamage(attacker, atkSq, counterDmg);
                    ApplyMoraleDelta(atkSq, -2.6f);
                    atkSq.timeSinceDamage = 0f;

                    // 骑兵自身正撞枪林，本次伤害大减
                    dmg *= 0.45f;
                }
                else if (isCavalryChargeStrike)
                {
                    // 骑兵冲锋动量爆发：首次撞击附加 +16f 伤害与敌军士气剧震！
                    attacker.chargeImpactReady = false;
                    attacker.chargeMomentumTimer = 0f;
                    attacker.chargeRearmTimer = 0f;
                    attacker.chargeAnimTimer = 0.72f;

                    dmg += ChargeBonusDamage;

                    bool flankOrRearCharge = dot <= 0.35f;
                    float chargeMoraleShock = flankOrRearCharge ? 10.0f : 5.5f;
                    ApplyMoraleDelta(defSq, -chargeMoraleShock);
                    if (flankOrRearCharge)
                    {
                        defSq.flankPressureThisStep += 2.2f;
                    }

                    if (atkSq.chargeEventCooldown <= 0f)
                    {
                        atkSq.chargeEventCooldown = CavalryChargeEventCooldownSec;
                        EmitEvent(new BattleEvent
                        {
                            type = BattleEventType.CavalryCharge,
                            position = new Vector3(attacker.x, attacker.y + 1.2f, attacker.z),
                            targetPosition = new Vector3(defender.x, defender.y + 1.0f, defender.z),
                            hasTarget = true,
                            faction = attacker.faction,
                            count = atkSq.aliveCount,
                            squadId = atkSq.id
                        });
                    }
                }

                // 若该骑兵在反骑刺杀中已当场落马阵亡，不再继续结算对长兵的伤害
                if (!attacker.alive) continue;

                // 长兵日常近战对骑兵也具备天然克制（1.45x）
                if (attacker.unitType == UnitType.MingSpearman && defender.isCavalry)
                {
                    dmg *= atkSq.command == SquadCommand.HoldFormation ? 1.55f : 1.35f;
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

                if (!bracedSpearCounter)
                {
                    float meleeMoraleHit = dot > 0.35f ? 0.38f : (dot > -0.35f ? 1.35f : 2.05f);
                    if (defSq.command == SquadCommand.HoldFormation && dot > 0.35f) meleeMoraleHit *= 0.55f;
                    if (defender.unitType == UnitType.MingMatchlock) meleeMoraleHit *= 1.85f;
                    ApplyMoraleDelta(defSq, -meleeMoraleHit);
                }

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
            if (!soldier.alive || float.IsNaN(damage) || damage <= 0f) return;
            soldier.hp -= damage;
            if (soldier.hp <= 0f)
            {
                soldier.hp = 0f;
                soldier.alive = false;
                soldier.inMelee = false;
                soldier.speedRatio = 0f;
                soldier.anim = SoldierAnimState.Dead;
                if (soldier.faction == Faction.LaterJin) jinKills++;

                EmitEvent(new BattleEvent
                {
                    type = BattleEventType.SoldierDown,
                    position = new Vector3(soldier.x, soldier.y, soldier.z),
                    hasTarget = false,
                    faction = soldier.faction,
                    squadId = squad.id
                });

                float sizeScale = SarhuFormations.Clamp(16f / Math.Max(8, squad.initialCount), 0.65f, 1.45f);
                float casualtyShock = 3.2f * sizeScale;
                if (squad.command == SquadCommand.HoldFormation) casualtyShock *= 0.70f;
                ApplyMoraleDelta(squad, -casualtyShock);
            }
        }

        // ==================== 士气与秩序四态状态机 ====================

        private void UpdateMoraleAndOrder(float dt)
        {
            newlyRoutedBuffer.Clear();

            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                if (sq.evacuated || sq.aliveCount <= 0) continue;

                sq.timeSinceDamage += dt;
                OrderState prevOrder = sq.orderState;

                if (sq.flankPressureThisStep > 0f)
                {
                    float flankDrain = Mathf.Min(7.5f, sq.flankPressureThisStep * 2.1f);
                    ApplyMoraleDelta(sq, -flankDrain * dt);
                }

                InternalSquad nearestEnemy = FindNearestEnemySquad(sq, 42f);
                float nearestDist = nearestEnemy != null
                    ? SarhuFormations.Hypot(nearestEnemy.centerX - sq.centerX, nearestEnemy.centerZ - sq.centerZ)
                    : 999f;

                float strengthRatio = (float)sq.aliveCount / Math.Max(1, sq.initialCount);
                float recoveryMul = strengthRatio < 0.35f ? 0.55f : 1.0f;

                if (sq.orderState == OrderState.Routed)
                {
                    if (nearestDist > 18.0f && sq.timeSinceDamage > 2.5f)
                    {
                        ApplyMoraleDelta(sq, 3.6f * recoveryMul * dt);
                    }
                    else if (nearestDist > 11.5f && sq.timeSinceDamage > 3.5f)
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
                    else if (sq.timeSinceDamage > 4.0f && nearestDist > 16.0f)
                    {
                        ApplyMoraleDelta(sq, 1.85f * recoveryMul * dt);
                    }

                    if (sq.faction == Faction.Ming && sq.inCamp && sq.flankPressureThisStep <= 0f)
                    {
                        ApplyMoraleDelta(sq, 0.75f * recoveryMul * dt);
                    }
                }

                OrderState nextOrder = ComputeOrderState(sq.morale, prevOrder);
                if (nextOrder != prevOrder)
                {
                    sq.orderState = nextOrder;

                    if (nextOrder == OrderState.Routed)
                    {
                        newlyRoutedBuffer.Add(sq);
                        sq.command = SquadCommand.Move;
                    }
                    else if (prevOrder == OrderState.Routed && nextOrder == OrderState.Wavering)
                    {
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

            // 友军溃散传染（32m 内同阵营非溃散编队受士气冲击）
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
                    if (d <= 32.0f)
                    {
                        float shock = ally.command == SquadCommand.HoldFormation ? 6.0f : 9.5f;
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
                int fordCnt = 0;
                cohesionSamplesBuffer.Clear();

                for (int j = 0; j < sq.members.Count; j++)
                {
                    InternalSoldier s = sq.members[j];
                    if (!s.alive) continue;
                    alive++;
                    sumX += s.x;
                    sumZ += s.z;
                    if (s.inMelee) meleeCnt++;
                    if (s.inFord) fordCnt++;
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
                    sq.inForest = SarhuFormations.FastIsInForest(sq.centerX, sq.centerZ);
                    sq.inFord = SarhuTerrainMath.IsInRiverFord(sq.centerX, sq.centerZ) || fordCnt * 3 >= alive;
                    sq.onWithdrawalPath = SarhuTerrainMath.IsOnWithdrawalPath(sq.centerX, sq.centerZ);
                    sq.cohesion = SarhuFormations.ComputeSquadCohesion(cohesionSamplesBuffer);
                    sq.meleeRatio = (float)meleeCnt / alive;
                }
                else
                {
                    sq.selected = false;
                    sq.cohesion = 0f;
                    sq.meleeRatio = 0f;
                    sq.inFord = false;
                }
            }
        }

        private void EvaluateOutcome()
        {
            int vanguardAlive = 0;
            int vanguardFighting = 0;
            for (int i = 0; i < squads.Count; i++)
            {
                InternalSquad sq = squads[i];
                if (sq.faction == Faction.Ming && sq.isVanguardPlayer && !sq.evacuated && sq.aliveCount > 0)
                {
                    vanguardAlive += sq.aliveCount;
                    if (sq.orderState != OrderState.Routed) vanguardFighting += sq.aliveCount;
                }
            }

            // 第一关历史悲壮结局：当千人先锋死战至全员殉国，或阶段五合围后残部皆溃堕入春寒浑河时，触发历史悲壮终局结算
            if (vanguardAlive == 0 || (timeSec >= 115f && vanguardFighting == 0 && vanguardAlive < 85))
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
                case UnitType.MingShieldGuard: return MingShieldGuardProfile;
                case UnitType.MingMatchlock: return MingMatchlockProfile;
                case UnitType.MingCavalry: return MingCavalryProfile;
                case UnitType.LaterJinHeavyMelee: return LaterJinHeavyMeleeProfile;
                case UnitType.LaterJinCavalry: return LaterJinCavalryProfile;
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
                    sq.isVanguardPlayer &&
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
            if (!squadMap.TryGetValue(squadId, out InternalSquad sq)) return;
            for (int i = 0; i < sq.members.Count; i++)
            {
                InternalSoldier s = sq.members[i];
                if (s.alive)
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
                if (sq.orderState == OrderState.Routed) score += 20f;
                // 明军鸟铳略微偏好打击后金重甲先锋（发挥穿甲优势）
                if (from.unitType == UnitType.MingMatchlock && sq.unitType == UnitType.LaterJinHeavyMelee)
                {
                    score -= 9f;
                }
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
            // 当空间哈希已构建且与 soldiers 列表同步时，优先走 O(1) 邻格查找（提速 200x+）
            if (separationBodiesBuffer.Count == soldiers.Count && maxRange <= 32.0f)
            {
                int idx = separationGrid.FindNearestEnemyIndex(self.x, self.z, self.faction, maxRange, separationBodiesBuffer, out dist);
                if (idx >= 0 && idx < soldiers.Count)
                {
                    InternalSoldier found = soldiers[idx];
                    if (found.alive && found.faction != self.faction)
                    {
                        return found;
                    }
                }
                dist = float.PositiveInfinity;
                return null;
            }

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
            return (rngState >> 8) * (1f / 16777216f);
        }
    }
}
