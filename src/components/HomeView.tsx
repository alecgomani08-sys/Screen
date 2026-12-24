import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Radio, Store } from 'lucide-react';
import type { AdCampaign, Film, LiveChannel } from '../types';
import { resolveChannelSchedule } from '../utils/schedule';
import { FilmPosterArtwork } from './ScreenBrand';
import { SponsorBanner } from './SponsorBanner';

interface HomeViewProps {
  featuredBanners: Film[];
  popularTrailers: Film[];
  comedyPicks: Film[];
  liveChannels: LiveChannel[];
  bannerAd: AdCampaign | null;
  ownedFilmIds: string[];
  onSelectFilm: (film: Film) => void;
  onOpenStore: (categorySlug?: string) => void;
  onOpenLiveTV: (channelId?: string) => void;
}

export function HomeView({
  featuredBanners,
  popularTrailers,
  comedyPicks,
  liveChannels,
  bannerAd,
  ownedFilmIds,
  onSelectFilm,
  onOpenStore,
  onOpenLiveTV,
}: HomeViewProps) {
  const [bannerIndex, setBannerIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [now, setNow] = useState<Date>(() => new Date());
  const dragStartXRef = useRef<number | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const safeBanners = featuredBanners.length > 0 ? featuredBanners : [];

  useEffect(() => {
    if (safeBanners.length <= 1 || isPaused) return;
    const timer = window.setInterval(() => {
      setBannerIndex((prev) => (prev + 1) % safeBanners.length);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [safeBanners.length, isPaused]);

  useEffect(() => {
    if (bannerIndex >= safeBanners.length && safeBanners.length > 0) {
      setBannerIndex(0);
    }
  }, [bannerIndex, safeBanners.length]);

  const activeBanner = safeBanners[bannerIndex];

  const handlePointerDown = (e: React.PointerEvent) => {
    dragStartXRef.current = e.clientX;
    setIsPaused(true);
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (dragStartXRef.current !== null && safeBanners.length > 1) {
      const delta = e.clientX - dragStartXRef.current;
      if (delta < -38) {
        setBannerIndex((prev) => (prev + 1) % safeBanners.length);
      } else if (delta > 38) {
        setBannerIndex((prev) => (prev - 1 + safeBanners.length) % safeBanners.length);
      }
    }
    dragStartXRef.current = null;
    setIsPaused(false);
  };

  return (
    <div className="space-y-6 pb-6">
      {/* Compact Featured Trailer Banner (auto-rotates every 3s, swipeable, indicator dots) */}
      {activeBanner && (
        <section
          aria-label="Featured Trailers"
          onMouseEnter={() => setIsPaused(true)}
          onMouseLeave={() => setIsPaused(false)}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => {
            dragStartXRef.current = null;
            setIsPaused(false);
          }}
          className="relative w-full aspect-[16/10] sm:aspect-[16/7] max-h-[380px] rounded-2xl overflow-hidden bg-[#161920] border border-white/10 select-none touch-pan-y"
        >
          <div className="absolute inset-0">
            <FilmPosterArtwork
              title={activeBanner.title}
              posterUrl={activeBanner.bannerUrl || activeBanner.posterUrl}
              theme={activeBanner.posterTheme}
              genre={activeBanner.genre}
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#07080A] via-[#07080A]/50 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#07080A]/85 via-[#07080A]/25 to-transparent" />
          </div>

          {safeBanners.length > 1 && (
            <>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setBannerIndex((prev) => (prev - 1 + safeBanners.length) % safeBanners.length);
                }}
                aria-label="Previous featured film"
                className="hidden sm:flex absolute left-3 top-1/2 -translate-y-1/2 z-20 min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-black/50 hover:bg-black/75 text-white border border-white/10 transition-colors"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setBannerIndex((prev) => (prev + 1) % safeBanners.length);
                }}
                aria-label="Next featured film"
                className="hidden sm:flex absolute right-3 top-1/2 -translate-y-1/2 z-20 min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-black/50 hover:bg-black/75 text-white border border-white/10 transition-colors"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </>
          )}

          <div className="relative z-10 h-full flex flex-col justify-end p-4 sm:p-6 max-w-2xl">
            <p className="text-[11px] font-medium text-teal-400">
              screenit Live TV & Cinema · {activeBanner.genre} · {activeBanner.releaseYear}
            </p>
            <h1 className="font-display text-xl sm:text-3xl font-bold text-white leading-tight mt-0.5 text-balance">
              {activeBanner.title}
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 mt-1 line-clamp-2 max-w-xl">
              {activeBanner.logline}
            </p>

            <div className="flex items-center justify-between gap-3 mt-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => onOpenLiveTV()}
                  className="min-h-[40px] sm:min-h-[44px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Radio className="w-3.5 h-3.5" />
                  Watch Live TV
                </button>
                <button
                  onClick={() => onSelectFilm(activeBanner)}
                  className="min-h-[40px] sm:min-h-[44px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs whitespace-nowrap shrink-0 transition-colors"
                >
                  {ownedFilmIds.includes(activeBanner.id) ? 'Saved · Details' : 'View Details'}
                </button>
              </div>

              {safeBanners.length > 1 && (
                <div className="flex items-center gap-1.5 pr-1" role="tablist" aria-label="Banner slides">
                  {safeBanners.map((b, idx) => (
                    <button
                      key={b.id}
                      onClick={() => setBannerIndex(idx)}
                      aria-label={`Slide ${idx + 1}: ${b.title}`}
                      className={`h-1.5 rounded-full transition-all ${
                        idx === bannerIndex ? 'w-5 bg-teal-400' : 'w-1.5 bg-white/35 hover:bg-white/60'
                      }`}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Live TV Now Strip */}
      {liveChannels.length > 0 && (
        <section aria-labelledby="live-tv-now-heading" className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-rose-500" />
              <h2 id="live-tv-now-heading" className="font-display text-base sm:text-lg font-bold text-white">
                Live TV Now
              </h2>
            </div>
            <button
              onClick={() => onOpenLiveTV()}
              className="text-xs font-medium text-teal-400 hover:text-teal-300 min-h-[36px] px-2 whitespace-nowrap"
            >
              Open TV Guide
            </button>
          </div>

          <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory no-scrollbar pb-1">
            {liveChannels.map((ch) => {
              const sched = resolveChannelSchedule(ch, now);
              const current = sched.current;
              const next = sched.next;
              return (
                <button
                  key={ch.id}
                  onClick={() => onOpenLiveTV(ch.id)}
                  className="snap-start shrink-0 w-[240px] sm:w-[260px] text-left p-3.5 rounded-xl bg-[#161920] hover:bg-[#1C2029] border border-white/8 hover:border-teal-500/40 transition-colors flex flex-col justify-between gap-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-bold text-teal-400 tabular-nums truncate">
                      CH {ch.channelNumber} · {ch.category}
                    </span>
                    {ch.hasStream ? (
                      <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold shrink-0">
                        LIVE
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded bg-white/10 text-slate-400 text-[10px] font-semibold shrink-0">
                        Off Air
                      </span>
                    )}
                  </div>
                  <div className="space-y-0.5">
                    <h3 className="font-display text-sm font-bold text-white truncate">{ch.name}</h3>
                    <p className="text-xs text-slate-200 truncate">
                      {current ? current.title : ch.nowPlayingTitle}
                    </p>
                    {current && (
                      <p className="text-[10px] font-mono text-teal-300 tabular-nums">
                        {current.startTime} – {current.endTime} · {sched.remainingMinutes}m left
                      </p>
                    )}
                    <p className="text-[11px] text-slate-500 truncate">
                      Next: {next ? `${next.startTime} · ${next.title}` : `${ch.upNextTime}: ${ch.upNextTitle}`}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-teal-300">
                    <Radio className="w-3 h-3" />
                    {ch.hasStream ? 'Watch Live' : 'View Schedule'}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Featured Movies Horizontal Section */}
      <section aria-labelledby="popular-movies-heading" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="popular-movies-heading" className="font-display text-base sm:text-lg font-bold text-white">
            Featured Movies
          </h2>
          <button
            onClick={() => onOpenStore()}
            className="text-xs font-medium text-teal-400 hover:text-teal-300 min-h-[36px] px-2 whitespace-nowrap"
          >
            All Movies
          </button>
        </div>

        <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory no-scrollbar pb-1">
          {popularTrailers.map((film) => (
            <article
              key={film.id}
              className="snap-start shrink-0 w-[156px] sm:w-[184px] flex flex-col bg-[#161920] rounded-xl overflow-hidden border border-white/5"
            >
              <button
                onClick={() => onSelectFilm(film)}
                className="relative aspect-[3/4] w-full overflow-hidden text-left group"
              >
                <FilmPosterArtwork
                  title={film.title}
                  posterUrl={film.posterUrl}
                  theme={film.posterTheme}
                  genre={film.genre}
                  className="group-hover:scale-[1.03] transition-transform duration-200"
                />
              </button>
              <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                <div>
                  <h3
                    onClick={() => onSelectFilm(film)}
                    className="font-display text-xs sm:text-sm font-semibold text-white truncate cursor-pointer hover:text-teal-300"
                  >
                    {film.title}
                  </h3>
                  <p className="text-[11px] text-slate-400 truncate mt-0.5">
                    {film.genre} · {film.releaseYear}
                  </p>
                </div>
                <button
                  onClick={() => onSelectFilm(film)}
                  className="w-full min-h-[38px] px-2.5 rounded-lg bg-white/8 hover:bg-teal-500 hover:text-slate-950 text-slate-200 text-[11px] font-semibold flex items-center justify-center transition-colors"
                >
                  {ownedFilmIds.includes(film.id) ? 'Saved' : 'Free · Details'}
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Inline Sponsor Banner */}
      <SponsorBanner ad={bannerAd} surface="home_banner" />

      {/* Comedy Picks Horizontal Section */}
      <section aria-labelledby="comedy-picks-heading" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="comedy-picks-heading" className="font-display text-base sm:text-lg font-bold text-white">
            Comedy Picks
          </h2>
          <button
            onClick={() => onOpenStore('comedy')}
            className="text-xs font-medium text-teal-400 hover:text-teal-300 min-h-[36px] px-2 whitespace-nowrap"
          >
            All Comedy
          </button>
        </div>

        <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory no-scrollbar pb-1">
          {comedyPicks.map((film) => (
            <article
              key={film.id}
              className="snap-start shrink-0 w-[164px] sm:w-[196px] flex flex-col bg-[#161920] rounded-xl overflow-hidden border border-white/5"
            >
              <button
                onClick={() => onSelectFilm(film)}
                className="relative aspect-[3/4] w-full overflow-hidden text-left group"
              >
                <FilmPosterArtwork
                  title={film.title}
                  posterUrl={film.posterUrl}
                  theme={film.posterTheme}
                  genre={film.genre}
                  className="group-hover:scale-[1.03] transition-transform duration-200"
                />
              </button>
              <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                <div>
                  <h3
                    onClick={() => onSelectFilm(film)}
                    className="font-display text-xs sm:text-sm font-semibold text-white truncate cursor-pointer hover:text-teal-300"
                  >
                    {film.title}
                  </h3>
                  <p className="text-[11px] text-slate-400 line-clamp-2 mt-0.5 leading-snug">
                    {film.logline}
                  </p>
                </div>
                <button
                  onClick={() => onSelectFilm(film)}
                  className="w-full min-h-[38px] px-2.5 rounded-lg bg-white/8 hover:bg-teal-500 hover:text-slate-950 text-white text-[11px] font-semibold flex items-center justify-center transition-colors"
                >
                  View Details
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Compact Discovery Bar */}
      <section className="p-4 rounded-2xl bg-[#161920] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h2 className="font-display text-sm sm:text-base font-bold text-white">screenit Catalog & Live Channels</h2>
          <p className="text-xs text-slate-400">
            Browse curated independent films or connect unlimited ad-supported Live TV channels.
          </p>
        </div>
        <button
          onClick={() => onOpenStore()}
          className="min-h-[44px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors"
        >
          <Store className="w-4 h-4" />
          Browse Movies
        </button>
      </section>
    </div>
  );
}
