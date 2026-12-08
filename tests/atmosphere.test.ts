import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleAltitude, type AltitudeTerrain } from '../src/engine/altitude';
import { buildFarRelief } from '../src/engine/farRelief';
import { annecyFogDensity, FOG_DENSITY_MAX, FOG_DENSITY_MIN } from '../src/engine/WorldRenderer';

const read = (file: string) => fs.readFileSync(path.resolve(file), 'utf8');

function parseVV(file: string): AltitudeTerrain {
  const buffer = fs.readFileSync(path.resolve(file));
  const headerSize = buffer.readUInt32LE(8);
  const header = JSON.parse(buffer.toString('utf8', 12, 12 + headerSize));
  const start = 12 + headerSize;
  const count = header.grid.width * header.grid.height;
  const mask = new Uint8Array(buffer.buffer, buffer.byteOffset + start, count);
  const heights = new Float32Array(count);
  new Uint8Array(heights.buffer).set(buffer.subarray(start + count, start + count + count * 4));
  return { header: { grid: header.grid }, mask, heights };
}

const SUMMITS: Array<[string, number, number, number]> = [
  ['Crêt de Châtillon', 186.2, 11_210, 1702],
  ['Mont Veyrier', 85.7, 4840, 1291],
  ['La Tournette', 121.3, 15_040, 2351],
  ['Tête du Parmelan', 58.2, 10_720, 1834],
];
const school = { x: -596.54, z: 415.76 };
const summitPoint = (bearingDeg: number, distanceM: number) => {
  const rad = (bearingDeg * Math.PI) / 180;
  return [school.x + Math.sin(rad) * distanceM, school.z - Math.cos(rad) * distanceM] as const;
};

function peakNear(heightAt: (x: number, z: number) => number | null, x: number, z: number): number {
  let peak = -Infinity;
  for (let dz = -1200; dz <= 1200; dz += 100) {
    for (let dx = -1200; dx <= 1200; dx += 100) {
      const value = heightAt(x + dx, z + dz);
      if (value !== null && value > peak) peak = value;
    }
  }
  return peak;
}

test('une seule brume, bornée et synchronisée avec la saison', () => {
  const day = annecyFogDensity(0.0004, 0.0019);
  const night = annecyFogDensity(0.0004, 0.0006);
  assert.ok(day > night, 'la densité suit la brume de l’heure');
  for (const haze of [0.0003, 0.0019, 0.005]) {
    const value = annecyFogDensity(0.0004, haze);
    assert.ok(value >= FOG_DENSITY_MIN && value <= FOG_DENSITY_MAX);
  }
  const renderer = read('src/engine/WorldRenderer.ts');
  assert.match(renderer, /annecyFogDensity\(this\.world\.fogDensity/);
  const farRelief = read('src/engine/farRelief.ts');
  assert.doesNotMatch(farRelief, /fog:\s*false/);
  assert.doesNotMatch(farRelief, /haze/);
});

test('les quatre sommets promis sont présents dans le MNT lointain livré', () => {
  const far = parseVV('public/data/annecy-far-terrain.bin');
  for (const [name, bearing, distance, altitude] of SUMMITS) {
    const [x, z] = summitPoint(bearing, distance);
    const peak = peakNear((px, pz) => sampleAltitude(far, px, pz), x, z);
    assert.ok(Number.isFinite(peak), `${name} couvert par le MNT`);
    assert.ok(Math.abs(peak - altitude) <= 100, `${name} : ${Math.round(peak)} m vs ${altitude} m`);
  }
});

test('le relief rendu garde les crêtes et ne suit pas la caméra', () => {
  const far = parseVV('public/data/annecy-far-terrain.bin');
  const local = parseVV('public/data/annecy-terrain.bin');
  const manifest = JSON.parse(read('public/data/annecy-tiles/manifest.json'));
  const relief = buildFarRelief(far, local, manifest.frame.bounds);
  const positions: Array<[number, number, number]> = [];
  for (const block of relief.blocks) {
    const attribute = block.detailed.geometry.getAttribute('position');
    for (let i = 0; i < attribute.count; i++) {
      positions.push([attribute.getX(i), attribute.getY(i), attribute.getZ(i)]);
    }
  }
  for (const [name, bearing, distance, altitude] of SUMMITS) {
    const [x, z] = summitPoint(bearing, distance);
    const bounds = manifest.frame.bounds;
    if (x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ) continue;
    const nearby = positions.filter(([px, , pz]) => Math.abs(px - x) <= 1200 && Math.abs(pz - z) <= 1200);
    const peak = Math.max(...nearby.map(([, y]) => y));
    assert.ok(Math.abs(peak - altitude) <= 150, `${name} rendu à ${Math.round(peak)} m vs ${altitude} m`);
  }
  const origin = relief.group.position.clone();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.5, 28000);
  camera.position.set(0, 500, 0);
  camera.updateMatrixWorld();
  relief.update(camera);
  camera.position.set(200, 500, 0);
  camera.updateMatrixWorld();
  relief.update(camera);
  assert.ok(relief.group.position.equals(origin), 'aucun recentrage : la parallaxe est réelle');
  relief.dispose();
});

test('le lac reste un maillage statique sans coût par image', () => {
  const loader = read('src/engine/annecyWorldLoader.ts');
  assert.match(loader, /'water-overview': new THREE\.MeshStandardMaterial\(\{[\s\S]{0,300}polygonOffset: true/);
  assert.doesNotMatch(loader, /water[^\n]*onBeforeCompile|water[^\n]*requestAnimationFrame/);
  assert.ok(fs.existsSync(path.resolve('docs/adr/0005-atmosphere-commune.md')));
});
