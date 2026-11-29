import React from 'react';
import { X } from 'lucide-react';
import { useModalA11y } from '../hooks/useModalA11y';
import type { ComfortSettings, GraphicsQuality } from '../types/game';

interface ComfortSettingsModalProps {
  settings: ComfortSettings;
  onChange: (next: ComfortSettings) => void;
  onClose: () => void;
}

export const ComfortSettingsModal: React.FC<ComfortSettingsModalProps> = ({
  settings,
  onChange,
  onClose,
}) => {
  const ref = useModalA11y<HTMLDivElement>();
  const update = <K extends keyof ComfortSettings>(key: K, value: ComfortSettings[K]) => {
    onChange({ ...settings, [key]: value });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#090d14]/88 p-4">
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Réglages de confort" className="vv-scroll max-h-[88vh] w-[min(580px,95vw)] overflow-y-auto rounded-lg border border-[#e9eadf]/20 bg-[#121822] p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between border-b border-[#e9eadf]/12 pb-3">
          <h2 className="font-serif text-2xl font-semibold text-[#f1f0e6]">Confort, caméra et audio</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer les réglages"
            className="cursor-pointer rounded p-1 text-[#e9eadf]/65 transition-colors hover:text-[#e9eadf] focus-visible:outline-none"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-col gap-5 text-sm">
          {/* Caméra & déplacements */}
          <section className="flex flex-col gap-3">
            <h3 className="text-xs font-semibold tracking-wide text-[#e9a46b]">Caméra et prise en main</h3>

            <label className="flex items-center justify-between gap-4">
              <span className="text-[#e9eadf]/85">Vue par défaut</span>
              <div className="flex items-center gap-1 rounded border border-[#e9eadf]/15 bg-[#0d121a] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => update('thirdPerson', false)}
                  className={`cursor-pointer rounded px-3 py-1 transition-colors ${
                    !settings.thirdPerson ? 'bg-[#212b38] text-[#e9eadf]' : 'text-[#e9eadf]/60'
                  }`}
                >
                  1re personne
                </button>
                <button
                  type="button"
                  onClick={() => update('thirdPerson', true)}
                  className={`cursor-pointer rounded px-3 py-1 transition-colors ${
                    settings.thirdPerson ? 'bg-[#212b38] text-[#e9eadf]' : 'text-[#e9eadf]/60'
                  }`}
                >
                  3e personne
                </button>
              </div>
            </label>

            <label className="flex flex-col gap-1.5">
              <div className="flex justify-between text-[#e9eadf]/85">
                <span>Sensibilité du regard</span>
                <span className="font-mono tabular-nums text-[#a9cf8e]">{settings.sensitivity.toFixed(1)}×</span>
              </div>
              <input
                type="range"
                min={0.3}
                max={2.4}
                step={0.1}
                value={settings.sensitivity}
                onChange={(e) => update('sensitivity', parseFloat(e.target.value))}
                className="accent-[#a9cf8e]"
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <div className="flex justify-between text-[#e9eadf]/85">
                <span>Champ de vision (FOV)</span>
                <span className="font-mono tabular-nums text-[#a9cf8e]">{settings.fov}°</span>
              </div>
              <input
                type="range"
                min={55}
                max={95}
                step={1}
                value={settings.fov}
                onChange={(e) => update('fov', parseInt(e.target.value, 10))}
                className="accent-[#a9cf8e]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between">
              <span className="text-[#e9eadf]/85">Inverser l’axe vertical (Y)</span>
              <input
                type="checkbox"
                checked={settings.invertY}
                onChange={(e) => update('invertY', e.target.checked)}
                className="h-4 w-4 accent-[#a9cf8e]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between">
              <span className="text-[#e9eadf]/85">Réduire le balancement de marche</span>
              <input
                type="checkbox"
                checked={settings.reducedMotion}
                onChange={(e) => update('reducedMotion', e.target.checked)}
                className="h-4 w-4 accent-[#a9cf8e]"
              />
            </label>
          </section>

          <hr className="border-[#e9eadf]/10" />

          {/* Sous-titres & accessibilité */}
          <section className="flex flex-col gap-3">
            <h3 className="text-xs font-semibold tracking-wide text-[#e9a46b]">Sous-titres</h3>
            <label className="flex cursor-pointer items-center justify-between">
              <span className="text-[#e9eadf]/85">Afficher les sous-titres narratifs</span>
              <input
                type="checkbox"
                checked={settings.subtitles}
                onChange={(e) => update('subtitles', e.target.checked)}
                className="h-4 w-4 accent-[#a9cf8e]"
              />
            </label>

            <div className="flex items-center justify-between">
              <span className="text-[#e9eadf]/85">Taille des sous-titres</span>
              <div className="flex items-center gap-1 rounded border border-[#e9eadf]/15 bg-[#0d121a] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => update('subtitleScale', 'normal')}
                  className={`cursor-pointer rounded px-3 py-1 transition-colors ${
                    settings.subtitleScale === 'normal' ? 'bg-[#212b38] text-[#e9eadf]' : 'text-[#e9eadf]/60'
                  }`}
                >
                  Standard
                </button>
                <button
                  type="button"
                  onClick={() => update('subtitleScale', 'large')}
                  className={`cursor-pointer rounded px-3 py-1 transition-colors ${
                    settings.subtitleScale === 'large' ? 'bg-[#212b38] text-[#e9eadf]' : 'text-[#e9eadf]/60'
                  }`}
                >
                  Agrandi
                </button>
              </div>
            </div>
          </section>

          <hr className="border-[#e9eadf]/10" />

          {/* Volumes audio */}
          <section className="flex flex-col gap-3">
            <h3 className="text-xs font-semibold tracking-wide text-[#e9a46b]">Audio</h3>
            {[
              { key: 'masterVolume' as const, label: 'Volume général' },
              { key: 'ambienceVolume' as const, label: 'Ambiance extérieure et pas' },
              { key: 'phoneVolume' as const, label: 'Sonneries et notifications' },
            ].map((row) => (
              <label key={row.key} className="flex flex-col gap-1">
                <div className="flex justify-between text-[#e9eadf]/85">
                  <span>{row.label}</span>
                  <span className="font-mono tabular-nums text-[#a9cf8e]">
                    {Math.round(settings[row.key] * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings[row.key]}
                  onChange={(e) => update(row.key, parseFloat(e.target.value))}
                  className="accent-[#a9cf8e]"
                />
              </label>
            ))}
          </section>

          <hr className="border-[#e9eadf]/10" />

          {/* Qualité graphique */}
          <section className="flex items-center justify-between">
            <span className="text-[#e9eadf]/85">Qualité graphique</span>
            <div className="flex items-center gap-1 rounded border border-[#e9eadf]/15 bg-[#0d121a] p-0.5 text-xs">
              {(
                [
                  ['low', 'Basse'],
                  ['medium', 'Moyenne'],
                  ['high', 'Haute'],
                ] as Array<[GraphicsQuality, string]>
              ).map(([q, label]) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => update('quality', q)}
                  className={`cursor-pointer rounded px-3 py-1 transition-colors ${
                    settings.quality === q ? 'bg-[#212b38] text-[#e9eadf]' : 'text-[#e9eadf]/60'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>
        </div>

        <div className="mt-6 flex justify-end border-t border-[#e9eadf]/12 pt-4">
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded border border-[#a9cf8e]/45 bg-[#1e2d24] px-5 py-2 text-sm font-medium text-[#e9eadf] transition-colors hover:bg-[#273c2f] focus-visible:outline-none"
          >
            Valider
          </button>
        </div>
      </div>
    </div>
  );
};
