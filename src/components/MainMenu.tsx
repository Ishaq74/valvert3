import React, { useRef, useState } from 'react';
import { Download, SlidersHorizontal, Trash2, Upload } from 'lucide-react';
import { formatClock, getSceneLabel, PROTAGONISTS } from '../simulation/storyData';
import type { ProtagonistId, SaveSlotSummary } from '../types/game';

interface MainMenuProps {
  hasActiveSession: boolean;
  activeProtagonist: ProtagonistId;
  worldTimeSec: number;
  slots: Array<{ slotId: string; summary: SaveSlotSummary | null; issue: string | null }>;
  onResume: () => void;
  onNewGame: () => void;
  onSwitchProtagonist: (id: ProtagonistId) => void;
  onSaveSlot: (slotId: string) => void;
  onLoadSlot: (slotId: string) => void;
  onDeleteSlot: (slotId: string) => void;
  onExportJson: () => void;
  onImportJson: (text: string) => string | null;
  onOpenSettings: () => void;
}

export const MainMenu: React.FC<MainMenuProps> = ({
  hasActiveSession,
  activeProtagonist,
  worldTimeSec,
  slots,
  onResume,
  onNewGame,
  onSwitchProtagonist,
  onSaveSlot,
  onLoadSlot,
  onDeleteSlot,
  onExportJson,
  onImportJson,
  onOpenSettings,
}) => {
  const [section, setSection] = useState<'main' | 'saves' | 'characters'>('main');
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const err = onImportJson(text);
    setImportError(err);
    e.target.value = '';
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#090d14]/88 p-4">
      <div className="vv-scroll max-h-[90vh] w-[min(760px,95vw)] overflow-y-auto rounded-lg border border-[#e9eadf]/18 bg-[#111721] p-7 shadow-2xl">
        {/* En-tête */}
        <div className="mb-6 flex flex-wrap items-baseline justify-between gap-4 border-b border-[#e9eadf]/12 pb-4">
          <div>
            <h1 className="font-serif text-4xl font-semibold tracking-tight text-[#f1f0e6]">Val Vert II</h1>
            <p className="mt-1 text-sm text-[#e9eadf]/70">
              Seynod, agglomération annécienne · Simulation narrative du quotidien
            </p>
          </div>
          {hasActiveSession && (
            <div className="text-right text-xs text-[#e9eadf]/70">
              <span className="font-mono font-medium tabular-nums text-[#e9a46b]">
                {formatClock(worldTimeSec)}
              </span>
              <span aria-hidden="true" className="mx-1.5">·</span>
              <span>{PROTAGONISTS[activeProtagonist].firstName}</span>
            </div>
          )}
        </div>

        {/* Navigation interne du menu */}
        <div className="mb-6 flex flex-wrap items-center gap-2 border-b border-[#e9eadf]/10 pb-3 text-sm">
          <button
            type="button"
            onClick={() => setSection('main')}
            className={`cursor-pointer whitespace-nowrap rounded px-3.5 py-1.5 transition-colors ${
              section === 'main' ? 'bg-[#1d2734] text-[#a9cf8e]' : 'text-[#e9eadf]/70 hover:text-[#e9eadf]'
            }`}
          >
            Partie
          </button>
          <button
            type="button"
            onClick={() => setSection('characters')}
            className={`cursor-pointer whitespace-nowrap rounded px-3.5 py-1.5 transition-colors ${
              section === 'characters' ? 'bg-[#1d2734] text-[#a9cf8e]' : 'text-[#e9eadf]/70 hover:text-[#e9eadf]'
            }`}
          >
            Trois parcours
          </button>
          <button
            type="button"
            onClick={() => setSection('saves')}
            className={`cursor-pointer whitespace-nowrap rounded px-3.5 py-1.5 transition-colors ${
              section === 'saves' ? 'bg-[#1d2734] text-[#a9cf8e]' : 'text-[#e9eadf]/70 hover:text-[#e9eadf]'
            }`}
          >
            Sauvegardes & transfert
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="ml-auto flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-3 py-1.5 text-[#e9eadf]/80 transition-colors hover:bg-[#1a222e] hover:text-[#e9eadf]"
          >
            <SlidersHorizontal className="h-4 w-4" />
            <span>Confort & audio</span>
          </button>
        </div>

        {/* Onglet principal */}
        {section === 'main' && (
          <div className="flex flex-col gap-6">
            <p className="font-serif text-lg leading-relaxed text-[#e9eadf]/85">
              Trois quotidiens traversent le bois du Val Vert, l’appartement familial et la salle de classe à la tombée du soir. Les habitants suivent leurs habitudes et ne savent que ce qu’ils ont observé ou appris.
            </p>

            <div className="flex flex-col gap-2.5">
              {hasActiveSession && (
                <button
                  type="button"
                  onClick={onResume}
                  className="w-full cursor-pointer rounded border border-[#a9cf8e]/50 bg-[#1e2d24] px-4 py-3 text-left text-sm font-medium text-[#f1f0e6] transition-colors hover:bg-[#263a2e] focus-visible:outline-none"
                >
                  Reprendre la session ({PROTAGONISTS[activeProtagonist].firstName} · {formatClock(worldTimeSec)})
                </button>
              )}

              <button
                type="button"
                onClick={onNewGame}
                className="w-full cursor-pointer rounded border border-[#e9eadf]/20 bg-[#171f2b] px-4 py-2.5 text-left text-sm text-[#e9eadf] transition-colors hover:border-[#a9cf8e]/60 hover:bg-[#1e2836] focus-visible:outline-none"
              >
                {hasActiveSession ? 'Recommencer depuis 18 h 50' : 'Commencer à 18 h 50 (Karim)'}
              </button>
            </div>

            {/* Rappel discret des commandes */}
            <div className="border-t border-[#e9eadf]/10 pt-4 text-xs leading-relaxed text-[#e9eadf]/65">
              <p>
                <span className="font-medium text-[#e9eadf]/85">Clavier & souris :</span> W A S D / Z Q S D ou flèches pour marcher · Maj courir · C s’accroupir · Souris (ou clic maintenu) regarder · E interagir · Tab téléphone · V vue 1re/3e personne · P changer de personnage · Échap menu.
              </p>
              <p className="mt-1">
                <span className="font-medium text-[#e9eadf]/85">Manette :</span> Stick gauche déplacer · Stick droit regarder · LB/LT courir · A interagir · B s’accroupir/se lever · X téléphone · Y vue 1re/3e personne.
              </p>
            </div>
          </div>
        )}

        {/* Onglet des 3 personnages */}
        {section === 'characters' && (
          <div className="flex flex-col gap-3">
            <p className="mb-1 text-sm text-[#e9eadf]/75">
              Basculer vers un autre personnage conserve l’horloge et les événements du monde, sans téléporter ses connaissances.
            </p>
            {(['karim', 'prof', 'pere'] as ProtagonistId[]).map((pid) => {
              const p = PROTAGONISTS[pid];
              const isCurrent = pid === activeProtagonist;
              return (
                <div
                  key={pid}
                  className="flex flex-col justify-between gap-3 rounded-md border border-[#e9eadf]/15 bg-[#161e29] p-4 sm:flex-row sm:items-center"
                >
                  <div>
                    <div className="flex items-baseline gap-2">
                      <span className="font-serif text-xl font-semibold text-[#f1f0e6]">{p.fullName}</span>
                      <span aria-hidden="true" className="text-[#e9eadf]/35">·</span>
                      <span className="text-xs text-[#e9a46b]">{p.role}</span>
                    </div>
                    <p className="mt-1 text-sm text-[#e9eadf]/75">{p.summary}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSwitchProtagonist(pid)}
                    className={`shrink-0 cursor-pointer whitespace-nowrap rounded border px-4 py-2 text-xs font-medium transition-colors ${
                      isCurrent
                        ? 'border-[#a9cf8e]/45 bg-[#1e2d24] text-[#a9cf8e]'
                        : 'border-[#e9eadf]/25 bg-[#111721] text-[#e9eadf] hover:border-[#a9cf8e]'
                    }`}
                  >
                    {isCurrent ? 'Incarner / Reprendre' : `Passer à ${p.firstName}`}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Onglet sauvegardes multi-emplacements + import/export */}
        {section === 'saves' && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-[#e9eadf]/75">
                Emplacements locaux et transfert de fichier JSON.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onExportJson}
                  className="flex cursor-pointer items-center gap-1.5 rounded border border-[#e9eadf]/20 bg-[#171f2b] px-3 py-1.5 text-xs text-[#e9eadf] transition-colors hover:border-[#a9cf8e]"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Exporter JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex cursor-pointer items-center gap-1.5 rounded border border-[#e9eadf]/20 bg-[#171f2b] px-3 py-1.5 text-xs text-[#e9eadf] transition-colors hover:border-[#a9cf8e]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Importer JSON</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={handleImportFile}
                  className="hidden"
                />
              </div>
            </div>

            {importError && (
              <p className="rounded border border-[#e9a46b]/40 bg-[#2a1d1c] px-3 py-2 text-xs text-[#f2c39d]">
                {importError}
              </p>
            )}

            <div className="flex flex-col divide-y divide-[#e9eadf]/10 rounded-md border border-[#e9eadf]/15 bg-[#151d28]">
              {slots.map(({ slotId, summary, issue }) => {
                const title =
                  slotId === 'auto'
                    ? 'Sauvegarde automatique'
                    : `Emplacement ${slotId.replace('slot-', '')}`;
                return (
                  <div key={slotId} className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-sm">
                    <div>
                      <div className="font-medium text-[#f1f0e6]">{title}</div>
                      {summary ? (
                        <div className="mt-0.5 text-xs text-[#e9eadf]/65">
                          <span>{PROTAGONISTS[summary.protagonist].firstName}</span>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          <span className="font-mono tabular-nums text-[#e9a46b]">
                            {formatClock(summary.worldTimeSec)}
                          </span>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          <span>{getSceneLabel(summary.scene)}</span>
                        </div>
                      ) : issue ? (
                        <div className="mt-0.5 max-w-xs text-xs text-[#e9a46b]">{issue}</div>
                      ) : (
                        <div className="mt-0.5 text-xs text-[#e9eadf]/45">Emplacement vide</div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      {slotId !== 'auto' && hasActiveSession && !issue && (
                        <button
                          type="button"
                          onClick={() => onSaveSlot(slotId)}
                          className="cursor-pointer rounded border border-[#e9eadf]/20 bg-[#10161f] px-3 py-1.5 text-[#e9eadf] transition-colors hover:border-[#a9cf8e]"
                        >
                          Enregistrer
                        </button>
                      )}
                      {summary && (
                        <>
                          <button
                            type="button"
                            onClick={() => onLoadSlot(slotId)}
                            className="cursor-pointer rounded border border-[#a9cf8e]/40 bg-[#1e2d24] px-3 py-1.5 text-[#e9eadf] transition-colors hover:bg-[#273c2f]"
                          >
                            Charger
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteSlot(slotId)}
                            aria-label={`Supprimer ${title}`}
                            className="cursor-pointer rounded border border-[#e9eadf]/15 p-1.5 text-[#e9eadf]/55 transition-colors hover:border-[#e9a46b]/50 hover:text-[#e9a46b]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
