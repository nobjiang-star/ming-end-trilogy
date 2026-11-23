// ============================================================================
// 模块：SarhuAudioManager（44.1kHz 程序化 PCM 3D 空间战场音效引擎）
// 职责：内存合成辽东山风底噪、明军牛皮战鼓、鸣金收兵铜锣、多声错峰黑火药鸟铳齐射回声、
//       弓弦箭雨、金铁交击与战报木梆，通过 14 路空间 AudioSource 对象池加节流播放。
// ============================================================================
using System;
using System.Collections.Generic;
using UnityEngine;
using SarhuCamp.Core;

namespace SarhuCamp.Audio
{
    /// <summary>
    /// 1619 萨尔浒山留营受攻 —— 纯内存 44.1kHz PCM 程序化空间战场音效管理器。
    /// 零外部音频文件依赖，含早春辽东山风双层底噪、14 路 3D 空间池化 AudioSource 与事件冷却节流。
    /// </summary>
    public class SarhuAudioManager : MonoBehaviour
    {
        private const int SampleRate = 44100;
        private const int SpatialPoolSize = 14;
        private const int MaxEventsPerFrame = 8;

        private AudioClip windLoop;
        private AudioClip drumMove;
        private AudioClip drumHold;
        private AudioClip drumStop;
        private AudioClip gongWithdraw;
        private AudioClip matchlockVolley;
        private AudioClip arrowVolley;
        private AudioClip meleeClash;
        private AudioClip reportTap;
        private AudioClip evacHorn;
        private AudioClip orderWarn;
        private AudioClip soldierDown;

        private AudioSource ambienceSource;
        private AudioSource uiSource;
        private AudioSource[] spatialPool;
        private int nextPoolIndex;

        private readonly Dictionary<string, float> cooldowns = new Dictionary<string, float>(16);
        private bool initialized;
        private bool isMuted;
        private float masterVolume = 0.82f;
        private float ambienceBaseVolume = 0.22f;

        public bool IsMuted => isMuted;
        public float MasterVolume => masterVolume;

        private void Awake()
        {
            EnsureInitialized();
        }

        private void OnDestroy()
        {
            DestroyClip(ref windLoop);
            DestroyClip(ref drumMove);
            DestroyClip(ref drumHold);
            DestroyClip(ref drumStop);
            DestroyClip(ref gongWithdraw);
            DestroyClip(ref matchlockVolley);
            DestroyClip(ref arrowVolley);
            DestroyClip(ref meleeClash);
            DestroyClip(ref reportTap);
            DestroyClip(ref evacHorn);
            DestroyClip(ref orderWarn);
            DestroyClip(ref soldierDown);
        }

        public void EnsureInitialized()
        {
            if (initialized) return;
            initialized = true;

            // 1. 程序化合成 44.1kHz PCM 战场音效
            windLoop = SynthesizeWindLoop(8.0f);
            drumMove = SynthesizeWarDrum(0.78f, doubleHit: true, damped: false, baseFreq: 112f);
            drumHold = SynthesizeWarDrum(0.88f, doubleHit: false, damped: false, baseFreq: 94f);
            drumStop = SynthesizeWarDrum(0.45f, doubleHit: false, damped: true, baseFreq: 124f);
            gongWithdraw = SynthesizeWithdrawGong(2.85f);
            matchlockVolley = SynthesizeMatchlockVolley(2.15f);
            arrowVolley = SynthesizeArrowVolley(1.22f);
            meleeClash = SynthesizeMeleeClash(0.68f);
            reportTap = SynthesizeReportClapper(0.46f);
            evacHorn = SynthesizeEvacHorn(1.95f);
            orderWarn = SynthesizeOrderWarn(1.05f);
            soldierDown = SynthesizeSoldierDown(0.32f);

            // 2. 环境风声与 2D 提示音源
            ambienceSource = CreateChildAudioSource("Ambience_EarlySpringWind", spatial: false);
            ambienceSource.clip = windLoop;
            ambienceSource.loop = true;
            ambienceSource.volume = isMuted ? 0f : ambienceBaseVolume * masterVolume;
            ambienceSource.Play();

            uiSource = CreateChildAudioSource("UI_CommandAndDispatch", spatial: false);
            uiSource.volume = isMuted ? 0f : masterVolume;

            // 3. 14 路 3D 空间池化 AudioSource
            spatialPool = new AudioSource[SpatialPoolSize];
            for (int i = 0; i < SpatialPoolSize; i++)
            {
                spatialPool[i] = CreateChildAudioSource($"SpatialSFX_{i:00}", spatial: true);
            }
        }

