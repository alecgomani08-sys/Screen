import { Check, Radio, Store } from 'lucide-react';
import type { LibraryItem, User } from '../types';
import { FilmPosterArtwork } from './ScreenBrand';

interface LibraryViewProps {
  user: User | null;
  items: LibraryItem[];
  loading: boolean;
  onOpenStore: () => void;
  onOpenLiveTV: () => void;
  onOpenAuth: () => void;
}

export function LibraryView({
  user,
  items,
  loading,
  onOpenStore,
  onOpenLiveTV,
  onOpenAuth,
}: LibraryViewProps) {
  if (!user) {
    return (
      <div className="p-6 rounded-2xl bg-[#161920] border border-white/10 text-center space-y-3 max-w-md mx-auto mt-4">
        <h1 className="font-display text-lg font-bold text-white">My Movies</h1>
        <p className="text-xs text-slate-400 leading-relaxed">
          Sign in to view the titles unlocked on your screenit account.
        </p>
        <button
          onClick={onOpenAuth}
          className="min-h-[44px] px-5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs transition-colors"
        >
          Sign In or Register
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg sm:text-xl font-bold text-white">My Movies</h1>
          <p className="text-xs text-slate-400">
            {items.length} {items.length === 1 ? 'film' : 'films'} owned on your account
          </p>
        </div>
        <button
          onClick={onOpenStore}
          className="min-h-[40px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
        >
          <Store className="w-3.5 h-3.5 text-teal-400" />
          Browse Movies
        </button>
      </div>

      {loading ? (
        <div className="p-8 text-center text-xs text-slate-400">Loading your library...</div>
      ) : items.length === 0 ? (
        <div className="p-8 rounded-2xl bg-[#161920] border border-white/10 text-center space-y-3">
          <h2 className="font-display text-base font-semibold text-white">Your library is empty</h2>
          <p className="text-xs text-slate-400 max-w-sm mx-auto">
            Titles you unlock with wallet credits are recorded here permanently.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              onClick={onOpenLiveTV}
              className="min-h-[44px] px-5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center gap-1.5"
            >
              <Radio className="w-3.5 h-3.5" />
              Watch Live TV
            </button>
            <button
              onClick={onOpenStore}
              className="min-h-[44px] px-5 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs"
            >
              Browse Movies
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {items.map((item) => (
            <article
              key={item.id}
              className="flex gap-3.5 p-3.5 rounded-2xl bg-[#161920] border border-white/10"
            >
              <div className="w-20 aspect-[3/4] rounded-xl overflow-hidden bg-[#0F1115] shrink-0">
                <FilmPosterArtwork
                  title={item.title}
                  posterUrl={item.posterUrl}
                  theme={item.posterTheme}
                  genre={item.genre}
                />
              </div>

              <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm sm:text-base font-bold text-white truncate">
                    {item.title}
                  </h2>
                  <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                    {item.genre} · {item.releaseYear} · {item.director}
                  </p>
                  <p className="text-xs text-slate-300 line-clamp-2 mt-1.5">{item.logline}</p>
                </div>

                <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-teal-300">
                  <Check className="w-3.5 h-3.5" />
                  Owned · {item.creditsPaid} cr
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
