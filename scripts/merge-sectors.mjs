// Fusionne les deux secteurs en un seul monde continu, avec la Rue de Loverchy
// qui traverse la jointure. Sortie : public/data/sectors/merged.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.resolve('public/data/sectors');
const self = fileURLToPath(import.meta.url);
const latestSource = Math.max(
  fs.statSync(path.join(dir, 'oldtown.json')).mtimeMs,
  fs.statSync(path.join(dir, 'valvert.json')).mtimeMs,
  fs.statSync(self).mtimeMs,
);
if (fs.existsSync(path.join(dir, 'merged.json')) && fs.statSync(path.join(dir, 'merged.json')).mtimeMs >= latestSource) {
  console.log('merged: inchangé (cache)');
  process.exit(0);
}
const oldTown = JSON.parse(fs.readFileSync(path.join(dir, 'oldtown.json'), 'utf8'));
const valVert = JSON.parse(fs.readFileSync(path.join(dir, 'valvert.json'), 'utf8'));

const KM = oldTown.km;
const KV = oldTown.kv;
const HW = 321;
const CENTER = (HW - 1) / 2;
const RR = 640;
const CELL = (HW - 1) / RR; // 0,5 unité de grille
const STEP = 2;
const GW = Math.floor((HW - 1) / STEP) + 1;

const decodeH = (D) => {
  const hw = D.hw ?? 161;
  const bytes = Buffer.from(D.H, 'base64');
  const out = new Float32Array(hw * hw);
  for (let i = 0; i < out.length; i++) out[i] = (bytes[i] / 15) * KV;
  return out;
};
const decodeMask = (D) => {
  const rr = D.R;
  const bytes = Buffer.from(D.M, 'base64');
  const out = new Uint8Array(rr * rr);
  for (let i = 0; i < out.length; i++) out[i] = (bytes[i >> 3] >> (7 - (i & 7))) & 1;
  return out;
};

const height = new Float32Array(HW * HW).fill(Number.NaN);
const mask = new Uint8Array(RR * RR);

// Les deux exports ont des datums altimétriques différents : on aligne le Val Vert
// sur la Vieille ville le long de la couture avant de fusionner.
const hwSource = oldTown.hw ?? 161;
const oldH = decodeH(oldTown);
const valH = decodeH(valVert);
const seamDeltas = [];
for (let j = 26; j <= 133; j++) {
  seamDeltas.push(oldH[j * hwSource + (hwSource - 2)] - valH[j * hwSource + 1]);
}
seamDeltas.sort((a, b) => a - b);
const seamShift = seamDeltas[Math.floor(seamDeltas.length / 2)] || 0;

const place = (D, offX, offY, heightShift = 0) => {
  const srcH = decodeH(D);
  const hw = D.hw ?? 161;
  for (let j = 0; j < hw; j++) for (let i = 0; i < hw; i++) {
    const ci = i + offX + 80;
    const cj = j + offY + 80;
    if (ci < 0 || cj < 0 || ci >= HW || cj >= HW) continue;
    const at = cj * HW + ci;
    const h = srcH[j * hw + i] + heightShift;
    if (!Number.isFinite(height[at]) || h > height[at]) height[at] = h;
  }
  const srcM = decodeMask(D);
  const rr = D.R;
  for (let j = 0; j < rr; j++) for (let i = 0; i < rr; i++) {
    if (!srcM[j * rr + i]) continue;
    const ci = i + (80 + offX) * 2;
    const cj = j + (80 + offY) * 2;
    if (ci >= 0 && cj >= 0 && ci < RR && cj < RR) mask[cj * RR + ci] = 1;
  }
};

place(oldTown, -80, 0); // Vieille ville à l'ouest
place(valVert, 80, 0, seamShift); // Val Vert à l'est, recentré sur le datum de la vieille ville
console.log(`seam datum shift: ${seamShift.toFixed(2)} m`);

// Rue de Loverchy : polyline en coordonnées de grille centrées.
const connector = [
  [-46, 68],
  [-30, 46],
  [-12, 24],
  [0, 12],
  [18, 6],
  [42, 4],
];
const distToSegment = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
};
for (let j = 0; j < RR; j++) for (let i = 0; i < RR; i++) {
  const gx = -CENTER + (i + 0.5) * CELL;
  const gy = -CENTER + (j + 0.5) * CELL;
  let near = false;
  for (let k = 0; k + 1 < connector.length; k++) {
    if (distToSegment(gx, gy, ...connector[k], ...connector[k + 1]) < 6) {
      near = true;
      break;
    }
  }
  if (near) mask[j * RR + i] = 0;
}
// Bord du monde infranchissable (anneau filtré comme composante trop grande).
for (let j = 0; j < RR; j++) for (let i = 0; i < RR; i++) {
  if (i < 8 || j < 8 || i >= RR - 8 || j >= RR - 8) mask[j * RR + i] = 1;
}

