// ============================================================================
// 模块：SarhuTerrainMath（360x360 雪寒崇山冰河峡谷确定性地形数学函数）
// 职责：提供辽东崇山脊线高程、半封冻蜿蜒冰河河道与南北双浅滩渡口、雪线分布、
//       陡坡禁行判定、林缘与西南峡谷撤离通路判定，供地形网格、AI、寻路与落足共用。
// 依据：ADR-020（雪寒冰河属【审美复原变体/玩法改编】，非现代水库，深水主航道禁行）。
// ============================================================================
using UnityEngine;

namespace SarhuCamp.Core
{
    /// <summary>
    /// 360x360 辽东雪寒崇山冰河大战场确定性高度与地貌采样（ADR-020）。
    /// 所有渲染网格、冰河、树岩、部队落足与寻路共用此函数，杜绝悬空与穿地。
    /// </summary>
    public static class SarhuTerrainMath
    {
        private static float Hash2(float ix, float iz)
        {
            double s = System.Math.Sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
            return (float)(s - System.Math.Floor(s));
        }

        private static float SmoothNoise(float x, float z)
        {
            float ix = Mathf.Floor(x);
            float iz = Mathf.Floor(z);
            float fx = x - ix;
            float fz = z - iz;
            float ux = fx * fx * (3f - 2f * fx);
            float uz = fz * fz * (3f - 2f * fz);

            float a = Hash2(ix, iz);
            float b = Hash2(ix + 1f, iz);
            float c = Hash2(ix, iz + 1f);
            float d = Hash2(ix + 1f, iz + 1f);

            return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
        }

        private static float Fbm(float x, float z)
        {
            float v = 0f;
            float amp = 0.5f;
            float freq = 1f;
            for (int i = 0; i < 4; i++)
            {
                v += amp * (SmoothNoise(x * freq, z * freq) * 2f - 1f);
                freq *= 2.05f;
                amp *= 0.48f;
            }
            return v;
        }

        private static float RidgedFbm(float x, float z)
        {
            float v = 0f;
            float amp = 0.52f;
            float freq = 1f;
            float weight = 1f;
            for (int i = 0; i < 4; i++)
            {
                float n = SmoothNoise(x * freq, z * freq) * 2f - 1f;
                float r = 1f - Mathf.Abs(n);
                r = r * r * weight;
                weight = Mathf.Clamp01(r * 1.45f);
                v += r * amp;
                freq *= 2.08f;
                amp *= 0.50f;
            }
            return v;
        }

        public static float SmoothStep(float a, float b, float x)
        {
            if (Mathf.Abs(b - a) < 1e-5f) return x >= b ? 1f : 0f;
            float t = Mathf.Clamp01((x - a) / (b - a));
            return t * t * (3f - 2f * t);
        }

        private static float GaussianHill(float x, float z, float cx, float cz, float rx, float rz, float height)
        {
            float dx = (x - cx) / rx;
            float dz = (z - cz) / rz;
            return height * Mathf.Exp(-0.5f * (dx * dx + dz * dz));
        }

        public static float DistToPath(float x, float z, Vector2[] pts)
        {
            float best = float.MaxValue;
            for (int i = 0; i < pts.Length - 1; i++)
            {
                Vector2 a = pts[i];
                Vector2 b = pts[i + 1];
                float abx = b.x - a.x;
                float abz = b.y - a.y;
                float lenSq = abx * abx + abz * abz;
                if (lenSq < 1e-6f) lenSq = 1f;
                float t = Mathf.Clamp01(((x - a.x) * abx + (z - a.y) * abz) / lenSq);
                float px = a.x + abx * t;
                float pz = a.y + abz * t;
                float d = Mathf.Sqrt((x - px) * (x - px) + (z - pz) * (z - pz));
                if (d < best) best = d;
            }
            return best;
        }

        // ==================== 冰河曲线与南北浅滩渡口 ====================

        public static float SampleRiverCenterX(float z)
        {
            return 28f + 22f * Mathf.Sin(z * 0.0175f + 0.35f) + 9f * Mathf.Cos(z * 0.038f - 0.6f);
        }

        public static float SampleRiverHalfWidth(float z)
        {
            float baseW = 13.5f + 2.5f * Mathf.Sin(z * 0.029f);
            // 北麓极上游峡谷收窄为岩滩急流
            if (z < -118f)
            {
                float narrowT = SmoothStep(-118f, -155f, z);
                baseW = Mathf.Lerp(baseW, 5.5f, narrowT);
            }
            return baseW;
        }