        public void SetMuted(bool muted)
        {
            isMuted = muted;
            ApplyVolumes();
        }

        public void SetMasterVolume(float v)
        {
            masterVolume = Mathf.Clamp01(v);
            ApplyVolumes();
        }

        public void PlayEvents(IReadOnlyList<BattleEvent> events)
        {
            EnsureInitialized();
            if (isMuted || masterVolume <= 0.001f || events == null || events.Count == 0)
            {
                return;
            }

            float now = Time.unscaledTime;
            int emitted = 0;

            for (int i = 0; i < events.Count && emitted < MaxEventsPerFrame; i++)
            {
                BattleEvent ev = events[i];
                string key = GetThrottleKey(ev);
                float minInterval = GetMinInterval(ev.type);

                if (cooldowns.TryGetValue(key, out float lastTime) && now - lastTime < minInterval)
                {
                    continue;
                }

                cooldowns[key] = now;
                emitted++;
                DispatchEventAudio(ev);
            }
        }

        private void ApplyVolumes()
        {
            if (!initialized) return;
            float effective = isMuted ? 0f : masterVolume;

            if (ambienceSource != null)
            {
                ambienceSource.volume = ambienceBaseVolume * effective;
                if (isMuted && ambienceSource.isPlaying)
                {
                    ambienceSource.Pause();
                }
                else if (!isMuted && !ambienceSource.isPlaying)
                {
                    ambienceSource.UnPause();
                    if (!ambienceSource.isPlaying) ambienceSource.Play();
                }
            }

            if (uiSource != null)
            {
                uiSource.volume = effective;
            }

            if (spatialPool != null)
            {
                for (int i = 0; i < spatialPool.Length; i++)
                {
                    if (isMuted && spatialPool[i] != null && spatialPool[i].isPlaying)
                    {
                        spatialPool[i].Stop();
                    }
                }
            }
        }

        private void DispatchEventAudio(BattleEvent ev)
        {
            switch (ev.type)
            {
                case BattleEventType.CommandIssued:
                    PlayCommandSound(ev);
                    break;

                case BattleEventType.MatchlockVolley:
                {
                    float countBoost = Mathf.Clamp(0.82f + ev.count * 0.03f, 0.85f, 1.0f);
                    PlaySpatial(matchlockVolley, ev.position, 0.96f * countBoost, UnityEngine.Random.Range(0.94f, 1.06f));
                    break;
                }

                case BattleEventType.ArrowVolley:
                {
                    Vector3 midPos = ev.hasTarget
                        ? Vector3.Lerp(ev.position, ev.targetPosition, 0.55f)
                        : ev.position;
                    PlaySpatial(arrowVolley, midPos, 0.72f, UnityEngine.Random.Range(0.93f, 1.08f));
                    break;
                }

                case BattleEventType.MeleeClash:
                    PlaySpatial(meleeClash, ev.position, 0.58f, UnityEngine.Random.Range(0.88f, 1.15f));
                    break;

                case BattleEventType.SoldierDown:
                    PlaySpatial(soldierDown, ev.position, 0.36f, UnityEngine.Random.Range(0.9f, 1.1f));
                    break;

                case BattleEventType.OrderChanged:
                    if (ev.faction == Faction.Ming &&
                        (ev.orderState == OrderState.Wavering || ev.orderState == OrderState.Routed))
                    {
                        float pitch = ev.orderState == OrderState.Routed ? 0.90f : 1.02f;
                        float vol = ev.orderState == OrderState.Routed ? 0.78f : 0.56f;
                        Play2D(orderWarn, vol, pitch);
                    }
                    break;

                case BattleEventType.ReportAdded:
                    Play2D(reportTap, 0.66f, UnityEngine.Random.Range(0.97f, 1.03f));
                    break;

                case BattleEventType.SquadEvacuated:
                    Play2D(evacHorn, 0.76f, 1.0f);
                    break;
            }
        }

