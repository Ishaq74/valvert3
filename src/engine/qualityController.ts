import type { FrameStats } from './frameTelemetry';

export type QualityMode = 'auto' | 'manual';

export interface QualityTier {
  dprCap: number;
  streamRadius: number;
  treeLodDistance: number;
}

export interface QualityState {
  tier: number;
  mode: QualityMode;
  aboveBudget: number;
  belowBudget: number;
}

/**
 * Paliers de la meilleure qualité à la plus sobre. On baisse d'abord la résolution
 * interne, puis les distances de streaming et de LOD. Jamais la géométrie ni
 * la topographie de la ville réelle.
 */
export const QUALITY_TIERS: readonly QualityTier[] = [
  { dprCap: 1.25, streamRadius: 280, treeLodDistance: 55 },
  { dprCap: 0.92, streamRadius: 280, treeLodDistance: 55 },
  { dprCap: 0.92, streamRadius: 220, treeLodDistance: 45 },
  { dprCap: 0.7, streamRadius: 170, treeLodDistance: 32 },
  { dprCap: 0.55, streamRadius: 130, treeLodDistance: 24 },
];

export const FRAME_BUDGET_MS = 16.7;
const RECOVER_MS = 14;
const HYSTERESIS = 3;

export function initialQualityState(): QualityState {
  return { tier: 0, mode: 'auto', aboveBudget: 0, belowBudget: 0 };
}

export function nextQualityState(stats: FrameStats, state: QualityState): QualityState {
  if (state.mode === 'manual' || stats.sampleCount === 0) return state;

  if (stats.p95Ms > FRAME_BUDGET_MS) {
    const aboveBudget = state.aboveBudget + 1;
    if (aboveBudget >= HYSTERESIS && state.tier < QUALITY_TIERS.length - 1) {
      return { ...state, tier: state.tier + 1, aboveBudget: 0, belowBudget: 0 };
    }
    return { ...state, aboveBudget, belowBudget: 0 };
  }

  if (stats.p95Ms < RECOVER_MS) {
    const belowBudget = state.belowBudget + 1;
    if (belowBudget >= HYSTERESIS && state.tier > 0) {
      return { ...state, tier: state.tier - 1, aboveBudget: 0, belowBudget: 0 };
    }
    return { ...state, belowBudget, aboveBudget: 0 };
  }

  return { ...state, aboveBudget: 0, belowBudget: 0 };
}

export function setManualTier(state: QualityState, tier: number): QualityState {
  const clamped = Math.max(0, Math.min(QUALITY_TIERS.length - 1, Math.round(tier)));
  return { ...state, tier: clamped, mode: 'manual', aboveBudget: 0, belowBudget: 0 };
}

export function setAutoQuality(state: QualityState): QualityState {
  return { ...state, mode: 'auto', aboveBudget: 0, belowBudget: 0 };
}
