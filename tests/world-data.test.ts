import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clampFlyPosition,
  groundHeightAt,
  terrainHeightAt,
  type DoorAnchor,
  type TerrainField,
  type WorldData,
} from '../src/engine/worldData';

const field: TerrainField = {
  km: 1,
  kv: 1,
  hw: 5,
  step: 2,
  sample: (i, j) => i + j * 10,
};

const door: DoorAnchor = { x: 0, z: 0, exitX: 0, exitZ: 0, exitYaw: 0 };

function stubWorld(): WorldData {
  return {
    km: 1,
    kv: 1,
    hw: 5,
    rr: 8,
    cel: 0.5,
    getHeight: (x, z) => terrainHeightAt(field, x, z),
    isBlocked: () => false,
    benches: [],
    bakedActive: false,
    lamps: [],
    aptDoor: door,
    schoolDoor: door,
    startPos: { x: 0, z: 0, yaw: 0 },
    waypoints: [],
    adj: [],
    minimapCanvas: null as never,
    shadowTexture: null as never,
    exteriorGroup: null as never,
    applySeason: () => {},
    setLampGlow: () => {},
    dispose: () => {},
  };
}

test('l interpolation du triangle A-B-C suit le maillage affiché', () => {
  assert.equal(terrainHeightAt(field, 0.5, 1.5), 7.5);
});

test('l interpolation du triangle B-D-C suit le maillage affiché', () => {
  assert.equal(terrainHeightAt(field, 1.5, 0.5), 18.5);
});

test('la physique lit la hauteur via l interface du monde', () => {
  const world = stubWorld();
  assert.equal(groundHeightAt(world, 'exterior', 0.5, 1.5), 7.5);
});

test('les intérieurs ne dépendent pas de la hauteur du monde', () => {
  const world = stubWorld();
  assert.equal(groundHeightAt(world, 'apartment', 0.5, 1.5), 0);
  assert.equal(groundHeightAt(world, 'classroom', 0.5, 1.5), 0);
});

test('le vol libre reste au-dessus du sol et dans les limites du monde', () => {
  const world = { ...stubWorld(), getHeight: () => 0 };
  const p = clampFlyPosition(world, 'exterior', 99, -50, -99);
  assert.equal(p.x, 2);
  assert.equal(p.z, -2);
  assert.equal(p.y, 1.6);
  const high = clampFlyPosition(world, 'exterior', 0, 999, 0);
  assert.equal(high.y, 240);
});
