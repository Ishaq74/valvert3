import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BAKE_CONSTANTS,
  BAKE_VERSION,
  SCHEMA_VERSION,
  generatorFingerprint,
  isManifestReusable,
} from '../scripts/bake-annecy-tiles.mjs';

const context = {
  generatorFingerprint: 'a'.repeat(64),
  cityInsee: '74010',
  citySnapshotRetrievedAt: '2026-11-30T16:18:59.443Z',
  terrainSnapshotRequestedAt: '2026-11-30T16:20:00.000Z',
  terrainStepM: 10,
  originLambert93: [942468.9, 6538276],
  sourceHashes: { city: 'b'.repeat(64), terrain: 'c'.repeat(64), farTerrain: 'd'.repeat(64) },
};

function manifest() {
  return {
    schemaVersion: SCHEMA_VERSION,
    bakeVersion: BAKE_VERSION,
    generatorFingerprint: context.generatorFingerprint,
    city: { insee: context.cityInsee },
    citySnapshotRetrievedAt: context.citySnapshotRetrievedAt,
    terrainSnapshotRequestedAt: context.terrainSnapshotRequestedAt,
    terrainStepM: context.terrainStepM,
    frame: { originLambert93: context.originLambert93 },
    sourceHashes: context.sourceHashes,
    gradingFile: 'grading.json',
    tiles: [{ id: '0_0' }],
    quality: { tileCount: 1, roadTriangles: 2, buildingTriangles: 4 },
  };
}

test('un manifeste à jour est réutilisable', () => {
  assert.equal(isManifestReusable(manifest(), context), true);
});

test('une version, une empreinte ou une source différente invalide le cache', () => {
  assert.equal(isManifestReusable({ ...manifest(), bakeVersion: BAKE_VERSION + 1 }, context), false);
  assert.equal(isManifestReusable({ ...manifest(), schemaVersion: SCHEMA_VERSION + 1 }, context), false);
  assert.equal(isManifestReusable({ ...manifest(), generatorFingerprint: 'e'.repeat(64) }, context), false);
  assert.equal(
    isManifestReusable({ ...manifest(), sourceHashes: { ...context.sourceHashes, city: 'f'.repeat(64) } }, context),
    false,
  );
  assert.equal(isManifestReusable({ ...manifest(), tiles: [] }, context), false);
});

test('le manifeste livré porte des versions distinctes et les empreintes courantes', async () => {
  const current = JSON.parse(fs.readFileSync(path.resolve('public/data/annecy-tiles/manifest.json'), 'utf8'));
  assert.equal(current.schemaVersion, SCHEMA_VERSION);
  assert.equal(current.bakeVersion, BAKE_VERSION);
  assert.ok('schemaVersion' in current && 'bakeVersion' in current, 'versions séparées');
  assert.match(current.generatorFingerprint, /^[0-9a-f]{64}$/);
  assert.equal(current.generatorFingerprint, await generatorFingerprint());
  for (const hash of Object.values(current.sourceHashes ?? {})) {
    assert.match(String(hash), /^[0-9a-f]{64}$/);
  }
  assert.equal(BAKE_CONSTANTS.ROAD_STEP_M, 4);
  assert.equal(BAKE_CONSTANTS.LAKE_LEVEL_M, 447);
  for (const [name, file] of [
    ['city', 'annecy-city.json'],
    ['terrain', 'annecy-terrain.bin'],
    ['farTerrain', 'annecy-far-terrain.bin'],
  ]) {
    const hash = crypto
      .createHash('sha256')
      .update(fs.readFileSync(path.resolve('public/data', file)))
      .digest('hex');
    assert.equal(current.sourceHashes[name], hash, `empreinte ${name} périmée`);
  }
  assert.ok(current.assetSizes, 'tailles des fichiers générés absentes du manifeste');
});

test('le bake est idempotent et la validation n’écrit rien', () => {
  const bake = execFileSync('node', ['scripts/bake-annecy-tiles.mjs'], { encoding: 'utf8' });
  assert.match(bake, /Cache-hit/);
  assert.match(bake, /schéma 2, bake v3/);
  const validation = execFileSync('node', ['scripts/bake-annecy-tiles.mjs', '--validate'], { encoding: 'utf8' });
  assert.match(validation, /Validation :/);
  assert.match(validation, /aucun fichier écrit/);
});

test('aucun cache local n’est suivi par Git', () => {
  const tracked = execFileSync('git', ['ls-files', '--cached', '.cache'], { encoding: 'utf8' });
  assert.equal(tracked.trim(), '');
  assert.match(fs.readFileSync(path.resolve('.gitignore'), 'utf8'), /^\/\.cache\/\r?$/m);
});
