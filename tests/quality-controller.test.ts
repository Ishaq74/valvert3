import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FrameStats } from '../src/engine/frameTelemetry';
import {
  QUALITY_TIERS,
  initialQualityState,
  nextQualityState,
  setAutoQuality,
  setManualTier,
} from '../src/engine/qualityController';

function stats(p95Ms: number): FrameStats {
  return { sampleCount: 100, meanMs: 12, p95Ms, drawCalls: 10, triangles: 100, pendingTiles: 0 };
}

test('le palier descend d abord la résolution interne', () => {
  let state = initialQualityState();
  for (let i = 0; i < 3; i++) state = nextQualityState(stats(20), state);

  assert.equal(state.tier, 1);
  assert.equal(QUALITY_TIERS[state.tier].dprCap, 0.92);
  assert.equal(QUALITY_TIERS[state.tier].streamRadius, QUALITY_TIERS[0].streamRadius);
  assert.equal(QUALITY_TIERS[state.tier].treeLodDistance, QUALITY_TIERS[0].treeLodDistance);
});

test('le palier descend ensuite les distances de streaming et de LOD', () => {
  let state = initialQualityState();
  for (let i = 0; i < 6; i++) state = nextQualityState(stats(20), state);

  assert.equal(state.tier, 2);
  assert.equal(QUALITY_TIERS[state.tier].dprCap, QUALITY_TIERS[1].dprCap);
  assert.ok(QUALITY_TIERS[state.tier].streamRadius < QUALITY_TIERS[1].streamRadius);
  assert.ok(QUALITY_TIERS[state.tier].treeLodDistance < QUALITY_TIERS[1].treeLodDistance);
});

test('une seule image lente ne change pas de palier', () => {
  const state = nextQualityState(stats(20), initialQualityState());
  assert.equal(state.tier, 0);
});

test('le palier remonte apres plusieurs images confortables', () => {
  let state = initialQualityState();
  for (let i = 0; i < 3; i++) state = nextQualityState(stats(20), state);
  for (let i = 0; i < 3; i++) state = nextQualityState(stats(12), state);
  assert.equal(state.tier, 0);
});

test('le mode manuel prend le dessus sur le controleur', () => {
  const manual = setManualTier(initialQualityState(), 3);
  assert.equal(manual.mode, 'manual');
  assert.equal(nextQualityState(stats(30), manual).tier, 3);
  assert.equal(setManualTier(manual, 99).tier, QUALITY_TIERS.length - 1);
  assert.equal(setAutoQuality(manual).mode, 'auto');
});

test('les paliers ne contiennent que resolution, streaming et LOD', () => {
  const keys = Object.keys(QUALITY_TIERS[0]).sort();
  assert.deepEqual(keys, ['dprCap', 'streamRadius', 'treeLodDistance']);
});
