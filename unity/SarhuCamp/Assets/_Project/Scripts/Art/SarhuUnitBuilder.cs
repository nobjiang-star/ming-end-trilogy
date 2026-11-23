// ============================================================================
// 模块：SarhuUnitBuilder（高分段雕塑级三步兵程序化建模与骨骼动画）
// 职责：构建 20 分段车削盔甲、四片独立可摆动甲裙与分层 Transform 骨骼（明军长兵无盾窄尖枪、
//       明军火绳枪手铁笠盔与贴身斜挎+左臂螺旋火绳、后金毛缘护耳遮发盔+反曲弓与拔刀近战）。
// 扩展：内置 Resources/Models/{UnitType} Prefab 热替换槽位，后续接入高模零改代码。
// ============================================================================
using System;
using System.Collections.Generic;
using SarhuCamp.Core;
using UnityEngine;

namespace SarhuCamp.Art
{
    /// <summary>
    /// 萨尔浒士兵骨骼与程序化动作驱动器。
    /// 覆盖全部 9 种 SoldierAnimState，并支持后金弓箭手近战自动拔出弯刀、动态弓弦拉伸、火绳火星脉动及坡面贴合倒地。
    /// </summary>
    public class SarhuSoldierRig : MonoBehaviour
    {
        public UnitType UnitType { get; internal set; }
        public int VariantSeed { get; internal set; }
        public bool IsExternalPrefab { get; internal set; }

        // 核心层次骨骼 Transform
        internal Transform Pelvis;
        internal Transform Torso;
        internal Transform Head;
        internal Transform LeftShoulder;
        internal Transform LeftForearm;
        internal Transform RightShoulder;
        internal Transform RightForearm;
        internal Transform LeftHip;
        internal Transform LeftKnee;
        internal Transform RightHip;
        internal Transform RightKnee;

        // 4 片可摆动甲裙
        internal Transform SkirtFront;
        internal Transform SkirtBack;
        internal Transform SkirtLeft;
        internal Transform SkirtRight;

        // 武器与细节挂点
        internal Transform SpearRoot;
        internal Transform MatchlockRoot;
        internal Transform MatchEmber;
        internal Transform BowInHand;
        internal Transform BowStowed;
        internal Transform NockedArrow;
        internal Transform BowStringUpper;
        internal Transform BowStringLower;
        internal Transform BowUpperTip;
        internal Transform BowLowerTip;
        internal Transform SaberDrawn;
        internal Transform SaberHiltInScabbard;

        private float _phaseOffset;
        private float _heightScale = 1f;
        private bool _initializedPose;
        private float _deadRollSign = 1f;
        private float _deadPitchSign = 1f;
        private float _currentDeathBlend;
        private Vector3 _basePelvisLocalPos = new Vector3(0f, 0.90f, 0f);
        private float _bowDrawBlend;
        private float _emberBaseScale = 0.036f;

        internal void ConfigureVariation(int seed, float heightScale)
        {
            VariantSeed = seed;
            _heightScale = heightScale;
            _phaseOffset = ((seed * 137) % 360) * Mathf.Deg2Rad;
            _deadRollSign = ((seed & 1) == 0) ? 1f : -1f;
            _deadPitchSign = ((seed & 2) == 0) ? 1f : -0.85f;
        }

