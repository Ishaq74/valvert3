import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnnecyCityPackage,
  geometryIntersectsBoundary,
  pointInBoundary,
  toLambert93,
} from '../scripts/fetch-annecy-bdtopo.mjs';
import {
  createTerrainGrid,
  fromLambert93,
} from '../scripts/fetch-annecy-terrain.mjs';

const square = {
  type: 'Polygon',
  coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
};

test('Lambert-93 maps its projection origin to the false origin', () => {
  const [x, y] = toLambert93(3, 46.5);
  assert.ok(Math.abs(x - 700_000) < 0.01);
  assert.ok(Math.abs(y - 6_600_000) < 0.01);
});

test('Lambert-93 forward and inverse projections round-trip near Annecy', () => {
  const original = [6.12, 45.9];
  const projected = toLambert93(...original);
  const restored = fromLambert93(...projected);
  assert.ok(Math.abs(restored[0] - original[0]) < 1e-8);
  assert.ok(Math.abs(restored[1] - original[1]) < 1e-8);
});

test('point-in-boundary distinguishes inside and outside', () => {
  assert.equal(pointInBoundary([0.5, 0.5], square), true);
  assert.equal(pointInBoundary([1.5, 0.5], square), false);
});

test('line crossing a boundary is retained even when its endpoints are outside', () => {
  const line = { type: 'LineString', coordinates: [[-1, 0.5], [2, 0.5]] };
  assert.equal(geometryIntersectsBoundary(line, square), true);
});

test('city package keeps a local metric frame and a local boundary', () => {
  const boundary = {
    type: 'Feature',
    properties: { insee_com: '74010', nom: 'Annecy' },
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [3, 46.5],
        [3.1, 46.5],
        [3.1, 46.579],
        [3, 46.579],
        [3, 46.5],
      ]],
    },
  };
  const fixture = {
    roads: [{
      properties: { id: 'road-1', toponyme: 'Rue de test', largeur: 6 },
      geometry: { type: 'LineString', coordinates: [[3.01, 46.51], [3.02, 46.52]] },
    }],
    buildings: [{
      properties: { id: 'building-1', hauteur: 8, usage1: 'Résidentiel' },
      geometry: {
        type: 'Polygon',
        coordinates: [[[3.03, 46.53], [3.031, 46.53], [3.031, 46.531], [3.03, 46.531], [3.03, 46.53]]],
      },
    }],
  };
  const packageData = buildAnnecyCityPackage(boundary, fixture);
  assert.equal(packageData.city.insee, '74010');
  assert.equal(packageData.frame.crs, 'EPSG:2154');
  assert.equal(packageData.frame.units, 'metres');
  assert.ok(packageData.areaKm2 > 45);
  assert.ok(packageData.boundary);
});

test('terrain grid marks only in-boundary cells for altitude sampling', () => {
  const city = {
    frame: {
      originLambert93: [700_000, 6_600_000],
      bounds: { minX: 0, maxX: 20, minZ: 0, maxZ: 20 },
    },
    boundary: {
      type: 'Polygon',
      coordinates: [[[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]]],
    },
  };
  const grid = createTerrainGrid(city, 10);
  assert.equal(grid.width, 3);
  assert.equal(grid.height, 3);
  assert.ok(grid.samplePoints.length > 0);
  assert.equal(grid.validMask.length, 9);
  assert.ok(grid.samplePoints.every((point) => point.index >= 0 && point.index < 9));
});
