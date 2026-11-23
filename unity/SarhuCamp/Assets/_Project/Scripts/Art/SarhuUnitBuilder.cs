// ============================================================================
// 模块：SarhuUnitBuilder（M2-Grand 七类骑步兵种雕塑级建模 + 真 3D 雕塑战马 + 刚性骨骼合批与远距动画 LOD）
// 职责：支持明军（长枪/刀牌/鸟铳/辽东骑兵）与后金（弓步/重甲步战/骑兵）共 7 类兵种雕塑建模、
//       真实写实五官面容、两段式四蹄战马与骑手跨坐对接、Resources/Models 热替换与 332 人流畅合批。
// 依据：ADR-020（明长兵无盾；骑兵战马绝无马铠且严禁标关宁铁骑；后金毛缘遮发盔绝无清辫；零废弃 API）。
// ============================================================================
using System;
using System.Collections.Generic;
using SarhuCamp.Core;
using UnityEngine;
using UnityEngine.Rendering;

namespace SarhuCamp.Art
{
    /// <summary>
    /// 萨尔浒全七类步骑士兵骨骼与程序化动作驱动器。
    /// 覆盖全部 10 种 SoldierAnimState（含骑兵 Charge 冲锋奔驰），带远距骨骼降频 LOD 与坡面倒伏贴合。
    /// </summary>
    public class SarhuSoldierRig : MonoBehaviour
    {
        public UnitType UnitType { get; internal set; }
        public int VariantSeed { get; internal set; }
        public bool IsExternalPrefab { get; internal set; }
        public bool IsCavalry { get; internal set; }
        public bool IsBakedSingleMesh { get; internal set; }
        internal MeshFilter BakedMeshFilter;
        internal MeshRenderer BakedMeshRenderer;
        private int _lastBakedPoseIdx = -1;

        // 战马层次骨骼（仅骑兵有效）
        internal Transform HorsePelvis;
        internal Transform HorseNeck;
        internal Transform HorseTail;
        internal Transform HorseLegFL;
        internal Transform HorseKneeFL;
        internal Transform HorseLegFR;
        internal Transform HorseKneeFR;
        internal Transform HorseLegBL;
        internal Transform HorseKneeBL;
        internal Transform HorseLegBR;
        internal Transform HorseKneeBR;

        // 人物层次骨骼 Transform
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
        internal Transform ShieldRoot;
        internal Transform HeavyBladeRoot;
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
        private Vector3 _baseHorsePelvisLocalPos = new Vector3(0f, 1.14f, 0f);
        private float _bowDrawBlend;
        private float _emberBaseScale = 0.038f;

        // 远距骨骼动作降频 LOD 累积器
        private int _lodFrameCounter;
        private float _accumLodDt;

        internal void ConfigureVariation(int seed, float heightScale, bool isCavalry)
        {
            VariantSeed = seed;
            _heightScale = heightScale;
            IsCavalry = isCavalry;
            _phaseOffset = ((seed * 137) % 360) * Mathf.Deg2Rad;
            _deadRollSign = ((seed & 1) == 0) ? 1f : -1f;
            _deadPitchSign = ((seed & 2) == 0) ? 1f : -0.85f;
            _lodFrameCounter = seed & 7;
            if (isCavalry)
                _basePelvisLocalPos = new Vector3(0f, 0.28f, -0.02f); // 挂于 HorsePelvis (y=1.14) -> 跨坐鞍高 1.42m
        }

        public void ApplySnapshot(SoldierSnapshot snap, float dt)
        {
            float safeDt = Mathf.Clamp(dt, 0.0001f, 0.1f);
            float rootDamp = _initializedPose ? 1f - Mathf.Exp(-14f * safeDt) : 1f;

            // 1. 根节点每帧平滑贴地与朝向插值
            float groundY = SarhuTerrainMath.SampleHeight(snap.position.x, snap.position.z);
            Vector3 targetPos = new Vector3(snap.position.x, groundY, snap.position.z);

            if (!_initializedPose)
                transform.position = targetPos;
            else
                transform.position = Vector3.Lerp(transform.position, targetPos, 1f - Mathf.Exp(-18f * safeDt));

            bool isDead = !snap.alive || snap.anim == SoldierAnimState.Dead;
            _currentDeathBlend = Mathf.Lerp(_currentDeathBlend, isDead ? 1f : 0f, _initializedPose ? 1f - Mathf.Exp(-7.0f * safeDt) : 1f);

            Vector3 groundNormal = SarhuTerrainMath.SampleNormal(snap.position.x, snap.position.z);
            Quaternion yawRot = Quaternion.Euler(0f, snap.facing * Mathf.Rad2Deg, 0f);

            if (_currentDeathBlend > 0.01f)
            {
                Quaternion slopeAlign = Quaternion.FromToRotation(Vector3.up, groundNormal);
                Quaternion fallenLocal = IsCavalry
                    ? Quaternion.Euler(0f, 0f, _deadRollSign * 86f) // 骑兵连人带马向一侧顺坡倒伏
                    : Quaternion.Euler(_deadPitchSign > 0f ? 84f : -82f, 0f, _deadRollSign * 14f);
                Quaternion targetDeadRot = slopeAlign * yawRot * fallenLocal;
                Quaternion targetAliveRot = IsCavalry
                    ? Quaternion.Slerp(Quaternion.identity, slopeAlign, 0.55f) * yawRot
                    : yawRot;
                Quaternion finalRot = Quaternion.Slerp(targetAliveRot, targetDeadRot, _currentDeathBlend);
                transform.rotation = _initializedPose ? Quaternion.Slerp(transform.rotation, finalRot, rootDamp) : finalRot;
            }
            else
            {
                Quaternion targetAliveRot = IsCavalry
                    ? Quaternion.Slerp(Quaternion.identity, Quaternion.FromToRotation(Vector3.up, groundNormal), 0.50f) * yawRot
                    : yawRot;
                transform.rotation = _initializedPose ? Quaternion.Slerp(transform.rotation, targetAliveRot, rootDamp) : targetAliveRot;
            }

            if (IsBakedSingleMesh && BakedMeshFilter != null && BakedMeshRenderer != null)
            {
                int poseIdx;
                if (isDead)
                {
                    poseIdx = 0;
                    transform.position = new Vector3(transform.position.x, groundY + (IsCavalry ? 0.14f : 0.08f), transform.position.z);
                }
                else
                {
                    float phaseT = snap.animTime + _phaseOffset;
                    switch (snap.anim)
                    {
                        case SoldierAnimState.Brace:
                            poseIdx = 1;
                            break;
                        case SoldierAnimState.March:
                        case SoldierAnimState.Rout:
                            poseIdx = 2 + (Mathf.FloorToInt(phaseT * 4.5f) & 3);
                            break;
                        case SoldierAnimState.Charge:
                            poseIdx = 6 + (Mathf.FloorToInt(phaseT * 5.5f) & 1);
                            break;
                        case SoldierAnimState.Melee:
                            poseIdx = 8 + (Mathf.FloorToInt(phaseT * 3.8f) & 1);
                            break;
                        case SoldierAnimState.Aim:
                        case SoldierAnimState.Fire:
                            poseIdx = 10;
                            break;
                        case SoldierAnimState.Reload:
                            poseIdx = 11;
                            break;
                        default:
                            poseIdx = 0;
                            break;
                    }
                }

                if (poseIdx != _lastBakedPoseIdx)
                {
                    _lastBakedPoseIdx = poseIdx;
                    SarhuUnitBuilder.AssignBakedPose(UnitType, VariantSeed, poseIdx, BakedMeshFilter, BakedMeshRenderer);
                }
                _initializedPose = true;
                return;
            }

            if (IsExternalPrefab || Pelvis == null)
            {
                if (!isDead)
                {
                    float bob = (snap.anim == SoldierAnimState.March || snap.anim == SoldierAnimState.Charge || snap.anim == SoldierAnimState.Rout)
                        ? Mathf.Abs(Mathf.Sin(snap.animTime * 8.5f + _phaseOffset)) * 0.06f
                        : 0f;
                    transform.position = new Vector3(transform.position.x, groundY + bob, transform.position.z);
                }
                else
                {
                    transform.position = new Vector3(transform.position.x, groundY + (IsCavalry ? 0.34f : 0.14f), transform.position.z);
                }
                _initializedPose = true;
                return;
            }

            // 2. 远距子骨骼动画降频 LOD（首帧强制全算，绝不出现 T-Pose）
            _accumLodDt += safeDt;
            if (_initializedPose)
            {
                Camera cam = Camera.main;
                if (cam != null)
                {
                    float sqrDist = (cam.transform.position - transform.position).sqrMagnitude;
                    int stride = sqrDist > 18225f ? 3 : (sqrDist > 5184f ? 2 : 1); // >135m 每3帧，>72m 每2帧
                    _lodFrameCounter++;
                    if (stride > 1 && (_lodFrameCounter % stride) != 0)
                        return;
                }
            }

            float boneDt = Mathf.Clamp(_accumLodDt, 0.0001f, 0.14f);
            _accumLodDt = 0f;
            float damp = _initializedPose ? 1f - Mathf.Exp(-12f * boneDt) : 1f;

            float speedFactor = snap.speedRatio > 0.05f ? Mathf.Clamp(snap.speedRatio, 0.45f, 1.85f) : 1f;
            float t = snap.animTime + _phaseOffset;
            SoldierAnimState state = isDead ? SoldierAnimState.Dead : snap.anim;

            if (IsCavalry)
                UpdateCavalryRigPose(snap, state, t, speedFactor, damp, isDead);
            else
                UpdateInfantryRigPose(snap, state, t, speedFactor, damp, isDead);

            _initializedPose = true;
        }

        // ------------------------------------------------------------------
        // 骑兵（战马 + 骑手）双骨架协同驱动
        // ------------------------------------------------------------------

        private void UpdateCavalryRigPose(
            SoldierSnapshot snap, SoldierAnimState state, float t, float speedFactor, float damp, bool isDead)
        {
            bool jinCavMelee = UnitType == UnitType.LaterJinCavalry &&
                               (state == SoldierAnimState.Charge || state == SoldierAnimState.Melee || snap.inMelee) && !isDead;
            UpdateWeaponVisibility(state, jinCavMelee, isDead);

            // A. 战马步态与四蹄运动
            Vector3 horseOffset = Vector3.zero;
            Vector3 horseBodyEuler = Vector3.zero;
            Vector3 neckEuler = Vector3.zero;
            Vector3 tailEuler = new Vector3(14f, 0f, 0f);

            float flHip = 0f, flKnee = 0f, frHip = 0f, frKnee = 0f;
            float blHip = 0f, blKnee = 0f, brHip = 0f, brKnee = 0f;

            switch (state)
            {
                case SoldierAnimState.Idle:
                case SoldierAnimState.Brace:
                case SoldierAnimState.Aim:
                case SoldierAnimState.Fire:
                case SoldierAnimState.Reload:
                {
                    float br = Mathf.Sin(t * 1.8f);
                    horseOffset.y = br * 0.012f;
                    neckEuler = new Vector3(4f + br * 3.5f, Mathf.Sin(t * 0.7f) * 6f, 0f);
                    tailEuler = new Vector3(16f, Mathf.Sin(t * 2.1f) * 9f, 0f);
                    break;
                }

                case SoldierAnimState.March:
                {
                    // 战马对角小跑/快步（Trot）
                    float cyc = t * (7.2f * speedFactor);
                    float s1 = Mathf.Sin(cyc);
                    float s2 = -s1;
                    float lift1 = Mathf.Max(0f, Mathf.Cos(cyc));
                    float lift2 = Mathf.Max(0f, -Mathf.Cos(cyc));

                    horseOffset.y = Mathf.Abs(Mathf.Sin(cyc)) * 0.055f - 0.018f;
                    horseBodyEuler = new Vector3(Mathf.Sin(cyc * 2f) * 2.2f, 0f, s1 * 1.8f);
                    neckEuler = new Vector3(8f + Mathf.Cos(cyc * 2f) * 4.5f, 0f, 0f);
                    tailEuler = new Vector3(26f + lift1 * 8f, s1 * 8f, 0f);

                    flHip = s1 * 28f; flKnee = lift1 * 38f;
                    brHip = s1 * 26f; brKnee = -lift1 * 30f;
                    frHip = s2 * 28f; frKnee = lift2 * 38f;
                    blHip = s2 * 26f; blKnee = -lift2 * 30f;
                    break;
                }

                case SoldierAnimState.Charge:
                case SoldierAnimState.Rout:
                {
                    // 高速四蹄腾跃奔驰（Gallop）
                    float rate = state == SoldierAnimState.Charge ? 12.2f : 11.4f;
                    float cyc = t * (rate * Mathf.Max(0.85f, speedFactor));
                    float frontPhase = Mathf.Sin(cyc);
                    float frontLead = Mathf.Sin(cyc + 0.55f);
                    float backPhase = Mathf.Sin(cyc + 2.45f);
                    float backLead = Mathf.Sin(cyc + 3.0f);

                    horseOffset.y = Mathf.Sin(cyc + 0.6f) * 0.11f + 0.02f;
                    horseBodyEuler = new Vector3(Mathf.Cos(cyc) * 9.5f, 0f, Mathf.Sin(cyc) * 2.4f);
                    neckEuler = new Vector3(18f - Mathf.Cos(cyc) * 10f, 0f, 0f);
                    tailEuler = new Vector3(54f + Mathf.Sin(cyc) * 12f, Mathf.Cos(cyc) * 6f, 0f);

                    flHip = frontPhase * 46f - 8f;
                    flKnee = Mathf.Max(0f, Mathf.Cos(cyc)) * 62f;
                    frHip = frontLead * 46f - 8f;
                    frKnee = Mathf.Max(0f, Mathf.Cos(cyc + 0.55f)) * 62f;

                    blHip = backPhase * 44f + 6f;
                    blKnee = -Mathf.Max(0f, -Mathf.Cos(cyc + 2.45f)) * 46f;
                    brHip = backLead * 44f + 6f;
                    brKnee = -Mathf.Max(0f, -Mathf.Cos(cyc + 3.0f)) * 46f;
                    break;
                }

                case SoldierAnimState.Melee:
                {
                    float cyc = t * 5.8f;
                    float rear = Mathf.Max(0f, Mathf.Sin(cyc));
                    horseOffset.y = rear * 0.06f;
                    horseBodyEuler = new Vector3(-rear * 8f, Mathf.Sin(cyc * 0.7f) * 6f, 0f);
                    neckEuler = new Vector3(-6f + rear * 10f, Mathf.Cos(cyc) * 10f, 0f);
                    tailEuler = new Vector3(34f, Mathf.Sin(cyc) * 14f, 0f);

                    flHip = -18f - rear * 20f; flKnee = 28f + rear * 28f;
                    frHip = 12f - rear * 14f; frKnee = 16f + rear * 18f;
                    blHip = 10f; blKnee = -12f;
                    brHip = -8f; brKnee = -10f;
                    break;
                }

                case SoldierAnimState.Dead:
                {
                    horseOffset = new Vector3(0f, -0.78f, 0f);
                    neckEuler = new Vector3(24f, _deadRollSign * 18f, 0f);
                    tailEuler = new Vector3(10f, 0f, 0f);
                    flHip = 26f; flKnee = 36f;
                    frHip = -18f; frKnee = 24f;
                    blHip = 22f; blKnee = -22f;
                    brHip = -14f; brKnee = -18f;
                    break;
                }
            }

            if (HorsePelvis != null)
            {
                Vector3 targetHorsePos = (_baseHorsePelvisLocalPos + horseOffset) * _heightScale;
                HorsePelvis.localPosition = _initializedPose ? Vector3.Lerp(HorsePelvis.localPosition, targetHorsePos, damp) : targetHorsePos;
                HorsePelvis.localRotation = DampRot(HorsePelvis.localRotation, Quaternion.Euler(horseBodyEuler), damp);
            }
            if (HorseNeck != null) HorseNeck.localRotation = DampRot(HorseNeck.localRotation, Quaternion.Euler(neckEuler), damp);
            if (HorseTail != null) HorseTail.localRotation = DampRot(HorseTail.localRotation, Quaternion.Euler(tailEuler), damp);

            SetLeg(HorseLegFL, HorseKneeFL, flHip, flKnee, damp);
            SetLeg(HorseLegFR, HorseKneeFR, frHip, frKnee, damp);
            SetLeg(HorseLegBL, HorseKneeBL, blHip, blKnee, damp);
            SetLeg(HorseLegBR, HorseKneeBR, brHip, brKnee, damp);

            // B. 骑手马背跨坐姿态（大腿自然外展跨鞍、小腿微收踩蹬，上身随马势前倾战斗）
            Vector3 riderPelvisPos = _basePelvisLocalPos;
            Vector3 torsoEuler = new Vector3(6f, 0f, 0f);
            Vector3 headEuler = new Vector3(-4f, 0f, 0f);
            Vector3 lShoulder = new Vector3(-32f, 16f, 12f);
            Vector3 lForearm = new Vector3(-48f, -14f, 0f);
            Vector3 rShoulder = UnitType == UnitType.MingCavalry
                ? new Vector3(-28f, 14f, -24f)
                : new Vector3(-24f, -8f, -14f);
            Vector3 rForearm = UnitType == UnitType.MingCavalry
                ? new Vector3(-42f, 8f, 0f)
                : new Vector3(-52f, 8f, 0f);
            float targetBowDraw = 0f;

            // 骑手双腿跨坐于鞍镫（外展 30° + 前屈 34° + 膝屈 42° 恰好踏镫不穿马腹）
            Vector3 lHipEuler = new Vector3(-34f, -12f, -30f);
            Vector3 lKneeEuler = new Vector3(44f, 0f, 10f);
            Vector3 rHipEuler = new Vector3(-34f, 12f, 30f);
            Vector3 rKneeEuler = new Vector3(44f, 0f, -10f);

            if (state == SoldierAnimState.Charge)
            {
                float cyc = t * 11.5f;
                riderPelvisPos.y += 0.045f + Mathf.Sin(cyc) * 0.025f; // 踩镫微起半悬骑姿
                torsoEuler = new Vector3(22f, -10f, 0f);
                headEuler = new Vector3(-16f, 10f, 0f);
                lShoulder = new Vector3(-42f, 18f, 14f);
                lForearm = new Vector3(-46f, -12f, 0f);

                if (UnitType == UnitType.MingCavalry)
                {
                    // 明军游骑于马体右侧外方挺短枪前指冲锋（绝不穿刺马胸马颈）
                    rShoulder = new Vector3(-42f, 16f, -24f);
                    rForearm = new Vector3(-48f, 8f, 0f);
                }
                else
                {
                    // 后金铁骑拔弯刀高举待劈奔驰
                    rShoulder = new Vector3(-118f + Mathf.Sin(cyc * 0.5f) * 14f, -18f, -26f);
                    rForearm = new Vector3(-28f, 10f, 0f);
                }
            }
            else if (state == SoldierAnimState.Melee)
            {
                float cyc = t * 6.0f;
                float slash = Mathf.Sin(cyc);
                float lunge = Mathf.Max(0f, slash);
                torsoEuler = new Vector3(16f + lunge * 8f, -22f + slash * 38f, slash * 6f);
                headEuler = new Vector3(-10f, 14f - slash * 22f, 0f);

                if (UnitType == UnitType.MingCavalry)
                {
                    rShoulder = new Vector3(-38f - lunge * 28f, 16f, -24f);
                    rForearm = new Vector3(-52f + lunge * 24f, 8f, 0f);
                }
                else
                {
                    rShoulder = new Vector3(-116f + (slash * 0.5f + 0.5f) * 116f, -16f + slash * 32f, -24f);
                    rForearm = new Vector3(-26f - Mathf.Abs(Mathf.Cos(cyc)) * 30f, 10f, 0f);
                }
            }
            else if (UnitType == UnitType.LaterJinCavalry && (state == SoldierAnimState.Aim || state == SoldierAnimState.Fire))
            {
                // 后金游骑马上侧身控弦骑射
                torsoEuler = new Vector3(4f, -44f, 0f);
                headEuler = new Vector3(0f, 44f, 0f);
                lShoulder = new Vector3(-84f, 12f, 58f);
                lForearm = new Vector3(-12f, 0f, 0f);
                rShoulder = new Vector3(-82f, -18f, -58f);
                rForearm = state == SoldierAnimState.Aim ? new Vector3(-104f, 14f, 0f) : new Vector3(-80f, 16f, 0f);
                targetBowDraw = state == SoldierAnimState.Aim ? 1f : 0f;
            }
            else if (state == SoldierAnimState.Rout)
            {
                torsoEuler = new Vector3(26f, Mathf.Sin(t * 4f) * 12f, 0f);
                headEuler = new Vector3(-14f, Mathf.Sin(t * 2.8f) * 34f, 0f);
                rShoulder = new Vector3(-28f, -12f, -20f);
                rForearm = new Vector3(-44f, 0f, 0f);
            }
            else if (state == SoldierAnimState.Dead)
            {
                riderPelvisPos.y -= 0.14f;
                torsoEuler = new Vector3(18f, 12f, _deadRollSign * 22f);
                lHipEuler = new Vector3(-14f, -8f, -24f);
                rHipEuler = new Vector3(-14f, 8f, 24f);
            }

            Pelvis.localPosition = _initializedPose ? Vector3.Lerp(Pelvis.localPosition, riderPelvisPos, damp) : riderPelvisPos;
            Pelvis.localRotation = DampRot(Pelvis.localRotation, Quaternion.identity, damp);
            Torso.localRotation = DampRot(Torso.localRotation, Quaternion.Euler(torsoEuler), damp);
            Head.localRotation = DampRot(Head.localRotation, Quaternion.Euler(headEuler), damp);

            LeftShoulder.localRotation = DampRot(LeftShoulder.localRotation, Quaternion.Euler(lShoulder), damp);
            LeftForearm.localRotation = DampRot(LeftForearm.localRotation, Quaternion.Euler(lForearm), damp);
            RightShoulder.localRotation = DampRot(RightShoulder.localRotation, Quaternion.Euler(rShoulder), damp);
            RightForearm.localRotation = DampRot(RightForearm.localRotation, Quaternion.Euler(rForearm), damp);

            LeftHip.localRotation = DampRot(LeftHip.localRotation, Quaternion.Euler(lHipEuler), damp);
            LeftKnee.localRotation = DampRot(LeftKnee.localRotation, Quaternion.Euler(lKneeEuler), damp);
            RightHip.localRotation = DampRot(RightHip.localRotation, Quaternion.Euler(rHipEuler), damp);
            RightKnee.localRotation = DampRot(RightKnee.localRotation, Quaternion.Euler(rKneeEuler), damp);

            // 骑手甲裙自然向两侧垂铺于鞍面，绝不穿插马背
            if (SkirtFront != null) SkirtFront.localRotation = DampRot(SkirtFront.localRotation, Quaternion.Euler(-28f, 0f, 0f), damp);
            if (SkirtBack != null) SkirtBack.localRotation = DampRot(SkirtBack.localRotation, Quaternion.Euler(26f, 0f, 0f), damp);
            if (SkirtLeft != null) SkirtLeft.localRotation = DampRot(SkirtLeft.localRotation, Quaternion.Euler(0f, 0f, -24f), damp);
            if (SkirtRight != null) SkirtRight.localRotation = DampRot(SkirtRight.localRotation, Quaternion.Euler(0f, 0f, 24f), damp);

            UpdateWeaponsAndEmber(state, t, 0f, damp, isDead);
            UpdateBowString(targetBowDraw, damp, state == SoldierAnimState.Aim && !jinCavMelee);
        }

