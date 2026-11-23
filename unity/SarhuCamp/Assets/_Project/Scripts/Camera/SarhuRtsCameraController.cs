// ============================================================================
// 模块：SarhuRtsCameraController（M2-Grand 360x360 雪寒山河 RTS 相机与拖拽布阵控制器）
// 职责：Unity 6 InputSystem 驱动平滑大视野缩放（6m-148m）、650m 地形射线求交、
//       1-9 编队点选与 0/Ctrl+A 全选、右键单点行军与按住拖拽拉横阵定朝向、
//       留营/冰河渡口/撤离路快跳，以及 7 兵种（含骑兵）近距审模特写视角。
// ============================================================================
using System;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.InputSystem;
using SarhuCamp.Audio;
using SarhuCamp.Core;
using SarhuCamp.Sim;

namespace SarhuCamp.CameraRig
{
    /// <summary>
    /// 1619 萨尔浒雪寒山河大战场 —— Unity 6 InputSystem RTS 战术相机与拖拽布阵交互控制器（ADR-020）。
    /// </summary>
    public class SarhuRtsCameraController : MonoBehaviour
    {
        private const float MinNormalDist = 6.0f;
        private const float MaxNormalDist = 148.0f;
        private const float MinInspectDist = 2.8f;
        private const float MaxInspectDist = 18.0f;
        private const float InspectInfantryDist = 4.4f;
        private const float InspectCavalryDist = 5.6f;
        private const float InspectDefaultPitchRad = 17f * Mathf.Deg2Rad;
        private const float LeftDragThresholdPx = 6f;
        private const float RightDragThresholdPx = 18f;

        private UnityEngine.Camera cam;
        private SarhuSimulation sim;
        private Action<Vector3> onMovePulse;
        private bool initialized;

        /// <summary>可选静音热键 [M] 外部回调（未绑定时自动回退至场景 SarhuAudioManager）</summary>
        public Action onToggleMuteRequested;

        /// <summary>右键拖拽拉阵型线实时地面预览回调：(active, startXZ, endXZ, facingRad)</summary>
        public Action<bool, Vector2, Vector2, float> onFormationPreview;

        // 轨道相机当前与目标参数（角度均为弧度）
        private Vector3 camTarget = new Vector3(-22f, 0f, -4f);
        private Vector3 camGoalTarget = new Vector3(-22f, 0f, -4f);
        private float camYaw = -0.68f;
        private float camGoalYaw = -0.68f;
        private float camPitch = 0.72f;
        private float camGoalPitch = 0.72f;
        private float camDist = 66f;
        private float camGoalDist = 66f;

        // 审模特写视角状态
        private bool inspectMode;
        private UnitType? inspectFocusType;
        private Vector3 savedTarget;
        private float savedYaw;
        private float savedPitch;
        private float savedDist;

        // 左键框选状态
        private bool isDraggingBox;
        private bool isRotatingCam;
        private Vector2 dragStartScreen;
        private Rect? activeSelectionScreenRect;

        // 右键拖拽拉阵型线状态
        private bool isRightDragging;
        private bool rDragHasMoved;
        private Vector2 rDragStartScreen;
        private Vector2 rDragStartWorld;
        private Vector2 rDragEndWorld;

        private readonly List<string> boxSelectBuffer = new List<string>(12);
        private readonly List<string> singleSelectBuffer = new List<string>(1);

        public bool IsInspectMode => inspectMode;
        public Vector3 TargetPosition => camTarget;
        public float CurrentYaw => camYaw;
        public float CurrentDist => camDist;
        public Rect? ActiveSelectionScreenRect => activeSelectionScreenRect;

        public void Initialize(UnityEngine.Camera cam, SarhuSimulation sim, Action<Vector3> onMovePulse)
        {
            this.cam = cam;
            this.sim = sim;
            this.onMovePulse = onMovePulse;
            initialized = true;

            if (this.cam != null)
            {
                this.cam.farClipPlane = Mathf.Max(this.cam.farClipPlane, 950f);
            }

            ResetToOpeningOverview(instant: true);
        }

