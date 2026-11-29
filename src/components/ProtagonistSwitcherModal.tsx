import React from 'react';
import { X } from 'lucide-react';
import { useModalA11y } from '../hooks/useModalA11y';
import { getSceneLabel, PROTAGONISTS } from '../simulation/storyData';
import type { CharacterPose, ProtagonistId } from '../types/game';

interface ProtagonistSwitcherModalProps {
  activeProtagonist: ProtagonistId;
  characters: Record<ProtagonistId, CharacterPose>;
  onSelect: (id: ProtagonistId) => void;
  onClose: () => void;
}

export const ProtagonistSwitcherModal: React.FC<ProtagonistSwitcherModalProps> = ({
  activeProtagonist,
  characters,
  onSelect,
  onClose,
}) => {
  const ref = useModalA11y<HTMLDivElement>();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#090d14]/88 p-4">
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Changer de protagoniste" className="w-[min(620px,94vw)] rounded-lg border border-[#e9eadf]/20 bg-[#121822] p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between border-b border-[#e9eadf]/12 pb-3">
          <div>
            <h2 className="font-serif text-2xl font-semibold text-[#f1f0e6]">Changer de point de vue</h2>
            <p className="mt-0.5 text-xs text-[#e9eadf]/65">
              Les trois parcours partagent la même horloge et les événements du soir.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="cursor-pointer rounded p-1 text-[#e9eadf]/65 transition-colors hover:text-[#e9eadf] focus-visible:outline-none"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-col gap-3">
          {(['karim', 'prof', 'pere'] as ProtagonistId[]).map((pid) => {
            const meta = PROTAGONISTS[pid];
            const pose = characters[pid];
            const isActive = pid === activeProtagonist;
            return (
              <button
                key={pid}
                type="button"
                onClick={() => onSelect(pid)}
                className={`flex w-full cursor-pointer flex-col justify-between gap-2 rounded-md border p-4 text-left transition-colors sm:flex-row sm:items-center ${
                  isActive
                    ? 'border-[#a9cf8e]/50 bg-[#1b2922]'
                    : 'border-[#e9eadf]/15 bg-[#161e29] hover:border-[#a9cf8e]/40 hover:bg-[#1c2633]'
                }`}
              >
                <div>
                  <div className="flex items-baseline gap-2">
                    <span className="font-serif text-xl font-semibold text-[#f1f0e6]">{meta.fullName}</span>
                    <span aria-hidden="true" className="text-[#e9eadf]/35">·</span>
                    <span className="text-xs text-[#e9a46b]">{meta.role}</span>
                  </div>
                  <p className="mt-1 text-xs text-[#e9eadf]/65">{getSceneLabel(pose.scene)}</p>
                </div>
                <span className="shrink-0 whitespace-nowrap text-xs font-medium text-[#a9cf8e]">
                  {isActive ? 'Personnage actuel' : 'Incarner'}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
