// ============================================================================
// 模块：SarhuTextureFactory（M2-Grand 1024px 雪寒山河 Splat + 7兵种/战马/五官/冰雪水体 URP PBR 工厂）
// 职责：程序化生成全部高分辨率 PBR 贴图与 URP 材质缓存（零 Standard Shader，零粉红材质风险）。
// 依据：ADR-020（M2-Grand）；积雪主色严控 SDR <= 0.88 防 Bloom 过曝；共享材质全开 GPU Instancing。
// ============================================================================
using System;
using System.Collections.Generic;
using SarhuCamp.Core;
using UnityEngine;
using UnityEngine.Rendering;

namespace SarhuCamp.Art
{
    /// <summary>
    /// 萨尔浒大战场程序化 PBR 贴图与 URP 材质缓存工厂（Unity 6 / URP 17.6）。
    /// 全程仅使用 Universal Render Pipeline Shader，严禁 Built-in Standard Shader。
    /// </summary>
    public static class SarhuTextureFactory
    {
        private static readonly Dictionary<string, Texture2D> TextureCache = new Dictionary<string, Texture2D>(48);
        private static readonly Dictionary<string, Material> MaterialCache = new Dictionary<string, Material>(64);

        private static Shader _litShader;
        private static Shader _unlitShader;
        private static Shader _particleUnlitShader;

        // ------------------------------------------------------------------
        // URP Shader 解析（带可靠回退，绝不使用 Built-in Standard）
        // ------------------------------------------------------------------

        public static Shader GetLitShader()
        {
            if (_litShader != null) return _litShader;

            Material tpl = Resources.Load<Material>("Shaders/URP_Lit_Opaque_Normal");
            if (tpl != null && tpl.shader != null)
            {
                _litShader = tpl.shader;
                return _litShader;
            }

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

            Material tpl = Resources.Load<Material>("Shaders/URP_Unlit_Transparent");
            if (tpl != null && tpl.shader != null)
            {
                _unlitShader = tpl.shader;
                return _unlitShader;
            }

            _unlitShader = Shader.Find("Universal Render Pipeline/Unlit");
            if (_unlitShader == null)
                _unlitShader = GetLitShader();

            return _unlitShader;
        }

        public static Shader GetParticleUnlitShader()
        {
            if (_particleUnlitShader != null) return _particleUnlitShader;

            Material tpl = Resources.Load<Material>("Shaders/URP_Particle_Unlit");
            if (tpl != null && tpl.shader != null)
            {
                _particleUnlitShader = tpl.shader;
                return _particleUnlitShader;
            }

            _particleUnlitShader = Shader.Find("Universal Render Pipeline/Particles/Unlit");
            if (_particleUnlitShader == null)
                _particleUnlitShader = GetUnlitShader();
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
        // 公共贴图属性（256 / 512 / 1024px，Mipmap + Aniso 6 + 正确 sRGB/Linear）
        // ------------------------------------------------------------------

        public static Texture2D MingArmorAlbedo => GetOrCreateTexture("mingArmor", CreateMingArmorAlbedo);
        public static Texture2D MingArmorNormal => GetOrCreateTexture("mingArmorNormal", CreateMingArmorNormal);
        public static Texture2D MingClothAlbedo => GetOrCreateTexture("mingCloth", CreateMingClothAlbedo);
        public static Texture2D MingClothNormal => GetOrCreateTexture("mingClothNormal", CreateMingClothNormal);
        public static Texture2D NeutralClothAlbedo => GetOrCreateTexture("neutralCloth", CreateNeutralClothAlbedo);
        public static Texture2D MingShieldAlbedo => GetOrCreateTexture("mingShield", CreateMingShieldAlbedo);
        public static Texture2D MingShieldNormal => GetOrCreateTexture("mingShieldNormal", CreateMingShieldNormal);

        public static Texture2D JinArmorAlbedo => GetOrCreateTexture("jinArmor", CreateJinArmorAlbedo);
        public static Texture2D JinArmorNormal => GetOrCreateTexture("jinArmorNormal", CreateJinArmorNormal);
        public static Texture2D JinHeavyArmorAlbedo => GetOrCreateTexture("jinHeavyArmor", CreateJinHeavyArmorAlbedo);
        public static Texture2D JinHeavyArmorNormal => GetOrCreateTexture("jinHeavyArmorNormal", CreateJinHeavyArmorNormal);

        public static Texture2D SoldierFaceAlbedo => GetOrCreateTexture("soldierFace", CreateSoldierFaceAlbedo);
        public static Texture2D SoldierFaceNormal => GetOrCreateTexture("soldierFaceNormal", CreateSoldierFaceNormal);
        public static Texture2D HorseCoatNormal => GetOrCreateTexture("horseCoatNormal", CreateHorseCoatNormal);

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
        public static Texture2D GlobalTerrainSplatAlbedo => GetOrCreateTexture("globalTerrainSplat1024", CreateGlobalTerrainSplatAlbedo);
        public static Texture2D GlobalTerrainMacroNormal => GetOrCreateTexture("globalTerrainMacroNormal1024", CreateGlobalTerrainMacroNormal);
        public static Texture2D TerrainDetailMulAlbedo => GetOrCreateTexture("terrainDetailMul", CreateTerrainDetailMulAlbedo);

        public static Texture2D SnowPineAlbedo => GetOrCreateTexture("snowPineAlbedo", CreateSnowPineAlbedo);
        public static Texture2D SnowCapAlbedo => GetOrCreateTexture("snowCapAlbedo", CreateSnowCapAlbedo);
        public static Texture2D SnowCapNormal => GetOrCreateTexture("snowCapNormal", CreateSnowCapNormal);
        public static Texture2D WaterRippleNormal => GetOrCreateTexture("waterRippleNormal", CreateWaterRippleNormal);
        public static Texture2D IceShelfAlbedo => GetOrCreateTexture("iceShelfAlbedo", CreateIceShelfAlbedo);
        public static Texture2D IceShelfNormal => GetOrCreateTexture("iceShelfNormal", CreateIceShelfNormal);
        public static Texture2D DistantMountainAlbedo => GetOrCreateTexture("distantMountainAlbedo", CreateDistantMountainAlbedo);
        public static Texture2D DistantMountainNormal => GetOrCreateTexture("distantMountainNormal", CreateDistantMountainNormal);

        public static Texture2D RockAlbedo => GetOrCreateTexture("rockAlbedo", CreateRockAlbedo);
        public static Texture2D RockNormal => GetOrCreateTexture("rockNormal", CreateRockNormal);
        public static Texture2D SmokeTex => GetOrCreateTexture("smokeTex", CreateSmokeTexture);
        public static Texture2D GlowTex => GetOrCreateTexture("glowTex", CreateGlowTexture);
        public static Texture2D WithdrawalFlowTex => GetOrCreateTexture("withdrawalFlowTex", CreateWithdrawalFlowTexture);

        // ------------------------------------------------------------------
        // 缓存 URP Lit / Unlit / Particle 材质工厂（单位与道具全开 GPU Instancing）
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
            CreateLitMaterial("MingTassel_URP", new Color(0.56f, 0.14f, 0.11f), NeutralClothAlbedo, null, 0f, 0.0f, 0.25f, true, new Vector2(2f, 2f)));

        public static Material GetMingShieldMaterial() => GetOrCreateMaterial("mat_ming_shield", () =>
            CreateLitMaterial("MingRattanShield_URP", Color.white, MingShieldAlbedo, MingShieldNormal, 0.45f, 0.0f, 0.18f, true, Vector2.one));

        public static Material GetJinArmorMaterial() => GetOrCreateMaterial("mat_jin_armor", () =>
            CreateLitMaterial("JinArmor_URP", Color.white, JinArmorAlbedo, JinArmorNormal, 1.05f, 0.08f, 0.24f, false, Vector2.one));

        public static Material GetJinArmorSkirtMaterial() => GetOrCreateMaterial("mat_jin_armor_skirt", () =>
            CreateLitMaterial("JinArmorSkirt_URP", Color.white, JinArmorAlbedo, JinArmorNormal, 1.05f, 0.08f, 0.24f, true, new Vector2(0.85f, 0.9f)));

