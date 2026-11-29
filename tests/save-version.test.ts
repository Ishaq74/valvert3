import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SeynodWorldData } from '../src/engine/surveyLoader';
import { exportStateAsJson, getSlotLoadError, parseImportedSaveJson } from '../src/simulation/saveManager';
import { createFreshGameState } from '../src/simulation/storyData';
import { SAVE_VERSION } from '../src/types/game';

const world = {
  waypoints: Array.from({ length: 14 }, (_, i) => [i * 10 - 60, i * 5 - 30]),
  adj: Array.from({ length: 14 }, () => []),
  benches: [],
  lamps: [],
  startPos: { x: 0, z: 0, yaw: 0 },
  aptDoor: { x: -24.5, z: 16.1, exitX: -21, exitZ: 16, exitYaw: 0 },
  schoolDoor: { x: 60.8, z: -81.9, exitX: 57.8, exitZ: -81.9, exitYaw: 0 },
  getHeight: () => 0,
  isBlocked: () => false,
} as unknown as SeynodWorldData;

const state = createFreshGameState(world);
const jsonV3 = exportStateAsJson(state, 'test');
const envelopeV3 = JSON.parse(jsonV3) as { version: number };
const jsonV2 = JSON.stringify({ ...envelopeV3, version: 2 });

test('les enveloppes sont écrites en version 3', () => {
  assert.equal(SAVE_VERSION, 3);
  assert.equal(envelopeV3.version, 3);
});

test('une sauvegarde version 2 est refusée avec un message explicite', () => {
  const result = parseImportedSaveJson(jsonV2);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /version 2/);
});

test('un slot version 2 affiche le même message sans rien corriger', () => {
  const original = globalThis.localStorage;
  const store = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    },
  });
  try {
    store.set('valvert2-slot-slot-1', jsonV2);
    const error = getSlotLoadError('slot-1');
    assert.ok(error);
    assert.match(error, /version 2/);
    assert.equal(store.get('valvert2-slot-slot-1'), jsonV2, 'le slot doit rester intact');
  } finally {
    Object.assign(globalThis, { localStorage: original });
  }
});

test('un aller-retour conserve les faits, la narration et la graine', () => {
  const result = parseImportedSaveJson(jsonV3);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.envelope.state.rngSeed, state.rngSeed);
    assert.equal(result.envelope.state.worldTimeSec, state.worldTimeSec);
    assert.deepEqual(result.envelope.state.facts, state.facts);
    assert.deepEqual(result.envelope.state.doneEvents, state.doneEvents);
    assert.deepEqual(result.envelope.state.phones, state.phones);
  }
});
