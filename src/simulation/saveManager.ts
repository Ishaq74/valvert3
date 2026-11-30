import { SAVE_VERSION, type ComfortSettings, type GameState, type IncomingCallState, type SaveEnvelope, type SaveSlotSummary } from '../types/game';

const SETTINGS_KEY = 'valvert2-comfort-v1';
const SLOT_PREFIX = 'valvert2-slot-';
export const AUTOSAVE_SLOT_ID = 'auto';
export const MANUAL_SLOT_IDS = ['slot-1', 'slot-2', 'slot-3'] as const;

export const DEFAULT_COMFORT_SETTINGS: ComfortSettings = {
  sensitivity: 1.0,
  invertY: false,
  fov: 70,
  reducedMotion: false,
  subtitles: true,
  subtitleScale: 'normal',
  masterVolume: 0.75,
  ambienceVolume: 0.65,
  phoneVolume: 0.85,
  quality: 'medium',
  thirdPerson: false,
};

export function loadComfortSettings(): ComfortSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_COMFORT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<ComfortSettings>;
    return sanitizeComfortSettings(parsed);
  } catch {
    return { ...DEFAULT_COMFORT_SETTINGS };
  }
}

function sanitizeComfortSettings(value: Partial<ComfortSettings>): ComfortSettings {
  const d = DEFAULT_COMFORT_SETTINGS;
  const number = (v: unknown, min: number, max: number, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fallback;
  const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
  return {
    sensitivity: number(value.sensitivity, 0.1, 3, d.sensitivity),
    invertY: bool(value.invertY, d.invertY),
    fov: number(value.fov, 40, 110, d.fov),
    reducedMotion: bool(value.reducedMotion, d.reducedMotion),
    subtitles: bool(value.subtitles, d.subtitles),
    subtitleScale: value.subtitleScale === 'large' ? 'large' : 'normal',
    masterVolume: number(value.masterVolume, 0, 1, d.masterVolume),
    ambienceVolume: number(value.ambienceVolume, 0, 1, d.ambienceVolume),
    phoneVolume: number(value.phoneVolume, 0, 1, d.phoneVolume),
    quality: value.quality === 'low' || value.quality === 'high' ? value.quality : 'medium',
    thirdPerson: bool(value.thirdPerson, d.thirdPerson),
  };
}

export function saveComfortSettings(settings: ComfortSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function saveToSlot(slotId: string, state: GameState, label: string): SaveEnvelope {
  const envelope: SaveEnvelope = {
    app: 'val-vert-ii',
    version: SAVE_VERSION,
    savedAt: new Date().toISOString(),
    label,
    state: JSON.parse(JSON.stringify(state)) as GameState,
  };
  try {
    localStorage.setItem(SLOT_PREFIX + slotId, JSON.stringify(envelope));
  } catch {
    // ignore quota errors
  }
  return envelope;
}

export function loadFromSlot(slotId: string): SaveEnvelope | null {
  try {
    const raw = localStorage.getItem(SLOT_PREFIX + slotId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SaveEnvelope;
    if (!isValidSaveEnvelope(parsed)) return null;
    return normalizeEnvelope(parsed);
  } catch {
    return null;
  }
}

export function deleteSlot(slotId: string): void {
  try {
    localStorage.removeItem(SLOT_PREFIX + slotId);
  } catch {
    // ignore
  }
}

export function listSaveSlots(): Array<{ slotId: string; summary: SaveSlotSummary | null; issue: string | null }> {
  const ids = [AUTOSAVE_SLOT_ID, ...MANUAL_SLOT_IDS];
  return ids.map((slotId) => {
    const env = loadFromSlot(slotId);
    if (!env) return { slotId, summary: null, issue: getSlotLoadError(slotId) };
    const active = env.state.activeProtagonist;
    const charPose = env.state.characters[active];
    return {
      slotId,
      summary: {
        slotId,
        label: env.label,
        savedAt: env.savedAt,
        protagonist: active,
        scene: charPose.scene,
        worldTimeSec: env.state.worldTimeSec,
        isAuto: slotId === AUTOSAVE_SLOT_ID,
      },
      issue: null,
    };
  });
}

export function exportStateAsJson(state: GameState, label: string): string {
  const envelope: SaveEnvelope = {
    app: 'val-vert-ii',
    version: SAVE_VERSION,
    savedAt: new Date().toISOString(),
    label,
    state,
  };
  return JSON.stringify(envelope, null, 2);
}

/** Différencie une ancienne version d'un fichier corrompu, sans rien modifier. */
function describeSaveIssue(rawText: string): string | null {
  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (
      isRecord(parsed) &&
      parsed.app === 'val-vert-ii' &&
      typeof parsed.version === 'number' &&
      ![3, 4, SAVE_VERSION].includes(parsed.version)
    ) {
      return `Sauvegarde de la version ${parsed.version} : cette version n'est pas prise en charge (attendu ${SAVE_VERSION}).`;
    }
    if (!isValidSaveEnvelope(parsed)) {
      return 'Fichier incompatible : ce document ne contient pas une sauvegarde valide de Val Vert II.';
    }
    return null;
  } catch {
    return 'Lecture impossible : le fichier JSON sélectionné est invalide ou corrompu.';
  }
}

/** Message à afficher avant de charger un slot ; null si le slot est valide. */
export function getSlotLoadError(slotId: string): string | null {
  try {
    const raw = localStorage.getItem(SLOT_PREFIX + slotId);
    if (!raw) return null;
    return describeSaveIssue(raw);
  } catch {
    return 'Lecture du stockage impossible.';
  }
}

export function parseImportedSaveJson(rawText: string): { ok: true; envelope: SaveEnvelope } | { ok: false; error: string } {
  if (rawText.length > 4_000_000) {
    return { ok: false, error: 'Fichier trop volumineux (4 Mo maximum).' };
  }
  const error = describeSaveIssue(rawText);
  if (error) return { ok: false, error };
  const parsed = JSON.parse(rawText) as SaveEnvelope;
  return { ok: true, envelope: normalizeEnvelope(parsed) };
}

/** Seul l'appel entrant absent est normalisé ; la graine doit être présente. */
function normalizeEnvelope(envelope: SaveEnvelope): SaveEnvelope {
  return {
    ...envelope,
    version: SAVE_VERSION,
    state: {
      ...envelope.state,
      version: SAVE_VERSION,
      worldId: envelope.state.worldId ?? 'seynod-legacy-v1',
      incomingCall: envelope.state.incomingCall ?? null,
    },
  };
}

const isNum = (v: unknown, min = -Infinity, max = Infinity): boolean =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isScene = (v: unknown): boolean =>
  v === 'exterior' || v === 'apartment' || v === 'classroom' || v === 'claireHome';
const isBoolRecord = (v: unknown): boolean =>
  isRecord(v) && Object.values(v).every((entry) => typeof entry === 'boolean');
const isValidFacts = (v: unknown): boolean =>
  isRecord(v) &&
  Object.entries(v).every(([key, entry]) =>
    key === 'karimCallStatus' || key === 'karimPromise'
      ? entry === null || ['answered', 'missed', 'refused', 'soon', 'later'].includes(String(entry))
      : typeof entry === 'boolean',
  );

const PROTAGONISTS_IDS = ['karim', 'prof', 'pere'];
// The playable world is now the full 16.6 km municipal envelope, not the
// former 430 m Seynod block. Keep a little headroom for future edge anchors.
const WORLD_COORDINATE_LIMIT_M = 20_000;
const MAX_WAYPOINT_INDEX = 2_000_000;
const REPLY_KINDS = [
  'karim_maman_missed', 'karim_papa_check', 'karim_yanis_hangout',
  'claire_marc_keys', 'rachid_nadia_dinner',
];

function isValidCharacter(v: unknown): boolean {
  if (!isRecord(v)) return false;
  return (
    isScene(v.scene) &&
    isNum(v.x, -WORLD_COORDINATE_LIMIT_M, WORLD_COORDINATE_LIMIT_M) &&
    isNum(v.z, -WORLD_COORDINATE_LIMIT_M, WORLD_COORDINATE_LIMIT_M) &&
    isNum(v.yaw, -1000, 1000) && isNum(v.pitch, -100, 100) &&
    (v.seatedId === null || typeof v.seatedId === 'string') &&
    typeof v.crouched === 'boolean'
  );
}

function isValidPhone(v: unknown): boolean {
  if (!isRecord(v)) return false;
  if (!isNum(v.battery, 0, 100) || typeof v.silentMode !== 'boolean' || !isNum(v.unreadCount, 0, 10000)) return false;
  const messages = v.messages, calls = v.calls, agenda = v.agenda, notes = v.notes;
  if (!Array.isArray(messages) || !Array.isArray(calls) || !Array.isArray(agenda) || !Array.isArray(notes)) return false;
  if (messages.length > 2000 || calls.length > 2000 || agenda.length > 200 || notes.length > 200) return false;
  for (const m of messages) {
    if (!isRecord(m)) return false;
    if (typeof m.id !== 'string' || typeof m.from !== 'string' || typeof m.contactId !== 'string' ||
        typeof m.time !== 'string' || typeof m.text !== 'string' || typeof m.incoming !== 'boolean') return false;
    if (m.replyKind != null && (typeof m.replyKind !== 'string' || !REPLY_KINDS.includes(m.replyKind))) return false;
    if (m.repliedText != null && typeof m.repliedText !== 'string') return false;
  }
  for (const c of calls) {
    if (!isRecord(c) || typeof c.id !== 'string' || typeof c.contactName !== 'string' ||
        typeof c.time !== 'string' || !['incoming', 'outgoing'].includes(String(c.direction)) ||
        !['answered', 'missed', 'refused'].includes(String(c.status))) return false;
  }
  for (const a of agenda) {
    if (!isRecord(a) || typeof a.id !== 'string' || typeof a.time !== 'string' || typeof a.title !== 'string' ||
        typeof a.place !== 'string' || typeof a.done !== 'boolean') return false;
  }
  for (const n of notes) {
    if (!isRecord(n) || typeof n.id !== 'string' || typeof n.title !== 'string' ||
        typeof n.body !== 'string' || typeof n.time !== 'string') return false;
  }
  return true;
}

function isValidSaveEnvelope(value: unknown): value is SaveEnvelope {
  if (!isRecord(value)) return false;
  if (value.app !== 'val-vert-ii' || ![3, 4, SAVE_VERSION].includes(value.version as number)) return false;
  if (typeof value.label !== 'string' || typeof value.savedAt !== 'string') return false;
  const st = value.state;
  if (!isRecord(st)) return false;
  if (value.version === SAVE_VERSION && typeof st.worldId !== 'string') return false;
  if (!isNum(st.worldTimeSec, 0, 86399)) return false;
  if (!isNum(st.rngSeed, 0, 0xffffffff)) return false;
  if (typeof st.activeProtagonist !== 'string' || !PROTAGONISTS_IDS.includes(st.activeProtagonist)) return false;
  if (st.season != null && !['spring', 'summer', 'autumn', 'winter'].includes(String(st.season))) return false;
  const characters = st.characters;
  if (!isRecord(characters) || !PROTAGONISTS_IDS.every((id) => isValidCharacter(characters[id]))) return false;
  if (!isRecord(st.npcs) || Object.values(st.npcs).length === 0) return false;
  for (const npc of Object.values(st.npcs)) {
    if (!isRecord(npc) || typeof npc.id !== 'string' || typeof npc.name !== 'string' ||
        typeof npc.role !== 'string' || !isScene(npc.scene) ||
        !isNum(npc.x, -WORLD_COORDINATE_LIMIT_M, WORLD_COORDINATE_LIMIT_M) ||
        !isNum(npc.z, -WORLD_COORDINATE_LIMIT_M, WORLD_COORDINATE_LIMIT_M) || !isNum(npc.yaw, -1000, 1000) ||
        !Number.isSafeInteger(npc.wpIdx) || !isNum(npc.wpIdx, 0, MAX_WAYPOINT_INDEX) ||
        !isNum(npc.wait, 0, 1e6) || typeof npc.talking !== 'boolean' ||
        !isNum(npc.outfitColor, 0, 0xffffff) || !isNum(npc.hairColor, 0, 0xffffff)) return false;
  }
  if (!isValidFacts(st.facts) || !isBoolRecord(st.doneEvents)) return false;
  const phones = st.phones;
  if (!isRecord(phones) || !PROTAGONISTS_IDS.every((id) => isValidPhone(phones[id]))) return false;
  if (st.incomingCall != null && !isValidIncomingCall(st.incomingCall)) return false;
  return true;
}

function isValidIncomingCall(value: unknown): value is IncomingCallState {
  if (!value || typeof value !== 'object') return false;
  const call = value as Partial<IncomingCallState>;
  return (
    typeof call.id === 'string' &&
    !!call.targetProtagonist &&
    ['karim', 'prof', 'pere'].includes(call.targetProtagonist) &&
    typeof call.startedAtWorldSec === 'number' &&
    Number.isFinite(call.startedAtWorldSec) &&
    typeof call.durationSec === 'number' &&
    Number.isFinite(call.durationSec) &&
    call.durationSec > 0
  );
}