        private void PlayCommandSound(BattleEvent ev)
        {
            switch (ev.command)
            {
                case SquadCommand.Withdraw:
                    Play2D(gongWithdraw, 0.76f, UnityEngine.Random.Range(0.98f, 1.02f));
                    break;
                case SquadCommand.HoldFormation:
                    Play2D(drumHold, 0.78f, UnityEngine.Random.Range(0.96f, 1.04f));
                    break;
                case SquadCommand.Stop:
                    Play2D(drumStop, 0.70f, UnityEngine.Random.Range(0.97f, 1.04f));
                    break;
                default:
                    Play2D(drumMove, 0.74f, UnityEngine.Random.Range(0.96f, 1.05f));
                    break;
            }
        }

        private void Play2D(AudioClip clip, float volume, float pitch)
        {
            if (clip == null || uiSource == null || isMuted) return;
            uiSource.pitch = pitch;
            uiSource.PlayOneShot(clip, Mathf.Clamp01(volume) * masterVolume);
        }

        private void PlaySpatial(AudioClip clip, Vector3 worldPos, float volume, float pitch)
        {
            if (clip == null || spatialPool == null || isMuted) return;

            AudioSource src = AcquireSpatialSource();
            src.transform.position = worldPos;
            src.pitch = pitch;
            src.volume = Mathf.Clamp01(volume) * masterVolume;
            src.clip = clip;
            src.Play();
        }

        private AudioSource AcquireSpatialSource()
        {
            for (int i = 0; i < spatialPool.Length; i++)
            {
                int idx = (nextPoolIndex + i) % spatialPool.Length;
                if (!spatialPool[idx].isPlaying)
                {
                    nextPoolIndex = (idx + 1) % spatialPool.Length;
                    return spatialPool[idx];
                }
            }

            AudioSource reused = spatialPool[nextPoolIndex];
            nextPoolIndex = (nextPoolIndex + 1) % spatialPool.Length;
            reused.Stop();
            return reused;
        }

        private AudioSource CreateChildAudioSource(string goName, bool spatial)
        {
            var go = new GameObject(goName);
            go.transform.SetParent(transform, false);
            var src = go.AddComponent<AudioSource>();
            src.playOnAwake = false;
            src.loop = false;
            src.spatialBlend = spatial ? 0.85f : 0f;
            src.minDistance = 12f;
            src.maxDistance = 110f;
            src.rolloffMode = AudioRolloffMode.Logarithmic;
            src.dopplerLevel = 0f;
            src.spread = spatial ? 28f : 0f;
            return src;
        }

        private static string GetThrottleKey(BattleEvent ev)
        {
            switch (ev.type)
            {
                case BattleEventType.CommandIssued:
                    return "cmd_" + ev.command;
                case BattleEventType.OrderChanged:
                    return "ord_" + ev.faction + "_" + ev.orderState;
                default:
                    return ev.type.ToString();
            }
        }

        private static float GetMinInterval(BattleEventType type)
        {
            switch (type)
            {
                case BattleEventType.MatchlockVolley: return 0.14f;
                case BattleEventType.ArrowVolley: return 0.14f;
                case BattleEventType.MeleeClash: return 0.085f;
                case BattleEventType.SoldierDown: return 0.18f;
                case BattleEventType.OrderChanged: return 0.45f;
                case BattleEventType.CommandIssued: return 0.06f;
                case BattleEventType.SquadEvacuated: return 0.35f;
                case BattleEventType.ReportAdded: return 0.25f;
                default: return 0.1f;
            }
        }

        private static void DestroyClip(ref AudioClip clip)
        {
            if (clip != null)
            {
                Destroy(clip);
                clip = null;
            }
        }

        // =====================================================================
        // 44.1kHz PCM 程序化合成器（零外部资产）
        // =====================================================================

        private struct Rng
        {
            private uint state;
            public Rng(uint seed) { state = seed == 0 ? 16190301u : seed; }

            public float NextSigned()
            {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                return (state / (float)uint.MaxValue) * 2f - 1f;
            }
        }

        private struct StateVarFilter
        {
            private float low;
            private float band;

            public float ProcessBandpass(float input, float freqHz, float q)
            {
                float f = Mathf.Clamp(2f * Mathf.Sin(Mathf.PI * freqHz / SampleRate), 0.001f, 0.85f);
                float damp = Mathf.Clamp(1f / Mathf.Max(0.5f, q), 0.05f, 1.9f);
                float high = input - low - damp * band;
                band += f * high;
                low += f * band;
                return band;
            }

