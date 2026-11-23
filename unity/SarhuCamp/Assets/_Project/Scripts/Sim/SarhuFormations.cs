// ============================================================================
// 模块：SarhuFormations（编队队形槽位、营口绕行与群体避让）
// 职责：纯 C# 计算各兵种横阵/纵队/散兵槽位、多队移动横向自动错开、木栅轻阻挡绕行营口、
//       坡度与林缘移速惩罚、单兵局部避让（separation）及编队紧密度统计。
// ============================================================================
using System;
using System.Collections.Generic;
using SarhuCamp.Core;
using UnityEngine;

namespace SarhuCamp.Sim
{
    /// <summary>编队单兵目标槽位（世界 XZ 平面坐标 + 行列索引）</summary>
    public struct FormationSlot
    {
        public float x;
        public float z;
        public int rank;
        public int file;

        public FormationSlot(float x, float z, int rank, int file)
        {
            this.x = x;
            this.z = z;
            this.rank = rank;
            this.file = file;
        }
    }

    /// <summary>单兵局部避让（Separation）所需的最小只读视图</summary>
    public struct SeparationBody
    {
        public string id;
        public float x;
        public float z;
        public bool alive;
        public Faction faction;
        public bool inMelee;

        public SeparationBody(string id, float x, float z, bool alive, Faction faction, bool inMelee)
        {
            this.id = id;
            this.x = x;
            this.z = z;
            this.alive = alive;
            this.faction = faction;
            this.inMelee = inMelee;
        }
    }

    /// <summary>多队同时移动时的单队错开目标点</summary>
    public struct SquadMoveTarget
    {
        public float x;
        public float z;
        public float facing;

        public SquadMoveTarget(float x, float z, float facing)
        {
            this.x = x;
            this.z = z;
            this.facing = facing;
        }
    }

    /// <summary>编队紧密度采样条目</summary>
    public struct CohesionSample
    {
        public float x;
        public float z;
        public float slotX;
        public float slotZ;
        public bool alive;
    }

    /// <summary>留营木栅三大营口缺口标识</summary>
    public enum GateKind
    {
        Nne, // 北东主营口
        Ese, // 东南侧口
        Sw   // 西南撤离口
    }

    /// <summary>留营木栅缺口引导点（内侧、口心、外侧）</summary>
    public struct GatePoint
    {
        public GateKind kind;
        public float angle;
        public Vector2 inner;
        public Vector2 center;
        public Vector2 outer;
    }

    /// <summary>编队槽位计算参数</summary>
    public struct FormationParams
    {
        public int count;
        public float centerX;
        public float centerZ;
        public float facing;
        public UnitType unitType;
        public SquadCommand command;
        public OrderState orderState;
        public float slope;
        public bool inForest;
    }

    /// <summary>
    /// 萨尔浒山留营编队几何、木栅轻碰撞与缺口绕行、地形移速系数、单兵局部避让与紧密度算法。
    /// 纯 C# 逻辑模块，零 MonoBehaviour / 渲染依赖。
    /// </summary>
    public static class SarhuFormations
    {
        private const float TwoPi = Mathf.PI * 2f;
        private const float WorldMargin = 4.5f;
        private const float PalisadeHalfThickness = 1.2f;
        private const float SafeEps = 1e-4f;

        /// <summary>留营木栅三大缺口（依据 SarhuWorld.PalisadeArcs 与西南撤离方向构建）</summary>
        public static readonly GatePoint[] CampGates = BuildCampGates();

