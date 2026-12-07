import React, { useEffect, useRef } from 'react';
import { BellOff, Smartphone, Wrench } from 'lucide-react';
import { formatClock, getSceneLabel, PROTAGONISTS } from '../simulation/storyData';
import type { ComfortSettings, DevControlsState, ProtagonistId, SceneId, SeasonId, UiMode } from '../types/game';

const SEASON_LABELS: Record<SeasonId, string> = {
  spring: 'Printemps',
  summer: 'Été',
  autumn: 'Automne',
  winter: 'Hiver',
};

interface HudOverlayProps {
  mode: UiMode;
  worldTimeSec: number;
  season: SeasonId;
  devState: DevControlsState;
  devTools?: boolean;
  protagonist: ProtagonistId;
  scene: SceneId;
  seated: boolean;
  crouched: boolean;
  promptLabel: string | null;
  subtitle: string | null;
  unreadMessages: number;
  phoneSilent: boolean;
  settings: ComfortSettings;
  onBindMinimapCanvas: (canvas: HTMLCanvasElement | null) => void;
  onOpenPhone: () => void;
  onWait15: () => void;
  onStandUp: () => void;
  onOpenMenu: () => void;
  onOpenProtagonistMenu: () => void;
  onToggleDev: () => void;
}

export const HudOverlay: React.FC<HudOverlayProps> = ({
  mode,
  worldTimeSec,
  season,
  devState,
  devTools = false,
  protagonist,
  scene,
  seated,
  crouched,
  promptLabel,
  subtitle,
  unreadMessages,
  phoneSilent,
  settings,
  onBindMinimapCanvas,
  onOpenPhone,
  onWait15,
  onStandUp,
  onOpenMenu,
  onOpenProtagonistMenu,
  onToggleDev,
}) => {
  const minimapRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    onBindMinimapCanvas(minimapRef.current);
    return () => onBindMinimapCanvas(null);
  }, [onBindMinimapCanvas]);

  const meta = PROTAGONISTS[protagonist];

  return (
    <div
      className="pointer-events-none fixed inset-0 z-10 select-none"
      onClickCapture={(e) => {
        if (e.target instanceof HTMLElement) {
          e.target.closest('button')?.blur();
        }
      }}
    >
      {/* Zone supérieure gauche : horloge, saison, personnage actif, lieu */}
      <div className="fixed top-4 left-4 flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2 text-sm text-[#e9eadf]/90 drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)]">
          <span className="font-mono font-medium tabular-nums tracking-tight text-[#e9a46b]">
            {formatClock(worldTimeSec)}
          </span>
          <span aria-hidden="true" className="text-[#e9eadf]/40">
            ·
          </span>
          <span className="text-xs text-[#e9eadf]/75">{SEASON_LABELS[season]}</span>
          <span aria-hidden="true" className="text-[#e9eadf]/40">
            ·
          </span>
          <span className="font-medium">{meta.firstName}</span>
          <span aria-hidden="true" className="text-[#e9eadf]/40">
            ·
          </span>
          <span className="text-[#e9eadf]/75">{getSceneLabel(scene)}</span>
          {devState.freeFly && (
            <>
              <span aria-hidden="true" className="text-[#e9eadf]/40">
                ·
              </span>
              <span className="font-mono text-xs text-[#7cc4ff]">Vol libre {devState.flySpeed} m/s</span>
            </>
          )}
          {!devState.freeFly && crouched && (
            <>
              <span aria-hidden="true" className="text-[#e9eadf]/40">
                ·
              </span>
              <span className="text-xs text-[#a9cf8e]">Accroupi</span>
            </>
          )}
        </div>
      </div>

      {/* Zone supérieure droite : minimap circulaire & téléphone */}
      <div className="fixed top-4 right-4 flex flex-col items-end gap-2">
        <div className="relative h-[136px] w-[136px] rounded-full border border-[#e9eadf]/25 bg-[#0e131b]/90 shadow-lg">
          <canvas ref={minimapRef} width={136} height={136} className="h-full w-full rounded-full" />
        </div>
        {scene === 'exterior' && (
          <div className="flex items-center gap-2 text-[11px] text-[#e9eadf]/70 drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
            <span className="text-[#e9a46b]">■</span>
            <span>Immeuble</span>
            <span aria-hidden="true">·</span>
            <span className="text-[#a9cf8e]">■</span>
            <span>Lycée</span>
          </div>
        )}
      </div>

      {/* Point de visée discret en 1re personne */}
      {mode === 'play' && !settings.thirdPerson && !seated && !devState.freeFly && (
        <div
          aria-hidden="true"
          className="fixed top-1/2 left-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#e9eadf]/60"
        />
      )}

      {/* Invite contextuelle */}
      {mode === 'play' && !devState.freeFly && (promptLabel || seated) && (
        <div className="pointer-events-auto fixed bottom-[21%] left-1/2 flex -translate-x-1/2 items-center gap-2.5">
          {seated ? (
            <div className="flex items-center gap-2 rounded-md border border-[#e9eadf]/20 bg-[#10161f]/95 px-3.5 py-2 text-sm shadow-lg">
              <button
                type="button"
                onClick={onStandUp}
                className="cursor-pointer whitespace-nowrap font-medium text-[#e9eadf] transition-colors hover:text-[#a9cf8e] focus-visible:outline-none"
              >
                [E] Se lever
              </button>
              <span aria-hidden="true" className="text-[#e9eadf]/30">
                ·
              </span>
              <button
                type="button"
                onClick={onWait15}
                className="cursor-pointer whitespace-nowrap text-[#e9a46b] transition-colors hover:text-[#f2bc8e] focus-visible:outline-none"
              >
                [T] Attendre 15 min
              </button>
            </div>
          ) : (
            <div className="rounded-md border border-[#e9eadf]/20 bg-[#10161f]/95 px-4 py-1.5 text-sm font-medium text-[#e9eadf] shadow-lg">
              <span className="mr-1.5 font-mono text-xs text-[#e9a46b]">[E]</span>
              {promptLabel}
            </div>
          )}
        </div>
      )}

      {/* Sous-titres littéraires */}
      {settings.subtitles && subtitle && (
        <div
          className={`fixed bottom-14 left-1/2 w-[min(660px,90vw)] -translate-x-1/2 text-center font-serif italic leading-snug text-[#f2f1e8] drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] ${
            settings.subtitleScale === 'large' ? 'text-2xl' : 'text-lg'
          }`}
        >
          {subtitle}
        </div>
      )}

      {/* Barre discrète d'accès rapide en bas */}
      {mode === 'play' && (
        <div className="pointer-events-auto fixed right-4 bottom-4 flex items-center gap-3 rounded-md border border-[#e9eadf]/15 bg-[#10161f]/92 px-3 py-1.5 text-xs text-[#e9eadf]/80">
          <button
            type="button"
            onClick={onOpenPhone}
            className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap transition-colors hover:text-[#a9cf8e] focus-visible:outline-none"
          >
            {phoneSilent ? <BellOff className="h-3.5 w-3.5 text-[#e9a46b]" /> : <Smartphone className="h-3.5 w-3.5" />}
            <span>Tab Téléphone</span>
            {unreadMessages > 0 && (
              <span className="font-mono font-medium tabular-nums text-[#e9a46b]">({unreadMessages})</span>
            )}
          </button>
          <span aria-hidden="true" className="text-[#e9eadf]/25">
            ·
          </span>
          <button
            type="button"
            onClick={onOpenProtagonistMenu}
            className="cursor-pointer whitespace-nowrap transition-colors hover:text-[#e9eadf] focus-visible:outline-none"
          >
            P Changer de point de vue
          </button>
          <span aria-hidden="true" className="text-[#e9eadf]/25">
            ·
          </span>
          {devTools && (
            <>
              <button
                type="button"
                onClick={onToggleDev}
                className={`pointer-events-auto flex cursor-pointer items-center gap-1 whitespace-nowrap transition-colors focus-visible:outline-none ${
                  devState.panelOpen || devState.freeFly ? 'text-[#7cc4ff]' : 'hover:text-[#7cc4ff]'
                }`}
              >
                <Wrench className="h-3 w-3" />
                <span>F3 Dev</span>
              </button>
              <span aria-hidden="true" className="text-[#e9eadf]/25">
                ·
              </span>
            </>
          )}
          <button
            type="button"
            onClick={onOpenMenu}
            className="cursor-pointer whitespace-nowrap transition-colors hover:text-[#e9eadf] focus-visible:outline-none"
          >
            Échap Menu
          </button>
        </div>
      )}
    </div>
  );
};
