// Bake OFFLINE des sources Mini Skyline (OBJ mm, +Z up) en chunks binaires LOD.
// Le jeu ne lit jamais les OBJ : il charge uniquement public/data/baked/*.bin.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const SCALE = 646 / 160; // 4,0375 m / mm
const SECTORS = [
  { id: 'oldtown', obj: 'data_sources/oldtown_annecy/model.obj', offsetX: -80 },
  { id: 'valvert', obj: 'data_sources/valvert_loverchy/model.obj', offsetX: 80 },
];
const COLORS = {
  Water: 0x0064ff,
  'Parks & Grass': 0x4ea45b,
  'Terrain Forest': 0x408b4e,
  'Terrain Managed Green': 0x6cba70,
  'Terrain Agriculture': 0xcdbf68,
  'Urban / Built-up Land': 0xc4c4be,
  'Paths & Trails': 0x8a8a8a,
  Roads: 0x1e1e1e,
  'Courts, Tracks & Solar': 0xb9a26a,
  'Pools & Fountains': 0x0064ff,
};
const SKIP = new Set(['Buildings', 'Land', 'Base']); // bâtiments et terrain déjà générés par le moteur
const LODS = [
  { name: 'lod0', cell: 0.45, cap: 90000 },
  { name: 'lod1', cell: 1.4, cap: 30000 },
  { name: 'lod2', cell: 3.6, cap: 10000 },
];

// Même alignment de datum que merge-sectors.mjs : les exports Mini Skyline
// n'ont pas la même origine altimétrique.
function computeSeamShift() {
  const readH = (file) => {
    const D = JSON.parse(fs.readFileSync(file, 'utf8'));
    const hw = D.hw ?? 161;
    const b = Buffer.from(D.H, 'base64');
    return { hw, h: (i, j) => (b[j * hw + i] / 15) * D.kv };
  };
  const a = readH(path.resolve('public/data/sectors/oldtown.json'));
  const b = readH(path.resolve('public/data/sectors/valvert.json'));
  const deltas = [];
  for (let j = 26; j <= 133; j++) deltas.push(a.h(a.hw - 2, j) - b.h(1, j));
  deltas.sort((x, y) => x - y);
  return deltas[Math.floor(deltas.length / 2)] || 0;
}
const HEIGHT_SHIFTS = { oldtown: 0, valvert: computeSeamShift() };

async function parseObj(file) {
  const coords = [];
  const faces = [];
  let current = '';
  for await (const line of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) {
    if (line.startsWith('v ')) {
      const p = line.trim().split(/\s+/);
      coords.push(+p[1], +p[2], +p[3]);
    } else if (line.startsWith('o ')) {
      current = line.slice(2).trim();
    } else if (line.startsWith('f ')) {
      const ids = [];
      for (const tok of line.trim().split(/\s+/).slice(1)) {
        const v = Number.parseInt(tok.split('/')[0], 10) - 1;
        if (Number.isInteger(v) && v >= 0) ids.push(v);
      }
      for (let i = 0; i + 2 < ids.length; i++) {
        faces.push(current, ids[0], ids[i + 1], ids[i + 2]);
      }
    }
  }
  return { coords: Float32Array.from(coords), faces };
}