        private static GatePoint[] BuildCampGates()
        {
            Vector2 camp = SarhuWorld.CampCenter;
            PalisadeArc[] arcs = SarhuWorld.PalisadeArcs;

            // 默认缺口角度与半径，优先按 SarhuWorld.PalisadeArcs 弧段间隙精确推导
            float nneAngle = -1.12f;
            float nneRadius = 20.8f;
            float eseAngle = 0.45f;
            float eseRadius = 20.7f;
            float swAngle = 2.356f;
            float swRadius = 20.5f;

            if (arcs != null && arcs.Length >= 3)
            {
                // Arc0(-2.45..-1.32) 与 Arc1(-0.92..0.25) 之间的北东主营口
                nneAngle = (arcs[0].endAngle + arcs[1].startAngle) * 0.5f;
                nneRadius = (arcs[0].radius + arcs[1].radius) * 0.5f;

                // Arc1(-0.92..0.25) 与 Arc2(0.65..1.72) 之间的东南侧口
                eseAngle = (arcs[1].endAngle + arcs[2].startAngle) * 0.5f;
                eseRadius = (arcs[1].radius + arcs[2].radius) * 0.5f;

                // Arc2(0.65..1.72) 与 Arc0(-2.45..-1.32) 之间的西南宽敞撤离开口，对准撤离通路入口
                Vector2 wp0 = SarhuWorld.WithdrawalWaypoints.Length > 0
                    ? SarhuWorld.WithdrawalWaypoints[0]
                    : SarhuWorld.EvacCenter;
                float toWithdrawAngle = Mathf.Atan2(wp0.y - camp.y, wp0.x - camp.x);
                float gapStart = arcs[2].endAngle + 0.15f;
                float gapEnd = arcs[0].startAngle + TwoPi - 0.15f;
                float unwrapped = toWithdrawAngle < 0f ? toWithdrawAngle + TwoPi : toWithdrawAngle;
                swAngle = NormalizeAngle(Clamp(unwrapped, gapStart, gapEnd));
                swRadius = (arcs[2].radius + arcs[0].radius) * 0.5f;
            }

            return new[]
            {
                MakeGate(GateKind.Nne, camp, nneAngle, nneRadius),
                MakeGate(GateKind.Ese, camp, eseAngle, eseRadius),
                MakeGate(GateKind.Sw, camp, swAngle, swRadius)
            };
        }

        private static GatePoint MakeGate(GateKind kind, Vector2 camp, float angle, float rMid)
        {
            float ca = Mathf.Cos(angle);
            float sa = Mathf.Sin(angle);
            return new GatePoint
            {
                kind = kind,
                angle = angle,
                inner = new Vector2(camp.x + (rMid - 5.0f) * ca, camp.y + (rMid - 5.0f) * sa),
                center = new Vector2(camp.x + rMid * ca, camp.y + rMid * sa),
                outer = new Vector2(camp.x + (rMid + 5.5f) * ca, camp.y + (rMid + 5.5f) * sa)
            };
        }

        public static float Clamp(float v, float min, float max)
        {
            if (float.IsNaN(v)) return min;
            if (v < min) return min;
            if (v > max) return max;
            return v;
        }

        public static float Hypot(float dx, float dz)
        {
            float sq = dx * dx + dz * dz;
            if (sq <= 0f || float.IsNaN(sq)) return 0f;
            return Mathf.Sqrt(sq);
        }

        public static float SafeAtan2(float x, float z, float fallback = 0f)
        {
            if (float.IsNaN(x) || float.IsNaN(z) || (Mathf.Abs(x) < 1e-6f && Mathf.Abs(z) < 1e-6f))
            {
                return NormalizeAngle(fallback);
            }
            return NormalizeAngle(Mathf.Atan2(x, z));
        }

        /// <summary>将角度 O(1) 归一到 (-PI, PI]，并免疫 NaN/Infinity</summary>
        public static float NormalizeAngle(float angle)
        {
            if (float.IsNaN(angle) || float.IsInfinity(angle)) return 0f;
            float a = angle % TwoPi;
            if (a > Mathf.PI) a -= TwoPi;
            else if (a <= -Mathf.PI) a += TwoPi;
            return a;
        }

        /// <summary>有符号最短角差（to - from），位于 (-PI, PI]</summary>
        public static float AngleDiff(float from, float to)
        {
            return NormalizeAngle(to - from);
        }

        /// <summary>按最大角步长平滑转向</summary>
        public static float LerpAngle(float from, float to, float maxStep)
        {
            if (float.IsNaN(maxStep) || maxStep <= 0f) return NormalizeAngle(from);
            float diff = AngleDiff(from, to);
            if (Mathf.Abs(diff) <= maxStep) return NormalizeAngle(to);
            return NormalizeAngle(from + (diff >= 0f ? maxStep : -maxStep));
        }

