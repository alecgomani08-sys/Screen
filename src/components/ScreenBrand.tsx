import { useState } from 'react';
import type { PosterTheme } from '../types';

export function ScreenWordmark({ compact = false }: { compact?: boolean }) {
  return (
    <div className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 select-none">
      <svg
        width={compact ? 22 : 24}
        height={compact ? 18 : 20}
        viewBox="0 0 28 22"
        fill="none"
        aria-hidden="true"
      >
        <rect x="1.5" y="1.5" width="25" height="19" rx="3.5" stroke="#14B8A6" strokeWidth="2.2" />
        <path d="M11.5 7.2L18 11L11.5 14.8V7.2Z" fill="#F8FAFC" />
      </svg>
      <span
        className={`font-display font-extrabold tracking-[-0.02em] text-white ${
          compact ? 'text-[17px]' : 'text-[19px]'
        }`}
      >
        screen<span className="text-teal-400">it</span>
      </span>
    </div>
  );
}

interface PosterArtworkProps {
  title: string;
  posterUrl: string;
  theme?: PosterTheme;
  genre?: string;
  className?: string;
}

export function FilmPosterArtwork({
  title,
  posterUrl,
  theme,
  genre,
  className = '',
}: PosterArtworkProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const isCustomSvg = !posterUrl || posterUrl.startsWith('svg:') || imgFailed;

  const bg = theme?.bg || '#141923';
  const accent = theme?.accent || '#14B8A6';
  const code = theme?.code || title.slice(0, 2).toUpperCase();
  const subtitle = theme?.subtitle || genre || 'ORIGINAL SELECTION';

  if (!isCustomSvg) {
    return (
      <img
        src={posterUrl}
        alt={`${title} movie poster`}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setImgFailed(true)}
        className={`w-full h-full object-cover ${className}`}
      />
    );
  }

  return (
    <div
      className={`relative w-full h-full overflow-hidden flex flex-col justify-between p-3 select-none ${className}`}
      style={{
        background: `radial-gradient(circle at 80% 18%, ${accent}33 0%, transparent 55%), linear-gradient(160deg, ${bg} 0%, #090b0f 100%)`,
      }}
    >
      <svg
        viewBox="0 0 200 260"
        className="absolute inset-0 w-full h-full opacity-35 pointer-events-none"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <circle cx="155" cy="54" r="46" stroke={accent} strokeWidth="1.2" fill="none" />
        <circle cx="155" cy="54" r="24" stroke="#ffffff" strokeOpacity="0.25" strokeWidth="1" fill="none" />
        <line x1="0" y1="196" x2="200" y2="196" stroke={accent} strokeOpacity="0.3" strokeWidth="1" />
      </svg>

      <div className="relative z-10 flex items-center justify-between text-[10px] font-mono tracking-wider text-slate-300/80">
        <span>{code}</span>
        <span style={{ color: accent }}>screenit</span>
      </div>

      <div className="relative z-10 space-y-1">
        <p className="text-[10px] tracking-widest uppercase text-slate-400 truncate">{subtitle}</p>
        <h4 className="font-display text-sm sm:text-base font-bold leading-tight text-white line-clamp-3">
          {title}
        </h4>
      </div>
    </div>
  );
}
