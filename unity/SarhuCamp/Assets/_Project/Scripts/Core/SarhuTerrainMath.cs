// ============================================================================
// 模块：SarhuTerrainMath（360x360 浑河-苏子河交汇、南岸萨尔浒山、北岸界藩山吉林崖真实地理数学模型）
// 职责：依据邮箱史料《萨尔浒之战（西路杜松军）详尽史料考据》，精确构建三大核心真实地理板块：
//       1. 浑河与支流苏子河 Y/T 形两河交汇水道（初春冰消雪融、春潮暴涨、夹杂浮冰、双浅滩渡口）；
//       2. 浑河南岸 · 萨尔浒山高地大营 (-68, 92) + 河西岸抚顺来路滞留重车营 (-58, -48)；
//       3. 苏子河北/东岸 · 界藩山吉林崖险要高崖 (132, -64) 与崖下杜松千人先锋列阵开阔台地 (48, -14)。
// 依据：ADR-021（1619-04-14 万历四十七年三月初一西路杜松军真实地理方位）。
// ============================================================================
using UnityEngine;

namespace SarhuCamp.Core
{
    /// <summary>
    /// 360x360 浑河—苏子河—萨尔浒山—界藩山吉林崖真实地理高度与水系采样（ADR-021）。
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

        // ==================== 浑河—苏子河 Y/T 形两河交汇水系与双渡口 ====================

        /// <summary>
        /// 贯通南北的主河道（北段为浑河主渡口段，南段为支流苏子河汇入段，中心位于 x ≈ -12m .. +4m）
        /// </summary>
        public static float SampleRiverCenterX(float z)
        {
            return -10f + 14f * Mathf.Sin(z * 0.0175f + 0.35f) + 6f * Mathf.Cos(z * 0.038f - 0.6f);
        }

        public static float SampleRiverHalfWidth(float z)
        {
            float baseW = 13.5f + 2.2f * Mathf.Sin(z * 0.029f);
            if (z < -124f)
            {
                float narrowT = SmoothStep(-124f, -160f, z);
                baseW = Mathf.Lerp(baseW, 6.0f, narrowT);
            }
            return baseW;
        }

        /// <summary>
        /// 浑河向西流往抚顺方向的西支主干河道（仅在主河道以西 x &lt;= SampleRiverCenterX(z) 存在，分隔西北抚顺来路与西南萨尔浒山南岸）
        /// </summary>
        public static float SampleHunWestRiverCenterZ(float x)
        {
            return SarhuWorld.HunWestRiverZ + 9.5f * Mathf.Sin(x * 0.024f + 0.4f);
        }

        public static float SampleHunWestRiverHalfWidth(float x)
        {
            return 11.5f + 1.8f * Mathf.Cos(x * 0.032f);
        }

        /// <summary>距浑河西流主干道的有符号距离（仅在主河道以西有效）</summary>
        public static float SampleHunWestBranchSignedDist(float x, float z)
        {
            float mainCenterX = SampleRiverCenterX(z);
            if (x > mainCenterX + 4f) return 999f;
            float westBranchDist = Mathf.Abs(z - SampleHunWestRiverCenterZ(x)) - SampleHunWestRiverHalfWidth(x);
            // 在交汇口平滑融合
            float joinFade = SmoothStep(mainCenterX + 4f, mainCenterX - 6f, x);
            return Mathf.Lerp(999f, westBranchDist, joinFade);
        }

        public static Vector2 GetNorthFordCenter()
        {
            return new Vector2(SampleRiverCenterX(SarhuWorld.NorthFordZ), SarhuWorld.NorthFordZ);
        }

        public static Vector2 GetSouthFordCenter()
        {
            return new Vector2(SampleRiverCenterX(SarhuWorld.SouthFordZ), SarhuWorld.SouthFordZ);
        }

