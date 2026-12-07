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
  rawHeights.set(buffer.subarray(start + count, start + count + count * 4));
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

/** Commune synthétique : masque NoData hors d'un carré de 600 m, donc un vrai contour. */
const localCommune = () => {
  const t = localGrid();
  for (let r = 0; r < t.header.grid.height; r++) {
    for (let c = 0; c < t.header.grid.width; c++) {
      const x = t.header.grid.originX + c * t.header.grid.stepM;
      const z = t.header.grid.originZ + r * t.header.grid.stepM;
      if (Math.abs(x) > 300 || Math.abs(z) > 300) t.mask[r * t.header.grid.width + c] = 0;
    }
  }
  return t;
};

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
  const relief = buildFarRelief(farGrid(), localCommune(), bounds);
  assert.ok(relief.metrics.maxSeamDiffM <= 0.5, 'écart de couture borné après recalage');
  assert.ok(relief.metrics.rawSeamDiffM > 5, 'l’écart brut reste mesuré et visible dans le rapport');
  assert.ok(relief.metrics.seamVerticesSnapped > 0, 'au moins un sommet de contour a été recalé');
  assert.equal(relief.metrics.seamGaps, 0, 'le ruban rejoint partout le relief rendu');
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
  assert.equal(relief.metrics.seamGaps, 0, 'toutes les coutures rejoignent le relief rendu');
  assert.ok(relief.metrics.maxSeamDiffM <= 0.5, `écart de couture ${relief.metrics.maxSeamDiffM} m`);
  const seam = relief.group.getObjectByName('Relief lointain · couture communale') as THREE.Mesh;
  assert.ok(seam, 'une couture est rendue');
  const seamPositions = seam.geometry.getAttribute('position');
  const lg = local.header.grid;
  const valid = (c: number, r: number) => {
    if (c < 0 || r < 0 || c >= lg.width || r >= lg.height) return false;
    const i = r * lg.width + c;
    return local.mask[i] === 1 && local.heights[i] > lg.noData;
  };
  const renderedVertically = new Set<string>();
  for (let i = 0; i < seamPositions.count; i++) {
    const x = seamPositions.getX(i),
      z = seamPositions.getZ(i),
      y = seamPositions.getY(i);
    assert.ok(Number.isFinite(y), `altitude de couture finie en ${x}, ${z}`);
    const c = Math.round((x - lg.originX) / lg.stepM),
      r = Math.round((z - lg.originZ) / lg.stepM);
    if (!valid(c, r)) continue;
    if (Math.abs(y - local.heights[r * lg.width + c]) <= 0.001) renderedVertically.add(`${c}:${r}`);
  }
  assert.ok(renderedVertically.size > 100, 'la couture touche le contour communal mesuré');
  for (const block of relief.blocks) {
    for (const mesh of [block.detailed, block.coarse]) {
      const positions = mesh.geometry.getAttribute('position');
      for (let i = 0; i < positions.count; i++) {
        const x = positions.getX(i),
          z = positions.getZ(i);
        assert.ok(
          x <= bounds.minX + 1e-6 || x >= bounds.maxX - 1e-6 || z <= bounds.minZ + 1e-6 || z >= bounds.maxZ - 1e-6,
          `aucun sommet de bloc dans l'intérieur communal (${x}, ${z})`,
        );
      }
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
