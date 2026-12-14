import { CheckCircle2, Circle, Scale } from 'lucide-react';
import type { AgentDisplayStatus, DebateVerdict } from '../types/debate';
import { AgentAvatar } from './AgentAvatar';

// Props for the center AI Judge panel in the 3-column arena
interface JudgeCardProps {
  status: AgentDisplayStatus;
  isDebating: boolean;
  currentRound: number;
  totalRounds: number;
  messageCount: number;
  verdict: DebateVerdict | null;
}

/**
 * Center panel for the AI Judge ("Moderator & Evaluator") showing the Judge's
 * avatar, status pill (Evaluating / Finalized / Idle), soft lavender Judge's Note,
 * and a 4-item dynamic evaluation checklist that updates as rounds progress.
 */
export function JudgeCard({
  status,
  isDebating,
  currentRound,
  totalRounds,
  messageCount,
  verdict,
}: JudgeCardProps) {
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
        (totalRounds > 1 ? currentRound >= 2 && messageCount >= 3 : messageCount >= 2),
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
      ? 'Deliberating across all rounds to score arguments and issue the final verdict...'
      : isDebating
        ? currentRound > 0
          ? `Observing Round ${currentRound} of ${totalRounds}. Tracking claims, citations, and direct rebuttals.`
          : 'Opening the floor for debate...'
        : 'Ready to moderate. Start a debate to begin live evaluation.';

  return (
    <section className="flex flex-col rounded-xl border border-gray-200 bg-white p-5">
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
      <div className="mt-4 flex-1">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">
          Evaluation Criteria
        </div>
        <ul className="space-y-2.5">
          {checklist.map((item) => (
            <li
              key={item.label}
              className="flex items-center gap-2.5 text-sm text-gray-700"
            >
              {item.done ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <Circle className="h-4 w-4 shrink-0 text-gray-300" />
              )}
              <span className={item.done ? 'font-medium text-gray-900' : 'text-gray-500'}>
                {item.label}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
