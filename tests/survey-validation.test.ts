import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { validateSurveyData, type RawSurveyData } from '../src/engine/surveyLoader';

const world = JSON.parse(fs.readFileSync(path.resolve('public/data/world.json'), 'utf8')) as RawSurveyData;

test('le monde généré passe la validation', () => {
  assert.doesNotThrow(() => validateSurveyData(world));
});

test('une carte de hauteur tronquée est refusée même si elle dépasse 161×161', () => {
  assert.equal(world.hw, 321, 'le monde généré utilise une grille 321×321');
  const bytes = Buffer.from(world.H, 'base64');
  const truncated = {
    ...world,
    H: bytes.subarray(0, 161 * 161).toString('base64'),
  };
  assert.throws(() => validateSurveyData(truncated), /321×321/, '161² octets ne suffisent pas pour hw=321');
});

test('une carte de hauteur trop longue est refusée', () => {
  const bytes = Buffer.from(world.H, 'base64');
  const extended = { ...world, H: Buffer.concat([bytes, Buffer.from([0])]).toString('base64') };
  assert.throws(() => validateSurveyData(extended), /carte de hauteur H/);
});
