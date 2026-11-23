// ============================================================================
// 模块：SarhuVfxController（对象池化战场特效与地面战术可读层）
// 职责：驱动火绳枪短促口焰与白灰慢漂体积硝烟（无开花爆炸火球）、抛物线插地羽箭、
//       近战扬尘与金铁火花，以及编队秩序微光环、选中描边圈与细精致移动/撤离箭头。
// ============================================================================
using System;
using System.Collections.Generic;
using SarhuCamp.Art;
using SarhuCamp.Core;
using UnityEngine;
using UnityEngine.Rendering;

namespace SarhuCamp.Vfx
{
    /// <summary>
    /// 萨尔浒战场特效与克制战术地面指示层控制器（URP 17 兼容，零 Standard Shader，零废弃 API）。
    /// 负责：火绳枪短促口焰与慢速东南漂移白灰硝烟、抛物线羽箭插地、近战扬尘与微弱金铁火花，
    /// 以及编队选中白描边环、秩序微光环与移动（象牙白）/撤离（淡金）贴地指令箭头。
    /// </summary>
    public class SarhuVfxController : MonoBehaviour
    {
        private static readonly Vector3 EarlySpringWind = new Vector3(1.18f, 0f, 0.72f);
        private static readonly int BaseColorId = Shader.PropertyToID("_BaseColor");

        private bool _initialized;
        private Transform _vfxRoot;
        private Transform _overlayRoot;

        // 共享网格与材质
        private Mesh _quadMesh;
        private Mesh _arrowMesh;
        private Material _smokeMaterial;
        private Material _muzzleGlowMaterial;
        private Material _arrowMaterial;
        private Material _arrowTrailMaterial;
        private Material _overlayRingMaterial;
        private Material _commandLineMaterial;

        private MaterialPropertyBlock _propBlock;

        // ------------------------------------------------------------------
        // 对象池数据结构
        // ------------------------------------------------------------------

        private struct BillboardParticle
        {
            public bool Active;
            public GameObject Go;
            public Transform Tr;
            public MeshRenderer Mr;
            public Vector3 Pos;
            public Vector3 Vel;
            public float Age;
            public float Life;
            public float StartScale;
            public float EndScale;
            public float Roll;
            public float RollSpeed;
            public Color BaseColor;
            public float MaxAlpha;
            public float WindInfluence;
            public float Drag;
        }

        private struct ProjectileArrow
        {
            public bool Active;
            public bool Stuck;
            public GameObject Go;
            public Transform Tr;
            public LineRenderer Trail;
            public Vector3 StartPos;
            public Vector3 TargetPos;
            public float ArcHeight;
            public float FlightDuration;
            public float Elapsed;
            public float StuckTimer;
            public Vector3 PrevPos;
        }

        private sealed class SquadOverlayVisual
        {
            public GameObject Root;
            public Mesh OrderRingMesh;
            public MeshRenderer OrderRingMr;
            public Vector3[] OrderVerts;

            public Mesh SelectRingMesh;
            public MeshRenderer SelectRingMr;
            public Vector3[] SelectVerts;

            public LineRenderer CommandLine;
            public Mesh ArrowHeadMesh;
            public MeshRenderer ArrowHeadMr;
            public Transform ArrowHeadTr;

            public Vector2 LastCenter;
            public float LastRadius;
            public bool TouchedThisFrame;
        }

        private readonly List<BillboardParticle> _smokePool = new List<BillboardParticle>(180);
        private readonly List<BillboardParticle> _glowPool = new List<BillboardParticle>(64);
        private readonly List<ProjectileArrow> _arrowPool = new List<ProjectileArrow>(96);
        private readonly Dictionary<string, SquadOverlayVisual> _squadOverlays = new Dictionary<string, SquadOverlayVisual>(16);
        private readonly List<string> _overlayKeysScratch = new List<string>(16);

        private int _smokeCursor;
        private int _glowCursor;
        private int _arrowCursor;
        private int _rngState = 16190414;
        private float _pulseTime;

        // ------------------------------------------------------------------
        // 公共接口
        // ------------------------------------------------------------------

