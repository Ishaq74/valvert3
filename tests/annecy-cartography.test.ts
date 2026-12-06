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
  rasterizeBoundaryMask,
} from '../scripts/fetch-annecy-terrain.mjs';
import { buildBuildingTiles, buildOverviewMeshes, buildRoadTiles } from '../scripts/bake-annecy-tiles.mjs';
import { createTerrainColorIndex } from '../src/engine/annecyWorldLoader';
import {
  buildPedestrianNetwork,
  containsPolygon,
  createCityCollisionIndex,
  findCityWalkStart,
  isCityPositionBlocked,
  linePaths,
  polygonRings,
} from '../src/engine/cityNavigation';

const square = {
  type: 'Polygon',
  coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
};

type MeshLike = { indices: number[]; positions: number[] };

function triangleAreaXZ(mesh: MeshLike): number {
  let area = 0;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const ids = mesh.indices.slice(i, i + 3);
    const points = ids.map((index) => [
      mesh.positions[index * 3],
      mesh.positions[index * 3 + 2],
    ]);
    area += Math.abs(
      points[0][0] * (points[1][1] - points[2][1]) +
      points[1][0] * (points[2][1] - points[0][1]) +
      points[2][0] * (points[0][1] - points[1][1]),
    ) / 2;
  }
  return area;
}

function meshBoundsXZ(mesh: MeshLike): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    minX = Math.min(minX, mesh.positions[i]);
    maxX = Math.max(maxX, mesh.positions[i]);
    minZ = Math.min(minZ, mesh.positions[i + 2]);
    maxZ = Math.max(maxZ, mesh.positions[i + 2]);
  }
  return { minX, maxX, minZ, maxZ };
}

const annecyFixtureBoundary = {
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

test('polygon rings keep the outer ring and its hole as separate levels', () => {
  const polygons = polygonRings({
    type: 'Polygon',
    coordinates: [
      [[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]],
      [[5, 5], [15, 5], [15, 15], [5, 15], [5, 5]],
    ],
  });
  assert.equal(polygons.length, 1);
  assert.equal(polygons[0].length, 2);
  assert.deepEqual(polygons[0][1][0], [5, 5]);
  assert.equal(containsPolygon([2, 2], polygons[0]), true);
  assert.equal(containsPolygon([10, 10], polygons[0]), false, 'the hole is walkable');
});

test('multipolygon keeps every part and its own rings', () => {
  const polygons = polygonRings({
    type: 'MultiPolygon',
    coordinates: [
      [[[0, 0], [10, 0], [10, 10], [0, 0]]],
      [[[20, 20], [30, 20], [30, 30], [20, 20]]],
    ],
  });
  assert.equal(polygons.length, 2);
  assert.equal(polygons[0][0][0][0], 0);
  assert.equal(polygons[1][0][0][0], 20);
  assert.equal(containsPolygon([25, 25], polygons[1]), true);
});

type ColorCity = Parameters<typeof createTerrainColorIndex>[0];

function colorCity(features: Record<string, unknown[]>): ColorCity {
  return { features } as unknown as ColorCity;
}

test('a watercourse line keeps its colour region instead of being flattened away', () => {
  const index = createTerrainColorIndex(colorCity({
    vegetation: [],
    waterAreas: [],
    waterways: [{ geometry: { type: 'LineString', coordinates: [[0, 0], [20, 0]] } }],
    buildings: [],
  }));
  const water = new Float32Array(3), grass = new Float32Array(3);
  index.write(10, 0, 1, water, 0);
  index.write(10, 100, 1, grass, 0);
  assert.ok(water[2] > water[1], 'the watercourse itself is blue');
  assert.ok(grass[2] < grass[1], 'ground far from the watercourse stays grass');
});

test('colour regions leave polygon holes at the base terrain colour', () => {
  const empty = createTerrainColorIndex(colorCity({
    vegetation: [], waterAreas: [], waterways: [], buildings: [],
  }));
  const forested = createTerrainColorIndex(colorCity({
    vegetation: [{
      nature: 'Forêt',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [[0, 0], [30, 0], [30, 30], [0, 30], [0, 0]],
          [[10, 10], [20, 10], [20, 20], [10, 20], [10, 10]],
        ],
      },
    }],
    waterAreas: [], waterways: [], buildings: [],
  }));
  const baseline = new Float32Array(3), outside = new Float32Array(3), hole = new Float32Array(3);
  empty.write(15, 15, 1, baseline, 0);
  forested.write(5, 5, 1, outside, 0);
  forested.write(15, 15, 1, hole, 0);
  assert.notDeepEqual([...outside], [...baseline], 'the outer ring recolours the ground');
  assert.deepEqual([...hole], [...baseline], 'the hole keeps the base colour');
});

