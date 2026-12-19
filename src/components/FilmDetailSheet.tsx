import { useState } from 'react';
import { Check, ShoppingBag, X } from 'lucide-react';
import { formatBytes } from '../api';
import type { Film, User } from '../types';
import { FilmPosterArtwork } from './ScreenBrand';

interface FilmDetailSheetProps {
  film: Film;
  user: User | null;
  isOwned: boolean;
  onClose: () => void;
  onPurchase: (film: Film) => Promise<void>;
  onGoToAuth: () => void;
  onGoToWallet: () => void;
}

export function FilmDetailSheet({
  film,
  user,
  isOwned,
  onClose,
  onPurchase,
  onGoToAuth,
  onGoToWallet,
}: FilmDetailSheetProps) {
  const [purchasing, setPurchasing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleBuy = async () => {
    if (!user) {
      onGoToAuth();
      return;
    }
    if (user.walletCredits < film.priceCredits) {
      setErrorMsg(`You need ${film.priceCredits} credits (balance: ${user.walletCredits}).`);
      return;
    }
    setPurchasing(true);
    setErrorMsg(null);
    try {
      await onPurchase(film);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Purchase failed.');
    } finally {
      setPurchasing(false);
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
              {film.genre} · {film.releaseYear} · {film.country}
            </p>
            <p className="text-xs text-slate-400 mt-0.5">
              Dir. {film.director} · {film.distributorName}
            </p>
          </div>
        </div>

        <div className="p-4 space-y-4 overflow-y-auto">
          <p className="text-sm text-slate-200 leading-relaxed">{film.synopsis}</p>

          <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-[#0F1115] border border-white/5 text-xs">
            <div>
              <p className="text-slate-400">Archive Storage</p>
              <p className="font-mono text-slate-200 mt-0.5 tabular-nums">
                {formatBytes(film.compressionSummary.compressedSizeBytes)}
                <span className="text-teal-400 ml-1">(-{film.compressionSummary.savingsPercent}%)</span>
              </p>
            </div>
            <div>
              <p className="text-slate-400">Restored Stream</p>
              <p className="font-mono text-slate-200 mt-0.5 tabular-nums">
                {formatBytes(film.compressionSummary.originalSizeBytes)} · {film.compressionSummary.codec}
              </p>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-200 flex items-center justify-between gap-2">
              <span>{errorMsg}</span>
              <button
                onClick={onGoToWallet}
                className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 text-white font-medium whitespace-nowrap shrink-0"
              >
                Recharge Wallet
              </button>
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
              Owned in My Movies
            </div>
          ) : (
            <button
              onClick={handleBuy}
              disabled={purchasing}
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 disabled:opacity-60 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <ShoppingBag className="w-4 h-4" />
              {purchasing ? 'Unlocking...' : `Buy · ${film.priceCredits} Credits`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
