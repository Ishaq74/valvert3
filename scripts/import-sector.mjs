// Convertit un export Mini Skyline (OBJ millimètres, +Z up) au format de relevé
// utilisé par src/engine/surveyLoader.ts. Usage : node scripts/import-sector.mjs <obj> <id>
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const SCALE = 646 / 160; // 1 mm du modèle ≈ 4,0375 m (bbox OSM 646 m / 160 mm)
const KM = SCALE; // une unité de grille = 1 mm du modèle
const KV = 4.3; // mètres par unité de hauteur encodée (max ~72 m sur 255 octets)
const HW = 161;
const RR = 320;

async function parseObj(file) {
  const coords = [];
  const groups = new Map();
  let current = '(default)';
  for await (const line of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) {
    if (line.startsWith('v ')) {
      const p = line.trim().split(/\s+/);
      coords.push(+p[1], +p[2], +p[3]);
    } else if (line.startsWith('o ')) {
      current = line.slice(2).trim();
      if (!groups.has(current)) groups.set(current, []);
    } else if (line.startsWith('f ')) {
      const tri = [];
      for (const tok of line.trim().split(/\s+/).slice(1)) {
        const idx = Number.parseInt(tok.split('/')[0], 10) - 1;
        if (Number.isInteger(idx) && idx >= 0) tri.push(idx);
      }
      if (tri.length >= 3) {
        if (!groups.has(current)) groups.set(current, []);
        const out = groups.get(current);
        for (let k = 0; k + 2 < tri.length; k++) out.push(tri[0], tri[k + 1], tri[k + 2]);
      }
    }
  }
  return { coords: Float32Array.from(coords), groups };
}

function gridOf(coords, idx) {
  return [coords[idx * 3] + 80, coords[idx * 3 + 1] + 80, coords[idx * 3 + 2] * SCALE];
}

function buildHeight(vertices, faces) {
  const raw = new Float32Array(HW * HW).fill(Number.NaN);
  for (let i = 0; i < faces.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const [gx, gy, h] = gridOf(vertices, faces[i + k]);
      const ix = Math.round(gx), iy = Math.round(gy);
      if (ix < 0 || iy < 0 || ix >= HW || iy >= HW) continue;
      const at = iy * HW + ix;
      if (!Number.isFinite(raw[at]) || h > raw[at]) raw[at] = h;
    }
  }
  // Remplissage des trous par plus proche voisin itératif.
  for (let pass = 0; pass < 8; pass++) {
    for (let j = 0; j < HW; j++) for (let i = 0; i < HW; i++) {
      const at = j * HW + i;
      if (Number.isFinite(raw[at])) continue;
      let best = Number.NaN;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= HW || nj >= HW) continue;
        const v = raw[nj * HW + ni];
        if (Number.isFinite(v)) best = v;
      }
      if (Number.isFinite(best)) raw[at] = best;
    }
  }
  const flat = Number.isFinite(raw[0]) ? raw[0] : 0;
  for (let i = 0; i < raw.length; i++) if (!Number.isFinite(raw[i])) raw[i] = flat;
  return raw;
}

function encodeHeight(raw) {
  const out = new Uint8Array(HW * HW);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(255, Math.round((raw[i] / KV) * 15)));
  return out;
}

function pointInTri(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  return (d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0);
}

function encodeBuildings(vertices, faces) {
  const mask = new Uint8Array(RR * RR);
  const q = new Int16Array(faces.length * 3);
  const cell = 160 / RR;
  for (let f = 0; f < faces.length; f += 3) {
    const t = [];
    for (let k = 0; k < 3; k++) {
      const [gx, gy, h] = gridOf(vertices, faces[f + k]);
      t.push([gx, gy, h]);
      const o = (f + k) * 3;
      q[o] = Math.round((gx - 80) * 100);
      q[o + 1] = Math.round((gy - 80) * 100);
      q[o + 2] = Math.round((h / KV + 1) * 100);
    }
    let minI = Math.max(0, Math.floor(Math.min(t[0][0], t[1][0], t[2][0]) / cell));
    let maxI = Math.min(RR - 1, Math.ceil(Math.max(t[0][0], t[1][0], t[2][0]) / cell));
    let minJ = Math.max(0, Math.floor(Math.min(t[0][1], t[1][1], t[2][1]) / cell));
    let maxJ = Math.min(RR - 1, Math.ceil(Math.max(t[0][1], t[1][1], t[2][1]) / cell));
    for (let j = minJ; j <= maxJ; j++) for (let i = minI; i <= maxI; i++) {
      const cx = (i + 0.5) * cell, cy = (j + 0.5) * cell;
      if (pointInTri(cx, cy, t[0][0], t[0][1], t[1][0], t[1][1], t[2][0], t[2][1])) mask[j * RR + i] = 1;
    }
  }
  return { mask, q };
}

