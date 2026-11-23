// ============================================================================
// 模块：SarhuEnvironmentBuilder（M2-Grand 360x360 辽东雪寒崇山冰河大地图建造器）
// 职责：构建冬日雪山清冷天光雾效、220x220 地形网格、蜿蜒半封冻冰河与岸冰/漂流浮冰、
//       扩建萨尔浒留营（9 雪顶帐幕 + 4 篝火 + 4 军旗 + 原木栅拒马，无望楼）、北渡前哨拒马阵、
//       360 株雪林、190 块花岗岩、1400 簇露雪枯草、540m 崇山雪峰环与玩法可读层。
// 依据：ADR-020（雪寒冰河属【审美复原变体/玩法改编】，非现代水库；零废弃 API）。
// ============================================================================
using System;
using System.Collections.Generic;
using SarhuCamp.Core;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace SarhuCamp.Art
{
    /// <summary>
    /// 萨尔浒雪寒大战场动态环境驱动器：
    /// 1) 驱动 4 面暗朱红明军军旗随辽东寒风顶点波动；
    /// 2) 驱动西南峡谷撤离淡金光带 UV 滚动；
    /// 3) 驱动冰河水面波纹向下游 (+Z) 流动；
    /// 4) 驱动 ~44 块冰排浮冰随河道曲率缓缓漂流并避开双浅滩渡口；
    /// 5) 驱动 4 堆营地篝火微弱暖光脉动。
    /// </summary>
    public class SarhuEnvironmentController : MonoBehaviour
    {
        internal struct AnimatedFlag
        {
            public Mesh Mesh;
            public Vector3[] BaseVerts;
            public Vector3[] WorkVerts;
            public float Width;
            public float Phase;
        }

        internal struct DriftingIceFloe
        {
            public Transform Tr;
            public float Z;
            public float LateralRatio; // -0.58 .. +0.58 相对河心半宽偏移
            public float DriftSpeed;
            public float SpinSpeed;
            public float Yaw;
            public float BobPhase;
            public float BaseScaleY;
        }

        internal struct CampfireGlow
        {
            public Transform EmberQuad;
            public Light PointLight;
            public float BaseIntensity;
            public float Phase;
        }

        internal readonly List<AnimatedFlag> Flags = new List<AnimatedFlag>(8);
        internal readonly List<DriftingIceFloe> IceFloes = new List<DriftingIceFloe>(48);
        internal readonly List<CampfireGlow> Campfires = new List<CampfireGlow>(12);

        internal Material WithdrawalRibbonMaterial;
        internal Material IcyRiverMaterial;
        internal MeshCollider TerrainCollider;

        private float _time;
        private float _windSand;
        private float _nightTorch;
        private static readonly int BaseMapStId = Shader.PropertyToID("_BaseMap_ST");

        /// <summary>
        /// 依据 ADR-021 阶段推进实时切换天光与环境雾：
        /// 阶段二/三：初春冰河斜阳 -> 阶段四前半（午后狂风起沙，黄沙蔽日）-> 阶段四后半/阶段五（入夜明兵举火，南岸萨尔浒山大营火光冲天）
        /// </summary>
        public void ApplyStageAtmosphere(int battleStage, float windSandIntensity, float nightTorchIntensity)
        {
            _windSand = Mathf.Clamp01(windSandIntensity);
            _nightTorch = Mathf.Clamp01(nightTorchIntensity);

            Light mainSun = RenderSettings.sun;
            if (mainSun != null)
            {
                Color dayColor = new Color(0.95f, 0.91f, 0.85f);
                Color sandColor = new Color(0.88f, 0.71f, 0.45f);
                Color nightColor = new Color(0.26f, 0.34f, 0.50f);

                Color c = Color.Lerp(dayColor, sandColor, _windSand);
                c = Color.Lerp(c, nightColor, _nightTorch * 0.85f);
                mainSun.color = c;
                mainSun.intensity = Mathf.Lerp(Mathf.Lerp(2.15f, 1.55f, _windSand), 0.62f, _nightTorch);
            }

            Color skyDay = new Color(0.55f, 0.64f, 0.76f);
            Color skySand = new Color(0.68f, 0.57f, 0.40f);
            Color skyNight = new Color(0.15f, 0.19f, 0.28f);
            RenderSettings.ambientSkyColor = Color.Lerp(Color.Lerp(skyDay, skySand, _windSand), skyNight, _nightTorch);

            Color eqDay = new Color(0.46f, 0.51f, 0.58f);
            Color eqSand = new Color(0.58f, 0.48f, 0.34f);
            Color eqNight = new Color(0.18f, 0.16f, 0.20f);
            RenderSettings.ambientEquatorColor = Color.Lerp(Color.Lerp(eqDay, eqSand, _windSand), eqNight, _nightTorch);

            Color fogDay = new Color(0.70f, 0.76f, 0.82f);
            Color fogSand = new Color(0.75f, 0.63f, 0.44f);
            Color fogNight = new Color(0.14f, 0.16f, 0.22f);
            RenderSettings.fogColor = Color.Lerp(Color.Lerp(fogDay, fogSand, _windSand), fogNight, _nightTorch);
            RenderSettings.fogDensity = Mathf.Lerp(Mathf.Lerp(0.0020f, 0.0042f, _windSand), 0.0032f, _nightTorch);
        }

        private void Update()
        {
            float dt = Mathf.Clamp(Time.deltaTime, 0f, 0.05f);
            _time += dt;

            // 1. 西南撤离淡金光带 UV 向西南出口平滑流动
            if (WithdrawalRibbonMaterial != null)
            {
                float offsetV = -_time * 0.55f;
                WithdrawalRibbonMaterial.SetVector(BaseMapStId, new Vector4(1f, 9.5f, 0f, offsetV));
            }

            // 2. 蜿蜒冰河水面波纹向南 (+Z) 流动
            if (IcyRiverMaterial != null)
            {
                float flowV = -_time * 0.24f;
                IcyRiverMaterial.SetVector(BaseMapStId, new Vector4(3.2f, 28f, Mathf.Sin(_time * 0.15f) * 0.04f, flowV));
            }

            // 3. 漂流浮冰顺河道曲率缓行并在南北双浅滩渡口平滑沉隐让路
            for (int i = 0; i < IceFloes.Count; i++)
            {
                DriftingIceFloe floe = IceFloes[i];
                if (floe.Tr == null) continue;

                floe.Z += floe.DriftSpeed * dt;
                if (floe.Z > 176f) floe.Z = -122f;
                floe.Yaw += floe.SpinSpeed * dt;

                float centerX = SarhuTerrainMath.SampleRiverCenterX(floe.Z);
                float halfW = SarhuTerrainMath.SampleRiverHalfWidth(floe.Z);
                float wx = centerX + floe.LateralRatio * Mathf.Max(2.5f, halfW - 3.6f);

                // 在北渡(-55)和南渡(52)浅滩处缓缓下潜隐没，绝不穿插浅滩涉渡部队
                float dNorth = Mathf.Abs(floe.Z - SarhuWorld.NorthFordZ);
                float dSouth = Mathf.Abs(floe.Z - SarhuWorld.SouthFordZ);
                float fordHide = Mathf.Min(
                    SarhuTerrainMath.SmoothStep(SarhuWorld.NorthFordHalfLen - 1f, SarhuWorld.NorthFordHalfLen + 7f, dNorth),
                    SarhuTerrainMath.SmoothStep(SarhuWorld.SouthFordHalfLen - 1f, SarhuWorld.SouthFordHalfLen + 7f, dSouth));

                float bob = Mathf.Sin(_time * 1.4f + floe.BobPhase) * 0.035f;
                float wy = SarhuWorld.WaterLevel + 0.05f + bob - (1f - fordHide) * 0.65f;

                floe.Tr.position = new Vector3(wx, wy, floe.Z);
                floe.Tr.rotation = Quaternion.Euler(0f, floe.Yaw, 0f);
                IceFloes[i] = floe;
            }

            // 4. 4 面暗朱红明军军旗寒风顶点波动
            for (int f = 0; f < Flags.Count; f++)
            {
                AnimatedFlag flag = Flags[f];
                if (flag.Mesh == null || flag.BaseVerts == null) continue;

                Vector3[] src = flag.BaseVerts;
                Vector3[] dst = flag.WorkVerts;
                float invW = 1f / Mathf.Max(flag.Width, 0.01f);

                for (int i = 0; i < src.Length; i++)
                {
                    Vector3 p = src[i];
                    float pin = Mathf.Clamp01(p.x * invW);
                    float flutter = pin * pin;

                    float wave1 = Mathf.Sin(p.x * 3.8f - _time * 5.6f + flag.Phase) * 0.16f;
                    float wave2 = Mathf.Sin(p.x * 7.4f + p.y * 2.6f - _time * 8.6f + flag.Phase * 1.7f) * 0.055f;
                    float droop = -flutter * 0.06f + Mathf.Cos(p.x * 2.9f - _time * 4.8f + flag.Phase) * 0.03f * pin;

                    dst[i] = new Vector3(p.x, p.y + droop, p.z + (wave1 + wave2) * flutter);
                }

                flag.Mesh.vertices = dst;
                flag.Mesh.RecalculateNormals();
            }

            // 5. 留营篝火与入夜「明兵举火 / 南岸萨尔浒大营火光冲天」动态照明
            Camera cam = Camera.main;
            float nightBoost = 1f + _nightTorch * 2.8f + _windSand * 0.45f;
            for (int i = 0; i < Campfires.Count; i++)
            {
                CampfireGlow cf = Campfires[i];
                float flicker = (0.85f + 0.16f * Mathf.Sin(_time * 8.3f + cf.Phase) + 0.09f * Mathf.Sin(_time * 19.7f + cf.Phase * 2.1f)) * nightBoost;
                if (cf.PointLight != null)
                {
                    cf.PointLight.intensity = cf.BaseIntensity * flicker;
                    cf.PointLight.range = Mathf.Lerp(14f, 28f, _nightTorch);
                }
                if (cf.EmberQuad != null)
                {
                    float s = 0.95f * flicker;
                    cf.EmberQuad.localScale = new Vector3(s, s, s);
                    if (cam != null) cf.EmberQuad.rotation = cam.transform.rotation;
                }
            }
        }
    }

    /// <summary>
    /// 360x360 萨尔浒雪寒崇山冰河大地图程序化建造工厂（ADR-020 / M2-Grand）。
    /// </summary>
    public static class SarhuEnvironmentBuilder
    {
        // 明军北岸千人先锋战阵 + 半渡渡口 + 南岸萨尔浒山留营避让点
        private static readonly Vector2[] MingSpawnAvoidCenters =
        {
            new Vector2(64f, -36f),
            new Vector2(66f, -12f),
            new Vector2(64f, 14f),
            new Vector2(46f, -26f),
            new Vector2(46f, 4f),
            new Vector2(30f, -22f),
            new Vector2(30f, 6f),
            new Vector2(44f, -54f),
            new Vector2(44f, 34f),
            new Vector2(-68f, 92f),
            new Vector2(-58f, -48f),
        };

        // 8 处战场火光点（南岸萨尔浒山大营 4 处冲天火光 + 北岸杜松千人先锋阵地 3 处火把 + 河西滞留车营 1 处）
        public static readonly Vector2[] CampfirePositions =
        {
            SarhuWorld.CampCenter + new Vector2(-12f, -4f),
            SarhuWorld.CampCenter + new Vector2(-2f, -11f),
            SarhuWorld.CampCenter + new Vector2(6f, 10f),
            SarhuWorld.CampCenter + new Vector2(14f, -2f),
            SarhuWorld.VanguardCenter + new Vector2(-14f, -10f),
            SarhuWorld.VanguardCenter + new Vector2(-12f, 12f),
            SarhuWorld.VanguardCenter + new Vector2(8f, -2f),
            SarhuWorld.StrandedWagonsCenter + new Vector2(4f, 4f),
        };

        public static SarhuEnvironmentController Build(Transform root)
        {
            GameObject envGo = new GameObject("SarhuEnvironment_M2Grand");
            if (root != null) envGo.transform.SetParent(root, false);
            SarhuEnvironmentController ctrl = envGo.AddComponent<SarhuEnvironmentController>();

            // 1. 冬日雪山清冷天光与大气透视
            ApplyWinterAtmosphere(envGo.transform);

            // 2. 220x220 高分段 360x360 崇山冰河地形网格 + Layer 0 MeshCollider
            ctrl.TerrainCollider = BuildTerrainMesh(envGo.transform);

            // 3. 蜿蜒半封冻冰河、双渡口碎石通道与渡口标桩、不规则岸冰冰架、44 块漂流浮冰
            BuildIcyRiverAndIceFloes(envGo.transform, ctrl);

            // 4. 南岸萨尔浒山大营 + 河西岸滞留重型车营 + 北岸界藩山吉林崖要塞 + 杜松先锋大旗
            BuildCampPalisadeAndOutpostAbatis(envGo.transform);
            BuildCampTentsSuppliesAndCampfires(envGo.transform, ctrl);
            BuildJilinCliffAndStrandedWagons(envGo.transform);
            BuildAnimatedMingBanners(envGo.transform, ctrl);

            // 5. 360 株分批雪林、190 块陡坡花岗岩、1400 簇露雪枯草、540m 崇山峻岭雪峰环
            BuildWinterForestTrees(envGo.transform);
            BuildSculptedRocks(envGo.transform);
            BuildBatchedDryGrass(envGo.transform);
            BuildDistantMountainRing(envGo.transform);

            // 6. 玩法可读层：扩建营界淡金虚线 + 西南峡谷撤离流动光带 + 出口界碑
            BuildCampBoundaryDashedRing(envGo.transform);
            ctrl.WithdrawalRibbonMaterial = BuildWithdrawalPathRibbon(envGo.transform);
            BuildEvacuationExitMarkers(envGo.transform);

            return ctrl;
        }

        // ------------------------------------------------------------------
        // 1. 冬日雪山清冷天光与大气透视（零废弃 API）
        // ------------------------------------------------------------------

        private static void ApplyWinterAtmosphere(Transform envRoot)
        {
            Light mainSun = RenderSettings.sun;
            if (mainSun == null)
            {
                Scene activeScene = SceneManager.GetActiveScene();
                if (activeScene.IsValid())
                {
                    GameObject[] roots = activeScene.GetRootGameObjects();
                    for (int i = 0; i < roots.Length && mainSun == null; i++)
                    {
                        Light[] lights = roots[i].GetComponentsInChildren<Light>(false);
                        for (int j = 0; j < lights.Length; j++)
                        {
                            if (lights[j].type == LightType.Directional)
                            {
                                mainSun = lights[j];
                                break;
                            }
                        }
                    }
                }
            }

            if (mainSun == null)
            {
                GameObject sunGo = new GameObject("WinterDirectionalSun");
                sunGo.transform.SetParent(envRoot, false);
                mainSun = sunGo.AddComponent<Light>();
                mainSun.type = LightType.Directional;
                mainSun.shadows = LightShadows.Soft;
                RenderSettings.sun = mainSun;
            }

            // 冷白冬日斜阳：从西南侧向东北照亮冰河河谷与东岸雪岭，避免东岸背光发黑
            mainSun.color = new Color(0.95f, 0.91f, 0.85f);
            mainSun.intensity = 2.15f;
            mainSun.transform.rotation = Quaternion.Euler(36f, 38f, 0f);
            mainSun.shadowStrength = 0.68f;

            // Sky / Equator / Ground 三色冷峻雪原环境光
            RenderSettings.ambientMode = AmbientMode.Trilight;
            RenderSettings.ambientSkyColor = new Color(0.55f, 0.64f, 0.76f);
            RenderSettings.ambientEquatorColor = new Color(0.46f, 0.51f, 0.58f);
            RenderSettings.ambientGroundColor = new Color(0.28f, 0.31f, 0.36f);

            // 指数平方冬日山谷大气透视雾
            RenderSettings.fog = true;
            RenderSettings.fogMode = FogMode.ExponentialSquared;
            RenderSettings.fogColor = new Color(0.70f, 0.76f, 0.82f);
            RenderSettings.fogDensity = 0.0020f;
        }

        // ------------------------------------------------------------------
        // 2. 220x220 高分段 360x360 大地图地形网格
        // ------------------------------------------------------------------

        private static MeshCollider BuildTerrainMesh(Transform parent)
        {
            const int segs = 220;
            int vertsPerSide = segs + 1;
            int vertCount = vertsPerSide * vertsPerSide;

            var verts = new Vector3[vertCount];
            var normals = new Vector3[vertCount];
            var uvs = new Vector2[vertCount];
            var tris = new int[segs * segs * 6];

            for (int iz = 0; iz <= segs; iz++)
            {
                float v = (float)iz / segs;
                float wz = v * SarhuWorld.Size - SarhuWorld.Half;
                for (int ix = 0; ix <= segs; ix++)
                {
                    float u = (float)ix / segs;
                    float wx = u * SarhuWorld.Size - SarhuWorld.Half;

                    int idx = iz * vertsPerSide + ix;
                    verts[idx] = new Vector3(wx, SarhuTerrainMath.SampleHeight(wx, wz), wz);
                    normals[idx] = SarhuTerrainMath.SampleNormal(wx, wz);
                    uvs[idx] = new Vector2(u, v);
                }
            }

            int ti = 0;
            for (int iz = 0; iz < segs; iz++)
            {
                for (int ix = 0; ix < segs; ix++)
                {
                    int a = iz * vertsPerSide + ix;
                    int b = a + 1;
                    int c = a + vertsPerSide;
                    int d = c + 1;

                    tris[ti++] = a;
                    tris[ti++] = c;
                    tris[ti++] = b;

                    tris[ti++] = b;
                    tris[ti++] = c;
                    tris[ti++] = d;
                }
            }

            Mesh mesh = new Mesh { name = "SarhuTerrainMesh_220x220" };
            mesh.indexFormat = IndexFormat.UInt32;
            mesh.SetVertices(verts);
            mesh.SetNormals(normals);
            mesh.SetUVs(0, uvs);
            mesh.SetTriangles(tris, 0);
            mesh.RecalculateTangents();
            mesh.RecalculateBounds();

            GameObject go = new GameObject("SarhuTerrain");
            go.transform.SetParent(parent, false);
            go.layer = 0; // Default 层供 RTS 相机射线拾取

            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            MeshRenderer mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = SarhuTextureFactory.GetTerrainMaterial();
            mr.shadowCastingMode = ShadowCastingMode.Off;
            mr.receiveShadows = true;

            MeshCollider col = go.AddComponent<MeshCollider>();
            col.sharedMesh = mesh;
            return col;
        }

        // ------------------------------------------------------------------
        // 3. 蜿蜒半封冻冰河 + 不规则岸冰冰架 + 双渡口木桩指引 + 44 块漂流浮冰
        // ------------------------------------------------------------------

        private static void BuildIcyRiverAndIceFloes(Transform parent, SarhuEnvironmentController ctrl)
        {
            GameObject riverRoot = new GameObject("IcyRiverSystem");
            riverRoot.transform.SetParent(parent, false);

            // A. 高精弯曲冰河水带（z = -182..+182, y = WaterLevel）
            const int lenSegs = 200;
            const int crossSegs = 6;
            int vertCount = (lenSegs + 1) * (crossSegs + 1);
            var verts = new Vector3[vertCount];
            var uvs = new Vector2[vertCount];
            var tris = new int[lenSegs * crossSegs * 6];

            for (int iz = 0; iz <= lenSegs; iz++)
            {
                float vz = (float)iz / lenSegs;
                float wz = Mathf.Lerp(-182f, 182f, vz);
                float cx = SarhuTerrainMath.SampleRiverCenterX(wz);

                // 在北南双渡口处，水面微降并收束宽度，使浅滩砾石洲与踏石自然露出水面，杜绝水陆三角面闪烁
                float fordN = Mathf.Exp(-Mathf.Pow((wz - SarhuWorld.NorthFordZ) / (SarhuWorld.NorthFordHalfLen * 0.90f), 2f));
                float fordS = Mathf.Exp(-Mathf.Pow((wz - SarhuWorld.SouthFordZ) / (SarhuWorld.SouthFordHalfLen * 0.90f), 2f));
                float fordT = Mathf.Max(fordN, fordS);

                float hw = (SarhuTerrainMath.SampleRiverHalfWidth(wz) + 3.2f) * (1f - 0.18f * fordT);
                float waterY = SarhuWorld.WaterLevel - 0.12f * fordT;

                for (int ix = 0; ix <= crossSegs; ix++)
                {
                    float ux = (float)ix / crossSegs;
                    float wx = cx + (ux * 2f - 1f) * hw;
                    int idx = iz * (crossSegs + 1) + ix;
                    verts[idx] = new Vector3(wx, waterY, wz);
                    uvs[idx] = new Vector2(ux, vz);
                }
            }

            int ti = 0;
            int stride = crossSegs + 1;
            for (int iz = 0; iz < lenSegs; iz++)
            {
                for (int ix = 0; ix < crossSegs; ix++)
                {
                    int a = iz * stride + ix;
                    int b = a + 1;
                    int c = a + stride;
                    int d = c + 1;
                    tris[ti++] = a; tris[ti++] = c; tris[ti++] = b;
                    tris[ti++] = b; tris[ti++] = c; tris[ti++] = d;
                }
            }

            Mesh waterMesh = new Mesh { name = "IcyRiverSurfaceMesh" };
            waterMesh.SetVertices(verts);
            waterMesh.SetUVs(0, uvs);
            waterMesh.SetTriangles(tris, 0);
            waterMesh.RecalculateNormals();
            waterMesh.RecalculateTangents();

            Material waterMat = SarhuTextureFactory.GetIcyRiverWaterMaterial();
            ctrl.IcyRiverMaterial = waterMat;

            GameObject waterGo = new GameObject("IcyRiverWater");
            waterGo.transform.SetParent(riverRoot.transform, false);
            waterGo.AddComponent<MeshFilter>().sharedMesh = waterMesh;
            MeshRenderer wmr = waterGo.AddComponent<MeshRenderer>();
            wmr.sharedMaterial = waterMat;
            wmr.shadowCastingMode = ShadowCastingMode.Off;
            wmr.receiveShadows = true;

            // B. 两岸不规则碎裂岸冰冰架（在 NorthFordZ = -55 与 SouthFordZ = 52 自动收窄让开涉渡砾石滩！）
            var iceShelfBuilder = new MeshBatchBuilder();
            int seed = 5107;
            const int shelfSteps = 136;

            for (int side = -1; side <= 1; side += 2)
            {
                for (int i = 0; i < shelfSteps; i++)
                {
                    float z0 = Mathf.Lerp(-172f, 174f, (float)i / shelfSteps);
                    float z1 = Mathf.Lerp(-172f, 174f, (float)(i + 1) / shelfSteps);
                    float zm = (z0 + z1) * 0.5f;

                    // 双渡口处自动收窄并留出清晰无冰涉渡开口
                    float dNorth = Mathf.Abs(zm - SarhuWorld.NorthFordZ);
                    float dSouth = Mathf.Abs(zm - SarhuWorld.SouthFordZ);
                    if (dNorth < SarhuWorld.NorthFordHalfLen + 1.5f || dSouth < SarhuWorld.SouthFordHalfLen + 1.5f)
                        continue;

                    float fordTaper = Mathf.Min(
                        SarhuTerrainMath.SmoothStep(SarhuWorld.NorthFordHalfLen + 1.5f, SarhuWorld.NorthFordHalfLen + 10f, dNorth),
                        SarhuTerrainMath.SmoothStep(SarhuWorld.SouthFordHalfLen + 1.5f, SarhuWorld.SouthFordHalfLen + 10f, dSouth));

                    float cx0 = SarhuTerrainMath.SampleRiverCenterX(z0);
                    float cx1 = SarhuTerrainMath.SampleRiverCenterX(z1);
                    float hw0 = SarhuTerrainMath.SampleRiverHalfWidth(z0);
                    float hw1 = SarhuTerrainMath.SampleRiverHalfWidth(z1);

                    // 冰架从河岸向河心延伸 2.8m~6.4m（不规则碎裂边缘）
                    float reach0 = (2.6f + Hash01(seed + i * 7 + (side > 0 ? 1000 : 0), 13) * 3.6f) * fordTaper;
                    float reach1 = (2.6f + Hash01(seed + (i + 1) * 7 + (side > 0 ? 1000 : 0), 13) * 3.6f) * fordTaper;

                    float outerX0 = cx0 + side * (hw0 + 2.4f);
                    float outerX1 = cx1 + side * (hw1 + 2.4f);
                    float innerX0 = cx0 + side * Mathf.Max(2.2f, hw0 - reach0);
                    float innerX1 = cx1 + side * Mathf.Max(2.2f, hw1 - reach1);

                    float topY = SarhuWorld.WaterLevel + 0.14f;
                    float botY = SarhuWorld.WaterLevel - 0.36f;

                    Vector3 o0 = new Vector3(outerX0, topY, z0);
                    Vector3 o1 = new Vector3(outerX1, topY, z1);
                    Vector3 n0 = new Vector3(innerX0, topY, z0);
                    Vector3 n1 = new Vector3(innerX1, topY, z1);

                    // 冰架顶面朝 +Y
                    if (side > 0)
                        AddQuad(iceShelfBuilder, n0, n1, o1, o0, false);
                    else
                        AddQuad(iceShelfBuilder, o0, o1, n1, n0, false);

                    // 朝向河心的垂直冰崖断边
                    Vector3 n0b = new Vector3(innerX0, botY, z0);
                    Vector3 n1b = new Vector3(innerX1, botY, z1);
                    if (side > 0)
                        AddQuad(iceShelfBuilder, n1, n0, n0b, n1b, false);
                    else
                        AddQuad(iceShelfBuilder, n0, n1, n1b, n0b, false);
                }
            }

            CreateBatchedObject("RiverShoreIceShelves", riverRoot.transform,
                iceShelfBuilder.ToMesh("ShoreIceShelves"), SarhuTextureFactory.GetRiverIceShelfMaterial(), true);

            // C. 44 块多边形冰排漂流浮冰（缓行顺流，共享低面数雕塑冰排网格）
            Material iceMat = SarhuTextureFactory.GetRiverIceShelfMaterial();
            Mesh[] floeVariants =
            {
                BuildIceFloePolygonMesh(6, 1.55f, 0.24f, 101),
                BuildIceFloePolygonMesh(7, 2.05f, 0.26f, 209),
                BuildIceFloePolygonMesh(5, 1.25f, 0.22f, 317),
            };

            const int floeCount = 44;
            for (int i = 0; i < floeCount; i++)
            {
                float z = Mathf.Lerp(-118f, 172f, (float)i / floeCount) + (Hash01(seed++, 19) - 0.5f) * 4.5f;
                float lat = (Hash01(seed++, 29) * 2f - 1f) * 0.54f;
                float scale = 0.72f + Hash01(seed++, 41) * 0.85f;
                float yaw = Hash01(seed++, 53) * 360f;

                GameObject floeGo = new GameObject("IceFloe_" + i);
                floeGo.transform.SetParent(riverRoot.transform, false);
                floeGo.transform.localScale = new Vector3(scale, 1f, scale * (0.82f + Hash01(seed++, 61) * 0.36f));

                floeGo.AddComponent<MeshFilter>().sharedMesh = floeVariants[i % floeVariants.Length];
                MeshRenderer mr = floeGo.AddComponent<MeshRenderer>();
                mr.sharedMaterial = iceMat;
                mr.shadowCastingMode = ShadowCastingMode.Off;
                mr.receiveShadows = true;

                ctrl.IceFloes.Add(new SarhuEnvironmentController.DriftingIceFloe
                {
                    Tr = floeGo.transform,
                    Z = z,
                    LateralRatio = lat,
                    DriftSpeed = 0.85f + Hash01(seed++, 73) * 0.75f,
                    SpinSpeed = (Hash01(seed++, 83) - 0.5f) * 6.5f,
                    Yaw = yaw,
                    BobPhase = Hash01(seed++, 97) * Mathf.PI * 2f,
                    BaseScaleY = 1f
                });
            }

            // D. 北渡 (-55) 与南渡 (52) 两岸轻克制木质涉渡标桩、浅滩踏石阵与绳栏指引
            var postWood = new MeshBatchBuilder();
            var postCloth = new MeshBatchBuilder();
            var fordRocks = new MeshBatchBuilder();
            float[] fordZs = { SarhuWorld.NorthFordZ, SarhuWorld.SouthFordZ };
            float[] fordHalfLens = { SarhuWorld.NorthFordHalfLen, SarhuWorld.SouthFordHalfLen };
            int fordRockSeed = 7713;

            for (int f = 0; f < fordZs.Length; f++)
            {
                float fz = fordZs[f];
                float fhl = fordHalfLens[f];
                float cx = SarhuTerrainMath.SampleRiverCenterX(fz);
                float hw = SarhuTerrainMath.SampleRiverHalfWidth(fz);

                // 在浅滩南北上下游边缘点缀扁平河床鹅卵巨石，强化石滩浅渡视觉辨识度
                for (int r = 0; r < 22; r++)
                {
                    float rx = cx + (Hash01(fordRockSeed++, 11) * 2f - 1f) * (hw * 0.92f);
                    float sideSign = (r % 2 == 0) ? 1f : -1f;
                    float rz = fz + sideSign * (fhl * 0.55f + Hash01(fordRockSeed++, 19) * (fhl * 0.42f));
                    float ry = SarhuTerrainMath.SampleHeight(rx, rz);
                    Vector3 rScale = new Vector3(
                        0.75f + Hash01(fordRockSeed++, 29) * 1.15f,
                        0.22f + Hash01(fordRockSeed++, 37) * 0.25f,
                        0.68f + Hash01(fordRockSeed++, 43) * 1.05f);
                    Quaternion rRot = Quaternion.Euler(0f, Hash01(fordRockSeed++, 53) * 360f, 0f);
                    AddFacetedRock(fordRocks, new Vector3(rx, ry + 0.04f, rz), rRot, rScale, ref fordRockSeed);
                }

                for (int bank = -1; bank <= 1; bank += 2)
                {
                    for (int end = -1; end <= 1; end += 2)
                    {
                        float px = cx + bank * (hw + 2.8f);
                        float pz = fz + end * (fhl - 1.2f);
                        float py = SarhuTerrainMath.SampleHeight(px, pz);
                        AddSharpenedLog(postWood, new Vector3(px, py - 0.35f, pz), Quaternion.Euler(0f, bank * 15f, 0f), 0.12f, 2.35f);

                        // 顶端系浅金淡布条标记浅滩边界
                        Vector3 topA = new Vector3(px, py + 1.85f, pz);
                        Vector3 topB = topA + new Vector3(-bank * 0.65f, -0.10f, 0.25f);
                        AddQuad(postCloth, topA, topB, topB + Vector3.down * 0.32f, topA + Vector3.down * 0.42f, false);
                    }
                }
            }

            CreateBatchedObject("RiverFordSteppingRocks", riverRoot.transform, fordRocks.ToMesh("FordSteppingRocks"), SarhuTextureFactory.GetRockMaterial(), false);
            CreateBatchedObject("RiverFordGuidePosts", riverRoot.transform, postWood.ToMesh("FordGuideWood"), SarhuTextureFactory.GetWoodBarkMaterial(), true);
            Material fordFlagMat = SarhuTextureFactory.CreateLitMaterial(
                "FordMarkerCloth_URP", new Color(0.84f, 0.74f, 0.44f), SarhuTextureFactory.CanvasTentAlbedo, null, 0f, 0f, 0.18f, true, Vector2.one);
            CreateBatchedObject("RiverFordGuideFlags", riverRoot.transform, postCloth.ToMesh("FordGuideFlags"), fordFlagMat, false);

            // E. 浑河向西流往抚顺方向的西支主干河道水面（与苏子河交汇呈真实 T/Y 形水系，分隔西北岸滞留车营与西南岸萨尔浒山）
            const int wLenSegs = 96;
            const int wCrossSegs = 4;
            var wVerts = new Vector3[(wLenSegs + 1) * (wCrossSegs + 1)];
            var wUvs = new Vector2[wVerts.Length];
            var wTris = new int[wLenSegs * wCrossSegs * 6];
            float joinCenterX = SarhuTerrainMath.SampleRiverCenterX(SarhuWorld.HunWestRiverZ);

            for (int ix = 0; ix <= wLenSegs; ix++)
            {
                float u = (float)ix / wLenSegs;
                float wx = Mathf.Lerp(-182f, joinCenterX + 2f, u);
                float cz = SarhuTerrainMath.SampleHunWestRiverCenterZ(wx);
                float westFord = Mathf.Exp(-Mathf.Pow((wx - (-64f)) / 11f, 2f));
                float hw = (SarhuTerrainMath.SampleHunWestRiverHalfWidth(wx) + 2.6f) * (1f - 0.16f * westFord);
                float waterY = SarhuWorld.WaterLevel - 0.10f * westFord;

                for (int iz = 0; iz <= wCrossSegs; iz++)
                {
                    float vz = (float)iz / wCrossSegs;
                    float wz = cz + (vz * 2f - 1f) * hw;
                    int idx = ix * (wCrossSegs + 1) + iz;
                    wVerts[idx] = new Vector3(wx, waterY, wz);
                    wUvs[idx] = new Vector2(vz, u * 0.6f);
                }
            }

            int wti = 0;
            int wStride = wCrossSegs + 1;
            for (int ix = 0; ix < wLenSegs; ix++)
            {
                for (int iz = 0; iz < wCrossSegs; iz++)
                {
                    int a = ix * wStride + iz;
                    int b = a + 1;
                    int c = a + wStride;
                    int d = c + 1;
                    wTris[wti++] = a; wTris[wti++] = b; wTris[wti++] = c;
                    wTris[wti++] = b; wTris[wti++] = d; wTris[wti++] = c;
                }
            }

            Mesh westWaterMesh = new Mesh { name = "HunWestBranchWaterMesh" };
            westWaterMesh.SetVertices(wVerts);
            westWaterMesh.SetUVs(0, wUvs);
            westWaterMesh.SetTriangles(wTris, 0);
            westWaterMesh.RecalculateNormals();
            westWaterMesh.RecalculateTangents();

            GameObject westWaterGo = new GameObject("HunWestBranchWater");
            westWaterGo.transform.SetParent(riverRoot.transform, false);
            westWaterGo.AddComponent<MeshFilter>().sharedMesh = westWaterMesh;
            MeshRenderer wwmr = westWaterGo.AddComponent<MeshRenderer>();
            wwmr.sharedMaterial = waterMat;
            wwmr.shadowCastingMode = ShadowCastingMode.Off;
            wwmr.receiveShadows = true;
        }

        private static Mesh BuildIceFloePolygonMesh(int sides, float radius, float thickness, int seed)
        {
            var mb = new MeshBatchBuilder();
            int topCenter = mb.AddVertex(new Vector3(0f, thickness * 0.5f, 0f), new Vector2(0.5f, 0.5f));
            var ringPts = new Vector2[sides];

            for (int i = 0; i < sides; i++)
            {
                float ang = (float)i / sides * Mathf.PI * 2f;
                float r = radius * (0.72f + Hash01(seed + i * 19, 11) * 0.44f);
                ringPts[i] = new Vector2(Mathf.Cos(ang) * r, Mathf.Sin(ang) * r);
            }

            int topStart = mb.VertexCount;
            for (int i = 0; i < sides; i++)
                mb.AddVertex(new Vector3(ringPts[i].x, thickness * 0.5f, ringPts[i].y), new Vector2(ringPts[i].x * 0.3f + 0.5f, ringPts[i].y * 0.3f + 0.5f));

            for (int i = 0; i < sides; i++)
                mb.AddTri(topCenter, topStart + ((i + 1) % sides), topStart + i);

            // 垂直冰缘厚度
            for (int i = 0; i < sides; i++)
            {
                int n = (i + 1) % sides;
                Vector3 t0 = new Vector3(ringPts[i].x, thickness * 0.5f, ringPts[i].y);
                Vector3 t1 = new Vector3(ringPts[n].x, thickness * 0.5f, ringPts[n].y);
                Vector3 b0 = new Vector3(ringPts[i].x * 1.06f, -thickness * 0.5f, ringPts[i].y * 1.06f);
                Vector3 b1 = new Vector3(ringPts[n].x * 1.06f, -thickness * 0.5f, ringPts[n].y * 1.06f);
                AddQuad(mb, t0, t1, b1, b0, false);
            }

            return mb.ToMesh("IceFloe_" + seed);
        }

        // ------------------------------------------------------------------
        // 4A. 扩建留营木栅 (CampRadius=34) + 营口拒马 + 北渡前哨鹿砦木障拒马阵（无望楼）
        // ------------------------------------------------------------------

        private static void BuildCampPalisadeAndOutpostAbatis(Transform parent)
        {
            var woodBuilder = new MeshBatchBuilder();
            var ropeBuilder = new MeshBatchBuilder();

            Vector2 center = SarhuWorld.CampCenter;
            int seed = 1619;

            foreach (PalisadeArc arc in SarhuWorld.PalisadeArcs)
            {
                float arcSpan = arc.endAngle - arc.startAngle;
                float arcLen = Mathf.Abs(arcSpan) * arc.radius;
                int stakeCount = Mathf.Max(14, Mathf.RoundToInt(arcLen / 0.52f));

                Vector3 prevRailTop = Vector3.zero;
                Vector3 prevRailBot = Vector3.zero;
                bool hasPrev = false;

                for (int i = 0; i <= stakeCount; i++)
                {
                    float f = (float)i / stakeCount;
                    float ang = Mathf.Lerp(arc.startAngle, arc.endAngle, f);
                    float rJitter = (Hash01(seed++, 17) - 0.5f) * 0.44f;
                    float r = arc.radius + rJitter;

                    float wx = center.x + Mathf.Cos(ang) * r;
                    float wz = center.y + Mathf.Sin(ang) * r;
                    float wy = SarhuTerrainMath.SampleHeight(wx, wz);

                    float stakeH = 2.20f + Hash01(seed++, 29) * 0.78f;
                    float stakeR = 0.125f + Hash01(seed++, 41) * 0.048f;
                    float leanOut = (Hash01(seed++, 53) - 0.38f) * 10f;
                    float leanSide = (Hash01(seed++, 67) - 0.5f) * 7f;

                    Quaternion rot = Quaternion.Euler(leanOut, -ang * Mathf.Rad2Deg, leanSide);
                    Vector3 basePos = new Vector3(wx, wy - 0.55f, wz);

                    AddSharpenedLog(woodBuilder, basePos, rot, stakeR, stakeH + 0.55f);

                    Vector3 curTop = new Vector3(wx, wy + 1.55f, wz);
                    Vector3 curBot = new Vector3(wx, wy + 0.72f, wz);
                    if (hasPrev && (i % 3 == 0 || i == stakeCount))
                    {
                        Vector3 outward = new Vector3(Mathf.Cos(ang), 0f, Mathf.Sin(ang)) * -0.15f;
                        AddCylinderSegment(woodBuilder, prevRailTop + outward, curTop + outward, 0.068f, 7);
                        AddCylinderSegment(woodBuilder, prevRailBot + outward, curBot + outward, 0.072f, 7);
                        AddRopeLashing(ropeBuilder, curTop + outward * 0.4f, 0.145f);
                        AddRopeLashing(ropeBuilder, curBot + outward * 0.4f, 0.150f);
                        prevRailTop = curTop;
                        prevRailBot = curBot;
                    }
                    else if (!hasPrev)
                    {
                        prevRailTop = curTop;
                        prevRailBot = curBot;
                        hasPrev = true;
                    }
                }

                // 营口缺口两侧扼守拒马
                AddAbatisAtAngle(woodBuilder, ropeBuilder, center, arc.startAngle - 0.07f, arc.radius + 1.0f);
                AddAbatisAtAngle(woodBuilder, ropeBuilder, center, arc.endAngle + 0.07f, arc.radius + 1.0f);
            }

            // 北渡前哨 (-14, -40) 俯瞰北渡的横向鹿砦木障拒马阵（面向东侧冰河与东北方）
            Vector2 outpost = SarhuWorld.OutpostCenter;
            for (int k = -3; k <= 3; k++)
            {
                // 留出中间一段便于哨兵通行
                if (k == 0) continue;
                float ox = outpost.x + 8.5f + Mathf.Abs(k) * 0.6f;
                float oz = outpost.y + k * 3.6f;
                Vector3 tangent = new Vector3(-0.22f, 0f, 1f).normalized;
                Vector3 radial = new Vector3(1f, 0f, 0.22f).normalized;
                AddAbatisAtWorld(woodBuilder, ropeBuilder, new Vector2(ox, oz), tangent, radial);
            }

            CreateBatchedObject("CampPalisadeTimber", parent, woodBuilder.ToMesh("CampPalisadeWood"), SarhuTextureFactory.GetWoodBarkMaterial(), true);
            CreateBatchedObject("CampPalisadeRope", parent, ropeBuilder.ToMesh("CampPalisadeRope"), SarhuTextureFactory.GetRopeMaterial(), true);
        }

        private static void AddAbatisAtAngle(
            MeshBatchBuilder wood, MeshBatchBuilder rope, Vector2 center, float angleRad, float radius)
        {
            float wx = center.x + Mathf.Cos(angleRad) * radius;
            float wz = center.y + Mathf.Sin(angleRad) * radius;
            Vector3 tangent = new Vector3(-Mathf.Sin(angleRad), 0f, Mathf.Cos(angleRad));
            Vector3 radial = new Vector3(Mathf.Cos(angleRad), 0f, Mathf.Sin(angleRad));
            AddAbatisAtWorld(wood, rope, new Vector2(wx, wz), tangent, radial);
        }

        private static void AddAbatisAtWorld(
            MeshBatchBuilder wood, MeshBatchBuilder rope, Vector2 pos2, Vector3 tangent, Vector3 radial)
        {
            float wy = SarhuTerrainMath.SampleHeight(pos2.x, pos2.y);
            Vector3 pos = new Vector3(pos2.x, wy, pos2.y);

            Vector3 beamA = pos - tangent * 1.25f + Vector3.up * 0.74f;
            Vector3 beamB = pos + tangent * 1.25f + Vector3.up * 0.74f;
            AddCylinderSegment(wood, beamA, beamB, 0.088f, 8);

            for (int k = -1; k <= 1; k++)
            {
                Vector3 hub = pos + tangent * (k * 0.84f) + Vector3.up * 0.74f;
                Vector3 dir1 = (radial * 0.76f + Vector3.up * 0.65f).normalized;
                Vector3 dir2 = (-radial * 0.76f + Vector3.up * 0.65f).normalized;

                AddSharpenedLogBetween(wood, hub - dir1 * 1.12f, hub + dir1 * 1.25f, 0.062f);
                AddSharpenedLogBetween(wood, hub - dir2 * 1.12f, hub + dir2 * 1.25f, 0.062f);
                AddRopeLashing(rope, hub, 0.135f);
            }
        }

        // ------------------------------------------------------------------
        // 4B. 9 座雪顶帆布帐幕（严避 9 支明军出生点 >= 11m）+ 粮草堆 + 4 堆营地篝火
        // ------------------------------------------------------------------

        private static void BuildCampTentsSuppliesAndCampfires(Transform parent, SarhuEnvironmentController ctrl)
        {
            var canvasBuilder = new MeshBatchBuilder();
            var snowCapBuilder = new MeshBatchBuilder();
            var woodBuilder = new MeshBatchBuilder();
            var ropeBuilder = new MeshBatchBuilder();
            var ironBuilder = new MeshBatchBuilder();
            var sackBuilder = new MeshBatchBuilder();
            var stoneBuilder = new MeshBatchBuilder();

            // 9 座留营外圈不规整雪顶帐幕（全部距离明军 9 处出生点 >= 14m）
            var tentSpecs = new (Vector2 worldPos, float yaw, float length, float width, float height)[]
            {
                (new Vector2(-64f,  18f),  24f, 6.0f, 4.0f, 2.75f), // 留营主帐
                (new Vector2(-80f,  12f),  78f, 4.8f, 3.2f, 2.30f),
                (new Vector2(-78f,   0f),  46f, 4.6f, 3.1f, 2.22f),
                (new Vector2(-74f, -10f),  18f, 4.5f, 3.1f, 2.20f),
                (new Vector2(-64f, -14f), -16f, 4.7f, 3.2f, 2.25f),
                (new Vector2(-50f, -14f), -42f, 4.5f, 3.0f, 2.18f),
                (new Vector2(-64f,  38f), 112f, 4.6f, 3.1f, 2.22f),
                (new Vector2(-52f,  34f), 148f, 4.5f, 3.0f, 2.16f),
                (new Vector2(-58f,  26f),  88f, 4.7f, 3.2f, 2.24f),
            };

            for (int i = 0; i < tentSpecs.Length; i++)
            {
                var spec = tentSpecs[i];
                if (!IsClearOfMingSpawns(spec.worldPos, 11.2f)) continue;

                float wy = SarhuTerrainMath.SampleHeight(spec.worldPos.x, spec.worldPos.y);
                Vector3 normal = SarhuTerrainMath.SampleNormal(spec.worldPos.x, spec.worldPos.y);
                Quaternion slopeTilt = Quaternion.Slerp(Quaternion.identity, Quaternion.FromToRotation(Vector3.up, normal), 0.35f);
                Quaternion rot = slopeTilt * Quaternion.Euler(0f, spec.yaw, 0f);
                Vector3 origin = new Vector3(spec.worldPos.x, wy - 0.16f, spec.worldPos.y);

                AddSnowRidgeTent(canvasBuilder, snowCapBuilder, woodBuilder, ropeBuilder, origin, rot, spec.length, spec.width, spec.height);
            }

            // 营内木桶与麻袋粮草堆（均严格避让出生点）
            var supplyClusters = new Vector2[]
            {
                new Vector2(-68f,  10f),
                new Vector2(-62f,  -6f),
                new Vector2(-72f,  -2f),
                new Vector2(-56f,  18f),
                new Vector2(-66f,  29f),
            };

            int seed = 8821;
            for (int c = 0; c < supplyClusters.Length; c++)
            {
                Vector2 basePt = supplyClusters[c];
                if (!IsClearOfMingSpawns(basePt, 10.5f)) continue;

                for (int b = 0; b < 3; b++)
                {
                    float ang = b * 2.1f + c * 0.9f;
                    float dist = 0.7f + Hash01(seed++, 7) * 0.75f;
                    float bx = basePt.x + Mathf.Cos(ang) * dist;
                    float bz = basePt.y + Mathf.Sin(ang) * dist;
                    float by = SarhuTerrainMath.SampleHeight(bx, bz);
                    AddBarrel(woodBuilder, ironBuilder, new Vector3(bx, by - 0.04f, bz), 0.36f, 0.80f);
                }

                for (int s = 0; s < 5; s++)
                {
                    float sx = basePt.x - 1.2f + (s % 3) * 0.60f + (Hash01(seed++, 13) - 0.5f) * 0.15f;
                    float sz = basePt.y + 0.95f + (s / 3) * 0.44f;
                    float sy = SarhuTerrainMath.SampleHeight(sx, sz) + (s >= 3 ? 0.34f : 0.0f);
                    Quaternion sRot = Quaternion.Euler((Hash01(seed++, 19) - 0.5f) * 14f, Hash01(seed++, 23) * 180f, 0f);
                    AddGrainSack(sackBuilder, new Vector3(sx, sy + 0.16f, sz), sRot, 0.46f, 0.26f, 0.32f);
                }
            }

            // 4 堆营地篝火（原木炭火堆 + 围石圈 + 暖橙脉动微光点，固定坐标与 VFX 炊烟对齐）
            Mesh emberQuadMesh = BuildUnitQuad();
            Material emberMat = SarhuTextureFactory.GetEmberMaterial();

            for (int i = 0; i < CampfirePositions.Length; i++)
            {
                Vector2 cp = CampfirePositions[i];
                float cy = SarhuTerrainMath.SampleHeight(cp.x, cp.y);
                Vector3 center = new Vector3(cp.x, cy, cp.y);

                // 8 块围炉山石
                for (int st = 0; st < 8; st++)
                {
                    float ang = (st / 8f) * Mathf.PI * 2f;
                    Vector3 sp = center + new Vector3(Mathf.Cos(ang) * 0.82f, 0.06f, Mathf.Sin(ang) * 0.82f);
                    AddFacetedRock(stoneBuilder, sp, Quaternion.Euler(0f, st * 47f, 0f), new Vector3(0.26f, 0.18f, 0.24f), ref seed);
                }

                // 6 根交叉架起的篝火原木
                for (int lg = 0; lg < 6; lg++)
                {
                    float ang = (lg / 6f) * Mathf.PI * 2f + 0.25f;
                    Vector3 baseOut = center + new Vector3(Mathf.Cos(ang) * 0.68f, 0.02f, Mathf.Sin(ang) * 0.68f);
                    Vector3 tipIn = center + new Vector3(-Mathf.Cos(ang) * 0.10f, 0.56f, -Mathf.Sin(ang) * 0.10f);
                    AddCylinderSegment(woodBuilder, baseOut, tipIn, 0.075f, 6);
                }

                // 篝火微光面片 + 暖光点光源
                GameObject fireGo = new GameObject("CampfireGlow_" + i);
                fireGo.transform.SetParent(parent, false);
                fireGo.transform.position = center + Vector3.up * 0.45f;

                GameObject quadGo = new GameObject("EmberGlow");
                quadGo.transform.SetParent(fireGo.transform, false);
                quadGo.AddComponent<MeshFilter>().sharedMesh = emberQuadMesh;
                MeshRenderer qmr = quadGo.AddComponent<MeshRenderer>();
                qmr.sharedMaterial = emberMat;
                qmr.shadowCastingMode = ShadowCastingMode.Off;
                qmr.receiveShadows = false;

                Light ptLight = fireGo.AddComponent<Light>();
                ptLight.type = LightType.Point;
                ptLight.color = new Color(1.0f, 0.56f, 0.20f);
                ptLight.range = 10.5f;
                ptLight.intensity = 2.6f;
                ptLight.shadows = LightShadows.None;

                ctrl.Campfires.Add(new SarhuEnvironmentController.CampfireGlow
                {
                    EmberQuad = quadGo.transform,
                    PointLight = ptLight,
                    BaseIntensity = 2.6f,
                    Phase = i * 1.65f
                });
            }

            CreateBatchedObject("CampTentsCanvas", parent, canvasBuilder.ToMesh("CampTentsCanvas"), SarhuTextureFactory.GetCanvasTentMaterial(), true);
            CreateBatchedObject("CampTentsSnowCaps", parent, snowCapBuilder.ToMesh("CampTentsSnowCaps"), SarhuTextureFactory.GetSnowCapMaterial(), true);
            CreateBatchedObject("CampPropsWood", parent, woodBuilder.ToMesh("CampPropsWood"), SarhuTextureFactory.GetWoodBarkMaterial(), true);
            CreateBatchedObject("CampTentRopes", parent, ropeBuilder.ToMesh("CampTentRopes"), SarhuTextureFactory.GetRopeMaterial(), false);
            CreateBatchedObject("CampBarrelHoops", parent, ironBuilder.ToMesh("CampBarrelHoops"), SarhuTextureFactory.GetDarkIronMaterial(), true);
            CreateBatchedObject("CampGrainSacks", parent, sackBuilder.ToMesh("CampGrainSacks"), SarhuTextureFactory.GetRopeMaterial(), true);
            CreateBatchedObject("CampfireStones", parent, stoneBuilder.ToMesh("CampfireStones"), SarhuTextureFactory.GetRockMaterial(), true);
        }

        private static bool IsClearOfMingSpawns(Vector2 pos, float minDist)
        {
            float minSq = minDist * minDist;
            for (int i = 0; i < MingSpawnAvoidCenters.Length; i++)
            {
                if ((pos - MingSpawnAvoidCenters[i]).sqrMagnitude < minSq)
                    return false;
            }
            return true;
        }

        private static void AddSnowRidgeTent(
            MeshBatchBuilder canvas,
            MeshBatchBuilder snowCap,
            MeshBatchBuilder wood,
            MeshBatchBuilder rope,
            Vector3 origin,
            Quaternion rot,
            float length,
            float width,
            float height)
        {
            float halfL = length * 0.5f;
            float halfW = width * 0.5f;
            float wallH = height * 0.34f;

            const int segU = 6;
            const int segV = 4;
            for (int side = -1; side <= 1; side += 2)
            {
                int baseIdx = canvas.VertexCount;
                for (int iv = 0; iv <= segV; iv++)
                {
                    float fv = (float)iv / segV;
                    for (int iu = 0; iu <= segU; iu++)
                    {
                        float fu = (float)iu / segU;
                        float z = Mathf.Lerp(-halfL, halfL, fu);
                        float x = side * Mathf.Lerp(0f, halfW, fv);
                        float sag = Mathf.Sin(fv * Mathf.PI) * 0.11f + Mathf.Sin(fu * Mathf.PI) * 0.05f * fv;
                        float y = Mathf.Lerp(height, wallH, fv) - sag;

                        Vector3 wp = origin + rot * new Vector3(x, y, z);
                        canvas.AddVertex(wp, new Vector2(fu * 1.5f, fv));
                    }
                }
                int stride = segU + 1;
                for (int iv = 0; iv < segV; iv++)
                {
                    for (int iu = 0; iu < segU; iu++)
                    {
                        int a = baseIdx + iv * stride + iu;
                        int b = a + 1;
                        int c = a + stride;
                        int d = c + 1;
                        if (side > 0)
                        {
                            canvas.AddTri(a, b, c);
                            canvas.AddTri(b, d, c);
                        }
                        else
                        {
                            canvas.AddTri(a, c, b);
                            canvas.AddTri(b, c, d);
                        }
                    }
                }

                // 帐顶积雪覆层（紧贴帆布脊顶并延伸至 72% 坡面，冬日厚雪实感）
                int snowBase = snowCap.VertexCount;
                for (int iv = 0; iv <= 3; iv++)
                {
                    float fv = (float)iv / 3f * 0.76f;
                    for (int iu = 0; iu <= segU; iu++)
                    {
                        float fu = (float)iu / segU;
                        float z = Mathf.Lerp(-halfL * 0.96f, halfL * 0.96f, fu);
                        float x = side * Mathf.Lerp(0f, halfW, fv);
                        float sag = Mathf.Sin(fv * Mathf.PI) * 0.11f + Mathf.Sin(fu * Mathf.PI) * 0.05f * fv;
                        float snowThick = Mathf.Lerp(0.11f, 0.03f, fv / 0.76f);
                        float y = Mathf.Lerp(height, wallH, fv) - sag + snowThick;

                        snowCap.AddVertex(origin + rot * new Vector3(x, y, z), new Vector2(fu, fv));
                    }
                }
                for (int iv = 0; iv < 3; iv++)
                {
                    for (int iu = 0; iu < segU; iu++)
                    {
                        int a = snowBase + iv * stride + iu;
                        int b = a + 1;
                        int c = a + stride;
                        int d = c + 1;
                        if (side > 0)
                        {
                            snowCap.AddTri(a, b, c);
                            snowCap.AddTri(b, d, c);
                        }
                        else
                        {
                            snowCap.AddTri(a, c, b);
                            snowCap.AddTri(b, c, d);
                        }
                    }
                }

                AddQuad(canvas,
                    origin + rot * new Vector3(side * halfW, wallH, -halfL),
                    origin + rot * new Vector3(side * halfW, wallH, halfL),
                    origin + rot * new Vector3(side * (halfW + 0.12f), -0.38f, halfL),
                    origin + rot * new Vector3(side * (halfW + 0.12f), -0.38f, -halfL),
                    side < 0);
            }

            AddTriangle(canvas,
                origin + rot * new Vector3(0f, height, -halfL),
                origin + rot * new Vector3(-halfW, wallH, -halfL),
                origin + rot * new Vector3(halfW, wallH, -halfL));
            AddQuad(canvas,
                origin + rot * new Vector3(-halfW, wallH, -halfL),
                origin + rot * new Vector3(halfW, wallH, -halfL),
                origin + rot * new Vector3(halfW + 0.1f, -0.38f, -halfL),
                origin + rot * new Vector3(-halfW - 0.1f, -0.38f, -halfL),
                false);

            AddTriangle(canvas,
                origin + rot * new Vector3(0f, height, halfL),
                origin + rot * new Vector3(halfW, wallH, halfL),
                origin + rot * new Vector3(halfW * 0.42f, -0.25f, halfL + 0.14f));
            AddTriangle(canvas,
                origin + rot * new Vector3(0f, height, halfL),
                origin + rot * new Vector3(-halfW * 0.42f, -0.25f, halfL + 0.14f),
                origin + rot * new Vector3(-halfW, wallH, halfL));

            AddCylinderSegment(wood,
                origin + rot * new Vector3(0f, height - 0.04f, -halfL - 0.25f),
                origin + rot * new Vector3(0f, height - 0.04f, halfL + 0.25f),
                0.058f, 7);
            AddCylinderSegment(wood,
                origin + rot * new Vector3(0f, -0.38f, -halfL - 0.02f),
                origin + rot * new Vector3(0f, height + 0.15f, -halfL - 0.02f),
                0.064f, 7);
            AddCylinderSegment(wood,
                origin + rot * new Vector3(0f, -0.38f, halfL + 0.02f),
                origin + rot * new Vector3(0f, height + 0.15f, halfL + 0.02f),
                0.064f, 7);

            for (int sz = -1; sz <= 1; sz += 2)
            {
                for (int sx = -1; sx <= 1; sx += 2)
                {
                    Vector3 eave = origin + rot * new Vector3(sx * halfW, wallH, sz * halfL);
                    Vector3 peg = origin + rot * new Vector3(sx * (halfW + 0.85f), -0.15f, sz * (halfL + 0.35f));
                    AddCylinderSegment(rope, eave, peg, 0.016f, 5);
                    AddCylinderSegment(wood, peg + Vector3.down * 0.2f, peg + Vector3.up * 0.28f, 0.036f, 5);
                }
            }
        }

        // ------------------------------------------------------------------
        // ------------------------------------------------------------------
        // 4C. 界藩山吉林崖筑城要塞 + 河西岸滞留重型车营偏厢车 + 军旗
        // ------------------------------------------------------------------

        private static void BuildJilinCliffAndStrandedWagons(Transform parent)
        {
            var wood = new MeshBatchBuilder();
            var iron = new MeshBatchBuilder();
            var rock = new MeshBatchBuilder();
            int seed = 161904;

            // 1. 河西岸滞留未渡的明军重型车营（8 辆双轮偏厢战车/炮车拥塞于浑河西岸渡口后方 (-58, -48)）
            Vector2 wagonCenter = SarhuWorld.StrandedWagonsCenter;
            for (int w = 0; w < 8; w++)
            {
                float wx = wagonCenter.x + (w % 3 - 1) * 8.5f + (Hash01(seed++, 11) - 0.5f) * 2.5f;
                float wz = wagonCenter.y + (w / 3 - 1) * 7.5f + (Hash01(seed++, 17) - 0.5f) * 2.5f;
                float wy = SarhuTerrainMath.SampleHeight(wx, wz);
                Quaternion rot = Quaternion.Euler(0f, 75f + (Hash01(seed++, 23) - 0.5f) * 32f, 0f);
                Vector3 pos = new Vector3(wx, wy, wz);

                // 偏厢车木箱底盘与护板
                AddCylinderSegment(wood, pos + rot * new Vector3(-0.9f, 0.65f, -1.5f), pos + rot * new Vector3(-0.9f, 0.65f, 1.8f), 0.08f, 6);
                AddCylinderSegment(wood, pos + rot * new Vector3(0.9f, 0.65f, -1.5f), pos + rot * new Vector3(0.9f, 0.65f, 1.8f), 0.08f, 6);
                AddQuad(wood,
                    pos + rot * new Vector3(-0.95f, 1.55f, -1.3f),
                    pos + rot * new Vector3(-0.95f, 1.55f, 1.3f),
                    pos + rot * new Vector3(-0.95f, 0.65f, 1.3f),
                    pos + rot * new Vector3(-0.95f, 0.65f, -1.3f), false);
                AddQuad(wood,
                    pos + rot * new Vector3(0.95f, 1.55f, 1.3f),
                    pos + rot * new Vector3(0.95f, 1.55f, -1.3f),
                    pos + rot * new Vector3(0.95f, 0.65f, -1.3f),
                    pos + rot * new Vector3(0.95f, 0.65f, 1.3f), false);

                // 重炮炮管滞留车上（佛郎机/大将军炮滞留河西未能过河）
                AddTaperedSegment(iron, pos + rot * new Vector3(0f, 1.15f, -0.6f), pos + rot * new Vector3(0f, 1.28f, 1.45f), 0.14f, 0.10f, 8);
            }

            // 2. 苏子河东北岸 · 界藩山吉林崖要塞筑城石木胸墙 (132, -64)
            Vector2 cliff = SarhuWorld.JilinCliffCenter;
            for (int i = 0; i < 28; i++)
            {
                float ang = Mathf.Lerp(1.65f, 3.85f, (float)i / 27f); // 面向西南侧杜松过河先锋的半环高崖防线
                float r = 24f + (Hash01(seed++, 31) - 0.5f) * 2.2f;
                float cx = cliff.x + Mathf.Cos(ang) * r;
                float cz = cliff.y + Mathf.Sin(ang) * r;
                float cy = SarhuTerrainMath.SampleHeight(cx, cz);

                AddSharpenedLog(wood, new Vector3(cx, cy - 0.4f, cz), Quaternion.Euler(8f, -ang * Mathf.Rad2Deg, 0f), 0.15f, 3.1f);
                if (i % 2 == 0)
                {
                    AddFacetedRock(rock, new Vector3(cx, cy + 0.45f, cz), Quaternion.Euler(0f, i * 25f, 0f), new Vector3(1.6f, 1.1f, 1.4f), ref seed);
                }
            }

            CreateBatchedObject("HistoricalWagonsAndJilinPalisade", parent, wood.ToMesh("WagonsAndJilinWood"), SarhuTextureFactory.GetWoodBarkMaterial(), true);
            CreateBatchedObject("StrandedWagonCannonsIron", parent, iron.ToMesh("StrandedCannonIron"), SarhuTextureFactory.GetDarkIronMaterial(), true);
            CreateBatchedObject("JilinCliffFortressRocks", parent, rock.ToMesh("JilinFortressRocks"), SarhuTextureFactory.GetRockMaterial(), true);
        }

        private static void BuildAnimatedMingBanners(Transform parent, SarhuEnvironmentController ctrl)
        {
            var bannerCoords = new (Vector2 pos, float poleH, float yaw, float phase)[]
            {
                (SarhuWorld.VanguardCenter + new Vector2(-6.0f,  0.0f), 7.2f, 82f, 0.0f), // 北岸杜松过河千人先锋帅旗
                (SarhuWorld.VanguardCenter + new Vector2(10.0f, -28.0f), 6.0f, 76f, 1.1f), // 北岸王宣骑营左翼旗
                (SarhuWorld.VanguardCenter + new Vector2(10.0f,  24.0f), 6.0f, 88f, 2.2f), // 北岸赵梦麟骑营右翼旗
                (SarhuWorld.CampCenter + new Vector2(-3.5f,  4.0f), 6.8f, 38f, 3.1f),     // 南岸萨尔浒山大营中军旗
                (SarhuWorld.CampCenter + new Vector2(18.0f, -6.5f), 5.6f, 44f, 4.2f),     // 南岸萨尔浒山大营东旗
                (SarhuWorld.StrandedWagonsCenter + new Vector2(2.5f, 2.0f), 5.8f, 65f, 5.1f), // 河西滞留车营军旗
            };

            for (int i = 0; i < bannerCoords.Length; i++)
            {
                var spec = bannerCoords[i];
                float wy = SarhuTerrainMath.SampleHeight(spec.pos.x, spec.pos.y);

                GameObject root = new GameObject("MingBanner_" + i);
                root.transform.SetParent(parent, false);
                root.transform.position = new Vector3(spec.pos.x, wy, spec.pos.y);
                root.transform.rotation = Quaternion.Euler(0f, spec.yaw, 0f);

                var poleBuilder = new MeshBatchBuilder();
                AddCylinderSegment(poleBuilder, new Vector3(0f, -0.5f, 0f), new Vector3(0f, spec.poleH, 0f), 0.058f, 10);
                CreateBatchedObject("BannerPole_" + i, root.transform, poleBuilder.ToMesh("BannerPole"), SarhuTextureFactory.GetWoodPolishedMaterial(), true);

                var tipBuilder = new MeshBatchBuilder();
                AddSharpenedLogBetween(tipBuilder, new Vector3(0f, spec.poleH - 0.05f, 0f), new Vector3(0f, spec.poleH + 0.50f, 0f), 0.044f);
                CreateBatchedObject("BannerFinial_" + i, root.transform, tipBuilder.ToMesh("BannerFinial"), SarhuTextureFactory.GetDarkIronMaterial(), true);

                const int segX = 14;
                const int segY = 8;
                float flagW = i == 0 ? 2.55f : 2.15f;
                float flagH = i == 0 ? 1.45f : 1.24f;

                var baseVerts = new Vector3[(segX + 1) * (segY + 1)];
                var workVerts = new Vector3[baseVerts.Length];
                var uvs = new Vector2[baseVerts.Length];
                var tris = new int[segX * segY * 6];

                for (int iy = 0; iy <= segY; iy++)
                {
                    float fy = (float)iy / segY;
                    for (int ix = 0; ix <= segX; ix++)
                    {
                        float fx = (float)ix / segX;
                        float taper = 1f - fx * 0.14f;
                        int idx = iy * (segX + 1) + ix;
                        baseVerts[idx] = new Vector3(fx * flagW, (fy - 0.5f) * flagH * taper, 0f);
                        workVerts[idx] = baseVerts[idx];
                        uvs[idx] = new Vector2(fx, fy);
                    }
                }

                int ti = 0;
                int stride = segX + 1;
                for (int iy = 0; iy < segY; iy++)
                {
                    for (int ix = 0; ix < segX; ix++)
                    {
                        int a = iy * stride + ix;
                        int b = a + 1;
                        int c = a + stride;
                        int d = c + 1;
                        tris[ti++] = a; tris[ti++] = c; tris[ti++] = b;
                        tris[ti++] = b; tris[ti++] = c; tris[ti++] = d;
                    }
                }

                Mesh flagMesh = new Mesh { name = "MingFlagCloth_" + i };
                flagMesh.MarkDynamic();
                flagMesh.vertices = workVerts;
                flagMesh.uv = uvs;
                flagMesh.triangles = tris;
                flagMesh.RecalculateNormals();

                GameObject clothGo = new GameObject("BannerCloth_" + i);
                clothGo.transform.SetParent(root.transform, false);
                clothGo.transform.localPosition = new Vector3(0.05f, spec.poleH - flagH * 0.56f, 0f);

                clothGo.AddComponent<MeshFilter>().sharedMesh = flagMesh;
                MeshRenderer mr = clothGo.AddComponent<MeshRenderer>();
                mr.sharedMaterial = SarhuTextureFactory.GetFlagMingMaterial();
                mr.shadowCastingMode = ShadowCastingMode.On;
                mr.receiveShadows = true;

                ctrl.Flags.Add(new SarhuEnvironmentController.AnimatedFlag
                {
                    Mesh = flagMesh,
                    BaseVerts = baseVerts,
                    WorkVerts = workVerts,
                    Width = flagW,
                    Phase = spec.phase
                });
            }
        }

        // ------------------------------------------------------------------
        // 5A. ~360 株分批辽东雪林（枯枝落叶乔木 + 积雪覆顶暗绿针叶松）
        // ------------------------------------------------------------------

        private static void BuildWinterForestTrees(Transform parent)
        {
            var barkBuilder = new MeshBatchBuilder();
            var pineFoliageBuilder = new MeshBatchBuilder();
            var pineSnowBuilder = new MeshBatchBuilder();

            int seed = 4391;
            int placed = 0;
            const int targetTrees = 360;

            for (int attempt = 0; attempt < 6800 && placed < targetTrees; attempt++)
            {
                float wx = (Hash01(seed++, 11) * 2f - 1f) * (SarhuWorld.Half - 6f);
                float wz = (Hash01(seed++, 19) * 2f - 1f) * (SarhuWorld.Half - 6f);

                if (!SarhuTerrainMath.IsInForestZone(wx, wz)) continue;
                if (SarhuTerrainMath.IsInCampZone(wx, wz)) continue;
                if (SarhuTerrainMath.SampleRiverSignedDist(wx, wz) < 8.5f) continue;
                if (SarhuTerrainMath.DistToPath(wx, wz, SarhuWorld.WithdrawalWaypoints) < 11.5f) continue;
                if (!IsClearOfMingSpawns(new Vector2(wx, wz), 8.5f)) continue;

                float wy = SarhuTerrainMath.SampleHeight(wx, wz);
                float scale = 0.85f + Hash01(seed++, 31) * 0.82f;
                float yaw = Hash01(seed++, 43) * 360f;
                bool isPine = Hash01(seed++, 59) < 0.56f; // 辽东雪山针叶松占 56%，落叶枯枝乔木占 44%

                if (isPine)
                    AddSnowPineTree(barkBuilder, pineFoliageBuilder, pineSnowBuilder, new Vector3(wx, wy - 0.42f, wz), scale, yaw, ref seed);
                else
                    AddWinterDeciduousTree(barkBuilder, new Vector3(wx, wy - 0.42f, wz), scale, yaw, ref seed);

                placed++;
            }

            CreateBatchedObject("WinterForestBark", parent, barkBuilder.ToMesh("ForestWood"), SarhuTextureFactory.GetWoodBarkMaterial(), true);
            CreateBatchedObject("WinterForestPineFoliage", parent, pineFoliageBuilder.ToMesh("ForestSnowPine"), SarhuTextureFactory.GetSnowPineMaterial(), true);
            CreateBatchedObject("WinterForestPineSnowCaps", parent, pineSnowBuilder.ToMesh("ForestPineSnowCaps"), SarhuTextureFactory.GetSnowCapMaterial(), true);
        }

        private static void AddWinterDeciduousTree(
            MeshBatchBuilder bark, Vector3 basePos, float scale, float yawDeg, ref int seed)
        {
            float trunkH = 5.2f * scale;
            float baseR = 0.27f * scale;
            Quaternion baseRot = Quaternion.Euler(0f, yawDeg, 0f);

            Vector3 p0 = basePos;
            Vector3 p1 = p0 + baseRot * new Vector3(0.10f * scale, trunkH * 0.36f, 0.06f * scale);
            Vector3 p2 = p1 + baseRot * new Vector3(-0.15f * scale, trunkH * 0.34f, 0.12f * scale);
            Vector3 p3 = p2 + baseRot * new Vector3(0.11f * scale, trunkH * 0.30f, -0.09f * scale);

            AddTaperedSegment(bark, p0, p1, baseR * 1.18f, baseR * 0.84f, 6);
            AddTaperedSegment(bark, p1, p2, baseR * 0.84f, baseR * 0.60f, 6);
            AddTaperedSegment(bark, p2, p3, baseR * 0.60f, baseR * 0.36f, 5);

            int branchCount = 4 + (seed % 2);
            for (int b = 0; b < branchCount; b++)
            {
                float az = (b / (float)branchCount) * Mathf.PI * 2f + Hash01(seed++, 7) * 0.65f;
                Vector3 anchor = Vector3.Lerp(p1, p3, 0.38f + (b / (float)branchCount) * 0.62f);
                float len = (2.1f + Hash01(seed++, 13) * 1.5f) * scale;
                float pitch = 0.55f + Hash01(seed++, 17) * 0.45f;

                Vector3 dir = new Vector3(Mathf.Cos(az) * Mathf.Cos(pitch), Mathf.Sin(pitch), Mathf.Sin(az) * Mathf.Cos(pitch)).normalized;
                Vector3 mid = anchor + dir * (len * 0.55f) + Vector3.up * (0.24f * scale);
                Vector3 tip = anchor + dir * len + Vector3.up * (0.38f * scale);

                float br = baseR * (0.40f - (b / (float)branchCount) * 0.11f);
                AddTaperedSegment(bark, anchor, mid, br, br * 0.60f, 5);
                AddTaperedSegment(bark, mid, tip, br * 0.60f, br * 0.22f, 4);

                for (int sub = -1; sub <= 1; sub += 2)
                {
                    float subAz = az + sub * (0.55f + Hash01(seed++, 23) * 0.35f);
                    Vector3 subDir = new Vector3(Mathf.Cos(subAz) * 0.78f, 0.62f, Mathf.Sin(subAz) * 0.78f).normalized;
                    AddTaperedSegment(bark, mid, mid + subDir * (len * 0.50f), br * 0.48f, br * 0.15f, 4);
                }
            }
        }

        private static void AddSnowPineTree(
            MeshBatchBuilder bark, MeshBatchBuilder foliage, MeshBatchBuilder snowCap,
            Vector3 basePos, float scale, float yawDeg, ref int seed)
        {
            float trunkH = 7.2f * scale;
            float baseR = 0.25f * scale;

            Vector3 p0 = basePos;
            Vector3 p1 = p0 + new Vector3(0f, trunkH * 0.5f, 0f);
            Vector3 p2 = p0 + new Vector3(0.07f * scale, trunkH, -0.05f * scale);

            AddTaperedSegment(bark, p0, p1, baseR * 1.15f, baseR * 0.72f, 6);
            AddTaperedSegment(bark, p1, p2, baseR * 0.72f, baseR * 0.18f, 5);

            const int tiers = 5;
            for (int t = 0; t < tiers; t++)
            {
                float f = (float)t / (tiers - 1);
                float tierY = Mathf.Lerp(trunkH * 0.32f, trunkH * 0.94f, f);
                float tierR = Mathf.Lerp(2.45f, 0.64f, Mathf.Pow(f, 0.85f)) * scale;
                float tierH = Mathf.Lerp(1.52f, 0.84f, f) * scale;
                Vector3 tierCenter = basePos + new Vector3(0f, tierY, 0f);
                AddOrganicPineTier(foliage, tierCenter, tierR, tierH, yawDeg + t * 33f, ref seed);

                // 上 3 层加覆顶雪帽，立体呼应冬日雪林
                if (t >= 2)
                {
                    AddOrganicPineTier(snowCap, tierCenter + Vector3.up * (0.14f * scale), tierR * 0.74f, tierH * 0.82f, yawDeg + t * 33f + 12f, ref seed);
                }
            }
        }

        private static void AddOrganicPineTier(
            MeshBatchBuilder mb, Vector3 center, float radius, float height, float yawDeg, ref int seed)
        {
            const int lobes = 8;
            int apex = mb.AddVertex(center + Vector3.up * height, new Vector2(0.5f, 1f));
            int botCenter = mb.AddVertex(center + Vector3.up * (height * 0.18f), new Vector2(0.5f, 0f));
            int ringStart = mb.VertexCount;

            for (int i = 0; i < lobes; i++)
            {
                float ang = yawDeg * Mathf.Deg2Rad + (i / (float)lobes) * Mathf.PI * 2f;
                float wave = (i % 2 == 0) ? 1.08f : 0.76f;
                float jitter = 0.88f + Hash01(seed++, 17) * 0.24f;
                float r = radius * wave * jitter;
                float droop = (i % 2 == 0) ? -0.18f * height : 0.08f * height;

                Vector3 p = center + new Vector3(Mathf.Cos(ang) * r, droop, Mathf.Sin(ang) * r);
                mb.AddVertex(p, new Vector2(i / (float)lobes, 0f));
            }

            for (int i = 0; i < lobes; i++)
            {
                int a = ringStart + i;
                int b = ringStart + ((i + 1) % lobes);
                mb.AddTri(apex, b, a);
                mb.AddTri(botCenter, a, b);
            }
        }

        // ------------------------------------------------------------------
        // 5B. ~190 块陡坡冷硬辽东花岗岩碎岩
        // ------------------------------------------------------------------

        private static void BuildSculptedRocks(Transform parent)
        {
            var rockBuilder = new MeshBatchBuilder();
            int seed = 6551;
            int count = 0;

            for (int attempt = 0; attempt < 2800 && count < 190; attempt++)
            {
                float wx = (Hash01(seed++, 13) * 2f - 1f) * (SarhuWorld.Half - 6f);
                float wz = (Hash01(seed++, 29) * 2f - 1f) * (SarhuWorld.Half - 6f);

                if (SarhuTerrainMath.IsInCampZone(wx, wz)) continue;
                if (SarhuTerrainMath.IsInRiverFord(wx, wz)) continue;
                if (SarhuTerrainMath.SampleRiverSignedDist(wx, wz) < 2.5f) continue;
                if (SarhuTerrainMath.DistToPath(wx, wz, SarhuWorld.WithdrawalWaypoints) < 9.5f) continue;
                if (!IsClearOfMingSpawns(new Vector2(wx, wz), 9f)) continue;

                float slope = SarhuTerrainMath.SampleSlope(wx, wz);
                bool prefer = slope > 0.28f || Hash01(seed++, 41) < 0.14f;
                if (!prefer) continue;

                float wy = SarhuTerrainMath.SampleHeight(wx, wz);
                float sx = 1.0f + Hash01(seed++, 53) * 2.4f;
                float sy = 0.65f + Hash01(seed++, 61) * 1.45f;
                float sz = 0.95f + Hash01(seed++, 73) * 2.2f;

                Quaternion rot = Quaternion.Euler(
                    (Hash01(seed++, 83) - 0.5f) * 28f,
                    Hash01(seed++, 97) * 360f,
                    (Hash01(seed++, 101) - 0.5f) * 28f);

                AddFacetedRock(rockBuilder, new Vector3(wx, wy - sy * 0.30f, wz), rot, new Vector3(sx, sy, sz), ref seed);
                count++;
            }

            CreateBatchedObject("LiaodongGraniteRocks", parent, rockBuilder.ToMesh("LiaodongRocks"), SarhuTextureFactory.GetRockMaterial(), true);
        }

        private static void AddFacetedRock(
            MeshBatchBuilder mb, Vector3 center, Quaternion rot, Vector3 scale, ref int seed)
        {
            const int rings = 4;
            const int segs = 7;
            int localSeed = seed++;

            var pts = new Vector3[(rings + 1) * (segs + 1)];
            for (int r = 0; r <= rings; r++)
            {
                float phi = (float)r / rings * Mathf.PI;
                for (int s = 0; s <= segs; s++)
                {
                    int sw = s % segs;
                    float theta = (float)sw / segs * Mathf.PI * 2f;
                    Vector3 unit = new Vector3(
                        Mathf.Sin(phi) * Mathf.Cos(theta),
                        Mathf.Cos(phi),
                        Mathf.Sin(phi) * Mathf.Sin(theta));

                    float facet = 0.72f + Hash01(localSeed + r * 31 + sw * 7, 19) * 0.42f;
                    if (unit.y < -0.2f) unit.y *= 0.65f;
                    Vector3 local = new Vector3(unit.x * scale.x, unit.y * scale.y, unit.z * scale.z) * facet;
                    pts[r * (segs + 1) + s] = center + rot * local;
                }
            }

            int baseIdx = mb.VertexCount;
            for (int r = 0; r <= rings; r++)
            {
                for (int s = 0; s <= segs; s++)
                    mb.AddVertex(pts[r * (segs + 1) + s], new Vector2((float)s / segs, (float)r / rings));
            }

            int stride = segs + 1;
            for (int r = 0; r < rings; r++)
            {
                for (int s = 0; s < segs; s++)
                {
                    int a = baseIdx + r * stride + s;
                    int b = a + 1;
                    int c = a + stride;
                    int d = c + 1;
                    mb.AddTri(a, b, c);
                    mb.AddTri(b, d, c);
                }
            }
        }

        // ------------------------------------------------------------------
        // 5C. ~1400 簇露雪枯草分批合并网格（5 批次低 DrawCall）
        // ------------------------------------------------------------------

        private static void BuildBatchedDryGrass(Transform parent)
        {
            const int totalTufts = 1400;
            const int tuftsPerBatch = 280;
            int seed = 9187;
            int placed = 0;
            int batchIndex = 0;

            var batch = new MeshBatchBuilder();

            for (int attempt = 0; attempt < 5500 && placed < totalTufts; attempt++)
            {
                float wx = (Hash01(seed++, 11) * 2f - 1f) * (SarhuWorld.Half - 5f);
                float wz = (Hash01(seed++, 23) * 2f - 1f) * (SarhuWorld.Half - 5f);

                if (SarhuTerrainMath.SampleRiverSignedDist(wx, wz) < 3.5f) continue;
                if (Vector2.Distance(new Vector2(wx, wz), SarhuWorld.CampCenter) < SarhuWorld.CampRadius - 4f) continue;
                if (SarhuTerrainMath.DistToPath(wx, wz, SarhuWorld.WithdrawalWaypoints) < 6.5f) continue;
                if (SarhuTerrainMath.SampleSlope(wx, wz) > 0.56f) continue;

                float wy = SarhuTerrainMath.SampleHeight(wx, wz);
                if (wy < SarhuWorld.WaterLevel + 0.5f) continue;

                float tuftScale = 0.78f + Hash01(seed++, 37) * 0.78f;
                AddDryGrassTuft(batch, new Vector3(wx, wy - 0.03f, wz), tuftScale, ref seed);
                placed++;

                if (placed % tuftsPerBatch == 0 || placed == totalTufts)
                {
                    CreateBatchedObject(
                        "WinterDryGrassBatch_" + batchIndex,
                        parent,
                        batch.ToMesh("DryGrassBatch_" + batchIndex),
                        SarhuTextureFactory.GetDryGrassMaterial(),
                        false);
                    batch = new MeshBatchBuilder();
                    batchIndex++;
                }
            }
        }

        private static void AddDryGrassTuft(MeshBatchBuilder mb, Vector3 groundPos, float scale, ref int seed)
        {
            const int blades = 5;
            for (int i = 0; i < blades; i++)
            {
                float ang = (i / (float)blades) * Mathf.PI * 2f + Hash01(seed++, 13) * 0.8f;
                float h = (0.38f + Hash01(seed++, 29) * 0.36f) * scale;
                float w = (0.045f + Hash01(seed++, 41) * 0.025f) * scale;
                float lean = (0.14f + Hash01(seed++, 53) * 0.25f) * scale;

                Vector3 rad = new Vector3(Mathf.Cos(ang), 0f, Mathf.Sin(ang));
                Vector3 side = new Vector3(-rad.z, 0f, rad.x);

                Vector3 root = groundPos + rad * (0.05f * scale);
                Vector3 bL = root - side * w;
                Vector3 bR = root + side * w;
                Vector3 mL = root + Vector3.up * (h * 0.55f) + rad * (lean * 0.45f) - side * (w * 0.55f);
                Vector3 mR = root + Vector3.up * (h * 0.55f) + rad * (lean * 0.45f) + side * (w * 0.55f);
                Vector3 tip = root + Vector3.up * h + rad * lean;

                int i0 = mb.AddVertex(bL, new Vector2(0f, 0f));
                int i1 = mb.AddVertex(bR, new Vector2(1f, 0f));
                int i2 = mb.AddVertex(mL, new Vector2(0f, 0.55f));
                int i3 = mb.AddVertex(mR, new Vector2(1f, 0.55f));
                int i4 = mb.AddVertex(tip, new Vector2(0.5f, 1f));

                mb.AddTri(i0, i2, i1);
                mb.AddTri(i1, i2, i3);
                mb.AddTri(i2, i4, i3);
            }
        }

        // ------------------------------------------------------------------
        // 5D. 540m 辽东崇山峻岭雪峰环（半径 178m..540m，5 圈拔高至 +135m，无现代水库岸线）
        // ------------------------------------------------------------------

        private static void BuildDistantMountainRing(Transform parent)
        {
            const int radialSegs = 128;
            const int rings = 5;
            float[] radii = { 166f, 204f, 268f, 360f, 480f };

            var verts = new Vector3[(rings + 1) * (radialSegs + 1)];
            var uvs = new Vector2[verts.Length];
            var tris = new int[rings * radialSegs * 6];

            for (int r = 0; r <= rings; r++)
            {
                float radius = r == 0 ? 162f : radii[Mathf.Min(r - 1, radii.Length - 1)];
                for (int s = 0; s <= radialSegs; s++)
                {
                    float u = (float)s / radialSegs;
                    float ang = u * Mathf.PI * 2f;
                    float wx = Mathf.Cos(ang) * radius;
                    float wz = Mathf.Sin(ang) * radius;

                    float h;
                    if (r == 0)
                    {
                        float cx = Mathf.Clamp(wx, -SarhuWorld.Half, SarhuWorld.Half);
                        float cz = Mathf.Clamp(wz, -SarhuWorld.Half, SarhuWorld.Half);
                        h = SarhuTerrainMath.SampleHeight(cx, cz) - 2.2f;
                    }
                    else
                    {
                        // 多重谐波尖锐雪岭脊线，北/西/东崇山巍峨拔高至 +155m，河谷南北两口自然下切
                        float ridge1 = Mathf.Abs(Mathf.Sin(ang * 4.5f + 0.6f));
                        float ridge2 = Mathf.Abs(Mathf.Cos(ang * 11f - 1.2f));
                        float crag = Mathf.Sin(ang * 23f + r * 1.3f) * 0.5f + 0.5f;

                        // 南北河谷出口自然略低形成峡谷远景透视
                        float riverSouthPass = 1f - 0.48f * Mathf.Exp(-Mathf.Pow(Mathf.DeltaAngle(ang * Mathf.Rad2Deg, 82f) / 18f, 2f));
                        float riverNorthPass = 1f - 0.35f * Mathf.Exp(-Mathf.Pow(Mathf.DeltaAngle(ang * Mathf.Rad2Deg, -85f) / 16f, 2f));
                        float passFactor = riverSouthPass * riverNorthPass;

                        float ringProfile = r == 1 ? 0.42f : (r == 2 ? 0.78f : (r == 3 ? 1.12f : (r == 4 ? 1.18f : 0.35f)));
                        float peakH = (24f + ridge1 * 38f + ridge2 * 24f + crag * 16f) * ringProfile * passFactor;
                        h = r == 5 ? (peakH - 14f) : peakH;
                    }

                    int idx = r * (radialSegs + 1) + s;
                    verts[idx] = new Vector3(wx, h, wz);
                    // V 轴直接绑定海拔高度带 (0=山脚暗松, 1=皑皑雪峰顶)，配合 DistantMountainAlbedo 完美分色！
                    float vElev = Mathf.Clamp01((h + 2f) / 68f);
                    uvs[idx] = new Vector2(u * 12f, vElev);
                }
            }

            int ti = 0;
            int stride = radialSegs + 1;
            for (int r = 0; r < rings; r++)
            {
                for (int s = 0; s < radialSegs; s++)
                {
                    int a = r * stride + s;
                    int b = a + 1;
                    int c = a + stride;
                    int d = c + 1;
                    tris[ti++] = a; tris[ti++] = b; tris[ti++] = c;
                    tris[ti++] = b; tris[ti++] = d; tris[ti++] = c;
                }
            }

            Mesh m = new Mesh { name = "DistantSnowMountainRing_540m" };
            m.SetVertices(verts);
            m.SetUVs(0, uvs);
            m.SetTriangles(tris, 0);
            m.RecalculateNormals();
            m.RecalculateTangents();

            GameObject go = new GameObject("DistantSnowMountainRing");
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = m;
            MeshRenderer mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = SarhuTextureFactory.GetDistantMountainMaterial();
            mr.shadowCastingMode = ShadowCastingMode.Off;
            mr.receiveShadows = false;
        }

        // ------------------------------------------------------------------
        // 6. 玩法可读层：扩建营界虚线 + 西南峡谷撤离流动光带 + 出口双界碑
        // ------------------------------------------------------------------

        private static void BuildCampBoundaryDashedRing(Transform parent)
        {
            Mesh m = BuildGroundDashedRingMesh(SarhuWorld.CampCenter, SarhuWorld.CampRadius + 0.8f, 0.42f, 52, 0.56f, 0.14f);
            Material mat = SarhuTextureFactory.CreateUnlitMaterial(
                "CampPerimeterGold_URP", new Color(0.86f, 0.76f, 0.48f, 0.40f), null, true, false, true);

            GameObject go = new GameObject("CampBoundaryRing");
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = m;
            MeshRenderer mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = mat;
            mr.shadowCastingMode = ShadowCastingMode.Off;
            mr.receiveShadows = false;
        }

        private static Material BuildWithdrawalPathRibbon(Transform parent)
        {
            List<Vector2> smoothPts = SampleSmoothPath(SarhuWorld.WithdrawalWaypoints, 72);
            float halfW = 2.85f;
            int count = smoothPts.Count;

            var verts = new Vector3[count * 2];
            var uvs = new Vector2[count * 2];
            var tris = new int[(count - 1) * 6];

            float totalLen = 0f;
            for (int i = 1; i < count; i++)
                totalLen += Vector2.Distance(smoothPts[i], smoothPts[i - 1]);

            float accum = 0f;
            for (int i = 0; i < count; i++)
            {
                if (i > 0) accum += Vector2.Distance(smoothPts[i], smoothPts[i - 1]);
                Vector2 dir;
                if (i == 0) dir = (smoothPts[1] - smoothPts[0]).normalized;
                else if (i == count - 1) dir = (smoothPts[i] - smoothPts[i - 1]).normalized;
                else dir = (smoothPts[i + 1] - smoothPts[i - 1]).normalized;

                Vector2 right = new Vector2(dir.y, -dir.x);
                Vector2 pL = smoothPts[i] - right * halfW;
                Vector2 pR = smoothPts[i] + right * halfW;

                verts[i * 2] = new Vector3(pL.x, SarhuTerrainMath.SampleHeight(pL.x, pL.y) + 0.16f, pL.y);
                verts[i * 2 + 1] = new Vector3(pR.x, SarhuTerrainMath.SampleHeight(pR.x, pR.y) + 0.16f, pR.y);

                float vCoord = accum / Mathf.Max(totalLen, 1f);
                uvs[i * 2] = new Vector2(0f, vCoord);
                uvs[i * 2 + 1] = new Vector2(1f, vCoord);
            }

            int ti = 0;
            for (int i = 0; i < count - 1; i++)
            {
                int l0 = i * 2;
                int r0 = l0 + 1;
                int l1 = l0 + 2;
                int r1 = l0 + 3;
                tris[ti++] = l0; tris[ti++] = l1; tris[ti++] = r0;
                tris[ti++] = r0; tris[ti++] = l1; tris[ti++] = r1;
            }

            Mesh m = new Mesh { name = "WithdrawalPathRibbon" };
            m.SetVertices(verts);
            m.SetUVs(0, uvs);
            m.SetTriangles(tris, 0);
            m.RecalculateNormals();

            Material mat = SarhuTextureFactory.CreateUnlitMaterial(
                "WithdrawalFlow_URP",
                new Color(0.94f, 0.82f, 0.48f, 0.56f),
                SarhuTextureFactory.WithdrawalFlowTex,
                true, false, true);

            GameObject go = new GameObject("WithdrawalPathRibbon");
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = m;
            MeshRenderer mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = mat;
            mr.shadowCastingMode = ShadowCastingMode.Off;
            mr.receiveShadows = false;

            return mat;
        }

        private static void BuildEvacuationExitMarkers(Transform parent)
        {
            Mesh ringMesh = BuildGroundDashedRingMesh(SarhuWorld.EvacCenter, SarhuWorld.EvacRadius, 0.48f, 32, 0.58f, 0.16f);
            Material ringMat = SarhuTextureFactory.CreateUnlitMaterial(
                "EvacZoneGold_URP", new Color(0.92f, 0.80f, 0.45f, 0.56f), null, true, false, true);

            GameObject ringGo = new GameObject("EvacZoneRing");
            ringGo.transform.SetParent(parent, false);
            ringGo.AddComponent<MeshFilter>().sharedMesh = ringMesh;
            MeshRenderer rmr = ringGo.AddComponent<MeshRenderer>();
            rmr.sharedMaterial = ringMat;
            rmr.shadowCastingMode = ShadowCastingMode.Off;
            rmr.receiveShadows = false;

            var postBuilder = new MeshBatchBuilder();
            var pennantBuilder = new MeshBatchBuilder();

            Vector2 dir = (SarhuWorld.WithdrawalWaypoints[SarhuWorld.WithdrawalWaypoints.Length - 1] -
                           SarhuWorld.WithdrawalWaypoints[SarhuWorld.WithdrawalWaypoints.Length - 2]).normalized;
            Vector2 side = new Vector2(-dir.y, dir.x);

            for (int s = -1; s <= 1; s += 2)
            {
                Vector2 pt = SarhuWorld.EvacCenter - dir * 6.5f + side * (s * 7.2f);
                float wy = SarhuTerrainMath.SampleHeight(pt.x, pt.y);
                Vector3 basePos = new Vector3(pt.x, wy - 0.45f, pt.y);

                AddSharpenedLog(postBuilder, basePos, Quaternion.Euler(0f, s * 25f, 0f), 0.18f, 4.4f);
                AddCylinderSegment(postBuilder,
                    new Vector3(pt.x, wy + 2.9f, pt.y) - new Vector3(side.x, 0f, side.y) * 0.65f,
                    new Vector3(pt.x, wy + 2.9f, pt.y) + new Vector3(side.x, 0f, side.y) * 0.65f,
                    0.095f, 6);

                Vector3 topA = new Vector3(pt.x, wy + 3.45f, pt.y);
                Vector3 topB = topA + new Vector3(dir.x, -0.15f, dir.y) * 1.35f;
                Vector3 botA = topA + Vector3.down * 0.72f;
                Vector3 botB = topB + Vector3.down * 0.44f;
                AddQuad(pennantBuilder, topA, topB, botB, botA, false);
            }

            CreateBatchedObject("EvacWoodenMarkers", parent, postBuilder.ToMesh("EvacMarkersWood"), SarhuTextureFactory.GetWoodBarkMaterial(), true);
            Material pennantMat = SarhuTextureFactory.CreateLitMaterial(
                "EvacPennant_URP", new Color(0.84f, 0.72f, 0.40f), SarhuTextureFactory.CanvasTentAlbedo, null, 0f, 0f, 0.2f, true, Vector2.one);
            CreateBatchedObject("EvacMarkerPennants", parent, pennantBuilder.ToMesh("EvacPennants"), pennantMat, true);
        }

        // ------------------------------------------------------------------
        // 几何拼接辅助工具（已验证全外向法线绕序）
        // ------------------------------------------------------------------

        private static Mesh BuildUnitQuad()
        {
            Mesh m = new Mesh { name = "EnvUnitQuad" };
            m.SetVertices(new[]
            {
                new Vector3(-0.5f, -0.5f, 0f),
                new Vector3( 0.5f, -0.5f, 0f),
                new Vector3( 0.5f,  0.5f, 0f),
                new Vector3(-0.5f,  0.5f, 0f),
            });
            m.SetUVs(0, new[]
            {
                new Vector2(0f, 0f),
                new Vector2(1f, 0f),
                new Vector2(1f, 1f),
                new Vector2(0f, 1f),
            });
            m.SetTriangles(new[] { 0, 2, 1, 0, 3, 2 }, 0);
            m.RecalculateNormals();
            return m;
        }

        private static Mesh BuildGroundDashedRingMesh(
            Vector2 center, float radius, float width, int dashCount, float dutyCycle, float yOffset)
        {
            var mb = new MeshBatchBuilder();
            float step = Mathf.PI * 2f / dashCount;
            const int subSegs = 3;

            for (int d = 0; d < dashCount; d++)
            {
                float a0 = d * step;
                float a1 = a0 + step * dutyCycle;
                int baseIdx = mb.VertexCount;

                for (int s = 0; s <= subSegs; s++)
                {
                    float ang = Mathf.Lerp(a0, a1, (float)s / subSegs);
                    float cs = Mathf.Cos(ang);
                    float sn = Mathf.Sin(ang);

                    float ix = center.x + cs * (radius - width * 0.5f);
                    float iz = center.y + sn * (radius - width * 0.5f);
                    float ox = center.x + cs * (radius + width * 0.5f);
                    float oz = center.y + sn * (radius + width * 0.5f);

                    mb.AddVertex(new Vector3(ix, SarhuTerrainMath.SampleHeight(ix, iz) + yOffset, iz), new Vector2(0f, (float)s / subSegs));
                    mb.AddVertex(new Vector3(ox, SarhuTerrainMath.SampleHeight(ox, oz) + yOffset, oz), new Vector2(1f, (float)s / subSegs));
                }

                for (int s = 0; s < subSegs; s++)
                {
                    int i0 = baseIdx + s * 2;
                    int o0 = i0 + 1;
                    int i1 = i0 + 2;
                    int o1 = i0 + 3;
                    mb.AddTri(i0, o0, i1);
                    mb.AddTri(o0, o1, i1);
                }
            }

            return mb.ToMesh("DashedGroundRing");
        }

        private static List<Vector2> SampleSmoothPath(Vector2[] controlPts, int totalSamples)
        {
            var result = new List<Vector2>(totalSamples + 1);
            int n = controlPts.Length;
            if (n < 2) return result;

            for (int i = 0; i <= totalSamples; i++)
            {
                float u = (float)i / totalSamples * (n - 1);
                int seg = Mathf.Clamp(Mathf.FloorToInt(u), 0, n - 2);
                float t = u - seg;

                Vector2 p0 = controlPts[Mathf.Max(0, seg - 1)];
                Vector2 p1 = controlPts[seg];
                Vector2 p2 = controlPts[seg + 1];
                Vector2 p3 = controlPts[Mathf.Min(n - 1, seg + 2)];

                float t2 = t * t;
                float t3 = t2 * t;
                Vector2 pt = 0.5f * (
                    (2f * p1) +
                    (-p0 + p2) * t +
                    (2f * p0 - 5f * p1 + 4f * p2 - p3) * t2 +
                    (-p0 + 3f * p1 - 3f * p2 + p3) * t3);
                result.Add(pt);
            }
            return result;
        }

        private static void AddSharpenedLog(MeshBatchBuilder mb, Vector3 basePos, Quaternion rot, float radius, float height)
        {
            Vector3 shaftTop = basePos + rot * new Vector3(0f, height * 0.86f, 0f);
            Vector3 tip = basePos + rot * new Vector3(0f, height, 0f);
            AddTaperedSegment(mb, basePos, shaftTop, radius * 1.06f, radius * 0.92f, 8);
            AddTaperedSegment(mb, shaftTop, tip, radius * 0.92f, 0.012f, 8);
        }

        private static void AddSharpenedLogBetween(MeshBatchBuilder mb, Vector3 a, Vector3 b, float radius)
        {
            Vector3 shoulder = Vector3.Lerp(a, b, 0.85f);
            AddTaperedSegment(mb, a, shoulder, radius, radius * 0.92f, 7);
            AddTaperedSegment(mb, shoulder, b, radius * 0.92f, 0.010f, 7);
        }

        private static void AddCylinderSegment(MeshBatchBuilder mb, Vector3 a, Vector3 b, float radius, int sides)
        {
            AddTaperedSegment(mb, a, b, radius, radius, sides);
        }

        private static void AddTaperedSegment(
            MeshBatchBuilder mb, Vector3 a, Vector3 b, float rA, float rB, int sides)
        {
            Vector3 axis = b - a;
            float len = axis.magnitude;
            if (len < 1e-4f) return;
            Vector3 up = axis / len;

            Vector3 right = Mathf.Abs(Vector3.Dot(up, Vector3.right)) < 0.9f
                ? Vector3.Cross(up, Vector3.right).normalized
                : Vector3.Cross(up, Vector3.forward).normalized;
            Vector3 fwd = Vector3.Cross(up, right).normalized;

            int baseIdx = mb.VertexCount;
            for (int i = 0; i <= sides; i++)
            {
                float u = (float)i / sides;
                float ang = u * Mathf.PI * 2f;
                Vector3 dir = Mathf.Cos(ang) * right + Mathf.Sin(ang) * fwd;
                mb.AddVertex(a + dir * rA, new Vector2(u, 0f));
                mb.AddVertex(b + dir * rB, new Vector2(u, len * 0.5f));
            }

            for (int i = 0; i < sides; i++)
            {
                int a0 = baseIdx + i * 2;
                int b0 = a0 + 1;
                int a1 = a0 + 2;
                int b1 = a0 + 3;
                mb.AddTri(a0, a1, b0);
                mb.AddTri(a1, b1, b0);
            }
        }

        private static void AddRopeLashing(MeshBatchBuilder mb, Vector3 center, float radius)
        {
            AddTaperedSegment(mb, center - Vector3.up * 0.09f, center + Vector3.up * 0.09f, radius, radius, 8);
        }

        private static void AddBarrel(MeshBatchBuilder wood, MeshBatchBuilder iron, Vector3 basePos, float radius, float height)
        {
            const int sides = 10;
            Vector3 p0 = basePos;
            Vector3 p1 = basePos + Vector3.up * (height * 0.5f);
            Vector3 p2 = basePos + Vector3.up * height;

            AddTaperedSegment(wood, p0, p1, radius * 0.88f, radius * 1.04f, sides);
            AddTaperedSegment(wood, p1, p2, radius * 1.04f, radius * 0.88f, sides);

            int topCenter = wood.AddVertex(p2, new Vector2(0.5f, 0.5f));
            int ringStart = wood.VertexCount;
            for (int i = 0; i < sides; i++)
            {
                float ang = (float)i / sides * Mathf.PI * 2f;
                wood.AddVertex(p2 + new Vector3(Mathf.Cos(ang) * radius * 0.88f, 0f, Mathf.Sin(ang) * radius * 0.88f), Vector2.zero);
            }
            for (int i = 0; i < sides; i++)
                wood.AddTri(topCenter, ringStart + ((i + 1) % sides), ringStart + i);

            AddTaperedSegment(iron, basePos + Vector3.up * (height * 0.22f), basePos + Vector3.up * (height * 0.29f), radius * 0.99f, radius * 1.02f, sides);
            AddTaperedSegment(iron, basePos + Vector3.up * (height * 0.71f), basePos + Vector3.up * (height * 0.78f), radius * 1.02f, radius * 0.99f, sides);
        }

        private static void AddGrainSack(MeshBatchBuilder mb, Vector3 center, Quaternion rot, float sx, float sy, float sz)
        {
            int seed = 77;
            AddFacetedRock(mb, center, rot, new Vector3(sx, sy, sz), ref seed);
        }

        private static void AddQuad(MeshBatchBuilder mb, Vector3 a, Vector3 b, Vector3 c, Vector3 d, bool flip)
        {
            int i0 = mb.AddVertex(a, new Vector2(0f, 1f));
            int i1 = mb.AddVertex(b, new Vector2(1f, 1f));
            int i2 = mb.AddVertex(c, new Vector2(1f, 0f));
            int i3 = mb.AddVertex(d, new Vector2(0f, 0f));
            if (!flip)
            {
                mb.AddTri(i0, i1, i2);
                mb.AddTri(i0, i2, i3);
            }
            else
            {
                mb.AddTri(i0, i2, i1);
                mb.AddTri(i0, i3, i2);
            }
        }

        private static void AddTriangle(MeshBatchBuilder mb, Vector3 a, Vector3 b, Vector3 c)
        {
            int i0 = mb.AddVertex(a, new Vector2(0.5f, 1f));
            int i1 = mb.AddVertex(b, new Vector2(0f, 0f));
            int i2 = mb.AddVertex(c, new Vector2(1f, 0f));
            mb.AddTri(i0, i1, i2);
        }

        private static GameObject CreateBatchedObject(string name, Transform parent, Mesh mesh, Material mat, bool castShadows)
        {
            GameObject go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            MeshRenderer mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = mat;
            mr.shadowCastingMode = castShadows ? ShadowCastingMode.On : ShadowCastingMode.Off;
            mr.receiveShadows = true;
            return go;
        }

        private static float Hash01(int seed, int salt)
        {
            unchecked
            {
                uint n = (uint)(seed * 73856093 ^ salt * 19349663);
                n = (n ^ (n >> 13)) * 1274126177u;
                return ((n ^ (n >> 16)) & 0x00FFFFFFu) / 16777215f;
            }
        }

        private sealed class MeshBatchBuilder
        {
            private readonly List<Vector3> _verts = new List<Vector3>(2048);
            private readonly List<Vector2> _uvs = new List<Vector2>(2048);
            private readonly List<int> _tris = new List<int>(4096);

            public int VertexCount => _verts.Count;

            public int AddVertex(Vector3 v, Vector2 uv)
            {
                int idx = _verts.Count;
                _verts.Add(v);
                _uvs.Add(uv);
                return idx;
            }

            public void AddTri(int a, int b, int c)
            {
                _tris.Add(a);
                _tris.Add(b);
                _tris.Add(c);
            }

            public Mesh ToMesh(string meshName)
            {
                Mesh m = new Mesh { name = meshName };
                if (_verts.Count > 60000)
                    m.indexFormat = IndexFormat.UInt32;
                m.SetVertices(_verts);
                m.SetUVs(0, _uvs);
                m.SetTriangles(_tris, 0);
                m.RecalculateNormals();
                m.RecalculateTangents();
                m.RecalculateBounds();
                return m;
            }
        }
    }
}
