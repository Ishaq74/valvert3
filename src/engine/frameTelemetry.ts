export interface FrameRenderCounters {
  drawCalls: number;
  triangles: number;
  pendingTiles: number;
}

export interface FrameStats {
  sampleCount: number;
  meanMs: number;
  p95Ms: number;
  drawCalls: number;
  triangles: number;
  pendingTiles: number;
}

const NO_COUNTERS: FrameRenderCounters = { drawCalls: 0, triangles: 0, pendingTiles: 0 };

/** Mesure le temps par image sur une fenêtre glissante, sans dépendance au moteur 3D. */
export class FrameTelemetry {
  private readonly samples: number[] = [];

  constructor(private readonly windowSize = 300) {
    if (windowSize < 1) throw new RangeError('windowSize doit être supérieur à zéro');
  }

  push(frameMs: number): void {
    if (!Number.isFinite(frameMs) || frameMs < 0) return;
    this.samples.push(frameMs);
    if (this.samples.length > this.windowSize) this.samples.shift();
  }

  snapshot(counters: FrameRenderCounters = NO_COUNTERS): FrameStats {
    const sampleCount = this.samples.length;
    if (sampleCount === 0) {
      return { sampleCount, meanMs: 0, p95Ms: 0, ...counters };
    }

    const total = this.samples.reduce((sum, ms) => sum + ms, 0);
    const sorted = [...this.samples].sort((a, b) => a - b);
    const rank = Math.max(1, Math.ceil(sampleCount * 0.95));
    return {
      sampleCount,
      meanMs: total / sampleCount,
      p95Ms: sorted[rank - 1],
      ...counters,
    };
  }
}