        public void ApplySnapshot(SoldierSnapshot snap, float dt)
        {
            float safeDt = Mathf.Clamp(dt, 0.0001f, 0.1f);
            float damp = _initializedPose ? 1f - Mathf.Exp(-12f * safeDt) : 1f;

            // 1. 根节点严格贴合地形高程（同时兼容调用方传入 y=0 或精确 y）
            float groundY = SarhuTerrainMath.SampleHeight(snap.position.x, snap.position.z);
            Vector3 targetPos = new Vector3(snap.position.x, groundY, snap.position.z);

            if (!_initializedPose)
                transform.position = targetPos;
            else
                transform.position = Vector3.Lerp(transform.position, targetPos, 1f - Mathf.Exp(-18f * safeDt));

            bool isDead = !snap.alive || snap.anim == SoldierAnimState.Dead;
            _currentDeathBlend = Mathf.Lerp(_currentDeathBlend, isDead ? 1f : 0f, _initializedPose ? 1f - Mathf.Exp(-7.5f * safeDt) : 1f);

            // 朝向与坡面倒地贴合
            Quaternion yawRot = Quaternion.Euler(0f, snap.facing * Mathf.Rad2Deg, 0f);
            if (_currentDeathBlend > 0.01f)
            {
                Vector3 groundNormal = SarhuTerrainMath.SampleNormal(snap.position.x, snap.position.z);
                Quaternion slopeAlign = Quaternion.FromToRotation(Vector3.up, groundNormal);
                Quaternion fallenLocal = Quaternion.Euler(
                    _deadPitchSign > 0f ? 84f : -82f,
                    0f,
                    _deadRollSign * 14f);
                Quaternion targetDeadRot = slopeAlign * yawRot * fallenLocal;
                Quaternion targetAliveRot = yawRot;
                Quaternion finalRot = Quaternion.Slerp(targetAliveRot, targetDeadRot, _currentDeathBlend);
                transform.rotation = _initializedPose ? Quaternion.Slerp(transform.rotation, finalRot, damp) : finalRot;
            }
            else
            {
                transform.rotation = _initializedPose ? Quaternion.Slerp(transform.rotation, yawRot, damp) : yawRot;
            }

            // 外部热替换 Prefab 仅做根级位置/朝向/轻微行军起伏与倒地控制
            if (IsExternalPrefab || Pelvis == null)
            {
                if (!isDead)
                {
                    float bob = (snap.anim == SoldierAnimState.March || snap.anim == SoldierAnimState.Rout)
                        ? Mathf.Abs(Mathf.Sin(snap.animTime * 8.5f + _phaseOffset)) * 0.055f
                        : 0f;
                    transform.position = new Vector3(transform.position.x, groundY + bob, transform.position.z);
                }
                else
                {
                    transform.position = new Vector3(transform.position.x, groundY + 0.14f, transform.position.z);
                }
                _initializedPose = true;
                return;
            }

            // 2. 计算 9 种状态的目标骨骼姿态
            float t = snap.animTime + _phaseOffset;
            bool meleeWeaponActive = UnitType == UnitType.LaterJinArcher &&
                                     (snap.anim == SoldierAnimState.Melee || snap.inMelee) && !isDead;

            UpdateWeaponVisibility(snap.anim, meleeWeaponActive, isDead);

            Vector3 pelvisOffset = Vector3.zero;
            Vector3 pelvisEuler = Vector3.zero;
            Vector3 torsoEuler = Vector3.zero;
            Vector3 headEuler = Vector3.zero;

            Vector3 lShoulderEuler = new Vector3(8f, 0f, 10f);
            Vector3 lForearmEuler = new Vector3(-22f, 0f, 0f);
            Vector3 rShoulderEuler = new Vector3(8f, 0f, -10f);
            Vector3 rForearmEuler = new Vector3(-22f, 0f, 0f);

            Vector3 lHipEuler = Vector3.zero;
            Vector3 lKneeEuler = Vector3.zero;
            Vector3 rHipEuler = Vector3.zero;
            Vector3 rKneeEuler = Vector3.zero;

            float targetBowDraw = 0f;
            float emberFlare = 1f;

            switch (isDead ? SoldierAnimState.Dead : snap.anim)
            {
                case SoldierAnimState.Idle:
                {
                    float breath = Mathf.Sin(t * 1.9f);
                    pelvisOffset.y = breath * 0.010f;
                    torsoEuler = new Vector3(2f + breath * 1.2f, 0f, 0f);
                    headEuler = new Vector3(-1f, Mathf.Sin(t * 0.75f) * 8f, 0f);
                    ApplyIdleWeaponStance(ref torsoEuler, ref lShoulderEuler, ref lForearmEuler, ref rShoulderEuler, ref rForearmEuler, breath);
                    break;
                }

                case SoldierAnimState.March:
                {
                    float cycle = t * 6.8f;
                    float swing = Mathf.Sin(cycle);
                    float liftL = Mathf.Max(0f, Mathf.Cos(cycle));
                    float liftR = Mathf.Max(0f, -Mathf.Cos(cycle));

                    pelvisOffset.y = Mathf.Abs(Mathf.Cos(cycle)) * 0.042f - 0.015f;
                    pelvisEuler = new Vector3(4f, -swing * 5f, swing * 2.2f);
                    torsoEuler = new Vector3(6f, swing * 6f, -swing * 1.8f);
                    headEuler = new Vector3(-4f, -swing * 3f, 0f);

                    lHipEuler = new Vector3(swing * 31f, 0f, 0f);
                    lKneeEuler = new Vector3(liftL * 38f + 6f, 0f, 0f);
                    rHipEuler = new Vector3(-swing * 31f, 0f, 0f);
                    rKneeEuler = new Vector3(liftR * 38f + 6f, 0f, 0f);

                    ApplyMarchWeaponStance(swing, ref lShoulderEuler, ref lForearmEuler, ref rShoulderEuler, ref rForearmEuler);
                    break;
                }

                case SoldierAnimState.Brace:
                {
                    float breathe = Mathf.Sin(t * 2.6f);
                    pelvisOffset = new Vector3(0f, -0.11f + breathe * 0.008f, -0.03f);
                    pelvisEuler = new Vector3(8f, -18f, 0f);
                    torsoEuler = new Vector3(14f, 16f, 0f);
                    headEuler = new Vector3(-12f, 4f, 0f);

                    lHipEuler = new Vector3(-28f, -8f, 4f);
                    lKneeEuler = new Vector3(36f, 0f, 0f);
                    rHipEuler = new Vector3(22f, 14f, -6f);
                    rKneeEuler = new Vector3(28f, 0f, 0f);

                    if (UnitType == UnitType.MingSpearman)
                    {
                        rShoulderEuler = new Vector3(-34f, -12f, -16f);
                        rForearmEuler = new Vector3(-62f, 8f, 0f);
                        lShoulderEuler = new Vector3(-56f, 22f, 14f);
                        lForearmEuler = new Vector3(-46f, -12f, 0f);
                    }
                    else if (UnitType == UnitType.MingMatchlock)
                    {
                        rShoulderEuler = new Vector3(-42f, -14f, -12f);
                        rForearmEuler = new Vector3(-66f, 12f, 0f);
                        lShoulderEuler = new Vector3(-54f, 26f, 10f);
                        lForearmEuler = new Vector3(-52f, -10f, 0f);
                    }
                    else
                    {
                        rShoulderEuler = new Vector3(-22f, -10f, -14f);
                        rForearmEuler = new Vector3(-52f, 14f, 0f);
                        lShoulderEuler = new Vector3(-36f, 16f, 14f);
                        lForearmEuler = new Vector3(-42f, 0f, 0f);
                    }
                    break;
                }

                case SoldierAnimState.Melee:
                {
                    float cyc = t * 5.6f;
                    float strike = Mathf.Sin(cyc);
                    float lunge = Mathf.Max(0f, strike);

                    pelvisOffset = new Vector3(0f, -0.09f, lunge * 0.09f);
                    lHipEuler = new Vector3(-24f - lunge * 16f, -6f, 4f);
                    lKneeEuler = new Vector3(32f + lunge * 14f, 0f, 0f);
                    rHipEuler = new Vector3(20f + lunge * 14f, 12f, -5f);
                    rKneeEuler = new Vector3(24f, 0f, 0f);

                    if (UnitType == UnitType.MingSpearman)
                    {
                        // 长枪前挺刺击：重心前压 + 双手猛推刺出
                        torsoEuler = new Vector3(14f + lunge * 8f, -18f + strike * 26f, 0f);
                        headEuler = new Vector3(-12f, 12f - strike * 16f, 0f);
                        rShoulderEuler = new Vector3(-28f - lunge * 36f, -14f + lunge * 18f, -18f);
                        rForearmEuler = new Vector3(-76f + lunge * 48f, 10f, 0f);
                        lShoulderEuler = new Vector3(-52f - lunge * 24f, 20f - lunge * 10f, 12f);
                        lForearmEuler = new Vector3(-58f + lunge * 34f, -8f, 0f);
                    }
                    else if (UnitType == UnitType.LaterJinArcher)
                    {
                        // 后金拔出弯刀：大幅度右上向左下斜劈挥砍
                        float slashPhase = Mathf.Sin(cyc);
                        float windup = Mathf.Cos(cyc);
                        torsoEuler = new Vector3(12f + lunge * 6f, -26f + slashPhase * 42f, slashPhase * 7f);
                        headEuler = new Vector3(-10f, 18f - slashPhase * 28f, 0f);

                        rShoulderEuler = new Vector3(-118f + (slashPhase * 0.5f + 0.5f) * 112f, -18f + slashPhase * 34f, -26f + windup * 16f);
                        rForearmEuler = new Vector3(-24f - Mathf.Abs(windup) * 32f, 12f, 0f);
                        lShoulderEuler = new Vector3(-28f + slashPhase * 18f, 18f, 22f);
                        lForearmEuler = new Vector3(-54f, 10f, 0f);
                    }
                    else
                    {
                        // 火绳枪近战防卫横格
                        torsoEuler = new Vector3(14f, -12f + strike * 24f, 0f);
                        headEuler = new Vector3(-10f, 8f - strike * 14f, 0f);
                        rShoulderEuler = new Vector3(-48f - lunge * 24f, -18f, -14f);
                        rForearmEuler = new Vector3(-68f + lunge * 30f, 14f, 0f);
                        lShoulderEuler = new Vector3(-60f - lunge * 16f, 28f, 10f);
                        lForearmEuler = new Vector3(-52f + lunge * 20f, -12f, 0f);
                    }
                    break;
                }

                case SoldierAnimState.Aim:
                {
                    float steady = Mathf.Sin(t * 2.1f) * 0.8f;
                    pelvisOffset = new Vector3(0f, -0.055f, 0f);
                    lHipEuler = new Vector3(-18f, -10f, 4f);
                    lKneeEuler = new Vector3(22f, 0f, 0f);
                    rHipEuler = new Vector3(14f, 16f, -5f);
                    rKneeEuler = new Vector3(18f, 0f, 0f);

                    if (UnitType == UnitType.MingMatchlock)
                    {
                        // 鸟铳抵肩贴腮据枪瞄准
                        pelvisEuler = new Vector3(2f, -24f, 0f);
                        torsoEuler = new Vector3(6f, -10f, steady * 0.5f);
                        headEuler = new Vector3(2f, 30f, -6f);
                        rShoulderEuler = new Vector3(-76f + steady, -20f, -14f);
                        rForearmEuler = new Vector3(-64f, 22f, 0f);
                        lShoulderEuler = new Vector3(-74f + steady, 32f, 10f);
                        lForearmEuler = new Vector3(-44f, -18f, 0f);
                        emberFlare = 1.25f;
                    }
                    else if (UnitType == UnitType.LaterJinArcher)
                    {
                        // 后金侧身满弓搭箭瞄准
                        pelvisEuler = new Vector3(0f, -58f, 0f);
                        torsoEuler = new Vector3(2f, -18f, steady * 0.6f);
                        headEuler = new Vector3(0f, 72f, 0f);
                        lShoulderEuler = new Vector3(-86f + steady, 8f, 68f);
                        lForearmEuler = new Vector3(-10f, 0f, 0f);
                        rShoulderEuler = new Vector3(-84f, -16f, -62f);
                        rForearmEuler = new Vector3(-104f, 14f, 0f);
                        targetBowDraw = 1f;
                    }
                    else
                    {
                        torsoEuler = new Vector3(8f, -8f, 0f);
                        rShoulderEuler = new Vector3(-42f, -10f, -14f);
                        rForearmEuler = new Vector3(-56f, 0f, 0f);
                        lShoulderEuler = new Vector3(-46f, 18f, 10f);
                        lForearmEuler = new Vector3(-46f, 0f, 0f);
                    }
                    break;
                }

                case SoldierAnimState.Fire:
                {
                    float kick = Mathf.Clamp01(Mathf.Exp(-((snap.animTime % 0.65f) * 6.5f)));
                    pelvisOffset = new Vector3(0f, -0.06f, -kick * 0.045f);
                    lHipEuler = new Vector3(-18f, -10f, 4f);
                    lKneeEuler = new Vector3(22f, 0f, 0f);
                    rHipEuler = new Vector3(16f, 16f, -5f);
                    rKneeEuler = new Vector3(20f, 0f, 0f);

                    if (UnitType == UnitType.MingMatchlock)
                    {
                        // 鸟铳击发短促后坐力 + 火绳火星瞬间亮起
                        pelvisEuler = new Vector3(0f, -24f, 0f);
                        torsoEuler = new Vector3(2f - kick * 10f, -10f, 0f);
                        headEuler = new Vector3(-4f * kick, 30f, -6f);
                        rShoulderEuler = new Vector3(-82f - kick * 14f, -20f, -14f);
                        rForearmEuler = new Vector3(-62f, 22f, 0f);
                        lShoulderEuler = new Vector3(-80f - kick * 12f, 32f, 10f);
                        lForearmEuler = new Vector3(-42f, -18f, 0f);
                        emberFlare = 1.95f;
                    }
                    else if (UnitType == UnitType.LaterJinArcher)
                    {
                        // 撒放瞬间：弓弦弹直，右肘自然向后舒展
                        pelvisEuler = new Vector3(0f, -58f, 0f);
                        torsoEuler = new Vector3(2f, -14f, 0f);
                        headEuler = new Vector3(0f, 70f, 0f);
                        lShoulderEuler = new Vector3(-86f, 8f, 68f);
                        lForearmEuler = new Vector3(-10f, 0f, 0f);
                        rShoulderEuler = new Vector3(-82f, -34f, -72f);
                        rForearmEuler = new Vector3(-82f, 16f, 0f);
                        targetBowDraw = 0f;
                    }
                    break;
                }

                case SoldierAnimState.Reload:
                {
                    float work = Mathf.Sin(t * 4.4f);
                    pelvisOffset = new Vector3(0f, -0.025f, 0f);
                    lHipEuler = new Vector3(-8f, -4f, 2f);
                    lKneeEuler = new Vector3(12f, 0f, 0f);
                    rHipEuler = new Vector3(8f, 8f, -2f);
                    rKneeEuler = new Vector3(10f, 0f, 0f);

                    if (UnitType == UnitType.MingMatchlock)
                    {
                        // 竖立鸟铳于左身侧，右手从腰间药壶装药/通条舂药
                        torsoEuler = new Vector3(12f, -8f, 0f);
                        headEuler = new Vector3(18f, 6f, 0f);
                        lShoulderEuler = new Vector3(-34f, 18f, 12f);
                        lForearmEuler = new Vector3(-56f, -10f, 0f);
                        rShoulderEuler = new Vector3(-48f + work * 18f, 12f, -12f);
                        rForearmEuler = new Vector3(-68f - work * 24f, 18f, 0f);
                    }
                    else if (UnitType == UnitType.LaterJinArcher)
                    {
                        // 右手探向右侧箭囊抽羽箭搭弦
                        torsoEuler = new Vector3(6f, 10f + work * 8f, 0f);
                        headEuler = new Vector3(6f, -10f, 0f);
                        lShoulderEuler = new Vector3(-40f, 16f, 18f);
                        lForearmEuler = new Vector3(-44f, 0f, 0f);
                        rShoulderEuler = new Vector3(18f - work * 28f, -20f, -24f);
                        rForearmEuler = new Vector3(-56f - work * 16f, 0f, 0f);
                    }
                    break;
                }

                case SoldierAnimState.Rout:
                {
                    float cycle = t * 10.6f;
                    float swing = Mathf.Sin(cycle);
                    float liftL = Mathf.Max(0f, Mathf.Cos(cycle));
                    float liftR = Mathf.Max(0f, -Mathf.Cos(cycle));

                    pelvisOffset.y = Mathf.Abs(Mathf.Cos(cycle)) * 0.075f - 0.04f;
                    pelvisEuler = new Vector3(14f, -swing * 9f, swing * 4f);
                    torsoEuler = new Vector3(18f, swing * 12f, -swing * 3f);
                    headEuler = new Vector3(-10f, Mathf.Sin(t * 2.7f) * 32f, 0f);

                    lHipEuler = new Vector3(swing * 48f, 0f, 0f);
                    lKneeEuler = new Vector3(liftL * 64f + 12f, 0f, 0f);
                    rHipEuler = new Vector3(-swing * 48f, 0f, 0f);
                    rKneeEuler = new Vector3(liftR * 64f + 12f, 0f, 0f);

                    lShoulderEuler = new Vector3(-swing * 44f - 12f, 10f, 18f);
                    lForearmEuler = new Vector3(-68f, 0f, 0f);
                    rShoulderEuler = new Vector3(swing * 44f - 12f, -10f, -18f);
                    rForearmEuler = new Vector3(-68f, 0f, 0f);
                    break;
                }

                case SoldierAnimState.Dead:
                {
                    pelvisOffset = new Vector3(0f, -0.76f, 0f);
                    torsoEuler = new Vector3(6f, _deadRollSign * 8f, _deadRollSign * 6f);
                    headEuler = new Vector3(12f, _deadRollSign * 22f, _deadRollSign * 14f);
                    lShoulderEuler = new Vector3(-18f, 14f, 44f);
                    lForearmEuler = new Vector3(-28f, 0f, 0f);
                    rShoulderEuler = new Vector3(-12f, -10f, -38f);
                    rForearmEuler = new Vector3(-22f, 0f, 0f);
                    lHipEuler = new Vector3(8f, -6f, 12f);
                    lKneeEuler = new Vector3(16f, 0f, 0f);
                    rHipEuler = new Vector3(-6f, 8f, -10f);
                    rKneeEuler = new Vector3(26f, 0f, 0f);
                    emberFlare = 0f;
                    break;
                }
            }

            // 3. 平滑插值写入骨骼 Transform
            Vector3 targetPelvis = (_basePelvisLocalPos + pelvisOffset) * _heightScale;
            Pelvis.localPosition = _initializedPose ? Vector3.Lerp(Pelvis.localPosition, targetPelvis, damp) : targetPelvis;
            Pelvis.localRotation = DampRot(Pelvis.localRotation, Quaternion.Euler(pelvisEuler), damp);
            Torso.localRotation = DampRot(Torso.localRotation, Quaternion.Euler(torsoEuler), damp);
            Head.localRotation = DampRot(Head.localRotation, Quaternion.Euler(headEuler), damp);

            LeftShoulder.localRotation = DampRot(LeftShoulder.localRotation, Quaternion.Euler(lShoulderEuler), damp);
            LeftForearm.localRotation = DampRot(LeftForearm.localRotation, Quaternion.Euler(lForearmEuler), damp);
            RightShoulder.localRotation = DampRot(RightShoulder.localRotation, Quaternion.Euler(rShoulderEuler), damp);
            RightForearm.localRotation = DampRot(RightForearm.localRotation, Quaternion.Euler(rForearmEuler), damp);

            LeftHip.localRotation = DampRot(LeftHip.localRotation, Quaternion.Euler(lHipEuler), damp);
            LeftKnee.localRotation = DampRot(LeftKnee.localRotation, Quaternion.Euler(lKneeEuler), damp);
            RightHip.localRotation = DampRot(RightHip.localRotation, Quaternion.Euler(rHipEuler), damp);
            RightKnee.localRotation = DampRot(RightKnee.localRotation, Quaternion.Euler(rKneeEuler), damp);

            // 4. 甲裙随大腿步幅自然摆动，杜绝穿模
            float frontLift = Mathf.Max(0f, Mathf.Max(-lHipEuler.x, -rHipEuler.x)) * 0.52f + 4f;
            float backLift = Mathf.Max(0f, Mathf.Max(lHipEuler.x, rHipEuler.x)) * 0.48f + 4f;
            float sideFlare = Mathf.Clamp((Mathf.Abs(lHipEuler.x) + Mathf.Abs(rHipEuler.x)) * 0.14f, 4f, 16f);

            if (SkirtFront != null)
                SkirtFront.localRotation = DampRot(SkirtFront.localRotation, Quaternion.Euler(-frontLift, 0f, 0f), damp);
            if (SkirtBack != null)
                SkirtBack.localRotation = DampRot(SkirtBack.localRotation, Quaternion.Euler(backLift, 0f, 0f), damp);
            if (SkirtLeft != null)
                SkirtLeft.localRotation = DampRot(SkirtLeft.localRotation, Quaternion.Euler(0f, 0f, -sideFlare), damp);
            if (SkirtRight != null)
                SkirtRight.localRotation = DampRot(SkirtRight.localRotation, Quaternion.Euler(0f, 0f, sideFlare), damp);

            // 5. 特殊武器动态细节：鸟铳姿态微调与火星脉动 / 后金动态弓弦拉伸
            UpdateSpearAndMatchlockPose(snap.anim, t, emberFlare, damp, isDead);
            UpdateBowString(targetBowDraw, damp, snap.anim == SoldierAnimState.Aim);

            _initializedPose = true;
        }

        private void ApplyIdleWeaponStance(
            ref Vector3 torsoEuler,
            ref Vector3 lShoulder, ref Vector3 lForearm,
            ref Vector3 rShoulder, ref Vector3 rForearm,
            float breath)
        {
            if (UnitType == UnitType.MingSpearman)
            {
                rShoulder = new Vector3(-24f + breath * 1.5f, -6f, -12f);
                rForearm = new Vector3(-56f, 6f, 0f);
                lShoulder = new Vector3(-14f, 8f, 12f);
                lForearm = new Vector3(-34f, 0f, 0f);
            }
            else if (UnitType == UnitType.MingMatchlock)
            {
                torsoEuler.y = -8f;
                rShoulder = new Vector3(-34f, -10f, -12f);
                rForearm = new Vector3(-62f, 14f, 0f);
                lShoulder = new Vector3(-42f, 24f, 10f);
                lForearm = new Vector3(-48f, -10f, 0f);
            }
            else
            {
                rShoulder = new Vector3(-10f, -4f, -10f);
                rForearm = new Vector3(-30f, 0f, 0f);
                lShoulder = new Vector3(-24f, 10f, 14f);
                lForearm = new Vector3(-38f, 0f, 0f);
            }
        }

