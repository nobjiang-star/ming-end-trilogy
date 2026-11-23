// ============================================================================
// 模块：SarhuLaterJinAI（后金非对称分层战术 AI）
// 职责：驱动初始 3 支 + 38s/72s 2 支林缘包抄增援（共 5 支后金弓步编队）：
//       先于林缘中距弓箭齐射消耗秩序，察觉动摇或逼近后拔刀突击，并在玩家撤离时分兵截击。
// ============================================================================
using System;
using System.Collections.Generic;
using SarhuCamp.Core;
using UnityEngine;

namespace SarhuCamp.Sim
{
    /// <summary>后金编队战术角色定位</summary>
    public enum JinTacticalRole
    {
        FrontHarass,
        NorthPressure,
        EastFlank,
        FlankEnvelop,
        PursuitCutoff
    }

    /// <summary>后金单队当前 AI 战术阶段</summary>
    public enum JinAiMode
    {
        HoldInForest,
        AdvanceSkirmish,
        VolleyPressure,
        MeleeCharge,
        PursuitCutoff
    }

    /// <summary>供 AI 读取的编队只读视图（解耦仿真内部状态）</summary>
    public struct AiSquadView
    {
        public string id;
        public Faction faction;
        public UnitType unitType;
        public SquadCommand command;
        public OrderState orderState;
        public float morale;
        public int aliveCount;
        public int initialCount;
        public float centerX;
        public float centerZ;
        public bool evacuated;
        public bool inCamp;
        public bool inForest;
        public bool onWithdrawalPath;
        public float meleeRatio; // 处于近战接敌状态的单兵占比 0..1
    }

    /// <summary>后金编队生成规格（初始部署与定时林缘增援共用）</summary>
    public struct JinSquadSpawnSpec
    {
        public string id;
        public string name;
        public int count;
        public float spawnX;
        public float spawnZ;
        public float facing;
        public JinTacticalRole role;
        public float activationDelaySec;
        public int waveIndex;
    }

    /// <summary>AI 每步输出给模拟器的单队战术指令</summary>
    public struct AiSquadDirective
    {
        public string squadId;
        public JinAiMode mode;
        public SquadCommand command;
        public float targetX;
        public float targetZ;
        public float facing;
        public bool preferMelee;
        public string targetSquadId;
    }

    /// <summary>AI 单帧决策结果（内部可复用容器）</summary>
    public sealed class AiUpdateResult
    {
        public readonly List<JinSquadSpawnSpec> NewSpawns = new List<JinSquadSpawnSpec>(4);
        public int WaveIndex = 1;
        public readonly Dictionary<string, AiSquadDirective> Directives = new Dictionary<string, AiSquadDirective>(8);
    }

    /// <summary>
    /// 后金非对称步战战术 AI 控制器：
    /// - 初始部署 3 支弓箭兼近战编队（42 人），并于 38s / 72s 从东北与北侧林缘增援 2 支侧翼包抄编队（共 5 支）
    /// - 林缘/中距弓箭齐射持续削弱明军秩序
    /// - 察觉明军动摇、近距、火器暴露或数轮齐射后拔刀近战突击
    /// - 侦测明军执行撤离令时分兵追击截断西南撤离通路；遇明军长兵断后则被迫接战
    /// </summary>
    public sealed class SarhuLaterJinAI
    {
        private sealed class JinSquadMemory
        {
            public JinTacticalRole role;
            public JinAiMode mode;
            public float activationTimeSec;
            public int volleysFired;
            public float chargeCommitTimer;
            public string targetSquadId;
            public float rethinkCooldown;
            public float flankSign; // -1 或 +1，侧翼包抄偏向
        }

        private struct ScheduledWave
        {
            public float triggerTimeSec;
            public int waveIndex;
            public JinSquadSpawnSpec spec;
        }

        /// <summary>开局部署的 3 支后金弓箭兼近战编队（共 42 人，分波施压）</summary>
        public static readonly JinSquadSpawnSpec[] InitialJinSquads =
        {
            new JinSquadSpawnSpec
            {
                id = "jin-van-1",
                name = "后金前锋甲队",
                count = 14,
                spawnX = 21f,
                spawnZ = -24f,
                facing = -0.96f,
                role = JinTacticalRole.FrontHarass,
                activationDelaySec = 0f,
                waveIndex = 1
            },
            new JinSquadSpawnSpec
            {
                id = "jin-van-2",
                name = "后金北坡乙队",
                count = 14,
                spawnX = -6f,
                spawnZ = -35f,
                facing = 0.14f,
                role = JinTacticalRole.NorthPressure,
                activationDelaySec = 6.5f,
                waveIndex = 1
            },
            new JinSquadSpawnSpec
            {
                id = "jin-flank-3",
                name = "后金东翼丙队",
                count = 14,
                spawnX = 31f,
                spawnZ = -7f,
                facing = -1.18f,
                role = JinTacticalRole.EastFlank,
                activationDelaySec = 14.0f,
                waveIndex = 1
            }
        };

