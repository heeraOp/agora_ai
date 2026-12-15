import { useState } from 'react';
import {
  Check,
  ChevronDown,
  Circle,
  ExternalLink,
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
 * Center panel for the AI Judge ("Moderator & Evaluator") in the editorial
 * Cheirap layout: square-rounded avatar, verdict score bar, 2x2 Evaluation Criteria,
 * stacked Point Comparisons (Pro vs Con), and expandable Judge Verification Sources.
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
  // Local toggle state for the Claim Verification section (Supported / Contradicted / Unverified)
  const [claimsOpen, setClaimsOpen] = useState(false);
  // Independent collapse/expand state per criterion card index (all collapsed by default)
  const [expandedCards, setExpandedCards] = useState<Record<number, boolean>>({});

  const toggleCard = (idx: number) => {
    setExpandedCards((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const isFinalized = Boolean(verdict);
  const displayLabel = isFinalized
    ? 'Finalized'
    : status === 'speaking'
      ? 'Speaking'
      : status === 'thinking' || isDebating
        ? 'Evaluating'
        : 'Idle';

  const statusStyle = isFinalized
    ? 'border-[#d8c39e] bg-[#f6ecd9] text-[#6b4f1d]'
    : status === 'thinking' || isDebating
      ? 'border-amber-300 bg-amber-50 text-amber-900'
      : 'border-[#d6d3cd] bg-[#f8f7f4] text-gray-700';

  // Dynamic 6-item checklist reflecting the 100-point rubric as debate rounds progress
  const checklist = [
    {
      label: 'Evidence quality',
      done: isFinalized || messageCount >= 1,
    },
    {
      label: 'Factual accuracy',
      done: isFinalized || messageCount >= 2,
    },
    {
      label: 'Logical reasoning',
      done: isFinalized || messageCount >= 2,
    },
    {
      label: 'Rebuttal quality',
      done:
        isFinalized ||
        (totalRounds > 1
          ? currentRound >= 2 && messageCount >= 3
          : messageCount >= 2),
    },
    {
      label: 'Argument completeness',
      done: isFinalized,
    },
    {
      label: 'Citation integrity',
      done: isFinalized,
    },
  ];

  const comparisons = verdict?.point_comparisons ?? [];
  const verificationSources = verdict?.verification_sources ?? [];
  const supportedClaims = verdict?.supported_claims ?? [];
  const contradictedClaims = verdict?.contradicted_claims ?? [];
  const unverifiedClaims = verdict?.unverified_claims ?? [];
  const totalClaimsCount =
    supportedClaims.length +
    contradictedClaims.length +
    unverifiedClaims.length;
  const previewRound = Math.max(
    latestAffirmative?.round ?? 0,
    latestNegative?.round ?? 0
  );

  // Calculate relative fill for the horizontal segmented score bar when finalized
  const proScore = verdict?.affirmative_score ?? 0;
  const conScore = verdict?.negative_score ?? 0;
  const totalScore = proScore + conScore;
  const proPercent = totalScore > 0 ? Math.round((proScore / totalScore) * 100) : 50;

  return (
    <section className="flex min-w-0 flex-col rounded-sm border border-[#d6d3cd] bg-white p-5">
      {/* Judge Header */}
      <div className="flex items-start justify-between gap-3 border-b border-[#e5e2dc] pb-4">
        <div className="flex items-center gap-3 min-w-0">
          <AgentAvatar agent="judge" alt="AI Judge" />
          <div className="min-w-0">
            <h2 className="font-serif text-base font-bold text-gray-900">
              AI Judge
            </h2>
            <p className="mt-0.5 text-xs text-gray-600">
              Moderator &amp; Evaluator
            </p>
          </div>
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-sm border px-2.5 py-0.5 text-xs font-medium ${statusStyle}`}
        >
          {displayLabel}
        </span>
      </div>

      {/* Verdict / Judge's Note Box with Horizontal Segmented Score Bar */}
      <div className="mt-4 rounded-sm border border-[#e5e2dc] bg-[#faf9f7] p-3.5">
        {isFinalized && verdict ? (
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-xs font-bold tracking-wide uppercase text-gray-900">
                {verdict.winner === 'Inconclusive'
                  ? 'VERDICT: INCONCLUSIVE'
                  : `VERDICT DELIVERED: ${verdict.winner.toUpperCase()}`}
              </div>
              <div className="mt-0.5 text-xs text-gray-600">
                Score: {(proScore / 10).toFixed(1)} vs {(conScore / 10).toFixed(1)}
              </div>
              {verdict.winner === 'Inconclusive' && verdict.inconclusive_reason && (
                <div className="mt-1 [overflow-wrap:anywhere] text-[11px] text-[#6b4f1d]">
                  {verdict.inconclusive_reason}
                </div>
              )}
            </div>

            {/* Horizontal Segmented Score Bar */}
            <div
              className="flex h-2 w-24 shrink-0 overflow-hidden rounded-xs border border-[#d6d3cd] bg-white"
              title={`Pro ${proPercent}% vs Con ${100 - proPercent}%`}
            >
              <div
                className="h-full bg-[#111827]"
                style={{ width: `${proPercent}%` }}
              />
              <div
                className="h-full bg-[#d6d3cd]"
                style={{ width: `${100 - proPercent}%` }}
              />
            </div>
          </div>
        ) : (
          <div>
            <div className="text-[11px] font-semibold tracking-wider uppercase text-gray-700">
              Judge&apos;s Note
            </div>
            <p className="mt-1 text-xs leading-relaxed text-gray-600">
              {status === 'thinking'
                ? 'Deliberating across all rounds to fact-check claims and issue the final verdict...'
                : isDebating
                  ? currentRound > 0
                    ? `Observing Round ${currentRound} of ${totalRounds}. Tracking claims, citations, and direct rebuttals.`
                    : 'Opening the floor for debate...'
                  : 'Ready to moderate. Start a debate to begin live evaluation.'}
            </p>
          </div>
        )}
      </div>

      {/* 4-Item Dynamic Evaluation Criteria (2x2 Grid) */}
      <div className="mt-4">
        <div className="mb-2 text-[11px] font-semibold tracking-wider uppercase text-gray-700">
          EVALUATION CRITERIA
        </div>
        <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5">
          {checklist.map((item) => (
            <li
              key={item.label}
              className="flex items-center gap-2 text-xs text-gray-700"
            >
              {item.done ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-gray-800" />
              ) : (
                <Circle className="h-3 w-3 shrink-0 text-gray-300" />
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
      <div className="mt-4 flex-1 border-t border-[#e5e2dc] pt-4">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold tracking-wider uppercase text-gray-700">
            POINT COMPARISONS (PRO VS CON)
          </h3>
          {!isFinalized && previewRound > 0 && (
            <span className="text-[11px] font-medium text-gray-400">
              Round {previewRound} Preview
            </span>
          )}
        </div>

        {isFinalized && comparisons.length > 0 ? (
          <div className="space-y-2.5">
            {comparisons.map((item, idx) => {
              const isCardExpanded = Boolean(expandedCards[idx]);

              const edgeBadge =
                item.edge === 'Affirmative'
                  ? 'text-emerald-800'
                  : item.edge === 'Negative'
                    ? 'text-rose-800'
                    : 'text-gray-600';

              const edgeLabel =
                item.edge === 'Affirmative'
                  ? '→ Winner: Pro'
                  : item.edge === 'Negative'
                    ? '→ Winner: Con'
                    : 'Tie';

              const hasSectionScores =
                typeof item.affirmative_score === 'number' &&
                typeof item.negative_score === 'number';

              return (
                <div
                  key={`${item.criterion}-${idx}`}
                  className="rounded-sm border border-[#e5e2dc] bg-[#faf9f7] p-3"
                >
                  {/* Card Header: Criterion title + Winner/Score + Independent Expand/Collapse button */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs font-bold text-gray-900">
                      • {item.criterion}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <div className="text-right">
                        <div className={`text-[11px] font-semibold ${edgeBadge}`}>
                          {edgeLabel}
                        </div>
                        {hasSectionScores && (
                          <div className="text-[10px] font-medium text-gray-500">
                            {item.affirmative_score!.toFixed(1)} vs{' '}
                            {item.negative_score!.toFixed(1)}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleCard(idx)}
                        className="inline-flex items-center gap-1 rounded-sm border border-[#d6d3cd] bg-white px-1.5 py-0.5 text-[10px] font-medium text-gray-700 hover:bg-gray-50"
                        aria-expanded={isCardExpanded}
                      >
                        <span>{isCardExpanded ? 'Collapse' : 'Expand'}</span>
                        <ChevronDown
                          className={`h-3 w-3 transition-transform ${
                            isCardExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Pro / Con Summary (clamped to 2 lines when collapsed, full text + note when expanded) */}
                  <div className="mt-1.5 min-w-0 space-y-1">
                    <p
                      className={`[overflow-wrap:anywhere] text-xs leading-snug text-gray-800 ${
                        isCardExpanded ? '' : 'line-clamp-2'
                      }`}
                    >
                      {item.affirmative_point}
                    </p>
                    <p
                      className={`[overflow-wrap:anywhere] text-xs leading-snug text-gray-700 ${
                        isCardExpanded ? '' : 'line-clamp-2'
                      }`}
                    >
                      <span className="font-semibold text-rose-700">Con: </span>
                      {item.negative_point}
                    </p>
                    {isCardExpanded && item.verdict_note && (
                      <p className="pt-0.5 [overflow-wrap:anywhere] text-[11px] leading-relaxed text-gray-500">
                        {item.verdict_note}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : latestAffirmative || latestNegative ? (
          /* Live comparison preview during an active debate before final verdict arrives */
          <div className="rounded-sm border border-[#e5e2dc] bg-[#faf9f7] p-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="min-w-0 rounded-sm border border-[#d6d3cd] bg-white p-2">
                <div className="text-[10px] font-semibold uppercase text-emerald-800">
                  Pro
                </div>
                <p className="mt-0.5 line-clamp-3 [overflow-wrap:anywhere] text-[11px] leading-snug text-gray-700">
                  {latestAffirmative?.content || 'Waiting for Pro...'}
                </p>
              </div>
              <div className="min-w-0 rounded-sm border border-[#d6d3cd] bg-white p-2">
                <div className="text-[10px] font-semibold uppercase text-rose-800">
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
        <div className="mt-4 border-t border-[#e5e2dc] pt-3">
          <button
            type="button"
            onClick={() => setSourcesOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-1 text-xs font-medium text-gray-800 hover:bg-gray-50"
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
            <ul className="mt-2.5 space-y-2 rounded-sm border border-[#d6d3cd] bg-[#faf9f7] p-3">
              {verificationSources.map((src, idx) => (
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
                  {src.snippet && (
                    <p className="mt-0.5 line-clamp-2 [overflow-wrap:anywhere] text-[11px] text-gray-500">
                      {src.snippet}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Expandable Claim Verification Categories (Supported / Contradicted / Unverified) */}
      {totalClaimsCount > 0 && (
        <div className="mt-3 border-t border-[#e5e2dc] pt-3">
          <button
            type="button"
            onClick={() => setClaimsOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-1 text-xs font-medium text-gray-800 hover:bg-gray-50"
            aria-expanded={claimsOpen}
          >
            <span>Claim Verification ({totalClaimsCount})</span>
            <ChevronDown
              className={`h-3 w-3 transition-transform ${
                claimsOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {claimsOpen && (
            <div className="mt-2.5 space-y-2.5 rounded-sm border border-[#d6d3cd] bg-[#faf9f7] p-3">
              {supportedClaims.length > 0 && (
                <div>
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-emerald-800">
                    Supported ({supportedClaims.length})
                  </div>
                  <ul className="mt-1 space-y-1">
                    {supportedClaims.map((claim, idx) => (
                      <li
                        key={`supported-${idx}`}
                        className="[overflow-wrap:anywhere] text-xs leading-snug text-gray-800"
                      >
                        • {claim}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {contradictedClaims.length > 0 && (
                <div>
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-rose-800">
                    Contradicted ({contradictedClaims.length})
                  </div>
                  <ul className="mt-1 space-y-1">
                    {contradictedClaims.map((claim, idx) => (
                      <li
                        key={`contradicted-${idx}`}
                        className="[overflow-wrap:anywhere] text-xs leading-snug text-gray-800"
                      >
                        • {claim}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {unverifiedClaims.length > 0 && (
                <div>
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-amber-800">
                    Unverified ({unverifiedClaims.length})
                  </div>
                  <ul className="mt-1 space-y-1">
                    {unverifiedClaims.map((claim, idx) => (
                      <li
                        key={`unverified-${idx}`}
                        className="[overflow-wrap:anywhere] text-xs leading-snug text-gray-700"
                      >
                        • {claim}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