        /// <summary>距浑河—苏子河水系岸线的综合有符号距离（小于 0 位于河道水面内，大于 0 位于陆岸）</summary>
        public static float SampleRiverSignedDist(float x, float z)
        {
            float mainDist = Mathf.Abs(x - SampleRiverCenterX(z)) - SampleRiverHalfWidth(z);
            float westDist = SampleHunWestBranchSignedDist(x, z);
            return Mathf.Min(mainDist, westDist);
        }

        public static bool IsInRiverFord(float x, float z)
        {
            float mainBankDist = Mathf.Abs(x - SampleRiverCenterX(z)) - SampleRiverHalfWidth(z);
            if (mainBankDist <= 5.5f)
            {
                if (Mathf.Abs(z - SarhuWorld.NorthFordZ) <= SarhuWorld.NorthFordHalfLen ||
                    Mathf.Abs(z - SarhuWorld.SouthFordZ) <= SarhuWorld.SouthFordHalfLen)
                {
                    return true;
                }
            }
            // 西岸浑河西支也有一处南下萨尔浒山的西浅滩 (x ≈ -64)
            if (Mathf.Abs(x - (-64f)) <= 12f && SampleHunWestBranchSignedDist(x, z) <= 4.0f)
            {
                return true;
            }
            return false;
        }

        public static bool IsDeepWater(float x, float z)
        {
            if (z <= -134f) return false;
            float mainHalfW = SampleRiverHalfWidth(z);
            float mainDx = Mathf.Abs(x - SampleRiverCenterX(z));
            bool inMainDeep = mainDx < (mainHalfW - 1.8f);

            bool inWestDeep = SampleHunWestBranchSignedDist(x, z) < -1.8f;
            if (!inMainDeep && !inWestDeep) return false;

            return !IsInRiverFord(x, z);
        }

        public static bool IsOnJilinCliff(float x, float z)
        {
            float dx = x - SarhuWorld.JilinCliffCenter.x;
            float dz = z - SarhuWorld.JilinCliffCenter.y;
            return (dx * dx + dz * dz) <= (SarhuWorld.JilinCliffRadius * SarhuWorld.JilinCliffRadius);
        }

        // ==================== 721x721 (0.5m 精度) 静态预计算高程/法线/坡度 LUT ====================
        private const int LutSize = 721;
        private const float LutMin = -180f;
        private const float LutStep = 0.5f;
        private const float LutInvStep = 2.0f;
        private static readonly float[] HeightLut = new float[LutSize * LutSize];
        private static readonly Vector3[] NormalLut = new Vector3[LutSize * LutSize];
        private static readonly float[] SlopeLut = new float[LutSize * LutSize];
        private static bool _lutReady;

        private static void EnsureLut()
        {
            if (_lutReady) return;
            for (int iz = 0; iz < LutSize; iz++)
            {
                float z = LutMin + iz * LutStep;
                int rowOffset = iz * LutSize;
                for (int ix = 0; ix < LutSize; ix++)
                {
                    float x = LutMin + ix * LutStep;
                    HeightLut[rowOffset + ix] = SampleHeightProcedural(x, z);
                }
            }
            for (int iz = 0; iz < LutSize; iz++)
            {
                int izD = iz > 0 ? iz - 1 : 0;
                int izU = iz < LutSize - 1 ? iz + 1 : LutSize - 1;
                int row = iz * LutSize;
                int rowD = izD * LutSize;
                int rowU = izU * LutSize;
                for (int ix = 0; ix < LutSize; ix++)
                {
                    int ixL = ix > 0 ? ix - 1 : 0;
                    int ixR = ix < LutSize - 1 ? ix + 1 : LutSize - 1;
                    float hL = HeightLut[row + ixL];
                    float hR = HeightLut[row + ixR];
                    float hD = HeightLut[rowD + ix];
                    float hU = HeightLut[rowU + ix];
                    Vector3 n = new Vector3(hL - hR, 2f * LutStep, hD - hU);
                    NormalLut[row + ix] = n.normalized;
                    float gx = (hR - hL) * (0.5f * LutInvStep);
                    float gz = (hU - hD) * (0.5f * LutInvStep);
                    SlopeLut[row + ix] = Mathf.Sqrt(gx * gx + gz * gz);
                }
            }
            _lutReady = true;
        }

