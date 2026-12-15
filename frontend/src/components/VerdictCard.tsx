import { Award, Volume2 } from 'lucide-react';
import type { DebateVerdict } from '../types/debate';

// Props for the Final Verdict panel (bottom-right column)
interface VerdictCardProps {
  verdict: DebateVerdict | null;
  isDebating: boolean;
  canRetryJudge?: boolean;
  onRetryJudge?: () => void;
  speechSupported: boolean;
  isMuted: boolean;
  onReplayVerdict: (verdict: DebateVerdict) => void;
}

/**
 * Formats a 0–100 backend score into a 0.0–10.0 / 10 scale for display.
 */
function formatTenScale(score: number): string {
  return (score / 10).toFixed(1);
}

/**
 * Final Verdict panel displaying the laurel winner banner, side-by-side
 * Pro Score / Con Score cards (X.X / 10), and Summary with reasoning & feedback.
 */
export function VerdictCard({
  verdict,
  isDebating,
  canRetryJudge = false,
  onRetryJudge,
  speechSupported,
  isMuted,
  onReplayVerdict,
}: VerdictCardProps) {
  const winnerLabel =
    verdict?.winner === 'Affirmative'
      ? 'Winner: Affirmative (Pro)'
      : verdict?.winner === 'Negative'
        ? 'Winner: Negative (Con)'
        : verdict?.winner === 'Draw'
          ? 'Result: Draw'
          : verdict?.winner === 'Inconclusive'
            ? 'Result: Inconclusive'
            : '';

  const bannerStyle =
    verdict?.winner === 'Affirmative'
      ? 'border-[#c5d1c8] bg-[#eef2ef] text-emerald-950'
      : verdict?.winner === 'Negative'
        ? 'border-[#dcc5c2] bg-[#f5ebe9] text-rose-950'
        : verdict?.winner === 'Inconclusive'
          ? 'border-[#d8c39e] bg-[#f6ecd9] text-[#6b4f1d]'
          : 'border-[#d6d3cd] bg-[#f8f7f4] text-gray-900';

  return (
    <section className="flex min-w-0 flex-col rounded-sm border border-[#d6d3cd] bg-white">
      <div className="flex items-center justify-between border-b border-[#e5e2dc] px-5 py-3.5">
        <h2 className="font-serif text-sm font-bold text-gray-900">
          Final Verdict
        </h2>
        {verdict && speechSupported && (
          <button
            type="button"
            onClick={() => onReplayVerdict(verdict)}
            disabled={isMuted}
            className="inline-flex items-center gap-1 rounded-sm border border-[#d6d3cd] bg-white px-2 py-0.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            title={isMuted ? 'Unmute to replay verdict' : 'Replay verdict'}
          >
            <Volume2 className="h-3 w-3" />
            <span>Replay</span>
          </button>
        )}
      </div>

      <div className="flex-1 p-5">
        {verdict ? (
          <div className="space-y-4">
            {/* Winner Banner */}
            <div
              className={`flex items-center justify-center gap-2 rounded-sm border px-4 py-3 text-center ${bannerStyle}`}
            >
              <Award className="h-5 w-5 shrink-0" />
              <span className="font-serif text-base font-bold">
                {winnerLabel}
              </span>
            </div>

            {/* Side-by-Side Pro Score & Con Score (X.X / 10) */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-sm border border-[#c5d1c8] bg-[#faf9f7] p-3 text-center">
                <div className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
                  Pro Score
                </div>
                <div className="mt-1 font-serif text-xl font-bold text-gray-900">
                  {formatTenScale(verdict.affirmative_score)}{' '}
                  <span className="font-sans text-xs font-normal text-gray-500">
                    / 10
                  </span>
                </div>
              </div>
              <div className="rounded-sm border border-[#dcc5c2] bg-[#faf9f7] p-3 text-center">
                <div className="text-xs font-semibold uppercase tracking-wide text-rose-800">
                  Con Score
                </div>
                <div className="mt-1 font-serif text-xl font-bold text-gray-900">
                  {formatTenScale(verdict.negative_score)}{' '}
                  <span className="font-sans text-xs font-normal text-gray-500">
                    / 10
                  </span>
                </div>
              </div>
            </div>

            {/* Summary Card: Reasoning & Side-Specific Feedback */}
            <div className="space-y-3 rounded-sm border border-[#e5e2dc] bg-[#faf9f7] p-4">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  Summary
                </h3>
                <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-relaxed text-gray-800">
                  {verdict.reasoning}
                </p>
              </div>

              <div className="space-y-2 border-t border-gray-200/80 pt-3">
                <div>
                  <h4 className="text-xs font-medium text-emerald-700">
                    Affirmative Feedback
                  </h4>
                  <p className="mt-0.5 [overflow-wrap:anywhere] text-xs leading-relaxed text-gray-700">
                    {verdict.affirmative_feedback}
                  </p>
                </div>
                <div>
                  <h4 className="text-xs font-medium text-rose-700">
                    Negative Feedback
                  </h4>
                  <p className="mt-0.5 [overflow-wrap:anywhere] text-xs leading-relaxed text-gray-700">
                    {verdict.negative_feedback}
                  </p>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center py-10 text-center">
            <p className="text-sm font-medium text-gray-600">
              {isDebating
                ? 'Awaiting final verdict...'
                : 'No verdict issued yet'}
            </p>
            <p className="mt-1 max-w-xs text-xs text-gray-400">
              Scores and judicial reasoning will appear here once all debate
              rounds conclude.
            </p>
            {canRetryJudge && onRetryJudge && (
              <button
                type="button"
                onClick={onRetryJudge}
                className="mt-4 inline-flex items-center gap-1.5 rounded-sm border border-gray-900 bg-gray-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-gray-800"
              >
                Retry Jury Evaluation
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