        public static Material GetJinHeavyArmorMaterial() => GetOrCreateMaterial("mat_jin_heavy_armor", () =>
            CreateLitMaterial("JinHeavyLamellar_URP", Color.white, JinHeavyArmorAlbedo, JinHeavyArmorNormal, 1.15f, 0.54f, 0.44f, false, Vector2.one));

        public static Material GetJinHeavyArmorSkirtMaterial() => GetOrCreateMaterial("mat_jin_heavy_armor_skirt", () =>
            CreateLitMaterial("JinHeavyLamellarSkirt_URP", Color.white, JinHeavyArmorAlbedo, JinHeavyArmorNormal, 1.15f, 0.54f, 0.44f, true, new Vector2(0.9f, 0.95f)));

        /// <summary>
        /// 后金深靛灰粗布战袍/裤袖：使用中性织纹底图叠乘深靛灰 (0.24, 0.30, 0.38)，绝不误用明红或白化。
        /// </summary>
        public static Material GetJinClothMaterial() => GetOrCreateMaterial("mat_jin_cloth", () =>
            CreateLitMaterial("JinCloth_URP", new Color(0.24f, 0.30f, 0.38f), NeutralClothAlbedo, MingClothNormal, 0.65f, 0.0f, 0.18f, false, Vector2.one));

        public static Material GetJinFurMaterial() => GetOrCreateMaterial("mat_jin_fur", () =>
            CreateLitMaterial("JinFur_URP", new Color(0.32f, 0.27f, 0.22f), WoodBarkAlbedo, WoodBarkNormal, 0.55f, 0.0f, 0.12f, false, new Vector2(2f, 2f)));

        public static Material GetSoldierFaceMaterial() => GetOrCreateMaterial("mat_soldier_face", () =>
            CreateLitMaterial("SoldierFace_URP", Color.white, SoldierFaceAlbedo, SoldierFaceNormal, 0.65f, 0.0f, 0.22f, false, Vector2.one));

        public static Material GetSkinMaterial() => GetOrCreateMaterial("mat_skin", () =>
            CreateLitMaterial("SoldierSkin_URP", new Color(0.75f, 0.57f, 0.44f), null, null, 0f, 0.0f, 0.20f, false, Vector2.one));

        /// <summary>
        /// 4 种写实战马毛色（0 枣红棕、1 栗棕、2 铁青灰斑、3 深褐黑）+ 肌肉毛流法线，开启 GPU Instancing。
        /// </summary>
        public static Material GetHorseCoatMaterial(int variant)
        {
            int idx = ((variant % 4) + 4) % 4;
            return GetOrCreateMaterial("mat_horse_coat_" + idx, () =>
            {
                Texture2D coatTex = GetOrCreateTexture("horseCoat_" + idx, () => CreateHorseCoatAlbedo(idx));
                return CreateLitMaterial("HorseCoat_" + idx + "_URP", Color.white, coatTex, HorseCoatNormal, 0.72f, 0.04f, 0.32f, false, new Vector2(1.5f, 1.5f));
            });
        }

        public static Material GetHorseManeMaterial() => GetOrCreateMaterial("mat_horse_mane", () =>
            CreateLitMaterial("HorseMane_URP", new Color(0.14f, 0.11f, 0.09f), WoodBarkAlbedo, WoodBarkNormal, 0.6f, 0.0f, 0.18f, true, new Vector2(2f, 2f)));

        public static Material GetHorseHoofMaterial() => GetOrCreateMaterial("mat_horse_hoof", () =>
            CreateLitMaterial("HorseHoof_URP", new Color(0.18f, 0.16f, 0.15f), DarkIronAlbedo, DarkIronNormal, 0.4f, 0.08f, 0.36f, false, Vector2.one));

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

        public static Material GetRopeMaterial() => GetOrCreateMaterial("mat_rope", () =>
            CreateLitMaterial("HempRope_URP", new Color(0.64f, 0.56f, 0.42f), CanvasTentAlbedo, CanvasTentNormal, 0.6f, 0.0f, 0.12f, false, new Vector2(3f, 3f)));

        public static Material GetFletchingMaterial() => GetOrCreateMaterial("mat_fletching", () =>
            CreateLitMaterial("ArrowFletching_URP", new Color(0.84f, 0.80f, 0.72f), null, null, 0f, 0.0f, 0.20f, true, Vector2.one));

        public static Material GetFlagMingMaterial() => GetOrCreateMaterial("mat_flag_ming", () =>
            CreateLitMaterial("FlagMing_URP", new Color(0.62f, 0.17f, 0.14f), NeutralClothAlbedo, MingClothNormal, 0.55f, 0.0f, 0.18f, true, new Vector2(1.5f, 1.5f)));

        public static Material GetPineFoliageMaterial() => GetSnowPineMaterial();

        public static Material GetSnowPineMaterial() => GetOrCreateMaterial("mat_snow_pine", () =>
            CreateLitMaterial("SnowPineFoliage_URP", Color.white, SnowPineAlbedo, WoodBarkNormal, 0.55f, 0.0f, 0.18f, true, new Vector2(2f, 2f)));

        public static Material GetSnowCapMaterial() => GetOrCreateMaterial("mat_snow_cap", () =>
            CreateLitMaterial("SnowCap_URP", new Color(0.867f, 0.890f, 0.914f), SnowCapAlbedo, SnowCapNormal, 0.55f, 0.0f, 0.30f, true, new Vector2(2f, 2f)));

        public static Material GetIcyRiverWaterMaterial() => GetOrCreateMaterial("mat_icy_river_water", () =>
        {
            Shader shader = GetLitShader();
            Material mat = new Material(shader) { name = "IcyRiverWater_URP" };
            mat.SetColor("_BaseColor", new Color(0.13f, 0.26f, 0.35f, 0.82f));
            mat.SetTexture("_BaseMap", Texture2D.whiteTexture);
            mat.SetTexture("_BumpMap", WaterRippleNormal);
            mat.SetTextureScale("_BaseMap", new Vector2(3f, 24f));
            mat.SetFloat("_BumpScale", 0.22f);
            mat.EnableKeyword("_NORMALMAP");
            mat.SetFloat("_Metallic", 0.08f);
            mat.SetFloat("_Smoothness", 0.66f);
            mat.SetFloat("_EnvironmentReflections", 0.85f);
            mat.SetInt("_Cull", (int)CullMode.Back);
            ConfigureUrpTransparent(mat, false);
            mat.enableInstancing = true;
            return mat;
        });

        public static Material GetRiverIceShelfMaterial() => GetOrCreateMaterial("mat_river_ice_shelf", () =>
            CreateLitMaterial("RiverIceShelf_URP", new Color(0.714f, 0.804f, 0.847f), IceShelfAlbedo, IceShelfNormal, 0.75f, 0.04f, 0.64f, false, new Vector2(2f, 2f)));

        public static Material GetRockMaterial() => GetOrCreateMaterial("mat_rock", () =>
            CreateLitMaterial("LiaodongGranite_URP", Color.white, RockAlbedo, RockNormal, 1.05f, 0.04f, 0.24f, false, new Vector2(1.5f, 1.5f)));

        public static Material GetDryGrassMaterial() => GetOrCreateMaterial("mat_dry_grass", () =>
            CreateLitMaterial("WinterDryGrass_URP", new Color(0.54f, 0.48f, 0.35f), CanvasTentAlbedo, null, 0f, 0.0f, 0.14f, true, Vector2.one));

        public static Material GetDistantMountainMaterial() => GetOrCreateMaterial("mat_distant_mountain", () =>
            CreateLitMaterial("DistantSnowMountains_URP", Color.white, DistantMountainAlbedo, DistantMountainNormal, 0.85f, 0.0f, 0.18f, false, Vector2.one));

        public static Material GetEmberMaterial() => GetOrCreateMaterial("mat_match_ember", () =>
            CreateUnlitMaterial("MatchEmber_URP", new Color(1.0f, 0.52f, 0.12f, 1f), GlowTex, true, true, true));

