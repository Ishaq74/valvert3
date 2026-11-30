import type { WorldData } from '../engine/worldData';
import { SAVE_VERSION, type GameState, type PhoneReplyOption, type ProtagonistId, type SceneId } from '../types/game';

export interface ProtagonistMeta {
  id: ProtagonistId;
  firstName: string;
  fullName: string;
  role: string;
  summary: string;
  coatColor: number;
  trouserColor: number;
  hasBackpack?: boolean;
  hasScarf?: boolean;
}

export const PROTAGONISTS: Record<ProtagonistId, ProtagonistMeta> = {
  karim: {
    id: 'karim',
    firstName: 'Karim',
    fullName: 'Karim Benali',
    role: 'Lycéen · 17 ans',
    summary: 'Élève au lycée Gabriel Fauré, il termine sa journée avant de rentrer chez lui au 9 rue du Val Vert.',
    coatColor: 0xb5523a,
    trouserColor: 0x262e3a,
    hasBackpack: true,
  },
  prof: {
    id: 'prof',
    firstName: 'Claire',
    fullName: 'Claire Vasseur',
    role: 'Professeure de lettres',
    summary: 'Professeure de lettres au lycée Gabriel Fauré, elle termine ses copies avant de rentrer chez elle au 5 rue du Val Vert.',
    coatColor: 0x4c6b53,
    trouserColor: 0x2b2c32,
    hasScarf: true,
  },
  pere: {
    id: 'pere',
    firstName: 'Rachid',
    fullName: 'Rachid Benali',
    role: 'Père de Karim · Artisan',
    summary: 'Rentré de sa tournée dans le secteur Val Vert, avec les contraintes matérielles du foyer et le dîner à préparer.',
    coatColor: 0x2d4363,
    trouserColor: 0x282b2e,
  },
};

export const PHONE_REPLY_OPTIONS: Record<string, PhoneReplyOption[]> = {
  karim_maman_missed: [
    { label: 'J’arrive.', effectKey: 'karim_soon' },
    { label: 'Je te réponds plus tard.', effectKey: 'karim_later' },
  ],
  karim_papa_check: [
    { label: 'Tout va bien, je rentre bientôt.', effectKey: 'karim_soon' },
    { label: 'Je prends l’air, ne vous inquiétez pas.', effectKey: 'karim_later' },
  ],
  karim_yanis_hangout: [
    { label: 'Je reste encore un peu vers le lycée.', effectKey: 'yanis_stay' },
    { label: 'Je rentre chez moi ce soir.', effectKey: 'yanis_home' },
  ],
  claire_marc_keys: [
    { label: 'Merci Marc, je descends d’ici vingt minutes.', effectKey: 'claire_soon' },
    { label: 'Ferme sans m’attendre, j’ai le double.', effectKey: 'claire_late' },
  ],
  rachid_nadia_dinner: [
    { label: 'Je m’en occupe, je suis presque à l’immeuble.', effectKey: 'rachid_home' },
    { label: 'Je passe voir si Karim traîne encore dehors.', effectKey: 'rachid_look' },
  ],
};

export function formatClock(worldTimeSec: number): string {
  const totalMin = Math.floor(worldTimeSec / 60);
  const hh = Math.floor(totalMin / 60) % 24;
  const mm = totalMin % 60;
  return `${String(hh).padStart(2, '0')} h ${String(mm).padStart(2, '0')}`;
}

