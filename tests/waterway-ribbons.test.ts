import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOverviewMeshes } from '../scripts/bake-annecy-tiles.mjs';

const terrain = {
  header: { grid: { width: 61, height: 61, stepM: 10, originX: -300, originZ: -300, noData: -99999 } },
  mask: new Uint8Array(61 * 61).fill(1),
  heights: new Float32Array(61 * 61).fill(100),
};

const city = {
  boundary: {
    type: 'Polygon',
    coordinates: [
      [
        [-200, -200],
        [200, -200],
        [200, 200],
        [-200, 200],
        [-200, -200],
      ],
    ],
  },
  features: {
    roads: [],
    buildings: [],
    waterAreas: [],
    vegetation: [],
    waterways: [
      {
        id: 'w1',
        nature: 'Ecoulement naturel',
        widthM: 4,
        widthSource: 'estimated',
        geometry: {
          type: 'LineString',
          coordinates: [
            [-80, 0],
            [-40, 0],
            [0, 0],
          ],
        },
      },
    ],
  },
};

test('un cours d’eau devient un ruban dont la largeur est traçable', () => {
  const meshes = buildOverviewMeshes(city, terrain, 50);
  const positions = meshes.waterways.positions;
  assert.ok(meshes.waterways.indices.length > 0, 'le ruban est triangulé');
  let minZ = Infinity,
    maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    minZ = Math.min(minZ, positions[i + 2]);
    maxZ = Math.max(maxZ, positions[i + 2]);
  }
  assert.ok(Math.abs(maxZ - minZ - 4) < 1e-3, `largeur ${maxZ - minZ}`);
});

test('le profil du ruban ne remonte jamais', () => {
  const sloping = { ...terrain, heights: Float32Array.from(terrain.heights, (_, i) => 100 + (i % 61) * 0.5) };
  const meshes = buildOverviewMeshes(city, sloping, 50);
  const positions = meshes.waterways.positions;
  const byX = new Map<number, number[]>();
  for (let i = 0; i < positions.length; i += 3) {
    const x = Math.round(positions[i] * 100) / 100;
    const ys = byX.get(x) ?? [];
    ys.push(positions[i + 1]);
    byX.set(x, ys);
  }
  const profile = [...byX.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([, ys]) => ys.reduce((sum, y) => sum + y, 0) / ys.length);
  for (let i = 1; i < profile.length; i++) {
    assert.ok(profile[i] <= profile[i - 1] + 1e-3, 'profil non remontant');
  }
});

test('le runtime rend les rubans comme des maillages colorés', () => {
  const loader = fs.readFileSync(path.resolve('src/engine/annecyWorldLoader.ts'), 'utf8');
  assert.match(loader, /kind === 'waterways'\s*\? new THREE\.Mesh/);
  assert.match(loader, /'waterways-overview': new THREE\.MeshBasicMaterial/);
});

test('la largeur des cours d’eau livrés est annotée avec sa provenance', () => {
  const data = JSON.parse(fs.readFileSync(path.resolve('public/data/annecy-city.json'), 'utf8'));
  const waterways = data.features.waterways;
  assert.ok(
    waterways.every(
      (feature: { widthM?: number }) =>
        feature.widthM !== undefined && Number.isFinite(feature.widthM) && feature.widthM > 0,
    ),
  );
  assert.ok(
    waterways.every((feature: { widthSource?: string }) =>
      ['measured', 'estimated'].includes(feature.widthSource ?? ''),
    ),
  );
});