        // ------------------------------------------------------------------
        // 步兵（长枪 / 刀牌 / 鸟铳 / 弓步 / 重甲步战）全 10 态动作驱动
        // ------------------------------------------------------------------

        private void UpdateInfantryRigPose(
            SoldierSnapshot snap, SoldierAnimState state, float t, float speedFactor, float damp, bool isDead)
        {
            bool jinArcherMelee = UnitType == UnitType.LaterJinArcher &&
                                  (state == SoldierAnimState.Melee || state == SoldierAnimState.Charge || snap.inMelee) && !isDead;
            UpdateWeaponVisibility(state, jinArcherMelee, isDead);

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

            switch (state)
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
                case SoldierAnimState.Charge:
                {
                    bool charging = state == SoldierAnimState.Charge;
                    float rate = (charging ? 9.6f : 6.8f) * speedFactor;
                    float cycle = t * rate;
                    float swing = Mathf.Sin(cycle);
                    float liftL = Mathf.Max(0f, Mathf.Cos(cycle));
                    float liftR = Mathf.Max(0f, -Mathf.Cos(cycle));

                    pelvisOffset.y = Mathf.Abs(Mathf.Cos(cycle)) * (charging ? 0.062f : 0.042f) - 0.018f;
                    pelvisEuler = new Vector3(charging ? 12f : 4f, -swing * 6f, swing * 2.5f);
                    torsoEuler = new Vector3(charging ? 16f : 6f, swing * 7f, -swing * 2.0f);
                    headEuler = new Vector3(charging ? -10f : -4f, -swing * 3f, 0f);

                    float hipAmp = charging ? 42f : 31f;
                    float kneeAmp = charging ? 54f : 38f;
                    lHipEuler = new Vector3(swing * hipAmp, 0f, 0f);
                    lKneeEuler = new Vector3(liftL * kneeAmp + 6f, 0f, 0f);
                    rHipEuler = new Vector3(-swing * hipAmp, 0f, 0f);
                    rKneeEuler = new Vector3(liftR * kneeAmp + 6f, 0f, 0f);

                    ApplyMarchWeaponStance(swing, charging, ref lShoulderEuler, ref lForearmEuler, ref rShoulderEuler, ref rForearmEuler);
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

                    if (UnitType == UnitType.MingShieldGuard)
                    {
                        // 刀牌手低蹲左臂顶盾护阵，右手弯刀向右侧外蓄势（绝不横穿左胸圆盾）
                        lShoulderEuler = new Vector3(-68f, 36f, 14f);
                        lForearmEuler = new Vector3(-56f, -14f, 0f);
                        rShoulderEuler = new Vector3(-12f, 22f, 14f);
                        rForearmEuler = new Vector3(-48f, 18f, -12f);
                    }
                    else if (UnitType == UnitType.LaterJinHeavyMelee)
                    {
                        // 重甲步战双手横架 2m 重战刀稳阵
                        rShoulderEuler = new Vector3(-46f, -16f, -18f);
                        rForearmEuler = new Vector3(-68f, 12f, 0f);
                        lShoulderEuler = new Vector3(-64f, 34f, 12f);
                        lForearmEuler = new Vector3(-58f, -16f, 0f);
                    }
                    else if (UnitType == UnitType.MingSpearman)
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
                    float cyc = t * (UnitType == UnitType.LaterJinHeavyMelee ? 4.6f : 5.6f);
                    float strike = Mathf.Sin(cyc);
                    float windup = Mathf.Cos(cyc);
                    float lunge = Mathf.Max(0f, strike);

                    pelvisOffset = new Vector3(0f, -0.09f, lunge * 0.09f);
                    lHipEuler = new Vector3(-24f - lunge * 16f, -6f, 4f);
                    lKneeEuler = new Vector3(32f + lunge * 14f, 0f, 0f);
                    rHipEuler = new Vector3(20f + lunge * 14f, 12f, -5f);
                    rKneeEuler = new Vector3(24f, 0f, 0f);

                    if (UnitType == UnitType.MingSpearman)
                    {
                        torsoEuler = new Vector3(14f + lunge * 8f, -18f + strike * 26f, 0f);
                        headEuler = new Vector3(-12f, 12f - strike * 16f, 0f);
                        rShoulderEuler = new Vector3(-28f - lunge * 36f, -14f + lunge * 18f, -18f);
                        rForearmEuler = new Vector3(-76f + lunge * 48f, 10f, 0f);
                        lShoulderEuler = new Vector3(-52f - lunge * 24f, 20f - lunge * 10f, 12f);
                        lForearmEuler = new Vector3(-58f + lunge * 34f, -8f, 0f);
                    }
                    else if (UnitType == UnitType.MingShieldGuard)
                    {
                        // 刀牌手左臂顶圆藤牌前撞护胸，右手弯腰刀疾劈
                        torsoEuler = new Vector3(14f + lunge * 6f, -20f + strike * 36f, strike * 5f);
                        headEuler = new Vector3(-10f, 14f - strike * 22f, 0f);
                        lShoulderEuler = new Vector3(-72f - lunge * 10f, 48f - lunge * 14f, 16f);
                        lForearmEuler = new Vector3(-58f, -14f, 0f);
                        rShoulderEuler = new Vector3(-114f + (strike * 0.5f + 0.5f) * 110f, -18f + strike * 32f, -24f + windup * 16f);
                        rForearmEuler = new Vector3(-24f - Mathf.Abs(windup) * 32f, 10f, 0f);
                    }
                    else if (UnitType == UnitType.LaterJinHeavyMelee)
                    {
                        // 后金重甲步战先锋双手挥舞 2m 长柄重战刀霸气力劈
                        torsoEuler = new Vector3(14f + lunge * 10f, -34f + strike * 56f, strike * 8f);
                        headEuler = new Vector3(-10f, 22f - strike * 34f, 0f);
                        rShoulderEuler = new Vector3(-124f + (strike * 0.5f + 0.5f) * 116f, -22f + strike * 38f, -22f);
                        rForearmEuler = new Vector3(-28f - Mathf.Abs(windup) * 26f, 12f, 0f);
                        lShoulderEuler = new Vector3(-104f + (strike * 0.5f + 0.5f) * 96f, 32f + strike * 22f, 16f);
                        lForearmEuler = new Vector3(-42f - Mathf.Abs(windup) * 20f, -12f, 0f);
                    }
                    else if (UnitType == UnitType.LaterJinArcher)
                    {
                        torsoEuler = new Vector3(12f + lunge * 6f, -26f + strike * 42f, strike * 7f);
                        headEuler = new Vector3(-10f, 18f - strike * 28f, 0f);
                        rShoulderEuler = new Vector3(-118f + (strike * 0.5f + 0.5f) * 112f, -18f + strike * 34f, -26f + windup * 16f);
                        rForearmEuler = new Vector3(-24f - Mathf.Abs(windup) * 32f, 12f, 0f);
                        lShoulderEuler = new Vector3(-28f + strike * 18f, 18f, 22f);
                        lForearmEuler = new Vector3(-54f, 10f, 0f);
                    }
                    else
                    {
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
                        pelvisEuler = new Vector3(0f, -58f, 0f);
                        torsoEuler = new Vector3(2f, -18f, steady * 0.6f);
                        headEuler = new Vector3(0f, 72f, 0f);
                        lShoulderEuler = new Vector3(-86f + steady, 8f, 68f);
                        lForearmEuler = new Vector3(-10f, 0f, 0f);
                        rShoulderEuler = new Vector3(-84f, -16f, -62f);
                        rForearmEuler = new Vector3(-104f, 14f, 0f);
                        targetBowDraw = 1f;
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
                        torsoEuler = new Vector3(12f, -8f, 0f);
                        headEuler = new Vector3(18f, 6f, 0f);
                        lShoulderEuler = new Vector3(-34f, 18f, 12f);
                        lForearmEuler = new Vector3(-56f, -10f, 0f);
                        rShoulderEuler = new Vector3(-48f + work * 18f, 12f, -12f);
                        rForearmEuler = new Vector3(-68f - work * 24f, 18f, 0f);
                    }
                    else if (UnitType == UnitType.LaterJinArcher)
                    {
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

            float frontLift = Mathf.Max(0f, Mathf.Max(-lHipEuler.x, -rHipEuler.x)) * 0.52f + 4f;
            float backLift = Mathf.Max(0f, Mathf.Max(lHipEuler.x, rHipEuler.x)) * 0.48f + 4f;
            float sideFlare = Mathf.Clamp((Mathf.Abs(lHipEuler.x) + Mathf.Abs(rHipEuler.x)) * 0.14f, 4f, 16f);

            if (SkirtFront != null) SkirtFront.localRotation = DampRot(SkirtFront.localRotation, Quaternion.Euler(-frontLift, 0f, 0f), damp);
            if (SkirtBack != null) SkirtBack.localRotation = DampRot(SkirtBack.localRotation, Quaternion.Euler(backLift, 0f, 0f), damp);
            if (SkirtLeft != null) SkirtLeft.localRotation = DampRot(SkirtLeft.localRotation, Quaternion.Euler(0f, 0f, -sideFlare), damp);
            if (SkirtRight != null) SkirtRight.localRotation = DampRot(SkirtRight.localRotation, Quaternion.Euler(0f, 0f, sideFlare), damp);

            UpdateWeaponsAndEmber(state, t, emberFlare, damp, isDead);
            UpdateBowString(targetBowDraw, damp, state == SoldierAnimState.Aim && !jinArcherMelee);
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
            else if (UnitType == UnitType.MingShieldGuard)
            {
                lShoulder = new Vector3(-42f, 26f, 14f);
                lForearm = new Vector3(-52f, -10f, 0f);
                rShoulder = new Vector3(-10f + breath * 1.5f, 18f, 12f);
                rForearm = new Vector3(-38f, 14f, -10f);
            }
            else if (UnitType == UnitType.LaterJinHeavyMelee)
            {
                torsoEuler.y = -10f;
                rShoulder = new Vector3(-32f + breath * 1.5f, -12f, -14f);
                rForearm = new Vector3(-60f, 10f, 0f);
                lShoulder = new Vector3(-46f, 28f, 12f);
                lForearm = new Vector3(-54f, -14f, 0f);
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
            float swing, bool charging,
            ref Vector3 lShoulder, ref Vector3 lForearm,
            ref Vector3 rShoulder, ref Vector3 rForearm)
        {
            if (UnitType == UnitType.MingSpearman)
            {
                rShoulder = new Vector3((charging ? -44f : -34f) + swing * 6f, -6f, -10f);
                rForearm = new Vector3(-64f, 4f, 0f);
                lShoulder = new Vector3(charging ? -52f : -swing * 26f, charging ? 18f : 4f, 10f);
                lForearm = new Vector3(-38f - Mathf.Max(0f, -swing) * 14f, 0f, 0f);
            }
            else if (UnitType == UnitType.MingShieldGuard)
            {
                lShoulder = new Vector3(charging ? -66f : -46f, charging ? 36f : 28f, 14f);
                lForearm = new Vector3(-56f, -12f, 0f);
                rShoulder = new Vector3((charging ? -28f : -12f) + swing * 16f, 20f, 14f);
                rForearm = new Vector3(-44f, 16f, -10f);
            }
            else if (UnitType == UnitType.LaterJinHeavyMelee)
            {
                rShoulder = new Vector3((charging ? -54f : -38f) + swing * 6f, -14f, -14f);
                rForearm = new Vector3(-64f, 10f, 0f);
                lShoulder = new Vector3((charging ? -66f : -50f) - swing * 5f, 30f, 12f);
                lForearm = new Vector3(-56f, -14f, 0f);
            }
            else if (UnitType == UnitType.MingMatchlock)
            {
                rShoulder = new Vector3(-44f + swing * 5f, -10f, -10f);
                rForearm = new Vector3(-68f, 12f, 0f);
                lShoulder = new Vector3(-48f - swing * 4f, 24f, 10f);
                lForearm = new Vector3(-50f, -10f, 0f);
            }
            else
            {
                lShoulder = new Vector3(-24f - swing * 12f, 10f, 14f);
                lForearm = new Vector3(-40f, 0f, 0f);
                rShoulder = new Vector3(swing * 26f, -6f, -12f);
                rForearm = new Vector3(-30f - Mathf.Max(0f, swing) * 16f, 0f, 0f);
            }
        }

        private void UpdateWeaponVisibility(SoldierAnimState anim, bool meleeWeaponActive, bool isDead)
        {
            if (UnitType == UnitType.LaterJinArcher || UnitType == UnitType.LaterJinCavalry)
            {
                if (BowInHand != null) BowInHand.gameObject.SetActive(!meleeWeaponActive);
                if (BowStowed != null) BowStowed.gameObject.SetActive(meleeWeaponActive);
                if (SaberDrawn != null) SaberDrawn.gameObject.SetActive(meleeWeaponActive);
                if (SaberHiltInScabbard != null) SaberHiltInScabbard.gameObject.SetActive(!meleeWeaponActive);
                if (NockedArrow != null) NockedArrow.gameObject.SetActive(!meleeWeaponActive && !isDead && anim == SoldierAnimState.Aim);
            }
        }

        private void UpdateWeaponsAndEmber(SoldierAnimState anim, float t, float emberFlare, float damp, bool isDead)
        {
            if (SpearRoot != null)
            {
                Quaternion targetSpearRot;
                Vector3 targetSpearPos;
                if (UnitType == UnitType.MingCavalry)
                {
                    // 骑兵短枪置于马鞍右侧外侧：左手法则下配合右臂(-70°X)，旋转 +122°~+144° 使枪尖(+Y)斜指前上方，枪尾高悬于马臀右侧外，绝不穿马胸！
                    if (anim == SoldierAnimState.Charge || anim == SoldierAnimState.Melee)
                    {
                        targetSpearRot = Quaternion.Euler(144f, 6f, -8f);
                        targetSpearPos = new Vector3(0.08f, -0.18f, 0.24f);
                    }
                    else
                    {
                        targetSpearRot = Quaternion.Euler(116f, 8f, -10f);
                        targetSpearPos = new Vector3(0.08f, -0.22f, 0.16f);
                    }
                }
                else if (anim == SoldierAnimState.Brace || anim == SoldierAnimState.Melee || anim == SoldierAnimState.Charge)
                {
                    targetSpearRot = Quaternion.Euler(80f, 0f, 0f);
                    targetSpearPos = new Vector3(0f, -0.04f, 0.20f);
                }
                else if (anim == SoldierAnimState.March)
                {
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
                    targetSpearRot = Quaternion.Euler(8f, 0f, 3f);
                    targetSpearPos = new Vector3(0f, -0.02f, 0.07f);
                }
                SpearRoot.localRotation = DampRot(SpearRoot.localRotation, targetSpearRot, damp);
                SpearRoot.localPosition = _initializedPose ? Vector3.Lerp(SpearRoot.localPosition, targetSpearPos, damp) : targetSpearPos;
            }

            if (HeavyBladeRoot != null)
            {
                Quaternion targetRot = (anim == SoldierAnimState.Brace || anim == SoldierAnimState.Melee || anim == SoldierAnimState.Charge)
                    ? Quaternion.Euler(74f, -10f, 8f)
                    : Quaternion.Euler(36f, -14f, 12f);
                HeavyBladeRoot.localRotation = DampRot(HeavyBladeRoot.localRotation, targetRot, damp);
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
                    if (Camera.main != null) MatchEmber.rotation = Camera.main.transform.rotation;
                }
            }
        }

        private void UpdateBowString(float targetDraw, float damp, bool showArrow)
        {
            if (BowStringUpper == null || BowStringLower == null || BowUpperTip == null || BowLowerTip == null)
                return;

            _bowDrawBlend = Mathf.Lerp(_bowDrawBlend, targetDraw, damp);
            Vector3 upTip = BowUpperTip.localPosition;
            Vector3 loTip = BowLowerTip.localPosition;
            Vector3 braceMid = (upTip + loTip) * 0.5f;
            Vector3 nockPos = braceMid + new Vector3(0f, 0f, -0.34f * _bowDrawBlend);

            OrientCylinderBetween(BowStringUpper, upTip, nockPos, 0.0038f);
            OrientCylinderBetween(BowStringLower, loTip, nockPos, 0.0038f);

            if (NockedArrow != null && showArrow)
                NockedArrow.localPosition = nockPos + new Vector3(0f, 0f, 0.36f);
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

        private void SetLeg(Transform upper, Transform lower, float hipX, float kneeX, float damp)
        {
            if (upper != null) upper.localRotation = DampRot(upper.localRotation, Quaternion.Euler(hipX, 0f, 0f), damp);
            if (lower != null) lower.localRotation = DampRot(lower.localRotation, Quaternion.Euler(kneeX, 0f, 0f), damp);
        }

        private Quaternion DampRot(Quaternion current, Quaternion target, float damp)
        {
            return _initializedPose ? Quaternion.Slerp(current, target, damp) : target;
        }
    }

    /// <summary>
    /// 萨尔浒七类骑步兵种雕塑级建模与刚性骨骼合批工厂（ADR-020 / M2-Grand）。
    /// 支持 Resources/Models/{UnitType} 热替换；无外部模型时使用多子网格刚性骨骼合批构建，
    /// 显著降低 332 人同场时的 Renderer 数量与 DrawCall，同时保持极高近景审模雕塑精度。
    /// </summary>
    public static class SarhuUnitBuilder
    {
        private sealed class CombinedBoneAsset
        {
            public Mesh Mesh;
            public Material[] Materials;
        }

        private struct BonePartSpec
        {
            public Mesh Mesh;
            public Material Material;
            public Vector3 LocalPos;
            public Quaternion LocalRot;
            public Vector3 LocalScale;

            public BonePartSpec(Mesh mesh, Material material, Vector3 pos, Quaternion rot, Vector3 scale)
            {
                Mesh = mesh;
                Material = material;
                LocalPos = pos;
                LocalRot = rot;
                LocalScale = scale;
            }
        }

        private static readonly Dictionary<string, Mesh> MeshCache = new Dictionary<string, Mesh>(96);
        private static readonly Dictionary<string, CombinedBoneAsset> CombinedBoneCache = new Dictionary<string, CombinedBoneAsset>(96);

        // 2400+ 人同屏 GPU 硬件实例化（DrawMeshInstanced）3D 雕塑姿态烘焙库：
        // 维度：[7 UnitTypes, 4 CoatVariants, 12 Poses]
        private const int PoseCount = 12;
        private static CombinedBoneAsset[,,] _poseLibrary;
        private static List<Matrix4x4>[,,] _poseMatrixBuckets;
        private static readonly Matrix4x4[] _instancedBatchBuffer = new Matrix4x4[1023];
        private static bool _isBakingPrototype;

        internal static void AssignBakedPose(UnitType unitType, int variantSeed, int poseIdx, MeshFilter mf, MeshRenderer mr)
        {
            EnsurePoseBakedLibrary();
            int uIdx = Mathf.Clamp((int)unitType, 0, 6);
            int coatIdx = SarhuUnitRules.IsCavalry(unitType) ? (Mathf.Abs(variantSeed) & 3) : 0;
            int pIdx = Mathf.Clamp(poseIdx, 0, PoseCount - 1);
            CombinedBoneAsset asset = _poseLibrary[uIdx, coatIdx, pIdx];
            if (asset != null && asset.Mesh != null)
            {
                mf.sharedMesh = asset.Mesh;
                mr.sharedMaterials = asset.Materials;
            }
        }

        public static void ClearCache()
        {
            if (_poseLibrary != null)
            {
                for (int u = 0; u < 7; u++)
                {
                    for (int c = 0; c < 4; c++)
                    {
                        for (int p = 0; p < PoseCount; p++)
                        {
                            var asset = _poseLibrary[u, c, p];
                            if (asset != null && asset.Mesh != null)
                                UnityEngine.Object.Destroy(asset.Mesh);
                            _poseLibrary[u, c, p] = null;
                        }
                    }
                }
                _poseLibrary = null;
            }

            foreach (var kv in CombinedBoneCache)
            {
                if (kv.Value != null && kv.Value.Mesh != null)
                    UnityEngine.Object.Destroy(kv.Value.Mesh);
            }
            CombinedBoneCache.Clear();

            foreach (var kv in MeshCache)
            {
                if (kv.Value != null)
                    UnityEngine.Object.Destroy(kv.Value);
            }
            MeshCache.Clear();
        }

        // ==================================================================
        // 2400+ 人同屏高分段 3D 雕塑姿态烘焙与 Graphics.DrawMeshInstanced 渲染器
        // ==================================================================

        public static void EnsurePoseBakedLibrary()
        {
            if (_poseLibrary != null) return;
            _poseLibrary = new CombinedBoneAsset[7, 4, PoseCount];
            _poseMatrixBuckets = new List<Matrix4x4>[7, 4, PoseCount];

            GameObject tempHolder = new GameObject("__PoseBakeTempHolder");
            tempHolder.hideFlags = HideFlags.HideAndDontSave;

            _isBakingPrototype = true;
            try
            {
                for (int u = 0; u < 7; u++)
                {
                    UnitType ut = (UnitType)u;
                    bool isCav = SarhuUnitRules.IsCavalry(ut);
                    int coatCount = isCav ? 4 : 1;

                    for (int c = 0; c < coatCount; c++)
                    {
                        SarhuSoldierRig proto = CreateSoldier(ut, c, tempHolder.transform);
                        proto.transform.localPosition = Vector3.zero;
                        proto.transform.localRotation = Quaternion.identity;

                        for (int p = 0; p < PoseCount; p++)
                        {
                            _poseMatrixBuckets[u, c, p] = new List<Matrix4x4>(128);
                            SoldierSnapshot poseSnap = BuildCanonicalPoseSnapshot(ut, p);
                            proto.ApplySnapshot(poseSnap, 10.0f);
                            proto.transform.localPosition = Vector3.zero;
                            proto.transform.localRotation = Quaternion.identity;

                            _poseLibrary[u, c, p] = BakeRigCurrentPose(proto, $"BakedPose_{ut}_c{c}_p{p}");
                        }

                        UnityEngine.Object.DestroyImmediate(proto.gameObject);
                    }
                }
            }
            finally
            {
                _isBakingPrototype = false;
                UnityEngine.Object.DestroyImmediate(tempHolder);
            }
        }

        private static SoldierSnapshot BuildCanonicalPoseSnapshot(UnitType ut, int poseIdx)
        {
            var snap = new SoldierSnapshot
            {
                id = "bake",
                unitType = ut,
                position = Vector3.zero,
                facing = 0f,
                alive = true,
                hpRatio = 1f,
                speedRatio = 1f,
                inMelee = false
            };

            switch (poseIdx)
            {
                case 0: // Idle
                    snap.anim = SoldierAnimState.Idle;
                    snap.animTime = 0f;
                    snap.speedRatio = 0f;
                    break;
                case 1: // Brace
                    snap.anim = SoldierAnimState.Brace;
                    snap.animTime = 0.2f;
                    snap.speedRatio = 0f;
                    break;
                case 2: // March phase 0
                case 3: // March phase 1
                case 4: // March phase 2
                case 5: // March phase 3
                    snap.anim = SoldierAnimState.March;
                    snap.animTime = (poseIdx - 2) * 0.23f;
                    snap.speedRatio = 1.0f;
                    break;
                case 6: // Charge phase 0
                case 7: // Charge phase 1
                    snap.anim = SoldierAnimState.Charge;
                    snap.animTime = (poseIdx - 6) * 0.30f;
                    snap.speedRatio = 1.25f;
                    snap.inMelee = true;
                    break;
                case 8: // Melee strike
                case 9: // Melee windup
                    snap.anim = SoldierAnimState.Melee;
                    snap.animTime = (poseIdx == 8) ? 0.26f : 0.82f;
                    snap.speedRatio = 0.2f;
                    snap.inMelee = true;
                    break;
                case 10: // Aim / Fire
                    snap.anim = SoldierAnimState.Aim;
                    snap.animTime = 0.2f;
                    snap.speedRatio = 0f;
                    break;
                default: // 11: Reload
                    snap.anim = SoldierAnimState.Reload;
                    snap.animTime = 0.35f;
                    snap.speedRatio = 0f;
                    break;
            }
            return snap;
        }

        private static CombinedBoneAsset BakeRigCurrentPose(SarhuSoldierRig rig, string meshName)
        {
            var matOrder = new List<Material>(10);
            var matIndexMap = new Dictionary<Material, int>(10);
            var allVerts = new List<Vector3>(1536);
            var allNormals = new List<Vector3>(1536);
            var allUvs = new List<Vector2>(1536);
            var subTris = new List<List<int>>(10);

            Matrix4x4 worldToRoot = rig.transform.worldToLocalMatrix;
            MeshFilter[] filters = rig.GetComponentsInChildren<MeshFilter>(false);

            for (int f = 0; f < filters.Length; f++)
            {
                MeshFilter mf = filters[f];
                if (mf == null || mf.sharedMesh == null) continue;
                MeshRenderer mr = mf.GetComponent<MeshRenderer>();
                if (mr == null || !mr.enabled) continue;

                Mesh srcMesh = mf.sharedMesh;
                Material[] mats = mr.sharedMaterials;
                if (mats == null || mats.Length == 0) continue;

                Matrix4x4 toRoot = worldToRoot * mf.transform.localToWorldMatrix;
                Vector3[] sVerts = srcMesh.vertices;
                Vector3[] sNorms = srcMesh.normals;
                Vector2[] sUvs = srcMesh.uv;
                bool hasNorm = sNorms != null && sNorms.Length == sVerts.Length;
                bool hasUv = sUvs != null && sUvs.Length == sVerts.Length;

                int subCount = Mathf.Min(srcMesh.subMeshCount, mats.Length);
                for (int s = 0; s < subCount; s++)
                {
                    Material mat = mats[s];
                    if (mat == null) continue;
                    mat.enableInstancing = true;

                    if (!matIndexMap.TryGetValue(mat, out int subIdx))
                    {
                        subIdx = matOrder.Count;
                        matOrder.Add(mat);
                        matIndexMap[mat] = subIdx;
                        subTris.Add(new List<int>(512));
                    }

                    int vOffset = allVerts.Count;
                    for (int v = 0; v < sVerts.Length; v++)
                    {
                        allVerts.Add(toRoot.MultiplyPoint3x4(sVerts[v]));
                        allNormals.Add(hasNorm ? toRoot.MultiplyVector(sNorms[v]).normalized : Vector3.up);
                        allUvs.Add(hasUv ? sUvs[v] : Vector2.zero);
                    }

                    int[] tris = srcMesh.GetTriangles(s);
                    List<int> dstTris = subTris[subIdx];
                    for (int t = 0; t < tris.Length; t++)
                    {
                        dstTris.Add(vOffset + tris[t]);
                    }
                }
            }

            Mesh combined = new Mesh { name = meshName };
            if (allVerts.Count > 65000) combined.indexFormat = IndexFormat.UInt32;
            combined.SetVertices(allVerts);
            combined.SetNormals(allNormals);
            combined.SetUVs(0, allUvs);
            combined.subMeshCount = matOrder.Count;
            for (int s = 0; s < matOrder.Count; s++)
            {
                combined.SetTriangles(subTris[s], s);
            }
            combined.RecalculateTangents();
            combined.RecalculateBounds();

            return new CombinedBoneAsset
            {
                Mesh = combined,
                Materials = matOrder.ToArray()
            };
        }

        /// <summary>
        /// 每帧以 Graphics.DrawMeshInstanced 硬件实例化绘制全场 2,400+ 名 3D 雕塑步骑兵员（零 GameObject 开销）。
        /// </summary>
        public static void RenderInstancedArmy(IReadOnlyList<SoldierSnapshot> soldiers)
        {
            if (soldiers == null || soldiers.Count == 0) return;
            EnsurePoseBakedLibrary();

            for (int u = 0; u < 7; u++)
            {
                int coatCount = SarhuUnitRules.IsCavalry((UnitType)u) ? 4 : 1;
                for (int c = 0; c < coatCount; c++)
                {
                    for (int p = 0; p < PoseCount; p++)
                    {
                        _poseMatrixBuckets[u, c, p].Clear();
                    }
                }
            }

            for (int i = 0; i < soldiers.Count; i++)
            {
                SoldierSnapshot s = soldiers[i];
                int uIdx = (int)s.unitType;
                if (uIdx < 0 || uIdx >= 7) continue;

                bool isCav = SarhuUnitRules.IsCavalry(s.unitType);
                int hash = (int)(((uint)i * 2654435761u) & 0x7FFFFFFFu);
                int coatIdx = isCav ? (hash & 3) : 0;

                float groundY = s.position.y > -40f
                    ? s.position.y
                    : SarhuTerrainMath.SampleHeight(s.position.x, s.position.z);
                Vector3 pos = new Vector3(s.position.x, groundY, s.position.z);
                Quaternion yawRot = Quaternion.Euler(0f, s.facing * Mathf.Rad2Deg, 0f);
                Quaternion finalRot;
                int poseIdx;

                bool isDead = !s.alive || s.anim == SoldierAnimState.Dead;
                if (isDead)
                {
                    float rollSign = ((hash & 1) == 0) ? 1f : -1f;
                    float pitchSign = ((hash & 2) == 0) ? 84f : -82f;
                    Quaternion fallen = isCav
                        ? Quaternion.Euler(0f, 0f, rollSign * 86f)
                        : Quaternion.Euler(pitchSign, 0f, rollSign * 14f);
                    finalRot = yawRot * fallen;
                    pos.y += isCav ? 0.14f : 0.08f;
                    poseIdx = 0;
                }
                else
                {
                    finalRot = yawRot;
                    float phaseT = s.animTime + (hash % 29) * 0.037f;
                    switch (s.anim)
                    {
                        case SoldierAnimState.Brace:
                            poseIdx = 1;
                            break;
                        case SoldierAnimState.March:
                        case SoldierAnimState.Rout:
                            poseIdx = 2 + (Mathf.FloorToInt(phaseT * 4.5f) & 3);
                            break;
                        case SoldierAnimState.Charge:
                            poseIdx = 6 + (Mathf.FloorToInt(phaseT * 5.5f) & 1);
                            break;
                        case SoldierAnimState.Melee:
                            poseIdx = 8 + (Mathf.FloorToInt(phaseT * 3.8f) & 1);
                            break;
                        case SoldierAnimState.Aim:
                        case SoldierAnimState.Fire:
                            poseIdx = 10;
                            break;
                        case SoldierAnimState.Reload:
                            poseIdx = 11;
                            break;
                        default:
                            poseIdx = 0;
                            break;
                    }
                }

                float scaleVar = 0.96f + ((hash % 17) * 0.005f);
                Matrix4x4 trs = Matrix4x4.TRS(pos, finalRot, new Vector3(scaleVar, scaleVar, scaleVar));
                _poseMatrixBuckets[uIdx, coatIdx, poseIdx].Add(trs);
            }

            // 提交 GPU 硬件实例化批次（每批最多 1023 个实例）
            for (int u = 0; u < 7; u++)
            {
                int coatCount = SarhuUnitRules.IsCavalry((UnitType)u) ? 4 : 1;
                for (int c = 0; c < coatCount; c++)
                {
                    for (int p = 0; p < PoseCount; p++)
                    {
                        List<Matrix4x4> list = _poseMatrixBuckets[u, c, p];
                        int total = list.Count;
                        if (total == 0) continue;

                        CombinedBoneAsset asset = _poseLibrary[u, c, p];
                        if (asset == null || asset.Mesh == null || asset.Materials == null) continue;

                        int subCount = Mathf.Min(asset.Mesh.subMeshCount, asset.Materials.Length);
                        int offset = 0;
                        while (offset < total)
                        {
                            int count = Mathf.Min(1023, total - offset);
                            for (int k = 0; k < count; k++)
                            {
                                _instancedBatchBuffer[k] = list[offset + k];
                            }

                            for (int sub = 0; sub < subCount; sub++)
                            {
                                Material mat = asset.Materials[sub];
                                if (mat == null) continue;
                                Graphics.DrawMeshInstanced(
                                    asset.Mesh,
                                    sub,
                                    mat,
                                    _instancedBatchBuffer,
                                    count,
                                    null,
                                    sub == 0 ? ShadowCastingMode.On : ShadowCastingMode.Off,
                                    true);
                            }

                            offset += count;
                        }
                    }
                }
            }
        }

        public static SarhuSoldierRig CreateSoldier(UnitType unitType, int variantSeed, Transform parent)
        {
            bool isCavalry = SarhuUnitRules.IsCavalry(unitType);

            // 1. 优先支持外部高精度 Prefab/FBX/GLB 热替换：Assets/Resources/Models/{UnitType}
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
                extRig.ConfigureVariation(variantSeed, 1f, isCavalry);
                return extRig;
            }

            // 2. 运行时 2400+ 人同屏模式：使用单节点姿态烘焙高分段 3D 雕塑网格（1 GameObject + 1 MeshRenderer/人，零子骨骼层级开销！）
            if (!_isBakingPrototype)
            {
                EnsurePoseBakedLibrary();
                GameObject bakedRoot = new GameObject($"Soldier_{unitType}_{variantSeed}");
                if (parent != null) bakedRoot.transform.SetParent(parent, false);

                float hScale = 0.965f + Hash01(variantSeed, 11) * 0.075f;
                float wScale = 0.97f + Hash01(variantSeed, 23) * 0.06f;
                bakedRoot.transform.localScale = new Vector3(wScale, hScale, wScale);

                MeshFilter mf = bakedRoot.AddComponent<MeshFilter>();
                MeshRenderer mr = bakedRoot.AddComponent<MeshRenderer>();
                mr.shadowCastingMode = ShadowCastingMode.On;
                mr.receiveShadows = true;

                SarhuSoldierRig bakedRig = bakedRoot.AddComponent<SarhuSoldierRig>();
                bakedRig.UnitType = unitType;
                bakedRig.IsExternalPrefab = false;
                bakedRig.IsBakedSingleMesh = true;
                bakedRig.BakedMeshFilter = mf;
                bakedRig.BakedMeshRenderer = mr;
                bakedRig.ConfigureVariation(variantSeed, hScale, isCavalry);
                AssignBakedPose(unitType, variantSeed, 0, mf, mr);
                return bakedRig;
            }

            // 2. 构建雕塑级程序化骑/步分件士兵（刚性骨骼自动合批，绝不染色覆盖多材质！）
            GameObject root = new GameObject($"Soldier_{unitType}_{variantSeed}");
            if (parent != null) root.transform.SetParent(parent, false);

            SarhuSoldierRig rig = root.AddComponent<SarhuSoldierRig>();
            rig.UnitType = unitType;
            rig.IsExternalPrefab = false;

            float heightScale = 0.965f + Hash01(variantSeed, 11) * 0.075f;
            float widthScale = 0.97f + Hash01(variantSeed, 23) * 0.06f;
            rig.ConfigureVariation(variantSeed, heightScale, isCavalry);

            Transform riderParent = root.transform;
            Vector3 pelvisInitPos = new Vector3(0f, 0.90f * heightScale, 0f);

            // 若为骑兵，先建 3D 雕塑无铠战马，并将骑手骨架直接挂于 HorsePelvis 鞍座之上
            if (isCavalry)
            {
                int coatVariant = Mathf.Abs(variantSeed) % 4;
                BuildWarhorse(rig, root.transform, unitType, coatVariant, heightScale);
                riderParent = rig.HorsePelvis;
                pelvisInitPos = new Vector3(0f, 0.28f, -0.02f);
            }

            Transform pelvis = CreateNode("Pelvis", riderParent, pelvisInitPos);
            pelvis.localScale = isCavalry ? new Vector3(widthScale, 1f, widthScale) : new Vector3(widthScale, heightScale, widthScale);
            rig.Pelvis = pelvis;

            Transform torso = CreateNode("Torso", pelvis, new Vector3(0f, 0.04f, 0f));
            rig.Torso = torso;

            // 选择各兵种历史材质组合
            GetUnitMaterials(unitType, out Material primaryArmorMat, out Material skirtArmorMat, out Material sleeveClothMat, out Material trousersMat);

            // A. 躯干骨骼合批（胸甲 + 护领 + 腰带 + 铜扣 + 腰布 + 贴身斜挎/箭囊/刀鞘）
            AttachCombinedBone("TorsoMerged", torso, BuildTorsoCombinedAsset(unitType, primaryArmorMat));

            // 4 片可摆动曲面甲裙
            float skirtH = unitType == UnitType.MingMatchlock ? 0.36f : (unitType == UnitType.LaterJinHeavyMelee ? 0.46f : 0.42f);
            Mesh frontBackSkirt = GetSkirtPlateMesh(0.24f, 0.32f, skirtH, 0.022f, 54f);
            Mesh sideSkirt = GetSkirtPlateMesh(0.18f, 0.25f, skirtH * 0.94f, 0.020f, 44f);

            rig.SkirtFront = CreateNode("SkirtFront", torso, new Vector3(0f, 0.01f, 0.132f));
            AttachSingleMesh("SkirtFrontMesh", rig.SkirtFront, frontBackSkirt, skirtArmorMat, Vector3.zero, Quaternion.identity, Vector3.one);

            rig.SkirtBack = CreateNode("SkirtBack", torso, new Vector3(0f, 0.01f, -0.132f));
            AttachSingleMesh("SkirtBackMesh", rig.SkirtBack, frontBackSkirt, skirtArmorMat, Vector3.zero, Quaternion.Euler(0f, 180f, 0f), Vector3.one);

            rig.SkirtLeft = CreateNode("SkirtLeft", torso, new Vector3(-0.168f, 0.01f, 0f));
            AttachSingleMesh("SkirtLeftMesh", rig.SkirtLeft, sideSkirt, skirtArmorMat, Vector3.zero, Quaternion.Euler(0f, -90f, 0f), Vector3.one);

            rig.SkirtRight = CreateNode("SkirtRight", torso, new Vector3(0.168f, 0.01f, 0f));
            AttachSingleMesh("SkirtRightMesh", rig.SkirtRight, sideSkirt, skirtArmorMat, Vector3.zero, Quaternion.Euler(0f, 90f, 0f), Vector3.one);

            // B. 头部 + 写实五官面容 + 兵种专属头盔合批（1 个 Renderer！）
            Transform head = CreateNode("Head", torso, new Vector3(0f, 0.56f, 0.01f));
            rig.Head = head;
            AttachCombinedBone("HeadHelmetMerged", head, BuildHeadCombinedAsset(unitType));

            // C. 双臂（肩甲+上臂合批 1 个 Renderer；前臂+护腕+手掌/火绳合批 1 个 Renderer）
            rig.LeftShoulder = CreateNode("LeftShoulder", torso, new Vector3(-0.228f, 0.44f, 0f));
            rig.LeftForearm = BuildCombinedArm(rig.LeftShoulder, true, unitType, primaryArmorMat, sleeveClothMat);

            rig.RightShoulder = CreateNode("RightShoulder", torso, new Vector3(0.228f, 0.44f, 0f));
            rig.RightForearm = BuildCombinedArm(rig.RightShoulder, false, unitType, primaryArmorMat, sleeveClothMat);

            // D. 双腿（大腿 1 个 Renderer；小腿绑腿/高靴 + 足弓战靴合批 1 个 Renderer）
            rig.LeftHip = CreateNode("LeftHip", pelvis, new Vector3(-0.105f, -0.02f, 0f));
            rig.LeftKnee = BuildCombinedLeg(rig.LeftHip, unitType, trousersMat);

            rig.RightHip = CreateNode("RightHip", pelvis, new Vector3(0.105f, -0.02f, 0f));
            rig.RightKnee = BuildCombinedLeg(rig.RightHip, unitType, trousersMat);

            // E. 兵种专属动态手持兵器与独立显隐件
            BuildUnitWeapons(rig, torso, unitType);

            return rig;
        }

        private static void GetUnitMaterials(
            UnitType unitType,
            out Material primaryArmorMat,
            out Material skirtArmorMat,
            out Material sleeveClothMat,
            out Material trousersMat)
        {
            switch (unitType)
            {
                case UnitType.MingSpearman:
                case UnitType.MingShieldGuard:
                case UnitType.MingCavalry:
                    primaryArmorMat = SarhuTextureFactory.GetMingArmorMaterial();
                    skirtArmorMat = SarhuTextureFactory.GetMingArmorSkirtMaterial();
                    sleeveClothMat = SarhuTextureFactory.GetMingClothMaterial();
                    trousersMat = SarhuTextureFactory.GetLeatherMaterial();
                    break;
                case UnitType.MingMatchlock:
                    primaryArmorMat = SarhuTextureFactory.GetMingClothMaterial();
                    skirtArmorMat = SarhuTextureFactory.GetMingClothDoubleSidedMaterial();
                    sleeveClothMat = SarhuTextureFactory.GetMingClothMaterial();
                    trousersMat = SarhuTextureFactory.GetLeatherMaterial();
                    break;
                case UnitType.LaterJinHeavyMelee:
                    primaryArmorMat = SarhuTextureFactory.GetJinHeavyArmorMaterial();
                    skirtArmorMat = SarhuTextureFactory.GetJinHeavyArmorSkirtMaterial();
                    sleeveClothMat = SarhuTextureFactory.GetJinClothMaterial();
                    trousersMat = SarhuTextureFactory.GetJinClothMaterial();
                    break;
                default: // LaterJinArcher / LaterJinCavalry
                    primaryArmorMat = SarhuTextureFactory.GetJinArmorMaterial();
                    skirtArmorMat = SarhuTextureFactory.GetJinArmorSkirtMaterial();
                    sleeveClothMat = SarhuTextureFactory.GetJinClothMaterial();
                    trousersMat = SarhuTextureFactory.GetJinClothMaterial();
                    break;
            }
        }

        // ------------------------------------------------------------------
        // 真 3D 雕塑战马建造器（严禁马铠，4 种毛色，四蹄精确落于 local y = 0）
        // ------------------------------------------------------------------

        private static void BuildWarhorse(
            SarhuSoldierRig rig, Transform root, UnitType unitType, int coatVariant, float scale)
        {
            bool isMing = SarhuUnitRules.IsMing(unitType);
            Material coatMat = SarhuTextureFactory.GetHorseCoatMaterial(coatVariant);
            Material maneMat = SarhuTextureFactory.GetHorseManeMaterial();
            Material hoofMat = SarhuTextureFactory.GetHorseHoofMaterial();
            Material leatherMat = SarhuTextureFactory.GetLeatherMaterial();
            Material ironMat = SarhuTextureFactory.GetDarkIronMaterial();
            Material blanketMat = isMing
                ? SarhuTextureFactory.GetMingClothDoubleSidedMaterial()
                : SarhuTextureFactory.GetJinArmorSkirtMaterial();

            Transform horsePelvis = CreateNode("HorsePelvis", root, new Vector3(0f, 1.14f * scale, 0f));
            horsePelvis.localScale = new Vector3(scale, scale, scale);
            rig.HorsePelvis = horsePelvis;

            // 1. 马躯干 + 鞍垫 + 皮鞍 + 肚带 + 马镫带与铁镫 合批为单个多材质 Renderer！
            string bodyKey = $"horse_body_{(isMing ? "ming" : "jin")}_v{coatVariant}";
            CombinedBoneAsset bodyAsset = GetOrCreateCombinedBone(bodyKey, () =>
            {
                var parts = new List<BonePartSpec>
                {
                    // 高分段雕塑马躯干（前胸饱满、中背微凹受鞍、后臀浑圆有力）
                    new BonePartSpec(GetHorseBarrelMesh(), coatMat, Vector3.zero, Quaternion.Euler(90f, 0f, 0f), Vector3.one),
                    // 阵营鞍垫（明暗红 / 后金靛青，贴合马背无穿模）
                    new BonePartSpec(GetHorseSaddleBlanketMesh(), blanketMat, new Vector3(0f, 0.27f, -0.02f), Quaternion.identity, Vector3.one),
                    // 皮革马鞍与前后鞍桥
                    new BonePartSpec(GetHorseSaddleMesh(), leatherMat, new Vector3(0f, 0.30f, -0.02f), Quaternion.identity, Vector3.one),
                    // 绕腹皮肚带
                    new BonePartSpec(GetHorseGirthMesh(), leatherMat, new Vector3(0f, 0.02f, 0.14f), Quaternion.Euler(90f, 0f, 0f), Vector3.one),
                    // 左右垂下镫皮带 + 锻铁马镫
                    new BonePartSpec(GetSpearShaftMesh(0.62f, 0.012f, 0.012f), leatherMat, new Vector3(-0.34f, -0.34f, 0.04f), Quaternion.Euler(0f, 0f, -8f), Vector3.one),
                    new BonePartSpec(GetSpearShaftMesh(0.62f, 0.012f, 0.012f), leatherMat, new Vector3( 0.34f, -0.34f, 0.04f), Quaternion.Euler(0f, 0f,  8f), Vector3.one),
                    new BonePartSpec(GetHorseStirrupMesh(), ironMat, new Vector3(-0.37f, -0.37f, 0.04f), Quaternion.identity, Vector3.one),
                    new BonePartSpec(GetHorseStirrupMesh(), ironMat, new Vector3( 0.37f, -0.37f, 0.04f), Quaternion.identity, Vector3.one),
                    // 皮革胸带与尻带（普通实战马具，绝非马铠！）
                    new BonePartSpec(GetHorseBreastStrapMesh(), leatherMat, new Vector3(0f, 0.08f, 0.68f), Quaternion.identity, Vector3.one),
                };
                return CombineBoneSubMeshes("HorseBody_" + bodyKey, parts);
            });
            AttachCombinedBone("HorseBodyMerged", horsePelvis, bodyAsset);

            // 2. 弯曲马颈 + 雕塑马头/口鼻 + 双尖耳 + 鬃毛 + 缰绳笼头 合批
            Transform horseNeck = CreateNode("HorseNeck", horsePelvis, new Vector3(0f, 0.22f, 0.62f));
            rig.HorseNeck = horseNeck;
            string neckKey = $"horse_neck_v{coatVariant}";
            CombinedBoneAsset neckAsset = GetOrCreateCombinedBone(neckKey, () =>
            {
                var parts = new List<BonePartSpec>
                {
                    new BonePartSpec(GetHorseNeckMesh(), coatMat, Vector3.zero, Quaternion.identity, Vector3.one),
                    new BonePartSpec(GetHorseHeadMesh(), coatMat, new Vector3(0f, 0.56f, 0.30f), Quaternion.Euler(44f, 0f, 0f), Vector3.one),
                    new BonePartSpec(GetHorseEarMesh(), coatMat, new Vector3(-0.075f, 0.72f, 0.27f), Quaternion.Euler(14f, 0f, 14f), Vector3.one),
                    new BonePartSpec(GetHorseEarMesh(), coatMat, new Vector3( 0.075f, 0.72f, 0.27f), Quaternion.Euler(14f, 0f, -14f), Vector3.one),
                    new BonePartSpec(GetHorseManeMesh(), maneMat, new Vector3(0f, 0.04f, -0.02f), Quaternion.identity, Vector3.one),
                    // 笼头皮环与连向骑手左手的皮革缰绳
                    new BonePartSpec(GetBandRingMesh(0.085f, 0.025f), leatherMat, new Vector3(0f, 0.42f, 0.44f), Quaternion.Euler(134f, 0f, 0f), Vector3.one),
                    new BonePartSpec(GetHorseReinsMesh(), leatherMat, Vector3.zero, Quaternion.identity, Vector3.one),
                };
                return CombineBoneSubMeshes("HorseNeck_" + neckKey, parts);
            });
            AttachCombinedBone("HorseNeckHeadMerged", horseNeck, neckAsset);

            // 3. 飘逸马尾
            Transform horseTail = CreateNode("HorseTail", horsePelvis, new Vector3(0f, 0.14f, -0.78f));
            rig.HorseTail = horseTail;
            AttachSingleMesh("HorseTailMesh", horseTail, GetHorseTailMesh(), maneMat, Vector3.zero, Quaternion.identity, Vector3.one);

            // 4. 四条两段式可摆动马腿（站立时马蹄底精确落于 root y = 0.00m！）
            CombinedBoneAsset lowerLegAsset = GetOrCreateCombinedBone("horse_lower_leg_v" + coatVariant, () =>
            {
                var parts = new List<BonePartSpec>
                {
                    new BonePartSpec(GetHorseLowerLegMesh(), coatMat, Vector3.zero, Quaternion.identity, Vector3.one),
                    new BonePartSpec(GetHorseHoofMesh(), hoofMat, new Vector3(0f, -0.56f, 0.01f), Quaternion.identity, Vector3.one),
                };
                return CombineBoneSubMeshes("HorseLowerLeg_" + coatVariant, parts);
            });

            Mesh frontUpperMesh = GetHorseFrontUpperLegMesh();
            Mesh backUpperMesh = GetHorseBackUpperLegMesh();

            rig.HorseLegFL = CreateNode("HorseLegFL", horsePelvis, new Vector3(-0.22f, -0.06f, 0.56f));
            AttachSingleMesh("FL_Upper", rig.HorseLegFL, frontUpperMesh, coatMat, Vector3.zero, Quaternion.identity, Vector3.one);
            rig.HorseKneeFL = CreateNode("HorseKneeFL", rig.HorseLegFL, new Vector3(0f, -0.52f, 0f));
            AttachCombinedBone("FL_Lower", rig.HorseKneeFL, lowerLegAsset);

            rig.HorseLegFR = CreateNode("HorseLegFR", horsePelvis, new Vector3(0.22f, -0.06f, 0.56f));
            AttachSingleMesh("FR_Upper", rig.HorseLegFR, frontUpperMesh, coatMat, Vector3.zero, Quaternion.identity, Vector3.one);
            rig.HorseKneeFR = CreateNode("HorseKneeFR", rig.HorseLegFR, new Vector3(0f, -0.52f, 0f));
            AttachCombinedBone("FR_Lower", rig.HorseKneeFR, lowerLegAsset);

            rig.HorseLegBL = CreateNode("HorseLegBL", horsePelvis, new Vector3(-0.23f, -0.04f, -0.56f));
            AttachSingleMesh("BL_Upper", rig.HorseLegBL, backUpperMesh, coatMat, Vector3.zero, Quaternion.identity, Vector3.one);
            rig.HorseKneeBL = CreateNode("HorseKneeBL", rig.HorseLegBL, new Vector3(0f, -0.54f, 0f));
            AttachCombinedBone("BL_Lower", rig.HorseKneeBL, lowerLegAsset);

            rig.HorseLegBR = CreateNode("HorseLegBR", horsePelvis, new Vector3(0.23f, -0.04f, -0.56f));
            AttachSingleMesh("BR_Upper", rig.HorseLegBR, backUpperMesh, coatMat, Vector3.zero, Quaternion.identity, Vector3.one);
            rig.HorseKneeBR = CreateNode("HorseKneeBR", rig.HorseLegBR, new Vector3(0f, -0.54f, 0f));
            AttachCombinedBone("BR_Lower", rig.HorseKneeBR, lowerLegAsset);
        }

        // ------------------------------------------------------------------
        // 人物刚性骨骼合批资产（Torso / Head / Arm / Leg）
        // ------------------------------------------------------------------

        private static CombinedBoneAsset BuildTorsoCombinedAsset(UnitType unitType, Material primaryArmorMat)
        {
            return GetOrCreateCombinedBone("torso_bone_" + unitType, () =>
            {
                bool isMing = SarhuUnitRules.IsMing(unitType);
                Material leather = SarhuTextureFactory.GetLeatherMaterial();
                Material brass = SarhuTextureFactory.GetBrassMaterial();
                Material iron = SarhuTextureFactory.GetDarkIronMaterial();

                var parts = new List<BonePartSpec>
                {
                    new BonePartSpec(GetTorsoMesh(unitType), primaryArmorMat, Vector3.zero, Quaternion.identity, Vector3.one),
                    new BonePartSpec(GetCollarMesh(), (unitType == UnitType.MingSpearman || unitType == UnitType.LaterJinHeavyMelee) ? iron : primaryArmorMat, new Vector3(0f, 0.50f, 0f), Quaternion.identity, Vector3.one),
                    new BonePartSpec(GetWaistBeltMesh(), leather, new Vector3(0f, 0.03f, 0f), Quaternion.identity, Vector3.one),
                    new BonePartSpec(GetBuckleMesh(), brass, new Vector3(0f, 0.03f, 0.145f), Quaternion.identity, Vector3.one),
                };

                if (isMing)
                {
                    parts.Add(new BonePartSpec(GetWaistSashMesh(), SarhuTextureFactory.GetMingTasselMaterial(), new Vector3(0f, 0.055f, 0f), Quaternion.identity, Vector3.one));
                }

                if (unitType == UnitType.MingSpearman)
                {
                    parts.Add(new BonePartSpec(GetPouchMesh(0.095f, 0.11f, 0.055f), leather, new Vector3(0.165f, -0.02f, 0.085f), Quaternion.Euler(0f, 32f, 0f), Vector3.one));
                }
                else if (unitType == UnitType.MingShieldGuard || unitType == UnitType.MingCavalry)
                {
                    // 左腰挂弯刀空鞘
                    parts.Add(new BonePartSpec(GetCurvedScabbardMesh(), leather, new Vector3(-0.188f, -0.03f, -0.02f), Quaternion.Euler(42f, -12f, 14f), Vector3.one));
                    parts.Add(new BonePartSpec(GetBandRingMesh(0.018f, 0.035f), brass, new Vector3(-0.188f, -0.05f, -0.02f), Quaternion.Euler(42f, -12f, 14f), Vector3.one));
                }
                else if (unitType == UnitType.MingMatchlock)
                {
                    parts.Add(new BonePartSpec(GetFormFitBandolierMesh(), leather, Vector3.zero, Quaternion.identity, Vector3.one));
                    parts.Add(new BonePartSpec(GetPowderFlaskMesh(), SarhuTextureFactory.GetWoodPolishedMaterial(), new Vector3(0.178f, -0.04f, 0.055f), Quaternion.Euler(8f, 20f, -12f), Vector3.one));
                    parts.Add(new BonePartSpec(GetHelmetFinialMesh(0.032f), brass, new Vector3(0.190f, 0.055f, 0.062f), Quaternion.Euler(8f, 20f, -12f), Vector3.one));
                    parts.Add(new BonePartSpec(GetPouchMesh(0.088f, 0.10f, 0.052f), leather, new Vector3(0.145f, -0.035f, 0.125f), Quaternion.Euler(0f, 52f, 0f), Vector3.one));
                }
                else if (unitType == UnitType.LaterJinArcher || unitType == UnitType.LaterJinCavalry)
                {
                    // 右侧皮革箭囊 + 5 支可见羽箭合并至躯干骨骼
                    Quaternion qRot = Quaternion.Euler(26f, 16f, -14f);
                    Vector3 qPos = new Vector3(0.185f, -0.05f, -0.035f);
                    parts.Add(new BonePartSpec(GetQuiverMesh(), leather, qPos, qRot, Vector3.one));
                    Material shaftMat = SarhuTextureFactory.GetSpearShaftMaterial();
                    Material fletchMat = SarhuTextureFactory.GetFletchingMaterial();
                    for (int i = 0; i < 5; i++)
                    {
                        float ang = i * 1.25f;
                        Vector3 localOff = new Vector3(Mathf.Cos(ang) * 0.024f, 0.18f + (i % 2) * 0.02f, Mathf.Sin(ang) * 0.020f);
                        parts.Add(new BonePartSpec(GetSpearShaftMesh(0.30f, 0.004f, 0.004f), shaftMat, qPos + qRot * localOff, qRot, Vector3.one));
                        parts.Add(new BonePartSpec(GetArrowFletchingMesh(), fletchMat, qPos + qRot * (localOff + new Vector3(0f, 0.25f, 0f)), qRot * Quaternion.Euler(0f, i * 47f, 0f), Vector3.one));
                    }

                    // 左侧弯刀刀鞘本体（刀柄另挂独立子物体以随拔刀切换显隐）
                    Quaternion sRot = Quaternion.Euler(42f, -12f, 14f);
                    Vector3 sPos = new Vector3(-0.188f, -0.03f, -0.02f);
                    parts.Add(new BonePartSpec(GetCurvedScabbardMesh(), leather, sPos, sRot, Vector3.one));
                    parts.Add(new BonePartSpec(GetBandRingMesh(0.018f, 0.035f), brass, sPos + sRot * new Vector3(0f, -0.02f, 0f), sRot, Vector3.one));
                }
                else if (unitType == UnitType.LaterJinHeavyMelee)
                {
                    // 重甲步战胸护心镜铁盘 + 腰间重革护带
                    parts.Add(new BonePartSpec(GetSaberGuardMesh(), iron, new Vector3(0f, 0.30f, 0.148f), Quaternion.Euler(90f, 0f, 0f), new Vector3(2.3f, 1.4f, 2.3f)));
                }

                return CombineBoneSubMeshes("Torso_" + unitType, parts);
            });
        }

        private static CombinedBoneAsset BuildHeadCombinedAsset(UnitType unitType)
        {
            return GetOrCreateCombinedBone("head_bone_" + unitType, () =>
            {
                Material faceMat = SarhuTextureFactory.GetSoldierFaceMaterial();
                Material skinMat = SarhuTextureFactory.GetSkinMaterial();
                Material ironMat = SarhuTextureFactory.GetDarkIronMaterial();
                Material brassMat = SarhuTextureFactory.GetBrassMaterial();

                var parts = new List<BonePartSpec>
                {
                    // 颈部 + 带前向写实五官贴图的立体头颅 + 立体鼻梁
                    new BonePartSpec(GetNeckMesh(), skinMat, new Vector3(0f, -0.03f, 0f), Quaternion.identity, Vector3.one),
                    new BonePartSpec(GetHeadMeshWithFaceUV(), faceMat, new Vector3(0f, 0.095f, 0f), Quaternion.identity, Vector3.one),
                    new BonePartSpec(GetNoseMesh(), skinMat, new Vector3(0f, 0.096f, 0.107f), Quaternion.identity, Vector3.one),
                };

                if (unitType == UnitType.MingMatchlock)
                {
                    // 宽檐明式铁笠盔 + 红缨
                    parts.Add(new BonePartSpec(GetMingStrawIronHatMesh(), ironMat, new Vector3(0f, 0.145f, 0f), Quaternion.identity, Vector3.one));
                    parts.Add(new BonePartSpec(GetHelmetFinialMesh(0.055f), brassMat, new Vector3(0f, 0.268f, 0f), Quaternion.identity, Vector3.one));
                    parts.Add(new BonePartSpec(GetTasselConeMesh(0.055f, 0.065f), SarhuTextureFactory.GetMingTasselMaterial(), new Vector3(0f, 0.255f, 0f), Quaternion.identity, Vector3.one));
                }
                else if (SarhuUnitRules.IsMing(unitType))
                {
                    // 明军长枪/刀牌/辽东骑兵：明式铁盔 + 上翘眉庇 + 暗朱红布面护颈
                    parts.Add(new BonePartSpec(GetMingIronHelmetMesh(), ironMat, new Vector3(0f, 0.115f, -0.005f), Quaternion.identity, Vector3.one));
                    parts.Add(new BonePartSpec(GetHelmetVisorMesh(), ironMat, new Vector3(0f, 0.145f, 0.098f), Quaternion.Euler(-16f, 0f, 0f), Vector3.one));
                    parts.Add(new BonePartSpec(GetHelmetFinialMesh(0.085f), brassMat, new Vector3(0f, 0.255f, -0.005f), Quaternion.identity, Vector3.one));
                    parts.Add(new BonePartSpec(GetHelmetNeckGuardMesh(0.16f, 225f), SarhuTextureFactory.GetMingArmorSkirtMaterial(), new Vector3(0f, 0.125f, -0.01f), Quaternion.identity, Vector3.one));
                }
                else
                {
                    // 后金全兵种（弓步/重甲步战/骑兵）：圆顶铁盔 + 厚实毛缘护耳护颈完全遮蔽发式（绝无清辫！）
                    Material guardMat = unitType == UnitType.LaterJinHeavyMelee
                        ? SarhuTextureFactory.GetJinHeavyArmorSkirtMaterial()
                        : SarhuTextureFactory.GetJinArmorSkirtMaterial();
                    Material furMat = SarhuTextureFactory.GetJinFurMaterial();

                    parts.Add(new BonePartSpec(GetJinDomeHelmetMesh(), ironMat, new Vector3(0f, 0.115f, -0.004f), Quaternion.identity, Vector3.one));
                    parts.Add(new BonePartSpec(GetHelmetFinialMesh(0.095f), ironMat, new Vector3(0f, 0.270f, -0.004f), Quaternion.identity, Vector3.one));
                    parts.Add(new BonePartSpec(GetHelmetFurRimMesh(), furMat, new Vector3(0f, 0.125f, -0.004f), Quaternion.identity, Vector3.one));
                    parts.Add(new BonePartSpec(GetHelmetNeckGuardMesh(0.18f, 260f), guardMat, new Vector3(0f, 0.122f, -0.006f), Quaternion.identity, Vector3.one));
                    parts.Add(new BonePartSpec(GetFurFlapTrimMesh(), furMat, new Vector3(-0.112f, 0.06f, 0.025f), Quaternion.Euler(0f, -20f, 8f), Vector3.one));
                    parts.Add(new BonePartSpec(GetFurFlapTrimMesh(), furMat, new Vector3( 0.112f, 0.06f, 0.025f), Quaternion.Euler(0f,  20f, -8f), Vector3.one));
                }

                return CombineBoneSubMeshes("Head_" + unitType, parts);
            });
        }

        private static Transform BuildCombinedArm(
            Transform shoulder, bool isLeft, UnitType unitType, Material armorMat, Material sleeveMat)
        {
            float sign = isLeft ? -1f : 1f;
            string side = isLeft ? "L" : "R";

            CombinedBoneAsset upperAsset = GetOrCreateCombinedBone($"arm_upper_{unitType}_{side}", () =>
            {
                var parts = new List<BonePartSpec>
                {
                    new BonePartSpec(GetUpperArmMesh(), sleeveMat, Vector3.zero, Quaternion.identity, Vector3.one),
                };
                if (unitType != UnitType.MingMatchlock)
                {
                    Vector3 pScale = unitType == UnitType.LaterJinHeavyMelee ? new Vector3(1.14f, 1.12f, 1.14f) : Vector3.one;
                    parts.Add(new BonePartSpec(
                        GetPauldronMesh(), armorMat,
                        new Vector3(sign * 0.012f, 0.035f, 0f),
                        Quaternion.Euler(0f, isLeft ? -90f : 90f, sign * 12f),
                        pScale));
                }
                return CombineBoneSubMeshes($"UpperArm_{unitType}_{side}", parts);
            });
            AttachCombinedBone("UpperArmMerged", shoulder, upperAsset);

            Transform forearm = CreateNode(isLeft ? "LeftForearm" : "RightForearm", shoulder, new Vector3(0f, -0.285f, 0f));

            CombinedBoneAsset foreAsset = GetOrCreateCombinedBone($"arm_fore_{unitType}_{side}", () =>
            {
                Material bracerMat = (unitType == UnitType.MingSpearman || unitType == UnitType.LaterJinHeavyMelee || unitType == UnitType.MingShieldGuard)
                    ? SarhuTextureFactory.GetDarkIronMaterial()
                    : SarhuTextureFactory.GetLeatherMaterial();

                var parts = new List<BonePartSpec>
                {
                    new BonePartSpec(GetForearmMesh(), sleeveMat, Vector3.zero, Quaternion.identity, Vector3.one),
                    new BonePartSpec(GetBracerMesh(), bracerMat, new Vector3(0f, -0.145f, 0f), Quaternion.identity, Vector3.one),
                    new BonePartSpec(GetHandMesh(), SarhuTextureFactory.GetSkinMaterial(), new Vector3(0f, -0.275f, 0.01f), Quaternion.identity, Vector3.one),
                };
                if (isLeft && unitType == UnitType.MingMatchlock)
                {
                    parts.Add(new BonePartSpec(GetMatchcordHelixMesh(), SarhuTextureFactory.GetRopeMaterial(), new Vector3(0f, -0.14f, 0f), Quaternion.identity, Vector3.one));
                }
                return CombineBoneSubMeshes($"Forearm_{unitType}_{side}", parts);
            });
            AttachCombinedBone("ForearmMerged", forearm, foreAsset);

            return forearm;
        }

        private static Transform BuildCombinedLeg(Transform hip, UnitType unitType, Material trousersMat)
        {
            AttachSingleMesh("Thigh", hip, GetThighMesh(), trousersMat, Vector3.zero, Quaternion.identity, Vector3.one);

            Transform knee = CreateNode("Knee", hip, new Vector3(0f, -0.42f, 0f));
            bool highBoot = !SarhuUnitRules.IsMing(unitType) || unitType == UnitType.MingCavalry;

            CombinedBoneAsset shinAsset = GetOrCreateCombinedBone(highBoot ? "shin_highboot" : "shin_puttee_boot", () =>
            {
                Material shinMat = highBoot ? SarhuTextureFactory.GetLeatherMaterial() : SarhuTextureFactory.GetCanvasTentMaterial();
                var parts = new List<BonePartSpec>
                {
                    new BonePartSpec(GetShinMesh(highBoot), shinMat, Vector3.zero, Quaternion.identity, Vector3.one),
                    new BonePartSpec(GetBootMesh(), SarhuTextureFactory.GetLeatherMaterial(), new Vector3(0f, -0.46f, 0.01f), Quaternion.identity, Vector3.one),
                };
                return CombineBoneSubMeshes(highBoot ? "ShinHighBoot" : "ShinPutteeBoot", parts);
            });
            AttachCombinedBone("ShinBootMerged", knee, shinAsset);
            return knee;
        }

        // ------------------------------------------------------------------
        // 七兵种武器装配（手持武器全部合批为极少 Renderer）
        // ------------------------------------------------------------------

        private static void BuildUnitWeapons(SarhuSoldierRig rig, Transform torso, UnitType unitType)
        {
            if (unitType == UnitType.MingSpearman || unitType == UnitType.MingCavalry)
            {
                float shaftLen = unitType == UnitType.MingCavalry ? 1.98f : 2.48f; // 骑兵短枪 ~2.3m，步兵长枪 ~2.8m
                Transform spear = CreateNode("MingSpear", rig.RightForearm, new Vector3(0f, -0.275f, 0.02f));
                rig.SpearRoot = spear;

                CombinedBoneAsset spearAsset = GetOrCreateCombinedBone("weapon_spear_" + unitType, () =>
                {
                    float headY = shaftLen - 0.85f;
                    var parts = new List<BonePartSpec>
                    {
                        new BonePartSpec(GetSpearShaftMesh(shaftLen, 0.0155f, 0.0135f), SarhuTextureFactory.GetSpearShaftMaterial(), new Vector3(0f, -0.85f, 0f), Quaternion.identity, Vector3.one),
                        new BonePartSpec(GetHelmetFinialMesh(0.06f), SarhuTextureFactory.GetDarkIronMaterial(), new Vector3(0f, -0.85f, 0f), Quaternion.Euler(180f, 0f, 0f), new Vector3(1.1f, 1f, 1.1f)),
                        new BonePartSpec(GetDiamondSpearheadMesh(), SarhuTextureFactory.GetPolishedSteelMaterial(), new Vector3(0f, headY, 0f), Quaternion.identity, Vector3.one),
                        new BonePartSpec(GetTasselConeMesh(0.036f, 0.13f), SarhuTextureFactory.GetMingTasselMaterial(), new Vector3(0f, headY - 0.02f, 0f), Quaternion.identity, Vector3.one),
                    };
                    return CombineBoneSubMeshes("WeaponSpear_" + unitType, parts);
                });
                AttachCombinedBone("SpearMerged", spear, spearAsset);
            }
            else if (unitType == UnitType.MingShieldGuard)
            {
                // 左前臂前端外侧：粗藤编暗朱漆圆盾（置于左手 y=-0.275f 前方 y=-0.31f，绝无手掌穿出盾心）
                Transform shield = CreateNode("MingRattanShield", rig.LeftForearm, new Vector3(-0.10f, -0.31f, 0.04f));
                shield.localRotation = Quaternion.Euler(84f, -22f, 0f);
                rig.ShieldRoot = shield;
                AttachSingleMesh("RoundShieldMesh", shield, GetRoundShieldMesh(0.34f), SarhuTextureFactory.GetMingShieldMaterial(), Vector3.zero, Quaternion.identity, Vector3.one);

                // 右手：明式弯腰刀（刀锋斜指右前方，与左臂藤牌完全分离）
                Transform saber = CreateNode("MingSaber", rig.RightForearm, new Vector3(0.02f, -0.275f, 0.02f));
                saber.localRotation = Quaternion.Euler(74f, 24f, -18f);
                rig.SaberDrawn = saber;
                AttachCombinedBone("SaberMerged", saber, GetCombinedSaberAsset());
            }
            else if (unitType == UnitType.MingMatchlock)
            {
                Transform gun = CreateNode("MingMatchlockGun", rig.RightForearm, new Vector3(0f, -0.265f, 0.03f));
                rig.MatchlockRoot = gun;

                CombinedBoneAsset gunAsset = GetOrCreateCombinedBone("weapon_matchlock", () =>
                {
                    Material iron = SarhuTextureFactory.GetDarkIronMaterial();
                    Material brass = SarhuTextureFactory.GetBrassMaterial();
                    var parts = new List<BonePartSpec>
                    {
                        new BonePartSpec(GetMatchlockStockMesh(), SarhuTextureFactory.GetWoodPolishedMaterial(), Vector3.zero, Quaternion.identity, Vector3.one),
                        new BonePartSpec(GetOctagonalBarrelMesh(0.98f, 0.0155f, 0.0125f), iron, new Vector3(0f, 0.08f, 0.022f), Quaternion.identity, Vector3.one),
                        new BonePartSpec(GetBandRingMesh(0.0175f, 0.020f), brass, new Vector3(0f, 0.28f, 0.016f), Quaternion.identity, Vector3.one),
                        new BonePartSpec(GetBandRingMesh(0.0175f, 0.020f), brass, new Vector3(0f, 0.57f, 0.016f), Quaternion.identity, Vector3.one),
                        new BonePartSpec(GetBandRingMesh(0.0175f, 0.020f), brass, new Vector3(0f, 0.86f, 0.016f), Quaternion.identity, Vector3.one),
                        new BonePartSpec(GetSpearShaftMesh(0.84f, 0.0042f, 0.0042f), iron, new Vector3(0f, 0.14f, -0.002f), Quaternion.identity, Vector3.one),
                        new BonePartSpec(GetPouchMesh(0.022f, 0.028f, 0.018f), brass, new Vector3(0.022f, 0.115f, 0.022f), Quaternion.identity, Vector3.one),
                        new BonePartSpec(GetSerpentineMesh(), brass, new Vector3(0.022f, 0.045f, 0.010f), Quaternion.identity, Vector3.one),
                        new BonePartSpec(GetSpearShaftMesh(0.11f, 0.0045f, 0.0045f), SarhuTextureFactory.GetRopeMaterial(), new Vector3(0.028f, 0.06f, 0.026f), Quaternion.Euler(28f, 0f, -10f), Vector3.one),
                    };
                    return CombineBoneSubMeshes("WeaponMatchlock", parts);
                });
                AttachCombinedBone("MatchlockMerged", gun, gunAsset);

                Transform ember = CreateNode("MatchEmber", gun, new Vector3(0.032f, 0.145f, 0.066f));
                AttachSingleMesh("EmberQuad", ember, GetUnitQuadMesh(), SarhuTextureFactory.GetEmberMaterial(), Vector3.zero, Quaternion.identity, Vector3.one);
                rig.MatchEmber = ember;
            }
            else if (unitType == UnitType.LaterJinHeavyMelee)
            {
                // 后金重甲步战先锋：2.0m 长柄重战刀/大刀（厚实宽刃微弯，霸气剪影）
                Transform heavyBlade = CreateNode("JinHeavyPoleblade", rig.RightForearm, new Vector3(0f, -0.275f, 0.02f));
                heavyBlade.localRotation = Quaternion.Euler(64f, -10f, 8f);
                rig.HeavyBladeRoot = heavyBlade;

                CombinedBoneAsset bladeAsset = GetOrCreateCombinedBone("weapon_jin_heavy_blade", () =>
                {
                    var parts = new List<BonePartSpec>
                    {
                        new BonePartSpec(GetSpearShaftMesh(1.32f, 0.019f, 0.017f), SarhuTextureFactory.GetWoodPolishedMaterial(), new Vector3(0f, -0.58f, 0f), Quaternion.identity, Vector3.one),
                        new BonePartSpec(GetBandRingMesh(0.024f, 0.08f), SarhuTextureFactory.GetDarkIronMaterial(), new Vector3(0f, 0.72f, 0f), Quaternion.identity, Vector3.one),
                        new BonePartSpec(GetSaberGuardMesh(), SarhuTextureFactory.GetBrassMaterial(), new Vector3(0f, 0.76f, 0f), Quaternion.identity, new Vector3(1.25f, 1.2f, 1.25f)),
                        new BonePartSpec(GetHeavyWarBladeMesh(), SarhuTextureFactory.GetPolishedSteelMaterial(), new Vector3(0f, 0.76f, 0f), Quaternion.identity, Vector3.one),
                    };
                    return CombineBoneSubMeshes("WeaponJinHeavyBlade", parts);
                });
                AttachCombinedBone("HeavyBladeMerged", heavyBlade, bladeAsset);
            }
            else if (unitType == UnitType.LaterJinArcher || unitType == UnitType.LaterJinCavalry)
            {
                // 鞘中刀柄（非近战时露出）
                Quaternion sRot = Quaternion.Euler(42f, -12f, 14f);
                Vector3 sPos = new Vector3(-0.188f, -0.03f, -0.02f);
                Transform hiltInScab = CreateNode("SaberHiltInScabbard", torso, sPos + sRot * new Vector3(0f, 0.01f, 0f));
                hiltInScab.localRotation = sRot;
                AttachCombinedBone("ScabbardHiltMerged", hiltInScab, GetCombinedHiltOnlyAsset());
                rig.SaberHiltInScabbard = hiltInScab;

                // 左手双反曲复合弓 + 动态弓弦 + 搭箭
                Transform bow = CreateNode("RecurveBowInHand", rig.LeftForearm, new Vector3(0f, -0.275f, 0.04f));
                bow.localRotation = Quaternion.Euler(0f, 0f, 12f);
                rig.BowInHand = bow;
                AttachCombinedBone("BowMerged", bow, GetCombinedBowAsset());

                rig.BowUpperTip = CreateNode("BowUpperTip", bow, new Vector3(0f, 0.60f, -0.145f));
                rig.BowLowerTip = CreateNode("BowLowerTip", bow, new Vector3(0f, -0.60f, -0.145f));

                Mesh stringCyl = GetUnitCylinderMesh();
                rig.BowStringUpper = AttachSingleMesh("BowStringUpper", bow, stringCyl, SarhuTextureFactory.GetRopeMaterial(), Vector3.zero, Quaternion.identity, Vector3.one).transform;
                rig.BowStringLower = AttachSingleMesh("BowStringLower", bow, stringCyl, SarhuTextureFactory.GetRopeMaterial(), Vector3.zero, Quaternion.identity, Vector3.one).transform;

                Transform nocked = CreateNode("NockedArrow", bow, new Vector3(0f, 0f, 0.18f));
                nocked.localRotation = Quaternion.Euler(90f, 0f, 0f);
                AttachCombinedBone("NockedArrowMerged", nocked, GetCombinedArrowAsset());
                nocked.gameObject.SetActive(false);
                rig.NockedArrow = nocked;

                // 近战/冲锋时收于左后侧的挂弓
                Transform stowedBow = CreateNode("BowStowedOnHip", torso, new Vector3(-0.205f, 0.08f, -0.135f));
                stowedBow.localRotation = Quaternion.Euler(18f, -68f, -24f);
                stowedBow.localScale = new Vector3(0.92f, 0.92f, 0.92f);
                AttachCombinedBone("StowedBowMerged", stowedBow, GetCombinedBowAsset());
                stowedBow.gameObject.SetActive(false);
                rig.BowStowed = stowedBow;

                // 右手拔出弯刀（Melee / Cavalry Charge 自动激活）
                Transform saber = CreateNode("SaberDrawn", rig.RightForearm, new Vector3(0f, -0.275f, 0.02f));
                saber.localRotation = Quaternion.Euler(78f, 0f, 0f);
                AttachCombinedBone("SaberDrawnMerged", saber, GetCombinedSaberAsset());
                saber.gameObject.SetActive(false);
                rig.SaberDrawn = saber;
            }
        }

        private static CombinedBoneAsset GetCombinedSaberAsset() => GetOrCreateCombinedBone("weapon_saber", () =>
        {
            var parts = new List<BonePartSpec>
            {
                new BonePartSpec(GetSpearShaftMesh(0.17f, 0.013f, 0.011f), SarhuTextureFactory.GetLeatherMaterial(), new Vector3(0f, -0.14f, 0f), Quaternion.identity, Vector3.one),
                new BonePartSpec(GetSaberGuardMesh(), SarhuTextureFactory.GetBrassMaterial(), new Vector3(0f, 0.03f, 0f), Quaternion.identity, Vector3.one),
                new BonePartSpec(GetCurvedSaberBladeMesh(), SarhuTextureFactory.GetPolishedSteelMaterial(), new Vector3(0f, 0.035f, 0f), Quaternion.identity, Vector3.one),
            };
            return CombineBoneSubMeshes("WeaponSaber", parts);
        });

        private static CombinedBoneAsset GetCombinedHiltOnlyAsset() => GetOrCreateCombinedBone("weapon_saber_hilt", () =>
        {
            var parts = new List<BonePartSpec>
            {
                new BonePartSpec(GetSaberGuardMesh(), SarhuTextureFactory.GetDarkIronMaterial(), Vector3.zero, Quaternion.identity, Vector3.one),
                new BonePartSpec(GetSpearShaftMesh(0.17f, 0.013f, 0.011f), SarhuTextureFactory.GetLeatherMaterial(), new Vector3(0f, 0.01f, 0f), Quaternion.Euler(-8f, 0f, 0f), Vector3.one),
            };
            return CombineBoneSubMeshes("WeaponSaberHilt", parts);
        });

        private static CombinedBoneAsset GetCombinedBowAsset() => GetOrCreateCombinedBone("weapon_recurve_bow", () =>
        {
            var parts = new List<BonePartSpec>
            {
                new BonePartSpec(GetRecurveBowMesh(), SarhuTextureFactory.GetWoodPolishedMaterial(), Vector3.zero, Quaternion.identity, Vector3.one),
                new BonePartSpec(GetBandRingMesh(0.018f, 0.11f), SarhuTextureFactory.GetLeatherMaterial(), Vector3.zero, Quaternion.identity, Vector3.one),
            };
            return CombineBoneSubMeshes("WeaponRecurveBow", parts);
        });

        private static CombinedBoneAsset GetCombinedArrowAsset() => GetOrCreateCombinedBone("weapon_arrow", () =>
        {
            var parts = new List<BonePartSpec>
            {
                new BonePartSpec(GetSpearShaftMesh(0.76f, 0.0045f, 0.0045f), SarhuTextureFactory.GetSpearShaftMaterial(), new Vector3(0f, -0.38f, 0f), Quaternion.identity, Vector3.one),
                new BonePartSpec(GetArrowheadMesh(), SarhuTextureFactory.GetPolishedSteelMaterial(), new Vector3(0f, 0.38f, 0f), Quaternion.identity, Vector3.one),
                new BonePartSpec(GetArrowFletchingMesh(), SarhuTextureFactory.GetFletchingMaterial(), new Vector3(0f, -0.34f, 0f), Quaternion.identity, Vector3.one),
            };
            return CombineBoneSubMeshes("WeaponArrow", parts);
        });

        // ------------------------------------------------------------------
        // 刚性骨骼多子网格静态合批核心工具（大幅削减 Renderer / DrawCall）
        // ------------------------------------------------------------------

        private static CombinedBoneAsset CombineBoneSubMeshes(string meshName, List<BonePartSpec> parts)
        {
            var matToIndex = new Dictionary<Material, int>(8);
            var uniqueMats = new List<Material>(8);
            var subMeshTris = new List<List<int>>(8);

            var allVerts = new List<Vector3>(512);
            var allNormals = new List<Vector3>(512);
            var allUvs = new List<Vector2>(512);

            for (int p = 0; p < parts.Count; p++)
            {
                BonePartSpec part = parts[p];
                if (part.Mesh == null || part.Material == null) continue;

                if (!matToIndex.TryGetValue(part.Material, out int subIdx))
                {
                    subIdx = uniqueMats.Count;
                    matToIndex[part.Material] = subIdx;
                    uniqueMats.Add(part.Material);
                    subMeshTris.Add(new List<int>(256));
                }

                Matrix4x4 mtx = Matrix4x4.TRS(part.LocalPos, part.LocalRot, part.LocalScale);
                Matrix4x4 normalMtx = mtx.inverse.transpose;

                Vector3[] srcV = part.Mesh.vertices;
                Vector3[] srcN = part.Mesh.normals;
                Vector2[] srcUv = part.Mesh.uv;
                int[] srcT = part.Mesh.triangles;

                int baseVert = allVerts.Count;
                for (int i = 0; i < srcV.Length; i++)
                {
                    allVerts.Add(mtx.MultiplyPoint3x4(srcV[i]));
                    Vector3 n = (srcN != null && i < srcN.Length) ? normalMtx.MultiplyVector(srcN[i]).normalized : Vector3.up;
                    allNormals.Add(n);
                    allUvs.Add((srcUv != null && i < srcUv.Length) ? srcUv[i] : Vector2.zero);
                }

                List<int> dstTris = subMeshTris[subIdx];
                for (int i = 0; i < srcT.Length; i++)
                    dstTris.Add(baseVert + srcT[i]);
            }

            Mesh combined = new Mesh { name = "Combined_" + meshName };
            combined.SetVertices(allVerts);
            combined.SetNormals(allNormals);
            combined.SetUVs(0, allUvs);
            combined.subMeshCount = uniqueMats.Count;
            for (int s = 0; s < uniqueMats.Count; s++)
                combined.SetTriangles(subMeshTris[s], s);
            combined.RecalculateTangents();
            combined.RecalculateBounds();

            return new CombinedBoneAsset
            {
                Mesh = combined,
                Materials = uniqueMats.ToArray()
            };
        }

        // ------------------------------------------------------------------
        // 战马专属雕塑网格库
        // ------------------------------------------------------------------

        private static Mesh GetHorseBarrelMesh() => GetOrCreateMesh("horse_barrel", () =>
        {
            // 沿轴向旋转体（旋转 90° 后沿 Z 轴：-0.84 后臀 -> +0.86 前胸），高分段椭球断面
            Vector2[] profile =
            {
                new Vector2(0.001f, -0.84f),
                new Vector2(0.18f,  -0.78f),
                new Vector2(0.32f,  -0.62f),
                new Vector2(0.36f,  -0.38f),
                new Vector2(0.31f,  -0.06f), // 鞍位腰背略收
                new Vector2(0.33f,   0.26f),
                new Vector2(0.37f,   0.56f), // 宽厚前胸
                new Vector2(0.28f,   0.76f),
                new Vector2(0.12f,   0.85f),
                new Vector2(0.001f,  0.88f),
            };
            return CreateLatheMesh(profile, 20, 0.84f, 1.06f, 1.2f);
        });

        private static Mesh GetHorseNeckMesh() => GetOrCreateMesh("horse_neck", () =>
        {
            Vector3[] pts =
            {
                new Vector3(0f, -0.06f, -0.06f),
                new Vector3(0f,  0.14f,  0.04f),
                new Vector3(0f,  0.34f,  0.14f),
                new Vector3(0f,  0.52f,  0.24f),
                new Vector3(0f,  0.60f,  0.30f),
            };
            float[] radii = { 0.23f, 0.19f, 0.155f, 0.125f, 0.11f };
            return CreateTubeMesh(pts, radii, 14, true);
        });

        private static Mesh GetHorseHeadMesh() => GetOrCreateMesh("horse_head", () =>
        {
            Vector3[] pts =
            {
                new Vector3(0f,  0.12f, -0.06f),
                new Vector3(0f,  0.05f,  0.06f),
                new Vector3(0f, -0.03f,  0.22f),
                new Vector3(0f, -0.10f,  0.38f),
                new Vector3(0f, -0.12f,  0.46f),
            };
            float[] radii = { 0.115f, 0.122f, 0.095f, 0.072f, 0.052f };
            return CreateTubeMesh(pts, radii, 12, true);
        });

        private static Mesh GetHorseEarMesh() => GetOrCreateMesh("horse_ear", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.026f, 0f),
                new Vector2(0.020f, 0.065f),
                new Vector2(0.004f, 0.125f),
                new Vector2(0.001f, 0.135f),
            };
            return CreateLatheMesh(profile, 8, 0.7f, 1.1f, 1f);
        });