        public void Initialize()
        {
            if (_initialized) return;
            _initialized = true;
            _propBlock = new MaterialPropertyBlock();

            _vfxRoot = new GameObject("BattleVfxPool").transform;
            _vfxRoot.SetParent(transform, false);

            _overlayRoot = new GameObject("TacticalOverlays").transform;
            _overlayRoot.SetParent(transform, false);

            _quadMesh = CreateUnitQuad();
            _arrowMesh = CreateArrowCompositeMesh();

            _smokeMaterial = SarhuTextureFactory.CreateParticleMaterial(
                "VfxSmoke_URP", SarhuTextureFactory.SmokeTex, Color.white, false);
            _muzzleGlowMaterial = SarhuTextureFactory.CreateParticleMaterial(
                "VfxMuzzleGlow_URP", SarhuTextureFactory.GlowTex, Color.white, true);
            _arrowMaterial = SarhuTextureFactory.GetSpearShaftMaterial();
            _arrowTrailMaterial = SarhuTextureFactory.CreateUnlitMaterial(
                "VfxArrowWindStreak_URP", new Color(0.76f, 0.75f, 0.72f, 0.24f), null, true, false, true);
            _overlayRingMaterial = SarhuTextureFactory.CreateUnlitMaterial(
                "TacticalRing_URP", Color.white, null, true, false, true);
            _commandLineMaterial = SarhuTextureFactory.CreateUnlitMaterial(
                "TacticalCommandLine_URP", Color.white, null, true, false, true);

            PrewarmSmokePool(160);
            PrewarmGlowPool(56);
            PrewarmArrowPool(80);
        }

        public void SpawnFromEvents(IReadOnlyList<BattleEvent> events)
        {
            if (!_initialized) Initialize();
            if (events == null || events.Count == 0) return;

            for (int i = 0; i < events.Count; i++)
            {
                BattleEvent ev = events[i];
                switch (ev.type)
                {
                    case BattleEventType.MatchlockVolley:
                        SpawnMatchlockVolley(ev);
                        break;
                    case BattleEventType.ArrowVolley:
                        SpawnArrowVolley(ev);
                        break;
                    case BattleEventType.MeleeClash:
                        SpawnMeleeClash(ev);
                        break;
                    case BattleEventType.SoldierDown:
                        SpawnSoldierDownDust(ev);
                        break;
                }
            }
        }

        public void UpdateOverlays(SimulationSnapshot state, float dt)
        {
            if (!_initialized) Initialize();
            if (state == null) return;

            float simDt = state.paused ? 0f : Mathf.Clamp(dt, 0f, 0.1f);
            _pulseTime += Mathf.Clamp(dt, 0f, 0.1f);

            UpdateBillboards(_smokePool, simDt);
            UpdateBillboards(_glowPool, simDt);
            UpdateArrows(simDt);

            UpdateSquadGroundOverlays(state);
        }

        private void OnDestroy()
        {
            if (_quadMesh != null) Destroy(_quadMesh);
            if (_arrowMesh != null) Destroy(_arrowMesh);
            if (_smokeMaterial != null) Destroy(_smokeMaterial);
            if (_muzzleGlowMaterial != null) Destroy(_muzzleGlowMaterial);
            if (_arrowTrailMaterial != null) Destroy(_arrowTrailMaterial);
            if (_overlayRingMaterial != null) Destroy(_overlayRingMaterial);
            if (_commandLineMaterial != null) Destroy(_commandLineMaterial);

            if (_squadOverlays != null)
            {
                foreach (var kv in _squadOverlays)
                {
                    if (kv.Value == null) continue;
                    if (kv.Value.OrderRingMesh != null) Destroy(kv.Value.OrderRingMesh);
                    if (kv.Value.SelectRingMesh != null) Destroy(kv.Value.SelectRingMesh);
                    if (kv.Value.ArrowHeadMesh != null) Destroy(kv.Value.ArrowHeadMesh);
                }
                _squadOverlays.Clear();
            }
        }

        // ------------------------------------------------------------------
        // 战斗事件特效生成（严守美术圣经：白灰慢漂硝烟、无火球、无发光箭）
        // ------------------------------------------------------------------

        private void SpawnMatchlockVolley(BattleEvent ev)
        {
            Vector3 origin = GroundedPoint(ev.position, 1.32f);
            Vector3 fireDir = ev.hasTarget
                ? (GroundedPoint(ev.targetPosition, 1.2f) - origin).normalized
                : Vector3.forward;
            if (fireDir.sqrMagnitude < 1e-4f) fireDir = Vector3.forward;
            Vector3 right = Vector3.Cross(Vector3.up, fireDir).normalized;
            if (right.sqrMagnitude < 1e-4f) right = Vector3.right;

            int shots = Mathf.Clamp(ev.count > 0 ? ev.count : 6, 3, 12);
            for (int i = 0; i < shots; i++)
            {
                float spreadX = (NextFloat() - 0.5f) * 3.8f;
                float spreadZ = (NextFloat() - 0.5f) * 1.4f;
                Vector3 muzzle = origin + right * spreadX + fireDir * (0.65f + spreadZ);
                muzzle.y = SarhuTerrainMath.SampleHeight(muzzle.x, muzzle.z) + 1.30f + (NextFloat() - 0.5f) * 0.18f;

                // 1. 短促暖橙枪口瞬焰（0.08~0.11s，克制不爆炸）
                EmitGlow(
                    muzzle,
                    fireDir * 1.1f,
                    0.08f + NextFloat() * 0.04f,
                    0.26f,
                    0.52f,
                    new Color(1.0f, 0.64f, 0.24f),
                    0.85f);

                // 2. 2 团分层体积白灰硝烟：初速喷出后迅速减速，慢速上升并随山风向东南漂移
                for (int p = 0; p < 2; p++)
                {
                    Vector3 puffPos = muzzle + fireDir * (0.25f + p * 0.45f) + new Vector3(0f, p * 0.12f, 0f);
                    Vector3 vel = fireDir * (1.8f + NextFloat() * 1.4f) +
                                  new Vector3((NextFloat() - 0.5f) * 0.6f, 0.48f + NextFloat() * 0.42f, (NextFloat() - 0.5f) * 0.6f);
                    float tone = 0.80f + NextFloat() * 0.14f;
                    EmitSmoke(
                        puffPos,
                        vel,
                        4.8f + NextFloat() * 2.8f,
                        0.58f + NextFloat() * 0.25f,
                        2.8f + NextFloat() * 1.3f,
                        new Color(tone, tone * 0.985f, tone * 0.955f),
                        0.54f + NextFloat() * 0.16f,
                        1.0f,
                        1.65f);
                }
            }
        }