function bake(records, lod, offsetX, heightShift = 0) {
  const seen = new Set();
  const pos = [];
  const col = [];
  const idx = [];
  const cap = lod.cap * 9;
  for (let f = 0; f < records.length && pos.length < cap; f += 4) {
    const category = records[f];
    if (SKIP.has(category)) continue;
    const color = COLORS[category] ?? 0x8a8a8a;
    const tri = [];
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < 3; k++) {
      const vi = records[f + 1 + k];
      const x = (records.x[vi * 3] + offsetX) * SCALE;
      const y = records.x[vi * 3 + 2] * SCALE + heightShift;
      const z = -records.x[vi * 3 + 1] * SCALE;
      tri.push([x, y, z]);
      cx += x / 3; cy += y / 3; cz += z / 3;
    }
    const key = `${category}|${Math.round(cx / lod.cell)}|${Math.round(cy / lod.cell)}|${Math.round(cz / lod.cell)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const base = idx.length / 3;
    for (const [x, y, z] of tri) {
      pos.push(x, y, z);
      col.push((color >> 16) & 255, (color >> 8) & 255, color & 255);
    }
    idx.push(base, base + 1, base + 2);
  }
  return { pos: Float32Array.from(pos), col: Uint8Array.from(col), idx: Uint32Array.from(idx) };
}

/** Découpe une géométrie en tuiles spatiales pour le streaming caméra. */
function packTiled(prefix, geo, tileSize) {
  const tiles = [];
  const groups = new Map();
  const triangleCount = geo.idx.length / 3;
  for (let t = 0; t < triangleCount; t++) {
    const a = t * 9;
    const cx = (geo.pos[a] + geo.pos[a + 3] + geo.pos[a + 6]) / 3;
    const cz = (geo.pos[a + 2] + geo.pos[a + 5] + geo.pos[a + 8]) / 3;
    const key = `${Math.floor(cx / tileSize)}|${Math.floor(cz / tileSize)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  for (const [key, list] of groups) {
    const [tx, tz] = key.split('|').map(Number);
    const pos = [], col = [], idx = [];
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const t of list) {
      const base = idx.length / 3;
      for (let k = 0; k < 9; k += 3) {
        const p = t * 9 + k;
        const x = geo.pos[p], y = geo.pos[p + 1], z = geo.pos[p + 2];
        pos.push(x, y, z);
        col.push(geo.col[p], geo.col[p + 1], geo.col[p + 2]);
        if (x < lo[0]) lo[0] = x; if (x > hi[0]) hi[0] = x;
        if (y < lo[1]) lo[1] = y; if (y > hi[1]) hi[1] = y;
        if (z < lo[2]) lo[2] = z; if (z > hi[2]) hi[2] = z;
      }
      idx.push(base, base + 1, base + 2);
    }
    const sub = {
      pos: Float32Array.from(pos),
      col: Uint8Array.from(col),
      idx: Uint32Array.from(idx),
    };
    const file = `${prefix}-tile-${tx}-${tz}.bin`;
    pack(path.join(outDir, file), sub);
    tiles.push({
      file,
      vertices: sub.pos.length / 3,
      bounds: { minX: lo[0], maxX: hi[0], minZ: lo[2], maxZ: hi[2] },
      triangles: list.length,
    });
  }
  return tiles;
}

function concatGeos(geos) {
  const vertexFloats = geos.reduce((n, g) => n + g.pos.length, 0);
  const indexCount = geos.reduce((n, g) => n + g.idx.length, 0);
  const pos = new Float32Array(vertexFloats);
  const col = new Uint8Array(vertexFloats);
  const idx = new Uint32Array(indexCount);
  let vo = 0, io = 0, base = 0;
  for (const g of geos) {
    pos.set(g.pos, vo);
    col.set(g.col, vo);
    for (let i = 0; i < g.idx.length; i++) idx[io++] = g.idx[i] + base;
    vo += g.pos.length;
    base += g.pos.length / 3;
  }
  return { pos, col, idx };
}

function pack(binPath, geo) {
  const n = geo.pos.length / 3;
  if (n === 0) return { file: path.basename(binPath), vertices: 0, triangles: 0 };
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < geo.pos.length; i += 3) for (let k = 0; k < 3; k++) {
    const v = geo.pos[i + k];
    if (v < lo[k]) lo[k] = v;
    if (v > hi[k]) hi[k] = v;
  }
  const span = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1);
  const scale = 65535 / span;
  const header = new ArrayBuffer(28);
  const dv = new DataView(header);
  dv.setUint32(0, 0x56564231, true); // 'VVB1'
  dv.setUint32(4, 1, true);
  dv.setUint32(8, n, true);
  dv.setUint32(12, geo.idx.length, true);
  dv.setFloat32(16, lo[0], true);
  dv.setFloat32(20, lo[1], true);
  dv.setFloat32(24, lo[2], true);
  // L'échelle est stockée après l'en-tête pour rester aligné sur 28 octets.
  const scaleBuf = new ArrayBuffer(4);
  new DataView(scaleBuf).setFloat32(0, scale, true);
  const q = new Int16Array(n * 3);
  for (let i = 0; i < geo.pos.length; i++) q[i] = Math.round((geo.pos[i] - lo[i % 3]) * scale) - 32768;
  const parts = [Buffer.from(header), Buffer.from(scaleBuf), Buffer.from(q.buffer), Buffer.from(geo.col), Buffer.from(geo.idx.buffer)];
  fs.writeFileSync(binPath, Buffer.concat(parts));
  return { file: path.basename(binPath), vertices: n, triangles: geo.idx.length / 3 };
}