        public void ResetToOpeningOverview(bool instant = false)
        {
            if (inspectMode) SetInspectMode(false);
            ClearRightDragPreview();

            // 开场全景：俯瞰苏子河北岸界藩山吉林崖下杜松千人先锋大阵 (46, -12) 与浑河渡口
            float y = SarhuTerrainMath.SampleHeight(46f, -12f);
            camGoalTarget = new Vector3(46f, y, -12f);
            camGoalYaw = 0.56f;
            camGoalPitch = 0.52f;
            camGoalDist = 86f;

            if (instant)
            {
                camTarget = camGoalTarget;
                camYaw = camGoalYaw;
                camPitch = camGoalPitch;
                camDist = camGoalDist;
                ApplyCameraTransform(1f);
            }
        }

        public void FocusCamp()
        {
            if (inspectMode) SetInspectMode(false);
            ClearRightDragPreview();
            const float cx = 48f;
            const float cz = -14f;
            camGoalTarget = new Vector3(cx, SarhuTerrainMath.SampleHeight(cx, cz), cz);
            camGoalDist = 72f;
            camGoalPitch = 0.62f;
        }

        public void FocusFords()
        {
            if (inspectMode) SetInspectMode(false);
            ClearRightDragPreview();
            const float fx = -8f;
            const float fz = -36f;
            camGoalTarget = new Vector3(fx, SarhuTerrainMath.SampleHeight(fx, fz), fz);
            camGoalDist = 78f;
            camGoalPitch = 0.68f;
        }

        public void FocusWithdraw()
        {
            if (inspectMode) SetInspectMode(false);
            ClearRightDragPreview();
            // 聚焦浑河南岸萨尔浒山大营 (-68, 92)
            const float wx = -68f;
            const float wz = 92f;
            camGoalTarget = new Vector3(wx, SarhuTerrainMath.SampleHeight(wx, wz), wz);
            camGoalDist = 70f;
            camGoalPitch = 0.68f;
        }

        public void NavigateTo(float worldX, float worldZ)
        {
            if (inspectMode) SetInspectMode(false);
            float cx = Mathf.Clamp(worldX, -SarhuWorld.Half + 10f, SarhuWorld.Half - 10f);
            float cz = Mathf.Clamp(worldZ, -SarhuWorld.Half + 10f, SarhuWorld.Half - 10f);
            camGoalTarget = new Vector3(cx, SarhuTerrainMath.SampleHeight(cx, cz), cz);
        }

        public void SetInspectMode(bool active, UnitType? focusType = null)
        {
            if (active && !inspectMode)
            {
                savedTarget = camGoalTarget;
                savedYaw = camGoalYaw;
                savedPitch = camGoalPitch;
                savedDist = camGoalDist;
            }

            inspectMode = active;
            inspectFocusType = focusType;
            activeSelectionScreenRect = null;
            isDraggingBox = false;
            ClearRightDragPreview();

            if (active)
            {
                FocusInspectOnUnit(focusType);
            }
            else
            {
                camGoalTarget = new Vector3(savedTarget.x, SarhuTerrainMath.SampleHeight(savedTarget.x, savedTarget.z), savedTarget.z);
                camGoalYaw = savedYaw;
                camGoalPitch = savedPitch;
                camGoalDist = savedDist;
            }
        }

        /// <summary>瞬时切换相机机位（供自动化验收与评分脚本切角使用，距离放宽至 220m）</summary>
        public void SetCameraInstant(float x, float z, float dist, float pitch, float yaw)
        {
            inspectMode = false;
            inspectFocusType = null;
            activeSelectionScreenRect = null;
            isDraggingBox = false;
            ClearRightDragPreview();

            float safePitch = pitch > 1.58f ? pitch * Mathf.Deg2Rad : pitch;
            safePitch = Mathf.Clamp(safePitch, 0.14f, 1.42f);
            float safeDist = Mathf.Clamp(dist, 2.2f, 220f);

            float groundY = SarhuTerrainMath.SampleHeight(x, z);
            camGoalTarget = new Vector3(x, groundY, z);
            camTarget = camGoalTarget;
            camGoalDist = safeDist;
            camDist = safeDist;
            camGoalPitch = safePitch;
            camPitch = safePitch;
            camGoalYaw = yaw;
            camYaw = yaw;

            ApplyCameraTransform(1f);
        }