        /// <summary>38s 与 72s 从东北/北侧林缘增援的 2 支侧翼包抄编队（与初始 3 支合计 5 支）</summary>
        private static readonly ScheduledWave[] ReinforcementWaves =
        {
            new ScheduledWave
            {
                triggerTimeSec = 38f,
                waveIndex = 2,
                spec = new JinSquadSpawnSpec
                {
                    id = "jin-reinf-4",
                    name = "后金林缘援队·丁",
                    count = 12,
                    spawnX = 35f,
                    spawnZ = -35f,
                    facing = -0.88f,
                    role = JinTacticalRole.FlankEnvelop,
                    activationDelaySec = 0f,
                    waveIndex = 2
                }
            },
            new ScheduledWave
            {
                triggerTimeSec = 72f,
                waveIndex = 3,
                spec = new JinSquadSpawnSpec
                {
                    id = "jin-reinf-5",
                    name = "后金北岭援队·戊",
                    count = 12,
                    spawnX = -25f,
                    spawnZ = -39f,
                    facing = 0.25f,
                    role = JinTacticalRole.PursuitCutoff,
                    activationDelaySec = 0f,
                    waveIndex = 3
                }
            }
        };

        private readonly Dictionary<string, JinSquadMemory> memories = new Dictionary<string, JinSquadMemory>(8);
        private readonly HashSet<int> spawnedWaves = new HashSet<int>();
        private readonly AiUpdateResult reusableResult = new AiUpdateResult();

        private readonly List<AiSquadView> mingActiveBuffer = new List<AiSquadView>(8);
        private readonly List<AiSquadView> jinActiveBuffer = new List<AiSquadView>(8);
        private readonly List<AiSquadView> withdrawingMingBuffer = new List<AiSquadView>(8);
        private readonly List<AiSquadView> pursuitCandidatesBuffer = new List<AiSquadView>(8);
        private readonly HashSet<string> pursuerIdsBuffer = new HashSet<string>();

        private int currentWaveIndex = 1;

        public int WaveIndex => currentWaveIndex;

        public void Reset()
        {
            memories.Clear();
            spawnedWaves.Clear();
            currentWaveIndex = 1;
            for (int i = 0; i < InitialJinSquads.Length; i++)
            {
                RegisterSquad(in InitialJinSquads[i], 0f);
            }
        }

        public void RegisterSquad(in JinSquadSpawnSpec spec, float nowSec)
        {
            float flankSign = (spec.role == JinTacticalRole.EastFlank || spec.role == JinTacticalRole.FlankEnvelop)
                ? 1f
                : -1f;
            memories[spec.id] = new JinSquadMemory
            {
                role = spec.role,
                mode = spec.activationDelaySec > 0f ? JinAiMode.HoldInForest : JinAiMode.AdvanceSkirmish,
                activationTimeSec = nowSec + spec.activationDelaySec,
                volleysFired = 0,
                chargeCommitTimer = 0f,
                targetSquadId = null,
                rethinkCooldown = 0f,
                flankSign = flankSign
            };
        }

        /// <summary>由模拟器在后金编队完成一次箭雨齐射时回调，推动「先射后冲」节奏</summary>
        public void NotifyVolleyFired(string squadId)
        {
            if (squadId != null && memories.TryGetValue(squadId, out JinSquadMemory mem))
            {
                mem.volleysFired += 1;
            }
        }

