// ============================================================================
// 模块：SarhuTextureFactory（程序化 URP PBR 贴图与材质工厂）
// 职责：运行时生成暗朱红铜钉布面甲、靛青绗缝棉甲、深靛灰后金布料、锻铁、老木栅、
//       粗帆布帐幕、全域世界坐标分色辽东早春土石枯草地表及白灰硝烟粒子贴图。
// 约束：全程基于 URP Lit/Unlit/Particles 着色器，严禁使用 Standard 导致粉红材质。
// ============================================================================
using System;
using System.Collections.Generic;
using SarhuCamp.Core;
using UnityEngine;
using UnityEngine.Rendering;

namespace SarhuCamp.Art
{
    /// <summary>
    /// 萨尔浒山留营程序化 PBR 贴图与 URP 材质缓存工厂（Unity 6 / URP 17.6）。
    /// 全程仅使用 Universal Render Pipeline Shader，严禁 Standard Shader，杜绝粉红材质。
    /// </summary>
    public static class SarhuTextureFactory
    {
        private static readonly Dictionary<string, Texture2D> TextureCache = new Dictionary<string, Texture2D>(32);
        private static readonly Dictionary<string, Material> MaterialCache = new Dictionary<string, Material>(40);

        private static Shader _litShader;
        private static Shader _unlitShader;
        private static Shader _particleUnlitShader;

        // ------------------------------------------------------------------
        // URP Shader 解析（带可靠回退，绝不使用 Built-in Standard）
        // ------------------------------------------------------------------

        public static Shader GetLitShader()
        {
            if (_litShader != null) return _litShader;

            _litShader = Shader.Find("Universal Render Pipeline/Lit");
            if (_litShader == null)
                _litShader = Shader.Find("Universal Render Pipeline/Simple Lit");
            if (_litShader == null && GraphicsSettings.currentRenderPipeline != null &&
                GraphicsSettings.currentRenderPipeline.defaultMaterial != null)
            {
                _litShader = GraphicsSettings.currentRenderPipeline.defaultMaterial.shader;
            }
            if (_litShader == null)
                _litShader = Shader.Find("Universal Render Pipeline/Unlit");

            return _litShader;
        }

        public static Shader GetUnlitShader()
        {
            if (_unlitShader != null) return _unlitShader;

            _unlitShader = Shader.Find("Universal Render Pipeline/Unlit");
            if (_unlitShader == null)
                _unlitShader = GetLitShader();

            return _unlitShader;
        }

        public static Shader GetParticleUnlitShader()
        {
            if (_particleUnlitShader != null) return _particleUnlitShader;

            _particleUnlitShader = Shader.Find("Universal Render Pipeline/Particles/Unlit");
            if (_particleUnlitShader == null)
                _particleUnlitShader = Shader.Find("Universal Render Pipeline/Unlit");
            if (_particleUnlitShader == null)
                _particleUnlitShader = GetLitShader();

            return _particleUnlitShader;
        }

        public static void ClearCache()
        {
            foreach (var kv in MaterialCache)
            {
                if (kv.Value != null) UnityEngine.Object.Destroy(kv.Value);
            }
            MaterialCache.Clear();

            foreach (var kv in TextureCache)
            {
                if (kv.Value != null) UnityEngine.Object.Destroy(kv.Value);
            }
            TextureCache.Clear();
        }

        // ------------------------------------------------------------------
        // 公共贴图属性（高分辨率 256/512px，Mipmap + Aniso 6 + 正确线性/sRGB）
        // ------------------------------------------------------------------

        public static Texture2D MingArmorAlbedo => GetOrCreateTexture("mingArmor", CreateMingArmorAlbedo);
        public static Texture2D MingArmorNormal => GetOrCreateTexture("mingArmorNormal", CreateMingArmorNormal);
        public static Texture2D MingClothAlbedo => GetOrCreateTexture("mingCloth", CreateMingClothAlbedo);
        public static Texture2D MingClothNormal => GetOrCreateTexture("mingClothNormal", CreateMingClothNormal);
        public static Texture2D JinArmorAlbedo => GetOrCreateTexture("jinArmor", CreateJinArmorAlbedo);
        public static Texture2D JinArmorNormal => GetOrCreateTexture("jinArmorNormal", CreateJinArmorNormal);
        public static Texture2D DarkIronAlbedo => GetOrCreateTexture("darkIron", CreateDarkIronAlbedo);
        public static Texture2D DarkIronNormal => GetOrCreateTexture("darkIronNormal", CreateDarkIronNormal);
        public static Texture2D WoodBarkAlbedo => GetOrCreateTexture("woodBark", CreateWoodBarkAlbedo);
        public static Texture2D WoodBarkNormal => GetOrCreateTexture("woodBarkNormal", CreateWoodBarkNormal);
        public static Texture2D WoodPolishedAlbedo => GetOrCreateTexture("woodPolished", CreateWoodPolishedAlbedo);
        public static Texture2D WoodPolishedNormal => GetOrCreateTexture("woodPolishedNormal", CreateWoodPolishedNormal);
        public static Texture2D CanvasTentAlbedo => GetOrCreateTexture("canvasTent", CreateCanvasTentAlbedo);
        public static Texture2D CanvasTentNormal => GetOrCreateTexture("canvasTentNormal", CreateCanvasTentNormal);
        public static Texture2D LeatherAlbedo => GetOrCreateTexture("leather", CreateLeatherAlbedo);
        public static Texture2D LeatherNormal => GetOrCreateTexture("leatherNormal", CreateLeatherNormal);
        public static Texture2D TerrainAlbedo => GetOrCreateTexture("terrainAlbedo", CreateTerrainDetailAlbedo);
        public static Texture2D TerrainNormal => GetOrCreateTexture("terrainNormal", CreateTerrainTileNormal);
        public static Texture2D GlobalTerrainSplatAlbedo => GetOrCreateTexture("globalTerrainSplat", CreateGlobalTerrainSplatAlbedo);
        public static Texture2D GlobalTerrainMacroNormal => GetOrCreateTexture("globalTerrainMacroNormal", CreateGlobalTerrainMacroNormal);
        public static Texture2D TerrainDetailMulAlbedo => GetOrCreateTexture("terrainDetailMul", CreateTerrainDetailMulAlbedo);
        public static Texture2D RockAlbedo => GetOrCreateTexture("rockAlbedo", CreateRockAlbedo);
        public static Texture2D RockNormal => GetOrCreateTexture("rockNormal", CreateRockNormal);
        public static Texture2D SmokeTex => GetOrCreateTexture("smokeTex", CreateSmokeTexture);
        public static Texture2D GlowTex => GetOrCreateTexture("glowTex", CreateGlowTexture);
        public static Texture2D WithdrawalFlowTex => GetOrCreateTexture("withdrawalFlowTex", CreateWithdrawalFlowTexture);

        // ------------------------------------------------------------------
        // 缓存 URP Lit / Unlit / Particle 材质工厂
        // ------------------------------------------------------------------

