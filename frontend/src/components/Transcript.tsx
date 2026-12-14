import { Volume2 } from 'lucide-react';
import type { DebateMessage } from '../types/debate';

// Props for the chronological debate transcript section
interface TranscriptProps {
  messages: DebateMessage[];
  speakingMessageId: string | null;
  speechSupported: boolean;
  isMuted: boolean;
  onReplay: (message: DebateMessage) => void;
}

/**
 * Chronological live transcript of all debate turns with round badges
 * and per-message speech replay controls.
 */
export function Transcript({
  messages,
  speakingMessageId,
  speechSupported,
  isMuted,
  onReplay,
}: TranscriptProps) {
  return (
    <section className="rounded-lg border border-gray-200 bg-white">
      {/* Transcript Header */}
      <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3.5">
        <h2 className="text-sm font-semibold text-gray-900">
          Debate Transcript
        </h2>
        <span className="text-xs text-gray-500">
          {messages.length} {messages.length === 1 ? 'message' : 'messages'}
        </span>
      </div>

      {/* Empty state before any turns have been delivered */}
      {messages.length === 0 ? (
        <div className="px-5 py-10 text-center text-sm text-gray-400">
          Enter a topic and click Start Debate to begin.
        </div>
      ) : (
        <div className="divide-y divide-gray-100">
          {/* `.map()` renders one <article> per message; `key={msg.id}` helps React track list items efficiently */}
          {messages.map((msg) => {
            const isAffirmative = msg.agent === 'affirmative';
            // Highlight the row if this exact message is currently being spoken aloud
            const isSpeakingThis = speakingMessageId === msg.id;

            return (
              <article
                key={msg.id}
                className={`px-5 py-4 transition-colors ${
                  isSpeakingThis ? 'bg-gray-50' : 'bg-white'
                }`}
              >
                {/* Turn Metadata Row: Agent badge, round number, speaking label, timestamp, and replay */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded border px-2 py-0.5 text-xs font-medium ${
                        isAffirmative
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-rose-200 bg-rose-50 text-rose-700'
                      }`}
                    >
                      {msg.agent_name}
                    </span>
                    <span className="text-xs text-gray-500">
                      Round {msg.round}
                    </span>
                    {isSpeakingThis && (
                      <span className="text-xs font-medium text-gray-700">
                        • Speaking
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    {/* `new Date(...).toLocaleTimeString` formats the ISO timestamp into the user's local clock */}
                    <span className="text-xs text-gray-400">
                      {new Date(msg.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                    {speechSupported && (
                      <button
                        type="button"
                        onClick={() => onReplay(msg)}
                        disabled={isMuted}
                        className="inline-flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-0.5 text-xs font-medium text-gray-600 hover:bg-gray-50 hover:text-gray-900 disabled:cursor-not-allowed disabled:opacity-50"
                        title={
                          isMuted ? 'Unmute to replay speech' : 'Replay speech'
                        }
                      >
                        <Volume2 className="h-3 w-3" />
                        <span>Replay</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Full Argument Text */}
                <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-gray-800">
                  {msg.content}
                </p>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
