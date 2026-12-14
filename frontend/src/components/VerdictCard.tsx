import { Scale, Volume2 } from 'lucide-react';
import type { AgentDisplayStatus, DebateVerdict } from '../types/debate';

// Props for the center AI Judge card
interface VerdictCardProps {
  status: AgentDisplayStatus;
  isDebating: boolean;
  currentRound: number;
  verdict: DebateVerdict | null;
  speechSupported: boolean;
  isMuted: boolean;
  onReplayVerdict: (verdict: DebateVerdict) => void;
}

// TypeScript `Record<AgentDisplayStatus, string>` maps every AgentDisplayStatus union member to a label
const STATUS_LABEL: Record<AgentDisplayStatus, string> = {
  idle: 'Idle',
  thinking: 'Evaluating...',
  speaking: 'Speaking',
};

/**
 * Center panel for the AI Judge ("Moderator & Evaluator"), showing
 * observation status during the debate and the Final Verdict once complete.
 */
export function VerdictCard({
  status,
  isDebating,
  currentRound,
  verdict,
  speechSupported,
  isMuted,
  onReplayVerdict,
}: VerdictCardProps) {
  // Style the Judge's status pill
  const statusStyle =
    status === 'speaking'
      ? 'border-slate-300 bg-slate-100 text-slate-800'
      : status === 'thinking'
        ? 'border-amber-200 bg-amber-50 text-amber-800'
        : 'border-gray-200 bg-gray-50 text-gray-600';

  // Optional chaining (`verdict?.winner`) safely reads `.winner` without crashing when `verdict` is `null`
  const winnerBadgeStyle =
    verdict?.winner === 'Affirmative'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : verdict?.winner === 'Negative'
        ? 'border-rose-200 bg-rose-50 text-rose-800'
        : 'border-slate-200 bg-slate-50 text-slate-800';

  return (
    <section className="flex flex-col rounded-lg border border-gray-200 bg-white p-5">
      {/* Judge Header */}
      <div className="flex items-start justify-between gap-2 border-b border-gray-100 pb-3">
        <div className="flex items-center gap-2">
          <Scale className="h-4 w-4 text-slate-600" />
          <div>
            <h2 className="text-base font-semibold text-gray-900">AI Judge</h2>
            <p className="text-xs text-gray-500">Moderator &amp; Evaluator</p>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusStyle}`}
        >
          {status === 'speaking' && (
            <span className="h-1.5 w-1.5 rounded-full bg-slate-700" />
          )}
          {STATUS_LABEL[status]}
        </span>
      </div>

      {/* Body: Show Final Verdict if available, otherwise show current observation status */}
      <div className="mt-4 flex-1">
        {verdict ? (
          <div className="space-y-4">
            {/* Winner Banner + Replay Verdict Button */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-gray-500">Winner:</span>
                <span
                  className={`rounded-md border px-2.5 py-0.5 text-xs font-semibold ${winnerBadgeStyle}`}
                >
                  {verdict.winner}
                </span>
              </div>

              {speechSupported && (
                <button
                  type="button"
                  onClick={() => onReplayVerdict(verdict)}
                  disabled={isMuted}
                  className="inline-flex items-center gap-1 rounded border border-gray-200 bg-white px-2 py-0.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
                  title={isMuted ? 'Unmute to replay verdict' : 'Replay verdict'}
                >
                  <Volume2 className="h-3 w-3" />
                  <span>Replay</span>
                </button>
              )}
            </div>

            {/* Side-by-Side Scores */}
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-md border border-emerald-200 bg-emerald-50/50 p-2.5 text-center">
                <div className="text-[11px] font-medium text-emerald-700">
                  Affirmative
                </div>
                <div className="mt-0.5 text-lg font-semibold text-gray-900">
                  {verdict.affirmative_score}
                </div>
              </div>
              <div className="rounded-md border border-rose-200 bg-rose-50/50 p-2.5 text-center">
                <div className="text-[11px] font-medium text-rose-700">
                  Negative
                </div>
                <div className="mt-0.5 text-lg font-semibold text-gray-900">
                  {verdict.negative_score}
                </div>
              </div>
            </div>

            {/* Judge's Overall Reasoning */}
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                Reasoning
              </h3>
              <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-gray-800">
                {verdict.reasoning}
              </p>
            </div>

            {/* Side-specific Feedback */}
            <div className="space-y-2 border-t border-gray-100 pt-3">
              <div>
                <h4 className="text-xs font-medium text-emerald-700">
                  Affirmative Feedback
                </h4>
                <p className="mt-0.5 text-xs leading-relaxed text-gray-700">
                  {verdict.affirmative_feedback}
                </p>
              </div>
              <div>
                <h4 className="text-xs font-medium text-rose-700">
                  Negative Feedback
                </h4>
                <p className="mt-0.5 text-xs leading-relaxed text-gray-700">
                  {verdict.negative_feedback}
                </p>
              </div>
            </div>
          </div>
        ) : (
          /* Placeholder shown before the verdict arrives */
          <div className="flex h-full flex-col items-center justify-center py-6 text-center">
            <p className="text-sm font-medium text-gray-700">
              {status === 'thinking'
                ? 'Deliberating on final verdict...'
                : isDebating
                  ? currentRound > 0
                    ? `Observing Round ${currentRound}...`
                    : 'Observing debate...'
                  : 'Ready to moderate'}
            </p>
            <p className="mt-1 max-w-xs text-xs text-gray-400">
              The judge evaluates clarity, evidence, and rebuttals after all
              rounds conclude.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
