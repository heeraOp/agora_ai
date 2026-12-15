import type {
  DebateMessage,
  DebateSource,
  DebateVerdict,
  PointComparison,
  TopicBrief,
} from '../types/debate';

/**
 * Pure transcript -> script model builder.
 *
 * Everything here runs in the browser and never mutates debate state. The same
 * `DebateScript` object feeds the plain-text renderer, the Markdown renderer,
 * and the print/PDF layout, so all three formats stay in sync.
 */

export type ScriptSpeaker = 'AFFIRMATIVE (PRO)' | 'NEGATIVE (CON)';

export interface ScriptTurn {
  id: string;
  speaker: ScriptSpeaker;
  agent: 'affirmative' | 'negative';
  round: number;
  timeLabel: string | null;
  content: string;
  sources: DebateSource[];
}

export interface ScriptRound {
  number: number;
  heading: string;
  turns: ScriptTurn[];
}

export interface ScriptReference {
  index: number;
  title: string;
  url: string;
  publisher: string | null;
  snippet: string | null;
  citedIn: string[];
}

export interface ScriptRubricRow {
  key: string;
  label: string;
  max: number;
  affirmative: number | null;
  negative: number | null;
}

export interface DebateScript {
  topic: string;
  normalizedMotion: string | null;
  generatedAt: Date;
  generatedDateLabel: string;
  generatedTimeLabel: string;
  formatLabel: string;
  statusLabel: string;
  totalRounds: number;
  completedRounds: number;
  introduction: string[];
  rounds: ScriptRound[];
  verdict: DebateVerdict | null;
  verdictLabel: string;
  rubricRows: ScriptRubricRow[];
  comparisons: PointComparison[];
  references: ScriptReference[];
  hasContent: boolean;
  messageCount: number;
}

export interface DebateScriptInput {
  topic: string;
  totalRounds: number;
  messages: DebateMessage[];
  verdict: DebateVerdict | null;
  topicBrief: TopicBrief | null;
  isDebating?: boolean;
  generatedAt?: Date;
}

/** Rubric weights are fixed by the backend's 100-point rubric. */
export const RUBRIC_CRITERIA: ReadonlyArray<{ key: string; label: string; max: number }> = [
  { key: 'evidence_quality', label: 'Evidence Quality', max: 25 },
  { key: 'factual_accuracy', label: 'Factual Accuracy', max: 25 },
  { key: 'logical_reasoning', label: 'Logical Reasoning', max: 20 },
  { key: 'rebuttal_quality', label: 'Rebuttal Quality', max: 15 },
  { key: 'argument_completeness', label: 'Argument Completeness', max: 10 },
  { key: 'citation_integrity', label: 'Citation Integrity', max: 5 },
];

export const SCRIPT_MIME_TYPES = {
  txt: 'text/plain;charset=utf-8',
  md: 'text/markdown;charset=utf-8',
} as const;

function clampRound(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(5, Math.max(1, Math.trunc(value)));
}