        public static Material GetTerrainMaterial() => GetOrCreateMaterial("mat_sarhu_terrain", () =>
        {
            Shader shader = GetLitShader();
            Material mat = new Material(shader) { name = "SarhuWinterTerrain_URP" };

            // 全域 1024x1024 辽东雪寒崇山/半封冻冰河/双渡口/融雪留营分色贴图（SDR <= 0.88 绝不过曝）
            mat.SetTexture("_BaseMap", GlobalTerrainSplatAlbedo);
            mat.SetColor("_BaseColor", Color.white);
            mat.SetFloat("_Metallic", 0.0f);
            mat.SetFloat("_Smoothness", 0.22f);

            // 1x1 宏观山脊岩层与风吹雪痕法线
            mat.SetTexture("_BumpMap", GlobalTerrainMacroNormal);
            mat.SetFloat("_BumpScale", 0.78f);
            mat.EnableKeyword("_NORMALMAP");

            // 64x64 高频雪粒/碎岩/泥径细节（适配 360x360 大地图）
            mat.SetTexture("_DetailAlbedoMap", TerrainDetailMulAlbedo);
            mat.SetTextureScale("_DetailAlbedoMap", new Vector2(64f, 64f));
            mat.SetTexture("_DetailNormalMap", TerrainNormal);
            mat.SetFloat("_DetailAlbedoMapScale", 0.68f);
            mat.SetFloat("_DetailNormalMapScale", 0.78f);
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
            mat.SetFloat("_EnvironmentReflections", 0.78f);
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
            mat.enableInstancing = true;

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
                    // a = 255 保证同时兼容 Desktop URP UnpackNormalmapRGorAG 与 Mobile UnpackNormalRGB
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
        // 1. 1024x1024 全域辽东雪寒崇山冰河 Splat Albedo & Macro Normal
        // ------------------------------------------------------------------

        private static Texture2D CreateGlobalTerrainSplatAlbedo()
        {
            const int size = 1024;
            const int sampleGrid = 512; // 精确采样 512x512 SarhuTerrainMath 场，再双线性上采样至 1024 叠加全分辨风雪/岩层纹理

            float[] hField = new float[sampleGrid * sampleGrid];
            float[] slopeField = new float[sampleGrid * sampleGrid];
            float[] snowField = new float[sampleGrid * sampleGrid];
            float[] riverField = new float[sampleGrid * sampleGrid];
            float[] fordField = new float[sampleGrid * sampleGrid];
            float[] forestField = new float[sampleGrid * sampleGrid];
            float[] campField = new float[sampleGrid * sampleGrid];
            float[] pathField = new float[sampleGrid * sampleGrid];

            for (int sy = 0; sy < sampleGrid; sy++)
            {
                float v = (float)sy / (sampleGrid - 1);
                float wz = v * SarhuWorld.Size - SarhuWorld.Half;
                for (int sx = 0; sx < sampleGrid; sx++)
                {
                    float u = (float)sx / (sampleGrid - 1);
                    float wx = u * SarhuWorld.Size - SarhuWorld.Half;
                    int idx = sy * sampleGrid + sx;

                    hField[idx] = SarhuTerrainMath.SampleHeight(wx, wz);
                    slopeField[idx] = SarhuTerrainMath.SampleSlope(wx, wz);
                    snowField[idx] = SarhuTerrainMath.SampleSnowWeight(wx, wz);
                    riverField[idx] = SarhuTerrainMath.SampleRiverSignedDist(wx, wz);
                    fordField[idx] = SarhuTerrainMath.IsInRiverFord(wx, wz) ? 1f : 0f;
                    forestField[idx] = SarhuTerrainMath.IsInForestZone(wx, wz) ? 1f : 0f;
                    campField[idx] = SarhuTerrainMath.IsInCampZone(wx, wz) ? 1f : 0f;
                    pathField[idx] = SarhuTerrainMath.IsOnWithdrawalPath(wx, wz) ? 1f : 0f;
                }
            }

            Color32[] pixels = new Color32[size * size];

            // 严格 SDR 色板（积雪最大分量 <= 0.88，杜绝 URP Bloom 过曝惨白）
            Color snowLight = new Color(0.855f, 0.875f, 0.880f);      // #DAE0E0（严控 <= 0.88）
            Color snowCool = new Color(0.755f, 0.805f, 0.855f);       // 风雪背阴冷蓝灰
            Color graniteDark = new Color(0.310f, 0.335f, 0.375f);    // 冷青灰辽东花岗岩壁（不死黑）
            Color graniteLight = new Color(0.455f, 0.480f, 0.518f);   // 挂霜浅花岗岩脊
            Color mudCamp = new Color(0.375f, 0.318f, 0.255f);        // 留营融雪踩实褐泥
            Color mudPath = new Color(0.455f, 0.398f, 0.315f);        // 撤离谷道泥石径
            Color forestHumus = new Color(0.285f, 0.308f, 0.268f);    // 林下暗松针冻土
            Color fordGravel = new Color(0.385f, 0.352f, 0.305f);     // 渡口河滩湿褐鹅卵砾石（与白雪冰面鲜明对比）
            Color riverbedDeep = new Color(0.115f, 0.175f, 0.215f);   // 冰河水底深青灰

            for (int py = 0; py < size; py++)
            {
                float v = (float)py / (size - 1);
                float wz = v * SarhuWorld.Size - SarhuWorld.Half;
                for (int px = 0; px < size; px++)
                {
                    float u = (float)px / (size - 1);
                    float wx = u * SarhuWorld.Size - SarhuWorld.Half;

                    float h = SampleBilinear(hField, sampleGrid, u, v);
                    float slope = SampleBilinear(slopeField, sampleGrid, u, v);
                    float snowW = SampleBilinear(snowField, sampleGrid, u, v);
                    float riverDist = SampleBilinear(riverField, sampleGrid, u, v);
                    float fordW = SampleBilinear(fordField, sampleGrid, u, v);
                    float forestW = SampleBilinear(forestField, sampleGrid, u, v);
                    float campW = SampleBilinear(campField, sampleGrid, u, v);
                    float pathW = SampleBilinear(pathField, sampleGrid, u, v);

                    // 1024px 全分辨风吹雪痕 + 岩层节理 + 碎砾颗粒
                    float macroN = TileFbm(u, v, 8, 4, 2101);
                    float driftRipple = Mathf.Sin((u * 38f + v * 16f + macroN * 2.6f) * Mathf.PI * 2f) * 0.5f + 0.5f;
                    float fineN = TileNoise(u, v, 96, 96, 2113);
                    float strata = Mathf.Sin(h * 1.45f + macroN * 4.2f) * 0.5f + 0.5f;

                    // 1. 基底：深青灰辽东花岗岩与冻土
                    Color rockCol = Color.Lerp(graniteDark, graniteLight, strata * 0.68f + fineN * 0.32f);
                    Color frozenSoil = Color.Lerp(mudCamp, rockCol, 0.42f);

                    // 2. 林下暗褐松针底色
                    Color baseGround = Color.Lerp(frozenSoil, forestHumus, forestW * 0.65f);

                    // 3. 陡坡山岩壁（slope > 0.45 露出层状花岗岩脊，同时在岩阶保留挂雪条带，绝不变成黑炭墙）
                    float cliffMask = SarhuTerrainMath.SmoothStep(0.42f, 0.72f, slope + (macroN - 0.5f) * 0.10f) * (0.52f + 0.40f * strata);
                    baseGround = Color.Lerp(baseGround, rockCol, cliffMask * 0.82f);

                    // 4. 积雪覆被（风吹雪痕 + 冷蓝灰背阴，严控 SDR <= 0.88）
                    Color snowCol = Color.Lerp(snowCool, snowLight, Mathf.Clamp01(0.45f + driftRipple * 0.35f + (macroN - 0.5f) * 0.25f));
                    float snowMask = Mathf.Clamp01(snowW * (1f - cliffMask * 0.62f));
                    Color c = Color.Lerp(baseGround, snowCol, snowMask);

                    // 5. 留营高台踩实融雪褐泥 & 木栅环痕
                    if (campW > 0.01f)
                    {
                        float dCamp = Vector2.Distance(new Vector2(wx, wz), SarhuWorld.CampCenter);
                        float coreMud = SarhuTerrainMath.SmoothStep(SarhuWorld.CampRadius, 8f, dCamp);
                        Color trampled = Color.Lerp(mudCamp, mudPath, fineN * 0.45f + macroN * 0.35f);
                        c = Color.Lerp(c, trampled, campW * coreMud * 0.72f);

                        float ringDiff = Mathf.Abs(dCamp - 33.4f);
                        if (ringDiff < 2.8f)
                        {
                            float ringM = SarhuTerrainMath.SmoothStep(2.8f, 0.2f, ringDiff);
                            c = Color.Lerp(c, new Color(0.28f, 0.24f, 0.19f), ringM * 0.45f);
                        }
                    }

                    // 6. 西南撤离谷道融雪泥石径（自然可读）
                    if (pathW > 0.01f)
                    {
                        Color pCol = Color.Lerp(mudPath, new Color(0.55f, 0.49f, 0.39f), fineN * 0.45f);
                        c = Color.Lerp(c, pCol, pathW * 0.62f);
                    }

                    // 7. 河道水底深青灰 & 双浅滩渡口冷湿深砾石
                    if (riverDist < 4.5f)
                    {
                        float wetBank = SarhuTerrainMath.SmoothStep(4.5f, -1.5f, riverDist);
                        float submerge = SarhuTerrainMath.SmoothStep(0.5f, -5.5f, riverDist);
                        Color gravelCol = Color.Lerp(fordGravel, graniteLight, fineN * 0.55f);

                        if (fordW > 0.02f)
                        {
                            // 浅滩渡口露出冷湿深砾石，清晰可见涉渡通路
                            c = Color.Lerp(c, gravelCol, wetBank * (0.72f + fordW * 0.22f));
                        }
                        else
                        {
                            // 非渡口深水区：岸边湿砾石过渡至水底深青灰
                            c = Color.Lerp(c, gravelCol, wetBank * 0.78f);
                            c = Color.Lerp(c, riverbedDeep, submerge * 0.92f);
                        }
                    }

                    // 8. 海拔立体明暗与微噪点，最后硬钳制 SDR <= 0.88 杜绝 Bloom 过曝
                    float elevTone = Mathf.Lerp(0.90f, 1.04f, Mathf.Clamp01((h + 6f) / 48f));
                    float micro = (fineN - 0.5f) * 0.045f;
                    float outR = Mathf.Clamp(c.r * elevTone + micro, 0.04f, 0.875f);
                    float outG = Mathf.Clamp(c.g * elevTone + micro, 0.04f, 0.878f);
                    float outB = Mathf.Clamp(c.b * elevTone + micro, 0.05f, 0.880f);

                    pixels[py * size + px] = ToColor32(outR, outG, outB);
                }
            }

            return FinalizeTexture(size, size, pixels, false, TextureWrapMode.Clamp);
        }

        private static Texture2D CreateGlobalTerrainMacroNormal()
        {
            const int size = 1024;
            const int sampleGrid = 512;

            float[] slopeField = new float[sampleGrid * sampleGrid];
            float[] snowField = new float[sampleGrid * sampleGrid];
            for (int sy = 0; sy < sampleGrid; sy++)
            {
                float v = (float)sy / (sampleGrid - 1);
                float wz = v * SarhuWorld.Size - SarhuWorld.Half;
                for (int sx = 0; sx < sampleGrid; sx++)
                {
                    float u = (float)sx / (sampleGrid - 1);
                    float wx = u * SarhuWorld.Size - SarhuWorld.Half;
                    int idx = sy * sampleGrid + sx;
                    slopeField[idx] = SarhuTerrainMath.SampleSlope(wx, wz);
                    snowField[idx] = SarhuTerrainMath.SampleSnowWeight(wx, wz);
                }
            }

            float[] heights = new float[size * size];
            for (int py = 0; py < size; py++)
            {
                float v = (float)py / (size - 1);
                for (int px = 0; px < size; px++)
                {
                    float u = (float)px / (size - 1);
                    float slope = SampleBilinear(slopeField, sampleGrid, u, v);
                    float snowW = SampleBilinear(snowField, sampleGrid, u, v);

                    float rockStrata = TileFbm(u, v, 24, 3, 2207) * (0.35f + slope * 1.65f);
                    float windSnow = Mathf.Sin((u * 42f + v * 18f + TileFbm(u, v, 8, 2, 2213) * 2.5f) * Mathf.PI * 2f) * 0.14f * snowW;
                    float micro = TileNoise(u, v, 96, 96, 2221) * 0.18f;
                    heights[py * size + px] = rockStrata + windSnow + micro;
                }
            }

            return BakeNormalFromHeight(heights, size, size, 3.2f, TextureWrapMode.Clamp);
        }

        private static float SampleBilinear(float[] grid, int dim, float u, float v)
        {
            float fx = Mathf.Clamp(u * (dim - 1), 0f, dim - 1.001f);
            float fy = Mathf.Clamp(v * (dim - 1), 0f, dim - 1.001f);
            int x0 = Mathf.FloorToInt(fx);
            int y0 = Mathf.FloorToInt(fy);
            int x1 = Mathf.Min(x0 + 1, dim - 1);
            int y1 = Mathf.Min(y0 + 1, dim - 1);
            float tx = fx - x0;
            float ty = fy - y0;

            float a = grid[y0 * dim + x0];
            float b = grid[y0 * dim + x1];
            float c = grid[y1 * dim + x0];
            float d = grid[y1 * dim + x1];
            return Mathf.Lerp(Mathf.Lerp(a, b, tx), Mathf.Lerp(c, d, tx), ty);
        }

        // ------------------------------------------------------------------
        // 2. 写实北方军士五官贴图 256px（贴合头颅前向半球柱面 UV，彻底告别鸡蛋脸）
        // ------------------------------------------------------------------

        private static void BuildSoldierFaceBuffers(int size, out Color32[] albedo, out float[] height)
        {
            albedo = new Color32[size * size];
            height = new float[size * size];

            for (int y = 0; y < size; y++)
            {
                float v = (float)y / (size - 1); // 0 = 下巴, 1 = 颅顶
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / (size - 1); // 0.5 = 脸部正中 (+Z)
                    float du = u - 0.5f;             // 左右对称偏移
                    float absU = Mathf.Abs(du);

                    float pore = TileFbm(u, v, 14, 3, 3109);
                    // 基础风霜北方军士肤色（低饱和偏暖褐，面颊微带寒风血色）
                    float r = 0.72f + (pore - 0.5f) * 0.055f;
                    float g = 0.54f + (pore - 0.5f) * 0.045f;
                    float b = 0.42f + (pore - 0.5f) * 0.038f;
                    float h = 0.50f + (pore - 0.5f) * 0.04f;

                    // 侧面与脑后（被头盔/护耳遮挡处）自然过渡为深肤色/发际阴影
                    float backShade = SarhuTerrainMath.SmoothStep(0.20f, 0.38f, absU);
                    r *= 1f - backShade * 0.34f;
                    g *= 1f - backShade * 0.38f;
                    b *= 1f - backShade * 0.40f;

                    // 顶部额发与盔内阴影
                    float crownShadow = SarhuTerrainMath.SmoothStep(0.76f, 0.92f, v);
                    r *= 1f - crownShadow * 0.45f;
                    g *= 1f - crownShadow * 0.48f;
                    b *= 1f - crownShadow * 0.50f;

                    // 下颌底影
                    float chinShadow = SarhuTerrainMath.SmoothStep(0.16f, 0.03f, v);
                    r *= 1f - chinShadow * 0.24f;
                    g *= 1f - chinShadow * 0.28f;
                    b *= 1f - chinShadow * 0.30f;

                    if (absU < 0.25f)
                    {
                        // 寒风面颊微红
                        float cheekDist = Vector2.Distance(new Vector2(absU * 1.4f, v), new Vector2(0.125f, 0.45f));
                        float cheek = SarhuTerrainMath.SmoothStep(0.14f, 0.02f, cheekDist);
                        r += cheek * 0.065f;
                        g -= cheek * 0.015f;
                        b -= cheek * 0.015f;
                        h += cheek * 0.10f;

                        // 额纹（2 道浅皱）
                        if (v > 0.66f && v < 0.76f && absU < 0.13f)
                        {
                            float w = Mathf.Exp(-Mathf.Pow((v - 0.695f) / 0.008f, 2f)) +
                                      Mathf.Exp(-Mathf.Pow((v - 0.730f) / 0.008f, 2f));
                            float edge = SarhuTerrainMath.SmoothStep(0.13f, 0.06f, absU);
                            r -= w * edge * 0.07f;
                            g -= w * edge * 0.06f;
                            b -= w * edge * 0.05f;
                            h -= w * edge * 0.08f;
                        }

                        // 眼窝凹陷阴影（对称位于 absU ≈ 0.078, v ≈ 0.56）
                        float socketDist = Mathf.Sqrt(Mathf.Pow((absU - 0.078f) * 1.15f, 2f) + Mathf.Pow((v - 0.56f) * 1.95f, 2f));
                        float socket = SarhuTerrainMath.SmoothStep(0.082f, 0.015f, socketDist);
                        r *= 1f - socket * 0.24f;
                        g *= 1f - socket * 0.28f;
                        b *= 1f - socket * 0.26f;
                        h -= socket * 0.24f;

                        // 浓眉（英武略斜微蹙，absU 0.028..0.132, v ≈ 0.62）
                        float browArch = 0.618f + Mathf.Sin(Mathf.Clamp01((absU - 0.025f) / 0.11f) * Mathf.PI) * 0.018f;
                        float browDistY = Mathf.Abs(v - browArch);
                        if (absU > 0.024f && absU < 0.132f && browDistY < 0.022f)
                        {
                            float browMask = SarhuTerrainMath.SmoothStep(0.022f, 0.004f, browDistY) *
                                             SarhuTerrainMath.SmoothStep(0.024f, 0.036f, absU) *
                                             SarhuTerrainMath.SmoothStep(0.132f, 0.112f, absU);
                            r = Mathf.Lerp(r, 0.15f, browMask * 0.85f);
                            g = Mathf.Lerp(g, 0.11f, browMask * 0.85f);
                            b = Mathf.Lerp(b, 0.09f, browMask * 0.85f);
                            h += browMask * 0.10f;
                        }

                        // 眼睛（眼裂 + 眼白 + 深褐瞳仁 + 极细神采高光 + 上眼睑线）
                        float eyeDx = (absU - 0.076f) / 0.034f;
                        float eyeDy = (v - 0.556f) / 0.0155f;
                        float eyeR = Mathf.Sqrt(eyeDx * eyeDx + eyeDy * eyeDy);
                        if (eyeR < 1.15f)
                        {
                            float sclera = SarhuTerrainMath.SmoothStep(1.02f, 0.72f, eyeR);
                            r = Mathf.Lerp(r, 0.80f, sclera);
                            g = Mathf.Lerp(g, 0.76f, sclera);
                            b = Mathf.Lerp(b, 0.71f, sclera);

                            float irisDist = Mathf.Sqrt(Mathf.Pow((absU - 0.075f) / 0.0145f, 2f) + Mathf.Pow((v - 0.556f) / 0.014f, 2f));
                            if (irisDist < 1.0f)
                            {
                                float iris = SarhuTerrainMath.SmoothStep(1.0f, 0.55f, irisDist);
                                r = Mathf.Lerp(r, 0.13f, iris);
                                g = Mathf.Lerp(g, 0.09f, iris);
                                b = Mathf.Lerp(b, 0.07f, iris);

                                // 微弱瞳孔高光点
                                float glint = Mathf.Exp(-((absU - 0.071f) * (absU - 0.071f) + (v - 0.561f) * (v - 0.561f)) / 0.000018f);
                                r = Mathf.Clamp01(r + glint * 0.45f);
                                g = Mathf.Clamp01(g + glint * 0.42f);
                                b = Mathf.Clamp01(b + glint * 0.38f);
                            }

                            // 上眼睑暗线
                            if (eyeDy > 0.45f && eyeDy < 1.15f && Mathf.Abs(eyeDx) < 1.05f)
                            {
                                float lid = SarhuTerrainMath.SmoothStep(1.15f, 0.75f, eyeDy) * SarhuTerrainMath.SmoothStep(0.45f, 0.75f, eyeDy);
                                r *= 1f - lid * 0.65f;
                                g *= 1f - lid * 0.65f;
                                b *= 1f - lid * 0.65f;
                            }
                        }

                        // 鼻梁高光 + 鼻侧阴 + 鼻翼阴影
                        if (v > 0.37f && v < 0.61f && absU < 0.06f)
                        {
                            float noseRidge = Mathf.Exp(-Mathf.Pow(absU / 0.016f, 2f)) *
                                              SarhuTerrainMath.SmoothStep(0.61f, 0.54f, v) * SarhuTerrainMath.SmoothStep(0.37f, 0.43f, v);
                            r += noseRidge * 0.075f;
                            g += noseRidge * 0.060f;
                            b += noseRidge * 0.045f;
                            h += noseRidge * 0.28f;

                            float noseSide = Mathf.Exp(-Mathf.Pow((absU - 0.032f) / 0.014f, 2f)) *
                                             SarhuTerrainMath.SmoothStep(0.58f, 0.48f, v) * SarhuTerrainMath.SmoothStep(0.37f, 0.42f, v);
                            r *= 1f - noseSide * 0.16f;
                            g *= 1f - noseSide * 0.18f;
                            b *= 1f - noseSide * 0.18f;
                        }
                        // 鼻底与鼻孔微阴
                        float nostril = Mathf.Exp(-((absU - 0.018f) * (absU - 0.018f) / 0.00018f + (v - 0.392f) * (v - 0.392f) / 0.00014f));
                        r *= 1f - nostril * 0.48f;
                        g *= 1f - nostril * 0.50f;
                        b *= 1f - nostril * 0.50f;

                        // 嘴唇与唇线（v ≈ 0.295）
                        float mouthW = 0.056f;
                        if (absU < mouthW && Mathf.Abs(v - 0.295f) < 0.032f)
                        {
                            float mArc = 0.295f - Mathf.Pow(absU / mouthW, 2f) * 0.007f;
                            float lipD = Mathf.Abs(v - mArc);
                            float lipMask = SarhuTerrainMath.SmoothStep(0.022f, 0.004f, lipD) * SarhuTerrainMath.SmoothStep(mouthW, mouthW * 0.6f, absU);
                            r = Mathf.Lerp(r, 0.54f, lipMask * 0.58f);
                            g = Mathf.Lerp(g, 0.34f, lipMask * 0.58f);
                            b = Mathf.Lerp(b, 0.29f, lipMask * 0.58f);

                            float crease = Mathf.Exp(-Mathf.Pow((v - mArc) / 0.0045f, 2f)) * SarhuTerrainMath.SmoothStep(mouthW, mouthW * 0.4f, absU);
                            r *= 1f - crease * 0.42f;
                            g *= 1f - crease * 0.45f;
                            b *= 1f - crease * 0.45f;
                            h -= crease * 0.12f;
                        }

                        // 克制硬朗八字短须与下颌胡茬（北方军士沧桑感）
                        float stache = Mathf.Exp(-Mathf.Pow((v - (0.334f - absU * 0.28f)) / 0.014f, 2f)) *
                                       SarhuTerrainMath.SmoothStep(0.095f, 0.045f, absU) * (0.65f + pore * 0.35f);
                        float stubble = SarhuTerrainMath.SmoothStep(0.28f, 0.12f, v) * SarhuTerrainMath.SmoothStep(0.14f, 0.06f, absU) *
                                        SarhuTerrainMath.SmoothStep(0.06f, 0.12f, v) * (0.28f + TileNoise(u, v, 80, 80, 3137) * 0.32f);
                        float hairMask = Mathf.Clamp01(stache * 0.65f + stubble * 0.42f);
                        r = Mathf.Lerp(r, 0.22f, hairMask);
                        g = Mathf.Lerp(g, 0.17f, hairMask);
                        b = Mathf.Lerp(b, 0.14f, hairMask);
                    }

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    height[idx] = h;
                }
            }
        }

        private static Texture2D CreateSoldierFaceAlbedo()
        {
            const int size = 256;
            BuildSoldierFaceBuffers(size, out Color32[] albedo, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Clamp);
        }

        private static Texture2D CreateSoldierFaceNormal()
        {
            const int size = 256;
            BuildSoldierFaceBuffers(size, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 3.2f, TextureWrapMode.Clamp);
        }

        // ------------------------------------------------------------------
        // 3. 战马 4 种写实毛色与毛流法线 256px
        // ------------------------------------------------------------------

        private static Texture2D CreateHorseCoatAlbedo(int variant)
        {
            const int size = 256;
            Color32[] pixels = new Color32[size * size];

            Color darkC;
            Color lightC;
            bool dappled = false;

            switch (variant)
            {
                case 0: // 枣红棕 (Bay)
                    darkC = new Color(0.25f, 0.13f, 0.08f);
                    lightC = new Color(0.46f, 0.24f, 0.14f);
                    break;
                case 1: // 栗棕 (Chestnut)
                    darkC = new Color(0.34f, 0.18f, 0.09f);
                    lightC = new Color(0.56f, 0.34f, 0.18f);
                    break;
                case 2: // 铁青灰斑 (Dapple Iron-Grey)
                    darkC = new Color(0.32f, 0.34f, 0.37f);
                    lightC = new Color(0.58f, 0.60f, 0.63f);
                    dappled = true;
                    break;
                default: // 深褐黑 (Dark Seal-Brown/Black)
                    darkC = new Color(0.11f, 0.10f, 0.095f);
                    lightC = new Color(0.22f, 0.18f, 0.15f);
                    break;
            }

            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float hair = TileNoise(u, v, 10, 64, 3407 + variant * 17);
                    float muscle = TileFbm(u, v, 5, 4, 3413 + variant * 29);
                    float t = Mathf.Clamp01(muscle * 0.72f + hair * 0.28f);

                    if (dappled)
                    {
                        float dapple = TileNoise(u, v, 12, 12, 3433);
                        float ring = SarhuTerrainMath.SmoothStep(0.45f, 0.78f, dapple);
                        t = Mathf.Clamp01(t * 0.65f + ring * 0.42f);
                    }

                    // 腿根与腹下微暗风雪泥点
                    float bellyDark = SarhuTerrainMath.SmoothStep(0.30f, 0.0f, v) * 0.22f;
                    Color c = Color.Lerp(darkC, lightC, t) * (1f - bellyDark);
                    pixels[y * size + x] = ToColor32(c.r, c.g, c.b);
                }
            }