test('multi-segment line keeps each of its lines and their real length', () => {
  const paths = linePaths({
    type: 'MultiLineString',
    coordinates: [
      [[0, 0], [10, 0], [10, 10]],
      [[20, 0], [30, 0]],
    ],
  });
  assert.equal(paths.length, 2);
  assert.deepEqual(paths[0], [[0, 0], [10, 0], [10, 10]]);
  let length = 0;
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      length += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    }
  }
  assert.equal(length, 30);
});

test('city package keeps a local metric frame and a local boundary', () => {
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
  const packageData = buildAnnecyCityPackage(annecyFixtureBoundary, fixture);
  assert.equal(packageData.city.insee, '74010');
  assert.equal(packageData.frame.crs, 'EPSG:2154');
  assert.equal(packageData.frame.units, 'metres');
  assert.ok(packageData.areaKm2 > 45);
  assert.ok(packageData.boundary);
});

test('BD TOPO BAN fields produce named streets and measured road widths', () => {
  const fixture = {
    roads: [{
      properties: {
        cleabs: 'route-1',
        nom_collaboratif_gauche: 'Rue des Tests',
        largeur_de_chaussee: 5.5,
        nombre_de_voies: 2,
        urbain: true,
      },
      geometry: { type: 'LineString', coordinates: [[3.01, 46.51], [3.02, 46.52]] },
    }],
    namedRoads: [{
      properties: {
        cleabs: 'voie-1',
        nom_voie_ban: 'Avenue du Test',
        nom_collaboratif: 'Avenue du Test',
      },
      geometry: { type: 'MultiLineString', coordinates: [[[3.01, 46.51], [3.02, 46.52]]] },
    }],
    buildings: [{
      properties: { id: 'building-1', hauteur: 8 },
      geometry: {
        type: 'Polygon',
        coordinates: [[[3.03, 46.53], [3.031, 46.53], [3.031, 46.531], [3.03, 46.531], [3.03, 46.53]]],
      },
    }],
  };
  const city = buildAnnecyCityPackage(annecyFixtureBoundary, fixture) as unknown as {
    features: {
      roads: Array<{ name: string; widthM: number; lanes: number; urban: boolean }>;
    };
    labels: { streets: Array<{ text: string }> };
  };
  assert.equal(city.features.roads[0].name, 'Rue des Tests');
  assert.equal(city.features.roads[0].widthM, 5.5);
  assert.equal(city.features.roads[0].lanes, 2);
  assert.equal(city.features.roads[0].urban, true, 'boolean URBAIN must survive property normalization');
  assert.ok(city.labels.streets.some((label) => label.text === 'Avenue du Test'));
});