        public AiUpdateResult Update(float dt, float timeSec, IReadOnlyList<AiSquadView> squads)
        {
            reusableResult.NewSpawns.Clear();
            reusableResult.Directives.Clear();

            // 1. 定时检查东北/北侧林缘增援波次（38s、72s）
            for (int i = 0; i < ReinforcementWaves.Length; i++)
            {
                ScheduledWave wave = ReinforcementWaves[i];
                if (timeSec >= wave.triggerTimeSec && !spawnedWaves.Contains(wave.waveIndex))
                {
                    spawnedWaves.Add(wave.waveIndex);
                    if (wave.waveIndex > currentWaveIndex)
                    {
                        currentWaveIndex = wave.waveIndex;
                    }
                    RegisterSquad(in wave.spec, timeSec);
                    reusableResult.NewSpawns.Add(wave.spec);
                }
            }

            reusableResult.WaveIndex = currentWaveIndex;

            mingActiveBuffer.Clear();
            jinActiveBuffer.Clear();
            if (squads != null)
            {
                for (int i = 0; i < squads.Count; i++)
                {
                    AiSquadView sq = squads[i];
                    if (sq.evacuated || sq.aliveCount <= 0) continue;
                    if (sq.faction == Faction.Ming) mingActiveBuffer.Add(sq);
                    else jinActiveBuffer.Add(sq);
                }
            }

            if (mingActiveBuffer.Count == 0 || jinActiveBuffer.Count == 0)
            {
                return reusableResult;
            }

            // 2. 侦测明军是否下达撤离令或正沿西南撤离通路转移
            withdrawingMingBuffer.Clear();
            for (int i = 0; i < mingActiveBuffer.Count; i++)
            {
                AiSquadView m = mingActiveBuffer[i];
                if (m.command == SquadCommand.Withdraw ||
                    (m.onWithdrawalPath && m.centerX < -24f && m.centerZ > 22f))
                {
                    withdrawingMingBuffer.Add(m);
                }
            }

            // 挑选 1~2 支未陷入肉搏的机动后金编队分兵追击截断西南通路
            pursuerIdsBuffer.Clear();
            if (withdrawingMingBuffer.Count > 0)
            {
                pursuitCandidatesBuffer.Clear();
                for (int i = 0; i < jinActiveBuffer.Count; i++)
                {
                    AiSquadView j = jinActiveBuffer[i];
                    if (j.orderState == OrderState.Routed || j.meleeRatio >= 0.45f) continue;
                    if (!memories.TryGetValue(j.id, out JinSquadMemory mem)) continue;
                    if (timeSec < mem.activationTimeSec) continue;
                    pursuitCandidatesBuffer.Add(j);
                }

                AiSquadView primaryWithdrawer = withdrawingMingBuffer[0];
                // 按追击适配度升序排序（小规模插入排序，零 GC）
                for (int i = 1; i < pursuitCandidatesBuffer.Count; i++)
                {
                    AiSquadView key = pursuitCandidatesBuffer[i];
                    float keyScore = ComputePursuitFitness(in key, in primaryWithdrawer);
                    int idx = i - 1;
                    while (idx >= 0)
                    {
                        AiSquadView prev = pursuitCandidatesBuffer[idx];
                        if (ComputePursuitFitness(in prev, in primaryWithdrawer) <= keyScore) break;
                        pursuitCandidatesBuffer[idx + 1] = prev;
                        idx--;
                    }
                    pursuitCandidatesBuffer[idx + 1] = key;
                }

                int maxPursuers = (withdrawingMingBuffer.Count >= 2 || jinActiveBuffer.Count >= 4) ? 2 : 1;
                int limit = Math.Min(maxPursuers, pursuitCandidatesBuffer.Count);
                for (int i = 0; i < limit; i++)
                {
                    pursuerIdsBuffer.Add(pursuitCandidatesBuffer[i].id);
                }
            }

            // 3. 逐队生成战术指令
            for (int i = 0; i < jinActiveBuffer.Count; i++)
            {
                AiSquadView jin = jinActiveBuffer[i];
                if (!memories.TryGetValue(jin.id, out JinSquadMemory mem))
                {
                    mem = new JinSquadMemory
                    {
                        role = JinTacticalRole.FrontHarass,
                        mode = JinAiMode.AdvanceSkirmish,
                        activationTimeSec = 0f,
                        volleysFired = 0,
                        chargeCommitTimer = 0f,
                        targetSquadId = null,
                        rethinkCooldown = 0f,
                        flankSign = 1f
                    };
                    memories[jin.id] = mem;
                }

                if (mem.chargeCommitTimer > 0f)
                {
                    mem.chargeCommitTimer = Mathf.Max(0f, mem.chargeCommitTimer - dt);
                }
                if (mem.rethinkCooldown > 0f)
                {
                    mem.rethinkCooldown = Mathf.Max(0f, mem.rethinkCooldown - dt);
                }

                // 溃散态交给模拟器脱战逃逸逻辑
                if (jin.orderState == OrderState.Routed)
                {
                    mem.chargeCommitTimer = 0f;
                    continue;
                }

                // 初始分波林缘潜伏待机
                if (timeSec < mem.activationTimeSec)
                {
                    mem.mode = JinAiMode.HoldInForest;
                    AiSquadView nearestMing = PickNearest(in jin, mingActiveBuffer);
                    float holdFacing = SarhuFormations.SafeAtan2(
                        nearestMing.centerX - jin.centerX,
                        nearestMing.centerZ - jin.centerZ,
                        0f);
                    reusableResult.Directives[jin.id] = new AiSquadDirective
                    {
                        squadId = jin.id,
                        mode = JinAiMode.HoldInForest,
                        command = SquadCommand.HoldFormation,
                        targetX = jin.centerX,
                        targetZ = jin.centerZ,
                        facing = holdFacing,
                        preferMelee = false,
                        targetSquadId = nearestMing.id
                    };
                    continue;
                }

                // 3a. 分兵追击截断西南撤离通路
                if (pursuerIdsBuffer.Contains(jin.id) && withdrawingMingBuffer.Count > 0)
                {
                    AiSquadDirective pursuitDir = PlanPursuit(in jin, mem, withdrawingMingBuffer, mingActiveBuffer);
                    reusableResult.Directives[jin.id] = pursuitDir;
                    continue;
                }

                // 3b. 选取目标明军编队（带轻微粘性防止目标频繁抖动）
                AiSquadView target = SelectTarget(in jin, mem, mingActiveBuffer);
                mem.targetSquadId = target.id;

                float dx = target.centerX - jin.centerX;
                float dz = target.centerZ - jin.centerZ;
                float dist = SarhuFormations.Hypot(dx, dz);
                float facing = SarhuFormations.SafeAtan2(dx, dz, 0f);

                // 3c. 判定是否由弓箭消耗转为「拔刀近战突击」
                if (ShouldCommitMeleeCharge(in jin, mem, in target, dist))
                {
                    mem.mode = JinAiMode.MeleeCharge;
                    if (mem.chargeCommitTimer <= 0f)
                    {
                        mem.chargeCommitTimer = 7.5f;
                    }

                    // 冲锋时略向明军长兵侧翼切入，强化侧背压力
                    float sideOffset = (dist > 7.5f &&
                                        target.unitType == UnitType.MingSpearman &&
                                        target.command == SquadCommand.HoldFormation)
                        ? 3.8f * mem.flankSign
                        : 0f;

                    float perpX = dist > 0.1f ? -dz / dist : 0f;
                    float perpZ = dist > 0.1f ? dx / dist : 0f;
                    Vector2 safe = SarhuFormations.NudgeOutOfPalisade(
                        target.centerX + perpX * sideOffset,
                        target.centerZ + perpZ * sideOffset,
                        0.9f);

                    reusableResult.Directives[jin.id] = new AiSquadDirective
                    {
                        squadId = jin.id,
                        mode = JinAiMode.MeleeCharge,
                        command = SquadCommand.Move,
                        targetX = safe.x,
                        targetZ = safe.y,
                        facing = facing,
                        preferMelee = true,
                        targetSquadId = target.id
                    };
                    continue;
                }

                // 3d. 林缘/中距弓箭齐射压制阶段
                float preferredDist = GetPreferredSkirmishDistance(mem.role, in target);
                if (dist <= preferredDist + 4.0f && dist >= 11.5f)
                {
                    mem.mode = JinAiMode.VolleyPressure;
                    float holdX = jin.centerX;
                    float holdZ = jin.centerZ;
                    bool shouldStepBack = false;

                    if (dist < 14.5f &&
                        target.unitType == UnitType.MingSpearman &&
                        !SarhuTerrainMath.IsInForestZone(jin.centerX, jin.centerZ))
                    {
                        float invDist = dist > 0.01f ? 1f / dist : 1f;
                        Vector2 safeBack = SarhuFormations.ClampToWorld(
                            jin.centerX - dx * invDist * 4.5f,
                            jin.centerZ - dz * invDist * 4.5f);
                        holdX = safeBack.x;
                        holdZ = safeBack.y;
                        shouldStepBack = true;
                    }

                    reusableResult.Directives[jin.id] = new AiSquadDirective
                    {
                        squadId = jin.id,
                        mode = JinAiMode.VolleyPressure,
                        command = shouldStepBack ? SquadCommand.Move : SquadCommand.Stop,
                        targetX = holdX,
                        targetZ = holdZ,
                        facing = facing,
                        preferMelee = false,
                        targetSquadId = target.id
                    };
                }
                else
                {
                    // 机动逼近至理想弓箭齐射位置（东翼与包抄队带侧翼弧度）
                    mem.mode = JinAiMode.AdvanceSkirmish;
                    float nx = dist > 0.1f ? dx / dist : 0f;
                    float nz = dist > 0.1f ? dz / dist : 1f;
                    float flankArc = 0f;
                    if (mem.role == JinTacticalRole.EastFlank || mem.role == JinTacticalRole.FlankEnvelop)
                    {
                        flankArc = 8.5f * mem.flankSign;
                    }
                    else if (mem.role == JinTacticalRole.NorthPressure)
                    {
                        flankArc = -5.0f;
                    }

                    float perpX = -nz;
                    float perpZ = nx;
                    Vector2 safe = SarhuFormations.NudgeOutOfPalisade(
                        target.centerX - nx * preferredDist + perpX * flankArc,
                        target.centerZ - nz * preferredDist + perpZ * flankArc,
                        1.2f);

                    reusableResult.Directives[jin.id] = new AiSquadDirective
                    {
                        squadId = jin.id,
                        mode = JinAiMode.AdvanceSkirmish,
                        command = SquadCommand.Move,
                        targetX = safe.x,
                        targetZ = safe.y,
                        facing = facing,
                        preferMelee = false,
                        targetSquadId = target.id
                    };
                }
            }

            return reusableResult;
        }

