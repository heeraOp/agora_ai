import { Volume2 } from 'lucide-react';
import type { AgentDisplayStatus, DebateMessage } from '../types/debate';

// Props for an individual debater card (either Affirmative or Negative).
// Using the union type `'affirmative' | 'negative'` prevents passing 'judge' to AgentCard.
interface AgentCardProps {
  side: 'affirmative' | 'negative';
  name: string;
  role: string;
  status: AgentDisplayStatus;
  messages: DebateMessage[];
  speechSupported: boolean;
  isMuted: boolean;
  onReplay: (message: DebateMessage) => void;
}

// TypeScript `Record<AgentDisplayStatus, string>` guarantees all 3 union values
// ('idle' | 'thinking' | 'speaking') have a human-readable label.
const STATUS_LABEL: Record<AgentDisplayStatus, string> = {
  idle: 'Idle',
  thinking: 'Thinking...',
  speaking: 'Speaking',
};

/**
 * Displays an individual debater card (Affirmative or Negative) with their
 * current status, speaking indicator, latest arguments, and speech replay button.
 */
export function AgentCard({
  side,
  name,
  role,
  status,
  messages,
  speechSupported,
  isMuted,
  onReplay,
}: AgentCardProps) {
  const isAffirmative = side === 'affirmative';
  // Nullish coalescing (`??`): safely falls back to `null` when `messages` is empty
  const latestMessage = messages[messages.length - 1] ?? null;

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

  return (
    <section
      className={`flex flex-col rounded-lg border bg-white p-5 transition-colors ${activeBorder}`}
    >
      {/* Card Header: Agent Name, Pro/Con Badge, Role, and Live Status */}
      <div className="flex items-start justify-between gap-2 border-b border-gray-100 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-gray-900">{name}</h2>
            <span
              className={`rounded border px-1.5 py-0.5 text-[11px] font-medium ${accentBadge}`}
            >
              {isAffirmative ? 'Pro' : 'Con'}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-gray-500">{role}</p>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusStyle}`}
        >
          {/* Small dot indicator shown while the agent is speaking */}
          {status === 'speaking' && (
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isAffirmative ? 'bg-emerald-600' : 'bg-rose-600'
              }`}
            />
          )}
          {STATUS_LABEL[status]}
        </span>
      </div>

      {/* Latest Argument Body */}
      <div className="mt-4 flex-1">
        {latestMessage ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-gray-500">
              <span>Round {latestMessage.round} — Latest Argument</span>
              {speechSupported && (
                <button
                  type="button"
                  onClick={() => onReplay(latestMessage)}
                  disabled={isMuted}
                  className="inline-flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-0.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                  title={isMuted ? 'Unmute to replay speech' : 'Replay argument'}
                >
                  <Volume2 className="h-3 w-3" />
                  <span>Replay</span>
                </button>
              )}
            </div>
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-gray-800">
              {latestMessage.content}
            </p>
          </div>
        ) : (
          <p className="py-6 text-center text-sm text-gray-400">
            Waiting for opening statement...
          </p>
        )}
      </div>

      {/* Argument Count Footer */}
      {messages.length > 0 && (
        <div className="mt-4 border-t border-gray-100 pt-2.5 text-xs text-gray-400">
          {messages.length} {messages.length === 1 ? 'turn' : 'turns'} delivered
        </div>
      )}
    </section>
  );
}