test('BD TOPO 3.5 toponymy graphies become sector labels', () => {
  const fixture = {
    roads: [{
      properties: { cleabs: 'road-2', nom_collaboratif_gauche: 'Rue des Aravis' },
      geometry: { type: 'LineString', coordinates: [[3.01, 46.51], [3.02, 46.52]] },
    }],
    buildings: [{
      properties: { cleabs: 'building-2', hauteur: 8 },
      geometry: {
        type: 'Polygon',
        coordinates: [[[3.03, 46.53], [3.031, 46.53], [3.031, 46.531], [3.03, 46.531], [3.03, 46.53]]],
      },
    }],
    toponyms: [{
      properties: {
        cleabs: 'toponym-1',
        graphie_du_toponyme: 'Bois des Prés',
        nature_de_l_objet: 'Lieu-dit',
        nature_detaillee_de_l_objet: 'Espace boisé',
        classe_de_l_objet: 'Toponymie',
      },
      geometry: { type: 'Point', coordinates: [3.04, 46.54] },
    }],
  };
  const city = buildAnnecyCityPackage(annecyFixtureBoundary, fixture) as unknown as {
    labels: { sectors: Array<{ text: string }> };
  };
  assert.ok(city.labels.sectors.some((label) => label.text === 'Bois des Prés'));
});

test('pedestrian graph welds intersecting roads and finds a walkable A-star route', () => {
  const network = buildPedestrianNetwork([
    {
      id: 'horizontal',
      nature: 'Rue résidentielle',
      geometry: { type: 'LineString', coordinates: [[0, 0], [100, 0]] },
    },
    {
      id: 'vertical',
      nature: 'Rue résidentielle',
      geometry: { type: 'LineString', coordinates: [[50, -50], [50, 50]] },
    },
    {
      id: 'motorway',
      nature: 'Route à caractère autoroutier',
      pedestrianAccess: 'no',
      geometry: { type: 'LineString', coordinates: [[0, 20], [100, 20]] },
    },
  ], { sampleSpacingM: 20, snapDistanceM: 8 });

  const route = network.findPath([0, 0], [50, 50]);
  assert.ok(route.length >= 4);
  assert.equal(route[0], network.nearestNode(0, 0));
  assert.equal(route[route.length - 1], network.nearestNode(50, 50));
  for (let i = 1; i < route.length; i++) {
    assert.ok(network.adjacency[route[i - 1]].includes(route[i]));
    const a = network.points[route[i - 1]];
    const b = network.points[route[i]];
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) <= 50);
  }
  assert.ok(
    !network.points.some((point) => Math.abs(point[1] - 20) < 0.1),
    'roads with pedestrian access=no are omitted from the pedestrian graph',
  );
});

