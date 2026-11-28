import { useCallback, useEffect, useRef, useState } from 'react';
import { ComfortSettingsModal } from './components/ComfortSettingsModal';
import { DevOverlay } from './components/DevOverlay';
import { DialogueBox } from './components/DialogueBox';
import { HudOverlay } from './components/HudOverlay';
import { IncomingCallModal } from './components/IncomingCallModal';
import { MainMenu } from './components/MainMenu';
import { ProtagonistSwitcherModal } from './components/ProtagonistSwitcherModal';
import { SmartphoneOverlay } from './components/SmartphoneOverlay';
import { soundEngine } from './engine/audio';
import { buildApartmentInterior, buildClassroomInterior, type BuiltInterior } from './engine/interiors';
import { loadSeynodWorld, type SeynodWorldData } from './engine/surveyLoader';
import { WorldRenderer } from './engine/WorldRenderer';
import {
  AUTOSAVE_SLOT_ID,
  deleteSlot,
  exportStateAsJson,
  listSaveSlots,
  loadComfortSettings,
  loadFromSlot,
  parseImportedSaveJson,
  saveComfortSettings,
  saveToSlot,
} from './simulation/saveManager';
import { createFreshGameState, formatClock, PROTAGONISTS } from './simulation/storyData';
import { NarrativeWorldEngine } from './simulation/worldEngine';
import type {
  ActiveDialogue,
  ComfortSettings,
  DevControlsState,
  IncomingCallState,
  ProtagonistId,
  SaveSlotSummary,
  SeasonId,
  UiMode,
} from './types/game';

