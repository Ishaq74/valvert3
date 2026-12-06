import test from 'node:test';
import assert from 'node:assert/strict';
import { createAltitudeSampler, placeObject, sampleAltitude } from '../src/engine/altitude';
import { clampFlyPosition, groundHeightAt } from '../src/engine/worldData';
import type { WorldData } from '../src/engine/worldData';
import {
  buildOverviewMeshes,
  buildRoadTiles,
  getAltitudeRejectionCount,
  sampleHeight as bakeSampleHeight,
} from '../scripts/bake-annecy-tiles.mjs';

function terrainWith(heights: number[], mask = 1) {
  return {
    header: { grid: { width: 3, height: 3, stepM: 10, originX: 0, originZ: 0, noData: -99999 } },
    mask: new Uint8Array(9).fill(mask),
    heights: Float32Array.from(heights),
  };
}

function stubWorld(getHeight: (x: number, z: number) => number | null): WorldData {
  return {
    getHeight,
    hw: 3,
    km: 1,
    bounds: { minX: 0, maxX: 20, minZ: 0, maxZ: 20 },
    maxAltitude: 1300,
  } as unknown as WorldData;
}

test('altitude sampling follows the two rendered triangles and their edges', () => {
  const terrain = terrainWith([100, 110, 120, 130, 140, 150, 160, 170, 180]);
  assert.equal(sampleAltitude(terrain, 2.5, 2.5), 110, 'triangle A-B-C');
  assert.equal(sampleAltitude(terrain, 7.5, 7.5), 130, 'triangle B-D-C');
  assert.equal(sampleAltitude(terrain, 20, 5), 135, 'last column is still in the grid');
  assert.equal(sampleAltitude(terrain, 30, 5), null, 'outside the grid stays absent');
});

test('the runtime and the bake read the same triangles', () => {
  const terrain = terrainWith([100, 110, 120, 130, 140, 150, 160, 170, 180]);
  for (const [x, z] of [[2.5, 2.5], [7.5, 7.5], [20, 5], [30, 5], [10, 10]]) {
    assert.equal(sampleAltitude(terrain, x, z), bakeSampleHeight(terrain, x, z), `(${x}, ${z})`);
  }
});

test('a NoData cell never becomes zero or a borrowed neighbour altitude', () => {
  const empty = terrainWith([100, 100, 100, 100, 100, 100, 100, 100, 100], 0);
  assert.equal(sampleAltitude(empty, 10, 10), null);

  const partial = terrainWith([100, 100, 100, 100, 100, 100, 100, 100, 100]);
  partial.mask[4] = 0;
  assert.equal(sampleAltitude(partial, 10, 10), null, 'no rendered triangle, no altitude');
  assert.equal(bakeSampleHeight(partial, 10, 10), null, 'the bake agrees with the runtime');
});

test('a guarded sampler refuses an absent altitude and counts the rejection', () => {
  const sampler = createAltitudeSampler(terrainWith([450, 450, 450, 450, 450, 450, 450, 450, 450], 0));
  assert.equal(sampler.heightAt(100, 100), null);
  assert.equal(sampler.rejections.count, 1);
  assert.notEqual(sampler.heightAt(100, 100), 0);
  assert.equal(sampler.rejections.count, 2);
});

test('an object is refused outright outside the municipal DEM', () => {
  const sampler = createAltitudeSampler(terrainWith([450, 450, 450, 450, 450, 450, 450, 450, 450]));
  let built = 0;
  const object = placeObject(sampler.heightAt, 1000, 1000, (y) => { built++; return { y }; });
  assert.equal(object, null);
  assert.equal(built, 0, 'no object receives a Y at all, let alone Y=0');
  assert.equal(sampler.rejections.count, 1);
});

test('physics never substitutes a far terrain or a zero for a missing commune altitude', () => {
  const world = stubWorld(() => null);
  assert.equal(groundHeightAt(world, 'exterior', 10, 10), null);
  assert.equal(clampFlyPosition(world, 'exterior', 10, 500, 10).y, 500);
  assert.equal(groundHeightAt(stubWorld(() => 447), 'apartment', 10, 10), 0);
});

test('the bake emits no geometry at Y=0 when the DEM has no valid cell', () => {
  const before = getAltitudeRejectionCount();
  const terrain = terrainWith([0, 0, 0, 0, 0, 0, 0, 0, 0], 0);
  const city = {
    features: {
      roads: [{ id: 'road', widthM: 5.5, geometry: { type: 'LineString', coordinates: [[0, 10], [20, 10]] } }],
      buildings: [], vegetation: [], waterAreas: [], waterways: [],
    },
    boundary: { type: 'Polygon', coordinates: [[[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]]] },
  };
  const tiles = new Map();
  buildRoadTiles(city, terrain, tiles);
  assert.ok([...tiles.values()].every((tile) => tile.roads.indices.length === 0 && tile.sidewalks.indices.length === 0));

  const overview = buildOverviewMeshes(city, terrain, 10);
  assert.equal(overview.boundary.indices.length, 0);
  assert.ok(getAltitudeRejectionCount() > before, 'missing altitudes are counted, not invented');
});