        private void SpawnArrowVolley(BattleEvent ev)
        {
            Vector3 fromBase = GroundedPoint(ev.position, 1.45f);
            Vector3 toBase = ev.hasTarget
                ? GroundedPoint(ev.targetPosition, 0.1f)
                : fromBase + Vector3.forward * 18f;

            float horizDist = Vector2.Distance(new Vector2(fromBase.x, fromBase.z), new Vector2(toBase.x, toBase.z));
            int count = Mathf.Clamp(ev.count > 0 ? ev.count : 10, 4, 18);

            for (int i = 0; i < count; i++)
            {
                Vector3 start = fromBase + new Vector3((NextFloat() - 0.5f) * 4.4f, NextFloat() * 0.35f, (NextFloat() - 0.5f) * 3.6f);
                start.y = SarhuTerrainMath.SampleHeight(start.x, start.z) + 1.45f;

                Vector3 target = toBase + new Vector3((NextFloat() - 0.5f) * 5.2f, 0f, (NextFloat() - 0.5f) * 5.2f);
                target.y = SarhuTerrainMath.SampleHeight(target.x, target.z);

                float arcH = Mathf.Clamp(horizDist * 0.18f, 2.2f, 9.5f) * (0.85f + NextFloat() * 0.30f);
                float duration = Mathf.Clamp(horizDist / 24f, 0.45f, 1.45f) * (0.88f + NextFloat() * 0.24f);

                EmitArrow(start, target, arcH, duration);
            }
        }

        private void SpawnMeleeClash(BattleEvent ev)
        {
            Vector3 pos = GroundedPoint(ev.position, 0.25f);

            // 坡面搏杀扬尘（低饱和赭土雾）
            int dustCount = Mathf.Clamp(ev.count > 0 ? ev.count : 2, 1, 4);
            for (int i = 0; i < dustCount; i++)
            {
                Vector3 p = pos + new Vector3((NextFloat() - 0.5f) * 2.2f, 0.18f, (NextFloat() - 0.5f) * 2.2f);
                Vector3 vel = new Vector3((NextFloat() - 0.5f) * 0.7f, 0.32f + NextFloat() * 0.35f, (NextFloat() - 0.5f) * 0.7f);
                EmitSmoke(
                    p, vel,
                    1.6f + NextFloat() * 1.1f,
                    0.55f,
                    1.75f + NextFloat() * 0.6f,
                    new Color(0.60f, 0.52f, 0.40f),
                    0.34f,
                    0.55f,
                    1.1f);
            }

            // 微弱金铁交锋火星（克制，不夸张）
            for (int s = 0; s < 3; s++)
            {
                Vector3 sp = pos + new Vector3((NextFloat() - 0.5f) * 1.2f, 0.95f + NextFloat() * 0.4f, (NextFloat() - 0.5f) * 1.2f);
                Vector3 sv = new Vector3((NextFloat() - 0.5f) * 3.4f, 1.2f + NextFloat() * 1.8f, (NextFloat() - 0.5f) * 3.4f);
                EmitGlow(
                    sp, sv,
                    0.14f + NextFloat() * 0.08f,
                    0.13f,
                    0.03f,
                    new Color(1.0f, 0.82f, 0.45f),
                    0.85f);
            }
        }

        private void SpawnSoldierDownDust(BattleEvent ev)
        {
            Vector3 pos = GroundedPoint(ev.position, 0.12f);
            for (int i = 0; i < 2; i++)
            {
                Vector3 p = pos + new Vector3((NextFloat() - 0.5f) * 0.6f, 0.12f, (NextFloat() - 0.5f) * 0.6f);
                Vector3 vel = new Vector3((NextFloat() - 0.5f) * 0.8f, 0.28f + NextFloat() * 0.25f, (NextFloat() - 0.5f) * 0.8f);
                EmitSmoke(
                    p, vel,
                    1.5f + NextFloat() * 0.9f,
                    0.42f,
                    1.45f,
                    new Color(0.56f, 0.49f, 0.38f),
                    0.36f,
                    0.45f,
                    1.3f);
            }
        }

