import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentId } from '../types/debate';

// Represents one queued item waiting to be spoken aloud
interface SpeechQueueItem {
  id: string; // Unique ID (e.g., message ID or "verdict") so the UI can highlight it
  text: string; // The text that will be read aloud
  speaker: AgentId; // Which agent is speaking, used to pick a distinct voice
}

// Everything this hook exposes to the rest of the application
interface UseSpeechReturn {
  speechSupported: boolean;
  speechEnabled: boolean;
  isMuted: boolean;
  speakingSpeaker: AgentId | null;
  speakingMessageId: string | null;
  setSpeechEnabled: (enabled: boolean) => void;
  toggleMute: () => void;
  enqueueSpeech: (text: string, speaker: AgentId, id?: string) => void;
  replaySpeech: (text: string, speaker: AgentId, id?: string) => void;
  cancelSpeech: () => void;
}

/**
 * Picks distinct voices for Affirmative, Negative, and Judge from the browser's
 * available SpeechSynthesisVoice list, preferring English voices when available.
 */
function pickVoiceForSpeaker(
  voices: SpeechSynthesisVoice[],
  speaker: AgentId
): { voice: SpeechSynthesisVoice | null; pitch: number; rate: number } {
  // If the browser hasn't loaded any voices yet, fall back to default voice with pitch differences
  if (voices.length === 0) {
    return {
      voice: null,
      pitch: speaker === 'affirmative' ? 1.05 : speaker === 'negative' ? 0.92 : 1.0,
      rate: 1.0,
    };
  }

  // Prefer English voices if available; otherwise use whatever voices the OS provides
  const englishVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
  const pool = englishVoices.length > 0 ? englishVoices : voices;

  // TypeScript `Record<AgentId, number>` guarantees every key in AgentId ('affirmative' | 'negative' | 'judge')
  // is mapped to a number. Missing any key would be a compile-time error.
  const indexMap: Record<AgentId, number> = {
    affirmative: 0,
    negative: pool.length > 1 ? 1 : 0,
    judge: pool.length > 2 ? 2 : 0,
  };

  // Nullish coalescing (`??`): falls back to pool[0] if pool[indexMap[speaker]] is undefined
  const voice = pool[indexMap[speaker]] ?? pool[0];

  // Subtle pitch differentiation if voices are shared or limited
  const pitchMap: Record<AgentId, number> = {
    affirmative: 1.04,
    negative: 0.94,
    judge: 0.98,
  };

  return {
    voice,
    pitch: pitchMap[speaker],
    rate: 1.0,
  };
}

/**
 * Custom hook wrapping window.speechSynthesis with a sequential queue so
 * agents never speak over each other.
 */