        public static float SampleHeight(float x, float z)
        {
            if (!_lutReady) EnsureLut();
            float fx = (x - LutMin) * LutInvStep;
            float fz = (z - LutMin) * LutInvStep;
            int ix = (int)fx;
            int iz = (int)fz;
            if (ix < 0) { ix = 0; fx = 0f; }
            else if (ix >= LutSize - 1) { ix = LutSize - 2; fx = 1f; }
            else { fx -= ix; }

            if (iz < 0) { iz = 0; fz = 0f; }
            else if (iz >= LutSize - 1) { iz = LutSize - 2; fz = 1f; }
            else { fz -= iz; }

            int idx00 = iz * LutSize + ix;
            int idx10 = idx00 + LutSize;
            float h0 = HeightLut[idx00] + (HeightLut[idx00 + 1] - HeightLut[idx00]) * fx;
            float h1 = HeightLut[idx10] + (HeightLut[idx10 + 1] - HeightLut[idx10]) * fx;
            return h0 + (h1 - h0) * fz;
        }

        // ==================== 三大核心真实地理板块主高程场 ====================

        private static float SampleHeightProcedural(float x, float z)
        {
            // 板块 1：浑河南岸 · 萨尔浒山高地大营 (-68, 92) —— 南岸巍峨山营高台 (+15.5m)
            float dxCamp = x - SarhuWorld.CampCenter.x;
            float dzCamp = z - SarhuWorld.CampCenter.y;
            float dCampSq = dxCamp * dxCamp + dzCamp * dzCamp;
            float sarhuMtnPlateau = 15.2f * Mathf.Exp(-dCampSq / (2f * 44f * 44f));
            float sarhuMtnFlat = Mathf.Exp(-dCampSq / (2f * 24f * 24f));
            float sarhuSouthRidge = GaussianHill(x, z, -88f, 138f, 52f, 34f, 28f);

            // 板块 2：河西岸抚顺来路 · 滞留重车营缓坡台地 (-58, -48) (+6.8m)
            float westApproach = GaussianHill(x, z, -64f, -52f, 44f, 38f, 5.2f);

            // 板块 3：苏子河北/东岸 · 杜松千人先锋列阵开阔台地 (48, -14) (+6.2m 缓坦战阵高台)
            float dxVan = x - SarhuWorld.VanguardCenter.x;
            float dzVan = z - SarhuWorld.VanguardCenter.y;
            float dVanSq = dxVan * dxVan + dzVan * dzVan;
            float vanguardTerrace = 4.6f * Mathf.Exp(-dVanSq / (2f * 58f * 54f));
            float vanguardFlat = Mathf.Exp(-dVanSq / (2f * 44f * 42f));

            // 板块 4：苏子河东北岸 · 界藩山吉林崖险要高地 (132, -64) —— 铁背山陡峭崖顶要塞 (+34m~+42m)
            float jilinCliffMain = GaussianHill(x, z, SarhuWorld.JilinCliffCenter.x, SarhuWorld.JilinCliffCenter.y, 44f, 42f, 33f);
            float jilinCliffSpur = GaussianHill(x, z, 118f, -18f, 32f, 34f, 18f);
            float jilinEastRidge = GaussianHill(x, z, 152f, -108f, 42f, 40f, 36f);

            // 外围辽东群山环抱（铁背山北岭、苏子河东南谷岭、浑河西岭）
            float ridgeNW = GaussianHill(x, z, -142f, -124f, 46f, 42f, 31f);
            float ridgeN = GaussianHill(x, z, -52f, -146f, 46f, 34f, 29f);
            float ridgeNE = GaussianHill(x, z, 72f, -144f, 44f, 36f, 32f);
            float eastSouthRidge = GaussianHill(x, z, 142f, 78f, 42f, 46f, 28f);
            float southEastPass = GaussianHill(x, z, 96f, 144f, 44f, 36f, 30f);

            float mountainMass = sarhuSouthRidge + jilinCliffMain + jilinCliffSpur + jilinEastRidge +
                                 ridgeNW + ridgeN + ridgeNE + eastSouthRidge + southEastPass;

            float ridgeGain = Mathf.Clamp01((mountainMass - 4f) / 15f);
            float ridgeDetail = RidgedFbm(x * 0.025f + 1.4f, z * 0.025f - 2.3f) * (2.4f + mountainMass * 0.23f);

            // 北山口通道
            float dNorthPassSq = (x - SarhuWorld.NorthPassCenter.x) * (x - SarhuWorld.NorthPassCenter.x) * 0.55f +
                                 (z - SarhuWorld.NorthPassCenter.y) * (z - SarhuWorld.NorthPassCenter.y);
            float northPassClear = Mathf.Exp(-dNorthPassSq / (2f * 26f * 26f));

            float macroUndul = Fbm(x * 0.019f + 4.2f, z * 0.019f - 3.1f) * 2.8f * (1f - 0.72f * vanguardFlat) * (1f - 0.68f * sarhuMtnFlat);
            float microDetail = Fbm(x * 0.085f - 2.8f, z * 0.085f + 5.7f) * 0.45f * (1f - 0.75f * vanguardFlat);

            float landY = 2.6f + sarhuMtnPlateau + westApproach + vanguardTerrace +
                          mountainMass * (1f - 0.55f * northPassClear) +
                          ridgeDetail * ridgeGain +
                          macroUndul + microDetail;

            // 萨尔浒山南岸大营顶部平台 (~14.8m)
            landY = Mathf.Lerp(landY, 14.8f, sarhuMtnFlat * 0.76f);
            // 界藩山脚杜松千人先锋列阵开阔台地 (~6.4m-8.2m，平坦开阔便于千人军阵展开交战)
            landY = Mathf.Lerp(landY, 6.8f, vanguardFlat * 0.65f);

            // ==================== 浑河—苏子河主河道与西支河道下切 ====================
            float riverCenter = SampleRiverCenterX(z);
            float halfW = SampleRiverHalfWidth(z);
            float distMainRiver = Mathf.Abs(x - riverCenter);

            float fordN = Mathf.Exp(-Mathf.Pow((z - SarhuWorld.NorthFordZ) / (SarhuWorld.NorthFordHalfLen * 0.98f), 2f));
            float fordS = Mathf.Exp(-Mathf.Pow((z - SarhuWorld.SouthFordZ) / (SarhuWorld.SouthFordHalfLen * 0.98f), 2f));
            float northHeadwaters = SmoothStep(-122f, -154f, z);
            float fordFactor = Mathf.Clamp01(Mathf.Max(Mathf.Max(fordN, fordS), northHeadwaters * 0.85f));

            float outerBankWidth = halfW + Mathf.Lerp(10.5f, 17.5f, fordFactor);
            if (distMainRiver < outerBankWidth)
            {
                float deepBedY = SarhuWorld.WaterLevel - 3.2f;
                float fordBedY = SarhuWorld.WaterLevel + 0.04f +
                                  SmoothNoise(x * 0.55f + 3.1f, z * 0.55f - 1.7f) * 0.20f;
                float targetBedY = Mathf.Lerp(deepBedY, fordBedY, fordFactor);

                if (distMainRiver <= halfW)
                {
                    float inChannelT = SmoothStep(Mathf.Max(1f, halfW - 3.8f), halfW, distMainRiver);
                    float bankEdgeY = Mathf.Lerp(SarhuWorld.WaterLevel - 0.35f, SarhuWorld.WaterLevel + 0.32f, fordFactor);
                    landY = Mathf.Lerp(targetBedY, bankEdgeY, inChannelT);
                }
                else
                {
                    float bankSlopeT = SmoothStep(halfW, outerBankWidth, distMainRiver);
                    float bankEdgeY = Mathf.Lerp(SarhuWorld.WaterLevel - 0.35f, SarhuWorld.WaterLevel + 0.32f, fordFactor);
                    landY = Mathf.Lerp(bankEdgeY, landY, bankSlopeT);
                }
            }

            // 浑河西流主干道下切（分隔河西北岸与南岸萨尔浒山）
            if (x < riverCenter + 8f)
            {
                float westCenterZ = SampleHunWestRiverCenterZ(x);
                float westHalfW = SampleHunWestRiverHalfWidth(x);
                float distWest = Mathf.Abs(z - westCenterZ);
                float westFord = Mathf.Exp(-Mathf.Pow((x - (-64f)) / 12f, 2f));
                float westOuterW = westHalfW + Mathf.Lerp(9.5f, 15.0f, westFord);
                float joinBlend = SmoothStep(riverCenter + 8f, riverCenter - 8f, x);

                if (distWest < westOuterW && joinBlend > 0.001f)
                {
                    float deepBedY = SarhuWorld.WaterLevel - 2.9f;
                    float fordBedY = SarhuWorld.WaterLevel + 0.02f;
                    float targetBedY = Mathf.Lerp(deepBedY, fordBedY, westFord);
                    float westY;
                    if (distWest <= westHalfW)
                    {
                        float inChannelT = SmoothStep(Mathf.Max(1f, westHalfW - 3.2f), westHalfW, distWest);
                        float bankEdgeY = Mathf.Lerp(SarhuWorld.WaterLevel - 0.32f, SarhuWorld.WaterLevel + 0.28f, westFord);
                        westY = Mathf.Lerp(targetBedY, bankEdgeY, inChannelT);
                    }
                    else
                    {
                        float bankSlopeT = SmoothStep(westHalfW, westOuterW, distWest);
                        float bankEdgeY = Mathf.Lerp(SarhuWorld.WaterLevel - 0.32f, SarhuWorld.WaterLevel + 0.28f, westFord);
                        westY = Mathf.Lerp(bankEdgeY, landY, bankSlopeT);
                    }
                    landY = Mathf.Lerp(landY, Mathf.Min(landY, westY), joinBlend);
                }
            }

            return landY;
        }

