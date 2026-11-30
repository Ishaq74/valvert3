import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { soundEngine } from '../src/engine/audio';
import type { SeynodWorldData } from '../src/engine/surveyLoader';
import { exportStateAsJson, parseImportedSaveJson } from '../src/simulation/saveManager';
import { createFreshGameState, migrateGameStateToWorld } from '../src/simulation/storyData';
import { NarrativeWorldEngine, type EngineCallbacks } from '../src/simulation/worldEngine';
import type { GameState } from '../src/types/game';

before(() => {
  // Le moteur est pur : on neutralise uniquement les effets audio/Web.
  Object.assign(soundEngine, {
    unlock: () => {},
    applySettings: () => {},
    setScene: () => {},
    playRingBeep: () => {},
    playSmsChime: () => {},
    playDoorSound: () => {},
    playFootstep: () => {},
    dispose: () => {},
  });
});

function makeWorld(): SeynodWorldData {
  return {
    waypoints: Array.from({ length: 14 }, (_, i) => [i * 10 - 60, i * 5 - 30]),
    adj: Array.from({ length: 14 }, () => []),
    benches: [],
    lamps: [],
    startPos: { x: 0, z: 0, yaw: 0 },
    aptDoor: { x: -24.5, z: 16.1, exitX: -21, exitZ: 16, exitYaw: 0 },
    schoolDoor: { x: 60.8, z: -81.9, exitX: 57.8, exitZ: -81.9, exitYaw: 0 },
    claireHomeDoor: { x: -40, z: 30, exitX: -38, exitZ: 30, exitYaw: 0 },
    getHeight: () => 0,
    isBlocked: () => false,
  } as unknown as SeynodWorldData;
}

function makeEngine(state: GameState, world: SeynodWorldData, interiors: Record<'apartment' | 'classroom' | 'claireHome', never> = {} as never): NarrativeWorldEngine {
  const callbacks: EngineCallbacks = {
    onSubtitle: () => {},
    onDialogue: () => {},
    onModeChange: () => {},
    onSceneTransition: (_scene, apply) => apply(),
  };
  return new NarrativeWorldEngine(state, world, interiors, callbacks);
}

function advance(engine: NarrativeWorldEngine, worldSeconds: number, dt = 0.05): void {
  const steps = Math.ceil(worldSeconds / (dt * 12));
  for (let i = 0; i < steps; i++) engine.stepSimulation(dt, false, 12);
}

test('Karim commence au lycée Gabriel Fauré et les deux protagonistes ont des portes de domicile distinctes', () => {
  const world = makeWorld() as SeynodWorldData & {
    worldId: string;
    storyAnchors: Record<string, { x: number; z: number; yaw: number }>;
    claireHomeDoor: { x: number; z: number; exitX: number; exitZ: number; exitYaw: number };
  };
  world.worldId = 'annecy-74010-v1';
  world.storyAnchors = {
    karim: { x: 510, z: -220, yaw: Math.PI },
    school: { x: 510, z: -220, yaw: Math.PI },
    prof: { x: 511, z: -219, yaw: Math.PI },
    pere: { x: -340, z: 1280, yaw: 0 },
    karimHome: { x: -340, z: 1280, yaw: 0 },
    claireHome: { x: -365, z: 1260, yaw: 0 },
    garnier: { x: 10, z: 10, yaw: 0 },
    yanis: { x: 515, z: -225, yaw: 0 },
    marc: { x: 520, z: -230, yaw: 0 },
  };
  world.aptDoor = { x: -340, z: 1280, exitX: -337, exitZ: 1280, exitYaw: 0 };
  world.claireHomeDoor = { x: -365, z: 1260, exitX: -362, exitZ: 1260, exitYaw: 0 };

  const state = createFreshGameState(world);
  assert.equal(state.characters.karim.x, 510);
  assert.equal(state.characters.karim.z, -220);
  assert.equal(state.characters.karim.scene, 'exterior');
  assert.equal(state.characters.prof.scene, 'classroom');

  const engine = makeEngine(state, world);
  let home = engine.getInteractionTargets().find((target) => target.id === 'door-karim-home');
  assert.ok(home);
  assert.equal(home?.x, -340);
  assert.equal(home?.z, 1280);
  assert.match(home?.label ?? '', /9 rue du Val Vert/);

  engine.state.activeProtagonist = 'prof';
  engine.state.characters.prof.scene = 'exterior';
  home = engine.getInteractionTargets().find((target) => target.id === 'door-claire-home');
  assert.ok(home);
  assert.equal(home?.x, -365);
  assert.equal(home?.z, 1260);
  assert.match(home?.label ?? '', /5 rue du Val Vert/);

  const interior = (spawn: { x: number; z: number; yaw: number }, props: Array<{ id: string; label: string; x: number; z: number }>) => ({
    group: {},
    bounds: { minX: -4.85, maxX: 4.85, minZ: -3.85, maxZ: 3.85 },
    colliders: [],
    seats: [],
    props,
    spawn,
    exitDoor: { x: 4.75, z: 3.05 },
    dispose: () => {},
  });
  const sceneEngine = makeEngine(state, world, {
    apartment: interior({ x: -3.4, z: 3.2, yaw: 0 }, []),
    classroom: interior({ x: -1.4, z: -3.45, yaw: Math.PI }, []),
    claireHome: interior(
      { x: 3.55, z: 3.05, yaw: Math.PI / 2 },
      [{ id: 'claire-home-exit', label: 'Sortir au 5 rue du Val Vert', x: 4.75, z: 3.05 }],
    ),
  } as never);
  sceneEngine.state.activeProtagonist = 'prof';
  sceneEngine.state.characters.prof.scene = 'exterior';
  sceneEngine.getInteractionTargets().find((target) => target.id === 'door-claire-home')?.execute();
  assert.equal(sceneEngine.getActivePose().scene, 'claireHome');
  assert.equal(sceneEngine.getActivePose().x, 3.55);
  const leaveClaireHome = sceneEngine.getInteractionTargets().find((target) => target.id === 'claire-home-exit');
  assert.ok(leaveClaireHome);
  leaveClaireHome?.execute();
  assert.equal(sceneEngine.getActivePose().scene, 'exterior');
  assert.equal(sceneEngine.getActivePose().x, -362);
  assert.equal(sceneEngine.getActivePose().z, 1260);
});