function encodeTrees(vertices, faces, limit = 700) {
  const seen = new Set();
  const out = [];
  const step = Math.max(1, Math.floor(faces.length / 3 / limit));
  for (let i = 0; i < faces.length && out.length < limit; i += 3 * step) {
    const idx = faces[i];
    if (seen.has(idx)) continue;
    seen.add(idx);
    const [gx, gy] = gridOf(vertices, idx);
    out.push(Math.round((gx - 80) * 100), Math.round((gy - 80) * 100), idx % 3);
  }
  return Int16Array.from(out);
}

function pickAnchors(groups, vertices) {
  const samples = (name, count) => {
    const faces = groups.get(name) ?? [];
    const out = [];
    const step = Math.max(1, Math.floor(faces.length / 3 / count));
    for (let i = 0; i < faces.length && out.length < count; i += 3 * step) {
      const [gx, gy] = gridOf(vertices, faces[i]);
      // Le moteur attend des coordonnées de grille centrées sur 0 (−80…80).
      out.push([+(gx - 80).toFixed(2), +(gy - 80).toFixed(2)]);
    }
    return out;
  };
  const paths = samples('Paths & Trails', 14);
  const park = samples('Parks & Grass', 6);
  const buildings = samples('Buildings', 4);
  const start = paths[0] ?? park[0] ?? [80, 80];
  const door = buildings[0] ?? start;
  const school = buildings[1] ?? buildings[0] ?? start;
  const benches = (park.length >= 3 ? park : paths).slice(0, 3).map((p) => [p[0], p[1], 0]);
  const wp = paths.length >= 14 ? paths : [...paths, ...Array(14 - paths.length).fill(start)];
  return { start, door, school, benches, wp, adj: wp.map((_, i) => [(i + 1) % wp.length]) };
}

const [,, input, id] = process.argv;
if (!input || !id) {
  console.error('Usage: node scripts/import-sector.mjs <obj> <id>');
  process.exit(1);
}

const { coords, groups } = await parseObj(input);
const land = groups.get('Land') ?? [];
const buildings = groups.get('Buildings') ?? [];
const forest = groups.get('Terrain Forest') ?? groups.get('Parks & Grass') ?? [];
const height = buildHeight(coords, land);
const encodedH = encodeHeight(height);
const { mask, q } = encodeBuildings(coords, buildings);
const tr = encodeTrees(coords, forest);
const anchors = pickAnchors(groups, coords);
const maskBytes = new Uint8Array(Math.ceil((RR * RR) / 8));
for (let i = 0; i < RR * RR; i++) if (mask[i]) maskBytes[i >> 3] |= 1 << (7 - (i & 7));

const survey = {
  km: KM,
  kv: KV,
  rr: RR,
  R: RR,
  schoolDoor: anchors.school,
  H: Buffer.from(encodedH).toString('base64'),
  M: Buffer.from(maskBytes).toString('base64'),
  B: Buffer.from(q.buffer, q.byteOffset, q.byteLength).toString('base64'),
  TR: Buffer.from(tr.buffer, tr.byteOffset, tr.byteLength).toString('base64'),
  start: anchors.start,
  benches: anchors.benches,
  door: anchors.door,
  wp: anchors.wp,
  adj: anchors.adj,
};

const outDir = path.resolve('public/data/sectors');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, `${id}.json`);
const newestInput = Math.max(
  fs.statSync(input).mtimeMs,
  fs.statSync(fileURLToPath(import.meta.url)).mtimeMs,
  ...['miniskylines_attribution.txt', 'miniskylines_sources.json']
    .map((n) => path.join(path.dirname(input), n))
    .filter((p) => fs.existsSync(p))
    .map((p) => fs.statSync(p).mtimeMs),
  0,
);
if (fs.existsSync(outFile) && fs.statSync(outFile).mtimeMs >= newestInput) {
  console.log(`${id}: inchangé (cache)`);
  process.exit(0);
}
fs.writeFileSync(outFile, JSON.stringify(survey));
for (const name of ['miniskylines_attribution.txt', 'miniskylines_sources.json']) {
  const src = path.join(path.dirname(input), name);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(outDir, `${id}-${name}`));
}
console.log(`${id}: ${encodedH.length} H bytes, ${buildings.length / 3} building tris, ${tr.length / 3} trees -> ${outFile}`);
