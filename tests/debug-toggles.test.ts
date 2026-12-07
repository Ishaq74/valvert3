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
  for (const code of ['F3', 'F4', 'KeyF', 'BracketLeft', 'KeyM']) {
    assert.match(app, new RegExp(`DEV_TOOLS && (?:\\()?[^\\n]*${code}`), `${code} non protégé`);
  }
  assert.match(app, /DEV_TOOLS && mode === 'play'/);
  assert.match(app, /devTools={DEV_TOOLS}/);
  const hud = read('src/components/HudOverlay.tsx');
  assert.match(hud, /devTools && \(/);
  const renderer = read('src/engine/WorldRenderer.ts');
  assert.match(renderer, /if \(import\.meta\.env\.PROD\) return;\s*\n\s*this\.buildDebugOverlays\(\)/);
});

test('les bascules ne fabriquent pas d’altitude', () => {
  const renderer = read('src/engine/WorldRenderer.ts');
  assert.doesNotMatch(renderer, /getHeight\([^)]*\)\s*\?\?\s*450/);
});

test('les bascules ne réécrivent pas les données', () => {
  const renderer = read('src/engine/WorldRenderer.ts');
  assert.match(renderer, /applyDebugVisuals\(\)/);
  assert.match(renderer, /setCoarseAlways\(!debug\.lod\)/);
  assert.doesNotMatch(renderer, /applyDebugVisuals[\s\S]{0,1200}writeFile/);
});
