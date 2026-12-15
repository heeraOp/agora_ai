import { useCallback, useEffect, useRef, useState } from 'react';
import {
  API_BASE_URL,
  extractApiError,
  getApiHeaders,
  parseJsonResponse,
} from '../config/api';
import type {
  AgentBackendStatus,
  AgentId,
  DebateErrorEvent,
  DebateMessage,
  DebateStatusEvent,
  DebateVerdict,
  HealthStatus,
  LLMProvider,
  ResearchStatus,
  TopicBrief,
} from '../types/debate';

const MAX_SSE_RECONNECTS = 2;
const SSE_RECONNECT_DELAY_MS = 1500;
const HEALTH_TIMEOUT_MS = 8000;

// Optional callbacks so the parent component can react to new messages, verdicts, or stops
interface UseDebateOptions {
  onMessage?: (message: DebateMessage) => void;
  onVerdict?: (verdict: DebateVerdict) => void;
  onStop?: () => void;
}

// Values and actions returned by the useDebate hook.
// `Record<AgentId, AgentBackendStatus>` is a TypeScript utility type creating an object
// whose keys must be every AgentId ('affirmative' | 'negative' | 'judge').
interface UseDebateReturn {
  health: HealthStatus | null;
  healthLoading: boolean;
  availableModels: Record<LLMProvider, string[]>;
  providerSwitching: boolean;
  isDebating: boolean;
  currentRound: number;
  agentStatuses: Record<AgentId, AgentBackendStatus>;
  messages: DebateMessage[];
  verdict: DebateVerdict | null;
  researchStatus: ResearchStatus | null;
  topicBrief: TopicBrief | null;
  error: string | null;
  canRetryJudge: boolean;
  refreshHealth: () => Promise<void>;
  switchProvider: (provider: LLMProvider, model?: string) => Promise<void>;
  startDebate: (
    topic: string,
    rounds: number,
    webSearch?: boolean,
    maxSources?: number
  ) => Promise<void>;
  retryJudge: (
    topic: string,
    rounds: number,
    webSearch?: boolean,
    maxSources?: number
  ) => Promise<void>;
  stopDebate: () => void;
}

// Default idle status for all three agents before a debate starts or after it ends
const INITIAL_STATUSES: Record<AgentId, AgentBackendStatus> = {
  affirmative: 'idle',
  negative: 'idle',
  judge: 'idle',
};

/**
 * Parses a single Server-Sent Events (SSE) block (lines separated by \n) into event name and JSON data.
 * Standard SSE format looks like:
 *   event: message
 *   data: {"id": "...", ...}
 */
function parseSseBlock(block: string): { event: string; data: string } | null {
  // Split on both Windows (\r\n) and Unix (\n) newlines
  const lines = block.split(/\r?\n/);
  let event = 'message';
  const dataLines: string[] = [];

  for (const line of lines) {
    // Skip empty lines and SSE comment/keepalive lines starting with ":"
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      event = line.slice('event:'.length).trim();
    } else if (line.startsWith('data:')) {
      // SSE allows multiple `data:` lines per event, which are joined with '\n'
      dataLines.push(line.slice('data:'.length).trimStart());
    }
  }

  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join('\n') };
}

const SESSION_STORAGE_KEY = 'agora_debate_session_v1';

interface PersistedDebateSession {
  debateId: string | null;
  isDebating: boolean;
  messages: DebateMessage[];
  currentRound: number;
  verdict: DebateVerdict | null;
}

/**
 * Safely reads saved debate session state from browser sessionStorage.
 * Returns empty defaults if nothing is saved or JSON parsing fails.
 */
function loadSessionState(): PersistedDebateSession {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return {
        debateId: null,
        isDebating: false,
        messages: [],
        currentRound: 0,
        verdict: null,
      };
    }
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      return {
        debateId: null,
        isDebating: false,
        messages: [],
        currentRound: 0,
        verdict: null,
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedDebateSession>;
    return {
      debateId: typeof parsed.debateId === 'string' ? parsed.debateId : null,
      isDebating: Boolean(parsed.isDebating),
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      currentRound:
        typeof parsed.currentRound === 'number' ? parsed.currentRound : 0,
      verdict: parsed.verdict ?? null,
    };
  } catch {
    return {
      debateId: null,
      isDebating: false,
      messages: [],
      currentRound: 0,
      verdict: null,
    };
  }
}