        /// <summary>将坐标约束在可通行世界边界内</summary>
        public static Vector2 ClampToWorld(float x, float z)
        {
            float lim = SarhuWorld.Half - WorldMargin;
            return new Vector2(Clamp(x, -lim, lim), Clamp(z, -lim, lim));
        }

        private static float SlotJitter(int index, int seed)
        {
            double s = Math.Sin(index * 19.37 + seed * 73.13) * 43758.5453;
            return (float)((s - Math.Floor(s)) * 2.0 - 1.0);
        }

        private static bool IsAngleInArc(float angle, float startAngle, float endAngle, float padRad)
        {
            float a = NormalizeAngle(angle);
            return a >= startAngle - padRad && a <= endAngle + padRad;
        }

        /// <summary>检测某点是否接触木栅弧段</summary>
        public static bool IsBlockedByPalisade(float x, float z, float extraMargin = 0f)
        {
            float dx = x - SarhuWorld.CampCenter.x;
            float dz = z - SarhuWorld.CampCenter.y;
            float r = Hypot(dx, dz);
            if (r < 15f || r > 26f) return false;

            float angle = Mathf.Atan2(dz, dx);
            float thick = PalisadeHalfThickness + extraMargin;
            PalisadeArc[] arcs = SarhuWorld.PalisadeArcs;
            for (int i = 0; i < arcs.Length; i++)
            {
                PalisadeArc arc = arcs[i];
                if (Mathf.Abs(r - arc.radius) <= thick && IsAngleInArc(angle, arc.startAngle, arc.endAngle, 0.02f))
                {
                    return true;
                }
            }
            return false;
        }

        /// <summary>
        /// 木栅轻阻挡与径向滑动推出：
        /// 阻止单兵穿栅，同时允许沿木栅切向自然滑向附近营口缺口。
        /// </summary>
        public static Vector2 ResolvePalisadeCollision(
            float x,
            float z,
            float prevX,
            float prevZ,
            float extraMargin = 0.25f)
        {
            float cx = SarhuWorld.CampCenter.x;
            float cz = SarhuWorld.CampCenter.y;
            float dx = x - cx;
            float dz = z - cz;
            float r = Hypot(dx, dz);
            if (r < 14f || r > 27f || r < SafeEps)
            {
                return ClampToWorld(x, z);
            }

            float angle = Mathf.Atan2(dz, dx);
            float thick = PalisadeHalfThickness + extraMargin;
            PalisadeArc[] arcs = SarhuWorld.PalisadeArcs;

            for (int i = 0; i < arcs.Length; i++)
            {
                PalisadeArc arc = arcs[i];
                if (Mathf.Abs(r - arc.radius) <= thick && IsAngleInArc(angle, arc.startAngle, arc.endAngle, 0.015f))
                {
                    float prevR = Hypot(prevX - cx, prevZ - cz);
                    bool pushInside = prevR < arc.radius;
                    float targetR = pushInside ? arc.radius - thick - 0.05f : arc.radius + thick + 0.05f;
                    float invR = 1f / r;
                    return ClampToWorld(cx + dx * invR * targetR, cz + dz * invR * targetR);
                }
            }
            return ClampToWorld(x, z);
        }

        /// <summary>若编队槽位或目标点恰好落在木栅实体上，则就近微调至栅内或栅外安全区</summary>
        public static Vector2 NudgeOutOfPalisade(float x, float z, float extraMargin = 0.6f)
        {
            float cx = SarhuWorld.CampCenter.x;
            float cz = SarhuWorld.CampCenter.y;
            float dx = x - cx;
            float dz = z - cz;
            float r = Hypot(dx, dz);
            if (r < 14f || r > 27f || r < SafeEps)
            {
                return ClampToWorld(x, z);
            }

            float angle = Mathf.Atan2(dz, dx);
            float thick = PalisadeHalfThickness + extraMargin;
            PalisadeArc[] arcs = SarhuWorld.PalisadeArcs;

            for (int i = 0; i < arcs.Length; i++)
            {
                PalisadeArc arc = arcs[i];
                if (Mathf.Abs(r - arc.radius) <= thick && IsAngleInArc(angle, arc.startAngle, arc.endAngle, 0.03f))
                {
                    float targetR = r < arc.radius ? arc.radius - thick - 0.4f : arc.radius + thick + 0.4f;
                    float invR = 1f / r;
                    return ClampToWorld(cx + dx * invR * targetR, cz + dz * invR * targetR);
                }
            }
            return ClampToWorld(x, z);
        }