test('city walk collision respects municipal border, buildings and courtyards', () => {
  const city = {
    frame: { bounds: { minX: 0, maxX: 100, minZ: 0, maxZ: 100 } },
    boundary: {
      type: 'Polygon',
      coordinates: [[[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]]],
    },
    features: {
      buildings: [{
        geometry: {
          type: 'Polygon',
          coordinates: [
            [[20, 20], [60, 20], [60, 60], [20, 60], [20, 20]],
            [[35, 35], [45, 35], [45, 45], [35, 45], [35, 35]],
          ],
        },
      }],
      waterAreas: [{
        geometry: {
          type: 'Polygon',
          coordinates: [[[70, 70], [90, 70], [90, 90], [70, 90], [70, 70]]],
        },
      }],
      roads: [{
        geometry: { type: 'LineString', coordinates: [[5, 50], [95, 50]] },
      }],
    },
  };
  const collision = createCityCollisionIndex(city, 10);
  assert.equal(isCityPositionBlocked(collision, 25, 25), true);
  assert.equal(isCityPositionBlocked(collision, 40, 40), false, 'courtyard hole remains walkable');
  assert.equal(isCityPositionBlocked(collision, 80, 80), true, 'water surface is blocked');
  assert.equal(isCityPositionBlocked(collision, 105, 50), true, 'commune edge is respected');
  assert.equal(
    isCityPositionBlocked(collision, 0.2, 50, 0.42),
    true,
    'walking capsule must stay entirely inside municipal boundary',
  );
  const start = findCityWalkStart(city, collision);
  assert.ok(start[0] >= 0 && start[0] <= 100);
  assert.ok(!isCityPositionBlocked(collision, start[0], start[1], 0));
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

test('scanline terrain mask preserves holes in the municipal polygon', () => {
  const polygonWithHole = {
    type: 'Polygon',
    coordinates: [
      [[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]],
      [[5, 5], [15, 5], [15, 15], [5, 15], [5, 5]],
    ],
  };
  const mask = rasterizeBoundaryMask(polygonWithHole, 0, 0, 3, 3, 10);
  assert.equal(mask.length, 9);
  assert.equal(mask[0], 1);
  assert.equal(mask[4], 0);
  assert.equal(mask[8], 1);
});

test('urban BD TOPO road classification generates sidewalk ribbon meshes', () => {
  const terrain = {
    header: { grid: { width: 3, height: 3, stepM: 10, originX: 0, originZ: 0 } },
    mask: new Uint8Array(9).fill(1),
    heights: new Float32Array(9).fill(100),
  };
  const city = {
    features: {
      roads: [{
        id: 'urban-street',
        widthM: 5.5,
        urban: true,
        nature: 'Route à 1 chaussée',
        geometry: { type: 'LineString', coordinates: [[0, 10], [20, 10]] },
      }],
    },
  };
  const tiles = new Map();
  const stats = buildRoadTiles(city, terrain, tiles);
  assert.equal(stats.maxSegmentLengthM, 4, 'a 20 m road is resampled every 4 m');
  const tile = tiles.get('0_0');
  assert.ok(tile);
  assert.ok(Math.abs(triangleAreaXZ(tile.roads) - 110) < 1e-4, '20 m × 5.5 m of asphalt');
  assert.ok(Math.abs(triangleAreaXZ(tile.sidewalks) - 60) < 1e-4, '20 m × 1.5 m on both sides');
  const extent = meshBoundsXZ(tile.sidewalks);
  assert.ok(Math.abs(extent.minX) < 1e-4 && Math.abs(extent.maxX - 20) < 1e-4);
  assert.ok(Math.abs(extent.minZ - (10 - 2.75 - 1.5)) < 1e-4);
  assert.ok(Math.abs(extent.maxZ - (10 + 2.75 + 1.5)) < 1e-4);
  const sidewalk = tile.sidewalks;
  assert.ok(sidewalk.indices.length > 0);

  for (let i = 0; i < sidewalk.indices.length; i += 3) {
    const [ia, ib, ic] = sidewalk.indices.slice(i, i + 3);
    const a = sidewalk.positions.slice(ia * 3, ia * 3 + 3);
    const b = sidewalk.positions.slice(ib * 3, ib * 3 + 3);
    const d = sidewalk.positions.slice(ic * 3, ic * 3 + 3);
    const abx = b[0] - a[0];
    const abz = b[2] - a[2];
    const acx = d[0] - a[0];
    const acz = d[2] - a[2];
    const normalY = abz * acx - abx * acz;
    assert.ok(normalY > 0, 'both sidewalk sides must have upward-facing triangle winding');
  }
});

test('road ribbons split cleanly across adjacent 500 m tiles without overlap', () => {
  const width = 53;
  const height = 3;
  const terrain = {
    header: { grid: { width, height, stepM: 10, originX: 0, originZ: 0 } },
    mask: new Uint8Array(width * height).fill(1),
    heights: new Float32Array(width * height).fill(100),
  };
  const city = {
    features: {
      roads: [{
        id: 'tile-crossing-road',
        widthM: 5.5,
        urban: false,
        geometry: { type: 'LineString', coordinates: [[490, 10], [510, 10]] },
      }],
    },
  };
  const tiles = new Map();
  const stats = buildRoadTiles(city, terrain, tiles);
  assert.equal(stats.maxSegmentLengthM, 4, 'the crossing road is resampled every 4 m');
  assert.ok(tiles.has('0_0') && tiles.has('1_0'));

  for (const [key, tile] of tiles) {
    const [tx, tz] = key.split('_').map(Number);
    const extent = meshBoundsXZ(tile.roads);
    assert.ok(extent.minX >= tx * 500 - 1e-4 && extent.maxX <= (tx + 1) * 500 + 1e-4,
      `${key} asphalt stays inside its own tile`);
    assert.ok(extent.minZ >= tz * 500 - 1e-4 && extent.maxZ <= (tz + 1) * 500 + 1e-4,
      `${key} asphalt stays inside its own tile`);
  }
  const first = triangleAreaXZ(tiles.get('0_0')!.roads);
  const second = triangleAreaXZ(tiles.get('1_0')!.roads);
  assert.ok(Math.abs(first - 55) < 1e-4, `expected 55 m² before the boundary, got ${first}`);
  assert.ok(Math.abs(second - 55) < 1e-4, `expected 55 m² after the boundary, got ${second}`);
  assert.ok(Math.abs(first + second - 110) < 1e-4, 'no overlap and no gap at the tile boundary');
});

test('municipal overview bakes terrain, road, building and boundary meshes', () => {
  const terrain = {
    header: { grid: { width: 3, height: 3, stepM: 10, originX: 0, originZ: 0 } },
    mask: new Uint8Array(9).fill(1),
    heights: new Float32Array(9).fill(100),
  };
  const city = {
    features: {
      roads: [{
        geometry: { type: 'LineString', coordinates: [[0, 10], [20, 10]] },
      }],
      buildings: [{
        heightM: 8,
        geometry: {
          type: 'Polygon',
          coordinates: [[[5, 5], [15, 5], [15, 15], [5, 15], [5, 5]]],
        },
      }],
      waterAreas: [{
        geometry: {
          type: 'Polygon',
          coordinates: [[[0, 0], [8, 0], [8, 8], [0, 8], [0, 0]]],
        },
      }],
      vegetation: [{
        geometry: {
          type: 'Polygon',
          coordinates: [[[12, 12], [20, 12], [20, 20], [12, 20], [12, 12]]],
        },
      }],
      waterways: [{
        geometry: { type: 'LineString', coordinates: [[0, 15], [20, 15]] },
      }],
    },
    boundary: {
      type: 'Polygon',
      coordinates: [[[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]]],
    },
  };
  const overview = buildOverviewMeshes(city, terrain, 10);
  assert.ok(overview.terrain.indices.length > 0);
  assert.ok(overview.roads.indices.length >= 2);
  assert.ok(overview.buildings.indices.length >= 8);
  assert.ok(overview.boundary.indices.length >= 8);
  assert.ok(overview.water.indices.length > 0);
  assert.ok(overview.vegetation.indices.length > 0);
  assert.ok(overview.waterways.indices.length > 0);
});

test('building baker extrudes the real footprint and keeps roof faces upward', () => {
  const terrain = {
    header: { grid: { width: 3, height: 3, stepM: 10, originX: 0, originZ: 0 } },
    mask: new Uint8Array(9).fill(1),
    heights: new Float32Array(9).fill(100),
  };
  const city = {
    features: {
      buildings: [{
        id: 'building-square',
        groundElevationM: 100,
        roofElevationM: 110,
        floorCount: 3,
        geometry: {
          type: 'Polygon',
          coordinates: [[[10, 10], [20, 10], [20, 20], [10, 20], [10, 10]]],
        },
      }],
    },
  };
  const tiles = new Map();
  const stats = buildBuildingTiles(city, terrain, tiles);
  const tile = tiles.get('0_0');
  assert.equal(stats.buildingParts, 1);
  assert.equal(stats.measuredHeights, 1);
  assert.ok(tile);
  assert.equal(tile.buildingFeatures.size, 1);
  assert.equal(tile.buildings.indices.length / 3, 10);

  const mesh = tile.buildings;
  const [ia, ib, ic] = mesh.indices;
  const a = mesh.positions.slice(ia * 3, ia * 3 + 3);
  const b = mesh.positions.slice(ib * 3, ib * 3 + 3);
  const c = mesh.positions.slice(ic * 3, ic * 3 + 3);
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const normalY = ab[2] * ac[0] - ab[0] * ac[2];
  assert.ok(normalY > 0, 'roof triangle winding must face upward');
});
