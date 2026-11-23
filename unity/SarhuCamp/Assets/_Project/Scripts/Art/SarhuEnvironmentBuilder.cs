// ============================================================================
// 模块：SarhuEnvironmentBuilder（萨尔浒山留营 150x150 URP 战场环境）
// 职责：生成高精度山营地形与 MeshCollider、不规整尖头绑扎木栅与拒马、5 座粗帆布帐幕、
//       粮草堆、风摆暗朱红军旗、多枝杈落叶与暗松林缘、960 簇枯草、远山与淡金撤离光带。
// 红线：无双层望楼、无现代水库岸线、默认无全场积雪。
// ============================================================================
using System;
using System.Collections.Generic;
using SarhuCamp.Core;
using UnityEngine;
using UnityEngine.Rendering;

namespace SarhuCamp.Art
{
    /// <summary>
    /// 萨尔浒山留营动态环境驱动器：
    /// 驱动 2 面暗朱红明军军旗早春山风顶点波动，以及西南撤离通路淡金色流动光带 UV 滚动。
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

        internal readonly List<AnimatedFlag> Flags = new List<AnimatedFlag>(2);
        internal Material WithdrawalRibbonMaterial;
        internal MeshCollider TerrainCollider;

        private float _time;
        private static readonly int BaseMapStId = Shader.PropertyToID("_BaseMap_ST");

        private void Update()
        {
            _time += Time.deltaTime;

            // 1. 西南撤离淡金光带 UV 向出口方向平滑流动
            if (WithdrawalRibbonMaterial != null)
            {
                float offsetV = -_time * 0.55f;
                WithdrawalRibbonMaterial.SetVector(BaseMapStId, new Vector4(1f, 6.5f, 0f, offsetV));
            }

            // 2. 暗朱红明军军旗随辽东早春山风波动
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
                    float pin = Mathf.Clamp01(p.x * invW); // x=0 绑定于旗杆，x=Width 自由飘扬
                    float flutter = pin * pin;

                    float wave1 = Mathf.Sin(p.x * 3.8f - _time * 5.2f + flag.Phase) * 0.14f;
                    float wave2 = Mathf.Sin(p.x * 7.4f + p.y * 2.6f - _time * 8.1f + flag.Phase * 1.7f) * 0.05f;
                    float droop = -flutter * 0.06f + Mathf.Cos(p.x * 2.9f - _time * 4.4f + flag.Phase) * 0.03f * pin;

                    dst[i] = new Vector3(p.x, p.y + droop, p.z + (wave1 + wave2) * flutter);
                }

