import { useState } from 'react';
import {
  ChevronDown,
  ExternalLink,
  Pause,
  Play,
  Volume2,
} from 'lucide-react';
import type { AgentDisplayStatus, DebateMessage } from '../types/debate';
import { AgentAvatar } from './AgentAvatar';

// Props for an individual debater card (either Affirmative or Negative).
// Using the union type `'affirmative' | 'negative'` prevents passing 'judge' to AgentCard.
interface AgentCardProps {
  side: 'affirmative' | 'negative';
  name: string;
  role: string;
  status: AgentDisplayStatus;
  totalRounds: number;
  messages: DebateMessage[];
  speechSupported: boolean;
  isMuted: boolean;
  speakingMessageId: string | null;
  isPaused: boolean;
  onReplay: (message: DebateMessage) => void;
  onTogglePlayPause: (message: DebateMessage) => void;
}

// TypeScript `Record<AgentDisplayStatus, string>` guarantees all 3 union values
// ('idle' | 'thinking' | 'speaking') have a human-readable label.
const STATUS_LABEL: Record<AgentDisplayStatus, string> = {
  idle: 'Idle',
  thinking: 'Thinking',
  speaking: 'Speaking',
};

/**
 * Splits an argument into a bold serif lead quote (first paragraph or first 1–2 sentences)
 * and the remaining body text for editorial newspaper-style readability.
 */
function splitLeadQuote(text: string): { lead: string; rest: string } {
  const trimmed = text.trim();
  const paraBreak = trimmed.indexOf('\n\n');
  if (paraBreak > 0 && paraBreak <= 260) {
    return {
      lead: trimmed.slice(0, paraBreak).trim(),
      rest: trimmed.slice(paraBreak + 2).trim(),
    };
  }

  // Otherwise split after the first 1–2 sentences (up to ~240 chars)
  const sentenceMatch = trimmed.match(/^(.{40,240}?[.!?])(\s+|$)([\s\S]*)$/);
  if (sentenceMatch) {
    return {
      lead: sentenceMatch[1].trim(),
      rest: sentenceMatch[3].trim(),
    };
  }

  return { lead: trimmed, rest: '' };
}

/**
 * Displays an individual debater card (Affirmative or Negative) in an editorial
 * white-on-parchment layout with square-rounded avatar, serif lead quote,
 * cited sources box, Replay/Listen buttons, and X / N round counter.
 */