test('une sauvegarde v4 du même monde qui plaçait Claire dans l’appartement est migrée chez elle', () => {
  const world = makeWorld() as SeynodWorldData & {
    worldId: string;
    storyAnchors: Record<string, { x: number; z: number; yaw: number }>;
  };
  world.worldId = 'annecy-74010-v1';
  world.storyAnchors = {
    karim: { x: 510, z: -220, yaw: Math.PI },
    school: { x: 510, z: -220, yaw: Math.PI },
    prof: { x: 511, z: -219, yaw: Math.PI },
    pere: { x: -340, z: 1280, yaw: 0 },
    karimHome: { x: -340, z: 1280, yaw: 0 },
    claireHome: { x: -365, z: 1260, yaw: 0 },
    garnier: { x: 10, z: 10, yaw: 0 },
    yanis: { x: 515, z: -225, yaw: 0 },
    marc: { x: 520, z: -230, yaw: 0 },
  };
  const legacy = createFreshGameState(world);
  legacy.worldId = 'annecy-74010-v1';
  legacy.characters.prof.scene = 'apartment';
  legacy.characters.prof.x = -1.2;
  legacy.characters.prof.z = 0.6;

  const migrated = migrateGameStateToWorld(legacy, world);
  assert.equal(migrated.worldId, 'annecy-74010-v1');
  assert.equal(migrated.characters.prof.scene, 'claireHome');
  assert.equal(migrated.characters.prof.x, 3.55);
  assert.equal(migrated.characters.prof.z, 3.05);
});

test('19h00 : la sonnerie survit à une sauvegarde et déclenche les SMS suivants', () => {
  const world = makeWorld();
  const state = createFreshGameState(world);
  state.worldTimeSec = 18 * 3600 + 59 * 60 + 50;
  const engine = makeEngine(state, world);

  advance(engine, 10);
  assert.equal(engine.state.doneEvents.karimCall1900, true);
  assert.equal(engine.getIncomingCall()?.targetProtagonist, 'karim');
  assert.equal(engine.state.facts.karimCallStatus, null);

  const reloaded = parseImportedSaveJson(exportStateAsJson(engine.state, 'test'));
  assert.equal(reloaded.ok, true);
  if (!reloaded.ok) return;
  const engine2 = makeEngine(reloaded.envelope.state, world);
  assert.ok(engine2.getIncomingCall(), 'un appel en cours doit être restauré');

  engine2.setWorldTimeMinutes(19 * 60 + 5);
  engine2.stepSimulation(0.05, false, 12);
  assert.equal(engine2.getIncomingCall(), null, 'un appel expiré doit devenir manqué');
  assert.equal(engine2.state.facts.karimCallStatus, 'missed');

  engine2.setWorldTimeMinutes(19 * 60 + 10);
  engine2.stepSimulation(0.05, false, 12);
  assert.equal(engine2.state.doneEvents.karimSms1910, true);
  const reminder = engine2.state.phones.karim.messages.find((m) => m.replyKind === 'karim_maman_missed');
  assert.ok(reminder);
  engine2.replyToSms(reminder!.id, 0);
  assert.equal(engine2.state.facts.karimPromise, 'soon');

  engine2.setWorldTimeMinutes(19 * 60 + 30);
  engine2.stepSimulation(0.05, false, 12);
  assert.ok(
    engine2.state.phones.karim.messages.some((m) => m.text.includes('On t’attend pour passer à table')),
    'la promesse « soon » doit changer le SMS de 19h30',
  );
});