        // ------------------------------------------------------------------
        // 对象池预热与发射
        // ------------------------------------------------------------------

        private void PrewarmSmokePool(int count)
        {
            for (int i = 0; i < count; i++)
                _smokePool.Add(CreateBillboardSlot("Smoke_" + i, _smokeMaterial));
        }

        private void PrewarmGlowPool(int count)
        {
            for (int i = 0; i < count; i++)
                _glowPool.Add(CreateBillboardSlot("Glow_" + i, _muzzleGlowMaterial));
        }

        private BillboardParticle CreateBillboardSlot(string slotName, Material mat)
        {
            GameObject go = new GameObject(slotName);
            go.transform.SetParent(_vfxRoot, false);
            go.AddComponent<MeshFilter>().sharedMesh = _quadMesh;
            MeshRenderer mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = mat;
            mr.shadowCastingMode = ShadowCastingMode.Off;
            mr.receiveShadows = false;
            go.SetActive(false);

            return new BillboardParticle
            {
                Active = false,
                Go = go,
                Tr = go.transform,
                Mr = mr
            };
        }

        private void PrewarmArrowPool(int count)
        {
            for (int i = 0; i < count; i++)
            {
                GameObject go = new GameObject("Arrow_" + i);
                go.transform.SetParent(_vfxRoot, false);
                go.AddComponent<MeshFilter>().sharedMesh = _arrowMesh;
                MeshRenderer mr = go.AddComponent<MeshRenderer>();
                mr.sharedMaterial = _arrowMaterial;
                mr.shadowCastingMode = ShadowCastingMode.Off;
                mr.receiveShadows = false;

                // 细微淡灰风迹（非发光激光！）
                LineRenderer lr = go.AddComponent<LineRenderer>();
                lr.sharedMaterial = _arrowTrailMaterial;
                lr.positionCount = 2;
                lr.useWorldSpace = true;
                lr.startWidth = 0.022f;
                lr.endWidth = 0.004f;
                lr.shadowCastingMode = ShadowCastingMode.Off;
                lr.receiveShadows = false;
                lr.startColor = new Color(0.76f, 0.75f, 0.72f, 0.28f);
                lr.endColor = new Color(0.76f, 0.75f, 0.72f, 0.0f);

                go.SetActive(false);
                _arrowPool.Add(new ProjectileArrow
                {
                    Active = false,
                    Go = go,
                    Tr = go.transform,
                    Trail = lr
                });
            }
        }

        private void EmitSmoke(
            Vector3 pos, Vector3 vel, float life, float startScale, float endScale,
            Color color, float maxAlpha, float windInfluence, float drag)
        {
            if (_smokePool.Count == 0) return;
            int idx = _smokeCursor++ % _smokePool.Count;
            BillboardParticle p = _smokePool[idx];
            p.Active = true;
            p.Pos = pos;
            p.Vel = vel;
            p.Age = 0f;
            p.Life = life;
            p.StartScale = startScale;
            p.EndScale = endScale;
            p.Roll = NextFloat() * 360f;
            p.RollSpeed = (NextFloat() - 0.5f) * 26f;
            p.BaseColor = color;
            p.MaxAlpha = maxAlpha;
            p.WindInfluence = windInfluence;
            p.Drag = drag;
            p.Go.SetActive(true);
            p.Tr.position = pos;
            _smokePool[idx] = p;
        }

        private void EmitGlow(
            Vector3 pos, Vector3 vel, float life, float startScale, float endScale,
            Color color, float maxAlpha)
        {
            if (_glowPool.Count == 0) return;
            int idx = _glowCursor++ % _glowPool.Count;
            BillboardParticle p = _glowPool[idx];
            p.Active = true;
            p.Pos = pos;
            p.Vel = vel;
            p.Age = 0f;
            p.Life = life;
            p.StartScale = startScale;
            p.EndScale = endScale;
            p.Roll = NextFloat() * 360f;
            p.RollSpeed = 0f;
            p.BaseColor = color;
            p.MaxAlpha = maxAlpha;
            p.WindInfluence = 0f;
            p.Drag = 4.0f;
            p.Go.SetActive(true);
            p.Tr.position = pos;
            _glowPool[idx] = p;
        }

