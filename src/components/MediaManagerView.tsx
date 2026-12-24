import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Film,
  HardDrive,
  Loader2,
  Pause,
  Play,
  Radio,
  RotateCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest, formatBytes, getAuthToken } from '../api';
import type {
  CompressionPreset,
  LiveChannel,
  MediaAsset,
  MediaDashboardResponse,
  MediaSettings,
  User,
} from '../types';

interface MediaManagerViewProps {
  user: User;
  channels: LiveChannel[];
  onChannelsChanged?: () => Promise<void>;
}

interface AnalyzedMeta {
  width: number;
  height: number;
  durationSeconds: number;
  orientation: 'Landscape' | 'Portrait' | 'Square' | 'Unknown';
}

interface QueueItem {
  localId: string;
  file: File;
  title: string;
  preset: CompressionPreset;
  keepOriginal: boolean;
  attachChannelId: string;
  meta: AnalyzedMeta;
  uploadId: string | null;
  status: 'queued' | 'uploading' | 'paused' | 'finalizing' | 'done' | 'duplicate' | 'error';
  nextChunkIndex: number;
  totalChunks: number;
  bytesSent: number;
  speedBps: number;
  etaSeconds: number | null;
  retriesUsed: number;
  errorMessage: string;
}

const CHUNK_SIZE = 1024 * 1024; // 1 MB resumable chunks
const MAX_CHUNK_RETRIES = 3;

