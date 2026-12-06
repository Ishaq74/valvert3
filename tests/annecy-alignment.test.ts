import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBuildingTiles, buildOverviewMeshes, buildRoadTiles } from '../scripts/bake-annecy-tiles.mjs';

function terrainSlope() {
  const width = 31,
    height = 31;
  const mask = new Uint8Array(width * height).fill(1);
  const heights = new Float32Array(width * height);
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) heights[r * width + c] = 100 + c * 1.5;
  }
  return {
    header: { grid: { width, height, stepM: 10, originX: -150, originZ: -150, noData: -99999 } },
    mask,
    heights,
  };
}

const groundAt = (x: number) => {
  const c = Math.max(0, Math.min(29, (x + 150) / 10));
  return 100 + c * 1.5;
};
const minBaseY = 100 + 11 * 1.5 - 0.5;

test('les murs de bâtiment descendent sous le terrain à chaque extrémité', () => {
  const terrain = terrainSlope();
  const city = {
    features: {
      buildings: [
        {
          id: 'slope-building',
          groundElevationM: 100,
          roofElevationM: 106,
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-40, -20],
                [40, -20],
                [40, 20],
                [-40, 20],
                [-40, -20],
              ],
            ],
          },
        },
      ],
    },
  };
  const tiles = new Map();
  buildBuildingTiles(city, terrain, tiles);
  const positions = [...tiles.values()][0].buildings.positions;
  let checked = 0;
  for (let i = 0; i < positions.length; i += 3) {
    if (Math.abs(positions[i + 1] - minBaseY) > 1e-3) continue;
    const x = positions[i];
    assert.ok(positions[i + 1] <= groundAt(x) + 1e-3, `mur flottant en x=${x}`);
    checked++;
  }
  assert.ok(checked > 0, 'des murs ont été échantillonnés');
});

test('les carrefours en T produisent des triangles de raccord sans doublon', () => {
  const terrain = terrainSlope();
  const city = {
    features: {
      roads: [
        {
          id: 'main',
          widthM: 6,
          urban: true,
          geometry: {
            type: 'LineString',
            coordinates: [
              [-80, 0],
              [80, 0],
            ],
          },
        },
        {
          id: 'branch',
          widthM: 6,
          urban: true,
          geometry: {
            type: 'LineString',
            coordinates: [
              [0, -80],
              [0, 80],
            ],
          },
        },
      ],
    },
  };
  const tiles = new Map();
  const stats = buildRoadTiles(city, terrain, tiles);
  assert.ok(stats.junctionSegments > 0, 'des raccords de carrefour sont émis');
  const keys = new Set<string>();
  for (const tile of tiles.values()) {
    const mesh = tile.roads;
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const ids = mesh.indices.slice(i, i + 3);
      const points = ids.map((id: number) => [0, 1, 2].map((axis) => mesh.positions[id * 3 + axis].toFixed(3)).join(','));
      const key = points.sort().join('|');
      assert.ok(!keys.has(key), 'triangle dupliqué');
      keys.add(key);
    }
  }
});

test('les rives du lac ont un habillage vertical à 447 m', () => {
  const terrain = {
    header: { grid: { width: 401, height: 401, stepM: 10, originX: -2000, originZ: -2000, noData: -99999 } },
    mask: new Uint8Array(401 * 401).fill(1),
    heights: new Float32Array(401 * 401).fill(446.8),
  };
  const city = {
    boundary: {
      type: 'Polygon',
      coordinates: [
        [
          [-2000, -2000],
          [2000, -2000],
          [2000, 2000],
          [-2000, 2000],
          [-2000, -2000],
        ],
      ],
    },
    features: {
      roads: [],
      buildings: [],
      vegetation: [],
      waterways: [],
      waterAreas: [
        {
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-600, -600],
                [600, -600],
                [600, 600],
                [-600, 600],
                [-600, -600],
              ],
            ],
          },
        },
      ],
    },
  };
  const mesh = buildOverviewMeshes(city, terrain, 50).water;
  let vertical = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const ids = mesh.indices.slice(i, i + 3);
    const p = ids.map((id: number) => mesh.positions.slice(id * 3, id * 3 + 3));
    const xz = Math.abs((p[1][0] - p[0][0]) * (p[2][2] - p[0][2]) - (p[2][0] - p[0][0]) * (p[1][2] - p[0][2])) / 2;
    const ys = p.map((point) => point[1]);
    if (xz < 1e-6 && Math.max(...ys) - Math.min(...ys) > 0.1) vertical++;
  }
  assert.ok(vertical > 0, 'des faces verticales de rive existent');
  assert.ok(
    [...mesh.positions].some((value, index) => index % 3 === 1 && Math.abs(value - 447) < 1e-3),
    'la surface du lac reste au niveau documenté de 447 m',
  );
});

test('la cour intérieure reste ouverte dans le toit', () => {
  const terrain = terrainSlope();
  const city = {
    features: {
      buildings: [
        {
          id: 'courtyard',
          groundElevationM: 100,
          roofElevationM: 106,
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-50, -50],
                [50, -50],
                [50, 50],
                [-50, 50],
                [-50, -50],
              ],
              [
                [-10, -10],
                [10, -10],
                [10, 10],
                [-10, 10],
                [-10, -10],
              ],
            ],
          },
        },
      ],
    },
  };
  const tiles = new Map();
  buildBuildingTiles(city, terrain, tiles);
  const mesh = [...tiles.values()][0].buildings;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const p = mesh.indices.slice(i, i + 3).map((id: number) => mesh.positions.slice(id * 3, id * 3 + 3));
    const ab = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const ac = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const ny = ab[2] * ac[0] - ab[0] * ac[2];
    if (ny <= 1e-3) continue;
    const cx = p.reduce((sum: number, point: number[]) => sum + point[0], 0) / 3;
    const cz = p.reduce((sum: number, point: number[]) => sum + point[2], 0) / 3;
    assert.ok(Math.abs(cx) > 10 || Math.abs(cz) > 10, 'aucun triangle de toit dans la cour');
  }
});

test('le MNT source reste intact et le terrassement est versionné', () => {
  const sourceHash = crypto
    .createHash('sha256')
    .update(fs.readFileSync(path.resolve('public/data/annecy-terrain.bin')))
    .digest('hex');
  const grading = JSON.parse(fs.readFileSync(path.resolve('public/data/annecy-tiles/grading.json'), 'utf8'));
  assert.ok(grading.schemaVersion >= 1 && grading.bakeVersion >= 1);
  assert.equal(grading.sourceHash, sourceHash);
  assert.ok(grading.roads > 0 && grading.buildings > 0);
});