        private void EmitArrow(Vector3 start, Vector3 target, float arcHeight, float duration)
        {
            if (_arrowPool.Count == 0) return;
            int idx = _arrowCursor++ % _arrowPool.Count;
            ProjectileArrow a = _arrowPool[idx];
            a.Active = true;
            a.Stuck = false;
            a.StartPos = start;
            a.TargetPos = target;
            a.ArcHeight = arcHeight;
            a.FlightDuration = duration;
            a.Elapsed = 0f;
            a.StuckTimer = 3.5f;
            a.PrevPos = start;
            a.Go.SetActive(true);
            a.Tr.position = start;
            a.Trail.enabled = true;
            a.Trail.SetPosition(0, start);
            a.Trail.SetPosition(1, start);
            _arrowPool[idx] = a;
        }

        // ------------------------------------------------------------------
        // 粒子与抛物线箭矢帧更新
        // ------------------------------------------------------------------

        private void UpdateBillboards(List<BillboardParticle> pool, float dt)
        {
            Camera cam = Camera.main;
            Quaternion camRot = cam != null ? cam.transform.rotation : Quaternion.identity;

            for (int i = 0; i < pool.Count; i++)
            {
                BillboardParticle p = pool[i];
                if (!p.Active) continue;

                p.Age += dt;
                if (p.Age >= p.Life)
                {
                    p.Active = false;
                    p.Go.SetActive(false);
                    pool[i] = p;
                    continue;
                }

                float t = p.Age / p.Life;
                if (dt > 0f)
                {
                    float damping = Mathf.Exp(-p.Drag * dt);
                    p.Vel.x *= damping;
                    p.Vel.z *= damping;
                    p.Vel.y *= Mathf.Exp(-p.Drag * 0.45f * dt);

                    Vector3 drift = EarlySpringWind * p.WindInfluence;
                    p.Pos += (p.Vel + drift) * dt;
                    p.Roll += p.RollSpeed * dt;
                }

                float scale = Mathf.Lerp(p.StartScale, p.EndScale, Mathf.Pow(t, 0.65f));
                float fadeIn = Mathf.SmoothStep(0f, 0.14f, t);
                float fadeOut = 1f - Mathf.SmoothStep(0.38f, 1.0f, t);
                float alpha = p.MaxAlpha * fadeIn * fadeOut;

                p.Tr.position = p.Pos;
                p.Tr.rotation = camRot * Quaternion.Euler(0f, 0f, p.Roll);
                p.Tr.localScale = new Vector3(scale, scale, scale);

                _propBlock.SetColor(BaseColorId, new Color(p.BaseColor.r, p.BaseColor.g, p.BaseColor.b, alpha));
                p.Mr.SetPropertyBlock(_propBlock);

                pool[i] = p;
            }
        }

        private void UpdateArrows(float dt)
        {
            for (int i = 0; i < _arrowPool.Count; i++)
            {
                ProjectileArrow a = _arrowPool[i];
                if (!a.Active) continue;

                if (!a.Stuck)
                {
                    a.Elapsed += dt;
                    float t = Mathf.Clamp01(a.Elapsed / Mathf.Max(a.FlightDuration, 0.05f));

                    Vector3 pos = Vector3.Lerp(a.StartPos, a.TargetPos, t);
                    pos.y += 4f * a.ArcHeight * t * (1f - t);

                    Vector3 velDir = (pos - a.PrevPos);
                    if (velDir.sqrMagnitude > 1e-6f)
                    {
                        a.Tr.rotation = Quaternion.LookRotation(velDir.normalized, Vector3.up);
                    }
                    a.Tr.position = pos;

                    if (a.Trail != null)
                    {
                        Vector3 tail = Vector3.Lerp(a.PrevPos, pos, -1.6f);
                        a.Trail.SetPosition(0, pos);
                        a.Trail.SetPosition(1, tail);
                    }

                    a.PrevPos = pos;

                    // 落地检查：严格插在山坡表面并短暂停留
                    float groundY = SarhuTerrainMath.SampleHeight(pos.x, pos.z);
                    if (t >= 1f || (t > 0.35f && pos.y <= groundY + 0.02f))
                    {
                        a.Stuck = true;
                        a.Tr.position = new Vector3(pos.x, groundY + 0.02f, pos.z);
                        if (a.Trail != null) a.Trail.enabled = false;
                    }
                }
                else
                {
                    a.StuckTimer -= dt;
                    if (a.StuckTimer <= 0f)
                    {
                        a.Active = false;
                        a.Go.SetActive(false);
                    }
                }

                _arrowPool[i] = a;
            }
        }

        // ------------------------------------------------------------------
        // 编队地面选中白描边环、秩序状态微光环与移动/撤离贴地指令箭头
        // ------------------------------------------------------------------