            public float ProcessLowpass(float input, float freqHz, float q)
            {
                float f = Mathf.Clamp(2f * Mathf.Sin(Mathf.PI * freqHz / SampleRate), 0.001f, 0.85f);
                float damp = Mathf.Clamp(1f / Mathf.Max(0.5f, q), 0.1f, 1.9f);
                float high = input - low - damp * band;
                band += f * high;
                low += f * band;
                return low;
            }
        }

        private static AudioClip CreateClipFromSamples(string clipName, float[] samples, float targetPeak = 0.92f)
        {
            float peak = 0.0001f;
            for (int i = 0; i < samples.Length; i++)
            {
                float a = Mathf.Abs(samples[i]);
                if (a > peak) peak = a;
            }

            float scale = peak > targetPeak ? (targetPeak / peak) : 1f;
            if (scale < 1f)
            {
                for (int i = 0; i < samples.Length; i++)
                {
                    samples[i] = Mathf.Clamp(samples[i] * scale, -0.98f, 0.98f);
                }
            }

            AudioClip clip = AudioClip.Create(clipName, samples.Length, 1, SampleRate, false);
            clip.SetData(samples, 0);
            return clip;
        }

        /// <summary>早春辽东冷风与枯林风涛双层无缝循环粉红噪声</summary>
        private static AudioClip SynthesizeWindLoop(float durationSec)
        {
            int n = Mathf.RoundToInt(durationSec * SampleRate);
            int overlap = Mathf.RoundToInt(0.45f * SampleRate);
            float[] raw = new float[n + overlap];

            var rng = new Rng(161901u);
            var lowFilter = new StateVarFilter();
            var highFilter = new StateVarFilter();
            var highSoft = new StateVarFilter();

            // Paul Kellet 粉红噪声滤波器状态
            float b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;

            for (int i = 0; i < raw.Length; i++)
            {
                float t = i / (float)SampleRate;
                float white = rng.NextSigned();
                b0 = 0.99886f * b0 + white * 0.0555179f;
                b1 = 0.99332f * b1 + white * 0.0750759f;
                b2 = 0.96900f * b2 + white * 0.1538520f;
                b3 = 0.86650f * b3 + white * 0.3104856f;
                b4 = 0.55000f * b4 + white * 0.5329522f;
                b5 = -0.7616f * b5 - white * 0.0168980f;
                float pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362f) * 0.11f;
                b6 = white * 0.115926f;

                // 与循环周期整除的 LFO 频率，确保无突跳
                float lfoLow = Mathf.Sin(2f * Mathf.PI * (1f / durationSec) * t);
                float lfoHigh = Mathf.Sin(2f * Mathf.PI * (2f / durationSec) * t + 1.1f);
                float gust = 0.72f + 0.28f * Mathf.Sin(2f * Mathf.PI * (1f / durationSec) * t - 0.6f);

                float lowBand = lowFilter.ProcessBandpass(pink, 210f + lfoLow * 72f, 1.55f);
                float highBand = highFilter.ProcessBandpass(pink, 860f + lfoHigh * 230f, 2.3f);
                highBand = highSoft.ProcessLowpass(highBand, 1550f, 0.8f);

                raw[i] = (lowBand * 0.82f + highBand * 0.28f) * gust;
            }

            // 平滑首尾交叉淡入淡出实现绝对无缝循环
            float[] output = new float[n];
            for (int i = 0; i < n; i++)
            {
                output[i] = raw[i];
            }
            for (int i = 0; i < overlap; i++)
            {
                float alpha = i / (float)overlap;
                float fadeIn = Mathf.Sin(alpha * Mathf.PI * 0.5f);
                float fadeOut = Mathf.Cos(alpha * Mathf.PI * 0.5f);
                output[i] = output[i] * fadeIn + raw[n + i] * fadeOut;
            }

            return CreateClipFromSamples("Sarhu_WindLoop", output, 0.75f);
        }

