import { useEffect, useState } from 'react';
import {
  CalendarClock,
  Check,
  Download,
  Megaphone,
  Pencil,
  Plus,
  Radio,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, formatBytes, getAuthToken } from '../api';
import type { AdminOverview, AdPlacement, LiveChannel, User, UserRole } from '../types';
import { ChannelScheduleModal } from './ChannelScheduleModal';
import { ConnectLiveChannelModal } from './ConnectLiveChannelModal';
import { MediaManagerView } from './MediaManagerView';

interface AdminViewProps {
  user: User | null;
  onCatalogChanged: () => Promise<void>;
  onGoToSettings: () => void;
  onUserUpdated: (user: User, token?: string) => void;
}

export function AdminView({ user, onCatalogChanged, onGoToSettings, onUserUpdated }: AdminViewProps) {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<'films' | 'channels' | 'media' | 'ads' | 'users' | 'categories'>('films');
  const [rejectionNote, setRejectionNote] = useState<Record<string, string>>({});
  const [distributorRejectNote, setDistributorRejectNote] = useState<Record<string, string>>({});
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryDesc, setNewCategoryDesc] = useState('');
  const [channelModalOpen, setChannelModalOpen] = useState(false);
  const [editingChannel, setEditingChannel] = useState<LiveChannel | null>(null);
  const [scheduleChannelId, setScheduleChannelId] = useState<string | null>(null);
  const [newAd, setNewAd] = useState({
    sponsorName: '',
    headline: '',
    description: '',
    ctaLabel: 'Learn More',
    ctaUrl: 'https://screenit.tv',
    placement: 'preroll' as AdPlacement,
    skipAfterSeconds: '5',
  });
  const [exportingZip, setExportingZip] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadOverview = async () => {
    if (user?.role !== 'admin') return;
    setLoading(true);
    try {
      const data = await apiRequest<AdminOverview>('/api/admin/overview');
      setOverview(data);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to load admin console.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, [user?.id, user?.role]);

  if (!user || user.role !== 'admin') {
    return (
      <div className="p-6 rounded-2xl bg-[#161920] border border-white/10 text-center space-y-3 max-w-md mx-auto mt-4">
        <ShieldAlert className="w-7 h-7 text-amber-300 mx-auto" />
        <h1 className="font-display text-lg font-bold text-white">Administrator Access Required</h1>
        <p className="text-xs text-slate-400">
          Administrative controls are protected. Sign in via Settings → Platform Administration to access this console.
        </p>
        <button
          onClick={onGoToSettings}
          className="min-h-[44px] px-5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs"
        >
          Go to Settings
        </button>
      </div>
    );
  }

  const handleReviewFilm = async (
    filmId: string,
    payload: {
      status: 'approved' | 'rejected' | 'pending';
      rejectionReason?: string;
      isFeaturedBanner?: boolean;
      isPopularTrailer?: boolean;
      isComedyPick?: boolean;
    }
  ) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/films/${encodeURIComponent(filmId)}/review`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      await loadOverview();
      await onCatalogChanged();
      setFeedback('Film listing updated.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const handleDeleteFilm = async (filmId: string) => {
    setFeedback(null);
    try {
      const res = await apiRequest<{ message?: string }>(`/api/admin/films/${encodeURIComponent(filmId)}`, {
        method: 'DELETE',
      });
      await loadOverview();
      await onCatalogChanged();
      setFeedback(res.message || 'Film listing removed.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleUpdateUser = async (userId: string, role: UserRole, isActive: boolean) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ role, isActive }),
      });
      await loadOverview();
      setFeedback('User account updated.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'User update failed.');
    }
  };

  const handleReviewDistributor = async (userId: string, decision: 'approve' | 'reject') => {
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/users/${encodeURIComponent(userId)}/distributor-review`, {
        method: 'PATCH',
        body: JSON.stringify({
          decision,
          rejectionReason: decision === 'reject' ? (distributorRejectNote[userId] || '').trim() : undefined,
        }),
      });
      setDistributorRejectNote((prev) => {
        const next = { ...prev };
        delete next[userId];
        return next;
      });
      await loadOverview();
      setFeedback(
        decision === 'approve'
          ? 'Distributor application approved.'
          : 'Distributor application declined.'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Review failed.');
    }
  };

  const pendingDistributorsCount = (overview?.users || []).filter(
    (u) => u.distributor_status === 'pending'
  ).length;

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/admin/categories', {
        method: 'POST',
        body: JSON.stringify({ name: newCategoryName, description: newCategoryDesc }),
      });
      setNewCategoryName('');
      setNewCategoryDesc('');
      await loadOverview();
      await onCatalogChanged();
      setFeedback('Category added.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not add category.');
    }
  };

  const handleDeleteCategory = async (id: string) => {
    try {
      await apiRequest(`/api/admin/categories/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await loadOverview();
      await onCatalogChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not delete category.');
    }
  };

  const handleToggleChannel = async (id: string, payload: { isActive?: boolean; isAdSupported?: boolean }) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/channels/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      await loadOverview();
      await onCatalogChanged();
      setFeedback('Channel updated.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not update channel.');
    }
  };

  const handleDeleteChannel = async (id: string) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/channels/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await loadOverview();
      await onCatalogChanged();
      setFeedback('Channel removed.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not delete channel.');
    }
  };

  const SAMPLE_CHANNEL_IDS = new Set([
    'ch_screenit_cinema',
    'ch_pulse_news',
    'ch_arena_sports',
    'ch_comedy_central_indie',
    'ch_atlas_docs',
    'ch_soundstage_live',
  ]);
  const hasSampleChannels = (overview?.channels || []).some((ch) => SAMPLE_CHANNEL_IDS.has(ch.id));

  const handleRemoveSampleChannels = async () => {
    setFeedback(null);
    try {
      const res = await apiRequest<{ removed: number }>('/api/admin/channels-samples', {
        method: 'DELETE',
      });
      await loadOverview();
      await onCatalogChanged();
      setFeedback(
        res.removed > 0
          ? `Removed ${res.removed} sample channel${res.removed === 1 ? '' : 's'}. They will not return on restart.`
          : 'No sample channels left to remove.'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not remove sample channels.');
    }
  };

  const handleAddAd = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiRequest('/api/admin/ads', {
        method: 'POST',
        body: JSON.stringify({
          sponsorName: newAd.sponsorName,
          headline: newAd.headline,
          description: newAd.description,
          ctaLabel: newAd.ctaLabel,
          ctaUrl: newAd.ctaUrl,
          placement: newAd.placement,
          skipAfterSeconds: Number.parseInt(newAd.skipAfterSeconds, 10) || 5,
        }),
      });
      setNewAd({
        sponsorName: '',
        headline: '',
        description: '',
        ctaLabel: 'Learn More',
        ctaUrl: 'https://screenit.tv',
        placement: 'preroll',
        skipAfterSeconds: '5',
      });
      await loadOverview();
      await onCatalogChanged();
      setFeedback('Ad campaign created.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not create ad campaign.');
    }
  };

  const handleToggleAd = async (id: string, isActive: boolean) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/ads/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      });
      await loadOverview();
      await onCatalogChanged();
      setFeedback(isActive ? 'Ad campaign resumed.' : 'Ad campaign paused.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not update ad campaign.');
    }
  };

  const handleDeleteAd = async (id: string) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/admin/ads/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await loadOverview();
      await onCatalogChanged();
      setFeedback('Ad campaign deleted.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not delete ad campaign.');
    }
  };

  const handleExportZip = async () => {
    setExportingZip(true);
    setFeedback(null);
    try {
      const token = getAuthToken();
      const res = await fetch('/api/admin/export-zip', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        throw new Error('Could not download project archive.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'screenit-app.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setFeedback('screenit-app.zip download started.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setExportingZip(false);
    }
  };

  return (
    <div className="space-y-5 pb-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-xs text-teal-400 font-medium">Protected Console</p>
          <h1 className="font-display text-lg sm:text-xl font-bold text-white">screenit Administration</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {overview && (
            <div className="flex items-center gap-3 text-xs font-mono text-slate-300 bg-[#161920] px-3 py-2 rounded-xl border border-white/10 tabular-nums">
              <span>{overview.films.length} Films</span>
              <span>·</span>
              <span>{overview.channels?.length || 0} TV</span>
              <span>·</span>
              <span>{overview.ads?.length || 0} Ads</span>
              <span>·</span>
              <span>Vault: {formatBytes(overview.storageStats.total_compressed_bytes)}</span>
            </div>
          )}
          <button
            onClick={handleExportZip}
            disabled={exportingZip}
            className="min-h-[38px] px-3.5 rounded-xl bg-teal-500 hover:bg-teal-400 disabled:opacity-60 text-slate-950 font-bold text-xs flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            {exportingZip ? 'Packaging...' : 'Download App (.zip)'}
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 rounded-xl bg-[#161920] border border-white/10 overflow-x-auto no-scrollbar w-fit max-w-full">
        {(
          [
            ['films', 'Movies'],
            ['channels', 'Live TV'],
            ['media', 'Media Manager'],
            ['ads', 'Ad Campaigns'],
            [
              'users',
              pendingDistributorsCount > 0
                ? `Users (${pendingDistributorsCount})`
                : 'Users',
            ],
            ['categories', 'Categories'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
              tab === key ? 'bg-teal-500 text-slate-950' : 'text-slate-300 hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {feedback && (
        <div className="p-3 rounded-xl bg-teal-500/10 border border-teal-500/25 text-xs text-teal-200">
          {feedback}
        </div>
      )}

      {loading || !overview ? (
        <p className="text-xs text-slate-400">Loading administrator overview...</p>
      ) : tab === 'films' ? (
        <div className="space-y-3">
          {overview.films.map((film) => (
            <article
              key={film.id}
              className="p-4 rounded-2xl bg-[#161920] border border-white/10 space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-display text-sm sm:text-base font-bold text-white">{film.title}</h2>
                    <span
                      className={`text-[11px] font-semibold capitalize ${
                        film.status === 'approved'
                          ? 'text-teal-400'
                          : film.status === 'rejected'
                          ? 'text-rose-400'
                          : 'text-amber-300'
                      }`}
                    >
                      · {film.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {film.distributorName} · {film.genre} · Free · Vault{' '}
                    {formatBytes(film.compressionSummary.compressedSizeBytes)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    onClick={() =>
                      handleReviewFilm(film.id, {
                        status: 'approved',
                      })
                    }
                    className="min-h-[36px] px-3 rounded-lg bg-teal-500 hover:bg-teal-400 text-slate-950 text-xs font-bold flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Approve
                  </button>
                  <button
                    onClick={() =>
                      handleReviewFilm(film.id, {
                        status: 'rejected',
                        rejectionReason: rejectionNote[film.id] || 'Does not meet current curation guidelines.',
                      })
                    }
                    className="min-h-[36px] px-3 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 text-xs font-semibold flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" />
                    Reject
                  </button>
                  <button
                    onClick={() => handleDeleteFilm(film.id)}
                    aria-label={`Remove ${film.title}`}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-white/8 hover:bg-white/15 text-slate-300"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/8 text-[11px]">
                <button
                  onClick={() =>
                    handleReviewFilm(film.id, {
                      status: film.status,
                      isFeaturedBanner: !film.isFeaturedBanner,
                    })
                  }
                  className={`min-h-[32px] px-2.5 rounded-lg border ${
                    film.isFeaturedBanner
                      ? 'bg-teal-500/15 border-teal-400 text-teal-300'
                      : 'bg-[#0F1115] border-white/10 text-slate-400'
                  }`}
                >
                  Featured Banner
                </button>
                <button
                  onClick={() =>
                    handleReviewFilm(film.id, {
                      status: film.status,
                      isPopularTrailer: !film.isPopularTrailer,
                    })
                  }
                  className={`min-h-[32px] px-2.5 rounded-lg border ${
                    film.isPopularTrailer
                      ? 'bg-teal-500/15 border-teal-400 text-teal-300'
                      : 'bg-[#0F1115] border-white/10 text-slate-400'
                  }`}
                >
                  Popular Trailers
                </button>
                <button
                  onClick={() =>
                    handleReviewFilm(film.id, {
                      status: film.status,
                      isComedyPick: !film.isComedyPick,
                    })
                  }
                  className={`min-h-[32px] px-2.5 rounded-lg border ${
                    film.isComedyPick
                      ? 'bg-teal-500/15 border-teal-400 text-teal-300'
                      : 'bg-[#0F1115] border-white/10 text-slate-400'
                  }`}
                >
                  Comedy Picks
                </button>

                <input
                  type="text"
                  value={rejectionNote[film.id] ?? film.rejectionReason}
                  onChange={(e) => setRejectionNote((prev) => ({ ...prev, [film.id]: e.target.value }))}
                  placeholder="Optional review note..."
                  className="flex-1 min-w-[180px] min-h-[32px] px-2.5 rounded-lg bg-[#0F1115] border border-white/10 text-xs text-white"
                />
              </div>
            </article>
          ))}
        </div>
      ) : tab === 'channels' ? (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-[#161920] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm sm:text-base font-bold text-white">
                Live TV Channels ({overview.channels?.length || 0})
              </h2>
              <p className="text-xs text-slate-400">
                Upload MP4/WebM broadcast loops, paste direct .m3u8 / MP4 stream URLs, or embed YouTube Live & Vimeo channels. Add as many channels as you want.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {hasSampleChannels && (
                <button
                  onClick={() => void handleRemoveSampleChannels()}
                  className="min-h-[42px] px-3.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 font-semibold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove Sample Channels
                </button>
              )}
              <button
                onClick={() => {
                  setEditingChannel(null);
                  setChannelModalOpen(true);
                }}
                className="min-h-[42px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Radio className="w-4 h-4" />
                Add / Upload Live Channel
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-[#161920] border border-white/10 divide-y divide-white/8">
            {(overview.channels || []).length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-400">
                No channels yet. Click &ldquo;Add / Upload Live Channel&rdquo; above to add your own.
              </p>
            ) : (
              (overview.channels || []).map((ch) => (
              <div key={ch.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white truncate">
                    <span className="font-mono text-teal-400 mr-2">CH {ch.channelNumber}</span>
                    {ch.name}
                    <span className="text-slate-400 font-normal"> · {ch.category}</span>
                  </p>
                  <p className="text-[11px] text-slate-400 truncate mt-0.5">
                    {ch.sourceType === 'embed'
                      ? 'Live Embed'
                      : ch.sourceType === 'url'
                      ? 'Stream URL'
                      : 'Uploaded Video'}{' '}
                    · On Now: {ch.nowPlayingTitle} · {ch.isAdSupported ? 'Ad-Supported' : 'Ad-Free'} ·{' '}
                    {ch.isActive ? 'Live' : 'Offline'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    onClick={() => setScheduleChannelId(ch.id)}
                    className="min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold bg-white/10 hover:bg-white/15 text-white flex items-center gap-1"
                  >
                    <CalendarClock className="w-3 h-3 text-teal-400" />
                    Schedule
                  </button>
                  <button
                    onClick={() => {
                      setEditingChannel(ch);
                      setChannelModalOpen(true);
                    }}
                    className="min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold bg-white/10 hover:bg-white/15 text-white flex items-center gap-1"
                  >
                    <Pencil className="w-3 h-3" />
                    Source
                  </button>
                  <button
                    onClick={() => handleToggleChannel(ch.id, { isAdSupported: !ch.isAdSupported })}
                    className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold border ${
                      ch.isAdSupported
                        ? 'bg-amber-500/15 border-amber-500/30 text-amber-200'
                        : 'bg-[#0F1115] border-white/10 text-slate-400'
                    }`}
                  >
                    {ch.isAdSupported ? 'Ads On' : 'Ads Off'}
                  </button>
                  <button
                    onClick={() => handleToggleChannel(ch.id, { isActive: !ch.isActive })}
                    className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold ${
                      ch.isActive
                        ? 'bg-teal-500/15 text-teal-300 border border-teal-500/30'
                        : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {ch.isActive ? 'Active' : 'Paused'}
                  </button>
                  <button
                    onClick={() => handleDeleteChannel(ch.id)}
                    aria-label={`Delete channel ${ch.name}`}
                    className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg bg-white/8 hover:bg-rose-500/20 text-slate-300 hover:text-rose-200"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              ))
            )}
          </div>

          {scheduleChannelId && (() => {
            const target = (overview.channels || []).find((c) => c.id === scheduleChannelId);
            if (!target) return null;
            return (
              <ChannelScheduleModal
                channel={target}
                canEdit={true}
                now={new Date()}
                onClose={() => setScheduleChannelId(null)}
                onScheduleChanged={async () => {
                  await loadOverview();
                  await onCatalogChanged();
                }}
              />
            );
          })()}

          {channelModalOpen && (
            <ConnectLiveChannelModal
              user={user}
              editingChannel={editingChannel}
              suggestedChannelNumber={
                (overview.channels || []).reduce((m, c) => Math.max(m, c.channelNumber), 100) + 1
              }
              onClose={() => {
                setChannelModalOpen(false);
                setEditingChannel(null);
              }}
              onSaved={async () => {
                await loadOverview();
                await onCatalogChanged();
                setFeedback(editingChannel ? 'Live channel source updated.' : 'Live channel added.');
              }}
              onOpenAuth={onGoToSettings}
              onUserUpdated={onUserUpdated}
            />
          )}
        </div>
      ) : tab === 'media' ? (
        <MediaManagerView
          user={user}
          channels={overview.channels || []}
          onChannelsChanged={async () => {
            await loadOverview();
            await onCatalogChanged();
          }}
        />
      ) : tab === 'ads' ? (
        <div className="space-y-4">
          <form
            onSubmit={handleAddAd}
            className="p-4 rounded-2xl bg-[#161920] border border-white/10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5"
          >
            <input
              type="text"
              required
              value={newAd.sponsorName}
              onChange={(e) => setNewAd((p) => ({ ...p, sponsorName: e.target.value }))}
              placeholder="Sponsor name"
              className="min-h-[40px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white lg:col-span-2"
            />
            <input
              type="text"
              required
              value={newAd.headline}
              onChange={(e) => setNewAd((p) => ({ ...p, headline: e.target.value }))}
              placeholder="Ad headline"
              className="min-h-[40px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white lg:col-span-2"
            />
            <select
              value={newAd.placement}
              onChange={(e) => setNewAd((p) => ({ ...p, placement: e.target.value as AdPlacement }))}
              aria-label="Ad placement"
              className="min-h-[40px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
            >
              <option value="preroll">Pre-roll Video</option>
              <option value="midroll">Mid-roll Video</option>
              <option value="banner">Inline Banner</option>
            </select>
            <input
              type="number"
              min={0}
              max={15}
              value={newAd.skipAfterSeconds}
              onChange={(e) => setNewAd((p) => ({ ...p, skipAfterSeconds: e.target.value }))}
              placeholder="Skip (s)"
              aria-label="Skip after seconds"
              className="min-h-[40px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
            />
            <input
              type="text"
              value={newAd.description}
              onChange={(e) => setNewAd((p) => ({ ...p, description: e.target.value }))}
              placeholder="Short ad copy"
              className="min-h-[40px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white lg:col-span-2"
            />
            <input
              type="url"
              value={newAd.ctaUrl}
              onChange={(e) => setNewAd((p) => ({ ...p, ctaUrl: e.target.value }))}
              placeholder="https://sponsor-url.com"
              className="min-h-[40px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white lg:col-span-2"
            />
            <input
              type="text"
              value={newAd.ctaLabel}
              onChange={(e) => setNewAd((p) => ({ ...p, ctaLabel: e.target.value }))}
              placeholder="CTA label"
              className="min-h-[40px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
            />
            <button
              type="submit"
              className="min-h-[40px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Megaphone className="w-4 h-4" />
              Create Ad
            </button>
          </form>

          <div className="rounded-2xl bg-[#161920] border border-white/10 divide-y divide-white/8">
            {(overview.ads || []).map((ad) => (
              <div key={ad.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-white truncate">
                    {ad.sponsorName} — {ad.headline}
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5 font-mono tabular-nums">
                    {ad.placement.toUpperCase()} · {ad.impressionsCount} impressions · Skip {ad.skipAfterSeconds}s
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => handleToggleAd(ad.id, !ad.isActive)}
                    className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold ${
                      ad.isActive
                        ? 'bg-teal-500/15 text-teal-300 border border-teal-500/30'
                        : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {ad.isActive ? 'Active' : 'Paused'}
                  </button>
                  <button
                    onClick={() => handleDeleteAd(ad.id)}
                    aria-label={`Delete ad ${ad.headline}`}
                    className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg bg-white/8 hover:bg-rose-500/20 text-slate-300 hover:text-rose-200"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : tab === 'users' ? (
        <div className="rounded-2xl bg-[#161920] border border-white/10 divide-y divide-white/8">
          {overview.users.map((u) => {
            const isPendingDistributor = u.distributor_status === 'pending';
            return (
              <div key={u.id} className="p-3.5 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">
                      {u.display_name} <span className="text-slate-400 font-normal">· {u.email}</span>
                    </p>
                    <p className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                      {u.is_active === 1 ? 'Active' : 'Suspended'}
                      {u.company_name ? ` · ${u.company_name}` : ''}
                      {isPendingDistributor
                        ? ' · Distributor Pending'
                        : u.distributor_status === 'rejected'
                        ? ' · Distributor Declined'
                        : u.role === 'distributor'
                        ? ' · Approved Distributor'
                        : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={u.role}
                      onChange={(e) => handleUpdateUser(u.id, e.target.value as UserRole, u.is_active === 1)}
                      aria-label={`Role for ${u.email}`}
                      className="min-h-[36px] px-2.5 rounded-lg bg-[#0F1115] border border-white/10 text-xs text-white"
                    >
                      <option value="viewer">Viewer</option>
                      <option value="distributor">Distributor</option>
                      <option value="admin">Admin</option>
                    </select>
                    <button
                      onClick={() => handleUpdateUser(u.id, u.role, u.is_active !== 1)}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold ${
                        u.is_active === 1
                          ? 'bg-white/10 text-slate-200 hover:bg-rose-500/20 hover:text-rose-200'
                          : 'bg-teal-500 text-slate-950'
                      }`}
                    >
                      {u.is_active === 1 ? 'Suspend' : 'Reactivate'}
                    </button>
                  </div>
                </div>

                {isPendingDistributor && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 space-y-2">
                    <p className="text-[11px] text-amber-100">
                      <span className="font-semibold">Distributor Application:</span>{' '}
                      {u.distributor_request_note || 'No additional note provided.'}
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={distributorRejectNote[u.id] || ''}
                        onChange={(e) =>
                          setDistributorRejectNote((prev) => ({ ...prev, [u.id]: e.target.value }))
                        }
                        placeholder="Optional reason if declining"
                        className="flex-1 min-h-[36px] px-3 rounded-lg bg-[#0F1115] border border-white/10 text-xs text-white"
                      />
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => handleReviewDistributor(u.id, 'approve')}
                          className="min-h-[36px] px-3 rounded-lg bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Approve
                        </button>
                        <button
                          onClick={() => handleReviewDistributor(u.id, 'reject')}
                          className="min-h-[36px] px-3 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold text-xs flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" />
                          Decline
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-4">
          <form onSubmit={handleAddCategory} className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              required
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="New category name (e.g. Animation)"
              className="min-h-[42px] px-3 rounded-xl bg-[#161920] border border-white/10 text-xs text-white sm:w-56"
            />
            <input
              type="text"
              value={newCategoryDesc}
              onChange={(e) => setNewCategoryDesc(e.target.value)}
              placeholder="Short description"
              className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#161920] border border-white/10 text-xs text-white"
            />
            <button
              type="submit"
              className="min-h-[42px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Add Category
            </button>
          </form>

          <div className="rounded-2xl bg-[#161920] border border-white/10 divide-y divide-white/8">
            {overview.categories.map((cat) => (
              <div key={cat.id} className="p-3.5 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-white">{cat.name}</p>
                  <p className="text-[11px] text-slate-400">
                    /{cat.slug} {cat.description ? `· ${cat.description}` : ''}
                  </p>
                </div>
                <button
                  onClick={() => handleDeleteCategory(cat.id)}
                  aria-label={`Delete category ${cat.name}`}
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-white/8 hover:bg-rose-500/20 text-slate-300 hover:text-rose-200"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