/**
 * Custom hook that manages backend health checks and the SSE debate stream,
 * including reconnecting to an active backend debate session across browser refreshes.
 */
export function useDebate(options: UseDebateOptions = {}): UseDebateReturn {
  // `useState` holds reactive UI state; updating any of these re-renders consuming components.
  // Lazy initializers `() => loadSessionState()...` restore the current tab's debate on refresh.
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthLoading, setHealthLoading] = useState<boolean>(true);
  const [availableModels, setAvailableModels] = useState<Record<LLMProvider, string[]>>({
    ollama: [],
    nvidia: [],
    openrouter: [],
    glm: [],
  });
  const [providerSwitching, setProviderSwitching] = useState<boolean>(false);
  const [debateId, setDebateId] = useState<string | null>(
    () => loadSessionState().debateId
  );
  const [isDebating, setIsDebating] = useState<boolean>(
    () => loadSessionState().isDebating
  );
  const [currentRound, setCurrentRound] = useState<number>(
    () => loadSessionState().currentRound
  );
  const [agentStatuses, setAgentStatuses] =
    useState<Record<AgentId, AgentBackendStatus>>(INITIAL_STATUSES);
  const [messages, setMessages] = useState<DebateMessage[]>(
    () => loadSessionState().messages
  );
  const [verdict, setVerdict] = useState<DebateVerdict | null>(
    () => loadSessionState().verdict
  );
  const [researchStatus, setResearchStatus] = useState<ResearchStatus | null>(null);
  const [topicBrief, setTopicBrief] = useState<TopicBrief | null>(null);
  const [error, setError] = useState<string | null>(null);

  // `useRef` stores mutable values that persist across renders without causing re-renders.
  // `AbortController` is a browser API that lets us cancel an in-flight `fetch` + `ReadableStream`
  // immediately when the user clicks "Stop" or navigates away.
  const abortControllerRef = useRef<AbortController | null>(null);
  // Keep latest callbacks and state in refs so async stream/stop handlers always see current values
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const debateIdRef = useRef(debateId);
  debateIdRef.current = debateId;

  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const verdictRef = useRef(verdict);
  verdictRef.current = verdict;

  const isDebatingRef = useRef(isDebating);
  isDebatingRef.current = isDebating;

  // Persist `{ debateId, isDebating, messages, currentRound, verdict }` to sessionStorage
  useEffect(() => {
    if (
      !debateId &&
      !isDebating &&
      messages.length === 0 &&
      currentRound === 0 &&
      verdict === null
    ) {
      return;
    }
    try {
      window.sessionStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({ debateId, isDebating, messages, currentRound, verdict })
      );
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }, [debateId, isDebating, messages, currentRound, verdict]);

  // Calls GET /api/health to check if the backend and active provider are reachable
  const refreshHealth = useCallback(async () => {
    setHealthLoading(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    try {
      const response = await fetch(`${API_BASE_URL}/api/health`, {
        headers: getApiHeaders(),
        signal: controller.signal,
      });
      if (!response.ok) {
        const detail = await extractApiError(
          response,
          `Health check failed (${response.status})`
        );
        throw new Error(detail);
      }
      const data = await parseJsonResponse<HealthStatus>(response);
      setHealth((prev) => {
        // Do not overwrite the session's locked model/provider while a debate is active
        if (isDebatingRef.current && prev?.model) {
          return {
            ...data,
            model: prev.model,
            provider: prev.provider,
          };
        }
        return data;
      });
    } catch (err) {
      const message =
        err instanceof DOMException && err.name === 'AbortError'
          ? 'Backend health check timed out'
          : err instanceof Error
            ? err.message
            : 'Unable to reach backend';
      setHealth({
        status: 'error',
        model: 'unknown',
        ollama_url: '',
        ollama_connected: false,
        error: message,
      });
    } finally {
      window.clearTimeout(timer);
      setHealthLoading(false);
    }
  }, []);

  // Fetch selectable models per provider from GET /api/models
  const refreshModels = useCallback(async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/models`, {
        headers: getApiHeaders(),
      });
      if (!response.ok) return;
      const data = await parseJsonResponse<{
        models?: Partial<Record<LLMProvider, string[]>>;
      }>(response);
      if (data?.models) {
        setAvailableModels((prev) => ({
          ollama: data.models?.ollama ?? prev.ollama,
          nvidia: data.models?.nvidia ?? prev.nvidia,
          openrouter: data.models?.openrouter ?? prev.openrouter,
          glm: data.models?.glm ?? prev.glm,
        }));
      }
    } catch {
      // Non-fatal: model dropdown falls back to health.model
    }
  }, []);

  // Run an initial health check and load model options when the page loads
  useEffect(() => {
    void refreshHealth();
    void refreshModels();
  }, [refreshHealth, refreshModels]);

  // Routes each parsed SSE event to the right React state update, deduplicating replayed messages
  const handleSseEvent = useCallback((event: string, rawData: string) => {
    try {
      const parsed = JSON.parse(rawData);

      switch (event) {
        case 'status': {
          const statusEvent = parsed as DebateStatusEvent;
          setAgentStatuses((prev) => ({
            ...prev,
            [statusEvent.agent]: statusEvent.status,
          }));
          if (statusEvent.round > 0) {
            setCurrentRound(statusEvent.round);
          }
          break;
        }
        case 'message': {
          const messageEvent = parsed as DebateMessage;
          // Deduplicate replayed messages so refreshing doesn't duplicate cards or re-speak old turns
          if (messagesRef.current.some((m) => m.id === messageEvent.id)) {
            break;
          }
          const nextMessages = [...messagesRef.current, messageEvent];
          messagesRef.current = nextMessages;
          setMessages(nextMessages);
          optionsRef.current.onMessage?.(messageEvent);
          break;
        }
        case 'verdict': {
          const verdictEvent = parsed as DebateVerdict;
          const alreadyHadVerdict = Boolean(verdictRef.current);
          verdictRef.current = verdictEvent;
          setVerdict(verdictEvent);
          if (!alreadyHadVerdict) {
            optionsRef.current.onVerdict?.(verdictEvent);
          }
          break;
        }
        case 'research_status': {
          const researchEvent = parsed as ResearchStatus;
          setResearchStatus(researchEvent);
          break;
        }
        case 'topic_brief': {
          // The backend validated the motion and planned research before searching.
          setTopicBrief(parsed as TopicBrief);
          break;
        }
        case 'done': {
          setIsDebating(false);
          setAgentStatuses(INITIAL_STATUSES);
          break;
        }
        case 'error': {
          const errorEvent = parsed as DebateErrorEvent;
          setError(errorEvent.message || 'An error occurred during the debate.');
          setIsDebating(false);
          setAgentStatuses(INITIAL_STATUSES);
          break;
        }
      }
    } catch {
      // Ignore malformed JSON payloads
    }
  }, []);

  // Opens an SSE stream on GET /api/debate/events/{id} and processes events until done or aborted
  const connectToEventStream = useCallback(
    async (id: string, afterIndex = 0) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      let cursor = afterIndex;
      let reconnectAttempt = 0;

      try {
        while (!controller.signal.aborted) {
          let terminalSeen = false;
          try {
            const query = cursor > 0 ? `?after=${cursor}` : '';
            const response = await fetch(
              `${API_BASE_URL}/api/debate/events/${id}${query}`,
              {
                method: 'GET',
                headers: getApiHeaders({ Accept: 'text/event-stream' }),
                signal: controller.signal,
              }
            );

            // If the backend restarted and lost the in-memory run, reset debating state cleanly
            if (response.status === 404) {
              setIsDebating(false);
              setAgentStatuses(INITIAL_STATUSES);
              return;
            }

            if (!response.ok) {
              const detail = await extractApiError(
                response,
                `Request failed with status ${response.status}`
              );
              throw new Error(detail);
            }

            if (!response.body) {
              throw new Error('ReadableStream is not supported by this browser.');
            }

            // Read the streaming response body incrementally using ReadableStream + TextDecoder
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';

            while (true) {
              const { done, value } = await reader.read();
              if (done) break;

              buffer += decoder.decode(value, { stream: true });
              const blocks = buffer.split(/\r?\n\r?\n/);
              buffer = blocks.pop() ?? '';

              for (const block of blocks) {
                const parsedBlock = parseSseBlock(block);
                if (parsedBlock) {
                  cursor += 1;
                  if (parsedBlock.event === 'done' || parsedBlock.event === 'error') {
                    terminalSeen = true;
                  }
                  handleSseEvent(parsedBlock.event, parsedBlock.data);
                }
              }
            }

            if (buffer.trim()) {
              const parsedBlock = parseSseBlock(buffer);
              if (parsedBlock) {
                cursor += 1;
                if (parsedBlock.event === 'done' || parsedBlock.event === 'error') {
                  terminalSeen = true;
                }
                handleSseEvent(parsedBlock.event, parsedBlock.data);
              }
            }

            if (terminalSeen || controller.signal.aborted) {
              return;
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              return;
            }
            if (reconnectAttempt >= MAX_SSE_RECONNECTS) {
              const message =
                err instanceof Error ? err.message : 'Failed to connect to debate stream.';
              setError(message);
              return;
            }
          }

          if (reconnectAttempt >= MAX_SSE_RECONNECTS || controller.signal.aborted) {
            if (!terminalSeen && !controller.signal.aborted) {
              setError('Debate stream closed unexpectedly before finishing.');
            }
            return;
          }

          reconnectAttempt += 1;
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, SSE_RECONNECT_DELAY_MS);
          });
        }
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        if (!controller.signal.aborted) {
          setIsDebating(false);
          setAgentStatuses(INITIAL_STATUSES);
        }
      }
    },
    [handleSseEvent]
  );

  // On initial mount, if sessionStorage has an active debateId, automatically reconnect to its SSE stream
  useEffect(() => {
    const saved = loadSessionState();
    if (saved.debateId && saved.isDebating) {
      void connectToEventStream(saved.debateId);
    }
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [connectToEventStream]);

  // Stops the active debate stream, tells the backend to cancel the run, and resets statuses to idle
  const stopDebate = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    const activeId = debateIdRef.current;
    if (activeId) {
      // Fire-and-forget backend cancellation
      void fetch(`${API_BASE_URL}/api/debate/stop/${activeId}`, {
        method: 'POST',
        headers: getApiHeaders(),
      }).catch(() => {
        // Ignore network errors on stop
      });
    }

    setIsDebating(false);
    setAgentStatuses(INITIAL_STATUSES);
    optionsRef.current.onStop?.();
  }, []);

  // Starts a new background debate via POST /api/debate/start and connects to its SSE event stream
  const startDebate = useCallback(
    async (topic: string, rounds: number, webSearch = true, maxSources = 3) => {
      const trimmedTopic = topic.trim();
      if (!trimmedTopic) {
        setError('Please enter a debate topic before starting.');
        return;
      }

      abortControllerRef.current?.abort();

      // Clear any previous persisted session and reset UI state for the new debate
      try {
        window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
      messagesRef.current = [];
      verdictRef.current = null;
      setError(null);
      setMessages([]);
      setVerdict(null);
      setResearchStatus(null);
      setTopicBrief(null);
      setCurrentRound(0);
      setAgentStatuses(INITIAL_STATUSES);
      setDebateId(null);
      setIsDebating(true);

      try {
        const response = await fetch(`${API_BASE_URL}/api/debate/start`, {
          method: 'POST',
          headers: getApiHeaders({
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify({
            topic: trimmedTopic,
            rounds,
            web_search: webSearch,
            max_sources: maxSources,
          }),
        });

        if (!response.ok) {
          const detail = await extractApiError(
            response,
            `Request failed with status ${response.status}`
          );
          throw new Error(detail);
        }

        const data = await parseJsonResponse<{ debate_id: string }>(response);
        const newDebateId = data.debate_id;
        debateIdRef.current = newDebateId;
        setDebateId(newDebateId);

        // Save debateId & isDebating immediately so even an instant refresh can reconnect
        try {
          window.sessionStorage.setItem(
            SESSION_STORAGE_KEY,
            JSON.stringify({
              debateId: newDebateId,
              isDebating: true,
              messages: [],
              currentRound: 0,
              verdict: null,
            })
          );
        } catch {
          // Ignore storage errors
        }

        await connectToEventStream(newDebateId);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to start debate.';
        setError(message);
        setIsDebating(false);
        setAgentStatuses(INITIAL_STATUSES);
      }
    },
    [connectToEventStream]
  );

  // Retries ONLY the Judge evaluation on the existing transcript without re-running debate rounds
  const retryJudge = useCallback(
    async (
      topic: string,
      rounds: number,
      webSearch = true,
      maxSources = 3
    ) => {
      if (isDebatingRef.current || messagesRef.current.length === 0) return;

      setError(null);
      setVerdict(null);
      setIsDebating(true);
      setAgentStatuses({
        affirmative: 'idle',
        negative: 'idle',
        judge: 'thinking',
      });

      try {
        let res: Response | null = null;
        if (debateIdRef.current) {
          res = await fetch(
            `${API_BASE_URL}/api/debate/retry-judge/${debateIdRef.current}`,
            { method: 'POST', headers: getApiHeaders() }
          );
        }

        // Fallback to stateless transcript retry if the session ID is no longer in backend memory
        if (!res || res.status === 404) {
          res = await fetch(`${API_BASE_URL}/api/debate/retry-judge`, {
            method: 'POST',
            headers: getApiHeaders({
              'Content-Type': 'application/json',
            }),
            body: JSON.stringify({
              topic: topic.trim() || 'Debate Topic',
              rounds,
              messages: messagesRef.current,
              web_search: webSearch,
              max_sources: maxSources,
              topic_brief: topicBrief,
            }),
          });
        }

        if (!res.ok) {
          const detail = await extractApiError(
            res,
            `Retry failed with status ${res.status}`
          );
          throw new Error(detail);
        }

        const data = await parseJsonResponse<{ debate_id: string; after?: number }>(res);
        debateIdRef.current = data.debate_id;
        setDebateId(data.debate_id);
        await connectToEventStream(data.debate_id, data.after ?? 0);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to retry judge evaluation.';
        setError(message);
        setIsDebating(false);
        setAgentStatuses(INITIAL_STATUSES);
      }
    },
    [connectToEventStream, topicBrief]
  );

  // Switches the active LLM provider (and optional model) when no debate is running
  const switchProvider = useCallback(
    async (provider: LLMProvider, model?: string) => {
      if (isDebatingRef.current) return;

      setProviderSwitching(true);
      setError(null);
      try {
        const response = await fetch(`${API_BASE_URL}/api/provider`, {
          method: 'POST',
          headers: getApiHeaders({
            'Content-Type': 'application/json',
          }),
          body: JSON.stringify(model ? { provider, model } : { provider }),
        });

        if (!response.ok) {
          const detail = await extractApiError(
            response,
            `Failed to switch provider (${response.status})`
          );
          throw new Error(detail);
        }

        const data = await parseJsonResponse<HealthStatus>(response);
        setHealth(data);
        void refreshModels();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to switch provider.';
        setError(message);
      } finally {
        setProviderSwitching(false);
      }
    },
    [refreshModels]
  );

  const canRetryJudge = !isDebating && !verdict && messages.length >= 2;

  return {
    health,
    healthLoading,
    availableModels,
    providerSwitching,
    isDebating,
    currentRound,
    agentStatuses,
    messages,
    verdict,
    researchStatus,
    topicBrief,
    error,
    canRetryJudge,
    refreshHealth,
    switchProvider,
    startDebate,
    retryJudge,
    stopDebate,
  };
}
