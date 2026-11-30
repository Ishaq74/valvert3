import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveStoryBuildingId } from '../src/engine/annecyWorldLoader';

const rectangle = (minX: number, minZ: number, maxX: number, maxZ: number) => ({
  type: 'Polygon',
  coordinates: [[
    [minX, minZ],
    [maxX, minZ],
    [maxX, maxZ],
    [minX, maxZ],
    [minX, minZ],
  ]],
});

test('une adresse résidentielle privilégie le logement principal plutôt qu’une petite annexe au point BAN', () => {
  const city = {
    features: {
      buildings: [
        {
          id: 'annex',
          usage: 'Indifférencié',
          geometry: rectangle(-0.5, -0.5, 0.5, 0.5),
        },
        {
          id: 'residential-main',
          usage: 'Résidentiel',
          geometry: rectangle(0.8, -2, 12, 12),
        },
      ],
    },
  };
  const place = {
    id: 'karimHome',
    label: '9 rue du Val Vert',
    resident: 'Karim',
    x: 0,
    z: 0,
  };

  assert.equal(resolveStoryBuildingId(city as never, place as never), 'residential-main');
});

test('une adresse de lycée utilise le bâtiment principal dans l’emprise BD TOPO du campus', () => {
  const city = {
    features: {
      buildings: [
        {
          id: 'gatehouse',
          usage: 'Indifférencié',
          geometry: rectangle(-0.5, -0.5, 0.5, 0.5),
        },
        {
          id: 'school-main',
          usage: 'Commercial et services',
          geometry: rectangle(8, 8, 28, 28),
        },
        {
          id: 'school-small-annex',
          usage: 'Commercial et services',
          geometry: rectangle(2, 2, 5, 5),
        },
      ],
    },
  };
  const campus = {
    id: 'lycee-gabriel-faure',
    name: 'Lycée Gabriel Fauré',
    geometry: rectangle(-10, -10, 40, 40),
  };
  const place = {
    id: 'school',
    label: '2 avenue du Rhône · Lycée Gabriel Fauré',
    resident: null,
    x: 0,
    z: 0,
  };

  assert.equal(
    resolveStoryBuildingId(city as never, place as never, campus as never),
    'school-main',
  );
});
