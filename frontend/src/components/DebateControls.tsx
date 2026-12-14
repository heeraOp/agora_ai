import { RefreshCw, Volume2, VolumeX, Play, Square } from 'lucide-react';
import type { HealthStatus } from '../types/debate';

// Props passed from App.tsx into the top control bar.
// Event handler props like `(topic: string) => void` describe callback functions that return nothing (`void`).
interface DebateControlsProps {
  topic: string;
  rounds: number;
  isDebating: boolean;
  currentRound: number;
  health: HealthStatus | null;
  healthLoading: boolean;
  speechSupported: boolean;
  speechEnabled: boolean;
  isMuted: boolean;
  onTopicChange: (topic: string) => void;
  onRoundsChange: (rounds: number) => void;
  onStart: () => void;
  onStop: () => void;
  onRefreshHealth: () => void;
  onSpeechEnabledChange: (enabled: boolean) => void;
  onToggleMute: () => void;
}

/**
 * Top header and control bar for configuring the debate topic, rounds,
 * Ollama connection status, and browser speech synthesis settings.
 */
export function DebateControls({
  topic,
  rounds,
  isDebating,
  currentRound,
  health,
  healthLoading,
  speechSupported,
  speechEnabled,
  isMuted,
  onTopicChange,
  onRoundsChange,
  onStart,
  onStop,
  onRefreshHealth,
  onSpeechEnabledChange,
  onToggleMute,
}: DebateControlsProps) {
  // Coerce `health?.ollama_connected` (boolean | undefined) into a strict boolean
  const isOllamaConnected = Boolean(health?.ollama_connected);

  // `React.FormEvent` is the TypeScript type for HTML form submit events.
  // `e.preventDefault()` stops the browser from reloading the page on submit.
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isDebating) {
      onStop();
    } else {
      onStart();
    }
  };

  return (
    <header className="border-b border-gray-200 bg-white">
      <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6">
        {/* Top Row: Title, active round badge, Ollama status, and Speech controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-semibold tracking-tight text-gray-900">
              Agora AI Debate Arena
            </h1>
            {/* Show the current round pill only while a debate is actively running */}
            {isDebating && currentRound > 0 && (
              <span className="rounded-full border border-gray-200 bg-gray-50 px-2.5 py-0.5 text-xs font-medium text-gray-700">
                Round {currentRound} of {rounds}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Ollama Connection Indicator (green dot if connected, red if disconnected) */}
            <div
              className="flex items-center gap-2 rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs text-gray-700"
              title={health?.error ?? health?.ollama_url ?? 'Backend status'}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  healthLoading
                    ? 'bg-gray-300'
                    : isOllamaConnected
                      ? 'bg-emerald-500'
                      : 'bg-rose-500'
                }`}
              />
              <span className="font-medium">
                {healthLoading
                  ? 'Checking...'
                  : isOllamaConnected
                    ? `Ollama: ${health?.model || 'Connected'}`
                    : 'Ollama Disconnected'}
              </span>
              {/* Manual refresh button to re-check backend health */}
              <button
                type="button"
                onClick={onRefreshHealth}
                disabled={healthLoading}
                className="ml-1 rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50"
                aria-label="Refresh connection status"
              >
                <RefreshCw className={`h-3 w-3 ${healthLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {/* Speech Controls (hidden if the browser does not support Web Speech API) */}
            {speechSupported && (
              <div className="flex items-center gap-2">
                {/* Controlled checkbox: `checked` comes from React state, `onChange` updates it */}
                <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50">
                  <input
                    type="checkbox"
                    checked={speechEnabled}
                    onChange={(e) => onSpeechEnabledChange(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-gray-300 text-gray-900 focus:ring-0"
                  />
                  <span>Auto-Speech</span>
                </label>

                {/* Mute / Unmute button that immediately silences active speech */}
                <button
                  type="button"
                  onClick={onToggleMute}
                  className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    isMuted
                      ? 'border-rose-200 bg-rose-50 text-rose-700'
                      : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                  aria-label={isMuted ? 'Unmute speech' : 'Mute speech'}
                >
                  {isMuted ? (
                    <>
                      <VolumeX className="h-3.5 w-3.5" />
                      <span>Muted</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-3.5 w-3.5" />
                      <span>Sound On</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Row: Topic Input, Round Selector, and Start / Stop Button */}
        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-3 sm:flex-row sm:items-center"
        >
          <div className="flex-1">
            <label htmlFor="debate-topic" className="sr-only">
              Debate Topic
            </label>
            <input
              id="debate-topic"
              type="text"
              value={topic}
              onChange={(e) => onTopicChange(e.target.value)}
              disabled={isDebating}
              placeholder="Enter a debate topic (e.g., Should AI systems be open-source?)"
              className="w-full rounded-md border border-gray-200 bg-white px-3.5 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none disabled:bg-gray-50 disabled:text-gray-500"
            />
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="debate-rounds"
              className="text-xs font-medium text-gray-600"
            >
              Rounds
            </label>
            {/* `Number(e.target.value)` converts the HTML <select> string value into a TypeScript number */}
            <select
              id="debate-rounds"
              value={rounds}
              onChange={(e) => onRoundsChange(Number(e.target.value))}
              disabled={isDebating}
              className="rounded-md border border-gray-200 bg-white px-2.5 py-2 text-sm text-gray-900 focus:border-gray-400 focus:outline-none disabled:bg-gray-50 disabled:text-gray-500"
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>

            {/* Primary action button: switches between Start Debate and Stop */}
            <button
              type="submit"
              disabled={!isDebating && !topic.trim()}
              className={`inline-flex items-center gap-1.5 rounded-md px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                isDebating
                  ? 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                  : 'bg-gray-900 text-white hover:bg-gray-800'
              }`}
            >
              {isDebating ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>Stop</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" />
                  <span>Start Debate</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </header>
  );
}
