import { useEffect, useMemo, useState } from 'react';
import { AgentCard } from './components/AgentCard';
import { DebateControls } from './components/DebateControls';
import { DebateScriptPrint } from './components/DebateScriptPrint';
import { JudgeCard } from './components/JudgeCard';
import { Transcript } from './components/Transcript';
import { VerdictCard } from './components/VerdictCard';
import { useDebate } from './hooks/useDebate';
import { useSpeech } from './hooks/useSpeech';
import { buildDebateScript } from './utils/debateScript';
import type {
  AgentDisplayStatus,
  AgentId,
  DebateMessage,
  DebateVerdict,
} from './types/debate';

/**
 * Formats the Judge's final verdict into a natural spoken sentence
 * for the browser's text-to-speech engine.
 */
function formatVerdictSpeech(verdict: DebateVerdict): string {
  const outcomeSentence =
    verdict.winner === 'Inconclusive'
      ? 'The verdict is inconclusive.'
      : verdict.winner === 'Draw'
        ? 'The debate ended in a draw.'
        : `Winner: ${verdict.winner}.`;

  return `The debate has concluded. ${outcomeSentence} Affirmative scored ${(
    verdict.affirmative_score / 10
  ).toFixed(1)} out of 10, Negative scored ${(
    verdict.negative_score / 10
  ).toFixed(1)} out of 10. ${verdict.reasoning}`;
}

const DEFAULT_TOPIC = 'Should artificial intelligence development be open-source?';
const TOPIC_STORAGE_KEY = 'cheirap_debate_topic_v1';
const ROUNDS_STORAGE_KEY = 'cheirap_debate_rounds_v1';

/**
 * Root component for the Cheirap Debate Arena.
 * Connects the debate SSE stream (useDebate) with sequential speech output (useSpeech)
 * and renders the header, hero, controls, three-column arena, and bottom two-column
 * transcript & verdict section.
 */
