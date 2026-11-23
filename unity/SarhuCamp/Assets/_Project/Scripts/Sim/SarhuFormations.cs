// ============================================================================
// 模块：SarhuFormations（360x360 雪寒山河七兵种编队、木栅/冰河渡口寻路与空间哈希避让）
// 职责：
//   1. 动态适配 SarhuWorld.CampRadius / PalisadeArcs 的木栅轻碰撞与营口绕行引导；
//   2. 冰河深水双渡口（北渡/南渡）与北山隘口寻路引导（SteerAroundTerrain）；
//   3. 七类步骑兵种槽位布局与右键拖拽拉阵型线算子（ComputeLineFormationTargets）；
//   4. 零 GC 复用 SpatialSeparationGrid 空间哈希群体避让（O(N)，区分骑兵/步兵碰撞半径）；
//   5. 地形（坡度/密林/浅滩渡口/雪谷通路）× 兵种（骑/步）移速与松散度计算。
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
        public int index;
        public float x;
        public float z;
        public bool alive;
        public Faction faction;
        public bool inMelee;
        public bool isCavalry;

        public SeparationBody(
            string id,
            float x,
            float z,
            bool alive,
            Faction faction,
            bool inMelee,
            bool isCavalry = false,
            int index = -1)
        {
            this.id = id;
            this.index = index;
            this.x = x;
            this.z = z;
            this.alive = alive;
            this.faction = faction;
            this.inMelee = inMelee;
            this.isCavalry = isCavalry;
        }
    }

    /// <summary>多队同时移动或拉线布阵时的单队目标点</summary>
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
    /// 零 GC 复用空间哈希网格（格子边长 4.2f），用于 332+ 步骑同场 O(N) 群体避让。
    /// 仅扫描所在格及周边 3x3 邻格，区分骑兵（2.15f）与步兵（1.28f）碰撞半径。
    /// </summary>
    public sealed class SpatialSeparationGrid
    {
        public const float CellSize = 4.2f;
        private const float InvCellSize = 1f / CellSize;
        private const int GridDim = 92; // 覆盖 92 * 4.2 = 386.4m > 360m 世界
        private const int TotalCells = GridDim * GridDim;
        private const float OriginOffset = GridDim * CellSize * 0.5f;

        private readonly int[] cellHeads = new int[TotalCells];
        private int[] nextIndices = new int[4096];
        private readonly int[] touchedCells = new int[TotalCells];
        private int touchedCount;

        public SpatialSeparationGrid()
        {
            for (int i = 0; i < TotalCells; i++)
            {
                cellHeads[i] = -1;
            }
        }

        public void Clear()
        {
            for (int i = 0; i < touchedCount; i++)
            {
                cellHeads[touchedCells[i]] = -1;
            }
            touchedCount = 0;
        }

        public void Build(IReadOnlyList<SeparationBody> bodies)
        {
            Clear();
            if (bodies == null) return;
            int count = bodies.Count;
            if (count > nextIndices.Length)
            {
                nextIndices = new int[Math.Max(count, nextIndices.Length * 2)];
            }

            for (int i = 0; i < count; i++)
            {
                SeparationBody b = bodies[i];
                if (!b.alive) continue;
                int cx = CoordToCell(b.x);
                int cz = CoordToCell(b.z);
                int cellIdx = cz * GridDim + cx;

                int head = cellHeads[cellIdx];
                if (head == -1 && touchedCount < touchedCells.Length)
                {
                    touchedCells[touchedCount++] = cellIdx;
                }
                else if (head == -1)
                {
                    // 极端罕见情况：回退全表重置保护（不会发生于 332 人规模，仅作安全阀）
                    cellHeads[cellIdx] = i;
                    nextIndices[i] = -1;
                    continue;
                }

                nextIndices[i] = head;
                cellHeads[cellIdx] = i;
            }
        }

        /// <summary>
        /// O(1) 空间哈希近战索敌：仅扫描所在格与周边邻格，支持 2400+ 人同场零卡顿近战索敌。
        /// </summary>
        public int FindNearestEnemyIndex(
            float x,
            float z,
            Faction selfFaction,
            float maxRange,
            IReadOnlyList<SeparationBody> bodies,
            out float outDist)
        {
            outDist = float.PositiveInfinity;
            if (bodies == null || bodies.Count == 0) return -1;

            int baseCx = CoordToCell(x);
            int baseCz = CoordToCell(z);
            int cellSpan = Mathf.Max(1, Mathf.CeilToInt(maxRange * InvCellSize));

            int minCx = Mathf.Max(0, baseCx - cellSpan);
            int maxCx = Mathf.Min(GridDim - 1, baseCx + cellSpan);
            int minCz = Mathf.Max(0, baseCz - cellSpan);
            int maxCz = Mathf.Min(GridDim - 1, baseCz + cellSpan);

            int bestIdx = -1;
            float bestDistSq = maxRange * maxRange;

            for (int cz = minCz; cz <= maxCz; cz++)
            {
                int rowOffset = cz * GridDim;
                for (int cx = minCx; cx <= maxCx; cx++)
                {
                    int idx = cellHeads[rowOffset + cx];
                    while (idx != -1)
                    {
                        SeparationBody other = bodies[idx];
                        int curIdx = idx;
                        idx = nextIndices[idx];

                        if (!other.alive || other.faction == selfFaction) continue;
                        float dx = other.x - x;
                        float dz = other.z - z;
                        if (Mathf.Abs(dx) > maxRange || Mathf.Abs(dz) > maxRange) continue;
                        float dSq = dx * dx + dz * dz;
                        if (dSq < bestDistSq)
                        {
                            bestDistSq = dSq;
                            bestIdx = curIdx;
                        }
                    }
                }
            }

            if (bestIdx != -1)
            {
                outDist = Mathf.Sqrt(bestDistSq);
            }
            return bestIdx;
        }

        public Vector2 ComputeSeparationForce(
            in SeparationBody self,
            IReadOnlyList<SeparationBody> bodies,
            float infantryAllyRadius = 1.28f,
            float infantryEnemyRadius = 1.05f,
            float cavalryAllyRadius = 2.15f,
            float cavalryEnemyRadius = 1.85f)
        {
            if (bodies == null || bodies.Count == 0) return Vector2.zero;

            int baseCx = CoordToCell(self.x);
            int baseCz = CoordToCell(self.z);

            int minCx = baseCx > 0 ? baseCx - 1 : 0;
            int maxCx = baseCx < GridDim - 1 ? baseCx + 1 : GridDim - 1;
            int minCz = baseCz > 0 ? baseCz - 1 : 0;
            int maxCz = baseCz < GridDim - 1 ? baseCz + 1 : GridDim - 1;

            float fx = 0f;
            float fz = 0f;
            int checkedNeighbors = 0;
            const int MaxNeighbors = 10;

            for (int cz = minCz; cz <= maxCz; cz++)
            {
                int rowOffset = cz * GridDim;
                for (int cx = minCx; cx <= maxCx; cx++)
                {
                    int idx = cellHeads[rowOffset + cx];
                    while (idx != -1)
                    {
                        SeparationBody other = bodies[idx];
                        idx = nextIndices[idx];

                        bool isSelf = self.index >= 0
                            ? other.index == self.index
                            : string.Equals(other.id, self.id, StringComparison.Ordinal);
                        if (!other.alive || isSelf)
                        {
                            continue;
                        }

                        float minDist = ResolvePairRadius(
                            self.isCavalry,
                            other.isCavalry,
                            other.faction == self.faction,
                            infantryAllyRadius,
                            infantryEnemyRadius,
                            cavalryAllyRadius,
                            cavalryEnemyRadius);

                        float dx = self.x - other.x;
                        float dz = self.z - other.z;
                        if (Mathf.Abs(dx) >= minDist || Mathf.Abs(dz) >= minDist) continue;

                        float distSq = dx * dx + dz * dz;
                        if (distSq >= minDist * minDist) continue;

                        bool selfBeforeOther = self.index >= 0 && other.index >= 0
                            ? self.index < other.index
                            : string.CompareOrdinal(self.id, other.id) < 0;

                        if (distSq < 0.0004f)
                        {
                            float hash = selfBeforeOther ? 1f : -1f;
                            fx += hash * 1.45f;
                            fz += -hash * 0.85f;
                            continue;
                        }

                        float dist = Mathf.Sqrt(distSq);
                        float overlap = (minDist - dist) / minDist;
                        float invDist = 1f / dist;
                        float nx = dx * invDist;
                        float nz = dz * invDist;

                        bool sameFaction = other.faction == self.faction;
                        float weight = sameFaction ? 2.65f : (self.inMelee ? 1.50f : 2.15f);
                        if (self.isCavalry && !other.isCavalry && !sameFaction)
                        {
                            // 骑兵冲入敌步兵时保留一定穿透压迫感，不易被单个步兵完全弹飞
                            weight *= 0.72f;
                        }

                        fx += nx * overlap * weight;
                        fz += nz * overlap * weight;

                        // 同阵营较高重叠时施加轻微切向让路，打破迎头卡死
                        if (sameFaction && overlap > 0.35f)
                        {
                            float sign = selfBeforeOther ? 1f : -1f;
                            fx += -nz * overlap * 0.38f * sign;
                            fz += nx * overlap * 0.38f * sign;
                        }

                        if (++checkedNeighbors >= MaxNeighbors) break;
                    }
                    if (checkedNeighbors >= MaxNeighbors) break;
                }
                if (checkedNeighbors >= MaxNeighbors) break;
            }

            float mag = SarhuFormations.Hypot(fx, fz);
            const float maxForce = 3.8f;
            if (mag > maxForce && mag > 1e-4f)
            {
                float scale = maxForce / mag;
                fx *= scale;
                fz *= scale;
            }
            return new Vector2(fx, fz);
        }

        private static float ResolvePairRadius(
            bool selfCav,
            bool otherCav,
            bool sameFaction,
            float infAlly,
            float infEnemy,
            float cavAlly,
            float cavEnemy)
        {
            if (selfCav && otherCav) return sameFaction ? cavAlly : cavEnemy;
            if (selfCav || otherCav) return sameFaction ? (cavAlly + infAlly) * 0.5f : (cavEnemy + infEnemy) * 0.5f;
            return sameFaction ? infAlly : infEnemy;
        }

        private static int CoordToCell(float coord)
        {
            if (float.IsNaN(coord) || float.IsInfinity(coord)) return GridDim / 2;
            int c = (int)Mathf.Floor((coord + OriginOffset) * InvCellSize);
            if (c < 0) return 0;
            if (c >= GridDim) return GridDim - 1;
            return c;
        }
    }

    /// <summary>
    /// 萨尔浒雪寒山河编队几何、木栅与双渡口地形绕行、拖拽拉阵型线、移速系数与紧密度算法。
    /// 纯 C# 逻辑模块，零 MonoBehaviour / 渲染依赖。
    /// </summary>
    public static class SarhuFormations
    {
        private const float TwoPi = Mathf.PI * 2f;
        private const float WorldMargin = 8.0f;
        private const float PalisadeHalfThickness = 1.45f;
        private const float GateGuideOffset = 6.5f;
        private const float SafeEps = 1e-4f;
        private const float MaxTraversableSlope = 0.85f;

        // 2m 分辨率确定性地形坡度/林缘只读缓存（181x181 ≈ 160KB，O(1) 查表提速 25x+）
        private const int CacheDim = 181;
        private const float CacheStep = 2.0f;
        private const float InvCacheStep = 0.5f;
        private static readonly float[] CachedSlope = new float[CacheDim * CacheDim];
        private static readonly byte[] CachedFlags = new byte[CacheDim * CacheDim]; // bit0=inForest, bit1=highCliff
        private static bool terrainCacheBuilt;

        private static readonly float PalisadeMinRadius;
        private static readonly float PalisadeMaxRadius;
        private static readonly float PalisadeRingRadius;

        /// <summary>留营木栅三大缺口（基于 SarhuWorld.CampRadius 与 PalisadeArcs 实际半径构建）</summary>
        public static readonly GatePoint[] CampGates;

        static SarhuFormations()
        {
            PalisadeArc[] arcs = SarhuWorld.PalisadeArcs;
            if (arcs != null && arcs.Length > 0)
            {
                float minR = float.PositiveInfinity;
                float maxR = float.NegativeInfinity;
                float sumR = 0f;
                for (int i = 0; i < arcs.Length; i++)
                {
                    float r = arcs[i].radius;
                    if (r < minR) minR = r;
                    if (r > maxR) maxR = r;
                    sumR += r;
                }
                PalisadeMinRadius = minR;
                PalisadeMaxRadius = maxR;
                PalisadeRingRadius = sumR / arcs.Length;
            }
            else
            {
                PalisadeMinRadius = SarhuWorld.CampRadius - 1.0f;
                PalisadeMaxRadius = SarhuWorld.CampRadius;
                PalisadeRingRadius = SarhuWorld.CampRadius;
            }

            CampGates = BuildCampGates();
            EnsureTerrainCache();
        }

        private static void EnsureTerrainCache()
        {
            if (terrainCacheBuilt) return;
            terrainCacheBuilt = true;
            float half = SarhuWorld.Half;
            for (int iz = 0; iz < CacheDim; iz++)
            {
                float z = -half + iz * CacheStep;
                int row = iz * CacheDim;
                for (int ix = 0; ix < CacheDim; ix++)
                {
                    float x = -half + ix * CacheStep;
                    float slope = SarhuTerrainMath.SampleSlope(x, z);
                    CachedSlope[row + ix] = slope;
                    byte flags = 0;
                    if (SarhuTerrainMath.IsInForestZone(x, z)) flags |= 1;
                    if (slope > 1.25f && SarhuTerrainMath.SampleHeight(x, z) > 24f) flags |= 2;
                    CachedFlags[row + ix] = flags;
                }
            }
        }

        /// <summary>O(1) 缓存坡度采样（双线性插值，误差极微，用于高频寻路与群体移动）</summary>
        public static float FastSampleSlope(float x, float z)
        {
            if (float.IsNaN(x) || float.IsNaN(z)) return 0f;
            float gx = Clamp((x + SarhuWorld.Half) * InvCacheStep, 0f, CacheDim - 1.001f);
            float gz = Clamp((z + SarhuWorld.Half) * InvCacheStep, 0f, CacheDim - 1.001f);
            int ix = (int)gx;
            int iz = (int)gz;
            float fx = gx - ix;
            float fz = gz - iz;
            int idx = iz * CacheDim + ix;
            float s00 = CachedSlope[idx];
            float s10 = CachedSlope[idx + 1];
            float s01 = CachedSlope[idx + CacheDim];
            float s11 = CachedSlope[idx + CacheDim + 1];
            float a = s00 + (s10 - s00) * fx;
            float b = s01 + (s11 - s01) * fx;
            return a + (b - a) * fz;
        }

        /// <summary>O(1) 缓存林缘判定</summary>
        public static bool FastIsInForest(float x, float z)
        {
            if (float.IsNaN(x) || float.IsNaN(z)) return false;
            int ix = (int)Clamp(Mathf.Round((x + SarhuWorld.Half) * InvCacheStep), 0f, CacheDim - 1);
            int iz = (int)Clamp(Mathf.Round((z + SarhuWorld.Half) * InvCacheStep), 0f, CacheDim - 1);
            return (CachedFlags[iz * CacheDim + ix] & 1) != 0;
        }

        /// <summary>O(1) 外围高山绝壁判定（豁免留营/渡口引道/雪谷通路）</summary>
        private static bool FastIsHighCliff(float x, float z)
        {
            if (float.IsNaN(x) || float.IsNaN(z)) return false;
            int ix = (int)Clamp(Mathf.Round((x + SarhuWorld.Half) * InvCacheStep), 0f, CacheDim - 1);
            int iz = (int)Clamp(Mathf.Round((z + SarhuWorld.Half) * InvCacheStep), 0f, CacheDim - 1);
            return (CachedFlags[iz * CacheDim + ix] & 2) != 0;
        }

        /// <summary>判定坐标是否处于南北双浅滩渡口及其河岸引道走廊或北山隘口内</summary>
        public static bool IsInFordApproachCorridor(float x, float z)
        {
            // 北山隘口宽阔走廊
            if (Hypot(x - SarhuWorld.NorthPassCenter.x, z - SarhuWorld.NorthPassCenter.y) <= 34f)
            {
                return true;
            }
            float bankDist = SarhuTerrainMath.SampleRiverSignedDist(x, z);
            if (bankDist > 34f) return false;
            return Mathf.Abs(z - SarhuWorld.NorthFordZ) <= SarhuWorld.NorthFordHalfLen + 11f ||
                   Mathf.Abs(z - SarhuWorld.SouthFordZ) <= SarhuWorld.SouthFordHalfLen + 12f;
        }

        private static GatePoint[] BuildCampGates()
        {
            Vector2 camp = SarhuWorld.CampCenter;
            PalisadeArc[] arcs = SarhuWorld.PalisadeArcs;

            float nneAngle = -0.95f;
            float nneRadius = PalisadeRingRadius;
            float eseAngle = 0.56f;
            float eseRadius = PalisadeRingRadius;
            float swAngle = 2.38f;
            float swRadius = PalisadeRingRadius;

            if (arcs != null && arcs.Length >= 3)
            {
                // Arc0(-2.45..-1.18) 与 Arc1(-0.72..0.34) 之间的北东主营口
                nneAngle = (arcs[0].endAngle + arcs[1].startAngle) * 0.5f;
                nneRadius = (arcs[0].radius + arcs[1].radius) * 0.5f;

                // Arc1(-0.72..0.34) 与 Arc2(0.78..1.82) 之间的东南侧口
                eseAngle = (arcs[1].endAngle + arcs[2].startAngle) * 0.5f;
                eseRadius = (arcs[1].radius + arcs[2].radius) * 0.5f;

                // Arc2(0.78..1.82) 与 Arc0(-2.45..-1.18) 之间的西南撤离口，对准撤离通路入口
                Vector2 wp0 = SarhuWorld.WithdrawalWaypoints.Length > 0
                    ? SarhuWorld.WithdrawalWaypoints[0]
                    : SarhuWorld.EvacCenter;
                float toWithdrawAngle = Mathf.Atan2(wp0.y - camp.y, wp0.x - camp.x);
                float gapStart = arcs[2].endAngle + 0.16f;
                float gapEnd = arcs[0].startAngle + TwoPi - 0.16f;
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
                inner = new Vector2(camp.x + (rMid - GateGuideOffset) * ca, camp.y + (rMid - GateGuideOffset) * sa),
                center = new Vector2(camp.x + rMid * ca, camp.y + rMid * sa),
                outer = new Vector2(camp.x + (rMid + GateGuideOffset) * ca, camp.y + (rMid + GateGuideOffset) * sa)
            };
        }

        // ==================== 基础数学工具（零 NaN 保护） ====================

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

        /// <summary>将角度 O(1) 归一到 (-PI, PI]，免疫 NaN / Infinity</summary>
        public static float NormalizeAngle(float angle)
        {
            if (float.IsNaN(angle) || float.IsInfinity(angle)) return 0f;
            float a = angle % TwoPi;
            if (a > Mathf.PI) a -= TwoPi;
            else if (a <= -Mathf.PI) a += TwoPi;
            return a;
        }

        public static float AngleDiff(float from, float to)
        {
            return NormalizeAngle(to - from);
        }

        public static float LerpAngle(float from, float to, float maxStep)
        {
            if (float.IsNaN(maxStep) || maxStep <= 0f) return NormalizeAngle(from);
            float diff = AngleDiff(from, to);
            if (Mathf.Abs(diff) <= maxStep) return NormalizeAngle(to);
            return NormalizeAngle(from + (diff >= 0f ? maxStep : -maxStep));
        }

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

        // ==================== 木栅碰撞与安全地形判定 ====================

        /// <summary>检查某世界坐标是否为可安全行进/落脚目标（非深水、非外围高山绝壁；豁免留营/渡口引道/雪谷通路）</summary>
        public static bool IsTraversableTarget(float x, float z)
        {
            if (float.IsNaN(x) || float.IsNaN(z)) return false;
            float lim = SarhuWorld.Half - WorldMargin;
            if (Mathf.Abs(x) > lim || Mathf.Abs(z) > lim) return false;
            if (SarhuTerrainMath.IsDeepWater(x, z)) return false;
            if (SarhuTerrainMath.IsInCampZone(x, z) ||
                SarhuTerrainMath.IsInRiverFord(x, z) ||
                IsInFordApproachCorridor(x, z) ||
                SarhuTerrainMath.IsOnWithdrawalPath(x, z))
            {
                return true;
            }
            return FastSampleSlope(x, z) <= MaxTraversableSlope;
        }

        /// <summary>检测某点是否接触留营木栅弧段（动态基于 PalisadeArcs 实际半径）</summary>
        public static bool IsBlockedByPalisade(float x, float z, float extraMargin = 0f)
        {
            float dx = x - SarhuWorld.CampCenter.x;
            float dz = z - SarhuWorld.CampCenter.y;
            float r = Hypot(dx, dz);
            float checkPad = PalisadeHalfThickness + extraMargin + 2.5f;
            if (r < PalisadeMinRadius - checkPad || r > PalisadeMaxRadius + checkPad) return false;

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
        /// 单兵木栅 + 深水轻碰撞与滑行推出：
        /// 阻止穿栅或落入冰河深水主航道，同时允许沿木栅或河岸切向滑动寻找营口与渡口。
        /// </summary>
        public static Vector2 ResolvePalisadeCollision(
            float x,
            float z,
            float prevX,
            float prevZ,
            float extraMargin = 0.25f)
        {
            Vector2 pos = ClampToWorld(x, z);

            // 1. 木栅径向推出（动态适配 CampRadius = 34f 扩建留营）
            float cx = SarhuWorld.CampCenter.x;
            float cz = SarhuWorld.CampCenter.y;
            float dx = pos.x - cx;
            float dz = pos.y - cz;
            float r = Hypot(dx, dz);
            float checkPad = PalisadeHalfThickness + extraMargin + 3.0f;

            if (r >= PalisadeMinRadius - checkPad && r <= PalisadeMaxRadius + checkPad && r > SafeEps)
            {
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
                        float targetR = pushInside ? arc.radius - thick - 0.08f : arc.radius + thick + 0.08f;
                        float invR = 1f / r;
                        pos = ClampToWorld(cx + dx * invR * targetR, cz + dz * invR * targetR);
                        break;
                    }
                }
            }

            // 2. 深水河道防坠入：推出至原所在岸侧安全岸线
            if (SarhuTerrainMath.IsDeepWater(pos.x, pos.y))
            {
                float riverX = SarhuTerrainMath.SampleRiverCenterX(pos.y);
                float halfW = SarhuTerrainMath.SampleRiverHalfWidth(pos.y);
                float prevRiverX = SarhuTerrainMath.SampleRiverCenterX(prevZ);
                float bankSign = prevX < prevRiverX ? -1f : 1f;
                float safeX = riverX + bankSign * (halfW + 0.6f);
                pos = ClampToWorld(safeX, pos.y);
                if (SarhuTerrainMath.IsDeepWater(pos.x, pos.y))
                {
                    pos = ClampToWorld(prevX, prevZ);
                }
            }

            // 3. 外围高山绝壁柔滑阻挡（豁免留营、渡口引道与雪谷通路，避免卡死在河岸斜坡）
            if (FastIsHighCliff(pos.x, pos.y) &&
                !SarhuTerrainMath.IsInCampZone(pos.x, pos.y) &&
                !IsInFordApproachCorridor(pos.x, pos.y) &&
                !SarhuTerrainMath.IsOnWithdrawalPath(pos.x, pos.y))
            {
                float slope = FastSampleSlope(pos.x, pos.y);
                float prevSlope = FastSampleSlope(prevX, prevZ);
                if (slope > prevSlope)
                {
                    pos = ClampToWorld(prevX, prevZ);
                }
            }

            return pos;
        }

        /// <summary>若槽位或目标点落在木栅实体上，就近微调至栅内或栅外</summary>
        public static Vector2 NudgeOutOfPalisade(float x, float z, float extraMargin = 0.6f)
        {
            Vector2 pos = ClampToWorld(x, z);
            float cx = SarhuWorld.CampCenter.x;
            float cz = SarhuWorld.CampCenter.y;
            float dx = pos.x - cx;
            float dz = pos.y - cz;
            float r = Hypot(dx, dz);
            float checkPad = PalisadeHalfThickness + extraMargin + 3.0f;
            if (r < PalisadeMinRadius - checkPad || r > PalisadeMaxRadius + checkPad || r < SafeEps)
            {
                return pos;
            }

            float angle = Mathf.Atan2(dz, dx);
            float thick = PalisadeHalfThickness + extraMargin;
            PalisadeArc[] arcs = SarhuWorld.PalisadeArcs;

            for (int i = 0; i < arcs.Length; i++)
            {
                PalisadeArc arc = arcs[i];
                if (Mathf.Abs(r - arc.radius) <= thick && IsAngleInArc(angle, arc.startAngle, arc.endAngle, 0.03f))
                {
                    float targetR = r < arc.radius ? arc.radius - thick - 0.5f : arc.radius + thick + 0.5f;
                    float invR = 1f / r;
                    return ClampToWorld(cx + dx * invR * targetR, cz + dz * invR * targetR);
                }
            }
            return pos;
        }

        /// <summary>
        /// 将可能落入木栅、深水主航道或超陡绝壁（slope > 0.85）的目标点/槽位自动微调至安全可行坡面。
        /// </summary>
        public static Vector2 NudgeToSafeTerrain(float x, float z, float extraPalisadeMargin = 0.6f)
        {
            Vector2 p = NudgeOutOfPalisade(x, z, extraPalisadeMargin);

            // 若落入深水主航道，优先推至同侧岸边
            if (SarhuTerrainMath.IsDeepWater(p.x, p.y))
            {
                float riverX = SarhuTerrainMath.SampleRiverCenterX(p.y);
                float halfW = SarhuTerrainMath.SampleRiverHalfWidth(p.y);
                float side = p.x < riverX ? -1f : 1f;
                p = ClampToWorld(riverX + side * (halfW + 3.8f), p.y);
            }

            if (IsTraversableTarget(p.x, p.y) && !IsBlockedByPalisade(p.x, p.y, extraPalisadeMargin * 0.5f))
            {
                return p;
            }

            // 环状多半径搜索最近的可通行安全坡面
            float[] radii = { 3.5f, 7.5f, 13.0f, 20.0f };
            const int dirs = 12;
            for (int ri = 0; ri < radii.Length; ri++)
            {
                float rad = radii[ri];
                for (int di = 0; di < dirs; di++)
                {
                    float ang = (TwoPi * di) / dirs;
                    Vector2 cand = ClampToWorld(p.x + Mathf.Cos(ang) * rad, p.y + Mathf.Sin(ang) * rad);
                    if (IsTraversableTarget(cand.x, cand.y) &&
                        !IsBlockedByPalisade(cand.x, cand.y, extraPalisadeMargin * 0.5f))
                    {
                        return cand;
                    }
                }
            }

            // 兜底：若目标深陷高山群峰，向留营中心或北/南浅滩方向回拉至安全点
            Vector2 fallback = p.x < SarhuTerrainMath.SampleRiverCenterX(p.y)
                ? SarhuWorld.CampCenter
                : SarhuTerrainMath.GetNorthFordCenter();
            for (int step = 1; step <= 6; step++)
            {
                float t = step / 6f;
                Vector2 cand = Vector2.Lerp(p, fallback, t);
                if (IsTraversableTarget(cand.x, cand.y)) return cand;
            }

            return p;
        }

        // ==================== 冰河双渡口 & 木栅缺口综合寻路引导 ====================

        /// <summary>
        /// 营口缺口绕行引导（动态适配扩建留营木栅弧段）。
        /// </summary>
        public static Vector2 SteerAroundPalisade(float fromX, float fromZ, float targetX, float targetZ)
        {
            float cx = SarhuWorld.CampCenter.x;
            float cz = SarhuWorld.CampCenter.y;
            float fromR = Hypot(fromX - cx, fromZ - cz);
            float targetR = Hypot(targetX - cx, targetZ - cz);

            bool fromInside = fromR < PalisadeRingRadius - 0.8f;
            bool targetInside = targetR < PalisadeRingRadius - 0.8f;

            if (fromInside == targetInside)
            {
                float midX = (fromX + targetX) * 0.5f;
                float midZ = (fromZ + targetZ) * 0.5f;
                if (!IsBlockedByPalisade(midX, midZ, 0.9f))
                {
                    return new Vector2(targetX, targetZ);
                }
            }

            bool blocked = false;
            const int samples = 8;
            for (int i = 1; i < samples; i++)
            {
                float t = (float)i / samples;
                float sx = fromX + (targetX - fromX) * t;
                float sz = fromZ + (targetZ - fromZ) * t;
                if (IsBlockedByPalisade(sx, sz, 0.8f))
                {
                    blocked = true;
                    break;
                }
            }
            if (!blocked)
            {
                return new Vector2(targetX, targetZ);
            }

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
            if (distToGate > 5.8f)
            {
                Vector2 entry = fromInside ? bestGate.inner : bestGate.outer;
                float distToEntry = Hypot(entry.x - fromX, entry.y - fromZ);
                return distToEntry > 3.6f ? entry : bestGate.center;
            }

            return fromInside ? bestGate.outer : bestGate.inner;
        }

        /// <summary>
        /// 360x360 雪寒山河综合地形寻路引导：
        /// 1. 若起点到终点连线穿越冰河深水主航道（IsDeepWater），自动在北渡口、南渡口与北山隘口中
        ///    选取总路程最短通道，先引导至渡口近岸，再直穿浅滩渡口登岸；
        /// 2. 过河引导之后叠加留营木栅缺口绕行，杜绝卡死在河岸或木栅外。
        /// </summary>
        public static Vector2 SteerAroundTerrain(float fromX, float fromZ, float targetX, float targetZ)
        {
            Vector2 safeTarget = IsTraversableTarget(targetX, targetZ)
                ? new Vector2(targetX, targetZ)
                : NudgeToSafeTerrain(targetX, targetZ, 0.8f);

            float totalDist = Hypot(safeTarget.x - fromX, safeTarget.y - fromZ);
            if (totalDist < 1.5f) return safeTarget;

            // 自适应连线采样，检测是否穿越深水主航道
            int samples = Math.Max(8, Math.Min(26, (int)(totalDist / 7.5f) + 2));
            bool crossesDeepWater = false;
            for (int i = 1; i < samples; i++)
            {
                float t = (float)i / samples;
                float sx = fromX + (safeTarget.x - fromX) * t;
                float sz = fromZ + (safeTarget.y - fromZ) * t;
                if (SarhuTerrainMath.IsDeepWater(sx, sz))
                {
                    crossesDeepWater = true;
                    break;
                }
            }

            Vector2 nextGoal = safeTarget;

            if (crossesDeepWater)
            {
                Vector2 northFord = SarhuTerrainMath.GetNorthFordCenter();
                Vector2 southFord = SarhuTerrainMath.GetSouthFordCenter();
                Vector2 northPass = SarhuWorld.NorthPassCenter;

                float fromRiverX = SarhuTerrainMath.SampleRiverCenterX(fromZ);
                float targetRiverX = SarhuTerrainMath.SampleRiverCenterX(safeTarget.y);
                bool fromWest = fromX < fromRiverX;
                bool targetWest = safeTarget.x < targetRiverX;

                if (fromWest == targetWest)
                {
                    // 起终点在河道同侧，仅因河湾突出擦过深水：将中点外推至同岸安全陆缘，绝不拉回渡口
                    float midZ = (fromZ + safeTarget.y) * 0.5f;
                    float midRiverX = SarhuTerrainMath.SampleRiverCenterX(midZ);
                    float midHalfW = SarhuTerrainMath.SampleRiverHalfWidth(midZ);
                    float bankSign = fromWest ? -1f : 1f;
                    nextGoal = NudgeToSafeTerrain(midRiverX + bankSign * (midHalfW + 12.0f), midZ, 0.8f);
                }
                else
                {
                    float costN = Hypot(northFord.x - fromX, northFord.y - fromZ) +
                                  Hypot(safeTarget.x - northFord.x, safeTarget.y - northFord.y);
                    float costS = Hypot(southFord.x - fromX, southFord.y - fromZ) +
                                  Hypot(safeTarget.x - southFord.x, safeTarget.y - southFord.y);
                    float costP = Hypot(northPass.x - fromX, northPass.y - fromZ) +
                                  Hypot(safeTarget.x - northPass.x, safeTarget.y - northPass.y) + 12f;

                    if (costP < costN && costP < costS)
                    {
                        float distToPass = Hypot(northPass.x - fromX, northPass.y - fromZ);
                        nextGoal = distToPass > 9.0f ? northPass : safeTarget;
                    }
                    else
                    {
                        Vector2 ford = costN <= costS ? northFord : southFord;
                        float fordHalfW = SarhuTerrainMath.SampleRiverHalfWidth(ford.y);
                        float nearSign = fromWest ? -1f : 1f;
                        float farSign = -nearSign;

                        // 近岸集结口与远岸彻底登岸点（单调三段推进，杜绝渡口边来回拉锯）
                        Vector2 nearBank = new Vector2(ford.x + nearSign * (fordHalfW + 6.0f), ford.y);
                        Vector2 farBank = new Vector2(ford.x + farSign * (fordHalfW + 11.0f), ford.y);

                        float dzToFord = Mathf.Abs(fromZ - ford.y);
                        float alongNear = (fromX - ford.x) * nearSign; // >0 在近岸侧，<0 已跨过河心进入远岸侧

                        if (alongNear > fordHalfW + 1.5f && dzToFord > 8.5f)
                        {
                            // 阶段 1：尚在近岸纵深之外，先平行河岸行至渡口近岸入口
                            nextGoal = nearBank;
                        }
                        else if (alongNear > -(fordHalfW + 4.0f))
                        {
                            // 阶段 2：已对准渡口，保持 Z 处于石滩宽带内，径直穿越浅滩直抵远岸登岸点
                            float safeCrossZ = Clamp(fromZ, ford.y - 7.5f, ford.y + 7.5f);
                            nextGoal = new Vector2(farBank.x, Mathf.Lerp(safeCrossZ, ford.y, 0.5f));
                        }
                        else
                        {
                            // 阶段 3：已彻底登岸，直接推进至目标
                            nextGoal = safeTarget;
                        }
                    }
                }
            }

            // 叠加留营木栅缺口绕行引导
            return SteerAroundPalisade(fromX, fromZ, nextGoal.x, nextGoal.y);
        }

        // ==================== 地形移速与编队松散度 ====================

        /// <summary>兼容旧签名重载（默认按明军步兵处理）</summary>
        public static float ComputeTerrainSpeedFactor(
            float x,
            float z,
            float slope,
            bool inForest,
            Faction faction)
        {
            UnitType fallbackType = faction == Faction.Ming ? UnitType.MingSpearman : UnitType.LaterJinArcher;
            return ComputeTerrainSpeedFactor(
                x, z, slope, inForest, SarhuTerrainMath.IsInRiverFord(x, z), faction, fallbackType);
        }

        /// <summary>
        /// 七兵种 × 复杂雪山地形移速系数：
        /// - 骑兵：雪原平地高速机动，密林 0.66x、陡坡最低 0.56x、石滩渡口 0.68x；
        /// - 步兵：渡口 0.78x、陡坡最低 0.56x、林缘后金步兵 0.90x / 明军步兵 0.80x；
        /// - 非林缘非渡口撤离雪谷通路享有轻微提速。
        /// </summary>
        public static float ComputeTerrainSpeedFactor(
            float x,
            float z,
            float slope,
            bool inForest,
            bool inFord,
            Faction faction,
            UnitType unitType)
        {
            float safeSlope = float.IsNaN(slope) ? 0f : slope;
            bool isCavalry = SarhuUnitRules.IsCavalry(unitType);

            if (isCavalry)
            {
                float slopePenalty = Mathf.Max(0f, safeSlope - 0.12f) * 1.55f;
                float slopeFactor = Clamp(1f - slopePenalty, 0.56f, 1.0f);
                float forestFactor = inForest ? 0.66f : 1.0f;
                float fordFactor = inFord ? 0.68f : 1.0f;
                float pathBonus = (!inForest && !inFord && SarhuTerrainMath.IsOnWithdrawalPath(x, z)) ? 1.05f : 1.0f;
                return Clamp(slopeFactor * forestFactor * fordFactor * pathBonus, 0.36f, 1.06f);
            }
            else
            {
                float slopePenalty = Mathf.Max(0f, safeSlope - 0.11f) * 1.30f;
                float slopeFactor = Clamp(1f - slopePenalty, 0.56f, 1.0f);
                float forestFactor = inForest ? (faction == Faction.LaterJin ? 0.90f : 0.80f) : 1.0f;
                float fordFactor = inFord ? 0.78f : 1.0f;
                float pathBonus = (!inForest && !inFord && SarhuTerrainMath.IsOnWithdrawalPath(x, z)) ? 1.06f : 1.0f;
                return Clamp(slopeFactor * forestFactor * fordFactor * pathBonus, 0.42f, 1.08f);
            }
        }

        /// <summary>编队松散度系数（持阵收紧；撤离/林缘/陡坡/动摇自动松散）</summary>
        public static float ComputeFormationLooseness(
            SquadCommand command,
            OrderState orderState,
            float slope,
            bool inForest)
        {
            float factor = 1.0f;
            if (command == SquadCommand.HoldFormation) factor *= 0.86f;
            else if (command == SquadCommand.Withdraw) factor *= 1.12f;

            if (orderState == OrderState.Shaken) factor += 0.12f;
            else if (orderState == OrderState.Wavering) factor += 0.28f;
            else if (orderState == OrderState.Routed) factor += 0.65f;

            if (inForest) factor += 0.16f;
            float safeSlope = float.IsNaN(slope) ? 0f : slope;
            if (safeSlope > 0.22f) factor += Mathf.Min(0.22f, (safeSlope - 0.22f) * 0.85f);

            return Clamp(factor, 0.80f, 2.05f);
        }

        // ==================== 七兵种编队槽位计算 ====================

        /// <summary>
        /// 计算七类步骑兵种槽位并写入可复用缓冲（零 GC）：
        /// - MingCavalry / LaterJinCavalry：宽马间距（col=2.45, row=2.95），守阵2横排，机动/冲锋宽锋面；
        /// - MingShieldGuard：紧凑盾墙横阵（col=1.42, row=1.48）；
        /// - LaterJinHeavyMelee：厚实重步突击阵（col=1.55, row=1.55）；
        /// - MingSpearman（24人）：守阵 8x3 紧密拒骑方阵，撤离 4 列纵队；
        /// - MingMatchlock（16人）：8x2 双排宽列齐射阵；
        /// - LaterJinArcher（18人）：略带弧度的双排散兵阵。
        /// </summary>
        public static void ComputeFormationSlots(in FormationParams p, List<FormationSlot> output)
        {
            output.Clear();
            if (p.count <= 0) return;

            float looseness = ComputeFormationLooseness(p.command, p.orderState, p.slope, p.inForest);
            // 骑兵保底松散度 >= 0.94，严防战马在守阵时相互穿模
            if (SarhuUnitRules.IsCavalry(p.unitType) && looseness < 0.94f)
            {
                looseness = 0.94f;
            }

            int maxCols;
            float baseColSpacing;
            float baseRowSpacing;
            float crescentCurve = 0f;

            switch (p.unitType)
            {
                case UnitType.MingCavalry:
                case UnitType.LaterJinCavalry:
                    baseColSpacing = p.count > 30 ? 2.15f : 2.45f;
                    baseRowSpacing = p.count > 30 ? 2.55f : 2.95f;
                    if (p.command == SquadCommand.Withdraw)
                    {
                        maxCols = p.count > 30 ? 6 : 3;
                    }
                    else if (p.command == SquadCommand.HoldFormation)
                    {
                        maxCols = p.count > 30
                            ? Mathf.Clamp(Mathf.RoundToInt(Mathf.Sqrt(p.count * 2.6f)), 10, 16)
                            : Math.Max(1, (p.count + 1) / 2);
                    }
                    else
                    {
                        maxCols = p.count > 30
                            ? Mathf.Clamp(Mathf.RoundToInt(Mathf.Sqrt(p.count * 2.4f)), 10, 15)
                            : (p.count >= 14 ? 8 : Math.Min(7, p.count));
                        crescentCurve = 0.05f;
                    }
                    break;

                case UnitType.MingShieldGuard:
                    baseColSpacing = p.count > 35 ? 1.24f : 1.42f;
                    baseRowSpacing = p.count > 35 ? 1.30f : 1.48f;
                    if (p.command == SquadCommand.Withdraw)
                    {
                        maxCols = p.count > 35 ? 8 : 4;
                    }
                    else
                    {
                        maxCols = p.count > 35
                            ? Mathf.Clamp(Mathf.RoundToInt(Mathf.Sqrt(p.count * 3.4f)), 14, 22)
                            : Math.Min(10, p.count);
                    }
                    break;

                case UnitType.LaterJinHeavyMelee:
                    baseColSpacing = p.count > 35 ? 1.32f : 1.55f;
                    baseRowSpacing = p.count > 35 ? 1.34f : 1.55f;
                    maxCols = p.command == SquadCommand.Withdraw
                        ? (p.count > 35 ? 8 : 4)
                        : (p.count > 35 ? Mathf.Clamp(Mathf.RoundToInt(Mathf.Sqrt(p.count * 2.8f)), 12, 18) : Math.Min(6, p.count));
                    break;

                case UnitType.MingSpearman:
                    baseColSpacing = p.count > 35 ? 1.25f : 1.48f;
                    baseRowSpacing = p.count > 35 ? 1.28f : 1.45f;
                    if (p.command == SquadCommand.Withdraw)
                    {
                        maxCols = p.count > 35 ? 8 : 4;
                    }
                    else
                    {
                        maxCols = p.count > 35
                            ? Mathf.Clamp(Mathf.RoundToInt(Mathf.Sqrt(p.count * 3.2f)), 14, 22)
                            : (p.count >= 18 ? 8 : Math.Min(7, p.count));
                    }
                    break;

                case UnitType.MingMatchlock:
                    baseColSpacing = p.count > 35 ? 1.42f : 1.88f;
                    baseRowSpacing = p.count > 35 ? 1.44f : 1.72f;
                    if (p.command == SquadCommand.Withdraw)
                    {
                        maxCols = p.count > 35 ? 8 : 4;
                    }
                    else
                    {
                        maxCols = p.count > 35
                            ? Mathf.Clamp(Mathf.RoundToInt(Mathf.Sqrt(p.count * 3.6f)), 15, 22)
                            : Math.Min(8, p.count);
                    }
                    break;

                default: // LaterJinArcher
                    baseColSpacing = p.count > 35 ? 1.45f : 1.80f;
                    baseRowSpacing = p.count > 35 ? 1.46f : 1.72f;
                    maxCols = p.count > 35
                        ? Mathf.Clamp(Mathf.RoundToInt(Mathf.Sqrt(p.count * 3.2f)), 14, 20)
                        : (p.count >= 14 ? 9 : Math.Min(8, p.count));
                    crescentCurve = p.count > 35 ? 0.04f : 0.10f;
                    break;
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
                    float curveForward = crescentCurve * (lateralNorm * lateralNorm) * 0.14f;

                    float jLat = SlotJitter(idx, 1) * jitterAmp;
                    float jFwd = SlotJitter(idx, 2) * jitterAmp;

                    float rawX = p.centerX + rightX * (lateralOffset + jLat) + fwdX * (rankForwardOffset + curveForward + jFwd);
                    float rawZ = p.centerZ + rightZ * (lateralOffset + jLat) + fwdZ * (rankForwardOffset + curveForward + jFwd);

                    Vector2 safe = NudgeToSafeTerrain(rawX, rawZ, 0.35f);
                    output.Add(new FormationSlot(safe.x, safe.y, rank, file));
                    idx++;
                }
            }
        }

        public static List<FormationSlot> ComputeFormationSlots(in FormationParams p)
        {
            var list = new List<FormationSlot>(Math.Max(0, p.count));
            ComputeFormationSlots(in p, list);
            return list;
        }

        // ==================== 多队错开移动 & 右键拖拽拉阵型线算子 ====================

        /// <summary>多支编队同时点选移动时自动横向错开目标点，按横向投影排序避免交叉打结</summary>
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

            Vector2 safeDest = NudgeToSafeTerrain(destX, destZ, 1.0f);
            float dx = safeDest.x - avgX;
            float dz = safeDest.y - avgZ;
            float dist = Hypot(dx, dz);
            float facing = explicitFacing.HasValue
                ? NormalizeAngle(explicitFacing.Value)
                : (dist > 0.8f ? SafeAtan2(dx, dz, 1.57f) : 1.57f);

            if (n == 1)
            {
                return new[] { new SquadMoveTarget(safeDest.x, safeDest.y, facing) };
            }

            float rightX = Mathf.Cos(facing);
            float rightZ = -Mathf.Sin(facing);

            int[] orderIndices = SortSquadIndicesByAxis(squadCenters, avgX, avgZ, rightX, rightZ);

            bool onPath = SarhuTerrainMath.IsOnWithdrawalPath(safeDest.x, safeDest.y);
            float lateralStep = onPath ? 10.5f : 15.0f;

            var results = new SquadMoveTarget[n];
            for (int slot = 0; slot < n; slot++)
            {
                float offset = (slot - (n - 1) * 0.5f) * lateralStep;
                Vector2 safe = NudgeToSafeTerrain(safeDest.x + rightX * offset, safeDest.y + rightZ * offset, 1.0f);
                results[orderIndices[slot]] = new SquadMoveTarget(safe.x, safe.y, facing);
            }
            return results;
        }

        /// <summary>
        /// 右键拖拽拉阵型线算子：
        /// - 以 lineEnd - lineStart 为横阵展开轴；
        /// - 前向 facing 与阵型线正交，自动朝向远离编队重心的推进方向（原地拉线默认朝河谷东侧）；
        /// - 按各选中编队在横轴上的投影从左到右稳定排序分配分段槽位，杜绝行军路线交叉打结。
        /// </summary>
        public static SquadMoveTarget[] ComputeLineFormationTargets(
            IReadOnlyList<Vector2> squadCenters,
            Vector2 lineStart,
            Vector2 lineEnd)
        {
            int n = squadCenters != null ? squadCenters.Count : 0;
            if (n == 0) return Array.Empty<SquadMoveTarget>();

            Vector2 startClamped = ClampToWorld(lineStart.x, lineStart.y);
            Vector2 endClamped = ClampToWorld(lineEnd.x, lineEnd.y);

            float lx = endClamped.x - startClamped.x;
            float lz = endClamped.y - startClamped.y;
            float lineLen = Hypot(lx, lz);
            if (lineLen < 2.5f)
            {
                return ComputeMultiSquadTargets(squadCenters, endClamped.x, endClamped.y);
            }

            float avgX = 0f;
            float avgZ = 0f;
            for (int i = 0; i < n; i++)
            {
                avgX += squadCenters[i].x;
                avgZ += squadCenters[i].y;
            }
            avgX /= n;
            avgZ /= n;

            float rightX = lx / lineLen;
            float rightZ = lz / lineLen;

            // Unity XZ 坐标中，facing 对应 fwd=(sin, cos), right=(cos, -sin)，故 fwd=(-rightZ, rightX)
            float fwdX = -rightZ;
            float fwdZ = rightX;

            float midX = (startClamped.x + endClamped.x) * 0.5f;
            float midZ = (startClamped.y + endClamped.y) * 0.5f;
            float pushX = midX - avgX;
            float pushZ = midZ - avgZ;
            float pushLen = Hypot(pushX, pushZ);

            // 若推进方向与初始法向相反（或原地拉线时背向东侧河谷），同时翻转前向与左右轴保持正交一致
            bool flipForward;
            if (pushLen > 3.0f)
            {
                flipForward = (fwdX * pushX + fwdZ * pushZ) < 0f;
            }
            else
            {
                // 默认面向河谷东侧 (+X)
                flipForward = fwdX < -0.05f;
            }

            if (flipForward)
            {
                fwdX = -fwdX;
                fwdZ = -fwdZ;
                rightX = -rightX;
                rightZ = -rightZ;
                Vector2 tmp = startClamped;
                startClamped = endClamped;
                endClamped = tmp;
            }

            float facing = SafeAtan2(fwdX, fwdZ, 1.57f);

            if (n == 1)
            {
                Vector2 safeMid = NudgeToSafeTerrain(midX, midZ, 1.0f);
                return new[] { new SquadMoveTarget(safeMid.x, safeMid.y, facing) };
            }

            int[] orderIndices = SortSquadIndicesByAxis(squadCenters, avgX, avgZ, rightX, rightZ);

            // 沿阵型线均匀分段；若拉线偏短则保证最小安全编队间距
            float minSpan = (n - 1) * 11.5f;
            float span = Mathf.Max(lineLen * (float)(n - 1) / n, minSpan);
            float step = span / (n - 1);

            var results = new SquadMoveTarget[n];
            for (int slot = 0; slot < n; slot++)
            {
                float offset = (slot - (n - 1) * 0.5f) * step;
                Vector2 safe = NudgeToSafeTerrain(midX + rightX * offset, midZ + rightZ * offset, 1.0f);
                results[orderIndices[slot]] = new SquadMoveTarget(safe.x, safe.y, facing);
            }
            return results;
        }

        private static int[] SortSquadIndicesByAxis(
            IReadOnlyList<Vector2> squadCenters,
            float originX,
            float originZ,
            float axisX,
            float axisZ)
        {
            int n = squadCenters.Count;
            int[] orderIndices = new int[n];
            float[] projections = new float[n];
            for (int i = 0; i < n; i++)
            {
                orderIndices[i] = i;
                projections[i] = (squadCenters[i].x - originX) * axisX + (squadCenters[i].y - originZ) * axisZ;
            }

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
            return orderIndices;
        }

        // ==================== 避让兜底、堵塞恢复与紧密度 ====================

        /// <summary>向后兼容的直接列表避让（大规模仿真请优先使用 SpatialSeparationGrid）</summary>
        public static Vector2 ComputeSeparationForce(
            in SeparationBody self,
            IReadOnlyList<SeparationBody> all,
            float allyRadius = 1.28f,
            float enemyRadius = 1.05f)
        {
            float fx = 0f;
            float fz = 0f;
            int count = all != null ? all.Count : 0;
            const float cavAlly = 2.15f;
            const float cavEnemy = 1.85f;

            for (int i = 0; i < count; i++)
            {
                SeparationBody other = all[i];
                if (!other.alive || string.Equals(other.id, self.id, StringComparison.Ordinal)) continue;

                bool sameFaction = other.faction == self.faction;
                float minDist;
                if (self.isCavalry && other.isCavalry) minDist = sameFaction ? cavAlly : cavEnemy;
                else if (self.isCavalry || other.isCavalry) minDist = sameFaction ? (cavAlly + allyRadius) * 0.5f : (cavEnemy + enemyRadius) * 0.5f;
                else minDist = sameFaction ? allyRadius : enemyRadius;

                float dx = self.x - other.x;
                float dz = self.z - other.z;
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
                float weight = sameFaction ? 2.6f : (self.inMelee ? 1.55f : 2.1f);

                fx += nx * overlap * weight;
                fz += nz * overlap * weight;

                if (sameFaction && overlap > 0.35f)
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

        public static Vector2 ComputeUnstuckNudge(float dirX, float dirZ, float stuckTimer, float goalDist, int soldierIndex)
        {
            if (stuckTimer > 0.65f && goalDist > 1.8f)
            {
                float sign = (soldierIndex & 1) == 0 ? 1f : -1f;
                return new Vector2(-dirZ * 0.85f * sign, dirX * 0.85f * sign);
            }
            return Vector2.zero;
        }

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
            return Clamp(1f - avgDist / 9.5f, 0.08f, 1.0f);
        }
    }
}
