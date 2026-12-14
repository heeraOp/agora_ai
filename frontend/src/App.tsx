import { useMemo, useState } from 'react';
import { AgentCard } from './components/AgentCard';
import { DebateControls } from './components/DebateControls';
import { Transcript } from './components/Transcript';
import { VerdictCard } from './components/VerdictCard';
import { useDebate } from './hooks/useDebate';
import { useSpeech } from './hooks/useSpeech';
import type { AgentDisplayStatus, AgentId, DebateMessage, DebateVerdict } from './types/debate';

/**
 * Formats the Judge's final verdict into a natural spoken sentence
 * for the browser's text-to-speech engine.
 */
function formatVerdictSpeech(verdict: DebateVerdict): string {
  return `The debate has concluded. Winner: ${verdict.winner}. Affirmative scored ${verdict.affirmative_score}, Negative scored ${verdict.negative_score}. ${verdict.reasoning}`;
}

/**
 * Root component for the Agora AI Debate Arena.
 * Connects the debate SSE stream (useDebate) with sequential speech output (useSpeech)
 * and renders the controls, three-column arena, and live transcript.
 */
export function App() {
  // Controlled form state for the debate topic and number of rounds
  const [topic, setTopic] = useState(
    'Should artificial intelligence development be open-source?'
  );
  const [rounds, setRounds] = useState(2);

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
    if (speech.speakingSpeaker === agent) return 'speaking';
    return debate.agentStatuses[agent];
  };

  // Clear any leftover speech before starting a fresh debate;
  // `void` explicitly marks the returned Promise as intentionally un-awaited.
  const handleStart = () => {
    speech.cancelSpeech();
    void debate.startDebate(topic, rounds);
  };

  // Replay an individual debater message on demand
  const handleReplayMessage = (msg: DebateMessage) => {
    speech.replaySpeech(msg.content, msg.agent, msg.id);
  };

  // Replay the Judge's verdict on demand
  const handleReplayVerdict = (verdict: DebateVerdict) => {
    speech.replaySpeech(formatVerdictSpeech(verdict), 'judge', 'verdict');
  };

  return (
    <div className="min-h-screen bg-white text-gray-900">
      {/* Top Header & Debate Configuration Bar */}
      <DebateControls
        topic={topic}
        rounds={rounds}
        isDebating={debate.isDebating}
        currentRound={debate.currentRound}
        health={debate.health}
        healthLoading={debate.healthLoading}
        speechSupported={speech.speechSupported}
        speechEnabled={speech.speechEnabled}
        isMuted={speech.isMuted}
        onTopicChange={setTopic}
        onRoundsChange={setRounds}
        onStart={handleStart}
        onStop={debate.stopDebate}
        onRefreshHealth={() => void debate.refreshHealth()}
        onSpeechEnabledChange={speech.setSpeechEnabled}
        onToggleMute={speech.toggleMute}
      />

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {/* Error Banner shown if the backend returns an error or network fails */}
        {debate.error && (
          <div
            role="alert"
            className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
          >
            {debate.error}
          </div>
        )}

        {/* Three-Column Debate Arena (stacks vertically on smaller screens) */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          {/* Left: Affirmative ("Pro") Agent */}
          <AgentCard
            side="affirmative"
            name={affirmativeMessages[0]?.agent_name || 'Affirmative'}
            role={affirmativeMessages[0]?.role || 'Argues in favour'}
            status={getDisplayStatus('affirmative')}
            messages={affirmativeMessages}
            speechSupported={speech.speechSupported}
            isMuted={speech.isMuted}
            onReplay={handleReplayMessage}
          />

          {/* Center: AI Judge & Final Verdict */}
          <VerdictCard
            status={getDisplayStatus('judge')}
            isDebating={debate.isDebating}
            currentRound={debate.currentRound}
            verdict={debate.verdict}
            speechSupported={speech.speechSupported}
            isMuted={speech.isMuted}
            onReplayVerdict={handleReplayVerdict}
          />

          {/* Right: Negative ("Con") Agent */}
          <AgentCard
            side="negative"
            name={negativeMessages[0]?.agent_name || 'Negative'}
            role={negativeMessages[0]?.role || 'Argues against'}
            status={getDisplayStatus('negative')}
            messages={negativeMessages}
            speechSupported={speech.speechSupported}
            isMuted={speech.isMuted}
            onReplay={handleReplayMessage}
          />
        </div>

        {/* Chronological Live Debate Transcript */}
        <Transcript
          messages={debate.messages}
          speakingMessageId={speech.speakingMessageId}
          speechSupported={speech.speechSupported}
          isMuted={speech.isMuted}
          onReplay={handleReplayMessage}
        />
      </main>
    </div>
  );
}

export default App;
