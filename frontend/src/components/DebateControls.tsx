import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Globe,
  Landmark,
  MessageSquare,
  Play,
  RefreshCw,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { HealthStatus } from '../types/debate';

// Props passed from App.tsx into the top header, hero, and debate controls bar
interface DebateControlsProps {
  topic: string;
  rounds: number;
  webSearch: boolean;
  maxSources: number;
  isDebating: boolean;
  health: HealthStatus | null;
  healthLoading: boolean;
  speechSupported: boolean;
  speechEnabled: boolean;
  isMuted: boolean;
  onTopicChange: (topic: string) => void;
  onRoundsChange: (rounds: number) => void;
  onWebSearchChange: (enabled: boolean, maxSources: number) => void;
  onStart: () => void;
  onStop: () => void;
  onRefreshHealth: () => void;
  onSpeechEnabledChange: (enabled: boolean) => void;
  onToggleMute: () => void;
}

/**
 * Clean inline SVG laurel wreath icon rendered above the hero title.
 */
function LaurelWreathSvg({ className = 'h-8 w-8' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Left laurel branch */}
      <path
        d="M28 34C18 31 11 23 11 12"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M11 12C8 14 7 18 11 19C14 17 14 14 11 12Z"
        fill="currentColor"
        opacity="0.85"
      />
      <path
        d="M12 20C8 21 8 25 12 26C15 24 15 21 12 20Z"
        fill="currentColor"
        opacity="0.85"
      />
      <path
        d="M17 27C13 28 14 32 18 32C20 30 20 28 17 27Z"
        fill="currentColor"
        opacity="0.85"
      />
      {/* Right laurel branch */}
      <path
        d="M36 34C46 31 53 23 53 12"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M53 12C56 14 57 18 53 19C50 17 50 14 53 12Z"
        fill="currentColor"
        opacity="0.85"
      />
      <path
        d="M52 20C56 21 56 25 52 26C49 24 49 21 52 20Z"
        fill="currentColor"
        opacity="0.85"
      />
      <path
        d="M47 27C51 28 50 32 46 32C44 30 44 28 47 27Z"
        fill="currentColor"
        opacity="0.85"
      />
    </svg>
  );
}

/**
 * Top navigation bar, centered editorial hero header, and rounded topic/controls bar.
 */
