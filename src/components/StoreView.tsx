import { useMemo, useState } from 'react';
import { Check, Search, ShoppingBag } from 'lucide-react';
import type { AdCampaign, Category, Film } from '../types';
import { FilmPosterArtwork } from './ScreenBrand';
import { SponsorBanner } from './SponsorBanner';

interface StoreViewProps {
  films: Film[];
  categories: Category[];
  initialCategory?: string;
  ownedFilmIds: string[];
  bannerAd?: AdCampaign | null;
  onSelectFilm: (film: Film) => void;
}

export function StoreView({
  films,
  categories,
  initialCategory = 'all',
  ownedFilmIds,
  bannerAd,
  onSelectFilm,
}: StoreViewProps) {
  const [selectedCategory, setSelectedCategory] = useState(initialCategory);
  const [query, setQuery] = useState('');

  const filteredFilms = useMemo(() => {
    const q = query.trim().toLowerCase();
    return films.filter((film) => {
      const matchesCategory =
        selectedCategory === 'all' ||
        film.categorySlug === selectedCategory ||
        film.genre.toLowerCase().includes(selectedCategory.replace('-', ' '));
      if (!matchesCategory) return false;
      if (!q) return true;
      return (
        film.title.toLowerCase().includes(q) ||
        film.genre.toLowerCase().includes(q) ||
        film.director.toLowerCase().includes(q) ||
        film.synopsis.toLowerCase().includes(q)
      );
    });
  }, [films, query, selectedCategory]);

  return (
    <div className="space-y-4 pb-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg sm:text-xl font-bold text-white">Movies</h1>
          <p className="text-xs text-slate-400">
            Explore curated independent, African, international, and festival releases.
          </p>
        </div>

        <div className="relative sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search films or directors..."
            aria-label="Search films"
            className="w-full min-h-[42px] pl-9 pr-3 rounded-xl bg-[#161920] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-400"
          />
        </div>
      </div>

      {/* Category Filter Buttons */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        <button
          onClick={() => setSelectedCategory('all')}
          className={`min-h-[38px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
            selectedCategory === 'all'
              ? 'bg-teal-500 text-slate-950 font-bold'
              : 'bg-[#161920] text-slate-300 hover:text-white border border-white/10'
          }`}
        >
          All Films
        </button>
        {categories.map((cat) => (
          <button
            key={cat.id}
            onClick={() => setSelectedCategory(cat.slug)}
            className={`min-h-[38px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              selectedCategory === cat.slug
                ? 'bg-teal-500 text-slate-950 font-bold'
                : 'bg-[#161920] text-slate-300 hover:text-white border border-white/10'
            }`}
          >
            {cat.name}
          </button>
        ))}
      </div>

      {filteredFilms.length === 0 ? (
        <div className="p-8 rounded-2xl bg-[#161920] border border-white/10 text-center space-y-2">
          <p className="text-sm font-medium text-white">No films match your filter</p>
          <p className="text-xs text-slate-400">Try clearing the search query or switching categories.</p>
          <button
            onClick={() => {
              setQuery('');
              setSelectedCategory('all');
            }}
            className="mt-2 min-h-[40px] px-4 rounded-xl bg-white/10 text-xs font-semibold text-white"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {filteredFilms.map((film) => {
            const owned = ownedFilmIds.includes(film.id);
            return (
              <article
                key={film.id}
                className="flex gap-3 p-3 rounded-2xl bg-[#161920] border border-white/8 hover:border-white/15 transition-colors"
              >
                <button
                  onClick={() => onSelectFilm(film)}
                  className="w-24 sm:w-28 aspect-[3/4] rounded-xl overflow-hidden bg-[#0F1115] shrink-0"
                >
                  <FilmPosterArtwork
                    title={film.title}
                    posterUrl={film.posterUrl}
                    theme={film.posterTheme}
                    genre={film.genre}
                  />
                </button>

                <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                  <div>
                    <h2
                      onClick={() => onSelectFilm(film)}
                      className="font-display text-sm font-bold text-white truncate cursor-pointer hover:text-teal-300"
                    >
                      {film.title}
                    </h2>
                    <p className="text-[11px] text-teal-400 mt-0.5 truncate">
                      {film.genre} · {film.releaseYear}
                    </p>
                    <p className="text-xs text-slate-400 line-clamp-3 mt-1.5 leading-snug">
                      {film.synopsis}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {owned ? (
                      <button
                        onClick={() => onSelectFilm(film)}
                        className="flex-1 min-h-[38px] px-2.5 rounded-lg bg-teal-500/20 text-teal-300 border border-teal-500/30 text-[11px] font-semibold flex items-center justify-center gap-1 whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Owned · Details
                      </button>
                    ) : (
                      <>
                        <button
                          onClick={() => onSelectFilm(film)}
                          className="flex-1 min-h-[38px] px-2.5 rounded-lg bg-teal-500 hover:bg-teal-400 text-slate-950 text-[11px] font-bold flex items-center justify-center gap-1 whitespace-nowrap transition-colors tabular-nums"
                        >
                          <ShoppingBag className="w-3 h-3" />
                          {film.priceCredits} cr
                        </button>
                        <button
                          onClick={() => onSelectFilm(film)}
                          className="min-h-[38px] px-3 rounded-lg bg-white/8 hover:bg-white/15 text-slate-200 hover:text-white text-[11px] font-medium whitespace-nowrap shrink-0"
                        >
                          Details
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <SponsorBanner ad={bannerAd} surface="movies_catalog" />
    </div>
  );
}
