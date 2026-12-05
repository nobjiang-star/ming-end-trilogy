import { LEVEL1_CUTSCENES, type Level1CutsceneId } from '../shared/level1Campaign';
import {
  SOLDIER_FLOAT_STRIDE,
  decodeAlive,
  decodeAnimIndex,
  decodeFaction,
  type SoldierRenderBuffer,
} from '../engine/renderBuffer';
import {
  isInRiverFord,
  sampleRiverSignedDist,
  type BattleEvent,
  type BattleOutcome,
  type Faction,
  type FormationShape,
  type OrderState,
  type SimulationState,
  type SoldierSnapshot,
  type SquadCommand,
} from '../shared/contracts';
import {
  VoiceDirector,
  type VoiceClipKey,
  type VoicePlayRequest,
} from './voiceDirector';

export interface VoiceSpriteEntryManifest {
  url?: string | null;
  clips?: Partial<Record<VoiceClipKey, [number, number][]>>;
}

interface CutsceneAudioSlots {
  bed?: string | null;
  lines?: (string | null)[];
}

export interface AudioManifest {
  cutscenes?: Partial<Record<Level1CutsceneId, CutsceneAudioSlots>>;
  music?: {
    vanguard?: string | null;
    siege?: string | null;
  };
  sfx?: {
    matchlock?: string[];
    arrow_release?: string[];
    arrow_impact?: string[];
    melee?: string[];
    cavalry?: string[];
    horn?: string[];
    drum?: string[];
    gong?: string[];
  };
  voiceSprites?: Partial<Record<Faction, VoiceSpriteEntryManifest>>;
}

export type MusicTrackKey = 'vanguard' | 'siege';
export type SfxCategory =
  | 'matchlock'
  | 'arrow_release'
  | 'arrow_impact'
  | 'melee'
  | 'cavalry'
  | 'horn'
  | 'drum'
  | 'gong';

export interface SoundEngineStatus {
  contextState: AudioContextState | 'uninitialized';
  muted: boolean;
  volume: number;
  wantAmbience: boolean;
  manifestLoaded: boolean;
  musicMode: 'external' | 'procedural' | 'none';
  activeTrack: MusicTrackKey | null;
  loadedTracks: { vanguard: boolean; siege: boolean };
  sfxOverrides: Record<SfxCategory, number>;
  voiceSpritesLoaded: { ming: boolean; laterjin: boolean };
  crowdVoiceBedActive: boolean;
  activeVoiceBusSlots: number;
  valleyReverbReady: boolean;
  bedsActive: boolean;
  pausedDucking: boolean;
}

interface SpatialChain {
  ctx: AudioContext;
  input: GainNode;
  lowpass: BiquadFilterNode;
  panner: StereoPannerNode;
  dryGain: GainNode;
  wetGain: GainNode;
  effDist: number;
  cleaned: boolean;
}

interface ActiveMusicChannel {
  key: MusicTrackKey;
  source: AudioBufferSourceNode;
  gain: GainNode;
  cleanupTimer: number | null;
}

interface LoopBounds {
  start: number;
  end: number;
}

const MAX_TRANSIENT_VOICES = 72;

type WarcryStyle = 'sha' | 'chongfeng' | 'jin_huha' | 'order' | 'bark' | 'pain';

interface FormantTriple {
  f1: [number, number, number]; // [startHz, peakHz, endHz]
  f2: [number, number, number];
  f3: [number, number, number];
  q: [number, number, number];
  g: [number, number, number];
  fricativeHz: number;
  fricativeQ: number;
  fricativeDur: number;
  fricativeGain: number;
  raspHz: number;
  raspGain: number;
  twoSyllable?: boolean;
}

const WARCRY_FORMANTS: Record<WarcryStyle, FormantTriple> = {
  // "杀——！" 猛烈开口战吼 (/sh/ 擦音起头 -> 洪亮开放 /a/ 共振峰)
  sha: {
    f1: [700, 840, 610],
    f2: [1180, 1380, 1060],
    f3: [2520, 2820, 2380],
    q: [4.2, 5.6, 7.2],
    g: [1.0, 0.86, 0.48],
    fricativeHz: 3150,
    fricativeQ: 2.2,
    fricativeDur: 0.068,
    fricativeGain: 0.42,
    raspHz: 1550,
    raspGain: 0.24,
  },
  // "冲锋！" 双音节齐吼 (/o/ 短促发力 -> 高昂开放 /a-e/ 冲杀长音)
  chongfeng: {
    f1: [520, 810, 640],
    f2: [940, 1340, 1120],
    f3: [2420, 2760, 2420],
    q: [4.4, 5.8, 7.0],
    g: [1.0, 0.88, 0.5],
    fricativeHz: 2650,
    fricativeQ: 2.0,
    fricativeDur: 0.06,
    fricativeGain: 0.36,
    raspHz: 1480,
    raspGain: 0.26,
    twoSyllable: true,
  },
  // 后金八旗低沉胸腔齐吼 ("Hūha! / Afa!")
  jin_huha: {
    f1: [440, 790, 580],
    f2: [860, 1260, 980],
    f3: [2280, 2640, 2240],
    q: [4.0, 5.4, 6.8],
    g: [1.05, 0.82, 0.44],
    fricativeHz: 1850,
    fricativeQ: 1.7,
    fricativeDur: 0.075,
    fricativeGain: 0.38,
    raspHz: 1220,
    raspGain: 0.32,
    twoSyllable: true,
  },
  // 军令统帅呼喝（威严浑厚）
  order: {
    f1: [580, 740, 560],
    f2: [1100, 1290, 1020],
    f3: [2460, 2680, 2340],
    q: [4.6, 5.8, 7.2],
    g: [1.0, 0.84, 0.45],
    fricativeHz: 2400,
    fricativeQ: 2.1,
    fricativeDur: 0.05,
    fricativeGain: 0.28,
    raspHz: 1400,
    raspGain: 0.2,
    twoSyllable: true,
  },
  // 近战短促搏杀喝喊 ("杀！/喝！/Afa!")
  bark: {
    f1: [720, 820, 580],
    f2: [1220, 1340, 1040],
    f3: [2560, 2740, 2360],
    q: [4.0, 5.4, 6.8],
    g: [1.0, 0.84, 0.46],
    fricativeHz: 2950,
    fricativeQ: 2.0,
    fricativeDur: 0.042,
    fricativeGain: 0.34,
    raspHz: 1520,
    raspGain: 0.28,
  },
  // 受击短促闷哼 ("唔！/呃！")
  pain: {
    f1: [470, 520, 340],
    f2: [1040, 960, 780],
    f3: [2240, 2180, 1980],
    q: [3.6, 4.8, 6.0],
    g: [0.95, 0.62, 0.25],
    fricativeHz: 1350,
    fricativeQ: 1.4,
    fricativeDur: 0.032,
    fricativeGain: 0.24,
    raspHz: 960,
    raspGain: 0.28,
  },
};

const STEEL_MODAL_FREQS = [1420, 2680, 3920, 5380, 7180] as const;
const STEEL_MODAL_GAINS = [0.46, 0.38, 0.3, 0.22, 0.14] as const;
const STEEL_MODAL_DECAYS = [0.22, 0.175, 0.135, 0.095, 0.058] as const;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function jitter(range = 0.08): number {
  return 1 + (Math.random() * 2 - 1) * range;
}

function resolveAudioUrl(path: string): string {
  if (
    path.startsWith('http://') ||
    path.startsWith('https://') ||
    path.startsWith('/') ||
    path.startsWith('./')
  ) {
    return path;
  }
  return `./audio/${path}`;
}

function buildBlackPowderCurve(samples = 1024): Float32Array<ArrayBuffer> {
  const buf = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buf);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    // Soft asymmetrical powder-punch saturation
    curve[i] = Math.tanh(x * 3.4) * 0.85 + Math.tanh(x * 8.2) * 0.15;
  }
  return curve;
}

function buildSteelSaturationCurve(samples = 1024): Float32Array<ArrayBuffer> {
  const buf = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
  const curve = new Float32Array(buf);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    // Crisp asymmetrical metallic / vocal overdrive without harsh square clipping
    curve[i] = Math.tanh(x * 2.3 + x * x * 0.22) * 0.92;
  }
  return curve;
}

function buildBrightNoiseBuffer(ctx: AudioContext, seconds = 2.5): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) {
    // High-energy flat white noise for razor-sharp steel impact cracks, scrapes & vocal aspiration
    data[i] = Math.random() * 2 - 1;
  }
  const fadeSamples = Math.min(1024, Math.floor(len * 0.04));
  for (let i = 0; i < fadeSamples; i++) {
    const t = i / fadeSamples;
    data[i] = data[i] * t + data[len - fadeSamples + i] * (1 - t);
  }
  return buffer;
}

function buildGlottalPeriodicWave(ctx: AudioContext): PeriodicWave | null {
  if (typeof ctx.createPeriodicWave !== 'function') return null;
  const harmonics = 26;
  const real = new Float32Array(harmonics);
  const imag = new Float32Array(harmonics);
  // Warm Rosenberg-inspired vocal-fold glottal pulse with shouting harmonic bite (no buzzy sawtooth edge)
  for (let n = 1; n < harmonics; n++) {
    const tilt = 1 / Math.pow(n, 1.18);
    const chestBoost = n <= 4 ? 1.22 : n <= 10 ? 1.0 : 0.82;
    const openPhase = Math.sin(n * 0.58) * 0.22 + 0.78;
    imag[n] = -tilt * chestBoost * openPhase;
    real[n] = tilt * 0.18 * Math.cos(n * 0.45);
  }
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

function buildSharedNoiseBuffer(ctx: AudioContext, seconds = 4.0): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    // Blend pink + brown noise for wind, river turbulence, and powder tails
    b0 = 0.997 * b0 + white * 0.029;
    b1 = 0.985 * b1 + white * 0.032;
    b2 = 0.95 * b2 + white * 0.048;
    const pink = (b0 + b1 + b2 + white * 0.18) * 0.65;
    last = (last + 0.028 * white) / 1.028;
    data[i] = clamp(pink * 0.55 + last * 1.45, -1, 1);
  }
  // Short loop crossfade at ends to eliminate seam click
  const fadeSamples = Math.min(2048, Math.floor(len * 0.05));
  for (let i = 0; i < fadeSamples; i++) {
    const t = i / fadeSamples;
    data[i] = data[i] * t + data[len - fadeSamples + i] * (1 - t);
  }
  return buffer;
}

function buildValleyImpulseBuffer(ctx: AudioContext, durationSec = 2.2): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(sr * durationSec));
  const ir = ctx.createBuffer(2, len, sr);
  const preDelaySamples = Math.floor(sr * 0.032);
  const earlyTapTimes = [0.048, 0.086, 0.132, 0.185, 0.245];
  const earlyTapAmps = [0.46, 0.34, 0.25, 0.17, 0.12];

  for (let ch = 0; ch < 2; ch++) {
    const out = ir.getChannelData(ch);
    let lpState = 0;
    for (let i = preDelaySamples; i < len; i++) {
      const t = (i - preDelaySamples) / sr;
      // Faster high-frequency damping across cold snowy slopes
      const env = Math.exp(-t * 2.55) * (1 - Math.exp(-t * 24));
      const white = Math.random() * 2 - 1;
      lpState = lpState * 0.68 + white * 0.32;
      out[i] = lpState * env * 0.32;
    }
    for (let e = 0; e < earlyTapTimes.length; e++) {
      const jitterSec = ch === 0 ? -0.004 : 0.005;
      const idx = Math.floor((earlyTapTimes[e] + jitterSec) * sr);
      if (idx > 0 && idx < len - 32) {
        const sign = (e + ch) % 2 === 0 ? 1 : -1;
        out[idx] += sign * earlyTapAmps[e] * 0.45;
        out[idx + 3] += sign * earlyTapAmps[e] * 0.22;
      }
    }
  }
  return ir;
}

function findNonSilentLoopBounds(buffer: AudioBuffer): LoopBounds {
  const ch = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const total = ch.length;
  const threshold = 0.0018;
  const stride = Math.max(1, Math.floor(sr * 0.01));

  let startSample = 0;
  for (let i = 0; i < total; i += stride) {
    if (Math.abs(ch[i]) > threshold) {
      startSample = Math.max(0, i - Math.floor(sr * 0.05));
      break;
    }
  }

  let endSample = total;
  for (let i = total - 1; i > startSample + sr * 4; i -= stride) {
    if (Math.abs(ch[i]) > threshold) {
      endSample = Math.min(total, i + Math.floor(sr * 0.12));
      break;
    }
  }

  return {
    start: startSample / sr,
    end: Math.max(startSample / sr + 4, endSample / sr),
  };
}

// Six-second loops are synthesized once per act. Rhythm and timbre follow the three camera sequences.
function buildCutsceneBed(ctx: AudioContext, id: Level1CutsceneId): AudioBuffer {
  const rate = 22050;
  const bed = ctx.createBuffer(1, rate * 6, rate);
  const pcm = bed.getChannelData(0);
  const tau = 2 * Math.PI;
  let air = 0;
  for (let i = 0; i < pcm.length; i++) {
    const t = i / rate;
    const noise = Math.random() * 2 - 1;
    air += 0.035 * (noise - air);
    // Short edge envelope keeps the wrap silent even for the stochastic wind/river layer.
    const edge = Math.min(1, t * 20, (6 - t) * 20);
    if (id === 'intro_crossing') {
      const beat = t % 1.5;
      const drum = Math.sin(tau * (63 * beat + 1.4 * (1 - Math.exp(-18 * beat))));
      pcm[i] = edge * (air * (0.35 + 0.15 * Math.sin(tau * t / 6)) + noise * 0.024 + 0.34 * drum * Math.exp(-9 * beat));
    } else if (id === 'act2_seize_pass') {
      const phrase = t % 3;
      const hz = t < 3 ? 147 : 165;
      const envelope = Math.min(1, phrase * 5) * Math.max(0, Math.min(1, (2.3 - phrase) * 2));
      pcm[i] = edge * (air * 0.12 + envelope * (0.18 * Math.sin(tau * hz * t) +
        0.10 * Math.sin(tau * hz * 1.5 * t) + 0.045 * Math.sin(tau * hz * 2.01 * t)));
    } else {
      const bell = t % 2;
      const hoof = (t % 0.6) % 0.37;
      pcm[i] = edge * (Math.exp(-2.8 * bell) * (0.20 * Math.sin(tau * 390 * t) + 0.09 * Math.sin(tau * 941 * t)) +
        Math.exp(-31 * hoof) * (0.22 * Math.sin(tau * 86 * hoof) + 0.10 * noise));
    }
  }
  return bed;
}