        public static Material GetMingArmorMaterial() => GetOrCreateMaterial("mat_ming_armor", () =>
            CreateLitMaterial("MingArmor_URP", Color.white, MingArmorAlbedo, MingArmorNormal, 0.95f, 0.14f, 0.34f, false, Vector2.one));

        public static Material GetMingArmorSkirtMaterial() => GetOrCreateMaterial("mat_ming_armor_skirt", () =>
            CreateLitMaterial("MingArmorSkirt_URP", Color.white, MingArmorAlbedo, MingArmorNormal, 0.95f, 0.14f, 0.34f, true, new Vector2(0.8f, 0.9f)));

        public static Material GetMingClothMaterial() => GetOrCreateMaterial("mat_ming_cloth", () =>
            CreateLitMaterial("MingCloth_URP", Color.white, MingClothAlbedo, MingClothNormal, 0.7f, 0.0f, 0.18f, false, Vector2.one));

        public static Material GetMingClothDoubleSidedMaterial() => GetOrCreateMaterial("mat_ming_cloth_ds", () =>
            CreateLitMaterial("MingClothDS_URP", Color.white, MingClothAlbedo, MingClothNormal, 0.7f, 0.0f, 0.18f, true, Vector2.one));

        public static Material GetMingTasselMaterial() => GetOrCreateMaterial("mat_ming_tassel", () =>
            CreateLitMaterial("MingTassel_URP", new Color(0.56f, 0.14f, 0.11f), MingClothAlbedo, null, 0f, 0.0f, 0.25f, true, new Vector2(2f, 2f)));

        public static Material GetJinArmorMaterial() => GetOrCreateMaterial("mat_jin_armor", () =>
            CreateLitMaterial("JinArmor_URP", Color.white, JinArmorAlbedo, JinArmorNormal, 1.05f, 0.08f, 0.24f, false, Vector2.one));

        public static Material GetJinArmorSkirtMaterial() => GetOrCreateMaterial("mat_jin_armor_skirt", () =>
            CreateLitMaterial("JinArmorSkirt_URP", Color.white, JinArmorAlbedo, JinArmorNormal, 1.05f, 0.08f, 0.24f, true, new Vector2(0.85f, 0.9f)));

        public static Material GetJinClothMaterial() => GetOrCreateMaterial("mat_jin_cloth", () =>
            CreateLitMaterial("JinCloth_URP", new Color(0.24f, 0.30f, 0.38f), CanvasTentAlbedo, MingClothNormal, 0.65f, 0.0f, 0.16f, false, Vector2.one));

        public static Material GetJinFurMaterial() => GetOrCreateMaterial("mat_jin_fur", () =>
            CreateLitMaterial("JinFur_URP", new Color(0.32f, 0.27f, 0.22f), WoodBarkAlbedo, WoodBarkNormal, 0.55f, 0.0f, 0.12f, false, new Vector2(2f, 2f)));

        public static Material GetDarkIronMaterial() => GetOrCreateMaterial("mat_dark_iron", () =>
            CreateLitMaterial("DarkIron_URP", Color.white, DarkIronAlbedo, DarkIronNormal, 0.75f, 0.78f, 0.46f, false, Vector2.one));

        public static Material GetPolishedSteelMaterial() => GetOrCreateMaterial("mat_polished_steel", () =>
            CreateLitMaterial("PolishedSteel_URP", new Color(0.76f, 0.78f, 0.80f), DarkIronAlbedo, DarkIronNormal, 0.35f, 0.88f, 0.68f, false, Vector2.one));

        public static Material GetBrassMaterial() => GetOrCreateMaterial("mat_brass", () =>
            CreateLitMaterial("AgedBrass_URP", new Color(0.76f, 0.58f, 0.28f), DarkIronAlbedo, DarkIronNormal, 0.3f, 0.82f, 0.55f, false, Vector2.one));

        public static Material GetWoodBarkMaterial() => GetOrCreateMaterial("mat_wood_bark", () =>
            CreateLitMaterial("WoodBark_URP", Color.white, WoodBarkAlbedo, WoodBarkNormal, 1.0f, 0.0f, 0.16f, false, new Vector2(1.5f, 2.0f)));

        public static Material GetWoodPolishedMaterial() => GetOrCreateMaterial("mat_wood_polished", () =>
            CreateLitMaterial("WoodPolished_URP", Color.white, WoodPolishedAlbedo, WoodPolishedNormal, 0.55f, 0.04f, 0.36f, false, Vector2.one));

        public static Material GetSpearShaftMaterial() => GetOrCreateMaterial("mat_spear_shaft", () =>
            CreateLitMaterial("SpearShaft_URP", new Color(0.78f, 0.68f, 0.54f), WoodPolishedAlbedo, WoodPolishedNormal, 0.45f, 0.02f, 0.30f, false, new Vector2(1f, 4f)));

        public static Material GetCanvasTentMaterial() => GetOrCreateMaterial("mat_canvas_tent", () =>
            CreateLitMaterial("CanvasTent_URP", Color.white, CanvasTentAlbedo, CanvasTentNormal, 0.8f, 0.0f, 0.15f, true, new Vector2(2f, 2f)));

        public static Material GetLeatherMaterial() => GetOrCreateMaterial("mat_leather", () =>
            CreateLitMaterial("Leather_URP", Color.white, LeatherAlbedo, LeatherNormal, 0.7f, 0.05f, 0.32f, false, Vector2.one));

        public static Material GetSkinMaterial() => GetOrCreateMaterial("mat_skin", () =>
            CreateLitMaterial("SoldierSkin_URP", new Color(0.75f, 0.58f, 0.46f), null, null, 0f, 0.0f, 0.22f, false, Vector2.one));

        public static Material GetRopeMaterial() => GetOrCreateMaterial("mat_rope", () =>
            CreateLitMaterial("HempRope_URP", new Color(0.64f, 0.56f, 0.42f), CanvasTentAlbedo, CanvasTentNormal, 0.6f, 0.0f, 0.12f, false, new Vector2(3f, 3f)));

        public static Material GetFletchingMaterial() => GetOrCreateMaterial("mat_fletching", () =>
            CreateLitMaterial("ArrowFletching_URP", new Color(0.84f, 0.80f, 0.72f), null, null, 0f, 0.0f, 0.20f, true, Vector2.one));

        public static Material GetFlagMingMaterial() => GetOrCreateMaterial("mat_flag_ming", () =>
            CreateLitMaterial("FlagMing_URP", new Color(0.62f, 0.17f, 0.14f), MingClothAlbedo, MingClothNormal, 0.55f, 0.0f, 0.18f, true, new Vector2(1.5f, 1.5f)));

        public static Material GetPineFoliageMaterial() => GetOrCreateMaterial("mat_pine_foliage", () =>
            CreateLitMaterial("PineFoliage_URP", new Color(0.22f, 0.30f, 0.22f), CanvasTentAlbedo, WoodBarkNormal, 0.5f, 0.0f, 0.14f, true, new Vector2(2f, 2f)));