        private void Update()
        {
            if (!initialized || cam == null) return;

            float dt = Mathf.Min(Time.unscaledDeltaTime, 0.05f);
            HandleKeyboardShortcuts();
            HandleMouseInput();
            UpdateCameraMotion(dt);
        }

        // =====================================================================
        // 键盘快捷键（纯 UnityEngine.InputSystem）
        // =====================================================================

        private void HandleKeyboardShortcuts()
        {
            Keyboard kb = Keyboard.current;
            if (kb == null || sim == null) return;

            bool shift = kb.leftShiftKey.isPressed || kb.rightShiftKey.isPressed;
            bool ctrl = kb.leftCtrlKey.isPressed || kb.rightCtrlKey.isPressed ||
                        kb.leftCommandKey.isPressed || kb.rightCommandKey.isPressed;

            if (kb.spaceKey.wasPressedThisFrame)
            {
                sim.TogglePause();
            }
            else if (kb.hKey.wasPressedThisFrame)
            {
                sim.IssueCommand(SquadCommand.HoldFormation);
            }
            else if (kb.sKey.wasPressedThisFrame && shift)
            {
                sim.IssueCommand(SquadCommand.Stop);
            }
            else if (kb.rKey.wasPressedThisFrame)
            {
                sim.IssueCommand(SquadCommand.Withdraw);
            }
            else if (kb.mKey.wasPressedThisFrame)
            {
                if (onToggleMuteRequested != null)
                {
                    onToggleMuteRequested.Invoke();
                }
                else
                {
                    var audioMgr = FindAnyObjectByType<SarhuAudioManager>();
                    if (audioMgr != null) audioMgr.SetMuted(!audioMgr.IsMuted);
                }
            }
            else if (kb.vKey.wasPressedThisFrame)
            {
                SetInspectMode(!inspectMode);
            }
            else if (kb.fKey.wasPressedThisFrame)
            {
                FocusCamp();
            }
            else if (inspectMode && kb.tabKey.wasPressedThisFrame)
            {
                CycleInspectUnitType();
            }

            // 0 键或 Ctrl+A 全选明军在场编队
            if (kb.digit0Key.wasPressedThisFrame || (ctrl && kb.aKey.wasPressedThisFrame))
            {
                sim.SelectAllMingSquads();
            }

            // 1-9 点选明军第 1-9 队
            if (kb.digit1Key.wasPressedThisFrame) SelectMingBySlot(0, shift);
            else if (kb.digit2Key.wasPressedThisFrame) SelectMingBySlot(1, shift);
            else if (kb.digit3Key.wasPressedThisFrame) SelectMingBySlot(2, shift);
            else if (kb.digit4Key.wasPressedThisFrame) SelectMingBySlot(3, shift);
            else if (kb.digit5Key.wasPressedThisFrame) SelectMingBySlot(4, shift);
            else if (kb.digit6Key.wasPressedThisFrame) SelectMingBySlot(5, shift);
            else if (kb.digit7Key.wasPressedThisFrame) SelectMingBySlot(6, shift);
            else if (kb.digit8Key.wasPressedThisFrame) SelectMingBySlot(7, shift);
            else if (kb.digit9Key.wasPressedThisFrame) SelectMingBySlot(8, shift);
        }

        private void SelectMingBySlot(int slotIndex, bool additive)
        {
            SimulationSnapshot snap = sim.GetSnapshot();
            int seen = 0;
            for (int i = 0; i < snap.squads.Count; i++)
            {
                if (snap.squads[i].faction != Faction.Ming) continue;
                if (seen == slotIndex)
                {
                    singleSelectBuffer.Clear();
                    singleSelectBuffer.Add(snap.squads[i].id);
                    sim.SelectSquads(singleSelectBuffer, additive);
                    if (inspectMode) FocusInspectOnUnit(null);
                    return;
                }
                seen++;
            }
        }