        private void ApplyMarchWeaponStance(
            float swing,
            ref Vector3 lShoulder, ref Vector3 lForearm,
            ref Vector3 rShoulder, ref Vector3 rForearm)
        {
            if (UnitType == UnitType.MingSpearman)
            {
                // 行军时右手扛持/稳握长枪斜指前上方，左手自然摆臂
                rShoulder = new Vector3(-34f + swing * 6f, -6f, -10f);
                rForearm = new Vector3(-64f, 4f, 0f);
                lShoulder = new Vector3(-swing * 26f, 4f, 10f);
                lForearm = new Vector3(-32f - Mathf.Max(0f, -swing) * 14f, 0f, 0f);
            }
            else if (UnitType == UnitType.MingMatchlock)
            {
                // 鸟铳斜端胸前或肩持推进
                rShoulder = new Vector3(-44f + swing * 5f, -10f, -10f);
                rForearm = new Vector3(-68f, 12f, 0f);
                lShoulder = new Vector3(-48f - swing * 4f, 24f, 10f);
                lForearm = new Vector3(-50f, -10f, 0f);
            }
            else
            {
                // 后金左手提反曲弓，右手自然摆臂贴近箭囊
                lShoulder = new Vector3(-24f - swing * 12f, 10f, 14f);
                lForearm = new Vector3(-40f, 0f, 0f);
                rShoulder = new Vector3(swing * 26f, -6f, -12f);
                rForearm = new Vector3(-30f - Mathf.Max(0f, swing) * 16f, 0f, 0f);
            }
        }

        private void UpdateWeaponVisibility(SoldierAnimState anim, bool meleeWeaponActive, bool isDead)
        {
            if (UnitType == UnitType.LaterJinArcher)
            {
                if (BowInHand != null) BowInHand.gameObject.SetActive(!meleeWeaponActive);
                if (BowStowed != null) BowStowed.gameObject.SetActive(meleeWeaponActive);
                if (SaberDrawn != null) SaberDrawn.gameObject.SetActive(meleeWeaponActive);
                if (SaberHiltInScabbard != null) SaberHiltInScabbard.gameObject.SetActive(!meleeWeaponActive);
                if (NockedArrow != null) NockedArrow.gameObject.SetActive(!meleeWeaponActive && !isDead && anim == SoldierAnimState.Aim);
            }
        }

        private void UpdateSpearAndMatchlockPose(SoldierAnimState anim, float t, float emberFlare, float damp, bool isDead)
        {
            if (SpearRoot != null)
            {
                Quaternion targetSpearRot;
                Vector3 targetSpearPos;
                if (anim == SoldierAnimState.Brace || anim == SoldierAnimState.Melee)
                {
                    // 拒马/突刺状态：长枪放平前指，微昂 12°
                    targetSpearRot = Quaternion.Euler(78f, 0f, 0f);
                    targetSpearPos = new Vector3(0f, -0.04f, 0.20f);
                }
                else if (anim == SoldierAnimState.March)
                {
                    // 行军竖斜持枪，保持长兵鲜明高竖线剪影
                    targetSpearRot = Quaternion.Euler(14f, 0f, 4f);
                    targetSpearPos = new Vector3(0f, -0.02f, 0.08f);
                }
                else if (anim == SoldierAnimState.Rout)
                {
                    targetSpearRot = Quaternion.Euler(52f, 12f, -18f);
                    targetSpearPos = new Vector3(0f, -0.02f, 0.06f);
                }
                else
                {
                    // 待命自然斜立持枪
                    targetSpearRot = Quaternion.Euler(8f, 0f, 3f);
                    targetSpearPos = new Vector3(0f, -0.02f, 0.07f);
                }
                SpearRoot.localRotation = DampRot(SpearRoot.localRotation, targetSpearRot, damp);
                SpearRoot.localPosition = _initializedPose ? Vector3.Lerp(SpearRoot.localPosition, targetSpearPos, damp) : targetSpearPos;
            }

            if (MatchlockRoot != null)
            {
                Quaternion targetGunRot;
                Vector3 targetGunPos;
                if (anim == SoldierAnimState.Aim || anim == SoldierAnimState.Fire)
                {
                    targetGunRot = Quaternion.Euler(78f, 12f, -6f);
                    targetGunPos = new Vector3(-0.02f, -0.03f, 0.14f);
                }
                else if (anim == SoldierAnimState.Reload)
                {
                    targetGunRot = Quaternion.Euler(-12f, 18f, 16f);
                    targetGunPos = new Vector3(-0.14f, -0.10f, 0.12f);
                }
                else
                {
                    targetGunRot = Quaternion.Euler(54f, 28f, -14f);
                    targetGunPos = new Vector3(-0.04f, -0.04f, 0.10f);
                }
                MatchlockRoot.localRotation = DampRot(MatchlockRoot.localRotation, targetGunRot, damp);
                MatchlockRoot.localPosition = _initializedPose ? Vector3.Lerp(MatchlockRoot.localPosition, targetGunPos, damp) : targetGunPos;
            }

            if (MatchEmber != null)
            {
                if (isDead || emberFlare <= 0.01f)
                {
                    MatchEmber.gameObject.SetActive(false);
                }
                else
                {
                    MatchEmber.gameObject.SetActive(true);
                    float pulse = 0.84f + 0.24f * Mathf.Sin(t * 11.5f) + 0.12f * Mathf.Sin(t * 27.3f);
                    float s = _emberBaseScale * pulse * emberFlare;
                    MatchEmber.localScale = new Vector3(s, s, s);
                    if (Camera.main != null)
                        MatchEmber.rotation = Camera.main.transform.rotation;
                }
            }
        }

        private void UpdateBowString(float targetDraw, float damp, bool showArrow)
        {
            if (BowStringUpper == null || BowStringLower == null || BowUpperTip == null || BowLowerTip == null)
                return;

            _bowDrawBlend = Mathf.Lerp(_bowDrawBlend, targetDraw, damp);

            // 弓局部空间：+Y 上梢，-Y 下梢，+Z 朝前（目标方向），-Z 朝后（拉弦方向）
            Vector3 upTip = BowUpperTip.localPosition;
            Vector3 loTip = BowLowerTip.localPosition;
            Vector3 braceMid = (upTip + loTip) * 0.5f;
            Vector3 nockPos = braceMid + new Vector3(0f, 0f, -0.34f * _bowDrawBlend);

            OrientCylinderBetween(BowStringUpper, upTip, nockPos, 0.0038f);
            OrientCylinderBetween(BowStringLower, loTip, nockPos, 0.0038f);

            if (NockedArrow != null && showArrow)
            {
                NockedArrow.localPosition = nockPos + new Vector3(0f, 0f, 0.36f);
            }
        }

        private static void OrientCylinderBetween(Transform t, Vector3 a, Vector3 b, float radius)
        {
            Vector3 diff = b - a;
            float len = diff.magnitude;
            if (len < 1e-4f) return;
            t.localPosition = (a + b) * 0.5f;
            t.localRotation = Quaternion.FromToRotation(Vector3.up, diff / len);
            t.localScale = new Vector3(radius * 2f, len * 0.5f, radius * 2f);
        }

        private Quaternion DampRot(Quaternion current, Quaternion target, float damp)
        {
            return _initializedPose ? Quaternion.Slerp(current, target, damp) : target;
        }
    }

    /// <summary>
    /// 萨尔浒三类步兵高分段分件雕塑级建模工厂（T01/T02/T03 历史轮廓）。
    /// 支持 Resources/Models/{UnitType} 热替换；无外部模型时自动装配高分段旋转体/曲面甲片/管道兵器模型。
    /// 严禁方块人、火柴人、马赛克；明军长兵严格无盾；后金盔帽毛缘护耳遮蔽发式绝无清辫。
    /// </summary>
    public static class SarhuUnitBuilder
    {
        private static readonly Dictionary<string, Mesh> MeshCache = new Dictionary<string, Mesh>(64);
        private static readonly int BaseColorId = Shader.PropertyToID("_BaseColor");

        public static SarhuSoldierRig CreateSoldier(UnitType unitType, int variantSeed, Transform parent)
        {
            // 1. 优先检查外部精细模型热替换路径：Assets/Resources/Models/{UnitType}
            GameObject externalPrefab = Resources.Load<GameObject>("Models/" + unitType);
            if (externalPrefab != null)
            {
                GameObject wrapper = new GameObject($"Soldier_{unitType}_{variantSeed}");
                if (parent != null) wrapper.transform.SetParent(parent, false);
                GameObject instance = UnityEngine.Object.Instantiate(externalPrefab, wrapper.transform, false);
                instance.name = "ModelRoot";

                SarhuSoldierRig extRig = wrapper.AddComponent<SarhuSoldierRig>();
                extRig.UnitType = unitType;
                extRig.IsExternalPrefab = true;
                extRig.ConfigureVariation(variantSeed, 1f);
                return extRig;
            }

            // 2. 构建雕塑级程序化分件士兵
            GameObject root = new GameObject($"Soldier_{unitType}_{variantSeed}");
            if (parent != null) root.transform.SetParent(parent, false);

            SarhuSoldierRig rig = root.AddComponent<SarhuSoldierRig>();
            rig.UnitType = unitType;
            rig.IsExternalPrefab = false;

            float heightScale = 0.965f + Hash01(variantSeed, 11) * 0.08f;
            float widthScale = 0.97f + Hash01(variantSeed, 23) * 0.06f;
            rig.ConfigureVariation(variantSeed, heightScale);

            // 每名士兵细微风化色差（仅作亮度抖动，保持材质本色）
            float tintJitter = 0.92f + Hash01(variantSeed, 37) * 0.16f;
            MaterialPropertyBlock clothBlock = new MaterialPropertyBlock();
            clothBlock.SetColor(BaseColorId, new Color(tintJitter, tintJitter, tintJitter, 1f));

            MaterialPropertyBlock skinBlock = new MaterialPropertyBlock();
            float skinTone = 0.90f + Hash01(variantSeed, 53) * 0.16f;
            skinBlock.SetColor(BaseColorId, new Color(0.75f * skinTone, 0.58f * skinTone, 0.45f * skinTone, 1f));

            // 根骨架（Pelvis 高度 0.90m，脚底精确贴合 local y = 0）
            Transform pelvis = CreateNode("Pelvis", root.transform, new Vector3(0f, 0.90f * heightScale, 0f));
            pelvis.localScale = new Vector3(widthScale, heightScale, widthScale);
            rig.Pelvis = pelvis;

            Transform torso = CreateNode("Torso", pelvis, new Vector3(0f, 0.04f, 0f));
            rig.Torso = torso;

            // 选择兵种材质体系
            Material primaryArmorMat;
            Material skirtArmorMat;
            Material sleeveClothMat;
            Material trousersMat;
            if (unitType == UnitType.MingSpearman)
            {
                primaryArmorMat = SarhuTextureFactory.GetMingArmorMaterial();
                skirtArmorMat = SarhuTextureFactory.GetMingArmorSkirtMaterial();
                sleeveClothMat = SarhuTextureFactory.GetMingClothMaterial();
                trousersMat = SarhuTextureFactory.GetLeatherMaterial();
            }
            else if (unitType == UnitType.MingMatchlock)
            {
                primaryArmorMat = SarhuTextureFactory.GetMingClothMaterial();
                skirtArmorMat = SarhuTextureFactory.GetMingClothDoubleSidedMaterial();
                sleeveClothMat = SarhuTextureFactory.GetMingClothMaterial();
                trousersMat = SarhuTextureFactory.GetLeatherMaterial();
            }
            else
            {
                primaryArmorMat = SarhuTextureFactory.GetJinArmorMaterial();
                skirtArmorMat = SarhuTextureFactory.GetJinArmorSkirtMaterial();
                sleeveClothMat = SarhuTextureFactory.GetJinClothMaterial();
                trousersMat = SarhuTextureFactory.GetJinClothMaterial();
            }

            // ----------------------------------------------------------
            // A. 躯干（高分段胸阔腰收椭圆旋转体 + 束腰带 + 4 片曲面甲裙）
            // ----------------------------------------------------------
            AttachMesh("TorsoArmor", torso, GetTorsoMesh(unitType), primaryArmorMat, Vector3.zero, Quaternion.identity, Vector3.one, clothBlock);
            AttachMesh("CollarGorget", torso, GetCollarMesh(), unitType == UnitType.MingSpearman ? SarhuTextureFactory.GetDarkIronMaterial() : primaryArmorMat, new Vector3(0f, 0.50f, 0f), Quaternion.identity, Vector3.one, null);
            AttachMesh("WaistBelt", torso, GetWaistBeltMesh(), SarhuTextureFactory.GetLeatherMaterial(), new Vector3(0f, 0.03f, 0f), Quaternion.identity, Vector3.one, null);
            AttachMesh("BeltBuckle", torso, GetBuckleMesh(), SarhuTextureFactory.GetBrassMaterial(), new Vector3(0f, 0.03f, 0.145f), Quaternion.identity, Vector3.one, null);

            if (unitType == UnitType.MingSpearman || unitType == UnitType.MingMatchlock)
            {
                // 明军红布束腰
                AttachMesh("WaistSash", torso, GetWaistSashMesh(), SarhuTextureFactory.GetMingTasselMaterial(), new Vector3(0f, 0.055f, 0f), Quaternion.identity, Vector3.one, clothBlock);
            }

            // 4 片可摆动曲面甲裙 / 战袄下摆
            float skirtH = unitType == UnitType.MingMatchlock ? 0.36f : 0.42f;
            Mesh frontBackSkirt = GetSkirtPlateMesh(0.24f, 0.31f, skirtH, 0.022f, 54f);
            Mesh sideSkirt = GetSkirtPlateMesh(0.18f, 0.24f, skirtH * 0.94f, 0.020f, 44f);

            rig.SkirtFront = CreateNode("SkirtFront", torso, new Vector3(0f, 0.01f, 0.132f));
            AttachMesh("SkirtFrontMesh", rig.SkirtFront, frontBackSkirt, skirtArmorMat, Vector3.zero, Quaternion.identity, Vector3.one, clothBlock);

            rig.SkirtBack = CreateNode("SkirtBack", torso, new Vector3(0f, 0.01f, -0.132f));
            AttachMesh("SkirtBackMesh", rig.SkirtBack, frontBackSkirt, skirtArmorMat, Vector3.zero, Quaternion.Euler(0f, 180f, 0f), Vector3.one, clothBlock);

            rig.SkirtLeft = CreateNode("SkirtLeft", torso, new Vector3(-0.168f, 0.01f, 0f));
            AttachMesh("SkirtLeftMesh", rig.SkirtLeft, sideSkirt, skirtArmorMat, Vector3.zero, Quaternion.Euler(0f, -90f, 0f), Vector3.one, clothBlock);

            rig.SkirtRight = CreateNode("SkirtRight", torso, new Vector3(0.168f, 0.01f, 0f));
            AttachMesh("SkirtRightMesh", rig.SkirtRight, sideSkirt, skirtArmorMat, Vector3.zero, Quaternion.Euler(0f, 90f, 0f), Vector3.one, clothBlock);

            // ----------------------------------------------------------
            // B. 头部轮廓 + 各兵种标志性头盔（绝无清辫）
            // ----------------------------------------------------------
            Transform head = CreateNode("Head", torso, new Vector3(0f, 0.56f, 0.01f));
            rig.Head = head;
            BuildHeadAndHelmet(head, unitType, skinBlock, clothBlock);

            // ----------------------------------------------------------
            // C. 双臂（曲面肩甲 + 带袖上臂 + 护腕前臂 + 雕塑手掌）
            // ----------------------------------------------------------
            rig.LeftShoulder = CreateNode("LeftShoulder", torso, new Vector3(-0.228f, 0.44f, 0f));
            rig.LeftForearm = BuildArm(rig.LeftShoulder, true, unitType, primaryArmorMat, sleeveClothMat, clothBlock, skinBlock);

            rig.RightShoulder = CreateNode("RightShoulder", torso, new Vector3(0.228f, 0.44f, 0f));
            rig.RightForearm = BuildArm(rig.RightShoulder, false, unitType, primaryArmorMat, sleeveClothMat, clothBlock, skinBlock);

            // ----------------------------------------------------------
            // D. 双腿（肌肉轮廓大腿 + 绑腿/高筒战靴小腿 + 足弓战靴）
            // ----------------------------------------------------------
            rig.LeftHip = CreateNode("LeftHip", pelvis, new Vector3(-0.105f, -0.02f, 0f));
            rig.LeftKnee = BuildLeg(rig.LeftHip, unitType, trousersMat);

            rig.RightHip = CreateNode("RightHip", pelvis, new Vector3(0.105f, -0.02f, 0f));
            rig.RightKnee = BuildLeg(rig.RightHip, unitType, trousersMat);

            // ----------------------------------------------------------
            // E. 兵种专属随身装具与武器
            // ----------------------------------------------------------
            if (unitType == UnitType.MingSpearman)
            {
                BuildMingSpearmanGear(rig, torso);
            }
            else if (unitType == UnitType.MingMatchlock)
            {
                BuildMingMatchlockGear(rig, torso);
            }
            else
            {
                BuildLaterJinArcherGear(rig, torso);
            }

            return rig;
        }

