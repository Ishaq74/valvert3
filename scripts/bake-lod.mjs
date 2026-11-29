// Bake OFFLINE des sources Mini Skyline (OBJ mm, +Z up) en chunks binaires LOD.
// Le jeu ne lit jamais les OBJ : il charge uniquement public/data/baked/*.bin.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const SCALE = 646 / 160; // 4,0375 m / mm
const SOURCES = [
  { id: 'oldtown', obj: 'data_sources/oldtown_annecy/model.obj', offsetX: -80 },
  { id: 'valvert', obj: 'data_sources/valvert_loverchy/model.obj', offsetX: 80 },
];
const outDir = path.resolve('public/data/baked');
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
    let cx = 0,
      cy = 0,
      cz = 0;
    for (let k = 0; k < 3; k++) {
      const vi = records[f + 1 + k];
      const x = (records.x[vi * 3] + offsetX) * SCALE;
      const y = records.x[vi * 3 + 2] * SCALE + heightShift;
      const z = -records.x[vi * 3 + 1] * SCALE;
      tri.push([x, y, z]);
      cx += x / 3;
      cy += y / 3;
      cz += z / 3;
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
    const pos = [],
      col = [],
      idx = [];
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (const t of list) {
      const base = idx.length / 3;
      for (let k = 0; k < 9; k += 3) {
        const p = t * 9 + k;
        const x = geo.pos[p],
          y = geo.pos[p + 1],
          z = geo.pos[p + 2];
        pos.push(x, y, z);
        col.push(geo.col[p], geo.col[p + 1], geo.col[p + 2]);
        if (x < lo[0]) lo[0] = x;
        if (x > hi[0]) hi[0] = x;
        if (y < lo[1]) lo[1] = y;
        if (y > hi[1]) hi[1] = y;
        if (z < lo[2]) lo[2] = z;
        if (z > hi[2]) hi[2] = z;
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
  let vo = 0,
    io = 0,
    base = 0;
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
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < geo.pos.length; i += 3)
    for (let k = 0; k < 3; k++) {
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
  const parts = [
    Buffer.from(header),
    Buffer.from(scaleBuf),
    Buffer.from(q.buffer),
    Buffer.from(geo.col),
    Buffer.from(geo.idx.buffer),
  ];
  fs.writeFileSync(binPath, Buffer.concat(parts));
  return { file: path.basename(binPath), vertices: n, triangles: geo.idx.length / 3 };
}

/** Cuit les vrais triangles de bâtiments du monde (B), décimés par LOD. */
function bakeBuildings(S, lod) {
  const rawB = Buffer.from(S.B, 'base64');
  const qB = new Int16Array(rawB.buffer, rawB.byteOffset, rawB.byteLength / 2);
  const KM = S.km;
  const KV = S.kv;
  const triCount = Math.floor(qB.length / 9);
  const step = lod.name === 'lod0' ? 1 : lod.name === 'lod1' ? 2 : 4;
  const pos = [],
    col = [],
    idx = [];
  for (let t = 0; t < triCount; t += step) {
    const base = idx.length / 3;
    for (let k = 0; k < 3; k++) {
      const q = t * 9 + k * 3;
      pos.push((qB[q] / 100) * KM, (qB[q + 2] / 100 - 1) * KV, (-qB[q + 1] / 100) * KM);
      const shade = 0.82 + ((t + k) % 5) * 0.02;
      col.push(shade, shade, shade);
    }
    idx.push(base, base + 1, base + 2);
  }
  return {
    pos: Float32Array.from(pos),
    col: Uint8Array.from(col.map((v) => Math.round(v * 255))),
    idx: Uint32Array.from(idx),
  };
}

/** Cuit un seul monde à partir des deux sources brutes. */
export async function bakeWorld(world) {
  fs.mkdirSync(outDir, { recursive: true });
  const heightShifts = { oldtown: 0, valvert: world.frame.datum.shiftMeters };
  const manifest = { version: 1, scale: SCALE, frame: world.frame, world: { lods: {}, buildings: {} } };

  const parsed = [];
  for (const source of SOURCES) {
    const { coords, faces } = await parseObj(source.obj);
    faces.x = coords;
    parsed.push({ ...source, records: faces });
  }

  for (const lod of LODS) {
    const geo = concatGeos(parsed.map((s) => bake(s.records, lod, s.offsetX, heightShifts[s.id])));
    const info = pack(path.join(outDir, `world-${lod.name}.bin`), geo);
    manifest.world.lods[lod.name] = { ...info, tiles: packTiled(`world-${lod.name}`, geo, 320) };
    const bGeo = bakeBuildings(world, lod);
    const bInfo = pack(path.join(outDir, `world-buildings-${lod.name}.bin`), bGeo);
    manifest.world.buildings[lod.name] = { ...bInfo, tiles: packTiled(`world-buildings-${lod.name}`, bGeo, 320) };
    console.log(`world/${lod.name}: ${info.triangles} triangles, ${bInfo.triangles} building tris`);
  }

  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest));
  console.log('baked ->', outDir);
}