        private float ComputePursuitFitness(in AiSquadView jin, in AiSquadView withdrawing)
        {
            float dist = SarhuFormations.Hypot(jin.centerX - withdrawing.centerX, jin.centerZ - withdrawing.centerZ);
            float roleBonus = 0f;
            if (memories.TryGetValue(jin.id, out JinSquadMemory mem))
            {
                if (mem.role == JinTacticalRole.PursuitCutoff) roleBonus = -24f;
                else if (mem.role == JinTacticalRole.FlankEnvelop) roleBonus = -15f;
                else if (mem.role == JinTacticalRole.EastFlank) roleBonus = -8f;
            }
            return dist + roleBonus + jin.meleeRatio * 28f;
        }

        /// <summary>
        /// 追击撤离通路逻辑：
        /// 若明军留有断后长兵在 11.5m 内拦阻，后金追兵将被迫与其近战接战，
        /// 使玩家「长兵断后掩护主力撤离」的战术取舍真实生效。
        /// </summary>
        private AiSquadDirective PlanPursuit(
            in AiSquadView jin,
            JinSquadMemory mem,
            IReadOnlyList<AiSquadView> withdrawingMing,
            IReadOnlyList<AiSquadView> allMing)
        {
            mem.mode = JinAiMode.PursuitCutoff;

            bool hasBlocker = false;
            AiSquadView blocker = default;
            float blockerDist = float.PositiveInfinity;

            for (int i = 0; i < allMing.Count; i++)
            {
                AiSquadView m = allMing[i];
                if (m.command == SquadCommand.Withdraw) continue;
                float d = SarhuFormations.Hypot(m.centerX - jin.centerX, m.centerZ - jin.centerZ);
                if (d < 11.5f && d < blockerDist)
                {
                    blockerDist = d;
                    blocker = m;
                    hasBlocker = true;
                }
            }

            if (hasBlocker)
            {
                float dx = blocker.centerX - jin.centerX;
                float dz = blocker.centerZ - jin.centerZ;
                return new AiSquadDirective
                {
                    squadId = jin.id,
                    mode = JinAiMode.MeleeCharge,
                    command = SquadCommand.Move,
                    targetX = blocker.centerX,
                    targetZ = blocker.centerZ,
                    facing = SarhuFormations.SafeAtan2(dx, dz, 0f),
                    preferMelee = true,
                    targetSquadId = blocker.id
                };
            }

            AiSquadView target = PickNearest(in jin, withdrawingMing);
            float dist = SarhuFormations.Hypot(target.centerX - jin.centerX, target.centerZ - jin.centerZ);
            Vector2 evac = SarhuWorld.EvacCenter;
            float toEvacX = evac.x - target.centerX;
            float toEvacZ = evac.y - target.centerZ;
            float toEvacLen = SarhuFormations.Hypot(toEvacX, toEvacZ);
            float invEvacLen = toEvacLen > 0.01f ? 1f / toEvacLen : 0f;

            // 沿撤离通路提前拦截
            float lead = dist > 10f ? Mathf.Min(8.5f, dist * 0.35f) : 0f;
            Vector2 intercept = SarhuFormations.NudgeOutOfPalisade(
                target.centerX + toEvacX * invEvacLen * lead,
                target.centerZ + toEvacZ * invEvacLen * lead,
                1.0f);

            bool preferMelee = dist < 15.5f ||
                               target.orderState == OrderState.Wavering ||
                               target.orderState == OrderState.Routed ||
                               target.unitType == UnitType.MingMatchlock;

            return new AiSquadDirective
            {
                squadId = jin.id,
                mode = JinAiMode.PursuitCutoff,
                command = SquadCommand.Move,
                targetX = intercept.x,
                targetZ = intercept.y,
                facing = SarhuFormations.SafeAtan2(target.centerX - jin.centerX, target.centerZ - jin.centerZ, 0f),
                preferMelee = preferMelee,
                targetSquadId = target.id
            };
        }

