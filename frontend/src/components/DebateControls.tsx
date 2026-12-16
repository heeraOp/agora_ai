import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Globe,
  Landmark,
  Lock,
  MessageSquare,
  MessageSquareText,
  Play,
  RefreshCw,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { HealthStatus, LLMProvider, ResearchStatus, TopicBrief } from '../types/debate';

// Props passed from App.tsx into the top header and debate controls bar
interface DebateControlsProps {
  topic: string;
  rounds: number;
  webSearch: boolean;
  maxSources: number;
  isDebating: boolean;
  health: HealthStatus | null;
  healthLoading: boolean;
  availableModels: Record<LLMProvider, string[]>;
  providerSwitching: boolean;
  researchStatus: ResearchStatus | null;
  topicBrief: TopicBrief | null;
  speechSupported: boolean;
  speechEnabled: boolean;
  isMuted: boolean;
  onTopicChange: (topic: string) => void;
  onRoundsChange: (rounds: number) => void;
  onWebSearchChange: (enabled: boolean, maxSources: number) => void;
  onStart: () => void;
  onStop: () => void;
  onRefreshHealth: () => void;
  onSwitchProvider: (provider: LLMProvider, model?: string) => void;
  onSpeechEnabledChange: (enabled: boolean) => void;
  onToggleMute: () => void;
}

/**
 * Compact editorial top header bar and centered rectangular topic/controls row.
 */
