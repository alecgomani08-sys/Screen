import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Film as FilmIcon, HardDrive, Radio, Upload, XCircle } from 'lucide-react';
import { apiRequest, formatBytes } from '../api';
import type { Category, Film, LiveChannel, User } from '../types';
import { MediaManagerView } from './MediaManagerView';
import { FilmPosterArtwork } from './ScreenBrand';

interface DistributorViewProps {
  user: User | null;
  categories: Category[];
  liveChannels: LiveChannel[];
  onOpenAuth: () => void;
  onUserUpdated: (user: User, token?: string) => void;
  onSubmitted: () => Promise<void>;
  onOpenLiveTV?: () => void;
}

export function DistributorView({
  user,
  categories,
  liveChannels,
  onOpenAuth,
  onUserUpdated,
  onSubmitted,
  onOpenLiveTV,
}: DistributorViewProps) {
  const [submissions, setSubmissions] = useState<Film[]>([]);
  const [loading, setLoading] = useState(false);
  const [studioSection, setStudioSection] = useState<'films' | 'media'>('films');

  // Submission Form State
  const [title, setTitle] = useState('');
  const [logline, setLogline] = useState('');
  const [synopsis, setSynopsis] = useState('');
  const [genre, setGenre] = useState('Independent · Drama');
  const [categorySlug, setCategorySlug] = useState('independent');
  const [director, setDirector] = useState('');
  const [country, setCountry] = useState('');
  const [releaseYear, setReleaseYear] = useState('2026');

  const [posterFile, setPosterFile] = useState<File | null>(null);
  const [trailerFile, setTrailerFile] = useState<File | null>(null);
  const [movieFile, setMovieFile] = useState<File | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [requestCompany, setRequestCompany] = useState(user?.companyName || '');
  const [requestNote, setRequestNote] = useState(user?.distributorRequestNote || '');
  const [requesting, setRequesting] = useState(false);

  const isDistributor =
    user && (user.role === 'admin' || (user.role === 'distributor' && user.distributorStatus === 'approved'));

  const loadSubmissions = async () => {
    if (!isDistributor) return;
    setLoading(true);
    try {
      const res = await apiRequest<{ submissions: Film[] }>('/api/distributor/submissions');
      setSubmissions(res.submissions);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSubmissions();
  }, [user?.id, user?.role, user?.distributorStatus]);

  useEffect(() => {
    if (user) {
      setRequestCompany(user.companyName || '');
      setRequestNote(user.distributorRequestNote || '');
    }
  }, [user?.id, user?.companyName, user?.distributorRequestNote]);

  const handleRequestDistributor = async (e: React.FormEvent) => {
    e.preventDefault();
    setRequesting(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{ user: User; token?: string }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          requestDistributor: true,
          companyName: requestCompany.trim() || undefined,
          distributorRequestNote: requestNote.trim(),
        }),
      });
      onUserUpdated(res.user, res.token);
      setFeedback({ type: 'ok', text: 'Your distributor request was sent for admin approval.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Request failed.' });
    } finally {
      setRequesting(false);
    }
  };

  const handleSubmitFilm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!movieFile) {
      setFeedback({ type: 'err', text: 'Please select a movie file (.mp4, .webm, or compressed .gz).' });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const form = new FormData();
      form.append('title', title);
      form.append('logline', logline);
      form.append('synopsis', synopsis);
      form.append('genre', genre);
      form.append('categorySlug', categorySlug);
      form.append('director', director || user?.displayName || 'Independent Director');
      form.append('country', country || 'International');
      form.append('releaseYear', releaseYear);
      form.append('priceCredits', '0');
      if (posterFile) form.append('poster', posterFile);
      if (trailerFile) form.append('trailer', trailerFile);
      form.append('movieFile', movieFile);

      const res = await apiRequest<{ film: Film }>('/api/distributor/films', {
        method: 'POST',
        body: form,
      });

      setTitle('');
      setLogline('');
      setSynopsis('');
      setDirector('');
      setCountry('');
      setPosterFile(null);
      setTrailerFile(null);
      setMovieFile(null);

      setFeedback({
        type: 'ok',
        text: `"${res.film.title}" compressed (${formatBytes(
          res.film.compressionSummary.originalSizeBytes
        )} -> ${formatBytes(res.film.compressionSummary.compressedSizeBytes)}) and submitted for Admin review.`,
      });
      await loadSubmissions();
      await onSubmitted();
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Submission failed.' });
    } finally {
      setSubmitting(false);
    }
  };

  if (!user) {
    return (
      <div className="p-6 rounded-2xl bg-[#161920] border border-white/10 text-center space-y-3 max-w-md mx-auto mt-4">
        <h1 className="font-display text-lg font-bold text-white">Film Distributor Studio</h1>
        <p className="text-xs text-slate-400">
          Sign in or register a Distributor account to upload films, posters, and connect Live TV broadcast channels.
        </p>
        <button
          onClick={onOpenAuth}
          className="min-h-[44px] px-5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs"
        >
          Sign In / Register Distributor
        </button>
      </div>
    );
  }

  if (!isDistributor) {
    const isPending = user.distributorStatus === 'pending';
    const isRejected = user.distributorStatus === 'rejected';
    return (
      <div className="p-6 rounded-2xl bg-[#161920] border border-white/10 space-y-4 max-w-md mx-auto mt-4">
        <div className="text-center space-y-2">
          {isPending ? (
            <Clock className="w-7 h-7 text-amber-300 mx-auto" />
          ) : isRejected ? (
            <XCircle className="w-7 h-7 text-rose-400 mx-auto" />
          ) : null}
          <h1 className="font-display text-lg font-bold text-white">
            {isPending
              ? 'Distributor Approval Pending'
              : isRejected
              ? 'Distributor Request Not Approved'
              : 'Request Distributor Approval'}
          </h1>
          <p className="text-xs text-slate-400 leading-relaxed">
            {isPending
              ? 'An administrator must approve your account before you can submit films or connect Live TV channels.'
              : isRejected
              ? `Your previous request was declined${
                  user.distributorRejectionReason ? `: ${user.distributorRejectionReason}` : '.'
                } You can submit an updated request below.`
              : 'Only approved distributors can publish films or connect Live TV channels on screenit.'}
          </p>
        </div>

        {isPending ? (
          <div className="p-3.5 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-slate-300 space-y-1">
            {user.companyName && (
              <p>
                <span className="text-slate-400">Studio:</span> {user.companyName}
              </p>
            )}
            {user.distributorRequestNote && (
              <p>
                <span className="text-slate-400">Note:</span> {user.distributorRequestNote}
              </p>
            )}
          </div>
        ) : (
          <form onSubmit={handleRequestDistributor} className="space-y-3">
            <div className="space-y-1">
              <label className="text-xs text-slate-300 block">Studio / Channel Name (Optional)</label>
              <input
                type="text"
                value={requestCompany}
                onChange={(e) => setRequestCompany(e.target.value)}
                placeholder="Your studio or broadcaster name"
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white focus:outline-none focus:border-teal-400"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-slate-300 block">Tell the admin what you plan to distribute</label>
              <textarea
                rows={3}
                maxLength={400}
                value={requestNote}
                onChange={(e) => setRequestNote(e.target.value)}
                placeholder="Films, documentaries, or Live TV channels you want to host on screenit"
                className="w-full p-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white focus:outline-none focus:border-teal-400"
              />
            </div>
            {feedback && (
              <p className={`text-xs ${feedback.type === 'err' ? 'text-rose-300' : 'text-teal-300'}`}>
                {feedback.text}
              </p>
            )}
            <button
              type="submit"
              disabled={requesting}
              className="w-full min-h-[44px] px-5 rounded-xl bg-teal-500 hover:bg-teal-400 disabled:opacity-60 text-slate-950 font-bold text-xs"
            >
              {requesting ? 'Submitting Request...' : 'Submit for Admin Approval'}
            </button>
          </form>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs text-teal-400 font-medium">
            {user.companyName || user.displayName} · Distributor Studio
          </p>
          <h1 className="font-display text-lg sm:text-xl font-bold text-white mt-0.5">
            Submit & Manage Releases
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#161920] border border-white/10">
            <button
              onClick={() => setStudioSection('films')}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold ${
                studioSection === 'films' ? 'bg-teal-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              Films
            </button>
            <button
              onClick={() => setStudioSection('media')}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
                studioSection === 'media' ? 'bg-teal-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              Media Manager
            </button>
          </div>
          {onOpenLiveTV && (
            <button
              onClick={onOpenLiveTV}
              className="min-h-[40px] px-4 rounded-xl bg-white/10 hover:bg-teal-500 hover:text-slate-950 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Radio className="w-4 h-4 text-rose-500" />
              Connect / Upload Live TV
            </button>
          )}
        </div>
      </div>

      {studioSection === 'media' ? (
        <MediaManagerView
          user={user}
          channels={liveChannels}
          onChannelsChanged={onSubmitted}
        />
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Submission Form */}
        <form
          onSubmit={handleSubmitFilm}
          className="lg:col-span-7 p-4 sm:p-5 rounded-2xl bg-[#161920] border border-white/10 space-y-3.5"
        >
          <h2 className="font-display text-base font-bold text-white">New Film Submission</h2>

          <div className="space-y-1">
            <label className="text-xs text-slate-300 block">Film Title</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Harbor Signal"
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs text-slate-300 block">Store Category</label>
              <select
                value={categorySlug}
                onChange={(e) => setCategorySlug(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
              >
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.slug}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-slate-300 block">Genre Label</label>
              <input
                type="text"
                required
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                placeholder="African · Drama"
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs text-slate-300 block">Director</label>
              <input
                type="text"
                value={director}
                onChange={(e) => setDirector(e.target.value)}
                placeholder={user.displayName}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-slate-300 block">Country</label>
              <input
                type="text"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="Kenya"
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-slate-300 block">Release Year</label>
              <input
                type="number"
                value={releaseYear}
                onChange={(e) => setReleaseYear(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs font-mono text-white tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs text-slate-300 block">Logline (Short Hook)</label>
            <input
              type="text"
              required
              minLength={10}
              value={logline}
              onChange={(e) => setLogline(e.target.value)}
              placeholder="One-sentence summary shown on banners and store cards"
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs text-slate-300 block">Full Synopsis</label>
            <textarea
              rows={3}
              required
              minLength={20}
              value={synopsis}
              onChange={(e) => setSynopsis(e.target.value)}
              placeholder="Detailed plot synopsis and festival credits..."
              className="w-full p-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
            />
          </div>

          {/* File Uploads */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
            <label className="p-3 rounded-xl bg-[#0F1115] border border-dashed border-white/15 hover:border-teal-400/50 cursor-pointer space-y-1">
              <span className="text-[11px] font-semibold text-white block">Poster Image</span>
              <span className="text-[10px] text-slate-400 block truncate">
                {posterFile ? posterFile.name : 'JPG / PNG / WebP'}
              </span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setPosterFile(e.target.files?.[0] || null)}
                className="sr-only"
              />
            </label>

            <label className="p-3 rounded-xl bg-[#0F1115] border border-dashed border-white/15 hover:border-teal-400/50 cursor-pointer space-y-1">
              <span className="text-[11px] font-semibold text-white block">Trailer Clip</span>
              <span className="text-[10px] text-slate-400 block truncate">
                {trailerFile ? trailerFile.name : 'MP4 / WebM (optional)'}
              </span>
              <input
                type="file"
                accept="video/mp4,video/webm"
                onChange={(e) => setTrailerFile(e.target.files?.[0] || null)}
                className="sr-only"
              />
            </label>

            <label className="p-3 rounded-xl bg-[#0F1115] border border-dashed border-teal-500/40 hover:border-teal-400 cursor-pointer space-y-1">
              <span className="text-[11px] font-semibold text-teal-300 block">Movie Master *</span>
              <span className="text-[10px] text-slate-400 block truncate">
                {movieFile ? movieFile.name : 'MP4 / WebM / .gz'}
              </span>
              <input
                type="file"
                required
                accept="video/mp4,video/webm,.gz,application/gzip"
                onChange={(e) => setMovieFile(e.target.files?.[0] || null)}
                className="sr-only"
              />
            </label>
          </div>

          <p className="text-[11px] text-slate-400">
            All movies on screenit are free for viewers. Uploaded masters are stored in the compressed Media Vault (`gzip-vault-v1`).
          </p>

          {feedback && (
            <div
              className={`p-3 rounded-xl text-xs border ${
                feedback.type === 'ok'
                  ? 'bg-teal-500/10 border-teal-500/25 text-teal-200'
                  : 'bg-rose-500/10 border-rose-500/25 text-rose-200'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 disabled:opacity-60 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
          >
            <Upload className="w-4 h-4" />
            {submitting ? 'Compressing & Submitting...' : 'Submit Film for Review'}
          </button>
        </form>

        {/* Submission Status Tracker */}
        <section className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-white">Your Submissions</h2>
            <span className="text-xs text-slate-400 tabular-nums">{submissions.length} titles</span>
          </div>

          {loading ? (
            <p className="text-xs text-slate-400">Loading submissions...</p>
          ) : submissions.length === 0 ? (
            <div className="p-6 rounded-2xl bg-[#161920] border border-white/10 text-center space-y-2">
              <FilmIcon className="w-6 h-6 text-slate-500 mx-auto" />
              <p className="text-xs text-slate-400">No films submitted yet.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {submissions.map((sub) => (
                <article
                  key={sub.id}
                  className="p-3.5 rounded-2xl bg-[#161920] border border-white/10 flex gap-3"
                >
                  <div className="w-16 aspect-[3/4] rounded-lg overflow-hidden bg-[#0F1115] shrink-0">
                    <FilmPosterArtwork
                      title={sub.title}
                      posterUrl={sub.posterUrl}
                      theme={sub.posterTheme}
                      genre={sub.genre}
                    />
                  </div>
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-display text-sm font-bold text-white truncate">{sub.title}</h3>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                          sub.status === 'approved'
                            ? 'text-teal-400'
                            : sub.status === 'rejected'
                            ? 'text-rose-400'
                            : 'text-amber-300'
                        }`}
                      >
                        {sub.status === 'approved' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : sub.status === 'rejected' ? (
                          <XCircle className="w-3.5 h-3.5" />
                        ) : (
                          <Clock className="w-3.5 h-3.5" />
                        )}
                        {sub.status === 'approved'
                          ? 'Approved'
                          : sub.status === 'rejected'
                          ? 'Rejected'
                          : 'Pending Review'}
                      </span>
                    </div>

                    <p className="text-[11px] text-slate-400 truncate">
                      {sub.genre} · Free · {sub.salesCount || 0} saves
                    </p>
                    <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                      Vault: {formatBytes(sub.compressionSummary.compressedSizeBytes)} (
                      -{sub.compressionSummary.savingsPercent}%)
                    </p>
                    {sub.status === 'rejected' && sub.rejectionReason && (
                      <p className="text-[11px] text-rose-300">Note: {sub.rejectionReason}</p>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
      )}
    </div>
  );
}