        private AiSquadView SelectTarget(
            in AiSquadView jin,
            JinSquadMemory mem,
            IReadOnlyList<AiSquadView> mingActive)
        {
            AiSquadView best = mingActive[0];
            float bestScore = float.PositiveInfinity;

            for (int i = 0; i < mingActive.Count; i++)
            {
                AiSquadView m = mingActive[i];
                float score = SarhuFormations.Hypot(m.centerX - jin.centerX, m.centerZ - jin.centerZ);

                if (m.orderState == OrderState.Wavering) score -= 9f;
                else if (m.orderState == OrderState.Shaken) score -= 4f;
                if (m.unitType == UnitType.MingMatchlock) score -= 6f;

                if (mem.role == JinTacticalRole.EastFlank && m.centerZ > 5f) score -= 7f;
                if (mem.role == JinTacticalRole.PursuitCutoff && m.onWithdrawalPath) score -= 14f;
                if (mem.role == JinTacticalRole.FrontHarass && m.centerZ < 4f) score -= 6f;

                if (!string.IsNullOrEmpty(mem.targetSquadId) &&
                    string.Equals(m.id, mem.targetSquadId, StringComparison.Ordinal))
                {
                    score -= 5.5f;
                }

                if (score < bestScore)
                {
                    bestScore = score;
                    best = m;
                }
            }

            return best;
        }