export class BattleSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterCompressor: DynamicsCompressorNode | null = null;
  private masterLimiter: DynamicsCompressorNode | null = null;
  private sfxDryBus: GainNode | null = null;
  private meleeCompressor: DynamicsCompressorNode | null = null;
  private meleeSfxBus: GainNode | null = null;
  private valleyReverb: ConvolverNode | null = null;
  private reverbWetBus: GainNode | null = null;
  private bedBus: GainNode | null = null;
  private bedDuckGain: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private musicDuckGain: GainNode | null = null;
  private voiceCompressor: DynamicsCompressorNode | null = null;
  private voiceBus: GainNode | null = null;
  private uiBus: GainNode | null = null;

  private sharedNoise: AudioBuffer | null = null;
  private brightNoise: AudioBuffer | null = null;
  private blackPowderCurve: Float32Array<ArrayBuffer> | null = null;
  private steelCurve: Float32Array<ArrayBuffer> | null = null;
  private glottalWave: PeriodicWave | null = null;

  // Dynamic continuous battlefield beds (zero-GC frame updates)
  private bedsInitialized = false;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private howlGain: GainNode | null = null;
  private howlFilter: BiquadFilterNode | null = null;
  private riverGain: GainNode | null = null;
  private riverFilter: BiquadFilterNode | null = null;
  private meleeBedGain: GainNode | null = null;
  private meleeFilter: BiquadFilterNode | null = null;
  private meleeHighBedGain: GainNode | null = null;
  private cavBedGain: GainNode | null = null;
  private cavLfoOsc: OscillatorNode | null = null;
  private cavLfoDepth: GainNode | null = null;
  private marchBedGain: GainNode | null = null;
  private marchLfoOsc: OscillatorNode | null = null;
  private crowdVoiceBedGain: GainNode | null = null;
  private crowdVoiceFilterLo: BiquadFilterNode | null = null;
  private crowdVoiceFilterHi: BiquadFilterNode | null = null;

  // 连续近战刀枪碰撞与动态冲锋战吼调度状态（零 GC 标量）
  private prevMeleeCount = 0;
  private nextMeleeBurstMs = 0;
  private nextMeleeYellMs = 0;
  private lastFirstContactMs = -100000;
  private lastChargeSwellMs = -100000;
  private readonly squadChargeCryLastMs = new Map<string, number>();

  // Music + voice sprite state: external Gemini stems / sprites + procedural fallback
  private manifestStarted = false;
  private manifestLoaded = false;
  private musicBuffers: Record<MusicTrackKey, AudioBuffer | null> = {
    vanguard: null,
    siege: null,
  };
  private musicBounds: Record<MusicTrackKey, LoopBounds | null> = {
    vanguard: null,
    siege: null,
  };
  private sfxBuffers: Record<SfxCategory, AudioBuffer[]> = {
    matchlock: [],
    arrow_release: [],
    arrow_impact: [],
    melee: [],
    cavalry: [],
    horn: [],
    drum: [],
    gong: [],
  };
  private voiceSpriteBuffers: Record<Faction, AudioBuffer | null> = {
    ming: null,
    laterjin: null,
  };
  private voiceSpriteClips: Record<Faction, Partial<Record<VoiceClipKey, [number, number][]>>> = {
    ming: {},
    laterjin: {},
  };
  private readonly voiceDirector: VoiceDirector;

  private activeMusic: ActiveMusicChannel | null = null;
  private fadingOutMusic: ActiveMusicChannel | null = null;
  private desiredTrack: MusicTrackKey = 'vanguard';
  private procMusicGain: GainNode | null = null;
  private procDroneGain: GainNode | null = null;
  private procTimerId: number | null = null;
  private procStepIndex = 0;

  private muted = false;
  private volume = 0.78;
  private wantAmbience = false;
  private disposed = false;

  private listenerX = 64;
  private listenerZ = -12;
  private listenerYaw = -0.58;
  private listenerCamDist = 64;
  private currentWindIntensity = 0;
  private southShoreOmenTimer = 0;
  private southShoreOmenCycle = 0;
  private pausedDuckActive = false;
  private eventDuckRatio = 1.0;
  private eventDuckRestoreTimer: number | null = null;
  private voiceDuckRatio = 1.0;
  private voiceDuckRestoreTimer: number | null = null;
  private activeVoices = 0;

  private cutsceneId: Level1CutsceneId | null = null;
  private cutsceneLine = 0;
  private cutsceneBed: AudioBufferSourceNode | null = null;
  private cutsceneVoice: AudioBufferSourceNode | null = null;
  private spokenBuffer: AudioBuffer | null = null;
  private cutsceneRevision = 0;
  private cutsceneBuffers = new Map<string, AudioBuffer>();
  private readonly fallbackBeds = new Map<Level1CutsceneId, AudioBuffer>();

  public playCutsceneLine(id: Level1CutsceneId, line: number): void {
    if (this.disposed) return;
    if (this.cutsceneId !== id) this.stopCutscene();
    if (this.cutsceneLine !== line) this.stopCutsceneVoice();
    this.cutsceneId = id;
    this.cutsceneLine = line;
    this.applyMusicDuck();
    this.syncCutsceneAudio();
  }

  public stopCutscene(): void {
    this.cutsceneId = null;
    this.cutsceneLine = 0;
    this.stopCutsceneVoice();
    this.stopCutsceneSource(this.cutsceneBed);
    this.cutsceneBed = null;
    this.applyMusicDuck();
  }

  private stopCutsceneVoice(): void {
    this.stopCutsceneSource(this.cutsceneVoice);
    this.cutsceneVoice = null;
    this.spokenBuffer = null;
  }

  private stopCutsceneSource(source: AudioBufferSourceNode | null): void {
    if (!source) return;
    source.stop();
    source.disconnect();
  }

  private syncCutsceneAudio(): void {
    const id = this.cutsceneId;
    const ctx = this.ctx;
    if (!id || !ctx || ctx.state !== 'running' || !this.uiBus || this.disposed) return;
    let bed = this.cutsceneBuffers.get(`${id}.bed`) ?? this.fallbackBeds.get(id);
    if (!bed) {
      bed = buildCutsceneBed(ctx, id);
      this.fallbackBeds.set(id, bed);
    }
    if (this.cutsceneBed?.buffer !== bed) {
      this.stopCutsceneSource(this.cutsceneBed);
      this.cutsceneBed = ctx.createBufferSource();
      this.cutsceneBed.buffer = bed;
      this.cutsceneBed.loop = true;
      this.cutsceneBed.connect(this.uiBus);
      this.cutsceneBed.start();
    }
    const voice = this.cutsceneBuffers.get(`${id}.${this.cutsceneLine}`);
    if (voice !== this.spokenBuffer && (voice || this.spokenBuffer)) {
      this.stopCutsceneVoice();
      if (!voice) return;
      const source = ctx.createBufferSource();
      source.buffer = voice;
      source.connect(this.voiceCompressor ?? this.uiBus);
      source.onended = () => {
        source.disconnect();
        if (this.cutsceneVoice === source) this.cutsceneVoice = null;
      };
      this.spokenBuffer = voice;
      this.cutsceneVoice = source;
      source.start();
    }
  }

  /** Revalidate just the cinematic slots and their files, including replacements at the same URL. */
  public async reloadCutsceneAudio(): Promise<boolean> {
    if (this.disposed || !this.ctx) return false;
    const revision = ++this.cutsceneRevision;
    try {
      const res = await fetch('./audio/manifest.json', { cache: 'no-store' });
      if (!res.ok) return false;
      const manifest: AudioManifest = await res.json();
      return await this.loadCutsceneSlots(manifest.cutscenes, revision);
    } catch {
      return false;
    }
  }

  private async loadCutsceneSlots(slots: AudioManifest['cutscenes'], revision: number): Promise<boolean> {
    const buffers = new Map<string, AudioBuffer>();
    const files = new Map<string, Promise<AudioBuffer | null>>();
    let allDecoded = true;
    const load = async (key: string, path: unknown) => {
      if (typeof path !== 'string' || !path.trim()) return;
      const url = resolveAudioUrl(path);
      const request = files.get(url) ?? this.fetchDecodeAudio(url, 'no-store');
      files.set(url, request);
      const buf = await request;
      if (buf) buffers.set(key, buf);
      else allDecoded = false;
    };
    await Promise.all(LEVEL1_CUTSCENES.flatMap(({ id, lines }) => [
      load(`${id}.bed`, slots?.[id]?.bed),
      ...lines.map((_, i) => load(`${id}.${i}`, slots?.[id]?.lines?.[i])),
    ]));
    if (this.disposed || revision !== this.cutsceneRevision) return false;
    this.cutsceneBuffers = buffers;
    this.syncCutsceneAudio();
    return allDecoded;
  }

  constructor() {
    this.voiceDirector = new VoiceDirector((req) => this.playVoiceTrigger(req));
  }

  public resetTransientVoices(): void {
    this.stopCutscene();
    this.voiceDirector.reset();
    this.lastPlayed.clear();
    this.squadChargeCryLastMs.clear();
    this.prevMeleeCount = 0;
    this.nextMeleeBurstMs = 0;
    this.nextMeleeYellMs = 0;
    this.lastFirstContactMs = -100000;
    this.lastChargeSwellMs = -100000;
  }

  private readonly lastPlayed = new Map<string, number>();
  private readonly minIntervalMs: Record<string, number> = {
    matchlock_volley: 125,
    arrow_volley: 130,
    cannon_fire: 140,
    cannon_impact: 110,
    melee_clash: 55,
    cavalry_charge: 220,
    soldier_down: 130,
    order_changed: 360,
    command_issued: 85,
    squad_evacuated: 750,
    report_added: 650,
    ui_select: 45,
    ui_formation: 80,
    ui_fire_toggle: 70,
  };

  public unlock(): void {
    if (this.disposed) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    this.syncCutsceneAudio();
    this.startManifestLoadIfNeeded();
    if (this.wantAmbience && !this.bedsInitialized) {
      this.initBedsAndUnderscore();
    }
    if (this.wantAmbience && !this.activeMusic) {
      this.tryStartOrCrossfadeMusic();
    }
  }

  public startAmbience(): void {
    if (this.disposed) return;
    this.wantAmbience = true;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    this.startManifestLoadIfNeeded();
    if (!this.bedsInitialized) {
      this.initBedsAndUnderscore();
    }
    this.tryStartOrCrossfadeMusic();
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (!this.ctx || !this.masterGain) return;
    const target = this.muted ? 0 : this.volume;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.05);
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setVolume(v: number): void {
    this.volume = clamp(v, 0, 1);
    this.setMuted(this.muted);
  }

  public updateListener(
    camX: number,
    camZ: number,
    camYaw = this.listenerYaw,
    camDist = this.listenerCamDist,
  ): void {
    this.listenerX = camX;
    this.listenerZ = camZ;
    this.listenerYaw = camYaw;
    this.listenerCamDist = clamp(camDist, 4, 210);
  }

  public setWindIntensity(intensity: number): void {
    const clamped = clamp(intensity, 0, 1);
    this.currentWindIntensity = clamped;
    if (!this.ctx || !this.bedsInitialized || !this.windGain || !this.windFilter) return;
    const now = this.ctx.currentTime;
    const windLevel = (0.045 + clamped * 0.22) * (this.pausedDuckActive ? 0.45 : 1.0);
    this.windGain.gain.setTargetAtTime(windLevel, now, 0.22);
    this.windFilter.frequency.setTargetAtTime(300 + clamped * 680, now, 0.24);
    if (this.howlGain && this.howlFilter) {
      const howlLevel =
        clamped > 0.2 ? ((clamped - 0.2) / 0.8) * 0.08 * (this.pausedDuckActive ? 0.4 : 1.0) : 0.0001;
      this.howlGain.gain.setTargetAtTime(howlLevel, now, 0.28);
      this.howlFilter.frequency.setTargetAtTime(480 + clamped * 290, now, 0.28);
    }
  }

  /**
   * 零 GC 连续战场声景更新：依据相机焦距/风沙/河岸浅滩/近战密度/骑兵与步兵机动驱动底层环境音床，
   * 并自动完成阶段切曲（Vanguard -> Night Siege）与暂停音量退让。
   */
  public updateBattlefieldBeds(
    _dt: number,
    state: Omit<SimulationState, 'soldiers'> & { soldiers?: readonly SoldierSnapshot[] },
    renderBuffer?: SoldierRenderBuffer,
  ): void {
    if (this.disposed || !this.ctx || !this.wantAmbience) return;

    const paused = state.paused;
    if (paused !== this.pausedDuckActive) {
      this.pausedDuckActive = paused;
      this.applyMusicDuck(0.14);
      this.setWindIntensity(state.windSandIntensity);
    }

    const nextDesired: MusicTrackKey =
      state.battleStage >= 4 || state.windSandIntensity >= 0.45 ? 'siege' : 'vanguard';
    if (nextDesired !== this.desiredTrack) {
      this.desiredTrack = nextDesired;
      this.tryStartOrCrossfadeMusic();
    }

    if (!this.bedsInitialized || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    // 1. 浑河—苏子河交汇口与浅滩流水声（仅距离河岸 28m 内显现）
    const riverDist = sampleRiverSignedDist(this.listenerX, this.listenerZ);
    const inFord = isInRiverFord(this.listenerX, this.listenerZ);
    const zoomFactor = clamp(1.22 - this.listenerCamDist / 145, 0.24, 1.05);

    let fordWaders = 0;
    let meleeCount = 0;
    let meleeWeightSum = 0;
    let meleeSumX = 0;
    let meleeSumZ = 0;
    let meleeSpreadAcc = 0;
    let mingMeleeW = 0;
    let jinMeleeW = 0;
    let chargeWeightSum = 0;
    let chargeSumX = 0;
    let chargeSumZ = 0;
    let mingChargeW = 0;
    let jinChargeW = 0;
    let crowdVoiceWeight = 0;
    if (renderBuffer) {
      const floats = renderBuffer.floats;
      const flags = renderBuffer.flags;
      for (let i = 0; i < renderBuffer.count; i++) {
        const fl = flags[i];
        if (!decodeAlive(fl)) continue;
        const fBase = i * SOLDIER_FLOAT_STRIDE;
        const sx = floats[fBase];
        const sz = floats[fBase + 2];
        const dx = sx - this.listenerX;
        const dz = sz - this.listenerZ;
        const dSq = dx * dx + dz * dz;
        if (dSq > 13225) continue; // > 115m 以外单兵不计入本地混战音床
        const dist = Math.sqrt(dSq);
        const w = 1 - dist / 115;
        const animIdx = decodeAnimIndex(fl);
        if (animIdx === 3) {
          meleeCount += w;
          meleeWeightSum += w;
          meleeSumX += sx * w;
          meleeSumZ += sz * w;
          meleeSpreadAcc += (Math.abs(dx) + Math.abs(dz)) * 0.14 * w;
          if (decodeFaction(fl) === 'ming') mingMeleeW += w;
          else jinMeleeW += w;
        } else if (animIdx === 7) {
          chargeWeightSum += w;
          chargeSumX += sx * w;
          chargeSumZ += sz * w;
          if (decodeFaction(fl) === 'ming') mingChargeW += w;
          else jinChargeW += w;
        }
        if (dist <= 75 && (animIdx === 3 || animIdx === 5 || animIdx === 7 || animIdx === 10)) {
          crowdVoiceWeight += 1 - dist / 75;
        }
        if (dist <= 80 && (animIdx === 1 || animIdx === 7 || animIdx === 8) && isInRiverFord(sx, sz)) {
          fordWaders += 1 - dist / 80;
        }
      }
    } else if (state.soldiers) {
      const soldiers = state.soldiers;
      for (let i = 0; i < soldiers.length; i++) {
        const s = soldiers[i];
        if (!s.alive) continue;
        const dx = s.x - this.listenerX;
        const dz = s.z - this.listenerZ;
        const dSq = dx * dx + dz * dz;
        if (dSq > 13225) continue; // > 115m 以外单兵不计入本地混战音床
        const dist = Math.sqrt(dSq);
        const w = 1 - dist / 115;
        if (s.inMelee) {
          meleeCount += w;
          meleeWeightSum += w;
          meleeSumX += s.x * w;
          meleeSumZ += s.z * w;
          meleeSpreadAcc += (Math.abs(dx) + Math.abs(dz)) * 0.14 * w;
          if (s.faction === 'ming') mingMeleeW += w;
          else jinMeleeW += w;
        } else if (s.anim === 'charge') {
          chargeWeightSum += w;
          chargeSumX += s.x * w;
          chargeSumZ += s.z * w;
          if (s.faction === 'ming') mingChargeW += w;
          else jinChargeW += w;
        }
        if (dist <= 75 && (s.inMelee || s.speedRatio > 0.4)) {
          crowdVoiceWeight += 1 - dist / 75;
        }
        if (dist <= 80 && s.inFord && s.speedRatio > 0.15) fordWaders += 1 - dist / 80;
      }
    }

    let cavMoveWeight = 0;
    let cavFastSpeed = false;
    let infMarchWeight = 0;
    const nowMs = performance.now();
    const squads = state.squads;
    let bestChargeSqIdx = -1;
    let bestChargeSqScore = 0;
    for (let i = 0; i < squads.length; i++) {
      const sq = squads[i];
      if (sq.evacuated || sq.aliveCount <= 0) continue;
      const dist = Math.hypot(sq.centerX - this.listenerX, sq.centerZ - this.listenerZ);
      if (dist > 115) continue;
      const prox = (1 - dist / 115) * clamp(sq.aliveCount / 28, 0.25, 1.15);
      const moving =
        sq.command === 'MOVE' ||
        sq.command === 'ATTACK' ||
        sq.command === 'CHARGE' ||
        sq.command === 'WITHDRAW';
      if (moving) {
        if (sq.isCavalry) {
          cavMoveWeight += prox;
          if (sq.command === 'CHARGE') cavFastSpeed = true;
        } else {
          infMarchWeight += prox;
        }
      }
      // 检测冲锋/临阵接战逼近方阵，触发动态齐吼战歌
      if (!paused && !this.muted && dist <= 105 && (sq.command === 'CHARGE' || sq.command === 'ATTACK')) {
        const lastSqCry = this.squadChargeCryLastMs.get(sq.id) ?? -100000;
        if (nowMs - lastSqCry >= 6800) {
          let isApproachingClash = sq.command === 'CHARGE';
          if (!isApproachingClash && sq.command === 'ATTACK') {
            for (let j = 0; j < squads.length; j++) {
              const other = squads[j];
              if (other.faction === sq.faction || other.evacuated || other.aliveCount <= 0) continue;
              const dEnemy = Math.hypot(sq.centerX - other.centerX, sq.centerZ - other.centerZ);
              if (dEnemy <= 46) {
                isApproachingClash = true;
                break;
              }
            }
          }
          if (isApproachingClash) {
            const score = (1 - dist / 110) * (sq.command === 'CHARGE' ? 1.45 : 1.0);
            if (score > bestChargeSqScore) {
              bestChargeSqScore = score;
              bestChargeSqIdx = i;
            }
          }
        }
      }
    }

    if (this.riverGain && this.riverFilter) {
      const bankProx = riverDist <= 3 ? 1.0 : clamp(1 - (riverDist - 3) / 30, 0, 1);
      const fordBoost = inFord ? 0.038 : clamp(fordWaders * 0.008, 0, 0.045);
      const riverLevel =
        (bankProx * 0.075 + fordBoost) * zoomFactor * (paused ? 0.38 : 1.0);
      this.riverGain.gain.setTargetAtTime(clamp(riverLevel, 0.0001, 0.14), now, 0.22);
      this.riverFilter.frequency.setTargetAtTime(
        620 + (inFord ? 360 : 0) + bankProx * 280,
        now,
        0.24,
      );
    }

    if (this.meleeBedGain && this.meleeFilter) {
      const meleeIntensity = paused ? 0 : clamp(meleeCount / 22, 0, 1);
      this.meleeBedGain.gain.setTargetAtTime(
        Math.max(0.0001, meleeIntensity * 0.12 * (0.48 + 0.52 * zoomFactor)),
        now,
        0.16,
      );
      this.meleeFilter.frequency.setTargetAtTime(480 + meleeIntensity * 520, now, 0.18);
      if (this.meleeHighBedGain) {
        this.meleeHighBedGain.gain.setTargetAtTime(
          Math.max(0.0001, meleeIntensity * 0.055 * (0.45 + 0.55 * zoomFactor)),
          now,
          0.16,
        );
      }
    }

    if (this.cavBedGain && this.cavLfoOsc && this.cavLfoDepth) {
      const cavLevel = paused ? 0 : clamp(cavMoveWeight * 0.055, 0, 0.14) * zoomFactor;
      this.cavBedGain.gain.setTargetAtTime(Math.max(0.0001, cavLevel), now, 0.16);
      this.cavLfoOsc.frequency.setTargetAtTime(cavFastSpeed ? 6.6 : 4.5, now, 0.2);
      this.cavLfoDepth.gain.setTargetAtTime(cavLevel * 0.65, now, 0.16);
    }

    if (this.marchBedGain && this.marchLfoOsc) {
      const marchLevel = paused ? 0 : clamp(infMarchWeight * 0.022, 0, 0.068) * zoomFactor;
      this.marchBedGain.gain.setTargetAtTime(Math.max(0.0001, marchLevel), now, 0.18);
      this.marchLfoOsc.frequency.setTargetAtTime(1.85, now, 0.2);
    }

    // 6. 第六层连续动态人声嘈杂与远景喊杀噪床（0 人静音 -> 150+ 人混战）
    if (this.crowdVoiceBedGain && this.crowdVoiceFilterLo && this.crowdVoiceFilterHi) {
      const crowdNorm = paused ? 0 : clamp(crowdVoiceWeight / 150, 0, 1);
      const targetCrowd =
        crowdNorm <= 0.01 ? 0.0001 : (0.006 + crowdNorm * 0.165) * (0.55 + 0.45 * zoomFactor);
      this.crowdVoiceBedGain.gain.setTargetAtTime(clamp(targetCrowd, 0.0001, 0.18), now, 0.22);
      this.crowdVoiceFilterLo.frequency.setTargetAtTime(360 + crowdNorm * 160, now, 0.24);
      this.crowdVoiceFilterHi.frequency.setTargetAtTime(900 + crowdNorm * 420, now, 0.24);
    }

    // 7. 接阵动态钢刃碰撞、矛杆盾击与厮杀齐吼连续爆发引擎
    if (!paused && !this.muted && this.ctx.state === 'running') {
      if (meleeWeightSum > 0.22) {
        const mx = meleeSumX / meleeWeightSum;
        const mz = meleeSumZ / meleeWeightSum;
        const spread = clamp(meleeSpreadAcc / meleeWeightSum + 5, 5, 22);
        const dominantMeleeFaction: Faction = mingMeleeW >= jinMeleeW ? 'ming' : 'laterjin';
        this.tickContinuousMeleeCombat(
          meleeCount,
          mx,
          mz,
          spread,
          dominantMeleeFaction,
          zoomFactor,
          nowMs,
        );
      }
      this.prevMeleeCount = meleeCount;

      // 8. 冲锋/逼近接战动态齐吼浪涌
      if (bestChargeSqIdx >= 0 && nowMs - this.lastChargeSwellMs >= 2500) {
        const csq = squads[bestChargeSqIdx];
        this.squadChargeCryLastMs.set(csq.id, nowMs);
        this.lastChargeSwellMs = nowMs;
        this.triggerDynamicChargeCry(csq.centerX, csq.centerZ, csq.faction, csq.command === 'CHARGE');
      } else if (chargeWeightSum >= 4.0 && nowMs - this.lastChargeSwellMs >= 3000) {
        const cx = chargeSumX / chargeWeightSum;
        const cz = chargeSumZ / chargeWeightSum;
        const fac: Faction = mingChargeW >= jinChargeW ? 'ming' : 'laterjin';
        this.lastChargeSwellMs = nowMs;
        this.triggerDynamicChargeCry(cx, cz, fac, true);
      }

      // L3 近景随机单兵散喊与受击痛呼抽样（零额外 Worker 通信）
      if (renderBuffer) {
        this.voiceDirector.sampleCloseBarks(
          renderBuffer,
          state.squads,
          this.listenerX,
          this.listenerZ,
          nowMs,
          paused,
        );
      }
    } else {
      this.prevMeleeCount = 0;
    }
  }

  public setCampaignContext(scenario: string, campaignAct: number): void {
    this.voiceDirector.setCampaignContext(scenario, campaignAct);
  }

  /** 将南岸声源投影到空间音效可闻距离内，保持来自萨尔浒山大营方向。 */
  private projectTowardListener(worldX: number, worldZ: number, maxDist = 168): { x: number; z: number } {
    const dx = worldX - this.listenerX;
    const dz = worldZ - this.listenerZ;
    const dist = Math.hypot(dx, dz);
    if (dist <= maxDist) return { x: worldX, z: worldZ };
    const scale = maxDist / Math.max(dist, 1);
    return { x: this.listenerX + dx * scale, z: this.listenerZ + dz * scale };
  }

  private playDistantHooves(x: number, z: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createSpatialOut(x, z, 0.16, now, 0.36, undefined, true);
    if (!out) return;
    const steps = 5;
    for (let i = 0; i < steps; i++) {
      const t = now + i * 0.11 + Math.random() * 0.03;
      if (this.sharedNoise) {
        const src = ctx.createBufferSource();
        src.buffer = this.sharedNoise;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(180 + Math.random() * 70, t);
        bp.Q.value = 2.4;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.22, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
        src.connect(bp);
        bp.connect(g);
        g.connect(out.input);
        src.start(t, Math.random() * 1.2, 0.2);
        if (i === steps - 1) this.scheduleSpatialCleanup(out, src, t + 0.22);
      }
    }
    if (!this.sharedNoise) this.scheduleSpatialChainTimeout(out, 0.8);
  }

  /** 攻渡口营与攻东坡要隘期间的南岸远号/远蹄占位，不新刷兵。 */
  public tickSouthShoreOmens(dt: number, enabled: boolean, originX: number, originZ: number): void {
    if (!enabled || this.disposed || this.muted) {
      return;
    }
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    this.southShoreOmenTimer += dt;
    const interval = 11 + (this.southShoreOmenCycle % 3) * 3.2;
    if (this.southShoreOmenTimer < interval) return;
    this.southShoreOmenTimer = 0;
    this.southShoreOmenCycle += 1;
    const p = this.projectTowardListener(originX, originZ, 168);
    if (this.southShoreOmenCycle % 2 === 1) {
      this.playLaterJinWarHorn(p.x, p.z, 0.2, 1.08);
    } else {
      this.playDistantHooves(p.x, p.z);
    }
  }

  public playEvents(events: BattleEvent[]): void {
    if (this.disposed || this.muted || !events || events.length === 0) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;

    this.voiceDirector.handleEvents(events, this.listenerX, this.listenerZ, performance.now());

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (!this.canPlay(ev.type)) continue;

      switch (ev.type) {
        case 'matchlock_volley':
          this.playMatchlockVolley(ev);
          break;
        case 'arrow_volley':
          this.playArrowVolley(ev);
          break;
        case 'cannon_fire':
          this.playCannonFire(ev);
          break;
        case 'cannon_impact':
          this.playCannonImpact(ev);
          break;
        case 'melee_clash':
          this.playMeleeClash(ev);
          break;
        case 'cavalry_charge':
          this.playCavalryCharge(ev);
          break;
        case 'soldier_down':
          this.playSoldierDown(ev);
          break;
        case 'order_changed':
          this.playOrderChanged(ev.x, ev.z, ev.orderState, ev.faction);
          break;
        case 'command_issued':
          this.playCommandSound(ev.x, ev.z, ev.command);
          break;
        case 'rally_drum':
          this.playRallyDrum(ev.x, ev.z);
          break;
        case 'squad_evacuated':
          this.playEvacuateSound(ev.x, ev.z);
          break;
        case 'report_added':
          this.playReportBell();
          break;
      }
    }
  }

  /** 「击鼓出战」战鼓与军锣合鸣 */
  public playBattleStart(): void {
    if (this.disposed || this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    this.duckMusic(0.42, 1.35, 1.6);

    const now = ctx.currentTime + 0.02;
    const out = this.uiBus ?? this.masterGain;
    if (!out) return;

    // 1. 连击三通大鼓 + 低音锣
    const beats = [0, 0.24, 0.44];
    for (let i = 0; i < beats.length; i++) {
      this.playDrumHit(out, now + beats[i], i === 2 ? 0.56 : 0.4, 92 - i * 5);
    }

    // 2. 厚重青铜战锣余韵（入混响）
    this.playBronzeGong(now + 0.46, 0.32, 196);

    // 3. 三军齐吼出战呐喊（入辽东山谷混响）
    this.playChoralWarcry(this.listenerX, this.listenerZ, 'ming', 'chongfeng', 8, 0.72, 0.42);
  }

  /** 军令点将/选兵轻量清脆木牌甲片反馈 */
  public playUnitSelect(count = 1, isCavalry = false): void {
    if (this.disposed || this.muted || !this.canPlay('ui_select')) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const dest = this.uiBus ?? this.masterGain;
    if (!dest) return;

    const now = ctx.currentTime;
    const mult = count > 1 ? 1.08 : 1.0;

    // 木质虎符/令箭轻磕
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = isCavalry ? 460 : 590;
    osc.frequency.setValueAtTime(baseFreq * jitter(0.05), now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.45, now + 0.045);

    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.095 * mult, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

    osc.connect(g);
    g.connect(dest);
    this.trackVoiceCleanup(osc, [osc, g], now, now + 0.08);

    // 轻铁甲碰声
    if (this.sharedNoise) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.sharedNoise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(isCavalry ? 1900 : 2650, now);
      bp.Q.value = 3.2;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.035, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
      noise.connect(bp);
      bp.connect(ng);
      ng.connect(dest);
      this.trackVoiceCleanup(noise, [noise, bp, ng], now, now + 0.05);
    }
  }

  /** 变阵清脆梆子与矛顿入地声 */
  public playFormationSwitch(_shape?: FormationShape): void {
    if (this.disposed || this.muted || !this.canPlay('ui_formation')) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const dest = this.uiBus ?? this.masterGain;
    if (!dest) return;

    const now = ctx.currentTime;
    // 清脆梆子双响
    const freqs = [960 * jitter(0.04), 1240 * jitter(0.04)];
    for (let i = 0; i < 2; i++) {
      const t = now + i * 0.055;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqs[i], t);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * 0.62, t + 0.05);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.085, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);
      osc.connect(g);
      g.connect(dest);
      if (this.valleyReverb) {
        const wet = ctx.createGain();
        wet.gain.value = 0.02;
        g.connect(wet);
        wet.connect(this.valleyReverb);
        this.trackVoiceCleanup(osc, [osc, g, wet], t, t + 0.08);
      } else {
        this.trackVoiceCleanup(osc, [osc, g], t, t + 0.08);
      }
    }
  }

  /** 火器自由齐射切换：机械火绳龙头扳机轻响 */
  public playFireToggle(enabled: boolean): void {
    if (this.disposed || this.muted || !this.canPlay('ui_fire_toggle')) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const dest = this.uiBus ?? this.masterGain;
    if (!dest) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    if (enabled) {
      osc.frequency.setValueAtTime(720, now);
      osc.frequency.exponentialRampToValueAtTime(1680, now + 0.035);
    } else {
      osc.frequency.setValueAtTime(1240, now);
      osc.frequency.exponentialRampToValueAtTime(420, now + 0.045);
    }
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.09, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
    osc.connect(g);
    g.connect(dest);
    this.trackVoiceCleanup(osc, [osc, g], now, now + 0.08);
  }

  /** 战术目标完成提示：古铜编钟上行五度清鸣 */
  public playObjectiveComplete(): void {
    this.playBronzeChimeNotes([440, 659.25], 0.14, 0.11, 0.2, 0.72);
  }

  /** 无效指令或溃散营拒令提示：短促低沉双木梆声 */
  public playCommandReject(): void {
    if (this.disposed || this.muted || !this.canPlay('ui_reject')) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const dest = this.uiBus ?? this.masterGain;
    if (!dest) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(78, now + 0.11);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
    osc.connect(g);
    g.connect(dest);
    this.trackVoiceCleanup(osc, [osc, g], now, now + 0.15);
  }

  /** 新手引导步进/结业提示：轻柔单音铜钟与结业五声上行三音 */
  public playTutorialStep(isFinal = false): void {
    if (isFinal) {
      this.playBronzeChimeNotes([392, 523.25, 659.25], 0.11, 0.095, 0.18, 0.62);
    } else {
      this.playBronzeChimeNotes([523.25], 0, 0.075, 0.18, 0.42);
    }
  }

  private playBronzeChimeNotes(
    notes: readonly number[],
    stepSec: number,
    peakGain: number,
    overtoneRatio: number,
    decaySec: number,
  ): void {
    if (this.disposed || this.muted) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const dest = this.uiBus ?? this.masterGain;
    if (!dest) return;

    const now = ctx.currentTime;
    const stopOffset = decaySec + 0.04;
    for (let i = 0; i < notes.length; i++) {
      const t = now + i * stepSec;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const g = ctx.createGain();
      osc1.type = 'sine';
      osc2.type = 'triangle';
      osc1.frequency.setValueAtTime(notes[i], t);
      osc2.frequency.setValueAtTime(notes[i] * 2.41, t);

      const g2 = ctx.createGain();
      g2.gain.value = overtoneRatio;

      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(peakGain, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + decaySec);

      osc1.connect(g);
      osc2.connect(g2);
      g2.connect(g);
      g.connect(dest);
      if (this.valleyReverb) g.connect(this.valleyReverb);

      this.trackVoiceCleanup(osc1, [osc1, osc2, g2, g], t, t + stopOffset);
      osc2.start(t);
      osc2.stop(t + stopOffset);
    }
  }

  /** 终局结算长音：突围 / 残部撤出 / 全军陷落 */
  public playOutcomeStinger(outcome: BattleOutcome): void {
    if (this.disposed || this.muted || outcome === 'ONGOING') return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const dest = this.uiBus ?? this.masterGain;
    if (!dest) return;

    this.duckMusic(0.16, 2.8, 2.2);
    const now = ctx.currentTime + 0.04;

    if (outcome === 'OVERRUN') {
      // 苍凉低沉大鼓与渐降古铜长号悲歌
      this.playDrumHit(dest, now, 0.54, 72);
      this.playBronzeGong(now + 0.08, 0.36, 132);
      this.playHornPhrase(dest, now + 0.35, [146.83, 130.81, 110.0], 0.85, 0.24);
    } else {
      // 突围/撤离：雄浑上行五度角号 + 双击编钟
      this.playDrumHit(dest, now, 0.44, 86);
      this.playBronzeGong(now + 0.08, 0.26, 220);
      this.playHornPhrase(dest, now + 0.24, [146.83, 220.0, 293.66], 0.65, 0.22);
    }
  }

  public getStatus(): SoundEngineStatus {
    const activeTrack = this.activeMusic?.key ?? null;
    const loadedTracks = {
      vanguard: this.musicBuffers.vanguard !== null,
      siege: this.musicBuffers.siege !== null,
    };
    const musicMode: SoundEngineStatus['musicMode'] = !this.wantAmbience
      ? 'none'
      : activeTrack !== null
        ? 'external'
        : this.procTimerId !== null || this.procDroneGain !== null
          ? 'procedural'
          : 'none';

    return {
      contextState: this.ctx ? this.ctx.state : 'uninitialized',
      muted: this.muted,
      volume: this.volume,
      wantAmbience: this.wantAmbience,
      manifestLoaded: this.manifestLoaded,
      musicMode,
      activeTrack,
      loadedTracks,
      sfxOverrides: {
        matchlock: this.sfxBuffers.matchlock.length,
        arrow_release: this.sfxBuffers.arrow_release.length,
        arrow_impact: this.sfxBuffers.arrow_impact.length,
        melee: this.sfxBuffers.melee.length,
        cavalry: this.sfxBuffers.cavalry.length,
        horn: this.sfxBuffers.horn.length,
        drum: this.sfxBuffers.drum.length,
        gong: this.sfxBuffers.gong.length,
      },
      voiceSpritesLoaded: {
        ming: this.voiceSpriteBuffers.ming !== null,
        laterjin: this.voiceSpriteBuffers.laterjin !== null,
      },
      crowdVoiceBedActive: this.crowdVoiceBedGain !== null,
      activeVoiceBusSlots: this.voiceDirector.getActiveVoiceCount(performance.now()),
      valleyReverbReady: this.valleyReverb !== null,
      bedsActive: this.bedsInitialized,
      pausedDucking: this.pausedDuckActive,
    };
  }

  public dispose(): void {
    this.stopCutscene();
    this.cutsceneBuffers.clear();
    this.fallbackBeds.clear();
    this.disposed = true;
    this.wantAmbience = false;
    this.voiceDirector.reset();

    if (this.procTimerId !== null) {
      window.clearInterval(this.procTimerId);
      this.procTimerId = null;
    }
    if (this.eventDuckRestoreTimer !== null) {
      window.clearTimeout(this.eventDuckRestoreTimer);
      this.eventDuckRestoreTimer = null;
    }
    if (this.voiceDuckRestoreTimer !== null) {
      window.clearTimeout(this.voiceDuckRestoreTimer);
      this.voiceDuckRestoreTimer = null;
    }

    this.stopMusicChannel(this.activeMusic);
    this.activeMusic = null;
    this.stopMusicChannel(this.fadingOutMusic);
    this.fadingOutMusic = null;

    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }

    this.masterCompressor?.disconnect();
    this.masterLimiter?.disconnect();
    this.meleeCompressor?.disconnect();
    this.meleeSfxBus?.disconnect();
    this.voiceCompressor?.disconnect();
    this.voiceBus?.disconnect();
    this.reverbWetBus?.disconnect();
    this.musicBus?.disconnect();
    this.bedDuckGain?.disconnect();
    this.masterGain = null;
    this.masterCompressor = null;
    this.masterLimiter = null;
    this.sfxDryBus = null;
    this.meleeCompressor = null;
    this.meleeSfxBus = null;
    this.valleyReverb = null;
    this.reverbWetBus = null;
    this.bedBus = null;
    this.bedDuckGain = null;
    this.musicBus = null;
    this.musicDuckGain = null;
    this.voiceCompressor = null;
    this.voiceBus = null;
    this.meleeHighBedGain = null;
    this.crowdVoiceBedGain = null;
    this.crowdVoiceFilterLo = null;
    this.crowdVoiceFilterHi = null;
    this.uiBus = null;
    this.brightNoise = null;
    this.glottalWave = null;
    this.steelCurve = null;
    this.bedsInitialized = false;
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed || typeof window === 'undefined') return null;
    if (this.ctx) return this.ctx;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    const ctx = new AudioCtx();
    this.ctx = ctx;
    ctx.addEventListener('statechange', () => this.syncCutsceneAudio());

    // 总控母线 -> 动态压缩 -> 砖墙防削波限幅器 -> 输出（7000人混战零爆音）
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2.0;
    limiter.knee.value = 1.5;
    limiter.ratio.value = 20.0;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.08;
    limiter.connect(ctx.destination);
    this.masterLimiter = limiter;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 14;
    comp.ratio.value = 4.6;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;
    comp.connect(limiter);
    this.masterCompressor = comp;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : this.volume;
    master.connect(comp);
    this.masterGain = master;

    const sfxDry = ctx.createGain();
    sfxDry.gain.value = 1.0;
    sfxDry.connect(master);
    this.sfxDryBus = sfxDry;

    // 独立近战金铁子母线（带瞬态压限，保刀枪清脆不糊不炸）
    const meleeComp = ctx.createDynamicsCompressor();
    meleeComp.threshold.value = -15;
    meleeComp.knee.value = 10;
    meleeComp.ratio.value = 4.2;
    meleeComp.attack.value = 0.002;
    meleeComp.release.value = 0.13;
    meleeComp.connect(sfxDry);
    this.meleeCompressor = meleeComp;

    const meleeBus = ctx.createGain();
    meleeBus.gain.value = 0.98;
    meleeBus.connect(meleeComp);
    this.meleeSfxBus = meleeBus;

    // 2.2s 辽东寒谷卷积混响母线（带高低切防低频浑浊，同时保留战吼与金铁回声）
    const reverb = ctx.createConvolver();
    reverb.buffer = buildValleyImpulseBuffer(ctx, 2.2);
    const revHp = ctx.createBiquadFilter();
    revHp.type = 'highpass';
    revHp.frequency.value = 105;
    const revLp = ctx.createBiquadFilter();
    revLp.type = 'lowpass';
    revLp.frequency.value = 3400;
    const revWet = ctx.createGain();
    revWet.gain.value = 0.38;
    reverb.connect(revHp);
    revHp.connect(revLp);
    revLp.connect(revWet);
    revWet.connect(master);
    this.valleyReverb = reverb;
    this.reverbWetBus = revWet;

    const bedDuck = ctx.createGain();
    bedDuck.gain.value = 1.0;
    bedDuck.connect(master);
    this.bedDuckGain = bedDuck;

    const bedBus = ctx.createGain();
    bedBus.gain.value = 0.9;
    bedBus.connect(bedDuck);
    this.bedBus = bedBus;

    const musicBus = ctx.createGain();
    musicBus.gain.value = 0.34;
    musicBus.connect(master);
    this.musicBus = musicBus;

    const musicDuck = ctx.createGain();
    musicDuck.gain.value = this.pausedDuckActive ? 0.35 : 1.0;
    musicDuck.connect(musicBus);
    this.musicDuckGain = musicDuck;

    // 独立 voiceBus -> 语音专用压限器 -> masterGain（保障三层军令/齐吼/散喊宏亮且不削波）
    const voiceBus = ctx.createGain();
    voiceBus.gain.value = 1.06;
    voiceBus.connect(master);
    this.voiceBus = voiceBus;

    const voiceComp = ctx.createDynamicsCompressor();
    voiceComp.threshold.value = -11;
    voiceComp.knee.value = 10;
    voiceComp.ratio.value = 4.0;
    voiceComp.attack.value = 0.004;
    voiceComp.release.value = 0.16;
    voiceComp.connect(voiceBus);
    this.voiceCompressor = voiceComp;

    const uiBus = ctx.createGain();
    uiBus.gain.value = 0.78;
    uiBus.connect(master);
    this.uiBus = uiBus;

    this.sharedNoise = buildSharedNoiseBuffer(ctx, 4.0);
    this.brightNoise = buildBrightNoiseBuffer(ctx, 2.5);
    this.blackPowderCurve = buildBlackPowderCurve(1024);
    this.steelCurve = buildSteelSaturationCurve(1024);
    this.glottalWave = buildGlottalPeriodicWave(ctx);

    return ctx;
  }

  private startManifestLoadIfNeeded(): void {
    if (this.manifestStarted || this.disposed) return;
    this.manifestStarted = true;
    void this.loadExternalManifest();
  }

  private async loadExternalManifest(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || this.disposed) return;

    const revision = this.cutsceneRevision;
    let manifest: AudioManifest | null = null;
    try {
      const res = await fetch('./audio/manifest.json', { cache: 'no-cache' });
      if (!res.ok) return;
      manifest = (await res.json()) as AudioManifest;
      this.manifestLoaded = true;
    } catch {
      return;
    }
    if (!manifest || this.disposed) return;

    const tasks: Promise<unknown>[] = [this.loadCutsceneSlots(manifest.cutscenes, revision)];

    const loadMusicKey = async (key: MusicTrackKey, rawPath?: string | null): Promise<void> => {
      if (!rawPath || this.disposed) return;
      const buf = await this.fetchDecodeAudio(resolveAudioUrl(rawPath));
      if (!buf || this.disposed) return;
      this.musicBuffers[key] = buf;
      this.musicBounds[key] = findNonSilentLoopBounds(buf);
      if (this.wantAmbience) {
        this.tryStartOrCrossfadeMusic();
      }
    };

    if (manifest.music) {
      tasks.push(loadMusicKey('vanguard', manifest.music.vanguard));
      tasks.push(loadMusicKey('siege', manifest.music.siege));
    }

    if (manifest.sfx) {
      const categories = Object.keys(this.sfxBuffers) as SfxCategory[];
      for (const cat of categories) {
        const list = manifest.sfx[cat];
        if (!Array.isArray(list)) continue;
        for (const p of list) {
          if (typeof p !== 'string' || !p) continue;
          tasks.push(
            this.fetchDecodeAudio(resolveAudioUrl(p)).then((buf) => {
              if (buf && !this.disposed) {
                this.sfxBuffers[cat].push(buf);
              }
            }),
          );
        }
      }
    }

    if (manifest.voiceSprites) {
      for (const fac of ['ming', 'laterjin'] as const) {
        const spriteCfg = manifest.voiceSprites[fac];
        if (!spriteCfg) continue;
        if (spriteCfg.clips) {
          this.voiceSpriteClips[fac] = spriteCfg.clips;
        }
        if (typeof spriteCfg.url === 'string' && spriteCfg.url.length > 0) {
          tasks.push(
            this.fetchDecodeAudio(resolveAudioUrl(spriteCfg.url)).then((buf) => {
              if (buf && !this.disposed) {
                this.voiceSpriteBuffers[fac] = buf;
              }
            }),
          );
        }
      }
    }

    await Promise.allSettled(tasks);
  }

  private async fetchDecodeAudio(url: string, cache: RequestCache = 'default'): Promise<AudioBuffer | null> {
    const ctx = this.ctx;
    if (!ctx || this.disposed) return null;
    try {
      const res = await fetch(url, { cache });
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      if (this.disposed || !this.ctx) return null;
      return await this.ctx.decodeAudioData(arr);
    } catch {
      return null;
    }
  }

  private initBedsAndUnderscore(): void {
    const ctx = this.ctx;
    if (!ctx || !this.bedBus || !this.sharedNoise || this.bedsInitialized) return;
    this.bedsInitialized = true;
    const now = ctx.currentTime;

    // 1. 呼啸朔风音床（主风带 + 谷口哨音双层）
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = this.sharedNoise;
    windSrc.loop = true;
    const windLp = ctx.createBiquadFilter();
    windLp.type = 'lowpass';
    windLp.frequency.setValueAtTime(340, now);
    const windG = ctx.createGain();
    windG.gain.setValueAtTime(0.05, now);
    windSrc.connect(windLp);
    windLp.connect(windG);
    windG.connect(this.bedBus);
    if (this.valleyReverb) windG.connect(this.valleyReverb);
    windSrc.start(now);
    this.windFilter = windLp;
    this.windGain = windG;

    const howlSrc = ctx.createBufferSource();
    howlSrc.buffer = this.sharedNoise;
    howlSrc.loop = true;
    howlSrc.loopStart = 0.7;
    const howlBp = ctx.createBiquadFilter();
    howlBp.type = 'bandpass';
    howlBp.frequency.setValueAtTime(520, now);
    howlBp.Q.value = 6.2;
    const howlG = ctx.createGain();
    howlG.gain.setValueAtTime(0.0001, now);
    howlSrc.connect(howlBp);
    howlBp.connect(howlG);
    howlG.connect(this.bedBus);
    if (this.valleyReverb) howlG.connect(this.valleyReverb);
    howlSrc.start(now);
    this.howlFilter = howlBp;
    this.howlGain = howlG;

    // 2. 浑河—苏子河寒冷流水浅滩音床
    const riverSrc = ctx.createBufferSource();
    riverSrc.buffer = this.sharedNoise;
    riverSrc.loop = true;
    riverSrc.loopStart = 1.4;
    const riverBp = ctx.createBiquadFilter();
    riverBp.type = 'bandpass';
    riverBp.frequency.setValueAtTime(680, now);
    riverBp.Q.value = 0.9;
    const riverG = ctx.createGain();
    riverG.gain.setValueAtTime(0.0001, now);
    riverSrc.connect(riverBp);
    riverBp.connect(riverG);
    riverG.connect(this.bedBus);
    riverSrc.start(now);
    this.riverFilter = riverBp;
    this.riverGain = riverG;

    // 3. 近战厮杀声潮与兵刃交错远景双频音床（中低肉搏涌动 + 高频远景金铁微鸣）
    const meleeSrc = ctx.createBufferSource();
    meleeSrc.buffer = this.sharedNoise;
    meleeSrc.loop = true;
    meleeSrc.loopStart = 2.1;
    const meleeBp = ctx.createBiquadFilter();
    meleeBp.type = 'bandpass';
    meleeBp.frequency.setValueAtTime(560, now);
    meleeBp.Q.value = 1.2;
    const meleeG = ctx.createGain();
    meleeG.gain.setValueAtTime(0.0001, now);
    meleeSrc.connect(meleeBp);
    meleeBp.connect(meleeG);
    meleeG.connect(this.bedBus);
    if (this.valleyReverb) meleeG.connect(this.valleyReverb);
    meleeSrc.start(now);
    this.meleeFilter = meleeBp;
    this.meleeBedGain = meleeG;

    if (this.brightNoise) {
      const meleeHiSrc = ctx.createBufferSource();
      meleeHiSrc.buffer = this.brightNoise;
      meleeHiSrc.loop = true;
      const meleeHiBp = ctx.createBiquadFilter();
      meleeHiBp.type = 'bandpass';
      meleeHiBp.frequency.setValueAtTime(2850, now);
      meleeHiBp.Q.value = 2.4;
      const meleeHiG = ctx.createGain();
      meleeHiG.gain.setValueAtTime(0.0001, now);
      meleeHiSrc.connect(meleeHiBp);
      meleeHiBp.connect(meleeHiG);
      meleeHiG.connect(this.bedBus);
      if (this.valleyReverb) meleeHiG.connect(this.valleyReverb);
      meleeHiSrc.start(now);
      this.meleeHighBedGain = meleeHiG;
    }

    // 4. 骑兵奔雷蹄声连续调制音床
    const cavSrc = ctx.createBufferSource();
    cavSrc.buffer = this.sharedNoise;
    cavSrc.loop = true;
    cavSrc.loopStart = 0.3;
    const cavLp = ctx.createBiquadFilter();
    cavLp.type = 'lowpass';
    cavLp.frequency.setValueAtTime(175, now);
    const cavG = ctx.createGain();
    cavG.gain.setValueAtTime(0.0001, now);

    const cavLfo = ctx.createOscillator();
    cavLfo.type = 'sine';
    cavLfo.frequency.setValueAtTime(4.8, now);
    const cavLfoDepth = ctx.createGain();
    cavLfoDepth.gain.setValueAtTime(0.0001, now);
    cavLfo.connect(cavLfoDepth);
    cavLfoDepth.connect(cavG.gain);

    cavSrc.connect(cavLp);
    cavLp.connect(cavG);
    cavG.connect(this.bedBus);
    cavSrc.start(now);
    cavLfo.start(now);
    this.cavBedGain = cavG;
    this.cavLfoOsc = cavLfo;
    this.cavLfoDepth = cavLfoDepth;

    // 5. 步卒行军踏雪/沙甲叶摩擦律动音床
    const marchSrc = ctx.createBufferSource();
    marchSrc.buffer = this.sharedNoise;
    marchSrc.loop = true;
    marchSrc.loopStart = 2.6;
    const marchBp = ctx.createBiquadFilter();
    marchBp.type = 'bandpass';
    marchBp.frequency.setValueAtTime(420, now);
    marchBp.Q.value = 1.1;
    const marchG = ctx.createGain();
    marchG.gain.setValueAtTime(0.0001, now);
    const marchLfo = ctx.createOscillator();
    marchLfo.type = 'sine';
    marchLfo.frequency.setValueAtTime(1.85, now);
    const marchLfoDepth = ctx.createGain();
    marchLfoDepth.gain.setValueAtTime(0.015, now);
    marchLfo.connect(marchLfoDepth);
    marchLfoDepth.connect(marchG.gain);

    marchSrc.connect(marchBp);
    marchBp.connect(marchG);
    marchG.connect(this.bedBus);
    marchSrc.start(now);
    marchLfo.start(now);
    this.marchBedGain = marchG;
    this.marchLfoOsc = marchLfo;

    // 6. 第六层连续动态远景人声噪床（双共振人声频段噪床 + 慢波浪起伏）
    const crowdGain = ctx.createGain();
    crowdGain.gain.setValueAtTime(0.0001, now);

    const crowdSrcLo = ctx.createBufferSource();
    crowdSrcLo.buffer = this.sharedNoise;
    crowdSrcLo.loop = true;
    crowdSrcLo.loopStart = 0.9;
    const crowdBpLo = ctx.createBiquadFilter();
    crowdBpLo.type = 'bandpass';
    crowdBpLo.frequency.setValueAtTime(380, now);
    crowdBpLo.Q.value = 1.8;

    const crowdSrcHi = ctx.createBufferSource();
    crowdSrcHi.buffer = this.sharedNoise;
    crowdSrcHi.loop = true;
    crowdSrcHi.loopStart = 2.3;
    const crowdBpHi = ctx.createBiquadFilter();
    crowdBpHi.type = 'bandpass';
    crowdBpHi.frequency.setValueAtTime(880, now);
    crowdBpHi.Q.value = 2.1;

    const crowdHiMix = ctx.createGain();
    crowdHiMix.gain.setValueAtTime(0.65, now);

    crowdSrcLo.connect(crowdBpLo);
    crowdBpLo.connect(crowdGain);
    crowdSrcHi.connect(crowdBpHi);
    crowdBpHi.connect(crowdHiMix);
    crowdHiMix.connect(crowdGain);

    crowdGain.connect(this.bedBus);
    if (this.valleyReverb) crowdGain.connect(this.valleyReverb);
    crowdSrcLo.start(now);
    crowdSrcHi.start(now);
    this.crowdVoiceBedGain = crowdGain;
    this.crowdVoiceFilterLo = crowdBpLo;
    this.crowdVoiceFilterHi = crowdBpHi;

    // 启动低沉内敛程序化底乐兜底（外部 Gemini 音轨加载后会平滑接管）
    this.startProceduralUnderscore();
    this.setWindIntensity(this.currentWindIntensity);
  }

  private startProceduralUnderscore(): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicDuckGain || this.procTimerId !== null || this.activeMusic) return;

    const now = ctx.currentTime;
    const procMaster = ctx.createGain();
    procMaster.gain.setValueAtTime(0.001, now);
    procMaster.gain.linearRampToValueAtTime(0.58, now + 2.4);
    procMaster.connect(this.musicDuckGain);
    this.procMusicGain = procMaster;

    // 持续寒谷低鸣底色（D2 + A1 极低频暖弦）
    const droneA = ctx.createOscillator();
    const droneB = ctx.createOscillator();
    const droneLp = ctx.createBiquadFilter();
    const droneG = ctx.createGain();
    droneA.type = 'triangle';
    droneB.type = 'sine';
    droneA.frequency.setValueAtTime(73.42, now);
    droneB.frequency.setValueAtTime(55.0, now);
    droneLp.type = 'lowpass';
    droneLp.frequency.setValueAtTime(195, now);
    droneG.gain.setValueAtTime(0.22, now);

    droneA.connect(droneLp);
    droneB.connect(droneLp);
    droneLp.connect(droneG);
    droneG.connect(procMaster);
    droneA.start(now);
    droneB.start(now);
    this.procDroneGain = droneG;

    // 每 650ms 走一步极克制的牛皮大鼓 & 辽东寒调五声低弦拨奏
    const scaleNotes = [146.83, 174.61, 196.0, 220.0, 261.63];
    this.procTimerId = window.setInterval(() => {
      if (this.disposed || !this.ctx || !this.procMusicGain || this.activeMusic) return;
      if (this.ctx.state !== 'running' || this.pausedDuckActive || this.muted) return;

      const t = this.ctx.currentTime + 0.02;
      const step = this.procStepIndex++;
      const siege = this.desiredTrack === 'siege';

      // 大鼓脉动：初接战庄重稀疏，四五阶段围战转密
      if (step % (siege ? 2 : 4) === 0 || (siege && step % 4 === 3)) {
        this.playDrumHit(this.procMusicGain, t, siege ? 0.24 : 0.18, siege ? 68 : 74);
      }
      // 稀疏低沉五声音程泛音点缀
      if (step % 6 === 2) {
        const note = scaleNotes[(step / 6) % scaleNotes.length | 0];
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(note, t);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.08, t + 0.08);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
        osc.connect(g);
        g.connect(this.procMusicGain);
        if (this.valleyReverb) g.connect(this.valleyReverb);
        this.trackVoiceCleanup(osc, [osc, g], t, t + 2.5);
      }
    }, 650);
  }

  private fadeOutProceduralUnderscore(fadeSec = 2.6): void {
    if (!this.ctx || !this.procMusicGain) return;
    const now = this.ctx.currentTime;
    this.procMusicGain.gain.cancelScheduledValues(now);
    this.procMusicGain.gain.setValueAtTime(this.procMusicGain.gain.value, now);
    this.procMusicGain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
    if (this.procTimerId !== null) {
      window.clearInterval(this.procTimerId);
      this.procTimerId = null;
    }
    if (this.procDroneGain) {
      this.procDroneGain.gain.setTargetAtTime(0.0001, now, fadeSec * 0.35);
    }
  }

  private tryStartOrCrossfadeMusic(): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicDuckGain || !this.wantAmbience || this.disposed) return;

    // 优先使用对应阶段的外部轨道；若仅有另一轨可用则先由另一轨支撑
    let chosenKey: MusicTrackKey | null = this.desiredTrack;
    if (!this.musicBuffers[chosenKey]) {
      const fallback: MusicTrackKey = chosenKey === 'vanguard' ? 'siege' : 'vanguard';
      chosenKey = this.musicBuffers[fallback] ? fallback : null;
    }
    if (!chosenKey) return;
    if (this.activeMusic && this.activeMusic.key === chosenKey) return;

    const buffer = this.musicBuffers[chosenKey];
    if (!buffer) return;

    const now = ctx.currentTime;
    const crossfadeSec = 3.5;

    // 停掉此前残留的淡出频道
    if (this.fadingOutMusic) {
      this.stopMusicChannel(this.fadingOutMusic);
      this.fadingOutMusic = null;
    }

    if (this.activeMusic) {
      const outgoing = this.activeMusic;
      this.fadingOutMusic = outgoing;
      outgoing.gain.gain.cancelScheduledValues(now);
      outgoing.gain.gain.setValueAtTime(outgoing.gain.gain.value, now);
      outgoing.gain.gain.linearRampToValueAtTime(0.0001, now + crossfadeSec);
      outgoing.cleanupTimer = window.setTimeout(() => {
        if (this.fadingOutMusic === outgoing) {
          this.stopMusicChannel(outgoing);
          this.fadingOutMusic = null;
        }
      }, (crossfadeSec + 0.15) * 1000);
    } else {
      // 外部主题首次进入，淡出程序化底乐
      this.fadeOutProceduralUnderscore(2.4);
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const bounds = this.musicBounds[chosenKey];
    if (bounds) {
      src.loopStart = bounds.start;
      src.loopEnd = bounds.end;
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(1.0, now + crossfadeSec);
    src.connect(g);
    g.connect(this.musicDuckGain);
    src.start(now, bounds ? bounds.start : 0);

    this.activeMusic = {
      key: chosenKey,
      source: src,
      gain: g,
      cleanupTimer: null,
    };
  }

  private stopMusicChannel(ch: ActiveMusicChannel | null): void {
    if (!ch) return;
    if (ch.cleanupTimer !== null) {
      window.clearTimeout(ch.cleanupTimer);
    }
    try {
      ch.source.stop();
    } catch {
      // 忽略已停止的声源节点
    }
    try {
      ch.source.disconnect();
      ch.gain.disconnect();
    } catch {
      // ignore
    }
  }

  private duckMusic(ratio: number, holdSec = 0.9, releaseSec = 1.4): void {
    this.eventDuckRatio = clamp(ratio, 0.08, 1);
    this.applyMusicDuck(0.08);
    if (this.eventDuckRestoreTimer !== null) {
      window.clearTimeout(this.eventDuckRestoreTimer);
    }
    this.eventDuckRestoreTimer = window.setTimeout(() => {
      this.eventDuckRatio = 1.0;
      this.applyMusicDuck(releaseSec * 0.4);
      this.eventDuckRestoreTimer = null;
    }, Math.max(150, holdSec * 1000));
  }

  private applyMusicDuck(timeConstant = 0.15): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const pausedTarget = this.pausedDuckActive ? 0.35 : 1.0;
    const sceneDuck = this.cutsceneId ? 0.22 : 1;
    const combinedMusic = pausedTarget * this.eventDuckRatio * this.voiceDuckRatio * sceneDuck;
    if (this.musicDuckGain) {
      this.musicDuckGain.gain.setTargetAtTime(combinedMusic, now, timeConstant);
    }
    if (this.bedDuckGain) {
      this.bedDuckGain.gain.setTargetAtTime(this.voiceDuckRatio * sceneDuck, now, timeConstant);
    }
  }

  private duckVoiceSidechain(ratio = 0.53, holdSec = 0.52, releaseSec = 0.45): void {
    this.voiceDuckRatio = clamp(ratio, 0.25, 1.0);
    // 0.08s 快速响应压低 -5.5 dB（~0.53）
    this.applyMusicDuck(0.028);
    if (this.voiceDuckRestoreTimer !== null) {
      window.clearTimeout(this.voiceDuckRestoreTimer);
    }
    this.voiceDuckRestoreTimer = window.setTimeout(() => {
      this.voiceDuckRatio = 1.0;
      this.applyMusicDuck(releaseSec * 0.35);
      this.voiceDuckRestoreTimer = null;
    }, Math.max(120, holdSec * 1000));
  }

  private playVoiceTrigger(req: VoicePlayRequest): void {
    const ctx = this.ctx;
    if (this.disposed || this.muted || !ctx || ctx.state !== 'running' || !this.voiceCompressor) {
      return;
    }

    const dx = req.x - this.listenerX;
    const dz = req.z - this.listenerZ;
    const dist = Math.hypot(dx, dz);
    if (req.layer === 3 && dist > 45) return;

    if (req.layer === 1 || req.layer === 2) {
      this.duckVoiceSidechain(
        req.layer === 1 ? 0.53 : 0.62,
        Math.max(0.35, req.delaySec + req.durationSec * 0.65),
        0.45,
      );
    }

    const startAt = ctx.currentTime + Math.max(0, req.delaySec);
    const rightProj = dx * Math.cos(this.listenerYaw) - dz * Math.sin(this.listenerYaw);
    const panScale = Math.max(24, this.listenerCamDist * 0.62);
    const spatialWeight = clamp(dist / 10, 0.25, 1.0);
    const maxPan = req.layer === 1 ? 0.35 : 0.88;
    const pan = clamp((rightProj / panScale) * spatialWeight, -maxPan, maxPan);

    // 空气吸收与山谷混响梯度（0-15m: 14kHz / 0.15; 15-45m: 降至 3.8kHz / 0.48）
    const midFrac = clamp((dist - 15) / 30, 0, 1);
    const farFrac = clamp((dist - 45) / 95, 0, 1);
    const cutoffHz = dist <= 15 ? 14000 : dist <= 45 ? 14000 - midFrac * 10200 : 3800 - farFrac * 2000;
    const wetRatio =
      req.layer === 1
        ? 0.15
        : dist <= 15
          ? 0.15
          : dist <= 45
            ? 0.15 + midFrac * 0.33
            : 0.48 + farFrac * 0.14;

    const baseLayerGain = req.layer === 1 ? 0.56 : req.layer === 2 ? 0.44 : 0.34;
    const distAtten =
      req.layer === 1
        ? 1.0
        : req.layer === 3
          ? Math.pow(Math.max(0, 1 - dist / 46), 1.25)
          : Math.pow(Math.max(0, 1 - dist / 155), 1.2);
    const amp = baseLayerGain * req.gainScale * distAtten;
    if (amp < 0.01) return;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(cutoffHz, startAt);

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan, startAt);

    const dryG = ctx.createGain();
    dryG.gain.setValueAtTime(amp, startAt);

    const wetG = ctx.createGain();
    wetG.gain.setValueAtTime(amp * wetRatio, startAt);

    lp.connect(panner);
    panner.connect(dryG);
    dryG.connect(this.voiceCompressor);
    if (this.valleyReverb) {
      panner.connect(wetG);
      wetG.connect(this.valleyReverb);
    }

    const spriteBuf = this.voiceSpriteBuffers[req.faction];
    const spriteClips = this.voiceSpriteClips[req.faction]?.[req.clipKey];
    if (spriteBuf && spriteClips && spriteClips.length > 0) {
      const pair = spriteClips[req.variantIdx % spriteClips.length];
      if (pair && pair[1] > 0.04) {
        const src = ctx.createBufferSource();
        src.buffer = spriteBuf;
        src.playbackRate.setValueAtTime(req.playbackRate, startAt);
        src.connect(lp);
        src.start(startAt, Math.max(0, pair[0]), pair[1]);
        this.activeVoices++;
        src.onended = () => {
          this.activeVoices = Math.max(0, this.activeVoices - 1);
          for (const n of [src, lp, panner, dryG, wetG]) {
            try {
              n.disconnect();
            } catch {
              // ignore
            }
          }
        };
        return;
      }
    }

    // 零外部依赖多声部共振峰人声战吼合成（F1/F2/F3 三路平行声道滤波 + 声门脉动 + 气浪擦音）
    this.playProceduralVoiceFallback(req, lp, [lp, panner, dryG, wetG], startAt);
  }

  private playProceduralVoiceFallback(
    req: VoicePlayRequest,
    dest: AudioNode,
    chainNodes: AudioNode[],
    startAt: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.sharedNoise) {
      for (const n of chainNodes) {
        try {
          n.disconnect();
        } catch {
          // ignore
        }
      }
      return;
    }

    const isJin = req.faction === 'laterjin';
    const rate = req.playbackRate;
    const style: WarcryStyle =
      req.clipKey === 'pain_grunt'
        ? 'pain'
        : req.clipKey === 'melee_bark'
          ? 'bark'
          : req.clipKey === 'charge_shout'
            ? isJin
              ? 'jin_huha'
              : req.variantIdx % 2 === 0
                ? 'sha'
                : 'chongfeng'
            : req.clipKey === 'saber_charge' || req.clipKey === 'surround'
              ? 'jin_huha'
              : 'order';

    const voiceCount =
      style === 'pain'
        ? 1
        : style === 'bark'
          ? 2
          : req.layer === 1
            ? 5
            : req.layer === 2
              ? 4
              : 2;

    const baseDur =
      style === 'pain'
        ? 0.21
        : style === 'bark'
          ? 0.31
          : clamp(req.durationSec * 0.85, 0.56, 0.92);

    this.spawnFormantSubChoir(
      dest,
      chainNodes,
      startAt,
      req.faction,
      style,
      voiceCount,
      baseDur / clamp(rate, 0.85, 1.15),
      rate,
      style === 'pain' ? 0.85 : style === 'bark' ? 0.98 : 1.05,
      1.0,
      req.layer === 3 ? 0.035 : 0.12,
    );
  }

  /**
   * 宏大多声部战吼合唱合成器（6–10 声部错峰 0–180ms 跨左右立体声铺开 + 三路 F1/F2/F3 共振峰 + 寒谷混响）
   */
  private playChoralWarcry(
    worldX: number,
    worldZ: number,
    faction: Faction,
    style: WarcryStyle,
    totalVoices = 8,
    gainScale = 0.85,
    delaySec = 0,
  ): void {
    const ctx = this.ctx;
    if (
      this.disposed ||
      this.muted ||
      !ctx ||
      ctx.state !== 'running' ||
      !this.voiceCompressor ||
      !this.sharedNoise
    ) {
      return;
    }

    const dx = worldX - this.listenerX;
    const dz = worldZ - this.listenerZ;
    const horizDist = Math.hypot(dx, dz);
    const effDist = Math.hypot(horizDist, this.listenerCamDist * 0.22);
    if (effDist > 215) return;

    const norm = Math.max(0, 1 - effDist / 215);
    const atten = Math.pow(norm, 1.28) * gainScale;
    if (atten < 0.02) return;

    const now = ctx.currentTime + Math.max(0, delaySec);
    const rightProj = dx * Math.cos(this.listenerYaw) - dz * Math.sin(this.listenerYaw);
    const panScale = Math.max(24, this.listenerCamDist * 0.6);
    const spatialWeight = clamp(horizDist / 10, 0.22, 1.0);
    const centerPan = clamp((rightProj / panScale) * spatialWeight, -0.78, 0.78);

    const cutoffHz = clamp(12800 - (effDist / 185) * 9400, 2200, 12800);
    const wetRatio = clamp(0.32 + (effDist / 165) * 0.3, 0.3, 0.62);

    const clampedVoices = clamp(Math.round(totalVoices), 1, 10);
    const subChoirCount = clampedVoices >= 6 ? 3 : clampedVoices >= 3 ? 2 : 1;
    const panOffsets =
      subChoirCount === 3 ? [-0.36, 0.0, 0.36] : subChoirCount === 2 ? [-0.24, 0.24] : [0.0];
    const formantShifts =
      subChoirCount === 3 ? [0.95, 1.0, 1.06] : subChoirCount === 2 ? [0.96, 1.04] : [1.0];
    const subDelays =
      subChoirCount === 3 ? [0, 0.048, 0.095] : subChoirCount === 2 ? [0, 0.055] : [0];

    const baseDur =
      style === 'chongfeng' || style === 'jin_huha'
        ? 0.92
        : style === 'sha'
          ? 0.86
          : style === 'bark'
            ? 0.36
            : 0.72;

    for (let c = 0; c < subChoirCount; c++) {
      const voicesInGroup = Math.max(
        1,
        Math.floor(clampedVoices / subChoirCount) + (c < clampedVoices % subChoirCount ? 1 : 0),
      );
      const tStart = now + subDelays[c] + Math.random() * 0.022;
      const pan = clamp(centerPan + panOffsets[c], -0.94, 0.94);

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(cutoffHz, tStart);

      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(pan, tStart);

      const dryG = ctx.createGain();
      const subAmp = (atten * 0.56) / Math.sqrt(subChoirCount);
      dryG.gain.setValueAtTime(subAmp, tStart);

      const wetG = ctx.createGain();
      wetG.gain.setValueAtTime(subAmp * wetRatio, tStart);

      lp.connect(panner);
      panner.connect(dryG);
      dryG.connect(this.voiceCompressor);
      if (this.valleyReverb) {
        panner.connect(wetG);
        wetG.connect(this.valleyReverb);
      }

      this.spawnFormantSubChoir(
        lp,
        [lp, panner, dryG, wetG],
        tStart,
        faction,
        style,
        voicesInGroup,
        baseDur * jitter(0.08),
        jitter(0.045),
        1.0,
        formantShifts[c],
        0.085,
      );
    }
  }

  /**
   * 单个立体声子声部：多路失谐声门振荡器（带抑扬音高曲线与轻颤音）+ 气声/擦音噪声
   * 汇入三路平行声道共振峰滤波（F1/F2/F3）并统一回收全部 Web Audio 节点。
   */
  private spawnFormantSubChoir(
    dest: AudioNode,
    chainNodes: AudioNode[],
    startAt: number,
    faction: Faction,
    style: WarcryStyle,
    voiceCount: number,
    durationSec: number,
    pitchScale: number,
    gainScale: number,
    formantShift: number,
    maxStaggerSec: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const spec = WARCRY_FORMANTS[style];
    const isJin = faction === 'laterjin';
    const dur = Math.max(0.16, durationSec);
    const maxOffset = voiceCount > 1 ? Math.max(0.02, maxStaggerSec) : 0;
    const tailEnd = startAt + maxOffset + dur + 0.08;

    const nodes: AudioNode[] = [...chainNodes];

    // 声源总汇 -> 轻微胸腔饱和 -> 三路平行 F1/F2/F3 共振峰滤波器
    const vocalMix = ctx.createGain();
    vocalMix.gain.setValueAtTime(1.0, startAt);
    nodes.push(vocalMix);

    let formantIn: AudioNode = vocalMix;
    if (this.steelCurve && style !== 'pain') {
      const shaper = ctx.createWaveShaper();
      shaper.curve = this.steelCurve;
      shaper.oversample = 'none';
      vocalMix.connect(shaper);
      nodes.push(shaper);
      formantIn = shaper;
    }

    const formantOut = ctx.createGain();
    formantOut.gain.setValueAtTime(gainScale, startAt);
    formantOut.connect(dest);
    nodes.push(formantOut);

    // 三路平行声道共振峰（F1 胸腔开口 / F2 元音色彩 / F3 嘶喊穿透峰）
    const fTracks: readonly [readonly [number, number, number], number, number][] = [
      [spec.f1, spec.q[0], spec.g[0]],
      [spec.f2, spec.q[1], spec.g[1]],
      [spec.f3, spec.q[2], spec.g[2]],
    ];
    const factionShift = isJin ? 0.91 : 1.02;
    const peakTime = startAt + maxOffset * 0.45 + dur * (spec.twoSyllable ? 0.42 : 0.28);
    const endTime = startAt + maxOffset + dur;

    for (let f = 0; f < 3; f++) {
      const [freqs, qVal, bandGain] = fTracks[f];
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      const sHz = clamp(freqs[0] * formantShift * factionShift, 180, 4800);
      const pHz = clamp(freqs[1] * formantShift * factionShift, 220, 5200);
      const eHz = clamp(freqs[2] * formantShift * factionShift, 180, 4600);
      bp.frequency.setValueAtTime(sHz, startAt);
      bp.frequency.linearRampToValueAtTime(pHz, peakTime);
      bp.frequency.exponentialRampToValueAtTime(eHz, endTime);
      bp.Q.value = qVal;

      const fg = ctx.createGain();
      fg.gain.setValueAtTime(bandGain * 1.45, startAt);
      formantIn.connect(bp);
      bp.connect(fg);
      fg.connect(formantOut);
      nodes.push(bp, fg);
    }

    // 直通少量低频胸腔温暖体量（110–300Hz）避免纯带通偏单薄
    const chestLp = ctx.createBiquadFilter();
    chestLp.type = 'lowpass';
    chestLp.frequency.setValueAtTime(isJin ? 320 : 360, startAt);
    const chestG = ctx.createGain();
    chestG.gain.setValueAtTime(0.32, startAt);
    vocalMix.connect(chestLp);
    chestLp.connect(chestG);
    chestG.connect(formantOut);
    nodes.push(chestLp, chestG);

    // 共享轻颤音/沙哑气颤 LFO（5.5–7.2Hz）
    const vibOsc = ctx.createOscillator();
    vibOsc.type = 'sine';
    vibOsc.frequency.setValueAtTime(5.4 + Math.random() * 1.9, startAt);
    const vibGain = ctx.createGain();
    vibGain.gain.setValueAtTime(isJin ? 4.8 : 5.6, startAt);
    vibOsc.connect(vibGain);
    nodes.push(vibOsc, vibGain);

    // 多声部失谐男声基频表（明军辽东边卒 118–176Hz，后金巴牙喇/骑卒 92–144Hz）
    const rootPool = isJin
      ? [94, 105, 114, 124, 136, 145]
      : [118, 129, 141, 152, 164, 176];
    const perVoiceAmp = 0.62 / Math.sqrt(Math.max(1, voiceCount));

    let longestOsc: AudioScheduledSourceNode | null = null;
    let longestStopAt = 0;

    for (let v = 0; v < voiceCount; v++) {
      const stagger =
        voiceCount === 1
          ? 0
          : (v / Math.max(1, voiceCount - 1)) * maxOffset * 0.72 + Math.random() * maxOffset * 0.28;
      const vt = startAt + stagger;
      const vDur = dur * (0.86 + Math.random() * 0.24);
      const vStop = vt + vDur + 0.04;

      const osc = ctx.createOscillator();
      if (this.glottalWave) {
        osc.setPeriodicWave(this.glottalWave);
      } else {
        osc.type = 'sawtooth';
      }

      const f0 = rootPool[(v + Math.floor(Math.random() * rootPool.length)) % rootPool.length] * pitchScale * jitter(0.055);
      if (style === 'pain') {
        osc.frequency.setValueAtTime(f0 * 1.06, vt);
        osc.frequency.exponentialRampToValueAtTime(Math.max(55, f0 * 0.62), vt + vDur);
      } else if (style === 'bark') {
        osc.frequency.setValueAtTime(f0 * 1.18, vt);
        osc.frequency.exponentialRampToValueAtTime(Math.max(68, f0 * 0.78), vt + vDur);
      } else if (spec.twoSyllable) {
        // 双音节抑扬（如 "冲—锋！" / "Hū—HA!"）：首音重顿 -> 二音昂扬拉长 -> 豪迈下坠
        osc.frequency.setValueAtTime(f0 * 0.94, vt);
        osc.frequency.linearRampToValueAtTime(f0 * 1.06, vt + vDur * 0.22);
        osc.frequency.linearRampToValueAtTime(f0 * 1.24, vt + vDur * 0.44);
        osc.frequency.exponentialRampToValueAtTime(Math.max(65, f0 * 0.84), vt + vDur);
      } else {
        // 单音节长吼（"杀——！"）：起音迅猛冲高 + 高亢维持 + 沙哑回落
        osc.frequency.setValueAtTime(f0 * 0.96, vt);
        osc.frequency.linearRampToValueAtTime(f0 * 1.22, vt + vDur * 0.2);
        osc.frequency.linearRampToValueAtTime(f0 * 1.12, vt + vDur * 0.62);
        osc.frequency.exponentialRampToValueAtTime(Math.max(68, f0 * 0.82), vt + vDur);
      }

      vibGain.connect(osc.frequency);

      const vg = ctx.createGain();
      vg.gain.setValueAtTime(0.0008, vt);
      if (spec.twoSyllable) {
        vg.gain.linearRampToValueAtTime(perVoiceAmp * 0.86, vt + 0.025);
        vg.gain.linearRampToValueAtTime(perVoiceAmp * 0.24, vt + vDur * 0.28);
        vg.gain.linearRampToValueAtTime(perVoiceAmp * 1.08, vt + vDur * 0.36);
        vg.gain.linearRampToValueAtTime(perVoiceAmp * 0.78, vt + vDur * 0.72);
        vg.gain.exponentialRampToValueAtTime(0.0008, vt + vDur);
      } else {
        vg.gain.linearRampToValueAtTime(perVoiceAmp, vt + Math.min(0.045, vDur * 0.16));
        vg.gain.linearRampToValueAtTime(perVoiceAmp * 0.76, vt + vDur * 0.66);
        vg.gain.exponentialRampToValueAtTime(0.0008, vt + vDur);
      }

      osc.connect(vg);
      vg.connect(vocalMix);
      nodes.push(osc, vg);

      if (vStop > longestStopAt) {
        longestStopAt = vStop;
        longestOsc = osc;
      }
      osc.start(vt);
      osc.stop(vStop);
    }

    // 声带喉部沙哑呼气（注入共振峰滤波器，增添人声真实嘶喊颗粒感）
    const noiseBuf = this.brightNoise ?? this.sharedNoise;
    if (noiseBuf) {
      const rasp = ctx.createBufferSource();
      rasp.buffer = noiseBuf;
      rasp.loop = true;
      const raspBp = ctx.createBiquadFilter();
      raspBp.type = 'bandpass';
      raspBp.frequency.setValueAtTime(spec.raspHz * formantShift, startAt);
      raspBp.Q.value = 1.6;
      const raspG = ctx.createGain();
      raspG.gain.setValueAtTime(0.0008, startAt);
      raspG.gain.linearRampToValueAtTime(spec.raspGain, startAt + Math.min(0.05, dur * 0.18));
      raspG.gain.exponentialRampToValueAtTime(0.0008, endTime);
      rasp.connect(raspBp);
      raspBp.connect(raspG);
      raspG.connect(vocalMix);
      rasp.start(startAt, Math.random() * 1.4);
      rasp.stop(tailEnd);
      nodes.push(rasp, raspBp, raspG);

      // 爆破/擦音字头（如 "杀" 的 /sh/、"冲" 的 /ch/、"Hū" 的喉擦音，直通输出保清晰字头）
      if (spec.fricativeGain > 0.01) {
        const fric = ctx.createBufferSource();
        fric.buffer = noiseBuf;
        const fricBp = ctx.createBiquadFilter();
        fricBp.type = 'bandpass';
        fricBp.frequency.setValueAtTime(spec.fricativeHz * jitter(0.08), startAt);
        fricBp.Q.value = spec.fricativeQ;
        const fricG = ctx.createGain();
        fricG.gain.setValueAtTime(0.0008, startAt);
        fricG.gain.linearRampToValueAtTime(spec.fricativeGain * 0.45, startAt + 0.01);
        fricG.gain.exponentialRampToValueAtTime(0.0008, startAt + spec.fricativeDur + 0.025);
        fric.connect(fricBp);
        fricBp.connect(fricG);
        fricG.connect(formantOut);
        fric.start(startAt, Math.random() * 1.6);
        fric.stop(startAt + spec.fricativeDur + 0.04);
        nodes.push(fric, fricBp, fricG);
      }
    }

    vibOsc.start(startAt);
    vibOsc.stop(tailEnd);

    // 统一在最晚结束的声源上释放节点，只占用 1 个逻辑语音槽位
    const anchor = longestOsc ?? vibOsc;
    this.activeVoices++;
    let cleaned = false;
    anchor.onended = () => {
      if (cleaned) return;
      cleaned = true;
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      for (let i = 0; i < nodes.length; i++) {
        try {
          nodes[i].disconnect();
        } catch {
          // ignore
        }
      }
    };
  }

  /** 动态方阵冲锋/逼近接战时的齐吼与战号浪涌 */
  private triggerDynamicChargeCry(
    worldX: number,
    worldZ: number,
    faction: Faction,
    isCharge: boolean,
  ): void {
    const style: WarcryStyle =
      faction === 'laterjin'
        ? 'jin_huha'
        : isCharge && Math.random() < 0.55
          ? 'chongfeng'
          : 'sha';
    this.playChoralWarcry(worldX, worldZ, faction, style, isCharge ? 8 : 6, isCharge ? 0.88 : 0.72, 0);

    if (isCharge && Math.random() < 0.65) {
      if (faction === 'laterjin') {
        this.playLaterJinWarHorn(worldX, worldZ, 0.44, 0.68);
      } else {
        const ctx = this.ctx;
        if (ctx) {
          const out = this.createSpatialOut(worldX, worldZ, 0.44, ctx.currentTime, 0.4, undefined, true);
          if (out) {
            this.playMingSuonaCall(out.input, ctx.currentTime + 0.03, [293.66, 392.0, 440.0], 0.16, 0.24);
            this.scheduleSpatialChainTimeout(out, 0.8);
          }
        }
      }
    }
  }

  /**
   * 接阵后的连续空间化刀枪碰撞与短促厮杀吼声调度器（随交战人数与视角距离动态伸缩）
   */
  private tickContinuousMeleeCombat(
    meleeCount: number,
    centerX: number,
    centerZ: number,
    spread: number,
    dominantFaction: Faction,
    zoomFactor: number,
    nowMs: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    // 1. 检测初接阵（战线撞击瞬间）：立刻引爆连串刀枪猛撞 + 盾牌闷响 + 齐声怒吼
    if (this.prevMeleeCount < 1.5 && meleeCount >= 2.5 && nowMs - this.lastFirstContactMs >= 4200) {
      this.lastFirstContactMs = nowMs;
      const t0 = ctx.currentTime;
      for (let i = 0; i < 3; i++) {
        const sx = centerX + (Math.random() - 0.5) * spread * 1.1;
        const sz = centerZ + (Math.random() - 0.5) * spread * 1.1;
        const out = this.createSpatialOut(sx, sz, 0.52, t0 + i * 0.045, 0.28, this.meleeSfxBus ?? undefined, true);
        if (!out) continue;
        if (i === 1) {
          this.playShieldBlockImpact(out, t0 + i * 0.045, 0.72);
        } else {
          this.playSteelBladeClang(out, t0 + i * 0.045, 0.76, i === 0, true);
        }
      }
      this.playChoralWarcry(
        centerX,
        centerZ,
        dominantFaction,
        dominantFaction === 'laterjin' ? 'jin_huha' : 'sha',
        6,
        0.8,
        0.04,
      );
    }

    // 2. 连续钢刃碰撞、长枪杆击、盾牌格挡与甲胄重击爆发流
    if (nowMs >= this.nextMeleeBurstMs) {
      const mNorm = clamp(meleeCount / 32, 0.06, 1.0);
      const baseGapMs = 310 - mNorm * 242; // 轻交火 ~310ms -> 万人血战 ~68ms
      this.nextMeleeBurstMs = nowMs + baseGapMs * (0.68 + Math.random() * 0.64);

      // 保持语音槽位余量，避免挤占指挥号角/战吼
      if (this.activeVoices < Math.floor(MAX_TRANSIENT_VOICES * 0.76)) {
        const burstStrikes = mNorm > 0.55 && Math.random() < 0.45 ? 2 : 1;
        const tBase = ctx.currentTime;
        const ampScale = (0.34 + mNorm * 0.36) * (0.65 + 0.35 * zoomFactor);

        for (let k = 0; k < burstStrikes; k++) {
          const sx = centerX + (Math.random() - 0.5) * spread * 1.5;
          const sz = centerZ + (Math.random() - 0.5) * spread * 1.5;
          const t = tBase + k * (0.025 + Math.random() * 0.035);
          const out = this.createSpatialOut(sx, sz, ampScale, t, 0.26, this.meleeSfxBus ?? undefined);
          if (!out) break;

          const roll = Math.random();
          if (roll < 0.46) {
            this.playSteelBladeClang(out, t, 0.72 + Math.random() * 0.26, roll < 0.14, Math.random() < 0.72);
          } else if (roll < 0.68) {
            this.playSpearShaftClash(out, t, 0.72 + Math.random() * 0.24);
          } else if (roll < 0.86) {
            this.playShieldBlockImpact(out, t, 0.7 + Math.random() * 0.24);
          } else {
            this.playArmorImpactAndGrunt(
              out,
              t,
              0.68 + Math.random() * 0.22,
              dominantFaction,
              sx,
              sz,
              Math.random() < 0.55,
            );
          }
        }
      }
    }

    // 3. 持续近战中的小股厮杀呐喊波（每 1.5–2.9s 随战线密度迸发）
    if (meleeCount >= 3.5 && nowMs >= this.nextMeleeYellMs) {
      const mNorm = clamp(meleeCount / 36, 0.1, 1.0);
      this.nextMeleeYellMs = nowMs + (2800 - mNorm * 1300) * (0.75 + Math.random() * 0.5);
      if (this.activeVoices < Math.floor(MAX_TRANSIENT_VOICES * 0.82)) {
        const yx = centerX + (Math.random() - 0.5) * spread * 1.2;
        const yz = centerZ + (Math.random() - 0.5) * spread * 1.2;
        const fac: Faction = Math.random() < 0.55 ? dominantFaction : dominantFaction === 'ming' ? 'laterjin' : 'ming';
        const style: WarcryStyle =
          Math.random() < 0.45 ? 'bark' : fac === 'laterjin' ? 'jin_huha' : 'sha';
        this.playChoralWarcry(yx, yz, fac, style, 3 + Math.floor(mNorm * 3), 0.48 + mNorm * 0.22, 0);
      }
    }
  }

  private canPlay(key: string): boolean {
    const now = performance.now();
    const last = this.lastPlayed.get(key) ?? 0;
    const min = this.minIntervalMs[key] ?? 110;
    if (now - last < min) return false;
    this.lastPlayed.set(key, now);
    return true;
  }

  private trackVoiceCleanup(
    src: AudioScheduledSourceNode,
    nodes: AudioNode[],
    startAt: number,
    stopAt: number,
  ): void {
    this.activeVoices++;
    let done = false;
    src.onended = () => {
      if (done) return;
      done = true;
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      for (let i = 0; i < nodes.length; i++) {
        try {
          nodes[i].disconnect();
        } catch {
          // ignore
        }
      }
    };
    src.start(startAt);
    src.stop(stopAt);
  }

  /** 按当前摄像机朝向（右轴 = (cos(yaw), -sin(yaw))）、缩放与空气吸收建立 3D 立体声输出链路 */
  private createSpatialOut(
    worldX: number,
    worldZ: number,
    baseGain: number,
    now: number,
    reverbSendRatio = 0.28,
    targetBus?: AudioNode,
    priority = false,
  ): SpatialChain | null {
    const ctx = this.ctx;
    const dryBus = targetBus ?? this.sfxDryBus;
    if (!ctx || !dryBus) return null;
    const cap = priority ? MAX_TRANSIENT_VOICES + 12 : MAX_TRANSIENT_VOICES;
    if (this.activeVoices >= cap) return null;

    const dx = worldX - this.listenerX;
    const dz = worldZ - this.listenerZ;
    const horizDist = Math.hypot(dx, dz);
    const effDist = Math.hypot(horizDist, this.listenerCamDist * 0.24);
    if (effDist > 235) return null;

    const norm = Math.max(0, 1 - effDist / 235);
    const atten = Math.pow(norm, 1.38) * baseGain;
    if (atten < 0.008) return null;

    const rightProj = dx * Math.cos(this.listenerYaw) - dz * Math.sin(this.listenerYaw);
    const panScale = Math.max(24, this.listenerCamDist * 0.62);
    const spatialWeight = clamp(horizDist / 10, 0.25, 1.0);
    const pan = clamp((rightProj / panScale) * spatialWeight, -0.9, 0.9);

    const input = ctx.createGain();
    input.gain.setValueAtTime(1.0, now);

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.setValueAtTime(
      clamp(14800 - (effDist / 205) * 12200, 2400, 14800),
      now,
    );

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan, now);

    const dryGain = ctx.createGain();
    dryGain.gain.setValueAtTime(atten, now);

    const wetGain = ctx.createGain();
    const wetRatio = clamp(reverbSendRatio + (effDist / 185) * 0.34, 0.16, 0.65);
    wetGain.gain.setValueAtTime(atten * wetRatio, now);

    input.connect(lowpass);
    lowpass.connect(panner);
    panner.connect(dryGain);
    dryGain.connect(dryBus);

    if (this.valleyReverb) {
      panner.connect(wetGain);
      wetGain.connect(this.valleyReverb);
    }

    return { ctx, input, lowpass, panner, dryGain, wetGain, effDist, cleaned: false };
  }

  private releaseSpatialChain(chain: SpatialChain): void {
    if (chain.cleaned) return;
    chain.cleaned = true;
    const list: AudioNode[] = [chain.input, chain.lowpass, chain.panner, chain.dryGain, chain.wetGain];
    for (let i = 0; i < list.length; i++) {
      try {
        list[i].disconnect();
      } catch {
        // ignore
      }
    }
  }

  private scheduleSpatialCleanup(chain: SpatialChain, src: AudioScheduledSourceNode, stopAt: number): void {
    this.activeVoices++;
    src.onended = () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      this.releaseSpatialChain(chain);
    };
    src.stop(stopAt);
  }

  private scheduleSpatialChainTimeout(chain: SpatialChain, holdSec: number): void {
    window.setTimeout(() => this.releaseSpatialChain(chain), Math.max(100, holdSec * 1000));
  }

  private tryPlayExternalSfx(
    category: SfxCategory,
    x: number,
    z: number,
    baseGain: number,
    reverbSend: number,
    delaySec = 0,
  ): boolean {
    const list = this.sfxBuffers[category];
    if (!this.ctx || list.length === 0) return false;
    const now = this.ctx.currentTime + delaySec;
    const out = this.createSpatialOut(x, z, baseGain, now, reverbSend);
    if (!out) return true;

    const buf = list[Math.floor(Math.random() * list.length)];
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(0.93 + Math.random() * 0.14, now);
    src.connect(out.input);
    src.start(now);
    this.scheduleSpatialCleanup(out, src, now + Math.min(4.5, buf.duration + 0.1));
    return true;
  }

  /** 明军鸟铳齐射：非线性黑火药饱和冲击 + 硫磺尾焰 + 远山回声 */
  private playMatchlockVolley(ev: BattleEvent): void {
    if (this.tryPlayExternalSfx('matchlock', ev.x, ev.z, 0.85, 0.45)) return;
    const ctx = this.ctx;
    if (!ctx || !this.sharedNoise) return;
    const now = ctx.currentTime;
    const volleyCount = clamp(Math.ceil((ev.count ?? 6) * 0.35), 2, 4);

    for (let i = 0; i < volleyCount; i++) {
      const delay = i * 0.036 + Math.random() * 0.025;
      const t = now + delay;
      const sx = ev.x + (Math.random() - 0.5) * 7.0;
      const sz = ev.z + (Math.random() - 0.5) * 5.0;
      const out = this.createSpatialOut(sx, sz, i === 0 ? 0.52 : 0.34, t, 0.48);
      if (!out) continue;

      // 1. 黑火药爆轰噪声 -> WaveShaper 非线性饱和
      const noise = ctx.createBufferSource();
      noise.buffer = this.sharedNoise;
      noise.playbackRate.setValueAtTime(jitter(0.14), t);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1150 * jitter(0.16), t);
      bp.frequency.exponentialRampToValueAtTime(220, t + 0.24);
      bp.Q.value = 0.72;

      const shaper = ctx.createWaveShaper();
      if (this.blackPowderCurve) shaper.curve = this.blackPowderCurve;
      shaper.oversample = '2x';

      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, t);
      ng.gain.linearRampToValueAtTime(0.82, t + 0.005);
      ng.gain.exponentialRampToValueAtTime(0.0008, t + 0.36);

      noise.connect(bp);
      bp.connect(shaper);
      shaper.connect(ng);
      ng.connect(out.input);
      noise.start(t, Math.random() * 1.5);
      this.scheduleSpatialCleanup(out, noise, t + 0.4);

      // 2. 胸腔低频震冲
      const sub = ctx.createOscillator();
      const sg = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(145 * jitter(0.08), t);
      sub.frequency.exponentialRampToValueAtTime(34, t + 0.14);
      sg.gain.setValueAtTime(0.48, t);
      sg.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      sub.connect(sg);
      sg.connect(out.input);
      sub.start(t);
      sub.stop(t + 0.17);
    }
  }

  /** 明军车营·佛郎机炮车发射：低频炮膛轰鸣 + 黑火药厚重爆裂 + 辽东山谷回响 */
  private playCannonFire(ev: BattleEvent): void {
    const ctx = this.ctx;
    if (!ctx || !this.sharedNoise) return;
    const now = ctx.currentTime;
    const out = this.createSpatialOut(ev.x, ev.z, 0.72, now, 0.65);
    if (!out) return;

    const sub = ctx.createOscillator();
    const sg = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(115 * jitter(0.06), now);
    sub.frequency.exponentialRampToValueAtTime(30, now + 0.34);
    sg.gain.setValueAtTime(0.68, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    sub.connect(sg);
    sg.connect(out.input);
    sub.start(now);
    sub.stop(now + 0.44);

    const noise = ctx.createBufferSource();
    noise.buffer = this.sharedNoise;
    noise.playbackRate.setValueAtTime(jitter(0.1), now);
    const lp = ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.setValueAtTime(620, now);
    lp.frequency.exponentialRampToValueAtTime(140, now + 0.45);
    lp.Q.value = 0.65;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.001, now);
    ng.gain.linearRampToValueAtTime(0.9, now + 0.008);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    noise.connect(lp);
    lp.connect(ng);
    ng.connect(out.input);
    noise.start(now, Math.random() * 1.2);
    this.scheduleSpatialCleanup(out, noise, now + 0.58);
  }

  /** 佛郎机炮弹着地爆破：闷雷震冲与碎木泥雪飞溅 */
  private playCannonImpact(ev: BattleEvent): void {
    const ctx = this.ctx;
    if (!ctx || !this.sharedNoise) return;
    const now = ctx.currentTime;
    const out = this.createSpatialOut(ev.x, ev.z, 0.68, now, 0.55);
    if (!out) return;

    const boom = ctx.createOscillator();
    const bg = ctx.createGain();
    boom.type = 'triangle';
    boom.frequency.setValueAtTime(92, now);
    boom.frequency.exponentialRampToValueAtTime(26, now + 0.28);
    bg.gain.setValueAtTime(0.55, now);
    bg.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    boom.connect(bg);
    bg.connect(out.input);
    boom.start(now);
    boom.stop(now + 0.34);

    const debris = ctx.createBufferSource();
    debris.buffer = this.sharedNoise;
    const bp = ctx.createBiquadFilter();
    bp.type = 'lowpass';
    bp.frequency.setValueAtTime(980, now);
    bp.frequency.exponentialRampToValueAtTime(190, now + 0.38);
    const dg = ctx.createGain();
    dg.gain.setValueAtTime(0.001, now);
    dg.gain.linearRampToValueAtTime(0.68, now + 0.01);
    dg.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    debris.connect(bp);
    bp.connect(dg);
    dg.connect(out.input);
    debris.start(now, Math.random() * 1.4);
    this.scheduleSpatialCleanup(out, debris, now + 0.45);
  }

  /** 弓箭齐射：离弦木弓弹性紧崩 + 按真实弹道飞行时长对齐的落矢穿甲/插地声 */
  private playArrowVolley(ev: BattleEvent): void {
    const ctx = this.ctx;
    if (!ctx || !this.sharedNoise) return;
    const now = ctx.currentTime;

    // 发射声（发箭阵位）
    if (!this.tryPlayExternalSfx('arrow_release', ev.x, ev.z, 0.55, 0.18)) {
      const releaseOut = this.createSpatialOut(ev.x, ev.z, 0.4, now, 0.18);
      if (releaseOut) {
        // 弓弦紧绷拨动
        const twang = ctx.createOscillator();
        const tg = ctx.createGain();
        twang.type = 'triangle';
        twang.frequency.setValueAtTime(108 * jitter(0.1), now);
        twang.frequency.exponentialRampToValueAtTime(270, now + 0.045);
        tg.gain.setValueAtTime(0.2, now);
        tg.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
        twang.connect(tg);
        tg.connect(releaseOut.input);
        twang.start(now);
        twang.stop(now + 0.08);

        // 破空羽啸声
        const whoosh = ctx.createBufferSource();
        whoosh.buffer = this.sharedNoise;
        const hp = ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.setValueAtTime(2400 * jitter(0.1), now);
        hp.frequency.exponentialRampToValueAtTime(980, now + 0.22);
        hp.Q.value = 1.9;
        const wg = ctx.createGain();
        wg.gain.setValueAtTime(0.001, now);
        wg.gain.linearRampToValueAtTime(0.32, now + 0.035);
        wg.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
        whoosh.connect(hp);
        hp.connect(wg);
        wg.connect(releaseOut.input);
        whoosh.start(now, Math.random() * 1.2);
        this.scheduleSpatialCleanup(releaseOut, whoosh, now + 0.28);
      }
    }

    // 落地声：与 vfx.ts `clamp(horizDist / 26, 0.45, 1.55)` 精确同步并定位到目标 (tx, tz)
    const tx = ev.targetX ?? ev.x - 16;
    const tz = ev.targetZ ?? ev.z + 16;
    const horizDist = Math.hypot(tx - ev.x, tz - ev.z);
    const baseFlight = clamp(horizDist / 26, 0.45, 1.55);

    const impactCount = 3;
    for (let i = 0; i < impactCount; i++) {
      const impactOffset = baseFlight + (i - 1) * 0.065 + (Math.random() - 0.5) * 0.04;
      if (this.tryPlayExternalSfx('arrow_impact', tx, tz, 0.42, 0.16, impactOffset)) {
        continue;
      }
      const it = now + impactOffset;
      const ix = tx + (Math.random() - 0.5) * 8;
      const iz = tz + (Math.random() - 0.5) * 8;
      const out = this.createSpatialOut(ix, iz, 0.3, it, 0.18);
      if (!out) continue;

      // 盾牌/冻土闷击声
      const thud = ctx.createOscillator();
      const thudG = ctx.createGain();
      thud.type = 'triangle';
      thud.frequency.setValueAtTime(165 * jitter(0.15), it);
      thud.frequency.exponentialRampToValueAtTime(48, it + 0.06);
      thudG.gain.setValueAtTime(0.34, it);
      thudG.gain.exponentialRampToValueAtTime(0.001, it + 0.075);
      thud.connect(thudG);
      thudG.connect(out.input);
      thud.start(it);
      thud.stop(it + 0.085);

      // 箭杆脆断/甲片碰撞
      const crack = ctx.createBufferSource();
      crack.buffer = this.sharedNoise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1850 * jitter(0.18), it);
      bp.Q.value = 3.2;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.26, it);
      cg.gain.exponentialRampToValueAtTime(0.001, it + 0.055);
      crack.connect(bp);
      bp.connect(cg);
      cg.connect(out.input);
      crack.start(it, Math.random() * 2.0);
      this.scheduleSpatialCleanup(out, crack, it + 0.095);
    }
  }

  /** 近战拼杀：多模态钢刃交击（5 路非谐波钢鸣 + 瞬态脆裂 + 刮刃）+ 矛杆木响 + 藤盾格挡弹刃 + 甲胄闷击 */
  private playMeleeClash(ev: BattleEvent): void {
    if (this.tryPlayExternalSfx('melee', ev.x, ev.z, 0.72, 0.26)) return;
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const meleeBus = this.meleeSfxBus ?? undefined;
    const isSpear = ev.unitType === 'ming_spearman';
    const isHeavy = Boolean(ev.heavyHit) || ev.unitType === 'laterjin_heavy_melee';
    const isBlocked = Boolean(ev.blocked);
    const faction: Faction = ev.faction ?? 'ming';

    // 第一击：按兵种与格挡/重击状态精准匹配声学物理层
    const out1 = this.createSpatialOut(ev.x, ev.z, isHeavy ? 0.62 : 0.54, now, 0.26, meleeBus);
    if (out1) {
      if (isBlocked) {
        this.playShieldBlockImpact(out1, now, 0.88);
      } else if (isSpear) {
        this.playSpearShaftClash(out1, now, 0.85);
      } else {
        this.playSteelBladeClang(out1, now, isHeavy ? 0.94 : 0.84, isHeavy, true);
      }
    }

    // 第二击：紧随其后的交锋招架钢鸣或受甲沉击（32–68ms 错峰，构成真实拼杀连击感）
    const t2 = now + 0.032 + Math.random() * 0.036;
    const sx2 = ev.x + (Math.random() - 0.5) * 3.5;
    const sz2 = ev.z + (Math.random() - 0.5) * 3.5;
    const out2 = this.createSpatialOut(sx2, sz2, 0.44, t2, 0.24, meleeBus);
    if (out2) {
      if (isHeavy && !isBlocked) {
        this.playArmorImpactAndGrunt(out2, t2, 0.82, faction, sx2, sz2, Math.random() < 0.5);
      } else if (isSpear && Math.random() < 0.45) {
        this.playSteelBladeClang(out2, t2, 0.72, false, true);
      } else {
        this.playSteelBladeClang(out2, t2, 0.74, false, Math.random() < 0.8);
      }
    }

    // 概率追加第三击轻微格挡/弹刃（形成激烈刀枪对碰节奏）
    if (Math.random() < 0.52) {
      const t3 = t2 + 0.035 + Math.random() * 0.04;
      const out3 = this.createSpatialOut(
        ev.x + (Math.random() - 0.5) * 4.5,
        ev.z + (Math.random() - 0.5) * 4.5,
        0.34,
        t3,
        0.22,
        meleeBus,
      );
      if (out3) {
        if (Math.random() < 0.35) {
          this.playSpearShaftClash(out3, t3, 0.68);
        } else {
          this.playSteelBladeClang(out3, t3, 0.66, false, false);
        }
      }
    }
  }

  /** 物理模态钢刃碰撞：2–5ms 高频撞击脆裂 + 5 路非谐波钢片振鸣（1.4–7.2kHz）+ 高通刮刃擦鸣 */
  private playSteelBladeClang(
    out: SpatialChain,
    t: number,
    amp: number,
    heavy: boolean,
    withScrape: boolean,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const nodes: AudioNode[] = [];
    const pitchScale = (heavy ? 0.78 + Math.random() * 0.14 : 0.94 + Math.random() * 0.26);
    const decayMult = heavy ? 1.28 : 0.92 + Math.random() * 0.24;

    const ringBus = ctx.createGain();
    ringBus.gain.setValueAtTime(amp, t);
    const ringHp = ctx.createBiquadFilter();
    ringHp.type = 'highpass';
    ringHp.frequency.setValueAtTime(heavy ? 780 : 1050, t);
    ringBus.connect(ringHp);
    ringHp.connect(out.input);
    nodes.push(ringBus, ringHp);

    // 1. 5 路非谐波钢刃模态振鸣（高阶模态衰减更快，呈现真实冷兵器清脆钢音）
    let longestOsc: OscillatorNode | null = null;
    let longestStop = t + 0.12;
    for (let m = 0; m < STEEL_MODAL_FREQS.length; m++) {
      const freq = STEEL_MODAL_FREQS[m] * pitchScale * jitter(0.035);
      if (freq > 14000) continue;
      const decay = STEEL_MODAL_DECAYS[m] * decayMult;
      const osc = ctx.createOscillator();
      osc.type = m === 0 && heavy ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq * 1.018, t);
      osc.frequency.exponentialRampToValueAtTime(freq, t + 0.014);

      const g = ctx.createGain();
      const peak = STEEL_MODAL_GAINS[m] * (heavy && m <= 1 ? 1.2 : 1.0);
      g.gain.setValueAtTime(0.0005, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.0018);
      g.gain.exponentialRampToValueAtTime(0.0005, t + decay);

      osc.connect(g);
      g.connect(ringBus);
      osc.start(t);
      const stopAt = t + decay + 0.015;
      osc.stop(stopAt);
      nodes.push(osc, g);

      if (stopAt > longestStop) {
        longestStop = stopAt;
        longestOsc = osc;
      }
    }

    // 2. 2–5ms 钢刃硬碰瞬态脆裂声（无此瞬态则会偏钟琴，加入后立刻呈现锋利金铁撞击）
    const noiseBuf = this.brightNoise ?? this.sharedNoise;
    if (noiseBuf) {
      const crack = ctx.createBufferSource();
      crack.buffer = noiseBuf;
      const crackBp = ctx.createBiquadFilter();
      crackBp.type = 'bandpass';
      crackBp.frequency.setValueAtTime((heavy ? 3200 : 4450) * jitter(0.14), t);
      crackBp.Q.value = 1.8;
      const crackG = ctx.createGain();
      crackG.gain.setValueAtTime(0.001, t);
      crackG.gain.linearRampToValueAtTime(amp * (heavy ? 1.05 : 0.92), t + 0.0015);
      crackG.gain.exponentialRampToValueAtTime(0.0008, t + 0.014);
      crack.connect(crackBp);
      crackBp.connect(crackG);
      crackG.connect(out.input);
      crack.start(t, Math.random() * 1.5);
      crack.stop(t + 0.022);
      nodes.push(crack, crackBp, crackG);

      // 3. 刀锋格挡刮擦声（高 Q 扫频金属滑动 "嚓铿！"）
      if (withScrape) {
        const scrapeDur = 0.055 + Math.random() * 0.05;
        const scrape = ctx.createBufferSource();
        scrape.buffer = noiseBuf;
        const scrapeBp = ctx.createBiquadFilter();
        scrapeBp.type = 'bandpass';
        const sweepUp = Math.random() < 0.55;
        scrapeBp.frequency.setValueAtTime(sweepUp ? 2750 : 5400, t + 0.004);
        scrapeBp.frequency.exponentialRampToValueAtTime(sweepUp ? 5800 : 2450, t + scrapeDur);
        scrapeBp.Q.value = 8.5;
        const scrapeG = ctx.createGain();
        scrapeG.gain.setValueAtTime(0.0008, t + 0.003);
        scrapeG.gain.linearRampToValueAtTime(amp * 0.42, t + 0.014);
        scrapeG.gain.exponentialRampToValueAtTime(0.0008, t + scrapeDur);
        scrape.connect(scrapeBp);
        scrapeBp.connect(scrapeG);
        scrapeG.connect(out.input);
        scrape.start(t + 0.003, Math.random() * 1.5);
        scrape.stop(t + scrapeDur + 0.015);
        nodes.push(scrape, scrapeBp, scrapeG);
      }
    }

    // 4. 刀镡/重斧低频铁质墩击分量（增强劈砍重量感）
    const clunk = ctx.createOscillator();
    clunk.type = 'triangle';
    clunk.frequency.setValueAtTime((heavy ? 240 : 340) * jitter(0.12), t);
    clunk.frequency.exponentialRampToValueAtTime(heavy ? 95 : 155, t + 0.036);
    const clunkG = ctx.createGain();
    clunkG.gain.setValueAtTime(amp * (heavy ? 0.46 : 0.24), t);
    clunkG.gain.exponentialRampToValueAtTime(0.0008, t + 0.042);
    clunk.connect(clunkG);
    clunkG.connect(out.input);
    clunk.start(t);
    clunk.stop(t + 0.048);
    nodes.push(clunk, clunkG);

    this.attachSpatialNodesCleanup(out, longestOsc ?? clunk, nodes);
  }

  /** 长枪白蜡杆脆击 + 铁枪头寒芒刮擦声 */
  private playSpearShaftClash(out: SpatialChain, t: number, amp: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const nodes: AudioNode[] = [];

    // 1. 双模态硬木枪杆碰响
    const wood1 = ctx.createOscillator();
    wood1.type = 'triangle';
    wood1.frequency.setValueAtTime(560 * jitter(0.14), t);
    wood1.frequency.exponentialRampToValueAtTime(280, t + 0.042);
    const w1g = ctx.createGain();
    w1g.gain.setValueAtTime(amp * 0.56, t);
    w1g.gain.exponentialRampToValueAtTime(0.0008, t + 0.052);
    wood1.connect(w1g);
    w1g.connect(out.input);
    wood1.start(t);
    wood1.stop(t + 0.06);
    nodes.push(wood1, w1g);

    const wood2 = ctx.createOscillator();
    wood2.type = 'sine';
    wood2.frequency.setValueAtTime(1240 * jitter(0.14), t);
    wood2.frequency.exponentialRampToValueAtTime(760, t + 0.028);
    const w2g = ctx.createGain();
    w2g.gain.setValueAtTime(amp * 0.34, t);
    w2g.gain.exponentialRampToValueAtTime(0.0008, t + 0.035);
    wood2.connect(w2g);
    w2g.connect(out.input);
    wood2.start(t);
    wood2.stop(t + 0.042);
    nodes.push(wood2, w2g);

    // 2. 枪尖钢铁交错清鸣（3 路高频枪锋模态）
    const tipFreqs = [3350, 5120, 6850];
    let lastOsc: OscillatorNode = wood1;
    for (let i = 0; i < tipFreqs.length; i++) {
      const f = tipFreqs[i] * jitter(0.07);
      const decay = 0.11 - i * 0.024;
      const tip = ctx.createOscillator();
      tip.type = 'sine';
      tip.frequency.setValueAtTime(f, t + 0.006);
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(0.0005, t + 0.006);
      tg.gain.linearRampToValueAtTime(amp * (0.28 - i * 0.06), t + 0.009);
      tg.gain.exponentialRampToValueAtTime(0.0005, t + 0.009 + decay);
      tip.connect(tg);
      tg.connect(out.input);
      tip.start(t + 0.006);
      tip.stop(t + 0.02 + decay);
      nodes.push(tip, tg);
      if (i === 0) lastOsc = tip;
    }

    // 3. 木裂清脆瞬态 + 枪刃滑擦
    const noiseBuf = this.brightNoise ?? this.sharedNoise;
    if (noiseBuf) {
      const snap = ctx.createBufferSource();
      snap.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2250 * jitter(0.15), t);
      bp.Q.value = 2.6;
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(amp * 0.65, t);
      sg.gain.exponentialRampToValueAtTime(0.0008, t + 0.022);
      snap.connect(bp);
      bp.connect(sg);
      sg.connect(out.input);
      snap.start(t, Math.random() * 1.5);
      snap.stop(t + 0.03);
      nodes.push(snap, bp, sg);
    }

    this.attachSpatialNodesCleanup(out, lastOsc, nodes);
  }

  /** 北边木胎圆牌空腔闷击 + 刀锋弹开啸鸣 */
  private playShieldBlockImpact(out: SpatialChain, t: number, amp: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const nodes: AudioNode[] = [];

    // 1. 木胎圆牌空腔低频闷响
    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(215 * jitter(0.12), t);
    body.frequency.exponentialRampToValueAtTime(72, t + 0.078);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(amp * 0.72, t);
    bg.gain.exponentialRampToValueAtTime(0.0008, t + 0.095);
    body.connect(bg);
    bg.connect(out.input);
    body.start(t);
    body.stop(t + 0.11);
    nodes.push(body, bg);

    // 2. 藤条编织震颤 + 弹刃高频飞啸
    const noiseBuf = this.brightNoise ?? this.sharedNoise;
    if (noiseBuf) {
      const rattle = ctx.createBufferSource();
      rattle.buffer = noiseBuf;
      const rBp = ctx.createBiquadFilter();
      rBp.type = 'bandpass';
      rBp.frequency.setValueAtTime(520 * jitter(0.15), t);
      rBp.Q.value = 1.9;
      const rg = ctx.createGain();
      rg.gain.setValueAtTime(amp * 0.48, t);
      rg.gain.exponentialRampToValueAtTime(0.0008, t + 0.068);
      rattle.connect(rBp);
      rBp.connect(rg);
      rg.connect(out.input);
      rattle.start(t, Math.random() * 1.5);
      rattle.stop(t + 0.075);
      nodes.push(rattle, rBp, rg);
    }

    // 3. 格挡后刀锋弹开的短促高音金属回弹
    const ric = ctx.createOscillator();
    ric.type = 'sine';
    const fStart = 2850 * jitter(0.12);
    ric.frequency.setValueAtTime(fStart, t + 0.008);
    ric.frequency.exponentialRampToValueAtTime(fStart * 1.55, t + 0.075);
    const ricG = ctx.createGain();
    ricG.gain.setValueAtTime(0.0005, t + 0.008);
    ricG.gain.linearRampToValueAtTime(amp * 0.34, t + 0.013);
    ricG.gain.exponentialRampToValueAtTime(0.0005, t + 0.105);
    ric.connect(ricG);
    ricG.connect(out.input);
    ric.start(t + 0.008);
    ric.stop(t + 0.12);
    nodes.push(ric, ricG);

    this.attachSpatialNodesCleanup(out, ric, nodes);
  }

  /** 甲胄/躯体沉重命中 + 铁甲叶震响 + 短促搏杀闷哼 */
  private playArmorImpactAndGrunt(
    out: SpatialChain,
    t: number,
    amp: number,
    faction: Faction,
    worldX: number,
    worldZ: number,
    includeGrunt: boolean,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const nodes: AudioNode[] = [];

    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(124 * jitter(0.12), t);
    thump.frequency.exponentialRampToValueAtTime(42, t + 0.088);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(amp * 0.72, t);
    tg.gain.exponentialRampToValueAtTime(0.0008, t + 0.11);
    thump.connect(tg);
    tg.connect(out.input);
    thump.start(t);
    thump.stop(t + 0.12);
    nodes.push(thump, tg);

    // 札甲/棉甲铁片碰撞脆响
    const noiseBuf = this.brightNoise ?? this.sharedNoise;
    if (noiseBuf) {
      const plates = ctx.createBufferSource();
      plates.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2450 * jitter(0.16), t);
      bp.Q.value = 3.2;
      const pg = ctx.createGain();
      pg.gain.setValueAtTime(amp * 0.42, t);
      pg.gain.exponentialRampToValueAtTime(0.0008, t + 0.052);
      plates.connect(bp);
      bp.connect(pg);
      pg.connect(out.input);
      plates.start(t, Math.random() * 1.4);
      plates.stop(t + 0.062);
      nodes.push(plates, bp, pg);
    }

    this.attachSpatialNodesCleanup(out, thump, nodes);

    if (includeGrunt && this.activeVoices < Math.floor(MAX_TRANSIENT_VOICES * 0.8)) {
      this.playChoralWarcry(
        worldX,
        worldZ,
        faction,
        Math.random() < 0.55 ? 'bark' : 'pain',
        2,
        0.42,
        0.025,
      );
    }
  }

  private attachSpatialNodesCleanup(
    chain: SpatialChain,
    anchor: AudioScheduledSourceNode,
    nodes: AudioNode[],
  ): void {
    this.activeVoices++;
    let done = false;
    anchor.onended = () => {
      if (done) return;
      done = true;
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      for (let i = 0; i < nodes.length; i++) {
        try {
          nodes[i].disconnect();
        } catch {
          // ignore
        }
      }
      this.releaseSpatialChain(chain);
    };
  }

  /** 骑兵冲锋：连串沉重踏地奔雷 + 阵营战号（明军唢呐铜角 / 后金深沉牛角战号）+ 震撼冲锋齐吼 */
  private playCavalryCharge(ev: BattleEvent): void {
    const isJin = ev.faction === 'laterjin';
    const faction: Faction = isJin ? 'laterjin' : 'ming';

    // 无论外部马蹄样本是否加载，均触发宏大冲锋齐吼
    this.playChoralWarcry(
      ev.x,
      ev.z,
      faction,
      isJin ? 'jin_huha' : 'sha',
      8,
      0.92,
      0.03,
    );

    if (this.tryPlayExternalSfx('cavalry', ev.x, ev.z, 0.72, 0.34)) return;
    const ctx = this.ctx;
    if (!ctx || !this.sharedNoise) return;
    const now = ctx.currentTime;

    for (let i = 0; i < 6; i++) {
      const t = now + i * 0.075 + Math.random() * 0.018;
      const out = this.createSpatialOut(ev.x, ev.z, 0.42 - i * 0.03, t, 0.24);
      if (!out) continue;

      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(106 * jitter(0.12), t);
      osc.frequency.exponentialRampToValueAtTime(38, t + 0.09);
      g.gain.setValueAtTime(0.46, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      osc.connect(g);
      g.connect(out.input);
      osc.start(t);
      this.scheduleSpatialCleanup(out, osc, t + 0.12);
    }

    if (isJin) {
      this.playLaterJinWarHorn(ev.x, ev.z, 0.56, 0.85);
    } else {
      const hornOut = this.createSpatialOut(ev.x, ev.z, 0.54, now, 0.44, undefined, true);
      if (hornOut) {
        this.playHornPhrase(hornOut.input, now, [146.83, 220.0, 293.66], 0.2, 0.3);
        this.playMingSuonaCall(hornOut.input, now + 0.04, [293.66, 392.0, 440.0], 0.18, 0.26);
        this.scheduleSpatialChainTimeout(hornOut, 1.05);
      }
    }
  }

  /** 阵亡倒地：低调皮甲/沙雪钝响，避免高频惊扰 */
  private playSoldierDown(ev: BattleEvent): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createSpatialOut(ev.x, ev.z, 0.17, now, 0.16);
    if (!out) return;

    const thud = ctx.createOscillator();
    const tg = ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(84 * jitter(0.14), now);
    thud.frequency.exponentialRampToValueAtTime(34, now + 0.1);
    tg.gain.setValueAtTime(0.28, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    thud.connect(tg);
    tg.connect(out.input);
    thud.start(now);
    this.scheduleSpatialCleanup(out, thud, now + 0.13);
  }

  private playOrderChanged(x: number, z: number, state?: OrderState, faction?: Faction): void {
    if (state === 'ROUTED') {
      this.playWarHorn(x, z, 114, 0.62);
    } else if (state === 'WAVERING') {
      if (faction === 'ming') {
        // P0 §5.1：明军进入 WAVERING 时播一次战鼓提醒（暂复用进攻军令三连擂鼓，待换专用音）
        const ctx = this.ctx;
        if (ctx) {
          const now = ctx.currentTime;
          const out = this.createSpatialOut(x, z, 0.5, now, 0.3, undefined, true);
          if (out) {
            this.playWarDrumRoll(out.input, now, 3, 0.095, 0.44, 92);
            this.scheduleSpatialChainTimeout(out, 0.65);
            return;
          }
        }
      }
      this.playWarHorn(x, z, 134, 0.42);
    }
  }

  /** P0 §5.2「擂鼓稳阵」千总战鼓（暂复用三连擂鼓，待换专用音） */
  private playRallyDrum(x: number, z: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createSpatialOut(x, z, 0.64, now, 0.42, undefined, true);
    if (!out) return;
    this.duckMusic(0.5, 0.85, 0.9);
    this.playWarDrumRoll(out.input, now, 3, 0.095, 0.56, 88);
    this.scheduleSpatialChainTimeout(out, 0.8);
  }

  /** 补全全部 6 类战术指令音效：HOLD_FORMATION / MOVE / ATTACK / CHARGE / STOP / WITHDRAW */
  private playCommandSound(x: number, z: number, cmd?: SquadCommand): void {
    const ctx = this.ctx;
    if (!ctx || !cmd) return;
    const now = ctx.currentTime;
    const isAssault = cmd === 'CHARGE' || cmd === 'ATTACK';
    const out = this.createSpatialOut(
      x,
      z,
      isAssault ? 0.58 : 0.46,
      now,
      isAssault ? 0.36 : 0.28,
      undefined,
      true,
    );
    if (!out) return;

    this.duckMusic(isAssault ? 0.48 : 0.58, isAssault ? 0.95 : 0.55, 0.9);

    switch (cmd) {
      case 'HOLD_FORMATION': {
        this.playDrumHit(out.input, now, 0.44, 82);
        this.playDrumHit(out.input, now + 0.11, 0.32, 72);
        this.scheduleSpatialChainTimeout(out, 0.55);
        break;
      }
      case 'MOVE': {
        this.playDrumHit(out.input, now, 0.38, 90);
        this.scheduleSpatialChainTimeout(out, 0.45);
        break;
      }
      case 'ATTACK': {
        // 进攻军令：三连擂鼓 + 明军铜角唢呐催进 + 7 声部立体声 "杀——！" 齐吼
        if (!this.tryPlayExternalSfx('horn', x, z, 0.6, 0.38)) {
          this.playHornPhrase(out.input, now, [146.83, 220.0, 293.66], 0.2, 0.3);
          this.playMingSuonaCall(out.input, now + 0.05, [293.66, 392.0], 0.2, 0.24);
        }
        this.playWarDrumRoll(out.input, now, 3, 0.095, 0.42, 94);
        this.playChoralWarcry(x, z, 'ming', 'sha', 7, 0.88, 0.05);
        this.scheduleSpatialChainTimeout(out, 1.15);
        break;
      }
      case 'CHARGE': {
        // 全力冲锋：急促五连滚鼓 + 高亢铜角唢呐齐鸣 + 9 声部山谷回响 "冲锋！/杀——！" 军团齐吼
        if (!this.tryPlayExternalSfx('horn', x, z, 0.68, 0.42)) {
          this.playHornPhrase(out.input, now, [146.83, 220.0, 293.66], 0.22, 0.34);
          this.playMingSuonaCall(out.input, now + 0.04, [293.66, 392.0, 440.0], 0.19, 0.3);
        }
        this.playWarDrumRoll(out.input, now, 5, 0.075, 0.48, 96);
        this.playChoralWarcry(x, z, 'ming', 'chongfeng', 9, 1.0, 0.04);
        this.scheduleSpatialChainTimeout(out, 1.35);
        break;
      }
      case 'STOP': {
        // 急停顿鼓与低沉阻音
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(145, now);
        osc.frequency.exponentialRampToValueAtTime(64, now + 0.09);
        g.gain.setValueAtTime(0.32, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
        osc.connect(g);
        g.connect(out.input);
        osc.start(now);
        this.scheduleSpatialCleanup(out, osc, now + 0.12);
        break;
      }
      case 'WITHDRAW': {
        // 鸣金收兵：铜锣清鸣 + 缓降号角
        if (!this.tryPlayExternalSfx('gong', x, z, 0.52, 0.34)) {
          this.playBronzeGong(now, 0.28, 392);
        }
        this.playHornPhrase(out.input, now + 0.06, [220.0, 146.83], 0.34, 0.22);
        this.scheduleSpatialChainTimeout(out, 0.95);
        break;
      }
    }
  }

  /** 急促战鼓滚奏（带渐强锤击张力） */
  private playWarDrumRoll(
    dest: AudioNode,
    startTime: number,
    beats: number,
    stepSec: number,
    baseAmp: number,
    startPitchHz = 92,
  ): void {
    for (let i = 0; i < beats; i++) {
      const progress = beats > 1 ? i / (beats - 1) : 1;
      const t = startTime + i * stepSec * (1.0 - progress * 0.15);
      const amp = baseAmp * (0.72 + progress * 0.38);
      const pitch = startPitchHz - progress * 14;
      this.playDrumHit(dest, t, amp, pitch);
    }
  }

  /** 明军军中吹打/唢呐高亢冲锋号音（双簧谐波 + 1.5k/2.7k 鼻音共鸣峰 + 气息颤音） */
  private playMingSuonaCall(
    dest: AudioNode,
    startTime: number,
    notes: readonly number[],
    noteDur: number,
    amp: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    for (let i = 0; i < notes.length; i++) {
      const t = startTime + i * (noteDur * 0.82);
      const dur = i === notes.length - 1 ? noteDur * 1.65 : noteDur * 1.05;
      const pitch = notes[i] * jitter(0.015);

      const oscMain = ctx.createOscillator();
      const oscEdge = ctx.createOscillator();
      oscMain.type = 'sawtooth';
      oscEdge.type = 'square';
      oscMain.frequency.setValueAtTime(pitch * 0.96, t);
      oscMain.frequency.linearRampToValueAtTime(pitch * 1.015, t + 0.035);
      oscMain.frequency.linearRampToValueAtTime(pitch, t + dur);
      oscEdge.frequency.setValueAtTime(pitch * 1.003, t);

      const edgeG = ctx.createGain();
      edgeG.gain.value = 0.28;

      const vib = ctx.createOscillator();
      const vibG = ctx.createGain();
      vib.type = 'sine';
      vib.frequency.setValueAtTime(6.2, t);
      vibG.gain.setValueAtTime(pitch * 0.016, t);
      vib.connect(vibG);
      vibG.connect(oscMain.frequency);
      vibG.connect(oscEdge.frequency);

      // 双簧管鼻音共振峰（1450Hz 主峰 + 2650Hz 亮峰）
      const reedBp1 = ctx.createBiquadFilter();
      reedBp1.type = 'bandpass';
      reedBp1.frequency.setValueAtTime(1480, t);
      reedBp1.Q.value = 2.6;

      const reedBp2 = ctx.createBiquadFilter();
      reedBp2.type = 'bandpass';
      reedBp2.frequency.setValueAtTime(2680, t);
      reedBp2.Q.value = 3.2;

      const bp2G = ctx.createGain();
      bp2G.gain.value = 0.45;

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0008, t);
      env.gain.linearRampToValueAtTime(amp, t + 0.025);
      env.gain.linearRampToValueAtTime(amp * 0.85, t + dur * 0.72);
      env.gain.exponentialRampToValueAtTime(0.0008, t + dur);

      oscMain.connect(reedBp1);
      oscMain.connect(reedBp2);
      oscEdge.connect(edgeG);
      edgeG.connect(reedBp1);
      reedBp1.connect(env);
      reedBp2.connect(bp2G);
      bp2G.connect(env);
      env.connect(dest);

      vib.start(t);
      vib.stop(t + dur + 0.04);
      oscEdge.start(t);
      oscEdge.stop(t + dur + 0.04);
      this.trackVoiceCleanup(
        oscMain,
        [oscMain, oscEdge, edgeG, vib, vibG, reedBp1, reedBp2, bp2G, env],
        t,
        t + dur + 0.04,
      );
    }
  }

  /** 后金八旗深沉低音牛角/铜角战号（98–128Hz 苍凉雄浑低鸣入山谷混响） */
  private playLaterJinWarHorn(x: number, z: number, amp = 0.52, duration = 0.85): void {
    if (this.tryPlayExternalSfx('horn', x, z, amp + 0.08, 0.45)) return;
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createSpatialOut(x, z, amp, now, 0.48, undefined, true);
    if (!out) return;

    const baseF = (98 + Math.random() * 18) * jitter(0.03);
    this.playHornSingleNote(out.input, now, baseF, duration, 0.48);
    this.playHornSingleNote(out.input, now + 0.06, baseF * 1.498, duration * 0.86, 0.26);

    if (this.sharedNoise) {
      const breath = ctx.createBufferSource();
      breath.buffer = this.sharedNoise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(480, now);
      bp.Q.value = 3.0;
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(0.001, now);
      bg.gain.linearRampToValueAtTime(0.14, now + 0.09);
      bg.gain.exponentialRampToValueAtTime(0.001, now + duration);
      breath.connect(bp);
      bp.connect(bg);
      bg.connect(out.input);
      breath.start(now, Math.random() * 1.4);
      this.scheduleSpatialCleanup(out, breath, now + duration + 0.06);
    } else {
      this.scheduleSpatialChainTimeout(out, duration + 0.12);
    }
  }

  private playEvacuateSound(x: number, z: number): void {
    this.playWarHorn(x, z, 206, 0.52);
  }

  private playReportBell(): void {
    const ctx = this.ctx;
    if (!ctx || !this.uiBus) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(740, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.2);
    g.gain.setValueAtTime(0.065, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(g);
    g.connect(this.uiBus);
    if (this.valleyReverb) g.connect(this.valleyReverb);
    this.trackVoiceCleanup(osc, [osc, g], now, now + 0.26);
  }

  /** 双振荡器泛音合成 + 呼吸颤音与共鸣峰塑造的古代青铜战号 / 海螺号角 */
  private playWarHorn(x: number, z: number, baseFreq: number, duration: number): void {
    if (this.tryPlayExternalSfx('horn', x, z, 0.58, 0.4)) return;
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this.createSpatialOut(x, z, 0.38, now, 0.42, undefined, true);
    if (!out) return;

    this.playHornSingleNote(out.input, now, baseFreq, duration, 0.38);

    // 铜角呼气气声
    if (this.sharedNoise) {
      const breath = ctx.createBufferSource();
      breath.buffer = this.sharedNoise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(620, now);
      bp.Q.value = 3.6;
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(0.001, now);
      bg.gain.linearRampToValueAtTime(0.11, now + 0.08);
      bg.gain.exponentialRampToValueAtTime(0.001, now + duration);
      breath.connect(bp);
      bp.connect(bg);
      bg.connect(out.input);
      breath.start(now, Math.random() * 1.4);
      this.scheduleSpatialCleanup(out, breath, now + duration + 0.05);
    }
  }

  private playHornPhrase(
    dest: AudioNode,
    startTime: number,
    freqs: number[],
    stepDur: number,
    amp: number,
  ): void {
    for (let i = 0; i < freqs.length; i++) {
      this.playHornSingleNote(dest, startTime + i * (stepDur * 0.72), freqs[i], stepDur * 1.15, amp);
    }
  }

  private playHornSingleNote(
    dest: AudioNode,
    t: number,
    baseFreq: number,
    duration: number,
    amp: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscB.type = 'triangle';
    const pitch = baseFreq * jitter(0.03);
    oscA.frequency.setValueAtTime(pitch * 0.94, t);
    oscA.frequency.linearRampToValueAtTime(pitch * 1.02, t + Math.min(0.12, duration * 0.25));
    oscA.frequency.exponentialRampToValueAtTime(pitch * 0.96, t + duration);

    oscB.frequency.setValueAtTime(pitch * 1.004, t);
    oscB.frequency.exponentialRampToValueAtTime(pitch * 0.962, t + duration);

    // 铜号管身颤音 LFO
    const vib = ctx.createOscillator();
    const vibG = ctx.createGain();
    vib.type = 'sine';
    vib.frequency.setValueAtTime(5.1, t);
    vibG.gain.setValueAtTime(pitch * 0.014, t);
    vib.connect(vibG);
    vibG.connect(oscA.frequency);
    vibG.connect(oscB.frequency);

    // 铜管鼻音共鸣低通 + 峰值滤波
    const formant = ctx.createBiquadFilter();
    formant.type = 'lowpass';
    formant.frequency.setValueAtTime(920, t);
    formant.Q.value = 3.0;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(amp, t + Math.min(0.09, duration * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0008, t + duration);

    oscA.connect(formant);
    oscB.connect(formant);
    formant.connect(g);
    g.connect(dest);

    vib.start(t);
    vib.stop(t + duration + 0.04);
    oscB.start(t);
    oscB.stop(t + duration + 0.04);
    this.trackVoiceCleanup(oscA, [oscA, oscB, vib, vibG, formant, g], t, t + duration + 0.04);
  }

  private playDrumHit(dest: AudioNode, t: number, amp: number, pitchHz = 84): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitchHz * 1.65, t);
    osc.frequency.exponentialRampToValueAtTime(pitchHz * 0.44, t + 0.22);

    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.29);

    osc.connect(g);
    g.connect(dest);
    if (this.valleyReverb && dest === this.uiBus) {
      g.connect(this.valleyReverb);
    }

    const cleanupNodes: AudioNode[] = [osc, g];

    // 鼓槌击打牛皮瞬态脆响（增强大鼓临场质感）
    const noiseBuf = this.brightNoise ?? this.sharedNoise;
    if (noiseBuf) {
      const slap = ctx.createBufferSource();
      slap.buffer = noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1180 * jitter(0.12), t);
      bp.Q.value = 1.6;
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(amp * 0.32, t);
      sg.gain.exponentialRampToValueAtTime(0.0008, t + 0.032);
      slap.connect(bp);
      bp.connect(sg);
      sg.connect(dest);
      slap.start(t, Math.random() * 1.4);
      slap.stop(t + 0.04);
      cleanupNodes.push(slap, bp, sg);
    }

    this.trackVoiceCleanup(osc, cleanupNodes, t, t + 0.31);
  }

  private playBronzeGong(t: number, amp: number, fundamentalHz = 210): void {
    const ctx = this.ctx;
    const dest = this.uiBus ?? this.masterGain;
    if (!ctx || !dest) return;

    const ratios = [1.0, 1.49, 2.38, 3.14];
    const gains = [0.55, 0.34, 0.22, 0.12];
    const gOut = ctx.createGain();
    gOut.gain.setValueAtTime(0.001, t);
    gOut.gain.linearRampToValueAtTime(amp, t + 0.015);
    gOut.gain.exponentialRampToValueAtTime(0.0006, t + 1.85);
    gOut.connect(dest);
    if (this.valleyReverb) gOut.connect(this.valleyReverb);

    const createdOscs: OscillatorNode[] = [];
    const nodes: AudioNode[] = [gOut];
    for (let i = 0; i < ratios.length; i++) {
      const osc = ctx.createOscillator();
      const og = ctx.createGain();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(fundamentalHz * ratios[i], t);
      og.gain.value = gains[i];
      osc.connect(og);
      og.connect(gOut);
      createdOscs.push(osc);
      nodes.push(osc, og);
      if (i > 0) {
        osc.start(t);
        osc.stop(t + 1.9);
      }
    }
    if (createdOscs[0]) {
      this.trackVoiceCleanup(createdOscs[0], nodes, t, t + 1.9);
    }
  }
}
