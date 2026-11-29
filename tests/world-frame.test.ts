import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const dataDir = path.resolve('public/data');
const bakedDir = path.resolve('public/data/baked');

interface FrameMetadata {
  crs: string;
  placement: string;
  research: string;
  sources: {
    oldtown: { bbox: number[] | null; note: string };
    valvert: { bbox: number[]; projection: string };
  };
  datum: { shiftMeters: number; note: string };
}

const world = JSON.parse(fs.readFileSync(path.join(dataDir, 'world.json'), 'utf8')) as {
  frame?: FrameMetadata;
};

const manifest = JSON.parse(fs.readFileSync(path.join(bakedDir, 'manifest.json'), 'utf8')) as {
  frame?: FrameMetadata;
};

test('le monde unique documente le repère mesurable et son repli explicite', () => {
  const frame = world.frame;
  assert.ok(frame, 'world.json doit exposer frame');
  assert.match(frame.crs, /EPSG:4326/);
  assert.equal(frame.sources.valvert.projection, 'earth');
  assert.deepEqual(
    frame.sources.valvert.bbox,
    [6.120223849943272, 45.89341436364172, 6.128574787809157, 45.899226577432415],
  );
  assert.equal(frame.sources.oldtown.bbox, null, 'aucun bbox mesuré ne doit être inventé');
  assert.match(frame.sources.oldtown.note, /introuvable/);
  assert.match(frame.placement, /approximation/);
  assert.match(frame.research, /oldtown-georeferencing\.md/);
});

test('le décalage de datum est documenté et partagé par les deux sorties', () => {
  const frame = world.frame;
  assert.ok(frame);
  assert.ok(Number.isFinite(frame.datum.shiftMeters));
  assert.match(frame.datum.note, /erreur|correction|pas un relief/);
  assert.ok(manifest.frame, 'le manifeste cuit doit exposer le même repère');
  assert.deepEqual(manifest.frame, frame);
});