        /// <summary>
        /// 营口缺口绕行引导：
        /// 若起点与目标直线跨越木栅弧段，自动经最近营口（北东主口/东南侧口/西南撤离口）引导绕行。
        /// </summary>
        public static Vector2 SteerAroundPalisade(float fromX, float fromZ, float targetX, float targetZ)
        {
            float cx = SarhuWorld.CampCenter.x;
            float cz = SarhuWorld.CampCenter.y;
            float fromR = Hypot(fromX - cx, fromZ - cz);
            float targetR = Hypot(targetX - cx, targetZ - cz);
            const float ringR = 20.6f;

            bool fromInside = fromR < ringR - 0.5f;
            bool targetInside = targetR < ringR - 0.5f;

            // 同侧先快速检查中点是否擦栅
            if (fromInside == targetInside)
            {
                float midX = (fromX + targetX) * 0.5f;
                float midZ = (fromZ + targetZ) * 0.5f;
                if (!IsBlockedByPalisade(midX, midZ, 0.8f))
                {
                    return new Vector2(targetX, targetZ);
                }
            }

            // 连线多点采样检测是否穿越木栅弧段
            bool blocked = false;
            const int samples = 6;
            for (int i = 1; i < samples; i++)
            {
                float t = (float)i / samples;
                float sx = fromX + (targetX - fromX) * t;
                float sz = fromZ + (targetZ - fromZ) * t;
                if (IsBlockedByPalisade(sx, sz, 0.7f))
                {
                    blocked = true;
                    break;
                }
            }
            if (!blocked)
            {
                return new Vector2(targetX, targetZ);
            }

            // 择优选取总路径最短的营口缺口
            GatePoint bestGate = CampGates[0];
            float bestCost = float.PositiveInfinity;
            for (int i = 0; i < CampGates.Length; i++)
            {
                GatePoint gate = CampGates[i];
                float cost =
                    Hypot(gate.center.x - fromX, gate.center.y - fromZ) +
                    Hypot(targetX - gate.center.x, targetZ - gate.center.y);
                if (cost < bestCost)
                {
                    bestCost = cost;
                    bestGate = gate;
                }
            }

            float distToGate = Hypot(bestGate.center.x - fromX, bestGate.center.y - fromZ);
            if (distToGate > 4.2f)
            {
                Vector2 entry = fromInside ? bestGate.inner : bestGate.outer;
                float distToEntry = Hypot(entry.x - fromX, entry.y - fromZ);
                return distToEntry > 2.8f ? entry : bestGate.center;
            }

            return fromInside ? bestGate.outer : bestGate.inner;
        }

        /// <summary>
        /// 地形坡度与林缘移速系数：
        /// - 陡坡显著减速
        /// - 林缘减速（后金步战对林缘略具适应优势）
        /// - 非林缘撤离通路享有轻微加速
        /// </summary>
        public static float ComputeTerrainSpeedFactor(
            float x,
            float z,
            float slope,
            bool inForest,
            Faction faction)
        {
            float safeSlope = float.IsNaN(slope) ? 0f : slope;
            float slopePenalty = Mathf.Max(0f, safeSlope - 0.11f) * 1.35f;
            float slopeFactor = Clamp(1f - slopePenalty, 0.54f, 1.0f);
            float forestFactor = inForest ? (faction == Faction.LaterJin ? 0.90f : 0.80f) : 1.0f;
            float pathBonus = SarhuTerrainMath.IsOnWithdrawalPath(x, z) && !inForest ? 1.06f : 1.0f;
            return Clamp(slopeFactor * forestFactor * pathBonus, 0.46f, 1.08f);
        }

