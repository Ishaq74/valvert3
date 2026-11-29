// Assemblage interne de scripts/build-world.mjs : construit un seul monde à
// partir des deux relevés bruts. Aucune sortie de secteur, aucun ruban de rue.
import { KV, SCALE } from './import-source.mjs';
import { computeSeamShift, decodeHeightGrid, frameMetadata } from './world-frame.mjs';

export function buildWorldDataset(oldTown, valVert, oldSource, valSource) {
  const KM = oldTown.km;
  const KV = oldTown.kv;
  const HW = 321;
  const CENTER = (HW - 1) / 2;
  const RR = 640;
  const CELL = (HW - 1) / RR;
  const STEP = 2;
  const GW = Math.floor((HW - 1) / STEP) + 1;

  const decodeH = (D) => decodeHeightGrid(D).heights;
  const decodeMask = (D) => {
    const rr = D.R;
    const bytes = Buffer.from(D.M, 'base64');
    const out = new Uint8Array(rr * rr);
    for (let i = 0; i < rr * rr; i++) out[i] = (bytes[i >> 3] >> (7 - (i & 7))) & 1;
    return out;
  };

  const height = new Float32Array(HW * HW).fill(Number.NaN);
  const mask = new Uint8Array(RR * RR);
  const seamShift = computeSeamShift(oldTown, valVert);

  const place = (D, offX, offY, heightShift = 0) => {
    const srcH = decodeH(D);
    const hw = D.hw ?? 161;
    for (let j = 0; j < hw; j++)
      for (let i = 0; i < hw; i++) {
        const ci = i + offX + 80;
        const cj = j + offY + 80;
        if (ci < 0 || cj < 0 || ci >= HW || cj >= HW) continue;
        const at = cj * HW + ci;
        const h = srcH[j * hw + i] + heightShift;
        if (!Number.isFinite(height[at]) || h > height[at]) height[at] = h;
      }
    const srcM = decodeMask(D);
    const rr = D.R;
    for (let j = 0; j < rr; j++)
      for (let i = 0; i < rr; i++) {
        if (!srcM[j * rr + i]) continue;
        const ci = i + (80 + offX) * 2;
        const cj = j + (80 + offY) * 2;
        if (ci >= 0 && cj >= 0 && ci < RR && cj < RR) mask[cj * RR + ci] = 1;
      }
  };

  place(oldTown, -80, 0); // Vieille ville à l'ouest
  place(valVert, 80, 0, seamShift); // Val Vert à l'est, recalé sur la référence altimétrique

  // Bord du monde infranchissable.
  for (let j = 0; j < RR; j++)
    for (let i = 0; i < RR; i++) {
      if (i < 8 || j < 8 || i >= RR - 8 || j >= RR - 8) mask[j * RR + i] = 1;
    }

  // Comble les trous de hauteur par plus proche voisin.
  let fallback = 0;
  for (let i = 0; i < height.length; i++)
    if (Number.isFinite(height[i])) {
      fallback = height[i];
      break;
    }
  for (let pass = 0; pass < 16; pass++) {
    for (let j = 0; j < HW; j++)
      for (let i = 0; i < HW; i++) {
        const at = j * HW + i;
        if (Number.isFinite(height[at])) continue;
        let best = Number.NaN;
        for (let dj = -1; dj <= 1; dj++)
          for (let di = -1; di <= 1; di++) {
            const ni = i + di,
              nj = j + dj;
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

  const packI16 = (arr) => Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength).toString('base64');
  const shiftI16 = (arr, offX, offY) => {
    const out = Int16Array.from(arr);
    for (let i = 0; i < out.length; i += 3) {
      out[i] = Math.max(-32768, Math.min(32767, out[i] + offX * 100));
      out[i + 1] = Math.max(-32768, Math.min(32767, out[i + 1] + offY * 100));
    }
    return out;
  };
  const readI16 = (key) => {
    const buf = Buffer.from(key, 'base64');
    return new Int16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2);
  };
  const tOld = readI16(oldTown.TR);
  const tVal = shiftI16(readI16(valVert.TR), 80, 0);
  const TR = new Int16Array(tOld.length + tVal.length);
  TR.set(tOld, 0);
  TR.set(tVal, tOld.length);

  // Vrais triangles de bâtiments des OBJ, pas des blocs extraits du masque.
  const buildingQ = [];
  for (const [source, offX, heightShift] of [
    [oldSource, -80, 0],
    [valSource, 80, seamShift],
  ]) {
    const faces = source.groups.get('Buildings') ?? [];
    const coords = source.coords;
    for (let i = 0; i + 2 < faces.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const vi = faces[i + k];
        const x = coords[vi * 3] + offX;
        const y = coords[vi * 3 + 1];
        const h = coords[vi * 3 + 2] * SCALE + heightShift;
        const clampI16 = (v) => Math.max(-32768, Math.min(32767, Math.round(v)));
        buildingQ.push(clampI16(x * 100), clampI16(y * 100), clampI16((h / KV + 1) * 100));
      }
    }
  }
  const B = Int16Array.from(buildingQ);

  const offsetPoint = (p, offX) => [+(p[0] + offX).toFixed(2), +p[1].toFixed(2)];
  const wp = [...oldTown.wp.map((p) => offsetPoint(p, -80)), ...valVert.wp.map((p) => offsetPoint(p, 80))];
  const adj = oldTown.adj.map((row) => [...row]);
  for (let i = 0; i < valVert.adj.length; i++) adj.push(valVert.adj[i].map((v) => v + oldTown.wp.length));
  const bridgeWest = oldTown.wp.length - 1;
  if (adj[bridgeWest]?.length > 0) adj[bridgeWest][0] = oldTown.wp.length;
  if (adj[adj.length - 1]?.length > 0) adj[adj.length - 1][0] = 0;

  const world = {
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
    frame: frameMetadata(seamShift),
  };
  return world;
}
