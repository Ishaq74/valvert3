// Repère géographique et référence altimétrique partagés par les outils hors ligne.
// Source : docs/research/oldtown-georeferencing.md (recherche sur sources primaires).
import fs from 'node:fs';
import path from 'node:path';

const sectorsDir = path.resolve('public/data/sectors');

const VALVERT_BBOX = [6.120223849943272, 45.89341436364172, 6.128574787809157, 45.899226577432415];

/** Échantillonneur en double précision, sans arrondi Float32. */
export function readHeightSampler(D) {
  const hw = D.hw ?? 161;
  const bytes = Buffer.from(D.H, 'base64');
  return { hw, h: (i, j) => (bytes[j * hw + i] / 15) * D.kv };
}

/** Décode la grille de hauteur encodée en base64 d'un secteur généré. */
export function decodeHeightGrid(D) {
  const { hw, h } = readHeightSampler(D);
  const heights = new Float32Array(hw * hw);
  for (let j = 0; j < hw; j++) for (let i = 0; i < hw; i++) heights[j * hw + i] = h(i, j);
  return { hw, heights };
}

/** Écart altimétrique médian entre les deux relevés le long de la couture locale. */
export function computeSeamShift() {
  const readH = (file) => readHeightSampler(JSON.parse(fs.readFileSync(file, 'utf8')));
  const oldtown = readH(path.join(sectorsDir, 'oldtown.json'));
  const valvert = readH(path.join(sectorsDir, 'valvert.json'));
  const deltas = [];
  for (let j = 26; j <= 133; j++) deltas.push(oldtown.h(oldtown.hw - 2, j) - valvert.h(1, j));
  deltas.sort((x, y) => x - y);
  return deltas[Math.floor(deltas.length / 2)] || 0;
}

/** Métadonnées du repère commun, écrites telles quelles dans chaque sortie générée. */
export function frameMetadata(seamShift) {
  return {
    crs: 'EPSG:4326 (lon/lat ; code non déclaré explicitement par la source)',
    placement: 'approximation de montage : aucun repère géodésique commun mesuré pour les deux apports',
    research: 'docs/research/oldtown-georeferencing.md',
    sources: {
      oldtown: { bbox: null, note: 'bbox et SCR introuvables dans les sources primaires' },
      valvert: { bbox: VALVERT_BBOX, projection: 'earth' },
    },
    datum: {
      shiftMeters: seamShift,
      note: `écart altimétrique médian mesuré à la couture locale ; les deux OBJ portent des attributions Mini Skyline (OSM/ODbL, Mapterhorn, Overture, IGN BD TOPO) mais aucun manifeste n'identifie leur référence verticale. L'écart est corrigé comme erreur de datum sur Val Vert, pas comme un relief réel.`,
    },
  };
}
