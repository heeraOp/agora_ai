import type { DebateScript, ScriptTurn } from '../utils/debateScript';
import { formatScore } from '../utils/debateScript';

interface DebateScriptPrintProps {
  script: DebateScript;
}

function speakerColor(agent: ScriptTurn['agent']): string {
  return agent === 'affirmative' ? 'text-emerald-900' : 'text-rose-900';
}

/**
 * Dedicated print/PDF layout. It is hidden on screen and becomes the only
 * visible document when the browser prints, so the app chrome never leaks
 * into the PDF. The same validated script model is used by the TXT/MD exports.
 */
export function DebateScriptPrint({ script }: DebateScriptPrintProps) {
  const verdict = script.verdict;
  const hasRubric = script.rubricRows.some(
    (row) => row.affirmative !== null || row.negative !== null
  );

  return (
    <article className="debate-script-print hidden bg-white text-neutral-900 print:block">
      {/* Title page */}
      <header className="script-title-page flex min-h-[235mm] flex-col items-center justify-center text-center">
        <div className="text-[9pt] font-semibold uppercase tracking-[0.4em] text-neutral-500">
          Cheirap
        </div>
        <h1 className="mt-3 font-serif text-[30pt] font-bold leading-tight">Debate Script</h1>
        <div className="mt-7 h-px w-24 bg-neutral-400" />

        <div className="mt-9 text-[9pt] uppercase tracking-[0.25em] text-neutral-500">
          Proposition
        </div>
        <p className="mt-2 max-w-[155mm] font-serif text-[18pt] leading-snug">{script.topic}</p>

        {script.normalizedMotion && script.normalizedMotion !== script.topic && (
          <p className="mt-4 max-w-[150mm] text-[10.5pt] leading-relaxed text-neutral-600">
            <span className="font-semibold text-neutral-700">Debate motion: </span>
            {script.normalizedMotion}
          </p>
        )}

        <dl className="mt-10 grid grid-cols-[auto_auto] gap-x-6 gap-y-1.5 text-left text-[10pt]">
          <dt className="font-semibold uppercase tracking-wide text-neutral-500">Generated</dt>
          <dd>
            {script.generatedDateLabel} at {script.generatedTimeLabel}
          </dd>
          <dt className="font-semibold uppercase tracking-wide text-neutral-500">Format</dt>
          <dd>{script.formatLabel}</dd>
          <dt className="font-semibold uppercase tracking-wide text-neutral-500">Status</dt>
          <dd>{script.statusLabel}</dd>
        </dl>

        <p className="mt-12 max-w-[140mm] text-[8.5pt] leading-relaxed text-neutral-500">
          Generated locally in the browser from the current debate transcript. No debate content
          was sent to an external service.
        </p>
      </header>

      {/* Moderator introduction */}
      <section className="mt-6">
        <h2 className="border-b border-neutral-400 pb-1 font-serif text-[15pt] font-bold uppercase tracking-wide">
          Moderator’s Introduction
        </h2>
        <div className="mt-3 space-y-2 text-[11pt] leading-[1.55]">
          {script.introduction.map((paragraph, index) => (
            <p key={`intro-${index}`}>{paragraph}</p>
          ))}
        </div>
      </section>

      {/* Chronological rounds */}
      {script.rounds.map((round) => (
        <section key={`round-${round.number}`} className="mt-8">
          <h2 className="script-avoid-break border-b border-neutral-400 pb-1 font-serif text-[15pt] font-bold uppercase tracking-wide">
            {round.heading}
          </h2>

          {round.turns.map((turn) => {
            const citations = turn.sources.filter((source) =>
              /^https?:\/\//i.test(String(source?.url ?? '').trim())
            );

            return (
              <article key={turn.id} className="mt-4">
                <div className="script-avoid-break flex flex-wrap items-baseline justify-between gap-x-4 border-b border-neutral-200 pb-1">
                  <h3
                    className={`text-[11pt] font-bold uppercase tracking-wide ${speakerColor(
                      turn.agent
                    )}`}
                  >
                    {turn.speaker}
                  </h3>
                  <span className="text-[8.5pt] text-neutral-500">
                    Round {turn.round}
                    {turn.timeLabel ? ` · ${turn.timeLabel}` : ''}
                  </span>
                </div>

                <div className="mt-2 whitespace-pre-wrap text-[11pt] leading-[1.55]">
                  {turn.content}
                </div>

                {citations.length > 0 && (
                  <div className="mt-2 text-[9pt] leading-snug text-neutral-600">
                    <span className="font-semibold uppercase tracking-wide text-neutral-500">
                      Cited sources:
                    </span>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5">
                      {citations.map((source, index) => (
                        <li key={`${turn.id}-source-${index}`}>
                          <a
                            href={source.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="break-all underline"
                          >
                            {source.title || source.url}
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            );
          })}
        </section>
      ))}

      {/* Final verdict */}
      <section className="script-page-break mt-10">
        <h2 className="border-b border-neutral-400 pb-1 font-serif text-[15pt] font-bold uppercase tracking-wide">
          Judge’s Final Verdict
        </h2>

        {!verdict ? (
          <div className="mt-3 border border-neutral-300 p-4 text-[11pt] leading-relaxed">
            <p className="font-semibold">No final verdict is available.</p>
            <p className="mt-1 text-neutral-600">
              This debate is incomplete or was stopped before the Judge delivered a decision.
            </p>
          </div>
        ) : (
          <>
            <div className="script-avoid-break mt-3 border border-neutral-300 p-4">
              <div className="text-[11pt] font-bold uppercase tracking-wide">JUDGE:</div>
              <p className="mt-1.5 whitespace-pre-wrap text-[11pt] leading-[1.55]">
                {verdict.reasoning}
              </p>

              <div className="script-avoid-break mt-3 border-t border-neutral-200 pt-2.5">
                <p className="font-serif text-[12pt] font-bold">{script.verdictLabel}</p>
                <p className="mt-1 text-[10pt]">
                  Affirmative (Pro): {verdict.affirmative_score}/100 (
                  {formatScore(verdict.affirmative_score)}/10) · Negative (Con):{' '}
                  {verdict.negative_score}/100 ({formatScore(verdict.negative_score)}/10)
                </p>
                {verdict.inconclusive_reason && (
                  <p className="mt-1 text-[10pt] text-neutral-600">
                    {verdict.inconclusive_reason}
                  </p>
                )}
              </div>
            </div>

            <h3 className="script-avoid-break mt-5 text-[11pt] font-bold uppercase tracking-wide">
              Evaluation Scores
            </h3>
            {hasRubric ? (
              <table className="mt-2 w-full border-collapse text-[10pt]">
                <thead>
                  <tr className="border-b border-neutral-400 text-left">
                    <th className="py-1 pr-2 font-semibold">Criterion</th>
                    <th className="py-1 px-2 text-right font-semibold">Max</th>
                    <th className="py-1 px-2 text-right font-semibold">Affirmative</th>
                    <th className="py-1 pl-2 text-right font-semibold">Negative</th>
                  </tr>
                </thead>
                <tbody>
                  {script.rubricRows.map((row) => (
                    <tr key={row.key} className="border-b border-neutral-200">
                      <td className="py-1 pr-2">{row.label}</td>
                      <td className="py-1 px-2 text-right">{row.max}</td>
                      <td className="py-1 px-2 text-right">
                        {row.affirmative === null ? '—' : row.affirmative}
                      </td>
                      <td className="py-1 pl-2 text-right">
                        {row.negative === null ? '—' : row.negative}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="mt-2 text-[10pt] text-neutral-600">
                Detailed rubric breakdown was not returned for this verdict.
              </p>
            )}

            {script.comparisons.length > 0 && (
              <>
                <h3 className="script-avoid-break mt-5 text-[11pt] font-bold uppercase tracking-wide">
                  Point Comparisons
                </h3>
                <div className="mt-2 space-y-2.5">
                  {script.comparisons.map((comparison, index) => (
                    <div
                      key={`comparison-${index}`}
                      className="script-avoid-break border border-neutral-200 p-2.5"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-[10.5pt] font-bold">{comparison.criterion}</span>
                        <span className="text-[9pt] text-neutral-600">
                          Pro{' '}
                          {typeof comparison.affirmative_score === 'number'
                            ? `${comparison.affirmative_score.toFixed(1)}/10`
                            : '—'}{' '}
                          · Con{' '}
                          {typeof comparison.negative_score === 'number'
                            ? `${comparison.negative_score.toFixed(1)}/10`
                            : '—'}{' '}
                          · Edge: {comparison.edge}
                        </span>
                      </div>
                      {comparison.affirmative_point && (
                        <p className="mt-1 text-[10pt] leading-snug">
                          <span className="font-semibold">Affirmative (Pro): </span>
                          {comparison.affirmative_point}
                        </p>
                      )}
                      {comparison.negative_point && (
                        <p className="mt-0.5 text-[10pt] leading-snug">
                          <span className="font-semibold">Negative (Con): </span>
                          {comparison.negative_point}
                        </p>
                      )}
                      {comparison.verdict_note && (
                        <p className="mt-0.5 text-[9pt] leading-snug text-neutral-600">
                          <span className="font-semibold">Judge: </span>
                          {comparison.verdict_note}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}

            {(() => {
              const supported = verdict.supported_claims ?? [];
              const contradicted = verdict.contradicted_claims ?? [];
              const unverified = verdict.unverified_claims ?? [];
              if (supported.length + contradicted.length + unverified.length === 0) {
                return null;
              }
              const sections: Array<[string, string[]]> = [
                ['Supported', supported],
                ['Contradicted', contradicted],
                ['Unverified', unverified],
              ];
              return (
                <>
                  <h3 className="script-avoid-break mt-5 text-[11pt] font-bold uppercase tracking-wide">
                    Claim Verification
                  </h3>
                  <div className="mt-2 space-y-2">
                    {sections.map(([label, claims]) =>
                      claims.length > 0 ? (
                        <div key={`claims-${label}`} className="script-avoid-break">
                          <div className="text-[10pt] font-semibold">{label}</div>
                          <ul className="mt-0.5 list-disc space-y-0.5 pl-5 text-[10pt] leading-snug">
                            {claims.map((claim, index) => (
                              <li key={`${label}-${index}`}>{claim}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null
                    )}
                  </div>
                </>
              );
            })()}

            {(verdict.affirmative_feedback || verdict.negative_feedback) && (
              <>
                <h3 className="script-avoid-break mt-5 text-[11pt] font-bold uppercase tracking-wide">
                  Judge’s Feedback
                </h3>
                <div className="mt-2 space-y-1.5 text-[10pt] leading-snug">
                  {verdict.affirmative_feedback && (
                    <p>
                      <span className="font-semibold">To the Affirmative (Pro): </span>
                      {verdict.affirmative_feedback}
                    </p>
                  )}
                  {verdict.negative_feedback && (
                    <p>
                      <span className="font-semibold">To the Negative (Con): </span>
                      {verdict.negative_feedback}
                    </p>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </section>

      {/* References */}
      <section className="script-page-break mt-10">
        <h2 className="border-b border-neutral-400 pb-1 font-serif text-[15pt] font-bold uppercase tracking-wide">
          Research References and Citation URLs
        </h2>

        {script.references.length === 0 ? (
          <p className="mt-3 text-[10.5pt] text-neutral-600">
            No web sources were recorded for this debate.
          </p>
        ) : (
          <ol className="mt-3 space-y-3">
            {script.references.map((reference) => (
              <li key={`reference-${reference.index}`} className="script-avoid-break">
                <div className="text-[10.5pt] font-semibold leading-snug">
                  {reference.index}. {reference.title}
                </div>
                <a
                  href={reference.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-0.5 block break-all text-[9pt] underline"
                >
                  {reference.url}
                </a>
                {reference.publisher && (
                  <div className="text-[9pt] text-neutral-600">
                    Publisher: {reference.publisher}
                  </div>
                )}
                {reference.snippet && (
                  <p className="mt-0.5 text-[9pt] leading-snug text-neutral-600">
                    {reference.snippet}
                  </p>
                )}
                <div className="mt-0.5 text-[8.5pt] text-neutral-500">
                  Cited in: {reference.citedIn.join('; ')}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <footer className="mt-10 border-t border-neutral-300 pt-2 text-center text-[8.5pt] uppercase tracking-wide text-neutral-500">
        End of debate script · Cheirap
      </footer>
    </article>
  );
}