export function formatPhoneClock(worldTimeSec: number): string {
  const totalMin = Math.floor(worldTimeSec / 60);
  const hh = Math.floor(totalMin / 60) % 24;
  const mm = totalMin % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function getSceneLabel(scene: SceneId): string {
  switch (scene) {
    case 'exterior':
      return 'Secteur Val Vert · Seynod, Annecy';
    case 'apartment':
      return 'Logement · rue du Val Vert';
    case 'classroom':
      return 'Salle de classe · Lycée Gabriel Fauré';
    case 'claireHome':
      return 'Chez Claire · 5 rue du Val Vert';
  }
}

export function createFreshGameState(world: WorldData): GameState {
  const wp0 = world.waypoints[0] ?? [-90, 90];
  const wp12 = world.waypoints[12] ?? [65, 63];
  const wp8 = world.waypoints[8] ?? [59.5, -81.9];
  const anchors = world.storyAnchors;
  // Karim commence au lycée Gabriel Fauré ; son domicile est ailleurs,
  // au 9 rue du Val Vert (WorldData.aptDoor). Claire est en classe.
  const karimAnchor = anchors?.school ?? anchors?.karim ?? world.startPos;
  const pereAnchor = anchors?.pere ?? {
    x: world.aptDoor.exitX + 2.8,
    z: world.aptDoor.exitZ - 3.6,
    yaw: Math.atan2(-(world.aptDoor.x - world.aptDoor.exitX), -(world.aptDoor.z - world.aptDoor.exitZ)),
  };
  const garnierAnchor = anchors?.garnier ?? { x: wp0[0], z: wp0[1], yaw: 0 };
  const yanisAnchor = anchors?.yanis ?? { x: wp12[0], z: wp12[1], yaw: 2.1 };
  const marcAnchor = anchors?.marc ?? { x: wp8[0], z: wp8[1], yaw: 0.6 };
  const waypointFor = (x: number, z: number, fallback: number) =>
    world.nearestWaypoint?.(x, z) ?? fallback;

  return {
    version: SAVE_VERSION,
    worldId: world.worldId ?? 'seynod-legacy-v1',
    worldTimeSec: 18 * 3600 + 50 * 60, // 18 h 50
    season: 'autumn',
    activeProtagonist: 'karim',
    characters: {
      karim: {
        scene: 'exterior',
        x: karimAnchor.x,
        z: karimAnchor.z,
        yaw: karimAnchor.yaw,
        pitch: 0,
        seatedId: null,
        crouched: false,
      },
      prof: {
        scene: 'classroom',
        x: -1.4,
        z: -3.45,
        yaw: Math.PI,
        pitch: 0,
        seatedId: 'class-teacher-chair',
        crouched: false,
      },
      pere: {
        scene: 'exterior',
        x: pereAnchor.x,
        z: pereAnchor.z,
        yaw: pereAnchor.yaw,
        pitch: 0,
        seatedId: null,
        crouched: false,
      },
    },
    npcs: {
      garnier: {
        id: 'garnier',
        name: 'M. Garnier',
        role: 'Voisin du quartier',
        scene: 'exterior',
        x: garnierAnchor.x,
        z: garnierAnchor.z,
        yaw: garnierAnchor.yaw,
        wpIdx: waypointFor(garnierAnchor.x, garnierAnchor.z, 0),
        wait: 2,
        talking: false,
        outfitColor: 0x3a5a8a,
        hairColor: 0xb9bcc2,
      },
      yanis: {
        id: 'yanis',
        name: 'Yanis',
        role: 'Camarade de lycée',
        scene: 'exterior',
        x: yanisAnchor.x,
        z: yanisAnchor.z,
        yaw: yanisAnchor.yaw,
        wpIdx: waypointFor(yanisAnchor.x, yanisAnchor.z, 12),
        wait: 5,
        talking: false,
        outfitColor: 0xb8863b,
        hairColor: 0x201a17,
      },
      marc: {
        id: 'marc',
        name: 'Marc',
        role: 'Collègue d’histoire-géo',
        scene: 'exterior',
        x: marcAnchor.x,
        z: marcAnchor.z,
        yaw: marcAnchor.yaw,
        wpIdx: waypointFor(marcAnchor.x, marcAnchor.z, 8),
        wait: 6,
        talking: false,
        outfitColor: 0x6b675e,
        hairColor: 0x4b3b30,
      },
    },
    facts: {
      karimCallStatus: null,
      karimPromise: null,
      garnierHeardCall: false,
      garnierKnowsCall: false,
      garnierSpokeKarim: false,
      garnierSpokeRachid: false,
      karimMetYanis: false,
      karimEnteredApt: false,
      karimReadKitchenNote: false,
      karimSawBills: false,
      rachidCheckedBills: false,
      rachidPreparedDinner: false,
      rachidTalkedKarim: false,
      claireGradedCopies: false,
      claireReviewedKarimFile: false,
      claireTalkedMarc: false,
      claireSpokeKarim: false,
      claireEnteredPark: false,
      claireLeavingSchool: false,
      rachidLookingForKarim: false,
    },
    phones: {
      karim: {
        battery: 42,
        silentMode: false,
        unreadCount: 1,
        messages: [
          {
            id: 'k-init-1',
            from: 'Maman',
            contactId: 'maman',
            time: '18:10',
            text: 'Ton père finit sa tournée vers 19 h, on dîne tous ensemble.',
            incoming: true,
          },
          {
            id: 'k-init-2',
            from: 'Yanis',
            contactId: 'yanis',
            time: '18:32',
            text: 'Je suis encore vers les bancs côté est si tu passes avant de rentrer.',
            incoming: true,
            replyKind: 'karim_yanis_hangout',
            repliedText: null,
          },
        ],
        calls: [],
        agenda: [
          { id: 'ka-1', time: '18:50', title: 'Fin de journée au lycée Gabriel Fauré', place: '2 avenue du Rhône · Annecy', done: true },
          { id: 'ka-2', time: '19:30', title: 'Dîner à la maison', place: '9 rue du Val Vert · chez Karim', done: false },
        ],
        notes: [
          {
            id: 'kn-1',
            title: 'Devoir de français',
            body: 'Rendre le commentaire pour Mme Vasseur vendredi matin.',
            time: 'Hier',
          },
        ],
      },
      prof: {
        battery: 64,
        silentMode: false,
        unreadCount: 1,
        messages: [
          {
            id: 'p-init-1',
            from: 'Marc (Collègue)',
            contactId: 'marc',
            time: '18:20',
            text: 'Je traîne encore quelques minutes devant le lycée avant de filer. Tu sors bientôt ?',
            incoming: true,
            replyKind: 'claire_marc_keys',
            repliedText: null,
          },
          {
            id: 'p-init-2',
            from: 'Vie scolaire',
            contactId: 'secretariat',
            time: '17:55',
            text: 'Rappel : fiches d’orientation de 2nde 4 à relire avant la réunion de jeudi.',
            incoming: true,
          },
        ],
        calls: [],
        agenda: [
          { id: 'pa-1', time: '18:45', title: 'Boucler le paquet de copies (2nde 4)', place: 'Salle de classe', done: false },
          { id: 'pa-2', time: '19:20', title: 'Rentrer vers le secteur Val Vert', place: 'Extérieur', done: false },
        ],
        notes: [
          {
            id: 'pn-1',
            title: 'Suivi 2nde 4',
            body: 'Karim Benali semble plus distrait cette semaine. Prendre deux minutes pour son dossier sans le brusquer.',
            time: 'Aujourd’hui',
          },
        ],
      },
      pere: {
        battery: 31,
        silentMode: false,
        unreadCount: 1,
        messages: [
          {
            id: 'r-init-1',
            from: 'Nadia (Maman)',
            contactId: 'nadia',
            time: '18:28',
            text: 'Je termine le service à 19 h 45. Il y a le mot sur le comptoir et les factures sur la table.',
            incoming: true,
            replyKind: 'rachid_nadia_dinner',
            repliedText: null,
          },
          {
            id: 'r-init-2',
            from: 'Garage du Semnoz',
            contactId: 'garage',
            time: '16:40',
            text: 'Facture révision utilitaire disponible : 384 € TTC. À régler sous quinzaine.',
            incoming: true,
          },
        ],
        calls: [],
        agenda: [
          { id: 'ra-1', time: '18:55', title: 'Vérifier le courrier et préparer le dîner', place: '9 rue du Val Vert · chez Karim et Rachid', done: false },
          { id: 'ra-2', time: '19:30', title: 'Manger avec Karim avant le retour de Nadia', place: '9 rue du Val Vert · chez Karim', done: false },
        ],
        notes: [
          {
            id: 'rn-1',
            title: 'Comptes du mois',
            body: 'Relance EDF reçue mardi + révision utilitaire. Éviter d’en parler à Karim dès la porte si tout va bien.',
            time: '17:15',
          },
        ],
      },
    },
    doneEvents: {},
    incomingCall: null,
    rngSeed: 0x2f6e2b1,
  };
}


/**
 * Moves exterior actors from legacy/local coordinates into the current
 * municipality's verified story anchors. Interior room coordinates are
 * intentionally preserved because those rooms are separate scene spaces.
 */
export function migrateGameStateToWorld(state: GameState, world: WorldData): GameState {
  const next = JSON.parse(JSON.stringify(state)) as GameState;
  const targetWorld = world.worldId ?? 'seynod-legacy-v1';
  const worldChanged = next.worldId !== targetWorld;
  const anchors = world.storyAnchors;

  // Les anciennes sauvegardes plaçaient parfois Claire dans l'appartement
  // commun. Son nouveau domicile est une scène distincte à sa propre adresse.
  if (next.characters.prof.scene === 'apartment') {
    next.characters.prof.scene = 'claireHome';
    next.characters.prof.x = 3.55;
    next.characters.prof.z = 3.05;
    next.characters.prof.yaw = Math.PI / 2;
    next.characters.prof.seatedId = null;
    next.characters.prof.crouched = false;
  }

  const actorAnchors: Record<ProtagonistId, { x: number; z: number; yaw: number }> = {
    karim: anchors?.karim ?? world.startPos,
    pere: anchors?.pere ?? {
      x: world.aptDoor.exitX,
      z: world.aptDoor.exitZ,
      yaw: world.aptDoor.exitYaw + Math.PI,
    },
    prof: anchors?.prof ?? {
      x: world.schoolDoor.exitX,
      z: world.schoolDoor.exitZ,
      yaw: world.schoolDoor.exitYaw + Math.PI,
    },
  };

  for (const id of ['karim', 'pere', 'prof'] as ProtagonistId[]) {
    const pose = next.characters[id];
    if (!pose || pose.scene !== 'exterior') continue;
    const anchor = actorAnchors[id];
    if (worldChanged) {
      pose.x = anchor.x;
      pose.z = anchor.z;
      pose.yaw = anchor.yaw;
      pose.pitch = 0;
      pose.seatedId = null;
      pose.crouched = false;
    } else if (world.isBlocked(pose.x, pose.z)) {
      const safe = world.findSafePosition?.(pose.x, pose.z, 0.42, 250);
      pose.x = safe?.[0] ?? anchor.x;
      pose.z = safe?.[1] ?? anchor.z;
      pose.seatedId = null;
    }
  }

  for (const [id, npc] of Object.entries(next.npcs)) {
    if (npc.scene !== 'exterior') continue;
    const anchor = anchors?.[id as keyof typeof anchors];
    const patrolStart = world.npcPatrols?.[id]?.[0];
    if (worldChanged && anchor) {
      npc.x = anchor.x;
      npc.z = anchor.z;
      npc.yaw = anchor.yaw;
    } else if (worldChanged && patrolStart) {
      npc.x = patrolStart[0];
      npc.z = patrolStart[1];
    } else if (world.isBlocked(npc.x, npc.z)) {
      const safe = world.findSafePosition?.(npc.x, npc.z, 0.42, 300);
      if (safe) {
        npc.x = safe[0];
        npc.z = safe[1];
      } else if (anchor) {
        npc.x = anchor.x;
        npc.z = anchor.z;
      }
    }
    npc.wpIdx = world.nearestWaypoint?.(npc.x, npc.z) ?? 0;
    npc.talking = false;
    npc.wait = Math.max(1, npc.wait);
  }

  next.version = SAVE_VERSION;
  next.worldId = targetWorld;
  return next;
}