        private void UpdateSquadGroundOverlays(SimulationSnapshot state)
        {
            _overlayKeysScratch.Clear();
            foreach (var kv in _squadOverlays)
            {
                kv.Value.TouchedThisFrame = false;
                _overlayKeysScratch.Add(kv.Key);
            }

            for (int i = 0; i < state.squads.Count; i++)
            {
                SquadSnapshot sq = state.squads[i];
                if (string.IsNullOrEmpty(sq.id)) continue;

                bool visible = !sq.evacuated && sq.aliveCount > 0;
                if (!visible) continue;

                SquadOverlayVisual vis = GetOrCreateSquadOverlay(sq.id);
                vis.TouchedThisFrame = true;
                vis.Root.SetActive(true);

                float radius = Mathf.Lerp(2.7f, 4.6f, Mathf.Clamp01(sq.aliveCount / 22f));
                Vector2 center2 = new Vector2(sq.center.x, sq.center.z);

                // 当编队移动或人数变化时，刷新贴地环顶点高程
                if (Vector2.SqrMagnitude(center2 - vis.LastCenter) > 0.0025f || Mathf.Abs(radius - vis.LastRadius) > 0.05f)
                {
                    UpdateGroundRingVertices(vis.OrderRingMesh, vis.OrderVerts, center2, radius, 0.24f, 0.14f);
                    UpdateGroundRingVertices(vis.SelectRingMesh, vis.SelectVerts, center2, radius + 0.34f, 0.22f, 0.17f);
                    vis.LastCenter = center2;
                    vis.LastRadius = radius;
                }

                // 1. 秩序状态微光环颜色
                Color orderColor = GetOrderRingColor(sq);
                _propBlock.SetColor(BaseColorId, orderColor);
                vis.OrderRingMr.SetPropertyBlock(_propBlock);

                // 2. 选中白描边环（克制象牙白描边）
                vis.SelectRingMr.enabled = sq.selected;
                if (sq.selected)
                {
                    float pulse = 0.78f + 0.14f * Mathf.Sin(_pulseTime * 3.8f);
                    _propBlock.SetColor(BaseColorId, new Color(0.96f, 0.94f, 0.88f, pulse));
                    vis.SelectRingMr.SetPropertyBlock(_propBlock);
                }

                // 3. 移动（象牙白）/撤离（淡金）贴地指令箭头线
                bool showOrderArrow = (sq.faction == Faction.Ming || sq.selected) &&
                                      (sq.command == SquadCommand.Move || sq.command == SquadCommand.Withdraw) &&
                                      Vector2.Distance(center2, sq.target) > 1.8f;

                vis.CommandLine.enabled = showOrderArrow;
                vis.ArrowHeadMr.enabled = showOrderArrow;
                if (showOrderArrow)
                {
                    Color cmdCol = sq.command == SquadCommand.Withdraw
                        ? new Color(0.92f, 0.80f, 0.46f, 0.74f) // 淡金撤离箭头
                        : new Color(0.94f, 0.91f, 0.84f, 0.66f); // 象牙白移动箭头

                    UpdateGroundCommandArrow(vis, center2, sq.target, cmdCol);
                }
            }

            for (int i = 0; i < _overlayKeysScratch.Count; i++)
            {
                SquadOverlayVisual vis = _squadOverlays[_overlayKeysScratch[i]];
                if (!vis.TouchedThisFrame)
                    vis.Root.SetActive(false);
            }
        }

        private Color GetOrderRingColor(SquadSnapshot sq)
        {
            switch (sq.orderState)
            {
                case OrderState.Steady:
                    return sq.faction == Faction.Ming
                        ? new Color(0.68f, 0.24f, 0.20f, sq.selected ? 0.48f : 0.30f)
                        : new Color(0.24f, 0.39f, 0.54f, sq.selected ? 0.44f : 0.28f);
                case OrderState.Shaken:
                {
                    float p = 0.42f + 0.14f * Mathf.Sin(_pulseTime * 3.2f);
                    return new Color(0.84f, 0.66f, 0.30f, p);
                }
                case OrderState.Wavering:
                {
                    float p = 0.48f + 0.20f * Mathf.Sin(_pulseTime * 5.6f);
                    return new Color(0.84f, 0.42f, 0.22f, p);
                }
                case OrderState.Routed:
                default:
                {
                    float p = 0.34f + 0.22f * Mathf.Sin(_pulseTime * 8.5f);
                    return new Color(0.76f, 0.30f, 0.25f, p);
                }
            }
        }