        /// <summary>明军低沉牛皮战鼓（支持单击/双连击/闷击）</summary>
        private static AudioClip SynthesizeWarDrum(float durationSec, bool doubleHit, bool damped, float baseFreq)
        {
            int n = Mathf.RoundToInt(durationSec * SampleRate);
            float[] data = new float[n];
            var rng = new Rng((uint)(baseFreq * 131f) + (doubleHit ? 7u : 3u));

            AddDrumStroke(data, 0f, baseFreq, 1.0f, damped ? 0.14f : 0.34f, ref rng);
            if (doubleHit)
            {
                AddDrumStroke(data, 0.165f, baseFreq * 0.92f, 0.86f, 0.38f, ref rng);
            }

            return CreateClipFromSamples("Sarhu_WarDrum", data, 0.92f);
        }

        private static void AddDrumStroke(float[] buf, float startSec, float baseFreq, float gain, float decaySec, ref Rng rng)
        {
            int startIdx = Mathf.RoundToInt(startSec * SampleRate);
            var skinFilter = new StateVarFilter();
            float phase1 = 0f;
            float phase2 = 0f;

            for (int i = startIdx; i < buf.Length; i++)
            {
                float t = (i - startIdx) / (float)SampleRate;
                if (t > decaySec * 5f) break;

                // 鼓皮受击后音高快速下坠至基频
                float freq = baseFreq * 0.52f + baseFreq * 0.85f * Mathf.Exp(-t * 28f);
                phase1 += 2f * Mathf.PI * freq / SampleRate;
                phase2 += 2f * Mathf.PI * (freq * 1.59f) / SampleRate; // 圆形膜片第一非谐泛音

                float env = (1f - Mathf.Exp(-t * 420f)) * Mathf.Exp(-t / decaySec);
                float body = Mathf.Sin(phase1) * 0.82f + Mathf.Sin(phase2) * 0.24f * Mathf.Exp(-t * 9f);

                // 槌击牛皮瞬态噪声
                float noiseEnv = Mathf.Exp(-t * 95f);
                float slap = skinFilter.ProcessBandpass(rng.NextSigned(), 480f, 1.4f) * noiseEnv * 0.55f;

                buf[i] += (body * env + slap) * gain;
            }
        }

        /// <summary>明军鸣金收兵 —— 铜锣多泛音长共鸣</summary>
        private static AudioClip SynthesizeWithdrawGong(float durationSec)
        {
            int n = Mathf.RoundToInt(durationSec * SampleRate);
            float[] data = new float[n];
            var rng = new Rng(161988u);
            var malletFilter = new StateVarFilter();

            // 真实青铜大锣非谐泛音簇
            float[] freqs = { 196f, 293f, 418f, 567f, 754f, 1022f, 1385f, 1890f };
            float[] amps  = { 0.44f, 0.36f, 0.32f, 0.24f, 0.19f, 0.14f, 0.09f, 0.05f };
            float[] decay = { 1.45f, 1.25f, 0.98f, 0.82f, 0.64f, 0.48f, 0.32f, 0.22f };

            for (int i = 0; i < n; i++)
            {
                float t = i / (float)SampleRate;
                float attack = 1f - Mathf.Exp(-t * 160f);
                float shimmer = 1f + 0.11f * Mathf.Sin(2f * Mathf.PI * 3.7f * t);

                float sum = 0f;
                for (int p = 0; p < freqs.Length; p++)
                {
                    float pitchDrift = 1f - 0.015f * Mathf.Exp(-t * 8f);
                    float w = 2f * Mathf.PI * freqs[p] * pitchDrift * t;
                    float fm = 0.45f * Mathf.Sin(2f * Mathf.PI * (freqs[p] * 0.51f) * t) * Mathf.Exp(-t * 1.4f);
                    sum += Mathf.Sin(w + fm) * amps[p] * Mathf.Exp(-t / decay[p]);
                }

                // 铜锣击打后略微膨胀的金属嗡鸣
                float bloom = 0.72f + 0.28f * Mathf.Sin(Mathf.Min(t * 4.5f, Mathf.PI * 0.5f));
                float mallet = malletFilter.ProcessBandpass(rng.NextSigned(), 1250f, 1.8f) * Mathf.Exp(-t * 65f) * 0.42f;
                data[i] = (sum * attack * bloom * shimmer + mallet) * 0.85f;
            }

            return CreateClipFromSamples("Sarhu_WithdrawGong", data, 0.90f);
        }