        public static Vector2 GetNorthFordCenter()
        {
            return new Vector2(SampleRiverCenterX(SarhuWorld.NorthFordZ), SarhuWorld.NorthFordZ);
        }

        public static Vector2 GetSouthFordCenter()
        {
            return new Vector2(SampleRiverCenterX(SarhuWorld.SouthFordZ), SarhuWorld.SouthFordZ);
        }

        /// <summary>距河岸线的有符号距离（小于 0 位于河道水面内，大于 0 位于陆岸）</summary>
        public static float SampleRiverSignedDist(float x, float z)
        {
            return Mathf.Abs(x - SampleRiverCenterX(z)) - SampleRiverHalfWidth(z);
        }

        public static bool IsInRiverFord(float x, float z)
        {
            float bankDist = Mathf.Abs(x - SampleRiverCenterX(z)) - SampleRiverHalfWidth(z);
            if (bankDist > 5.0f) return false;
            return Mathf.Abs(z - SarhuWorld.NorthFordZ) <= SarhuWorld.NorthFordHalfLen ||
                   Mathf.Abs(z - SarhuWorld.SouthFordZ) <= SarhuWorld.SouthFordHalfLen;
        }

        public static bool IsDeepWater(float x, float z)
        {
            if (z <= -130f) return false; // 北端上游狭窄岩脊隘口可涉过
            float halfW = SampleRiverHalfWidth(z);
            float dx = Mathf.Abs(x - SampleRiverCenterX(z));
            if (dx >= halfW - 1.8f) return false;
            return !IsInRiverFord(x, z);
        }

        // ==================== 主高程场 ====================

