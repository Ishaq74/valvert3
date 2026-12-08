import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ComfortSettingsModal } from './components/ComfortSettingsModal';
import { DevOverlay } from './components/DevOverlay';
import { DialogueBox } from './components/DialogueBox';
import { HudOverlay } from './components/HudOverlay';
import { IncomingCallModal } from './components/IncomingCallModal';
import { MainMenu } from './components/MainMenu';
import { PerfOverlay } from './components/PerfOverlay';
import { ProtagonistSwitcherModal } from './components/ProtagonistSwitcherModal';
import { SmartphoneOverlay } from './components/SmartphoneOverlay';
import { soundEngine } from './engine/audio';
import type { FrameStats } from './engine/frameTelemetry';
import type { QualityState } from './engine/qualityController';
import type { BuiltInterior } from './engine/interiors';
import type { WorldData } from './engine/worldData';
import type { WebGLContextInfo, WorldRenderer } from './engine/WorldRenderer';
import {
  AUTOSAVE_SLOT_ID,
  deleteSlot,
  exportStateAsJson,
  getSlotLoadError,
  listSaveSlots,
  loadComfortSettings,
  loadFromSlot,
  parseImportedSaveJson,
  saveComfortSettings,
  saveToSlot,
} from './simulation/saveManager';
import { createFreshGameState, formatClock, migrateGameStateToWorld, PROTAGONISTS } from './simulation/storyData';
import { NarrativeWorldEngine } from './simulation/worldEngine';
import type {
  ActiveDialogue,
  ComfortSettings,
  DevControlsState,
  ProtagonistId,
  SaveSlotSummary,
  SceneId,
  SeasonId,
  UiMode,
} from './types/game';

const DEV_TOOLS = import.meta.env.DEV;
/** Mode benchmark explicite : API de mesure silencieuse, aucun panneau visible. */
const BENCHMARK = new URLSearchParams(window.location.search).has('benchmark');

