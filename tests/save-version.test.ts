import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WorldData } from '../src/engine/worldData';
import { exportStateAsJson, getSlotLoadError, parseImportedSaveJson } from '../src/simulation/saveManager';
import { createFreshGameState } from '../src/simulation/storyData';
import { SAVE_VERSION } from '../src/types/game';

const world = {
  worldId: 'annecy-74010-v1',
  bounds: { minX: -6000, maxX: 6000, minZ: -8300, maxZ: 8300 },
  waypoints: Array.from({ length: 14 }, (_, i) => [i * 10 - 60, i * 5 - 30]),
  adj: Array.from({ length: 14 }, () => []),
  benches: [],
  lamps: [],
  startPos: { x: 120, z: 260, yaw: 0 },
  aptDoor: { x: 80, z: 220, exitX: 81, exitZ: 224, exitYaw: 0 },
  schoolDoor: { x: 300, z: 500, exitX: 304, exitZ: 500, exitYaw: 0 },
  getHeight: () => 0,
  isBlocked: () => false,
} as unknown as WorldData;

const state = createFreshGameState(world);
const jsonV4 = exportStateAsJson(state, 'test');
const municipalState = JSON.parse(JSON.stringify(state)) as typeof state;
municipalState.characters.karim.x = 5_420;
municipalState.characters.karim.z = -8_120;
municipalState.npcs.garnier.wpIdx = 125_000;
const jsonMunicipal = exportStateAsJson(municipalState, 'Annecy — zone nord');
const envelopeV4 = JSON.parse(jsonV4) as { version: number; state: Record<string, unknown> };
const { worldId: _legacyWorldId, ...legacyFields } = envelopeV4.state;
const legacyState = { ...legacyFields, version: 3 };
const jsonV3 = JSON.stringify({ ...envelopeV4, version: 3, state: legacyState });
const jsonV2 = JSON.stringify({ ...envelopeV4, version: 2 });

test('les enveloppes courantes sont écrites en version 4 avec un identifiant de monde', () => {
  assert.equal(SAVE_VERSION, 4);
  assert.equal(envelopeV4.version, 4);
  assert.equal(envelopeV4.state.worldId, 'annecy-74010-v1');
});

test('une sauvegarde version 3 est migrée vers le format 4 et son monde historique est identifié', () => {
  const result = parseImportedSaveJson(jsonV3);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.envelope.version, 4);
    assert.equal(result.envelope.state.version, 4);
    assert.equal(result.envelope.state.worldId, 'seynod-legacy-v1');
  }
});

test('une sauvegarde version 2 reste refusée avec un message explicite', () => {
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

test('une sauvegarde accepte les coordonnées de toute la commune et les index du graphe', () => {
  const result = parseImportedSaveJson(jsonMunicipal);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.envelope.state.characters.karim.x, 5_420);
    assert.equal(result.envelope.state.characters.karim.z, -8_120);
    assert.equal(result.envelope.state.npcs.garnier.wpIdx, 125_000);
  }
});

test('un aller-retour conserve les faits, la narration et la graine', () => {
  const result = parseImportedSaveJson(jsonV4);
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.envelope.state.rngSeed, state.rngSeed);
    assert.equal(result.envelope.state.worldTimeSec, state.worldTimeSec);
    assert.equal(result.envelope.state.worldId, 'annecy-74010-v1');
    assert.deepEqual(result.envelope.state.facts, state.facts);
    assert.deepEqual(result.envelope.state.doneEvents, state.doneEvents);
    assert.deepEqual(result.envelope.state.phones, state.phones);
  }
});