function cleanText(value: unknown): string {
  return String(value ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function ensureSentence(value: string): string {
  const text = value.trim();
  if (!text) return '';
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

export function formatTurnTime(isoTimestamp: string | undefined | null): string | null {
  if (!isoTimestamp) return null;
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return date.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return null;
  }
}

export function formatLongDate(date: Date): string {
  try {
    return date.toLocaleDateString([], {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function formatClock(date: Date): string {
  try {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return date.toISOString().slice(11, 16);
  }
}

export function formatScore(score: number): string {
  return (score / 10).toFixed(1);
}

/**
 * Round headings map the real chronological rounds onto debate terminology.
 * The backend has no explicit opening/closing message types, so labels are
 * inferred from round position and never reorder or rewrite turns.
 */
export function roundHeading(round: number, totalRounds: number): string {
  if (totalRounds <= 1) {
    return 'Round 1 — Opening Statements and Rebuttals';
  }
  if (round === 1) {
    return 'Round 1 — Opening Statements';
  }
  if (round === totalRounds) {
    return totalRounds === 2
      ? 'Round 2 — Rebuttals and Closing Statements'
      : `Round ${round} — Closing Statements`;
  }
  return `Round ${round} — Rebuttals and Counterarguments`;
}

function verdictLabel(verdict: DebateVerdict | null): string {
  switch (verdict?.winner) {
    case 'Affirmative':
      return 'Winner: Affirmative (Pro)';
    case 'Negative':
      return 'Winner: Negative (Con)';
    case 'Draw':
      return 'Result: Draw';
    case 'Inconclusive':
      return 'Result: Inconclusive';
    default:
      return 'No verdict yet';
  }
}

function buildIntroduction(
  input: DebateScriptInput,
  topic: string,
  normalizedMotion: string | null
): string[] {
  const paragraphs: string[] = [];
  const proposition = `This debate concerns the proposition: “${topic}”`;
  paragraphs.push(/[.!?]$/.test(topic) ? proposition : `${proposition}.`);

  if (normalizedMotion && normalizedMotion !== topic) {
    const motion = `The motion was framed for debate as: “${normalizedMotion}”`;
    paragraphs.push(/[.!?]$/.test(normalizedMotion) ? motion : `${motion}.`);
  }

  const roundWord = input.totalRounds === 1 ? 'round' : 'rounds';
  paragraphs.push(
    `The debate is structured for ${input.totalRounds} ${roundWord}, with the Affirmative (Pro) speaking first and the Negative (Con) responding in each round.`
  );

  const brief = input.topicBrief;
  if (brief) {
    const definitions = Array.isArray(brief.definitions) ? brief.definitions.slice(0, 4) : [];
    if (definitions.length > 0) {
      paragraphs.push(
        ensureSentence(
          `Definitions used: ${definitions
            .map((definition) => `${definition.term} — ${definition.definition}`)
            .join('; ')}`
        )
      );
    }

    const scope = Array.isArray(brief.scope_assumptions)
      ? brief.scope_assumptions.slice(0, 3)
      : [];
    if (scope.length > 0) {
      paragraphs.push(ensureSentence(`Scope: ${scope.join(' ')}`));
    }

    const affirmativeBurden = Array.isArray(brief.affirmative_burden)
      ? brief.affirmative_burden.slice(0, 3)
      : [];
    if (affirmativeBurden.length > 0) {
      paragraphs.push(
        ensureSentence(`The Affirmative (Pro) must establish: ${affirmativeBurden.join(' ')}`)
      );
    }

    const negativeBurden = Array.isArray(brief.negative_burden)
      ? brief.negative_burden.slice(0, 3)
      : [];
    if (negativeBurden.length > 0) {
      paragraphs.push(
        ensureSentence(`The Negative (Con) must establish: ${negativeBurden.join(' ')}`)
      );
    }

    const questions = Array.isArray(brief.shared_questions)
      ? brief.shared_questions.slice(0, 4)
      : [];
    if (questions.length > 0) {
      paragraphs.push(ensureSentence(`Questions this debate should answer: ${questions.join(' ')}`));
    }
  } else {
    paragraphs.push(
      'The Affirmative (Pro) argues in favour of the proposition, and the Negative (Con) argues against it.'
    );
  }

  paragraphs.push(
    'The AI Judge evaluates the complete transcript against a 100-point rubric and delivers the final verdict.'
  );
  return paragraphs;
}

function buildRounds(
  messages: DebateMessage[],
  totalRounds: number
): { rounds: ScriptRound[]; completedRounds: number; messageCount: number } {
  const seenIds = new Set<string>();
  const turnsByRound = new Map<number, ScriptTurn[]>();

  for (const message of messages) {
    if (!message || (message.agent !== 'affirmative' && message.agent !== 'negative')) {
      continue;
    }

    const content = cleanText(message.content);
    const sources = Array.isArray(message.sources) ? message.sources : [];
    if (!content) continue;

    const id = String(message.id || `${message.agent}-${message.round}-${content.slice(0, 24)}`);
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const round = clampRound(Number(message.round));
    const turn: ScriptTurn = {
      id,
      speaker: message.agent === 'affirmative' ? 'AFFIRMATIVE (PRO)' : 'NEGATIVE (CON)',
      agent: message.agent,
      round,
      timeLabel: formatTurnTime(message.timestamp),
      content,
      sources,
    };

    const existing = turnsByRound.get(round);
    if (existing) {
      existing.push(turn);
    } else {
      turnsByRound.set(round, [turn]);
    }
  }

  const rounds = Array.from(turnsByRound.entries()).map(([number, turns]) => ({
    number,
    heading: roundHeading(number, totalRounds),
    turns,
  }));

  const completedRounds = rounds.reduce((highest, round) => Math.max(highest, round.number), 0);
  return {
    rounds,
    completedRounds,
    messageCount: rounds.reduce((total, round) => total + round.turns.length, 0),
  };
}

function collectReferences(
  rounds: ScriptRound[],
  verdict: DebateVerdict | null
): ScriptReference[] {
  const references: ScriptReference[] = [];
  const indexByUrl = new Map<string, number>();

  const add = (source: DebateSource | undefined, citedIn: string) => {
    const url = String(source?.url ?? '').trim();
    if (!/^https?:\/\//i.test(url)) return;

    const key = url.replace(/\/+$/, '').toLowerCase();
    const existingIndex = indexByUrl.get(key);
    if (existingIndex !== undefined) {
      const existing = references[existingIndex];
      if (!existing.citedIn.includes(citedIn)) existing.citedIn.push(citedIn);
      if (!existing.title && source?.title) existing.title = source.title;
      if (!existing.publisher && source?.publisher) existing.publisher = source.publisher;
      if (!existing.snippet && source?.snippet) existing.snippet = source.snippet;
      return;
    }

    indexByUrl.set(key, references.length);
    references.push({
      index: references.length + 1,
      title: String(source?.title || url).trim(),
      url,
      publisher: source?.publisher ? String(source.publisher) : null,
      snippet: source?.snippet ? cleanText(source.snippet) : null,
      citedIn: [citedIn],
    });
  };

  for (const round of rounds) {
    for (const turn of round.turns) {
      const label = `Round ${turn.round} — ${
        turn.speaker === 'AFFIRMATIVE (PRO)' ? 'Affirmative (Pro)' : 'Negative (Con)'
      }`;
      for (const source of turn.sources) {
        add(source, label);
      }
    }
  }

  if (verdict?.verification_sources) {
    for (const source of verdict.verification_sources) {
      add(source, 'Judge verification');
    }
  }

  return references;
}

function buildRubricRows(verdict: DebateVerdict | null): ScriptRubricRow[] {
  const breakdown = verdict?.rubric_breakdown;
  return RUBRIC_CRITERIA.map((criterion) => ({
    key: criterion.key,
    label: criterion.label,
    max: criterion.max,
    affirmative: breakdown?.affirmative?.[criterion.key] ?? null,
    negative: breakdown?.negative?.[criterion.key] ?? null,
  }));
}

/** Build the complete, immutable script model from current debate state. */
export function buildDebateScript(input: DebateScriptInput): DebateScript {
  const generatedAt = input.generatedAt ?? new Date();
  const topic = cleanText(input.topic) || 'Untitled Debate';
  const requestedRounds = clampRound(input.totalRounds);

  const normalizedMotion = input.topicBrief?.normalized_motion
    ? cleanText(input.topicBrief.normalized_motion)
    : null;

  const provisional = buildRounds(input.messages, requestedRounds);
  const totalRounds = Math.max(requestedRounds, provisional.completedRounds || 1);
  // Recompute headings if the transcript contains more rounds than the form value.
  const rounds = provisional.rounds.map((round) => ({
    ...round,
    heading: roundHeading(round.number, totalRounds),
  }));

  const hasMessages = provisional.messageCount > 0;
  const hasVerdict = Boolean(input.verdict);
  const hasContent = hasMessages || hasVerdict;

  const statusLabel = hasVerdict
    ? 'Final verdict delivered'
    : input.isDebating
      ? 'Debate in progress'
      : hasMessages
        ? 'Incomplete — no final verdict'
        : 'No debate content';

  const completedWord = provisional.completedRounds === 1 ? 'round' : 'rounds';
  const formatLabel = `${totalRounds} ${totalRounds === 1 ? 'round' : 'rounds'} · ${
    provisional.completedRounds
  } ${completedWord} delivered`;

  return {
    topic,
    normalizedMotion,
    generatedAt,
    generatedDateLabel: formatLongDate(generatedAt),
    generatedTimeLabel: formatClock(generatedAt),
    formatLabel,
    statusLabel,
    totalRounds,
    completedRounds: provisional.completedRounds,
    introduction: buildIntroduction(
      { ...input, totalRounds },
      topic,
      normalizedMotion
    ),
    rounds,
    verdict: input.verdict,
    verdictLabel: verdictLabel(input.verdict),
    rubricRows: buildRubricRows(input.verdict),
    comparisons: input.verdict?.point_comparisons ?? [],
    references: collectReferences(rounds, input.verdict),
    hasContent,
    messageCount: provisional.messageCount,
  };
}

function escapeMarkdownLabel(value: string): string {
  return value.replace(/([\\[\]])/g, '\\$1');
}

function roundSeparator(title: string): string[] {
  return ['---', '', `## ${title}`, ''];
}

/** Render the script as GitHub-flavoured Markdown with clickable citations. */
export function buildMarkdownScript(script: DebateScript): string {
  const lines: string[] = [];

  lines.push('# CHEIRAP Debate Script', '');
  lines.push(`**Proposition:** ${script.topic}`, '');
  if (script.normalizedMotion && script.normalizedMotion !== script.topic) {
    lines.push(`**Debate motion:** ${script.normalizedMotion}`, '');
  }
  lines.push(`**Generated:** ${script.generatedDateLabel} at ${script.generatedTimeLabel}`, '');
  lines.push(`**Format:** ${script.formatLabel}`, '');
  lines.push(`**Status:** ${script.statusLabel}`, '');
  lines.push(
    '*Generated locally in the browser. No debate content was sent to an external service.*',
    ''
  );

  lines.push(...roundSeparator('Moderator’s Introduction'));
  for (const paragraph of script.introduction) {
    lines.push(paragraph, '');
  }

  for (const round of script.rounds) {
    lines.push(...roundSeparator(round.heading));
    for (const turn of round.turns) {
      const speakerName =
        turn.speaker === 'AFFIRMATIVE (PRO)' ? 'Affirmative (Pro)' : 'Negative (Con)';
      const timestamp = turn.timeLabel ? ` · ${turn.timeLabel}` : '';
      lines.push(`### ${speakerName} — Round ${turn.round}${timestamp}`, '');
      lines.push(`**${turn.speaker}:**`, '');
      lines.push(turn.content, '');

      const citations = turn.sources.filter((source) =>
        /^https?:\/\//i.test(String(source?.url ?? '').trim())
      );
      if (citations.length > 0) {
        lines.push('**Cited sources:**', '');
        for (const source of citations) {
          const title = escapeMarkdownLabel(String(source.title || source.url));
          lines.push(`- [${title}](${source.url})`);
        }
        lines.push('');
      }
    }
  }

  lines.push(...roundSeparator('Judge’s Final Verdict'));
  if (!script.verdict) {
    lines.push(
      '*No final verdict is available. This debate is incomplete or was stopped before the Judge delivered a decision.*',
      ''
    );
  } else {
    const verdict = script.verdict;
    lines.push('**JUDGE:**', '');
    lines.push(verdict.reasoning, '');
    lines.push(`**${script.verdictLabel}**`, '');
    lines.push(
      `**Scores:** Affirmative (Pro) ${verdict.affirmative_score}/100 (${formatScore(
        verdict.affirmative_score
      )}/10) · Negative (Con) ${verdict.negative_score}/100 (${formatScore(
        verdict.negative_score
      )}/10)`,
      ''
    );

    if (verdict.inconclusive_reason) {
      lines.push(`**Inconclusive reason:** ${verdict.inconclusive_reason}`, '');
    }

    lines.push('### Evaluation Scores', '');
    const hasRubric = script.rubricRows.some(
      (row) => row.affirmative !== null || row.negative !== null
    );
    if (hasRubric) {
      lines.push('| Criterion | Max | Affirmative (Pro) | Negative (Con) |');
      lines.push('| --- | ---: | ---: | ---: |');
      for (const row of script.rubricRows) {
        lines.push(
          `| ${row.label} | ${row.max} | ${
            row.affirmative === null ? '—' : row.affirmative
          } | ${row.negative === null ? '—' : row.negative} |`
        );
      }
      lines.push('');
    } else {
      lines.push('*Detailed rubric breakdown was not returned for this verdict.*', '');
    }

    if (script.comparisons.length > 0) {
      lines.push('### Point Comparisons', '');
      for (const comparison of script.comparisons) {
        const affirmativeScore =
          typeof comparison.affirmative_score === 'number'
            ? `${comparison.affirmative_score.toFixed(1)}/10`
            : '—';
        const negativeScore =
          typeof comparison.negative_score === 'number'
            ? `${comparison.negative_score.toFixed(1)}/10`
            : '—';
        lines.push(
          `**${comparison.criterion}** — Pro ${affirmativeScore} · Con ${negativeScore} · Edge: ${comparison.edge}`,
          ''
        );
        if (comparison.affirmative_point) {
          lines.push(`- **Affirmative (Pro):** ${comparison.affirmative_point}`);
        }
        if (comparison.negative_point) {
          lines.push(`- **Negative (Con):** ${comparison.negative_point}`);
        }
        if (comparison.verdict_note) {
          lines.push(`- **Judge:** ${comparison.verdict_note}`);
        }
        lines.push('');
      }
    }

    const supported = verdict.supported_claims ?? [];
    const contradicted = verdict.contradicted_claims ?? [];
    const unverified = verdict.unverified_claims ?? [];
    if (supported.length + contradicted.length + unverified.length > 0) {
      lines.push('### Claim Verification', '');
      if (supported.length > 0) {
        lines.push('**Supported:**', '');
        for (const claim of supported) lines.push(`- ${claim}`);
        lines.push('');
      }
      if (contradicted.length > 0) {
        lines.push('**Contradicted:**', '');
        for (const claim of contradicted) lines.push(`- ${claim}`);
        lines.push('');
      }
      if (unverified.length > 0) {
        lines.push('**Unverified:**', '');
        for (const claim of unverified) lines.push(`- ${claim}`);
        lines.push('');
      }
    }

    lines.push('### Judge’s Feedback', '');
    if (verdict.affirmative_feedback) {
      lines.push(`**To the Affirmative (Pro):** ${verdict.affirmative_feedback}`, '');
    }
    if (verdict.negative_feedback) {
      lines.push(`**To the Negative (Con):** ${verdict.negative_feedback}`, '');
    }
  }

  lines.push(...roundSeparator('Research References and Citation URLs'));
  if (script.references.length === 0) {
    lines.push('*No web sources were recorded for this debate.*', '');
  } else {
    for (const reference of script.references) {
      const publisher = reference.publisher ? ` — ${reference.publisher}` : '';
      lines.push(
        `${reference.index}. [${escapeMarkdownLabel(reference.title)}](${reference.url})${publisher}`,
        ''
      );
      if (reference.snippet) {
        lines.push(`   > ${reference.snippet}`, '');
      }
      lines.push(`   Cited in: ${reference.citedIn.join('; ')}`, '');
    }
  }

  lines.push('---', '', '*End of debate script.*', '');
  return lines.join('\n');
}

/** Render the script as a clean, portable plain-text document. */
export function buildPlainTextScript(script: DebateScript): string {
  const width = 80;
  const rule = '='.repeat(width);
  const thinRule = '-'.repeat(width);
  const lines: string[] = [];

  lines.push(rule);
  lines.push('CHEIRAP');
  lines.push('MULTI-AGENT DEBATE SCRIPT');
  lines.push(rule, '');
  lines.push('PROPOSITION');
  lines.push(script.topic, '');
  if (script.normalizedMotion && script.normalizedMotion !== script.topic) {
    lines.push('DEBATE MOTION');
    lines.push(script.normalizedMotion, '');
  }
  lines.push('GENERATED');
  lines.push(`${script.generatedDateLabel} at ${script.generatedTimeLabel}`, '');
  lines.push('FORMAT');
  lines.push(script.formatLabel, '');
  lines.push('STATUS');
  lines.push(script.statusLabel, '');
  lines.push('Generated locally in the browser. No debate content was sent to an external service.');
  lines.push('', rule, '');

  lines.push("MODERATOR'S INTRODUCTION");
  lines.push(thinRule);
  for (const paragraph of script.introduction) {
    lines.push(paragraph, '');
  }

  for (const round of script.rounds) {
    lines.push('', rule, '');
    lines.push(round.heading.toUpperCase());
    lines.push(thinRule, '');

    for (const turn of round.turns) {
      const timestamp = turn.timeLabel ? ` [${turn.timeLabel}]` : '';
      lines.push(`${turn.speaker}${timestamp}`);
      lines.push(thinRule);
      lines.push(turn.content, '');

      const citations = turn.sources.filter((source) =>
        /^https?:\/\//i.test(String(source?.url ?? '').trim())
      );
      if (citations.length > 0) {
        lines.push('Cited sources:');
        for (const source of citations) {
          lines.push(`- ${source.title || source.url}`);
          lines.push(`  ${source.url}`);
        }
        lines.push('');
      }
    }
  }

  lines.push('', rule, '');
  lines.push("JUDGE'S FINAL VERDICT");
  lines.push(thinRule, '');

  if (!script.verdict) {
    lines.push('No final verdict is available.');
    lines.push('This debate is incomplete or was stopped before the Judge delivered a decision.', '');
  } else {
    const verdict = script.verdict;
    lines.push('JUDGE:');
    lines.push(verdict.reasoning, '');
    lines.push(script.verdictLabel);
    lines.push(
      `Scores: Affirmative (Pro) ${verdict.affirmative_score}/100 (${formatScore(
        verdict.affirmative_score
      )}/10) | Negative (Con) ${verdict.negative_score}/100 (${formatScore(
        verdict.negative_score
      )}/10)`,
      ''
    );
    if (verdict.inconclusive_reason) {
      lines.push(`Inconclusive reason: ${verdict.inconclusive_reason}`, '');
    }

    lines.push('EVALUATION SCORES');
    lines.push(thinRule);
    const hasRubric = script.rubricRows.some(
      (row) => row.affirmative !== null || row.negative !== null
    );
    if (hasRubric) {
      lines.push(
        'Criterion'.padEnd(28) +
          'Max'.padStart(5) +
          'Affirmative'.padStart(14) +
          'Negative'.padStart(12)
      );
      for (const row of script.rubricRows) {
        lines.push(
          row.label.padEnd(28) +
            String(row.max).padStart(5) +
            String(row.affirmative ?? '—').padStart(14) +
            String(row.negative ?? '—').padStart(12)
        );
      }
      lines.push('');
    } else {
      lines.push('Detailed rubric breakdown was not returned for this verdict.', '');
    }

    if (script.comparisons.length > 0) {
      lines.push('POINT COMPARISONS');
      lines.push(thinRule);
      for (const comparison of script.comparisons) {
        const affirmativeScore =
          typeof comparison.affirmative_score === 'number'
            ? `${comparison.affirmative_score.toFixed(1)}/10`
            : '—';
        const negativeScore =
          typeof comparison.negative_score === 'number'
            ? `${comparison.negative_score.toFixed(1)}/10`
            : '—';
        lines.push(
          `${comparison.criterion} — Pro ${affirmativeScore} | Con ${negativeScore} | Edge: ${comparison.edge}`
        );
        if (comparison.affirmative_point) {
          lines.push(`  Affirmative (Pro): ${comparison.affirmative_point}`);
        }
        if (comparison.negative_point) {
          lines.push(`  Negative (Con): ${comparison.negative_point}`);
        }
        if (comparison.verdict_note) {
          lines.push(`  Judge: ${comparison.verdict_note}`);
        }
        lines.push('');
      }
    }

    const supported = verdict.supported_claims ?? [];
    const contradicted = verdict.contradicted_claims ?? [];
    const unverified = verdict.unverified_claims ?? [];
    if (supported.length + contradicted.length + unverified.length > 0) {
      lines.push('CLAIM VERIFICATION');
      lines.push(thinRule);
      const sections: Array<[string, string[]]> = [
        ['Supported', supported],
        ['Contradicted', contradicted],
        ['Unverified', unverified],
      ];
      for (const [label, claims] of sections) {
        if (claims.length === 0) continue;
        lines.push(`${label}:`);
        for (const claim of claims) lines.push(`- ${claim}`);
        lines.push('');
      }
    }

    if (verdict.affirmative_feedback || verdict.negative_feedback) {
      lines.push("JUDGE'S FEEDBACK");
      lines.push(thinRule);
      if (verdict.affirmative_feedback) {
        lines.push(`To the Affirmative (Pro): ${verdict.affirmative_feedback}`);
      }
      if (verdict.negative_feedback) {
        lines.push(`To the Negative (Con): ${verdict.negative_feedback}`);
      }
      lines.push('');
    }
  }

  lines.push('', rule, '');
  lines.push('RESEARCH REFERENCES AND CITATION URLS');
  lines.push(thinRule, '');
  if (script.references.length === 0) {
    lines.push('No web sources were recorded for this debate.', '');
  } else {
    for (const reference of script.references) {
      lines.push(`${reference.index}. ${reference.title}`);
      if (reference.publisher) lines.push(`   Publisher: ${reference.publisher}`);
      lines.push(`   URL: ${reference.url}`);
      if (reference.snippet) lines.push(`   Excerpt: ${reference.snippet}`);
      lines.push(`   Cited in: ${reference.citedIn.join('; ')}`, '');
    }
  }

  lines.push(rule);
  lines.push('END OF DEBATE SCRIPT');
  lines.push(rule, '');
  return lines.join('\n');
}

/** Build a safe, date-stamped download filename from the topic. */
export function buildScriptFilename(
  topic: string,
  date: Date,
  extension: 'txt' | 'md' | 'pdf'
): string {
  const slug = cleanText(topic)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');

  const day = date.toISOString().slice(0, 10);
  return `cheirap-debate-${slug || 'debate'}-${day}.${extension}`;
}

/** Trigger a browser download without touching debate state or any backend. */
export function downloadScriptFile(
  filename: string,
  mimeType: string,
  content: string
): void {
  if (typeof window === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
