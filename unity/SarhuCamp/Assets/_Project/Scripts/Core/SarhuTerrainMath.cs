// ============================================================================
// 模块：SarhuTerrainMath（确定性辽东萨尔浒山地形数学函数）
// 职责：提供 140x140 山营高程、坡度、法线与营界/林缘/西南撤离通路判定。
// 设计：渲染网格、道具贴地、士兵双脚贴合与 RTS 寻路共用同一函数，杜绝悬空与陷地。
// ============================================================================
using UnityEngine;

namespace SarhuCamp.Core
{
    /// <summary>
    /// 确定性辽东萨尔浒山留营地形高度与区域采样（渲染地形、道具、寻路与士兵贴地共用）。
    /// 注：尺度与地貌为【合理复原】/【玩法改编】灰盒比例，非实测地理测绘。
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

        public static float SampleHeight(float x, float z)
        {
            float dxCamp = (x - SarhuWorld.CampCenter.x) * 0.92f;
            float dzCamp = (z - SarhuWorld.CampCenter.y) * 1.05f;
            float dCampSq = dxCamp * dxCamp + dzCamp * dzCamp;
            float campPlateau = 6.2f * Mathf.Exp(-dCampSq / (2f * 27f * 27f));
            float flatFactor = Mathf.Exp(-dCampSq / (2f * 14f * 14f));

            float dxNw = (x + 36f) * 0.75f;
            float dzNw = (z + 24f) * 1.1f;
            float ridgeNW = 7.4f * Mathf.Exp(-(dxNw * dxNw + dzNw * dzNw) / (2f * 22f * 22f));

            float dxNe = (x - 34f) * 0.85f;
            float dzNe = (z + 32f) * 0.95f;
            float hillNE = 4.6f * Mathf.Exp(-(dxNe * dxNe + dzNe * dzNe) / (2f * 24f * 24f));

            float valleyDist = Mathf.Max(0f, (x - 28f) * 0.65f + (z - 16f) * 0.55f);
            float valleyDrop = -3.8f * (1f - Mathf.Exp(-(valleyDist * valleyDist) / (2f * 26f * 26f)));

            float dWithdraw = DistToPath(x, z, SarhuWorld.WithdrawalWaypoints);
            float pathBlend = Mathf.Exp(-(dWithdraw * dWithdraw) / (2f * 5.2f * 5.2f));

            float detail = Fbm(x * 0.045f + 3.1f, z * 0.045f - 1.7f) * 1.65f * (1f - 0.55f * flatFactor);
            float micro = Fbm(x * 0.14f - 7.2f, z * 0.14f + 4.4f) * 0.32f * (1f - 0.65f * pathBlend);

            float raw = campPlateau + ridgeNW + hillNE + valleyDrop + detail + micro;
            float smoothTarget = 3.2f + campPlateau * 0.45f;
            return raw * (1f - 0.28f * pathBlend) + smoothTarget * (0.28f * pathBlend);
        }

        public static float SampleSlope(float x, float z)
        {
            const float eps = 0.8f;
            float hx = (SampleHeight(x + eps, z) - SampleHeight(x - eps, z)) / (2f * eps);
            float hz = (SampleHeight(x, z + eps) - SampleHeight(x, z - eps)) / (2f * eps);
            return Mathf.Sqrt(hx * hx + hz * hz);
        }

        public static Vector3 SampleNormal(float x, float z)
        {
            const float eps = 0.6f;
            float hx = (SampleHeight(x + eps, z) - SampleHeight(x - eps, z)) / (2f * eps);
            float hz = (SampleHeight(x, z + eps) - SampleHeight(x, z - eps)) / (2f * eps);
            return new Vector3(-hx, 1f, -hz).normalized;
        }

        public static bool IsInForestZone(float x, float z)
        {
            if (x > 6f && z < -6f && Vector2.Distance(new Vector2(x, z), new Vector2(28f, -26f)) < 30f)
                return true;
            if (x > -24f && x < 16f && z < -18f && z > -54f)
                return true;
            float dPath = DistToPath(x, z, SarhuWorld.WithdrawalWaypoints);
            if (x < -28f && z > 18f && dPath > 5.5f && dPath < 19f)
                return true;
            return false;
        }

        public static bool IsInCampZone(float x, float z)
        {
            return Vector2.Distance(new Vector2(x, z), SarhuWorld.CampCenter) <= SarhuWorld.CampRadius;
        }

        public static bool IsOnWithdrawalPath(float x, float z)
        {
            return DistToPath(x, z, SarhuWorld.WithdrawalWaypoints) <= 6.8f
                || Vector2.Distance(new Vector2(x, z), SarhuWorld.EvacCenter) <= SarhuWorld.EvacRadius;
        }
    }
}
