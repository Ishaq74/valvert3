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
        [-100, -100],
        [100, -100],
        [100, 100],
        [-100, 100],
        [-100, -100],
      ],
    ],
  },
  features: {
    roads: [],
    buildings: [],
    waterAreas: [
      {
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-80, -80],
              [-20, -80],
              [-20, -20],
              [-80, -20],
              [-80, -80],
            ],
          ],
        },
      },
    ],
    vegetation: [
      {
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [20, 20],
              [250, 20],
              [250, 250],
              [20, 250],
              [20, 20],
            ],
          ],
        },
      },
    ],
    waterways: [
      {
        geometry: {
          type: 'LineString',
          coordinates: [
            [50, -250],
            [50, 50],
          ],
        },
      },
    ],
  },
};

const isInside = (x: number, z: number) => x >= -100 && x <= 100 && z >= -100 && z <= 100;

test('eau, végétation et cours d’eau du overview restent dans la commune', () => {
  const meshes = buildOverviewMeshes(city, terrain, 50);
  for (const kind of ['water', 'vegetation', 'waterways'] as const) {
    const mesh = meshes[kind];
    assert.ok(mesh.positions.length > 0, `${kind} non vide`);
    for (let i = 0; i < mesh.positions.length; i += 3) {
      assert.ok(
        isInside(mesh.positions[i], mesh.positions[i + 2]),
        `${kind} hors commune en (${mesh.positions[i]}, ${mesh.positions[i + 2]})`,
      );
    }
  }
});