export default function App() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<NarrativeWorldEngine | null>(null);
  const rendererRef = useRef<WorldRenderer | null>(null);
  const worldRef = useRef<WorldData | null>(null);
  const interiorsRef = useRef<Record<'apartment' | 'classroom' | 'claireHome', BuiltInterior> | null>(null);
  const subTimerRef = useRef<number | null>(null);
  const transitionTimersRef = useRef<number[]>([]);
  const lastAutosaveRef = useRef(0);

  const [loadingState, setLoadingState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadingMessage, setLoadingMessage] = useState<string>('Préparation du chargement…');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [webglWarning, setWebglWarning] = useState<string>('');

  const [mode, setMode] = useState<UiMode>('menu');
  const [hasSession, setHasSession] = useState<boolean>(false);
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [showSwitcher, setShowSwitcher] = useState<boolean>(false);
  const [transitionDark, setTransitionDark] = useState<boolean>(false);

  const [settings, setSettings] = useState<ComfortSettings>(() => loadComfortSettings());
  const [devState, setDevState] = useState<DevControlsState>({
    panelOpen: false,
    freeFly: false,
    flySpeed: 18,
    timePaused: false,
    timeScale: 12,
    showStreetNames: false,
    showSectorNames: false,
    debug: {
      relief: true,
      ring: false,
      tileBorders: false,
      roofWireframe: false,
      regionColors: true,
      water: true,
      roads: true,
      vegetation: true,
      collisions: false,
      noData: false,
      lod: true,
    },
  });
  const devStateRef = useRef<DevControlsState>(devState);

  // Hooks de capture reproductible, réservés au profil développeur : poser la
  // caméra, tourner sur place et marcher depuis les points de vue de référence.
  useEffect(() => {
    if (!DEV_TOOLS) return;
    type CaptureAnchor = 'school' | 'park' | 'lake';
    const global = window as Window & {
      __vvFlyAt?: (distanceM: number, bearingDeg: number, anchorId?: CaptureAnchor) => boolean;
      __vvViewFrom?: (bearingDeg: number, anchorId?: CaptureAnchor) => boolean;
      __vvTurn?: (bearingDeg: number) => boolean;
      __vvWalk?: (meters: number) => boolean;
      __vvAtmosphere?: () => { hour: number; fogColor: string; fogDensity: number; background: string } | null;
      __vvPose?: () => { x: number; y: number; z: number; yaw: number } | null;
      __vvPauseTime?: () => boolean;
    };
    const anchorPoint = (world: WorldData, id: CaptureAnchor) => {
      if (id === 'park') return world.startPos;
      if (id === 'lake' && world.landscapeViewpoints) {
        const lake = world.landscapeViewpoints.lake;
        return { x: lake.x, z: lake.z, yaw: lake.yaw };
      }
      return world.storyAnchors?.school ?? world.startPos;
    };
    global.__vvFlyAt = (distanceM, bearingDeg, anchorId = 'school') => {
      const world = worldRef.current;
      const renderer = rendererRef.current;
      if (!world || !renderer || !Number.isFinite(distanceM) || !Number.isFinite(bearingDeg)) return false;
      const anchor = anchorPoint(world, anchorId);
      const rad = (bearingDeg * Math.PI) / 180;
      const x = anchor.x + Math.sin(rad) * distanceM;
      const z = anchor.z - Math.cos(rad) * distanceM;
      let base = world.getHeight(x, z);
      if (base === null) {
        // Un point sans altitude mesurée n'est pas utilisé : chercher à proximité.
        search: for (let ring = 10; ring <= 200; ring += 10) {
          for (let step = 0; step < 8; step++) {
            const angle = (step * Math.PI) / 4;
            const height = world.getHeight(x + Math.cos(angle) * ring, z + Math.sin(angle) * ring);
            if (height !== null) {
              base = height;
              break search;
            }
          }
        }
      }
      if (base === null) return false;
      const fly = { ...devStateRef.current, freeFly: true, timePaused: true };
      devStateRef.current = fly;
      setDevState(fly);
      renderer.setDevState(fly);
      renderer.moveFlyCameraTo(x, base + 60, z, Math.atan2(x - anchor.x, z - anchor.z), -0.25);
      return true;
    };
    global.__vvViewFrom = (bearingDeg, anchorId = 'school') => {
      const world = worldRef.current;
      const renderer = rendererRef.current;
      if (!world || !renderer || !Number.isFinite(bearingDeg)) return false;
      const anchor = anchorPoint(world, anchorId);
      const base = world.getHeight(anchor.x, anchor.z);
      if (base === null) return false;
      const fly = { ...devStateRef.current, freeFly: true, timePaused: true };
      devStateRef.current = fly;
      setDevState(fly);
      renderer.setDevState(fly);
      renderer.moveFlyCameraTo(anchor.x, base + 8, anchor.z, (-bearingDeg * Math.PI) / 180, 0.04);
      return true;
    };
    global.__vvTurn = (bearingDeg) => {
      const renderer = rendererRef.current;
      if (!renderer || !Number.isFinite(bearingDeg)) return false;
      const pose = renderer.getFlyPose();
      const rad = (bearingDeg * Math.PI) / 180;
      const yaw = Math.atan2(Math.sin(rad), -Math.cos(rad));
      renderer.moveFlyCameraTo(pose.x, pose.y, pose.z, yaw, -0.25);
      return true;
    };
    global.__vvWalk = (meters) => {
      const world = worldRef.current;
      const renderer = rendererRef.current;
      if (!world || !renderer || !Number.isFinite(meters)) return false;
      const pose = renderer.getFlyPose();
      const x = pose.x - Math.sin(pose.yaw) * meters;
      const z = pose.z - Math.cos(pose.yaw) * meters;
      if (world.getHeight(x, z) === null) return false;
      renderer.moveFlyCameraTo(x, pose.y, z, pose.yaw, -0.25);
      return true;
    };
    global.__vvPose = () => rendererRef.current?.getFlyPose() ?? null;
    global.__vvPauseTime = () => {
      const next = { ...devStateRef.current, timePaused: true };
      devStateRef.current = next;
      setDevState(next);
      rendererRef.current?.setDevState(next);
      return true;
    };
    global.__vvAtmosphere = () => {
      const renderer = rendererRef.current;
      const engine = engineRef.current;
      if (!renderer || !engine) return null;
      return { hour: engine.state.worldTimeSec / 3600, ...renderer.getAtmosphereInfo() };
    };
    return () => {
      delete global.__vvPauseTime;
      delete global.__vvPose;
      delete global.__vvAtmosphere;
      delete global.__vvViewFrom;
      delete global.__vvFlyAt;
      delete global.__vvTurn;
      delete global.__vvWalk;
    };
  }, []);

  // API de mesure silencieuse, active seulement avec ?benchmark=1 en Release.
  // Aucun bouton ni HUD de développement n'est rendu dans ce mode.
  useEffect(() => {
    if (!BENCHMARK) return;
    type BenchAnchors = Record<string, { x: number; z: number; yaw: number }>;
    const global = window as Window & {
      __vvBenchmark?: {
        metrics: () => typeof benchmarkRef.current;
        anchors: () => BenchAnchors;
        teleport: (scene: SceneId, x: number, z: number, yaw: number) => boolean;
        setTime: (minutes: number) => boolean;
        pauseTime: (paused: boolean) => boolean;
      };
    };
    global.__vvBenchmark = {
      metrics: () => ({
        ...benchmarkRef.current,
        stats: benchmarkRef.current.stats ? { ...benchmarkRef.current.stats } : null,
      }),
      anchors: () => {
        const world = worldRef.current;
        const interiors = interiorsRef.current;
        const anchors: BenchAnchors = {};
        if (world) {
          if (world.storyAnchors?.school) anchors.school = world.storyAnchors.school;
          anchors.park = world.startPos;
          if (world.landscapeViewpoints) anchors.lake = world.landscapeViewpoints.lake;
        }
        if (interiors) {
          for (const key of ['apartment', 'classroom', 'claireHome'] as const) {
            anchors[key] = interiors[key].spawn;
          }
        }
        return anchors;
      },
      teleport: (scene, x, z, yaw) => {
        const engine = engineRef.current;
        const renderer = rendererRef.current;
        const world = worldRef.current;
        if (!engine || !renderer || !Number.isFinite(x) || !Number.isFinite(z)) return false;
        if (scene === 'exterior' && (!world || world.getHeight(x, z) === null)) return false;
        engine.teleportActive(scene, x, z, yaw);
        renderer.syncActiveSceneVisibility(scene);
        benchmarkRef.current.scene = scene;
        return true;
      },
      setTime: (minutes) => {
        const engine = engineRef.current;
        if (!engine || !Number.isFinite(minutes)) return false;
        engine.setWorldTimeMinutes(minutes);
        return true;
      },
      pauseTime: (paused) => {
        const next = { ...devStateRef.current, timePaused: paused };
        devStateRef.current = next;
        setDevState(next);
        rendererRef.current?.setDevState(next);
        return true;
      },
    };
    return () => {
      delete global.__vvBenchmark;
    };
  }, []);
  devStateRef.current = devState;
  const [dialogue, setDialogue] = useState<ActiveDialogue | null>(null);
  const [promptLabel, setPromptLabel] = useState<string | null>(null);
  const [subtitle, setSubtitle] = useState<string | null>(null);
  const [slots, setSlots] = useState<Array<{ slotId: string; summary: SaveSlotSummary | null; issue: string | null }>>(
    () => listSaveSlots(),
  );
  const [devFps, setDevFps] = useState<number>(60);
  const [perfStats, setPerfStats] = useState<FrameStats | null>(null);
  const [webglContext, setWebglContext] = useState<WebGLContextInfo | null>(null);
  const benchmarkRef = useRef<{
    stats: FrameStats | null;
    quality: QualityState | null;
    context: WebGLContextInfo | null;
    scene: string;
  }>({ stats: null, quality: null, context: null, scene: 'exterior' });
  const [qualityState, setQualityState] = useState<QualityState | null>(null);
  const [bakedActive, setBakedActive] = useState(false);
  const [perfVisible, setPerfVisible] = useState(false);
  const [engineInstance, setEngineInstance] = useState<NarrativeWorldEngine | null>(null);

  const modeRef = useRef<UiMode>(mode);
  modeRef.current = mode;

  // L'appel entrant vit dans GameState : plus de copie locale à resynchroniser.
  const engine = engineInstance;
  const incomingCall = engine?.state.incomingCall ?? null;

  const subscribeEngine = useCallback(
    (listener: () => void) => engineInstance?.subscribe(listener) ?? (() => {}),
    [engineInstance],
  );
  const getEngineRevision = useCallback(() => engineInstance?.getRevision() ?? 0, [engineInstance]);
  useSyncExternalStore(subscribeEngine, getEngineRevision);

  const refreshSlots = useCallback(() => {
    setSlots(listSaveSlots());
  }, []);

  const autosave = useCallback(() => {
    const current = engineRef.current;
    if (!current) return;
    const now = performance.now();
    if (now - lastAutosaveRef.current < 250) return;
    lastAutosaveRef.current = now;
    saveToSlot(AUTOSAVE_SLOT_ID, current.state, 'Sauvegarde automatique');
    refreshSlots();
  }, [refreshSlots]);

  const showSubtitle = useCallback((text: string, durationMs = 4400) => {
    setSubtitle(text);
    if (subTimerRef.current) window.clearTimeout(subTimerRef.current);
    subTimerRef.current = window.setTimeout(() => {
      setSubtitle(null);
      subTimerRef.current = null;
    }, durationMs);
  }, []);

  const syncMode = useCallback((nextMode: UiMode) => {
    setMode(nextMode);
    rendererRef.current?.setMode(nextMode);
    engineRef.current?.setUiMode(nextMode);
  }, []);

  // Initialisation du territoire communal d'Annecy, des intérieurs narratifs et du moteur 3D
  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        setLoadingMessage('Chargement des modules 3D et des scènes narratives…');
        // Le moteur 3D (three.js) est chargé à part : l'écran de chargement
        // s'affiche avant le téléchargement des gros chunks.
        const [
          { WorldRenderer },
          { loadAnnecyWorld },
          { buildApartmentInterior, buildClassroomInterior, buildClaireHomeInterior },
        ] = await Promise.all([
          import('./engine/WorldRenderer'),
          import('./engine/annecyWorldLoader'),
          import('./engine/interiors'),
        ]);
        if (cancelled) return;
        // Le nouveau monde extérieur est l'ensemble de la commune d'Annecy.
        // Les intérieurs narratifs restent des scènes séparées et sont conservés.
        const world = await loadAnnecyWorld('/data/annecy-city.json', (message) => {
          if (!cancelled) setLoadingMessage(message);
        });
        if (cancelled) {
          world.dispose();
          return;
        }
        setLoadingMessage('Construction des intérieurs de Karim, Claire et du lycée…');
        const apartment = buildApartmentInterior();
        const classroom = buildClassroomInterior();
        const claireHome = buildClaireHomeInterior();
        worldRef.current = world;
        setBakedActive(world.bakedActive);
        interiorsRef.current = { apartment, classroom, claireHome };

        const savedAuto = loadFromSlot(AUTOSAVE_SLOT_ID);
        const initialState = migrateGameStateToWorld(savedAuto ? savedAuto.state : createFreshGameState(world), world);
        if (savedAuto) {
          setHasSession(true);
          if (savedAuto.state.worldId !== initialState.worldId) {
            saveToSlot(AUTOSAVE_SLOT_ID, initialState, 'Sauvegarde migrée vers Annecy');
          }
        }

        setLoadingMessage('Initialisation du moteur narratif et des personnages…');
        const engine = new NarrativeWorldEngine(
          initialState,
          world,
          { apartment, classroom, claireHome },
          {
            onSubtitle: showSubtitle,
            onDialogue: (d) => setDialogue(d),
            onModeChange: (m) => syncMode(m),
            onSceneTransition: (_targetScene, applyFn) => {
              // Une nouvelle transition annule le fondu précédent : un seul applyFn gagne.
              transitionTimersRef.current.forEach((id) => window.clearTimeout(id));
              transitionTimersRef.current = [];
              setTransitionDark(true);
              const applyTimer = window.setTimeout(() => {
                transitionTimersRef.current = transitionTimersRef.current.filter((id) => id !== applyTimer);
                applyFn();
                rendererRef.current?.syncActiveSceneVisibility(engine.getActivePose().scene);
                const fadeTimer = window.setTimeout(() => {
                  transitionTimersRef.current = transitionTimersRef.current.filter((id) => id !== fadeTimer);
                  setTransitionDark(false);
                }, 180);
                transitionTimersRef.current.push(fadeTimer);
              }, 210);
              transitionTimersRef.current.push(applyTimer);
            },
          },
        );
        engineRef.current = engine;
        setEngineInstance(engine);

        if (viewportRef.current) {
          setLoadingMessage('Démarrage du rendu 3D et des contrôles…');
          const wr = new WorldRenderer(
            viewportRef.current,
            world,
            { apartment, classroom, claireHome },
            engine,
            settings,
            {
              onPromptChange: (label) => setPromptLabel(label),
              onPauseRequest: () => {
                autosave();
                syncMode('menu');
              },
              onWebglError: (msg) => setWebglWarning(msg),
              onDevFlySpeedChange: (speed) => {
                const next = { ...devStateRef.current, flySpeed: speed };
                devStateRef.current = next;
                setDevState(next);
                rendererRef.current?.setDevState(next);
              },
              onFpsUpdate: (fps) => setDevFps(fps),
              onPerfUpdate: (stats) => {
                setPerfStats(stats);
                benchmarkRef.current.stats = stats;
              },
              onQualityUpdate: (state) => {
                setQualityState(state);
                benchmarkRef.current.quality = state;
              },
              onContextInfo: (info) => {
                setWebglContext(info);
                benchmarkRef.current.context = info;
              },
            },
          );
          rendererRef.current = wr;
        }

        setLoadingState('ready');
      } catch (err) {
        if (!cancelled) {
          setErrorMessage(err instanceof Error ? err.message : 'Erreur de chargement de la scène 3D.');
          setLoadingState('error');
        }
      }
    }

    void init();

    // Ferme l'AudioContext uniquement à la fermeture réelle de l'application,
    // pas au remontage React StrictMode (le singleton serait alors détruit).
    const closeAudio = () => soundEngine.dispose();
    window.addEventListener('beforeunload', closeAudio);

    return () => {
      window.removeEventListener('beforeunload', closeAudio);
      cancelled = true;
      transitionTimersRef.current.forEach((id) => window.clearTimeout(id));
      transitionTimersRef.current = [];
      if (subTimerRef.current) window.clearTimeout(subTimerRef.current);
      subTimerRef.current = null;
      rendererRef.current?.dispose();
      rendererRef.current = null;
      worldRef.current?.dispose();
      worldRef.current = null;
      interiorsRef.current?.apartment.dispose();
      interiorsRef.current?.classroom.dispose();
      interiorsRef.current?.claireHome.dispose();
      interiorsRef.current = null;
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Application des réglages de confort
  const handleSettingsChange = useCallback((next: ComfortSettings) => {
    setSettings(next);
    saveComfortSettings(next);
    rendererRef.current?.applySettings(next);
    soundEngine.applySettings(next);
  }, []);

  const bindMinimapCanvas = useCallback((c: HTMLCanvasElement | null) => {
    rendererRef.current?.setMinimapCanvas(c);
  }, []);

  const handleChangeDev = useCallback((next: DevControlsState) => {
    devStateRef.current = next;
    setDevState(next);
    rendererRef.current?.setDevState(next);
    if (next.panelOpen) {
      rendererRef.current?.releasePointerLockSilently();
    }
  }, []);

  const handleToggleDevPanel = useCallback(() => {
    const cur = devStateRef.current;
    handleChangeDev({ ...cur, panelOpen: !cur.panelOpen });
  }, [handleChangeDev]);

  // Sauvegarde automatique périodique pendant le jeu
  useEffect(() => {
    const id = window.setInterval(() => {
      if (modeRef.current !== 'menu' && hasSession) autosave();
    }, 15000);
    return () => window.clearInterval(id);
  }, [autosave, hasSession]);

  const startOrResume = useCallback(
    (targetMode: UiMode = 'play') => {
      soundEngine.unlock();
      soundEngine.applySettings(settings);
      if (engineRef.current) {
        soundEngine.setScene(engineRef.current.getActivePose().scene);
      }
      setHasSession(true);
      setShowSwitcher(false);
      setShowSettings(false);
      syncMode(targetMode);
      if (targetMode === 'play') {
        rendererRef.current?.requestPointerLock();
      }
    },
    [settings, syncMode],
  );

  const handleNewGame = useCallback(() => {
    if (!worldRef.current || !engineRef.current) return;
    const fresh = createFreshGameState(worldRef.current);
    engineRef.current.replaceState(fresh);
    saveToSlot(AUTOSAVE_SLOT_ID, fresh, 'Sauvegarde automatique');
    refreshSlots();
    startOrResume('play');
    showSubtitle('18 h 50. Fin de journée au lycée Gabriel Fauré. Ton téléphone est dans ta poche.', 6200);
  }, [refreshSlots, showSubtitle, startOrResume]);

  const handleSwitchProtagonist = useCallback(
    (pid: ProtagonistId) => {
      if (!engineRef.current) return;
      // On sauvegarde après l'application différée, sinon on enregistre l'ancien protagoniste.
      engineRef.current.switchProtagonist(pid, () => {
        autosave();
        startOrResume('play');
      });
    },
    [autosave, startOrResume],
  );

  const handleTogglePhone = useCallback(() => {
    if (!engineRef.current || engineRef.current.getIncomingCall()) return;
    if (modeRef.current === 'play') {
      engineRef.current.markPhoneRead();
      syncMode('phone');
    } else if (modeRef.current === 'phone') {
      syncMode('play');
      rendererRef.current?.requestPointerLock();
    }
  }, [syncMode]);

  const handleToggleView = useCallback(() => {
    handleSettingsChange({ ...settings, thirdPerson: !settings.thirdPerson });
  }, [handleSettingsChange, settings]);

  // Raccourcis clavier & événements manette
  useEffect(() => {
    const onTogglePhoneEv = () => handleTogglePhone();
    const onToggleViewEv = () => handleToggleView();
    window.addEventListener('vv-toggle-phone', onTogglePhoneEv);
    window.addEventListener('vv-toggle-view', onToggleViewEv);

    const onKeyDown = (e: KeyboardEvent) => {
      if (loadingState !== 'ready' || e.repeat) return;

      if (DEV_TOOLS && e.code === 'F4') {
        e.preventDefault();
        setPerfVisible((visible) => !visible);
        return;
      }

      if (DEV_TOOLS && (e.code === 'BracketLeft' || e.code === 'BracketRight')) {
        e.preventDefault();
        const tier = qualityState?.tier ?? 0;
        rendererRef.current?.setManualQuality(e.code === 'BracketLeft' ? tier - 1 : tier + 1);
        return;
      }

      if (DEV_TOOLS && e.code === 'KeyM') {
        e.preventDefault();
        rendererRef.current?.setManualQuality(null);
        return;
      }

      if (showSettings) {
        if (e.code === 'Escape') setShowSettings(false);
        return;
      }
      if (showSwitcher) {
        if (e.code === 'Escape' || e.code === 'KeyP') {
          setShowSwitcher(false);
          rendererRef.current?.requestPointerLock();
        }
        return;
      }

      // Le menu a un bouton « Reprendre » explicite : Échap ne doit pas
      // redémarrer la partie quand le verrouillage souris vient d'être perdu.
      if (modeRef.current === 'menu') return;

      if (DEV_TOOLS && e.code === 'F3') {
        e.preventDefault();
        handleToggleDevPanel();
        return;
      }

      if (DEV_TOOLS && e.code === 'KeyF' && modeRef.current === 'play') {
        const cur = devStateRef.current;
        handleChangeDev({ ...cur, freeFly: !cur.freeFly });
        return;
      }

      // Tab ne vole le focus que pendant le jeu ; dans une modale/SMS,
      // la navigation clavier reste disponible.
      if (e.code === 'Tab' && modeRef.current === 'play') {
        e.preventDefault();
        handleTogglePhone();
        return;
      }

      if (e.code === 'KeyV' && modeRef.current === 'play') {
        handleToggleView();
        return;
      }

      if (e.code === 'KeyP' && modeRef.current === 'play' && !incomingCall) {
        rendererRef.current?.releasePointerLockSilently();
        setShowSwitcher(true);
        return;
      }

      if (e.code === 'Escape') {
        if (modeRef.current === 'phone') {
          syncMode('play');
          rendererRef.current?.requestPointerLock();
        } else if (modeRef.current === 'dialogue') {
          engineRef.current?.closeDialogue();
        } else {
          autosave();
          syncMode('menu');
        }
        return;
      }

      // Choix numériques (appel entrant / dialogue)
      const numIdx =
        e.code === 'Digit1' || e.code === 'Numpad1'
          ? 0
          : e.code === 'Digit2' || e.code === 'Numpad2'
            ? 1
            : e.code === 'Digit3' || e.code === 'Numpad3'
              ? 2
              : -1;

      if (numIdx >= 0) {
        if (incomingCall && engineRef.current) {
          const map: Array<'answered' | 'missed' | 'refused'> = ['answered', 'missed', 'refused'];
          if (map[numIdx]) engineRef.current.resolveIncomingCall(map[numIdx]);
          return;
        }
        if (modeRef.current === 'dialogue' && dialogue) {
          const picked = dialogue.choices[numIdx];
          if (picked) picked.action();
          return;
        }
        // Un seul propriétaire pour les touches 1/2 : ici, pas dans SmartphoneOverlay.
        if (modeRef.current === 'phone') {
          engineRef.current?.replyToPendingSms(numIdx);
          return;
        }
      }

      if (modeRef.current === 'play' && engineRef.current) {
        const pose = engineRef.current.getActivePose();
        if (e.code === 'KeyE') {
          if (pose.seatedId) engineRef.current.standUp();
          else engineRef.current.findBestInteraction()?.execute();
        } else if (e.code === 'Space' && pose.seatedId) {
          engineRef.current.standUp();
        } else if (e.code === 'KeyT' && pose.seatedId) {
          engineRef.current.waitFifteenMinutes();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('vv-toggle-phone', onTogglePhoneEv);
      window.removeEventListener('vv-toggle-view', onToggleViewEv);
    };
  }, [
    autosave,
    dialogue,
    handleChangeDev,
    handleToggleDevPanel,
    handleTogglePhone,
    handleToggleView,
    incomingCall,
    loadingState,
    perfVisible,
    qualityState,
    showSettings,
    showSwitcher,
    syncMode,
  ]);

  const handleSaveSlot = (slotId: string) => {
    if (!engineRef.current) return;
    const st = engineRef.current.state;
    const label = `${PROTAGONISTS[st.activeProtagonist].firstName} · ${formatClock(st.worldTimeSec)}`;
    saveToSlot(slotId, st, label);
    refreshSlots();
  };

  const handleLoadSlot = (slotId: string) => {
    const issue = getSlotLoadError(slotId);
    if (issue) {
      showSubtitle(issue, 5000);
      return;
    }
    const env = loadFromSlot(slotId);
    const world = worldRef.current;
    if (!env || !engineRef.current || !world) return;
    const migrated = migrateGameStateToWorld(env.state, world);
    engineRef.current.replaceState(migrated);
    if (migrated.worldId !== env.state.worldId) saveToSlot(slotId, migrated, env.label);
    rendererRef.current?.syncActiveSceneVisibility(engineRef.current.getActivePose().scene);
    startOrResume('play');
    showSubtitle(`Partie chargée dans Annecy · ${PROTAGONISTS[migrated.activeProtagonist].firstName}.`, 3500);
  };

  const handleDeleteSlot = (slotId: string) => {
    deleteSlot(slotId);
    refreshSlots();
  };

  const handleExportJson = () => {
    if (!engineRef.current) return;
    const st = engineRef.current.state;
    const json = exportStateAsJson(
      st,
      `${PROTAGONISTS[st.activeProtagonist].firstName} · ${formatClock(st.worldTimeSec)}`,
    );
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `val-vert-ii-${st.activeProtagonist}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = (rawText: string): string | null => {
    const parsed = parseImportedSaveJson(rawText);
    if (!parsed.ok) return parsed.error;
    const world = worldRef.current;
    if (!engineRef.current || !world) return 'Le moteur de jeu n’est pas encore prêt.';
    const migrated = migrateGameStateToWorld(parsed.envelope.state, world);
    engineRef.current.replaceState(migrated);
    saveToSlot(AUTOSAVE_SLOT_ID, migrated, parsed.envelope.label);
    refreshSlots();
    rendererRef.current?.syncActiveSceneVisibility(engineRef.current.getActivePose().scene);
    startOrResume('play');
    showSubtitle('Sauvegarde importée avec succès.', 3600);
    return null;
  };

  const handleTeleportPreset = useCallback(
    (
      preset:
        | 'park'
        | 'apt_ext'
        | 'school_ext'
        | 'aerial'
        | 'schoolAerial'
        | 'bridge'
        | 'communeEdge'
        | 'lake'
        | 'apartment'
        | 'classroom'
        | 'claireHome',
    ) => {
      const eng = engineRef.current;
      const world = worldRef.current;
      const interiors = interiorsRef.current;
      const renderer = rendererRef.current;
      if (!eng || !world || !interiors || !renderer) return;

      if (preset === 'bridge' && world.bridgeViewpoint) {
        const view = world.bridgeViewpoint;
        eng.teleportActive('exterior', view.x, view.z, view.yaw);
        renderer.syncActiveSceneVisibility('exterior');
        handleChangeDev({ ...devStateRef.current, freeFly: true });
        const base = world.getHeight(view.x, view.z);
        if (base !== null) {
          const backX = view.x - Math.sin(view.yaw) * 45;
          const backZ = view.z - Math.cos(view.yaw) * 45;
          renderer.moveFlyCameraTo(backX, base + 60, backZ, view.yaw, -0.55);
        }
        return;
      }

      if ((preset === 'communeEdge' || preset === 'lake') && world.landscapeViewpoints) {
        const view = world.landscapeViewpoints[preset === 'lake' ? 'lake' : 'communeEdge'];
        eng.teleportActive('exterior', view.x, view.z, view.yaw);
        renderer.syncActiveSceneVisibility('exterior');
        handleChangeDev({ ...devStateRef.current, freeFly: true });
        const base = world.getHeight(view.x, view.z);
        if (base !== null)
          renderer.moveFlyCameraTo(view.x, base + 2.5, view.z, view.yaw, preset === 'communeEdge' ? 0.16 : -0.08);
        return;
      }

      if (preset === 'aerial' || preset === 'schoolAerial') {
        const schoolAnchor = preset === 'schoolAerial' ? world.storyAnchors?.school : undefined;
        if (preset === 'schoolAerial' && !schoolAnchor) return;
        const anchor = schoolAnchor ?? world.startPos;
        eng.teleportActive('exterior', anchor.x, anchor.z, anchor.yaw);
        renderer.syncActiveSceneVisibility('exterior');
        const nextDev = { ...devStateRef.current, freeFly: true };
        handleChangeDev(nextDev);
        const base = world.getHeight(anchor.x, anchor.z);
        if (base !== null) {
          renderer.moveFlyCameraTo(anchor.x, base + 115, anchor.z, anchor.yaw, -0.58);
        }
        return;
      }

      if (preset === 'apartment' || preset === 'classroom' || preset === 'claireHome') {
        const sp = interiors[preset].spawn;
        eng.teleportActive(preset, sp.x, sp.z, sp.yaw);
        renderer.syncActiveSceneVisibility(preset);
        if (devStateRef.current.freeFly) {
          renderer.moveFlyCameraTo(sp.x, 1.65, sp.z, sp.yaw, 0);
        }
        return;
      }

      const target =
        preset === 'park'
          ? world.startPos
          : preset === 'apt_ext'
            ? { x: world.aptDoor.exitX, z: world.aptDoor.exitZ, yaw: world.aptDoor.exitYaw + Math.PI }
            : { x: world.schoolDoor.exitX, z: world.schoolDoor.exitZ, yaw: world.schoolDoor.exitYaw + Math.PI };

      eng.teleportActive('exterior', target.x, target.z, target.yaw);
      renderer.syncActiveSceneVisibility('exterior');
      if (devStateRef.current.freeFly) {
        const base = world.getHeight(target.x, target.z);
        if (base !== null) renderer.moveFlyCameraTo(target.x, base + 2.5, target.z, target.yaw, -0.1);
      }
    },
    [handleChangeDev],
  );

  const handleDropCharacterHere = useCallback(() => {
    const eng = engineRef.current;
    const renderer = rendererRef.current;
    const world = worldRef.current;
    if (!eng || !renderer || !world) return;
    const fp = renderer.getFlyPose();
    const curScene = eng.getActivePose().scene;
    let safeX = fp.x;
    let safeZ = fp.z;
    if (curScene === 'exterior') {
      const safe = world.findSafePosition?.(safeX, safeZ, 0.42, 40);
      if (!safe) {
        showSubtitle('Aucun emplacement praticable assez proche. Choisis une route ou une zone dégagée.', 3600);
        return;
      }
      safeX = safe[0];
      safeZ = safe[1];
    } else if (interiorsRef.current) {
      const b = interiorsRef.current[curScene].bounds;
      safeX = Math.max(b.minX + 0.5, Math.min(b.maxX - 0.5, safeX));
      safeZ = Math.max(b.minZ + 0.5, Math.min(b.maxZ - 0.5, safeZ));
    }
    eng.teleportActive(curScene, safeX, safeZ, fp.yaw);
    handleChangeDev({ ...devStateRef.current, freeFly: false });
  }, [handleChangeDev, showSubtitle]);

  const activeId = engine?.state.activeProtagonist ?? 'karim';
  const activePose = engine?.getActivePose();
  const activePhone = engine?.state.phones[activeId];
  const activeSeason: SeasonId = engine?.getSeason() ?? 'autumn';

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#0e131b]">
      {/* Scène WebGL plein écran */}
      <div ref={viewportRef} className="h-full w-full" />

      {/* Écran de chargement de la commune d’Annecy */}
      {loadingState === 'loading' && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0e131b] px-6 text-center">
          <h1 className="font-serif text-4xl font-semibold text-[#f1f0e6]">Val Vert II</h1>
          <div className="mt-7 h-1.5 w-56 overflow-hidden rounded-full bg-white/10">
            <div className="h-full w-1/3 animate-pulse rounded-full bg-[#b7c69a]" />
          </div>
          <p role="status" aria-live="polite" className="mt-5 max-w-xl text-sm leading-6 text-[#e9eadf]/85">
            {loadingMessage}
          </p>
          <p className="mt-3 max-w-lg text-xs leading-5 text-[#e9eadf]/45">
            Les fichiers cartographiques sont lus depuis public/data. Aucun téléchargement IGN ou OpenStreetMap n’est
            lancé par pnpm dev.
          </p>
        </div>
      )}

      {/* Erreur critique de chargement */}
      {loadingState === 'error' && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0e131b] px-6 text-center">
          <h1 className="font-serif text-3xl font-semibold text-[#e9a46b]">Chargement interrompu</h1>
          <p className="mt-4 max-w-xl text-xs leading-5 text-[#e9eadf]/50">Dernière étape : {loadingMessage}</p>
          <p className="mt-2 max-w-xl text-sm leading-6 text-[#e9eadf]/85">{errorMessage}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-7 rounded border border-[#b7c69a]/50 px-5 py-2 text-sm text-[#e9eadf] transition hover:bg-white/10"
          >
            Réessayer le chargement
          </button>
        </div>
      )}

      {/* Alerte perte de contexte WebGL */}
      {webglWarning && (
        <div className="fixed top-4 left-1/2 z-50 -translate-x-1/2 rounded border border-[#e9a46b]/40 bg-[#2a1d1c] px-4 py-2 text-xs text-[#f2c39d]">
          {webglWarning}
        </div>
      )}

      {/* Fondu de transition porte / changement de personnage */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-40 bg-[#090d14] transition-opacity duration-200 ${
          transitionDark ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Interface en jeu */}
      {loadingState === 'ready' && engine && activePose && mode !== 'menu' && (
        <>
          <HudOverlay
            mode={mode}
            worldTimeSec={engine.state.worldTimeSec}
            season={activeSeason}
            devState={devState}
            protagonist={activeId}
            scene={activePose.scene}
            seated={Boolean(activePose.seatedId)}
            crouched={activePose.crouched}
            promptLabel={promptLabel}
            subtitle={subtitle}
            unreadMessages={activePhone?.unreadCount ?? 0}
            phoneSilent={activePhone?.silentMode ?? false}
            settings={settings}
            onBindMinimapCanvas={bindMinimapCanvas}
            onOpenPhone={handleTogglePhone}
            onWait15={() => engine.waitFifteenMinutes()}
            onStandUp={() => engine.standUp()}
            onOpenMenu={() => {
              autosave();
              syncMode('menu');
            }}
            onOpenProtagonistMenu={() => {
              rendererRef.current?.releasePointerLockSilently();
              setShowSwitcher(true);
            }}
            devTools={DEV_TOOLS}
            onToggleDev={handleToggleDevPanel}
          />
          {DEV_TOOLS && mode === 'play' && (
            <DevOverlay
              devState={devState}
              worldTimeSec={engine.state.worldTimeSec}
              season={activeSeason}
              activeScene={activePose.scene}
              fps={devFps}
              onChangeDev={handleChangeDev}
              onSetTimeMinutes={(m) => engine.setWorldTimeMinutes(m)}
              onSetSeason={(s) => engine.setSeason(s)}
              onTeleportPreset={handleTeleportPreset}
              onDropCharacterHere={handleDropCharacterHere}
            />
          )}
        </>
      )}

      {/* Budget d'image : indépendant du panneau de développement et du mode */}
      {loadingState === 'ready' && perfVisible && (
        <PerfOverlay stats={perfStats} quality={qualityState} bakedActive={bakedActive} context={webglContext} />
      )}

      {/* Appel entrant */}
      {loadingState === 'ready' && incomingCall && engine && mode !== 'menu' && (
        <IncomingCallModal call={incomingCall} onResolve={(outcome) => engine.resolveIncomingCall(outcome)} />
      )}

      {/* Boîte de dialogue */}
      {loadingState === 'ready' && mode === 'dialogue' && dialogue && (
        <DialogueBox
          dialogue={dialogue}
          onSelectChoice={(idx) => {
            const c = dialogue.choices[idx];
            if (c) c.action();
          }}
        />
      )}

      {/* Smartphone diégétique */}
      {loadingState === 'ready' && mode === 'phone' && engine && activePhone && (
        <SmartphoneOverlay
          protagonist={activeId}
          worldTimeSec={engine.state.worldTimeSec}
          phone={activePhone}
          onReplySms={(msgId, optIdx) => engine.replyToSms(msgId, optIdx)}
          onToggleSilent={() => engine.toggleSilentMode()}
          onClose={handleTogglePhone}
        />
      )}

      {/* Sélecteur rapide de personnage */}
      {loadingState === 'ready' && showSwitcher && engine && (
        <ProtagonistSwitcherModal
          activeProtagonist={activeId}
          characters={engine.state.characters}
          onSelect={handleSwitchProtagonist}
          onClose={() => {
            setShowSwitcher(false);
            if (mode === 'play') rendererRef.current?.requestPointerLock();
          }}
        />
      )}

      {/* Menu principal & sauvegardes */}
      {loadingState === 'ready' && mode === 'menu' && engine && (
        <MainMenu
          hasActiveSession={hasSession}
          activeProtagonist={activeId}
          worldTimeSec={engine.state.worldTimeSec}
          slots={slots}
          onResume={() => startOrResume('play')}
          onNewGame={handleNewGame}
          onSwitchProtagonist={handleSwitchProtagonist}
          onSaveSlot={handleSaveSlot}
          onLoadSlot={handleLoadSlot}
          onDeleteSlot={handleDeleteSlot}
          onExportJson={handleExportJson}
          onImportJson={handleImportJson}
          onOpenSettings={() => setShowSettings(true)}
        />
      )}

      {/* Modale réglages de confort */}
      {showSettings && (
        <ComfortSettingsModal
          settings={settings}
          onChange={handleSettingsChange}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}
