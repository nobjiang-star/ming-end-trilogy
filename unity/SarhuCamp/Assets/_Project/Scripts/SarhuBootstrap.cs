// ============================================================================
// 模块：SarhuBootstrap（M1 正式场景主引导器）
// 职责：挂载于 SarhuCampBattle.unity，负责启动并串联地形环境、精细三步兵模型、
//       纯 C# RTS 仿真引擎、战场特效、3D 空间音效、New Input System 相机与原创刻本 HUD。
// 依据：ADR-018（Unity 6000.6.10f1 + URP 3D，Steam Desktop M1 垂直切片）
// ============================================================================
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using SarhuCamp.Art;
using SarhuCamp.Audio;
using SarhuCamp.CameraRig;
using SarhuCamp.Core;
using SarhuCamp.Sim;
using SarhuCamp.UI;
using SarhuCamp.Vfx;

namespace SarhuCamp
{
    /// <summary>
    /// 1619 萨尔浒山留营受攻 · Unity 6 M1 正式垂直切片主引导器（ADR-018）。
    /// 负责在运行时装配地形环境、精细三步兵单位、RTS 仿真、VFX、空间音效、相机与原创刻本 HUD。
    /// </summary>
    public class SarhuBootstrap : MonoBehaviour
    {
        public SarhuSimulation Simulation { get; private set; }
        public SarhuRtsCameraController CameraController { get; private set; }
        public SarhuAudioManager AudioManager { get; private set; }
        public SarhuHudController HudController { get; private set; }
        public SarhuVfxController VfxController { get; private set; }
        public SarhuEnvironmentController EnvironmentController { get; private set; }

        private Transform unitsRoot;
        private readonly Dictionary<string, SarhuSoldierRig> soldierRigs = new Dictionary<string, SarhuSoldierRig>(128);
        private readonly HashSet<string> activeIdsBuffer = new HashSet<string>();
        private readonly List<string> removeIdsBuffer = new List<string>(32);

        private GameObject clickPulseGo;
        private Material clickPulseMat;
        private float clickPulseAge = 99f;

        private void Awake()
        {
            Application.targetFrameRate = 60;

            var mainCam = UnityEngine.Camera.main;
            if (mainCam == null)
            {
                var camGo = new GameObject("Main Camera");
                camGo.tag = "MainCamera";
                mainCam = camGo.AddComponent<UnityEngine.Camera>();
                camGo.AddComponent<AudioListener>();
            }
            else if (mainCam.GetComponent<AudioListener>() == null)
            {
                mainCam.gameObject.AddComponent<AudioListener>();
            }

            mainCam.allowHDR = true;
            var camData = mainCam.GetComponent<UniversalAdditionalCameraData>();
            if (camData == null) camData = mainCam.gameObject.AddComponent<UniversalAdditionalCameraData>();
            camData.renderPostProcessing = true;

            // 1. 辽东早春萨尔浒山留营环境与 150x150 高精地形
            var envRoot = new GameObject("BattlefieldEnvironment");
            envRoot.transform.SetParent(transform, false);
            EnvironmentController = SarhuEnvironmentBuilder.Build(envRoot.transform);

            // 2. 兵员父节点
            var unitsGo = new GameObject("BattleUnits");
            unitsGo.transform.SetParent(transform, false);
            unitsRoot = unitsGo.transform;

            // 3. 战场特效管理器
            var vfxGo = new GameObject("BattleVfx");
            vfxGo.transform.SetParent(transform, false);
            VfxController = vfxGo.AddComponent<SarhuVfxController>();
            VfxController.Initialize();

            // 4. 3D 空间战场音效引擎
            var audioGo = new GameObject("BattleAudio");
            audioGo.transform.SetParent(transform, false);
            AudioManager = audioGo.AddComponent<SarhuAudioManager>();
            AudioManager.EnsureInitialized();

            // 5. 纯 C# 编队制 RTS 模拟引擎
            Simulation = new SarhuSimulation();

            // 6. 地面移动点击脉冲环
            BuildClickPulseRing();

            // 7. RTS 相机与 New Input System 控制器
            var camRigGo = new GameObject("RtsCameraController");
            camRigGo.transform.SetParent(transform, false);
            CameraController = camRigGo.AddComponent<SarhuRtsCameraController>();
            CameraController.Initialize(mainCam, Simulation, TriggerMovePulse);
            CameraController.onToggleMuteRequested = ToggleMute;

            // 8. 原创明代刻本 / 舆图 uGUI HUD
            var hudGo = new GameObject("OriginalHud");
            hudGo.transform.SetParent(transform, false);
            HudController = hudGo.AddComponent<SarhuHudController>();
            HudController.Initialize(mainCam, new HudCallbacks
            {
                onCommand = HandleHudCommand,
                onSelectSquad = HandleSelectSquad,
                onMinimapNavigate = (wx, wz) => CameraController.NavigateTo(wx, wz),
                onTogglePause = () => Simulation.TogglePause(),
                onReset = ResetBattle,
                onToggleMute = ToggleMute,
                onToggleInspectMode = () => CameraController.SetInspectMode(!CameraController.IsInspectMode),
                onFocusCamp = () => CameraController.FocusCamp(),
                onFocusWithdraw = () => CameraController.FocusWithdraw(),
            });

            // 同步首帧士兵姿态与 HUD
            var initial = Simulation.GetSnapshot();
            SyncSoldiers(initial, 0.016f);
            VfxController.UpdateOverlays(initial, 0.016f);
            HudController.UpdateHud(
                initial,
                CameraController.TargetPosition,
                CameraController.CurrentDist,
                CameraController.IsInspectMode,
                AudioManager.IsMuted,
                CameraController.ActiveSelectionScreenRect);
        }