        private void CycleInspectUnitType()
        {
            UnitType next = inspectFocusType switch
            {
                UnitType.MingSpearman => UnitType.MingShieldGuard,
                UnitType.MingShieldGuard => UnitType.MingMatchlock,
                UnitType.MingMatchlock => UnitType.MingCavalry,
                UnitType.MingCavalry => UnitType.LaterJinArcher,
                UnitType.LaterJinArcher => UnitType.LaterJinHeavyMelee,
                UnitType.LaterJinHeavyMelee => UnitType.LaterJinCavalry,
                _ => UnitType.MingSpearman
            };
            SetInspectMode(true, next);
        }

        // =====================================================================
        // 鼠标交互：滚轮缩放、中键旋转、左键点选/框选、右键点移/拖拽拉横阵
        // =====================================================================

        private void HandleMouseInput()
        {
            Mouse mouse = Mouse.current;
            if (mouse == null) return;

            Keyboard kb = Keyboard.current;
            bool shift = kb != null && (kb.leftShiftKey.isPressed || kb.rightShiftKey.isPressed);
            bool alt = kb != null && (kb.leftAltKey.isPressed || kb.rightAltKey.isPressed);
            bool pointerOverUi = IsPointerOverUi();
            Vector2 pointerPos = mouse.position.ReadValue();

            // 1. 滚轮平滑缩放（6m–148m，自动联动俯角）
            float scrollY = mouse.scroll.ReadValue().y;
            if (Mathf.Abs(scrollY) > 0.01f && !pointerOverUi)
            {
                float step = Mathf.Sign(scrollY);
                float factor = step < 0f ? 1.12f : 0.89f;
                float minD = inspectMode ? MinInspectDist : MinNormalDist;
                float maxD = inspectMode ? MaxInspectDist : MaxNormalDist;
                camGoalDist = Mathf.Clamp(camGoalDist * factor, minD, maxD);

                if (!inspectMode)
                {
                    float t = Mathf.InverseLerp(MinNormalDist, MaxNormalDist, camGoalDist);
                    camGoalPitch = Mathf.Lerp(0.34f, 1.04f, t);
                }
            }

            // 2. 中键（或 Alt+右键）旋转轨道视角
            if ((mouse.middleButton.wasPressedThisFrame || (mouse.rightButton.wasPressedThisFrame && alt)) && !pointerOverUi)
            {
                isRotatingCam = true;
            }
            if (mouse.middleButton.wasReleasedThisFrame || (mouse.rightButton.wasReleasedThisFrame && isRotatingCam))
            {
                isRotatingCam = false;
            }
            if (isRotatingCam)
            {
                Vector2 delta = mouse.delta.ReadValue();
                camGoalYaw -= delta.x * 0.0055f;
                camGoalPitch = Mathf.Clamp(camGoalPitch + delta.y * 0.0042f, 0.16f, 1.36f);
            }

            // 3. 左键点选 / 屏幕矩形拖拽框选明军编队
            if (mouse.leftButton.wasPressedThisFrame && !pointerOverUi)
            {
                isDraggingBox = true;
                dragStartScreen = pointerPos;
                activeSelectionScreenRect = null;
            }

            if (isDraggingBox && mouse.leftButton.isPressed)
            {
                float dx = Mathf.Abs(pointerPos.x - dragStartScreen.x);
                float dy = Mathf.Abs(pointerPos.y - dragStartScreen.y);
                if (dx > LeftDragThresholdPx || dy > LeftDragThresholdPx)
                {
                    float xMin = Mathf.Min(dragStartScreen.x, pointerPos.x);
                    float yMin = Mathf.Min(dragStartScreen.y, pointerPos.y);
                    activeSelectionScreenRect = new Rect(xMin, yMin, dx, dy);
                }
                else
                {
                    activeSelectionScreenRect = null;
                }
            }

            if (isDraggingBox && mouse.leftButton.wasReleasedThisFrame)
            {
                isDraggingBox = false;
                Rect? box = activeSelectionScreenRect;
                activeSelectionScreenRect = null;

                if (sim != null)
                {
                    if (!box.HasValue)
                    {
                        if (TryRaycastTerrain(pointerPos, out Vector3 hit))
                        {
                            sim.SelectSquadAt(hit.x, hit.z, shift);
                            if (inspectMode) FocusInspectOnUnit(null);
                        }
                    }
                    else
                    {
                        SelectSquadsInScreenRect(box.Value, shift);
                    }
                }
            }

            // 4. 右键单点行军 / 按住拖拽拉阵型线定朝向
            if (mouse.rightButton.wasPressedThisFrame && !alt && !pointerOverUi && sim != null)
            {
                if (TryRaycastTerrain(pointerPos, out Vector3 hit))
                {
                    isRightDragging = true;
                    rDragHasMoved = false;
                    rDragStartScreen = pointerPos;
                    rDragStartWorld = new Vector2(hit.x, hit.z);
                    rDragEndWorld = rDragStartWorld;
                }
            }

            if (isRightDragging && mouse.rightButton.isPressed)
            {
                if (Vector2.Distance(pointerPos, rDragStartScreen) > RightDragThresholdPx)
                {
                    if (TryRaycastTerrain(pointerPos, out Vector3 currHit))
                    {
                        rDragHasMoved = true;
                        rDragEndWorld = new Vector2(currHit.x, currHit.z);
                        Vector2 diff = rDragEndWorld - rDragStartWorld;
                        if (diff.sqrMagnitude > 0.25f)
                        {
                            Vector2 lineDir = diff.normalized;
                            // 左->右拖拽线对应的垂直朝前方向
                            Vector2 perp = new Vector2(-lineDir.y, lineDir.x);
                            float facing = Mathf.Atan2(perp.x, perp.y);
                            onFormationPreview?.Invoke(true, rDragStartWorld, rDragEndWorld, facing);
                        }
                    }
                }
                else if (rDragHasMoved)
                {
                    rDragHasMoved = false;
                    onFormationPreview?.Invoke(false, Vector2.zero, Vector2.zero, 0f);
                }
            }

            if (isRightDragging && mouse.rightButton.wasReleasedThisFrame)
            {
                bool dragged = rDragHasMoved && Vector2.Distance(rDragStartWorld, rDragEndWorld) > 1.2f;
                Vector2 startW = rDragStartWorld;
                Vector2 endW = rDragEndWorld;
                ClearRightDragPreview();

                if (sim != null)
                {
                    if (dragged)
                    {
                        sim.IssueMoveLine(startW, endW);
                    }
                    else
                    {
                        sim.IssueMove(startW.x, startW.y);
                        float gy = SarhuTerrainMath.SampleHeight(startW.x, startW.y);
                        onMovePulse?.Invoke(new Vector3(startW.x, gy, startW.y));
                    }
                }
            }
        }