// Comble les trous de hauteur par plus proche voisin.
let fallback = 0;
for (let i = 0; i < height.length; i++) if (Number.isFinite(height[i])) { fallback = height[i]; break; }
for (let pass = 0; pass < 16; pass++) {
  for (let j = 0; j < HW; j++) for (let i = 0; i < HW; i++) {
    const at = j * HW + i;
    if (Number.isFinite(height[at])) continue;
    let best = Number.NaN;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= HW || nj >= HW) continue;
      const v = height[nj * HW + ni];
      if (Number.isFinite(v)) best = v;
    }
    if (Number.isFinite(best)) height[at] = best;
  }
}
for (let i = 0; i < height.length; i++) if (!Number.isFinite(height[i])) height[i] = fallback;

const H = new Uint8Array(HW * HW);
for (let i = 0; i < H.length; i++) H[i] = Math.max(0, Math.min(255, Math.round((height[i] / KV) * 15)));
const M = new Uint8Array(Math.ceil((RR * RR) / 8));
for (let i = 0; i < RR * RR; i++) if (mask[i]) M[i >> 3] |= 1 << (7 - (i & 7));

const decodeI16 = (key) => {
  const buf = Buffer.from(oldTown[key], 'base64');
  return new Int16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2);
};
const shiftI16 = (arr, offX, offY) => {
  const out = Int16Array.from(arr);
  for (let i = 0; i < out.length; i += 3) {
    out[i] = Math.max(-32768, Math.min(32767, out[i] + offX * 100));
    out[i + 1] = Math.max(-32768, Math.min(32767, out[i + 1] + offY * 100));
  }
  return out;
};
const packI16 = (arr) => Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('base64');

// L'OBJ ne contient que les toits : les triangles bruts donnent des dalles
// plates. On extrude les empreintes du masque en vrais volumes (murs + toit).
const components = [];
const seen = new Uint8Array(RR * RR);
const stack = new Int32Array(RR * RR);
for (let seed = 0; seed < RR * RR; seed++) {
  if (!mask[seed] || seen[seed]) continue;
  let sp = 0;
  stack[sp++] = seed;
  seen[seed] = 1;
  let minI = RR, maxI = 0, minJ = RR, maxJ = 0, count = 0;
  while (sp > 0) {
    const c = stack[--sp];
    const i = c % RR, j = (c / RR) | 0;
    count++;
    if (i < minI) minI = i;
    if (i > maxI) maxI = i;
    if (j < minJ) minJ = j;
    if (j > maxJ) maxJ = j;
    for (const n of [i > 0 ? c - 1 : -1, i < RR - 1 ? c + 1 : -1, j > 0 ? c - RR : -1, j < RR - 1 ? c + RR : -1]) {
      if (n >= 0 && mask[n] && !seen[n]) {
        seen[n] = 1;
        stack[sp++] = n;
      }
    }
  }
  if (count >= 24 && maxI - minI < 200 && maxJ - minJ < 200) {
    components.push({ minI, maxI, minJ, maxJ, count });
  }
}
components.sort((a, b) => b.count - a.count);

