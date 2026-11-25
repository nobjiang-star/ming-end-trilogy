import {
  SOLDIER_FLOAT_STRIDE,
  decodeAlive,
  decodeAnimIndex,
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

export interface AudioManifest {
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

const MAX_TRANSIENT_VOICES = 44;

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

export class BattleSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterCompressor: DynamicsCompressorNode | null = null;
  private sfxDryBus: GainNode | null = null;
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
  private blackPowderCurve: Float32Array<ArrayBuffer> | null = null;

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
  private cavBedGain: GainNode | null = null;
  private cavLfoOsc: OscillatorNode | null = null;
  private cavLfoDepth: GainNode | null = null;
  private marchBedGain: GainNode | null = null;
  private marchLfoOsc: OscillatorNode | null = null;
  private crowdVoiceBedGain: GainNode | null = null;
  private crowdVoiceFilterLo: BiquadFilterNode | null = null;
  private crowdVoiceFilterHi: BiquadFilterNode | null = null;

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
  private pausedDuckActive = false;
  private eventDuckRatio = 1.0;
  private eventDuckRestoreTimer: number | null = null;
  private voiceDuckRatio = 1.0;
  private voiceDuckRestoreTimer: number | null = null;
  private activeVoices = 0;

  constructor() {
    this.voiceDirector = new VoiceDirector((req) => this.playVoiceTrigger(req));
  }

  public resetTransientVoices(): void {
    this.voiceDirector.reset();
    this.lastPlayed.clear();
  }

  private readonly lastPlayed = new Map<string, number>();
  private readonly minIntervalMs: Record<string, number> = {
    matchlock_volley: 135,
    arrow_volley: 140,
    melee_clash: 150,
    cavalry_charge: 280,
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
        const dSq =
          (sx - this.listenerX) * (sx - this.listenerX) +
          (sz - this.listenerZ) * (sz - this.listenerZ);
        if (dSq > 6400) continue; // > 80m 以外单兵不计入本地混战音床
        const dist = Math.sqrt(dSq);
        const w = 1 - dist / 80;
        const animIdx = decodeAnimIndex(fl);
        if (animIdx === 3) meleeCount += w;
        if (dist <= 60 && (animIdx === 3 || animIdx === 5 || animIdx === 7 || animIdx === 10)) {
          crowdVoiceWeight += 1 - dist / 60;
        }
        if ((animIdx === 1 || animIdx === 7 || animIdx === 8) && isInRiverFord(sx, sz)) {
          fordWaders += w;
        }
      }
    } else if (state.soldiers) {
      const soldiers = state.soldiers;
      for (let i = 0; i < soldiers.length; i++) {
        const s = soldiers[i];
        if (!s.alive) continue;
        const dSq =
          (s.x - this.listenerX) * (s.x - this.listenerX) +
          (s.z - this.listenerZ) * (s.z - this.listenerZ);
        if (dSq > 6400) continue; // > 80m 以外单兵不计入本地混战音床
        const dist = Math.sqrt(dSq);
        const w = 1 - dist / 80;
        if (s.inMelee) meleeCount += w;
        if (dist <= 60 && (s.inMelee || s.speedRatio > 0.4)) {
          crowdVoiceWeight += 1 - dist / 60;
        }
        if (s.inFord && s.speedRatio > 0.15) fordWaders += w;
      }
    }

    let cavMoveWeight = 0;
    let cavFastSpeed = false;
    let infMarchWeight = 0;
    const squads = state.squads;
    for (let i = 0; i < squads.length; i++) {
      const sq = squads[i];
      if (sq.evacuated || sq.aliveCount <= 0) continue;
      const dist = Math.hypot(sq.centerX - this.listenerX, sq.centerZ - this.listenerZ);
      if (dist > 95) continue;
      const prox = (1 - dist / 95) * clamp(sq.aliveCount / 28, 0.25, 1.15);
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
      const meleeIntensity = paused ? 0 : clamp(meleeCount / 26, 0, 1);
      this.meleeBedGain.gain.setTargetAtTime(
        Math.max(0.0001, meleeIntensity * 0.13 * (0.45 + 0.55 * zoomFactor)),
        now,
        0.18,
      );
      this.meleeFilter.frequency.setTargetAtTime(750 + meleeIntensity * 950, now, 0.2);
    }

    if (this.cavBedGain && this.cavLfoOsc && this.cavLfoDepth) {
      const cavLevel = paused ? 0 : clamp(cavMoveWeight * 0.052, 0, 0.13) * zoomFactor;
      this.cavBedGain.gain.setTargetAtTime(Math.max(0.0001, cavLevel), now, 0.16);
      this.cavLfoOsc.frequency.setTargetAtTime(cavFastSpeed ? 6.4 : 4.5, now, 0.2);
      this.cavLfoDepth.gain.setTargetAtTime(cavLevel * 0.65, now, 0.16);
    }

    if (this.marchBedGain && this.marchLfoOsc) {
      const marchLevel = paused ? 0 : clamp(infMarchWeight * 0.022, 0, 0.068) * zoomFactor;
      this.marchBedGain.gain.setTargetAtTime(Math.max(0.0001, marchLevel), now, 0.18);
      this.marchLfoOsc.frequency.setTargetAtTime(1.85, now, 0.2);
    }

    // 6. 第六层连续动态人声嘈杂与远景喊杀噪床（0 人静音 -48dB -> 180+ 人混战 ~-15dB）
    if (this.crowdVoiceBedGain && this.crowdVoiceFilterLo && this.crowdVoiceFilterHi) {
      const crowdNorm = paused ? 0 : clamp(crowdVoiceWeight / 180, 0, 1);
      const targetCrowd =
        crowdNorm <= 0.01 ? 0.0001 : (0.004 + crowdNorm * 0.145) * (0.55 + 0.45 * zoomFactor);
      this.crowdVoiceBedGain.gain.setTargetAtTime(clamp(targetCrowd, 0.0001, 0.16), now, 0.24);
      this.crowdVoiceFilterLo.frequency.setTargetAtTime(340 + crowdNorm * 140, now, 0.25);
      this.crowdVoiceFilterHi.frequency.setTargetAtTime(820 + crowdNorm * 380, now, 0.25);
    }

    // L3 近景随机单兵散喊与受击痛呼抽样（零额外 Worker 通信）
    if (renderBuffer && !this.muted && this.ctx.state === 'running') {
      this.voiceDirector.sampleCloseBarks(
        renderBuffer,
        state.squads,
        this.listenerX,
        this.listenerZ,
        performance.now(),
        paused,
      );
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
          this.playOrderChanged(ev.x, ev.z, ev.orderState);
          break;
        case 'command_issued':
          this.playCommandSound(ev.x, ev.z, ev.command);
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
    this.voiceCompressor?.disconnect();
    this.voiceBus?.disconnect();
    this.reverbWetBus?.disconnect();
    this.musicBus?.disconnect();
    this.bedDuckGain?.disconnect();
    this.masterGain = null;
    this.masterCompressor = null;
    this.sfxDryBus = null;
    this.valleyReverb = null;
    this.reverbWetBus = null;
    this.bedBus = null;
    this.bedDuckGain = null;
    this.musicBus = null;
    this.musicDuckGain = null;
    this.voiceCompressor = null;
    this.voiceBus = null;
    this.crowdVoiceBedGain = null;
    this.crowdVoiceFilterLo = null;
    this.crowdVoiceFilterHi = null;
    this.uiBus = null;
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

    // 总控母线 -> 防爆音压限器 -> 输出
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 16;
    comp.ratio.value = 4.2;
    comp.attack.value = 0.004;
    comp.release.value = 0.22;
    comp.connect(ctx.destination);
    this.masterCompressor = comp;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : this.volume;
    master.connect(comp);
    this.masterGain = master;

    const sfxDry = ctx.createGain();
    sfxDry.gain.value = 1.0;
    sfxDry.connect(master);
    this.sfxDryBus = sfxDry;

    // 2.2s 辽东寒谷卷积混响母线（带高低切防低频浑浊）
    const reverb = ctx.createConvolver();
    reverb.buffer = buildValleyImpulseBuffer(ctx, 2.2);
    const revHp = ctx.createBiquadFilter();
    revHp.type = 'highpass';
    revHp.frequency.value = 95;
    const revLp = ctx.createBiquadFilter();
    revLp.type = 'lowpass';
    revLp.frequency.value = 2650;
    const revWet = ctx.createGain();
    revWet.gain.value = 0.34;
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
    bedBus.gain.value = 0.92;
    bedBus.connect(bedDuck);
    this.bedBus = bedBus;

    const musicBus = ctx.createGain();
    musicBus.gain.value = 0.36;
    musicBus.connect(master);
    this.musicBus = musicBus;

    const musicDuck = ctx.createGain();
    musicDuck.gain.value = this.pausedDuckActive ? 0.35 : 1.0;
    musicDuck.connect(musicBus);
    this.musicDuckGain = musicDuck;

    // 独立 voiceBus -> 语音专用压限器 -> masterGain（保障三层军令/齐吼/散喊动态不爆）
    const voiceBus = ctx.createGain();
    voiceBus.gain.value = 0.92;
    voiceBus.connect(master);
    this.voiceBus = voiceBus;

    const voiceComp = ctx.createDynamicsCompressor();
    voiceComp.threshold.value = -12;
    voiceComp.knee.value = 14;
    voiceComp.ratio.value = 4.5;
    voiceComp.attack.value = 0.005;
    voiceComp.release.value = 0.18;
    voiceComp.connect(voiceBus);
    this.voiceCompressor = voiceComp;

    const uiBus = ctx.createGain();
    uiBus.gain.value = 0.78;
    uiBus.connect(master);
    this.uiBus = uiBus;

    this.sharedNoise = buildSharedNoiseBuffer(ctx, 4.0);
    this.blackPowderCurve = buildBlackPowderCurve(1024);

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

    const tasks: Promise<void>[] = [];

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

  private async fetchDecodeAudio(url: string): Promise<AudioBuffer | null> {
    const ctx = this.ctx;
    if (!ctx || this.disposed) return null;
    try {
      const res = await fetch(url);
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

    // 3. 近战厮杀声潮与兵刃交错远景音床
    const meleeSrc = ctx.createBufferSource();
    meleeSrc.buffer = this.sharedNoise;
    meleeSrc.loop = true;
    meleeSrc.loopStart = 2.1;
    const meleeBp = ctx.createBiquadFilter();
    meleeBp.type = 'bandpass';
    meleeBp.frequency.setValueAtTime(920, now);
    meleeBp.Q.value = 1.4;
    const meleeG = ctx.createGain();
    meleeG.gain.setValueAtTime(0.0001, now);
    meleeSrc.connect(meleeBp);
    meleeBp.connect(meleeG);
    meleeG.connect(this.bedBus);
    if (this.valleyReverb) meleeG.connect(this.valleyReverb);
    meleeSrc.start(now);
    this.meleeFilter = meleeBp;
    this.meleeBedGain = meleeG;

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
    const combinedMusic = pausedTarget * this.eventDuckRatio * this.voiceDuckRatio;
    if (this.musicDuckGain) {
      this.musicDuckGain.gain.setTargetAtTime(combinedMusic, now, timeConstant);
    }
    if (this.bedDuckGain) {
      this.bedDuckGain.gain.setTargetAtTime(this.voiceDuckRatio, now, timeConstant);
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

    const baseLayerGain = req.layer === 1 ? 0.42 : req.layer === 2 ? 0.34 : 0.24;
    const distAtten =
      req.layer === 1
        ? 1.0
        : req.layer === 3
          ? Math.pow(Math.max(0, 1 - dist / 46), 1.35)
          : Math.pow(Math.max(0, 1 - dist / 150), 1.3);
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

    // 零 404 程序化拟声兜底：严格不合成机器人腔调假词音素，仅模拟胸腔气浪与军喊质感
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

    const isPain = req.clipKey === 'pain_grunt';
    const isBark = req.clipKey === 'melee_bark';
    const isJin = req.faction === 'laterjin';
    const rate = req.playbackRate;

    if (isPain || isBark) {
      const dur = (isPain ? 0.14 : 0.21) / rate;
      const thump = ctx.createOscillator();
      thump.type = 'triangle';
      const baseF = (isPain ? 112 : isJin ? 132 : 148) * rate;
      thump.frequency.setValueAtTime(baseF, startAt);
      thump.frequency.exponentialRampToValueAtTime(baseF * 0.46, startAt + dur);
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(0.001, startAt);
      tg.gain.linearRampToValueAtTime(isPain ? 0.34 : 0.42, startAt + 0.012);
      tg.gain.exponentialRampToValueAtTime(0.0008, startAt + dur);
      thump.connect(tg);
      tg.connect(dest);

      const exhale = ctx.createBufferSource();
      exhale.buffer = this.sharedNoise;
      exhale.playbackRate.setValueAtTime(rate, startAt);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime((isPain ? 420 : isJin ? 640 : 720) * rate, startAt);
      bp.Q.value = isPain ? 1.8 : 2.3;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, startAt);
      ng.gain.linearRampToValueAtTime(isPain ? 0.3 : 0.38, startAt + 0.018);
      ng.gain.exponentialRampToValueAtTime(0.0008, startAt + dur + 0.03);
      exhale.connect(bp);
      bp.connect(ng);
      ng.connect(dest);

      exhale.start(startAt, (req.variantIdx * 0.55) % 2.5);
      exhale.stop(startAt + dur + 0.04);
      this.trackVoiceCleanup(
        thump,
        [thump, tg, exhale, bp, ng, ...chainNodes],
        startAt,
        startAt + dur + 0.05,
      );
      return;
    }

    // L1 军令 / L2 方阵齐喊：胸腔共鸣低频号气 + 节拍性呼喝气浪（非机械合成器人声）
    const syllables = req.layer === 1 ? 2 : 1;
    const totalDur = Math.min(0.65, req.durationSec * 0.55);
    const chest = ctx.createOscillator();
    chest.type = 'sawtooth';
    const rootHz = (isJin ? 114 : 126) * rate;
    chest.frequency.setValueAtTime(rootHz * 0.96, startAt);
    chest.frequency.linearRampToValueAtTime(rootHz * 1.12, startAt + totalDur * 0.35);
    chest.frequency.exponentialRampToValueAtTime(rootHz * 0.78, startAt + totalDur);

    const chestLp = ctx.createBiquadFilter();
    chestLp.type = 'lowpass';
    chestLp.frequency.setValueAtTime(420, startAt);
    chestLp.Q.value = 1.6;

    const chestG = ctx.createGain();
    chestG.gain.setValueAtTime(0.001, startAt);
    for (let s = 0; s < syllables; s++) {
      const t0 = startAt + s * (totalDur * 0.48);
      chestG.gain.linearRampToValueAtTime(0.24, t0 + 0.035);
      chestG.gain.linearRampToValueAtTime(0.07, t0 + totalDur * 0.42);
    }
    chestG.gain.exponentialRampToValueAtTime(0.0008, startAt + totalDur);
    chest.connect(chestLp);
    chestLp.connect(chestG);
    chestG.connect(dest);

    const shout = ctx.createBufferSource();
    shout.buffer = this.sharedNoise;
    shout.playbackRate.setValueAtTime(rate, startAt);
    const sBp = ctx.createBiquadFilter();
    sBp.type = 'bandpass';
    sBp.frequency.setValueAtTime((isJin ? 560 : 660) * rate, startAt);
    sBp.Q.value = 1.75;
    const sG = ctx.createGain();
    sG.gain.setValueAtTime(0.001, startAt);
    sG.gain.linearRampToValueAtTime(0.36, startAt + 0.04);
    sG.gain.exponentialRampToValueAtTime(0.0008, startAt + totalDur + 0.04);
    shout.connect(sBp);
    sBp.connect(sG);
    sG.connect(dest);

    shout.start(startAt, (req.variantIdx * 0.7) % 2.4);
    shout.stop(startAt + totalDur + 0.05);
    this.trackVoiceCleanup(
      chest,
      [chest, chestLp, chestG, shout, sBp, sG, ...chainNodes],
      startAt,
      startAt + totalDur + 0.06,
    );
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
  ): SpatialChain | null {
    const ctx = this.ctx;
    if (!ctx || !this.sfxDryBus) return null;
    if (this.activeVoices >= MAX_TRANSIENT_VOICES) return null;

    const dx = worldX - this.listenerX;
    const dz = worldZ - this.listenerZ;
    const horizDist = Math.hypot(dx, dz);
    const effDist = Math.hypot(horizDist, this.listenerCamDist * 0.34);
    if (effDist > 195) return null;

    const norm = Math.max(0, 1 - effDist / 195);
    const atten = Math.pow(norm, 1.48) * baseGain;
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
      clamp(12000 - (effDist / 165) * 10600, 1150, 12000),
      now,
    );

    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(pan, now);

    const dryGain = ctx.createGain();
    dryGain.gain.setValueAtTime(atten, now);

    const wetGain = ctx.createGain();
    const wetRatio = clamp(reverbSendRatio + (effDist / 170) * 0.34, 0.14, 0.65);
    wetGain.gain.setValueAtTime(atten * wetRatio, now);

    input.connect(lowpass);
    lowpass.connect(panner);
    panner.connect(dryGain);
    dryGain.connect(this.sfxDryBus);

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

  /** 近战拼杀：非谐波 FM 刀枪剑戟金属交击 + 木杆楯牌沉重碰撞 */
  private playMeleeClash(ev: BattleEvent): void {
    if (this.tryPlayExternalSfx('melee', ev.x, ev.z, 0.65, 0.24)) return;
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const hits = Math.random() < 0.5 ? 2 : 3;

    for (let i = 0; i < hits; i++) {
      const t = now + i * 0.055 + Math.random() * 0.025;
      const out = this.createSpatialOut(ev.x, ev.z, i === 0 ? 0.34 : 0.24, t, 0.24);
      if (!out) continue;

      if (i % 2 === 0) {
        // FM 非谐波钢铁剑戟交鸣 (carrier + inharmonic ratio 1.414)
        const fCarrier = (840 + Math.random() * 680) * jitter(0.06);
        const mod = ctx.createOscillator();
        const modG = ctx.createGain();
        const car = ctx.createOscillator();
        const cg = ctx.createGain();

        mod.type = 'sine';
        mod.frequency.setValueAtTime(fCarrier * 1.414, t);
        modG.gain.setValueAtTime(fCarrier * 2.2, t);
        modG.gain.exponentialRampToValueAtTime(fCarrier * 0.25, t + 0.09);

        car.type = 'sine';
        car.frequency.setValueAtTime(fCarrier, t);
        cg.gain.setValueAtTime(0.001, t);
        cg.gain.linearRampToValueAtTime(0.28, t + 0.003);
        cg.gain.exponentialRampToValueAtTime(0.0008, t + 0.21);

        mod.connect(modG);
        modG.connect(car.frequency);
        car.connect(cg);
        cg.connect(out.input);

        mod.start(t);
        mod.stop(t + 0.22);
        car.start(t);
        this.scheduleSpatialCleanup(out, car, t + 0.22);
      } else {
        // 木质盾面与长枪杆猛撞
        const wood = ctx.createOscillator();
        const wg = ctx.createGain();
        wood.type = 'triangle';
        wood.frequency.setValueAtTime(320 * jitter(0.14), t);
        wood.frequency.exponentialRampToValueAtTime(92, t + 0.065);
        wg.gain.setValueAtTime(0.32, t);
        wg.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
        wood.connect(wg);
        wg.connect(out.input);
        wood.start(t);
        this.scheduleSpatialCleanup(out, wood, t + 0.085);
      }
    }
  }

  /** 骑兵冲锋：连串沉重踏地奔雷 + 号角催战 */
  private playCavalryCharge(ev: BattleEvent): void {
    if (this.tryPlayExternalSfx('cavalry', ev.x, ev.z, 0.72, 0.34)) return;
    const ctx = this.ctx;
    if (!ctx || !this.sharedNoise) return;
    const now = ctx.currentTime;

    for (let i = 0; i < 6; i++) {
      const t = now + i * 0.08 + Math.random() * 0.02;
      const out = this.createSpatialOut(ev.x, ev.z, 0.38 - i * 0.03, t, 0.22);
      if (!out) continue;

      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(102 * jitter(0.12), t);
      osc.frequency.exponentialRampToValueAtTime(38, t + 0.09);
      g.gain.setValueAtTime(0.42, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      osc.connect(g);
      g.connect(out.input);
      osc.start(t);
      this.scheduleSpatialCleanup(out, osc, t + 0.12);
    }

    if (Math.random() < 0.72) {
      this.playWarHorn(ev.x, ev.z, ev.faction === 'laterjin' ? 124 : 158, 0.56);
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

  private playOrderChanged(x: number, z: number, state?: OrderState): void {
    if (state === 'ROUTED') {
      this.playWarHorn(x, z, 114, 0.62);
    } else if (state === 'WAVERING') {
      this.playWarHorn(x, z, 134, 0.42);
    }
  }

  /** 补全全部 6 类战术指令音效：HOLD_FORMATION / MOVE / ATTACK / CHARGE / STOP / WITHDRAW */
  private playCommandSound(x: number, z: number, cmd?: SquadCommand): void {
    const ctx = this.ctx;
    if (!ctx || !cmd) return;
    const now = ctx.currentTime;
    const out = this.createSpatialOut(x, z, 0.46, now, 0.28);
    if (!out) return;

    this.duckMusic(0.58, 0.55, 0.9);

    switch (cmd) {
      case 'HOLD_FORMATION': {
        this.playDrumHit(out.input, now, 0.42, 82);
        this.playDrumHit(out.input, now + 0.11, 0.28, 72);
        this.scheduleSpatialChainTimeout(out, 0.55);
        break;
      }
      case 'MOVE': {
        this.playDrumHit(out.input, now, 0.36, 90);
        this.scheduleSpatialChainTimeout(out, 0.45);
        break;
      }
      case 'ATTACK': {
        if (!this.tryPlayExternalSfx('horn', x, z, 0.55, 0.34)) {
          this.playHornPhrase(out.input, now, [146.83, 220.0], 0.24, 0.28);
        }
        this.playDrumHit(out.input, now, 0.34, 96);
        this.scheduleSpatialChainTimeout(out, 0.85);
        break;
      }
      case 'CHARGE': {
        if (!this.tryPlayExternalSfx('horn', x, z, 0.65, 0.38)) {
          this.playHornPhrase(out.input, now, [138.59, 196.0, 233.08], 0.26, 0.3);
        }
        this.playDrumHit(out.input, now + 0.05, 0.42, 84);
        this.playDrumHit(out.input, now + 0.17, 0.38, 78);
        this.scheduleSpatialChainTimeout(out, 1.05);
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
    const out = this.createSpatialOut(x, z, 0.38, now, 0.42);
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
    formant.frequency.setValueAtTime(860, t);
    formant.Q.value = 3.1;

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
    osc.frequency.setValueAtTime(pitchHz * 1.55, t);
    osc.frequency.exponentialRampToValueAtTime(pitchHz * 0.45, t + 0.22);

    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.28);

    osc.connect(g);
    g.connect(dest);
    if (this.valleyReverb && dest === this.uiBus) {
      g.connect(this.valleyReverb);
    }
    this.trackVoiceCleanup(osc, [osc, g], t, t + 0.3);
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