export function DebateControls({
  topic,
  rounds,
  webSearch,
  maxSources,
  isDebating,
  health,
  healthLoading,
  speechSupported,
  speechEnabled,
  isMuted,
  onTopicChange,
  onRoundsChange,
  onWebSearchChange,
  onStart,
  onStop,
  onRefreshHealth,
  onSpeechEnabledChange,
  onToggleMute,
}: DebateControlsProps) {
  // Coerce `health?.ollama_connected` (boolean | undefined) into a strict boolean
  const isOllamaConnected = Boolean(health?.ollama_connected);

  // Local UI state for opening/closing the Web Search dropdown menu
  const [searchMenuOpen, setSearchMenuOpen] = useState(false);
  const searchMenuRef = useRef<HTMLDivElement | null>(null);

  // Close the Web Search dropdown when clicking anywhere outside it
  useEffect(() => {
    if (!searchMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        searchMenuRef.current &&
        !searchMenuRef.current.contains(event.target as Node)
      ) {
        setSearchMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [searchMenuOpen]);

  // `React.FormEvent` is the TypeScript type for HTML form submit events.
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isDebating) {
      onStop();
    } else {
      onStart();
    }
  };

  const webSearchLabel = webSearch
    ? `Web Search: On (${maxSources})`
    : 'Web Search: Off';

  return (
    <div className="bg-white">
      {/* 1. Top Header Bar */}
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Left: Temple/Pillar Icon + Brand Name */}
          <div className="flex items-center gap-2 text-gray-900">
            <Landmark className="h-5 w-5 text-gray-800" />
            <span className="font-serif text-base font-semibold tracking-tight">
              Agora AI
            </span>
          </div>

          {/* Right: Ollama Status Pill, Auto-Speech Toggle, Mute Button, and Web Search Dropdown */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Ollama Connection Pill */}
            <div
              className="flex items-center gap-2 rounded-full border border-gray-200 bg-white px-3 py-1 text-xs text-gray-700"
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
              <button
                type="button"
                onClick={onRefreshHealth}
                disabled={healthLoading}
                className="rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50"
                aria-label="Refresh connection status"
              >
                <RefreshCw
                  className={`h-3 w-3 ${healthLoading ? 'animate-spin' : ''}`}
                />
              </button>
            </div>

            {/* Speech Controls */}
            {speechSupported && (
              <>
                <label className="flex cursor-pointer items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50">
                  <input
                    type="checkbox"
                    checked={speechEnabled}
                    onChange={(e) => onSpeechEnabledChange(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-gray-300 text-gray-900 focus:ring-0"
                  />
                  <span>Auto-Speech</span>
                </label>

                <button
                  type="button"
                  onClick={onToggleMute}
                  className={`inline-flex items-center justify-center rounded-full border p-1.5 text-xs transition-colors ${
                    isMuted
                      ? 'border-rose-200 bg-rose-50 text-rose-700'
                      : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                  aria-label={isMuted ? 'Unmute speech' : 'Mute speech'}
                  title={isMuted ? 'Muted (click to unmute)' : 'Sound On (click to mute)'}
                >
                  {isMuted ? (
                    <VolumeX className="h-3.5 w-3.5" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                </button>
              </>
            )}

            {/* Web Search Dropdown Button */}
            <div className="relative" ref={searchMenuRef}>
              <button
                type="button"
                disabled={isDebating}
                onClick={() => setSearchMenuOpen((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  webSearch
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-50'
                    : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
                }`}
                aria-haspopup="menu"
                aria-expanded={searchMenuOpen}
              >
                <Globe className="h-3.5 w-3.5" />
                <span>{webSearchLabel}</span>
                <ChevronDown className="h-3 w-3 opacity-70" />
              </button>

              {searchMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 z-20 mt-1.5 w-48 rounded-lg border border-gray-200 bg-white py-1 shadow-sm"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onWebSearchChange(true, 3);
                      setSearchMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-gray-50 ${
                      webSearch && maxSources === 3
                        ? 'font-semibold text-emerald-700'
                        : 'text-gray-700'
                    }`}
                  >
                    <span>On (3 sources / turn)</span>
                    {webSearch && maxSources === 3 && <span>✓</span>}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onWebSearchChange(true, 5);
                      setSearchMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-gray-50 ${
                      webSearch && maxSources === 5
                        ? 'font-semibold text-emerald-700'
                        : 'text-gray-700'
                    }`}
                  >
                    <span>On (5 sources / turn)</span>
                    {webSearch && maxSources === 5 && <span>✓</span>}
                  </button>
                  <div className="my-1 border-t border-gray-100" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onWebSearchChange(false, maxSources);
                      setSearchMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-gray-50 ${
                      !webSearch
                        ? 'font-semibold text-gray-900'
                        : 'text-gray-600'
                    }`}
                  >
                    <span>Off (LLM knowledge only)</span>
                    {!webSearch && <span>✓</span>}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* 2. Centered Hero Header */}
      <div className="mx-auto max-w-5xl px-4 pt-7 pb-5 text-center sm:px-6">
        <div className="mx-auto mb-2 flex justify-center text-gray-700">
          <LaurelWreathSvg className="h-8 w-12" />
        </div>
        <h1 className="font-serif text-2xl font-semibold tracking-tight text-gray-900 sm:text-3xl">
          Agora AI — Multi-Agent Debate Arena
        </h1>
        {/* Subtitle flanked by subtle horizontal divider lines */}
        <div className="mx-auto mt-2 flex max-w-md items-center justify-center gap-3">
          <span className="h-px flex-1 bg-gray-200" />
          <p className="text-xs font-medium tracking-wide text-gray-500 sm:text-sm">
            Where AI Agents Challenge Ideas.
          </p>
          <span className="h-px flex-1 bg-gray-200" />
        </div>
      </div>

      {/* 3. Topic & Controls Bar */}
      <div className="mx-auto max-w-4xl px-4 pb-6 sm:px-6">
        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-2.5 rounded-2xl border border-gray-200 bg-white p-2 shadow-xs sm:flex-row sm:items-center sm:rounded-full sm:pl-4"
        >
          <div className="flex flex-1 items-center gap-2.5">
            <MessageSquare className="h-4 w-4 shrink-0 text-gray-400" />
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
              className="w-full bg-transparent py-1.5 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none disabled:text-gray-500"
            />
          </div>

          <div className="flex items-center justify-end gap-2 sm:border-l sm:border-gray-200 sm:pl-3">
            <label
              htmlFor="debate-rounds"
              className="text-xs font-medium text-gray-500"
            >
              Rounds
            </label>
            {/* `Number(e.target.value)` converts the HTML <select> string value into a TypeScript number */}
            <select
              id="debate-rounds"
              value={rounds}
              onChange={(e) => onRoundsChange(Number(e.target.value))}
              disabled={isDebating}
              className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-sm font-medium text-gray-900 focus:border-gray-400 focus:outline-none disabled:bg-gray-50 disabled:text-gray-500"
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>

            <button
              type="submit"
              disabled={!isDebating && !topic.trim()}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                isDebating
                  ? 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                  : 'bg-gray-900 text-white hover:bg-gray-800'
              }`}
            >
              {isDebating ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>Stop Debate</span>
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
    </div>
  );
}
