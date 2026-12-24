import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  Pencil,
  Play,
  Plus,
  Radio,
  Search,
} from 'lucide-react';
import type { AdCampaign, LiveChannel, PlayerPreferences, User } from '../types';
import {
  formatDurationLabel,
  formatLocalClock,
  getLocalTimezone,
  resolveChannelSchedule,
} from '../utils/schedule';
import { ChannelScheduleModal } from './ChannelScheduleModal';
import { ConnectLiveChannelModal } from './ConnectLiveChannelModal';
import { LiveTVPlayer } from './LiveTVPlayer';
import { SponsorBanner } from './SponsorBanner';

interface LiveTVViewProps {
  user: User | null;
  channels: LiveChannel[];
  loading: boolean;
  bannerAd: AdCampaign | null;
  initialChannelId?: string | null;
  preferences: PlayerPreferences;
  onPreferencesChange: (next: PlayerPreferences) => void;
  onChannelsChanged: () => Promise<void>;
  onOpenAuth: () => void;
  onUserUpdated: (user: User, token?: string) => void;
  onClearInitialChannel?: () => void;
}

export function LiveTVView({
  user,
  channels,
  loading,
  bannerAd,
  initialChannelId,
  preferences,
  onPreferencesChange,
  onChannelsChanged,
  onOpenAuth,
  onUserUpdated,
  onClearInitialChannel,
}: LiveTVViewProps) {
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [channelQuery, setChannelQuery] = useState('');
  const [playingChannelId, setPlayingChannelId] = useState<string | null>(initialChannelId || null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [editingChannel, setEditingChannel] = useState<LiveChannel | null>(null);
  const [scheduleChannelId, setScheduleChannelId] = useState<string | null>(null);
  const [now, setNow] = useState<Date>(() => new Date());

  // Track whether we pushed a browser history entry for Android Back button navigation
  const pushedHistoryRef = useRef(false);

  // Tick local broadcast clock every 15 seconds so programmes transition automatically
  useEffect(() => {
    const interval = window.setInterval(() => {
      setNow(new Date());
    }, 15000);
    return () => window.clearInterval(interval);
  }, []);

  const canEditChannel = useCallback(
    (ch: LiveChannel | null) =>
      Boolean(
        ch && user && (user.role === 'admin' || (ch.ownerUserId && ch.ownerUserId === user.id))
      ),
    [user]
  );

  // Open a channel in the player and push a history state so Android Back exits cleanly to the guide
  const openChannel = useCallback((channelId: string) => {
    setPlayingChannelId(channelId);
    if (!pushedHistoryRef.current) {
      try {
        window.history.pushState({ screenitLivePlayer: true, channelId }, '', window.location.href);
        pushedHistoryRef.current = true;
      } catch {
        // Ignore history restrictions in sandboxed environments
      }
    }
  }, []);

  const exitPlayer = useCallback(() => {
    setPlayingChannelId(null);
    onClearInitialChannel?.();
    if (pushedHistoryRef.current) {
      pushedHistoryRef.current = false;
      try {
        if (window.history.state && (window.history.state as { screenitLivePlayer?: boolean }).screenitLivePlayer) {
          window.history.back();
        }
      } catch {
        // ignore
      }
    }
  }, [onClearInitialChannel]);

  // Listen to browser/Android hardware back button
  useEffect(() => {
    const onPopState = () => {
      if (pushedHistoryRef.current) {
        pushedHistoryRef.current = false;
        setPlayingChannelId(null);
        onClearInitialChannel?.();
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [onClearInitialChannel]);

  // Sync deep-linked initialChannelId (e.g. from Home "Live TV Now")
  useEffect(() => {
    if (initialChannelId && channels.some((c) => c.id === initialChannelId)) {
      openChannel(initialChannelId);
    }
  }, [initialChannelId, channels, openChannel]);

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const ch of channels) set.add(ch.category);
    return Array.from(set);
  }, [channels]);

  const enrichedChannels = useMemo(
    () =>
      channels.map((channel) => ({
        channel,
        schedule: resolveChannelSchedule(channel, now),
      })),
    [channels, now]
  );

  const filteredChannels = useMemo(() => {
    const q = channelQuery.trim().toLowerCase();
    return enrichedChannels.filter(({ channel, schedule }) => {
      if (selectedCategory !== 'All' && channel.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        channel.name.toLowerCase().includes(q) ||
        channel.category.toLowerCase().includes(q) ||
        String(channel.channelNumber).includes(q) ||
        (schedule.current?.title || channel.nowPlayingTitle).toLowerCase().includes(q) ||
        (schedule.next?.title || channel.upNextTitle).toLowerCase().includes(q)
      );
    });
  }, [enrichedChannels, selectedCategory, channelQuery]);

  const activeChannel = useMemo(
    () => (playingChannelId ? channels.find((c) => c.id === playingChannelId) || null : null),
    [channels, playingChannelId]
  );

  const scheduleChannel = useMemo(
    () => (scheduleChannelId ? channels.find((c) => c.id === scheduleChannelId) || null : null),
    [channels, scheduleChannelId]
  );

  const suggestedChannelNumber = useMemo(() => {
    const maxNum = channels.reduce((m, c) => Math.max(m, c.channelNumber), 100);
    return maxNum + 1;
  }, [channels]);

  const liveCount = useMemo(() => channels.filter((c) => c.hasStream).length, [channels]);

  if (loading && channels.length === 0) {
    return (
      <div className="py-16 text-center text-xs text-slate-400">
        Loading Live TV electronic programme guide...
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-6">
      {/* Immersive Live TV Player Mode */}
      {activeChannel ? (
        <div className="space-y-5">
          <LiveTVPlayer
            channel={activeChannel}
            channels={channels}
            now={now}
            preferences={preferences}
            canEdit={canEditChannel(activeChannel)}
            onExit={exitPlayer}
            onSelectChannel={(next) => openChannel(next.id)}
            onPreferencesChange={onPreferencesChange}
            onEditSource={(ch) => {
              setEditingChannel(ch);
              setConnectOpen(true);
            }}
            onOpenSchedule={(ch) => setScheduleChannelId(ch.id)}
          />

          {/* Compact Quick-Switch Strip beneath player */}
          <section aria-label="Switch live channel" className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-bold text-white">Up Next Across Channels</h2>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                {formatLocalClock(now)} · {getLocalTimezone()}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {enrichedChannels.map(({ channel, schedule }) => {
                const isSelected = channel.id === activeChannel.id;
                const currentTitle = schedule.current?.title || channel.nowPlayingTitle;
                return (
                  <button
                    key={channel.id}
                    onClick={() => openChannel(channel.id)}
                    className={`text-left p-3 rounded-xl border transition-colors flex items-center justify-between gap-3 min-h-[56px] ${
                      isSelected
                        ? 'bg-teal-500/12 border-teal-500/40'
                        : 'bg-[#161920] border-white/8 hover:border-white/20'
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
                        <span className={isSelected ? 'text-teal-400 font-bold' : 'text-slate-400'}>
                          CH {channel.channelNumber}
                        </span>
                        <span className="font-sans font-bold text-white truncate">
                          {channel.name}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300 truncate">{currentTitle}</p>
                    </div>
                    {channel.hasStream ? (
                      <span className="text-[10px] font-bold text-rose-400 shrink-0">
                        {isSelected ? 'ON AIR' : 'LIVE'}
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-500 shrink-0">Off Air</span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      ) : (
        /* Electronic Programme Guide (EPG) Browse Mode */
        <>
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 text-[11px] font-mono text-teal-400 tabular-nums">
                <span>{formatLocalClock(now)}</span>
                <span>· {getLocalTimezone()}</span>
                <span>· {liveCount} live</span>
              </div>
              <h1 className="font-display text-xl sm:text-2xl font-bold text-white">
                Live TV Guide
              </h1>
              <p className="text-xs text-slate-400">
                Select any channel to watch live. Programme schedules update automatically in your local timezone.
              </p>
            </div>

            <button
              onClick={() => {
                setEditingChannel(null);
                setConnectOpen(true);
              }}
              className="min-h-[44px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="w-4 h-4" />
              Connect / Upload Live TV
            </button>
          </div>

          {/* Search + Category Filters */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setSelectedCategory(cat)}
                  className={`min-h-[38px] px-3.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    selectedCategory === cat
                      ? 'bg-teal-500 text-slate-950 font-bold'
                      : 'bg-[#161920] text-slate-300 hover:text-white border border-white/10'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="relative md:w-72 shrink-0">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={channelQuery}
                onChange={(e) => setChannelQuery(e.target.value)}
                placeholder="Search channel #, name, or show..."
                aria-label="Search channels and programmes"
                className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-[#161920] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-400"
              />
            </div>
          </div>

          {/* EPG Channel Rows / Cards */}
          {filteredChannels.length === 0 ? (
            <div className="p-8 rounded-2xl bg-[#161920] border border-white/10 text-center space-y-2">
              <AlertCircle className="w-6 h-6 text-slate-500 mx-auto" />
              <p className="text-sm font-semibold text-white">
                {channels.length === 0 ? 'No Live TV channels yet' : 'No channels match your filter'}
              </p>
              <p className="text-xs text-slate-400">
                {channels.length === 0
                  ? 'Tap "Connect / Upload Live TV" above to add your own live stream or broadcast video.'
                  : 'Try another category or clear your search query.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredChannels.map(({ channel, schedule }) => {
                const current = schedule.current;
                const next = schedule.next;
                const editable = canEditChannel(channel);
                return (
                  <article
                    key={channel.id}
                    className="rounded-2xl bg-[#161920] border border-white/10 hover:border-teal-500/35 transition-colors flex flex-col justify-between overflow-hidden"
                  >
                    <button
                      onClick={() => openChannel(channel.id)}
                      className="text-left p-4 space-y-3 flex-1 w-full group"
                    >
                      {/* Channel Identity Header */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
                            <span className="font-bold text-teal-400">
                              CH {channel.channelNumber}
                            </span>
                            <span className="text-slate-500">·</span>
                            <span className="font-sans text-slate-400 truncate">
                              {channel.category}
                            </span>
                          </div>
                          <h2 className="font-display text-base font-bold text-white truncate mt-0.5 group-hover:text-teal-300 transition-colors">
                            {channel.name}
                          </h2>
                        </div>

                        {channel.hasStream ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold shrink-0">
                            <Radio className="w-3 h-3" />
                            LIVE
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-white/8 text-slate-400 text-[10px] font-semibold shrink-0">
                            Unavailable
                          </span>
                        )}
                      </div>

                      {/* Current Programme & Exact Time Window */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                          <span className="font-semibold text-teal-300">On Now</span>
                          {current && (
                            <span className="font-mono text-slate-300">
                              {current.startTime} – {current.endTime} ·{' '}
                              {formatDurationLabel(current.durationMinutes)}
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-semibold text-white truncate">
                          {current ? current.title : channel.nowPlayingTitle}
                        </p>
                        {current && (
                          <div className="space-y-1">
                            <div className="h-1 w-full rounded-full bg-white/10 overflow-hidden">
                              <div
                                className="h-full bg-teal-400"
                                style={{ width: `${schedule.progressPercent}%` }}
                              />
                            </div>
                            <p className="text-[11px] text-slate-400 tabular-nums">
                              {schedule.remainingMinutes} min remaining
                            </p>
                          </div>
                        )}
                      </div>

                      {/* Next Programme */}
                      <div className="pt-2 border-t border-white/8 flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-400 truncate">
                          Next:{' '}
                          <span className="text-slate-200 font-medium">
                            {next ? `${next.startTime} · ${next.title}` : `${channel.upNextTime} · ${channel.upNextTitle}`}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1 text-teal-400 font-semibold shrink-0">
                          <Play className="w-3 h-3 fill-current" />
                          Watch
                        </span>
                      </div>
                    </button>

                    {/* Compact Action Footer */}
                    <div className="px-4 py-2.5 bg-[#11141B] border-t border-white/6 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-500 truncate">
                        {channel.isAdSupported ? 'Free with ads' : 'Ad-free'}
                        {channel.sourceType === 'embed'
                          ? ' · Live Embed'
                          : channel.sourceType === 'url'
                          ? ' · Stream URL'
                          : ' · Broadcast Loop'}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => setScheduleChannelId(channel.id)}
                          className="min-h-[36px] px-2.5 rounded-lg bg-white/6 hover:bg-white/12 text-slate-200 text-[11px] font-semibold flex items-center gap-1"
                        >
                          <CalendarClock className="w-3.5 h-3.5 text-teal-400" />
                          Schedule
                        </button>
                        {editable && (
                          <button
                            onClick={() => {
                              setEditingChannel(channel);
                              setConnectOpen(true);
                            }}
                            className="min-h-[36px] px-2.5 rounded-lg bg-white/6 hover:bg-white/12 text-slate-200 text-[11px] font-semibold flex items-center gap-1"
                          >
                            <Pencil className="w-3 h-3 text-teal-400" />
                            Source
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Inline Sponsor Banner */}
      <SponsorBanner ad={bannerAd} surface="live_tv_guide" />

      {scheduleChannel && (
        <ChannelScheduleModal
          channel={scheduleChannel}
          canEdit={canEditChannel(scheduleChannel)}
          now={now}
          onClose={() => setScheduleChannelId(null)}
          onScheduleChanged={onChannelsChanged}
        />
      )}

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
            openChannel(savedChannel.id);
          }}
          onOpenAuth={onOpenAuth}
          onUserUpdated={onUserUpdated}
        />
      )}
    </div>
  );
}