        /// <summary>
        /// 编队松散度系数：
        /// - 保持编队收紧队形以利正面拒敌与抗冲击
        /// - 撤离、林缘、陡坡、动摇/摇摆/溃散时队形自动松散
        /// </summary>
        public static float ComputeFormationLooseness(
            SquadCommand command,
            OrderState orderState,
            float slope,
            bool inForest)
        {
            float factor = 1.0f;
            if (command == SquadCommand.HoldFormation) factor *= 0.84f;
            else if (command == SquadCommand.Withdraw) factor *= 1.15f;

            if (orderState == OrderState.Shaken) factor += 0.12f;
            else if (orderState == OrderState.Wavering) factor += 0.28f;
            else if (orderState == OrderState.Routed) factor += 0.65f;

            if (inForest) factor += 0.18f;
            float safeSlope = float.IsNaN(slope) ? 0f : slope;
            if (safeSlope > 0.20f) factor += Mathf.Min(0.22f, (safeSlope - 0.20f) * 0.9f);

            return Clamp(factor, 0.78f, 2.05f);
        }

        /// <summary>
        /// 计算编队槽位并写入可复用列表（零 GC）：
        /// - 明军长兵：守阵紧密横阵；撤离 4 列纵队；常规双排横阵
        /// - 明军火器：双排宽列齐射阵（8人 4×2）；撤离 3 列收窄
        /// - 后金弓步：略带弧度的双排散兵阵
        /// </summary>
        public static void ComputeFormationSlots(in FormationParams p, List<FormationSlot> output)
        {
            output.Clear();
            if (p.count <= 0) return;

            float looseness = ComputeFormationLooseness(p.command, p.orderState, p.slope, p.inForest);

            int maxCols;
            float baseColSpacing;
            float baseRowSpacing;
            float crescentCurve = 0f;

            if (p.unitType == UnitType.MingSpearman)
            {
                if (p.command == SquadCommand.Withdraw)
                {
                    maxCols = 4;
                    baseColSpacing = 1.50f;
                    baseRowSpacing = 1.55f;
                }
                else if (p.command == SquadCommand.HoldFormation)
                {
                    maxCols = p.count >= 14 ? 6 : Math.Min(5, p.count);
                    baseColSpacing = 1.48f;
                    baseRowSpacing = 1.45f;
                }
                else
                {
                    maxCols = p.count >= 12 ? 7 : Math.Min(6, p.count);
                    baseColSpacing = 1.62f;
                    baseRowSpacing = 1.60f;
                }
            }
            else if (p.unitType == UnitType.MingMatchlock)
            {
                if (p.command == SquadCommand.Withdraw)
                {
                    maxCols = 3;
                    baseColSpacing = 1.60f;
                    baseRowSpacing = 1.65f;
                }
                else
                {
                    maxCols = Math.Min(4, p.count);
                    baseColSpacing = 1.88f;
                    baseRowSpacing = 1.72f;
                }
            }
            else
            {
                // LaterJinArcher：略带弧度的双排散兵阵
                if (p.command == SquadCommand.HoldFormation)
                {
                    maxCols = Math.Min(6, p.count);
                    baseColSpacing = 1.68f;
                    baseRowSpacing = 1.62f;
                    crescentCurve = 0.08f;
                }
                else
                {
                    maxCols = p.count >= 12 ? 7 : Math.Min(6, p.count);
                    baseColSpacing = 1.92f;
                    baseRowSpacing = 1.82f;
                    crescentCurve = 0.14f;
                }
            }

            if (maxCols < 1) maxCols = 1;
            float colSpacing = baseColSpacing * looseness;
            float rowSpacing = baseRowSpacing * looseness;
            int numRows = (p.count + maxCols - 1) / maxCols;

            float safeFacing = NormalizeAngle(p.facing);
            float fwdX = Mathf.Sin(safeFacing);
            float fwdZ = Mathf.Cos(safeFacing);
            float rightX = Mathf.Cos(safeFacing);
            float rightZ = -Mathf.Sin(safeFacing);

            float jitterAmp;
            if (p.orderState == OrderState.Routed) jitterAmp = 0.55f;
            else if (p.orderState == OrderState.Wavering) jitterAmp = 0.30f;
            else if (p.inForest) jitterAmp = 0.22f;
            else if (p.command == SquadCommand.HoldFormation) jitterAmp = 0.06f;
            else jitterAmp = 0.12f;

            int idx = 0;
            for (int rank = 0; rank < numRows; rank++)
            {
                int remaining = p.count - idx;
                int colsInRank = Math.Min(maxCols, remaining);
                float rankForwardOffset = ((numRows - 1) * 0.5f - rank) * rowSpacing;

                for (int file = 0; file < colsInRank; file++)
                {
                    float lateralNorm = file - (colsInRank - 1) * 0.5f;
                    float lateralOffset = lateralNorm * colSpacing;
                    float curveForward = crescentCurve * (lateralNorm * lateralNorm) * 0.16f;

                    float jLat = SlotJitter(idx, 1) * jitterAmp;
                    float jFwd = SlotJitter(idx, 2) * jitterAmp;

                    float rawX = p.centerX + rightX * (lateralOffset + jLat) + fwdX * (rankForwardOffset + curveForward + jFwd);
                    float rawZ = p.centerZ + rightZ * (lateralOffset + jLat) + fwdZ * (rankForwardOffset + curveForward + jFwd);

                    Vector2 safe = NudgeOutOfPalisade(rawX, rawZ, 0.35f);
                    output.Add(new FormationSlot(safe.x, safe.y, rank, file));
                    idx++;
                }
            }
        }