        public static Material GetRockMaterial() => GetOrCreateMaterial("mat_rock", () =>
            CreateLitMaterial("LiaodongRock_URP", Color.white, RockAlbedo, RockNormal, 1.0f, 0.04f, 0.22f, false, new Vector2(1.5f, 1.5f)));

        public static Material GetDryGrassMaterial() => GetOrCreateMaterial("mat_dry_grass", () =>
            CreateLitMaterial("DryGrass_URP", new Color(0.56f, 0.49f, 0.33f), CanvasTentAlbedo, null, 0f, 0.0f, 0.14f, true, Vector2.one));

        public static Material GetDistantMountainMaterial() => GetOrCreateMaterial("mat_distant_mountain", () =>
            CreateLitMaterial("DistantMountain_URP", new Color(0.45f, 0.49f, 0.53f), RockAlbedo, RockNormal, 0.55f, 0.0f, 0.10f, false, new Vector2(10f, 4f)));

        public static Material GetEmberMaterial() => GetOrCreateMaterial("mat_match_ember", () =>
        {
            Material mat = CreateUnlitMaterial("MatchEmber_URP", new Color(1.0f, 0.52f, 0.12f, 1f), GlowTex, true, true, true);
            return mat;
        });

        public static Material GetTerrainMaterial() => GetOrCreateMaterial("mat_sarhu_terrain", () =>
        {
            Shader shader = GetLitShader();
            Material mat = new Material(shader) { name = "SarhuTerrain_URP" };

            // 全域 512x512 辽东早春土石/枯草/碎石/林下/留营/撤离坡道分色贴图（URP 17 Lit 完美受光与接阴影）
            mat.SetTexture("_BaseMap", GlobalTerrainSplatAlbedo);
            mat.SetColor("_BaseColor", Color.white);
            mat.SetFloat("_Metallic", 0.0f);
            mat.SetFloat("_Smoothness", 0.14f);

            // 1x1 宏观岩层与坡面起伏法线
            mat.SetTexture("_BumpMap", GlobalTerrainMacroNormal);
            mat.SetFloat("_BumpScale", 0.72f);
            mat.EnableKeyword("_NORMALMAP");

            // 24x24 高频土石枯草细节贴图 + 高频法线贴图（独立 _DetailAlbedoMap_ST 缩放，近看极细腻）
            mat.SetTexture("_DetailAlbedoMap", TerrainDetailMulAlbedo);
            mat.SetTextureScale("_DetailAlbedoMap", new Vector2(26f, 26f));
            mat.SetTexture("_DetailNormalMap", TerrainNormal);
            mat.SetFloat("_DetailAlbedoMapScale", 0.75f);
            mat.SetFloat("_DetailNormalMapScale", 0.82f);
            mat.EnableKeyword("_DETAIL_MULX2");

            mat.enableInstancing = false;
            return mat;
        });

        public static Material CreateLitMaterial(
            string matName,
            Color baseColor,
            Texture2D baseMap,
            Texture2D bumpMap,
            float bumpScale,
            float metallic,
            float smoothness,
            bool doubleSided,
            Vector2 tiling)
        {
            Shader shader = GetLitShader();
            Material mat = new Material(shader) { name = matName };
            mat.SetColor("_BaseColor", baseColor);
            if (baseMap != null)
            {
                mat.SetTexture("_BaseMap", baseMap);
                mat.SetTextureScale("_BaseMap", tiling);
            }
            if (bumpMap != null)
            {
                mat.SetTexture("_BumpMap", bumpMap);
                mat.SetFloat("_BumpScale", bumpScale);
                mat.EnableKeyword("_NORMALMAP");
            }
            mat.SetFloat("_Metallic", metallic);
            mat.SetFloat("_Smoothness", smoothness);
            mat.SetFloat("_EnvironmentReflections", 0.75f);
            mat.SetInt("_Cull", doubleSided ? (int)CullMode.Off : (int)CullMode.Back);
            mat.enableInstancing = true;
            return mat;
        }

        public static Material CreateUnlitMaterial(
            string matName,
            Color baseColor,
            Texture2D baseMap,
            bool transparent,
            bool additive,
            bool doubleSided)
        {
            Shader shader = GetUnlitShader();
            Material mat = new Material(shader) { name = matName };
            mat.SetColor("_BaseColor", baseColor);
            if (baseMap != null) mat.SetTexture("_BaseMap", baseMap);
            mat.SetInt("_Cull", doubleSided ? (int)CullMode.Off : (int)CullMode.Back);

            if (transparent)
                ConfigureUrpTransparent(mat, additive);

            return mat;
        }

        public static Material CreateParticleMaterial(
            string matName,
            Texture2D baseMap,
            Color baseColor,
            bool additive)
        {
            Shader shader = GetParticleUnlitShader();
            Material mat = new Material(shader) { name = matName };
            mat.SetColor("_BaseColor", baseColor);
            if (baseMap != null) mat.SetTexture("_BaseMap", baseMap);
            mat.SetInt("_Cull", (int)CullMode.Off);
            ConfigureUrpTransparent(mat, additive);
            return mat;
        }

        private static void ConfigureUrpTransparent(Material mat, bool additive)
        {
            mat.SetFloat("_Surface", 1f);
            mat.SetFloat("_Blend", additive ? 2f : 0f);
            mat.SetInt("_SrcBlend", (int)BlendMode.SrcAlpha);
            mat.SetInt("_DstBlend", additive ? (int)BlendMode.One : (int)BlendMode.OneMinusSrcAlpha);
            mat.SetInt("_SrcBlendAlpha", (int)BlendMode.One);
            mat.SetInt("_DstBlendAlpha", additive ? (int)BlendMode.One : (int)BlendMode.OneMinusSrcAlpha);
            mat.SetInt("_ZWrite", 0);
            mat.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");
            mat.DisableKeyword("_ALPHAPREMULTIPLY_ON");
            mat.SetOverrideTag("RenderType", "Transparent");
            mat.renderQueue = (int)RenderQueue.Transparent + (additive ? 10 : 0);
        }

        // ------------------------------------------------------------------
        // 内部缓存包装
        // ------------------------------------------------------------------

        private static Texture2D GetOrCreateTexture(string key, Func<Texture2D> factory)
        {
            if (TextureCache.TryGetValue(key, out Texture2D cached) && cached != null)
                return cached;
            Texture2D tex = factory();
            tex.name = "Tex_" + key;
            TextureCache[key] = tex;
            return tex;
        }

        private static Material GetOrCreateMaterial(string key, Func<Material> factory)
        {
            if (MaterialCache.TryGetValue(key, out Material cached) && cached != null)
                return cached;
            Material mat = factory();
            MaterialCache[key] = mat;
            return mat;
        }

        private static Texture2D FinalizeTexture(int w, int h, Color32[] pixels, bool linear, TextureWrapMode wrapMode)
        {
            Texture2D tex = new Texture2D(w, h, TextureFormat.RGBA32, true, linear)
            {
                wrapMode = wrapMode,
                filterMode = FilterMode.Trilinear,
                anisoLevel = 6
            };
            tex.SetPixels32(pixels);
            tex.Apply(true, false);
            return tex;
        }

