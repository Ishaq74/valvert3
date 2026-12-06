import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { FAR_PLANE_M } from '../src/engine/annecyCoverage.mjs';

const manifest = JSON.parse(fs.readFileSync(path.resolve('public/data/annecy-tiles/manifest.json'), 'utf8'));
const farHeader = JSON.parse(fs.readFileSync(path.resolve('public/data/annecy-far-terrain.json'), 'utf8'));
const adr = fs.readFileSync(path.resolve('docs/adr/0003-couverture-geographique.md'), 'utf8');

test('la promesse géographique porte exactement les quatre sommets proches', () => {
  const coverage = manifest.geographicCoverage;
  assert.ok(coverage, 'emprise absente du manifeste');
  assert.equal(coverage.decision, '4-near-summits');
  assert.deepEqual(
    coverage.summits.map((summit: { id: string; azimuthDeg: number; distanceKm: number }) => [
      summit.id,
      summit.azimuthDeg,
      summit.distanceKm,
    ]),
    [
      ['cret-de-chatillon', 186.2, 11.21],
      ['mont-veyier', 85.7, 4.84],
      ['la-tournette', 121.3, 15.04],
      ['tete-du-parmelan', 58.2, 10.72],
    ],
  );
  assert.equal(coverage.deferredSummits.length, 4);
  assert.ok(coverage.deferredSummits.every((summit: { distanceKm: number }) => summit.distanceKm > 20));
});

test('l’emprise, la marge et le plan de coupe sont publiés et cohérents', () => {
  const extent = manifest.geographicCoverage.farTerrainExtentM;
  const grid = farHeader.grid;
  assert.equal(extent.minX, grid.bounds.minX);
  assert.equal(extent.maxX, grid.bounds.maxX);
  assert.equal(extent.minZ, grid.bounds.minZ);
  assert.equal(extent.maxZ, grid.bounds.maxZ);
  assert.equal(extent.stepM, 100);
  assert.equal(extent.marginM, 12000);
  assert.equal(manifest.geographicCoverage.farPlaneM, FAR_PLANE_M);
  assert.equal(manifest.geographicCoverage.captureReference.hour, '13:00');
  assert.match(manifest.geographicCoverage.captureReference.aerial, /annecy-sommets\/01-lycee-13h00\.png$/);
  assert.ok(fs.existsSync(path.resolve(manifest.geographicCoverage.captureReference.aerial)));
  assert.equal(FAR_PLANE_M, 28000);
  const loader = fs.readFileSync(path.resolve('src/engine/annecyWorldLoader.ts'), 'utf8');
  assert.match(loader, /farPlane: FAR_PLANE_M/);
});

test('l’ADR signé documente le choix et les critères de réouverture', () => {
  assert.match(adr, /Décision acceptée le 6 décembre 2026/);
  assert.match(adr, /## Considered Options/);
  assert.match(adr, /## Critères de réouverture/);
  for (const name of ['Crêt de Châtillon', 'Mont Veyrier', 'La Tournette', 'Tête du Parmelan']) {
    assert.ok(adr.includes(name), `${name} absent de l’ADR`);
  }
  assert.match(adr, /28 000 m/);
});