const PRESET_META: Array<{
  id: CompressionPreset;
  label: string;
  summary: string;
}> = [
  { id: 'data_saver', label: 'Data Saver', summary: 'Up to 480p · smallest upload & bandwidth' },
  { id: 'standard_hd', label: 'Standard HD', summary: 'Up to 720p · balanced H.264/AAC' },
  { id: 'high_quality', label: 'High Quality', summary: 'Up to 1080p · crisp broadcast quality' },
  { id: 'original', label: 'Original Quality', summary: 'Preserve source resolution, faststart MP4' },
];

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '—';
  if (seconds < 60) return `${Math.ceil(seconds)}s left`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m}m ${s}s left`;
}

function detectOrientation(w: number, h: number): AnalyzedMeta['orientation'] {
  if (!w || !h) return 'Unknown';
  const r = w / h;
  if (r < 0.85) return 'Portrait';
  if (r > 1.15) return 'Landscape';
  return 'Square';
}

function analyzeVideoFile(file: File): Promise<AnalyzedMeta> {
  return new Promise((resolve) => {
    const fallback: AnalyzedMeta = { width: 0, height: 0, durationSeconds: 0, orientation: 'Unknown' };
    try {
      const url = URL.createObjectURL(file);
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;
      const done = (meta: AnalyzedMeta) => {
        URL.revokeObjectURL(url);
        video.removeAttribute('src');
        video.load();
        resolve(meta);
      };
      const timeout = window.setTimeout(() => done(fallback), 5000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timeout);
        const w = video.videoWidth || 0;
        const h = video.videoHeight || 0;
        done({
          width: w,
          height: h,
          durationSeconds: Number.isFinite(video.duration) ? video.duration : 0,
          orientation: detectOrientation(w, h),
        });
      };
      video.onerror = () => {
        window.clearTimeout(timeout);
        done(fallback);
      };
      video.src = url;
    } catch {
      resolve(fallback);
    }
  });
}

async function computeQuickSha256(file: File): Promise<string> {
  // Skip hashing huge files on mobile browsers so UI stays responsive; server deduplicates after assembly too.
  if (file.size > 100 * 1024 * 1024 || !window.crypto?.subtle) return '';
  try {
    const buf = await file.arrayBuffer();
    const digest = await window.crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return '';
  }
}

export function MediaManagerView({ user, channels, onChannelsChanged }: MediaManagerViewProps) {
  const isAdmin = user.role === 'admin';
  const [dashboard, setDashboard] = useState<MediaDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<MediaSettings>({
    keepOriginalFiles: false,
    defaultPreset: 'standard_hd',
  });
  const [selectedPreset, setSelectedPreset] = useState<CompressionPreset>('standard_hd');
  const [keepOriginalForUpload, setKeepOriginalForUpload] = useState(false);
  const [attachChannelId, setAttachChannelId] = useState('');
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [previewAsset, setPreviewAsset] = useState<MediaAsset | null>(null);
  const [previewSourceUrl, setPreviewSourceUrl] = useState<string>('');
  const [attachModalAsset, setAttachModalAsset] = useState<MediaAsset | null>(null);
  const [attachTargetChannel, setAttachTargetChannel] = useState<string>('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const pausedIdsRef = useRef<Set<string>>(new Set());
  const cancelledIdsRef = useRef<Set<string>>(new Set());
  const runningIdRef = useRef<string | null>(null);
  const queueRef = useRef<QueueItem[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  queueRef.current = queue;

  const editableChannels = useMemo(
    () =>
      isAdmin
        ? channels
        : channels.filter((c) => c.ownerUserId && c.ownerUserId === user.id),
    [channels, isAdmin, user.id]
  );

  const loadDashboard = useCallback(async () => {
    try {
      const data = await apiRequest<MediaDashboardResponse>('/api/media/assets');
      setDashboard(data);
      setSettings(data.settings);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to load Media Manager.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  // Sync defaults once loaded
  useEffect(() => {
    if (!dashboard) return;
    setSelectedPreset((prev) => prev || dashboard.settings.defaultPreset);
  }, [dashboard]);

  // Poll backend while any media asset is pending, uploading, or processing with FFmpeg
  useEffect(() => {
    const hasActive = Boolean(
      dashboard?.assets.some(
        (a) => a.status === 'pending' || a.status === 'uploading' || a.status === 'processing'
      )
    );
    if (!hasActive) return;
    const interval = window.setInterval(() => {
      void loadDashboard();
    }, 2500);
    return () => window.clearInterval(interval);
  }, [dashboard, loadDashboard]);

  const updateQueueItem = useCallback(
    (localId: string, updater: (item: QueueItem) => QueueItem) => {
      setQueue((prev) => prev.map((it) => (it.localId === localId ? updater(it) : it)));
    },
    []
  );

  const runUploadItem = useCallback(
    async (item: QueueItem) => {
      const { localId } = item;
      runningIdRef.current = localId;
      pausedIdsRef.current.delete(localId);
      cancelledIdsRef.current.delete(localId);

      updateQueueItem(localId, (curr) => ({
        ...curr,
        status: 'uploading',
        errorMessage: '',
      }));

      try {
        let uploadId = item.uploadId;
        let nextIdx = item.nextChunkIndex;
        const totalChunks = Math.max(1, Math.ceil(item.file.size / CHUNK_SIZE));

        if (!uploadId) {
          const sha256Hash = await computeQuickSha256(item.file);
          if (cancelledIdsRef.current.has(localId)) {
            runningIdRef.current = null;
            return;
          }
          const initRes = await apiRequest<{
            duplicate: boolean;
            uploadId: string;
            asset: MediaAsset;
          }>('/api/media/uploads/init', {
            method: 'POST',
            body: JSON.stringify({
              filename: item.file.name,
              title: item.title,
              mimeType: item.file.type || 'video/mp4',
              fileSize: item.file.size,
              totalChunks,
              sha256Hash,
              preset: item.preset,
              keepOriginal: item.keepOriginal,
              attachChannelId: item.attachChannelId || undefined,
            }),
          });

          if (initRes.duplicate) {
            updateQueueItem(localId, (curr) => ({
              ...curr,
              status: 'duplicate',
              uploadId: initRes.uploadId,
              bytesSent: curr.file.size,
              etaSeconds: 0,
              errorMessage: `Already in library as "${initRes.asset.title}" (duplicate skipped).`,
            }));
            await loadDashboard();
            runningIdRef.current = null;
            return;
          }

          uploadId = initRes.uploadId;
          nextIdx = 0;
          updateQueueItem(localId, (curr) => ({
            ...curr,
            uploadId,
            totalChunks,
            nextChunkIndex: 0,
          }));
        }

        const startedAt = Date.now();
        let sessionBytes = 0;
        const token = getAuthToken();

        for (let i = nextIdx; i < totalChunks; i += 1) {
          if (pausedIdsRef.current.has(localId)) {
            updateQueueItem(localId, (curr) => ({
              ...curr,
              status: 'paused',
              nextChunkIndex: i,
              speedBps: 0,
              etaSeconds: null,
            }));
            runningIdRef.current = null;
            return;
          }
          if (cancelledIdsRef.current.has(localId)) {
            runningIdRef.current = null;
            return;
          }

          const start = i * CHUNK_SIZE;
          const end = Math.min(item.file.size, start + CHUNK_SIZE);
          const chunkBlob = item.file.slice(start, end);
          const chunkBytes = end - start;

          let uploaded = false;
          let attempt = 0;
          let lastErr = '';

          while (!uploaded && attempt <= MAX_CHUNK_RETRIES) {
            if (pausedIdsRef.current.has(localId) || cancelledIdsRef.current.has(localId)) {
              break;
            }
            try {
              const res = await fetch(`/api/media/uploads/${encodeURIComponent(uploadId)}/chunk`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/octet-stream',
                  'X-Chunk-Index': String(i),
                  'X-Chunk-Total': String(totalChunks),
                  ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: chunkBlob,
              });
              if (!res.ok) {
                const payload = await res.json().catch(() => ({}));
                throw new Error(payload.error || `Chunk ${i + 1} failed (${res.status})`);
              }
              uploaded = true;
            } catch (err) {
              attempt += 1;
              lastErr = err instanceof Error ? err.message : 'Network interruption';
              if (attempt <= MAX_CHUNK_RETRIES) {
                updateQueueItem(localId, (curr) => ({
                  ...curr,
                  retriesUsed: curr.retriesUsed + 1,
                  errorMessage: `Connection hiccup — retrying chunk ${i + 1} (${attempt}/${MAX_CHUNK_RETRIES})...`,
                }));
                await new Promise((r) => window.setTimeout(r, 900 * attempt));
              }
            }
          }

          if (pausedIdsRef.current.has(localId)) {
            updateQueueItem(localId, (curr) => ({
              ...curr,
              status: 'paused',
              nextChunkIndex: i,
              speedBps: 0,
              etaSeconds: null,
              errorMessage: '',
            }));
            runningIdRef.current = null;
            return;
          }
          if (cancelledIdsRef.current.has(localId)) {
            runningIdRef.current = null;
            return;
          }
          if (!uploaded) {
            throw new Error(lastErr || `Upload stopped at chunk ${i + 1}. Tap Resume to retry.`);
          }

          sessionBytes += chunkBytes;
          const elapsedSec = Math.max(0.25, (Date.now() - startedAt) / 1000);
          const speedBps = sessionBytes / elapsedSec;
          const bytesSent = end;
          const remaining = Math.max(0, item.file.size - bytesSent);
          const etaSeconds = speedBps > 0 ? remaining / speedBps : null;

          updateQueueItem(localId, (curr) => ({
            ...curr,
            nextChunkIndex: i + 1,
            bytesSent,
            speedBps,
            etaSeconds,
            errorMessage: '',
          }));
        }

        // Finalize & trigger server-side FFmpeg pipeline
        updateQueueItem(localId, (curr) => ({
          ...curr,
          status: 'finalizing',
          etaSeconds: null,
          speedBps: 0,
          errorMessage: '',
        }));

        const completeRes = await apiRequest<{ duplicate: boolean; asset: MediaAsset }>(
          `/api/media/uploads/${encodeURIComponent(uploadId)}/complete`,
          { method: 'POST' }
        );

        updateQueueItem(localId, (curr) => ({
          ...curr,
          status: completeRes.duplicate ? 'duplicate' : 'done',
          bytesSent: curr.file.size,
          errorMessage: completeRes.duplicate
            ? `Matched existing asset "${completeRes.asset.title}" (no duplicate stored).`
            : '',
        }));

        setFeedback({
          type: 'ok',
          text: completeRes.duplicate
            ? `Skipped duplicate — "${completeRes.asset.title}" is already in the library.`
            : `"${item.title}" uploaded and queued for FFmpeg compression & HLS packaging.`,
        });
        await loadDashboard();
      } catch (err) {
        updateQueueItem(localId, (curr) => ({
          ...curr,
          status: 'error',
          speedBps: 0,
          etaSeconds: null,
          errorMessage: err instanceof Error ? err.message : 'Upload interrupted.',
        }));
      } finally {
        runningIdRef.current = null;
      }
    },
    [loadDashboard, updateQueueItem]
  );

  // Automatically process next queued item one at a time (mobile-friendly bandwidth)
  useEffect(() => {
    if (runningIdRef.current) return;
    const next = queue.find((it) => it.status === 'queued');
    if (next) {
      void runUploadItem(next);
    }
  }, [queue, runUploadItem]);

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    if (fileInputRef.current) fileInputRef.current.value = '';

    const analyzed: QueueItem[] = [];
    for (const file of files) {
      const meta = await analyzeVideoFile(file);
      const localId = `q_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      analyzed.push({
        localId,
        file,
        title: file.name.replace(/\.[^.]+$/, '').slice(0, 100) || 'Untitled Video',
        preset: selectedPreset,
        keepOriginal: isAdmin ? keepOriginalForUpload : settings.keepOriginalFiles,
        attachChannelId,
        meta,
        uploadId: null,
        status: 'queued',
        nextChunkIndex: 0,
        totalChunks: Math.max(1, Math.ceil(file.size / CHUNK_SIZE)),
        bytesSent: 0,
        speedBps: 0,
        etaSeconds: null,
        retriesUsed: 0,
        errorMessage: '',
      });
    }
    setQueue((prev) => [...analyzed, ...prev]);
  };

  const pauseQueueItem = (localId: string) => {
    pausedIdsRef.current.add(localId);
    updateQueueItem(localId, (curr) =>
      curr.status === 'queued' ? { ...curr, status: 'paused' } : curr
    );
  };

  const resumeQueueItem = (localId: string) => {
    pausedIdsRef.current.delete(localId);
    updateQueueItem(localId, (curr) => ({ ...curr, status: 'queued', errorMessage: '' }));
  };

  const removeQueueItem = (localId: string) => {
    cancelledIdsRef.current.add(localId);
    pausedIdsRef.current.add(localId);
    setQueue((prev) => prev.filter((it) => it.localId !== localId));
  };

  const handleSaveGlobalSettings = async (patch: Partial<MediaSettings>) => {
    try {
      const res = await apiRequest<{ settings: MediaSettings }>('/api/media/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setSettings(res.settings);
      setFeedback({ type: 'ok', text: 'Media storage settings saved.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to save settings.',
      });
    }
  };

  const handleRetryAsset = async (assetId: string) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/media/uploads/${encodeURIComponent(assetId)}/retry`, {
        method: 'POST',
      });
      setFeedback({ type: 'ok', text: 'Asset re-queued for FFmpeg processing.' });
      await loadDashboard();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not retry processing.',
      });
    }
  };

  const handleDeleteOriginal = async (assetId: string) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/media/assets/${encodeURIComponent(assetId)}/original`, {
        method: 'DELETE',
      });
      setFeedback({ type: 'ok', text: 'Original source deleted. Optimized playback copy preserved.' });
      await loadDashboard();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not delete original file.',
      });
    }
  };

  const handleDeleteAsset = async (assetId: string) => {
    setFeedback(null);
    try {
      await apiRequest(`/api/media/assets/${encodeURIComponent(assetId)}`, {
        method: 'DELETE',
      });
      setFeedback({ type: 'ok', text: 'Media asset removed.' });
      await loadDashboard();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not delete media asset.',
      });
    }
  };

  const handleAttachToChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attachModalAsset || !attachTargetChannel) return;
    setFeedback(null);
    try {
      await apiRequest(`/api/media/assets/${encodeURIComponent(attachModalAsset.id)}/attach-channel`, {
        method: 'POST',
        body: JSON.stringify({ channelId: attachTargetChannel }),
      });
      setAttachModalAsset(null);
      setAttachTargetChannel('');
      await loadDashboard();
      if (onChannelsChanged) await onChannelsChanged();
      setFeedback({ type: 'ok', text: 'Video attached to Live TV channel.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not attach video to channel.',
      });
    }
  };

  const stats = dashboard?.stats;

  return (
    <div className="space-y-5">
      {/* Summary Counters & Storage Overview */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {[
            { label: 'Pending', value: String(stats.pendingCount), tone: 'text-slate-200' },
            { label: 'Uploading', value: String(stats.uploadingCount), tone: 'text-sky-300' },
            { label: 'Processing', value: String(stats.processingCount), tone: 'text-amber-300' },
            { label: 'Completed', value: String(stats.completedCount), tone: 'text-teal-400' },
            { label: 'Failed', value: String(stats.failedCount), tone: 'text-rose-400' },
            {
              label: 'Saved',
              value: `${formatBytes(stats.totalSavingsBytes)} (${stats.totalSavingsPercent}%)`,
              tone: 'text-teal-300',
            },
          ].map((item) => (
            <div
              key={item.label}
              className="p-3 rounded-xl bg-[#161920] border border-white/10 space-y-0.5"
            >
              <p className="text-[11px] text-slate-400">{item.label}</p>
              <p className={`font-mono text-sm font-bold tabular-nums ${item.tone}`}>{item.value}</p>
            </div>
          ))}
        </div>
      )}

      {stats && (
        <div className="p-3.5 rounded-xl bg-[#161920] border border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-teal-400 shrink-0" />
            <span>
              Original: <span className="font-mono text-white tabular-nums">{formatBytes(stats.totalOriginalBytes)}</span>
              {' · '}Optimized: <span className="font-mono text-white tabular-nums">{formatBytes(stats.totalCompressedBytes)}</span>
              {' · '}HLS Ladder: <span className="font-mono text-white tabular-nums">{formatBytes(stats.totalHlsBytes)}</span>
            </span>
          </div>
          {isAdmin && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.keepOriginalFiles}
                onChange={(e) => void handleSaveGlobalSettings({ keepOriginalFiles: e.target.checked })}
                className="accent-teal-400 w-4 h-4"
              />
              Keep original files by default
            </label>
          )}
        </div>
      )}

      {feedback && (
        <div
          className={`p-3 rounded-xl text-xs border flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-teal-500/10 border-teal-500/25 text-teal-200'
              : 'bg-rose-500/10 border-rose-500/25 text-rose-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button onClick={() => setFeedback(null)} className="text-white/70 hover:text-white shrink-0">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Upload & Compression Configuration */}
      <section className="p-4 sm:p-5 rounded-2xl bg-[#161920] border border-white/10 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-white">
              Smart Media Upload & FFmpeg Compression
            </h2>
            <p className="text-xs text-slate-400">
              Upload multiple MP4, MOV, WebM, or M4V files via 1 MB resumable chunks. Videos are analyzed immediately and transcoded server-side into H.264/AAC MP4 + adaptive HLS (360p–1080p).
            </p>
          </div>
        </div>

        {/* Compression Presets */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {PRESET_META.map((preset) => {
            const active = selectedPreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setSelectedPreset(preset.id);
                  if (isAdmin) {
                    void handleSaveGlobalSettings({ defaultPreset: preset.id });
                  }
                }}
                className={`text-left p-3 rounded-xl border transition-colors min-h-[60px] ${
                  active
                    ? 'bg-teal-500/15 border-teal-400 text-white'
                    : 'bg-[#0F1115] border-white/10 text-slate-300 hover:border-white/25'
                }`}
              >
                <p className={`text-xs font-bold ${active ? 'text-teal-300' : 'text-white'}`}>
                  {preset.label}
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">{preset.summary}</p>
              </button>
            );
          })}
        </div>

        {/* Optional Auto-Attach Channel + Keep Original + File Picker */}
        <div className="flex flex-col md:flex-row md:items-center gap-3 pt-1">
          <select
            value={attachChannelId}
            onChange={(e) => setAttachChannelId(e.target.value)}
            aria-label="Optionally attach completed video to a Live TV channel"
            className="min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white md:w-64"
          >
            <option value="">Library only (attach later)</option>
            {editableChannels.map((ch) => (
              <option key={ch.id} value={ch.id}>
                Auto-attach CH {ch.channelNumber} · {ch.name}
              </option>
            ))}
          </select>

          {isAdmin && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={keepOriginalForUpload}
                onChange={(e) => setKeepOriginalForUpload(e.target.checked)}
                className="accent-teal-400 w-4 h-4"
              />
              Keep original after transcode
            </label>
          )}

          <div className="flex-1 flex md:justify-end">
            <input
              ref={fileInputRef}
              type="file"
              accept="video/mp4,video/quicktime,video/webm,video/x-m4v,.mp4,.mov,.webm,.m4v"
              multiple
              onChange={(e) => void handleFilesSelected(e.target.files)}
              className="sr-only"
              id="media-manager-file-input"
            />
            <label
              htmlFor="media-manager-file-input"
              className="w-full md:w-auto min-h-[44px] px-5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Upload className="w-4 h-4" />
              Select Videos to Upload
            </label>
          </div>
        </div>
      </section>

      {/* Active Client Upload Queue */}
      {queue.length > 0 && (
        <section className="p-4 rounded-2xl bg-[#161920] border border-white/10 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-white">
              Upload Queue ({queue.length})
            </h3>
            <button
              onClick={() =>
                setQueue((prev) =>
                  prev.filter((it) => it.status !== 'done' && it.status !== 'duplicate')
                )
              }
              className="text-[11px] font-semibold text-slate-400 hover:text-white"
            >
              Clear finished
            </button>
          </div>

          <div className="divide-y divide-white/8">
            {queue.map((item) => {
              const pct =
                item.file.size > 0
                  ? Math.min(100, Math.round((item.bytesSent / item.file.size) * 100))
                  : 0;
              return (
                <div key={item.localId} className="py-3 first:pt-0 last:pb-0 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="text-xs font-bold text-white truncate">{item.file.name}</p>
                      <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {formatBytes(item.file.size)}
                        {item.meta.width > 0 ? ` · ${item.meta.width}×${item.meta.height} (${item.meta.orientation})` : ''}
                        {item.meta.durationSeconds > 0 ? ` · ${formatDuration(item.meta.durationSeconds)}` : ''}
                        {' · '}
                        {PRESET_META.find((p) => p.id === item.preset)?.label}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {(item.status === 'uploading' || item.status === 'queued') && (
                        <button
                          onClick={() => pauseQueueItem(item.localId)}
                          aria-label={`Pause ${item.file.name}`}
                          className="min-h-[36px] min-w-[36px] rounded-lg bg-white/8 hover:bg-white/15 text-white flex items-center justify-center"
                        >
                          <Pause className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {(item.status === 'paused' || item.status === 'error') && (
                        <button
                          onClick={() => resumeQueueItem(item.localId)}
                          aria-label={`Resume ${item.file.name}`}
                          className="min-h-[36px] px-2.5 rounded-lg bg-teal-500 text-slate-950 font-bold text-[11px] flex items-center gap-1"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          Resume
                        </button>
                      )}
                      <button
                        onClick={() => removeQueueItem(item.localId)}
                        aria-label={`Remove ${item.file.name}`}
                        className="min-h-[36px] min-w-[36px] rounded-lg bg-white/6 hover:bg-rose-500/20 text-slate-400 hover:text-rose-200 flex items-center justify-center"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        item.status === 'error'
                          ? 'bg-rose-500'
                          : item.status === 'done' || item.status === 'duplicate'
                          ? 'bg-teal-400'
                          : 'bg-sky-400'
                      }`}
                      style={{ width: `${item.status === 'done' || item.status === 'duplicate' ? 100 : pct}%` }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 tabular-nums">
                    <span>
                      {item.status === 'uploading' &&
                        `Uploading ${pct}% · ${(item.speedBps / (1024 * 1024)).toFixed(2)} MB/s · ${formatEta(item.etaSeconds)}`}
                      {item.status === 'queued' && 'Waiting in queue...'}
                      {item.status === 'paused' && `Paused at ${pct}%`}
                      {item.status === 'finalizing' && 'Assembling chunks & queuing FFmpeg...'}
                      {item.status === 'done' && 'Uploaded — processing on server'}
                      {item.status === 'duplicate' && item.errorMessage}
                      {item.status === 'error' && item.errorMessage}
                    </span>
                    {item.retriesUsed > 0 && item.status !== 'done' && (
                      <span className="text-amber-300">Auto-retries: {item.retriesUsed}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Server Media Library */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-bold text-white">Processed Media Library</h3>
          <button
            onClick={() => void loadDashboard()}
            className="min-h-[36px] px-3 rounded-lg bg-white/8 hover:bg-white/15 text-xs font-semibold text-slate-200 flex items-center gap-1.5"
          >
            <RotateCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        {loading && !dashboard ? (
          <p className="text-xs text-slate-400 py-6 text-center">Loading media library...</p>
        ) : !dashboard || dashboard.assets.length === 0 ? (
          <div className="p-8 rounded-2xl bg-[#161920] border border-white/10 text-center space-y-2">
            <Film className="w-7 h-7 text-slate-500 mx-auto" />
            <p className="text-sm font-semibold text-white">No processed videos yet</p>
            <p className="text-xs text-slate-400">
              Upload a video above to automatically compress it and generate adaptive HLS renditions.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {dashboard.assets.map((asset) => {
              const orientation = detectOrientation(asset.width, asset.height);
              const canDeleteOriginal = isAdmin && asset.hasOriginal && (asset.hasOptimized || asset.hasHls);
              return (
                <article
                  key={asset.id}
                  className="p-4 rounded-2xl bg-[#161920] border border-white/10 flex flex-col sm:flex-row gap-4"
                >
                  {/* Thumbnail */}
                  <div className="w-full sm:w-40 aspect-video rounded-xl overflow-hidden bg-[#0F1115] border border-white/8 shrink-0 flex items-center justify-center relative">
                    {asset.thumbnailUrl ? (
                      <img
                        src={asset.thumbnailUrl}
                        alt={asset.title}
                        className="w-full h-full object-contain bg-black"
                      />
                    ) : asset.status === 'processing' || asset.status === 'pending' ? (
                      <Loader2 className="w-5 h-5 text-amber-300 animate-spin" />
                    ) : (
                      <Film className="w-5 h-5 text-slate-500" />
                    )}
                    {asset.durationSeconds > 0 && (
                      <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white tabular-nums">
                        {formatDuration(asset.durationSeconds)}
                      </span>
                    )}
                  </div>

                  {/* Metadata & Controls */}
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="font-display text-sm sm:text-base font-bold text-white truncate">
                          {asset.title}
                        </h4>
                        <p className="text-[11px] font-mono text-slate-400 tabular-nums truncate">
                          {asset.originalFilename}
                          {asset.width > 0 ? ` · ${asset.width}×${asset.height} (${orientation})` : ''}
                          {asset.videoCodec ? ` · ${asset.videoCodec}` : ''}
                        </p>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold capitalize shrink-0 ${
                          asset.status === 'completed'
                            ? 'text-teal-400'
                            : asset.status === 'failed'
                            ? 'text-rose-400'
                            : asset.status === 'processing'
                            ? 'text-amber-300'
                            : 'text-sky-300'
                        }`}
                      >
                        {asset.status === 'completed' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : asset.status === 'failed' ? (
                          <AlertCircle className="w-3.5 h-3.5" />
                        ) : (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        )}
                        {asset.status}
                      </span>
                    </div>

                    {/* Progress bar for active jobs */}
                    {(asset.status === 'pending' ||
                      asset.status === 'uploading' ||
                      asset.status === 'processing') && (
                      <div className="space-y-1">
                        <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                          <div
                            className="h-full bg-amber-400 transition-all duration-500"
                            style={{ width: `${Math.max(4, asset.progressPercent)}%` }}
                          />
                        </div>
                        <p className="text-[11px] text-slate-300 tabular-nums">
                          {asset.processingStage} ({asset.progressPercent}%)
                        </p>
                      </div>
                    )}

                    {asset.status === 'failed' && asset.errorMessage && (
                      <p className="text-xs text-rose-300">{asset.errorMessage}</p>
                    )}

                    {/* Size & HLS details */}
                    <p className="text-[11px] font-mono text-slate-300 tabular-nums">
                      Original: {formatBytes(asset.originalSizeBytes)}
                      {asset.compressedSizeBytes > 0 && (
                        <>
                          {' · '}Optimized: {formatBytes(asset.compressedSizeBytes)}
                          {asset.savingsPercent > 0 ? ` (-${asset.savingsPercent}%)` : ''}
                        </>
                      )}
                      {asset.hlsSizeBytes > 0 ? ` · HLS: ${formatBytes(asset.hlsSizeBytes)}` : ''}
                      {asset.renditions.length > 0 &&
                        ` · Qualities: ${asset.renditions.map((r) => r.label).join(', ')}`}
                    </p>

                    {/* Action buttons */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {asset.status === 'completed' && asset.streamUrl && (
                        <button
                          onClick={() => {
                            setPreviewAsset(asset);
                            setPreviewSourceUrl(asset.streamUrl || '');
                          }}
                          className="min-h-[38px] px-3 rounded-lg bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center gap-1.5"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          Preview
                        </button>
                      )}
                      {asset.status === 'completed' && editableChannels.length > 0 && (
                        <button
                          onClick={() => {
                            setAttachModalAsset(asset);
                            setAttachTargetChannel(asset.attachedChannelId || editableChannels[0].id);
                          }}
                          className="min-h-[38px] px-3 rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold text-xs flex items-center gap-1.5"
                        >
                          <Radio className="w-3.5 h-3.5 text-teal-400" />
                          Attach to Live TV
                        </button>
                      )}
                      {asset.status === 'failed' && asset.hasOriginal && (
                        <button
                          onClick={() => void handleRetryAsset(asset.id)}
                          className="min-h-[38px] px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-semibold text-xs flex items-center gap-1.5"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                          Retry FFmpeg
                        </button>
                      )}
                      {isAdmin && asset.hasOriginal && (
                        <button
                          onClick={() => void handleDeleteOriginal(asset.id)}
                          disabled={!canDeleteOriginal}
                          title={
                            canDeleteOriginal
                              ? 'Delete original upload while keeping optimized copy'
                              : 'Cannot delete the only valid playback copy'
                          }
                          className="min-h-[38px] px-3 rounded-lg bg-white/8 hover:bg-white/15 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 font-semibold text-xs"
                        >
                          Delete Original
                        </button>
                      )}
                      <button
                        onClick={() => void handleDeleteAsset(asset.id)}
                        aria-label={`Delete ${asset.title}`}
                        className="min-h-[38px] px-3 rounded-lg bg-white/6 hover:bg-rose-500/20 text-slate-300 hover:text-rose-200 text-xs font-semibold flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Preview Modal (Aspect-ratio preserving + quality switcher) */}
      {previewAsset && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-3xl rounded-2xl bg-[#161920] border border-white/10 overflow-hidden shadow-2xl">
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="font-display text-sm sm:text-base font-bold text-white truncate">
                  {previewAsset.title}
                </h3>
                <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {previewAsset.width}×{previewAsset.height} · {formatDuration(previewAsset.durationSeconds)} ·{' '}
                  {formatBytes(previewAsset.compressedSizeBytes || previewAsset.originalSizeBytes)}
                </p>
              </div>
              <button
                onClick={() => {
                  setPreviewAsset(null);
                  setPreviewSourceUrl('');
                }}
                aria-label="Close preview"
                className="min-h-[40px] min-w-[40px] rounded-xl bg-white/8 hover:bg-white/15 text-white flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-black flex items-center justify-center max-h-[65vh]">
              <video
                key={previewSourceUrl}
                src={previewSourceUrl}
                controls
                autoPlay
                playsInline
                className="max-h-[65vh] w-full object-contain bg-black"
              />
            </div>
            <div className="px-4 py-3 border-t border-white/10 flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-slate-400 mr-1">Quality:</span>
              {previewAsset.streamUrl && (
                <button
                  onClick={() => setPreviewSourceUrl(previewAsset.streamUrl || '')}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold ${
                    previewSourceUrl === previewAsset.streamUrl
                      ? 'bg-teal-500 text-slate-950'
                      : 'bg-white/8 text-slate-200 hover:bg-white/15'
                  }`}
                >
                  Optimized MP4
                </button>
              )}
              {previewAsset.hlsMasterUrl && (
                <button
                  onClick={() => setPreviewSourceUrl(previewAsset.hlsMasterUrl || '')}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold ${
                    previewSourceUrl === previewAsset.hlsMasterUrl
                      ? 'bg-teal-500 text-slate-950'
                      : 'bg-white/8 text-slate-200 hover:bg-white/15'
                  }`}
                >
                  Auto HLS
                </button>
              )}
              {previewAsset.renditions.map((r) => (
                <button
                  key={r.label}
                  onClick={() => setPreviewSourceUrl(r.url)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold ${
                    previewSourceUrl === r.url
                      ? 'bg-teal-500 text-slate-950'
                      : 'bg-white/8 text-slate-200 hover:bg-white/15'
                  }`}
                >
                  {r.label}
                </button>
              ))}
              {previewAsset.hasHls && (
                <span className="text-[10px] text-slate-500 ml-auto">
                  HLS plays natively on Safari, iOS & Android Chrome; MP4 plays everywhere.
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Attach to Live TV Channel Modal */}
      {attachModalAsset && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleAttachToChannel}
            className="w-full max-w-md rounded-2xl bg-[#161920] border border-white/10 p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-bold text-white">Attach to Live TV</h3>
                <p className="text-xs text-slate-400 mt-0.5">{attachModalAsset.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setAttachModalAsset(null)}
                className="min-h-[36px] min-w-[36px] rounded-lg bg-white/8 text-slate-200 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <select
              required
              value={attachTargetChannel}
              onChange={(e) => setAttachTargetChannel(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
            >
              {editableChannels.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  CH {ch.channelNumber} · {ch.name}
                </option>
              ))}
            </select>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setAttachModalAsset(null)}
                className="min-h-[40px] px-4 rounded-xl bg-white/8 text-slate-200 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs"
              >
                Attach Stream
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
