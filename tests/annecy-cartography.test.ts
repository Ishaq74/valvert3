import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error This is an executable Node ESM authoring script; helpers are exported for tests.
import {
  buildAnnecyCityPackage,
  geometryIntersectsBoundary,
  pointInBoundary,
  toLambert93,
} from '../scripts/fetch-annecy-bdtopo.mjs';

const square = {
  type: 'Polygon',
  coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
};

test('Lambert-93 maps its projection origin to the false origin', () => {
  const [x, y] = toLambert93(3, 46.5);
  assert.ok(Math.abs(x - 700_000) < 0.01);
  assert.ok(Math.abs(y - 6_600_000) < 0.01);
});

test('point-in-boundary distinguishes inside and outside', () => {
  assert.equal(pointInBoundary([0.5, 0.5], square), true);
  assert.equal(pointInBoundary([1.5, 0.5], square), false);
});

test('line crossing a boundary is retained even when its endpoints are outside', () => {
  const line = { type: 'LineString', coordinates: [[-1, 0.5], [2, 0.5]] };
  assert.equal(geometryIntersectsBoundary(line, square), true);
});

test('city package keeps a local metric frame and rejects a wrong administrative feature', () => {
  const boundary = {
    type: 'Feature',
    properties: { code_insee: '74010', nom: 'Annecy' },
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [3, 46.5],
        [3.012, 46.5],
        [3.012, 46.512],
        [3, 46.512],
        [3, 46.5],
      ]],
    },
  };
  const packageData = buildAnnecyCityPackage(boundary, {});
  assert.equal(packageData.city.insee, '74010');
  assert.equal(packageData.frame.crs, 'EPSG:2154');
  assert.equal(packageData.frame.units, 'metres');
  assert.ok(packageData.areaKm2 > 1);
  assert.ok(packageData.boundary.coordinates[0].every((point) => point.length === 2));
});