        /// <summary>便捷重载：返回新列表形式的编队槽位</summary>
        public static List<FormationSlot> ComputeFormationSlots(in FormationParams p)
        {
            var list = new List<FormationSlot>(Math.Max(0, p.count));
            ComputeFormationSlots(in p, list);
            return list;
        }

        /// <summary>
        /// 多支编队同时下达移动指令时，按行进朝向的横向轴自动错开目标点，
        /// 并按当前横向投影排序分配左右槽位，彻底避免堆叠与交叉打结。
        /// </summary>
        public static SquadMoveTarget[] ComputeMultiSquadTargets(
            IReadOnlyList<Vector2> squadCenters,
            float destX,
            float destZ,
            float? explicitFacing = null)
        {
            int n = squadCenters != null ? squadCenters.Count : 0;
            if (n == 0) return Array.Empty<SquadMoveTarget>();

            float avgX = 0f;
            float avgZ = 0f;
            for (int i = 0; i < n; i++)
            {
                avgX += squadCenters[i].x;
                avgZ += squadCenters[i].y;
            }
            avgX /= n;
            avgZ /= n;

            float dx = destX - avgX;
            float dz = destZ - avgZ;
            float dist = Hypot(dx, dz);
            float facing = explicitFacing.HasValue
                ? NormalizeAngle(explicitFacing.Value)
                : (dist > 0.8f ? SafeAtan2(dx, dz, 0f) : 0f);

            if (n == 1)
            {
                Vector2 safe = NudgeOutOfPalisade(destX, destZ, 1.0f);
                return new[] { new SquadMoveTarget(safe.x, safe.y, facing) };
            }

            float rightX = Mathf.Cos(facing);
            float rightZ = -Mathf.Sin(facing);

            int[] orderIndices = new int[n];
            float[] projections = new float[n];
            for (int i = 0; i < n; i++)
            {
                orderIndices[i] = i;
                projections[i] = (squadCenters[i].x - avgX) * rightX + (squadCenters[i].y - avgZ) * rightZ;
            }

            // 小规模插入排序（零分配、稳定）
            for (int i = 1; i < n; i++)
            {
                int keyIdx = orderIndices[i];
                float keyProj = projections[i];
                int j = i - 1;
                while (j >= 0 && projections[j] > keyProj)
                {
                    orderIndices[j + 1] = orderIndices[j];
                    projections[j + 1] = projections[j];
                    j--;
                }
                orderIndices[j + 1] = keyIdx;
                projections[j + 1] = keyProj;
            }

            bool onPath = SarhuTerrainMath.IsOnWithdrawalPath(destX, destZ);
            float lateralStep = onPath ? 7.0f : 11.0f;

            var results = new SquadMoveTarget[n];
            for (int slot = 0; slot < n; slot++)
            {
                float offset = (slot - (n - 1) * 0.5f) * lateralStep;
                Vector2 safe = NudgeOutOfPalisade(destX + rightX * offset, destZ + rightZ * offset, 1.0f);
                results[orderIndices[slot]] = new SquadMoveTarget(safe.x, safe.y, facing);
            }
            return results;
        }