        // ------------------------------------------------------------------
        // 头部 + 兵种专属头盔构建
        // ------------------------------------------------------------------

        private static void BuildHeadAndHelmet(
            Transform head,
            UnitType unitType,
            MaterialPropertyBlock skinBlock,
            MaterialPropertyBlock clothBlock)
        {
            Material skinMat = SarhuTextureFactory.GetSkinMaterial();
            Material ironMat = SarhuTextureFactory.GetDarkIronMaterial();
            Material brassMat = SarhuTextureFactory.GetBrassMaterial();

            // 颈部 + 立体卵形头颅 + 鼻梁 + 下颌轮廓 + 眉弓
            AttachMesh("Neck", head, GetNeckMesh(), skinMat, new Vector3(0f, -0.03f, 0f), Quaternion.identity, Vector3.one, skinBlock);
            AttachMesh("HeadSculpt", head, GetHeadMesh(), skinMat, new Vector3(0f, 0.095f, 0f), Quaternion.identity, Vector3.one, skinBlock);
            AttachMesh("NoseBridge", head, GetNoseMesh(), skinMat, new Vector3(0f, 0.098f, 0.108f), Quaternion.identity, Vector3.one, skinBlock);
            AttachMesh("BrowShadow", head, GetBrowMesh(), SarhuTextureFactory.GetLeatherMaterial(), new Vector3(0f, 0.125f, 0.096f), Quaternion.identity, Vector3.one, null);

            if (unitType == UnitType.MingSpearman)
            {
                // 明式铁盔：高段铁钵 + 上翘眉庇 + 盔顶小铁枪尖 + 暗朱红布面护颈垂帘
                AttachMesh("MingHelmetBowl", head, GetMingIronHelmetMesh(), ironMat, new Vector3(0f, 0.115f, -0.005f), Quaternion.identity, Vector3.one, null);
                AttachMesh("HelmetBrowVisor", head, GetHelmetVisorMesh(), ironMat, new Vector3(0f, 0.145f, 0.098f), Quaternion.Euler(-16f, 0f, 0f), Vector3.one, null);
                AttachMesh("HelmetFinial", head, GetHelmetFinialMesh(0.085f), brassMat, new Vector3(0f, 0.255f, -0.005f), Quaternion.identity, Vector3.one, null);
                AttachMesh("NeckGuardCloth", head, GetHelmetNeckGuardMesh(0.16f, 225f), SarhuTextureFactory.GetMingArmorSkirtMaterial(), new Vector3(0f, 0.125f, -0.01f), Quaternion.identity, Vector3.one, clothBlock);
            }
            else if (unitType == UnitType.MingMatchlock)
            {
                // 宽檐明式铁笠盔 + 顶饰 + 克制短红缨
                AttachMesh("MingHatHelmet", head, GetMingStrawIronHatMesh(), ironMat, new Vector3(0f, 0.145f, 0f), Quaternion.identity, Vector3.one, null);
                AttachMesh("HatFinial", head, GetHelmetFinialMesh(0.055f), brassMat, new Vector3(0f, 0.268f, 0f), Quaternion.identity, Vector3.one, null);
                AttachMesh("HatTassel", head, GetTasselConeMesh(0.055f, 0.065f), SarhuTextureFactory.GetMingTasselMaterial(), new Vector3(0f, 0.255f, 0f), Quaternion.identity, Vector3.one, null);
            }
            else
            {
                // 后金圆顶铁盔 + 厚实毛缘护耳与护颈（完全遮蔽头部两侧与脑后发式，绝无清辫！）
                AttachMesh("JinHelmetBowl", head, GetJinDomeHelmetMesh(), ironMat, new Vector3(0f, 0.115f, -0.004f), Quaternion.identity, Vector3.one, null);
                AttachMesh("JinHelmetFinial", head, GetHelmetFinialMesh(0.095f), ironMat, new Vector3(0f, 0.270f, -0.004f), Quaternion.identity, Vector3.one, null);
                AttachMesh("JinHelmetFurRim", head, GetHelmetFurRimMesh(), SarhuTextureFactory.GetJinFurMaterial(), new Vector3(0f, 0.125f, -0.004f), Quaternion.identity, Vector3.one, null);
                AttachMesh("JinEarNeckGuard", head, GetHelmetNeckGuardMesh(0.18f, 255f), SarhuTextureFactory.GetJinArmorSkirtMaterial(), new Vector3(0f, 0.122f, -0.006f), Quaternion.identity, Vector3.one, clothBlock);
                AttachMesh("JinEarFurL", head, GetFurFlapTrimMesh(), SarhuTextureFactory.GetJinFurMaterial(), new Vector3(-0.112f, 0.06f, 0.025f), Quaternion.Euler(0f, -20f, 8f), Vector3.one, null);
                AttachMesh("JinEarFurR", head, GetFurFlapTrimMesh(), SarhuTextureFactory.GetJinFurMaterial(), new Vector3(0.112f, 0.06f, 0.025f), Quaternion.Euler(0f, 20f, -8f), Vector3.one, null);
            }
        }

        // ------------------------------------------------------------------
        // 双臂与双腿装配
        // ------------------------------------------------------------------

        private static Transform BuildArm(
            Transform shoulder,
            bool isLeft,
            UnitType unitType,
            Material armorMat,
            Material sleeveMat,
            MaterialPropertyBlock clothBlock,
            MaterialPropertyBlock skinBlock)
        {
            float sign = isLeft ? -1f : 1f;

            // 曲面肩甲（长兵与后金甲兵佩戴较厚肩甲，火绳枪手为轻肩袖）
            if (unitType != UnitType.MingMatchlock)
            {
                Mesh pauldron = GetPauldronMesh();
                AttachMesh("Pauldron", shoulder, pauldron, armorMat,
                    new Vector3(sign * 0.012f, 0.035f, 0f),
                    Quaternion.Euler(0f, isLeft ? -90f : 90f, sign * 12f),
                    Vector3.one, clothBlock);
            }

            // 带袖上臂（后金保留 GetJinClothMaterial 深靛灰本色，不被白色 tintBlock 覆盖）
            MaterialPropertyBlock sleeveBlock = unitType == UnitType.LaterJinArcher ? null : clothBlock;
            AttachMesh("UpperArm", shoulder, GetUpperArmMesh(), sleeveMat, Vector3.zero, Quaternion.identity, Vector3.one, sleeveBlock);

            // 前臂关节 + 皮革/铁护腕 + 雕塑手掌
            Transform forearm = CreateNode(isLeft ? "LeftForearm" : "RightForearm", shoulder, new Vector3(0f, -0.285f, 0f));
            AttachMesh("ForearmSleeve", forearm, GetForearmMesh(), sleeveMat, Vector3.zero, Quaternion.identity, Vector3.one, sleeveBlock);
            AttachMesh("Bracer", forearm, GetBracerMesh(),
                unitType == UnitType.MingSpearman ? SarhuTextureFactory.GetDarkIronMaterial() : SarhuTextureFactory.GetLeatherMaterial(),
                new Vector3(0f, -0.145f, 0f), Quaternion.identity, Vector3.one, null);
            AttachMesh("Hand", forearm, GetHandMesh(), SarhuTextureFactory.GetSkinMaterial(), new Vector3(0f, -0.275f, 0.01f), Quaternion.identity, Vector3.one, skinBlock);

            return forearm;
        }

        private static Transform BuildLeg(Transform hip, UnitType unitType, Material trousersMat)
        {
            AttachMesh("Thigh", hip, GetThighMesh(), trousersMat, Vector3.zero, Quaternion.identity, Vector3.one, null);

            Transform knee = CreateNode("Knee", hip, new Vector3(0f, -0.42f, 0f));

            // 明军多用深色绑腿 + 短战靴，后金穿较高硬革战靴
            Material shinMat = unitType == UnitType.LaterJinArcher
                ? SarhuTextureFactory.GetLeatherMaterial()
                : SarhuTextureFactory.GetCanvasTentMaterial();

            AttachMesh("Shin", knee, GetShinMesh(unitType == UnitType.LaterJinArcher), shinMat, Vector3.zero, Quaternion.identity, Vector3.one, null);
            AttachMesh("Boot", knee, GetBootMesh(), SarhuTextureFactory.GetLeatherMaterial(), new Vector3(0f, -0.46f, 0.01f), Quaternion.identity, Vector3.one, null);

            return knee;
        }

        // ------------------------------------------------------------------
        // 三类兵种专属武器与装具装配
        // ------------------------------------------------------------------

