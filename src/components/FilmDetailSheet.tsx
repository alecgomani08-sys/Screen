import { useState } from 'react';
import { Bookmark, Check, X } from 'lucide-react';
import type { Film, User } from '../types';
import { FilmPosterArtwork } from './ScreenBrand';

interface FilmDetailSheetProps {
  film: Film;
  user: User | null;
  isOwned: boolean;
  onClose: () => void;
  onSave: (film: Film) => Promise<void>;
  onGoToAuth: () => void;
}

export function FilmDetailSheet({
  film,
  user,
  isOwned,
  onClose,
  onSave,
  onGoToAuth,
}: FilmDetailSheetProps) {
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSave = async () => {
    if (!user) {
      onGoToAuth();
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      await onSave(film);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save this movie.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label={`${film.title} details`}
    >
      <div className="w-full sm:max-w-lg bg-[#161920] border-t sm:border border-white/10 rounded-t-3xl sm:rounded-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="sm:hidden w-10 h-1 bg-white/20 rounded-full mx-auto mt-2.5 shrink-0" />

        <div className="flex items-start gap-3.5 p-4 border-b border-white/10">
          <div className="w-20 aspect-[3/4] rounded-xl overflow-hidden bg-[#0F1115] shrink-0">
            <FilmPosterArtwork
              title={film.title}
              posterUrl={film.posterUrl}
              theme={film.posterTheme}
              genre={film.genre}
            />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-white leading-snug">{film.title}</h2>
              <button
                onClick={onClose}
                className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-white/10"
                aria-label="Close film details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              {film.genre} · {film.releaseYear} · {film.country} · <span className="text-teal-400 font-semibold">Free</span>
            </p>
            <p className="text-xs text-slate-400 mt-0.5">
              Dir. {film.director} · {film.distributorName}
            </p>
          </div>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto">
          <p className="text-sm text-slate-200 leading-relaxed">{film.synopsis}</p>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="p-4 border-t border-white/10 bg-[#12151B] flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <button
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center justify-center whitespace-nowrap shrink-0 transition-colors"
          >
            Close
          </button>
          {isOwned ? (
            <div className="flex-1 min-h-[44px] px-4 rounded-xl bg-teal-500/15 border border-teal-500/30 text-teal-300 text-xs font-bold flex items-center justify-center gap-1.5">
              <Check className="w-4 h-4" />
              Saved in My Movies
            </div>
          ) : (
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 disabled:opacity-60 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Bookmark className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save to My Movies (Free)'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