        /// <summary>明军火绳鸟铳齐射 —— 多声错峰爆裂瞬态 + 低频胸腔闷响 + 山谷延迟回声</summary>
        private static AudioClip SynthesizeMatchlockVolley(float durationSec)
        {
            int n = Mathf.RoundToInt(durationSec * SampleRate);
            float[] dry = new float[n];
            var rng = new Rng(161942u);

            // 6 支火绳鸟铳在 0.26s 内自然错峰击发
            float[] offsets = { 0.000f, 0.038f, 0.082f, 0.132f, 0.188f, 0.245f };
            float[] gains   = { 0.92f,  0.80f,  0.96f,  0.76f,  0.88f,  0.72f  };

            for (int s = 0; s < offsets.Length; s++)
            {
                int startIdx = Mathf.RoundToInt(offsets[s] * SampleRate);
                var crackFlt = new StateVarFilter();
                var boomFlt = new StateVarFilter();
                float thumpPhase = 0f;

                for (int i = startIdx; i < n; i++)
                {
                    float t = (i - startIdx) / (float)SampleRate;
                    if (t > 0.65f) break;

                    float white = rng.NextSigned();
                    // 极快黑火药爆裂瞬态
                    float crackEnv = Mathf.Exp(-t * 44f);
                    float crack = crackFlt.ProcessBandpass(white, 1450f + 500f * (s % 3), 0.95f) * crackEnv * 0.92f;

                    // 宽频火药爆燃咆哮
                    float roarEnv = Mathf.Exp(-t * 14.5f);
                    float roar = boomFlt.ProcessLowpass(white, 560f, 0.85f) * roarEnv * 0.68f;

                    // 低频胸腔闷响（92 -> 34Hz）
                    float fLow = 34f + 58f * Mathf.Exp(-t * 22f);
                    thumpPhase += 2f * Mathf.PI * fLow / SampleRate;
                    float thump = Mathf.Sin(thumpPhase) * Mathf.Exp(-t * 13f) * 0.55f;

                    dry[i] += (crack + roar + thump) * gains[s];
                }
            }

            // 辽东山谷多重延迟回声（低通衰减）
            float[] wet = new float[n];
            var echoFilter = new StateVarFilter();
            int d1 = Mathf.RoundToInt(0.24f * SampleRate);
            int d2 = Mathf.RoundToInt(0.51f * SampleRate);
            int d3 = Mathf.RoundToInt(0.84f * SampleRate);

            for (int i = 0; i < n; i++)
            {
                float echo = 0f;
                if (i >= d1) echo += dry[i - d1] * 0.34f;
                if (i >= d2) echo += dry[i - d2] * 0.21f;
                if (i >= d3) echo += dry[i - d3] * 0.12f;
                float filteredEcho = echoFilter.ProcessLowpass(echo, 780f, 0.75f);
                // 轻度软削波增加黑火药厚实度
                float mixed = dry[i] * 0.85f + filteredEcho;
                wet[i] = (float)Math.Tanh(mixed * 1.15f);
            }

            return CreateClipFromSamples("Sarhu_MatchlockVolley", wet, 0.95f);
        }