        private SquadOverlayVisual GetOrCreateSquadOverlay(string squadId)
        {
            if (_squadOverlays.TryGetValue(squadId, out SquadOverlayVisual existing))
                return existing;

            GameObject root = new GameObject("SquadOverlay_" + squadId);
            root.transform.SetParent(_overlayRoot, false);

            var vis = new SquadOverlayVisual
            {
                Root = root,
                LastCenter = new Vector2(float.NaN, float.NaN),
                LastRadius = -1f
            };

            const int segs = 40;
            vis.OrderRingMesh = CreateEmptyGroundRingMesh(segs, out vis.OrderVerts);
            vis.OrderRingMr = AttachOverlayMesh("OrderRing", root.transform, vis.OrderRingMesh, _overlayRingMaterial);

            vis.SelectRingMesh = CreateEmptyGroundRingMesh(segs, out vis.SelectVerts);
            vis.SelectRingMr = AttachOverlayMesh("SelectOutlineRing", root.transform, vis.SelectRingMesh, _overlayRingMaterial);
            vis.SelectRingMr.enabled = false;

            // 贴地指令线
            GameObject lineGo = new GameObject("CommandLine");
            lineGo.transform.SetParent(root.transform, false);
            LineRenderer lr = lineGo.AddComponent<LineRenderer>();
            lr.sharedMaterial = _commandLineMaterial;
            lr.useWorldSpace = true;
            lr.positionCount = 16;
            lr.startWidth = 0.08f;
            lr.endWidth = 0.065f;
            lr.numCapVertices = 2;
            lr.shadowCastingMode = ShadowCastingMode.Off;
            lr.receiveShadows = false;
            lr.enabled = false;
            vis.CommandLine = lr;

            // 地面三角形箭头
            vis.ArrowHeadMesh = CreateGroundArrowHeadMesh();
            GameObject arrowGo = new GameObject("CommandArrowHead");
            arrowGo.transform.SetParent(root.transform, false);
            arrowGo.AddComponent<MeshFilter>().sharedMesh = vis.ArrowHeadMesh;
            MeshRenderer amr = arrowGo.AddComponent<MeshRenderer>();
            amr.sharedMaterial = _overlayRingMaterial;
            amr.shadowCastingMode = ShadowCastingMode.Off;
            amr.receiveShadows = false;
            amr.enabled = false;
            vis.ArrowHeadMr = amr;
            vis.ArrowHeadTr = arrowGo.transform;

            _squadOverlays[squadId] = vis;
            return vis;
        }

        private void UpdateGroundCommandArrow(SquadOverlayVisual vis, Vector2 from, Vector2 to, Color color)
        {
            const int samples = 16;
            Vector2 dir = (to - from).normalized;
            Vector2 lineEnd = to - dir * 0.55f;

            vis.CommandLine.startColor = new Color(color.r, color.g, color.b, color.a * 0.35f);
            vis.CommandLine.endColor = color;

            for (int i = 0; i < samples; i++)
            {
                float f = (float)i / (samples - 1);
                Vector2 pt = Vector2.Lerp(from, lineEnd, f);
                float y = SarhuTerrainMath.SampleHeight(pt.x, pt.y) + 0.18f;
                vis.CommandLine.SetPosition(i, new Vector3(pt.x, y, pt.y));
            }

            float ty = SarhuTerrainMath.SampleHeight(to.x, to.y) + 0.19f;
            Vector3 normal = SarhuTerrainMath.SampleNormal(to.x, to.y);
            Vector3 forward3 = Vector3.ProjectOnPlane(new Vector3(dir.x, 0f, dir.y), normal).normalized;
            if (forward3.sqrMagnitude < 1e-4f) forward3 = Vector3.forward;

            vis.ArrowHeadTr.position = new Vector3(to.x, ty, to.y);
            vis.ArrowHeadTr.rotation = Quaternion.LookRotation(forward3, normal);

            _propBlock.SetColor(BaseColorId, color);
            vis.ArrowHeadMr.SetPropertyBlock(_propBlock);
        }

        // ------------------------------------------------------------------
        // 网格辅助生成
        // ------------------------------------------------------------------

        private static Mesh CreateEmptyGroundRingMesh(int segments, out Vector3[] verts)
        {
            verts = new Vector3[(segments + 1) * 2];
            var uvs = new Vector2[verts.Length];
            var tris = new int[segments * 6];

            for (int i = 0; i <= segments; i++)
            {
                float u = (float)i / segments;
                uvs[i * 2] = new Vector2(u, 0f);
                uvs[i * 2 + 1] = new Vector2(u, 1f);
            }

            int ti = 0;
            for (int i = 0; i < segments; i++)
            {
                int i0 = i * 2;
                int o0 = i0 + 1;
                int i1 = i0 + 2;
                int o1 = i0 + 3;
                tris[ti++] = i0; tris[ti++] = o0; tris[ti++] = i1;
                tris[ti++] = o0; tris[ti++] = o1; tris[ti++] = i1;
            }

            Mesh m = new Mesh { name = "DynamicGroundRing" };
            m.MarkDynamic();
            m.vertices = verts;
            m.uv = uvs;
            m.triangles = tris;
            return m;
        }

