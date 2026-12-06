import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBuildingTiles, orientedRoof } from '../scripts/bake-annecy-tiles.mjs';

const terrain = {
  header: { grid: { width: 31, height: 31, stepM: 10, originX: -150, originZ: -150 } },
  mask: new Uint8Array(961).fill(1),
  heights: new Float32Array(961).fill(100),
};

function rectangle(cx: number, cz: number, longM: number, shortM: number, angleDeg: number): number[][] {
  const angle = (angleDeg * Math.PI) / 180;
  const ax = Math.cos(angle),
    az = Math.sin(angle);
  const px = -az,
    pz = ax;
  const point = (a: number, b: number) => [cx + ax * a + px * b, cz + az * a + pz * b];
  return [
    point(-longM / 2, -shortM / 2),
    point(longM / 2, -shortM / 2),
    point(longM / 2, shortM / 2),
    point(-longM / 2, shortM / 2),
  ];
}

test('le faîtage d’un rectangle à 37° suit le grand axe', () => {
  const points = rectangle(0, 0, 40, 16, 37);
  const roof = orientedRoof(points, 110, 10);
  const angle = ((Math.atan2(roof.axis[1], roof.axis[0]) * 180) / Math.PI + 180) % 180;
  assert.ok(Math.abs(angle - 37) < 1, `axe ${angle.toFixed(2)}°`);
  assert.ok(roof.riseM <= 4);
  assert.equal(roof.rejected, false);
});

test('une emprise étroite reste plate sans être comptée comme refus', () => {
  const roof = orientedRoof(
    [
      [0, 0],
      [8, 0],
      [8, 8],
      [0, 8],
    ],
    106,
    6,
  );
  assert.equal(roof.riseM, 0);
  assert.equal(roof.rejected, false);
});

test('aucun triangle de toit ne dépasse 45°', () => {
  const city = {
    features: {
      buildings: [
        {
          id: 'rotated',
          groundElevationM: 100,
          roofElevationM: 110,
          floorCount: 3,
          geometry: { type: 'Polygon', coordinates: [rectangle(-90, -90, 40, 16, 37)] },
        },
        {
          id: 'wide',
          groundElevationM: 100,
          roofElevationM: 108,
          floorCount: 2,
          geometry: { type: 'Polygon', coordinates: [rectangle(90, -90, 30, 24, 0)] },
        },
      ],
    },
  };
  const tiles = new Map();
  const stats = buildBuildingTiles(city, terrain, tiles);
  assert.equal(stats.rejectedRoofs, 0);
  const mesh = [...tiles.values()][0].buildings;
  let maxSlopeDeg = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [ia, ib, ic] = mesh.indices.slice(i, i + 3);
    const a = mesh.positions.slice(ia * 3, ia * 3 + 3);
    const b = mesh.positions.slice(ib * 3, ib * 3 + 3);
    const c = mesh.positions.slice(ic * 3, ic * 3 + 3);
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const nx = ab[1] * ac[2] - ab[2] * ac[1];
    const ny = ab[2] * ac[0] - ab[0] * ac[2];
    const nz = ab[0] * ac[1] - ab[1] * ac[0];
    const length = Math.hypot(nx, ny, nz);
    if (length === 0 || ny <= length * 0.01) continue;
    maxSlopeDeg = Math.max(maxSlopeDeg, (Math.acos(ny / length) * 180) / Math.PI);
  }
  assert.ok(maxSlopeDeg <= 45, `pente max ${maxSlopeDeg.toFixed(2)}°`);
});

test('les toits refusés sont comptabilisés', () => {
  assert.equal(
    orientedRoof(
      [
        [0, 0],
        [1, 1],
        [2, 2],
      ],
      100,
      6,
    ).rejected,
    true,
  );
  const city = {
    features: {
      buildings: [
        {
          id: 'small',
          groundElevationM: 100,
          roofElevationM: 106,
          geometry: { type: 'Polygon', coordinates: [rectangle(0, 0, 8, 8, 0)] },
        },
      ],
    },
  };
  const stats = buildBuildingTiles(city, terrain, new Map());
  assert.ok(stats.flatRoofs > 0, 'un toit plat par règle est comptabilisé');
});