        private bool ShouldCommitMeleeCharge(
            in AiSquadView jin,
            JinSquadMemory mem,
            in AiSquadView target,
            float dist)
        {
            if (jin.meleeRatio >= 0.25f) return true;
            if (mem.chargeCommitTimer > 0f && dist < 24f) return true;

            // 己方摇摆且未近身时优先保持距离放箭，避免盲目硬撞长兵阵
            if (jin.orderState == OrderState.Wavering && dist > 10.5f) return false;

            // 明军摇摆或溃散：拔刀突击扩大战果
            if ((target.orderState == OrderState.Wavering || target.orderState == OrderState.Routed) && dist < 28f)
            {
                return true;
            }

            // 明军火器暴露于中近距：快速冲入打断装填
            if (target.unitType == UnitType.MingMatchlock && dist < 24f && mem.volleysFired >= 1)
            {
                return true;
            }

            // 箭雨齐射削弱至动摇后转入肉搏
            if (target.orderState == OrderState.Shaken && mem.volleysFired >= 2 && dist < 27f)
            {
                return true;
            }

            // 3 轮齐射后主动发起突击推进战线
            if (mem.volleysFired >= 3 && dist < 26f)
            {
                return true;
            }

            // 被拉近至 10.5m 内自然拔刀迎战
            return dist < 10.5f;
        }

        private static float GetPreferredSkirmishDistance(JinTacticalRole role, in AiSquadView target)
        {
            if (target.unitType == UnitType.MingMatchlock) return 22.0f;
            if (role == JinTacticalRole.FrontHarass) return 20.5f;
            if (role == JinTacticalRole.NorthPressure) return 22.0f;
            return 19.5f;
        }

        private static AiSquadView PickNearest(in AiSquadView from, IReadOnlyList<AiSquadView> list)
        {
            AiSquadView best = list[0];
            float bestD = float.PositiveInfinity;
            for (int i = 0; i < list.Count; i++)
            {
                AiSquadView item = list[i];
                float d = SarhuFormations.Hypot(item.centerX - from.centerX, item.centerZ - from.centerZ);
                if (d < bestD)
                {
                    bestD = d;
                    best = item;
                }
            }
            return best;
        }
    }
}