        private static void UpdateGroundRingVertices(
            Mesh mesh, Vector3[] verts, Vector2 center, float radius, float width, float yOffset)
        {
            int segments = (verts.Length / 2) - 1;
            float rIn = Mathf.Max(0.2f, radius - width * 0.5f);
            float rOut = radius + width * 0.5f;

            for (int i = 0; i <= segments; i++)
            {
                float ang = (float)i / segments * Mathf.PI * 2f;
                float cs = Mathf.Cos(ang);
                float sn = Mathf.Sin(ang);

                float ix = center.x + cs * rIn;
                float iz = center.y + sn * rIn;
                float ox = center.x + cs * rOut;
                float oz = center.y + sn * rOut;

                verts[i * 2] = new Vector3(ix, SarhuTerrainMath.SampleHeight(ix, iz) + yOffset, iz);
                verts[i * 2 + 1] = new Vector3(ox, SarhuTerrainMath.SampleHeight(ox, oz) + yOffset, oz);
            }

            mesh.vertices = verts;
            mesh.RecalculateBounds();
        }

        private static Mesh CreateGroundArrowHeadMesh()
        {
            Mesh m = new Mesh { name = "CommandArrowHead" };
            m.SetVertices(new[]
            {
                new Vector3( 0.00f, 0f,  0.42f), // 尖端
                new Vector3(-0.62f, 0f, -0.58f), // 左翼
                new Vector3( 0.00f, 0f, -0.30f), // 中凹
                new Vector3( 0.62f, 0f, -0.58f), // 右翼
            });
            m.SetTriangles(new[] { 0, 2, 1, 0, 3, 2 }, 0);
            m.RecalculateNormals();
            return m;
        }

        private static Mesh CreateUnitQuad()
        {
            Mesh m = new Mesh { name = "VfxUnitQuad" };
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

        private static Mesh CreateArrowCompositeMesh()
        {
            // 沿 +Z 朝向的 3D 羽箭网格（木杆 + 窄箭头 + 3 片尾羽）
            var verts = new List<Vector3>();
            var tris = new List<int>();

            const int sides = 6;
            const float r = 0.010f;
            float zTail = -0.45f;
            float zHeadBase = 0.34f;
            float zTip = 0.46f;

            int ring0 = verts.Count;
            for (int i = 0; i < sides; i++)
            {
                float a = (float)i / sides * Mathf.PI * 2f;
                verts.Add(new Vector3(Mathf.Cos(a) * r, Mathf.Sin(a) * r, zTail));
            }
            int ring1 = verts.Count;
            for (int i = 0; i < sides; i++)
            {
                float a = (float)i / sides * Mathf.PI * 2f;
                verts.Add(new Vector3(Mathf.Cos(a) * r, Mathf.Sin(a) * r, zHeadBase));
            }
            int tipIdx = verts.Count;
            verts.Add(new Vector3(0f, 0f, zTip));

            for (int i = 0; i < sides; i++)
            {
                int n = (i + 1) % sides;
                tris.Add(ring0 + i); tris.Add(ring0 + n); tris.Add(ring1 + i);
                tris.Add(ring0 + n); tris.Add(ring1 + n); tris.Add(ring1 + i);
                tris.Add(ring1 + i); tris.Add(ring1 + n); tris.Add(tipIdx);
            }

            // 3 片尾羽
            for (int f = 0; f < 3; f++)
            {
                float a = f * 120f * Mathf.Deg2Rad;
                Vector3 dir = new Vector3(Mathf.Cos(a), Mathf.Sin(a), 0f);
                int b = verts.Count;
                verts.Add(new Vector3(0f, 0f, zTail + 0.02f));
                verts.Add(dir * 0.048f + new Vector3(0f, 0f, zTail + 0.04f));
                verts.Add(dir * 0.042f + new Vector3(0f, 0f, zTail + 0.16f));
                verts.Add(new Vector3(0f, 0f, zTail + 0.18f));

                tris.Add(b); tris.Add(b + 1); tris.Add(b + 2);
                tris.Add(b); tris.Add(b + 2); tris.Add(b + 3);
                // 双面
                tris.Add(b); tris.Add(b + 2); tris.Add(b + 1);
                tris.Add(b); tris.Add(b + 3); tris.Add(b + 2);
            }

            Mesh m = new Mesh { name = "VfxFlyingArrow" };
            m.SetVertices(verts);
            m.SetTriangles(tris, 0);
            m.RecalculateNormals();
            return m;
        }

        private static MeshRenderer AttachOverlayMesh(string name, Transform parent, Mesh mesh, Material mat)
        {
            GameObject go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            MeshRenderer mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = mat;
            mr.shadowCastingMode = ShadowCastingMode.Off;
            mr.receiveShadows = false;
            return mr;
        }

        private static Vector3 GroundedPoint(Vector3 rawPos, float yOffset)
        {
            float groundY = SarhuTerrainMath.SampleHeight(rawPos.x, rawPos.z);
            return new Vector3(rawPos.x, groundY + yOffset, rawPos.z);
        }

        private float NextFloat()
        {
            unchecked
            {
                _rngState = _rngState * 1664525 + 1013904223;
                return ((uint)_rngState >> 8) / 16777216f;
            }
        }
    }
}
