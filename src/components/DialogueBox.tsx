import React from 'react';
import { useModalA11y } from '../hooks/useModalA11y';
import type { ActiveDialogue } from '../types/game';

interface DialogueBoxProps {
  dialogue: ActiveDialogue;
  onSelectChoice: (index: number) => void;
}

export const DialogueBox: React.FC<DialogueBoxProps> = ({ dialogue, onSelectChoice }) => {
  const ref = useModalA11y<HTMLDivElement>();
  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label={`Dialogue avec ${dialogue.speaker}`} className="fixed bottom-6 left-1/2 z-20 w-[min(640px,92vw)] -translate-x-1/2 rounded-md border border-[#e9eadf]/20 bg-[#10161f]/95 p-5 shadow-2xl">
      <div className="mb-2 flex items-baseline gap-2 text-xs tracking-wide">
        <span className="font-semibold text-[#e9a46b]">{dialogue.speaker}</span>
        {dialogue.speakerRole && (
          <>
            <span aria-hidden="true" className="text-[#e9eadf]/35">·</span>
            <span className="text-[#e9eadf]/65">{dialogue.speakerRole}</span>
          </>
        )}
      </div>

      <p className="mb-4 font-serif text-xl leading-relaxed text-[#f1f0e6]">
        {dialogue.text}
      </p>

      <div className="flex flex-col gap-2">
        {dialogue.choices.map((choice, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => onSelectChoice(idx)}
            className="flex w-full cursor-pointer items-baseline gap-2.5 rounded border border-[#e9eadf]/20 bg-[#171f2b] px-3.5 py-2.5 text-left text-sm text-[#e9eadf] transition-colors hover:border-[#a9cf8e] hover:bg-[#1f2936] focus-visible:border-[#a9cf8e] focus-visible:outline-none"
          >
            <span className="font-mono text-xs tabular-nums text-[#a9cf8e]">{idx + 1}.</span>
            <span>{choice.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
