/**
 * 模块：benchmarkAndShots（第 0 阶段量尺：5 固定对比机位 + 确定性回放基准测试）
 */
import { WORLD, isCavalryUnit, type SimulationState } from '../shared/contracts';

export interface FixedShotPreset {
  index: number;
  name: string;
  fastForwardSec: number;
  target: { x: number; z: number };
  dist: number;
  yaw: number;
  pitch: number;
  resolveTarget?: (state: SimulationState) => { x: number; z: number } | null;
}

function resolveCavalryClashTarget(state: SimulationState): { x: number; z: number } | null {
  for (let i = 0; i < state.soldiers.length; i++) {
    const s = state.soldiers[i];
    if (s.alive && s.inMelee && isCavalryUnit(s.unitType)) {
      return { x: s.x, z: s.z };
    }
  }

  let bestCavX = 0;
  let bestCavZ = 0;
  let bestDistSq = Infinity;
  for (let i = 0; i < state.soldiers.length; i++) {
    const cav = state.soldiers[i];
    if (!cav.alive || !isCavalryUnit(cav.unitType)) continue;
    for (let j = 0; j < state.soldiers.length; j += 3) {
      const other = state.soldiers[j];
      if (!other.alive || other.faction === cav.faction) continue;
      const dx = cav.x - other.x;
      const dz = cav.z - other.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestCavX = cav.x;
        bestCavZ = cav.z;
      }
    }
  }
  return bestDistSq < Infinity ? { x: bestCavX, z: bestCavZ } : null;
}

export const FIXED_SHOT_PRESETS: readonly FixedShotPreset[] = [
  {
    index: 1,
    name: '开局全景',
    fastForwardSec: 0,
    target: { x: -44, z: 10 },
    dist: 175,
    yaw: -0.78,
    pitch: 0.64,
  },
  {
    index: 2,
    name: '中央渡口中景',
    fastForwardSec: 8,
    target: { x: -148, z: 24 },
    dist: 68,
    yaw: -1.95,
    pitch: 0.46,
  },
  {
    index: 3,
    name: '长枪方阵近景',
    fastForwardSec: 0,
    target: { x: -24, z: 6 },
    dist: 30,
    yaw: -0.68,
    pitch: 0.36,
  },
  {
    index: 4,
    name: '骑兵冲阵近景',
    fastForwardSec: 38,
    target: { x: 42, z: -8 },
    dist: 28,
    yaw: -0.45,
    pitch: 0.32,
    resolveTarget: resolveCavalryClashTarget,
  },
  {
    index: 5,
    name: '吉林崖远景',
    fastForwardSec: 46,
    target: WORLD.jilinCliffCenter,
    dist: 165,
    yaw: -0.95,
    pitch: 0.42,
  },
];

export function getFixedShotPreset(shotIndex: number): FixedShotPreset | null {
  return FIXED_SHOT_PRESETS.find((p) => p.index === shotIndex) ?? null;
}

export interface BenchResult {
  done: boolean;
  durationSec: number;
  elapsedSec: number;
  frames: number;
  avgFps: number;
  minFps: number;
  low1PctFps: number;
  avgFrameMs: number;
  avgSimMs: number;
  avgRenderMs: number;
  tier: string;
}

export class BenchmarkController {
  private readonly durationSec: number;
  private readonly overlayEl: HTMLDivElement;
  private readonly frameMsList: number[] = [];
  private elapsedSec = 0;
  private frames = 0;
  private sumFrameMs = 0;
  private sumSimMs = 0;
  private sumRenderMs = 0;
  private minFps = Infinity;
  private done = false;
  private tier: string;
  private extraLine = '';
  private lastUiUpdateMs = 0;