        private void Update()
        {
            float dt = Mathf.Clamp(Time.deltaTime, 0.001f, 0.05f);
            var snapshot = Simulation.Step(dt);

            if (snapshot.events.Count > 0)
            {
                VfxController.SpawnFromEvents(snapshot.events);
                AudioManager.PlayEvents(snapshot.events);
            }

            SyncSoldiers(snapshot, dt);
            VfxController.UpdateOverlays(snapshot, dt);
            UpdateClickPulse(dt);

            HudController.UpdateHud(
                snapshot,
                CameraController.TargetPosition,
                CameraController.CurrentDist,
                CameraController.IsInspectMode,
                AudioManager.IsMuted,
                CameraController.ActiveSelectionScreenRect);
        }

        public void ResetBattle()
        {
            foreach (var kv in soldierRigs)
            {
                if (kv.Value != null) Destroy(kv.Value.gameObject);
            }
            soldierRigs.Clear();

            Simulation.Reset();
            CameraController.SetInspectMode(false);
            CameraController.FocusCamp();

            var snap = Simulation.GetSnapshot();
            SyncSoldiers(snap, 0.016f);
        }

        private void ToggleMute()
        {
            AudioManager.SetMuted(!AudioManager.IsMuted);
        }

        private void HandleHudCommand(SquadCommand cmd)
        {
            if (cmd == SquadCommand.Move) return;
            Simulation.IssueCommand(cmd);
        }

        private void HandleSelectSquad(string squadId, bool additive)
        {
            Simulation.SelectSquads(new[] { squadId }, additive);
            if (CameraController.IsInspectMode)
            {
                CameraController.SetInspectMode(true);
            }
        }

        private void SyncSoldiers(SimulationSnapshot snapshot, float dt)
        {
            activeIdsBuffer.Clear();
            var list = snapshot.soldiers;
            for (int i = 0; i < list.Count; i++)
            {
                SoldierSnapshot snap = list[i];
                activeIdsBuffer.Add(snap.id);

                if (!soldierRigs.TryGetValue(snap.id, out var rig) || rig == null)
                {
                    int seed = StableHash(snap.id);
                    rig = SarhuUnitBuilder.CreateSoldier(snap.unitType, seed, unitsRoot);
                    rig.name = snap.id;
                    soldierRigs[snap.id] = rig;
                }
                rig.ApplySnapshot(snap, dt);
            }

            removeIdsBuffer.Clear();
            foreach (var kv in soldierRigs)
            {
                if (!activeIdsBuffer.Contains(kv.Key))
                {
                    removeIdsBuffer.Add(kv.Key);
                }
            }
            for (int i = 0; i < removeIdsBuffer.Count; i++)
            {
                string id = removeIdsBuffer[i];
                if (soldierRigs.TryGetValue(id, out var rig) && rig != null)
                {
                    Destroy(rig.gameObject);
                }
                soldierRigs.Remove(id);
            }
        }