        public static float SampleHeight(float x, float z)
        {
            // 1. 萨尔浒山扩建留营主高地 (-58, 12) —— 缓平高台便于布阵
            float dxCamp = x - SarhuWorld.CampCenter.x;
            float dzCamp = z - SarhuWorld.CampCenter.y;
            float dCampSq = dxCamp * dxCamp + dzCamp * dzCamp;
            float campPlateau = 13.5f * Mathf.Exp(-dCampSq / (2f * 42f * 42f));
            float campFlat = Mathf.Exp(-dCampSq / (2f * 26f * 26f));

            // 2. 虎头崖中央缓丘 (-14, 14) 与北渡前哨低丘 (-14, -40) —— 保持河西视线通透不挡冰河
            float centralSpur = GaussianHill(x, z, -14f, 14f, 26f, 28f, 6.2f);
            float outpostKnoll = GaussianHill(x, z, -14f, -40f, 22f, 20f, 4.5f);

            // 3. 辽东崇山峻岭外围与战区四周雪峰（挺拔岩脊雪峰 + RidgedFbm 刀削山脊，峰顶清晰显露于天际线）
            float ridgeN = GaussianHill(x, z, -78f, -138f, 44f, 34f, 34f);
            float ridgeNW = GaussianHill(x, z, -148f, -68f, 40f, 44f, 33f);
            float ridgeNE = GaussianHill(x, z, 66f, -142f, 42f, 36f, 31f);

            // 西南撤离峡谷夹峙双峰
            float canyonN = GaussianHill(x, z, -150f, 54f, 34f, 38f, 30f);
            float canyonS = GaussianHill(x, z, -70f, 146f, 38f, 34f, 32f);

            // 浑河东岸连绵崇山与林坡（后金多波主力背靠巍峨雪岭压进）
            float eastNorthPeak = GaussianHill(x, z, 144f, -94f, 42f, 42f, 36f);
            float eastMidPeak = GaussianHill(x, z, 152f, 18f, 38f, 44f, 33f);
            float eastSouthPeak = GaussianHill(x, z, 138f, 132f, 40f, 38f, 35f);
            float eastFoothills =
                GaussianHill(x, z, 84f, -52f, 34f, 36f, 10.5f) +
                GaussianHill(x, z, 90f, 48f, 34f, 36f, 11.0f);

            float mountainMass = ridgeN + ridgeNW + ridgeNE + canyonN + canyonS +
                                 eastNorthPeak + eastMidPeak + eastSouthPeak + eastFoothills;

            // 尖锐山脊纹理放大高差立体感
            float ridgeGain = Mathf.Clamp01((mountainMass - 4f) / 16f);
            float ridgeDetail = RidgedFbm(x * 0.025f + 1.4f, z * 0.025f - 2.3f) * (2.6f + mountainMass * 0.25f);

            // 北山口隘道压平（(-10, -138) 宽阔山坳供第 3 波后金骑兵奇袭南下）
            float dNorthPassSq = (x - SarhuWorld.NorthPassCenter.x) * (x - SarhuWorld.NorthPassCenter.x) * 0.55f +
                                 (z - SarhuWorld.NorthPassCenter.y) * (z - SarhuWorld.NorthPassCenter.y);
            float northPassClear = Mathf.Exp(-dNorthPassSq / (2f * 26f * 26f));

            // 基础中频与高频微起伏
            float macroUndul = Fbm(x * 0.019f + 4.2f, z * 0.019f - 3.1f) * 3.4f * (1f - 0.68f * campFlat);
            float microDetail = Fbm(x * 0.085f - 2.8f, z * 0.085f + 5.7f) * 0.55f * (1f - 0.72f * campFlat);

            float landY = 2.4f + campPlateau + centralSpur + outpostKnoll +
                          mountainMass * (1f - 0.55f * northPassClear) +
                          ridgeDetail * ridgeGain +
                          macroUndul + microDetail;

            // 保留营内核心坦荡布阵高台（~12.5m-14.5m）
            float campTargetY = 13.4f;
            landY = Mathf.Lerp(landY, campTargetY, campFlat * 0.78f);

            // 4. 西南峡谷撤离通路自然下切为稳健谷道
            float dWithdraw = DistToPath(x, z, SarhuWorld.WithdrawalWaypoints);
            float pathMask = Mathf.Exp(-(dWithdraw * dWithdraw) / (2f * 11.5f * 11.5f));
            float withdrawTarget = Mathf.Clamp(landY, 3.8f, 11.8f);
            landY = Mathf.Lerp(landY, withdrawTarget, pathMask * 0.62f);

            // 5. 贯穿南北的半封冻冰河峡谷与两处平缓石滩浅渡
            float riverCenter = SampleRiverCenterX(z);
            float halfW = SampleRiverHalfWidth(z);
            float distRiver = Mathf.Abs(x - riverCenter);

            // 双渡口权重（0 = 深水道, 1 = 露出水面砾石浅滩中心）
            float fordN = Mathf.Exp(-Mathf.Pow((z - SarhuWorld.NorthFordZ) / (SarhuWorld.NorthFordHalfLen * 0.95f), 2f));
            float fordS = Mathf.Exp(-Mathf.Pow((z - SarhuWorld.SouthFordZ) / (SarhuWorld.SouthFordHalfLen * 0.95f), 2f));
            float northHeadwaters = SmoothStep(-118f, -150f, z);
            float fordMask = Mathf.Clamp01(Mathf.Max(Mathf.Max(fordN, fordS), northHeadwaters * 0.85f));

            // 精确两段式宽谷河道剖面：确保 distRiver == halfW（河岸线）精确处于 WaterLevel + 0.08m，两岸 34m 宽缓河谷不挡视线
            float cobbleBar = Fbm(x * 0.24f + 1.7f, z * 0.24f - 2.3f) * 0.10f;
            float fordBedY = SarhuWorld.WaterLevel + 0.06f + cobbleBar;
            float bedDepth = Mathf.Lerp(SarhuWorld.WaterLevel - 3.2f, fordBedY, fordMask);
            float shorelineY = SarhuWorld.WaterLevel + 0.08f;
            float outerBankWidth = halfW + 34f;

            if (distRiver < halfW)
            {
                // 河道内（0..halfW）：由河床平滑抬升至岸线 WaterLevel + 0.08m
                float inChannelT = SmoothStep(Mathf.Max(1f, halfW - 3.8f), halfW, distRiver);
                landY = Mathf.Lerp(bedDepth, shorelineY, inChannelT);
            }
            else if (distRiver < outerBankWidth)
            {
                // 河岸陆坡（halfW..halfW+34m）：由岸线 WaterLevel + 0.08m 自然缓升接回山地高程
                float bankSlopeT = SmoothStep(halfW, outerBankWidth, distRiver);
                landY = Mathf.Lerp(shorelineY, Mathf.Max(shorelineY + 0.4f, landY), bankSlopeT);
            }

            return landY;
        }

        public static float SampleSlope(float x, float z)
        {
            const float eps = 1.2f;
            float hx = (SampleHeight(x + eps, z) - SampleHeight(x - eps, z)) / (2f * eps);
            float hz = (SampleHeight(x, z + eps) - SampleHeight(x, z - eps)) / (2f * eps);
            return Mathf.Sqrt(hx * hx + hz * hz);
        }

        public static Vector3 SampleNormal(float x, float z)
        {
            const float eps = 1.0f;
            float hx = (SampleHeight(x + eps, z) - SampleHeight(x - eps, z)) / (2f * eps);
            float hz = (SampleHeight(x, z + eps) - SampleHeight(x, z - eps)) / (2f * eps);
            return new Vector3(-hx, 1f, -hz).normalized;
        }

