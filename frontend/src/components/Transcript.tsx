import { useState } from 'react';
import { ChevronDown, ExternalLink, Volume2 } from 'lucide-react';
import type { DebateMessage, DebateVerdict } from '../types/debate';
import type { DebateScript } from '../utils/debateScript';
import { DownloadScriptMenu } from './DownloadScriptMenu';

// Props for the chronological debate transcript section
interface TranscriptProps {
  messages: DebateMessage[];
  verdict: DebateVerdict | null;
  currentRound: number;
  totalRounds: number;
  script: DebateScript;
  speakingMessageId: string | null;
  speechSupported: boolean;
  isMuted: boolean;
  onReplay: (message: DebateMessage) => void;
  onReplayVerdict: (verdict: DebateVerdict) => void;
}

/**
 * Chronological live transcript of all debate turns with Pro / Con / Judge badges,
 * round counter ("Round X of Y"), timestamps, speech replay, and expandable Sources links.
 */
export function Transcript({
  messages,
  verdict,
  currentRound,
  totalRounds,
  script,
  speakingMessageId,
  speechSupported,
  isMuted,
  onReplay,
  onReplayVerdict,
}: TranscriptProps) {
  // Track which message IDs currently have their Sources drawer expanded
  const [expandedSources, setExpandedSources] = useState<Record<string, boolean>>({});

  const toggleSources = (id: string) => {
    setExpandedSources((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <section className="flex min-w-0 flex-col rounded-sm border border-[#d6d3cd] bg-white">
      {/* Transcript Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e5e2dc] px-5 py-3.5">
        <h2 className="font-serif text-sm font-bold text-gray-900">
          Debate Transcript
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-sm border border-[#d6d3cd] bg-[#f8f7f4] px-2.5 py-0.5 text-xs font-medium text-gray-700">
            Round {currentRound} of {totalRounds}
          </span>
          <DownloadScriptMenu script={script} />
        </div>
      </div>

      {/* Empty state before any turns have been delivered */}
      {messages.length === 0 ? (
        <div className="px-5 py-12 text-center text-sm text-gray-400">
          Enter a topic and click Start Debate to begin.
        </div>
      ) : (
        <div className="divide-y divide-gray-100">
          {/* `.map()` renders one <article> per message; `key={msg.id}` helps React track list items efficiently */}
          {messages.map((msg) => {
            const isAffirmative = msg.agent === 'affirmative';
            // Highlight the row if this exact message is currently being spoken aloud
            const isSpeakingThis = speakingMessageId === msg.id;
            const sources = msg.sources ?? [];
            const isSourcesOpen = Boolean(expandedSources[msg.id]);

            return (
              <article
                key={msg.id}
                className={`px-5 py-4 transition-colors ${
                  isSpeakingThis ? 'bg-gray-50' : 'bg-white'
                }`}
              >
                {/* Turn Metadata Row: Pro/Con badge, round number, speaking label, timestamp, and replay */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-sm border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
                        isAffirmative
                          ? 'border-[#5a7d65] bg-[#4e6e58] text-white'
                          : 'border-[#9c4c47] bg-[#8f423d] text-white'
                      }`}
                    >
                      {isAffirmative ? 'Pro' : 'Con'}
                    </span>
                    <span className="text-xs font-medium text-gray-700">
                      {msg.agent_name}
                    </span>
                    <span className="text-xs text-gray-400">
                      • Round {msg.round}
                    </span>
                    {isSpeakingThis && (
                      <span className="text-xs font-medium text-gray-700">
                        • Speaking
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2.5">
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
                        className="inline-flex items-center gap-1 rounded-sm border border-[#d6d3cd] bg-white px-2 py-0.5 text-xs font-medium text-gray-700 hover:bg-gray-50 hover:text-gray-900 disabled:cursor-not-allowed disabled:opacity-50"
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
                <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-relaxed text-gray-800">
                  {msg.content}
                </p>

                {/* Expandable Sources Drawer */}
                {sources.length > 0 && (
                  <div className="mt-2.5">
                    <button
                      type="button"
                      onClick={() => toggleSources(msg.id)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-gray-600 hover:text-gray-900"
                      aria-expanded={isSourcesOpen}
                    >
                      <span>Sources ({sources.length})</span>
                      <ChevronDown
                        className={`h-3 w-3 transition-transform ${
                          isSourcesOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {isSourcesOpen && (
                      <ul className="mt-2 space-y-1.5 rounded-sm border border-[#d6d3cd] bg-[#faf9f7] p-2.5">
                        {sources.map((src, idx) => (
                          <li key={`${src.url}-${idx}`} className="text-xs">
                            <a
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline"
                            >
                              <span className="line-clamp-1">
                                {src.title || src.url}
                              </span>
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </article>
            );
          })}

          {/* Judge Verdict Row in Transcript once finalized */}
          {verdict && (
            <article
              className={`px-5 py-4 transition-colors ${
                speakingMessageId === 'verdict' ? 'bg-gray-50' : 'bg-white'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-sm border border-[#d8c39e] bg-[#f6ecd9] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#6b4f1d]">
                    Judge
                  </span>
                  <span className="text-xs font-medium text-gray-700">
                    AI Judge — Final Verdict ({verdict.winner})
                  </span>
                </div>

                {speechSupported && (
                  <button
                    type="button"
                    onClick={() => onReplayVerdict(verdict)}
                    disabled={isMuted}
                    className="inline-flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-0.5 text-xs font-medium text-gray-600 hover:bg-gray-50 hover:text-gray-900 disabled:cursor-not-allowed disabled:opacity-50"
                    title={isMuted ? 'Unmute to replay verdict' : 'Replay verdict'}
                  >
                    <Volume2 className="h-3 w-3" />
                    <span>Replay</span>
                  </button>
                )}
              </div>

              <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-relaxed text-gray-800">
                {verdict.reasoning}
              </p>
            </article>
          )}
        </div>
      )}
    </section>
  );
}
