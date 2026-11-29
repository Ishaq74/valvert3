// Outil d'authoring hors ligne : un seul monde, directement à partir des deux
// sources brutes. Aucune étape de fusion, aucun fichier de secteur en sortie.
import fs from 'node:fs';
import path from 'node:path';
import { bakeWorld } from './bake-lod.mjs';
import { buildWorldDataset } from './assemble-world.mjs';
import { generateTreeAssets } from './generate-trees.mjs';
import { importSource } from './import-source.mjs';

const dataDir = path.resolve('public/data');
const oldtown = await importSource('data_sources/oldtown_annecy/model.obj');
const valvert = await importSource('data_sources/valvert_loverchy/model.obj');
const world = buildWorldDataset(oldtown.survey, valvert.survey, oldtown, valvert);
world.trees = generateTreeAssets();

fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, 'world.json'), JSON.stringify(world));
await bakeWorld(world);

// Les attributions ODbL accompagnent la redistribution du monde unique.
for (const name of ['miniskylines_attribution.txt', 'miniskylines_sources.json']) {
  const src = path.join('data_sources/valvert_loverchy', name);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dataDir, name));
}

// Supprime les anciennes sorties par secteur : elles ne font plus partie du jeu.
const sectorsDir = path.join(dataDir, 'sectors');
if (fs.existsSync(sectorsDir)) fs.rmSync(sectorsDir, { recursive: true, force: true });
const bakedDir = path.join(dataDir, 'baked');
for (const file of fs.readdirSync(bakedDir)) {
  if (file !== 'manifest.json' && !file.startsWith('world-')) fs.rmSync(path.join(bakedDir, file), { force: true });
}

console.log(
  `world: ${world.hw}x${world.hw} heightmap, ${world.R}x${world.R} mask -> ${path.join(dataDir, 'world.json')}`,
);
