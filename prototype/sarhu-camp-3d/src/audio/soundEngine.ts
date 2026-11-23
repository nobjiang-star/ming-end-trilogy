import type { BattleEvent, OrderState, SquadCommand } from '../shared/contracts';

interface AmbienceNodes {
  windLowSrc: AudioBufferSourceNode;
  windHighSrc: AudioBufferSourceNode;
  windLowFilter: BiquadFilterNode;
  windHighFilter: BiquadFilterNode;
  lfoLow: OscillatorNode;
  lfoHigh: OscillatorNode;
  lfoGainLow: GainNode;
  lfoGainHigh: GainNode;
  ambienceGain: GainNode;
}

/**
 * 1619 萨尔浒山留营受攻 · 纯 Web Audio API 程序化空间战场音效引擎
 * 零外部音频文件依赖，开箱即响，支持距离衰减、立体声声像与总总线防削波压缩。
 */
export class BattleSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private ambience: AmbienceNodes | null = null;

  private muted = false;
  private volume = 0.78;
  private wantAmbience = false;
  private disposed = false;

  private listenerX = -16;
  private listenerZ = 14;

  /** 按事件类型节流，防止密集交战时同帧爆音或节点过载 */
  private readonly cooldowns = new Map<string, number>();
  private readonly minIntervalMs: Record<BattleEvent['type'], number> = {
    matchlock_volley: 110,
    arrow_volley: 120,
    melee_clash: 75,
    cavalry_charge: 650,
    soldier_down: 150,
    order_changed: 320,
    command_issued: 50,
    squad_evacuated: 240,
    report_added: 220,
  };

  private readonly handleAutoUnlock = (): void => {
    this.unlock();
  };

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', this.handleAutoUnlock, { passive: true });
      window.addEventListener('keydown', this.handleAutoUnlock, { passive: true });
    }
  }

  /** 首次用户交互解锁或恢复 AudioContext */
  public unlock(): void {
    if (this.disposed || typeof window === 'undefined') return;

    if (!this.ctx) {
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxCtor) return;

      const ctx = new AudioCtxCtor();
      this.ctx = ctx;

      const masterGain = ctx.createGain();
      masterGain.gain.value = this.muted ? 0 : this.volume;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 5.5;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.16;

      const sfxBus = ctx.createGain();
      sfxBus.gain.value = 0.95;

      sfxBus.connect(compressor);
      compressor.connect(masterGain);
      masterGain.connect(ctx.destination);

      this.masterGain = masterGain;
      this.compressor = compressor;
      this.sfxBus = sfxBus;

      this.whiteNoiseBuffer = this.createWhiteNoiseBuffer(ctx, 2.2);
      this.pinkNoiseBuffer = this.createPinkNoiseBuffer(ctx, 4.0);

      if (this.wantAmbience) {
        this.bootAmbienceGraph();
      }
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {
        // 等待下一次手势触发
      });
    }

    if (this.ctx.state === 'running') {
      this.removeUnlockListeners();
      if (this.wantAmbience && !this.ambience) {
        this.bootAmbienceGraph();
      }
    }
  }

  /** 启动早春辽东山风与疏林风涛环境底噪 */
  public startAmbience(): void {
    if (this.disposed) return;
    this.wantAmbience = true;
    if (!this.ctx) {
      this.unlock();
    }
    if (this.ctx && !this.ambience) {
      this.bootAmbienceGraph();
    }
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    this.applyMasterVolume();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.applyMasterVolume();
  }

  public updateListener(camX: number, camZ: number): void {
    this.listenerX = camX;
    this.listenerZ = camZ;
  }

  public setWindIntensity(intensity: number): void {
    if (!this.ctx || !this.ambience) return;
    const t = Math.max(0, Math.min(1, intensity));
    const now = this.ctx.currentTime;
    this.ambience.ambienceGain.gain.setTargetAtTime(0.11 + t * 0.14, now, 0.25);
    this.ambience.windHighFilter.frequency.setTargetAtTime(880 + t * 520, now, 0.25);
  }

  /** 消费当帧战斗事件并合成分层空间音效 */
  public playEvents(events: BattleEvent[]): void {
    if (this.disposed || events.length === 0) return;

    // 交互命令事件顺手尝试解锁音频上下文
    if (!this.ctx || this.ctx.state === 'suspended') {
      const hasInteractive = events.some(
        (e) => e.type === 'command_issued' || e.type === 'report_added'
      );
      if (hasInteractive) {
        this.unlock();
      }
    }

    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;

    const nowMs = performance.now();
    let emittedThisFrame = 0;
    const maxPerFrame = 9;

    for (const ev of events) {
      if (emittedThisFrame >= maxPerFrame) break;

      const throttleKey =
        ev.type === 'command_issued'
          ? `${ev.type}:${ev.command ?? 'MOVE'}`
          : ev.type === 'order_changed'
            ? `${ev.type}:${ev.orderState ?? 'SHAKEN'}`
            : ev.type;

      const lastTime = this.cooldowns.get(throttleKey) ?? -Infinity;
      const minGap = this.minIntervalMs[ev.type] ?? 80;
      if (nowMs - lastTime < minGap) continue;

      this.cooldowns.set(throttleKey, nowMs);
      emittedThisFrame++;

      switch (ev.type) {
        case 'command_issued':
          this.playCommandSound(ev.command ?? 'MOVE', ev.x, ev.z);
          break;
        case 'matchlock_volley':
          this.playMatchlockVolley(ev.x, ev.z, ev.count ?? 5);
          break;
        case 'arrow_volley':
          this.playArrowVolley(ev.x, ev.z, ev.targetX, ev.targetZ, ev.count ?? 4);
          break;
        case 'melee_clash':
          this.playMeleeClash(ev.x, ev.z);
          break;
        case 'cavalry_charge':
          this.playCavalryCharge(ev.x, ev.z);
          break;
        case 'soldier_down':
          this.playSoldierDown(ev.x, ev.z);
          break;
        case 'order_changed':
          this.playOrderChanged(ev.orderState ?? 'SHAKEN', ev.x, ev.z, ev.faction === 'ming');
          break;
        case 'report_added':
          this.playReportClapper();
          break;
        case 'squad_evacuated':
          this.playEvacuatedHorn();
          break;
      }
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.removeUnlockListeners();
    this.cooldowns.clear();

    if (this.ambience) {
      try {
        this.ambience.windLowSrc.stop();
        this.ambience.windHighSrc.stop();
        this.ambience.lfoLow.stop();
        this.ambience.lfoHigh.stop();
      } catch {
        // 已停止则忽略
      }
      this.ambience.ambienceGain.disconnect();
      this.ambience = null;
    }

    if (this.ctx) {
      void this.ctx.close().catch(() => {
        // 忽略关闭异常
      });
      this.ctx = null;
    }

    this.masterGain = null;
    this.sfxBus = null;
    this.compressor = null;
    this.whiteNoiseBuffer = null;
    this.pinkNoiseBuffer = null;
  }

  // =========================================================================
  // 内部初始化与空间路由
  // =========================================================================

  private removeUnlockListeners(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerdown', this.handleAutoUnlock);
      window.removeEventListener('keydown', this.handleAutoUnlock);
    }
  }

  private applyMasterVolume(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const target = this.muted ? 0 : this.volume;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(target, now + 0.035);
  }

  private bootAmbienceGraph(): void {
    if (!this.ctx || !this.compressor || !this.pinkNoiseBuffer || this.ambience) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const ambienceGain = ctx.createGain();
    ambienceGain.gain.setValueAtTime(0.0001, now);
    ambienceGain.gain.linearRampToValueAtTime(0.11, now + 1.8);
    ambienceGain.connect(this.compressor);

    // 低频山谷寒风层（150–320Hz 缓慢涌动）
    const windLowSrc = ctx.createBufferSource();
    windLowSrc.buffer = this.pinkNoiseBuffer;
    windLowSrc.loop = true;

    const windLowFilter = ctx.createBiquadFilter();
    windLowFilter.type = 'bandpass';
    windLowFilter.frequency.value = 215;
    windLowFilter.Q.value = 1.6;

    const windLowLevel = ctx.createGain();
    windLowLevel.gain.value = 0.72;

    const lfoLow = ctx.createOscillator();
    lfoLow.type = 'sine';
    lfoLow.frequency.value = 0.11;
    const lfoGainLow = ctx.createGain();
    lfoGainLow.gain.value = 78;
    lfoLow.connect(lfoGainLow);
    lfoGainLow.connect(windLowFilter.frequency);

    windLowSrc.connect(windLowFilter);
    windLowFilter.connect(windLowLevel);
    windLowLevel.connect(ambienceGain);

    // 中高频枯枝林涛层（680–1250Hz 异步轻啸）
    const windHighSrc = ctx.createBufferSource();
    windHighSrc.buffer = this.pinkNoiseBuffer;
    windHighSrc.loop = true;
    windHighSrc.playbackRate.value = 1.13;

    const windHighFilter = ctx.createBiquadFilter();
    windHighFilter.type = 'bandpass';
    windHighFilter.frequency.value = 880;
    windHighFilter.Q.value = 2.4;

    const windHighSoftener = ctx.createBiquadFilter();
    windHighSoftener.type = 'lowpass';
    windHighSoftener.frequency.value = 1650;

    const windHighLevel = ctx.createGain();
    windHighLevel.gain.value = 0.24;

    const lfoHigh = ctx.createOscillator();
    lfoHigh.type = 'sine';
    lfoHigh.frequency.value = 0.19;
    const lfoGainHigh = ctx.createGain();
    lfoGainHigh.gain.value = 240;
    lfoHigh.connect(lfoGainHigh);
    lfoGainHigh.connect(windHighFilter.frequency);

    windHighSrc.connect(windHighFilter);
    windHighFilter.connect(windHighSoftener);
    windHighSoftener.connect(windHighLevel);
    windHighLevel.connect(ambienceGain);

    windLowSrc.start(now);
    windHighSrc.start(now + 0.35);
    lfoLow.start(now);
    lfoHigh.start(now);

    this.ambience = {
      windLowSrc,
      windHighSrc,
      windLowFilter,
      windHighFilter,
      lfoLow,
      lfoHigh,
      lfoGainLow,
      lfoGainHigh,
      ambienceGain,
    };
  }

  /**
   * 按世界坐标 (x, z) 计算相对相机焦点的距离衰减与立体声声像
   * 返回已连接到 sfxBus 的空间入点节点及有效衰减系数
   */
  private createSpatialOut(
    x: number,
    z: number,
    baseGain: number,
    spatialWeight = 1
  ): { input: GainNode; attenuation: number } | null {
    if (!this.ctx || !this.sfxBus) return null;

    const dx = x - this.listenerX;
    const dz = z - this.listenerZ;
    const dist = Math.hypot(dx, dz);

    // 柔和反比距离衰减（保证远处交火仍可隐约感知，近处不刺耳）
    const rawAtten = 1 / (1 + Math.pow(dist / 40, 1.45));
    const attenuation = 1 * (1 - spatialWeight) + rawAtten * spatialWeight;
    if (attenuation < 0.045) return null;

    const gain = this.ctx.createGain();
    gain.gain.value = baseGain * attenuation;

    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      const pan = Math.max(-0.88, Math.min(0.88, (dx / 52) * spatialWeight));
      panner.pan.value = pan;
      gain.connect(panner);
      panner.connect(this.sfxBus);
    } else {
      gain.connect(this.sfxBus);
    }

    return { input: gain, attenuation };
  }

  private createWhiteNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Paul Kellet 粉红噪声滤波器近似
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.085;
      b6 = white * 0.115926;
    }
    return buffer;
  }

  // =========================================================================
  // 1. 明军军令：牛皮战鼓（行军/守阵/止步）与鸣金收兵铜锣（撤离）
  // =========================================================================

  private playCommandSound(cmd: SquadCommand, x: number, z: number): void {
    if (!this.ctx) return;
    // 军令音效偏重前景反馈（spatialWeight = 0.25）
    const out = this.createSpatialOut(x, z, 0.95, 0.25);
    if (!out) return;
    const now = this.ctx.currentTime;

    switch (cmd) {
      case 'HOLD_FORMATION':
        // 庄重双响牛皮大鼓「咚——咚！」
        this.triggerWarDrum(out.input, now, 76, 42, 0.55, 0.72);
        this.triggerWarDrum(out.input, now + 0.165, 68, 38, 0.72, 0.9);
        break;
      case 'MOVE':
        // 干脆行军鼓（前轻后重）
        this.triggerWarDrum(out.input, now, 92, 52, 0.38, 0.45);
        this.triggerWarDrum(out.input, now + 0.105, 82, 46, 0.52, 0.65);
        break;
      case 'STOP':
        // 短促阻尼止步鼓 + 木梆定音
        this.triggerWarDrum(out.input, now, 102, 62, 0.24, 0.55);
        this.triggerWoodBlock(out.input, now + 0.025, 680, 0.07, 0.22);
        break;
      case 'WITHDRAW':
        // 鸣金收兵：青铜大锣长共鸣（高辨识度撤离信号）
        this.triggerRetreatGong(out.input, now, 0.68);
        break;
    }
  }

  private playCavalryCharge(x: number, z: number): void {
    if (!this.ctx) return;
    const out = this.createSpatialOut(x, z, 0.72, 0.85);
    if (!out) return;
    const now = this.ctx.currentTime;
    for (let h = 0; h < 4; h++) {
      this.triggerWarDrum(out.input, now + h * 0.085, 115 - h * 6, 56, 0.11, 0.35);
    }
    const horn = this.ctx.createOscillator();
    horn.type = 'sawtooth';
    horn.frequency.setValueAtTime(146, now);
    horn.frequency.linearRampToValueAtTime(164, now + 0.18);
    horn.frequency.exponentialRampToValueAtTime(138, now + 0.55);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 540;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.58);
    horn.connect(lp);
    lp.connect(g);
    g.connect(out.input);
    horn.start(now);
    horn.stop(now + 0.62);
  }

  private triggerWarDrum(
    dest: AudioNode,
    startTime: number,
    startFreq: number,
    endFreq: number,
    decaySec: number,
    level: number
  ): void {
    if (!this.ctx || !this.whiteNoiseBuffer) return;
    const ctx = this.ctx;

    // 鼓腔基频体
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, startTime);
    osc.frequency.exponentialRampToValueAtTime(endFreq, startTime + 0.12);
    osc.frequency.exponentialRampToValueAtTime(endFreq * 0.88, startTime + decaySec);

    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(0.0001, startTime);
    oscGain.gain.linearRampToValueAtTime(level, startTime + 0.007);
    oscGain.gain.exponentialRampToValueAtTime(0.0008, startTime + decaySec);

    // 牛皮鼓面二次谐波温厚感
    const overtone = ctx.createOscillator();
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(startFreq * 1.56, startTime);
    overtone.frequency.exponentialRampToValueAtTime(endFreq * 1.4, startTime + 0.14);

    const overGain = ctx.createGain();
    overGain.gain.setValueAtTime(0.0001, startTime);
    overGain.gain.linearRampToValueAtTime(level * 0.34, startTime + 0.005);
    overGain.gain.exponentialRampToValueAtTime(0.0008, startTime + decaySec * 0.55);

    // 鼓槌敲击牛皮瞬态
    const hitSrc = ctx.createBufferSource();
    hitSrc.buffer = this.whiteNoiseBuffer;
    const hitFilter = ctx.createBiquadFilter();
    hitFilter.type = 'bandpass';
    hitFilter.frequency.value = 340;
    hitFilter.Q.value = 1.2;

    const hitGain = ctx.createGain();
    hitGain.gain.setValueAtTime(0.0001, startTime);
    hitGain.gain.linearRampToValueAtTime(level * 0.55, startTime + 0.003);
    hitGain.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.065);

    osc.connect(oscGain);
    oscGain.connect(dest);
    overtone.connect(overGain);
    overGain.connect(dest);
    hitSrc.connect(hitFilter);
    hitFilter.connect(hitGain);
    hitGain.connect(dest);

    osc.start(startTime);
    osc.stop(startTime + decaySec + 0.04);
    overtone.start(startTime);
    overtone.stop(startTime + decaySec * 0.6 + 0.04);
    hitSrc.start(startTime);
    hitSrc.stop(startTime + 0.09);
  }

  private triggerRetreatGong(dest: AudioNode, startTime: number, level: number): void {
    if (!this.ctx || !this.whiteNoiseBuffer) return;
    const ctx = this.ctx;

    // 铜锣非谐波金属泛音簇（略带拍频颤动）
    const partials: Array<{ freq: number; amp: number; dur: number; type: OscillatorType }> = [
      { freq: 238, amp: 0.42, dur: 1.95, type: 'sine' },
      { freq: 243, amp: 0.25, dur: 1.85, type: 'sine' },
      { freq: 366, amp: 0.34, dur: 1.55, type: 'triangle' },
      { freq: 522, amp: 0.26, dur: 1.25, type: 'sine' },
      { freq: 708, amp: 0.18, dur: 0.95, type: 'sine' },
      { freq: 986, amp: 0.12, dur: 0.68, type: 'sine' },
      { freq: 1345, amp: 0.08, dur: 0.44, type: 'sine' },
    ];

    const gongBus = ctx.createGain();
    gongBus.gain.value = level;

    const shimmerFilter = ctx.createBiquadFilter();
    shimmerFilter.type = 'lowpass';
    shimmerFilter.frequency.setValueAtTime(3400, startTime);
    shimmerFilter.frequency.exponentialRampToValueAtTime(920, startTime + 1.85);

    gongBus.connect(shimmerFilter);
    shimmerFilter.connect(dest);

    for (const p of partials) {
      const osc = ctx.createOscillator();
      osc.type = p.type;
      osc.frequency.setValueAtTime(p.freq * 1.012, startTime);
      osc.frequency.exponentialRampToValueAtTime(p.freq, startTime + 0.14);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, startTime);
      g.gain.linearRampToValueAtTime(p.amp, startTime + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0008, startTime + p.dur);

      osc.connect(g);
      g.connect(gongBus);
      osc.start(startTime);
      osc.stop(startTime + p.dur + 0.05);
    }

    // 铜槌击锣初始金属爆闪噪声
    const strike = ctx.createBufferSource();
    strike.buffer = this.whiteNoiseBuffer;
    const strikeFilter = ctx.createBiquadFilter();
    strikeFilter.type = 'bandpass';
    strikeFilter.frequency.value = 1480;
    strikeFilter.Q.value = 2.2;

    const strikeGain = ctx.createGain();
    strikeGain.gain.setValueAtTime(0.0001, startTime);
    strikeGain.gain.linearRampToValueAtTime(0.45, startTime + 0.004);
    strikeGain.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.18);

    strike.connect(strikeFilter);
    strikeFilter.connect(strikeGain);
    strikeGain.connect(gongBus);
    strike.start(startTime);
    strike.stop(startTime + 0.22);
  }

  // =========================================================================
  // 2. 明军火绳枪齐射：4–6 声错峰黑火药爆裂 + 低频闷响 + 山谷延迟回声
  // =========================================================================

  private playMatchlockVolley(x: number, z: number, rawCount: number): void {
    if (!this.ctx || !this.whiteNoiseBuffer) return;
    const out = this.createSpatialOut(x, z, 0.92, 0.92);
    if (!out) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const shots = Math.max(4, Math.min(6, Math.round(rawCount)));

    for (let i = 0; i < shots; i++) {
      // 0–140ms 自然错峰齐射节奏
      const offset = (i / Math.max(1, shots - 1)) * 0.115 + Math.random() * 0.025;
      const t = now + offset;
      const perShotScale = 0.65 / Math.sqrt(shots);

      // (a) 黑火药爆裂瞬态（中高频冲击噪声）
      const crack = ctx.createBufferSource();
      crack.buffer = this.whiteNoiseBuffer;
      const crackFilter = ctx.createBiquadFilter();
      crackFilter.type = 'bandpass';
      crackFilter.frequency.value = 1350 + Math.random() * 950;
      crackFilter.Q.value = 0.85;

      const crackGain = ctx.createGain();
      crackGain.gain.setValueAtTime(0.0001, t);
      crackGain.gain.linearRampToValueAtTime(perShotScale * 1.15, t + 0.004);
      crackGain.gain.exponentialRampToValueAtTime(0.0008, t + 0.095 + Math.random() * 0.04);

      crack.connect(crackFilter);
      crackFilter.connect(crackGain);
      crackGain.connect(out.input);
      crack.start(t, Math.random() * 0.5);
      crack.stop(t + 0.16);

      // (b) 低频胸腔闷响（火药膛压轰鸣）
      const boom = ctx.createOscillator();
      boom.type = 'sine';
      boom.frequency.setValueAtTime(118 + Math.random() * 22, t);
      boom.frequency.exponentialRampToValueAtTime(34, t + 0.14);

      const boomGain = ctx.createGain();
      boomGain.gain.setValueAtTime(0.0001, t);
      boomGain.gain.linearRampToValueAtTime(perShotScale * 0.95, t + 0.006);
      boomGain.gain.exponentialRampToValueAtTime(0.0008, t + 0.19);

      boom.connect(boomGain);
      boomGain.connect(out.input);
      boom.start(t);
      boom.stop(t + 0.22);

      // (c) 硝烟尾音嘶鸣
      const tail = ctx.createBufferSource();
      tail.buffer = this.whiteNoiseBuffer;
      const tailFilter = ctx.createBiquadFilter();
      tailFilter.type = 'lowpass';
      tailFilter.frequency.setValueAtTime(1900, t + 0.02);
      tailFilter.frequency.exponentialRampToValueAtTime(340, t + 0.28);

      const tailGain = ctx.createGain();
      tailGain.gain.setValueAtTime(0.0001, t + 0.01);
      tailGain.gain.linearRampToValueAtTime(perShotScale * 0.36, t + 0.035);
      tailGain.gain.exponentialRampToValueAtTime(0.0008, t + 0.31);

      tail.connect(tailFilter);
      tailFilter.connect(tailGain);
      tailGain.connect(out.input);
      tail.start(t + 0.01, Math.random() * 0.6);
      tail.stop(t + 0.34);
    }

    // (d) 萨尔浒山坡谷地低通回声（230ms 与 410ms 两层远山回荡）
    const echoDelays = [0.23, 0.42];
    const echoAmps = [0.26, 0.12];
    for (let e = 0; e < echoDelays.length; e++) {
      const et = now + echoDelays[e];
      const echoSrc = ctx.createBufferSource();
      echoSrc.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;
      const echoFilter = ctx.createBiquadFilter();
      echoFilter.type = 'lowpass';
      echoFilter.frequency.value = 680 - e * 180;

      const echoGain = ctx.createGain();
      echoGain.gain.setValueAtTime(0.0001, et);
      echoGain.gain.linearRampToValueAtTime(echoAmps[e], et + 0.045);
      echoGain.gain.exponentialRampToValueAtTime(0.0008, et + 0.46 + e * 0.16);

      echoSrc.connect(echoFilter);
      echoFilter.connect(echoGain);
      echoGain.connect(out.input);
      echoSrc.start(et, Math.random() * 0.8);
      echoSrc.stop(et + 0.68);
    }
  }

  // =========================================================================
  // 3. 后金弓弦与箭雨破空呼啸 + 钉入木栅/土坡闷响
  // =========================================================================

  private playArrowVolley(
    x: number,
    z: number,
    targetX?: number,
    targetZ?: number,
    rawCount = 4
  ): void {
    if (!this.ctx || !this.whiteNoiseBuffer) return;

    const midX = targetX !== undefined ? (x + targetX) * 0.5 : x;
    const midZ = targetZ !== undefined ? (z + targetZ) * 0.5 : z;
    const flightOut = this.createSpatialOut(midX, midZ, 0.72, 0.9);
    if (!flightOut) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const arrows = Math.max(3, Math.min(5, Math.round(rawCount)));

    // 弓弦轻震起音
    const twang = ctx.createOscillator();
    twang.type = 'triangle';
    twang.frequency.setValueAtTime(175 + Math.random() * 25, now);
    twang.frequency.exponentialRampToValueAtTime(108, now + 0.075);
    const twangGain = ctx.createGain();
    twangGain.gain.setValueAtTime(0.0001, now);
    twangGain.gain.linearRampToValueAtTime(0.18, now + 0.004);
    twangGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.085);
    twang.connect(twangGain);
    twangGain.connect(flightOut.input);
    twang.start(now);
    twang.stop(now + 0.1);

    // 多支箭簇高频破空呼啸扫频
    for (let i = 0; i < arrows; i++) {
      const offset = i * 0.032 + Math.random() * 0.028;
      const t = now + offset;
      const dur = 0.18 + Math.random() * 0.08;

      const whoosh = ctx.createBufferSource();
      whoosh.buffer = this.whiteNoiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 5.2;
      bp.frequency.setValueAtTime(2550 + Math.random() * 650, t);
      bp.frequency.exponentialRampToValueAtTime(760 + Math.random() * 200, t + dur);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.24 / Math.sqrt(arrows), t + dur * 0.28);
      g.gain.exponentialRampToValueAtTime(0.0008, t + dur);

      whoosh.connect(bp);
      bp.connect(g);
      g.connect(flightOut.input);
      whoosh.start(t, Math.random() * 0.7);
      whoosh.stop(t + dur + 0.03);
    }

    // 落点钉入木栅 / 枯土闷响
    const impactOut = this.createSpatialOut(
      targetX ?? x,
      targetZ ?? z,
      0.56,
      0.92
    );
    if (impactOut) {
      const hits = Math.min(3, arrows);
      for (let i = 0; i < hits; i++) {
        const it = now + 0.17 + i * 0.045 + Math.random() * 0.03;

        const thudOsc = ctx.createOscillator();
        thudOsc.type = 'sine';
        thudOsc.frequency.setValueAtTime(145 + Math.random() * 30, it);
        thudOsc.frequency.exponentialRampToValueAtTime(58, it + 0.055);
        const thudGain = ctx.createGain();
        thudGain.gain.setValueAtTime(0.0001, it);
        thudGain.gain.linearRampToValueAtTime(0.26, it + 0.003);
        thudGain.gain.exponentialRampToValueAtTime(0.0008, it + 0.065);
        thudOsc.connect(thudGain);
        thudGain.connect(impactOut.input);
        thudOsc.start(it);
        thudOsc.stop(it + 0.08);

        const woodNoise = ctx.createBufferSource();
        woodNoise.buffer = this.whiteNoiseBuffer;
        const woodFilter = ctx.createBiquadFilter();
        woodFilter.type = 'bandpass';
        woodFilter.frequency.value = 460 + Math.random() * 180;
        woodFilter.Q.value = 2.4;
        const woodGain = ctx.createGain();
        woodGain.gain.setValueAtTime(0.0001, it);
        woodGain.gain.linearRampToValueAtTime(0.22, it + 0.002);
        woodGain.gain.exponentialRampToValueAtTime(0.0008, it + 0.045);

        woodNoise.connect(woodFilter);
        woodFilter.connect(woodGain);
        woodGain.connect(impactOut.input);
        woodNoise.start(it, Math.random() * 0.5);
        woodNoise.stop(it + 0.06);
      }
    }
  }

  // =========================================================================
  // 4. 长兵近战金铁交击与木杆磕碰
  // =========================================================================

  private playMeleeClash(x: number, z: number): void {
    if (!this.ctx || !this.whiteNoiseBuffer) return;
    const out = this.createSpatialOut(x, z, 0.5, 0.95);
    if (!out) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const jitter = 0.9 + Math.random() * 0.22;

    // 短促不谐金属泛音簇（长枪矛头与腰刀交击）
    const metalFreqs = [1780 * jitter, 2690 * jitter, 3940 * jitter];
    for (let i = 0; i < metalFreqs.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(metalFreqs[i], now);
      osc.frequency.exponentialRampToValueAtTime(metalFreqs[i] * 0.96, now + 0.13);

      const g = ctx.createGain();
      const peak = (0.17 - i * 0.04) * (0.85 + Math.random() * 0.3);
      const dur = 0.09 + (2 - i) * 0.035;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0008, now + dur);

      osc.connect(g);
      g.connect(out.input);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }

    // 枪杆磕碰木声
    const clack = ctx.createBufferSource();
    clack.buffer = this.whiteNoiseBuffer;
    const clackFilter = ctx.createBiquadFilter();
    clackFilter.type = 'bandpass';
    clackFilter.frequency.value = 520 + Math.random() * 240;
    clackFilter.Q.value = 2.0;

    const clackGain = ctx.createGain();
    clackGain.gain.setValueAtTime(0.0001, now);
    clackGain.gain.linearRampToValueAtTime(0.24, now + 0.003);
    clackGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.042);

    clack.connect(clackFilter);
    clackFilter.connect(clackGain);
    clackGain.connect(out.input);
    clack.start(now, Math.random() * 0.6);
    clack.stop(now + 0.06);
  }

  private playSoldierDown(x: number, z: number): void {
    if (!this.ctx || !this.whiteNoiseBuffer) return;
    const out = this.createSpatialOut(x, z, 0.28, 0.95);
    if (!out) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;

    const noise = ctx.createBufferSource();
    noise.buffer = this.whiteNoiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 260;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.32, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);

    noise.connect(lp);
    lp.connect(g);
    g.connect(out.input);
    noise.start(now, Math.random() * 0.4);
    noise.stop(now + 0.16);
  }

  // =========================================================================
  // 5. 士气动摇/溃散告警、竹简木梆战报提示、局部撤离成功号角
  // =========================================================================

  private playOrderChanged(
    orderState: OrderState,
    x: number,
    z: number,
    isMing: boolean
  ): void {
    if (!this.ctx) return;
    // 玩家所属明军士气变化更清晰
    const out = this.createSpatialOut(x, z, isMing ? 0.65 : 0.3, isMing ? 0.35 : 0.85);
    if (!out) return;

    const now = this.ctx.currentTime;
    if (orderState === 'ROUTED') {
      // 急促下行低沉号角告警（溃散）
      this.triggerHornNote(out.input, now, 258, 0.18, 0.34);
      this.triggerHornNote(out.input, now + 0.16, 196, 0.22, 0.38);
      this.triggerHornNote(out.input, now + 0.34, 152, 0.42, 0.42);
    } else if (orderState === 'WAVERING' || orderState === 'SHAKEN') {
      // 低沉双音警醒
      this.triggerHornNote(out.input, now, 215, 0.18, 0.24);
      this.triggerHornNote(out.input, now + 0.17, 184, 0.28, 0.28);
    } else {
      // 稳住阵脚轻鼓
      this.triggerWarDrum(out.input, now, 84, 54, 0.28, 0.36);
    }
  }

  private playReportClapper(): void {
    if (!this.ctx || !this.sfxBus) return;
    const now = this.ctx.currentTime;
    const bus = this.ctx.createGain();
    bus.gain.value = 0.58;
    bus.connect(this.sfxBus);

    // 清脆双敲木梆 / 竹简提示音
    this.triggerWoodBlock(bus, now, 780, 0.085, 0.48);
    this.triggerWoodBlock(bus, now + 0.085, 1040, 0.1, 0.36);

    // 极轻宣纸翻卷沙沙声
    if (this.whiteNoiseBuffer) {
      const rustle = this.ctx.createBufferSource();
      rustle.buffer = this.whiteNoiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2600;
      bp.Q.value = 1.6;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, now + 0.02);
      g.gain.linearRampToValueAtTime(0.08, now + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.2);
      rustle.connect(bp);
      bp.connect(g);
      g.connect(bus);
      rustle.start(now + 0.02, Math.random() * 0.4);
      rustle.stop(now + 0.24);
    }
  }

  private playEvacuatedHorn(): void {
    if (!this.ctx || !this.sfxBus) return;
    const now = this.ctx.currentTime;
    const bus = this.ctx.createGain();
    bus.gain.value = 0.72;
    bus.connect(this.sfxBus);

    // 沉稳三音上行号角（局部脱离保存成功，克制不喧嚣）
    this.triggerHornNote(bus, now, 293.66, 0.22, 0.34);
    this.triggerHornNote(bus, now + 0.2, 349.23, 0.24, 0.38);
    this.triggerHornNote(bus, now + 0.42, 440.0, 0.62, 0.44);
  }

  private triggerWoodBlock(
    dest: AudioNode,
    startTime: number,
    freq: number,
    dur: number,
    level: number
  ): void {
    if (!this.ctx) return;
    const ctx = this.ctx;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq * 1.06, startTime);
    osc.frequency.exponentialRampToValueAtTime(freq, startTime + 0.015);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = 5.5;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(level, startTime + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0008, startTime + dur);

    osc.connect(bp);
    bp.connect(g);
    g.connect(dest);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.02);
  }

  private triggerHornNote(
    dest: AudioNode,
    startTime: number,
    freq: number,
    dur: number,
    level: number
  ): void {
    if (!this.ctx) return;
    const ctx = this.ctx;

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq * 0.985, startTime);
    osc1.frequency.linearRampToValueAtTime(freq, startTime + 0.045);

    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * 0.5, startTime);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(freq * 2.8, startTime);
    lp.frequency.exponentialRampToValueAtTime(freq * 1.6, startTime + dur);
    lp.Q.value = 1.4;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(level, startTime + 0.045);
    g.gain.setValueAtTime(level * 0.85, startTime + dur * 0.65);
    g.gain.exponentialRampToValueAtTime(0.0008, startTime + dur);

    osc1.connect(lp);
    osc2.connect(lp);
    lp.connect(g);
    g.connect(dest);

    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + dur + 0.04);
    osc2.stop(startTime + dur + 0.04);
  }
}