export function DebateControls({
  topic,
  rounds,
  webSearch,
  maxSources,
  isDebating,
  health,
  healthLoading,
  availableModels,
  providerSwitching,
  researchStatus,
  topicBrief,
  speechSupported,
  speechEnabled,
  isMuted,
  onTopicChange,
  onRoundsChange,
  onWebSearchChange,
  onStart,
  onStop,
  onRefreshHealth,
  onSwitchProvider,
  onSpeechEnabledChange,
  onToggleMute,
}: DebateControlsProps) {
  // Coerce `health?.ollama_connected` (boolean | undefined) into a strict boolean
  const isOllamaConnected = Boolean(health?.ollama_connected);
  const activeProvider: LLMProvider =
    health?.provider === 'nvidia' ||
    health?.provider === 'openrouter' ||
    health?.provider === 'glm' ||
    health?.provider === 'ollama'
      ? health.provider
      : health?.model?.toLowerCase().startsWith('nvidia/')
        ? 'nvidia'
        : 'ollama';
  const PROVIDER_LABELS: Record<LLMProvider, string> = {
    ollama: 'Ollama',
    nvidia: 'NVIDIA',
    openrouter: 'OpenRouter',
    glm: 'GLM',
  };
  const providerLabel = PROVIDER_LABELS[activeProvider];
  const isModelLocked = Boolean(isDebating || health?.session_locked);
  const currentModel = health?.model || '';
  const modelOptions = Array.from(
    new Set(
      [currentModel, ...(availableModels[activeProvider] ?? [])].filter(Boolean)
    )
  );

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
    <div className="bg-[#f8f7f4]">
      {/* 1. Compact Editorial Header Bar */}
      <header className="border-b border-[#d6d3cd] bg-[#f8f7f4]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Left: Temple/Pillar Icon + Serif Cheirap + Subtitle */}
          <div className="flex items-center gap-3 text-gray-900">
            <Landmark className="h-6 w-6 shrink-0 text-gray-800" strokeWidth={1.6} />
            <div>
              <h1 className="font-serif text-lg font-bold tracking-wider uppercase text-gray-900 leading-tight">
                Cheirap
              </h1>
              <p className="text-xs text-gray-600">
                Multi-Agent Debate Arena — Where AI Agents Challenge Ideas.
              </p>
            </div>
          </div>

          {/* Right: Crisp Rectangular Bordered Pills */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Active Provider Connection & Model Pill */}
            <div
              className="flex min-h-[30px] max-w-full items-center gap-1.5 rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-1 text-xs text-gray-700"
              title={
                isModelLocked
                  ? 'Model locked during active session'
                  : (health?.error ?? health?.ollama_url ?? 'Backend status')
              }
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  healthLoading
                    ? 'bg-gray-300'
                    : isOllamaConnected
                      ? 'bg-emerald-600'
                      : 'bg-rose-600'
                }`}
              />
              <span className="whitespace-nowrap font-medium">
                {healthLoading
                  ? 'Checking...'
                  : isOllamaConnected
                    ? providerLabel
                    : `${providerLabel} Offline`}
              </span>
              {!healthLoading && isOllamaConnected && modelOptions.length > 0 && (
                <select
                  aria-label="Select LLM model"
                  value={currentModel}
                  disabled={isModelLocked || providerSwitching}
                  onChange={(e) => onSwitchProvider(activeProvider, e.target.value)}
                  className="max-w-[155px] truncate rounded-xs border border-[#d6d3cd] bg-[#f8f7f4] px-1.5 py-0 text-[11px] leading-5 font-medium text-gray-800 focus:border-gray-700 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                  title={
                    isModelLocked
                      ? 'Model locked during active session'
                      : 'Select model for active provider'
                  }
                >
                  {modelOptions.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              )}
              {isModelLocked && (
                <Lock
                  className="h-3 w-3 shrink-0 text-gray-500"
                  aria-label="Model locked during active session"
                />
              )}
              <button
                type="button"
                onClick={onRefreshHealth}
                disabled={healthLoading}
                className="shrink-0 rounded-sm p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-50"
                aria-label="Refresh connection status"
              >
                <RefreshCw
                  className={`h-3 w-3 ${healthLoading ? 'animate-spin' : ''}`}
                />
              </button>
            </div>

            {/* Compact Provider Switcher Pill (Ollama / NVIDIA / OpenRouter / GLM) */}
            <div
              className="inline-flex min-h-[30px] flex-wrap items-center gap-0.5 rounded-sm border border-[#d6d3cd] bg-white p-0.5"
              role="group"
              aria-label="Switch LLM provider"
            >
              {(['ollama', 'nvidia', 'openrouter', 'glm'] as const).map((prov) => {
                const isActive = activeProvider === prov;
                return (
                  <button
                    key={prov}
                    type="button"
                    disabled={isModelLocked || providerSwitching || isActive}
                    onClick={() => onSwitchProvider(prov)}
                    className={`rounded-xs px-2 py-0.5 text-[11px] leading-4 font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed ${
                      isActive
                        ? 'bg-[#111827] text-white'
                        : 'text-gray-700 hover:bg-[#f8f7f4] disabled:opacity-50'
                    }`}
                    title={
                      isModelLocked
                        ? 'Model locked during active session'
                        : `Switch provider to ${PROVIDER_LABELS[prov]}`
                    }
                  >
                    {PROVIDER_LABELS[prov]}
                  </button>
                );
              })}
            </div>

            {/* Speech Controls */}
            {speechSupported && (
              <>
                <label className="flex cursor-pointer items-center gap-1.5 rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50">
                  <input
                    type="checkbox"
                    checked={speechEnabled}
                    onChange={(e) => onSpeechEnabledChange(e.target.checked)}
                    className="h-3.5 w-3.5 rounded-xs border-gray-400 text-gray-900 focus:ring-0"
                  />
                  <span>Auto-Speech</span>
                </label>

                <button
                  type="button"
                  onClick={onToggleMute}
                  className={`inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-xs font-medium transition-colors ${
                    isMuted
                      ? 'border-rose-300 bg-rose-50 text-rose-800'
                      : 'border-[#d6d3cd] bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                  aria-label={isMuted ? 'Unmute speech' : 'Mute speech'}
                  title={isMuted ? 'Muted (click to unmute)' : 'Sound On (click to mute)'}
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
              </>
            )}

            {/* Web Search Dropdown Button */}
            <div className="relative" ref={searchMenuRef}>
              <button
                type="button"
                disabled={isDebating}
                onClick={() => setSearchMenuOpen((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  webSearch
                    ? 'border-[#d6d3cd] bg-white text-gray-800 hover:bg-gray-50'
                    : 'border-[#d6d3cd] bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
                aria-haspopup="menu"
                aria-expanded={searchMenuOpen}
              >
                <Globe className="h-3.5 w-3.5 text-gray-600" />
                <span>{webSearchLabel}</span>
                <ChevronDown className="h-3 w-3 opacity-70" />
              </button>

              {searchMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 z-20 mt-1 w-48 rounded-sm border border-[#d6d3cd] bg-white py-1 shadow-sm"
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

      {/* 2. Centered Topic & Controls Row */}
      <div className="mx-auto max-w-4xl px-4 py-4 sm:px-6">
        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-center"
        >
          <div className="flex flex-1 flex-col gap-1">
            <label
              htmlFor="debate-topic"
              className="text-xs font-semibold tracking-wide text-[#16202a]"
            >
              Debate Topic
            </label>
            <div className="flex items-center gap-2 rounded-sm border border-[#d6d3cd] bg-[#fffdf8] px-3 py-1.5 transition-colors focus-within:border-[#16202a]">
              <MessageSquareText
                className="h-4 w-4 shrink-0 text-[#16202a]/70"
                aria-hidden="true"
              />
              <input
                id="debate-topic"
                type="text"
                value={topic}
                onChange={(e) => onTopicChange(e.target.value)}
                disabled={isDebating}
                aria-describedby="debate-topic-helper"
                placeholder="Enter a topic to debate"
                className="w-full bg-transparent py-0.5 text-sm text-[#16202a] placeholder:text-gray-400 focus:outline-none disabled:text-gray-500"
              />
            </div>
            <p
              id="debate-topic-helper"
              className="text-[11px] text-[#5d6773]"
            >
              What would you like the agents to debate?
            </p>
          </div>

          <div className="flex items-center justify-end gap-2 sm:mt-5">
            <label
              htmlFor="debate-rounds"
              className="text-xs font-medium text-gray-600"
            >
              Rounds:
            </label>
            {/* `Number(e.target.value)` converts the HTML <select> string value into a TypeScript number */}
            <select
              id="debate-rounds"
              value={rounds}
              onChange={(e) => onRoundsChange(Number(e.target.value))}
              disabled={isDebating}
              className="rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-1.5 text-sm font-medium text-gray-900 focus:border-gray-500 focus:outline-none disabled:bg-gray-50 disabled:text-gray-500"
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
              className={`inline-flex items-center gap-1.5 rounded-sm px-4 py-2 text-xs font-semibold tracking-wider uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                isDebating
                  ? 'border border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100'
                  : 'bg-[#111827] text-white hover:bg-gray-800'
              }`}
            >
              {isDebating ? (
                <>
                  <Square className="h-3 w-3 fill-current" />
                  <span>STOP DEBATE</span>
                </>
              ) : (
                <>
                  <Play className="h-3 w-3 fill-current" />
                  <span>START DEBATE</span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Compact Topic Analyst Brief: the validated motion and research plan */}
        {topicBrief && (
          <div className="mt-2.5 space-y-1.5 text-[11px] text-gray-700">
            <div className="flex flex-wrap items-center justify-center gap-2">
              <span
                className="inline-flex max-w-full items-center gap-1.5 rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-0.5 font-medium"
                title={topicBrief.normalized_motion}
              >
                <MessageSquare className="h-3 w-3 shrink-0 text-gray-500" />
                <span className="truncate">
                  Motion: {topicBrief.normalized_motion}
                </span>
              </span>
              <span className="rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-0.5 font-medium capitalize">
                {topicBrief.motion_type}
              </span>
              <span className="rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-0.5 font-medium">
                Queries:{' '}
                {Object.values(topicBrief.search_queries ?? {}).reduce(
                  (total, bucket) => total + (Array.isArray(bucket) ? bucket.length : 0),
                  0
                )}
              </span>
              {topicBrief.analysis_source === 'fallback' && (
                <span
                  className="rounded-sm border border-amber-300 bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-900"
                  title={topicBrief.analysis_warning || 'Model analysis unavailable'}
                >
                  Fallback plan
                </span>
              )}
              {topicBrief.ambiguity_flags.length > 0 && (
                <span
                  className="rounded-sm border border-amber-300 bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-900"
                  title={topicBrief.ambiguity_flags.join(' | ')}
                >
                  Scope: {topicBrief.ambiguity_flags.length} note
                  {topicBrief.ambiguity_flags.length === 1 ? '' : 's'}
                </span>
              )}
            </div>

            {/* Non-blocking warnings & clarification suggestions (never prevent debating) */}
            {(topicBrief.analysis_warning ||
              topicBrief.clarification_question ||
              topicBrief.ambiguity_flags.length > 0) && (
              <div className="mx-auto max-w-3xl rounded-sm border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-center text-[11px] text-amber-950">
                {topicBrief.analysis_warning && (
                  <p className="font-medium [overflow-wrap:anywhere]">
                    Warning: {topicBrief.analysis_warning}
                  </p>
                )}
                {topicBrief.ambiguity_flags.length > 0 && (
                  <p className="text-amber-900 [overflow-wrap:anywhere]">
                    Scope notes: {topicBrief.ambiguity_flags.join(' • ')}
                  </p>
                )}
                {topicBrief.clarification_question && (
                  <p className="italic text-amber-800 [overflow-wrap:anywhere]">
                    Optional clarification: {topicBrief.clarification_question}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Compact Research Pipeline Telemetry Strip */}
        {researchStatus && (
          <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2 text-[11px] text-gray-700">
            <span className="inline-flex items-center gap-1.5 rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-0.5 font-medium">
              <Globe className="h-3 w-3 text-gray-500" />
              <span>
                Provider:{' '}
                {researchStatus.active_provider === 'tavily'
                  ? 'Tavily'
                  : researchStatus.active_provider === 'duckduckgo'
                    ? 'DuckDuckGo'
                    : 'None'}
              </span>
            </span>
            <span className="rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-0.5 font-medium">
              Results: {researchStatus.total_results}
            </span>
            <span className="rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-0.5 font-medium">
              Extracted: {researchStatus.extracted_pages}
            </span>
            <span className="rounded-sm border border-[#d6d3cd] bg-white px-2.5 py-0.5 font-medium">
              Failed: {researchStatus.failed_extractions}
            </span>
            {researchStatus.fallback_activated && (
              <span
                className="rounded-sm border border-amber-300 bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-900"
                title={researchStatus.fallback_reason || 'Fallback activated'}
              >
                Fallback: DuckDuckGo
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