        private static Mesh GetHorseManeMesh() => GetOrCreateMesh("horse_mane", () =>
        {
            Vector3[] pts =
            {
                new Vector3(0f, 0.04f, -0.14f),
                new Vector3(0f, 0.24f, -0.04f),
                new Vector3(0f, 0.44f,  0.07f),
                new Vector3(0f, 0.60f,  0.18f),
                new Vector3(0f, 0.67f,  0.25f),
            };
            float[] radii = { 0.055f, 0.065f, 0.062f, 0.052f, 0.025f };
            return CreateTubeMesh(pts, radii, 8, true);
        });

        private static Mesh GetHorseTailMesh() => GetOrCreateMesh("horse_tail", () =>
        {
            Vector3[] pts =
            {
                new Vector3(0f,  0.02f,  0.00f),
                new Vector3(0f, -0.12f, -0.11f),
                new Vector3(0f, -0.36f, -0.16f),
                new Vector3(0f, -0.62f, -0.18f),
                new Vector3(0f, -0.82f, -0.14f),
            };
            float[] radii = { 0.052f, 0.078f, 0.088f, 0.065f, 0.018f };
            return CreateTubeMesh(pts, radii, 10, true);
        });

        private static Mesh GetHorseFrontUpperLegMesh() => GetOrCreateMesh("horse_front_upper", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.054f, -0.53f),
                new Vector2(0.068f, -0.34f),
                new Vector2(0.105f, -0.12f),
                new Vector2(0.125f,  0.02f),
                new Vector2(0.075f,  0.10f),
                new Vector2(0.001f,  0.12f),
            };
            return CreateLatheMesh(profile, 12, 0.92f, 1.10f, 1f);
        });

        private static Mesh GetHorseBackUpperLegMesh() => GetOrCreateMesh("horse_back_upper", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.058f, -0.55f),
                new Vector2(0.084f, -0.34f),
                new Vector2(0.132f, -0.10f),
                new Vector2(0.155f,  0.04f),
                new Vector2(0.088f,  0.12f),
                new Vector2(0.001f,  0.14f),
            };
            return CreateLatheMesh(profile, 12, 0.88f, 1.18f, 1f);
        });

        private static Mesh GetHorseLowerLegMesh() => GetOrCreateMesh("horse_lower_leg", () =>
        {
            // 膝/飞节 -> 细长管骨 -> 球节 -> 蹄冠（底端落至 -0.52m，蹄部接至 -0.56m）
            Vector2[] profile =
            {
                new Vector2(0.046f, -0.51f),
                new Vector2(0.050f, -0.44f),
                new Vector2(0.038f, -0.26f),
                new Vector2(0.046f, -0.06f),
                new Vector2(0.056f,  0.02f),
                new Vector2(0.001f,  0.04f),
            };
            return CreateLatheMesh(profile, 10, 0.95f, 1.05f, 1f);
        });

        private static Mesh GetHorseHoofMesh() => GetOrCreateMesh("horse_hoof", () =>
        {
            // 马蹄底面精确位于 y = 0.00（与 knee y = 0.56 合计正好落地 y = 0.00！）
            Vector2[] profile =
            {
                new Vector2(0.001f, 0.000f),
                new Vector2(0.056f, 0.000f),
                new Vector2(0.052f, 0.045f),
                new Vector2(0.046f, 0.075f),
                new Vector2(0.001f, 0.080f),
            };
            return CreateLatheMesh(profile, 10, 0.96f, 1.08f, 1f);
        });

        private static Mesh GetHorseSaddleBlanketMesh() => GetOrCreateMesh("horse_blanket", () =>
        {
            // 跨骑覆盖马背的鞍垫曲面
            const int segX = 12;
            const int segZ = 6;
            var verts = new List<Vector3>();
            var uvs = new List<Vector2>();
            var tris = new List<int>();

            for (int iz = 0; iz <= segZ; iz++)
            {
                float fz = (float)iz / segZ;
                float z = Mathf.Lerp(-0.42f, 0.42f, fz);
                for (int ix = 0; ix <= segX; ix++)
                {
                    float fx = (float)ix / segX;
                    float ang = (fx - 0.5f) * Mathf.PI * 1.15f;
                    float x = Mathf.Sin(ang) * 0.34f;
                    float y = Mathf.Cos(ang) * 0.38f - 0.28f;
                    verts.Add(new Vector3(x, y, z));
                    uvs.Add(new Vector2(fx, fz));
                }
            }

            int stride = segX + 1;
            for (int iz = 0; iz < segZ; iz++)
            {
                for (int ix = 0; ix < segX; ix++)
                {
                    int a = iz * stride + ix;
                    int b = a + 1;
                    int c = a + stride;
                    int d = c + 1;
                    tris.Add(a); tris.Add(c); tris.Add(b);
                    tris.Add(b); tris.Add(c); tris.Add(d);
                }
            }

            Mesh m = new Mesh { name = "HorseBlanket" };
            m.SetVertices(verts);
            m.SetUVs(0, uvs);
            m.SetTriangles(tris, 0);
            m.RecalculateNormals();
            return m;
        });

        private static Mesh GetHorseSaddleMesh() => GetOrCreateMesh("horse_saddle", () =>
        {
            Vector3[] pts =
            {
                new Vector3(0f, 0.14f, -0.26f), // 高后鞍桥
                new Vector3(0f, 0.04f, -0.10f), // 鞍座凹窝
                new Vector3(0f, 0.04f,  0.10f),
                new Vector3(0f, 0.15f,  0.24f), // 高前鞍桥
            };
            float[] radii = { 0.16f, 0.15f, 0.15f, 0.14f };
            return CreateTubeMesh(pts, radii, 10, true);
        });

        private static Mesh GetHorseGirthMesh() => GetOrCreateMesh("horse_girth", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.355f, -0.04f),
                new Vector2(0.365f,  0.00f),
                new Vector2(0.355f,  0.04f),
            };
            return CreateLatheMesh(profile, 18, 0.86f, 1.08f, 1f);
        });

        private static Mesh GetHorseStirrupMesh() => GetOrCreateMesh("horse_stirrup", () =>
        {
            Vector3[] pts =
            {
                new Vector3(0f,  0.06f,  0.00f),
                new Vector3(0f,  0.00f,  0.055f),
                new Vector3(0f, -0.06f,  0.045f),
                new Vector3(0f, -0.06f, -0.045f),
                new Vector3(0f,  0.00f, -0.055f),
                new Vector3(0f,  0.06f,  0.00f),
            };
            float[] radii = { 0.010f, 0.009f, 0.011f, 0.011f, 0.009f, 0.010f };
            return CreateTubeMesh(pts, radii, 6, false);
        });

        private static Mesh GetHorseBreastStrapMesh() => GetOrCreateMesh("horse_breast_strap", () =>
        {
            // 9 段高圆弧包覆马前胸外围（半径略大于马胸 0.315m，绝不切入马肩内部）
            Vector3[] pts =
            {
                new Vector3(-0.335f,  0.14f, -0.34f),
                new Vector3(-0.345f,  0.08f, -0.18f),
                new Vector3(-0.325f,  0.03f, -0.02f),
                new Vector3(-0.220f, -0.01f,  0.12f),
                new Vector3( 0.000f, -0.02f,  0.18f),
                new Vector3( 0.220f, -0.01f,  0.12f),
                new Vector3( 0.325f,  0.03f, -0.02f),
                new Vector3( 0.345f,  0.08f, -0.18f),
                new Vector3( 0.335f,  0.14f, -0.34f),
            };
            float[] radii = { 0.016f, 0.017f, 0.018f, 0.019f, 0.021f, 0.019f, 0.018f, 0.017f, 0.016f };
            return CreateTubeMesh(pts, radii, 6, false);
        });

        private static Mesh GetHorseReinsMesh() => GetOrCreateMesh("horse_reins", () =>
        {
            // 从马口嚼铁左右两侧拉向马颈后上方骑手控缰位置，绝不穿马颈
            Vector3[] pts =
            {
                new Vector3(-0.08f, 0.36f,  0.48f),
                new Vector3(-0.14f, 0.38f,  0.18f),
                new Vector3(-0.08f, 0.44f, -0.22f),
                new Vector3( 0.08f, 0.44f, -0.22f),
                new Vector3( 0.14f, 0.38f,  0.18f),
                new Vector3( 0.08f, 0.36f,  0.48f),
            };
            float[] radii = { 0.008f, 0.008f, 0.008f, 0.008f, 0.008f, 0.008f };
            return CreateTubeMesh(pts, radii, 6, false);
        });

        // ------------------------------------------------------------------
        // 新兵种专属兵器：明军弧面圆藤木盾 & 后金重战刀/大刀
        // ------------------------------------------------------------------

        private static Mesh GetRoundShieldMesh(float radius) => GetOrCreateMesh("ming_round_shield", () =>
        {
            // 带微凸弧面与厚度的圆形藤木盾（正面朝 +Z，UV (0.5,0.5) 对应盾心）
            const int rings = 5;
            const int segs = 24;
            var verts = new List<Vector3>();
            var uvs = new List<Vector2>();
            var tris = new List<int>();

            // 正面外凸曲面
            verts.Add(new Vector3(0f, 0f, 0.078f));
            uvs.Add(new Vector2(0.5f, 0.5f));
            for (int r = 1; r <= rings; r++)
            {
                float fr = (float)r / rings;
                float rad = fr * radius;
                float z = Mathf.Cos(fr * Mathf.PI * 0.46f) * 0.078f;
                for (int s = 0; s < segs; s++)
                {
                    float ang = (float)s / segs * Mathf.PI * 2f;
                    float x = Mathf.Cos(ang) * rad;
                    float y = Mathf.Sin(ang) * rad;
                    verts.Add(new Vector3(x, y, z));
                    uvs.Add(new Vector2(0.5f + Mathf.Cos(ang) * fr * 0.5f, 0.5f + Mathf.Sin(ang) * fr * 0.5f));
                }
            }

            // 中心扇形（左手法则顺时针绕序使法线严格朝 +Z 正面外侧受光！）
            for (int s = 0; s < segs; s++)
            {
                int n = (s + 1) % segs;
                tris.Add(0); tris.Add(1 + n); tris.Add(1 + s);
            }
            for (int r = 1; r < rings; r++)
            {
                int row0 = 1 + (r - 1) * segs;
                int row1 = 1 + r * segs;
                for (int s = 0; s < segs; s++)
                {
                    int n = (s + 1) % segs;
                    tris.Add(row0 + s); tris.Add(row0 + n); tris.Add(row1 + s);
                    tris.Add(row0 + n); tris.Add(row1 + n); tris.Add(row1 + s);
                }
            }

            // 盾背封底（法线朝 -Z 盾内侧）
            int backCenter = verts.Count;
            verts.Add(new Vector3(0f, 0f, 0.032f));
            uvs.Add(new Vector2(0.5f, 0.5f));
            int backRim = verts.Count;
            for (int s = 0; s < segs; s++)
            {
                float ang = (float)s / segs * Mathf.PI * 2f;
                verts.Add(new Vector3(Mathf.Cos(ang) * radius, Mathf.Sin(ang) * radius, -0.015f));
                uvs.Add(new Vector2(0.5f + Mathf.Cos(ang) * 0.45f, 0.5f + Mathf.Sin(ang) * 0.45f));
            }
            for (int s = 0; s < segs; s++)
            {
                int n = (s + 1) % segs;
                tris.Add(backCenter); tris.Add(backRim + s); tris.Add(backRim + n);
            }

            Mesh m = new Mesh { name = "MingRoundShield" };
            m.SetVertices(verts);
            m.SetUVs(0, uvs);
            m.SetTriangles(tris, 0);
            m.RecalculateNormals();
            m.RecalculateTangents();
            return m;
        });

        private static Mesh GetHeavyWarBladeMesh() => GetOrCreateMesh("jin_heavy_war_blade", () =>
        {
            // 后金重甲步战先锋厚背宽刃大刀刃身（长 0.72m，宽刃渐拓至刀首反削）
            const int segs = 12;
            var verts = new List<Vector3>();
            var tris = new List<int>();

            for (int i = 0; i <= segs; i++)
            {
                float f = (float)i / segs;
                float y = f * 0.72f;
                float curveZ = f * f * 0.09f;
                float width = f < 0.78f
                    ? Mathf.Lerp(0.042f, 0.072f, f / 0.78f)
                    : Mathf.Lerp(0.072f, 0.004f, (f - 0.78f) / 0.22f);
                float spine = Mathf.Lerp(0.009f, 0.002f, f);

                verts.Add(new Vector3(0f, y, curveZ + width * 0.70f));
                verts.Add(new Vector3(spine, y, curveZ - width * 0.15f));
                verts.Add(new Vector3(0f, y, curveZ - width * 0.35f));
                verts.Add(new Vector3(-spine, y, curveZ - width * 0.15f));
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

            Mesh m = new Mesh { name = "JinHeavyWarBlade" };
            m.SetVertices(verts);
            m.SetTriangles(tris, 0);
            m.RecalculateNormals();
            return m;
        });

        // ------------------------------------------------------------------
        // 人物头颅（前向对齐五官 UV）与全套基础雕塑网格库
        // ------------------------------------------------------------------

        /// <summary>
        /// 立体头颅网格：将 u = 0.5 精确对齐脸部正前方 (+Z)，接缝隐藏于脑后 (-Z) 盔帘下，
        /// 与 SarhuTextureFactory.SoldierFaceAlbedo 逐像素严密贴合，彻底告别鸡蛋脸。
        /// </summary>
        private static Mesh GetHeadMeshWithFaceUV() => GetOrCreateMesh("head_sculpt_face_uv", () =>
        {
            Vector2[] profile =
            {
                new Vector2(0.001f, -0.105f),
                new Vector2(0.052f, -0.095f),
                new Vector2(0.080f, -0.062f),
                new Vector2(0.098f, -0.010f),
                new Vector2(0.104f,  0.042f),
                new Vector2(0.098f,  0.088f),
                new Vector2(0.072f,  0.122f),
                new Vector2(0.032f,  0.138f),
                new Vector2(0.001f,  0.142f),
            };

            const int radialSegments = 20;
            int rows = profile.Length;
            int cols = radialSegments + 1;
            var verts = new Vector3[rows * cols];
            var uvs = new Vector2[rows * cols];
            var tris = new int[(rows - 1) * radialSegments * 6];

            float minY = profile[0].y;
            float maxY = profile[rows - 1].y;
            float invH = 1f / Mathf.Max(maxY - minY, 1e-4f);

            for (int r = 0; r < rows; r++)
            {
                float radius = profile[r].x;
                float y = profile[r].y;
                float v = (y - minY) * invH;

                for (int c = 0; c < cols; c++)
                {
                    float u = (float)c / radialSegments;
                    // ang = (u - 0.5) * 2PI -> u = 0.5 正好落在 ang = 0 (+Z 正脸中心!)
                    float ang = (u - 0.5f) * Mathf.PI * 2f;
                    float x = Mathf.Sin(ang) * radius * 0.94f;
                    float z = Mathf.Cos(ang) * radius * 1.06f;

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
                    tris[ti++] = a; tris[ti++] = b; tris[ti++] = d;
                    tris[ti++] = b; tris[ti++] = e; tris[ti++] = d;
                }
            }

            Mesh mesh = new Mesh { name = "HeadSculptFaceUV" };
            mesh.SetVertices(verts);
            mesh.SetUVs(0, uvs);
            mesh.SetTriangles(tris, 0);
            mesh.RecalculateNormals();
            mesh.RecalculateTangents();
            return mesh;
        });

        private static Mesh GetTorsoMesh(UnitType unitType)
        {
            string key = "torso_" + unitType;
            return GetOrCreateMesh(key, () =>
            {
                bool heavy = unitType != UnitType.MingMatchlock;
                float bulk = unitType == UnitType.LaterJinHeavyMelee ? 1.09f : 1.0f;
                float chestR = (heavy ? 0.176f : 0.162f) * bulk;
                float waistR = (heavy ? 0.138f : 0.128f) * bulk;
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
                return CreateLatheMesh(profile, 20, 1.18f, 0.80f, 1.0f);
            });
        }

        private static Mesh GetCollarMesh() => GetOrCreateMesh("collar", () =>
        {
            Vector2[] profile = { new Vector2(0.115f, -0.02f), new Vector2(0.088f, 0.02f), new Vector2(0.082f, 0.068f), new Vector2(0.072f, 0.072f) };
            return CreateLatheMesh(profile, 20, 1.05f, 0.95f, 1f);
        });

        private static Mesh GetWaistBeltMesh() => GetOrCreateMesh("waist_belt", () =>
        {
            Vector2[] profile = { new Vector2(0.146f, -0.032f), new Vector2(0.154f, -0.015f), new Vector2(0.154f, 0.025f), new Vector2(0.146f, 0.036f) };
            return CreateLatheMesh(profile, 20, 1.16f, 0.86f, 1f);
        });

        private static Mesh GetWaistSashMesh() => GetOrCreateMesh("waist_sash", () =>
        {
            Vector2[] profile = { new Vector2(0.145f, -0.042f), new Vector2(0.157f, -0.010f), new Vector2(0.155f, 0.028f), new Vector2(0.142f, 0.045f) };
            return CreateLatheMesh(profile, 20, 1.15f, 0.85f, 1f);
        });

        private static Mesh GetNeckMesh() => GetOrCreateMesh("neck", () =>
        {
            Vector2[] profile = { new Vector2(0.060f, 0.0f), new Vector2(0.054f, 0.045f), new Vector2(0.056f, 0.085f) };
            return CreateLatheMesh(profile, 14, 1f, 0.95f, 1f);
        });

        private static Mesh GetNoseMesh() => GetOrCreateMesh("nose", () =>
        {
            Vector2[] profile = { new Vector2(0.001f, -0.020f), new Vector2(0.014f, -0.010f), new Vector2(0.010f, 0.012f), new Vector2(0.001f, 0.022f) };
            return CreateLatheMesh(profile, 10, 0.85f, 1.25f, 1f);
        });

        private static Mesh GetMingIronHelmetMesh() => GetOrCreateMesh("ming_helmet", () =>
        {
            Vector2[] profile = { new Vector2(0.134f, -0.012f), new Vector2(0.126f, 0.015f), new Vector2(0.120f, 0.055f), new Vector2(0.105f, 0.098f), new Vector2(0.072f, 0.130f), new Vector2(0.030f, 0.145f), new Vector2(0.001f, 0.148f) };
            return CreateLatheMesh(profile, 20, 0.96f, 1.06f, 1f);
        });

        private static Mesh GetMingStrawIronHatMesh() => GetOrCreateMesh("ming_hat_helmet", () =>
        {
            Vector2[] profile = { new Vector2(0.245f, -0.028f), new Vector2(0.238f, -0.018f), new Vector2(0.185f, 0.014f), new Vector2(0.132f, 0.048f), new Vector2(0.088f, 0.085f), new Vector2(0.042f, 0.115f), new Vector2(0.001f, 0.128f) };
            return CreateLatheMesh(profile, 24, 1.0f, 1.04f, 1f);
        });

        private static Mesh GetJinDomeHelmetMesh() => GetOrCreateMesh("jin_helmet", () =>
        {
            Vector2[] profile = { new Vector2(0.124f, -0.005f), new Vector2(0.122f, 0.025f), new Vector2(0.112f, 0.072f), new Vector2(0.086f, 0.118f), new Vector2(0.048f, 0.148f), new Vector2(0.018f, 0.162f), new Vector2(0.001f, 0.166f) };
            return CreateLatheMesh(profile, 20, 0.96f, 1.05f, 1f);
        });

        private static Mesh GetHelmetFurRimMesh() => GetOrCreateMesh("jin_fur_rim", () =>
        {
            Vector2[] profile = { new Vector2(0.118f, -0.028f), new Vector2(0.138f, -0.010f), new Vector2(0.138f, 0.018f), new Vector2(0.120f, 0.032f) };
            return CreateLatheMesh(profile, 20, 0.98f, 1.07f, 1f);
        });

        private static Mesh GetHelmetFinialMesh(float height) => GetOrCreateMesh("finial_" + Mathf.RoundToInt(height * 1000f), () =>
        {
            Vector2[] profile = { new Vector2(0.024f, 0.0f), new Vector2(0.016f, height * 0.22f), new Vector2(0.011f, height * 0.55f), new Vector2(0.005f, height * 0.85f), new Vector2(0.001f, height) };
            return CreateLatheMesh(profile, 12, 1f, 1f, 1f);
        });

        private static Mesh GetHelmetVisorMesh() => GetOrCreateMesh("helmet_visor", () =>
            CreateSculptedPlateMesh(0.14f, 0.16f, 0.042f, 0.009f, 75f, 8, 2));

        private static Mesh GetHelmetNeckGuardMesh(float height, float arcDeg) =>
            GetOrCreateMesh($"neck_guard_{Mathf.RoundToInt(height * 100)}_{Mathf.RoundToInt(arcDeg)}", () =>
            {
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
                        float ang = Mathf.PI + (fx - 0.5f) * 2f * halfArc;
                        verts.Add(new Vector3(Mathf.Sin(ang) * r * 0.98f, y, Mathf.Cos(ang) * r * 1.05f));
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
            Vector2[] profile = { new Vector2(0.001f, -0.075f), new Vector2(0.028f, -0.055f), new Vector2(0.036f, 0.0f), new Vector2(0.030f, 0.055f), new Vector2(0.001f, 0.075f) };
            return CreateLatheMesh(profile, 10, 0.6f, 1.25f, 1f);
        });

        private static Mesh GetPauldronMesh() => GetOrCreateMesh("pauldron", () =>
            CreateSculptedPlateMesh(0.16f, 0.22f, 0.20f, 0.020f, 115f, 8, 4));

        private static Mesh GetSkirtPlateMesh(float topW, float botW, float height, float thickness, float curveDeg) =>
            GetOrCreateMesh($"skirt_{Mathf.RoundToInt(topW * 100)}_{Mathf.RoundToInt(botW * 100)}_{Mathf.RoundToInt(height * 100)}", () =>
                CreateSculptedPlateMesh(topW, botW, height, thickness, curveDeg, 6, 4));

        private static Mesh GetUpperArmMesh() => GetOrCreateMesh("upper_arm", () =>
        {
            Vector2[] profile = { new Vector2(0.052f, -0.29f), new Vector2(0.058f, -0.20f), new Vector2(0.068f, -0.09f), new Vector2(0.072f, 0.0f), new Vector2(0.048f, 0.042f), new Vector2(0.001f, 0.052f) };
            return CreateLatheMesh(profile, 14, 1.0f, 1.06f, 1f);
        });

        private static Mesh GetForearmMesh() => GetOrCreateMesh("forearm", () =>
        {
            Vector2[] profile = { new Vector2(0.038f, -0.265f), new Vector2(0.045f, -0.17f), new Vector2(0.055f, -0.06f), new Vector2(0.052f, 0.015f), new Vector2(0.001f, 0.030f) };
            return CreateLatheMesh(profile, 14, 1f, 1.02f, 1f);
        });

        private static Mesh GetBracerMesh() => GetOrCreateMesh("bracer", () =>
        {
            Vector2[] profile = { new Vector2(0.044f, -0.105f), new Vector2(0.052f, -0.01f), new Vector2(0.057f, 0.085f) };
            return CreateLatheMesh(profile, 14, 1f, 1.02f, 1f);
        });

        private static Mesh GetHandMesh() => GetOrCreateMesh("hand", () =>
        {
            Vector2[] profile = { new Vector2(0.001f, -0.052f), new Vector2(0.028f, -0.038f), new Vector2(0.036f, -0.006f), new Vector2(0.032f, 0.024f), new Vector2(0.001f, 0.032f) };
            return CreateLatheMesh(profile, 10, 0.85f, 1.15f, 1f);
        });

        private static Mesh GetThighMesh() => GetOrCreateMesh("thigh", () =>
        {
            Vector2[] profile = { new Vector2(0.064f, -0.42f), new Vector2(0.075f, -0.28f), new Vector2(0.088f, -0.11f), new Vector2(0.090f, 0.0f), new Vector2(0.052f, 0.048f), new Vector2(0.001f, 0.055f) };
            return CreateLatheMesh(profile, 16, 0.96f, 1.06f, 1f);
        });

        private static Mesh GetShinMesh(bool highBoot) => GetOrCreateMesh(highBoot ? "shin_boot" : "shin_puttee", () =>
        {
            float cuff = highBoot ? 0.072f : 0.063f;
            Vector2[] profile = { new Vector2(0.048f, -0.43f), new Vector2(0.054f, -0.30f), new Vector2(0.068f, -0.14f), new Vector2(cuff, -0.03f), new Vector2(0.062f, 0.025f), new Vector2(0.001f, 0.035f) };
            return CreateLatheMesh(profile, 16, 0.96f, 1.04f, 1f);
        });

        private static Mesh GetBootMesh() => GetOrCreateMesh("boot_sculpt", () =>
        {
            Vector3[] pts = { new Vector3(0f, 0.045f, -0.055f), new Vector3(0f, 0.040f, 0.015f), new Vector3(0f, 0.036f, 0.095f), new Vector3(0f, 0.042f, 0.155f), new Vector3(0f, 0.046f, 0.175f) };
            float[] radii = { 0.045f, 0.048f, 0.046f, 0.034f, 0.010f };
            return CreateTubeMesh(pts, radii, 12, true);
        });

        private static Mesh GetBuckleMesh() => GetOrCreateMesh("buckle", () =>
            CreateSculptedPlateMesh(0.062f, 0.062f, 0.052f, 0.014f, 18f, 4, 2));

        private static Mesh GetPouchMesh(float w, float h, float d) =>
            GetOrCreateMesh($"pouch_{Mathf.RoundToInt(w * 1000)}_{Mathf.RoundToInt(h * 1000)}", () =>
            {
                Vector2[] profile = { new Vector2(0.001f, -h * 0.5f), new Vector2(w * 0.48f, -h * 0.42f), new Vector2(w * 0.52f, 0.0f), new Vector2(w * 0.44f, h * 0.42f), new Vector2(0.001f, h * 0.5f) };
                return CreateLatheMesh(profile, 12, 1.0f, d / Mathf.Max(w, 0.001f), 1f);
            });

        private static Mesh GetPowderFlaskMesh() => GetOrCreateMesh("powder_flask", () =>
        {
            Vector2[] profile = { new Vector2(0.001f, -0.065f), new Vector2(0.046f, -0.058f), new Vector2(0.054f, -0.015f), new Vector2(0.052f, 0.035f), new Vector2(0.034f, 0.062f), new Vector2(0.018f, 0.078f), new Vector2(0.001f, 0.082f) };
            return CreateLatheMesh(profile, 16, 1.0f, 0.82f, 1f);
        });

        private static Mesh GetFormFitBandolierMesh() => GetOrCreateMesh("form_fit_bandolier", () =>
        {
            const int count = 30;
            Vector3[] pts = new Vector3[count + 1];
            float[] radii = new float[count + 1];
            for (int i = 0; i <= count; i++)
            {
                float a = (float)i / count * Mathf.PI * 2f;
                float y = Mathf.Lerp(0.03f, 0.50f, (1f - Mathf.Sin(a)) * 0.5f);
                float tH = Mathf.Clamp01((y - 0.02f) / 0.48f);
                float torsoBaseR = Mathf.Lerp(0.134f, 0.168f, Mathf.Sin(tH * Mathf.PI * 0.78f));
                if (tH > 0.82f) torsoBaseR = Mathf.Lerp(torsoBaseR, 0.125f, (tH - 0.82f) / 0.18f);
                float rx = torsoBaseR * 1.18f + 0.013f;
                float rz = torsoBaseR * 0.80f + 0.013f;
                if (tH > 0.88f) y = Mathf.Min(y, 0.49f);
                pts[i] = new Vector3(Mathf.Sin(a) * rx, y, Mathf.Cos(a) * rz);
                radii[i] = 0.017f;
            }
            return CreateTubeMesh(pts, radii, 8, false);
        });

        private static Mesh GetMatchcordHelixMesh() => GetOrCreateMesh("matchcord_helix", () =>
        {
            const int steps = 36;
            Vector3[] pts = new Vector3[steps];
            float[] radii = new float[steps];
            for (int i = 0; i < steps; i++)
            {
                float f = (float)i / (steps - 1);
                float ang = f * Mathf.PI * 2f * 4.5f;
                float r = Mathf.Lerp(0.058f, 0.048f, f);
                pts[i] = new Vector3(Mathf.Cos(ang) * r, Mathf.Lerp(0.075f, -0.075f, f), Mathf.Sin(ang) * r);
                radii[i] = 0.0068f;
            }
            return CreateTubeMesh(pts, radii, 7, true);
        });

        private static Mesh GetMatchlockStockMesh() => GetOrCreateMesh("matchlock_stock", () =>
        {
            Vector3[] pts = { new Vector3(0f, -0.34f, -0.088f), new Vector3(0f, -0.24f, -0.056f), new Vector3(0f, -0.11f, -0.022f), new Vector3(0f, 0.02f, -0.004f), new Vector3(0f, 0.18f, 0.004f), new Vector3(0f, 0.52f, 0.006f), new Vector3(0f, 0.86f, 0.006f) };
            float[] radii = { 0.028f, 0.025f, 0.021f, 0.023f, 0.021f, 0.017f, 0.013f };
            return CreateTubeMesh(pts, radii, 8, true);
        });

        private static Mesh GetOctagonalBarrelMesh(float len, float rBot, float rTop) =>
            GetOrCreateMesh($"oct_barrel_{Mathf.RoundToInt(len * 100)}", () =>
            {
                Vector2[] profile = { new Vector2(0.001f, 0f), new Vector2(rBot, 0f), new Vector2(rBot * 0.94f, len * 0.25f), new Vector2(rTop, len * 0.94f), new Vector2(rTop * 1.16f, len), new Vector2(rTop * 0.65f, len) };
                return CreateLatheMesh(profile, 8, 1f, 1f, 1f);
            });

        private static Mesh GetSerpentineMesh() => GetOrCreateMesh("serpentine", () =>
        {
            Vector3[] pts = { new Vector3(0f, -0.01f, 0f), new Vector3(0.006f, 0.022f, 0.012f), new Vector3(0.010f, 0.055f, 0.030f), new Vector3(0.008f, 0.085f, 0.036f) };
            float[] radii = { 0.006f, 0.0055f, 0.005f, 0.007f };
            return CreateTubeMesh(pts, radii, 6, true);
        });

        private static Mesh GetBandRingMesh(float r, float h) =>
            GetOrCreateMesh($"band_{Mathf.RoundToInt(r * 1000)}_{Mathf.RoundToInt(h * 1000)}", () =>
            {
                Vector2[] profile = { new Vector2(r, -h * 0.5f), new Vector2(r * 1.06f, 0f), new Vector2(r, h * 0.5f) };
                return CreateLatheMesh(profile, 12, 1f, 1f, 1f);
            });

        private static Mesh GetSpearShaftMesh(float length, float rBot, float rTop) =>
            GetOrCreateMesh($"shaft_{Mathf.RoundToInt(length * 100)}_{Mathf.RoundToInt(rBot * 1000)}", () =>
            {
                Vector2[] profile = { new Vector2(0.001f, 0f), new Vector2(rBot, 0f), new Vector2(Mathf.Lerp(rBot, rTop, 0.5f), length * 0.5f), new Vector2(rTop, length), new Vector2(0.001f, length) };
                return CreateLatheMesh(profile, 10, 1f, 1f, 1f);
            });

        private static Mesh GetDiamondSpearheadMesh() => GetOrCreateMesh("diamond_spearhead", () =>
        {
            var verts = new List<Vector3>
            {
                new Vector3(0.015f, 0.0f, 0f), new Vector3(0f, 0.0f, 0.015f), new Vector3(-0.015f, 0.0f, 0f), new Vector3(0f, 0.0f, -0.015f),
                new Vector3(0.012f, 0.075f, 0f), new Vector3(0f, 0.075f, 0.012f), new Vector3(-0.012f, 0.075f, 0f), new Vector3(0f, 0.075f, -0.012f),
                new Vector3(0.024f, 0.145f, 0f), new Vector3(0f, 0.145f, 0.011f), new Vector3(-0.024f, 0.145f, 0f), new Vector3(0f, 0.145f, -0.011f),
                new Vector3(0f, 0.345f, 0f)
            };
            var tris = new List<int>();
            for (int i = 0; i < 4; i++)
            {
                int n = (i + 1) % 4;
                tris.Add(i); tris.Add(4 + i); tris.Add(n);
                tris.Add(n); tris.Add(4 + i); tris.Add(4 + n);
                tris.Add(4 + i); tris.Add(8 + i); tris.Add(4 + n);
                tris.Add(4 + n); tris.Add(8 + i); tris.Add(8 + n);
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
                Vector2[] profile = { new Vector2(radius, -length), new Vector2(radius * 0.85f, -length * 0.48f), new Vector2(radius * 0.45f, -length * 0.10f), new Vector2(0.016f, 0f) };
                return CreateLatheMesh(profile, 12, 1f, 1f, 1f);
            });

        private static Mesh GetRecurveBowMesh() => GetOrCreateMesh("recurve_bow", () =>
        {
            Vector3[] pts =
            {
                new Vector3(0f, -0.60f, -0.145f), new Vector3(0f, -0.52f, -0.035f), new Vector3(0f, -0.36f, 0.085f),
                new Vector3(0f, -0.18f, 0.055f), new Vector3(0f, 0.00f, 0.000f), new Vector3(0f, 0.18f, 0.055f),
                new Vector3(0f, 0.36f, 0.085f), new Vector3(0f, 0.52f, -0.035f), new Vector3(0f, 0.60f, -0.145f),
            };
            float[] radii = { 0.007f, 0.011f, 0.015f, 0.017f, 0.019f, 0.017f, 0.015f, 0.011f, 0.007f };
            return CreateTubeMesh(pts, radii, 8, true);
        });

        private static Mesh GetQuiverMesh() => GetOrCreateMesh("quiver", () =>
        {
            Vector2[] profile = { new Vector2(0.001f, -0.24f), new Vector2(0.044f, -0.22f), new Vector2(0.052f, -0.04f), new Vector2(0.068f, 0.14f), new Vector2(0.072f, 0.22f), new Vector2(0.056f, 0.22f) };
            return CreateLatheMesh(profile, 14, 1.0f, 0.72f, 1f);
        });

        private static Mesh GetCurvedScabbardMesh() => GetOrCreateMesh("curved_scabbard", () =>
        {
            Vector3[] pts = { new Vector3(0f, 0.00f, 0.00f), new Vector3(0f, -0.22f, -0.012f), new Vector3(0f, -0.44f, -0.042f), new Vector3(0f, -0.66f, -0.095f), new Vector3(0f, -0.78f, -0.132f) };
            float[] radii = { 0.022f, 0.021f, 0.020f, 0.018f, 0.013f };
            return CreateTubeMesh(pts, radii, 8, true);
        });

        private static Mesh GetSaberGuardMesh() => GetOrCreateMesh("saber_guard", () =>
        {
            Vector2[] profile = { new Vector2(0.001f, -0.008f), new Vector2(0.042f, -0.006f), new Vector2(0.046f, 0.002f), new Vector2(0.040f, 0.010f), new Vector2(0.001f, 0.010f) };
            return CreateLatheMesh(profile, 12, 1f, 1.1f, 1f);
        });

        private static Mesh GetCurvedSaberBladeMesh() => GetOrCreateMesh("saber_blade", () =>
        {
            const int segs = 12;
            var verts = new List<Vector3>();
            var tris = new List<int>();
            for (int i = 0; i <= segs; i++)
            {
                float f = (float)i / segs;
                float y = f * 0.74f;
                float curveZ = f * f * 0.11f;
                float width = Mathf.Lerp(0.034f, 0.003f, Mathf.Pow(f, 2.4f));
                float spineThick = Mathf.Lerp(0.0065f, 0.0015f, f);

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
            Vector2[] profile = { new Vector2(0.005f, 0f), new Vector2(0.011f, 0.018f), new Vector2(0.001f, 0.062f) };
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
            CreateLatheMesh(new[] { new Vector2(0.5f, -1f), new Vector2(0.5f, 1f) }, 8, 1f, 1f, 1f));

        private static Mesh GetUnitQuadMesh() => GetOrCreateMesh("unit_quad", () =>
        {
            Mesh m = new Mesh { name = "UnitQuad" };
            m.SetVertices(new[] { new Vector3(-0.5f, -0.5f, 0f), new Vector3(0.5f, -0.5f, 0f), new Vector3(0.5f, 0.5f, 0f), new Vector3(-0.5f, 0.5f, 0f) });
            m.SetUVs(0, new[] { new Vector2(0f, 0f), new Vector2(1f, 0f), new Vector2(1f, 1f), new Vector2(0f, 1f) });
            m.SetTriangles(new[] { 0, 2, 1, 0, 3, 2 }, 0);
            m.RecalculateNormals();
            return m;
        });

        // ------------------------------------------------------------------
        // 核心程序化几何生成器（全外向法线绕序已验证）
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
                    int idx = r * cols + c;
                    verts[idx] = new Vector3(Mathf.Sin(ang) * radius * xScale, y, Mathf.Cos(ang) * radius * zScale);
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
                    tris[ti++] = a; tris[ti++] = b; tris[ti++] = d;
                    tris[ti++] = b; tris[ti++] = e; tris[ti++] = d;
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
                        verts.Add(new Vector3(Mathf.Sin(ang) * curR, y, (Mathf.Cos(ang) * curR) - radius));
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
                    tris.Add(a); tris.Add(c); tris.Add(b);
                    tris.Add(b); tris.Add(c); tris.Add(d);

                    int ia = layerSize + a;
                    int ib = layerSize + b;
                    int ic = layerSize + c;
                    int id = layerSize + d;
                    tris.Add(ia); tris.Add(ib); tris.Add(ic);
                    tris.Add(ib); tris.Add(id); tris.Add(ic);
                }
            }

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
        // 节点与缓存辅助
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

        private static CombinedBoneAsset GetOrCreateCombinedBone(string key, Func<CombinedBoneAsset> factory)
        {
            if (CombinedBoneCache.TryGetValue(key, out CombinedBoneAsset cached) && cached != null && cached.Mesh != null)
                return cached;
            CombinedBoneAsset asset = factory();
            CombinedBoneCache[key] = asset;
            return asset;
        }

        private static Transform CreateNode(string name, Transform parent, Vector3 localPos)
        {
            GameObject go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPos;
            return go.transform;
        }

        private static GameObject AttachCombinedBone(string name, Transform parent, CombinedBoneAsset asset)
        {
            GameObject go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = asset.Mesh;
            MeshRenderer mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterials = asset.Materials;
            mr.shadowCastingMode = ShadowCastingMode.On;
            mr.receiveShadows = true;
            return go;
        }

        private static GameObject AttachSingleMesh(
            string name, Transform parent, Mesh mesh, Material material,
            Vector3 localPos, Quaternion localRot, Vector3 localScale)
        {
            GameObject go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPos;
            go.transform.localRotation = localRot;
            go.transform.localScale = localScale;

            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            MeshRenderer mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = material;
            mr.shadowCastingMode = ShadowCastingMode.On;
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
    }
}
