export interface TimestepResult {
  readonly steps: number;
  readonly fixedDt: number;
  readonly alpha: number;
}

/**
 * 固定步长累加器：保证 60Hz / 120Hz 刷新率下 1×/2×/4× 物理时间流速一致，带防死亡螺旋钳制。
 */
export class FixedTimestepClock {
  public readonly fixedDt: number;
  public readonly maxFrameDt: number;
  public readonly maxSubsteps: number;
  private accumulator = 0;

  constructor(
    fixedDt = 1 / 60,
    maxFrameDt = 0.1,
    maxSubsteps = 16,
  ) {
    this.fixedDt = Math.max(0.001, fixedDt);
    this.maxFrameDt = Math.max(this.fixedDt, maxFrameDt);
    this.maxSubsteps = Math.max(1, maxSubsteps | 0);
  }

  public advance(rawDt: number, speedMultiplier = 1): TimestepResult {
    const safeDt =
      Number.isFinite(rawDt) && rawDt > 0
        ? Math.min(rawDt, this.maxFrameDt)
        : 0;
    const safeSpeed =
      Number.isFinite(speedMultiplier) && speedMultiplier > 0
        ? speedMultiplier
        : 1;

    this.accumulator += safeDt * safeSpeed;

    let steps = 0;
    while (this.accumulator + 1e-6 >= this.fixedDt && steps < this.maxSubsteps) {
      this.accumulator = Math.max(0, this.accumulator - this.fixedDt);
      steps++;
    }

    if (steps >= this.maxSubsteps && this.accumulator > this.fixedDt) {
      // 丢弃超时积压，防止切后台恢复后发生死亡螺旋
      this.accumulator = this.fixedDt * 0.5;
    }

    return {
      steps,
      fixedDt: this.fixedDt,
      alpha: Math.max(0, Math.min(1, this.accumulator / this.fixedDt)),
    };
  }

  public reset(): void {
    this.accumulator = 0;
  }

  public getAccumulator(): number {
    return this.accumulator;
  }
}
