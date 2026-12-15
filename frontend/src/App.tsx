import { useEffect, useMemo, useState } from 'react';
import { AgentCard } from './components/AgentCard';
import CheirapLanding from './components/CheirapLanding';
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

type ActiveView = 'landing' | 'playground';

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
const DEMO_TOPIC = 'How should cities balance green space with housing?';
const TOPIC_STORAGE_KEY = 'cheirap_debate_topic_v1';
const ROUNDS_STORAGE_KEY = 'cheirap_debate_rounds_v1';
const VIEW_STORAGE_KEY = 'cheirap_active_view_v1';

/**
 * Root component for the Cheirap Debate Arena.
 * Switches smoothly between the warm editorial landing page (CheirapLanding)
 * and the live multi-agent debate arena (useDebate + useSpeech).
 */
export function App() {
  // Track whether the user is viewing the landing page or the debate playground
  const [activeView, setActiveView] = useState<ActiveView>(() => {
    try {
      const savedView = window.sessionStorage.getItem(VIEW_STORAGE_KEY);
      return savedView === 'playground' ? 'playground' : 'landing';
    } catch {
      return 'landing';
    }
  });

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

  // Persist active view to sessionStorage whenever it changes
  useEffect(() => {
    try {
      window.sessionStorage.setItem(VIEW_STORAGE_KEY, activeView);
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }, [activeView]);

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

  // Cache filtered arrays so they only recompute when `debate.messages` changes
  const affirmativeMessages = useMemo(
    () => debate.messages.filter((m) => m.agent === 'affirmative'),
    [debate.messages]
  );

  const negativeMessages = useMemo(
    () => debate.messages.filter((m) => m.agent === 'negative'),
    [debate.messages]
  );

  // Combine backend status ('idle' | 'thinking') with audio status ('speaking')
  const getDisplayStatus = (agent: AgentId): AgentDisplayStatus => {
    if (speech.speakingSpeaker === agent && !speech.isPaused) return 'speaking';
    return debate.agentStatuses[agent];
  };

  // Switch from landing page into the interactive debate playground
  const handleEnterPlayground = () => {
    setActiveView('playground');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Load the featured landing-page debate question and launch a live demo run
  const handleWatchDemo = () => {
    setTopic(DEMO_TOPIC);
    setActiveView('playground');
    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (!debate.isDebating) {
      speech.cancelSpeech();
      void debate.startDebate(DEMO_TOPIC, rounds, webSearch, maxSources);
    }
  };

  // Return to the editorial landing page without losing existing debate state
  const handleBackToHome = () => {
    setActiveView('landing');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Clear any leftover speech before starting a fresh debate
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

  // Build a read-only export model from the current debate for TXT/Markdown/PDF
  const debateScript = buildDebateScript({
    topic,
    totalRounds: rounds,
    messages: debate.messages,
    verdict: debate.verdict,
    topicBrief: debate.topicBrief,
    isDebating: debate.isDebating,
  });

  // Render the responsive editorial landing page first
  if (activeView === 'landing') {
    return (
      <CheirapLanding
        illustrationSrc="/cheirap-debate.png"
        githubUrl="https://github.com/heeraOp"
        onEnterPlayground={handleEnterPlayground}
        onWatchDemo={handleWatchDemo}
      />
    );
  }

  // Render the live Multi-Agent Debate Arena
  return (
    <>
      <div
        className={`min-h-screen bg-[#f8f7f4] text-gray-900 ${
          debateScript.hasContent ? 'print:hidden' : ''
        }`}
      >
        {/* Responsive Return Bar to switch back to the Landing Page on phone & laptop */}
        <nav
          aria-label="Arena navigation"
          className="border-b border-[#e6dfd1] bg-[#fbf8f1] print:hidden"
        >
          <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-2.5 sm:px-6">
            <button
              type="button"
              onClick={handleBackToHome}
              className="inline-flex min-h-[38px] items-center gap-2 rounded-lg border border-[#dfd5c3] bg-white/80 px-3 py-1.5 text-xs font-semibold text-[#16202a] transition hover:border-[#b47b38] hover:bg-white sm:text-sm"
            >
              <span aria-hidden="true">←</span>
              <span>Back to Home</span>
            </button>

            <span className="text-xs font-medium text-[#5d6773]">
              {debate.isDebating ? 'Live Debate in Progress' : 'CHEIRAP Debate Playground'}
            </span>
          </div>
        </nav>

        {/* Top Header, Hero, and Topic/Controls Bar */}
        <DebateControls
          topic={topic}
          rounds={rounds}
          webSearch={webSearch}
          maxSources={maxSources}
          isDebating={debate.isDebating}
          health={debate.health}
          healthLoading={debate.healthLoading}
          availableModels={debate.availableModels}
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
          onSwitchProvider={(provider, model) =>
            void debate.switchProvider(provider, model)
          }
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

          {/* Three-Column Debate Arena (stacks vertically on phone/tablet, 3 columns on laptop) */}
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