        // ------------------------------------------------------------------
        // 噪声与法线烘焙数学工具
        // ------------------------------------------------------------------

        private static float Hash2D(int x, int y, int seed)
        {
            unchecked
            {
                uint n = (uint)(x * 374761393 + y * 668265263 + seed * 1442695041);
                n = (n ^ (n >> 13)) * 1274126177u;
                return ((n ^ (n >> 16)) & 0x00FFFFFFu) / 16777215f;
            }
        }

        private static float TileNoise(float u, float v, int periodX, int periodY, int seed)
        {
            float fx = u * periodX;
            float fy = v * periodY;
            int ix = Mathf.FloorToInt(fx);
            int iy = Mathf.FloorToInt(fy);
            float tx = fx - ix;
            float ty = fy - iy;
            tx = tx * tx * (3f - 2f * tx);
            ty = ty * ty * (3f - 2f * ty);

            int x0 = ((ix % periodX) + periodX) % periodX;
            int x1 = (x0 + 1) % periodX;
            int y0 = ((iy % periodY) + periodY) % periodY;
            int y1 = (y0 + 1) % periodY;

            float a = Hash2D(x0, y0, seed);
            float b = Hash2D(x1, y0, seed);
            float c = Hash2D(x0, y1, seed);
            float d = Hash2D(x1, y1, seed);

            return Mathf.Lerp(Mathf.Lerp(a, b, tx), Mathf.Lerp(c, d, tx), ty);
        }

        private static float TileFbm(float u, float v, int basePeriod, int octaves, int seed)
        {
            float sum = 0f;
            float amp = 0.5f;
            float norm = 0f;
            int p = basePeriod;
            for (int i = 0; i < octaves; i++)
            {
                sum += TileNoise(u, v, p, p, seed + i * 31) * amp;
                norm += amp;
                amp *= 0.5f;
                p *= 2;
            }
            return sum / Mathf.Max(norm, 1e-4f);
        }

        private static Texture2D BakeNormalFromHeight(float[] heights, int w, int h, float strength, TextureWrapMode wrapMode)
        {
            Color32[] pixels = new Color32[w * h];
            bool clamp = wrapMode == TextureWrapMode.Clamp;

            for (int y = 0; y < h; y++)
            {
                int ym = clamp ? Mathf.Max(0, y - 1) : (y - 1 + h) % h;
                int yp = clamp ? Mathf.Min(h - 1, y + 1) : (y + 1) % h;
                for (int x = 0; x < w; x++)
                {
                    int xm = clamp ? Mathf.Max(0, x - 1) : (x - 1 + w) % w;
                    int xp = clamp ? Mathf.Min(w - 1, x + 1) : (x + 1) % w;

                    float dx = (heights[y * w + xp] - heights[y * w + xm]) * strength;
                    float dy = (heights[yp * w + x] - heights[ym * w + x]) * strength;

                    Vector3 n = new Vector3(-dx, -dy, 1f).normalized;
                    // a = 255 保证同时兼容 Desktop URP UnpackNormalmapRGorAG (a*r) 与 Mobile UnpackNormalRGB
                    byte r = (byte)Mathf.Clamp(Mathf.RoundToInt((n.x * 0.5f + 0.5f) * 255f), 0, 255);
                    byte g = (byte)Mathf.Clamp(Mathf.RoundToInt((n.y * 0.5f + 0.5f) * 255f), 0, 255);
                    byte b = (byte)Mathf.Clamp(Mathf.RoundToInt((n.z * 0.5f + 0.5f) * 255f), 0, 255);
                    pixels[y * w + x] = new Color32(r, g, b, 255);
                }
            }

            return FinalizeTexture(w, h, pixels, true, wrapMode);
        }

        private static Color32 ToColor32(float r, float g, float b, float a = 1f)
        {
            return new Color32(
                (byte)Mathf.Clamp(Mathf.RoundToInt(r * 255f), 0, 255),
                (byte)Mathf.Clamp(Mathf.RoundToInt(g * 255f), 0, 255),
                (byte)Mathf.Clamp(Mathf.RoundToInt(b * 255f), 0, 255),
                (byte)Mathf.Clamp(Mathf.RoundToInt(a * 255f), 0, 255));
        }

        // ------------------------------------------------------------------
        // 1. 明军暗朱红布面甲（铜铆钉 + 粗布经纬 + 缝线）512px
        // ------------------------------------------------------------------