        /// <summary>后金箭雨 —— 弓弦弹振 + 高频破空呼啸 + 钉木/落土闷响</summary>
        private static AudioClip SynthesizeArrowVolley(float durationSec)
        {
            int n = Mathf.RoundToInt(durationSec * SampleRate);
            float[] data = new float[n];
            var rng = new Rng(161977u);

            // 5 支错峰箭矢：弦震 -> 呼啸 -> 钉木/落土
            float[] offsets = { 0.00f, 0.055f, 0.115f, 0.175f, 0.235f };
            for (int a = 0; a < offsets.Length; a++)
            {
                int startIdx = Mathf.RoundToInt(offsets[a] * SampleRate);
                var whooshFlt = new StateVarFilter();
                var thudFlt = new StateVarFilter();
                float twangFreq = 165f + a * 17f;
                float thudTime = 0.44f + (a % 3) * 0.09f;

                for (int i = startIdx; i < n; i++)
                {
                    float t = (i - startIdx) / (float)SampleRate;
                    if (t > 0.88f) break;

                    // 1. 弓弦震动（0..0.12s）
                    float twang = 0f;
                    if (t < 0.14f)
                    {
                        float f = twangFreq * (1f + 0.15f * Mathf.Exp(-t * 35f));
                        twang = (Mathf.Sin(2f * Mathf.PI * f * t) + 0.4f * Mathf.Sin(4f * Mathf.PI * f * t))
                                * Mathf.Exp(-t * 34f) * 0.24f;
                    }

                    // 2. 箭矢破空呼啸（0.03..0.45s，频率由高滑低）
                    float whoosh = 0f;
                    if (t > 0.02f && t < 0.48f)
                    {
                        float wt = (t - 0.02f) / 0.46f;
                        float wEnv = Mathf.Sin(wt * Mathf.PI);
                        float sweepFreq = Mathf.Lerp(2150f + a * 120f, 760f, wt);
                        whoosh = whooshFlt.ProcessBandpass(rng.NextSigned(), sweepFreq, 4.2f) * wEnv * 0.42f;
                    }

                    // 3. 钉入木栅/土坡闷响
                    float thud = 0f;
                    if (t >= thudTime && t < thudTime + 0.14f)
                    {
                        float it = t - thudTime;
                        float impactOsc = Mathf.Sin(2f * Mathf.PI * (155f - 65f * it * 7f) * it) * Mathf.Exp(-it * 42f);
                        float woodSnap = thudFlt.ProcessBandpass(rng.NextSigned(), 620f, 2.2f) * Mathf.Exp(-it * 65f);
                        thud = (impactOsc * 0.36f + woodSnap * 0.32f);
                    }

                    data[i] += twang + whoosh + thud;
                }
            }

            return CreateClipFromSamples("Sarhu_ArrowVolley", data, 0.88f);
        }

        /// <summary>长枪与腰刀金铁交击泛音簇</summary>
        private static AudioClip SynthesizeMeleeClash(float durationSec)
        {
            int n = Mathf.RoundToInt(durationSec * SampleRate);
            float[] data = new float[n];
            var rng = new Rng(161955u);
            var woodFlt = new StateVarFilter();

            float[] steelFreqs = { 1340f, 2090f, 3180f, 4490f, 5720f };
            float[] steelAmps  = { 0.30f, 0.34f, 0.26f, 0.18f, 0.10f };

            // 主碰撞 + 0.12s 后的二次格挡磕碰
            float[] hitTimes = { 0f, 0.125f };
            float[] hitGains = { 1.0f, 0.62f };

            for (int h = 0; h < hitTimes.Length; h++)
            {
                int startIdx = Mathf.RoundToInt(hitTimes[h] * SampleRate);
                float pitchShift = h == 0 ? 1.0f : 1.13f;

                for (int i = startIdx; i < n; i++)
                {
                    float t = (i - startIdx) / (float)SampleRate;
                    if (t > 0.48f) break;

                    float ring = 0f;
                    for (int p = 0; p < steelFreqs.Length; p++)
                    {
                        float dec = 10f + p * 4.5f;
                        ring += Mathf.Sin(2f * Mathf.PI * steelFreqs[p] * pitchShift * t) * steelAmps[p] * Mathf.Exp(-t * dec);
                    }

                    // 枪杆木质磕碰
                    float shaft = woodFlt.ProcessBandpass(rng.NextSigned(), 760f, 2.6f) * Mathf.Exp(-t * 58f) * 0.45f;
                    data[i] += (ring + shaft) * hitGains[h];
                }
            }

            return CreateClipFromSamples("Sarhu_MeleeClash", data, 0.86f);
        }

        /// <summary>竹简木梆战报提示音</summary>
        private static AudioClip SynthesizeReportClapper(float durationSec)
        {
            int n = Mathf.RoundToInt(durationSec * SampleRate);
            float[] data = new float[n];
            var rng = new Rng(161911u);
            var f1 = new StateVarFilter();
            var f2 = new StateVarFilter();

            float[] taps = { 0f, 0.115f };
            float[] freqs = { 710f, 890f };
            float[] gains = { 0.88f, 1.0f };

            for (int k = 0; k < taps.Length; k++)
            {
                int startIdx = Mathf.RoundToInt(taps[k] * SampleRate);
                for (int i = startIdx; i < n; i++)
                {
                    float t = (i - startIdx) / (float)SampleRate;
                    if (t > 0.22f) break;
                    float env = Mathf.Exp(-t * 36f);
                    float tone = Mathf.Sin(2f * Mathf.PI * freqs[k] * t) * 0.55f
                               + Mathf.Sin(2f * Mathf.PI * freqs[k] * 1.48f * t) * 0.28f;
                    float click = (k == 0 ? f1 : f2).ProcessBandpass(rng.NextSigned(), freqs[k] * 1.6f, 3.2f) * Mathf.Exp(-t * 90f) * 0.5f;
                    data[i] += (tone * env + click) * gains[k];
                }
            }

            return CreateClipFromSamples("Sarhu_ReportClapper", data, 0.84f);
        }