        private static void BuildMingSpearmanGear(SarhuSoldierRig rig, Transform torso)
        {
            // 腰间小皮袋（严格无盾！）
            AttachMesh("WaistPouch", torso, GetPouchMesh(0.095f, 0.11f, 0.055f), SarhuTextureFactory.GetLeatherMaterial(),
                new Vector3(0.165f, -0.02f, 0.085f), Quaternion.Euler(0f, 32f, 0f), Vector3.one, null);

            // 2.8m 长枪挂于右手手掌（窄尖菱形锻铁枪头 + 克制红缨 + 枪尾铁鐏）
            Transform spear = CreateNode("MingSpear", rig.RightForearm, new Vector3(0f, -0.275f, 0.02f));
            rig.SpearRoot = spear;

            // 枪杆总长 2.48m + 枪头 0.34m = 2.82m，握点偏后部 0.85m
            AttachMesh("SpearShaft", spear, GetSpearShaftMesh(2.48f, 0.0155f, 0.0135f), SarhuTextureFactory.GetSpearShaftMaterial(),
                new Vector3(0f, -0.85f, 0f), Quaternion.identity, Vector3.one, null);

            AttachMesh("SpearButtCap", spear, GetHelmetFinialMesh(0.06f), SarhuTextureFactory.GetDarkIronMaterial(),
                new Vector3(0f, -0.85f, 0f), Quaternion.Euler(180f, 0f, 0f), new Vector3(1.1f, 1f, 1.1f), null);

            // 窄尖菱形铁枪头（绝非宽刃大刀或红缨夸张团）
            AttachMesh("SpearHead", spear, GetDiamondSpearheadMesh(), SarhuTextureFactory.GetPolishedSteelMaterial(),
                new Vector3(0f, 1.63f, 0f), Quaternion.identity, Vector3.one, null);

            // 克制红缨（紧束于枪头铁銎下方）
            AttachMesh("SpearTassel", spear, GetTasselConeMesh(0.036f, 0.13f), SarhuTextureFactory.GetMingTasselMaterial(),
                new Vector3(0f, 1.61f, 0f), Quaternion.identity, Vector3.one, null);
        }

        private static void BuildMingMatchlockGear(SarhuSoldierRig rig, Transform torso)
        {
            // 1. 贴身斜挎皮带（精确沿胸背椭圆轮廓贴合，绝不悬空外飘！）
            AttachMesh("FormFitBandolier", torso, GetFormFitBandolierMesh(), SarhuTextureFactory.GetLeatherMaterial(),
                Vector3.zero, Quaternion.identity, Vector3.one, null);

            // 2. 右腰圆木密闭药壶 + 皮革弹丸袋
            AttachMesh("WoodPowderFlask", torso, GetPowderFlaskMesh(), SarhuTextureFactory.GetWoodPolishedMaterial(),
                new Vector3(0.178f, -0.04f, 0.055f), Quaternion.Euler(8f, 20f, -12f), Vector3.one, null);
            AttachMesh("FlaskStopper", torso, GetHelmetFinialMesh(0.032f), SarhuTextureFactory.GetBrassMaterial(),
                new Vector3(0.190f, 0.055f, 0.062f), Quaternion.Euler(8f, 20f, -12f), Vector3.one, null);
            AttachMesh("BulletPouch", torso, GetPouchMesh(0.088f, 0.10f, 0.052f), SarhuTextureFactory.GetLeatherMaterial(),
                new Vector3(0.145f, -0.035f, 0.125f), Quaternion.Euler(0f, 52f, 0f), Vector3.one, null);

            // 3. 左前臂螺旋缠绕火绳（紧贴前臂护腕）
            AttachMesh("LeftArmMatchcordCoil", rig.LeftForearm, GetMatchcordHelixMesh(), SarhuTextureFactory.GetRopeMaterial(),
                new Vector3(0f, -0.14f, 0f), Quaternion.identity, Vector3.one, null);

            // 4. 明代鸟铳（核桃木托 + 八棱黑铁细长枪管 + 铜火绳夹/药池 + 通条 + 脉动暖橙火星）
            Transform gun = CreateNode("MingMatchlockGun", rig.RightForearm, new Vector3(0f, -0.265f, 0.03f));
            rig.MatchlockRoot = gun;

            // 局部 +Y 为枪口方向
            AttachMesh("GunStock", gun, GetMatchlockStockMesh(), SarhuTextureFactory.GetWoodPolishedMaterial(),
                Vector3.zero, Quaternion.identity, Vector3.one, null);
            AttachMesh("GunBarrel", gun, GetOctagonalBarrelMesh(0.98f, 0.0155f, 0.0125f), SarhuTextureFactory.GetDarkIronMaterial(),
                new Vector3(0f, 0.08f, 0.022f), Quaternion.identity, Vector3.one, null);

            // 铁箍 3 道
            for (int i = 0; i < 3; i++)
            {
                float yBand = 0.28f + i * 0.29f;
                AttachMesh("BarrelBand_" + i, gun, GetBandRingMesh(0.0175f, 0.020f), SarhuTextureFactory.GetBrassMaterial(),
                    new Vector3(0f, yBand, 0.016f), Quaternion.identity, Vector3.one, null);
            }

            // 枪管下方铁通条
            AttachMesh("Ramrod", gun, GetSpearShaftMesh(0.84f, 0.0042f, 0.0042f), SarhuTextureFactory.GetDarkIronMaterial(),
                new Vector3(0f, 0.14f, -0.002f), Quaternion.identity, Vector3.one, null);

            // 枪机右侧铜质蛇形火绳夹 + 药池与药池盖（无燧石、无刺刀、无现代扳机护圈）
            AttachMesh("FlashPan", gun, GetPouchMesh(0.022f, 0.028f, 0.018f), SarhuTextureFactory.GetBrassMaterial(),
                new Vector3(0.022f, 0.115f, 0.022f), Quaternion.identity, Vector3.one, null);
            AttachMesh("SerpentineClamp", gun, GetSerpentineMesh(), SarhuTextureFactory.GetBrassMaterial(),
                new Vector3(0.022f, 0.045f, 0.010f), Quaternion.identity, Vector3.one, null);
            AttachMesh("BurningCordSegment", gun, GetSpearShaftMesh(0.11f, 0.0045f, 0.0045f), SarhuTextureFactory.GetRopeMaterial(),
                new Vector3(0.028f, 0.06f, 0.026f), Quaternion.Euler(28f, 0f, -10f), Vector3.one, null);

            // 燃着暖橙脉动火星
            Transform ember = CreateNode("MatchEmber", gun, new Vector3(0.032f, 0.145f, 0.066f));
            AttachMesh("EmberQuad", ember, GetUnitQuadMesh(), SarhuTextureFactory.GetEmberMaterial(),
                Vector3.zero, Quaternion.identity, Vector3.one, null);
            rig.MatchEmber = ember;
        }

        private static void BuildLaterJinArcherGear(SarhuSoldierRig rig, Transform torso)
        {
            // 1. 右侧倾斜皮革箭囊 + 5 支可见羽箭
            Transform quiver = CreateNode("RightHipQuiver", torso, new Vector3(0.185f, -0.05f, -0.035f));
            quiver.localRotation = Quaternion.Euler(26f, 16f, -14f);
            AttachMesh("QuiverBody", quiver, GetQuiverMesh(), SarhuTextureFactory.GetLeatherMaterial(),
                Vector3.zero, Quaternion.identity, Vector3.one, null);

            for (int i = 0; i < 5; i++)
            {
                float ang = i * 1.25f;
                float rx = Mathf.Cos(ang) * 0.024f;
                float rz = Mathf.Sin(ang) * 0.020f;
                Transform arr = CreateNode("QuiverArrow_" + i, quiver, new Vector3(rx, 0.18f + (i % 2) * 0.02f, rz));
                AttachMesh("Shaft", arr, GetSpearShaftMesh(0.30f, 0.004f, 0.004f), SarhuTextureFactory.GetSpearShaftMaterial(),
                    Vector3.zero, Quaternion.identity, Vector3.one, null);
                AttachMesh("Fletch", arr, GetArrowFletchingMesh(), SarhuTextureFactory.GetFletchingMaterial(),
                    new Vector3(0f, 0.25f, 0f), Quaternion.Euler(0f, i * 47f, 0f), Vector3.one, null);
            }

            // 2. 左侧弯曲腰刀刀鞘（非近战时露出刀柄）+ 弓囊饰袋（互不穿插）
            Transform scabbard = CreateNode("LeftHipScabbard", torso, new Vector3(-0.188f, -0.03f, -0.02f));
            scabbard.localRotation = Quaternion.Euler(42f, -12f, 14f);
            AttachMesh("ScabbardBody", scabbard, GetCurvedScabbardMesh(), SarhuTextureFactory.GetLeatherMaterial(),
                Vector3.zero, Quaternion.identity, Vector3.one, null);
            AttachMesh("ScabbardChape", scabbard, GetBandRingMesh(0.018f, 0.035f), SarhuTextureFactory.GetBrassMaterial(),
                new Vector3(0f, -0.02f, 0f), Quaternion.identity, Vector3.one, null);

            Transform hiltInScabbard = CreateNode("SaberHiltInScabbard", scabbard, new Vector3(0f, 0.01f, 0f));
            AttachMesh("HiltGuard", hiltInScabbard, GetSaberGuardMesh(), SarhuTextureFactory.GetDarkIronMaterial(),
                Vector3.zero, Quaternion.identity, Vector3.one, null);
            AttachMesh("HiltGrip", hiltInScabbard, GetSpearShaftMesh(0.17f, 0.013f, 0.011f), SarhuTextureFactory.GetLeatherMaterial(),
                new Vector3(0f, 0.01f, 0f), Quaternion.Euler(-8f, 0f, 0f), Vector3.one, null);
            rig.SaberHiltInScabbard = hiltInScabbard;

            // 3. 左手双反曲复合弓 + 动态弓弦 + 搭箭
            Transform bow = CreateNode("RecurveBowInHand", rig.LeftForearm, new Vector3(0f, -0.275f, 0.04f));
            bow.localRotation = Quaternion.Euler(0f, 0f, 12f);
            rig.BowInHand = bow;

            AttachMesh("BowStave", bow, GetRecurveBowMesh(), SarhuTextureFactory.GetWoodPolishedMaterial(),
                Vector3.zero, Quaternion.identity, Vector3.one, null);
            AttachMesh("BowGripWrap", bow, GetBandRingMesh(0.018f, 0.11f), SarhuTextureFactory.GetLeatherMaterial(),
                Vector3.zero, Quaternion.identity, Vector3.one, null);

            rig.BowUpperTip = CreateNode("BowUpperTip", bow, new Vector3(0f, 0.60f, -0.145f));
            rig.BowLowerTip = CreateNode("BowLowerTip", bow, new Vector3(0f, -0.60f, -0.145f));

            Mesh stringCyl = GetUnitCylinderMesh();
            GameObject sUp = AttachMesh("BowStringUpper", bow, stringCyl, SarhuTextureFactory.GetRopeMaterial(),
                Vector3.zero, Quaternion.identity, Vector3.one, null);
            GameObject sLo = AttachMesh("BowStringLower", bow, stringCyl, SarhuTextureFactory.GetRopeMaterial(),
                Vector3.zero, Quaternion.identity, Vector3.one, null);
            rig.BowStringUpper = sUp.transform;
            rig.BowStringLower = sLo.transform;

            // 搭在弦上的羽箭（仅 Aim 状态显现）
            Transform nocked = CreateNode("NockedArrow", bow, new Vector3(0f, 0f, 0.18f));
            nocked.localRotation = Quaternion.Euler(90f, 0f, 0f);
            AttachMesh("ArrowShaft", nocked, GetSpearShaftMesh(0.76f, 0.0045f, 0.0045f), SarhuTextureFactory.GetSpearShaftMaterial(),
                new Vector3(0f, -0.38f, 0f), Quaternion.identity, Vector3.one, null);
            AttachMesh("ArrowHead", nocked, GetArrowheadMesh(), SarhuTextureFactory.GetPolishedSteelMaterial(),
                new Vector3(0f, 0.38f, 0f), Quaternion.identity, Vector3.one, null);
            AttachMesh("ArrowFletch", nocked, GetArrowFletchingMesh(), SarhuTextureFactory.GetFletchingMaterial(),
                new Vector3(0f, -0.34f, 0f), Quaternion.identity, Vector3.one, null);
            nocked.gameObject.SetActive(false);
            rig.NockedArrow = nocked;

            // 4. 近战时收于左后侧的备用挂弓
            Transform stowedBow = CreateNode("BowStowedOnHip", torso, new Vector3(-0.205f, 0.08f, -0.135f));
            stowedBow.localRotation = Quaternion.Euler(18f, -68f, -24f);
            AttachMesh("StowedBowStave", stowedBow, GetRecurveBowMesh(), SarhuTextureFactory.GetWoodPolishedMaterial(),
                Vector3.zero, Quaternion.identity, new Vector3(0.92f, 0.92f, 0.92f), null);
            stowedBow.gameObject.SetActive(false);
            rig.BowStowed = stowedBow;

            // 5. 右手拔出的锻铁弯刀（进入 Melee 自动显现并挥砍）
            Transform saber = CreateNode("SaberDrawn", rig.RightForearm, new Vector3(0f, -0.275f, 0.02f));
            saber.localRotation = Quaternion.Euler(78f, 0f, 0f);
            AttachMesh("SaberGrip", saber, GetSpearShaftMesh(0.17f, 0.013f, 0.011f), SarhuTextureFactory.GetLeatherMaterial(),
                new Vector3(0f, -0.14f, 0f), Quaternion.identity, Vector3.one, null);
            AttachMesh("SaberGuard", saber, GetSaberGuardMesh(), SarhuTextureFactory.GetBrassMaterial(),
                new Vector3(0f, 0.03f, 0f), Quaternion.identity, Vector3.one, null);
            AttachMesh("SaberBlade", saber, GetCurvedSaberBladeMesh(), SarhuTextureFactory.GetPolishedSteelMaterial(),
                new Vector3(0f, 0.035f, 0f), Quaternion.identity, Vector3.one, null);
            saber.gameObject.SetActive(false);
            rig.SaberDrawn = saber;
        }