        public static Vector3 SampleNormal(float x, float z)
        {
            if (!_lutReady) EnsureLut();
            int ix = Mathf.Clamp(Mathf.RoundToInt((x - LutMin) * LutInvStep), 0, LutSize - 1);
            int iz = Mathf.Clamp(Mathf.RoundToInt((z - LutMin) * LutInvStep), 0, LutSize - 1);
            return NormalLut[iz * LutSize + ix];
        }

        /// <summary>水平梯度模长 |∇h|（0 = 平地，&gt;0.82 = 绝壁不可通行）</summary>
        public static float SampleSlope(float x, float z)
        {
            if (!_lutReady) EnsureLut();
            int ix = Mathf.Clamp(Mathf.RoundToInt((x - LutMin) * LutInvStep), 0, LutSize - 1);
            int iz = Mathf.Clamp(Mathf.RoundToInt((z - LutMin) * LutInvStep), 0, LutSize - 1);
            return SlopeLut[iz * LutSize + ix];
        }

        /// <summary>
        /// 初春三月初一（4月14日）残雪与融雪泥地分布（0 = 裸岩/融雪春泥滩涂，1 = 山坡覆雪）
        /// </summary>
        public static float SampleSnowWeight(float x, float z) => SampleSnowMask(x, z);

        public static float SampleSnowMask(float x, float z)
        {
            float y = SampleHeight(x, z);
            float slope = SampleSlope(x, z);
            float riverDist = SampleRiverSignedDist(x, z);

            if (riverDist < 2.2f) return 0f;

            float rockExpose = SmoothStep(0.42f, 0.76f, slope);
            float elevFactor = SmoothStep(SarhuWorld.WaterLevel + 1.2f, 9.5f, y);
            float driftNoise = SmoothNoise(x * 0.045f + 7.3f, z * 0.045f - 4.1f);
            float snow = Mathf.Clamp01(0.45f + elevFactor * 0.42f + (driftNoise - 0.5f) * 0.25f) * (1f - rockExpose * 0.85f);

            // 南岸萨尔浒山大营与北岸千人先锋列阵台地因大军践踏露出初春冻土与泥泞草地
            float dCamp = Vector2.Distance(new Vector2(x, z), SarhuWorld.CampCenter);
            if (dCamp < SarhuWorld.CampRadius * 1.15f)
            {
                float campMud = (1f - SmoothStep(10f, SarhuWorld.CampRadius * 0.92f, dCamp)) * 0.76f;
                snow *= (1f - campMud);
            }

            float dVan = Vector2.Distance(new Vector2(x, z), SarhuWorld.VanguardCenter);
            if (dVan < 56f)
            {
                float vanMud = (1f - SmoothStep(16f, 52f, dVan)) * 0.58f;
                snow *= (1f - vanMud);
            }

            return Mathf.Clamp01(snow);
        }

