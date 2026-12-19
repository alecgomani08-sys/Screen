import { useEffect, useRef } from 'react';
import { ExternalLink } from 'lucide-react';
import { apiRequest } from '../api';
import type { AdCampaign } from '../types';

interface SponsorBannerProps {
  ad: AdCampaign | null | undefined;
  surface: string;
  onAction?: (ad: AdCampaign) => void;
}

function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function SponsorBanner({ ad, surface, onAction }: SponsorBannerProps) {
  const reportedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!ad || reportedRef.current === ad.id) return;
    reportedRef.current = ad.id;
    void apiRequest(`/api/ads/${encodeURIComponent(ad.id)}/impression`, {
      method: 'POST',
      body: JSON.stringify({ surface, completed: true }),
    }).catch(() => {});
  }, [ad, surface]);

  if (!ad) return null;

  const safeHref = isSafeExternalUrl(ad.ctaUrl) ? ad.ctaUrl : null;

  return (
    <aside
      aria-label={`Sponsored by ${ad.sponsorName}`}
      className="p-4 rounded-2xl bg-[#161920] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
    >
      <div className="min-w-0 space-y-0.5">
        <p className="text-[11px] font-medium text-teal-400">
          Sponsored · {ad.sponsorName} · Keeps screenit free
        </p>
        <h3 className="font-display text-sm sm:text-base font-bold text-white truncate">
          {ad.headline}
        </h3>
        <p className="text-xs text-slate-400 line-clamp-2 max-w-2xl">{ad.description}</p>
      </div>

      {onAction ? (
        <button
          onClick={() => onAction(ad)}
          className="min-h-[40px] px-4 rounded-xl bg-white/10 hover:bg-teal-500 hover:text-slate-950 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
        >
          {ad.ctaLabel}
        </button>
      ) : safeHref ? (
        <a
          href={safeHref}
          target="_blank"
          rel="noopener noreferrer"
          className="min-h-[40px] px-4 rounded-xl bg-white/10 hover:bg-teal-500 hover:text-slate-950 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
        >
          {ad.ctaLabel}
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      ) : null}
    </aside>
  );
}
