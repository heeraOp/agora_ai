import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Circle,
  ExternalLink,
  Scale,
} from 'lucide-react';
import type {
  AgentDisplayStatus,
  DebateMessage,
  DebateVerdict,
} from '../types/debate';
import { AgentAvatar } from './AgentAvatar';

// Props for the center AI Judge panel in the 3-column arena
interface JudgeCardProps {
  status: AgentDisplayStatus;
  isDebating: boolean;
  currentRound: number;
  totalRounds: number;
  messageCount: number;
  latestAffirmative: DebateMessage | null;
  latestNegative: DebateMessage | null;
  verdict: DebateVerdict | null;
}

/**
 * Center panel for the AI Judge ("Moderator & Evaluator") showing the Judge's
 * avatar, status pill (Evaluating / Finalized / Idle), soft lavender Judge's Note,
 * 4-item dynamic evaluation checklist, Point Comparisons (Pro vs Con), and
 * expandable Judge Verification Sources.
 */
export function JudgeCard({
  status,
  isDebating,
  currentRound,
  totalRounds,
  messageCount,
  latestAffirmative,
  latestNegative,
  verdict,
}: JudgeCardProps) {
  // Local toggle state for the Judge Verification Sources dropdown
  const [sourcesOpen, setSourcesOpen] = useState(false);

  const isFinalized = Boolean(verdict);
  const displayLabel = isFinalized
    ? 'Finalized'
    : status === 'speaking'
      ? 'Speaking'
      : status === 'thinking' || isDebating
        ? 'Evaluating'
        : 'Idle';

  const statusStyle = isFinalized
    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
    : status === 'thinking' || isDebating
      ? 'border-violet-200 bg-violet-50 text-violet-800'
      : 'border-gray-200 bg-gray-50 text-gray-600';

  // Dynamic 4-item checklist that reflects debate progress
  const checklist = [
    {
      label: 'Argument clarity',
      done: isFinalized || messageCount >= 1,
    },
    {
      label: 'Use of evidence',
      done: isFinalized || messageCount >= 2,
    },
    {
      label: 'Rebuttal strength',
      done:
        isFinalized ||
        (totalRounds > 1
          ? currentRound >= 2 && messageCount >= 3
          : messageCount >= 2),
    },
    {
      label: 'Overall impact',
      done: isFinalized,
    },
  ];

  // Contextual note shown inside the soft lavender box
  const judgeNote = isFinalized
    ? `Verdict delivered: ${verdict?.winner} (${(
        (verdict?.affirmative_score ?? 0) / 10
      ).toFixed(1)} vs ${((verdict?.negative_score ?? 0) / 10).toFixed(1)}).`
    : status === 'thinking'
      ? 'Deliberating across all rounds to fact-check claims and issue the final verdict...'
      : isDebating
        ? currentRound > 0
          ? `Observing Round ${currentRound} of ${totalRounds}. Tracking claims, citations, and direct rebuttals.`
          : 'Opening the floor for debate...'
        : 'Ready to moderate. Start a debate to begin live evaluation.';

  const comparisons = verdict?.point_comparisons ?? [];
  const verificationSources = verdict?.verification_sources ?? [];
  const previewRound = Math.max(
    latestAffirmative?.round ?? 0,
    latestNegative?.round ?? 0
  );

  return (
    <section className="flex min-w-0 flex-col rounded-xl border border-gray-200 bg-white p-5">
      {/* Judge Header */}
      <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-4">
        <div className="flex items-center gap-3">
          <AgentAvatar agent="judge" alt="AI Judge" />
          <div>
            <div className="flex items-center gap-1.5">
              <Scale className="h-4 w-4 text-slate-600" />
              <h2 className="text-base font-semibold text-gray-900">AI Judge</h2>
            </div>
            <p className="mt-0.5 text-xs text-gray-500">
              Moderator &amp; Evaluator
            </p>
          </div>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusStyle}`}
        >
          {displayLabel}
        </span>
      </div>

      {/* Soft Lavender Judge's Note Box */}
      <div className="mt-4 rounded-lg border border-violet-100 bg-violet-50/70 p-3.5">
        <div className="text-xs font-semibold text-violet-900">
          Judge&apos;s Note
        </div>
        <p className="mt-1 text-xs leading-relaxed text-violet-900/80">
          {judgeNote}
        </p>
      </div>

      {/* 4-Item Dynamic Evaluation Checklist */}
      <div className="mt-4">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">
          Evaluation Criteria
        </div>
        <ul className="grid grid-cols-2 gap-x-3 gap-y-2">
          {checklist.map((item) => (
            <li
              key={item.label}
              className="flex items-center gap-2 text-xs text-gray-700"
            >
              {item.done ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              ) : (
                <Circle className="h-3.5 w-3.5 shrink-0 text-gray-300" />
              )}
              <span
                className={
                  item.done ? 'font-medium text-gray-900' : 'text-gray-500'
                }
              >
                {item.label}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {/* Point Comparisons (Pro vs Con) */}
      <div className="mt-4 flex-1 border-t border-gray-100 pt-4">
        <div className="mb-2.5 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
            Point Comparisons (Pro vs Con)
          </h3>
          {!isFinalized && previewRound > 0 && (
            <span className="text-[11px] font-medium text-gray-400">
              Round {previewRound} Preview
            </span>
          )}
        </div>

        {isFinalized && comparisons.length > 0 ? (
          <div className="space-y-3">
            {comparisons.map((item, idx) => {
              const edgeBadge =
                item.edge === 'Affirmative'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : item.edge === 'Negative'
                    ? 'border-rose-200 bg-rose-50 text-rose-700'
                    : 'border-gray-200 bg-gray-50 text-gray-600';

              const edgeLabel =
                item.edge === 'Affirmative'
                  ? 'Pro'
                  : item.edge === 'Negative'
                    ? 'Con'
                    : 'Tie';

              return (
                <div
                  key={`${item.criterion}-${idx}`}
                  className="rounded-lg border border-gray-200 bg-gray-50/40 p-3"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-gray-900">
                      {item.criterion}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${edgeBadge}`}
                    >
                      {edgeLabel}
                    </span>
                  </div>

                  {/* Two side-by-side mini columns: Pro vs Con */}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="min-w-0 rounded border border-emerald-100 bg-emerald-50/40 p-2">
                      <div className="text-[10px] font-semibold uppercase text-emerald-700">
                        Pro
                      </div>
                      <p className="mt-0.5 [overflow-wrap:anywhere] text-[11px] leading-snug text-gray-700">
                        {item.affirmative_point}
                      </p>
                    </div>
                    <div className="min-w-0 rounded border border-rose-100 bg-rose-50/40 p-2">
                      <div className="text-[10px] font-semibold uppercase text-rose-700">
                        Con
                      </div>
                      <p className="mt-0.5 [overflow-wrap:anywhere] text-[11px] leading-snug text-gray-700">
                        {item.negative_point}
                      </p>
                    </div>
                  </div>

                  {/* Judge's fact-check / verdict note */}
                  {item.verdict_note && (
                    <p className="mt-2 [overflow-wrap:anywhere] text-[11px] leading-relaxed text-gray-600">
                      {item.verdict_note}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        ) : latestAffirmative || latestNegative ? (
          /* Live comparison preview during an active debate before final verdict arrives */
          <div className="rounded-lg border border-gray-200 bg-gray-50/40 p-3">
            <div className="grid grid-cols-2 gap-2">
              <div className="min-w-0 rounded border border-emerald-100 bg-emerald-50/40 p-2">
                <div className="text-[10px] font-semibold uppercase text-emerald-700">
                  Pro
                </div>
                <p className="mt-0.5 line-clamp-3 [overflow-wrap:anywhere] text-[11px] leading-snug text-gray-700">
                  {latestAffirmative?.content || 'Waiting for Pro...'}
                </p>
              </div>
              <div className="min-w-0 rounded border border-rose-100 bg-rose-50/40 p-2">
                <div className="text-[10px] font-semibold uppercase text-rose-700">
                  Con
                </div>
                <p className="mt-0.5 line-clamp-3 [overflow-wrap:anywhere] text-[11px] leading-snug text-gray-700">
                  {latestNegative?.content || 'Waiting for Con...'}
                </p>
              </div>
            </div>
          </div>
        ) : (
          <p className="py-3 text-center text-xs text-gray-400">
            Waiting for opening arguments to compare...
          </p>
        )}
      </div>

      {/* Expandable Judge Verification Sources */}
      {verificationSources.length > 0 && (
        <div className="mt-4 border-t border-gray-100 pt-3">
          <button
            type="button"
            onClick={() => setSourcesOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
            aria-expanded={sourcesOpen}
          >
            <span>Judge Verification Sources ({verificationSources.length})</span>
            <ChevronDown
              className={`h-3 w-3 transition-transform ${
                sourcesOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {sourcesOpen && (
            <ul className="mt-2.5 space-y-2 rounded-lg border border-gray-200 bg-gray-50/50 p-3">
              {verificationSources.map((src, idx) => (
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
          )}
        </div>
      )}
    </section>
  );
}
