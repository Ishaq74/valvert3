import React from 'react';
import { Clock, Compass, Pause, Play, Snowflake, Sun, Leaf, Flower2, X, Plane, MapPinned } from 'lucide-react';
import { CartographyDebugPanel } from './CartographyDebugPanel';
import { formatClock } from '../simulation/storyData';
import type { DevControlsState, SceneId, SeasonId } from '../types/game';

interface DevOverlayProps {
  devState: DevControlsState;
  worldTimeSec: number;
  season: SeasonId;
  activeScene: SceneId;
  fps: number;
  onChangeDev: (next: DevControlsState) => void;
  onSetTimeMinutes: (minutes: number) => void;
  onSetSeason: (season: SeasonId) => void;
  onTeleportPreset: (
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
  ) => void;
  onDropCharacterHere: () => void;
}

const DEBUG_LABELS: Array<[keyof DevControlsState['debug'], string]> = [
  ['relief', 'Relief'],
  ['ring', 'Anneau'],
  ['tileBorders', 'Frontières de tuiles'],
  ['roofWireframe', 'Filaire toits'],
  ['regionColors', 'Couleurs régions'],
  ['water', 'Eau'],
  ['roads', 'Routes'],
  ['vegetation', 'Végétation'],
  ['collisions', 'Collisions'],
  ['noData', 'NoData'],
  ['lod', 'LOD'],
];

const TIME_PRESETS: Array<{ label: string; min: number }> = [
  { label: '06:30 Aube', min: 6 * 60 + 30 },
  { label: '09:30 Matin', min: 9 * 60 + 30 },
  { label: '13:00 Midi', min: 13 * 60 },
  { label: '16:30 Soir', min: 16 * 60 + 30 },
  { label: '18:50 Crép.', min: 18 * 60 + 50 },
  { label: '22:30 Nuit', min: 22 * 60 + 30 },
];

const SEASONS: Array<{ id: SeasonId; label: string; icon: React.ReactNode }> = [
  { id: 'spring', label: 'Printemps', icon: <Flower2 className="h-3.5 w-3.5" /> },
  { id: 'summer', label: 'Été', icon: <Sun className="h-3.5 w-3.5" /> },
  { id: 'autumn', label: 'Automne', icon: <Leaf className="h-3.5 w-3.5" /> },
  { id: 'winter', label: 'Hiver', icon: <Snowflake className="h-3.5 w-3.5" /> },
];

const SPEED_OPTIONS = [1, 12, 60, 300] as const;

const blurAfterControl = (target: EventTarget | null) => {
  if (target instanceof HTMLElement && (target.tagName === 'BUTTON' || target.tagName === 'INPUT')) {
    window.requestAnimationFrame(() => target.blur());
  }
};

