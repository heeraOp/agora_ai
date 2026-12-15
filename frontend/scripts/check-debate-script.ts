import assert from 'node:assert/strict';
import {
  buildDebateScript,
  buildMarkdownScript,
  buildPlainTextScript,
  buildScriptFilename,
  roundHeading,
} from '../src/utils/debateScript.ts';
import type { DebateMessage, DebateVerdict } from '../src/types/debate.ts';

const messages: DebateMessage[] = [
  {
    id: 'm1',
    agent: 'affirmative',
    agent_name: 'Affirmative (Pro)',
    role: 'Argues in favour',
    round: 1,
    content: 'Opening for the proposition.\n\nSecond paragraph with detail.',
    timestamp: '2026-12-15T10:00:00.000Z',
    sources: [
      { title: 'Study A', url: 'https://example.org/a', snippet: 'A finding' },
    ],
  },
  {
    id: 'm2',
    agent: 'negative',
    agent_name: 'Negative (Con)',
    role: 'Argues against',
    round: 1,
    content: 'Opening against the proposition.',
    timestamp: '2026-12-15T10:01:00.000Z',
    sources: [
      { title: 'Study B', url: 'https://example.org/b', snippet: 'B finding' },
      { title: 'Study A duplicate', url: 'https://example.org/a/', snippet: 'A duplicate' },
    ],
  },
  {
    id: 'm3',
    agent: 'affirmative',
    agent_name: 'Affirmative (Pro)',
    role: 'Argues in favour',
    round: 2,
    content: 'Rebuttal from the proposition.',
    timestamp: '2026-12-15T10:02:00.000Z',
    sources: [],
  },
  {
    id: 'm4',
    agent: 'negative',
    agent_name: 'Negative (Con)',
    role: 'Argues against',
    round: 2,
    content: 'Counterargument from the opposition.',
    timestamp: 'bad-timestamp',
    sources: [],
  },
  {
    id: 'm5',
    agent: 'affirmative',
    agent_name: 'Affirmative (Pro)',
    role: 'Argues in favour',
    round: 3,
    content: 'Closing for the proposition.',
    timestamp: '2026-12-15T10:04:00.000Z',
    sources: [],
  },
  {
    id: 'm6',
    agent: 'negative',
    agent_name: 'Negative (Con)',
    role: 'Argues against',
    round: 3,
    content: 'Closing against the proposition.',
    timestamp: '2026-12-15T10:05:00.000Z',
    sources: [],
  },
];

const verdict: DebateVerdict = {
  winner: 'Negative',
  affirmative_score: 72,
  negative_score: 89,
  reasoning: 'The Negative offered stronger verified evidence and sharper rebuttals.',
  affirmative_feedback: 'Cite primary data.',
  negative_feedback: 'Keep the closing focused.',
  inconclusive_reason: null,
  rubric_breakdown: {
    affirmative: {
      evidence_quality: 16,
      factual_accuracy: 18,
      logical_reasoning: 15,
      rebuttal_quality: 10,
      argument_completeness: 8,
      citation_integrity: 5,
    },
    negative: {
      evidence_quality: 23,
      factual_accuracy: 22,
      logical_reasoning: 18,
      rebuttal_quality: 13,
      argument_completeness: 9,
      citation_integrity: 4,
    },
  },
  point_comparisons: [
    {
      criterion: 'Evidence Quality',
      affirmative_point: 'Used two studies.',
      negative_point: 'Used four studies and primary data.',
      verdict_note: 'Negative evidence was broader and more recent.',
      edge: 'Negative',
      affirmative_score: 6.4,
      negative_score: 9.2,
    },
  ],
  verification_sources: [
    { title: 'Study C', url: 'https://judge.example/c', snippet: 'Verification finding' },
  ],
  supported_claims: ['Claim corroborated'],
  contradicted_claims: ['Claim contradicted'],
  unverified_claims: ['Claim unverified'],
};

const before = JSON.stringify(messages);
const script = buildDebateScript({
  topic: 'Should cities ban private cars from their centers?',
  totalRounds: 3,
  messages,
  verdict,
  topicBrief: null,
  generatedAt: new Date('2026-12-15T12:30:00.000Z'),
});

assert.equal(JSON.stringify(messages), before, 'export must not mutate debate messages');
assert.equal(script.hasContent, true);
assert.equal(script.messageCount, 6);
assert.deepEqual(script.rounds.map((round) => round.turns.map((turn) => turn.id)), [
  ['m1', 'm2'],
  ['m3', 'm4'],
  ['m5', 'm6'],
]);
assert.equal(script.rounds[0].heading, 'Round 1 — Opening Statements');
assert.equal(script.rounds[1].heading, 'Round 2 — Rebuttals and Counterarguments');
assert.equal(script.rounds[2].heading, 'Round 3 — Closing Statements');
assert.equal(roundHeading(2, 2), 'Round 2 — Rebuttals and Closing Statements');
assert.equal(roundHeading(1, 1), 'Round 1 — Opening Statements and Rebuttals');

