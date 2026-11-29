import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const sectorDir = path.resolve('public/data/sectors');

test('les deux secteurs importés (Vieille ville / Val Vert) sont décodables', () => {
  for (const id of ['oldtown', 'valvert', 'merged']) {
    const file = path.join(sectorDir, `${id}.json`);
    assert.ok(fs.existsSync(file), `${id}.json manquant — lancer npm run import:sectors`);
    const D = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      R: number;
      km: number;
      kv: number;
      H: string;
      M: string;
      B: string;
      TR: string;
      wp: unknown[];
      benches: unknown[];
      door: number[];
      schoolDoor: number[];
    };
    const hw = id === 'merged' ? 321 : 161;
    const half = (hw - 1) / 2;
    const len = (key: 'H' | 'M' | 'B' | 'TR') => Buffer.from(D[key], 'base64').length;
    assert.equal(len('H'), hw * hw);
    assert.ok(len('M') >= Math.ceil((D.R * D.R) / 8));
    assert.equal(len('B') % 6, 0, 'géométrie B tronquée');
    assert.equal(len('TR') % 6, 0, 'arbres TR tronqués');
    assert.ok(D.km > 0 && D.kv > 0);
    assert.ok(D.wp.length >= 14);
    assert.ok(D.benches.length >= 3);
    for (const key of ['door', 'schoolDoor'] as const) {
      assert.equal(D[key].length, 2);
      assert.ok(D[key][0] >= -half && D[key][0] <= half);
      assert.ok(D[key][1] >= -half && D[key][1] <= half);
    }

    if (id === 'merged') {
      const mask = Buffer.from(D.M, 'base64');
      const rr = D.R;
      const cell = (hw - 1) / rr;
      const blocked = (gx: number, gy: number) => {
        const i = Math.floor((gx + half) / cell);
        const j = Math.floor((gy + half) / cell);
        const bit = j * rr + i;
        return (mask[bit >> 3] >> (7 - (bit & 7))) & 1;
      };
      assert.equal(blocked(0, 12), 0, 'la Rue de Loverchy doit rester traversable à la jointure');
      assert.equal(blocked(-30, 46), 0, 'la rue doit être continue côté vieille ville');
    }
  }
});

test('continuité des hauteurs entre la Vieille ville et le Val Vert', () => {
  const D = JSON.parse(fs.readFileSync(path.join(sectorDir, 'merged.json'), 'utf8')) as {
    hw: number; kv: number; H: string;
  };
  const bytes = Buffer.from(D.H, 'base64');
  const height = (i: number, j: number) => (bytes[j * D.hw + i] / 15) * D.kv;
  let max = 0, sum = 0, n = 0;
  // Zone où les deux relevés ont des données (les bords du Val Vert sont vides).
  for (let j = 110; j <= 210; j++) {
    const delta = Math.abs(height(159, j) - height(161, j));
    max = Math.max(max, delta);
    sum += delta;
    n++;
  }
  assert.ok(sum / n < 8, `saut moyen de ${(sum / n).toFixed(1)} m à la couture`);
  assert.ok(max < 25, `saut maximal de ${max.toFixed(1)} m à la couture`);
});

test('tous les chunks binaires sont complets et décodables', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(sectorDir, '..', 'baked', 'manifest.json'), 'utf8')) as {
    sectors: Record<string, { lods: Record<string, { tiles: Array<{ file: string; vertices: number; triangles: number }> }>; buildings?: Record<string, { tiles: Array<{ file: string; vertices: number; triangles: number }> }> }>;
  };
  const bakedDir = path.resolve(sectorDir, '..', 'baked');
  for (const sector of Object.values(manifest.sectors)) {
    const groups = [sector.lods.lod1, sector.buildings?.lod1].filter(Boolean);
    for (const group of groups) {
      for (const tile of group!.tiles) {
        const buffer = fs.readFileSync(path.join(bakedDir, tile.file));
        assert.ok(buffer.length >= 32, `${tile.file} trop court`);
        assert.equal(buffer.readUInt32LE(0), 0x56564231, `${tile.file} magic invalide`);
        const vertices = buffer.readUInt32LE(8);
        const indices = buffer.readUInt32LE(12);
        assert.equal(vertices, tile.vertices, `${tile.file} compteur de sommets`);
        assert.equal(indices / 3, tile.triangles, `${tile.file} compteur de triangles`);
        assert.equal(buffer.length, 32 + vertices * 9 + indices * 4, `${tile.file} tronqué`);
      }
    }
  }
});
