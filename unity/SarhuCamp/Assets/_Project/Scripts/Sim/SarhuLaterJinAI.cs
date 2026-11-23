// ============================================================================
// 模块：SarhuLaterJinAI（ADR-020 10 支后金多兵种波次与步骑协同非对称战术 AI）
// 职责：
//   1. 管理 6 支初始河东编队（96 人/骑）与 45s / 85s 两波增援（共 10 支 = 164 人/骑）；
//   2. 重步先锋（LaterJinHeavyMelee）：扛矢跨渡口强攻营口与前哨；
//   3. 游骑甲兵（LaterJinCavalry）：绕翼猎杀火器、动摇侧背与撤离纵队，遇坚守长枪主动侧切绕后；
//   4. 弓步甲兵（LaterJinArcher）：林缘/河岸齐射消耗秩序，趁动摇/近距拔刀突击；
//   5. 撤离追击截断与断后接战响应；所有输出点经地形安全校验远离深水主航道。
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
        FlankManeuver,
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
        public float facing;
        public bool evacuated;
        public bool inCamp;
        public bool inForest;
        public bool inFord;
        public bool onWithdrawalPath;
        public float meleeRatio;
    }

    /// <summary>后金编队生成规格（初始部署与定时增援共用，支持多兵种）</summary>
    public struct JinSquadSpawnSpec
    {
        public string id;
        public string name;
        public UnitType unitType;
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
        public readonly Dictionary<string, AiSquadDirective> Directives = new Dictionary<string, AiSquadDirective>(16);
    }

    /// <summary>
    /// 后金多兵种协同战术 AI 控制器（ADR-020 / M2-Grand，10 支编队合计 164 人/骑）。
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
            public float flankSign; // -1 或 +1，侧翼包抄偏向
        }

        private struct ScheduledReinforcement
        {
            public float triggerTimeSec;
            public int waveIndex;
            public JinSquadSpawnSpec spec;
        }

        /// <summary>
        /// 开局部署的后金八旗初始 6 支大军（90+85+80+85+80+100 = 520 人/骑）：
        /// - 两旗精锐（正白旗、镶白旗）据守界藩山吉林崖高坡正面压制杜松过河千人先锋；
        /// - 六旗前锋（镶黄旗铁骑、正黄旗巴牙喇、正红旗铁骑、镶红旗弓兵）直扑浑河/苏子河渡口半渡明军与南岸萨尔浒山大营！
        /// </summary>
        public static readonly JinSquadSpawnSpec[] InitialJinSquads =
        {
            new JinSquadSpawnSpec
            {
                id = "jin-arch-1",
                name = "正白旗 · 吉林崖守军弓营",
                unitType = UnitType.LaterJinArcher,
                count = 90,
                spawnX = 104f,
                spawnZ = -48f,
                facing = -1.57f,
                role = JinTacticalRole.FrontHarass,
                activationDelaySec = 0f,
                waveIndex = 1
            },
            new JinSquadSpawnSpec
            {
                id = "jin-heavy-1",
                name = "镶白旗 · 界藩城巴牙喇",
                unitType = UnitType.LaterJinHeavyMelee,
                count = 85,
                spawnX = 96f,
                spawnZ = -12f,
                facing = -1.57f,
                role = JinTacticalRole.NorthPressure,
                activationDelaySec = 1f,
                waveIndex = 1
            },
            new JinSquadSpawnSpec
            {
                id = "jin-cav-1",
                name = "镶黄旗 · 浑河截渡铁骑",
                unitType = UnitType.LaterJinCavalry,
                count = 80,
                spawnX = -16f,
                spawnZ = -84f,
                facing = 0.25f,
                role = JinTacticalRole.FlankEnvelop,
                activationDelaySec = 2f,
                waveIndex = 1
            },
            new JinSquadSpawnSpec
            {
                id = "jin-heavy-2",
                name = "正黄旗 · 巴牙喇破阵重步",
                unitType = UnitType.LaterJinHeavyMelee,
                count = 85,
                spawnX = 98f,
                spawnZ = 22f,
                facing = -1.62f,
                role = JinTacticalRole.EastFlank,
                activationDelaySec = 3f,
                waveIndex = 1
            },
            new JinSquadSpawnSpec
            {
                id = "jin-cav-2",
                name = "正红旗 · 苏子河截渡铁骑",
                unitType = UnitType.LaterJinCavalry,
                count = 80,
                spawnX = -4f,
                spawnZ = 86f,
                facing = -0.15f,
                role = JinTacticalRole.FlankEnvelop,
                activationDelaySec = 4f,
                waveIndex = 1
            },
            new JinSquadSpawnSpec
            {
                id = "jin-arch-2",
                name = "镶红旗 · 萨尔浒攻坚弓营",
                unitType = UnitType.LaterJinArcher,
                count = 100,
                spawnX = -42f,
                spawnZ = 108f,
                facing = -1.10f,
                role = JinTacticalRole.FrontHarass,
                activationDelaySec = 2f,
                waveIndex = 1
            }
        };

        /// <summary>
        /// 第 2 波（42s 午后狂风起沙，+320 人）与第 3 波（75s 入夜明兵举火、六旗北渡苏子河四面合围，+320 人/骑），后金总计 1,160 人/骑。
        /// </summary>
        private static readonly ScheduledReinforcement[] ReinforcementWaves =
        {
            new ScheduledReinforcement
            {
                triggerTimeSec = 42f,
                waveIndex = 2,
                spec = new JinSquadSpawnSpec
                {
                    id = "jin-arch-3",
                    name = "镶蓝旗 · 狂风压阵弓营",
                    unitType = UnitType.LaterJinArcher,
                    count = 160,
                    spawnX = 114f,
                    spawnZ = -68f,
                    facing = -1.52f,
                    role = JinTacticalRole.NorthPressure,
                    activationDelaySec = 0f,
                    waveIndex = 2
                }
            },
            new ScheduledReinforcement
            {
                triggerTimeSec = 42f,
                waveIndex = 2,
                spec = new JinSquadSpawnSpec
                {
                    id = "jin-heavy-3",
                    name = "正蓝旗 · 巴牙喇重甲先锋",
                    unitType = UnitType.LaterJinHeavyMelee,
                    count = 160,
                    spawnX = 112f,
                    spawnZ = 34f,
                    facing = -1.65f,
                    role = JinTacticalRole.EastFlank,
                    activationDelaySec = 0f,
                    waveIndex = 2
                }
            },
            new ScheduledReinforcement
            {
                triggerTimeSec = 75f,
                waveIndex = 3,
                spec = new JinSquadSpawnSpec
                {
                    id = "jin-cav-3",
                    name = "正黄旗 · 汗王北渡合围铁骑",
                    unitType = UnitType.LaterJinCavalry,
                    count = 160,
                    spawnX = -12f,
                    spawnZ = -48f,
                    facing = 1.45f,
                    role = JinTacticalRole.PursuitCutoff,
                    activationDelaySec = 0f,
                    waveIndex = 3
                }
            },
            new ScheduledReinforcement
            {
                triggerTimeSec = 75f,
                waveIndex = 3,
                spec = new JinSquadSpawnSpec
                {
                    id = "jin-arch-4",
                    name = "正红旗 · 夜战暗射合围营",
                    unitType = UnitType.LaterJinArcher,
                    count = 160,
                    spawnX = -6f,
                    spawnZ = 52f,
                    facing = 1.25f,
                    role = JinTacticalRole.FlankEnvelop,
                    activationDelaySec = 0f,
                    waveIndex = 3
                }
            }
        };

        private readonly Dictionary<string, JinSquadMemory> memories = new Dictionary<string, JinSquadMemory>(16);
        private readonly HashSet<string> spawnedReinforcementIds = new HashSet<string>();
        private readonly AiUpdateResult reusableResult = new AiUpdateResult();

        private readonly List<AiSquadView> mingActiveBuffer = new List<AiSquadView>(12);
        private readonly List<AiSquadView> jinActiveBuffer = new List<AiSquadView>(12);
        private readonly List<AiSquadView> withdrawingMingBuffer = new List<AiSquadView>(12);
        private readonly List<AiSquadView> pursuitCandidatesBuffer = new List<AiSquadView>(12);
        private readonly HashSet<string> pursuerIdsBuffer = new HashSet<string>();

        private int currentWaveIndex = 1;

        public int WaveIndex => currentWaveIndex;

        public void Reset()
        {
            memories.Clear();
            spawnedReinforcementIds.Clear();
            currentWaveIndex = 1;
            for (int i = 0; i < InitialJinSquads.Length; i++)
            {
                RegisterSquad(in InitialJinSquads[i], 0f);
            }
        }

        public void RegisterSquad(in JinSquadSpawnSpec spec, float nowSec)
        {
            float flankSign = (spec.spawnZ >= 0f || spec.role == JinTacticalRole.EastFlank) ? 1f : -1f;
            memories[spec.id] = new JinSquadMemory
            {
                role = spec.role,
                mode = spec.activationDelaySec > 0f ? JinAiMode.HoldInForest : JinAiMode.AdvanceSkirmish,
                activationTimeSec = nowSec + spec.activationDelaySec,
                volleysFired = 0,
                chargeCommitTimer = 0f,
                targetSquadId = null,
                flankSign = flankSign
            };
        }

        /// <summary>由模拟器在后金弓步/游骑完成齐射时回调，推动「先射后冲」节奏</summary>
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

            // 1. 定时触发第 2 波（45s）与第 3 波（85s）共 4 支增援编队
            for (int i = 0; i < ReinforcementWaves.Length; i++)
            {
                ScheduledReinforcement wave = ReinforcementWaves[i];
                if (timeSec >= wave.triggerTimeSec && !spawnedReinforcementIds.Contains(wave.spec.id))
                {
                    spawnedReinforcementIds.Add(wave.spec.id);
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

            // 2. 侦测明军是否沿西南雪谷撤离通路脱离
            withdrawingMingBuffer.Clear();
            for (int i = 0; i < mingActiveBuffer.Count; i++)
            {
                AiSquadView m = mingActiveBuffer[i];
                if (m.command == SquadCommand.Withdraw ||
                    (m.onWithdrawalPath && m.centerX < -78f && m.centerZ > 30f))
                {
                    withdrawingMingBuffer.Add(m);
                }
            }

            // 选派 1~3 支机动编队（优先游骑与截击角色）奔赴西南峡谷截断撤离纵队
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

                int maxPursuers = withdrawingMingBuffer.Count >= 3 ? 3 : (withdrawingMingBuffer.Count >= 2 ? 2 : 1);
                int limit = Math.Min(maxPursuers, pursuitCandidatesBuffer.Count);
                for (int i = 0; i < limit; i++)
                {
                    pursuerIdsBuffer.Add(pursuitCandidatesBuffer[i].id);
                }
            }

            // 3. 分兵种逐队生成协同指令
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
                        flankSign = 1f
                    };
                    memories[jin.id] = mem;
                }

                if (mem.chargeCommitTimer > 0f)
                {
                    mem.chargeCommitTimer = Mathf.Max(0f, mem.chargeCommitTimer - dt);
                }

                // 溃散编队由仿真器负责脱战逃逸与重整
                if (jin.orderState == OrderState.Routed)
                {
                    mem.chargeCommitTimer = 0f;
                    continue;
                }

                // 初始分波待机
                if (timeSec < mem.activationTimeSec)
                {
                    mem.mode = JinAiMode.HoldInForest;
                    AiSquadView nearestMing = PickNearest(in jin, mingActiveBuffer);
                    float holdFacing = SarhuFormations.SafeAtan2(
                        nearestMing.centerX - jin.centerX,
                        nearestMing.centerZ - jin.centerZ,
                        jin.facing);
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

                // 3a. 追击撤离通路
                if (pursuerIdsBuffer.Contains(jin.id) && withdrawingMingBuffer.Count > 0)
                {
                    reusableResult.Directives[jin.id] = PlanPursuit(in jin, mem, withdrawingMingBuffer, mingActiveBuffer);
                    continue;
                }

                // 3b. 按兵种分工执行差异化战术树
                if (jin.unitType == UnitType.LaterJinHeavyMelee)
                {
                    reusableResult.Directives[jin.id] = PlanHeavyMeleeAssault(in jin, mem, mingActiveBuffer);
                }
                else if (jin.unitType == UnitType.LaterJinCavalry)
                {
                    reusableResult.Directives[jin.id] = PlanCavalryManeuver(in jin, mem, mingActiveBuffer);
                }
                else
                {
                    reusableResult.Directives[jin.id] = PlanArcherSkirmish(in jin, mem, mingActiveBuffer);
                }
            }

            return reusableResult;
        }

        // ==================== 重甲步战先锋 AI ====================

        /// <summary>
        /// 后金重甲先锋：少畏箭矢，主动跨越北/南浅滩强攻木栅营口与明军前哨阵线。
        /// </summary>
        private AiSquadDirective PlanHeavyMeleeAssault(
            in AiSquadView jin,
            JinSquadMemory mem,
            IReadOnlyList<AiSquadView> mingActive)
        {
            AiSquadView target = SelectTargetForHeavy(in jin, mem, mingActive);
            mem.targetSquadId = target.id;
            mem.mode = JinAiMode.MeleeCharge;

            float dx = target.centerX - jin.centerX;
            float dz = target.centerZ - jin.centerZ;
            float facing = SarhuFormations.SafeAtan2(dx, dz, jin.facing);
            Vector2 safe = SarhuFormations.NudgeToSafeTerrain(target.centerX, target.centerZ, 0.9f);

            return new AiSquadDirective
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
        }

        // ==================== 游骑甲兵 AI（高速绕翼 + 规避正面长枪） ====================

        /// <summary>
        /// 后金游骑：优先绕翼突击暴露火器、动摇侧背或撤离纵队；
        /// 若眼前目标为正面坚守的明军长枪阵，自动切向绕至侧后方再发起冲锋，不盲目正撞枪尖！
        /// </summary>
        private AiSquadDirective PlanCavalryManeuver(
            in AiSquadView jin,
            JinSquadMemory mem,
            IReadOnlyList<AiSquadView> mingActive)
        {
            AiSquadView target = SelectTargetForCavalry(in jin, mem, mingActive);
            mem.targetSquadId = target.id;

            float dx = target.centerX - jin.centerX;
            float dz = target.centerZ - jin.centerZ;
            float dist = SarhuFormations.Hypot(dx, dz);
            float facing = SarhuFormations.SafeAtan2(dx, dz, jin.facing);

            // 检查目标是否为正面严阵以待的明军长枪阵
            bool targetBracedSpear = target.unitType == UnitType.MingSpearman &&
                                     target.orderState != OrderState.Routed &&
                                     (target.command == SquadCommand.HoldFormation || target.command == SquadCommand.Stop);

            if (targetBracedSpear && jin.meleeRatio < 0.25f)
            {
                float toJinX = jin.centerX - target.centerX;
                float toJinZ = jin.centerZ - target.centerZ;
                float toJinLen = SarhuFormations.Hypot(toJinX, toJinZ);
                float invLen = toJinLen > 0.01f ? 1f / toJinLen : 0f;
                float tFwdX = Mathf.Sin(target.facing);
                float tFwdZ = Mathf.Cos(target.facing);
                float inFrontDot = tFwdX * (toJinX * invLen) + tFwdZ * (toJinZ * invLen);

                // 位于长枪正面威胁扇区（dot > 0.22）时：向外侧翼与后背绕切，规避正面反骑重创！
                if (inFrontDot > 0.22f && dist > 6.5f)
                {
                    mem.mode = JinAiMode.FlankManeuver;
                    float tRightX = Mathf.Cos(target.facing);
                    float tRightZ = -Mathf.Sin(target.facing);
                    // 计算向侧后方大弧度绕切的目标点（侧偏 20m、退后 12m）
                    float rawX = target.centerX + tRightX * (20f * mem.flankSign) - tFwdX * 12f;
                    float rawZ = target.centerZ + tRightZ * (20f * mem.flankSign) - tFwdZ * 12f;
                    Vector2 safeFlank = SarhuFormations.NudgeToSafeTerrain(rawX, rawZ, 1.2f);

                    return new AiSquadDirective
                    {
                        squadId = jin.id,
                        mode = JinAiMode.FlankManeuver,
                        command = SquadCommand.Move,
                        targetX = safeFlank.x,
                        targetZ = safeFlank.y,
                        facing = SarhuFormations.SafeAtan2(safeFlank.x - jin.centerX, safeFlank.y - jin.centerZ, facing),
                        preferMelee = false,
                        targetSquadId = target.id
                    };
                }
            }

            // 猎物是火器、动摇/溃散、弓手/刀牌、撤离队，或已绕到长枪侧背 -> 发起高速冲锋！
            bool juicyTarget = target.unitType == UnitType.MingMatchlock ||
                               target.orderState == OrderState.Wavering ||
                               target.orderState == OrderState.Routed ||
                               target.command == SquadCommand.Withdraw ||
                               !targetBracedSpear;

            if (juicyTarget || jin.meleeRatio >= 0.2f || mem.chargeCommitTimer > 0f || dist < 14f)
            {
                mem.mode = JinAiMode.MeleeCharge;
                if (mem.chargeCommitTimer <= 0f) mem.chargeCommitTimer = 8.5f;

                // 远距接近时略微拉出侧翼弧线，冲入侧背提升士气震慑
                float sideLead = (dist > 14f && dist < 55f) ? 8.0f * mem.flankSign : 0f;
                float perpX = dist > 0.1f ? -dz / dist : 0f;
                float perpZ = dist > 0.1f ? dx / dist : 0f;
                Vector2 safeCharge = SarhuFormations.NudgeToSafeTerrain(
                    target.centerX + perpX * sideLead,
                    target.centerZ + perpZ * sideLead,
                    1.0f);

                return new AiSquadDirective
                {
                    squadId = jin.id,
                    mode = JinAiMode.MeleeCharge,
                    command = SquadCommand.Move,
                    targetX = safeCharge.x,
                    targetZ = safeCharge.y,
                    facing = facing,
                    preferMelee = true,
                    targetSquadId = target.id
                };
            }

            // 兜底：中距游射骚扰牵制
            mem.mode = JinAiMode.AdvanceSkirmish;
            float nx = dist > 0.1f ? dx / dist : 0f;
            float nz = dist > 0.1f ? dz / dist : 1f;
            Vector2 safeSkirm = SarhuFormations.NudgeToSafeTerrain(
                target.centerX - nx * 21f - nz * (12f * mem.flankSign),
                target.centerZ - nz * 21f + nx * (12f * mem.flankSign),
                1.2f);

            return new AiSquadDirective
            {
                squadId = jin.id,
                mode = JinAiMode.AdvanceSkirmish,
                command = SquadCommand.Move,
                targetX = safeSkirm.x,
                targetZ = safeSkirm.y,
                facing = facing,
                preferMelee = false,
                targetSquadId = target.id
            };
        }

        // ==================== 弓步甲兵 AI（林缘齐射 + 趁乱拔刀） ====================

        private AiSquadDirective PlanArcherSkirmish(
            in AiSquadView jin,
            JinSquadMemory mem,
            IReadOnlyList<AiSquadView> mingActive)
        {
            AiSquadView target = SelectTargetForArcher(in jin, mem, mingActive);
            mem.targetSquadId = target.id;

            float dx = target.centerX - jin.centerX;
            float dz = target.centerZ - jin.centerZ;
            float dist = SarhuFormations.Hypot(dx, dz);
            float facing = SarhuFormations.SafeAtan2(dx, dz, jin.facing);

            if (ShouldArcherCommitMelee(in jin, mem, in target, dist))
            {
                mem.mode = JinAiMode.MeleeCharge;
                if (mem.chargeCommitTimer <= 0f) mem.chargeCommitTimer = 7.5f;

                float sideOffset = (dist > 8.5f &&
                                    target.unitType == UnitType.MingSpearman &&
                                    target.command == SquadCommand.HoldFormation)
                    ? 4.5f * mem.flankSign
                    : 0f;
                float perpX = dist > 0.1f ? -dz / dist : 0f;
                float perpZ = dist > 0.1f ? dx / dist : 0f;
                Vector2 safe = SarhuFormations.NudgeToSafeTerrain(
                    target.centerX + perpX * sideOffset,
                    target.centerZ + perpZ * sideOffset,
                    0.9f);

                return new AiSquadDirective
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
            }

            float preferredDist = GetPreferredSkirmishDistance(mem.role, in target);
            if (dist <= preferredDist + 4.5f && dist >= 12.5f)
            {
                mem.mode = JinAiMode.VolleyPressure;
                float holdX = jin.centerX;
                float holdZ = jin.centerZ;
                bool stepBack = false;

                if (dist < 15.5f &&
                    (target.unitType == UnitType.MingSpearman || target.unitType == UnitType.MingShieldGuard) &&
                    !SarhuFormations.FastIsInForest(jin.centerX, jin.centerZ))
                {
                    float invDist = dist > 0.01f ? 1f / dist : 1f;
                    Vector2 safeBack = SarhuFormations.NudgeToSafeTerrain(
                        jin.centerX - dx * invDist * 5.0f,
                        jin.centerZ - dz * invDist * 5.0f,
                        1.0f);
                    holdX = safeBack.x;
                    holdZ = safeBack.y;
                    stepBack = true;
                }

                return new AiSquadDirective
                {
                    squadId = jin.id,
                    mode = JinAiMode.VolleyPressure,
                    command = stepBack ? SquadCommand.Move : SquadCommand.Stop,
                    targetX = holdX,
                    targetZ = holdZ,
                    facing = facing,
                    preferMelee = false,
                    targetSquadId = target.id
                };
            }

            // 机动逼近至理想齐射阵位
            mem.mode = JinAiMode.AdvanceSkirmish;
            float nx = dist > 0.1f ? dx / dist : 0f;
            float nz = dist > 0.1f ? dz / dist : 1f;
            float flankArc = (mem.role == JinTacticalRole.EastFlank || mem.role == JinTacticalRole.FlankEnvelop)
                ? 10.0f * mem.flankSign
                : (mem.role == JinTacticalRole.NorthPressure ? -6.0f : 0f);

            Vector2 safeStand = SarhuFormations.NudgeToSafeTerrain(
                target.centerX - nx * preferredDist - nz * flankArc,
                target.centerZ - nz * preferredDist + nx * flankArc,
                1.2f);

            return new AiSquadDirective
            {
                squadId = jin.id,
                mode = JinAiMode.AdvanceSkirmish,
                command = SquadCommand.Move,
                targetX = safeStand.x,
                targetZ = safeStand.y,
                facing = facing,
                preferMelee = false,
                targetSquadId = target.id
            };
        }

        // ==================== 撤离通路追击截断 ====================

        private float ComputePursuitFitness(in AiSquadView jin, in AiSquadView withdrawing)
        {
            float dist = SarhuFormations.Hypot(jin.centerX - withdrawing.centerX, jin.centerZ - withdrawing.centerZ);
            float bonus = 0f;
            if (jin.unitType == UnitType.LaterJinCavalry) bonus -= 42f;
            if (memories.TryGetValue(jin.id, out JinSquadMemory mem))
            {
                if (mem.role == JinTacticalRole.PursuitCutoff) bonus -= 32f;
                else if (mem.role == JinTacticalRole.FlankEnvelop) bonus -= 16f;
            }
            return dist + bonus + jin.meleeRatio * 34f;
        }

        private AiSquadDirective PlanPursuit(
            in AiSquadView jin,
            JinSquadMemory mem,
            IReadOnlyList<AiSquadView> withdrawingMing,
            IReadOnlyList<AiSquadView> allMing)
        {
            mem.mode = JinAiMode.PursuitCutoff;

            // 若 15m 内有未撤离的明军断后部队（长兵/游骑/刀牌）拦路，被迫迎战断后队
            bool hasBlocker = false;
            AiSquadView blocker = default;
            float blockerDist = float.PositiveInfinity;
            for (int i = 0; i < allMing.Count; i++)
            {
                AiSquadView m = allMing[i];
                if (m.command == SquadCommand.Withdraw) continue;
                float d = SarhuFormations.Hypot(m.centerX - jin.centerX, m.centerZ - jin.centerZ);
                if (d < 15.0f && d < blockerDist)
                {
                    blockerDist = d;
                    blocker = m;
                    hasBlocker = true;
                }
            }

            if (hasBlocker)
            {
                Vector2 safeBlock = SarhuFormations.NudgeToSafeTerrain(blocker.centerX, blocker.centerZ, 0.9f);
                return new AiSquadDirective
                {
                    squadId = jin.id,
                    mode = JinAiMode.MeleeCharge,
                    command = SquadCommand.Move,
                    targetX = safeBlock.x,
                    targetZ = safeBlock.y,
                    facing = SarhuFormations.SafeAtan2(blocker.centerX - jin.centerX, blocker.centerZ - jin.centerZ, jin.facing),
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

            float lead = dist > 14f ? Mathf.Min(16f, dist * 0.35f) : 0f;
            Vector2 intercept = SarhuFormations.NudgeToSafeTerrain(
                target.centerX + toEvacX * invEvacLen * lead,
                target.centerZ + toEvacZ * invEvacLen * lead,
                1.0f);

            bool preferMelee = jin.unitType != UnitType.LaterJinArcher ||
                               dist < 18f ||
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
                facing = SarhuFormations.SafeAtan2(target.centerX - jin.centerX, target.centerZ - jin.centerZ, jin.facing),
                preferMelee = preferMelee,
                targetSquadId = target.id
            };
        }

        // ==================== 分兵种目标评估 ====================

        private static AiSquadView SelectTargetForHeavy(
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

                // 重甲先锋偏爱正面强攻渡口前哨与留营步兵阵线
                if (m.unitType == UnitType.MingShieldGuard || m.unitType == UnitType.MingSpearman) score -= 12f;
                if (m.inCamp) score -= 8f;
                if (m.orderState == OrderState.Wavering) score -= 10f;
                if (mem.role == JinTacticalRole.NorthPressure && m.centerZ < 5f) score -= 14f;
                if (mem.role == JinTacticalRole.EastFlank && m.centerZ > -5f) score -= 14f;

                if (!string.IsNullOrEmpty(mem.targetSquadId) &&
                    string.Equals(m.id, mem.targetSquadId, StringComparison.Ordinal))
                {
                    score -= 8f;
                }

                if (score < bestScore)
                {
                    bestScore = score;
                    best = m;
                }
            }
            return best;
        }

        private static AiSquadView SelectTargetForCavalry(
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

                // 游骑高度偏好暴露火器、动摇/溃散与西南撤离纵队
                if (m.unitType == UnitType.MingMatchlock) score -= 28f;
                if (m.orderState == OrderState.Routed) score -= 22f;
                else if (m.orderState == OrderState.Wavering) score -= 16f;
                else if (m.orderState == OrderState.Shaken) score -= 6f;
                if (m.command == SquadCommand.Withdraw || m.onWithdrawalPath) score -= 24f;

                // 避开严阵以待的明军长枪方阵
                if (m.unitType == UnitType.MingSpearman &&
                    (m.command == SquadCommand.HoldFormation || m.command == SquadCommand.Stop))
                {
                    score += 28f;
                }

                if (mem.role == JinTacticalRole.PursuitCutoff && m.centerX < -45f) score -= 16f;
                if (!string.IsNullOrEmpty(mem.targetSquadId) &&
                    string.Equals(m.id, mem.targetSquadId, StringComparison.Ordinal))
                {
                    score -= 7f;
                }

                if (score < bestScore)
                {
                    bestScore = score;
                    best = m;
                }
            }
            return best;
        }

        private static AiSquadView SelectTargetForArcher(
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

                if (m.orderState == OrderState.Wavering) score -= 10f;
                else if (m.orderState == OrderState.Shaken) score -= 5f;
                if (m.unitType == UnitType.MingMatchlock) score -= 10f;
                if (m.unitType == UnitType.MingSpearman) score -= 6f; // 无盾长枪较怕箭雨消耗
                if (m.unitType == UnitType.MingShieldGuard) score += 8f; // 刀牌高抗箭

                if (mem.role == JinTacticalRole.NorthPressure && m.centerZ < 0f) score -= 12f;
                if (mem.role == JinTacticalRole.FlankEnvelop && m.centerZ > 10f) score -= 12f;

                if (!string.IsNullOrEmpty(mem.targetSquadId) &&
                    string.Equals(m.id, mem.targetSquadId, StringComparison.Ordinal))
                {
                    score -= 6.5f;
                }

                if (score < bestScore)
                {
                    bestScore = score;
                    best = m;
                }
            }
            return best;
        }

        private static bool ShouldArcherCommitMelee(
            in AiSquadView jin,
            JinSquadMemory mem,
            in AiSquadView target,
            float dist)
        {
            if (jin.meleeRatio >= 0.25f) return true;
            if (mem.chargeCommitTimer > 0f && dist < 26f) return true;
            if (jin.orderState == OrderState.Wavering && dist > 11.5f) return false;

            if ((target.orderState == OrderState.Wavering || target.orderState == OrderState.Routed) && dist < 30f)
            {
                return true;
            }
            if (target.unitType == UnitType.MingMatchlock && dist < 26f && mem.volleysFired >= 1)
            {
                return true;
            }
            if (target.orderState == OrderState.Shaken && mem.volleysFired >= 2 && dist < 28f)
            {
                return true;
            }
            if (mem.volleysFired >= 3 && dist < 28f)
            {
                return true;
            }
            return dist < 11.5f;
        }

        private static float GetPreferredSkirmishDistance(JinTacticalRole role, in AiSquadView target)
        {
            if (target.unitType == UnitType.MingMatchlock) return 24.5f;
            if (role == JinTacticalRole.NorthPressure) return 24.0f;
            if (role == JinTacticalRole.FrontHarass) return 22.5f;
            return 21.5f;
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