// References are deduplicated by URL (trailing slash) and include the Judge source.
assert.deepEqual(
  script.references.map((reference) => reference.url),
  ['https://example.org/a', 'https://example.org/b', 'https://judge.example/c']
);
assert.ok(script.references[0].citedIn.length >= 2);

const markdown = buildMarkdownScript(script);
assert.ok(markdown.indexOf('AFFIRMATIVE (PRO)') < markdown.indexOf('NEGATIVE (CON)'));
assert.ok(markdown.indexOf('Opening for the proposition.') < markdown.indexOf('Opening against the proposition.'));
assert.ok(markdown.indexOf('Rebuttal from the proposition.') < markdown.indexOf('Closing for the proposition.'));
assert.ok(markdown.includes('2026'));
assert.ok(markdown.includes('### Affirmative (Pro) — Round 1 ·'));
assert.ok(markdown.includes('centers?”'), 'question mark in topic is not doubled with a period');
assert.ok(!markdown.includes('?”.'), 'no doubled sentence punctuation after a question');
assert.ok(markdown.includes('[Study A](https://example.org/a)'));
assert.ok(markdown.includes('[Study C](https://judge.example/c)'));
assert.ok(markdown.includes("## Judge’s Final Verdict"));
assert.ok(markdown.includes('**JUDGE:**'));
assert.ok(markdown.includes('**Winner: Negative (Con)**'));
assert.ok(markdown.includes('| Evidence Quality | 25 | 16 | 23 |'));
assert.ok(markdown.includes('Claim corroborated'));
assert.ok(markdown.includes('Claim contradicted'));
assert.ok(markdown.includes('Claim unverified'));
assert.ok(markdown.includes('Research References and Citation URLs'));

const plainText = buildPlainTextScript(script);
assert.ok(plainText.includes('CHEIRAP'));
assert.ok(plainText.includes('AFFIRMATIVE (PRO) ['));
assert.ok(plainText.includes('NEGATIVE (CON) ['));
assert.ok(plainText.includes("JUDGE'S FINAL VERDICT"));
assert.ok(plainText.includes('Winner: Negative (Con)'));
assert.ok(plainText.includes('Evidence Quality'));
assert.ok(plainText.includes('https://example.org/a'));
assert.ok(plainText.includes('https://judge.example/c'));
assert.ok(
  plainText.indexOf('Opening for the proposition.') < plainText.indexOf('Opening against the proposition.')
);
assert.ok(plainText.includes('Second paragraph with detail.'), 'paragraph structure preserved');

// Incomplete debate: messages but no verdict.
const incomplete = buildDebateScript({
  topic: 'Incomplete debate',
  totalRounds: 3,
  messages: messages.slice(0, 2),
  verdict: null,
  topicBrief: null,
  isDebating: false,
  generatedAt: new Date('2026-12-15T12:30:00.000Z'),
});
assert.equal(incomplete.hasContent, true);
assert.equal(incomplete.statusLabel, 'Incomplete — no final verdict');
assert.ok(buildMarkdownScript(incomplete).includes('No final verdict is available.'));
assert.ok(buildPlainTextScript(incomplete).includes('No final verdict is available.'));

// In-progress debate.
const inProgress = buildDebateScript({
  topic: 'In progress',
  totalRounds: 3,
  messages: messages.slice(0, 1),
  verdict: null,
  topicBrief: null,
  isDebating: true,
});
assert.equal(inProgress.statusLabel, 'Debate in progress');

// Empty state: downloads must be disabled.
const empty = buildDebateScript({
  topic: '   ',
  totalRounds: 3,
  messages: [],
  verdict: null,
  topicBrief: null,
});
assert.equal(empty.hasContent, false);
assert.equal(empty.topic, 'Untitled Debate');
assert.equal(empty.statusLabel, 'No debate content');

// Filenames are safe and date-stamped.
assert.equal(
  buildScriptFilename('Should cities ban private cars?', new Date('2026-12-15T12:30:00Z'), 'md'),
  'cheirap-debate-should-cities-ban-private-cars-2026-12-15.md'
);
assert.equal(
  buildScriptFilename('   ', new Date('2026-12-15T12:30:00Z'), 'txt'),
  'cheirap-debate-debate-2026-12-15.txt'
);

console.log('All debate script export checks passed.');
console.log(`Markdown: ${markdown.length} chars | Plain text: ${plainText.length} chars`);
