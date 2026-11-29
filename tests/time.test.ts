import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advanceWorldTime, END_OF_DAY_SEC } from '../src/simulation/time';

test('l horloge du récit s arrête à 23:59', () => {
  assert.equal(advanceWorldTime(18 * 3600, 600), 18 * 3600 + 600);
  assert.equal(advanceWorldTime(23 * 3600 + 59 * 60, 600), END_OF_DAY_SEC);
  assert.equal(advanceWorldTime(END_OF_DAY_SEC, 10 * 60), END_OF_DAY_SEC);
});