export const DevOverlay: React.FC<DevOverlayProps> = ({
  devState,
  worldTimeSec,
  season,
  activeScene,
  fps,
  onChangeDev,
  onSetTimeMinutes,
  onSetSeason,
  onTeleportPreset,
  onDropCharacterHere,
}) => {
  const [cityMapOpen, setCityMapOpen] = React.useState(false);
  if (!devState.panelOpen) return null;

  const totalMinutes = Math.floor((worldTimeSec % 86400) / 60);

  return (
    <>
      <div
        className="vv-scroll pointer-events-auto fixed top-14 left-4 z-30 max-h-[calc(100vh-5.5rem)] w-[min(290px,90vw)] overflow-y-auto rounded-lg border border-[#e9eadf]/20 bg-[#10161f]/90 p-3 text-xs text-[#e9eadf] shadow-2xl"
        onMouseDown={(e) => e.stopPropagation()}
        onClickCapture={(e) => blurAfterControl(e.target)}
        onMouseUpCapture={(e) => blurAfterControl(e.target)}
      >
        <div className="mb-2.5 flex items-center justify-between border-b border-[#e9eadf]/12 pb-2">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#7cc4ff]">
              Mode Dev
            </span>
            <span className="rounded bg-[#182230] px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-[#a9cf8e]">
              {fps} FPS
            </span>
          </div>
          <button
            type="button"
            onClick={() => onChangeDev({ ...devState, panelOpen: false })}
            aria-label="Fermer le panneau développeur"
            className="cursor-pointer rounded p-1 text-[#e9eadf]/60 transition-colors hover:bg-[#1a2230] hover:text-[#e9eadf]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="mb-3 space-y-2 border-b border-[#e9eadf]/10 pb-3">
          <button
            type="button"
            onClick={() => setCityMapOpen(true)}
            className="flex w-full cursor-pointer items-center justify-center gap-2 rounded border border-[#7cc4ff]/35 bg-[#17283a] px-2.5 py-2 text-[11px] font-medium text-[#b8dcf5] transition-colors hover:border-[#7cc4ff]/70 hover:bg-[#1b334a]"
          >
            <MapPinned className="h-3.5 w-3.5" />
            Inspecter la carte complète d’Annecy
          </button>
          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => onChangeDev({ ...devState, showStreetNames: !devState.showStreetNames })}
              className={`rounded border px-2 py-1 text-[10px] transition-colors ${devState.showStreetNames ? 'border-[#7cc4ff]/65 bg-[#162b40] text-[#b9e1ff]' : 'border-[#e9eadf]/15 bg-[#151c27] text-[#9baab5]'}`}
            >
              {devState.showStreetNames ? '✓ ' : ''}Noms des rues
            </button>
            <button
              type="button"
              onClick={() => onChangeDev({ ...devState, showSectorNames: !devState.showSectorNames })}
              className={`rounded border px-2 py-1 text-[10px] transition-colors ${devState.showSectorNames ? 'border-[#e5c78f]/65 bg-[#2b261d] text-[#f0d7a2]' : 'border-[#e9eadf]/15 bg-[#151c27] text-[#9baab5]'}`}
            >
              {devState.showSectorNames ? '✓ ' : ''}Secteurs et lieux-dits
            </button>
          </div>
        </div>

        {/* Bascules de diagnostic indépendantes : aucun fichier n'est modifié. */}
        <div className="mb-3 grid grid-cols-2 gap-1 border-b border-[#e9eadf]/10 pb-3">
          {DEBUG_LABELS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={devState.debug[key]}
              onClick={() =>
                onChangeDev({
                  ...devState,
                  debug: { ...devState.debug, [key]: !devState.debug[key] },
                })
              }
              className={`rounded border px-2 py-1 text-left text-[10px] transition-colors ${
                devState.debug[key]
                  ? 'border-[#7cc4ff]/65 bg-[#162b40] text-[#b9e1ff]'
                  : 'border-[#e9eadf]/15 bg-[#151c27] text-[#9baab5]'
              }`}
            >
              {devState.debug[key] ? '✓ ' : ''}
              {label}
            </button>
          ))}
        </div>

        {/* Section Vol Libre */}
        <div className="mb-3 space-y-2 border-b border-[#e9eadf]/10 pb-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-medium text-[#e9eadf]/90">
              <Plane className="h-3.5 w-3.5 text-[#7cc4ff]" />
              <span>Vol libre (Noclip)</span>
            </span>
            <button
              type="button"
              onClick={() => onChangeDev({ ...devState, freeFly: !devState.freeFly })}
              className={`cursor-pointer rounded border px-2 py-0.5 font-mono text-[11px] transition-colors ${
                devState.freeFly
                  ? 'border-[#7cc4ff]/70 bg-[#162b40] text-[#9bd4ff]'
                  : 'border-[#e9eadf]/20 bg-[#151c27] text-[#e9eadf]/75 hover:border-[#e9eadf]/40'
              }`}
            >
              {devState.freeFly ? 'Actif [F]' : 'Inactif [F]'}
            </button>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between text-[11px] text-[#e9eadf]/70">
              <span>Vitesse (molette / Maj ×2.5)</span>
              <span className="font-mono tabular-nums text-[#7cc4ff]">{devState.flySpeed} m/s</span>
            </div>
            <input
              type="range"
              min={4}
              max={80}
              step={2}
              value={devState.flySpeed}
              onChange={(e) => onChangeDev({ ...devState, flySpeed: Number(e.target.value) })}
              onKeyDown={(e) => e.currentTarget.blur()}
              className="w-full cursor-pointer accent-[#7cc4ff]"
            />
          </div>

          {devState.freeFly && (
            <div className="space-y-1.5">
              <p className="text-[10px] leading-snug text-[#e9eadf]/65">
                ZQSD/Flèches voler · Espace monter · C/Ctrl descendre · Glisser sur la scène pour regarder.
              </p>
              <button
                type="button"
                onClick={onDropCharacterHere}
                className="w-full cursor-pointer rounded border border-[#a9cf8e]/45 bg-[#1b2c22] px-2 py-1 text-center font-medium text-[#c8e6b4] transition-colors hover:bg-[#23382c]"
              >
                Poser le personnage ici et marcher
              </button>
            </div>
          )}

          <div>
            <div className="mb-1 flex items-center gap-1.5 text-[11px] text-[#e9eadf]/70">
              <Compass className="h-3 w-3" />
              <span>Téléportation ({activeScene})</span>
            </div>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => onTeleportPreset('park')}
                className="cursor-pointer rounded border border-[#e9eadf]/15 bg-[#151c27] px-2 py-1 text-left text-[11px] transition-colors hover:border-[#7cc4ff]/50"
              >
                Parc du Val Vert
              </button>
              <button
                type="button"
                onClick={() => onTeleportPreset('aerial')}
                className="cursor-pointer rounded border border-[#e9eadf]/15 bg-[#151c27] px-2 py-1 text-left text-[11px] transition-colors hover:border-[#7cc4ff]/50"
              >
                Vue aérienne
              </button>
              <button
                type="button"
                onClick={() => onTeleportPreset('schoolAerial')}
                className="cursor-pointer rounded border border-[#7cc4ff]/35 bg-[#17283a] px-2 py-1 text-left text-[11px] transition-colors hover:border-[#7cc4ff]/70"
              >
                Lycée · vue ADR-0003
              </button>
              <button
                type="button"
                onClick={() => onTeleportPreset('bridge')}
                className="cursor-pointer rounded border border-[#e9eadf]/15 bg-[#151c27] px-2 py-1 text-left text-[11px] transition-colors hover:border-[#7cc4ff]/50"
              >
                Pont · Thiou
              </button>
              <button
                type="button"
                onClick={() => onTeleportPreset('communeEdge')}
                className="cursor-pointer rounded border border-[#e9eadf]/15 bg-[#151c27] px-2 py-1 text-left text-[11px] transition-colors hover:border-[#7cc4ff]/50"
              >
                Bord communal
              </button>
              <button
                type="button"
                onClick={() => onTeleportPreset('lake')}
                className="cursor-pointer rounded border border-[#e9eadf]/15 bg-[#151c27] px-2 py-1 text-left text-[11px] transition-colors hover:border-[#7cc4ff]/50"
              >
                Lac
              </button>
              <button
                type="button"
                onClick={() => onTeleportPreset('apt_ext')}
                className="cursor-pointer rounded border border-[#e9eadf]/15 bg-[#151c27] px-2 py-1 text-left text-[11px] transition-colors hover:border-[#7cc4ff]/50"
              >
                Immeuble (Ext.)
              </button>
              <button
                type="button"
                onClick={() => onTeleportPreset('school_ext')}
                className="cursor-pointer rounded border border-[#e9eadf]/15 bg-[#151c27] px-2 py-1 text-left text-[11px] transition-colors hover:border-[#7cc4ff]/50"
              >
                Lycée (Ext.)
              </button>
              <button
                type="button"
                onClick={() => onTeleportPreset('apartment')}
                className="cursor-pointer rounded border border-[#e9eadf]/15 bg-[#151c27] px-2 py-1 text-left text-[11px] transition-colors hover:border-[#7cc4ff]/50"
              >
                Appartement
              </button>
              <button
                type="button"
                onClick={() => onTeleportPreset('classroom')}
                className="cursor-pointer rounded border border-[#e9eadf]/15 bg-[#151c27] px-2 py-1 text-left text-[11px] transition-colors hover:border-[#7cc4ff]/50"
              >
                Salle de classe
              </button>
              <button
                type="button"
                onClick={() => onTeleportPreset('claireHome')}
                className="cursor-pointer rounded border border-[#e9eadf]/15 bg-[#151c27] px-2 py-1 text-left text-[11px] transition-colors hover:border-[#7cc4ff]/50"
              >
                Chez Claire · 5 rue
              </button>
            </div>
          </div>
        </div>

        {/* Section Heure de la journée */}
        <div className="mb-3 space-y-2 border-b border-[#e9eadf]/10 pb-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-medium text-[#e9eadf]/90">
              <Clock className="h-3.5 w-3.5 text-[#e9a46b]" />
              <span>Heure du jour</span>
            </span>
            <span className="font-mono font-medium tabular-nums text-[#e9a46b]">{formatClock(worldTimeSec)}</span>
          </div>

          <input
            type="range"
            min={0}
            max={1439}
            step={5}
            value={totalMinutes}
            onChange={(e) => onSetTimeMinutes(Number(e.target.value))}
            onKeyDown={(e) => e.currentTarget.blur()}
            className="w-full cursor-pointer accent-[#e9a46b]"
          />

          <div className="grid grid-cols-3 gap-1">
            {TIME_PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => onSetTimeMinutes(p.min)}
                className="cursor-pointer rounded border border-[#e9eadf]/15 bg-[#151c27] px-1 py-1 text-center text-[10px] text-[#e9eadf]/80 transition-colors hover:border-[#e9a46b]/60 hover:text-[#e9eadf]"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between gap-1 pt-0.5">
            <button
              type="button"
              onClick={() => onChangeDev({ ...devState, timePaused: !devState.timePaused })}
              className={`flex cursor-pointer items-center gap-1 rounded border px-2 py-1 text-[10px] transition-colors ${
                devState.timePaused
                  ? 'border-[#e9a46b]/60 bg-[#2b2019] text-[#f2bc8e]'
                  : 'border-[#e9eadf]/15 bg-[#151c27] text-[#e9eadf]/80 hover:border-[#e9eadf]/35'
              }`}
            >
              {devState.timePaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
              <span>{devState.timePaused ? 'Figé' : 'Actif'}</span>
            </button>

            <div className="flex items-center gap-1">
              {SPEED_OPTIONS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => onChangeDev({ ...devState, timeScale: sp, timePaused: false })}
                  className={`cursor-pointer rounded border px-1.5 py-1 font-mono text-[10px] transition-colors ${
                    !devState.timePaused && devState.timeScale === sp
                      ? 'border-[#e9a46b]/60 bg-[#2b2019] text-[#e9a46b]'
                      : 'border-[#e9eadf]/15 bg-[#151c27] text-[#e9eadf]/70 hover:text-[#e9eadf]'
                  }`}
                >
                  ×{sp}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Section Saisons */}
        <div>
          <div className="mb-1.5 font-medium text-[#e9eadf]/90">Saison · Annecy</div>
          <div className="grid grid-cols-2 gap-1">
            {SEASONS.map((s) => {
              const active = season === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onSetSeason(s.id)}
                  className={`flex cursor-pointer items-center gap-1.5 rounded border px-2 py-1 text-[11px] transition-colors ${
                    active
                      ? 'border-[#a9cf8e]/65 bg-[#1c2d23] font-medium text-[#c8e6b4]'
                      : 'border-[#e9eadf]/15 bg-[#151c27] text-[#e9eadf]/80 hover:border-[#e9eadf]/35'
                  }`}
                >
                  {s.icon}
                  <span>{s.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
      {cityMapOpen && <CartographyDebugPanel onClose={() => setCityMapOpen(false)} />}
    </>
  );
};