        // ------------------------------------------------------------------
        // 高分段雕塑级网格库（Lathe 20段 / 曲面甲片 / Bishop 管道 / 兵器）
        // ------------------------------------------------------------------

        private static Mesh GetTorsoMesh(UnitType unitType)
        {
            string key = "torso_" + unitType;
            return GetOrCreateMesh(key, () =>
            {
                bool heavy = unitType != UnitType.MingMatchlock;
                float chestR = heavy ? 0.176f : 0.162f;
                float waistR = heavy ? 0.138f : 0.128f;
                Vector2[] profile =
                {
                    new Vector2(waistR * 1.06f, -0.02f),
                    new Vector2(waistR * 0.96f, 0.06f),
                    new Vector2(waistR * 1.04f, 0.16f),
                    new Vector2(chestR * 0.97f, 0.28f),
                    new Vector2(chestR * 1.04f, 0.39f),
                    new Vector2(chestR * 0.96f, 0.47f),
                    new Vector2(0.095f, 0.52f),
                    new Vector2(0.065f, 0.535f),
                };
                // 椭圆截面（左右宽、前后略收）呈现真实人体胸廓
                return CreateLatheMesh(profile, 20, 1.18f, 0.80f, 1.0f);
            });
        }

        private static Mesh GetCollarMesh() => GetOrCreateMesh("collar", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.115f, -0.02f),
                new Vector2(0.088f, 0.02f),
                new Vector2(0.082f, 0.068f),
                new Vector2(0.072f, 0.072f),
            };
            return CreateLatheMesh(profile, 20, 1.05f, 0.95f, 1f);
        });

        private static Mesh GetWaistBeltMesh() => GetOrCreateMesh("waist_belt", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.146f, -0.032f),
                new Vector2(0.154f, -0.015f),
                new Vector2(0.154f, 0.025f),
                new Vector2(0.146f, 0.036f),
            };
            return CreateLatheMesh(profile, 20, 1.16f, 0.86f, 1f);
        });

        private static Mesh GetWaistSashMesh() => GetOrCreateMesh("waist_sash", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.145f, -0.042f),
                new Vector2(0.157f, -0.010f),
                new Vector2(0.155f, 0.028f),
                new Vector2(0.142f, 0.045f),
            };
            return CreateLatheMesh(profile, 20, 1.15f, 0.85f, 1f);
        });

        private static Mesh GetNeckMesh() => GetOrCreateMesh("neck", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.060f, 0.0f),
                new Vector2(0.054f, 0.045f),
                new Vector2(0.056f, 0.085f),
            };
            return CreateLatheMesh(profile, 16, 1f, 0.95f, 1f);
        });

        private static Mesh GetHeadMesh() => GetOrCreateMesh("head_sculpt", () =>
        {
            // 拟真头部纵截面（下颌收窄、颊骨饱满、颅顶浑圆）
            Vector2[] profile =
            {
                new Vector2(0.001f, -0.105f),
                new Vector2(0.052f, -0.095f),
                new Vector2(0.080f, -0.062f),
                new Vector2(0.098f, -0.010f),
                new Vector2(0.104f, 0.042f),
                new Vector2(0.098f, 0.088f),
                new Vector2(0.072f, 0.122f),
                new Vector2(0.032f, 0.138f),
                new Vector2(0.001f, 0.142f),
            };
            return CreateLatheMesh(profile, 20, 0.94f, 1.06f, 1f);
        });

        private static Mesh GetNoseMesh() => GetOrCreateMesh("nose", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.001f, -0.022f),
                new Vector2(0.015f, -0.012f),
                new Vector2(0.011f, 0.012f),
                new Vector2(0.001f, 0.024f),
            };
            return CreateLatheMesh(profile, 10, 0.85f, 1.3f, 1f);
        });

        private static Mesh GetBrowMesh() => GetOrCreateMesh("brow", () =>
            CreateSculptedPlateMesh(0.095f, 0.092f, 0.015f, 0.008f, 48f, 6, 2));

        private static Mesh GetMingIronHelmetMesh() => GetOrCreateMesh("ming_helmet", () =>
        {
            // 明式高段铁盔钵（盔檐略外翻）
            Vector2[] profile =
            {
                new Vector2(0.134f, -0.012f),
                new Vector2(0.126f, 0.015f),
                new Vector2(0.120f, 0.055f),
                new Vector2(0.105f, 0.098f),
                new Vector2(0.072f, 0.130f),
                new Vector2(0.030f, 0.145f),
                new Vector2(0.001f, 0.148f),
            };
            return CreateLatheMesh(profile, 20, 0.96f, 1.06f, 1f);
        });

        private static Mesh GetMingStrawIronHatMesh() => GetOrCreateMesh("ming_hat_helmet", () =>
        {
            // 宽檐明式铁笠盔（鲜明宽大斗笠剪影，火绳枪手一眼可辨）
            Vector2[] profile =
            {
                new Vector2(0.245f, -0.028f),
                new Vector2(0.238f, -0.018f),
                new Vector2(0.185f, 0.014f),
                new Vector2(0.132f, 0.048f),
                new Vector2(0.088f, 0.085f),
                new Vector2(0.042f, 0.115f),
                new Vector2(0.001f, 0.128f),
            };
            return CreateLatheMesh(profile, 24, 1.0f, 1.04f, 1f);
        });

        private static Mesh GetJinDomeHelmetMesh() => GetOrCreateMesh("jin_helmet", () =>
        {
            // 后金尖圆顶铁盔
            Vector2[] profile =
            {
                new Vector2(0.124f, -0.005f),
                new Vector2(0.122f, 0.025f),
                new Vector2(0.112f, 0.072f),
                new Vector2(0.086f, 0.118f),
                new Vector2(0.048f, 0.148f),
                new Vector2(0.018f, 0.162f),
                new Vector2(0.001f, 0.166f),
            };
            return CreateLatheMesh(profile, 20, 0.96f, 1.05f, 1f);
        });

        private static Mesh GetHelmetFurRimMesh() => GetOrCreateMesh("jin_fur_rim", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.118f, -0.028f),
                new Vector2(0.138f, -0.010f),
                new Vector2(0.138f, 0.018f),
                new Vector2(0.120f, 0.032f),
            };
            return CreateLatheMesh(profile, 20, 0.98f, 1.07f, 1f);
        });

        private static Mesh GetHelmetFinialMesh(float height) => GetOrCreateMesh("finial_" + Mathf.RoundToInt(height * 1000f), () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.024f, 0.0f),
                new Vector2(0.016f, height * 0.22f),
                new Vector2(0.011f, height * 0.55f),
                new Vector2(0.005f, height * 0.85f),
                new Vector2(0.001f, height),
            };
            return CreateLatheMesh(profile, 14, 1f, 1f, 1f);
        });

        private static Mesh GetHelmetVisorMesh() => GetOrCreateMesh("helmet_visor", () =>
            CreateSculptedPlateMesh(0.14f, 0.16f, 0.042f, 0.009f, 75f, 8, 2));

        private static Mesh GetHelmetNeckGuardMesh(float height, float arcDeg) =>
            GetOrCreateMesh($"neck_guard_{Mathf.RoundToInt(height * 100)}_{Mathf.RoundToInt(arcDeg)}", () =>
            {
                // 绕后脑与双耳包裹的弧形护颈垂帘（中心在 -Z 方向）
                int segX = 16;
                int segY = 5;
                float topR = 0.118f;
                float botR = 0.142f;
                float halfArc = arcDeg * 0.5f * Mathf.Deg2Rad;

                var verts = new List<Vector3>();
                var uvs = new List<Vector2>();
                var tris = new List<int>();

                for (int iy = 0; iy <= segY; iy++)
                {
                    float fy = (float)iy / segY;
                    float y = -fy * height;
                    float r = Mathf.Lerp(topR, botR, fy);
                    for (int ix = 0; ix <= segX; ix++)
                    {
                        float fx = (float)ix / segX;
                        // 从左侧绕过脑后(-Z)到右侧
                        float ang = Mathf.PI + (fx - 0.5f) * 2f * halfArc;
                        float x = Mathf.Sin(ang) * r * 0.98f;
                        float z = Mathf.Cos(ang) * r * 1.05f;
                        verts.Add(new Vector3(x, y, z));
                        uvs.Add(new Vector2(fx, 1f - fy));
                    }
                }

                int stride = segX + 1;
                for (int iy = 0; iy < segY; iy++)
                {
                    for (int ix = 0; ix < segX; ix++)
                    {
                        int a = iy * stride + ix;
                        int b = a + 1;
                        int c = a + stride;
                        int d = c + 1;
                        tris.Add(a); tris.Add(c); tris.Add(b);
                        tris.Add(b); tris.Add(c); tris.Add(d);
                    }
                }

                Mesh m = new Mesh { name = "NeckGuard" };
                m.SetVertices(verts);
                m.SetUVs(0, uvs);
                m.SetTriangles(tris, 0);
                m.RecalculateNormals();
                m.RecalculateTangents();
                return m;
            });

        private static Mesh GetFurFlapTrimMesh() => GetOrCreateMesh("fur_flap", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.001f, -0.075f),
                new Vector2(0.028f, -0.055f),
                new Vector2(0.036f, 0.0f),
                new Vector2(0.030f, 0.055f),
                new Vector2(0.001f, 0.075f),
            };
            return CreateLatheMesh(profile, 12, 0.6f, 1.25f, 1f);
        });

        private static Mesh GetPauldronMesh() => GetOrCreateMesh("pauldron", () =>
            CreateSculptedPlateMesh(0.16f, 0.22f, 0.20f, 0.020f, 115f, 10, 5));

        private static Mesh GetSkirtPlateMesh(float topW, float botW, float height, float thickness, float curveDeg)
        {
            string key = $"skirt_{Mathf.RoundToInt(topW * 100)}_{Mathf.RoundToInt(botW * 100)}_{Mathf.RoundToInt(height * 100)}";
            return GetOrCreateMesh(key, () =>
                CreateSculptedPlateMesh(topW, botW, height, thickness, curveDeg, 8, 5));
        }

        private static Mesh GetUpperArmMesh() => GetOrCreateMesh("upper_arm", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.052f, -0.29f),
                new Vector2(0.058f, -0.20f),
                new Vector2(0.068f, -0.09f),
                new Vector2(0.072f, 0.0f),
                new Vector2(0.048f, 0.042f),
                new Vector2(0.001f, 0.052f),
            };
            return CreateLatheMesh(profile, 16, 1.0f, 1.06f, 1f);
        });

        private static Mesh GetForearmMesh() => GetOrCreateMesh("forearm", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.038f, -0.265f),
                new Vector2(0.045f, -0.17f),
                new Vector2(0.055f, -0.06f),
                new Vector2(0.052f, 0.015f),
                new Vector2(0.001f, 0.030f),
            };
            return CreateLatheMesh(profile, 16, 1f, 1.02f, 1f);
        });

        private static Mesh GetBracerMesh() => GetOrCreateMesh("bracer", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.044f, -0.105f),
                new Vector2(0.052f, -0.01f),
                new Vector2(0.057f, 0.085f),
            };
            return CreateLatheMesh(profile, 16, 1f, 1.02f, 1f);
        });

        private static Mesh GetHandMesh() => GetOrCreateMesh("hand", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.001f, -0.052f),
                new Vector2(0.028f, -0.038f),
                new Vector2(0.036f, -0.006f),
                new Vector2(0.032f, 0.024f),
                new Vector2(0.001f, 0.032f),
            };
            return CreateLatheMesh(profile, 12, 0.85f, 1.15f, 1f);
        });

        private static Mesh GetThighMesh() => GetOrCreateMesh("thigh", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.064f, -0.42f),
                new Vector2(0.075f, -0.28f),
                new Vector2(0.088f, -0.11f),
                new Vector2(0.090f, 0.0f),
                new Vector2(0.052f, 0.048f),
                new Vector2(0.001f, 0.055f),
            };
            return CreateLatheMesh(profile, 18, 0.96f, 1.06f, 1f);
        });

        private static Mesh GetShinMesh(bool highBoot) => GetOrCreateMesh(highBoot ? "shin_boot" : "shin_puttee", () =>
        {
            float cuff = highBoot ? 0.072f : 0.063f;
            Vector2[] profile =
            {
                new Vector2(0.048f, -0.43f),
                new Vector2(0.054f, -0.30f),
                new Vector2(0.068f, -0.14f),
                new Vector2(cuff, -0.03f),
                new Vector2(0.062f, 0.025f),
                new Vector2(0.001f, 0.035f),
            };
            return CreateLatheMesh(profile, 18, 0.96f, 1.04f, 1f);
        });

        private static Mesh GetBootMesh() => GetOrCreateMesh("boot_sculpt", () =>
        {
            // 雕塑战靴（足跟、足弓、微翘靴头，脚底位于 y = 0）
            Vector3[] pts =
            {
                new Vector3(0f, 0.045f, -0.055f),
                new Vector3(0f, 0.040f, 0.015f),
                new Vector3(0f, 0.036f, 0.095f),
                new Vector3(0f, 0.042f, 0.155f),
                new Vector3(0f, 0.046f, 0.175f),
            };
            float[] radii = { 0.045f, 0.048f, 0.046f, 0.034f, 0.010f };
            return CreateTubeMesh(pts, radii, 14, true);
        });

        private static Mesh GetBuckleMesh() => GetOrCreateMesh("buckle", () =>
            CreateSculptedPlateMesh(0.062f, 0.062f, 0.052f, 0.014f, 18f, 4, 2));

        private static Mesh GetPouchMesh(float w, float h, float d)
        {
            string key = $"pouch_{Mathf.RoundToInt(w * 1000)}_{Mathf.RoundToInt(h * 1000)}";
            return GetOrCreateMesh(key, () =>
            {
                Vector2[] profile =
                {
                    new Vector2(0.001f, -h * 0.5f),
                    new Vector2(w * 0.48f, -h * 0.42f),
                    new Vector2(w * 0.52f, 0.0f),
                    new Vector2(w * 0.44f, h * 0.42f),
                    new Vector2(0.001f, h * 0.5f),
                };
                return CreateLatheMesh(profile, 14, 1.0f, d / Mathf.Max(w, 0.001f), 1f);
            });
        }

        private static Mesh GetPowderFlaskMesh() => GetOrCreateMesh("powder_flask", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.001f, -0.065f),
                new Vector2(0.046f, -0.058f),
                new Vector2(0.054f, -0.015f),
                new Vector2(0.052f, 0.035f),
                new Vector2(0.034f, 0.062f),
                new Vector2(0.018f, 0.078f),
                new Vector2(0.001f, 0.082f),
            };
            return CreateLatheMesh(profile, 18, 1.0f, 0.82f, 1f);
        });

        private static Mesh GetFormFitBandolierMesh() => GetOrCreateMesh("form_fit_bandolier", () =>
        {
            // 紧贴火绳枪手胸背与左肩椭圆表面的斜挎皮革背带（绝不悬空外飘！）
            const int count = 32;
            Vector3[] pts = new Vector3[count + 1];
            float[] radii = new float[count + 1];

            for (int i = 0; i <= count; i++)
            {
                float a = (float)i / count * Mathf.PI * 2f;
                // 角度 0 为胸前中心，PI/2 为右腰，PI 为后背，3PI/2 为左肩
                float y = Mathf.Lerp(0.03f, 0.50f, (1f - Mathf.Sin(a)) * 0.5f);
                float tH = Mathf.Clamp01((y - 0.02f) / 0.48f);

                // 精准拟合火绳枪手躯干局部半径 + 0.014m 贴身余量
                float torsoBaseR = Mathf.Lerp(0.134f, 0.168f, Mathf.Sin(tH * Mathf.PI * 0.78f));
                if (tH > 0.82f) torsoBaseR = Mathf.Lerp(torsoBaseR, 0.125f, (tH - 0.82f) / 0.18f);

                float rx = torsoBaseR * 1.18f + 0.013f;
                float rz = torsoBaseR * 0.80f + 0.013f;

                float x = Mathf.Sin(a) * rx;
                float z = Mathf.Cos(a) * rz;

                // 左肩顶部自然过渡
                if (tH > 0.88f)
                    y = Mathf.Min(y, 0.49f);

                pts[i] = new Vector3(x, y, z);
                radii[i] = 0.017f;
            }

            return CreateTubeMesh(pts, radii, 10, false);
        });

        private static Mesh GetMatchcordHelixMesh() => GetOrCreateMesh("matchcord_helix", () =>
        {
            const int steps = 40;
            Vector3[] pts = new Vector3[steps];
            float[] radii = new float[steps];
            for (int i = 0; i < steps; i++)
            {
                float f = (float)i / (steps - 1);
                float ang = f * Mathf.PI * 2f * 4.5f;
                float r = Mathf.Lerp(0.058f, 0.048f, f);
                float y = Mathf.Lerp(0.075f, -0.075f, f);
                pts[i] = new Vector3(Mathf.Cos(ang) * r, y, Mathf.Sin(ang) * r);
                radii[i] = 0.0068f;
            }
            return CreateTubeMesh(pts, radii, 8, true);
        });

        private static Mesh GetMatchlockStockMesh() => GetOrCreateMesh("matchlock_stock", () =>
        {
            // 明代鸟铳特征：弧形下弯贴腮木托 + 细长前护木
            Vector3[] pts =
            {
                new Vector3(0f, -0.34f, -0.088f),
                new Vector3(0f, -0.24f, -0.056f),
                new Vector3(0f, -0.11f, -0.022f),
                new Vector3(0f, 0.02f, -0.004f),
                new Vector3(0f, 0.18f, 0.004f),
                new Vector3(0f, 0.52f, 0.006f),
                new Vector3(0f, 0.86f, 0.006f),
            };
            float[] radii = { 0.028f, 0.025f, 0.021f, 0.023f, 0.021f, 0.017f, 0.013f };
            return CreateTubeMesh(pts, radii, 10, true);
        });

        private static Mesh GetOctagonalBarrelMesh(float len, float rBot, float rTop) =>
            GetOrCreateMesh($"oct_barrel_{Mathf.RoundToInt(len * 100)}", () =>
            {
                Vector2[] profile =
                {
                    new Vector2(0.001f, 0f),
                    new Vector2(rBot, 0f),
                    new Vector2(rBot * 0.94f, len * 0.25f),
                    new Vector2(rTop, len * 0.94f),
                    new Vector2(rTop * 1.16f, len),
                    new Vector2(rTop * 0.65f, len),
                };
                return CreateLatheMesh(profile, 8, 1f, 1f, 1f);
            });

        private static Mesh GetSerpentineMesh() => GetOrCreateMesh("serpentine", () =>
        {
            Vector3[] pts =
            {
                new Vector3(0f, -0.01f, 0f),
                new Vector3(0.006f, 0.022f, 0.012f),
                new Vector3(0.010f, 0.055f, 0.030f),
                new Vector3(0.008f, 0.085f, 0.036f),
            };
            float[] radii = { 0.006f, 0.0055f, 0.005f, 0.007f };
            return CreateTubeMesh(pts, radii, 8, true);
        });

        private static Mesh GetBandRingMesh(float r, float h) =>
            GetOrCreateMesh($"band_{Mathf.RoundToInt(r * 1000)}_{Mathf.RoundToInt(h * 1000)}", () =>
            {
                Vector2[] profile =
                {
                    new Vector2(r, -h * 0.5f),
                    new Vector2(r * 1.06f, 0f),
                    new Vector2(r, h * 0.5f),
                };
                return CreateLatheMesh(profile, 14, 1f, 1f, 1f);
            });

        private static Mesh GetSpearShaftMesh(float length, float rBot, float rTop) =>
            GetOrCreateMesh($"shaft_{Mathf.RoundToInt(length * 100)}_{Mathf.RoundToInt(rBot * 1000)}", () =>
            {
                Vector2[] profile =
                {
                    new Vector2(0.001f, 0f),
                    new Vector2(rBot, 0f),
                    new Vector2(Mathf.Lerp(rBot, rTop, 0.5f), length * 0.5f),
                    new Vector2(rTop, length),
                    new Vector2(0.001f, length),
                };
                return CreateLatheMesh(profile, 12, 1f, 1f, 1f);
            });

        private static Mesh GetDiamondSpearheadMesh() => GetOrCreateMesh("diamond_spearhead", () =>
        {
            // 窄尖菱形断面锻铁枪头（总长 0.34m，最大半宽仅 0.025m，严格贴合 T01 历史考据）
            var verts = new List<Vector3>
            {
                // 0..3 铁銎底部四点
                new Vector3(0.015f, 0.0f, 0f),
                new Vector3(0f, 0.0f, 0.015f),
                new Vector3(-0.015f, 0.0f, 0f),
                new Vector3(0f, 0.0f, -0.015f),
                // 4..7 銎颈
                new Vector3(0.012f, 0.075f, 0f),
                new Vector3(0f, 0.075f, 0.012f),
                new Vector3(-0.012f, 0.075f, 0f),
                new Vector3(0f, 0.075f, -0.012f),
                // 8..11 窄尖菱形叶刃最宽处
                new Vector3(0.024f, 0.145f, 0f),
                new Vector3(0f, 0.145f, 0.011f),
                new Vector3(-0.024f, 0.145f, 0f),
                new Vector3(0f, 0.145f, -0.011f),
                // 12 锋锐枪尖
                new Vector3(0f, 0.345f, 0f)
            };

            var tris = new List<int>();
            for (int i = 0; i < 4; i++)
            {
                int n = (i + 1) % 4;
                // 銎身
                tris.Add(i); tris.Add(4 + i); tris.Add(n);
                tris.Add(n); tris.Add(4 + i); tris.Add(4 + n);
                // 刃肩
                tris.Add(4 + i); tris.Add(8 + i); tris.Add(4 + n);
                tris.Add(4 + n); tris.Add(8 + i); tris.Add(8 + n);
                // 菱形锋刃
                tris.Add(8 + i); tris.Add(12); tris.Add(8 + n);
            }

            Mesh m = new Mesh { name = "DiamondSpearhead" };
            m.SetVertices(verts);
            m.SetTriangles(tris, 0);
            m.RecalculateNormals();
            return m;
        });

        private static Mesh GetTasselConeMesh(float radius, float length) =>
            GetOrCreateMesh($"tassel_{Mathf.RoundToInt(radius * 1000)}_{Mathf.RoundToInt(length * 1000)}", () =>
            {
                Vector2[] profile =
                {
                    new Vector2(radius, -length),
                    new Vector2(radius * 0.85f, -length * 0.48f),
                    new Vector2(radius * 0.45f, -length * 0.10f),
                    new Vector2(0.016f, 0f),
                };
                return CreateLatheMesh(profile, 14, 1f, 1f, 1f);
            });

        private static Mesh GetRecurveBowMesh() => GetOrCreateMesh("recurve_bow", () =>
        {
            // 双反曲复合弓（握把 + 前弓臂弧 + 标志性反向翘起弓梢）
            Vector3[] pts =
            {
                new Vector3(0f, -0.60f, -0.145f),
                new Vector3(0f, -0.52f, -0.035f),
                new Vector3(0f, -0.36f, 0.085f),
                new Vector3(0f, -0.18f, 0.055f),
                new Vector3(0f, 0.00f, 0.000f),
                new Vector3(0f, 0.18f, 0.055f),
                new Vector3(0f, 0.36f, 0.085f),
                new Vector3(0f, 0.52f, -0.035f),
                new Vector3(0f, 0.60f, -0.145f),
            };
            float[] radii = { 0.007f, 0.011f, 0.015f, 0.017f, 0.019f, 0.017f, 0.015f, 0.011f, 0.007f };
            return CreateTubeMesh(pts, radii, 10, true);
        });

        private static Mesh GetQuiverMesh() => GetOrCreateMesh("quiver", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.001f, -0.24f),
                new Vector2(0.044f, -0.22f),
                new Vector2(0.052f, -0.04f),
                new Vector2(0.068f, 0.14f),
                new Vector2(0.072f, 0.22f),
                new Vector2(0.056f, 0.22f),
            };
            return CreateLatheMesh(profile, 16, 1.0f, 0.72f, 1f);
        });

        private static Mesh GetCurvedScabbardMesh() => GetOrCreateMesh("curved_scabbard", () =>
        {
            Vector3[] pts =
            {
                new Vector3(0f, 0.00f, 0.00f),
                new Vector3(0f, -0.22f, -0.012f),
                new Vector3(0f, -0.44f, -0.042f),
                new Vector3(0f, -0.66f, -0.095f),
                new Vector3(0f, -0.78f, -0.132f),
            };
            float[] radii = { 0.022f, 0.021f, 0.020f, 0.018f, 0.013f };
            return CreateTubeMesh(pts, radii, 10, true);
        });

        private static Mesh GetSaberGuardMesh() => GetOrCreateMesh("saber_guard", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.001f, -0.008f),
                new Vector2(0.042f, -0.006f),
                new Vector2(0.046f, 0.002f),
                new Vector2(0.040f, 0.010f),
                new Vector2(0.001f, 0.010f),
            };
            return CreateLatheMesh(profile, 14, 1f, 1.1f, 1f);
        });

        private static Mesh GetCurvedSaberBladeMesh() => GetOrCreateMesh("saber_blade", () =>
        {
            // 单刃弧形腰刀刃身（脊厚刃薄，带自然弯弧）
            const int segs = 12;
            var verts = new List<Vector3>();
            var tris = new List<int>();

            for (int i = 0; i <= segs; i++)
            {
                float f = (float)i / segs;
                float y = f * 0.74f;
                float curveZ = f * f * 0.11f; // 刀身柔和弧度
                float width = Mathf.Lerp(0.034f, 0.003f, Mathf.Pow(f, 2.4f));
                float spineThick = Mathf.Lerp(0.0065f, 0.0015f, f);

                // 4 顶点菱形/楔形刀刃截面：刃口(+Z)、右侧面、刀背(-Z)、左侧面
                verts.Add(new Vector3(0f, y, curveZ + width * 0.65f));
                verts.Add(new Vector3(spineThick, y, curveZ - width * 0.15f));
                verts.Add(new Vector3(0f, y, curveZ - width * 0.45f));
                verts.Add(new Vector3(-spineThick, y, curveZ - width * 0.15f));
            }

            for (int i = 0; i < segs; i++)
            {
                int row = i * 4;
                int next = (i + 1) * 4;
                for (int k = 0; k < 4; k++)
                {
                    int kn = (k + 1) % 4;
                    tris.Add(row + k); tris.Add(row + kn); tris.Add(next + k);
                    tris.Add(row + kn); tris.Add(next + kn); tris.Add(next + k);
                }
            }

            Mesh m = new Mesh { name = "CurvedSaberBlade" };
            m.SetVertices(verts);
            m.SetTriangles(tris, 0);
            m.RecalculateNormals();
            return m;
        });

        private static Mesh GetArrowheadMesh() => GetOrCreateMesh("arrowhead", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.005f, 0f),
                new Vector2(0.011f, 0.018f),
                new Vector2(0.001f, 0.062f),
            };
            return CreateLatheMesh(profile, 6, 1f, 0.6f, 1f);
        });

        private static Mesh GetArrowFletchingMesh() => GetOrCreateMesh("arrow_fletching", () =>
        {
            var verts = new List<Vector3>();
            var tris = new List<int>();
            for (int f = 0; f < 3; f++)
            {
                float ang = f * 120f * Mathf.Deg2Rad;
                Vector3 dir = new Vector3(Mathf.Cos(ang), 0f, Mathf.Sin(ang));
                int b = verts.Count;
                verts.Add(Vector3.zero);
                verts.Add(dir * 0.020f + new Vector3(0f, 0.015f, 0f));
                verts.Add(dir * 0.018f + new Vector3(0f, 0.095f, 0f));
                verts.Add(new Vector3(0f, 0.11f, 0f));
                tris.Add(b); tris.Add(b + 1); tris.Add(b + 2);
                tris.Add(b); tris.Add(b + 2); tris.Add(b + 3);
            }
            Mesh m = new Mesh { name = "ArrowFletching" };
            m.SetVertices(verts);
            m.SetTriangles(tris, 0);
            m.RecalculateNormals();
            return m;
        });

        private static Mesh GetUnitCylinderMesh() => GetOrCreateMesh("unit_cyl_8", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.5f, -1f),
                new Vector2(0.5f, 1f),
            };
            return CreateLatheMesh(profile, 8, 1f, 1f, 1f);
        });

        private static Mesh GetUnitQuadMesh() => GetOrCreateMesh("unit_quad", () =>
        {
            Mesh m = new Mesh { name = "UnitQuad" };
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
        });

        // ------------------------------------------------------------------
        // 核心程序化几何生成器（Lathe / SculptedPlate / Bishop-Frame Tube）
        // ------------------------------------------------------------------

        public static Mesh CreateLatheMesh(Vector2[] profile, int radialSegments, float xScale, float zScale, float uvVScale)
        {
            int rows = profile.Length;
            int cols = radialSegments + 1;
            var verts = new Vector3[rows * cols];
            var uvs = new Vector2[rows * cols];
            var tris = new int[(rows - 1) * radialSegments * 6];

            float minY = profile[0].y;
            float maxY = profile[rows - 1].y;
            float invH = 1f / Mathf.Max(Mathf.Abs(maxY - minY), 1e-4f);

            for (int r = 0; r < rows; r++)
            {
                float radius = profile[r].x;
                float y = profile[r].y;
                float v = (y - minY) * invH * uvVScale;

                for (int c = 0; c < cols; c++)
                {
                    float u = (float)c / radialSegments;
                    float ang = u * Mathf.PI * 2f;
                    float x = Mathf.Sin(ang) * radius * xScale;
                    float z = Mathf.Cos(ang) * radius * zScale;

                    int idx = r * cols + c;
                    verts[idx] = new Vector3(x, y, z);
                    uvs[idx] = new Vector2(u, v);
                }
            }

            int ti = 0;
            for (int r = 0; r < rows - 1; r++)
            {
                for (int c = 0; c < radialSegments; c++)
                {
                    int a = r * cols + c;
                    int b = a + 1;
                    int d = a + cols;
                    int e = d + 1;

                    tris[ti++] = a;
                    tris[ti++] = b;
                    tris[ti++] = d;

                    tris[ti++] = b;
                    tris[ti++] = e;
                    tris[ti++] = d;
                }
            }

            Mesh mesh = new Mesh();
            mesh.SetVertices(verts);
            mesh.SetUVs(0, uvs);
            mesh.SetTriangles(tris, 0);
            mesh.RecalculateNormals();
            mesh.RecalculateTangents();
            return mesh;
        }

        public static Mesh CreateSculptedPlateMesh(
            float topW, float botW, float height, float thickness, float curveDeg, int segX, int segY)
        {
            var verts = new List<Vector3>();
            var uvs = new List<Vector2>();
            var tris = new List<int>();

            float halfArc = curveDeg * 0.5f * Mathf.Deg2Rad;
            float radius = halfArc > 0.05f ? (topW / (2f * halfArc)) : 2.5f;

            // 外表面与内表面双层建模 + 边缘封口，呈现真实立体甲片厚度
            for (int layer = 0; layer < 2; layer++)
            {
                float rOffset = layer == 0 ? thickness * 0.5f : -thickness * 0.5f;
                for (int iy = 0; iy <= segY; iy++)
                {
                    float fy = (float)iy / segY;
                    float y = -fy * height;
                    float wScale = Mathf.Lerp(1f, botW / Mathf.Max(topW, 1e-3f), fy);
                    float flare = fy * fy * 0.032f;

                    for (int ix = 0; ix <= segX; ix++)
                    {
                        float fx = (float)ix / segX;
                        float ang = (fx - 0.5f) * 2f * halfArc * wScale;
                        float curR = radius + rOffset + flare;
                        float x = Mathf.Sin(ang) * curR;
                        float z = (Mathf.Cos(ang) * curR) - radius;
                        verts.Add(new Vector3(x, y, z));
                        uvs.Add(new Vector2(fx, 1f - fy));
                    }
                }
            }

            int stride = segX + 1;
            int layerSize = (segX + 1) * (segY + 1);

            for (int iy = 0; iy < segY; iy++)
            {
                for (int ix = 0; ix < segX; ix++)
                {
                    int a = iy * stride + ix;
                    int b = a + 1;
                    int c = a + stride;
                    int d = c + 1;

                    // 外面
                    tris.Add(a); tris.Add(c); tris.Add(b);
                    tris.Add(b); tris.Add(c); tris.Add(d);

                    // 里面（反向绕序）
                    int ia = layerSize + a;
                    int ib = layerSize + b;
                    int ic = layerSize + c;
                    int id = layerSize + d;
                    tris.Add(ia); tris.Add(ib); tris.Add(ic);
                    tris.Add(ib); tris.Add(id); tris.Add(ic);
                }
            }

            // 下缘封边
            int botRow = segY * stride;
            for (int ix = 0; ix < segX; ix++)
            {
                int o0 = botRow + ix;
                int o1 = o0 + 1;
                int i0 = layerSize + o0;
                int i1 = layerSize + o1;
                tris.Add(o0); tris.Add(i0); tris.Add(o1);
                tris.Add(o1); tris.Add(i0); tris.Add(i1);
            }

            Mesh mesh = new Mesh();
            mesh.SetVertices(verts);
            mesh.SetUVs(0, uvs);
            mesh.SetTriangles(tris, 0);
            mesh.RecalculateNormals();
            mesh.RecalculateTangents();
            return mesh;
        }

        public static Mesh CreateTubeMesh(Vector3[] points, float[] radii, int radialSegments, bool capEnds)
        {
            int count = points.Length;
            int cols = radialSegments + 1;
            var verts = new List<Vector3>(count * cols + 2);
            var uvs = new List<Vector2>(count * cols + 2);
            var tris = new List<int>((count - 1) * radialSegments * 6 + radialSegments * 6);

            Vector3 prevTangent = (points[1] - points[0]).normalized;
            if (prevTangent.sqrMagnitude < 1e-6f) prevTangent = Vector3.up;
            Vector3 normal = Mathf.Abs(Vector3.Dot(prevTangent, Vector3.right)) < 0.9f
                ? Vector3.Cross(prevTangent, Vector3.right).normalized
                : Vector3.Cross(prevTangent, Vector3.forward).normalized;

            float accumLen = 0f;
            for (int i = 0; i < count; i++)
            {
                if (i > 0) accumLen += Vector3.Distance(points[i], points[i - 1]);

                Vector3 tangent;
                if (i == 0) tangent = (points[1] - points[0]).normalized;
                else if (i == count - 1) tangent = (points[i] - points[i - 1]).normalized;
                else tangent = (points[i + 1] - points[i - 1]).normalized;

                if (tangent.sqrMagnitude < 1e-6f) tangent = prevTangent;
                Quaternion rot = Quaternion.FromToRotation(prevTangent, tangent);
                normal = (rot * normal).normalized;
                Vector3 binormal = Vector3.Cross(tangent, normal).normalized;
                prevTangent = tangent;

                float r = radii[i];
                for (int c = 0; c < cols; c++)
                {
                    float u = (float)c / radialSegments;
                    float ang = u * Mathf.PI * 2f;
                    Vector3 radialDir = Mathf.Cos(ang) * normal + Mathf.Sin(ang) * binormal;
                    verts.Add(points[i] + radialDir * r);
                    uvs.Add(new Vector2(u, accumLen * 2f));
                }
            }

            for (int i = 0; i < count - 1; i++)
            {
                int row = i * cols;
                int next = (i + 1) * cols;
                for (int c = 0; c < radialSegments; c++)
                {
                    int a = row + c;
                    int b = a + 1;
                    int d = next + c;
                    int e = d + 1;

                    tris.Add(a); tris.Add(b); tris.Add(d);
                    tris.Add(b); tris.Add(e); tris.Add(d);
                }
            }

            if (capEnds)
            {
                int startCenter = verts.Count;
                verts.Add(points[0]);
                uvs.Add(new Vector2(0.5f, 0f));
                for (int c = 0; c < radialSegments; c++)
                {
                    tris.Add(startCenter); tris.Add(c + 1); tris.Add(c);
                }

                int endCenter = verts.Count;
                verts.Add(points[count - 1]);
                uvs.Add(new Vector2(0.5f, 1f));
                int lastRow = (count - 1) * cols;
                for (int c = 0; c < radialSegments; c++)
                {
                    tris.Add(endCenter); tris.Add(lastRow + c); tris.Add(lastRow + c + 1);
                }
            }

            Mesh mesh = new Mesh();
            mesh.SetVertices(verts);
            mesh.SetUVs(0, uvs);
            mesh.SetTriangles(tris, 0);
            mesh.RecalculateNormals();
            mesh.RecalculateTangents();
            return mesh;
        }

        // ------------------------------------------------------------------
        // 辅助方法
        // ------------------------------------------------------------------

        private static Mesh GetOrCreateMesh(string key, Func<Mesh> factory)
        {
            if (MeshCache.TryGetValue(key, out Mesh cached) && cached != null)
                return cached;
            Mesh m = factory();
            m.name = "Mesh_" + key;
            MeshCache[key] = m;
            return m;
        }

        private static Transform CreateNode(string name, Transform parent, Vector3 localPos)
        {
            GameObject go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPos;
            return go.transform;
        }

        private static GameObject AttachMesh(
            string name,
            Transform parent,
            Mesh mesh,
            Material material,
            Vector3 localPos,
            Quaternion localRot,
            Vector3 localScale,
            MaterialPropertyBlock propBlock)
        {
            GameObject go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPos;
            go.transform.localRotation = localRot;
            go.transform.localScale = localScale;

            MeshFilter mf = go.AddComponent<MeshFilter>();
            mf.sharedMesh = mesh;

            MeshRenderer mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = material;
            mr.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.On;
            mr.receiveShadows = true;
            if (propBlock != null)
                mr.SetPropertyBlock(propBlock);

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
    }
}
