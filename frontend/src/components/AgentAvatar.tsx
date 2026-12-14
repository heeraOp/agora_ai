import { useState } from 'react';
import type { AgentId } from '../types/debate';

interface AgentAvatarProps {
  agent: AgentId;
  alt: string;
}

/**
 * Circular avatar that tries to load `/avatars/<agent>.jpg` and falls back
 * cleanly to a minimal inline SVG portrait if the image file is not present.
 */
export function AgentAvatar({ agent, alt }: AgentAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  const ringColor =
    agent === 'affirmative'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
      : agent === 'negative'
        ? 'border-rose-200 bg-rose-50 text-rose-700'
        : 'border-slate-200 bg-slate-50 text-slate-700';

  if (!imgFailed) {
    return (
      <img
        src={`/avatars/${agent}.jpg`}
        alt={alt}
        onError={() => setImgFailed(true)}
        className={`h-11 w-11 shrink-0 rounded-full border object-cover ${ringColor}`}
      />
    );
  }

  return (
    <div
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border ${ringColor}`}
      aria-label={alt}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        className="h-5 w-5"
        aria-hidden="true"
      >
        <circle cx="12" cy="8.5" r="3.5" />
        <path d="M5 19.5c1.5-3.2 4.1-4.5 7-4.5s5.5 1.3 7 4.5" strokeLinecap="round" />
      </svg>
    </div>
  );
}