/** Génère des volumes de bâtiments depuis le masque du secteur (déjà cuit). */
function bakeBuildings(surveyFile, offsetX, lod, heightShift = 0) {
  const S = JSON.parse(fs.readFileSync(surveyFile, 'utf8'));
  const HW = S.hw ?? 161, KM = S.km, KV = S.kv, RR = S.R;
  const CENTER = (HW - 1) / 2, CELL = (HW - 1) / RR, STEP = 2, GW = Math.floor((HW - 1) / STEP) + 1;
  const hBytes = Buffer.from(S.H, 'base64');
  const height = new Float32Array(HW * HW);
  for (let i = 0; i < height.length; i++) height[i] = (hBytes[i] / 15) * KV;
  const mBytes = Buffer.from(S.M, 'base64');
  const mask = new Uint8Array(RR * RR);
  for (let i = 0; i < mask.length; i++) mask[i] = (mBytes[i >> 3] >> (7 - (i & 7))) & 1;
  const ground = (gx, gy) => {
    const x = Math.max(0, Math.min(HW - 1 - 1e-6, gx + CENTER));
    const y = Math.max(0, Math.min(HW - 1 - 1e-6, gy + CENTER));
    const gi = Math.min(GW - 2, Math.floor(x / STEP)), gj = Math.min(GW - 2, Math.floor(y / STEP));
    const fx = Math.max(0, Math.min(1, (x - gi * STEP) / STEP));
    const fy = Math.max(0, Math.min(1, (y - gj * STEP) / STEP));
    const i = gi * STEP, j = gj * STEP;
    const a = height[j * HW + i], b = height[j * HW + i + STEP];
    const c = height[(j + STEP) * HW + i], d = height[(j + STEP) * HW + i + STEP];
    return fx + fy <= 1 ? a + fx * (b - a) + fy * (c - a) : d + (1 - fx) * (c - d) + (1 - fy) * (b - d);
  };
  const seen = new Uint8Array(RR * RR);
  const stack = new Int32Array(RR * RR);
  const minCount = lod.name === 'lod0' ? 6 : lod.name === 'lod1' ? 10 : 24;
  const pos = [], col = [], idx = [];
  const pushTri = (a, b, c) => {
    const base = idx.length / 3;
    for (const v of [a, b, c]) {
      pos.push((v[0] + offsetX) * KM, v[1] + heightShift, -v[2] * KM);
      col.push(v[3], v[3], v[3]);
    }
    idx.push(base, base + 1, base + 2);
  };
  for (let seed = 0; seed < RR * RR; seed++) {
    if (!mask[seed] || seen[seed]) continue;
    let sp = 0; stack[sp++] = seed; seen[seed] = 1;
    let minI = RR, maxI = 0, minJ = RR, maxJ = 0, count = 0;
    while (sp > 0) {
      const c = stack[--sp], i = c % RR, j = (c / RR) | 0;
      count++;
      if (i < minI) minI = i; if (i > maxI) maxI = i;
      if (j < minJ) minJ = j; if (j > maxJ) maxJ = j;
      for (const n of [i > 0 ? c - 1 : -1, i < RR - 1 ? c + 1 : -1, j > 0 ? c - RR : -1, j < RR - 1 ? c + RR : -1]) {
        if (n >= 0 && mask[n] && !seen[n]) { seen[n] = 1; stack[sp++] = n; }
      }
    }
    if (count < minCount) continue;
    // Un composant peut fusionner plusieurs îlots : on le découpe en blocs de 10 cellules.
    for (let j0 = minJ; j0 <= maxJ; j0 += 10) {
      for (let i0 = minI; i0 <= maxI; i0 += 10) {
        let cells = 0, ci0 = RR, ci1 = 0, cj0 = RR, cj1 = 0;
        for (let j = j0; j < Math.min(maxJ + 1, j0 + 10); j++) {
          for (let i = i0; i < Math.min(maxI + 1, i0 + 10); i++) {
            if (!mask[j * RR + i]) continue;
            cells++;
            if (i < ci0) ci0 = i; if (i > ci1) ci1 = i;
            if (j < cj0) cj0 = j; if (j > cj1) cj1 = j;
          }
        }
        if (cells < minCount) continue;
        const x0 = -CENTER + (ci0 + 0.5) * CELL, x1 = -CENTER + (ci1 + 0.5) * CELL;
        const z0 = -CENTER + (cj0 + 0.5) * CELL, z1 = -CENTER + (cj1 + 0.5) * CELL;
        if (x1 - x0 < 1.5 || z1 - z0 < 1.5) continue;
        const g00 = ground(x0, z0), g10 = ground(x1, z0), g11 = ground(x1, z1), g01 = ground(x0, z1);
        const top = Math.max(g00, g10, g11, g01) + Math.max(5, Math.min(18, 5 + Math.sqrt(cells) * 0.16));
        const shade = (g) => Math.max(0.72, Math.min(1, 0.78 + g * 0.04));
        const a = [x0, g00, z0, shade(g00)], b = [x1, g10, z0, shade(g10)];
        const c = [x1, g11, z1, shade(g11)], d = [x0, g01, z1, shade(g01)];
        const roofShade = 0.62; // toits neutres, pas de motif de fenêtres
        const at = [x0, top, z0, roofShade], bt = [x1, top, z0, roofShade];
        const ct = [x1, top, z1, roofShade], dt = [x0, top, z1, roofShade];
        pushTri(a, b, bt); pushTri(a, bt, at);
        pushTri(b, c, ct); pushTri(b, ct, bt);
        pushTri(c, d, dt); pushTri(c, dt, ct);
        pushTri(d, a, at); pushTri(d, at, dt);
        pushTri(at, bt, ct); pushTri(at, ct, dt);
      }
    }
  }
  return { pos: Float32Array.from(pos), col: Uint8Array.from(col.map((v) => Math.round(v * 255))), idx: Uint32Array.from(idx) };
}

