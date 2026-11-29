import assert from 'node:assert/strict';
import { test } from 'node:test';
import { minimapCrop } from '../src/engine/minimap';

const HW = 321;
const KM = 4.0375;
const SRC = 1024;
const SPAN = 70;
const OUT = 180;

test('la fenêtre de minicarte reste dans la carte sur toute l étendue du monde', () => {
  const center = minimapCrop(0, 0, HW, KM, SRC, SPAN, OUT);
  assert.equal(center.px, SRC / 2);
  assert.equal(center.py, SRC / 2);
  assert.ok(Math.abs(center.scale - OUT / (SPAN * 2)) < 1e-9);

  for (const [x, z] of [
    [-600, -600],
    [600, 600],
    [-600, 600],
    [600, -600],
  ] as const) {
    const crop = minimapCrop(x, z, HW, KM, SRC, SPAN, OUT);
    assert.ok(crop.px >= 0 && crop.px <= SRC, `px hors carte pour x=${x}`);
    assert.ok(crop.py >= 0 && crop.py <= SRC, `py hors carte pour z=${z}`);
    assert.ok(crop.cropR > 0 && crop.cropR < SRC / 2);
  }
});

test('l ancienne étendue de 161 cases sortait de la carte', () => {
  const oldSpan = 160 * KM;
  const oldPx = ((600 + oldSpan * 0.5) / oldSpan) * SRC;
  assert.ok(oldPx > SRC, 'le bug de la demi-carte noire est bien reproduit');
});