        private void ClearRightDragPreview()
        {
            isRightDragging = false;
            rDragHasMoved = false;
            onFormationPreview?.Invoke(false, Vector2.zero, Vector2.zero, 0f);
        }

        private void SelectSquadsInScreenRect(Rect screenRect, bool additive)
        {
            SimulationSnapshot snap = sim.GetSnapshot();
            boxSelectBuffer.Clear();

            for (int i = 0; i < snap.squads.Count; i++)
            {
                SquadSnapshot sq = snap.squads[i];
                if (sq.faction != Faction.Ming || sq.evacuated || sq.aliveCount <= 0) continue;

                Vector3 worldPt = sq.center + Vector3.up * (sq.isCavalry ? 1.4f : 1.0f);
                Vector3 sp = cam.WorldToScreenPoint(worldPt);
                if (sp.z > 0f && screenRect.Contains(new Vector2(sp.x, sp.y)))
                {
                    boxSelectBuffer.Add(sq.id);
                }
            }

            sim.SelectSquads(boxSelectBuffer, additive);
        }

        // =====================================================================
        // 相机平滑移动与审模环绕更新
        // =====================================================================

        private void UpdateCameraMotion(float dt)
        {
            Keyboard kb = Keyboard.current;

            if (inspectMode)
            {
                float orbitSpeed = 0.24f;
                if (kb != null)
                {
                    if (kb.qKey.isPressed) orbitSpeed += 1.15f;
                    if (kb.eKey.isPressed) orbitSpeed -= 1.15f;
                }
                camGoalYaw += orbitSpeed * dt;

                if (TryFindInspectSoldier(inspectFocusType, out SoldierSnapshot soldier))
                {
                    float yOff = SarhuUnitRules.IsCavalry(soldier.unitType) ? 1.38f : 1.02f;
                    camGoalTarget = new Vector3(soldier.position.x, soldier.position.y + yOff, soldier.position.z);
                }
            }
            else if (kb != null)
            {
                bool shift = kb.leftShiftKey.isPressed || kb.rightShiftKey.isPressed;
                bool ctrl = kb.leftCtrlKey.isPressed || kb.rightCtrlKey.isPressed ||
                            kb.leftCommandKey.isPressed || kb.rightCommandKey.isPressed;
                float fwd = 0f;
                float right = 0f;

                if (kb.wKey.isPressed || kb.upArrowKey.isPressed) fwd += 1f;
                if ((kb.sKey.isPressed && !shift) || kb.downArrowKey.isPressed) fwd -= 1f;
                if (kb.dKey.isPressed || kb.rightArrowKey.isPressed) right += 1f;
                if ((kb.aKey.isPressed && !ctrl) || kb.leftArrowKey.isPressed) right -= 1f;

                if (kb.qKey.isPressed) camGoalYaw += 1.35f * dt;
                if (kb.eKey.isPressed) camGoalYaw -= 1.35f * dt;

                if (Mathf.Abs(fwd) > 0.01f || Mathf.Abs(right) > 0.01f)
                {
                    Vector3 camFwd = cam.transform.forward;
                    camFwd.y = 0f;
                    if (camFwd.sqrMagnitude < 1e-4f) camFwd = Vector3.forward;
                    camFwd.Normalize();

                    Vector3 camRight = cam.transform.right;
                    camRight.y = 0f;
                    if (camRight.sqrMagnitude < 1e-4f) camRight = Vector3.right;
                    camRight.Normalize();

                    Vector3 moveDir = (camFwd * fwd + camRight * right).normalized;
                    float panSpeed = (22f + camDist * 0.72f) * dt;
                    float nx = Mathf.Clamp(camGoalTarget.x + moveDir.x * panSpeed, -SarhuWorld.Half + 12f, SarhuWorld.Half - 12f);
                    float nz = Mathf.Clamp(camGoalTarget.z + moveDir.z * panSpeed, -SarhuWorld.Half + 12f, SarhuWorld.Half - 12f);
                    camGoalTarget = new Vector3(nx, SarhuTerrainMath.SampleHeight(nx, nz), nz);
                }
            }

            float alpha = 1f - Mathf.Exp(-dt * 8.8f);
            ApplyCameraTransform(alpha);
        }