            return FinalizeTexture(size, size, pixels, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateHorseCoatNormal()
        {
            const int size = 256;
            float[] heights = new float[size * size];
            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float hair = TileNoise(u, v, 14, 72, 3511) * 0.45f;
                    float muscle = TileFbm(u, v, 6, 3, 3527) * 0.55f;
                    heights[y * size + x] = hair + muscle;
                }
            }
            return BakeNormalFromHeight(heights, size, size, 2.8f, TextureWrapMode.Repeat);
        }

        // ------------------------------------------------------------------
        // 4. 明军粗藤编混暗朱漆圆木盾 + 锻铁盾心 256px
        // ------------------------------------------------------------------

        private static void BuildMingShieldBuffers(int size, out Color32[] albedo, out float[] height)
        {
            albedo = new Color32[size * size];
            height = new float[size * size];

            for (int y = 0; y < size; y++)
            {
                float ny = ((float)y / (size - 1)) * 2f - 1f;
                for (int x = 0; x < size; x++)
                {
                    float nx = ((float)x / (size - 1)) * 2f - 1f;
                    float rDist = Mathf.Sqrt(nx * nx + ny * ny);
                    float ang = Mathf.Atan2(ny, nx);

                    // 同心圆粗藤条盘绕 + 放射状绑筋
                    float coil = Mathf.Sin(rDist * 46f) * 0.5f + 0.5f;
                    float rib = Mathf.Sin(ang * 16f) * 0.5f + 0.5f;
                    float weave = coil * 0.74f + rib * 0.26f;
                    float wear = TileFbm(nx * 0.5f + 0.5f, ny * 0.5f + 0.5f, 6, 3, 3607);

                    // 粗藤本色混暗朱漆边饰
                    float lacquerBand = SarhuTerrainMath.SmoothStep(0.56f, 0.64f, rDist) * SarhuTerrainMath.SmoothStep(0.92f, 0.86f, rDist);
                    float rimIron = SarhuTerrainMath.SmoothStep(0.90f, 0.96f, rDist);

                    float r = Mathf.Lerp(0.46f, 0.58f, weave) + (wear - 0.5f) * 0.08f;
                    float g = Mathf.Lerp(0.34f, 0.44f, weave) + (wear - 0.5f) * 0.06f;
                    float b = Mathf.Lerp(0.20f, 0.27f, weave) + (wear - 0.5f) * 0.04f;
                    float h = 0.42f + weave * 0.34f;

                    // 暗朱漆环纹
                    r = Mathf.Lerp(r, 0.47f + weave * 0.08f, lacquerBand * 0.85f);
                    g = Mathf.Lerp(g, 0.14f + weave * 0.04f, lacquerBand * 0.85f);
                    b = Mathf.Lerp(b, 0.11f + weave * 0.03f, lacquerBand * 0.85f);

                    // 外圈铁箍包边
                    r = Mathf.Lerp(r, 0.26f, rimIron);
                    g = Mathf.Lerp(g, 0.27f, rimIron);
                    b = Mathf.Lerp(b, 0.30f, rimIron);
                    h = Mathf.Lerp(h, 0.62f, rimIron);

                    // 中心锻铁盾心与 6 枚铁钉
                    if (rDist < 0.26f)
                    {
                        float dome = Mathf.Sqrt(Mathf.Max(0f, 1f - (rDist / 0.26f) * (rDist / 0.26f)));
                        float ironTone = 0.24f + dome * 0.24f + (wear - 0.5f) * 0.06f;
                        r = ironTone;
                        g = ironTone * 1.02f;
                        b = ironTone * 1.08f;
                        h = 0.60f + dome * 0.40f;
                    }
                    else if (Mathf.Abs(rDist - 0.34f) < 0.055f)
                    {
                        float seg = ((ang + Mathf.PI) / (Mathf.PI * 2f) * 8f) % 1f;
                        float stud = Mathf.Sqrt(Mathf.Pow(rDist - 0.34f, 2f) + Mathf.Pow((seg - 0.5f) * 0.24f, 2f));
                        if (stud < 0.035f)
                        {
                            float d = 1f - stud / 0.035f;
                            r = Mathf.Lerp(r, 0.66f, d);
                            g = Mathf.Lerp(g, 0.50f, d);
                            b = Mathf.Lerp(b, 0.26f, d);
                            h = 0.72f + d * 0.25f;
                        }
                    }

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    height[idx] = h;
                }
            }
        }