        // ==================== 战区语义区域判定 ====================

        public static bool IsInForest(float x, float z)
        {
            if (SampleRiverSignedDist(x, z) < 7.0f) return false;

            float dCamp = Vector2.Distance(new Vector2(x, z), SarhuWorld.CampCenter);
            if (dCamp < SarhuWorld.CampRadius + 10f) return false;

            float dVan = Vector2.Distance(new Vector2(x, z), SarhuWorld.VanguardCenter);
            if (dVan < 44f) return false;

            float dWagon = Vector2.Distance(new Vector2(x, z), SarhuWorld.StrandedWagonsCenter);
            if (dWagon < 22f) return false;

            float n = Fbm(x * 0.032f + 1.9f, z * 0.032f - 2.4f);
            bool outerRing = Mathf.Abs(x) > 102f || Mathf.Abs(z) > 106f;
            bool jilinSlopeWoods = x > 82f && z > -115f && z < 75f && n > -0.10f;
            bool southBankWoods = x < -25f && z > 42f && dCamp > SarhuWorld.CampRadius + 10f && n > -0.06f;

            return (outerRing && n > -0.20f) || jilinSlopeWoods || southBankWoods;
        }

        public static bool IsInForestZone(float x, float z) => IsInForest(x, z);

        public static bool IsInCampZone(float x, float z) => IsInCamp(x, z);