                flag.Mesh.vertices = dst;
                flag.Mesh.RecalculateNormals();
            }
        }
    }

    /// <summary>
    /// 萨尔浒山留营全套 3D 地形、木栅营寨、林缘岩石、900+ 簇早春枯草与玩法可读层程序化建造工厂。
    /// 严守史顾红线：绝不建双层望楼、无现代水库、默认无积雪、木栅不规整排布。
    /// </summary>
    public static class SarhuEnvironmentBuilder
    {
        public static SarhuEnvironmentController Build(Transform root)
        {
            GameObject envGo = new GameObject("SarhuEnvironment");
            if (root != null) envGo.transform.SetParent(root, false);
            SarhuEnvironmentController ctrl = envGo.AddComponent<SarhuEnvironmentController>();

            // 1. 150x150 高分段山营地形 + MeshCollider (Layer 0 Default 供相机射线点击)
            ctrl.TerrainCollider = BuildTerrainMesh(envGo.transform);

            // 2. 留营设施（不规整原木栅 + 缺口绑扎拒马 + 5 座帆布帐幕 + 粮草堆 + 2 面波动暗朱红军旗，绝无望楼）
            BuildCampPalisadeAndAbatis(envGo.transform);
            BuildCampTentsAndSupplies(envGo.transform);
            BuildAnimatedMingBanners(envGo.transform, ctrl);

            // 3. 早春辽东林缘（多枝杈落叶乔木 + 暗松绿针叶松）、多面雕塑碎岩、900+ 簇分批合并枯草、四周雾灰蓝远景山环
            BuildForestTrees(envGo.transform);
            BuildSculptedRocks(envGo.transform);
            BuildBatchedDryGrass(envGo.transform);
            BuildDistantMountainRing(envGo.transform);

            // 4. 玩法可读层（留营淡金虚线营界 + 流动撤离光带 + 西南撤离界碑与边界环）
            BuildCampBoundaryDashedRing(envGo.transform);
            ctrl.WithdrawalRibbonMaterial = BuildWithdrawalPathRibbon(envGo.transform);
            BuildEvacuationExitMarkers(envGo.transform);

            return ctrl;
        }

        // ------------------------------------------------------------------
        // 1. 150x150 高精度山营地形
        // ------------------------------------------------------------------

        private static MeshCollider BuildTerrainMesh(Transform parent)
        {
            const int segs = 150;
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

                    // Cross(+Z, +X) = +Y 向上法线
                    tris[ti++] = a;
                    tris[ti++] = c;
                    tris[ti++] = b;

                    tris[ti++] = b;
                    tris[ti++] = c;
                    tris[ti++] = d;
                }
            }

            Mesh mesh = new Mesh { name = "SarhuTerrainMesh_150x150" };
            mesh.indexFormat = IndexFormat.UInt32;
            mesh.SetVertices(verts);
            mesh.SetNormals(normals);
            mesh.SetUVs(0, uvs);
            mesh.SetTriangles(tris, 0);
            mesh.RecalculateTangents();
            mesh.RecalculateBounds();

            GameObject go = new GameObject("SarhuTerrain");
            go.transform.SetParent(parent, false);
            go.layer = 0; // Default 层，确保 RTS 地面点击射线畅通

            MeshFilter mf = go.AddComponent<MeshFilter>();
            mf.sharedMesh = mesh;

            MeshRenderer mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = SarhuTextureFactory.GetTerrainMaterial();
            mr.shadowCastingMode = ShadowCastingMode.Off;
            mr.receiveShadows = true;

            MeshCollider col = go.AddComponent<MeshCollider>();
            col.sharedMesh = mesh;
            return col;
        }

        // ------------------------------------------------------------------
        // 2A. 沿 SarhuWorld.PalisadeArcs 构筑自然起伏尖头绑扎原木栅 + 缺口拒马
        // ------------------------------------------------------------------

        private static void BuildCampPalisadeAndAbatis(Transform parent)
        {
            var woodBuilder = new MeshBatchBuilder();
            var ropeBuilder = new MeshBatchBuilder();

            Vector2 center = SarhuWorld.CampCenter;
            int seed = 1619;

            foreach (PalisadeArc arc in SarhuWorld.PalisadeArcs)
            {
                float arcSpan = arc.endAngle - arc.startAngle;
                float arcLen = Mathf.Abs(arcSpan) * arc.radius;
                int stakeCount = Mathf.Max(8, Mathf.RoundToInt(arcLen / 0.44f));

                Vector3 prevRailTop = Vector3.zero;
                Vector3 prevRailBot = Vector3.zero;
                bool hasPrev = false;

                for (int i = 0; i <= stakeCount; i++)
                {
                    float f = (float)i / stakeCount;
                    float ang = Mathf.Lerp(arc.startAngle, arc.endAngle, f);
                    float rJitter = (Hash01(seed++, 17) - 0.5f) * 0.36f;
                    float r = arc.radius + rJitter;

                    float wx = center.x + Mathf.Cos(ang) * r;
                    float wz = center.y + Mathf.Sin(ang) * r;
                    float wy = SarhuTerrainMath.SampleHeight(wx, wz);

                    float stakeH = 2.05f + Hash01(seed++, 29) * 0.72f;
                    float stakeR = 0.115f + Hash01(seed++, 41) * 0.045f;
                    float leanOut = (Hash01(seed++, 53) - 0.38f) * 10f;
                    float leanSide = (Hash01(seed++, 67) - 0.5f) * 7f;

                    Quaternion rot = Quaternion.Euler(leanOut, -ang * Mathf.Rad2Deg, leanSide);
                    Vector3 basePos = new Vector3(wx, wy - 0.48f, wz); // 深埋地下 0.48m，山坡绝不悬空

                    AddSharpenedLog(woodBuilder, basePos, rot, stakeR, stakeH + 0.48f);

                    // 水平绑扎横木与麻绳
                    Vector3 curTop = new Vector3(wx, wy + 1.45f, wz);
                    Vector3 curBot = new Vector3(wx, wy + 0.65f, wz);
                    if (hasPrev && (i % 3 == 0 || i == stakeCount))
                    {
                        Vector3 outward = new Vector3(Mathf.Cos(ang), 0f, Mathf.Sin(ang)) * -0.14f;
                        AddCylinderSegment(woodBuilder, prevRailTop + outward, curTop + outward, 0.062f, 7);
                        AddCylinderSegment(woodBuilder, prevRailBot + outward, curBot + outward, 0.068f, 7);
                        AddRopeLashing(ropeBuilder, curTop + outward * 0.4f, 0.14f);
                        AddRopeLashing(ropeBuilder, curBot + outward * 0.4f, 0.145f);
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

                // 弧段两端（即营地缺口两侧）布置绑扎木障拒马，自然扼守缺口边缘而不堵死行军通道
                AddAbatisAtAngle(woodBuilder, ropeBuilder, center, arc.startAngle - 0.09f, arc.radius + 0.8f);
                AddAbatisAtAngle(woodBuilder, ropeBuilder, center, arc.endAngle + 0.09f, arc.radius + 0.8f);
            }

            CreateBatchedObject("CampPalisadeTimber", parent, woodBuilder.ToMesh("CampPalisadeWood"), SarhuTextureFactory.GetWoodBarkMaterial(), true);
            CreateBatchedObject("CampPalisadeRope", parent, ropeBuilder.ToMesh("CampPalisadeRope"), SarhuTextureFactory.GetRopeMaterial(), true);
        }

        private static void AddAbatisAtAngle(
            MeshBatchBuilder wood, MeshBatchBuilder rope, Vector2 center, float angleRad, float radius)
        {
            float wx = center.x + Mathf.Cos(angleRad) * radius;
            float wz = center.y + Mathf.Sin(angleRad) * radius;
            float wy = SarhuTerrainMath.SampleHeight(wx, wz);

            Vector3 tangent = new Vector3(-Mathf.Sin(angleRad), 0f, Mathf.Cos(angleRad));
            Vector3 radial = new Vector3(Mathf.Cos(angleRad), 0f, Mathf.Sin(angleRad));
            Vector3 pos = new Vector3(wx, wy, wz);

            // 主横木（长 2.4m）
            Vector3 beamA = pos - tangent * 1.15f + Vector3.up * 0.72f;
            Vector3 beamB = pos + tangent * 1.15f + Vector3.up * 0.72f;
            AddCylinderSegment(wood, beamA, beamB, 0.085f, 8);

            // 3 组交叉尖木桩拒马
            for (int k = -1; k <= 1; k++)
            {
                Vector3 hub = pos + tangent * (k * 0.78f) + Vector3.up * 0.72f;
                Vector3 dir1 = (radial * 0.75f + Vector3.up * 0.66f).normalized;
                Vector3 dir2 = (-radial * 0.75f + Vector3.up * 0.66f).normalized;

                AddSharpenedLogBetween(wood, hub - dir1 * 1.05f, hub + dir1 * 1.18f, 0.058f);
                AddSharpenedLogBetween(wood, hub - dir2 * 1.05f, hub + dir2 * 1.18f, 0.058f);
                AddRopeLashing(rope, hub, 0.13f);
            }
        }

        // ------------------------------------------------------------------
        // 2B. 5 座粗帆布脊顶帐幕 + 木桶/麻袋粮草堆
        // ------------------------------------------------------------------

        private static void BuildCampTentsAndSupplies(Transform parent)
        {
            var canvasBuilder = new MeshBatchBuilder();
            var woodBuilder = new MeshBatchBuilder();
            var ropeBuilder = new MeshBatchBuilder();
            var ironBuilder = new MeshBatchBuilder();
            var sackBuilder = new MeshBatchBuilder();

            // 5 座不规整布置在留营高地边缘的粗帆布脊顶帐幕（避开营内中央火器/长兵列阵区，绝无双层望楼）
            var tentSpecs = new (Vector2 offset, float yaw, float length, float width, float height)[]
            {
                (new Vector2(-11.8f,  3.2f),  24f, 5.2f, 3.5f, 2.45f), // 留营主帐（靠西侧高地）
                (new Vector2( 11.4f,  2.6f), -35f, 4.3f, 2.9f, 2.10f),
                (new Vector2(-11.5f, -5.8f),  62f, 4.1f, 2.8f, 2.05f),
                (new Vector2(  6.8f, 11.8f), 118f, 4.2f, 2.8f, 2.05f),
                (new Vector2( -2.8f, 12.6f), -12f, 4.3f, 2.9f, 2.12f),
            };

            for (int i = 0; i < tentSpecs.Length; i++)
            {
                var spec = tentSpecs[i];
                float wx = SarhuWorld.CampCenter.x + spec.offset.x;
                float wz = SarhuWorld.CampCenter.y + spec.offset.y;
                float wy = SarhuTerrainMath.SampleHeight(wx, wz);
                Vector3 normal = SarhuTerrainMath.SampleNormal(wx, wz);

                // 轻度顺应山坡倾斜（保留 35% 坡度感同时主体直立）
                Quaternion slopeTilt = Quaternion.Slerp(Quaternion.identity, Quaternion.FromToRotation(Vector3.up, normal), 0.35f);
                Quaternion rot = slopeTilt * Quaternion.Euler(0f, spec.yaw, 0f);
                Vector3 origin = new Vector3(wx, wy - 0.14f, wz);

                AddRidgeTent(canvasBuilder, woodBuilder, ropeBuilder, origin, rot, spec.length, spec.width, spec.height);
            }

            // 木桶与麻袋粮草堆（分布在主帐及营内空隙处）
            var supplyClusters = new Vector2[]
            {
                SarhuWorld.CampCenter + new Vector2(-0.5f, 5.2f),
                SarhuWorld.CampCenter + new Vector2( 2.8f, -1.5f),
                SarhuWorld.CampCenter + new Vector2(-7.8f, 0.8f),
                SarhuWorld.CampCenter + new Vector2( 1.5f, -7.2f),
            };

            int seed = 8821;
            for (int c = 0; c < supplyClusters.Length; c++)
            {
                Vector2 basePt = supplyClusters[c];
                // 3-4 个铁箍木桶
                for (int b = 0; b < 3; b++)
                {
                    float ang = b * 2.1f + c * 0.9f;
                    float dist = 0.65f + Hash01(seed++, 7) * 0.7f;
                    float bx = basePt.x + Mathf.Cos(ang) * dist;
                    float bz = basePt.y + Mathf.Sin(ang) * dist;
                    float by = SarhuTerrainMath.SampleHeight(bx, bz);
                    AddBarrel(woodBuilder, ironBuilder, new Vector3(bx, by - 0.04f, bz), 0.34f, 0.76f);
                }

                // 4-5 袋堆叠粗麻袋粮草
                for (int s = 0; s < 5; s++)
                {
                    float sx = basePt.x - 1.1f + (s % 3) * 0.56f + (Hash01(seed++, 13) - 0.5f) * 0.15f;
                    float sz = basePt.y + 0.85f + (s / 3) * 0.42f;
                    float sy = SarhuTerrainMath.SampleHeight(sx, sz) + (s >= 3 ? 0.32f : 0.0f);
                    Quaternion sRot = Quaternion.Euler((Hash01(seed++, 19) - 0.5f) * 14f, Hash01(seed++, 23) * 180f, 0f);
                    AddGrainSack(sackBuilder, new Vector3(sx, sy + 0.16f, sz), sRot, 0.44f, 0.25f, 0.30f);
                }
            }

            CreateBatchedObject("CampTentsCanvas", parent, canvasBuilder.ToMesh("CampTentsCanvas"), SarhuTextureFactory.GetCanvasTentMaterial(), true);
            CreateBatchedObject("CampTentPolesAndBarrels", parent, woodBuilder.ToMesh("CampPropsWood"), SarhuTextureFactory.GetWoodBarkMaterial(), true);
            CreateBatchedObject("CampTentRopes", parent, ropeBuilder.ToMesh("CampTentRopes"), SarhuTextureFactory.GetRopeMaterial(), false);
            CreateBatchedObject("CampBarrelHoops", parent, ironBuilder.ToMesh("CampBarrelHoops"), SarhuTextureFactory.GetDarkIronMaterial(), true);
            CreateBatchedObject("CampGrainSacks", parent, sackBuilder.ToMesh("CampGrainSacks"), SarhuTextureFactory.GetRopeMaterial(), true);
        }

        private static void AddRidgeTent(
            MeshBatchBuilder canvas,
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

            // 帆布屋顶曲面（轻微下垂重力弧，非生硬三角棱柱）
            const int segU = 6;
            const int segV = 4;
            for (int side = -1; side <= 1; side += 2)
            {
                int baseIdx = canvas.VertexCount;
                for (int iv = 0; iv <= segV; iv++)
                {
                    float fv = (float)iv / segV; // 0 = 屋脊, 1 = 檐边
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

                // 两侧矮帆布围墙（下沉至地面，贴合地形）
                AddQuad(canvas,
                    origin + rot * new Vector3(side * halfW, wallH, -halfL),
                    origin + rot * new Vector3(side * halfW, wallH, halfL),
                    origin + rot * new Vector3(side * (halfW + 0.12f), -0.35f, halfL),
                    origin + rot * new Vector3(side * (halfW + 0.12f), -0.35f, -halfL),
                    side < 0);
            }

            // 后山墙封闭帆布 + 前门半掀帘幕
            AddTriangle(canvas,
                origin + rot * new Vector3(0f, height, -halfL),
                origin + rot * new Vector3(-halfW, wallH, -halfL),
                origin + rot * new Vector3(halfW, wallH, -halfL));
            AddQuad(canvas,
                origin + rot * new Vector3(-halfW, wallH, -halfL),
                origin + rot * new Vector3(halfW, wallH, -halfL),
                origin + rot * new Vector3(halfW + 0.1f, -0.35f, -halfL),
                origin + rot * new Vector3(-halfW - 0.1f, -0.35f, -halfL),
                false);

            // 前入口左右门帘（微微掀开可见内部阴影）
            AddTriangle(canvas,
                origin + rot * new Vector3(0f, height, halfL),
                origin + rot * new Vector3(halfW, wallH, halfL),
                origin + rot * new Vector3(halfW * 0.42f, -0.25f, halfL + 0.14f));
            AddTriangle(canvas,
                origin + rot * new Vector3(0f, height, halfL),
                origin + rot * new Vector3(-halfW * 0.42f, -0.25f, halfL + 0.14f),
                origin + rot * new Vector3(-halfW, wallH, halfL));

            // 屋脊木梁与前后立柱
            AddCylinderSegment(wood,
                origin + rot * new Vector3(0f, height - 0.04f, -halfL - 0.25f),
                origin + rot * new Vector3(0f, height - 0.04f, halfL + 0.25f),
                0.055f, 7);
            AddCylinderSegment(wood,
                origin + rot * new Vector3(0f, -0.35f, -halfL - 0.02f),
                origin + rot * new Vector3(0f, height + 0.15f, -halfL - 0.02f),
                0.062f, 7);
            AddCylinderSegment(wood,
                origin + rot * new Vector3(0f, -0.35f, halfL + 0.02f),
                origin + rot * new Vector3(0f, height + 0.15f, halfL + 0.02f),
                0.062f, 7);

            // 四角拉绳与地桩
            for (int sz = -1; sz <= 1; sz += 2)
            {
                for (int sx = -1; sx <= 1; sx += 2)
                {
                    Vector3 eave = origin + rot * new Vector3(sx * halfW, wallH, sz * halfL);
                    Vector3 peg = origin + rot * new Vector3(sx * (halfW + 0.85f), -0.15f, sz * (halfL + 0.35f));
                    AddCylinderSegment(rope, eave, peg, 0.015f, 5);
                    AddCylinderSegment(wood, peg + Vector3.down * 0.2f, peg + Vector3.up * 0.28f, 0.035f, 5);
                }
            }
        }

        // ------------------------------------------------------------------
        // 2C. 2 面随风顶点波动的暗朱红军旗
        // ------------------------------------------------------------------

        private static void BuildAnimatedMingBanners(Transform parent, SarhuEnvironmentController ctrl)
        {
            var bannerCoords = new (Vector2 pos, float poleH, float yaw, float phase)[]
            {
                (SarhuWorld.CampCenter + new Vector2(-1.6f, 2.2f), 5.6f, 38f, 0.0f),
                (SarhuWorld.CampCenter + new Vector2( 4.4f, 0.4f), 4.9f, 44f, 1.9f),
            };

            for (int i = 0; i < bannerCoords.Length; i++)
            {
                var spec = bannerCoords[i];
                float wy = SarhuTerrainMath.SampleHeight(spec.pos.x, spec.pos.y);

                GameObject root = new GameObject("MingBanner_" + i);
                root.transform.SetParent(parent, false);
                root.transform.position = new Vector3(spec.pos.x, wy, spec.pos.y);
                root.transform.rotation = Quaternion.Euler(0f, spec.yaw, 0f);

                // 木旗杆 + 枪尖铁顶
                var poleBuilder = new MeshBatchBuilder();
                AddCylinderSegment(poleBuilder, new Vector3(0f, -0.45f, 0f), new Vector3(0f, spec.poleH, 0f), 0.052f, 10);
                CreateBatchedObject("BannerPole_" + i, root.transform, poleBuilder.ToMesh("BannerPole"), SarhuTextureFactory.GetWoodPolishedMaterial(), true);

                var tipBuilder = new MeshBatchBuilder();
                AddSharpenedLogBetween(tipBuilder, new Vector3(0f, spec.poleH - 0.05f, 0f), new Vector3(0f, spec.poleH + 0.45f, 0f), 0.042f);
                CreateBatchedObject("BannerFinial_" + i, root.transform, tipBuilder.ToMesh("BannerFinial"), SarhuTextureFactory.GetDarkIronMaterial(), true);

                // 14x8 细分可波动布面旗帜
                const int segX = 14;
                const int segY = 8;
                float flagW = 2.05f;
                float flagH = 1.22f;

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
                        // 旗尾略微收尖燕尾弧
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
                clothGo.transform.localPosition = new Vector3(0.04f, spec.poleH - flagH * 0.56f, 0f);

                MeshFilter mf = clothGo.AddComponent<MeshFilter>();
                mf.sharedMesh = flagMesh;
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
        // 3A. 早春辽东林缘（多枝杈落叶乔木 + 暗松绿针叶松混合，分批合并低 DrawCall）
        // ------------------------------------------------------------------

        private static void BuildForestTrees(Transform parent)
        {
            var barkBuilder = new MeshBatchBuilder();
            var pineFoliageBuilder = new MeshBatchBuilder();

            int seed = 4391;
            int placed = 0;
            const int targetTrees = 128;

            for (int attempt = 0; attempt < 1800 && placed < targetTrees; attempt++)
            {
                float wx = (Hash01(seed++, 11) * 2f - 1f) * (SarhuWorld.Half - 3.5f);
                float wz = (Hash01(seed++, 19) * 2f - 1f) * (SarhuWorld.Half - 3.5f);

                if (!SarhuTerrainMath.IsInForestZone(wx, wz)) continue;
                if (SarhuTerrainMath.IsInCampZone(wx, wz)) continue;
                if (SarhuTerrainMath.DistToPath(wx, wz, SarhuWorld.WithdrawalWaypoints) < 6.2f) continue;
                if (Vector2.Distance(new Vector2(wx, wz), SarhuWorld.CampCenter) < SarhuWorld.CampRadius + 4.5f) continue;

                float wy = SarhuTerrainMath.SampleHeight(wx, wz);
                float scale = 0.80f + Hash01(seed++, 31) * 0.65f;
                float yaw = Hash01(seed++, 43) * 360f;
                bool isPine = Hash01(seed++, 59) < 0.36f; // 以落叶乔木为主，约 36% 暗松绿针叶松点缀

                if (isPine)
                    AddPineTree(barkBuilder, pineFoliageBuilder, new Vector3(wx, wy - 0.35f, wz), scale, yaw, ref seed);
                else
                    AddEarlySpringDeciduousTree(barkBuilder, new Vector3(wx, wy - 0.35f, wz), scale, yaw, ref seed);

                placed++;
            }

            CreateBatchedObject("ForestTrunksAndBranches", parent, barkBuilder.ToMesh("ForestWood"), SarhuTextureFactory.GetWoodBarkMaterial(), true);
            CreateBatchedObject("ForestPineCanopies", parent, pineFoliageBuilder.ToMesh("ForestPineFoliage"), SarhuTextureFactory.GetPineFoliageMaterial(), true);
        }

        private static void AddEarlySpringDeciduousTree(
            MeshBatchBuilder bark, Vector3 basePos, float scale, float yawDeg, ref int seed)
        {
            float trunkH = 4.6f * scale;
            float baseR = 0.25f * scale;
            Quaternion baseRot = Quaternion.Euler(0f, yawDeg, 0f);

            // 弯曲自然树干（4 段）
            Vector3 p0 = basePos;
            Vector3 p1 = p0 + baseRot * new Vector3(0.08f * scale, trunkH * 0.36f, 0.05f * scale);
            Vector3 p2 = p1 + baseRot * new Vector3(-0.14f * scale, trunkH * 0.34f, 0.11f * scale);
            Vector3 p3 = p2 + baseRot * new Vector3(0.10f * scale, trunkH * 0.30f, -0.08f * scale);

            AddTaperedSegment(bark, p0, p1, baseR * 1.18f, baseR * 0.85f, 7);
            AddTaperedSegment(bark, p1, p2, baseR * 0.85f, baseR * 0.62f, 6);
            AddTaperedSegment(bark, p2, p3, baseR * 0.62f, baseR * 0.38f, 6);

            // 4~5 条苍劲主枝与二级枯枝（早春落叶枝杈剪影）
            int branchCount = 4 + (seed % 2);
            for (int b = 0; b < branchCount; b++)
            {
                float az = (b / (float)branchCount) * Mathf.PI * 2f + Hash01(seed++, 7) * 0.65f;
                Vector3 anchor = Vector3.Lerp(p1, p3, 0.38f + (b / (float)branchCount) * 0.62f);
                float len = (1.9f + Hash01(seed++, 13) * 1.4f) * scale;
                float pitch = 0.55f + Hash01(seed++, 17) * 0.45f;

                Vector3 dir = new Vector3(Mathf.Cos(az) * Mathf.Cos(pitch), Mathf.Sin(pitch), Mathf.Sin(az) * Mathf.Cos(pitch)).normalized;
                Vector3 mid = anchor + dir * (len * 0.55f) + Vector3.up * (0.22f * scale);
                Vector3 tip = anchor + dir * len + Vector3.up * (0.35f * scale);

                float br = baseR * (0.42f - (b / (float)branchCount) * 0.12f);
                AddTaperedSegment(bark, anchor, mid, br, br * 0.62f, 5);
                AddTaperedSegment(bark, mid, tip, br * 0.62f, br * 0.24f, 4);

                // 二级叉枝
                for (int sub = -1; sub <= 1; sub += 2)
                {
                    float subAz = az + sub * (0.55f + Hash01(seed++, 23) * 0.35f);
                    Vector3 subDir = new Vector3(Mathf.Cos(subAz) * 0.78f, 0.62f, Mathf.Sin(subAz) * 0.78f).normalized;
                    Vector3 subTip = mid + subDir * (len * 0.52f);
                    AddTaperedSegment(bark, mid, subTip, br * 0.52f, br * 0.16f, 4);
                }
            }
        }

        private static void AddPineTree(
            MeshBatchBuilder bark, MeshBatchBuilder foliage, Vector3 basePos, float scale, float yawDeg, ref int seed)
        {
            float trunkH = 6.2f * scale;
            float baseR = 0.22f * scale;

            Vector3 p0 = basePos;
            Vector3 p1 = p0 + new Vector3(0f, trunkH * 0.5f, 0f);
            Vector3 p2 = p0 + new Vector3(0.06f * scale, trunkH, -0.04f * scale);

            AddTaperedSegment(bark, p0, p1, baseR * 1.15f, baseR * 0.72f, 7);
            AddTaperedSegment(bark, p1, p2, baseR * 0.72f, baseR * 0.18f, 6);

            // 5 层锯齿下垂松针冠（有机多瓣，绝非简单光面圆锥或方块！）
            const int tiers = 5;
            for (int t = 0; t < tiers; t++)
            {
                float f = (float)t / (tiers - 1);
                float tierY = Mathf.Lerp(trunkH * 0.34f, trunkH * 0.94f, f);
                float tierR = Mathf.Lerp(2.15f, 0.58f, Mathf.Pow(f, 0.85f)) * scale;
                float tierH = Mathf.Lerp(1.38f, 0.78f, f) * scale;
                Vector3 tierCenter = basePos + new Vector3(0f, tierY, 0f);
                AddOrganicPineTier(foliage, tierCenter, tierR, tierH, yawDeg + t * 33f, ref seed);
            }
        }

        private static void AddOrganicPineTier(
            MeshBatchBuilder mb, Vector3 center, float radius, float height, float yawDeg, ref int seed)
        {
            const int lobes = 10;
            int apex = mb.AddVertex(center + Vector3.up * height, new Vector2(0.5f, 1f));
            int botCenter = mb.AddVertex(center + Vector3.up * (height * 0.18f), new Vector2(0.5f, 0f));
            int ringStart = mb.VertexCount;

            for (int i = 0; i < lobes; i++)
            {
                float ang = yawDeg * Mathf.Deg2Rad + (i / (float)lobes) * Mathf.PI * 2f;
                // 交替长短松枝形成自然松针轮廓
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
                // 顶面朝外向上
                mb.AddTri(apex, b, a);
                // 底面朝下
                mb.AddTri(botCenter, a, b);
            }
        }

        // ------------------------------------------------------------------
        // 3B. 多面雕塑碎岩块（沿陡坡与山脊自然聚落）
        // ------------------------------------------------------------------

        private static void BuildSculptedRocks(Transform parent)
        {
            var rockBuilder = new MeshBatchBuilder();
            int seed = 6551;
            int count = 0;

            for (int attempt = 0; attempt < 950 && count < 82; attempt++)
            {
                float wx = (Hash01(seed++, 13) * 2f - 1f) * (SarhuWorld.Half - 4f);
                float wz = (Hash01(seed++, 29) * 2f - 1f) * (SarhuWorld.Half - 4f);

                if (SarhuTerrainMath.IsInCampZone(wx, wz)) continue;
                if (SarhuTerrainMath.DistToPath(wx, wz, SarhuWorld.WithdrawalWaypoints) < 5.5f) continue;

                float slope = SarhuTerrainMath.SampleSlope(wx, wz);
                bool prefer = slope > 0.22f || Hash01(seed++, 41) < 0.18f;
                if (!prefer) continue;

                float wy = SarhuTerrainMath.SampleHeight(wx, wz);
                float sx = 0.65f + Hash01(seed++, 53) * 1.45f;
                float sy = 0.42f + Hash01(seed++, 61) * 0.88f;
                float sz = 0.62f + Hash01(seed++, 73) * 1.35f;

                Quaternion rot = Quaternion.Euler(
                    (Hash01(seed++, 83) - 0.5f) * 26f,
                    Hash01(seed++, 97) * 360f,
                    (Hash01(seed++, 101) - 0.5f) * 26f);

                AddFacetedRock(rockBuilder, new Vector3(wx, wy - sy * 0.25f, wz), rot, new Vector3(sx, sy, sz), ref seed);
                count++;
            }

            CreateBatchedObject("LiaodongRocks", parent, rockBuilder.ToMesh("LiaodongRocks"), SarhuTextureFactory.GetRockMaterial(), true);
        }

        private static void AddFacetedRock(
            MeshBatchBuilder mb, Vector3 center, Quaternion rot, Vector3 scale, ref int seed)
        {
            // 基于十二面/二十面细分球做岩层解理切面偏移，自然冷硬山岩感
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
                    // 底部略压扁以便自然嵌入坡面
                    if (unit.y < -0.2f) unit.y *= 0.65f;
                    Vector3 local = new Vector3(unit.x * scale.x, unit.y * scale.y, unit.z * scale.z) * facet;
                    pts[r * (segs + 1) + s] = center + rot * local;
                }
            }

            int baseIdx = mb.VertexCount;
            for (int r = 0; r <= rings; r++)
            {
                for (int s = 0; s <= segs; s++)
                {
                    mb.AddVertex(pts[r * (segs + 1) + s], new Vector2((float)s / segs, (float)r / rings));
                }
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
        // 3C. 960 簇早春枯草（分批合并网格，极低 DrawCall）
        // ------------------------------------------------------------------

        private static void BuildBatchedDryGrass(Transform parent)
        {
            const int totalTufts = 960;
            const int tuftsPerBatch = 320;
            int seed = 9187;
            int placed = 0;
            int batchIndex = 0;

            var batch = new MeshBatchBuilder();

            for (int attempt = 0; attempt < 3200 && placed < totalTufts; attempt++)
            {
                float wx = (Hash01(seed++, 11) * 2f - 1f) * (SarhuWorld.Half - 2.5f);
                float wz = (Hash01(seed++, 23) * 2f - 1f) * (SarhuWorld.Half - 2.5f);

                // 营内踩实区和撤离道中央少草，坡面和林缘丰茂
                if (Vector2.Distance(new Vector2(wx, wz), SarhuWorld.CampCenter) < SarhuWorld.CampRadius - 2.5f)
                    continue;
                if (SarhuTerrainMath.DistToPath(wx, wz, SarhuWorld.WithdrawalWaypoints) < 3.6f)
                    continue;
                if (SarhuTerrainMath.SampleSlope(wx, wz) > 0.52f)
                    continue;

                float wy = SarhuTerrainMath.SampleHeight(wx, wz);
                float tuftScale = 0.72f + Hash01(seed++, 37) * 0.68f;
                AddDryGrassTuft(batch, new Vector3(wx, wy - 0.03f, wz), tuftScale, ref seed);
                placed++;

                if (placed % tuftsPerBatch == 0 || placed == totalTufts)
                {
                    CreateBatchedObject(
                        "DryGrassBatch_" + batchIndex,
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
            // 每簇 6 片弧形尖头枯草叶（无马赛克块，无半透明排序穿帮）
            const int blades = 6;
            for (int i = 0; i < blades; i++)
            {
                float ang = (i / (float)blades) * Mathf.PI * 2f + Hash01(seed++, 13) * 0.8f;
                float h = (0.34f + Hash01(seed++, 29) * 0.34f) * scale;
                float w = (0.042f + Hash01(seed++, 41) * 0.025f) * scale;
                float lean = (0.12f + Hash01(seed++, 53) * 0.24f) * scale;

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
        // 3D. 四周低饱和雾灰蓝远景山脉环（无现代水库、默认无积雪）
        // ------------------------------------------------------------------

        private static void BuildDistantMountainRing(Transform parent)
        {
            const int radialSegs = 96;
            const int rings = 4;
            float[] radii = { 71f, 112f, 178f, 255f };

            var verts = new Vector3[(rings + 1) * (radialSegs + 1)];
            var uvs = new Vector2[verts.Length];
            var tris = new int[rings * radialSegs * 6];

            for (int r = 0; r <= rings; r++)
            {
                float rf = (float)r / rings;
                float radius = r == 0 ? 68f : radii[Mathf.Min(r - 1, radii.Length - 1)];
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
                        h = SarhuTerrainMath.SampleHeight(cx, cz) - 1.2f;
                    }
                    else
                    {
                        // 辽东连绵冷峻山脊，东侧河谷方向略微开阔（绝非现代水库岸线）
                        float ridge = Mathf.Sin(ang * 5f + 0.8f) * 0.5f + 0.5f;
                        float peaks = Mathf.Sin(ang * 13f - 1.4f) * 0.35f + Mathf.Cos(ang * 21f + 0.5f) * 0.2f;
                        float valleyOpen = 1f - 0.45f * Mathf.Exp(-Mathf.Pow(Mathf.DeltaAngle(ang * Mathf.Rad2Deg, 20f) / 38f, 2f));
                        float baseElev = r == 1 ? 8f : (r == 2 ? 25f : (r == 3 ? 46f : 14f));
                        h = (baseElev + (ridge * 18f + peaks * 11f) * (r == 4 ? 0.3f : 1f)) * valleyOpen - (r == 4 ? 10f : 0f);
                    }

                    int idx = r * (radialSegs + 1) + s;
                    verts[idx] = new Vector3(wx, h, wz);
                    uvs[idx] = new Vector2(u * 8f, rf);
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
                    // 朝向战场内部与上方
                    tris[ti++] = a; tris[ti++] = b; tris[ti++] = c;
                    tris[ti++] = b; tris[ti++] = d; tris[ti++] = c;
                }
            }

            Mesh m = new Mesh { name = "DistantMountainsRing" };
            m.SetVertices(verts);
            m.SetUVs(0, uvs);
            m.SetTriangles(tris, 0);
            m.RecalculateNormals();
            m.RecalculateTangents();

            GameObject go = new GameObject("DistantMountainRing");
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = m;
            MeshRenderer mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = SarhuTextureFactory.GetDistantMountainMaterial();
            mr.shadowCastingMode = ShadowCastingMode.Off;
            mr.receiveShadows = false;
        }

        // ------------------------------------------------------------------
        // 4. 玩法可读层：营界淡金虚线 + 流动撤离光带 + 西南界碑与撤离环
        // ------------------------------------------------------------------

        private static void BuildCampBoundaryDashedRing(Transform parent)
        {
            Mesh m = BuildGroundDashedRingMesh(SarhuWorld.CampCenter, SarhuWorld.CampRadius + 0.55f, 0.30f, 38, 0.54f, 0.11f);
            Material mat = SarhuTextureFactory.CreateUnlitMaterial(
                "CampPerimeterGold_URP", new Color(0.86f, 0.76f, 0.48f, 0.36f), null, true, false, true);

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
            // 沿 SarhuWorld.WithdrawalWaypoints 生成平滑 Catmull-Rom 贴地撤离光带
            List<Vector2> smoothPts = SampleSmoothPath(SarhuWorld.WithdrawalWaypoints, 48);
            float halfW = 1.95f;
            int count = smoothPts.Count;

            var verts = new Vector3[count * 2];
            var uvs = new Vector2[count * 2];
            var tris = new int[(count - 1) * 6];

            float totalLen = 0f;
            for (int i = 0; i < count; i++)
            {
                if (i > 0) totalLen += Vector2.Distance(smoothPts[i], smoothPts[i - 1]);
            }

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

                verts[i * 2] = new Vector3(pL.x, SarhuTerrainMath.SampleHeight(pL.x, pL.y) + 0.12f, pL.y);
                verts[i * 2 + 1] = new Vector3(pR.x, SarhuTerrainMath.SampleHeight(pR.x, pR.y) + 0.12f, pR.y);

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
                new Color(0.95f, 0.84f, 0.52f, 0.52f),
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
            // 西南撤离区域淡金虚线边界环
            Mesh ringMesh = BuildGroundDashedRingMesh(SarhuWorld.EvacCenter, SarhuWorld.EvacRadius, 0.36f, 24, 0.58f, 0.13f);
            Material ringMat = SarhuTextureFactory.CreateUnlitMaterial(
                "EvacZoneGold_URP", new Color(0.92f, 0.80f, 0.45f, 0.54f), null, true, false, true);

            GameObject ringGo = new GameObject("EvacZoneRing");
            ringGo.transform.SetParent(parent, false);
            ringGo.AddComponent<MeshFilter>().sharedMesh = ringMesh;
            MeshRenderer rmr = ringGo.AddComponent<MeshRenderer>();
            rmr.sharedMaterial = ringMat;
            rmr.shadowCastingMode = ShadowCastingMode.Off;
            rmr.receiveShadows = false;

            // 西南撤离出口两侧原木界碑与淡金布条
            var postBuilder = new MeshBatchBuilder();
            var pennantBuilder = new MeshBatchBuilder();

            Vector2 dir = (SarhuWorld.WithdrawalWaypoints[SarhuWorld.WithdrawalWaypoints.Length - 1] -
                           SarhuWorld.WithdrawalWaypoints[SarhuWorld.WithdrawalWaypoints.Length - 2]).normalized;
            Vector2 side = new Vector2(-dir.y, dir.x);

            for (int s = -1; s <= 1; s += 2)
            {
                Vector2 pt = SarhuWorld.EvacCenter - dir * 4.5f + side * (s * 4.6f);
                float wy = SarhuTerrainMath.SampleHeight(pt.x, pt.y);
                Vector3 basePos = new Vector3(pt.x, wy - 0.35f, pt.y);

                AddSharpenedLog(postBuilder, basePos, Quaternion.Euler(0f, s * 25f, 0f), 0.14f, 3.25f);
                // 界碑横标木牌
                AddCylinderSegment(postBuilder,
                    new Vector3(pt.x, wy + 2.2f, pt.y) - new Vector3(side.x, 0f, side.y) * 0.45f,
                    new Vector3(pt.x, wy + 2.2f, pt.y) + new Vector3(side.x, 0f, side.y) * 0.45f,
                    0.075f, 6);

                // 挂于木碑的淡金色引路布条
                Vector3 topA = new Vector3(pt.x, wy + 2.55f, pt.y);
                Vector3 topB = topA + new Vector3(dir.x, -0.15f, dir.y) * 0.95f;
                Vector3 botA = topA + Vector3.down * 0.55f;
                Vector3 botB = topB + Vector3.down * 0.32f;
                AddQuad(pennantBuilder, topA, topB, botB, botA, false);
            }

            CreateBatchedObject("EvacWoodenMarkers", parent, postBuilder.ToMesh("EvacMarkersWood"), SarhuTextureFactory.GetWoodBarkMaterial(), true);
            Material pennantMat = SarhuTextureFactory.CreateLitMaterial(
                "EvacPennant_URP", new Color(0.84f, 0.72f, 0.40f), SarhuTextureFactory.CanvasTentAlbedo, null, 0f, 0f, 0.2f, true, Vector2.one);
            CreateBatchedObject("EvacMarkerPennants", parent, pennantBuilder.ToMesh("EvacPennants"), pennantMat, true);
        }

        // ------------------------------------------------------------------
        // 几何拼接辅助工具（Batch Builder）
        // ------------------------------------------------------------------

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

                // Catmull-Rom 样条平滑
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
            const int sides = 12;
            Vector3 p0 = basePos;
            Vector3 p1 = basePos + Vector3.up * (height * 0.5f);
            Vector3 p2 = basePos + Vector3.up * height;

            AddTaperedSegment(wood, p0, p1, radius * 0.88f, radius * 1.04f, sides);
            AddTaperedSegment(wood, p1, p2, radius * 1.04f, radius * 0.88f, sides);

            // 桶顶封盖
            int topCenter = wood.AddVertex(p2, new Vector2(0.5f, 0.5f));
            int ringStart = wood.VertexCount;
            for (int i = 0; i < sides; i++)
            {
                float ang = (float)i / sides * Mathf.PI * 2f;
                wood.AddVertex(p2 + new Vector3(Mathf.Cos(ang) * radius * 0.88f, 0f, Mathf.Sin(ang) * radius * 0.88f), Vector2.zero);
            }
            for (int i = 0; i < sides; i++)
                wood.AddTri(topCenter, ringStart + ((i + 1) % sides), ringStart + i);

            // 2 道锻铁箍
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
