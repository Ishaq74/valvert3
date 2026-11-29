import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { importSource } from '../scripts/import-source.mjs';

const dataDir = path.resolve('public/data');
const worldPath = path.join(dataDir, 'world.json');
const manifestPath = path.join(dataDir, 'baked', 'manifest.json');

interface WorldFile {
  hw: number;
  R: number;
  kv: number;
  H: string;
  M: string;
  B: string;
  TR: string;
  wp: unknown[];
  adj: number[][];
  benches: unknown[];
  connector?: unknown;
  frame?: { crs: string };
}

test('les arbres EZ-Tree sont cuits dans le monde', () => {
  const parsed = JSON.parse(fs.readFileSync(worldPath, 'utf8')) as {
    trees?: Array<{ name: string; leaves: { uv: string | null; triangles: number } }>;
  };
  const trees = parsed.trees;
  assert.ok(trees && trees.length === 3, 'trois espèces générées à l authoring');
  assert.deepEqual(
    trees.map((t) => t.name),
    ['aspen', 'oak', 'pine'],
  );
  for (const tree of trees) {
    assert.ok(tree.leaves.uv, 'les feuilles doivent porter des UV pour la texture alpha');
    assert.ok(tree.leaves.triangles > 0);
  }
});

test('le pipeline produit un seul monde, sans fichier par source', () => {
  assert.ok(fs.existsSync(worldPath), 'public/data/world.json manquant — lancer npm run prepare:world');
  const legacyDir = path.join(dataDir, 'sectors');
  const leftovers = fs.existsSync(legacyDir) ? fs.readdirSync(legacyDir).filter((f) => f.endsWith('.json')) : [];
  assert.deepEqual(leftovers, [], 'aucun JSON par source ne doit rester dans la sortie');
});

test('le monde unique conserve les apports des deux sources', async () => {
  const world = JSON.parse(fs.readFileSync(worldPath, 'utf8')) as WorldFile;
  const oldtown = await importSource('data_sources/oldtown_annecy/model.obj');
  const valvert = await importSource('data_sources/valvert_loverchy/model.obj');

  assert.equal(world.wp.length, oldtown.survey.wp.length + valvert.survey.wp.length);
  assert.equal(world.benches.length, oldtown.survey.benches.length + valvert.survey.benches.length);
  assert.equal(
    Buffer.from(world.TR, 'base64').length,
    Buffer.from(oldtown.survey.TR, 'base64').length + Buffer.from(valvert.survey.TR, 'base64').length,
  );
  const buildingBytes = Buffer.from(world.B, 'base64');
  const buildingQ = new Int16Array(buildingBytes.buffer, buildingBytes.byteOffset, buildingBytes.length / 2);
  const heights = new Set<number>();
  for (let i = 2; i < buildingQ.length; i += 3) heights.add(buildingQ[i]);
  assert.ok(buildingBytes.length / 18 > 20000, 'vrais triangles de bâtiments, pas des blocs de masque');
  assert.ok(heights.size > 100, 'les bâtiments ont des hauteurs variées');
  assert.equal(world.connector, undefined, 'aucun ruban artificiel');
  assert.ok(world.frame, 'le repère documenté est conservé');

  const bytes = Buffer.from(world.H, 'base64');
  const height = (i: number, j: number) => (bytes[j * world.hw + i] / 15) * world.kv;
  for (const [from, to] of [
    [40, 150],
    [170, 280],
  ] as const) {
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (let j = from; j < to; j++)
      for (let i = from; i < to; i++) {
        const h = height(i, j);
        if (h < min) min = h;
        if (h > max) max = h;
      }
    assert.ok(max - min > 5, `la moitié ${from}-${to} du monde doit contenir un relief réel`);
  }
});

test('la continuité et la connectivité du monde sont vérifiables', () => {
  const world = JSON.parse(fs.readFileSync(worldPath, 'utf8')) as WorldFile;
  const bytes = Buffer.from(world.H, 'base64');
  const height = (i: number, j: number) => (bytes[j * world.hw + i] / 15) * world.kv;
  let max = 0;
  let sum = 0;
  let n = 0;
  for (let j = 110; j <= 210; j++) {
    const delta = Math.abs(height(159, j) - height(161, j));
    max = Math.max(max, delta);
    sum += delta;
    n++;
  }
  assert.ok(sum / n < 8, `saut moyen de ${(sum / n).toFixed(1)} m à la jonction`);
  assert.ok(max < 25, `saut maximal de ${max.toFixed(1)} m à la jonction`);

  const seen = new Set<number>([0]);
  const queue = [0];
  while (queue.length > 0) {
    const at = queue.shift()!;
    for (const next of world.adj[at] ?? []) {
      if (next >= 0 && next < world.wp.length && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  assert.equal(seen.size, world.wp.length, 'le graphe de marche doit relier les deux apports');
});

test('le manifeste cuit ne contient qu un seul monde', () => {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    sectors?: unknown;
    world?: {
      lods: Record<string, { tiles: Array<{ file: string; vertices: number; triangles: number }> }>;
    };
  };
  assert.equal(manifest.sectors, undefined, 'plus de concept de secteur dans le manifeste');
  assert.ok(manifest.world);
  const world = manifest.world;
  for (const tile of world.lods.lod1.tiles) {
    const buffer = fs.readFileSync(path.join(dataDir, 'baked', tile.file));
    assert.equal(buffer.length >= 32, true);
    assert.equal(buffer.readUInt32LE(0), 0x56564231);
  }
});