// `height` contient déjà des mètres ; ne pas réappliquer le décodage des octets H.
const hz = (i, j) => height[j * HW + i];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const groundAt = (gx, gy) => {
  const x = clamp(gx + CENTER, 0, HW - 1 - 1e-6);
  const y = clamp(gy + CENTER, 0, HW - 1 - 1e-6);
  const gi = Math.min(GW - 2, Math.floor(x / STEP));
  const gj = Math.min(GW - 2, Math.floor(y / STEP));
  const fx = clamp((x - gi * STEP) / STEP, 0, 1);
  const fy = clamp((y - gj * STEP) / STEP, 0, 1);
  const i = gi * STEP, j = gj * STEP;
  const a = hz(i, j), b = hz(i + STEP, j), c = hz(i, j + STEP), d = hz(i + STEP, j + STEP);
  return fx + fy <= 1 ? a + fx * (b - a) + fy * (c - a) : d + (1 - fx) * (c - d) + (1 - fy) * (b - d);
};
const quad = [];
const pushTri = (a, b, c) => quad.push(...a, ...b, ...c);
const TILE = 10; // ~40 m : évite les bâtiments monstres when components fusionnent
let built = 0;
for (const comp of components) {
  for (let j0 = comp.minJ; j0 <= comp.maxJ; j0 += TILE) {
    for (let i0 = comp.minI; i0 <= comp.maxI; i0 += TILE) {
      if (built >= 1400) break;
      let count = 0, mni = RR, mxi = 0, mnj = RR, mxj = 0;
      for (let j = j0; j < Math.min(comp.maxJ + 1, j0 + TILE); j++) {
        for (let i = i0; i < Math.min(comp.maxI + 1, i0 + TILE); i++) {
          if (!mask[j * RR + i]) continue;
          count++;
          if (i < mni) mni = i;
          if (i > mxi) mxi = i;
          if (j < mnj) mnj = j;
          if (j > mxj) mxj = j;
        }
      }
      if (count < 12) continue;
      const x0 = -CENTER + (mni + 0.5) * CELL;
      const x1 = -CENTER + (mxi + 0.5) * CELL;
      const z0 = -CENTER + (mnj + 0.5) * CELL;
      const z1 = -CENTER + (mxj + 0.5) * CELL;
      if (x1 - x0 < 1.5 || z1 - z0 < 1.5) continue;
      built++;
      const g00 = groundAt(x0, z0), g10 = groundAt(x1, z0);
      const g11 = groundAt(x1, z1), g01 = groundAt(x0, z1);
      const top = Math.max(g00, g10, g11, g01) + Math.max(5, Math.min(18, 5 + Math.sqrt(count) * 0.16));
      const a = [x0, g00, z0], b = [x1, g10, z0], c = [x1, g11, z1], d = [x0, g01, z1];
      const at = [x0, top, z0], bt = [x1, top, z0], ct = [x1, top, z1], dt = [x0, top, z1];
      pushTri(a, b, bt); pushTri(a, bt, at);
      pushTri(b, c, ct); pushTri(b, ct, bt);
      pushTri(c, d, dt); pushTri(c, dt, ct);
      pushTri(d, a, at); pushTri(d, at, dt);
      pushTri(at, bt, ct); pushTri(at, ct, dt);
    }
  }
}
const B = new Int16Array(quad.length);
for (let i = 0; i < quad.length; i += 3) {
  // quad = [x, hauteur, z] ; le décodeur attend (x, z grille, hauteur).
  B[i] = Math.round(quad[i] * 100);
  B[i + 1] = Math.round(quad[i + 2] * 100);
  B[i + 2] = Math.round((quad[i + 1] / KV + 1) * 100);
}

const tOld = decodeI16('TR');
const tBuf = Buffer.from(valVert.TR, 'base64');
const tVal = shiftI16(new Int16Array(tBuf.buffer, tBuf.byteOffset, tBuf.byteLength / 2), 80, 0);
const TR = new Int16Array(tOld.length + tVal.length);
TR.set(tOld, 0);
TR.set(tVal, tOld.length);

const offsetPoint = (p, offX) => [+(p[0] + offX).toFixed(2), +p[1].toFixed(2)];
const wp = [
  ...oldTown.wp.map((p) => offsetPoint(p, -80)),
  ...valVert.wp.map((p) => offsetPoint(p, 80)),
];
const adj = oldTown.adj.map((row) => [...row]);
for (let i = 0; i < valVert.adj.length; i++) adj.push(valVert.adj[i].map((v) => v + oldTown.wp.length));
if (adj.length > 0 && adj[adj.length - 1].length > 0) adj[adj.length - 1][0] = oldTown.wp.length;

const merged = {
  hw: HW,
  km: KM,
  kv: KV,
  R: RR,
  H: Buffer.from(H).toString('base64'),
  M: Buffer.from(M).toString('base64'),
  B: packI16(B),
  TR: packI16(TR),
  start: offsetPoint(oldTown.start, -80),
  benches: [...oldTown.benches, ...valVert.benches].map((b) => [+(b[0] - 80).toFixed(2), b[1], b[2]]),
  door: offsetPoint(oldTown.door, -80),
  schoolDoor: offsetPoint(valVert.door, 80),
  wp,
  adj,
  connector,
};

fs.writeFileSync(path.join(dir, 'merged.json'), JSON.stringify(merged));
console.log(`merged: ${HW}x${HW} heightmap, ${RR}x${RR} mask, ${B.length / 9} building tris, ${TR.length / 3} trees, road ${connector.length} pts`);