        public static bool IsInCamp(float x, float z)
        {
            float dx = x - SarhuWorld.CampCenter.x;
            float dz = z - SarhuWorld.CampCenter.y;
            return (dx * dx + dz * dz) <= (SarhuWorld.CampRadius * SarhuWorld.CampRadius);
        }

        public static bool IsOnWithdrawalPath(float x, float z)
        {
            return DistToPath(x, z, SarhuWorld.WithdrawalWaypoints) <= 10.5f;
        }

        /// <summary>
        /// 保证坐标落于可通行陆地或双浅滩渡口（自动推离深水禁区与悬崖边界）
        /// </summary>
        public static Vector2 ClampToPlayableTerrain(float x, float z, float margin = 12f)
        {
            float half = SarhuWorld.Half - margin;
            float cx = Mathf.Clamp(x, -half, half);
            float cz = Mathf.Clamp(z, -half, half);

            if (IsDeepWater(cx, cz))
            {
                float rCenter = SampleRiverCenterX(cz);
                float rHalf = SampleRiverHalfWidth(cz) + 3.2f;
                float mainDx = Mathf.Abs(cx - rCenter);
                if (mainDx < rHalf)
                {
                    cx = cx < rCenter ? (rCenter - rHalf) : (rCenter + rHalf);
                }
                else
                {
                    float wCenter = SampleHunWestRiverCenterZ(cx);
                    float wHalf = SampleHunWestRiverHalfWidth(cx) + 3.2f;
                    cz = cz < wCenter ? (wCenter - wHalf) : (wCenter + wHalf);
                }
            }
            return new Vector2(cx, cz);
        }
    }
}
