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
  isPaused: boolean;
  speakingSpeaker: AgentId | null;
  speakingMessageId: string | null;
  setSpeechEnabled: (enabled: boolean) => void;
  toggleMute: () => void;
  enqueueSpeech: (text: string, speaker: AgentId, id?: string) => void;
  replaySpeech: (text: string, speaker: AgentId, id?: string) => void;
  togglePlayPause: (text: string, speaker: AgentId, id?: string) => void;
  cancelSpeech: () => void;
}

// Novelty or robotic legacy OS voices to avoid when picking natural-sounding speakers
const EXCLUDED_VOICE_NAMES = [
  'albert',
  'bad news',
  'bahh',
  'bells',
  'boing',
  'bubbles',
  'cellos',
  'deranged',
  'good news',
  'hysterical',
  'jester',
  'junior',
  'kathy',
  'organ',
  'princess',
  'ralph',
  'superstar',
  'trinoids',
  'whisper',
  'wobble',
  'zarvox',
];

// Known male and female OS/browser voice names so Pro (male), Con (female), and Judge (male) match their avatars
const MALE_VOICE_NAMES = [
  'daniel',
  'alex',
  'rishi',
  'tom',
  'aaron',
  'aman',
  'reed',
  'eddy',
  'grandpa',
  'fred',
  'rocko',
  'male',
];

const FEMALE_VOICE_NAMES = [
  'samantha',
  'ava',
  'allison',
  'serena',
  'karen',
  'moira',
  'tessa',
  'nicky',
  'victoria',
  'kate',
  'shelley',
  'sandy',
  'flo',
  'grandma',
  'agnes',
  'female',
];

function isMaleVoice(voice: SpeechSynthesisVoice): boolean {
  const lower = voice.name.toLowerCase();
  if (lower.includes('female')) return false;
  return MALE_VOICE_NAMES.some((name) => lower.includes(name));
}

function isFemaleVoice(voice: SpeechSynthesisVoice): boolean {
  const lower = voice.name.toLowerCase();
  return FEMALE_VOICE_NAMES.some((name) => lower.includes(name));
}

// High-quality OS and browser voices ranked higher for natural speech
const PREFERRED_VOICE_NAMES = [
  'samantha',
  'ava',
  'allison',
  'daniel',
  'serena',
  'alex',
  'karen',
  'moira',
  'tessa',
  'rishi',
  'tom',
  'nicky',
  'aaron',
];

/**
 * Scores a SpeechSynthesisVoice so natural/neural voices always rank above robotic defaults.
 */
function scoreVoiceNaturalness(voice: SpeechSynthesisVoice): number {
  const lower = voice.name.toLowerCase();
  if (EXCLUDED_VOICE_NAMES.some((bad) => lower.includes(bad))) {
    return -1000;
  }

  let score = 0;
  // Strongly prefer local OS voices (`localService === true`) because cloud/network voices
  // (e.g. `Google US English` with `localService === false`) often produce zero audio or hang in webviews.
  score += voice.localService ? 200 : -200;
  // Penalize `(Enhanced)` / `(Premium)` stubs slightly relative to guaranteed built-in voices,
  // because macOS sometimes lists Enhanced voices before their audio assets are downloaded.
  if (lower.includes('enhanced') || lower.includes('premium')) score -= 20;
  if (lower.includes('natural') || lower.includes('neural')) score += 40;
  if (PREFERRED_VOICE_NAMES.some((good) => lower.includes(good))) score += 60;
  if (voice.default) score += 30;
  if (lower.includes('google ') || lower.includes('online')) score += 10;

  const lang = voice.lang.toLowerCase();
  if (lang === 'en-us' || lang === 'en-gb') score += 10;
  return score;
}

/**
 * Cleans markdown, citation numbers, and raw URLs so speech sounds like natural prose.
 */