const outDir = path.resolve('public/data/baked');
fs.mkdirSync(outDir, { recursive: true });
const manifest = { version: 1, scale: SCALE, sectors: {} };

const parsed = [];
for (const sector of SECTORS) {
  const { coords, faces } = await parseObj(sector.obj);
  faces.x = coords;
  parsed.push({ ...sector, records: faces });
  manifest.sectors[sector.id] = { offsetX: sector.offsetX, lods: {}, buildings: {} };
  for (const lod of LODS) {
    const geo = bake(faces, lod, sector.offsetX, HEIGHT_SHIFTS[sector.id]);
    const info = pack(path.join(outDir, `${sector.id}-${lod.name}.bin`), geo);
    manifest.sectors[sector.id].lods[lod.name] = {
      ...info,
      tiles: packTiled(`${sector.id}-${lod.name}`, geo, 320),
    };
    const bGeo = bakeBuildings(
      path.resolve(`public/data/sectors/${sector.id}.json`),
      sector.offsetX,
      lod,
      HEIGHT_SHIFTS[sector.id],
    );
    const bInfo = pack(path.join(outDir, `${sector.id}-buildings-${lod.name}.bin`), bGeo);
    manifest.sectors[sector.id].buildings[lod.name] = {
      ...bInfo,
      tiles: packTiled(`${sector.id}-buildings-${lod.name}`, bGeo, 320),
    };
    console.log(`${sector.id}/${lod.name}: ${info.triangles} triangles, ${bInfo.triangles} building tris`);
  }
}

// Monde fusionné : les deux secteurs dans le même chunk.
manifest.sectors.merged = { offsetX: 0, lods: {}, buildings: {} };
for (const lod of LODS) {
  const geo = concatGeos(parsed.map((s) => bake(s.records, lod, s.offsetX, HEIGHT_SHIFTS[s.id])));
  const info = pack(path.join(outDir, `merged-${lod.name}.bin`), geo);
  manifest.sectors.merged.lods[lod.name] = {
    ...info,
    tiles: packTiled(`merged-${lod.name}`, geo, 320),
  };
  const bGeo = concatGeos([
    bakeBuildings(path.resolve('public/data/sectors/oldtown.json'), -80, lod, 0),
    bakeBuildings(path.resolve('public/data/sectors/valvert.json'), 80, lod, HEIGHT_SHIFTS.valvert),
  ]);
  const bInfo = pack(path.join(outDir, `merged-buildings-${lod.name}.bin`), bGeo);
  manifest.sectors.merged.buildings[lod.name] = {
    ...bInfo,
    tiles: packTiled(`merged-buildings-${lod.name}`, bGeo, 320),
  };
  console.log(`merged/${lod.name}: ${info.triangles} triangles, ${bInfo.triangles} building tris`);
}

fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest));
console.log('baked ->', outDir);