        private static Texture2D CreateMingShieldAlbedo()
        {
            const int size = 256;
            BuildMingShieldBuffers(size, out Color32[] albedo, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Clamp);
        }

        private static Texture2D CreateMingShieldNormal()
        {
            const int size = 256;
            BuildMingShieldBuffers(size, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 4.4f, TextureWrapMode.Clamp);
        }

        // ------------------------------------------------------------------
        // 5. 后金重甲步战深铁札甲叠缀深靛灰绵帛 512px（绝不用乾隆白缎或亮红）
        // ------------------------------------------------------------------

        private static void BuildJinHeavyArmorBuffers(int size, out Color32[] albedo, out float[] height)
        {
            albedo = new Color32[size * size];
            height = new float[size * size];

            const int cols = 12;
            const int rows = 8;

            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float rowF = v * rows;
                    int rowIdx = Mathf.FloorToInt(rowF);
                    float rv = rowF - rowIdx;
                    float colF = u * cols + (rowIdx % 2) * 0.5f;
                    float cu = colF % 1f;

                    float hammer = TileFbm(u, v, 10, 4, 3701);
                    // 底部 22% 露出深靛灰棉帛衬底与牛皮编缀条
                    bool isBacking = rv < 0.18f || cu < 0.06f || cu > 0.94f;
                    float overlapShadow = SarhuTerrainMath.SmoothStep(0.32f, 0.16f, rv);

                    float r, g, b, h;
                    if (isBacking)
                    {
                        float shade = 0.78f + hammer * 0.24f;
                        r = 0.17f * shade;
                        g = 0.22f * shade;
                        b = 0.29f * shade;
                        h = 0.26f + hammer * 0.08f;
                    }
                    else
                    {
                        // 锻打深铁札片，带微妙弧面高光与叠压暗边
                        float plateCurve = Mathf.Sin(((cu - 0.06f) / 0.88f) * Mathf.PI);
                        float bevel = SarhuTerrainMath.SmoothStep(0.06f, 0.15f, cu) * SarhuTerrainMath.SmoothStep(0.94f, 0.85f, cu) *
                                      SarhuTerrainMath.SmoothStep(0.18f, 0.28f, rv) * SarhuTerrainMath.SmoothStep(1.0f, 0.90f, rv);
                        float iron = (0.24f + plateCurve * 0.16f + hammer * 0.12f) * (1f - overlapShadow * 0.30f);
                        r = iron * 0.95f;
                        g = iron * 0.99f;
                        b = iron * 1.07f;
                        h = 0.52f + bevel * 0.36f + plateCurve * 0.12f;

                        // 甲片中部暗皮穿绳孔扣
                        if (Mathf.Abs(rv - 0.56f) < 0.065f && (Mathf.Abs(cu - 0.32f) < 0.07f || Mathf.Abs(cu - 0.68f) < 0.07f))
                        {
                            r = 0.26f;
                            g = 0.20f;
                            b = 0.15f;
                            h = 0.82f;
                        }
                    }

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    height[idx] = h;
                }
            }
        }

        private static Texture2D CreateJinHeavyArmorAlbedo()
        {
            const int size = 512;
            BuildJinHeavyArmorBuffers(size, out Color32[] albedo, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateJinHeavyArmorNormal()
        {
            const int size = 512;
            BuildJinHeavyArmorBuffers(size, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 4.8f, TextureWrapMode.Repeat);
        }

        // ------------------------------------------------------------------
        // 6. 原有明军布面甲 / 暗朱红战袄 / 中性粗布 / 后金棉甲 / 黑铁 / 木纹 / 帆布 / 皮革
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
                    float warp = Mathf.Sin(u * size * 0.9f) * 0.5f + 0.5f;
                    float weft = Mathf.Sin(v * size * 0.9f) * 0.5f + 0.5f;
                    float weave = (warp * 0.55f + weft * 0.45f) * 0.08f;
                    float wear = TileFbm(u, v, 6, 4, 101);
                    float grime = SarhuTerrainMath.SmoothStep(0.35f, 0.0f, v) * 0.12f;

                    float r = 0.47f + weave * 0.5f + (wear - 0.5f) * 0.09f - grime * 0.45f;
                    float g = 0.145f + weave * 0.25f + (wear - 0.5f) * 0.04f - grime * 0.12f;
                    float b = 0.120f + weave * 0.2f + (wear - 0.5f) * 0.03f - grime * 0.08f;
                    float h = 0.42f + weave * 0.5f + (wear - 0.5f) * 0.08f;

                    float cu = (u * cols) % 1f;
                    float cv = (v * rows) % 1f;
                    float borderX = Mathf.Min(cu, 1f - cu);
                    float borderY = Mathf.Min(cv, 1f - cv);
                    float seam = SarhuTerrainMath.SmoothStep(0.06f, 0.0f, Mathf.Min(borderX, borderY));
                    r *= 1f - seam * 0.24f;
                    g *= 1f - seam * 0.24f;
                    b *= 1f - seam * 0.24f;
                    h -= seam * 0.22f;

                    float dx = cu - 0.5f;
                    float dy = cv - 0.5f;
                    float dist = Mathf.Sqrt(dx * dx + dy * dy);
                    if (dist < 0.19f)
                    {
                        float rimShadow = SarhuTerrainMath.SmoothStep(0.19f, 0.135f, dist);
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

        private static void BuildMingClothBuffers(int size, out Color32[] albedo, out Color32[] neutral, out float[] height)
        {
            albedo = new Color32[size * size];
            neutral = new Color32[size * size];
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

                    float nVal = Mathf.Clamp(0.84f + weave * 1.1f + (fbm - 0.5f) * 0.14f + slub * 0.5f + fold * 1.3f, 0.55f, 1.0f);

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    neutral[idx] = ToColor32(nVal, nVal, nVal);
                    height[idx] = 0.5f + weave * 1.2f + fold * 2.5f + (fbm - 0.5f) * 0.18f;
                }
            }
        }

        private static Texture2D CreateMingClothAlbedo()
        {
            const int size = 512;
            BuildMingClothBuffers(size, out Color32[] albedo, out _, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateNeutralClothAlbedo()
        {
            const int size = 512;
            BuildMingClothBuffers(size, out _, out Color32[] neutral, out _);
            return FinalizeTexture(size, size, neutral, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateMingClothNormal()
        {
            const int size = 512;
            BuildMingClothBuffers(size, out _, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 3.0f, TextureWrapMode.Repeat);
        }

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
                    float du = ((u + v) * freq) % 1f;
                    float dv = ((u - v + 10f) * freq) % 1f;
                    float edgeDist = Mathf.Min(Mathf.Min(du, 1f - du), Mathf.Min(dv, 1f - dv));

                    float puff = Mathf.Pow(Mathf.Clamp01(edgeDist * 2.15f), 0.55f);
                    float stitch = SarhuTerrainMath.SmoothStep(0.055f, 0.0f, edgeDist);
                    float weave = (Mathf.Sin(u * size * 0.95f) * Mathf.Sin(v * size * 0.95f)) * 0.03f;
                    float wear = TileFbm(u, v, 6, 4, 307);

                    float shade = 0.78f + puff * 0.28f - stitch * 0.34f + (wear - 0.5f) * 0.10f;
                    float r = 0.155f * shade + weave;
                    float g = 0.238f * shade + weave;
                    float b = 0.330f * shade + weave;
                    float h = 0.28f + puff * 0.52f - stitch * 0.22f + (wear - 0.5f) * 0.05f;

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
                    float patina = SarhuTerrainMath.SmoothStep(0.58f, 0.85f, TileFbm(u, v, 5, 3, 421));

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
                    float frost = SarhuTerrainMath.SmoothStep(0.72f, 0.92f, TileFbm(u, v, 8, 3, 521));

                    float h = crack * 0.65f + fine * 0.35f;
                    float r = Mathf.Lerp(0.18f, 0.36f, h) + frost * 0.16f;
                    float g = Mathf.Lerp(0.14f, 0.28f, h) + frost * 0.19f;
                    float b = Mathf.Lerp(0.10f, 0.21f, h) + frost * 0.22f;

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
                    float mud = SarhuTerrainMath.SmoothStep(0.24f, 0.0f, v) * (0.5f + TileNoise(u, v, 10, 4, 709) * 0.5f);

                    float panel = (u * 4f) % 1f;
                    float seam = SarhuTerrainMath.SmoothStep(0.025f, 0.0f, Mathf.Min(panel, 1f - panel));

                    float baseTone = 0.62f + (weave - 0.5f) * 0.08f + (weather - 0.5f) * 0.12f - seam * 0.14f;
                    float r = Mathf.Lerp(baseTone * 1.00f, 0.34f, mud * 0.62f);
                    float g = Mathf.Lerp(baseTone * 0.95f, 0.30f, mud * 0.62f);
                    float b = Mathf.Lerp(baseTone * 0.84f, 0.24f, mud * 0.62f);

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
        // 7. 冰雪/雪松/水波/浮冰/远山雪峰纹理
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
                    float fineGrain = TileNoise(u, v, 48, 24, 929);
                    float pebblePop = SarhuTerrainMath.SmoothStep(0.76f, 0.94f, pebbles);

                    float h = soil * 0.55f + fineGrain * 0.2f + pebblePop * 0.45f;
                    float r = Mathf.Lerp(0.36f, 0.50f, soil) + pebblePop * 0.12f;
                    float g = Mathf.Lerp(0.32f, 0.45f, soil) + pebblePop * 0.11f;
                    float b = Mathf.Lerp(0.26f, 0.38f, soil) + pebblePop * 0.11f;

                    // 中性 0.5 附近微调，不冲淡也不拉爆积雪高光
                    float mul = 0.50f + (soil - 0.5f) * 0.15f + (fineGrain - 0.5f) * 0.08f + pebblePop * 0.09f;
                    mul = Mathf.Clamp(mul, 0.38f, 0.62f);

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    detailMul[idx] = ToColor32(mul, mul, mul);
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
            return BakeNormalFromHeight(height, size, size, 4.4f, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateSnowPineAlbedo()
        {
            const int size = 256;
            Color32[] pixels = new Color32[size * size];
            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float needle = TileNoise(u, v, 32, 16, 4001);
                    float clump = TileFbm(u, v, 6, 3, 4013);
                    // 枝冠中上部积雪厚，下沿露深松绿针叶
                    float snowCover = SarhuTerrainMath.SmoothStep(0.38f, 0.78f, v + (clump - 0.5f) * 0.42f);

                    Color pine = new Color(0.15f + needle * 0.07f, 0.24f + needle * 0.08f, 0.17f + needle * 0.05f);
                    Color snow = new Color(0.79f, 0.83f, 0.86f);
                    Color c = Color.Lerp(pine, snow, snowCover * 0.85f);
                    pixels[y * size + x] = ToColor32(c.r, c.g, c.b);
                }
            }
            return FinalizeTexture(size, size, pixels, false, TextureWrapMode.Repeat);
        }

        private static void BuildSnowCapBuffers(int size, out Color32[] albedo, out float[] height)
        {
            albedo = new Color32[size * size];
            height = new float[size * size];
            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float drift = TileFbm(u, v, 6, 4, 4111);
                    float grain = TileNoise(u, v, 48, 48, 4127);
                    float t = drift * 0.75f + grain * 0.25f;
                    // 严控 SDR 亮度上限
                    float r = Mathf.Lerp(0.76f, 0.86f, t);
                    float g = Mathf.Lerp(0.80f, 0.875f, t);
                    float b = Mathf.Lerp(0.83f, 0.880f, t);
                    int idx = y * size + x;
                    albedo[idx] = ToColor32(r, g, b);
                    height[idx] = t;
                }
            }
        }

        private static Texture2D CreateSnowCapAlbedo()
        {
            const int size = 256;
            BuildSnowCapBuffers(size, out Color32[] albedo, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateSnowCapNormal()
        {
            const int size = 256;
            BuildSnowCapBuffers(size, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 2.2f, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateWaterRippleNormal()
        {
            const int size = 256;
            float[] heights = new float[size * size];
            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float w1 = Mathf.Sin((v * 6f + TileFbm(u, v, 4, 3, 4201) * 1.4f) * Mathf.PI * 2f) * 0.35f;
                    float w2 = Mathf.Sin((u * 4f - v * 9f) * Mathf.PI * 2f) * 0.22f;
                    float fbm = TileFbm(u, v, 8, 3, 4219) * 0.45f;
                    heights[y * size + x] = 0.5f + w1 * 0.35f + w2 * 0.25f + (fbm - 0.5f) * 0.4f;
                }
            }
            return BakeNormalFromHeight(heights, size, size, 3.0f, TextureWrapMode.Repeat);
        }

        private static void BuildIceShelfBuffers(int size, out Color32[] albedo, out float[] height)
        {
            albedo = new Color32[size * size];
            height = new float[size * size];
            for (int y = 0; y < size; y++)
            {
                float v = (float)y / size;
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float frost = TileFbm(u, v, 7, 4, 4301);
                    float crackWave = Mathf.Abs(TileFbm(u, v, 10, 3, 4327) - 0.5f);
                    float crack = SarhuTerrainMath.SmoothStep(0.06f, 0.0f, crackWave);

                    float r = Mathf.Lerp(0.68f, 0.84f, frost) + crack * 0.06f;
                    float g = Mathf.Lerp(0.77f, 0.87f, frost) + crack * 0.04f;
                    float b = Mathf.Lerp(0.82f, 0.88f, frost);
                    int idx = y * size + x;
                    albedo[idx] = ToColor32(Mathf.Min(r, 0.875f), Mathf.Min(g, 0.88f), Mathf.Min(b, 0.88f));
                    height[idx] = frost * 0.72f - crack * 0.45f;
                }
            }
        }

        private static Texture2D CreateIceShelfAlbedo()
        {
            const int size = 256;
            BuildIceShelfBuffers(size, out Color32[] albedo, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateIceShelfNormal()
        {
            const int size = 256;
            BuildIceShelfBuffers(size, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 3.6f, TextureWrapMode.Repeat);
        }

        private static void BuildDistantMountainBuffers(int size, out Color32[] albedo, out float[] height)
        {
            albedo = new Color32[size * size];
            height = new float[size * size];

            Color foothillDark = new Color(0.24f, 0.28f, 0.34f);
            Color rockCliff = new Color(0.29f, 0.33f, 0.38f);
            Color snowPeak = new Color(0.80f, 0.84f, 0.875f);

            for (int y = 0; y < size; y++)
            {
                float v = (float)y / (size - 1); // 0 = 山脚, 1 = 雪峰顶
                for (int x = 0; x < size; x++)
                {
                    float u = (float)x / size;
                    float ridge = TileFbm(u, v, 8, 4, 4409);
                    float crag = TileFbm(u, v, 20, 3, 4421);

                    // 随海拔从暗青松林山脚 -> 裸露花岗岩壁 -> 风雪皑皑雪峰过渡
                    Color c = Color.Lerp(foothillDark, rockCliff, SarhuTerrainMath.SmoothStep(0.12f, 0.45f, v + (crag - 0.5f) * 0.22f));
                    float snowBand = SarhuTerrainMath.SmoothStep(0.36f, 0.74f, v + (ridge - 0.5f) * 0.36f);
                    // 陡峭山脊缝隙仍保留冷硬暗青岩壁
                    float cragCut = SarhuTerrainMath.SmoothStep(0.58f, 0.82f, crag) * 0.48f;
                    c = Color.Lerp(c, snowPeak, Mathf.Clamp01(snowBand - cragCut));

                    int idx = y * size + x;
                    albedo[idx] = ToColor32(c.r, c.g, c.b);
                    height[idx] = ridge * 0.55f + crag * 0.45f;
                }
            }
        }

        private static Texture2D CreateDistantMountainAlbedo()
        {
            const int size = 512;
            BuildDistantMountainBuffers(size, out Color32[] albedo, out _);
            return FinalizeTexture(size, size, albedo, false, TextureWrapMode.Repeat);
        }

        private static Texture2D CreateDistantMountainNormal()
        {
            const int size = 512;
            BuildDistantMountainBuffers(size, out _, out float[] height);
            return BakeNormalFromHeight(height, size, size, 4.6f, TextureWrapMode.Repeat);
        }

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
                    float frost = SarhuTerrainMath.SmoothStep(0.68f, 0.90f, TileFbm(u, v, 8, 3, 1319));

                    float h = fbm * 0.72f + strata * 0.28f;
                    float r = Mathf.Lerp(0.22f, 0.36f, h) + frost * 0.26f;
                    float g = Mathf.Lerp(0.24f, 0.38f, h) + frost * 0.28f;
                    float b = Mathf.Lerp(0.27f, 0.42f, h) + frost * 0.30f;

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
            return BakeNormalFromHeight(height, size, size, 5.2f, TextureWrapMode.Repeat);
        }

        // ------------------------------------------------------------------
        // 8. 粒子与撤离流动贴图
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

                    float radial = Mathf.Clamp01(1f - rDist * (0.98f + (n1 - 0.5f) * 0.42f));
                    float alpha = Mathf.Pow(radial, 1.55f) * (0.68f + n2 * 0.32f);
                    alpha = Mathf.Clamp01(alpha * 1.12f);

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
                    float edgeFade = Mathf.Pow(Mathf.Clamp01(Mathf.Sin(u * Mathf.PI)), 0.7f);

                    float chevron = (v * 3f - Mathf.Abs(u - 0.5f) * 1.15f + 4f) % 1f;
                    float band = SarhuTerrainMath.SmoothStep(0.0f, 0.25f, chevron) * SarhuTerrainMath.SmoothStep(0.68f, 0.28f, chevron);
                    float sideLines = SarhuTerrainMath.SmoothStep(0.16f, 0.08f, Mathf.Abs(u - 0.14f)) +
                                      SarhuTerrainMath.SmoothStep(0.16f, 0.08f, Mathf.Abs(u - 0.86f));

                    float alpha = Mathf.Clamp01((0.18f + band * 0.58f + sideLines * 0.28f) * edgeFade);
                    pixels[y * size + x] = ToColor32(0.92f, 0.80f, 0.48f, alpha);
                }
            }

            return FinalizeTexture(size, size, pixels, false, TextureWrapMode.Repeat);
        }
    }
}