export function App() {
  // Controlled form state for the debate topic, rounds (default 3), and web search settings.
  // Lazy initializers restore topic & rounds from sessionStorage across page refreshes.
  const [topic, setTopic] = useState<string>(() => {
    try {
      const saved = window.sessionStorage.getItem(TOPIC_STORAGE_KEY);
      return saved !== null ? saved : DEFAULT_TOPIC;
    } catch {
      return DEFAULT_TOPIC;
    }
  });
  const [rounds, setRounds] = useState<number>(() => {
    try {
      const saved = window.sessionStorage.getItem(ROUNDS_STORAGE_KEY);
      if (saved === null) return 3;
      const parsed = Number.parseInt(saved, 10);
      if (Number.isNaN(parsed)) return 3;
      return Math.min(5, Math.max(1, parsed));
    } catch {
      return 3;
    }
  });
  const [webSearch, setWebSearch] = useState(true);
  const [maxSources, setMaxSources] = useState(3);

  // Persist topic to sessionStorage whenever it changes
  useEffect(() => {
    try {
      window.sessionStorage.setItem(TOPIC_STORAGE_KEY, topic);
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }, [topic]);

  // Persist rounds to sessionStorage whenever it changes
  useEffect(() => {
    try {
      window.sessionStorage.setItem(ROUNDS_STORAGE_KEY, String(rounds));
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }, [rounds]);

  // Manage queued browser text-to-speech
  const speech = useSpeech();

  // Manage backend health checks and the SSE debate stream
  const debate = useDebate({
    // Automatically queue each new agent argument for speech
    onMessage: (msg) => {
      speech.enqueueSpeech(msg.content, msg.agent, msg.id);
    },
    // Automatically queue the Judge's final verdict for speech
    onVerdict: (verdict) => {
      speech.enqueueSpeech(formatVerdictSpeech(verdict), 'judge', 'verdict');
    },
    // Stop any queued or active speech when the user clicks Stop
    onStop: () => {
      speech.cancelSpeech();
    },
  });

  // `useMemo` caches the filtered array so it only recomputes when `debate.messages` changes,
  // avoiding unnecessary re-filtering on unrelated renders (like speech status updates).
  const affirmativeMessages = useMemo(
    () => debate.messages.filter((m) => m.agent === 'affirmative'),
    [debate.messages]
  );

  const negativeMessages = useMemo(
    () => debate.messages.filter((m) => m.agent === 'negative'),
    [debate.messages]
  );

  // Combine backend status ('idle' | 'thinking') with audio status ('speaking')
  // so an agent shows "Speaking" while its audio is actively playing in the browser.
  const getDisplayStatus = (agent: AgentId): AgentDisplayStatus => {
    if (speech.speakingSpeaker === agent && !speech.isPaused) return 'speaking';
    return debate.agentStatuses[agent];
  };

  // Clear any leftover speech before starting a fresh debate;
  // `void` explicitly marks the returned Promise as intentionally un-awaited.
  const handleStart = () => {
    speech.cancelSpeech();
    void debate.startDebate(topic, rounds, webSearch, maxSources);
  };

  const handleWebSearchChange = (enabled: boolean, sources: number) => {
    setWebSearch(enabled);
    setMaxSources(sources);
  };

  // Replay an individual debater message on demand
  const handleReplayMessage = (msg: DebateMessage) => {
    speech.replaySpeech(msg.content, msg.agent, msg.id);
  };

  // Toggle play/pause for a specific argument message
  const handleTogglePlayPauseMessage = (msg: DebateMessage) => {
    speech.togglePlayPause(msg.content, msg.agent, msg.id);
  };

  // Replay the Judge's verdict on demand
  const handleReplayVerdict = (verdict: DebateVerdict) => {
    speech.replaySpeech(formatVerdictSpeech(verdict), 'judge', 'verdict');
  };

  // Build a read-only export model from the current debate. It powers the
  // TXT/Markdown downloads and the dedicated print/PDF layout.
  const debateScript = buildDebateScript({
    topic,
    totalRounds: rounds,
    messages: debate.messages,
    verdict: debate.verdict,
    topicBrief: debate.topicBrief,
    isDebating: debate.isDebating,
  });

  return (
    <>
      <div
        className={`min-h-screen bg-[#f8f7f4] text-gray-900 ${
          debateScript.hasContent ? 'print:hidden' : ''
        }`}
      >
        {/* Top Header, Hero, and Topic/Controls Bar */}
        <DebateControls
          topic={topic}
          rounds={rounds}
          webSearch={webSearch}
          maxSources={maxSources}
          isDebating={debate.isDebating}
          health={debate.health}
          healthLoading={debate.healthLoading}
          providerSwitching={debate.providerSwitching}
          researchStatus={debate.researchStatus}
          topicBrief={debate.topicBrief}
          speechSupported={speech.speechSupported}
          speechEnabled={speech.speechEnabled}
          isMuted={speech.isMuted}
          onTopicChange={setTopic}
          onRoundsChange={setRounds}
          onWebSearchChange={handleWebSearchChange}
          onStart={handleStart}
          onStop={debate.stopDebate}
          onRefreshHealth={() => void debate.refreshHealth()}
          onSwitchProvider={(provider) => void debate.switchProvider(provider)}
          onSpeechEnabledChange={speech.setSpeechEnabled}
          onToggleMute={speech.toggleMute}
        />

        <main className="mx-auto max-w-7xl space-y-6 px-4 pb-10 sm:px-6">
          {/* Error Banner shown if the backend returns an error or network fails */}
          {debate.error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900"
            >
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {debate.error}
              </span>
              {debate.canRetryJudge && (
                <button
                  type="button"
                  onClick={() =>
                    void debate.retryJudge(topic, rounds, webSearch, maxSources)
                  }
                  className="shrink-0 rounded-sm border border-rose-800 bg-rose-900 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-800"
                >
                  Retry Jury Evaluation
                </button>
              )}
            </div>
          )}

          {/* Three-Column Debate Arena (stacks vertically on smaller screens) */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {/* Left: Affirmative ("Pro") Agent */}
            <AgentCard
              side="affirmative"
              name={affirmativeMessages[0]?.agent_name || 'Affirmative'}
              role={affirmativeMessages[0]?.role || 'Argues in favour of the topic'}
              status={getDisplayStatus('affirmative')}
              totalRounds={rounds}
              messages={affirmativeMessages}
              speechSupported={speech.speechSupported}
              isMuted={speech.isMuted}
              speakingMessageId={speech.speakingMessageId}
              isPaused={speech.isPaused}
              onReplay={handleReplayMessage}
              onTogglePlayPause={handleTogglePlayPauseMessage}
            />

            {/* Center: AI Judge (Moderator & Evaluator) */}
            <JudgeCard
              status={getDisplayStatus('judge')}
              isDebating={debate.isDebating}
              currentRound={debate.currentRound}
              totalRounds={rounds}
              messageCount={debate.messages.length}
              latestAffirmative={
                affirmativeMessages[affirmativeMessages.length - 1] ?? null
              }
              latestNegative={
                negativeMessages[negativeMessages.length - 1] ?? null
              }
              verdict={debate.verdict}
            />

            {/* Right: Negative ("Con") Agent */}
            <AgentCard
              side="negative"
              name={negativeMessages[0]?.agent_name || 'Negative'}
              role={negativeMessages[0]?.role || 'Argues against the topic'}
              status={getDisplayStatus('negative')}
              totalRounds={rounds}
              messages={negativeMessages}
              speechSupported={speech.speechSupported}
              isMuted={speech.isMuted}
              speakingMessageId={speech.speakingMessageId}
              isPaused={speech.isPaused}
              onReplay={handleReplayMessage}
              onTogglePlayPause={handleTogglePlayPauseMessage}
            />
          </div>

          {/* Bottom Two-Column Section: Transcript (Left) + Final Verdict (Right) */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Transcript
              messages={debate.messages}
              verdict={debate.verdict}
              currentRound={debate.currentRound}
              totalRounds={rounds}
              script={debateScript}
              speakingMessageId={speech.speakingMessageId}
              speechSupported={speech.speechSupported}
              isMuted={speech.isMuted}
              onReplay={handleReplayMessage}
              onReplayVerdict={handleReplayVerdict}
            />

            <VerdictCard
              verdict={debate.verdict}
              isDebating={debate.isDebating}
              canRetryJudge={debate.canRetryJudge}
              onRetryJudge={() =>
                void debate.retryJudge(topic, rounds, webSearch, maxSources)
              }
              speechSupported={speech.speechSupported}
              isMuted={speech.isMuted}
              onReplayVerdict={handleReplayVerdict}
            />
          </div>
        </main>
      </div>

      {debateScript.hasContent && <DebateScriptPrint script={debateScript} />}
    </>
  );
}

export default App;
