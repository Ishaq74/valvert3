import React, { useEffect, useState } from 'react';
import { Bell, BellOff, Calendar, FileText, MessageSquare, Phone, X } from 'lucide-react';
import { formatPhoneClock, PHONE_REPLY_OPTIONS, PROTAGONISTS } from '../simulation/storyData';
import type { ProtagonistId, ProtagonistPhoneState } from '../types/game';

interface SmartphoneOverlayProps {
  protagonist: ProtagonistId;
  worldTimeSec: number;
  phone: ProtagonistPhoneState;
  onReplySms: (messageId: string, optionIndex: number) => void;
  onToggleSilent: () => void;
  onClose: () => void;
}

type PhoneTab = 'messages' | 'calls' | 'agenda' | 'notes';

export const SmartphoneOverlay: React.FC<SmartphoneOverlayProps> = ({
  protagonist,
  worldTimeSec,
  phone,
  onReplySms,
  onToggleSilent,
  onClose,
}) => {
  const [tab, setTab] = useState<PhoneTab>('messages');
  const meta = PROTAGONISTS[protagonist];
  const pendingMsg = [...phone.messages].reverse().find((m) => m.replyKind && !m.repliedText);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (tab !== 'messages' || !pendingMsg) return;
      const idx =
        e.code === 'Digit1' || e.code === 'Numpad1'
          ? 0
          : e.code === 'Digit2' || e.code === 'Numpad2'
            ? 1
            : -1;
      if (idx >= 0) {
        onReplySms(pendingMsg.id, idx);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tab, pendingMsg, onReplySms]);

  const orderedMessages = [...phone.messages].reverse();

  return (
    <aside
      aria-label="Téléphone portable"
      className="fixed right-5 bottom-5 z-30 flex h-[min(600px,84vh)] w-[min(352px,92vw)] flex-col overflow-hidden rounded-[26px] border border-[#e9eadf]/25 bg-[#0f141c] shadow-2xl"
    >
      {/* Barre de statut smartphone */}
      <div className="flex items-center justify-between border-b border-[#e9eadf]/10 bg-[#0b0f15] px-5 py-2.5 text-[11px] text-[#e9eadf]/80">
        <span className="font-mono font-medium tabular-nums">{formatPhoneClock(worldTimeSec)}</span>
        <span className="truncate font-medium text-[#e9eadf]/65">{meta.firstName}</span>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleSilent}
            title={phone.silentMode ? 'Désactiver le mode silencieux' : 'Activer le mode silencieux'}
            className="flex cursor-pointer items-center gap-1 text-[#e9eadf]/75 transition-colors hover:text-[#e9a46b] focus-visible:outline-none"
          >
            {phone.silentMode ? <BellOff className="h-3.5 w-3.5 text-[#e9a46b]" /> : <Bell className="h-3.5 w-3.5" />}
          </button>
          <span className="font-mono tabular-nums text-[#e9eadf]/70">{phone.battery}%</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Ranger le téléphone"
            className="cursor-pointer rounded p-0.5 text-[#e9eadf]/60 transition-colors hover:text-[#e9eadf] focus-visible:outline-none"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Navigation des applications */}
      <nav className="grid grid-cols-4 border-b border-[#e9eadf]/10 bg-[#121923] px-2 py-1.5 text-xs">
        {[
          { id: 'messages' as const, label: 'SMS', icon: MessageSquare },
          { id: 'calls' as const, label: 'Appels', icon: Phone },
          { id: 'agenda' as const, label: 'Agenda', icon: Calendar },
          { id: 'notes' as const, label: 'Notes', icon: FileText },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex cursor-pointer flex-col items-center gap-1 rounded-md py-1.5 transition-colors focus-visible:outline-none ${
                active
                  ? 'bg-[#1d2836] text-[#a9cf8e]'
                  : 'text-[#e9eadf]/65 hover:text-[#e9eadf]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Corps de l'application */}
      <div className="vv-scroll flex-1 overflow-y-auto px-4 py-3.5">
        {tab === 'messages' && (
          <div className="flex flex-col gap-3">
            {orderedMessages.length === 0 ? (
              <p className="py-8 text-center text-sm text-[#e9eadf]/55">Aucun message pour l’instant.</p>
            ) : (
              orderedMessages.map((msg) => {
                const replyOpts = msg.replyKind && !msg.repliedText ? PHONE_REPLY_OPTIONS[msg.replyKind] : undefined;
                return (
                  <div
                    key={msg.id}
                    className={`rounded-lg border p-3 text-sm ${
                      msg.incoming
                        ? 'border-[#e9eadf]/12 bg-[#161e29]'
                        : 'ml-6 border-[#a9cf8e]/25 bg-[#1a2922]'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className={msg.incoming ? 'font-semibold text-[#a9cf8e]' : 'font-semibold text-[#e9a46b]'}>
                        {msg.from}
                      </span>
                      <span className="font-mono tabular-nums text-[#e9eadf]/50">{msg.time}</span>
                    </div>
                    <p className="leading-relaxed text-[#e9eadf]/90">{msg.text}</p>
                    {replyOpts && (
                      <div className="mt-2.5 flex flex-col gap-1.5 border-t border-[#e9eadf]/10 pt-2.5">
                        {replyOpts.map((opt, i) => (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => onReplySms(msg.id, i)}
                            className="cursor-pointer rounded border border-[#e9eadf]/20 bg-[#10161f] px-3 py-1.5 text-left text-xs text-[#e9eadf] transition-colors hover:border-[#a9cf8e] hover:bg-[#19232d] focus-visible:outline-none"
                          >
                            <span className="mr-1.5 font-mono text-[#a9cf8e]">{i + 1}.</span>
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === 'calls' && (
          <div className="flex flex-col divide-y divide-[#e9eadf]/10">
            {phone.calls.length === 0 ? (
              <p className="py-8 text-center text-sm text-[#e9eadf]/55">Aucun appel enregistré ce soir.</p>
            ) : (
              phone.calls.map((call) => (
                <div key={call.id} className="py-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-[#e9eadf]">{call.contactName}</span>
                    <span className="font-mono text-xs tabular-nums text-[#e9eadf]/55">{call.time}</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-[#e9eadf]/65">
                    <span>
                      {call.status === 'answered'
                        ? 'Appel reçu'
                        : call.status === 'refused'
                          ? 'Appel refusé'
                          : 'Appel manqué'}
                    </span>
                    {call.note && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{call.note}</span>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'agenda' && (
          <div className="flex flex-col divide-y divide-[#e9eadf]/10">
            {phone.agenda.map((item) => (
              <div key={item.id} className="py-3 text-sm">
                <div className="flex items-center justify-between text-xs text-[#e9a46b]">
                  <span className="font-mono tabular-nums">{item.time}</span>
                  <span className="text-[#e9eadf]/55">{item.place}</span>
                </div>
                <p className={`mt-1 ${item.done ? 'text-[#e9eadf]/50 line-through' : 'text-[#e9eadf]/90'}`}>
                  {item.title}
                </p>
              </div>
            ))}
          </div>
        )}

        {tab === 'notes' && (
          <div className="flex flex-col gap-3">
            {phone.notes.map((note) => (
              <div key={note.id} className="rounded-lg border border-[#e9eadf]/12 bg-[#161e29] p-3 text-sm">
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-medium text-[#e9a46b]">{note.title}</span>
                  <span className="text-[#e9eadf]/50">{note.time}</span>
                </div>
                <p className="leading-relaxed text-[#e9eadf]/85">{note.body}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Pied discret */}
      <div className="border-t border-[#e9eadf]/10 bg-[#0b0f15] px-4 py-2 text-center text-[11px] text-[#e9eadf]/55">
        Tab ou Échap pour ranger le téléphone
      </div>
    </aside>
  );
};