        /// <summary>局部脱离成功 —— 低沉苍凉军号</summary>
        private static AudioClip SynthesizeEvacHorn(float durationSec)
        {
            int n = Mathf.RoundToInt(durationSec * SampleRate);
            float[] data = new float[n];
            var rng = new Rng(161999u);
            var breathFlt = new StateVarFilter();
            float phase = 0f;

            for (int i = 0; i < n; i++)
            {
                float t = i / (float)SampleRate;
                // 由纯四度起吹上行：165Hz -> 220Hz
                float targetFreq = t < 0.48f ? 165f : 220f;
                float slide = t < 0.56f && t >= 0.44f
                    ? Mathf.SmoothStep(165f, 220f, (t - 0.44f) / 0.12f)
                    : targetFreq;
                float vibrato = 1f + 0.008f * Mathf.Sin(2f * Mathf.PI * 4.8f * t);
                phase += 2f * Mathf.PI * slide * vibrato / SampleRate;

                float env = Mathf.Clamp01(t / 0.12f) * Mathf.Exp(-Mathf.Max(0f, t - 0.95f) * 2.2f);
                float brass = Mathf.Sin(phase) * 0.52f
                            + Mathf.Sin(phase * 2f) * 0.34f
                            + Mathf.Sin(phase * 3f) * 0.22f
                            + Mathf.Sin(phase * 4f) * 0.11f;
                float breath = breathFlt.ProcessBandpass(rng.NextSigned(), 640f, 2.0f) * 0.06f;

                data[i] = (brass + breath) * env * 0.85f;
            }

            return CreateClipFromSamples("Sarhu_EvacHorn", data, 0.86f);
        }

        /// <summary>阵线动摇警示音 —— 沉闷警示角声与急鼓</summary>
        private static AudioClip SynthesizeOrderWarn(float durationSec)
        {
            int n = Mathf.RoundToInt(durationSec * SampleRate);
            float[] data = new float[n];
            var rng = new Rng(161933u);

            // 急促双闷鼓
            AddDrumStroke(data, 0f, 88f, 0.72f, 0.18f, ref rng);
            AddDrumStroke(data, 0.21f, 82f, 0.82f, 0.22f, ref rng);

            // 略带不安下行小二度低音铜鸣
            for (int i = 0; i < n; i++)
            {
                float t = i / (float)SampleRate;
                float f = Mathf.Lerp(212f, 198f, Mathf.Clamp01(t / 0.75f));
                float env = Mathf.Clamp01(t / 0.06f) * Mathf.Exp(-t * 2.6f);
                float horn = (Mathf.Sin(2f * Mathf.PI * f * t) * 0.55f
                            + Mathf.Sin(2f * Mathf.PI * f * 1.49f * t) * 0.25f) * env * 0.46f;
                data[i] += horn;
            }

            return CreateClipFromSamples("Sarhu_OrderWarn", data, 0.86f);
        }

        /// <summary>单兵倒地甲胄闷响</summary>
        private static AudioClip SynthesizeSoldierDown(float durationSec)
        {
            int n = Mathf.RoundToInt(durationSec * SampleRate);
            float[] data = new float[n];
            var rng = new Rng(161966u);
            var flt = new StateVarFilter();

            for (int i = 0; i < n; i++)
            {
                float t = i / (float)SampleRate;
                float thump = Mathf.Sin(2f * Mathf.PI * (78f - 32f * t * 3f) * t) * Mathf.Exp(-t * 22f) * 0.65f;
                float grit = flt.ProcessLowpass(rng.NextSigned(), 420f, 0.9f) * Mathf.Exp(-t * 28f) * 0.45f;
                data[i] = thump + grit;
            }

            return CreateClipFromSamples("Sarhu_SoldierDown", data, 0.72f);
        }
    }
}
