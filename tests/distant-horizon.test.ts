import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ANNECY_SUMMITS,
  horizonHeightAt,
  SCENE_NORTH,
  summitApparentHeight,
} from '../src/engine/distantHorizon';

const R = 380;

test('les huit sommets proviennent de la recherche sur les massifs annéciens', () => {
  assert.equal(SCENE_NORTH, '-Z');
  assert.equal(ANNECY_SUMMITS.length, 8);
  const semnoz = ANNECY_SUMMITS.find((s) => s.name.includes('Semnoz'));
  assert.ok(semnoz);
  assert.equal(semnoz!.bearingDeg, 190);
  assert.equal(semnoz!.elevationM, 1702);
  const percee = ANNECY_SUMMITS.find((s) => s.name === 'Pointe Percée');
  assert.ok(percee);
  assert.equal(percee!.bearingDeg, 79);
  assert.equal(percee!.elevationM, 2750);
});

test('la hauteur apparente respecte la distance reelle', () => {
  const semnoz = ANNECY_SUMMITS[0];
  const percee = ANNECY_SUMMITS.find((s) => s.name === 'Pointe Percée')!;
  assert.ok(summitApparentHeight(semnoz, R) > summitApparentHeight(percee, R));
});

test('le profil place les crêtes aux bons azimuts', () => {
  const sud = horizonHeightAt(190, R);
  const est = horizonHeightAt(79, R);
  const nordOuest = horizonHeightAt(315, R);
  assert.ok(sud > 40, `Semnoz devrait dominer au sud (${sud.toFixed(1)} m)`);
  assert.ok(est > 15, `Aravis devrait apparaître à l'est (${est.toFixed(1)} m)`);
  assert.ok(nordOuest < sud && nordOuest < est, "le nord-ouest reste bas");
});

test('le profil est continu et borné sur tout le cercle', () => {
  let previous = horizonHeightAt(0, R);
  for (let a = 1; a <= 360; a++) {
    const h = horizonHeightAt(a % 360, R);
    assert.ok(Number.isFinite(h) && h > 0);
    assert.ok(Math.abs(h - previous) < 12, `saut brutal à ${a}°`);
    previous = h;
  }
});
