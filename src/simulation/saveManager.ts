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
    return { ...DEFAULT_COMFORT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_COMFORT_SETTINGS };
  }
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

export function listSaveSlots(): Array<{ slotId: string; summary: SaveSlotSummary | null }> {
  const ids = [AUTOSAVE_SLOT_ID, ...MANUAL_SLOT_IDS];
  return ids.map((slotId) => {
    const env = loadFromSlot(slotId);
    if (!env) return { slotId, summary: null };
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

export function parseImportedSaveJson(rawText: string): { ok: true; envelope: SaveEnvelope } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (!isValidSaveEnvelope(parsed)) {
      return {
        ok: false,
        error: 'Fichier incompatible : ce document ne contient pas une sauvegarde valide de Val Vert II.',
      };
    }
    return { ok: true, envelope: normalizeEnvelope(parsed) };
  } catch {
    return {
      ok: false,
      error: 'Lecture impossible : le fichier JSON sélectionné est invalide ou corrompu.',
    };
  }
}

/** Les sauvegardes du format 2 sans appel entrant restent lisibles. */
function normalizeEnvelope(envelope: SaveEnvelope): SaveEnvelope {
  return {
    ...envelope,
    state: { ...envelope.state, incomingCall: envelope.state.incomingCall ?? null },
  };
}

function isValidSaveEnvelope(value: unknown): value is SaveEnvelope {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Partial<SaveEnvelope>;
  if (obj.app !== 'val-vert-ii' || obj.version !== SAVE_VERSION) return false;
  const st = obj.state as Partial<GameState> | undefined;
  if (!st || typeof st.worldTimeSec !== 'number' || !Number.isFinite(st.worldTimeSec)) return false;
  if (!st.activeProtagonist || !['karim', 'prof', 'pere'].includes(st.activeProtagonist)) return false;
  if (!st.characters || !st.characters.karim || !st.characters.prof || !st.characters.pere) return false;
  if (!st.doneEvents || typeof st.doneEvents !== 'object') return false;
  if (!st.npcs || typeof st.npcs !== 'object') return false;
  if (!st.facts || typeof st.facts !== 'object') return false;
  if (!st.phones || !st.phones.karim || !st.phones.prof || !st.phones.pere) return false;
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
