import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFarRelief } from '../src/engine/farRelief';

function parseVV(buffer: Buffer) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const headerSize = view.getUint32(8, true);
  const header = JSON.parse(buffer.toString('utf8', 12, 12 + headerSize));
  const count = header.grid.width * header.grid.height;
  const start = 12 + headerSize;
  const rawHeights = new Uint8Array(count * 4);
  rawHeights.set(buffer.subarray(start + count, start + count * 2));
  return {
    header,
    mask: new Uint8Array(buffer.subarray(start, start + count)),
    heights: new Float32Array(rawHeights.buffer),
  };
}

function terrain(width: number, height: number, heightAt: (x: number, z: number) => number) {
  const originX = -4000,
    originZ = -4000;
  return {
    header: { grid: { width, height, stepM: 100, originX, originZ, noData: -99999 } },
    mask: new Uint8Array(width * height).fill(1),
    heights: Float32Array.from({ length: width * height }, (_, i) =>
      heightAt(originX + (i % width) * 100, originZ + Math.floor(i / width) * 100),
    ),
  };
}

const farGrid = () => terrain(81, 81, () => 460);
const localGrid = () => terrain(81, 81, () => 450);

const bounds = { minX: -500, maxX: 500, minZ: -500, maxZ: 500 };

test('le relief lointain ne couvre aucune cellule de la commune', () => {
  const far = farGrid();
  const local = localGrid();
  const relief = buildFarRelief(far, local, bounds);
  assert.equal(relief.metrics.communeCellsCovered, 0);
  assert.ok(relief.metrics.blockCount > 1, 'le relief est découpé en blocs');
  assert.ok(relief.metrics.triangles < 150_000);
  relief.dispose();
});

test('les sommets de couture prennent l’altitude du MNT communal', () => {
  const far = farGrid();
  const local = localGrid();
  const relief = buildFarRelief(far, local, bounds);
  assert.ok(relief.metrics.maxSeamDiffM <= 0.5, 'écart de couture borné après recalage');
  assert.ok(relief.metrics.rawSeamDiffM > 5, 'l’écart brut reste mesuré et visible dans le rapport');
  const snapped = relief.metrics.seamVerticesSnapped;
  assert.ok(snapped > 0, 'au moins un sommet de bord a été recalé');
  relief.dispose();
});

test('le relief livré respecte le budget de triangles et l’emprise communale', () => {
  const dataDir = path.resolve('public/data');
  const far = parseVV(fs.readFileSync(path.join(dataDir, 'annecy-far-terrain.bin')));
  const local = parseVV(fs.readFileSync(path.join(dataDir, 'annecy-terrain.bin')));
  const manifest = JSON.parse(fs.readFileSync(path.join(dataDir, 'annecy-tiles/manifest.json'), 'utf8'));
  const relief = buildFarRelief(far, local, manifest.frame.bounds);
  assert.ok(
    relief.metrics.triangles > 0 && relief.metrics.triangles < 150_000,
    `${relief.metrics.triangles} triangles`,
  );
  assert.equal(relief.metrics.communeCellsCovered, 0);
  assert.ok(relief.blocks.length > 1);
  assert.ok(
    relief.group.children.some((child) => child.name === 'Relief lointain · couture communale'),
    'une couture est rendue',
  );
  assert.ok(relief.metrics.seamVerticesSnapped > 0);
  for (const child of relief.group.children) {
    const positions = (child as THREE.Mesh).geometry?.getAttribute('position');
    if (!positions) continue;
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i),
        z = positions.getZ(i);
      assert.ok(
        x <= bounds.minX + 1e-6 || x >= bounds.maxX - 1e-6 || z <= bounds.minZ + 1e-6 || z >= bounds.maxZ - 1e-6,
        `aucun sommet lointain dans l'intérieur communal (${x}, ${z})`,
      );
    }
  }
  for (const block of relief.blocks) {
    for (const mesh of [block.detailed, block.coarse]) {
      const values = mesh.geometry.getAttribute('position').array;
      assert.ok([...values].every(Number.isFinite), `positions finies dans ${block.id}/${mesh.name || 'LOD'}`);
    }
  }
  relief.dispose();
});

test('le LOD par bloc possède une hystérésis', () => {
  const relief = buildFarRelief(
    terrain(81, 81, () => 460),
    localGrid(),
    bounds,
  );
  const camera = new THREE.PerspectiveCamera(60, 1, 1, 30000);
  camera.position.set(0, 500, 0);
  camera.lookAt(0, 450, 0);
  camera.updateMatrixWorld();
  relief.update(camera);
  assert.ok(relief.blocks.every((block) => !block.coarseActive));

  camera.position.set(20000, 500, 0);
  camera.lookAt(0, 450, 0);
  relief.update(camera);
  assert.ok(relief.blocks.every((block) => block.coarseActive));

  camera.position.set(12000, 500, 0);
  camera.lookAt(0, 450, 0);
  relief.update(camera);
  assert.ok(
    relief.blocks.every((block) => block.coarseActive),
    'hystérésis : toujours grossier à 12 km',
  );

  camera.position.set(0, 500, 0);
  camera.lookAt(0, 450, 0);
  relief.update(camera);
  assert.ok(relief.blocks.every((block) => !block.coarseActive));
  relief.dispose();
});

test('chaque bloc porte un LOD plus grossier que le maillage détaillé', () => {
  const far = terrain(81, 81, (x, z) => 460 + Math.max(0, 300 - Math.abs(x) - Math.abs(z)) / 10);
  const local = localGrid();
  const relief = buildFarRelief(far, local, bounds);
  for (const block of relief.blocks) {
    assert.ok(block.coarseTriangles < block.triangles, `LOD du bloc ${block.id}`);
  }
  relief.dispose();
});
