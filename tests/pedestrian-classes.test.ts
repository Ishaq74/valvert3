import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPedestrianNetwork,
  createCityCollisionIndex,
  isCityPositionBlocked,
  roadSurfaceClass,
} from '../src/engine/cityNavigation';

test('la classe source de voie est propagée au graphe', () => {
  assert.equal(roadSurfaceClass({ surfacePosition: '1' }), 'bridge');
  assert.equal(roadSurfaceClass({ surfacePosition: '-1' }), 'tunnel');
  assert.equal(roadSurfaceClass({ surfacePosition: '2' }), 'upper-level');
  assert.equal(roadSurfaceClass({}), 'ground');

  const network = buildPedestrianNetwork(
    [
      {
        id: 'ground',
        nature: 'Rue résidentielle',
        surfacePosition: '0',
        geometry: {
          type: 'LineString',
          coordinates: [
            [0, 0],
            [80, 0],
          ],
        },
      },
      {
        id: 'bridge',
        nature: 'Rue résidentielle',
        surfacePosition: '1',
        geometry: {
          type: 'LineString',
          coordinates: [
            [40, 0],
            [120, 0],
          ],
        },
      },
    ],
    { sampleSpacingM: 10, snapDistanceM: 4 },
  );

  const groundNodes = network.points
    .map((point, index) => ({ point, index }))
    .filter(({ index }) => network.levels[index] === 'ground');
  const bridgeNodes = network.points
    .map((point, index) => ({ point, index }))
    .filter(({ index }) => network.levels[index] === 'bridge');
  assert.ok(groundNodes.length > 0 && bridgeNodes.length > 0);
  for (const ground of groundNodes) {
    for (const bridge of bridgeNodes) {
      assert.equal(network.adjacency[ground.index].includes(bridge.index), false, 'pas de saut entre niveaux');
    }
  }
});

test('un trajet de régression traverse une frontière de tuile et un pont', () => {
  const network = buildPedestrianNetwork(
    [
      {
        id: 'bridge-across-tile',
        nature: 'Rue résidentielle',
        surfacePosition: '1',
        geometry: {
          type: 'LineString',
          coordinates: [
            [460, 0],
            [540, 0],
          ],
        },
      },
    ],
    { sampleSpacingM: 10, snapDistanceM: 4 },
  );
  const route = network.findPath([460, 0], [540, 0], 'bridge');
  assert.ok(route.length >= 2, 'le pont reste traversable de bout en bout');
  assert.ok(
    network.points[route[0]][0] < 500 && network.points[route.at(-1)!][0] > 500,
    'frontière de tuile traversée',
  );
});

test('un cours d’eau bloque le sol mais pas un pont', () => {
  const city = {
    frame: { bounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 } },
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
      buildings: [],
      waterAreas: [],
      waterways: [
        {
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
  const collision = createCityCollisionIndex(city, 20);
  assert.equal(isCityPositionBlocked(collision, 0, 0, 0.2), true);
  assert.equal(isCityPositionBlocked(collision, 0, 0, 0.2, 'bridge'), false);
});
