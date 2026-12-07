import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const read = (file: string) => fs.readFileSync(path.resolve(file), 'utf8');
const KEYS = [
  'relief',
  'ring',
  'tileBorders',
  'roofWireframe',
  'regionColors',
  'water',
  'roads',
  'vegetation',
  'collisions',
  'noData',
  'lod',
];

test('les bascules de diagnostic sont indépendantes', () => {
  const types = read('src/types/game.ts');
  const overlay = read('src/components/DevOverlay.tsx');
  for (const key of KEYS) {
    assert.match(types, new RegExp(`\\b${key}\\b`), `${key} absent de DebugToggles`);
    assert.match(overlay, new RegExp(`['"]${key}['"]`), `${key} absent du panneau`);
    assert.match(overlay, /debug: \{ \.\.\.devState\.debug/);
  }
});

test('les outils développeurs sont absents du profil Release', () => {
  const app = read('src/App.tsx');
  assert.match(app, /const DEV_TOOLS = import\.meta\.env\.DEV/);
  assert.match(app, /DEV_TOOLS && e\.code === 'F3'/);
  assert.match(app, /DEV_TOOLS && e\.code === 'F4'/);
  assert.match(app, /DEV_TOOLS && mode === 'play'/);
});

test('les bascules ne réécrivent pas les données', () => {
  const renderer = read('src/engine/WorldRenderer.ts');
  assert.match(renderer, /applyDebugVisuals\(\)/);
  assert.match(renderer, /setCoarseAlways\(!debug\.lod\)/);
  assert.doesNotMatch(renderer, /applyDebugVisuals[\s\S]{0,1200}writeFile/);
});