test('un appel entrant se résout même quand l horloge est bloquée à 23:59', () => {
  const world = makeWorld();
  const state = createFreshGameState(world);
  state.worldTimeSec = 23 * 3600 + 59 * 60;
  state.doneEvents.karimCall1900 = true;
  state.incomingCall = {
    id: 'test-fin-de-journee',
    targetProtagonist: 'karim',
    callerName: 'Test',
    callerLabel: 'Test',
    startedAtWorldSec: state.worldTimeSec,
    durationSec: 180,
  } as never;
  const engine = makeEngine(state, world);

  for (let i = 0; i < 400 && engine.getIncomingCall(); i++) engine.stepSimulation(0.05, false, 12);

  assert.equal(engine.getIncomingCall(), null, 'la sonnerie ne doit pas rester bloquée à 23:59');
  assert.equal(engine.state.facts.karimCallStatus, 'missed');
  assert.ok(engine.state.worldTimeSec <= 86399);
});

test('19h15 : le SMS de Marc réessaie si Claire n’est plus en classe', () => {
  const world = makeWorld();
  const state = createFreshGameState(world);
  state.worldTimeSec = 19 * 3600 + 15 * 60;
  state.characters.prof.scene = 'exterior';
  const engine = makeEngine(state, world);

  engine.stepSimulation(0.05, false);
  assert.equal(engine.state.doneEvents.profSms1915, undefined);
  assert.equal(
    engine.state.phones.prof.messages.some((m) => m.text.includes('Bâtiment B')),
    false,
  );

  engine.state.activeProtagonist = 'prof';
  engine.teleportActive('classroom', 0, 0);
  engine.stepSimulation(0.05, false);
  assert.equal(engine.state.doneEvents.profSms1915, true);
  assert.equal(
    engine.state.phones.prof.messages.some((m) => m.text.includes('Bâtiment B')),
    true,
  );
});

test('Garnier entend la sonnerie pendant qu’elle sonne, pas sur une frame unique', () => {
  const world = makeWorld();
  const state = createFreshGameState(world);
  state.worldTimeSec = 18 * 3600 + 59 * 60 + 50;
  state.characters.karim.x = 0;
  state.characters.karim.z = 0;
  state.npcs.garnier.x = 5;
  state.npcs.garnier.z = 0;
  const engine = makeEngine(state, world);

  advance(engine, 10);
  assert.equal(engine.state.facts.garnierHeardCall, true);

  const farState = createFreshGameState(world);
  farState.worldTimeSec = 18 * 3600 + 59 * 60 + 50;
  farState.npcs.garnier.x = 50;
  farState.npcs.garnier.z = 50;
  const engine2 = makeEngine(farState, world);
  advance(engine2, 10);
  assert.equal(engine2.state.facts.garnierHeardCall, false);
  engine2.state.npcs.garnier.x = 2;
  engine2.state.npcs.garnier.z = 0;
  advance(engine2, 0.5);
  assert.equal(engine2.state.facts.garnierHeardCall, true);
});

test('charger une sauvegarde pendant un dialogue ne fige pas le PNJ', () => {
  const world = makeWorld();
  const state = createFreshGameState(world);
  state.npcs.garnier.talking = true;
  const reloaded = parseImportedSaveJson(exportStateAsJson(state, 'test'));
  assert.equal(reloaded.ok, true);
  if (!reloaded.ok) return;
  const engine = makeEngine(reloaded.envelope.state, world);
  engine.replaceState(reloaded.envelope.state);
  assert.equal(engine.state.npcs.garnier.talking, false);
});

test('l’horloge s’arrête à 23h59 au lieu de boucler sur des événements désactivés', () => {
  const world = makeWorld();
  const state = createFreshGameState(world);
  state.worldTimeSec = 23 * 3600 + 59 * 60 + 50;
  const engine = makeEngine(state, world);
  engine.stepSimulation(1, false, 60);
  assert.equal(engine.state.worldTimeSec, 86399);
});

