import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoadTiles } from '../scripts/bake-annecy-tiles.mjs';

const terrain = {
  header: { grid: { width: 41, height: 41, stepM: 10, originX: -200, originZ: -200, noData: -99999 } },
  mask: new Uint8Array(41 * 41).fill(1),
  heights: new Float32Array(41 * 41).fill(100),
};

function meshTriangles(mesh: { positions: number[]; indices: number[] }) {
  const triangles: Array<{ a: number[]; b: number[]; c: number[]; area: number; xzArea: number }> = [];
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const ids = mesh.indices.slice(i, i + 3);
    const a = mesh.positions.slice(ids[0] * 3, ids[0] * 3 + 3);
    const b = mesh.positions.slice(ids[1] * 3, ids[1] * 3 + 3);
    const c = mesh.positions.slice(ids[2] * 3, ids[2] * 3 + 3);
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cross = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    const area = Math.hypot(...cross) / 2;
    const xzArea = Math.abs((b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2])) / 2;
    triangles.push({ a, b, c, area, xzArea });
  }
  return triangles;
}

test('les ponts portent des parapets non dégénérés et un tablier épais', () => {
  const city = {
    features: {
      roads: [
        {
          id: 'thiou-bridge',
          widthM: 6,
          urban: false,
          surfacePosition: '1',
          geometry: {
            type: 'LineString',
            coordinates: [
              [-100, 0],
              [100, 0],
            ],
          },
        },
      ],
    },
  };
  const tiles = new Map();
  const stats = buildRoadTiles(city, terrain, tiles);
  assert.ok(stats.railingSegments > 0, 'des parapets sont émis');
  const triangles = [...tiles.values()].flatMap((tile) => meshTriangles(tile.roads));
  const vertical = triangles.filter((triangle) => triangle.xzArea < 1e-6 && triangle.area > 0.1);
  assert.ok(vertical.length > 0, 'les structures verticales ont une surface 3D réelle');
  const rails = vertical.filter((triangle) => {
    const ys = [triangle.a[1], triangle.b[1], triangle.c[1]];
    const height = Math.max(...ys) - Math.min(...ys);
    return height > 0.6 && height < 0.7;
  });
  assert.ok(rails.length > 0, 'un garde-corps de 0,65 m est isolable');
  const piers = vertical.filter((triangle) => {
    const ys = [triangle.a[1], triangle.b[1], triangle.c[1]];
    return Math.max(...ys) - Math.min(...ys) > 0.1;
  });
  assert.ok(piers.length > rails.length, 'tablier et piles sont présents');
});

test('les portails de tunnel sont lisibles aux deux entrées', () => {
  const city = {
    features: {
      roads: [
        {
          id: 'hill-tunnel',
          widthM: 6,
          urban: false,
          surfacePosition: '-1',
          geometry: {
            type: 'LineString',
            coordinates: [
              [-100, 0],
              [100, 0],
            ],
          },
        },
      ],
    },
  };
  const tiles = new Map();
  buildRoadTiles(city, terrain, tiles);
  const triangles = [...tiles.values()].flatMap((tile) => meshTriangles(tile.roads));
  const portals = triangles.filter((triangle) => {
    const xs = [triangle.a[0], triangle.b[0], triangle.c[0]];
    const ys = [triangle.a[1], triangle.b[1], triangle.c[1]];
    return (
      triangle.xzArea < 1e-6 &&
      triangle.area > 0.1 &&
      Math.max(...ys) - Math.min(...ys) > 3 &&
      (Math.max(...xs) < -90 || Math.min(...xs) > 90)
    );
  });
  assert.ok(
    portals.some((triangle) => Math.max(triangle.a[0], triangle.b[0], triangle.c[0]) < -90),
    'entrée ouest',
  );
  assert.ok(
    portals.some((triangle) => Math.min(triangle.a[0], triangle.b[0], triangle.c[0]) > 90),
    'entrée est',
  );
  const roadSurface = triangles.filter((triangle) => {
    const xs = [triangle.a[0], triangle.b[0], triangle.c[0]];
    const centerX = xs.reduce((sum, x) => sum + x, 0) / 3;
    const ab = [triangle.b[0] - triangle.a[0], triangle.b[1] - triangle.a[1], triangle.b[2] - triangle.a[2]];
    const ac = [triangle.c[0] - triangle.a[0], triangle.c[1] - triangle.a[1], triangle.c[2] - triangle.a[2]];
    const ny = ab[2] * ac[0] - ab[0] * ac[2];
    return centerX > -80 && centerX < 80 && ny > 1e-3;
  });
  assert.equal(roadSurface.length, 0, 'la chaussée disparaît sous la colline');
});
