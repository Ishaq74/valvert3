import React from 'react';
import { PhoneIncoming, PhoneOff } from 'lucide-react';
import { useModalA11y } from '../hooks/useModalA11y';
import type { IncomingCallState } from '../types/game';

interface IncomingCallModalProps {
  call: IncomingCallState;
  onResolve: (outcome: 'answered' | 'missed' | 'refused') => void;
}

export const IncomingCallModal: React.FC<IncomingCallModalProps> = ({ call, onResolve }) => {
  const ref = useModalA11y<HTMLDivElement>();
  return (
    <div ref={ref} role="dialog" aria-modal="true" aria-label={`Appel de ${call.callerName}`} className="fixed top-14 left-1/2 z-30 w-[min(380px,92vw)] -translate-x-1/2 rounded-lg border border-[#e9eadf]/25 bg-[#121822]/96 p-5 text-center shadow-2xl">
      <div className="mb-1 flex items-center justify-center gap-2 text-xs text-[#a9cf8e]">
        <PhoneIncoming className="h-3.5 w-3.5" />
        <span>{call.callerLabel}</span>
      </div>
      <h2 className="mb-4 font-serif text-2xl font-semibold text-[#f1f0e6]">{call.callerName}</h2>

      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => onResolve('answered')}
          className="flex w-full cursor-pointer items-center justify-between rounded border border-[#a9cf8e]/45 bg-[#203025] px-4 py-2 text-sm font-medium text-[#e9eadf] transition-colors hover:bg-[#294030] focus-visible:outline-none"
        >
          <span>1. Répondre</span>
          <PhoneIncoming className="h-4 w-4 text-[#a9cf8e]" />
        </button>
        <button
          type="button"
          onClick={() => onResolve('missed')}
          className="w-full cursor-pointer rounded border border-[#e9eadf]/20 bg-[#18202c] px-4 py-2 text-left text-sm text-[#e9eadf]/90 transition-colors hover:border-[#e9eadf]/45 focus-visible:outline-none"
        >
          2. Laisser sonner
        </button>
        <button
          type="button"
          onClick={() => onResolve('refused')}
          className="flex w-full cursor-pointer items-center justify-between rounded border border-[#e9a46b]/35 bg-[#2a1d1c] px-4 py-2 text-sm text-[#e9eadf]/90 transition-colors hover:bg-[#3a2523] focus-visible:outline-none"
        >
          <span>3. Refuser</span>
          <PhoneOff className="h-4 w-4 text-[#e9a46b]" />
        </button>
      </div>
    </div>
  );
};
