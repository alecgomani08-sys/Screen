import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  Maximize2,
  Pencil,
  Plus,
  Radio,
  Search,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { apiRequest } from '../api';
import type { AdCampaign, LiveChannel, User } from '../types';
import { ConnectLiveChannelModal } from './ConnectLiveChannelModal';
import { SponsorBanner } from './SponsorBanner';

interface LiveTVViewProps {
  user: User | null;
  channels: LiveChannel[];
  loading: boolean;
  bannerAd: AdCampaign | null;
  initialChannelId?: string | null;
  onChannelsChanged: () => Promise<void>;
  onOpenAuth: () => void;
  onUserUpdated: (user: User, token?: string) => void;
}

function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function LiveTVView({
  user,
  channels,
  loading,
  bannerAd,
  initialChannelId,
  onChannelsChanged,
  onOpenAuth,
  onUserUpdated,
}: LiveTVViewProps) {
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [channelQuery, setChannelQuery] = useState('');
  const [activeChannelId, setActiveChannelId] = useState<string | null>(initialChannelId || null);
  const [isMuted, setIsMuted] = useState(true);
  const [connectOpen, setConnectOpen] = useState(false);
  const [editingChannel, setEditingChannel] = useState<LiveChannel | null>(null);
  const [streamWarning, setStreamWarning] = useState<string | null>(null);

  // Ad break state when switching to an ad-supported live channel
  const [activeAd, setActiveAd] = useState<AdCampaign | null>(null);
  const [adSecondsLeft, setAdSecondsLeft] = useState(0);
  const [adElapsed, setAdElapsed] = useState(0);
  const [adPlayedForChannel, setAdPlayedForChannel] = useState<Record<string, boolean>>({});
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const adVideoRef = useRef<HTMLVideoElement | null>(null);
  const hasSyncedOffsetRef = useRef<string | null>(null);

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const ch of channels) set.add(ch.category);
    return Array.from(set);
  }, [channels]);

  const filteredChannels = useMemo(() => {
    const q = channelQuery.trim().toLowerCase();
    return channels.filter((c) => {
      if (selectedCategory !== 'All' && c.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.nowPlayingTitle.toLowerCase().includes(q) ||
        String(c.channelNumber).includes(q) ||
        c.category.toLowerCase().includes(q)
      );
    });
  }, [channels, selectedCategory, channelQuery]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) || channels[0] || null,
    [channels, activeChannelId]
  );

  const suggestedChannelNumber = useMemo(() => {
    const maxNum = channels.reduce((m, c) => Math.max(m, c.channelNumber), 100);
    return maxNum + 1;
  }, [channels]);

  const canEditChannel = (ch: LiveChannel | null) =>
    Boolean(ch && user && (user.role === 'admin' || (ch.ownerUserId && ch.ownerUserId === user.id)));

  useEffect(() => {
    if (initialChannelId && channels.some((c) => c.id === initialChannelId)) {
      setActiveChannelId(initialChannelId);
      hasSyncedOffsetRef.current = null;
    } else if (!activeChannelId && channels.length > 0) {
      setActiveChannelId(channels[0].id);
    }
  }, [channels, activeChannelId, initialChannelId]);

  const tuneChannel = async (channel: LiveChannel) => {
    setActiveChannelId(channel.id);
    setStreamWarning(null);
    hasSyncedOffsetRef.current = null;
    if (channel.isAdSupported && !adPlayedForChannel[channel.id]) {
      try {
        const res = await apiRequest<{ ad: AdCampaign | null }>('/api/ads/serve?placement=preroll');
        if (res.ad && res.ad.videoUrl) {
          setActiveAd(res.ad);
          setAdSecondsLeft(res.ad.durationSeconds || 8);
          setAdElapsed(0);
          setAdPlayedForChannel((prev) => ({ ...prev, [channel.id]: true }));
          void apiRequest(`/api/ads/${encodeURIComponent(res.ad.id)}/impression`, {
            method: 'POST',
            body: JSON.stringify({ surface: 'live_tv_preroll', targetId: channel.id, completed: false }),
          }).catch(() => {});
          return;
        }
      } catch {
        // Proceed straight to live broadcast if ad service is unavailable
      }
    }
    setActiveAd(null);
  };

  useEffect(() => {
    if (!activeAd) return;
    const timer = window.setInterval(() => {
      setAdElapsed((prev) => prev + 1);
      setAdSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          setActiveAd(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeAd]);

  const skipAd = () => {
    setActiveAd(null);
    setAdSecondsLeft(0);
  };

  const toggleMute = () => {
    const next = !isMuted;
    setIsMuted(next);
    if (videoRef.current) videoRef.current.muted = next;
    if (adVideoRef.current) adVideoRef.current.muted = next;
  };

  const handleFullscreen = () => {
    const vid = videoRef.current;
    if (vid && vid.requestFullscreen) {
      void vid.requestFullscreen().catch(() => {});
    }
  };

  if (loading && channels.length === 0) {
    return <div className="py-16 text-center text-xs text-slate-400">Loading live TV channels...</div>;
  }

  const canSkip = activeAd ? adElapsed >= activeAd.skipAfterSeconds : false;

  return (
    <div className="space-y-5 pb-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-white">Live TV</h1>
          <p className="text-xs text-slate-400">
            Free ad-supported broadcast channels. Upload your own MP4/WebM loop or connect live streams — add as many channels as you want.
          </p>
        </div>

        <button
          onClick={() => {
            setEditingChannel(null);
            setConnectOpen(true);
          }}
          className="min-h-[42px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
        >
          <Plus className="w-4 h-4" />
          Connect / Upload Live TV
        </button>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {categories.map((cat) => (
          <button
            key={cat}
            onClick={() => setSelectedCategory(cat)}
            className={`min-h-[36px] px-3 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              selectedCategory === cat
                ? 'bg-teal-500 text-slate-950 font-bold'
                : 'bg-[#161920] text-slate-300 hover:text-white border border-white/10'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Main Live Stage + Channel Switcher Guide */}
      {activeChannel && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Widescreen Live Broadcast Player */}
          <div className="lg:col-span-8 space-y-3">
            <div className="relative aspect-video w-full rounded-2xl overflow-hidden bg-[#07080A] border border-white/10 shadow-xl">
              {activeAd && activeAd.videoUrl ? (
                <>
                  <video
                    ref={adVideoRef}
                    src={activeAd.videoUrl}
                    autoPlay
                    playsInline
                    muted={isMuted}
                    onEnded={() => setActiveAd(null)}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/50 pointer-events-none" />
                  <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
                    <div className="px-2.5 py-1 rounded-md bg-amber-500 text-slate-950 text-[11px] font-bold">
                      Ad · {activeAd.sponsorName} · {adSecondsLeft}s
                    </div>
                    <button
                      onClick={toggleMute}
                      className="min-h-[36px] min-w-[36px] rounded-lg bg-black/60 text-white flex items-center justify-center"
                      aria-label={isMuted ? 'Unmute ad' : 'Mute ad'}
                    >
                      {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                    </button>
                  </div>
                  <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-end justify-between gap-3">
                    <div className="max-w-md space-y-1">
                      <p className="text-sm font-display font-bold text-white">{activeAd.headline}</p>
                      <p className="text-xs text-slate-200 line-clamp-2">{activeAd.description}</p>
                      {isSafeExternalUrl(activeAd.ctaUrl) && (
                        <a
                          href={activeAd.ctaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-300 hover:text-teal-200"
                        >
                          {activeAd.ctaLabel}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    <button
                      onClick={skipAd}
                      disabled={!canSkip}
                      className={`min-h-[40px] px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                        canSkip
                          ? 'bg-white text-slate-950 hover:bg-teal-300'
                          : 'bg-black/70 text-slate-300 border border-white/20 cursor-not-allowed'
                      }`}
                    >
                      {canSkip ? (
                        <>
                          Skip Ad
                          <SkipForward className="w-3.5 h-3.5" />
                        </>
                      ) : (
                        `Skip in ${Math.max(1, activeAd.skipAfterSeconds - adElapsed)}s`
                      )}
                    </button>
                  </div>
                </>
              ) : activeChannel.sourceType === 'embed' && activeChannel.embedUrl ? (
                <iframe
                  key={activeChannel.id}
                  src={activeChannel.embedUrl}
                  title={`${activeChannel.name} live broadcast`}
                  allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                  className="w-full h-full border-0 bg-black"
                />
              ) : (
                <>
                  <video
                    ref={videoRef}
                    key={`${activeChannel.id}:${activeChannel.streamUrl}`}
                    src={activeChannel.streamUrl}
                    autoPlay
                    loop={activeChannel.sourceType === 'upload'}
                    playsInline
                    muted={isMuted}
                    onLoadedMetadata={(e) => {
                      setStreamWarning(null);
                      const vid = e.currentTarget;
                      if (
                        activeChannel.sourceType === 'upload' &&
                        hasSyncedOffsetRef.current !== activeChannel.id &&
                        Number.isFinite(vid.duration) &&
                        vid.duration > 1
                      ) {
                        const offset = (Math.floor(Date.now() / 1000) % Math.floor(vid.duration)) || 0;
                        vid.currentTime = offset;
                        hasSyncedOffsetRef.current = activeChannel.id;
                      }
                    }}
                    onError={() => {
                      const isHls = activeChannel.streamUrl.toLowerCase().includes('.m3u8');
                      setStreamWarning(
                        isHls
                          ? 'This HLS (.m3u8) stream could not play in this browser. Try Safari/iOS/Android Chrome, or connect a direct MP4/WebM or YouTube Live link.'
                          : 'This stream URL could not load (check CORS or URL availability).'
                      );
                    }}
                    className="w-full h-full object-cover"
                  />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/35" />

                  <div className="absolute top-3 left-3 flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-600 text-white text-[11px] font-bold">
                      <Radio className="w-3.5 h-3.5" />
                      LIVE
                    </span>
                    <span className="px-2.5 py-1 rounded-md bg-black/65 text-[11px] font-mono text-white">
                      CH {activeChannel.channelNumber} · {activeChannel.name}
                    </span>
                  </div>

                  {streamWarning && (
                    <div className="absolute inset-x-4 top-14 p-3 rounded-xl bg-black/85 border border-amber-500/40 text-xs text-amber-200">
                      {streamWarning}
                    </div>
                  )}

                  <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-3">
                    <button
                      onClick={toggleMute}
                      className="min-h-[40px] min-w-[40px] rounded-xl bg-black/65 hover:bg-black/85 text-white flex items-center justify-center"
                      aria-label={isMuted ? 'Unmute channel' : 'Mute channel'}
                    >
                      {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                    </button>
                    <button
                      onClick={handleFullscreen}
                      className="min-h-[40px] min-w-[40px] rounded-xl bg-black/65 hover:bg-black/85 text-white flex items-center justify-center"
                      aria-label="Fullscreen live TV"
                    >
                      <Maximize2 className="w-4 h-4" />
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Active Program Details */}
            <div className="p-4 rounded-2xl bg-[#161920] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <p className="text-[11px] font-medium text-teal-400">
                  On Now · CH {activeChannel.channelNumber} · {activeChannel.category}
                  {activeChannel.sourceType === 'embed'
                    ? ' · Live Embed'
                    : activeChannel.sourceType === 'url'
                    ? ' · Connected Stream'
                    : ' · Broadcast Loop'}
                  {activeChannel.isAdSupported ? ' · Free with Ads' : ' · Ad-Free'}
                </p>
                <h2 className="font-display text-base sm:text-lg font-bold text-white truncate">
                  {activeChannel.nowPlayingTitle}
                </h2>
                <p className="text-xs text-slate-300">{activeChannel.nowPlayingDesc}</p>
              </div>
              <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0 border-t sm:border-t-0 pt-2 sm:pt-0 border-white/10">
                <div className="sm:text-right">
                  <p className="text-[11px] text-slate-400">{activeChannel.upNextTime}</p>
                  <p className="text-xs font-semibold text-white">{activeChannel.upNextTitle}</p>
                </div>
                {canEditChannel(activeChannel) && (
                  <button
                    onClick={() => {
                      setEditingChannel(activeChannel);
                      setConnectOpen(true);
                    }}
                    className="min-h-[34px] px-2.5 rounded-lg bg-white/8 hover:bg-white/15 text-slate-200 text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
                  >
                    <Pencil className="w-3 h-3" />
                    Replace Source
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Channel Guide List */}
          <aside className="lg:col-span-4 rounded-2xl bg-[#161920] border border-white/10 overflow-hidden">
            <div className="px-4 py-3 border-b border-white/10 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-sm font-bold text-white">Channel Guide</h2>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {filteredChannels.length} live
                </span>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={channelQuery}
                  onChange={(e) => setChannelQuery(e.target.value)}
                  placeholder="Find channel # or name..."
                  aria-label="Filter live channels"
                  className="w-full min-h-[36px] pl-8 pr-3 rounded-lg bg-[#0F1115] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-400"
                />
              </div>
            </div>
            <div className="divide-y divide-white/8 max-h-[460px] overflow-y-auto">
              {filteredChannels.length === 0 ? (
                <p className="p-4 text-xs text-slate-400 text-center">No channels match your filter.</p>
              ) : (
                filteredChannels.map((ch) => {
                  const isSelected = activeChannel.id === ch.id;
                  return (
                    <button
                      key={ch.id}
                      onClick={() => void tuneChannel(ch)}
                      className={`w-full text-left p-3.5 transition-colors flex items-start gap-3 ${
                        isSelected ? 'bg-teal-500/12' : 'hover:bg-white/5'
                      }`}
                    >
                      <span
                        className={`font-mono text-xs font-bold tabular-nums w-9 pt-0.5 shrink-0 ${
                          isSelected ? 'text-teal-400' : 'text-slate-400'
                        }`}
                      >
                        {ch.channelNumber}
                      </span>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-white truncate">{ch.name}</span>
                          <span className="text-[10px] text-slate-400 whitespace-nowrap shrink-0">
                            {ch.category}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-300 truncate">{ch.nowPlayingTitle}</p>
                        <p className="text-[10px] text-slate-500 truncate">
                          {ch.upNextTime}: {ch.upNextTitle}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Inline Sponsor Banner */}
      <SponsorBanner ad={bannerAd} surface="live_tv_guide" />

      {connectOpen && (
        <ConnectLiveChannelModal
          user={user}
          editingChannel={editingChannel}
          suggestedChannelNumber={suggestedChannelNumber}
          onClose={() => {
            setConnectOpen(false);
            setEditingChannel(null);
          }}
          onSaved={async (savedChannel) => {
            await onChannelsChanged();
            setActiveChannelId(savedChannel.id);
          }}
          onOpenAuth={onOpenAuth}
          onUserUpdated={onUserUpdated}
        />
      )}
    </div>
  );
}