export default function App() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<NarrativeWorldEngine | null>(null);
  const rendererRef = useRef<WorldRenderer | null>(null);
  const worldRef = useRef<SeynodWorldData | null>(null);
  const interiorsRef = useRef<Record<'apartment' | 'classroom', BuiltInterior> | null>(null);
  const subTimerRef = useRef<number | null>(null);

  const [loadingState, setLoadingState] = useState<'loading' | 'ready' | 'error'>('loading');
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
  });
  const devStateRef = useRef<DevControlsState>(devState);
  devStateRef.current = devState;
  const [dialogue, setDialogue] = useState<ActiveDialogue | null>(null);
  const [incomingCall, setIncomingCall] = useState<IncomingCallState | null>(null);
  const [promptLabel, setPromptLabel] = useState<string | null>(null);
  const [subtitle, setSubtitle] = useState<string | null>(null);
  const [slots, setSlots] = useState<Array<{ slotId: string; summary: SaveSlotSummary | null }>>(() =>
    listSaveSlots(),
  );
  const [devFps, setDevFps] = useState<number>(60);
  const [, setTick] = useState<number>(0);

  const modeRef = useRef<UiMode>(mode);
  modeRef.current = mode;

  const refreshSlots = useCallback(() => {
    setSlots(listSaveSlots());
  }, []);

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
  }, []);

  // Initialisation du monde de Seynod, des intérieurs et du moteur 3D
  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const world = await loadSeynodWorld();
        if (cancelled) {
          world.dispose();
          return;
        }
        const apartment = buildApartmentInterior();
        const classroom = buildClassroomInterior();
        worldRef.current = world;
        interiorsRef.current = { apartment, classroom };

        const savedAuto = loadFromSlot(AUTOSAVE_SLOT_ID);
        const initialState = savedAuto ? savedAuto.state : createFreshGameState(world);
        if (savedAuto) {
          setHasSession(true);
        }

        const engine = new NarrativeWorldEngine(
          initialState,
          world,
          { apartment, classroom },
          {
            onStateChange: () => setTick((n) => n + 1),
            onSubtitle: showSubtitle,
            onDialogue: (d) => setDialogue(d),
            onIncomingCall: (c) => setIncomingCall(c),
            onModeChange: (m) => syncMode(m),
            onSceneTransition: (_targetScene, applyFn) => {
              setTransitionDark(true);
              window.setTimeout(() => {
                applyFn();
                rendererRef.current?.syncActiveSceneVisibility(engine.getActivePose().scene);
                window.setTimeout(() => setTransitionDark(false), 180);
              }, 210);
            },
          },
        );
        engineRef.current = engine;

        if (viewportRef.current) {
          const wr = new WorldRenderer(
            viewportRef.current,
            world,
            { apartment, classroom },
            engine,
            settings,
            {
              onPromptChange: (label) => setPromptLabel(label),
              onPauseRequest: () => {
                if (engineRef.current) {
                  saveToSlot(AUTOSAVE_SLOT_ID, engineRef.current.state, 'Sauvegarde automatique');
                  refreshSlots();
                }
                syncMode('menu');
              },
              onWebglError: (msg) => setWebglWarning(msg),
              onDevFlySpeedChange: (speed) => {
                setDevState((prev) => ({ ...prev, flySpeed: speed }));
              },
              onFpsUpdate: (fps) => setDevFps(fps),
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

    return () => {
      cancelled = true;
      rendererRef.current?.dispose();
      worldRef.current?.dispose();
      interiorsRef.current?.apartment.dispose();
      interiorsRef.current?.classroom.dispose();
      soundEngine.dispose();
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
      if (modeRef.current !== 'menu' && engineRef.current && hasSession) {
        saveToSlot(AUTOSAVE_SLOT_ID, engineRef.current.state, 'Sauvegarde automatique');
      }
    }, 15000);
    return () => window.clearInterval(id);
  }, [hasSession]);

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
    showSubtitle('18 h 50. Le parc du Val Vert, après les cours. Ton téléphone est dans ta poche.', 6200);
  }, [refreshSlots, showSubtitle, startOrResume]);

  const handleSwitchProtagonist = useCallback(
    (pid: ProtagonistId) => {
      if (!engineRef.current) return;
      if (pid !== engineRef.current.state.activeProtagonist) {
        engineRef.current.switchProtagonist(pid);
      }
      saveToSlot(AUTOSAVE_SLOT_ID, engineRef.current.state, 'Sauvegarde automatique');
      refreshSlots();
      startOrResume('play');
    },
    [refreshSlots, startOrResume],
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
      if (loadingState !== 'ready') return;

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

      if (modeRef.current === 'menu') {
        if (e.code === 'Escape' && hasSession) startOrResume('play');
        return;
      }

      if (e.code === 'F3') {
        e.preventDefault();
        handleToggleDevPanel();
        return;
      }

      if (e.code === 'KeyF' && modeRef.current === 'play') {
        const cur = devStateRef.current;
        handleChangeDev({ ...cur, freeFly: !cur.freeFly });
        return;
      }

      if (e.code === 'Tab') {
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
          if (engineRef.current) {
            saveToSlot(AUTOSAVE_SLOT_ID, engineRef.current.state, 'Sauvegarde automatique');
            refreshSlots();
          }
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
    dialogue,
    handleChangeDev,
    handleToggleDevPanel,
    handleTogglePhone,
    handleToggleView,
    hasSession,
    incomingCall,
    loadingState,
    refreshSlots,
    showSettings,
    showSwitcher,
    startOrResume,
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
    const env = loadFromSlot(slotId);
    if (!env || !engineRef.current) return;
    engineRef.current.replaceState(env.state);
    rendererRef.current?.syncActiveSceneVisibility(engineRef.current.getActivePose().scene);
    startOrResume('play');
    showSubtitle(`Partie chargée · ${PROTAGONISTS[env.state.activeProtagonist].firstName}.`, 3500);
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
    if (!engineRef.current) return 'Le moteur de jeu n’est pas encore prêt.';
    engineRef.current.replaceState(parsed.envelope.state);
    saveToSlot(AUTOSAVE_SLOT_ID, parsed.envelope.state, parsed.envelope.label);
    refreshSlots();
    rendererRef.current?.syncActiveSceneVisibility(engineRef.current.getActivePose().scene);
    startOrResume('play');
    showSubtitle('Sauvegarde importée avec succès.', 3600);
    return null;
  };

  const handleTeleportPreset = useCallback(
    (preset: 'park' | 'apt_ext' | 'school_ext' | 'aerial' | 'apartment' | 'classroom') => {
      const eng = engineRef.current;
      const world = worldRef.current;
      const interiors = interiorsRef.current;
      const renderer = rendererRef.current;
      if (!eng || !world || !interiors || !renderer) return;

      if (preset === 'aerial') {
        eng.teleportActive('exterior', world.startPos.x, world.startPos.z);
        renderer.syncActiveSceneVisibility('exterior');
        const nextDev = { ...devStateRef.current, freeFly: true };
        handleChangeDev(nextDev);
        renderer.moveFlyCameraTo(0, 65, 35, 0, -0.58);
        return;
      }

      if (preset === 'apartment' || preset === 'classroom') {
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
        const y = world.getHeight(target.x, target.z) + 2.5;
        renderer.moveFlyCameraTo(target.x, y, target.z, target.yaw, -0.1);
      }
    },
    [handleChangeDev],
  );

  const handleDropCharacterHere = useCallback(() => {
    const eng = engineRef.current;
    const renderer = rendererRef.current;
    if (!eng || !renderer) return;
    const fp = renderer.getFlyPose();
    const curScene = eng.getActivePose().scene;
    let safeX = fp.x;
    let safeZ = fp.z;
    if (curScene === 'exterior') {
      safeX = Math.max(-215, Math.min(215, safeX));
      safeZ = Math.max(-215, Math.min(215, safeZ));
    } else if (interiorsRef.current) {
      const b = interiorsRef.current[curScene].bounds;
      safeX = Math.max(b.minX + 0.5, Math.min(b.maxX - 0.5, safeX));
      safeZ = Math.max(b.minZ + 0.5, Math.min(b.maxZ - 0.5, safeZ));
    }
    eng.teleportActive(curScene, safeX, safeZ, fp.yaw);
    handleChangeDev({ ...devStateRef.current, freeFly: false });
  }, [handleChangeDev]);

  const engine = engineRef.current;
  const activeId = engine?.state.activeProtagonist ?? 'karim';
  const activePose = engine?.getActivePose();
  const activePhone = engine?.state.phones[activeId];
  const activeSeason: SeasonId = engine?.getSeason() ?? 'autumn';

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#0e131b]">
      {/* Scène WebGL plein écran */}
      <div ref={viewportRef} className="h-full w-full" />

      {/* Écran de chargement du relevé réel */}
      {loadingState === 'loading' && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0e131b] px-6 text-center">
          <h1 className="font-serif text-4xl font-semibold text-[#f1f0e6]">Val Vert II</h1>
          <p className="mt-2 text-sm text-[#e9eadf]/70">
            Chargement du relevé de Seynod et du bois du Val Vert…
          </p>
        </div>
      )}

      {/* Erreur critique de chargement */}
      {loadingState === 'error' && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0e131b] px-6 text-center">
          <h1 className="font-serif text-3xl font-semibold text-[#e9a46b]">Chargement interrompu</h1>
          <p className="mt-2 max-w-md text-sm text-[#e9eadf]/80">{errorMessage}</p>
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
              saveToSlot(AUTOSAVE_SLOT_ID, engine.state, 'Sauvegarde automatique');
              refreshSlots();
              syncMode('menu');
            }}
            onOpenProtagonistMenu={() => {
              rendererRef.current?.releasePointerLockSilently();
              setShowSwitcher(true);
            }}
            onToggleDev={handleToggleDevPanel}
          />
          {mode === 'play' && (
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

      {/* Appel entrant */}
      {loadingState === 'ready' && incomingCall && engine && mode !== 'menu' && (
        <IncomingCallModal
          call={incomingCall}
          onResolve={(outcome) => engine.resolveIncomingCall(outcome)}
        />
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