test('chaque type de réponse SMS modifie l’état', () => {
  const world = makeWorld();
  const engine = makeEngine(createFreshGameState(world), world);

  engine.state.activeProtagonist = 'karim';
  const yanis = engine.state.phones.karim.messages.find((m) => m.replyKind === 'karim_yanis_hangout');
  assert.ok(yanis);
  engine.replyToSms(yanis!.id, 1);
  assert.equal(engine.state.facts.karimPromise, 'soon');

  engine.state.activeProtagonist = 'prof';
  const marc = engine.state.phones.prof.messages.find((m) => m.replyKind === 'claire_marc_keys');
  assert.ok(marc);
  engine.replyToSms(marc!.id, 0);
  assert.equal(engine.state.facts.claireLeavingSchool, true);

  engine.state.activeProtagonist = 'pere';
  const nadia = engine.state.phones.pere.messages.find((m) => m.replyKind === 'rachid_nadia_dinner');
  assert.ok(nadia);
  engine.replyToSms(nadia!.id, 1);
  assert.equal(engine.state.facts.rachidLookingForKarim, true);
});

test('une sauvegarde incompatible est refusée', () => {
  const world = makeWorld();
  const envelope = JSON.parse(exportStateAsJson(createFreshGameState(world), 'test')) as {
    version: number;
    state: Record<string, unknown>;
  };
  envelope.version = 1;
  assert.equal(parseImportedSaveJson(JSON.stringify(envelope)).ok, false);
  envelope.version = 2;
  delete envelope.state.doneEvents;
  assert.equal(parseImportedSaveJson(JSON.stringify(envelope)).ok, false);
});

test('les sauvegardes malformées sont refusées champ par champ', () => {
  const world = makeWorld();
  const base = JSON.parse(exportStateAsJson(createFreshGameState(world), 'test'));
  const mutate = (fn: (s: any) => void) => {
    const copy = JSON.parse(JSON.stringify(base));
    fn(copy.state);
    return parseImportedSaveJson(JSON.stringify(copy));
  };
  assert.equal(
    mutate((s) => {
      s.worldTimeSec = 86400;
    }).ok,
    false,
    'horloge hors bornes',
  );
  assert.equal(
    mutate((s) => {
      s.characters.karim.scene = 'lune';
    }).ok,
    false,
    'scène invalide',
  );
  assert.equal(
    mutate((s) => {
      s.characters.karim.x = Number.NaN;
    }).ok,
    false,
    'coordonnée NaN',
  );
  assert.equal(
    mutate((s) => {
      s.phones.karim.battery = 140;
    }).ok,
    false,
    'batterie hors bornes',
  );
  assert.equal(
    mutate((s) => {
      s.phones.karim.messages[0].id = 42;
    }).ok,
    false,
    'id de message invalide',
  );
  assert.equal(
    mutate((s) => {
      s.phones.prof.messages[0].replyKind = 'inconnu';
    }).ok,
    false,
    'replyKind inconnu',
  );
  assert.equal(
    mutate((s) => {
      s.npcs.garnier.talking = 'oui';
    }).ok,
    false,
    'PNJ invalide',
  );
  assert.equal(parseImportedSaveJson('x'.repeat(4_000_001)).ok, false, 'fichier trop volumineux');
});

test('la simulation est déterministe pour une même graine', () => {
  const world = makeWorld();
  const callbacks: EngineCallbacks = {
    onSubtitle: () => {},
    onDialogue: () => {},
    onModeChange: () => {},
    onSceneTransition: (_scene, apply) => apply(),
  };
  const a = new NarrativeWorldEngine(createFreshGameState(world), world, {} as never, callbacks);
  const b = new NarrativeWorldEngine(createFreshGameState(world), world, {} as never, callbacks);
  for (let i = 0; i < 200; i++) {
    a.stepSimulation(0.05, false, 12);
    b.stepSimulation(0.05, false, 12);
  }
  assert.deepEqual(
    Object.values(a.state.npcs).map((n) => [n.x, n.z, n.wpIdx, n.wait]),
    Object.values(b.state.npcs).map((n) => [n.x, n.z, n.wpIdx, n.wait]),
  );
});

test('les changements rapides de protagoniste restent cohérents', () => {
  const world = makeWorld();
  let applied = 0;
  const callbacks: EngineCallbacks = {
    onSubtitle: () => {},
    onDialogue: () => {},
    onModeChange: () => {},
    onSceneTransition: (_scene, apply) => {
      apply();
    },
  };
  const engine = new NarrativeWorldEngine(createFreshGameState(world), world, {} as never, callbacks);
  engine.switchProtagonist('prof', () => {
    applied++;
  });
  engine.switchProtagonist('pere', () => {
    applied++;
  });
  assert.equal(engine.state.activeProtagonist, 'pere');
  assert.equal(applied, 2);
});