export function useSpeech(): UseSpeechReturn {
  // Feature-detect the browser's built-in Web Speech API (`window.speechSynthesis`).
  // Checking `typeof window !== 'undefined'` also prevents crashes during SSR/build-time evaluation.
  const speechSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window;

  // `useState` stores reactive UI state: changing these triggers a component re-render
  const [speechEnabled, setSpeechEnabledState] = useState<boolean>(true);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [speakingSpeaker, setSpeakingSpeaker] = useState<AgentId | null>(null);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);

  // `useRef` vs `useState`:
  // Updating `.current` on a ref does NOT trigger a React re-render and is synchronous.
  // We use refs here for internal queue mechanics and browser objects that the UI doesn't render directly.
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const queueRef = useRef<SpeechQueueItem[]>([]);
  const isSpeakingRef = useRef<boolean>(false);
  // Keep a reference to the active SpeechSynthesisUtterance so browsers do not garbage-collect it mid-speech
  // (a known Chrome/Safari bug where `onend` never fires if the utterance object is GC'd).
  const currentUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  // Mirror `speechEnabled` and `isMuted` into refs so async callbacks (like SSE handlers)
  // always read the freshest boolean values without needing to recreate `enqueueSpeech`.
  const speechEnabledRef = useRef(speechEnabled);
  const isMutedRef = useRef(isMuted);
  speechEnabledRef.current = speechEnabled;
  isMutedRef.current = isMuted;

  // `useEffect` with `[speechSupported]` runs once on mount (and cleans up on unmount).
  // Browsers often load OS voices asynchronously, firing `voiceschanged` once ready.
  useEffect(() => {
    if (!speechSupported) return;

    const loadVoices = () => {
      voicesRef.current = window.speechSynthesis.getVoices();
    };

    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    // Cleanup function removes the event listener when the component unmounts to prevent memory leaks
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
    };
  }, [speechSupported]);

  // `useCallback` memoizes this function so its reference stays stable across renders.
  // Dependency array `[speechSupported]` means it only recreates if `speechSupported` changes.
  // Pulls the next item from the FIFO queue and speaks it if nothing is currently playing.
  const processNext = useCallback(() => {
    if (!speechSupported) return;
    if (isSpeakingRef.current) return; // Guard: wait until the current utterance finishes

    // `.shift()` removes and returns the first item in `queueRef.current` (FIFO order)
    const next = queueRef.current.shift();
    if (!next) {
      // Queue is empty: clear speaking indicators in React state
      setSpeakingSpeaker(null);
      setSpeakingMessageId(null);
      currentUtteranceRef.current = null;
      return;
    }

    // Create a new browser SpeechSynthesisUtterance and configure its voice/pitch/rate
    const utterance = new SpeechSynthesisUtterance(next.text);
    const { voice, pitch, rate } = pickVoiceForSpeaker(
      voicesRef.current,
      next.speaker
    );

    if (voice) {
      utterance.voice = voice;
    }
    utterance.pitch = pitch;
    utterance.rate = rate;

    // Mark as speaking and store reference before calling window.speechSynthesis.speak()
    isSpeakingRef.current = true;
    currentUtteranceRef.current = utterance;
    setSpeakingSpeaker(next.speaker);
    setSpeakingMessageId(next.id);

    // Event callback fired by the browser when the utterance finishes or errors out.
    // Recursively calls `processNext()` to drain the next queued utterance.
    const finishUtterance = () => {
      isSpeakingRef.current = false;
      currentUtteranceRef.current = null;
      processNext();
    };

    utterance.onend = finishUtterance;
    utterance.onerror = finishUtterance;

    window.speechSynthesis.speak(utterance);
  }, [speechSupported]);

  // Immediately stops any active speech and empties the pending queue
  const cancelSpeech = useCallback(() => {
    queueRef.current = [];
    isSpeakingRef.current = false;
    currentUtteranceRef.current = null;
    setSpeakingSpeaker(null);
    setSpeakingMessageId(null);

    if (speechSupported) {
      // Tells the browser's speech engine to stop speaking and drop any queued utterances
      window.speechSynthesis.cancel();
    }
  }, [speechSupported]);

  // Toggle automatic speech; `[cancelSpeech]` in the dependency array ensures we call the memoized cancelSpeech
  const setSpeechEnabled = useCallback(
    (enabled: boolean) => {
      setSpeechEnabledState(enabled);
      if (!enabled) {
        cancelSpeech();
      }
    },
    [cancelSpeech]
  );

  // Toggle mute using functional state update `(prev) => !prev` so we don't depend on stale `isMuted`
  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const nextMuted = !prev;
      if (nextMuted) {
        cancelSpeech();
      }
      return nextMuted;
    });
  }, [cancelSpeech]);

  /**
   * Automatically queues an utterance when speech is enabled and unmuted.
   * Dependency array `[processNext, speechSupported]` keeps the function stable for `useDebate`.
   */
  const enqueueSpeech = useCallback(
    (text: string, speaker: AgentId, id = `${speaker}-${Date.now()}`) => {
      if (!speechSupported || !speechEnabledRef.current || isMutedRef.current) {
        return;
      }
      const trimmed = text.trim();
      if (!trimmed) return;

      queueRef.current.push({ id, text: trimmed, speaker });
      processNext();
    },
    [processNext, speechSupported]
  );

  /**
   * Replays a specific message immediately by clearing the current queue
   * and speaking the requested text (unless muted).
   */
  const replaySpeech = useCallback(
    (text: string, speaker: AgentId, id = `replay-${Date.now()}`) => {
      if (!speechSupported || isMutedRef.current) return;
      const trimmed = text.trim();
      if (!trimmed) return;

      cancelSpeech();
      queueRef.current.push({ id, text: trimmed, speaker });
      processNext();
    },
    [cancelSpeech, processNext, speechSupported]
  );

  // Cancel any active speech when the component unmounts so audio doesn't keep playing after leaving the page
  useEffect(() => {
    return () => {
      if (speechSupported) {
        window.speechSynthesis.cancel();
      }
    };
  }, [speechSupported]);

  return {
    speechSupported,
    speechEnabled,
    isMuted,
    speakingSpeaker,
    speakingMessageId,
    setSpeechEnabled,
    toggleMute,
    enqueueSpeech,
    replaySpeech,
    cancelSpeech,
  };
}
