import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoadTiles } from '../scripts/bake-annecy-tiles.mjs';

function slopedTerrain() {
  const width = 33,
    height = 21,
    stepM = 10;
  const mask = new Uint8Array(width * height).fill(1);
  const heights = new Float32Array(width * height);
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) heights[r * width + c] = 100 + r * 2.5;
  }
  return {
    header: { grid: { width, height, stepM, originX: -160, originZ: -100, noData: -99999 } },
    mask,
    heights,
  };
}

const sampleTerrain = (terrain: ReturnType<typeof slopedTerrain>, x: number, z: number) => {
  const g = terrain.header.grid;
  const fx = (x - g.originX) / g.stepM,
    fz = (z - g.originZ) / g.stepM;
  const c = Math.floor(fx),
    r = Math.floor(fz);
  if (c < 0 || r < 0 || c >= g.width - 1 || r >= g.height - 1) return null;
  const tx = fx - c,
    tz = fz - r;
  const a = terrain.heights[r * g.width + c],
    b = terrain.heights[r * g.width + c + 1];
  const d = terrain.heights[(r + 1) * g.width + c],
    e = terrain.heights[(r + 1) * g.width + c + 1];
  return tx + tz <= 1 ? a + tx * (b - a) + tz * (d - a) : e + (1 - tx) * (d - e) + (1 - tz) * (b - e);
};

function urbanRoad(extra: Record<string, unknown> = {}) {
  return {
    features: {
      roads: [
        {
          id: 'slope-street',
          widthM: 5.5,
          urban: true,
          nature: 'Route à 1 chaussée',
          geometry: {
            type: 'LineString',
            coordinates: [
              [-120, 0],
              [120, 0],
            ],
          },
          ...extra,
        },
      ],
    },
  };
}

function sidewalkVertices(tiles: Map<string, { sidewalks: { positions: number[] } }>) {
  return [...tiles.values()].flatMap((tile) => {
    const positions = tile.sidewalks.positions;
    const vertices: Array<[number, number, number]> = [];
    for (let i = 0; i < positions.length; i += 3) vertices.push([positions[i], positions[i + 1], positions[i + 2]]);
    return vertices;
  });
}

test('chaque bord de trottoir suit le terrain échantillonné sous lui', () => {
  const terrain = slopedTerrain();
  const tiles = new Map();
  buildRoadTiles(urbanRoad(), terrain, tiles);
  const vertices = sidewalkVertices(tiles);
  assert.ok(vertices.length > 0);
  const diffs: number[] = [];
  for (const [x, y, z] of vertices) {
    const ground = sampleTerrain(terrain, x, z);
    if (ground === null) continue;
    const diff = y - 0.18 - ground;
    assert.ok(diff >= -1e-3, `trottoir enfoui de ${(-diff).toFixed(3)} m en (${x}, ${z})`);
    diffs.push(Math.abs(diff));
  }
  diffs.sort((a, b) => a - b);
  const p99 = diffs[Math.floor(diffs.length * 0.99)] ?? 0;
  assert.ok(p99 <= 0.35, `p99 ${p99.toFixed(3)} m`);
});

test('aucune marche brutale à une intersection', () => {
  const terrain = slopedTerrain();
  const city = {
    features: {
      roads: [
        {
          id: 'est-ouest',
          widthM: 5.5,
          urban: true,
          geometry: {
            type: 'LineString',
            coordinates: [
              [-120, 0],
              [120, 0],
            ],
          },
        },
        {
          id: 'nord-sud',
          widthM: 5.5,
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
  buildRoadTiles(city, terrain, tiles);
  const byPosition = new Map<string, number[]>();
  for (const [x, y, z] of sidewalkVertices(tiles)) {
    const key = `${Math.round(x * 10)}:${Math.round(z * 10)}`;
    const heights = byPosition.get(key) ?? [];
    heights.push(y);
    byPosition.set(key, heights);
  }
  for (const [key, heights] of byPosition) {
    assert.ok(Math.max(...heights) - Math.min(...heights) <= 0.35, `marche à ${key}`);
  }
});

test('les tabliers de pont ne sont pas drapés sur le terrain', () => {
  const terrain = slopedTerrain();
  const tiles = new Map();
  buildRoadTiles(urbanRoad({ surfacePosition: '1' }), terrain, tiles);
  const vertices = sidewalkVertices(tiles);
  assert.ok(vertices.length > 0);
  const yValues = vertices.map((vertex) => vertex[1]);
  assert.ok(Math.max(...yValues) - Math.min(...yValues) < 0.3, 'tablier de pont à altitude constante');
});