        private void ApplyCameraTransform(float alpha)
        {
            camTarget = Vector3.Lerp(camTarget, camGoalTarget, alpha);
            camYaw = Mathf.Lerp(camYaw, camGoalYaw, alpha);
            camPitch = Mathf.Lerp(camPitch, camGoalPitch, alpha);
            camDist = Mathf.Lerp(camDist, camGoalDist, alpha);

            float horiz = Mathf.Cos(camPitch) * camDist;
            float vert = Mathf.Sin(camPitch) * camDist;
            float cx = camTarget.x + Mathf.Sin(camYaw) * horiz;
            float cz = camTarget.z + Mathf.Cos(camYaw) * horiz;
            float groundY = SarhuTerrainMath.SampleHeight(cx, cz);
            float minClearance = inspectMode ? 0.65f : 1.55f;
            float cy = Mathf.Max(groundY + minClearance, camTarget.y + vert);

            cam.transform.position = new Vector3(cx, cy, cz);
            cam.transform.LookAt(camTarget);
        }

        private void FocusInspectOnUnit(UnitType? focusType)
        {
            if (TryFindInspectSoldier(focusType, out SoldierSnapshot s))
            {
                bool isCav = SarhuUnitRules.IsCavalry(s.unitType);
                camGoalTarget = new Vector3(s.position.x, s.position.y + (isCav ? 1.38f : 1.02f), s.position.z);
                camGoalDist = isCav ? InspectCavalryDist : InspectInfantryDist;
                camGoalPitch = InspectDefaultPitchRad;
                camGoalYaw = s.facing + 0.52f;

                camTarget = camGoalTarget;
                camDist = camGoalDist;
                camPitch = camGoalPitch;
                camYaw = camGoalYaw;
                ApplyCameraTransform(1f);
            }
        }

