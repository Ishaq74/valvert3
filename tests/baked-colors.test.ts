import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const dataDir = path.resolve('public/data/annecy-tiles');
const manifest = JSON.parse(fs.readFileSync(path.join(dataDir, 'manifest.json'), 'utf8'));

test('les couleurs de terrain sont cuites dans toutes les tuiles livrées', () => {
  const terrainFiles = [
    ...manifest.tiles.map((tile: { files: Record<string, string> }) => tile.files.terrain).filter(Boolean),
    manifest.overviewFiles.terrain,
  ];
  assert.ok(terrainFiles.length > 100);
  for (const file of terrainFiles) {
    const buffer = fs.readFileSync(path.join(dataDir, file));
    const headerSize = buffer.readUInt32LE(8);
    const header = JSON.parse(buffer.toString('utf8', 12, 12 + headerSize));
    assert.equal(header.colorCount, header.vertexCount, `${file} sans couleurs cuites`);
    assert.ok(header.vertexCount > 0);
  }
});

test('les couleurs cuites varient et sont dans l’espace linéaire', () => {
  const buffer = fs.readFileSync(path.join(dataDir, manifest.overviewFiles.terrain));
  const headerSize = buffer.readUInt32LE(8);
  const header = JSON.parse(buffer.toString('utf8', 12, 12 + headerSize));
  const colorStart = 12 + headerSize + header.vertexCount * 24;
  const view = new DataView(buffer.buffer, buffer.byteOffset + colorStart, header.vertexCount * 12);
  const first = [view.getFloat32(0, true), view.getFloat32(4, true), view.getFloat32(8, true)];
  let different = false;
  for (let i = 1; i < header.vertexCount; i++) {
    const value = view.getFloat32(i * 12, true);
    assert.ok(value >= 0 && value <= 1, 'canal de couleur hors [0, 1]');
    if (Math.abs(value - first[0]) > 1e-4) different = true;
  }
  assert.ok(different, 'la couleur n’est pas uniforme');
});

test('le runtime ne reconstruit pas l’index spatial de couleurs', () => {
  const loader = fs.readFileSync(path.resolve('src/engine/annecyWorldLoader.ts'), 'utf8');
  assert.doesNotMatch(loader, /createTerrainColorIndex\(city\)/);
  assert.match(loader, /setAttribute\('color', new THREE\.BufferAttribute\(payload\.colors, 3\)\)/);
});
