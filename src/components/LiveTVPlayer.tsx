import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  Maximize2,
  Minimize2,
  Pencil,
  Radio,
  RotateCw,
  SkipForward,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import { apiRequest } from '../api';
import type { AdCampaign, LiveChannel, PlayerPreferences } from '../types';
import { formatDurationLabel, resolveChannelSchedule } from '../utils/schedule';

interface LiveTVPlayerProps {
  channel: LiveChannel;
  channels: LiveChannel[];
  now: Date;
  preferences: PlayerPreferences;
  canEdit: boolean;
  onExit: () => void;
  onSelectChannel: (channel: LiveChannel) => void;
  onPreferencesChange: (next: PlayerPreferences) => void;
  onEditSource: (channel: LiveChannel) => void;
  onOpenSchedule: (channel: LiveChannel) => void;
}

type OrientationMode = 'landscape' | 'portrait' | 'square';

interface WebkitFullscreenVideo extends HTMLVideoElement {
  webkitEnterFullscreen?: () => void;
}

function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function LiveTVPlayer({
  channel,
  channels,
  now,
  preferences,
  canEdit,
  onExit,
  onSelectChannel,
  onPreferencesChange,
  onEditSource,
  onOpenSchedule,
}: LiveTVPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<WebkitFullscreenVideo | null>(null);
  const adVideoRef = useRef<HTMLVideoElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const hasSyncedOffsetRef = useRef<string | null>(null);
  const activeChannelIdRef = useRef<string>(channel.id);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [isMuted, setIsMuted] = useState(preferences.startMuted);
  const [volume, setVolume] = useState(0.85);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [orientation, setOrientation] = useState<OrientationMode>('landscape');
  const [videoDims, setVideoDims] = useState<{ w: number; h: number } | null>(null);

  const [isLoading, setIsLoading] = useState(channel.hasStream && channel.sourceType !== 'embed');
  const [streamError, setStreamError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  // Pre-roll ad state
  const [activeAd, setActiveAd] = useState<AdCampaign | null>(null);
  const [adSecondsLeft, setAdSecondsLeft] = useState(0);
  const [adElapsed, setAdElapsed] = useState(0);
  const adPlayedRef = useRef<Record<string, boolean>>({});

  activeChannelIdRef.current = channel.id;

  const scheduleState = useMemo(() => resolveChannelSchedule(channel, now), [channel, now]);

  const currentIdx = useMemo(
    () => channels.findIndex((c) => c.id === channel.id),
    [channels, channel.id]
  );

  const prevChannel =
    channels.length > 1 && currentIdx >= 0
      ? channels[(currentIdx - 1 + channels.length) % channels.length]
      : null;
  const nextChannel =
    channels.length > 1 && currentIdx >= 0 ? channels[(currentIdx + 1) % channels.length] : null;

  const stopAllPlayback = useCallback(() => {
    const vid = videoRef.current;
    if (vid) {
      try {
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
      } catch {
        // Ignore media teardown errors
      }
    }
    const adVid = adVideoRef.current;
    if (adVid) {
      try {
        adVid.pause();
        adVid.removeAttribute('src');
        adVid.load();
      } catch {
        // Ignore ad teardown errors
      }
    }
    setActiveAd(null);
  }, []);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleAutoHide = useCallback(() => {
    clearHideTimer();
    if (!preferences.autoHideControls) return;
    if (streamError || !channel.hasStream || isOffline) return;
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
    }, 3000);
  }, [clearHideTimer, preferences.autoHideControls, streamError, channel.hasStream, isOffline]);

  const revealControls = useCallback(() => {
    setControlsVisible(true);
    scheduleAutoHide();
  }, [scheduleAutoHide]);

  const handleCleanExit = useCallback(() => {
    clearHideTimer();
    stopAllPlayback();
    onExit();
  }, [clearHideTimer, stopAllPlayback, onExit]);

  // Ensure audio stops completely on unmount
  useEffect(() => {
    return () => {
      clearHideTimer();
      stopAllPlayback();
    };
  }, [clearHideTimer, stopAllPlayback]);

  // Sync mute state with preference changes
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = isMuted;
      videoRef.current.volume = volume;
    }
    if (adVideoRef.current) {
      adVideoRef.current.muted = isMuted;
      adVideoRef.current.volume = volume;
    }
  }, [isMuted, volume]);

  // Track online/offline status
  useEffect(() => {
    const handleOffline = () => {
      setIsOffline(true);
      setControlsVisible(true);
      clearHideTimer();
    };
    const handleOnline = () => {
      setIsOffline(false);
      setStreamError(null);
      setRetryToken((n) => n + 1);
    };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [clearHideTimer]);

  // Fullscreen change listener
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  // Reset player state & optionally serve pre-roll ad when switching channels
  useEffect(() => {
    const targetId = channel.id;
    let cancelled = false;

    stopAllPlayback();
    hasSyncedOffsetRef.current = null;
    setStreamError(null);
    setOrientation('landscape');
    setVideoDims(null);
    setIsLoading(channel.hasStream && channel.sourceType !== 'embed');
    setControlsVisible(true);

    if (channel.hasStream && channel.isAdSupported && !adPlayedRef.current[targetId] && !isOffline) {
      adPlayedRef.current[targetId] = true;
      apiRequest<{ ad: AdCampaign | null }>('/api/ads/serve?placement=preroll')
        .then((res) => {
          if (cancelled || activeChannelIdRef.current !== targetId) return;
          if (res.ad && res.ad.videoUrl) {
            setActiveAd(res.ad);
            setAdSecondsLeft(res.ad.durationSeconds || 8);
            setAdElapsed(0);
            setIsLoading(false);
            void apiRequest(`/api/ads/${encodeURIComponent(res.ad.id)}/impression`, {
              method: 'POST',
              body: JSON.stringify({
                surface: 'live_tv_preroll',
                targetId,
                completed: false,
              }),
            }).catch(() => {});
          }
        })
        .catch(() => {
          // Proceed directly to broadcast if ad service is unavailable
        });
    }

    return () => {
      cancelled = true;
    };
  }, [channel.id, channel.hasStream, channel.isAdSupported, channel.sourceType, isOffline, stopAllPlayback]);

  // Auto-hide timer trigger
  useEffect(() => {
    if (controlsVisible) {
      scheduleAutoHide();
    }
    return clearHideTimer;
  }, [controlsVisible, channel.id, streamError, isOffline, preferences.autoHideControls, scheduleAutoHide, clearHideTimer]);

  // Pre-roll countdown timer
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

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => !prev);
    revealControls();
  }, [revealControls]);

  const toggleFitMode = useCallback(() => {
    const nextFit = preferences.fitMode === 'contain' ? 'cover' : 'contain';
    onPreferencesChange({ ...preferences, fitMode: nextFit });
    revealControls();
  }, [onPreferencesChange, preferences, revealControls]);

  const toggleFullscreen = useCallback(async () => {
    revealControls();
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
      return;
    }
    const container = containerRef.current;
    if (container && container.requestFullscreen) {
      try {
        await container.requestFullscreen();
        return;
      } catch {
        // Fall through to iOS Safari video fullscreen
      }
    }
    const vid = videoRef.current;
    if (vid && typeof vid.webkitEnterFullscreen === 'function') {
      try {
        vid.webkitEnterFullscreen();
      } catch {
        // ignore
      }
    }
  }, [revealControls]);

  const handleRetry = useCallback(() => {
    setStreamError(null);
    setIsLoading(channel.hasStream && channel.sourceType !== 'embed');
    hasSyncedOffsetRef.current = null;
    setRetryToken((n) => n + 1);
    revealControls();
  }, [channel.hasStream, channel.sourceType, revealControls]);

  const switchChannel = useCallback(
    (target: LiveChannel | null) => {
      if (!target || target.id === channel.id) return;
      stopAllPlayback();
      onSelectChannel(target);
    },
    [channel.id, onSelectChannel, stopAllPlayback]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      revealControls();
      if (e.key === 'Escape' && !document.fullscreenElement) {
        e.preventDefault();
        handleCleanExit();
      } else if (e.key === 'm' || e.key === 'M') {
        toggleMute();
      } else if (e.key === 'f' || e.key === 'F') {
        void toggleFullscreen();
      } else if (e.key === 'ArrowUp' && prevChannel) {
        e.preventDefault();
        switchChannel(prevChannel);
      } else if (e.key === 'ArrowDown' && nextChannel) {
        e.preventDefault();
        switchChannel(nextChannel);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCleanExit, nextChannel, prevChannel, revealControls, switchChannel, toggleFullscreen, toggleMute]);

  const updateVideoDimensions = (vid: HTMLVideoElement) => {
    if (!vid.videoWidth || !vid.videoHeight) return;
    const ratio = vid.videoWidth / vid.videoHeight;
    setVideoDims({ w: vid.videoWidth, h: vid.videoHeight });
    if (ratio < 0.85) setOrientation('portrait');
    else if (ratio > 1.15) setOrientation('landscape');
    else setOrientation('square');
  };

  const canSkipAd = activeAd ? adElapsed >= activeAd.skipAfterSeconds : false;

  const isDirectVideo = channel.hasStream && channel.sourceType !== 'embed';
  const isEmbed = channel.hasStream && channel.sourceType === 'embed' && Boolean(channel.embedUrl);

  const stageAspectClass = isFullscreen
    ? 'w-screen h-screen rounded-none border-0'
    : orientation === 'portrait'
    ? 'aspect-[9/16] max-h-[75vh] w-auto max-w-full mx-auto rounded-2xl border border-white/10'
    : orientation === 'square'
    ? 'aspect-square max-h-[72vh] w-auto max-w-full mx-auto rounded-2xl border border-white/10'
    : 'aspect-video w-full rounded-2xl border border-white/10';

  const objectFitClass = preferences.fitMode === 'cover' ? 'object-cover' : 'object-contain';

  const currentSlot = scheduleState.current;
  const nextSlot = scheduleState.next;
  const headerShow = controlsVisible || Boolean(streamError) || !channel.hasStream || isOffline;

  return (
    <div className="space-y-4">
      {/* Player Stage Container */}
      <div className="w-full flex justify-center bg-[#07080A] rounded-2xl">
        <div
          ref={containerRef}
          onPointerMove={(e) => {
            if (e.pointerType === 'mouse') revealControls();
          }}
          className={`relative overflow-hidden bg-[#07080A] shadow-2xl select-none flex items-center justify-center ${stageAspectClass}`}
        >
          {/* Media Layer */}
          {activeAd && activeAd.videoUrl ? (
            <>
              <video
                ref={adVideoRef}
                src={activeAd.videoUrl}
                autoPlay
                playsInline
                muted={isMuted}
                onEnded={() => setActiveAd(null)}
                onError={() => setActiveAd(null)}
                className="w-full h-full object-contain bg-black"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/60" />

              {/* Ad Header */}
              <div className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    onClick={handleCleanExit}
                    aria-label="Exit channel and return to guide"
                    className="min-h-[44px] min-w-[44px] rounded-xl bg-black/70 hover:bg-black/90 text-white flex items-center justify-center shrink-0"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <span className="px-2.5 py-1 rounded-md bg-amber-500 text-slate-950 text-[11px] font-bold truncate tabular-nums">
                    Ad · {activeAd.sponsorName} · {adSecondsLeft}s
                  </span>
                </div>
                <button
                  onClick={toggleMute}
                  aria-label={isMuted ? 'Unmute ad' : 'Mute ad'}
                  className="min-h-[44px] min-w-[44px] rounded-xl bg-black/70 hover:bg-black/90 text-white flex items-center justify-center shrink-0"
                >
                  {isMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
                </button>
              </div>

              {/* Ad Footer */}
              <div className="absolute bottom-3 left-3 right-3 z-20 flex flex-wrap items-end justify-between gap-3">
                <div className="max-w-md space-y-1 min-w-0">
                  <p className="text-sm font-display font-bold text-white truncate">
                    {activeAd.headline}
                  </p>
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
                  onClick={() => {
                    setActiveAd(null);
                    setAdSecondsLeft(0);
                  }}
                  disabled={!canSkipAd}
                  className={`min-h-[44px] px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                    canSkipAd
                      ? 'bg-white text-slate-950 hover:bg-teal-300'
                      : 'bg-black/75 text-slate-300 border border-white/20 cursor-not-allowed'
                  }`}
                >
                  {canSkipAd ? (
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
          ) : isEmbed && channel.embedUrl ? (
            <>
              <iframe
                key={`${channel.id}:${retryToken}`}
                src={channel.embedUrl}
                title={`${channel.name} live broadcast`}
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
                className="w-full h-full border-0 bg-black"
              />
              {/* Compact top reveal strip for embedded players so taps can always bring back exit header */}
              {!headerShow && (
                <button
                  type="button"
                  onClick={revealControls}
                  aria-label="Show channel controls"
                  className="absolute top-0 inset-x-0 h-14 z-10 bg-transparent"
                />
              )}
            </>
          ) : isDirectVideo ? (
            <>
              <video
                ref={videoRef}
                key={`${channel.id}:${channel.streamUrl}:${retryToken}`}
                src={channel.streamUrl}
                autoPlay
                preload="metadata"
                loop={channel.sourceType === 'upload'}
                playsInline
                muted={isMuted}
                onLoadStart={() => {
                  setIsLoading(true);
                  setStreamError(null);
                }}
                onWaiting={() => setIsLoading(true)}
                onStalled={() => setIsLoading(true)}
                onCanPlay={() => setIsLoading(false)}
                onPlaying={() => setIsLoading(false)}
                onLoadedMetadata={(e) => {
                  const vid = e.currentTarget;
                  updateVideoDimensions(vid);
                  vid.volume = volume;
                  vid.muted = isMuted;
                  setStreamError(null);
                  if (
                    channel.sourceType === 'upload' &&
                    hasSyncedOffsetRef.current !== channel.id &&
                    Number.isFinite(vid.duration) &&
                    vid.duration > 1
                  ) {
                    const offset = Math.floor(Date.now() / 1000) % Math.floor(vid.duration);
                    vid.currentTime = offset;
                    hasSyncedOffsetRef.current = channel.id;
                  }
                }}
                onResize={(e) => updateVideoDimensions(e.currentTarget)}
                onError={() => {
                  setIsLoading(false);
                  const isHls = channel.streamUrl.toLowerCase().includes('.m3u8');
                  setStreamError(
                    isHls
                      ? 'This adaptive HLS (.m3u8) stream is not supported natively in this browser. Try Safari, iOS, or Android Chrome, or attach an optimized MP4 broadcast source.'
                      : 'The stream could not be loaded. It may be temporarily offline, blocked by the source host, or unreachable on your current connection.'
                  );
                  setControlsVisible(true);
                  clearHideTimer();
                }}
                className={`w-full h-full bg-black ${objectFitClass}`}
              />

              {/* Full-surface tap target to toggle auto-hiding controls */}
              <button
                type="button"
                onClick={() => {
                  if (controlsVisible && preferences.autoHideControls && !streamError && !isOffline) {
                    clearHideTimer();
                    setControlsVisible(false);
                  } else {
                    revealControls();
                  }
                }}
                aria-label={controlsVisible ? 'Hide channel controls' : 'Show channel controls'}
                className="absolute inset-0 z-10 w-full h-full bg-transparent cursor-pointer"
              />
            </>
          ) : null}

          {/* Loading Indicator */}
          {!activeAd && isDirectVideo && isLoading && !streamError && !isOffline && (
            <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black/40">
              <Loader2 className="w-8 h-8 text-teal-400 animate-spin" />
              <span className="text-xs font-medium text-slate-200">Tuning CH {channel.channelNumber}...</span>
            </div>
          )}

          {/* Offline Overlay */}
          {isOffline && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 p-6 text-center bg-black/90">
              <WifiOff className="w-8 h-8 text-amber-300" />
              <div className="space-y-1 max-w-sm">
                <h2 className="font-display text-base font-bold text-white">Connection Interrupted</h2>
                <p className="text-xs text-slate-300">
                  Your device is currently offline. Playback will resume automatically once your internet connection returns.
                </p>
              </div>
              <button
                onClick={handleRetry}
                className="min-h-[44px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center gap-1.5"
              >
                <RotateCw className="w-4 h-4" />
                Retry Connection
              </button>
            </div>
          )}

          {/* Unavailable Stream State (no valid source) */}
          {!channel.hasStream && !isOffline && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 p-6 text-center bg-[#0B0D12]">
              <AlertCircle className="w-8 h-8 text-slate-400" />
              <div className="space-y-1 max-w-sm">
                <h2 className="font-display text-base font-bold text-white">Stream Unavailable</h2>
                <p className="text-xs text-slate-400">
                  CH {channel.channelNumber} ({channel.name}) does not currently have an active authorised stream attached.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  onClick={handleCleanExit}
                  className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back to Guide
                </button>
                {canEdit && (
                  <button
                    onClick={() => onEditSource(channel)}
                    className="min-h-[44px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center gap-1.5"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Attach Stream
                  </button>
                )}
                {nextChannel && (
                  <button
                    onClick={() => switchChannel(nextChannel)}
                    className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs flex items-center gap-1.5"
                  >
                    Next Channel
                    <ChevronRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Playback Error Overlay */}
          {!activeAd && streamError && !isOffline && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 p-6 text-center bg-black/88">
              <AlertCircle className="w-8 h-8 text-amber-300" />
              <div className="space-y-1 max-w-md">
                <h2 className="font-display text-base font-bold text-white">Playback Unavailable</h2>
                <p className="text-xs text-slate-300 leading-relaxed">{streamError}</p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  onClick={handleRetry}
                  className="min-h-[44px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center gap-1.5"
                >
                  <RotateCw className="w-4 h-4" />
                  Retry Stream
                </button>
                {nextChannel && (
                  <button
                    onClick={() => switchChannel(nextChannel)}
                    className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs flex items-center gap-1.5"
                  >
                    Next Channel
                    <ChevronRight className="w-4 h-4" />
                  </button>
                )}
                <button
                  onClick={handleCleanExit}
                  className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs flex items-center gap-1.5"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Channel Guide
                </button>
              </div>
            </div>
          )}

          {/* Auto-Hiding Top Channel Header (3s inactivity timeout) */}
          {!activeAd && (
            <div
              className={`absolute top-0 inset-x-0 z-30 p-2.5 sm:p-3.5 bg-gradient-to-b from-black/85 via-black/50 to-transparent transition-opacity duration-300 ${
                headerShow ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    onClick={handleCleanExit}
                    aria-label="Back to Live TV guide"
                    className="min-h-[44px] min-w-[44px] rounded-xl bg-black/65 hover:bg-black/85 text-white flex items-center justify-center shrink-0 transition-colors"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-bold text-teal-400 tabular-nums shrink-0">
                        CH {channel.channelNumber}
                      </span>
                      <span className="font-display text-sm sm:text-base font-bold text-white truncate">
                        {channel.name}
                      </span>
                      {channel.hasStream ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold shrink-0">
                          <Radio className="w-2.5 h-2.5" />
                          LIVE
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded bg-white/15 text-slate-300 text-[10px] font-semibold shrink-0">
                          Off Air
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-200 truncate mt-0.5">
                      {currentSlot
                        ? `${currentSlot.title} · ${currentSlot.startTime}–${currentSlot.endTime}`
                        : channel.nowPlayingTitle}
                    </p>
                  </div>
                </div>

                {videoDims && !isEmbed && (
                  <span className="hidden sm:inline-block font-mono text-[10px] text-slate-300 bg-black/55 px-2 py-1 rounded-md shrink-0 tabular-nums">
                    {videoDims.w}×{videoDims.h}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Auto-Hiding Bottom Player Controls (for direct streams) */}
          {!activeAd && isDirectVideo && (
            <div
              className={`absolute bottom-0 inset-x-0 z-30 p-2.5 sm:p-3.5 bg-gradient-to-t from-black/85 via-black/50 to-transparent transition-opacity duration-300 ${
                headerShow ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={toggleMute}
                    aria-label={isMuted ? 'Unmute channel' : 'Mute channel'}
                    className="min-h-[44px] min-w-[44px] rounded-xl bg-black/65 hover:bg-black/85 text-white flex items-center justify-center transition-colors"
                  >
                    {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={isMuted ? 0 : volume}
                    onChange={(e) => {
                      const v = Number.parseFloat(e.target.value);
                      setVolume(v);
                      setIsMuted(v === 0);
                      revealControls();
                    }}
                    aria-label="Volume"
                    className="hidden sm:block w-20 accent-teal-400 cursor-pointer"
                  />
                  <button
                    onClick={handleRetry}
                    aria-label="Reload stream"
                    className="min-h-[44px] min-w-[44px] rounded-xl bg-black/65 hover:bg-black/85 text-white flex items-center justify-center transition-colors"
                  >
                    <RotateCw className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  {prevChannel && (
                    <button
                      onClick={() => switchChannel(prevChannel)}
                      aria-label={`Previous channel: ${prevChannel.name}`}
                      className="min-h-[44px] min-w-[44px] rounded-xl bg-black/65 hover:bg-black/85 text-white flex items-center justify-center transition-colors"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                  )}
                  {nextChannel && (
                    <button
                      onClick={() => switchChannel(nextChannel)}
                      aria-label={`Next channel: ${nextChannel.name}`}
                      className="min-h-[44px] min-w-[44px] rounded-xl bg-black/65 hover:bg-black/85 text-white flex items-center justify-center transition-colors"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    onClick={toggleFitMode}
                    aria-label={preferences.fitMode === 'contain' ? 'Switch to fill screen' : 'Switch to fit original ratio'}
                    className="min-h-[44px] px-3 rounded-xl bg-black/65 hover:bg-black/85 text-white text-[11px] font-semibold whitespace-nowrap transition-colors"
                  >
                    {preferences.fitMode === 'contain' ? 'Fit' : 'Fill'}
                  </button>
                  <button
                    onClick={() => void toggleFullscreen()}
                    aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                    className="min-h-[44px] min-w-[44px] rounded-xl bg-black/65 hover:bg-black/85 text-white flex items-center justify-center transition-colors"
                  >
                    {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Compact Programme & Schedule Info Bar below player */}
      <section className="p-4 rounded-2xl bg-[#161920] border border-white/10 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="min-w-0 space-y-1 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-teal-400 font-medium tabular-nums">
              <span className="font-mono font-bold">CH {channel.channelNumber}</span>
              <span>· {channel.category}</span>
              <span>· {scheduleState.localTimeLabel} ({scheduleState.timezone})</span>
              {currentSlot && (
                <span>
                  · {currentSlot.startTime}–{currentSlot.endTime} ({formatDurationLabel(currentSlot.durationMinutes)})
                </span>
              )}
            </div>
            <h2 className="font-display text-base sm:text-lg font-bold text-white truncate">
              {currentSlot ? currentSlot.title : channel.nowPlayingTitle}
            </h2>
            <p className="text-xs text-slate-300 leading-relaxed">
              {currentSlot?.description || channel.nowPlayingDesc || channel.tagline}
            </p>
            {currentSlot && (
              <div className="pt-1 space-y-1">
                <div className="h-1 w-full rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-teal-400 transition-all duration-500"
                    style={{ width: `${scheduleState.progressPercent}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                  <span>{scheduleState.remainingMinutes} min remaining</span>
                  {nextSlot && (
                    <span className="truncate ml-3">
                      Next: {nextSlot.startTime} · {nextSlot.title}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap sm:flex-col items-stretch sm:items-end gap-2 shrink-0">
            <button
              onClick={handleCleanExit}
              className="min-h-[40px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Channel Guide
            </button>
            <div className="flex items-center gap-2">
              <button
                onClick={() => onOpenSchedule(channel)}
                className="min-h-[38px] px-3 rounded-xl bg-white/8 hover:bg-white/15 text-slate-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
              >
                <CalendarClock className="w-3.5 h-3.5 text-teal-400" />
                Schedule
              </button>
              {canEdit && (
                <button
                  onClick={() => onEditSource(channel)}
                  className="min-h-[38px] px-3 rounded-xl bg-white/8 hover:bg-white/15 text-slate-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Pencil className="w-3.5 h-3.5 text-teal-400" />
                  Source
                </button>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