        private static void BuildMingArmorBuffers(int size, out Color32[] albedo, out float[] height)
        {
            albedo = new Color32[size * size];
            height = new float[size * size];

            const int cols = 8;
            const int rows = 8;

            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;

                    // 暗朱红粗麻布基底 + 细经纬织纹
                    float warp = Mathf.Sin(u * size * 0.9f) * 0.5f + 0.5f;
                    float weft = Mathf.Sin(v * size * 0.9f) * 0.5f + 0.5f;
                    float weave = (warp * 0.55f + weft * 0.45f) * 0.08f;
                    float wear = TileFbm(u, v, 6, 4, 101);
                    float grime = Mathf.SmoothStep(0.35f, 0.0f, v) * 0.12f;

                    float r = 0.47f + weave * 0.5f + (wear - 0.5f) * 0.09f - grime * 0.45f;
                    float g = 0.145f + weave * 0.25f + (wear - 0.5f) * 0.04f - grime * 0.12f;
                    float b = 0.120f + weave * 0.2f + (wear - 0.5f) * 0.03f - grime * 0.08f;
                    float h = 0.42f + weave * 0.5f + (wear - 0.5f) * 0.08f;

                    // 内部铁甲片暗格压痕
                    float cu = (u * cols) % 1f;
                    float cv = (v * rows) % 1f;
                    float borderX = Mathf.Min(cu, 1f - cu);
                    float borderY = Mathf.Min(cv, 1f - cv);
                    float seam = Mathf.SmoothStep(0.06f, 0.0f, Mathf.Min(borderX, borderY));
                    r *= 1f - seam * 0.24f;
                    g *= 1f - seam * 0.24f;
                    b *= 1f - seam * 0.24f;
                    h -= seam * 0.22f;

                    // 每格中心一颗半圆做旧铜铆钉 + 微微压陷阴影圈
                    float dx = cu - 0.5f;
                    float dy = cv - 0.5f;
                    float dist = Mathf.Sqrt(dx * dx + dy * dy);

                    if (dist < 0.19f)
                    {
                        float rimShadow = Mathf.SmoothStep(0.19f, 0.135f, dist);
                        r *= 1f - rimShadow * 0.35f;
                        g *= 1f - rimShadow * 0.35f;
                        b *= 1f - rimShadow * 0.35f;
                        h -= rimShadow * 0.12f;
                    }

                    if (dist < 0.132f)
                    {
                        float t = dist / 0.132f;
                        float dome = Mathf.Sqrt(Mathf.Max(0f, 1f - t * t));
                        float highlight = Mathf.Clamp01((-dx - dy) * 3.8f + 0.45f) * dome;
                        r = Mathf.Lerp(0.45f, 0.78f, dome * 0.75f + highlight * 0.35f);
                        g = Mathf.Lerp(0.33f, 0.59f, dome * 0.75f + highlight * 0.35f);
                        b = Mathf.Lerp(0.16f, 0.28f, dome * 0.75f + highlight * 0.35f);
                        h = 0.52f + dome * 0.48f;
                    }

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    height[idx] = h;
                }
            }
        }

        private static Texture2D CreateMingArmorAlbedo()
        {
            const int size = 512;
            BuildMingArmorBuffers(size, out Color32[] albedo, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateMingArmorNormal()
        {
            const int size = 512;
            BuildMingArmorBuffers(size, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 4.2f, TextureWrapMode.Repeat);
        }

        // ------------------------------------------------------------------
        // 2. 明军暗朱红粗布战袄 512px
        // ------------------------------------------------------------------

        private static void BuildMingClothBuffers(int size, out Color32[] albedo, out float[] height)
        {
            albedo = new Color32[size * size];
            height = new float[size * size];

            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float warp = Mathf.Sin(u * size * 1.15f) * 0.5f + 0.5f;
                    float weft = Mathf.Sin(v * size * 1.15f) * 0.5f + 0.5f;
                    float slub = TileNoise(u, v, 24, 6, 202) * 0.08f;
                    float fbm = TileFbm(u, v, 5, 4, 209);
                    float fold = Mathf.Sin(u * Mathf.PI * 6f + fbm * 2.4f) * 0.045f;

                    float weave = (warp * 0.5f + weft * 0.5f) * 0.07f;
                    float r = 0.51f + weave * 0.6f + (fbm - 0.5f) * 0.08f + slub * 0.4f + fold;
                    float g = 0.165f + weave * 0.25f + (fbm - 0.5f) * 0.04f + slub * 0.18f + fold * 0.35f;
                    float b = 0.135f + weave * 0.2f + (fbm - 0.5f) * 0.03f + slub * 0.15f + fold * 0.3f;

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    height[idx] = 0.5f + weave * 1.2f + fold * 2.5f + (fbm - 0.5f) * 0.18f;
                }
            }
        }

        private static Texture2D CreateMingClothAlbedo()
        {
            const int size = 512;
            BuildMingClothBuffers(size, out Color32[] albedo, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateMingClothNormal()
        {
            const int size = 512;
            BuildMingClothBuffers(size, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 3.0f, TextureWrapMode.Repeat);
        }

        // ------------------------------------------------------------------
        // 3. 后金靛青棉甲绗缝（菱格鼓棉 + 细铁钉）512px
        // ------------------------------------------------------------------

        private static void BuildJinArmorBuffers(int size, out Color32[] albedo, out float[] height)
        {
            albedo = new Color32[size * size];
            height = new float[size * size];

            const float freq = 9f;
            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;

                    // 45 度菱形绗缝坐标
                    float du = ((u + v) * freq) % 1f;
                    float dv = ((u - v + 10f) * freq) % 1f;
                    float edgeDist = Mathf.Min(Mathf.Min(du, 1f - du), Mathf.Min(dv, 1f - dv));

                    // 鼓起的棉甲菱格枕面
                    float puff = Mathf.Pow(Mathf.Clamp01(edgeDist * 2.15f), 0.55f);
                    float stitch = Mathf.SmoothStep(0.055f, 0.0f, edgeDist);

                    float weave = (Mathf.Sin(u * size * 0.95f) * Mathf.Sin(v * size * 0.95f)) * 0.03f;
                    float wear = TileFbm(u, v, 6, 4, 307);

                    // 低饱和深靛青编码
                    float shade = 0.78f + puff * 0.28f - stitch * 0.34f + (wear - 0.5f) * 0.10f;
                    float r = 0.145f * shade + weave;
                    float g = 0.228f * shade + weave;
                    float b = 0.315f * shade + weave;
                    float h = 0.28f + puff * 0.52f - stitch * 0.22f + (wear - 0.5f) * 0.05f;

                    // 菱格交叉角暗铁小铆钉
                    float cdx = Mathf.Min(du, 1f - du);
                    float cdy = Mathf.Min(dv, 1f - dv);
                    float cornerDist = Mathf.Sqrt(cdx * cdx + cdy * cdy);
                    if (cornerDist < 0.095f)
                    {
                        float dome = Mathf.Sqrt(Mathf.Max(0f, 1f - (cornerDist / 0.095f) * (cornerDist / 0.095f)));
                        r = Mathf.Lerp(r, 0.36f + dome * 0.16f, dome);
                        g = Mathf.Lerp(g, 0.38f + dome * 0.16f, dome);
                        b = Mathf.Lerp(b, 0.41f + dome * 0.17f, dome);
                        h = Mathf.Max(h, 0.55f + dome * 0.40f);
                    }

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    height[idx] = h;
                }
            }
        }

        private static Texture2D CreateJinArmorAlbedo()
        {
            const int size = 512;
            BuildJinArmorBuffers(size, out Color32[] albedo, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateJinArmorNormal()
        {
            const int size = 512;
            BuildJinArmorBuffers(size, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 4.6f, TextureWrapMode.Repeat);
        }

        // ------------------------------------------------------------------
        // 4. 锻打做旧黑铁 256px
        // ------------------------------------------------------------------

        private static void BuildDarkIronBuffers(int size, out Color32[] albedo, out float[] height)
        {
            albedo = new Color32[size * size];
            height = new float[size * size];

            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float hammer = TileFbm(u, v, 10, 4, 411);
                    float brush = TileNoise(u, v, 4, 48, 419) * 0.08f;
                    float patina = Mathf.SmoothStep(0.58f, 0.85f, TileFbm(u, v, 5, 3, 421));

                    float baseIron = 0.24f + hammer * 0.16f + brush;
                    float r = baseIron + patina * 0.08f;
                    float g = baseIron + patina * 0.035f;
                    float b = baseIron + 0.02f - patina * 0.01f;

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    height[idx] = hammer * 0.7f + brush * 1.4f;
                }
            }
        }

        private static Texture2D CreateDarkIronAlbedo()
        {
            const int size = 256;
            BuildDarkIronBuffers(size, out Color32[] albedo, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateDarkIronNormal()
        {
            const int size = 256;
            BuildDarkIronBuffers(size, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 3.6f, TextureWrapMode.Repeat);
        }

        // ------------------------------------------------------------------
        // 5. 老木栅树皮木纹 512px
        // ------------------------------------------------------------------

        private static void BuildWoodBarkBuffers(int size, out Color32[] albedo, out float[] height)
        {
            albedo = new Color32[size * size];
            height = new float[size * size];

            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float warp = TileFbm(u, v, 4, 3, 503) * 0.08f;
                    float ridge = Mathf.Sin((u + warp) * Mathf.PI * 22f) * 0.5f + 0.5f;
                    float crack = Mathf.Pow(ridge, 2.2f);
                    float fine = TileNoise(u, v, 32, 8, 509);
                    float moss = Mathf.SmoothStep(0.68f, 0.90f, TileFbm(u, v, 6, 3, 521));

                    float h = crack * 0.65f + fine * 0.35f;
                    float r = Mathf.Lerp(0.18f, 0.36f, h) - moss * 0.05f;
                    float g = Mathf.Lerp(0.14f, 0.28f, h) + moss * 0.03f;
                    float b = Mathf.Lerp(0.10f, 0.21f, h) - moss * 0.02f;

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    height[idx] = h;
                }
            }
        }

        private static Texture2D CreateWoodBarkAlbedo()
        {
            const int size = 512;
            BuildWoodBarkBuffers(size, out Color32[] albedo, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateWoodBarkNormal()
        {
            const int size = 512;
            BuildWoodBarkBuffers(size, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 5.2f, TextureWrapMode.Repeat);
        }

        // ------------------------------------------------------------------
        // 6. 打磨核桃木（鸟铳木托、枪杆、刀柄）256px
        // ------------------------------------------------------------------

        private static void BuildWoodPolishedBuffers(int size, out Color32[] albedo, out float[] height)
        {
            albedo = new Color32[size * size];
            height = new float[size * size];

            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float swirl = TileFbm(u, v, 3, 3, 601) * 0.14f;
                    float grain = Mathf.Sin((u * 14f + swirl * 6f) * Mathf.PI * 2f) * 0.5f + 0.5f;
                    float pore = TileNoise(u, v, 32, 6, 607);

                    float t = grain * 0.72f + pore * 0.28f;
                    float r = Mathf.Lerp(0.24f, 0.42f, t);
                    float g = Mathf.Lerp(0.14f, 0.26f, t);
                    float b = Mathf.Lerp(0.08f, 0.16f, t);

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    height[idx] = t * 0.6f;
                }
            }
        }

        private static Texture2D CreateWoodPolishedAlbedo()
        {
            const int size = 256;
            BuildWoodPolishedBuffers(size, out Color32[] albedo, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateWoodPolishedNormal()
        {
            const int size = 256;
            BuildWoodPolishedBuffers(size, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 2.2f, TextureWrapMode.Repeat);
        }

        // ------------------------------------------------------------------
        // 7. 粗帆布帐幕 512px
        // ------------------------------------------------------------------

        private static void BuildCanvasTentBuffers(int size, out Color32[] albedo, out float[] height)
        {
            albedo = new Color32[size * size];
            height = new float[size * size];

            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float warp = Mathf.Sin(u * size * 0.85f) * 0.5f + 0.5f;
                    float weft = Mathf.Sin(v * size * 0.85f) * 0.5f + 0.5f;
                    float weave = (warp + weft) * 0.5f;
                    float weather = TileFbm(u, v, 5, 4, 701);
                    float mud = Mathf.SmoothStep(0.24f, 0.0f, v) * (0.5f + TileNoise(u, v, 10, 4, 709) * 0.5f);

                    // 拼接帆布缝线
                    float panel = (u * 4f) % 1f;
                    float seam = Mathf.SmoothStep(0.025f, 0.0f, Mathf.Min(panel, 1f - panel));

                    float baseTone = 0.64f + (weave - 0.5f) * 0.08f + (weather - 0.5f) * 0.12f - seam * 0.14f;
                    float r = Mathf.Lerp(baseTone * 1.02f, 0.36f, mud * 0.62f);
                    float g = Mathf.Lerp(baseTone * 0.96f, 0.31f, mud * 0.62f);
                    float b = Mathf.Lerp(baseTone * 0.83f, 0.24f, mud * 0.62f);

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    height[idx] = 0.5f + (weave - 0.5f) * 0.28f - seam * 0.25f + (weather - 0.5f) * 0.15f;
                }
            }
        }

        private static Texture2D CreateCanvasTentAlbedo()
        {
            const int size = 512;
            BuildCanvasTentBuffers(size, out Color32[] albedo, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateCanvasTentNormal()
        {
            const int size = 512;
            BuildCanvasTentBuffers(size, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 3.2f, TextureWrapMode.Repeat);
        }

        // ------------------------------------------------------------------
        // 8. 做旧皮革 256px
        // ------------------------------------------------------------------

        private static void BuildLeatherBuffers(int size, out Color32[] albedo, out float[] height)
        {
            albedo = new Color32[size * size];
            height = new float[size * size];

            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float pebble = TileFbm(u, v, 18, 3, 809);
                    float crease = TileFbm(u, v, 5, 3, 811);
                    float t = pebble * 0.55f + crease * 0.45f;

                    float r = Mathf.Lerp(0.18f, 0.34f, t);
                    float g = Mathf.Lerp(0.12f, 0.23f, t);
                    float b = Mathf.Lerp(0.08f, 0.15f, t);

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    height[idx] = t;
                }
            }
        }

        private static Texture2D CreateLeatherAlbedo()
        {
            const int size = 256;
            BuildLeatherBuffers(size, out Color32[] albedo, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateLeatherNormal()
        {
            const int size = 256;
            BuildLeatherBuffers(size, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 3.4f, TextureWrapMode.Repeat);
        }

        // ------------------------------------------------------------------
        // 9. 辽东早春土石枯草地表贴图（512px 细节 + 512px 全域分色 + 法线）
        // ------------------------------------------------------------------

        private static void BuildTerrainTileBuffers(int size, out Color32[] albedo, out Color32[] detailMul, out float[] height)
        {
            albedo = new Color32[size * size];
            detailMul = new Color32[size * size];
            height = new float[size * size];

            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float soil = TileFbm(u, v, 8, 4, 907);
                    float pebbles = TileNoise(u, v, 32, 32, 919);
                    float fineGrass = TileNoise(u, v, 48, 16, 929);
                    float pebblePop = Mathf.SmoothStep(0.76f, 0.94f, pebbles);

                    float h = soil * 0.55f + fineGrass * 0.2f + pebblePop * 0.45f;
                    float r = Mathf.Lerp(0.36f, 0.50f, soil) + pebblePop * 0.12f + (fineGrass - 0.5f) * 0.05f;
                    float g = Mathf.Lerp(0.31f, 0.44f, soil) + pebblePop * 0.11f + (fineGrass - 0.5f) * 0.04f;
                    float b = Mathf.Lerp(0.23f, 0.33f, soil) + pebblePop * 0.10f;

                    // URP _DETAIL_MULX2 以 0.5 为中性值（乘 2 等于 1.0），围绕中性灰微调明暗与碎石高光
                    float mul = 0.50f + (soil - 0.5f) * 0.18f + (fineGrass - 0.5f) * 0.10f + pebblePop * 0.14f;
                    mul = Mathf.Clamp(mul, 0.34f, 0.68f);

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    detailMul[idx] = ToColor32(mul, mul * 0.99f, mul * 0.97f);
                    height[idx] = h;
                }
            }
        }

        private static Texture2D CreateTerrainDetailAlbedo()
        {
            const int size = 512;
            BuildTerrainTileBuffers(size, out Color32[] albedo, out _, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateTerrainDetailMulAlbedo()
        {
            const int size = 512;
            BuildTerrainTileBuffers(size, out _, out Color32[] detailMul, out _);
            return FinalizeTexture(size, size, detailMul, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateTerrainTileNormal()
        {
            const int size = 512;
            BuildTerrainTileBuffers(size, out _, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 4.8f, TextureWrapMode.Repeat);
        }

        /// <summary>
        /// 512x512 全域地形 Splat Albedo：按世界坐标精确采样 SarhuTerrainMath 的高程/坡度/营界/林缘/撤离坡道，
        /// 彻底解决 URP 17 Lit 默认不乘顶点色的问题，同时呈现辽东早春赭土、枯草、碎石坡、林下腐殖、留营踩实土与淡土石撤离道。
        /// </summary>
        private static Texture2D CreateGlobalTerrainSplatAlbedo()
        {
            const int size = 512;
            Color32[] pixels = new Color32[size * size];

            Color ochreEarth = new Color(0.45f, 0.38f, 0.29f);
            Color greyBrownSoil = new Color(0.38f, 0.33f, 0.27f);
            Color dryGrass = new Color(0.54f, 0.47f, 0.32f);
            Color screeRock = new Color(0.44f, 0.43f, 0.40f);
            Color forestHumus = new Color(0.28f, 0.26f, 0.20f);
            Color forestPineMoss = new Color(0.25f, 0.29f, 0.21f);
            Color campTrodden = new Color(0.47f, 0.40f, 0.31f);
            Color campTrench = new Color(0.32f, 0.27f, 0.21f);
            Color withdrawPath = new Color(0.62f, 0.55f, 0.42f);

            for (int py = 0; py < size; py++)
            {
                float v = (float)py / (size - 1);
                float wz = v * SarhuWorld.Size - SarhuWorld.Half;

                for (int px = 0; px < size; px++)
                {
                    float u = (float)px / (size - 1);
                    float wx = u * SarhuWorld.Size - SarhuWorld.Half;

                    float h = SarhuTerrainMath.SampleHeight(wx, wz);
                    float slope = SarhuTerrainMath.SampleSlope(wx, wz);

                    float macro = TileFbm(u, v, 6, 4, 1103);
                    float patch = TileFbm(u, v, 14, 3, 1117);
                    float micro = TileNoise(u, v, 64, 64, 1129);

                    // 1. 基础赭土与灰褐土混纺
                    Color c = Color.Lerp(greyBrownSoil, ochreEarth, Mathf.Clamp01(macro * 1.15f));

                    // 2. 早春枯草黄：平缓向阳高坡与草甸区
                    float grassMask = Mathf.SmoothStep(0.34f, 0.08f, slope) * Mathf.SmoothStep(0.32f, 0.72f, patch + h * 0.03f);
                    c = Color.Lerp(c, dryGrass, grassMask * 0.72f);

                    // 3. 碎石坡与岩层：坡度较大处露出灰褐岩屑
                    float rockMask = Mathf.SmoothStep(0.20f, 0.46f, slope + (patch - 0.5f) * 0.14f);
                    float strata = Mathf.Sin(h * 2.8f + macro * 3.5f) * 0.05f;
                    Color rockTint = new Color(screeRock.r + strata, screeRock.g + strata, screeRock.b + strata);
                    c = Color.Lerp(c, rockTint, rockMask * 0.85f);

                    // 4. 林缘与林下腐殖暗土（软羽化边缘）
                    float forestMask = SampleSoftForestMask(wx, wz);
                    if (forestMask > 0.001f)
                    {
                        Color fCol = Color.Lerp(forestHumus, forestPineMoss, patch * 0.65f);
                        c = Color.Lerp(c, fCol, forestMask * 0.78f);
                    }

                    // 5. 留营踩实土与木栅脚下扰动土痕
                    float dCamp = Vector2.Distance(new Vector2(wx, wz), SarhuWorld.CampCenter);
                    float campMask = Mathf.SmoothStep(SarhuWorld.CampRadius + 2.5f, SarhuWorld.CampRadius - 4.0f, dCamp);
                    if (campMask > 0.001f)
                    {
                        float campNoise = 0.88f + patch * 0.24f;
                        Color trodden = new Color(campTrodden.r * campNoise, campTrodden.g * campNoise, campTrodden.b * campNoise);
                        c = Color.Lerp(c, trodden, campMask * 0.62f);
                    }

                    // 营界木栅沿线略暗的压土/壕痕，增强营界可读性
                    float ringDist = Mathf.Abs(dCamp - 20.6f);
                    if (ringDist < 2.2f)
                    {
                        float ringMask = Mathf.SmoothStep(2.2f, 0.2f, ringDist) * (0.45f + patch * 0.35f);
                        c = Color.Lerp(c, campTrench, ringMask * 0.42f);
                    }

                    // 6. 淡土石撤离坡道与西南撤离空地
                    float dPath = SarhuTerrainMath.DistToPath(wx, wz, SarhuWorld.WithdrawalWaypoints);
                    float pathMask = Mathf.SmoothStep(6.8f, 2.0f, dPath);
                    float dEvac = Vector2.Distance(new Vector2(wx, wz), SarhuWorld.EvacCenter);
                    float evacMask = Mathf.SmoothStep(SarhuWorld.EvacRadius + 2.5f, SarhuWorld.EvacRadius - 3.5f, dEvac);
                    float combinedPath = Mathf.Max(pathMask, evacMask * 0.82f);
                    if (combinedPath > 0.001f)
                    {
                        float gravel = 0.94f + micro * 0.14f;
                        Color pCol = new Color(withdrawPath.r * gravel, withdrawPath.g * gravel, withdrawPath.b * gravel);
                        c = Color.Lerp(c, pCol, combinedPath * 0.68f);
                    }

                    // 7. 细微颗粒纹理与山谷压暗，强化高低层次
                    float valleyShade = Mathf.Lerp(0.86f, 1.07f, Mathf.Clamp01((h + 4.0f) / 13.5f));
                    float grain = (micro - 0.5f) * 0.06f;
                    pixels[py * size + px] = ToColor32(
                        c.r * valleyShade + grain,
                        c.g * valleyShade + grain,
                        c.b * valleyShade + grain);
                }
            }

            return FinalizeTexture(size, size, pixels, false, TextureWrapMode.Clamp);
        }

        private static Texture2D CreateGlobalTerrainMacroNormal()
        {
            const int size = 512;
            float[] heights = new float[size * size];

            for (int py = 0; py < size; py++)
            {
                float v = (float)py / (size - 1);
                float wz = v * SarhuWorld.Size - SarhuWorld.Half;
                for (int px = 0; px < size; px++)
                {
                    float u = (float)px / (size - 1);
                    float wx = u * SarhuWorld.Size - SarhuWorld.Half;
                    float slope = SarhuTerrainMath.SampleSlope(wx, wz);
                    float strata = TileFbm(u, v, 18, 3, 1201) * (0.4f + slope * 1.4f);
                    float micro = TileNoise(u, v, 64, 64, 1217) * 0.22f;
                    heights[py * size + px] = strata + micro;
                }
            }

            return BakeNormalFromHeight(heights, size, size, 2.8f, TextureWrapMode.Clamp);
        }

        private static float SampleSoftForestMask(float x, float z)
        {
            float m = 0f;

            // 东北林带
            float dNE = Vector2.Distance(new Vector2(x, z), new Vector2(28f, -26f));
            float m1 = Mathf.SmoothStep(32.5f, 24.5f, dNE) * Mathf.SmoothStep(3f, 10f, x) * Mathf.SmoothStep(-3f, -10f, z);
            if (m1 > m) m = m1;

            // 北侧林带
            float m2 = Mathf.SmoothStep(-27f, -21f, x) * Mathf.SmoothStep(19f, 13f, x)
                     * Mathf.SmoothStep(-15f, -22f, z) * Mathf.SmoothStep(-57f, -50f, z);
            if (m2 > m) m = m2;

            // 西南侧护路林带
            float dPath = SarhuTerrainMath.DistToPath(x, z, SarhuWorld.WithdrawalWaypoints);
            float m3 = Mathf.SmoothStep(-25f, -31f, x) * Mathf.SmoothStep(15f, 22f, z)
                     * Mathf.SmoothStep(4.5f, 7.5f, dPath) * Mathf.SmoothStep(21f, 16f, dPath);
            if (m3 > m) m = m3;

            return Mathf.Clamp01(m);
        }

        // ------------------------------------------------------------------
        // 10. 辽东山岩贴图 256px
        // ------------------------------------------------------------------

        private static void BuildRockBuffers(int size, out Color32[] albedo, out float[] height)
        {
            albedo = new Color32[size * size];
            height = new float[size * size];

            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float fbm = TileFbm(u, v, 6, 4, 1301);
                    float strata = Mathf.Sin((v * 10f + fbm * 2.2f) * Mathf.PI) * 0.5f + 0.5f;
                    float lichen = Mathf.SmoothStep(0.70f, 0.90f, TileFbm(u, v, 10, 3, 1319));

                    float h = fbm * 0.72f + strata * 0.28f;
                    float r = Mathf.Lerp(0.28f, 0.48f, h) + lichen * 0.05f;
                    float g = Mathf.Lerp(0.27f, 0.46f, h) + lichen * 0.08f;
                    float b = Mathf.Lerp(0.25f, 0.43f, h) + lichen * 0.02f;

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    height[idx] = h;
                }
            }
        }

        private static Texture2D CreateRockAlbedo()
        {
            const int size = 256;
            BuildRockBuffers(size, out Color32[] albedo, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateRockNormal()
        {
            const int size = 256;
            BuildRockBuffers(size, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 5.0f, TextureWrapMode.Repeat);
        }

        // ------------------------------------------------------------------
        // 11. 粒子贴图：柔和白灰体积硝烟 (256px) + 暖橙微光 (128px) + 撤离光带流动图 (256px)
        // ------------------------------------------------------------------

        private static Texture2D CreateSmokeTexture()
        {
            const int size = 256;
            Color32[] pixels = new Color32[size * size];

            for (int y = 0; y < size; y++)
            {
                float ny = ((float)y / (size - 1)) * 2f - 1f;
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float nx = ((float)x / (size - 1)) * 2f - 1f;
                    float u = (float)x / size;

                    float rDist = Mathf.Sqrt(nx * nx + ny * ny);
                    float n1 = TileFbm(u, v, 4, 4, 1409);
                    float n2 = TileFbm(u + 0.37f, v + 0.21f, 7, 3, 1423);

                    // 多云团柔和体积边缘
                    float radial = Mathf.Clamp01(1f - rDist * (0.98f + (n1 - 0.5f) * 0.42f));
                    float alpha = Mathf.Pow(radial, 1.55f) * (0.68f + n2 * 0.32f);
                    alpha = Mathf.Clamp01(alpha * 1.12f);

                    // 顶部偏暖亮白灰、底部略带体积暗灰
                    float volLight = Mathf.Clamp01(0.76f + ny * 0.14f + (n1 - 0.5f) * 0.18f);
                    pixels[y * size + x] = ToColor32(volLight, volLight * 0.985f, volLight * 0.955f, alpha);
                }
            }

            return FinalizeTexture(size, size, pixels, false, TextureWrapMode.Clamp);
        }

        private static Texture2D CreateGlowTexture()
        {
            const int size = 128;
            Color32[] pixels = new Color32[size * size];

            for (int y = 0; y < size; y++)
            {
                float ny = ((float)y / (size - 1)) * 2f - 1f;
                for (int x = 0; x < size; x++)
                {
                    float nx = ((float)x / (size - 1)) * 2f - 1f;
                    float d = Mathf.Sqrt(nx * nx + ny * ny);
                    float core = Mathf.Exp(-d * d * 8.5f);
                    float halo = Mathf.Clamp01(1f - d);
                    float alpha = Mathf.Clamp01(core * 0.85f + halo * halo * 0.35f);

                    float r = 1.0f;
                    float g = Mathf.Lerp(0.55f, 0.94f, core);
                    float b = Mathf.Lerp(0.16f, 0.65f, core * core);

                    pixels[y * size + x] = ToColor32(r, g, b, alpha);
                }
            }

            return FinalizeTexture(size, size, pixels, false, TextureWrapMode.Clamp);
        }

        private static Texture2D CreateWithdrawalFlowTexture()
        {
            const int size = 256;
            Color32[] pixels = new Color32[size * size];

            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float edgeFade = Mathf.Sin(u * Mathf.PI);
                    edgeFade = Mathf.Pow(Mathf.Clamp01(edgeFade), 0.7f);

                    // 指向前方的柔和箭头折纹（克制淡金，无霓虹感）
                    float chevron = (v * 3f - Mathf.Abs(u - 0.5f) * 1.15f + 4f) % 1f;
                    float band = Mathf.SmoothStep(0.0f, 0.25f, chevron) * Mathf.SmoothStep(0.68f, 0.28f, chevron);
                    float sideLines = Mathf.SmoothStep(0.16f, 0.08f, Mathf.Abs(u - 0.14f)) +
                                      Mathf.SmoothStep(0.16f, 0.08f, Mathf.Abs(u - 0.86f));

                    float alpha = Mathf.Clamp01((0.18f + band * 0.58f + sideLines * 0.28f) * edgeFade);
                    pixels[y * size + x] = ToColor32(0.92f, 0.80f, 0.48f, alpha);
                }
            }

            return FinalizeTexture(size, size, pixels, false, TextureWrapMode.Repeat);
        }
    }
}
