import { useState } from 'react';
import { ChevronDown, ExternalLink, Play, Volume2 } from 'lucide-react';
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
  onReplay: (message: DebateMessage) => void;
}

// TypeScript `Record<AgentDisplayStatus, string>` guarantees all 3 union values
// ('idle' | 'thinking' | 'speaking') have a human-readable label.
const STATUS_LABEL: Record<AgentDisplayStatus, string> = {
  idle: 'Idle',
  thinking: 'Thinking',
  speaking: 'Speaking',
};

/**
 * Displays an individual debater card (Affirmative or Negative) with circular avatar,
 * status pill (with animated bars when speaking), latest argument/response box,
 * Replay/Listen buttons, expandable Sources dropdown, and X / N round counter.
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
  onReplay,
}: AgentCardProps) {
  const isAffirmative = side === 'affirmative';
  // Nullish coalescing (`??`): safely falls back to `null` when `messages` is empty
  const latestMessage = messages[messages.length - 1] ?? null;
  const sources = latestMessage?.sources ?? [];
  const [sourcesOpen, setSourcesOpen] = useState(false);

  // Subtle emerald accent for Affirmative (Pro) and rose accent for Negative (Con)
  const accentBadge = isAffirmative
    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
    : 'border-rose-200 bg-rose-50 text-rose-700';

  // Style the status pill based on whether the agent is speaking, thinking, or idle
  const statusStyle =
    status === 'speaking'
      ? isAffirmative
        ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
        : 'border-rose-300 bg-rose-50 text-rose-800'
      : status === 'thinking'
        ? 'border-amber-200 bg-amber-50 text-amber-800'
        : 'border-gray-200 bg-gray-50 text-gray-600';

  // Highlight the card border when this agent is actively speaking
  const activeBorder =
    status === 'speaking'
      ? isAffirmative
        ? 'border-emerald-300'
        : 'border-rose-300'
      : 'border-gray-200';

  const currentRoundDisplay = latestMessage?.round ?? 0;

  return (
    <section
      className={`flex min-w-0 flex-col rounded-xl border bg-white p-5 transition-colors ${activeBorder}`}
    >
      {/* Card Header: Avatar, Name, Pro/Con Badge, Role, and Live Status Pill */}
      <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-4">
        <div className="flex items-center gap-3">
          <AgentAvatar agent={side} alt={name} />
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-gray-900">{name}</h2>
              <span
                className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${accentBadge}`}
              >
                {isAffirmative ? 'Pro' : 'Con'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-gray-500">{role}</p>
          </div>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusStyle}`}
        >
          {/* Animated equalizer bars shown while the agent is speaking */}
          {status === 'speaking' && (
            <span className="inline-flex items-end gap-0.5" aria-hidden="true">
              <span
                className={`h-2.5 w-0.5 animate-pulse rounded-full ${
                  isAffirmative ? 'bg-emerald-600' : 'bg-rose-600'
                }`}
              />
              <span
                className={`h-3 w-0.5 animate-pulse rounded-full ${
                  isAffirmative ? 'bg-emerald-600' : 'bg-rose-600'
                }`}
              />
              <span
                className={`h-2 w-0.5 animate-pulse rounded-full ${
                  isAffirmative ? 'bg-emerald-600' : 'bg-rose-600'
                }`}
              />
            </span>
          )}
          {STATUS_LABEL[status]}
        </span>
      </div>

      {/* Latest Argument / Response Box */}
      <div className="mt-4 min-w-0 flex-1 rounded-lg border border-gray-100 bg-gray-50/60 p-3.5">
        {status === 'thinking' ? (
          <div className="space-y-2">
            <div className="text-xs font-medium text-amber-700">
              {isAffirmative
                ? `Round ${currentRoundDisplay + 1} – Argument`
                : `Round ${currentRoundDisplay + 1} – Response`}
            </div>
            <p className="text-sm italic text-gray-500">
              {isAffirmative
                ? 'Formulating argument...'
                : 'Generating counterargument...'}
            </p>
          </div>
        ) : latestMessage ? (
          <div className="space-y-2">
            <div className="text-xs font-medium text-gray-500">
              Round {latestMessage.round} –{' '}
              {isAffirmative ? 'Argument' : 'Response'}
            </div>
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-relaxed text-gray-800">
              {latestMessage.content}
            </p>
          </div>
        ) : (
          <p className="py-6 text-center text-sm text-gray-400">
            {isAffirmative
              ? 'Waiting for opening argument...'
              : 'Waiting for response...'}
          </p>
        )}
      </div>

      {/* Expandable Sources List (shown when user clicks Sources (N) dropdown) */}
      {sourcesOpen && sources.length > 0 && (
        <div className="mt-3 rounded-lg border border-gray-200 bg-white p-3">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
            Cited Sources ({sources.length})
          </div>
          <ul className="space-y-2">
            {sources.map((src, idx) => (
              <li key={`${src.url}-${idx}`} className="text-xs">
                <a
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline"
                >
                  <span className="line-clamp-1">{src.title || src.url}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
                {src.snippet && (
                  <p className="mt-0.5 line-clamp-2 text-[11px] text-gray-500">
                    {src.snippet}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Bottom Action Row: Replay, Listen, Sources (N) dropdown, and X / N Round Counter */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {speechSupported && latestMessage && (
            <>
              <button
                type="button"
                onClick={() => onReplay(latestMessage)}
                disabled={isMuted}
                className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                title={isMuted ? 'Unmute to replay speech' : 'Replay argument'}
              >
                <Play className="h-3 w-3 fill-current" />
                <span>Replay</span>
              </button>

              <button
                type="button"
                onClick={() => onReplay(latestMessage)}
                disabled={isMuted}
                className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                title={isMuted ? 'Unmute to listen' : 'Listen to argument'}
              >
                <Volume2 className="h-3 w-3" />
                <span>Listen</span>
              </button>
            </>
          )}

          {sources.length > 0 && (
            <button
              type="button"
              onClick={() => setSourcesOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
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

        <span className="text-xs font-medium text-gray-400">
          {currentRoundDisplay} / {totalRounds}
        </span>
      </div>
    </section>
  );
}