        /// <summary>
        /// 单兵局部避让力（Separation）计算：
        /// 防止敌我与同队单兵堆叠，并附带轻微切向偏转打破正面对顶卡死。
        /// </summary>
        public static Vector2 ComputeSeparationForce(
            in SeparationBody self,
            IReadOnlyList<SeparationBody> all,
            float allyRadius = 1.28f,
            float enemyRadius = 1.05f)
        {
            float fx = 0f;
            float fz = 0f;
            int count = all != null ? all.Count : 0;

            for (int i = 0; i < count; i++)
            {
                SeparationBody other = all[i];
                if (!other.alive || string.Equals(other.id, self.id, StringComparison.Ordinal)) continue;

                float dx = self.x - other.x;
                float dz = self.z - other.z;
                float minDist = other.faction == self.faction ? allyRadius : enemyRadius;
                if (Mathf.Abs(dx) >= minDist || Mathf.Abs(dz) >= minDist) continue;

                float distSq = dx * dx + dz * dz;
                if (distSq >= minDist * minDist) continue;

                if (distSq < 0.0004f)
                {
                    float hash = string.CompareOrdinal(self.id, other.id) < 0 ? 1f : -1f;
                    fx += hash * 1.4f;
                    fz += -hash * 0.8f;
                    continue;
                }

                float dist = Mathf.Sqrt(distSq);
                float overlap = (minDist - dist) / minDist;
                float nx = dx / dist;
                float nz = dz / dist;
                float weight = other.faction == self.faction ? 2.6f : (self.inMelee ? 1.55f : 2.1f);

                fx += nx * overlap * weight;
                fz += nz * overlap * weight;

                // 轻微切向让路，打破同阵营迎头堵塞
                if (other.faction == self.faction && overlap > 0.35f)
                {
                    float sign = string.CompareOrdinal(self.id, other.id) < 0 ? 1f : -1f;
                    fx += -nz * overlap * 0.38f * sign;
                    fz += nx * overlap * 0.38f * sign;
                }
            }

            float mag = Hypot(fx, fz);
            const float maxForce = 3.6f;
            if (mag > maxForce && mag > SafeEps)
            {
                float scale = maxForce / mag;
                fx *= scale;
                fz *= scale;
            }
            return new Vector2(fx, fz);
        }

        /// <summary>
        /// 堵塞恢复辅助向量：当单兵前往槽位但被卡滞超过阈值时，施加切向微推脱离死锁。
        /// </summary>
        public static Vector2 ComputeUnstuckNudge(float dirX, float dirZ, float stuckTimer, float goalDist, int soldierIndex)
        {
            if (stuckTimer > 0.65f && goalDist > 1.8f)
            {
                float sign = (soldierIndex & 1) == 0 ? 1f : -1f;
                return new Vector2(-dirZ * 0.85f * sign, dirX * 0.85f * sign);
            }
            return Vector2.zero;
        }

        /// <summary>计算编队紧密度（0..1，越接近 1 表示单兵越紧贴队列槽位）</summary>
        public static float ComputeSquadCohesion(IReadOnlyList<CohesionSample> samples)
        {
            if (samples == null || samples.Count == 0) return 0f;
            int alive = 0;
            float totalDist = 0f;
            for (int i = 0; i < samples.Count; i++)
            {
                CohesionSample s = samples[i];
                if (!s.alive) continue;
                alive++;
                totalDist += Hypot(s.x - s.slotX, s.z - s.slotZ);
            }
            if (alive == 0) return 0f;
            float avgDist = totalDist / alive;
            return Clamp(1f - avgDist / 7.5f, 0.08f, 1.0f);
        }
    }
}
