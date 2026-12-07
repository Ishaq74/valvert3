export const SAVE_VERSION = 5;

export const WORLD_EVENT_IDS = ['karimCall1900', 'karimSms1910', 'karimSms1930', 'profSms1915'] as const;
export type WorldEventId = (typeof WORLD_EVENT_IDS)[number];

export type ProtagonistId = 'karim' | 'prof' | 'pere';

export type SceneId = 'exterior' | 'apartment' | 'classroom' | 'claireHome';

export type UiMode = 'menu' | 'play' | 'dialogue' | 'phone';

export type GraphicsQuality = 'low' | 'medium' | 'high';

export type SeasonId = 'spring' | 'summer' | 'autumn' | 'winter';

export interface DebugToggles {
  relief: boolean;
  ring: boolean;
  tileBorders: boolean;
  roofWireframe: boolean;
  regionColors: boolean;
  water: boolean;
  roads: boolean;
  vegetation: boolean;
  collisions: boolean;
  noData: boolean;
  lod: boolean;
}

export interface DevControlsState {
  panelOpen: boolean;
  freeFly: boolean;
  flySpeed: number;
  timePaused: boolean;
  timeScale: number;
  showStreetNames: boolean;
  showSectorNames: boolean;
  debug: DebugToggles;
}

export interface ComfortSettings {
  sensitivity: number;
  invertY: boolean;
  fov: number;
  reducedMotion: boolean;
  subtitles: boolean;
  subtitleScale: 'normal' | 'large';
  masterVolume: number;
  ambienceVolume: number;
  phoneVolume: number;
  quality: GraphicsQuality;
  thirdPerson: boolean;
}

export interface CharacterPose {
  scene: SceneId;
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  seatedId: string | null;
  crouched: boolean;
}

export interface NpcRuntimeState {
  id: string;
  name: string;
  role: string;
  scene: SceneId;
  x: number;
  z: number;
  yaw: number;
  wpIdx: number;
  wait: number;
  talking: boolean;
  outfitColor: number;
  hairColor: number;
}

export interface PhoneReplyOption {
  label: string;
  effectKey: string;
}

export interface PhoneMessage {
  id: string;
  from: string;
  contactId: string;
  time: string;
  text: string;
  incoming: boolean;
  replyKind?: string;
  repliedText?: string | null;
}

export interface CallRecord {
  id: string;
  contactName: string;
  contactId: string;
  time: string;
  direction: 'incoming' | 'outgoing';
  status: 'answered' | 'missed' | 'refused';
  note?: string;
}

export interface AgendaItem {
  id: string;
  time: string;
  title: string;
  place: string;
  done: boolean;
}

export interface NoteItem {
  id: string;
  title: string;
  body: string;
  time: string;
}

export interface ProtagonistPhoneState {
  battery: number;
  silentMode: boolean;
  messages: PhoneMessage[];
  calls: CallRecord[];
  agenda: AgendaItem[];
  notes: NoteItem[];
  unreadCount: number;
}

export interface WorldFacts {
  karimCallStatus: null | 'answered' | 'missed' | 'refused';
  karimPromise: null | 'soon' | 'later';
  garnierHeardCall: boolean;
  garnierKnowsCall: boolean;
  garnierSpokeKarim: boolean;
  garnierSpokeRachid: boolean;
  karimMetYanis: boolean;
  karimEnteredApt: boolean;
  karimReadKitchenNote: boolean;
  karimSawBills: boolean;
  rachidCheckedBills: boolean;
  rachidPreparedDinner: boolean;
  rachidTalkedKarim: boolean;
  claireGradedCopies: boolean;
  claireReviewedKarimFile: boolean;
  claireTalkedMarc: boolean;
  claireSpokeKarim: boolean;
  claireEnteredPark: boolean;
  claireLeavingSchool: boolean;
  rachidLookingForKarim: boolean;
}

export interface GameState {
  version: number;
  /** Identifies the coordinate system/municipality used by exterior poses. */
  worldId?: string;
  worldTimeSec: number; // secondes depuis minuit (ex: 18h35 = 66900)
  season?: SeasonId;
  activeProtagonist: ProtagonistId;
  characters: Record<ProtagonistId, CharacterPose>;
  npcs: Record<string, NpcRuntimeState>;
  facts: WorldFacts;
  phones: Record<ProtagonistId, ProtagonistPhoneState>;
  doneEvents: Partial<Record<WorldEventId, boolean>>;
  incomingCall: IncomingCallState | null;
  rngSeed: number;
}

export interface DialogueChoice {
  label: string;
  action: () => void;
}

export interface ActiveDialogue {
  speaker: string;
  speakerRole?: string;
  text: string;
  choices: DialogueChoice[];
  npcId?: string;
}

export interface IncomingCallState {
  id: string;
  targetProtagonist: ProtagonistId;
  callerName: string;
  callerLabel: string;
  /** Horloge du monde (pas performance.now) : reste valide après une sauvegarde. */
  startedAtWorldSec: number;
  durationSec: number;
}

export interface InteractionTarget {
  id: string;
  label: string;
  x: number;
  z: number;
  scene: SceneId;
  maxDist?: number;
  execute: () => void;
}

export interface SaveSlotSummary {
  slotId: string;
  label: string;
  savedAt: string;
  protagonist: ProtagonistId;
  scene: SceneId;
  worldTimeSec: number;
  isAuto?: boolean;
}

export interface SaveEnvelope {
  app: 'val-vert-ii';
  version: number;
  savedAt: string;
  label: string;
  state: GameState;
}
