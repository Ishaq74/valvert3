import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerrainColorIndex } from '../src/engine/terrainColors.mjs';

type ColorCity = Parameters<typeof createTerrainColorIndex>[0];
type ColorIndex = ReturnType<typeof createTerrainColorIndex>;

const cityWithWaterways = (waterways: unknown[]): ColorCity =>
  ({
    features: { vegetation: [], waterAreas: [], waterways, buildings: [] },
  }) as unknown as ColorCity;

function colorAt(index: ColorIndex, x: number, z: number): number[] {
  const out = new Float32Array(3);
  index.write(x, z, 1, out, 0);
  return [...out];
}

function isWater(color: number[]): boolean {
  return color[2] > color[1] && color[1] > color[0];
}

test('un ruisseau court conserve sa ligne et colore son axe', () => {
  const index = createTerrainColorIndex(
    cityWithWaterways([
      {
        geometry: {
          type: 'LineString',
          coordinates: [
            [0, 0],
            [6, 0],
          ],
        },
      },
    ]),
  );
  assert.equal(index.waterwayPaths, 1);
  assert.ok(isWater(colorAt(index, 3, 0)), 'l’axe du ruisseau est bleu');
});

test('une rivière multi-segments colore chacun de ses tronçons', () => {
  const index = createTerrainColorIndex(
    cityWithWaterways([
      {
        geometry: {
          type: 'LineString',
          coordinates: [
            [0, 0],
            [10, 0],
            [10, 10],
            [20, 10],
          ],
        },
      },
    ]),
  );
  assert.equal(index.waterwayPaths, 1);
  for (const [x, z] of [
    [5, 0],
    [10, 5],
    [15, 10],
  ]) {
    assert.ok(isWater(colorAt(index, x, z)), `(${x}, ${z}) appartient à la rivière`);
  }
});

test('plusieurs lignes dans une même entité restent des chemins distincts', () => {
  const index = createTerrainColorIndex(
    cityWithWaterways([
      {
        geometry: {
          type: 'MultiLineString',
          coordinates: [
            [
              [0, 0],
              [10, 0],
            ],
            [
              [30, 0],
              [40, 0],
            ],
          ],
        },
      },
    ]),
  );
  assert.equal(index.waterwayPaths, 2);
  assert.ok(isWater(colorAt(index, 5, 0)));
  assert.ok(isWater(colorAt(index, 35, 0)));
  assert.ok(!isWater(colorAt(index, 20, 0)), 'l’écart entre les deux lignes reste du sol');
});

test('les 271 cours d’eau livrés sont tous indexés et colorés', () => {
  const file = path.resolve('public/data/annecy-city.json');
  const city = JSON.parse(fs.readFileSync(file, 'utf8')) as ColorCity;
  const index = createTerrainColorIndex(city);
  assert.equal(index.waterwayPaths, 271);

  const first = city.features.waterways[0].geometry.coordinates as number[][];
  const mid = first[Math.floor(first.length / 2)];
  assert.ok(isWater(colorAt(index, mid[0], mid[1])), 'un cours d’eau BD TOPO réel est coloré');
});
