#!/usr/bin/env node
/** Applique les annotations de provenance au snapshot livré, sans refetch réseau. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { annotateWaterwayWidths } from './fetch-annecy-bdtopo.mjs';

const file = path.resolve(process.cwd(), 'public/data/annecy-city.json');
const city = JSON.parse(await fs.readFile(file, 'utf8'));
const annotated = annotateWaterwayWidths(city);
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  // Le snapshot livré est compact : garder la forme d'origine du générateur WFS.
  await fs.writeFile(file, JSON.stringify(city) + '\n');
  console.log(`${annotated} cours d’eau annotés dans ${file}`);
}

export { city };