function cleanSpeechText(raw: string): string {
  return raw
    // Keep link label in markdown links: [label](https://...) -> label
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/gi, '$1')
    // Remove bare URLs
    .replace(/https?:\/\/\S+/gi, '')
    // Remove inline numeric citation tags like [1], [2, 3]
    .replace(/\[\s*\d+(?:\s*,\s*\d+)*\s*\]/g, '')
    // Remove leftover empty parentheses after URL removal
    .replace(/\(\s*\)/g, '')
    // Strip markdown bold/italic/code/heading markers
    .replace(/[*_`#>]+/g, '')
    // Normalize whitespace
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Splits prose into natural sentence chunks so pauses sound fluid and long texts
 * never hit Chrome's ~15-second SpeechSynthesisUtterance cutoff.
 */
function splitIntoSentences(text: string, maxChunkLength = 220): string[] {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length === 0) return [];

  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (!current) {
      current = sentence;
    } else if (current.length + 1 + sentence.length <= maxChunkLength) {
      current = `${current} ${sentence}`;
    } else {
      chunks.push(current);
      current = sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Picks distinct natural-sounding voices for Affirmative, Negative, and Judge from the
 * browser's SpeechSynthesisVoice list, preferring ranked English neural/enhanced voices.
 */
function pickVoiceForSpeaker(
  voices: SpeechSynthesisVoice[],
  speaker: AgentId
): { voice: SpeechSynthesisVoice | null; pitch: number; rate: number } {
  // Subtle, natural pitch/rate differences matching Pro (male), Con (female), and Judge (senior male)
  const pitchMap: Record<AgentId, number> = {
    affirmative: 0.98,
    negative: 1.03,
    judge: 0.94,
  };
  const rateMap: Record<AgentId, number> = {
    affirmative: 0.99,
    negative: 0.99,
    judge: 0.95,
  };

  // If the browser hasn't loaded any voices yet, fall back to default voice with subtle pitch differences
  if (voices.length === 0) {
    return {
      voice: null,
      pitch: pitchMap[speaker],
      rate: rateMap[speaker],
    };
  }

  // Prefer English voices if available; otherwise use whatever voices the OS provides
  const englishVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
  const rawPool = englishVoices.length > 0 ? englishVoices : voices;

  // Filter out novelty voices when non-novelty voices exist, then sort highest naturalness score first
  const filteredPool = rawPool.filter((v) => scoreVoiceNaturalness(v) >= 0);
  const pool = [...(filteredPool.length > 0 ? filteredPool : rawPool)].sort(
    (a, b) => scoreVoiceNaturalness(b) - scoreVoiceNaturalness(a)
  );

  const malePool = pool.filter(isMaleVoice);
  const femalePool = pool.filter(isFemaleVoice);

  // Match each agent's voice to its persona:
  // - Affirmative (Pro): top-ranked male voice
  // - Negative (Con): top-ranked female voice
  // - Judge: distinct senior male voice (different from Affirmative if multiple male voices exist)
  const voiceMap: Record<AgentId, SpeechSynthesisVoice | undefined> = {
    affirmative: malePool[0] ?? pool[0],
    negative: femalePool[0] ?? pool.find((v) => v !== (malePool[0] ?? pool[0])) ?? pool[0],
    judge:
      malePool[1] ??
      malePool[0] ??
      pool.find((v) => v !== (femalePool[0] ?? pool[1])) ??
      pool[0],
  };

  const voice = voiceMap[speaker] ?? pool[0];

  return {
    voice,
    pitch: pitchMap[speaker],
    rate: rateMap[speaker],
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
  // Default `speechEnabled` to false so answers generate silently until the user clicks Listen/Play.
  const [speechEnabled, setSpeechEnabledState] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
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
  const isPausedRef = useRef(isPaused);
  const speakingMessageIdRef = useRef(speakingMessageId);
  speechEnabledRef.current = speechEnabled;
  isMutedRef.current = isMuted;
  isPausedRef.current = isPaused;
  speakingMessageIdRef.current = speakingMessageId;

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
      setIsPaused(false);
      currentUtteranceRef.current = null;
      return;
    }

    // Refresh voices lazily if the initial mount ran before voices finished loading
    if (voicesRef.current.length === 0) {
      voicesRef.current = window.speechSynthesis.getVoices();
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
    // Also includes a 700ms `onstart` watchdog: if a selected voice hangs silently without
    // firing `onstart` or `onerror`, fall back immediately to the browser default voice.
    let finished = false;
    let started = false;

    const speakWithDefaultFallback = () => {
      if (finished || currentUtteranceRef.current !== utterance) return;
      finished = true;
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
        window.speechSynthesis.cancel();
      }
      const fallback = new SpeechSynthesisUtterance(next.text);
      fallback.pitch = pitch;
      fallback.rate = rate;
      currentUtteranceRef.current = fallback;
      let fallbackDone = false;
      const finishFallback = () => {
        if (fallbackDone || currentUtteranceRef.current !== fallback) return;
        fallbackDone = true;
        isSpeakingRef.current = false;
        currentUtteranceRef.current = null;
        processNext();
      };
      fallback.onend = finishFallback;
      fallback.onerror = finishFallback;
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      window.speechSynthesis.speak(fallback);
    };

    const startWatchdog = window.setTimeout(() => {
      if (!started && !finished && voice && currentUtteranceRef.current === utterance) {
        speakWithDefaultFallback();
      }
    }, 700);

    const finishUtterance = () => {
      // Ignore stale callbacks from an earlier utterance that was already cancelled/replaced.
      if (finished || currentUtteranceRef.current !== utterance) return;
      finished = true;
      window.clearTimeout(startWatchdog);
      isSpeakingRef.current = false;
      currentUtteranceRef.current = null;
      processNext();
    };

    utterance.onstart = () => {
      started = true;
      window.clearTimeout(startWatchdog);
    };
    utterance.onend = finishUtterance;
    utterance.onerror = (event) => {
      if (finished || currentUtteranceRef.current !== utterance) return;
      window.clearTimeout(startWatchdog);
      if (voice && event.error !== 'canceled' && event.error !== 'interrupted') {
        speakWithDefaultFallback();
        return;
      }
      finishUtterance();
    };

    // Unstick Chrome's speech engine if it entered a paused state
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    }
    window.speechSynthesis.speak(utterance);
  }, [speechSupported]);

  // Immediately stops any active speech and empties the pending queue
  const cancelSpeech = useCallback(() => {
    queueRef.current = [];
    isSpeakingRef.current = false;
    currentUtteranceRef.current = null;
    setSpeakingSpeaker(null);
    setSpeakingMessageId(null);
    setIsPaused(false);

    if (
      speechSupported &&
      (window.speechSynthesis.speaking || window.speechSynthesis.pending)
    ) {
      // Only call cancel() when the engine actually has active/pending utterances.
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
      const cleaned = cleanSpeechText(text);
      if (!cleaned) return;

      for (const chunk of splitIntoSentences(cleaned)) {
        queueRef.current.push({ id, text: chunk, speaker });
      }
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
      const cleaned = cleanSpeechText(text);
      if (!cleaned) return;

      const wasBusy =
        speechSupported &&
        (window.speechSynthesis.speaking || window.speechSynthesis.pending);

      setIsPaused(false);
      cancelSpeech();
      for (const chunk of splitIntoSentences(cleaned)) {
        queueRef.current.push({ id, text: chunk, speaker });
      }
      if (wasBusy) {
        // When interrupting an active utterance, allow Chrome a brief tick to flush cancel().
        window.setTimeout(() => {
          processNext();
        }, 60);
      } else {
        // Call processNext() synchronously inside the click handler so user-gesture activation holds.
        processNext();
      }
    },
    [cancelSpeech, processNext, speechSupported]
  );

  /**
   * Toggles Play / Pause for a specific message:
   * - If that message is currently active, pauses or resumes speech synthesis.
   * - Otherwise starts speaking that message from the beginning.
   */
  const togglePlayPause = useCallback(
    (text: string, speaker: AgentId, id = `play-${Date.now()}`) => {
      if (!speechSupported || isMutedRef.current) return;

      if (isSpeakingRef.current && speakingMessageIdRef.current === id) {
        if (isPausedRef.current) {
          window.speechSynthesis.resume();
          setIsPaused(false);
        } else {
          window.speechSynthesis.pause();
          setIsPaused(true);
        }
        return;
      }

      replaySpeech(text, speaker, id);
    },
    [replaySpeech, speechSupported]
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
    isPaused,
    speakingSpeaker,
    speakingMessageId,
    setSpeechEnabled,
    toggleMute,
    enqueueSpeech,
    replaySpeech,
    togglePlayPause,
    cancelSpeech,
  };
}