        private bool TryFindInspectSoldier(UnitType? focusType, out SoldierSnapshot result)
        {
            result = default;
            if (sim == null) return false;
            SimulationSnapshot snap = sim.GetSnapshot();

            if (focusType.HasValue)
            {
                for (int i = 0; i < snap.soldiers.Count; i++)
                {
                    if (snap.soldiers[i].alive && snap.soldiers[i].unitType == focusType.Value)
                    {
                        result = snap.soldiers[i];
                        return true;
                    }
                }
            }

            string selectedSquadId = null;
            for (int i = 0; i < snap.squads.Count; i++)
            {
                if (snap.squads[i].selected && snap.squads[i].aliveCount > 0 && !snap.squads[i].evacuated)
                {
                    selectedSquadId = snap.squads[i].id;
                    break;
                }
            }

            if (!string.IsNullOrEmpty(selectedSquadId))
            {
                for (int i = 0; i < snap.soldiers.Count; i++)
                {
                    if (snap.soldiers[i].alive && string.Equals(snap.soldiers[i].squadId, selectedSquadId, StringComparison.Ordinal))
                    {
                        result = snap.soldiers[i];
                        return true;
                    }
                }
            }

            for (int i = 0; i < snap.soldiers.Count; i++)
            {
                if (snap.soldiers[i].alive && snap.soldiers[i].faction == Faction.Ming)
                {
                    result = snap.soldiers[i];
                    return true;
                }
            }

            return false;
        }

        // =====================================================================
        // UI 穿透检测与 650m 确定性地形射线求交（物理 + 数学高度场双保险）
        // =====================================================================

        private static bool IsPointerOverUi()
        {
            return EventSystem.current != null && EventSystem.current.IsPointerOverGameObject();
        }

        private bool TryRaycastTerrain(Vector2 screenPos, out Vector3 hitPoint)
        {
            Ray ray = cam.ScreenPointToRay(screenPos);
            if (Physics.Raycast(ray, out RaycastHit physHit, 650f))
            {
                hitPoint = physHit.point;
                return true;
            }

            const float maxDist = 650f;
            const float step = 2.0f;
            float prevT = 0f;
            Vector3 prevP = ray.origin;
            float prevDiff = prevP.y - SarhuTerrainMath.SampleHeight(prevP.x, prevP.z);

            for (float t = step; t <= maxDist; t += step)
            {
                Vector3 p = ray.origin + ray.direction * t;
                float diff = p.y - SarhuTerrainMath.SampleHeight(p.x, p.z);
                if (diff <= 0f && prevDiff > 0f)
                {
                    float lo = prevT;
                    float hi = t;
                    for (int k = 0; k < 7; k++)
                    {
                        float mid = 0.5f * (lo + hi);
                        Vector3 mp = ray.origin + ray.direction * mid;
                        if (mp.y - SarhuTerrainMath.SampleHeight(mp.x, mp.z) > 0f) lo = mid;
                        else hi = mid;
                    }
                    Vector3 finalP = ray.origin + ray.direction * (0.5f * (lo + hi));
                    finalP.y = SarhuTerrainMath.SampleHeight(finalP.x, finalP.z);
                    hitPoint = finalP;
                    return true;
                }
                prevT = t;
                prevDiff = diff;
            }

            hitPoint = Vector3.zero;
            return false;
        }
    }
}