export function AgentCard({
  side,
  name,
  role,
  status,
  totalRounds,
  messages,
  speechSupported,
  isMuted,
  speakingMessageId,
  isPaused,
  onReplay,
  onTogglePlayPause,
}: AgentCardProps) {
  const isAffirmative = side === 'affirmative';
  // Nullish coalescing (`??`): safely falls back to `null` when `messages` is empty
  const latestMessage = messages[messages.length - 1] ?? null;
  const sources = latestMessage?.sources ?? [];
  const [sourcesOpen, setSourcesOpen] = useState(true);

  const badgeStyle = isAffirmative
    ? 'border-[#5a7d65] bg-[#4e6e58] text-white'
    : 'border-[#9c4c47] bg-[#8f423d] text-white';

  const statusStyle =
    status === 'speaking'
      ? isAffirmative
        ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
        : 'border-rose-300 bg-rose-50 text-rose-900'
      : status === 'thinking'
        ? 'border-amber-300 bg-amber-50 text-amber-900'
        : 'border-[#d6d3cd] bg-[#f8f7f4] text-gray-700';

  const activeBorder =
    status === 'speaking'
      ? isAffirmative
        ? 'border-emerald-400'
        : 'border-rose-400'
      : 'border-[#d6d3cd]';

  const currentRoundDisplay = latestMessage?.round ?? 0;
  const displayTitle = isAffirmative ? 'Affirmative (Pro)' : 'Negative (Con)';
  const { lead, rest } = latestMessage
    ? splitLeadQuote(latestMessage.content)
    : { lead: '', rest: '' };

  return (
    <section
      className={`flex min-w-0 flex-col rounded-sm border bg-white p-5 transition-colors ${activeBorder}`}
    >
      {/* Card Header: Square-Rounded Avatar, Serif Title, Pro/Con Badge, Role, and Rectangular Status Pill */}
      <div className="flex items-start justify-between gap-3 border-b border-[#e5e2dc] pb-4">
        <div className="flex items-center gap-3 min-w-0">
          <AgentAvatar agent={side} alt={name} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-serif text-base font-bold text-gray-900">
                {displayTitle}
              </h2>
              <span
                className={`rounded-sm border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${badgeStyle}`}
              >
                {isAffirmative ? 'Pro' : 'Con'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-gray-600">{role}</p>
          </div>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-sm border px-2.5 py-0.5 text-xs font-medium ${statusStyle}`}
        >
          {status === 'speaking' && (
            <span className="inline-flex items-end gap-0.5" aria-hidden="true">
              <span
                className={`h-2.5 w-0.5 animate-pulse rounded-full ${
                  isAffirmative ? 'bg-emerald-700' : 'bg-rose-700'
                }`}
              />
              <span
                className={`h-3 w-0.5 animate-pulse rounded-full ${
                  isAffirmative ? 'bg-emerald-700' : 'bg-rose-700'
                }`}
              />
              <span
                className={`h-2 w-0.5 animate-pulse rounded-full ${
                  isAffirmative ? 'bg-emerald-700' : 'bg-rose-700'
                }`}
              />
            </span>
          )}
          {STATUS_LABEL[status]}
        </span>
      </div>

      {/* Latest Argument / Response Body */}
      <div className="mt-4 min-w-0 flex-1">
        {status === 'thinking' ? (
          <div className="space-y-2">
            <div className="text-[11px] font-semibold tracking-wider uppercase text-amber-800">
              {isAffirmative
                ? `ROUND ${currentRoundDisplay + 1} — ARGUMENT`
                : `ROUND ${currentRoundDisplay + 1} — RESPONSE`}
            </div>
            <p className="text-sm italic text-gray-500">
              {isAffirmative
                ? 'Formulating argument...'
                : 'Generating counterargument...'}
            </p>
          </div>
        ) : latestMessage ? (
          <div className="space-y-3">
            {/* Round Subheader */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold tracking-wider uppercase text-gray-600">
                ROUND {latestMessage.round} —{' '}
                {isAffirmative ? 'ARGUMENT' : 'RESPONSE'}
              </span>
            </div>

            {/* Bold Serif Lead Quote */}
            <p className="font-serif text-[15px] font-bold leading-snug [overflow-wrap:anywhere] text-gray-900">
              {lead}
            </p>

            {/* Remaining Argument Paragraphs */}
            {rest && (
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-relaxed text-gray-800">
                {rest}
              </p>
            )}
          </div>
        ) : (
          <p className="py-8 text-center text-sm text-gray-400">
            {isAffirmative
              ? 'Waiting for opening argument...'
              : 'Waiting for response...'}
          </p>
        )}
      </div>

      {/* Bordered Cited Sources Box */}
      {sourcesOpen && sources.length > 0 && (
        <div className="mt-4 rounded-sm border border-[#d6d3cd] bg-[#faf9f7] p-3">
          <div className="mb-2 text-[11px] font-semibold tracking-wider uppercase text-gray-700">
            CITED SOURCES ({sources.length})
          </div>
          <ul className="space-y-1.5">
            {sources.map((src, idx) => (
              <li key={`${src.url}-${idx}`} className="text-xs">
                <a
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-gray-800 hover:text-blue-700 hover:underline"
                >
                  <span className="line-clamp-1 [overflow-wrap:anywhere]">
                    [{idx + 1}] {src.title || src.url}
                  </span>
                  <ExternalLink className="h-3 w-3 shrink-0 text-gray-500" />
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Bottom Action Row: Play/Pause, Listen, Sources (N) toggle, and X / N Round Counter */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#e5e2dc] pt-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {speechSupported && latestMessage && (() => {
            const isSpeakingThis = speakingMessageId === latestMessage.id;
            const showPause = isSpeakingThis && !isPaused;
            return (
              <>
                <button
                  type="button"
                  onClick={() => onTogglePlayPause(latestMessage)}
                  disabled={isMuted}
                  className="inline-flex items-center gap-1 rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-1 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                  title={
                    isMuted
                      ? 'Unmute to control speech'
                      : showPause
                        ? 'Pause speech'
                        : isSpeakingThis && isPaused
                          ? 'Resume speech'
                          : 'Play argument'
                  }
                >
                  {showPause ? (
                    <>
                      <Pause className="h-3 w-3 fill-current" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3 w-3 fill-current" />
                      <span>Play</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => onReplay(latestMessage)}
                  disabled={isMuted}
                  className="inline-flex items-center gap-1 rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-1 text-xs font-medium text-gray-800 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                  title={isMuted ? 'Unmute to listen' : 'Listen from beginning'}
                >
                  <Volume2 className="h-3 w-3" />
                  <span>Listen</span>
                </button>
              </>
            );
          })()}

          {sources.length > 0 && (
            <button
              type="button"
              onClick={() => setSourcesOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-1 text-xs font-medium text-gray-800 hover:bg-gray-50"
              aria-expanded={sourcesOpen}
            >
              <span>Sources ({sources.length})</span>
              <ChevronDown
                className={`h-3 w-3 transition-transform ${
                  sourcesOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
          )}
        </div>

        <span className="text-xs font-medium text-gray-500">
          {currentRoundDisplay} / {totalRounds}
        </span>
      </div>
    </section>
  );
}
