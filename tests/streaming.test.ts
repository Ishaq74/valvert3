import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { BakedStreamer, decodeChunkBuffer, harmonizeOverlayPalette } from '../src/engine/bakedSector';

const bakedDir = path.resolve('public/data/baked');
const manifest = JSON.parse(fs.readFileSync(path.join(bakedDir, 'manifest.json'), 'utf8'));

function useFetch(handler: (url: string) => Promise<Response>): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => handler(String(input))) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

function fileResponse(file: string): Response {
  const buffer = fs.readFileSync(path.join(bakedDir, file));
  return {
    ok: true,
    arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
  } as Response;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test('le streamer valide le manifeste et son premier chunk', async () => {
  const restore = useFetch(async (url) =>
    url.endsWith('manifest.json')
      ? ({ ok: true, json: async () => manifest } as Response)
      : fileResponse(url.split('/').pop()!),
  );
  try {
    const streamer = new BakedStreamer('lod1', null);
    assert.equal(await streamer.init(), true);

    const broken = structuredClone(manifest);
    delete broken.world.lods.lod1.tiles[0].vertices;
    const restore2 = useFetch(async (url) =>
      url.endsWith('manifest.json') ? ({ ok: true, json: async () => broken } as Response) : fileResponse(url.split('/').pop()!),
    );
    const bad = new BakedStreamer('lod1', null);
    assert.equal(await bad.init(), false, 'un champ vertices manquant doit activer le fallback');
    restore2();
  } finally {
    restore();
  }
});

test('update limite les chargements simultanés à quatre tuiles', async () => {
  let active = 0;
  let peak = 0;
  const restore = useFetch(async (url) => {
    if (url.endsWith('manifest.json')) return { ok: true, json: async () => manifest } as Response;
    active++;
    peak = Math.max(peak, active);
    await flush();
    const response = fileResponse(url.split('/').pop()!);
    active--;
    return response;
  });
  try {
    const streamer = new BakedStreamer('lod1', null);
    assert.equal(await streamer.init(), true);
    for (let i = 0; i < 12; i++) {
      streamer.update(new Vector3(0, 10, 0));
      await flush();
    }
    await flush();
    assert.ok(streamer.group.children.length > 0, 'au moins une tuile est chargée');
    assert.ok(peak <= 4, `pic de requêtes simultanées: ${peak}`);
    streamer.dispose();
    assert.equal(streamer.group.children.length, 0);
  } finally {
    restore();
  }
});

test('les bâtiments restent chargés loin de la caméra', async () => {
  const restore = useFetch(async (url) => {
    if (url.endsWith('manifest.json')) return { ok: true, json: async () => manifest } as Response;
    return fileResponse(url.split('/').pop()!);
  });
  try {
    const streamer = new BakedStreamer('lod1', null);
    assert.equal(await streamer.init(), true);
    for (let i = 0; i < 20; i++) {
      streamer.update(new Vector3(10000, 10, 10000));
      await flush();
    }
    assert.ok(streamer.group.children.length > 0, 'les tuiles de bâtiments doivent rester visibles au loin');
    streamer.dispose();
  } finally {
    restore();
  }
});

test('une tuile qui quitte la zone pendant le fetch n est pas ajoutée', async () => {
  const gate: { release: (() => void) | null } = { release: null };
  let defer = false;
  const restore = useFetch(async (url) => {
    if (url.endsWith('manifest.json')) return { ok: true, json: async () => manifest } as Response;
    if (defer) await new Promise<void>((resolve) => { gate.release = resolve; });
    return fileResponse(url.split('/').pop()!);
  });
  try {
    const streamer = new BakedStreamer('lod1', null);
    assert.equal(await streamer.init(), true);
    defer = true;
    streamer.update(new Vector3(0, 10, 0));
    streamer.update(new Vector3(5000, 10, 5000));
    gate.release?.();
    await flush();
    assert.equal(streamer.group.children.length, 0, 'chargement obsolète ignoré');
    streamer.dispose();
  } finally {
    restore();
  }
});

test('un chunk tronqué ou corrompu est rejeté', () => {
  const tile = manifest.world.lods.lod1.tiles[0] as {
    file: string; vertices: number; triangles: number;
  };
  const buffer = fs.readFileSync(path.join(bakedDir, tile.file));
  const bytes = new Uint8Array(buffer);
  const good = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  assert.ok(decodeChunkBuffer(good, tile));
  assert.equal(decodeChunkBuffer(good.slice(0, 16), tile), null, 'en-tête tronqué');
  const corrupt = new Uint8Array(good);
  corrupt[0] = 0xff;
  assert.equal(decodeChunkBuffer(corrupt.buffer, tile), null, 'magic invalide');
  assert.equal(decodeChunkBuffer(good.slice(0, good.byteLength - 4), tile), null, 'triangle manquant');
});


test('le mode bâtiments détaillés ne charge pas les proxies baked', async () => {
  const requested: string[] = [];
  const restore = useFetch(async (url) => {
    if (url.endsWith('manifest.json')) return { ok: true, json: async () => manifest } as Response;
    const file = url.split('/').pop()!;
    requested.push(file);
    return fileResponse(file);
  });
  try {
    const streamer = new BakedStreamer('lod1', null, 280, -1);
    assert.equal(await streamer.init(), true);
    for (let i = 0; i < 12; i++) {
      streamer.update(new Vector3(0, 10, 0));
      await flush();
    }
    assert.ok(requested.some((file) => file.startsWith('world-lod1-tile-')), 'les overlays de sol restent streamés');
    assert.equal(requested.some((file) => file.startsWith('world-buildings-')), false, 'aucune tuile proxy de bâtiment');
    streamer.dispose();
  } finally {
    restore();
  }
});

test('la palette des overlays est adoucie même avec les anciens chunks', () => {
  const geometry = new BufferGeometry();
  const colors = new Uint8Array([0, 100, 255, 78, 164, 91, 30, 30, 30]);
  geometry.setAttribute('color', new BufferAttribute(colors, 3, true));
  harmonizeOverlayPalette(geometry);
  assert.deepEqual([...colors], [70, 127, 176, 92, 146, 88, 69, 70, 76]);
  geometry.dispose();
});