        /// <summary>
        /// 采样积雪覆被权重（0 = 裸露暗花岗岩/河床碎石/踩实泥径，1 = 厚实寒地风雪覆被）
        /// </summary>
        public static float SampleSnowWeight(float x, float z)
        {
            float y = SampleHeight(x, z);
            if (y < SarhuWorld.WaterLevel + 0.22f) return 0f;
            if (IsInRiverFord(x, z)) return 0f;
            float riverSigned = SampleRiverSignedDist(x, z);
            if (riverSigned < 1.2f) return 0f;

            float slope = SampleSlope(x, z);
            float rockExpose = SmoothStep(0.45f, 0.78f, slope);

            float drift = Fbm(x * 0.042f - 2.1f, z * 0.042f + 1.9f);
            float elevFactor = SmoothStep(SarhuWorld.WaterLevel + 0.4f, 6.5f, y);
            float baseSnow = Mathf.Clamp01(0.64f + elevFactor * 0.34f + drift * 0.22f);
            // 保留陡坡岩层间约 35% 挂雪条带，避免整座山变黑炭墙
            baseSnow *= (1f - rockExpose * 0.65f);

            // 留营内部踩踏与篝火附近积雪融泥减少
            float dCamp = Vector2.Distance(new Vector2(x, z), SarhuWorld.CampCenter);
            if (dCamp < SarhuWorld.CampRadius * 0.92f)
            {
                float campMud = (1f - SmoothStep(10f, SarhuWorld.CampRadius * 0.92f, dCamp)) * 0.72f;
                baseSnow *= (1f - campMud);
            }

            // 撤离峡谷道与双渡口通道踩实露土石
            float dWithdraw = DistToPath(x, z, SarhuWorld.WithdrawalWaypoints);
            if (dWithdraw < 8.5f)
            {
                baseSnow *= Mathf.Lerp(0.28f, 1f, dWithdraw / 8.5f);
            }

            if (IsInRiverFord(x, z))
            {
                baseSnow *= 0.15f;
            }

            return Mathf.Clamp01(baseSnow);
        }

        public static bool IsImpassableTerrain(float x, float z)
        {
            if (IsDeepWater(x, z)) return true;
            if (IsInCampZone(x, z) || IsInRiverFord(x, z) || IsOnWithdrawalPath(x, z)) return false;
            return SampleSlope(x, z) > 0.88f;
        }

        public static bool IsInForestZone(float x, float z)
        {
            if (IsInCampZone(x, z) || IsInRiverFord(x, z)) return false;
            if (SampleRiverSignedDist(x, z) < 7.5f) return false;
            if (DistToPath(x, z, SarhuWorld.WithdrawalWaypoints) < 10.5f) return false;
            if (SampleSlope(x, z) > 0.68f) return false;

            float riverX = SampleRiverCenterX(z);

            // 1. 冰河东岸针叶雪林带（后金主要遮蔽与伏击林缘）
            if (x > riverX + 20f && x < 118f && z > -105f && z < 115f)
            {
                float clump = Fbm(x * 0.036f + 6.1f, z * 0.036f - 4.2f);
                if (clump > -0.14f) return true;
            }

            // 2. 北渡西北山坡林缘（(-60..-10, -110..-58) 避开正中隘口跑道）
            if (x > -95f && x < riverX - 18f && z > -108f && z < -54f)
            {
                float clumpN = Fbm(x * 0.045f - 1.5f, z * 0.045f + 3.2f);
                if (clumpN > -0.05f) return true;
            }

            // 3. 虎头崖南坡与西南峡谷双侧疏林
            if (x > -155f && x < -42f && z > 48f && z < 155f)
            {
                float dPath = DistToPath(x, z, SarhuWorld.WithdrawalWaypoints);
                if (dPath > 11f && dPath < 36f) return true;
            }

            // 4. 河西中南部沿崖疏林
            if (x > -24f && x < riverX - 16f && z > 22f && z < 98f)
            {
                return true;
            }

            return false;
        }

        public static bool IsInCampZone(float x, float z)
        {
            return Vector2.Distance(new Vector2(x, z), SarhuWorld.CampCenter) <= SarhuWorld.CampRadius;
        }

        public static bool IsOnWithdrawalPath(float x, float z)
        {
            return DistToPath(x, z, SarhuWorld.WithdrawalWaypoints) <= 10.5f
                || Vector2.Distance(new Vector2(x, z), SarhuWorld.EvacCenter) <= SarhuWorld.EvacRadius;
        }
    }
}
