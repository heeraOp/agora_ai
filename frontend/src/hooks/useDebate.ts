import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AgentBackendStatus,
  AgentId,
  DebateErrorEvent,
  DebateMessage,
  DebateStatusEvent,
  DebateVerdict,
  HealthStatus,
} from '../types/debate';

// Read the backend URL from Vite environment variables (`import.meta.env`), defaulting to localhost:8000.
// `.replace(/\/$/, '')` strips any trailing slash so `${API_BASE_URL}/api/...` never has double slashes.
const API_BASE_URL =
  import.meta.env.VITE_API_URL?.replace(/\/$/, '') || 'http://localhost:8000';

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
  isDebating: boolean;
  currentRound: number;
  agentStatuses: Record<AgentId, AgentBackendStatus>;
  messages: DebateMessage[];
  verdict: DebateVerdict | null;
  error: string | null;
  refreshHealth: () => Promise<void>;
  startDebate: (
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

/**
 * Custom hook that manages backend health checks and the SSE debate stream.
 */
export function useDebate(options: UseDebateOptions = {}): UseDebateReturn {
  // `useState` holds reactive UI state; updating any of these re-renders consuming components
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthLoading, setHealthLoading] = useState<boolean>(true);
  const [isDebating, setIsDebating] = useState<boolean>(false);
  const [currentRound, setCurrentRound] = useState<number>(0);
  const [agentStatuses, setAgentStatuses] =
    useState<Record<AgentId, AgentBackendStatus>>(INITIAL_STATUSES);
  const [messages, setMessages] = useState<DebateMessage[]>([]);
  const [verdict, setVerdict] = useState<DebateVerdict | null>(null);
  const [error, setError] = useState<string | null>(null);

  // `useRef` stores mutable values that persist across renders without causing re-renders.
  // `AbortController` is a browser API that lets us cancel an in-flight `fetch` + `ReadableStream`
  // immediately when the user clicks "Stop" or navigates away.
  const abortControllerRef = useRef<AbortController | null>(null);
  // Keep latest callbacks in a ref so stream handlers always call the current functions
  // without forcing `startDebate` to be recreated every time `options` object identity changes.
  const optionsRef = useRef(options);
  optionsRef.current = options;

  // `useCallback` with empty `[]` dependency array means `refreshHealth` is created once and never changes.
  // Calls GET /api/health to check if the backend and Ollama are reachable.
  const refreshHealth = useCallback(async () => {
    setHealthLoading(true);
    try {
      const response = await fetch(`${API_BASE_URL}/api/health`);
      if (!response.ok) {
        throw new Error(`Health check failed (${response.status})`);
      }
      const data: HealthStatus = await response.json();
      setHealth(data);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to reach backend';
      setHealth({
        status: 'error',
        model: 'unknown',
        ollama_url: '',
        ollama_connected: false,
        error: message,
      });
    } finally {
      setHealthLoading(false);
    }
  }, []);

  // Run an initial health check when the page loads (`[refreshHealth]` runs once since refreshHealth is memoized)
  useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  // Stops the active debate stream by signaling AbortController and resetting statuses to idle
  const stopDebate = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setIsDebating(false);
    setAgentStatuses(INITIAL_STATUSES);
    optionsRef.current.onStop?.();
  }, []);

  // Abort any active stream on unmount so we don't leak network connections
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Routes each parsed SSE event to the right React state update.
  // Empty `[]` dependency array is safe because all state setters (`setMessages`, etc.) and `optionsRef` are stable.
  const handleSseEvent = useCallback((event: string, rawData: string) => {
    try {
      const parsed = JSON.parse(rawData);

      switch (event) {
        case 'status': {
          const statusEvent = parsed as DebateStatusEvent;
          // Functional state update `(prev) => ...` ensures we merge into the latest status map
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
          setMessages((prev) => [...prev, messageEvent]);
          optionsRef.current.onMessage?.(messageEvent);
          break;
        }
        case 'verdict': {
          const verdictEvent = parsed as DebateVerdict;
          setVerdict(verdictEvent);
          optionsRef.current.onVerdict?.(verdictEvent);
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

  // Starts a new debate by POSTing to /api/debate/stream and reading the SSE response chunk by chunk.
  // Depends on `[handleSseEvent]` so it stays memoized across renders.
  const startDebate = useCallback(
    async (topic: string, rounds: number, webSearch = true, maxSources = 3) => {
      const trimmedTopic = topic.trim();
      if (!trimmedTopic) {
        setError('Please enter a debate topic before starting.');
        return;
      }

      // Cancel any previous run cleanly before starting a new AbortController
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      // Reset UI state for the new debate
      setError(null);
      setMessages([]);
      setVerdict(null);
      setCurrentRound(0);
      setAgentStatuses(INITIAL_STATUSES);
      setIsDebating(true);

      try {
        // Pass `signal: controller.signal` so `controller.abort()` cancels this HTTP request/stream
        const response = await fetch(`${API_BASE_URL}/api/debate/stream`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            topic: trimmedTopic,
            rounds,
            web_search: webSearch,
            max_sources: maxSources,
          }),
          signal: controller.signal,
        });

        if (!response.ok) {
          let detail = `Request failed with status ${response.status}`;
          try {
            const errJson = await response.json();
            if (errJson?.detail) detail = String(errJson.detail);
          } catch {
            // Keep default detail
          }
          throw new Error(detail);
        }

        if (!response.body) {
          throw new Error('ReadableStream is not supported by this browser.');
        }

        // `response.body` is a browser `ReadableStream<Uint8Array>`.
        // `getReader()` locks the stream so we can `await reader.read()` raw byte chunks as they arrive.
        // `TextDecoder` converts raw UTF-8 `Uint8Array` bytes into JavaScript strings;
        // `{ stream: true }` tells it to buffer incomplete multi-byte characters across chunk boundaries.
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          // Append decoded chunk to our string buffer and split on double newlines (SSE event boundaries)
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split(/\r?\n\r?\n/);
          // `.pop()` removes the last element, which may be an incomplete SSE event still arriving in the next chunk
          buffer = blocks.pop() ?? '';

          for (const block of blocks) {
            const parsedBlock = parseSseBlock(block);
            if (parsedBlock) {
              handleSseEvent(parsedBlock.event, parsedBlock.data);
            }
          }
        }

        // Flush any remaining buffered event after the stream closes
        if (buffer.trim()) {
          const parsedBlock = parseSseBlock(buffer);
          if (parsedBlock) {
            handleSseEvent(parsedBlock.event, parsedBlock.data);
          }
        }
      } catch (err) {
        // `fetch` / `reader.read()` rejects with `DOMException('AbortError')` when aborted;
        // ignore it because that means the user intentionally clicked Stop.
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        const message =
          err instanceof Error ? err.message : 'Failed to connect to debate stream.';
        setError(message);
      } finally {
        // Only clear the ref if it still points to this request's controller (avoids clobbering a newer run)
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        setIsDebating(false);
        setAgentStatuses(INITIAL_STATUSES);
      }
    },
    [handleSseEvent]
  );

  return {
    health,
    healthLoading,
    isDebating,
    currentRound,
    agentStatuses,
    messages,
    verdict,
    error,
    refreshHealth,
    startDebate,
    stopDebate,
  };
}
