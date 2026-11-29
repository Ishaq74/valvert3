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
        return (mask[j * rr + (i >> 3)] >> (7 - (i & 7))) & 1;
      };
      assert.equal(blocked(0, 12), 0, 'la Rue de Loverchy doit rester traversable à la jointure');
      assert.equal(blocked(-30, 46), 0, 'la rue doit être continue côté vieille ville');
    }
  }
});
