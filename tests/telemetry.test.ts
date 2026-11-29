import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FrameTelemetry } from '../src/engine/frameTelemetry';

test('la télémétrie calcule une moyenne et un p95 à partir de valeurs connues', () => {
  const telemetry = new FrameTelemetry();
  for (const ms of [10, 20, 30, 40, 100]) telemetry.push(ms);

  const stats = telemetry.snapshot();
  assert.equal(stats.sampleCount, 5);
  assert.equal(stats.meanMs, 40);
  // Cinq échantillons : le 95e percentile est la cinquième valeur triée.
  assert.equal(stats.p95Ms, 100);
});

test('le p95 n est pas le maximum quand une seule image est extrême', () => {
  const telemetry = new FrameTelemetry();
  for (let i = 0; i < 99; i++) telemetry.push(10);
  telemetry.push(1000);

  const stats = telemetry.snapshot();
  assert.equal(stats.sampleCount, 100);
  assert.equal(stats.meanMs, 19.9);
  // Avec 100 échantillons, le 95e percentile est la 95e valeur triée : 10 ms.
  assert.equal(stats.p95Ms, 10);
});

test('la fenêtre glissante oublie les anciennes images', () => {
  const telemetry = new FrameTelemetry(3);
  telemetry.push(1000);
  telemetry.push(10);
  telemetry.push(10);
  telemetry.push(10);

  const stats = telemetry.snapshot();
  assert.equal(stats.sampleCount, 3);
  assert.equal(stats.meanMs, 10);
  assert.equal(stats.p95Ms, 10);
});

test('un snapshot sans échantillon ni compteur renvoie des zéros', () => {
  const stats = new FrameTelemetry().snapshot();
  assert.equal(stats.sampleCount, 0);
  assert.equal(stats.meanMs, 0);
  assert.equal(stats.p95Ms, 0);
  assert.equal(stats.drawCalls, 0);
  assert.equal(stats.triangles, 0);
  assert.equal(stats.pendingTiles, 0);
});

test('le snapshot expose les compteurs de rendu fournis', () => {
  const telemetry = new FrameTelemetry();
  telemetry.push(16);

  const stats = telemetry.snapshot({ drawCalls: 12, triangles: 340, pendingTiles: 2 });
  assert.equal(stats.drawCalls, 12);
  assert.equal(stats.triangles, 340);
  assert.equal(stats.pendingTiles, 2);
  assert.equal(stats.sampleCount, 1);
});
