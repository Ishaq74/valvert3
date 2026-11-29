import { readFileSync } from 'node:fs';
import TreeOptions from '../options.js';

const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));

export const TreePreset = {
  'Ash Small': read('./ash_small.json'),
  'Ash Medium': read('./ash_medium.json'),
  'Ash Large': read('./ash_large.json'),
  'Aspen Small': read('./aspen_small.json'),
  'Aspen Medium': read('./aspen_medium.json'),
  'Aspen Large': read('./aspen_large.json'),
  'Bush 1': read('./bush_1.json'),
  'Bush 2': read('./bush_2.json'),
  'Bush 3': read('./bush_3.json'),
  'Oak Small': read('./oak_small.json'),
  'Oak Medium': read('./oak_medium.json'),
  'Oak Large': read('./oak_large.json'),
  'Pine Small': read('./pine_small.json'),
  'Pine Medium': read('./pine_medium.json'),
  'Pine Large': read('./pine_large.json'),
  Trellis: read('./trellis.json'),
};

export function loadPreset(name) {
  const preset = TreePreset[name];
  return preset ? structuredClone(preset) : new TreeOptions();
}