        private void BuildClickPulseRing()
        {
            clickPulseGo = new GameObject("MoveClickPulse");
            clickPulseGo.transform.SetParent(transform, false);
            var mf = clickPulseGo.AddComponent<MeshFilter>();
            var mr = clickPulseGo.AddComponent<MeshRenderer>();
            mr.shadowCastingMode = ShadowCastingMode.Off;
            mr.receiveShadows = false;

            const int segs = 32;
            const float rIn = 0.55f;
            const float rOut = 0.82f;
            var verts = new Vector3[segs * 2];
            var tris = new int[segs * 6];
            for (int i = 0; i < segs; i++)
            {
                float a = (i / (float)segs) * Mathf.PI * 2f;
                float c = Mathf.Cos(a);
                float s = Mathf.Sin(a);
                verts[i * 2] = new Vector3(c * rIn, 0f, s * rIn);
                verts[i * 2 + 1] = new Vector3(c * rOut, 0f, s * rOut);

                int next = (i + 1) % segs;
                int t = i * 6;
                tris[t] = i * 2;
                tris[t + 1] = next * 2 + 1;
                tris[t + 2] = i * 2 + 1;
                tris[t + 3] = i * 2;
                tris[t + 4] = next * 2;
                tris[t + 5] = next * 2 + 1;
            }
            var mesh = new Mesh { name = "ClickPulseRingMesh" };
            mesh.vertices = verts;
            mesh.triangles = tris;
            mesh.RecalculateNormals();
            mf.sharedMesh = mesh;

            var shader = Shader.Find("Universal Render Pipeline/Unlit");
            if (shader == null && GraphicsSettings.currentRenderPipeline != null)
                shader = GraphicsSettings.currentRenderPipeline.defaultMaterial.shader;
            clickPulseMat = new Material(shader);
            clickPulseMat.SetFloat("_Surface", 1f);
            clickPulseMat.SetInt("_SrcBlend", (int)BlendMode.SrcAlpha);
            clickPulseMat.SetInt("_DstBlend", (int)BlendMode.OneMinusSrcAlpha);
            clickPulseMat.SetInt("_ZWrite", 0);
            clickPulseMat.renderQueue = (int)RenderQueue.Transparent + 5;
            clickPulseMat.SetColor("_BaseColor", new Color(0.90f, 0.75f, 0.42f, 0f));
            mr.sharedMaterial = clickPulseMat;
            clickPulseGo.SetActive(false);
        }

        private void TriggerMovePulse(Vector3 pos)
        {
            if (clickPulseGo == null) return;
            clickPulseGo.transform.position = new Vector3(pos.x, SarhuTerrainMath.SampleHeight(pos.x, pos.z) + 0.14f, pos.z);
            clickPulseGo.transform.localScale = Vector3.one * 0.55f;
            clickPulseGo.SetActive(true);
            clickPulseAge = 0f;
        }

        private void UpdateClickPulse(float dt)
        {
            if (clickPulseGo == null || !clickPulseGo.activeSelf) return;
            clickPulseAge += dt;
            const float dur = 0.65f;
            if (clickPulseAge >= dur)
            {
                clickPulseGo.SetActive(false);
                return;
            }
            float t = clickPulseAge / dur;
            clickPulseGo.transform.localScale = Vector3.one * (0.55f + t * 2.2f);
            clickPulseMat.SetColor("_BaseColor", new Color(0.90f, 0.75f, 0.42f, (1f - t) * 0.85f));
        }

        private static int StableHash(string s)
        {
            unchecked
            {
                int h = (int)2166136261;
                for (int i = 0; i < s.Length; i++)
                {
                    h ^= s[i];
                    h *= 16777619;
                }
                return h;
            }
        }
    }
}