  constructor(durationSec = 60, tier = 'standard') {
    this.durationSec = Math.max(1, durationSec);
    this.tier = tier;

    const existing = document.getElementById('bench-overlay');
    if (existing) existing.remove();

    const el = document.createElement('div');
    el.id = 'bench-overlay';
    el.style.cssText =
      'position: fixed; top: 52px; left: 12px; z-index: 60; pointer-events: none; ' +
      'font: 12px/1.4 monospace; background: rgba(18,22,28,0.82); color: #eef2f6; ' +
      'padding: 8px 10px; border-radius: 4px; white-space: pre;';
    el.textContent = `[BENCH] 0.0/${this.durationSec.toFixed(0)}s | tier=${tier}`;
    document.body.appendChild(el);
    this.overlayEl = el;
  }

  public isDone(): boolean {
    return this.done;
  }

  public recordFrame(
    frameDtSec: number,
    simMs: number,
    renderMs: number,
    tier: string,
    extraLine = '',
  ): boolean {
    this.tier = tier;
    if (extraLine) this.extraLine = extraLine;
    if (this.done) return false;

    const clampedDt = Math.max(0.001, frameDtSec);
    const frameMs = clampedDt * 1000;
    this.elapsedSec += clampedDt;
    this.frames += 1;
    this.sumFrameMs += frameMs;
    this.sumSimMs += simMs;
    this.sumRenderMs += renderMs;

    if (this.frames > 2) {
      this.frameMsList.push(frameMs);
      const fps = 1000 / frameMs;
      if (fps < this.minFps) this.minFps = fps;
    }

    const finishedNow = this.elapsedSec >= this.durationSec;
    if (finishedNow) {
      this.done = true;
    }

    const nowMs = performance.now();
    if (finishedNow || nowMs - this.lastUiUpdateMs >= 200) {
      this.lastUiUpdateMs = nowMs;
      this.renderOverlay();
    }
    return finishedNow;
  }

  public getResult(): BenchResult {
    const count = Math.max(1, this.frames);
    const avgFrameMs = this.sumFrameMs / count;
    const avgFps = avgFrameMs > 0 ? 1000 / avgFrameMs : 0;
    const avgSimMs = this.sumSimMs / count;
    const avgRenderMs = this.sumRenderMs / count;

    let low1PctFps = avgFps;
    if (this.frameMsList.length > 0) {
      const sorted = [...this.frameMsList].sort((a, b) => b - a);
      const topN = Math.max(1, Math.ceil(sorted.length * 0.01));
      let slowSum = 0;
      for (let i = 0; i < topN; i++) slowSum += sorted[i];
      low1PctFps = 1000 / (slowSum / topN);
    }

    const safeMinFps = this.minFps < Infinity ? this.minFps : avgFps;

    return {
      done: this.done,
      durationSec: this.durationSec,
      elapsedSec: Math.round(this.elapsedSec * 100) / 100,
      frames: this.frames,
      avgFps: Math.round(avgFps * 10) / 10,
      minFps: Math.round(safeMinFps * 10) / 10,
      low1PctFps: Math.round(low1PctFps * 10) / 10,
      avgFrameMs: Math.round(avgFrameMs * 100) / 100,
      avgSimMs: Math.round(avgSimMs * 100) / 100,
      avgRenderMs: Math.round(avgRenderMs * 100) / 100,
      tier: this.tier,
    };
  }

  private renderOverlay(): void {
    const r = this.getResult();
    const tag = r.done ? '[DONE]' : '[BENCH]';
    const baseText =
      `${tag} ${Math.min(r.elapsedSec, r.durationSec).toFixed(1)}/${r.durationSec.toFixed(0)}s | tier=${r.tier}\n` +
      `FPS avg=${r.avgFps.toFixed(1)} min=${r.minFps.toFixed(1)} 1%low=${r.low1PctFps.toFixed(1)}\n` +
      `CPU sim=${r.avgSimMs.toFixed(2)}ms render=${r.avgRenderMs.toFixed(2)}ms frame=${r.avgFrameMs.toFixed(1)}ms`;
    this.overlayEl.textContent = this.extraLine ? `${baseText}\n${this.extraLine}` : baseText;
  }

  public dispose(): void {
    this.overlayEl.remove();
  }
}
