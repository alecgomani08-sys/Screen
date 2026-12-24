import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db, getConfig } from './db.ts';
import { safeResolveInDir } from './mediaVault.ts';

export type CompressionPreset = 'data_saver' | 'standard_hd' | 'high_quality' | 'original';

export interface MediaRendition {
  label: string; // '360p' | '480p' | '720p' | '1080p'
  height: number;
  width: number;
  bandwidth: number; // bps
  playlistPath: string; // relative path inside hls dir
}

export interface VideoProbeInfo {
  width: number;
  height: number;
  durationSeconds: number;
  videoCodec: string;
  audioCodec: string;
  format: string;
  bitrate: number;
  hasAudio: boolean;
}

const STORAGE_ROOT = path.resolve(process.cwd(), 'data', 'vault');
export const ORIGINALS_DIR = path.join(STORAGE_ROOT, 'originals');
export const OPTIMIZED_DIR = path.join(STORAGE_ROOT, 'optimized');
export const HLS_ROOT_DIR = path.join(STORAGE_ROOT, 'hls');
export const THUMBS_DIR = path.join(STORAGE_ROOT, 'thumbnails');
export const CHUNKS_ROOT_DIR = path.join(STORAGE_ROOT, 'chunks');

for (const dir of [STORAGE_ROOT, ORIGINALS_DIR, OPTIMIZED_DIR, HLS_ROOT_DIR, THUMBS_DIR, CHUNKS_ROOT_DIR]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export const PRESET_OPTIONS: Record<
  CompressionPreset,
  {
    label: string;
    description: string;
    maxHeight: number;
    crf: number;
    audioBitrate: string;
    maxRenditions: Array<{ label: string; height: number; videoBitrate: string; bandwidth: number }>;
  }
> = {
  data_saver: {
    label: 'Data Saver',
    description: 'Fastest uploads & lowest mobile data use (up to 480p, H.264/AAC)',
    maxHeight: 480,
    crf: 30,
    audioBitrate: '64k',
    maxRenditions: [
      { label: '360p', height: 360, videoBitrate: '500k', bandwidth: 580000 },
      { label: '480p', height: 480, videoBitrate: '850k', bandwidth: 950000 },
    ],
  },
  standard_hd: {
    label: 'Standard HD',
    description: 'Balanced clarity & size for most viewers (up to 720p, H.264/AAC)',
    maxHeight: 720,
    crf: 25,
    audioBitrate: '96k',
    maxRenditions: [
      { label: '360p', height: 360, videoBitrate: '500k', bandwidth: 580000 },
      { label: '480p', height: 480, videoBitrate: '900k', bandwidth: 1000000 },
      { label: '720p', height: 720, videoBitrate: '1800k', bandwidth: 1950000 },
    ],
  },
  high_quality: {
    label: 'High Quality',
    description: 'Crisp full HD streaming with adaptive ladder (up to 1080p)',
    maxHeight: 1080,
    crf: 21,
    audioBitrate: '128k',
    maxRenditions: [
      { label: '360p', height: 360, videoBitrate: '550k', bandwidth: 630000 },
      { label: '480p', height: 480, videoBitrate: '950k', bandwidth: 1050000 },
      { label: '720p', height: 720, videoBitrate: '2000k', bandwidth: 2150000 },
      { label: '1080p', height: 1080, videoBitrate: '3500k', bandwidth: 3700000 },
    ],
  },
  original: {
    label: 'Original Quality',
    description: 'Keep full source resolution & generate thumbnail + adaptive HLS',
    maxHeight: 2160,
    crf: 18,
    audioBitrate: '192k',
    maxRenditions: [
      { label: '360p', height: 360, videoBitrate: '550k', bandwidth: 630000 },
      { label: '480p', height: 480, videoBitrate: '950k', bandwidth: 1050000 },
      { label: '720p', height: 720, videoBitrate: '2000k', bandwidth: 2150000 },
      { label: '1080p', height: 1080, videoBitrate: '3800k', bandwidth: 4000000 },
    ],
  },
};

function runBinary(cmd: string, args: string[], timeoutMs = 10 * 60 * 1000): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      reject(new Error(`${cmd} timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    proc.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 64000) stderr = stderr.slice(-32000);
    });
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`${cmd} exited with code ${code}: ${stderr.slice(-400)}`));
      }
    });
  });
}

export async function probeVideo(filePath: string): Promise<VideoProbeInfo> {
  const { stdout } = await runBinary(
    'ffprobe',
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    30_000
  );
  const data = JSON.parse(stdout) as {
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      tags?: Record<string, string>;
      side_data_list?: Array<{ rotation?: number }>;
    }>;
    format?: { duration?: string; format_name?: string; bit_rate?: string };
  };

  const vStream = (data.streams || []).find((s) => s.codec_type === 'video');
  const aStream = (data.streams || []).find((s) => s.codec_type === 'audio');
  if (!vStream || !vStream.width || !vStream.height) {
    throw new Error('File does not contain a valid video stream.');
  }

  let width = vStream.width;
  let height = vStream.height;
  // Respect mobile rotation metadata so portrait videos remain portrait
  const rotateTag = Number(vStream.tags?.rotate || 0);
  const sideRotate = Number(vStream.side_data_list?.find((d) => typeof d.rotation === 'number')?.rotation || 0);
  const rotation = Math.abs(rotateTag || sideRotate) % 180;
  if (rotation === 90) {
    const tmp = width;
    width = height;
    height = tmp;
  }

  return {
    width,
    height,
    durationSeconds: Math.max(0, Number.parseFloat(data.format?.duration || '0') || 0),
    videoCodec: vStream.codec_name || 'unknown',
    audioCodec: aStream?.codec_name || '',
    format: data.format?.format_name || 'unknown',
    bitrate: Number.parseInt(data.format?.bit_rate || '0', 10) || 0,
    hasAudio: Boolean(aStream),
  };
}

export function safeDirSizeBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += safeDirSizeBytes(full);
    } else if (entry.isFile()) {
      total += fs.statSync(full).size;
    }
  }
  return total;
}

export function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export function computeScaleExpr(srcW: number, srcH: number, maxShortSide: number): { filter: string; w: number; h: number } {
  const isPortrait = srcH > srcW;
  if (isPortrait) {
    // Portrait: cap width at maxShortSide, preserve exact aspect ratio
    const targetW = Math.min(srcW, maxShortSide);
    const evenW = Math.max(2, targetW % 2 === 0 ? targetW : targetW - 1);
    const rawH = Math.round((srcH * evenW) / srcW);
    const evenH = Math.max(2, rawH % 2 === 0 ? rawH : rawH - 1);
    return { filter: `scale=${evenW}:${evenH}`, w: evenW, h: evenH };
  }
  // Landscape or square: cap height at maxShortSide, preserve exact aspect ratio
  const targetH = Math.min(srcH, maxShortSide);
  const evenH = Math.max(2, targetH % 2 === 0 ? targetH : targetH - 1);
  const rawW = Math.round((srcW * evenH) / srcH);
  const evenW = Math.max(2, rawW % 2 === 0 ? rawW : rawW - 1);
  return { filter: `scale=${evenW}:${evenH}`, w: evenW, h: evenH };
}

export function safeResolveHlsFile(hlsDirKey: string, relativeSubpath: string): string {
  const safeDir = safeResolveInDir(HLS_ROOT_DIR, hlsDirKey);
  const cleanedParts = relativeSubpath
    .split('/')
    .filter((p) => p && p !== '.' && p !== '..')
    .map((p) => p.replace(/[^a-zA-Z0-9._-]/g, '_'));
  if (cleanedParts.length === 0) {
    throw new Error('Invalid HLS path');
  }
  const resolved = path.resolve(safeDir, ...cleanedParts);
  if (!resolved.startsWith(safeDir + path.sep)) {
    throw new Error('Invalid HLS path traversal');
  }
  return resolved;
}

export function getMediaGlobalSettings(): { keepOriginalFiles: boolean; defaultPreset: CompressionPreset } {
  const keepRaw = getConfig('media_keep_original_files');
  const presetRaw = getConfig('media_default_preset');
  const preset: CompressionPreset =
    presetRaw === 'data_saver' ||
    presetRaw === 'standard_hd' ||
    presetRaw === 'high_quality' ||
    presetRaw === 'original'
      ? presetRaw
      : 'standard_hd';
  return {
    keepOriginalFiles: keepRaw === null ? true : keepRaw === '1' || keepRaw === 'true',
    defaultPreset: preset,
  };
}

function updateAsset(id: string, fields: Record<string, string | number | null>): void {
  const keys = Object.keys(fields);
  if (keys.length === 0) return;
  const setClause = keys.map((k) => `${k} = ?`).join(', ');
  const values = keys.map((k) => fields[k]);
  db.prepare(`UPDATE media_assets SET ${setClause}, updated_at = ? WHERE id = ?`).run(
    ...values,
    new Date().toISOString(),
    id
  );
}

const jobQueue: string[] = [];
let activeWorkerRunning = false;

export function enqueueMediaJob(assetId: string): void {
  if (!jobQueue.includes(assetId)) {
    jobQueue.push(assetId);
  }
  void drainQueue();
}

async function drainQueue(): Promise<void> {
  if (activeWorkerRunning) return;
  activeWorkerRunning = true;
  while (jobQueue.length > 0) {
    const id = jobQueue.shift()!;
    try {
      await processMediaAsset(id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Media processing failed.';
      console.error(`Media processing failed for ${id}:`, msg);
      updateAsset(id, {
        status: 'failed',
        processing_stage: 'Failed',
        error_message: msg.slice(0, 400),
      });
    }
  }
  activeWorkerRunning = false;
}

async function processMediaAsset(assetId: string): Promise<void> {
  const row = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(assetId) as
    | {
        id: string;
        title: string;
        preset: CompressionPreset;
        original_file_key: string;
        original_size_bytes: number;
        keep_original: number;
        attached_channel_id: string | null;
      }
    | undefined;
  if (!row || !row.original_file_key) return;

  const originalPath = safeResolveInDir(ORIGINALS_DIR, row.original_file_key);
  if (!fs.existsSync(originalPath)) {
    throw new Error('Original uploaded file could not be found on disk.');
  }

  updateAsset(assetId, {
    status: 'processing',
    progress_percent: 10,
    processing_stage: 'Validating video integrity',
    error_message: '',
  });

  const info = await probeVideo(originalPath);
  const presetCfg = PRESET_OPTIONS[row.preset] || PRESET_OPTIONS.standard_hd;
  const origSize = fs.statSync(originalPath).size;

  updateAsset(assetId, {
    width: info.width,
    height: info.height,
    duration_seconds: info.durationSeconds,
    video_codec: info.videoCodec,
    audio_codec: info.audioCodec,
    source_format: info.format,
    original_size_bytes: origSize,
    progress_percent: 25,
    processing_stage: 'Generating thumbnail preview',
  });

  // 1. Generate aspect-ratio-preserved JPEG thumbnail
  const thumbKey = `${assetId}_thumb.jpg`;
  const thumbPath = safeResolveInDir(THUMBS_DIR, thumbKey);
  const seekSec = info.durationSeconds > 2 ? Math.min(info.durationSeconds * 0.2, 5) : 0;
  const thumbScale = computeScaleExpr(info.width, info.height, 480);
  await runBinary(
    'ffmpeg',
    [
      '-y',
      '-ss',
      seekSec.toFixed(2),
      '-i',
      originalPath,
      '-frames:v',
      '1',
      '-vf',
      thumbScale.filter,
      '-q:v',
      '3',
      thumbPath,
    ],
    60_000
  );

  // 2. Transcode optimized MP4 (H.264/AAC, faststart, exact aspect ratio)
  updateAsset(assetId, {
    thumbnail_key: thumbKey,
    progress_percent: 45,
    processing_stage:
      row.preset === 'original' ? 'Copying original MP4 master' : `Compressing with ${presetCfg.label} (H.264/AAC)`,
  });

  const optimizedKey = `${assetId}_opt.mp4`;
  const optimizedPath = safeResolveInDir(OPTIMIZED_DIR, optimizedKey);

  if (row.preset === 'original' && info.videoCodec === 'h264') {
    // Remux cleanly with faststart without losing quality
    const args = ['-y', '-i', originalPath, '-c', 'copy', '-movflags', '+faststart', optimizedPath];
    await runBinary('ffmpeg', args, 5 * 60_000);
  } else {
    const scale = computeScaleExpr(info.width, info.height, presetCfg.maxHeight);
    const args = [
      '-y',
      '-i',
      originalPath,
      '-vf',
      scale.filter,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      String(presetCfg.crf),
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
    ];
    if (info.hasAudio) {
      args.push('-c:a', 'aac', '-b:a', presetCfg.audioBitrate, '-ac', '2');
    } else {
      args.push('-an');
    }
    args.push(optimizedPath);
    await runBinary('ffmpeg', args, 10 * 60_000);
  }

  const optStat = fs.statSync(optimizedPath);

  // 3. Build adaptive HLS renditions (360p / 480p / 720p / 1080p) without upscaling
  updateAsset(assetId, {
    optimized_file_key: optimizedKey,
    compressed_size_bytes: optStat.size,
    progress_percent: 70,
    processing_stage: 'Building adaptive HLS streaming levels',
  });

  const hlsDirKey = assetId;
  const hlsDir = safeResolveInDir(HLS_ROOT_DIR, hlsDirKey);
  if (fs.existsSync(hlsDir)) {
    fs.rmSync(hlsDir, { recursive: true, force: true });
  }
  fs.mkdirSync(hlsDir, { recursive: true });

  const shortSide = Math.min(info.width, info.height);
  const applicableRenditions = presetCfg.maxRenditions.filter(
    (r, idx) => idx === 0 || r.height <= shortSide
  );

  const builtRenditions: MediaRendition[] = [];
  for (let i = 0; i < applicableRenditions.length; i += 1) {
    const r = applicableRenditions[i];
    const rDir = path.join(hlsDir, r.label);
    fs.mkdirSync(rDir, { recursive: true });
    const scale = computeScaleExpr(info.width, info.height, r.height);
    const playlistPath = path.join(rDir, 'playlist.m3u8');
    const segPattern = path.join(rDir, 'seg_%03d.ts');

    const args = [
      '-y',
      '-i',
      optimizedPath,
      '-vf',
      scale.filter,
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-profile:v',
      'main',
      '-b:v',
      r.videoBitrate,
      '-maxrate',
      r.videoBitrate,
      '-bufsize',
      `${Number.parseInt(r.videoBitrate, 10) * 2}k`,
      '-pix_fmt',
      'yuv420p',
      '-g',
      '48',
      '-keyint_min',
      '48',
      '-sc_threshold',
      '0',
    ];
    if (info.hasAudio) {
      args.push('-c:a', 'aac', '-b:a', i === 0 ? '64k' : '96k', '-ac', '2');
    } else {
      args.push('-an');
    }
    args.push(
      '-f',
      'hls',
      '-hls_time',
      '4',
      '-hls_playlist_type',
      'vod',
      '-hls_segment_filename',
      segPattern,
      playlistPath
    );

    await runBinary('ffmpeg', args, 10 * 60_000);
    builtRenditions.push({
      label: r.label,
      height: scale.h,
      width: scale.w,
      bandwidth: r.bandwidth,
      playlistPath: `${r.label}/playlist.m3u8`,
    });

    const pct = 70 + Math.round(((i + 1) / applicableRenditions.length) * 24);
    updateAsset(assetId, {
      progress_percent: pct,
      processing_stage: `Encoded ${r.label} adaptive stream (${i + 1}/${applicableRenditions.length})`,
    });
  }

  // Write HLS master playlist
  const masterLines = ['#EXTM3U', '#EXT-X-VERSION:3'];
  for (const r of builtRenditions) {
    masterLines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${r.bandwidth},RESOLUTION=${r.width}x${r.height}`);
    masterLines.push(r.playlistPath);
  }
  fs.writeFileSync(path.join(hlsDir, 'master.m3u8'), masterLines.join('\n') + '\n', 'utf8');

  const hlsSize = safeDirSizeBytes(hlsDir);

  // Clean up chunk staging directory if still present
  const chunkDir = safeResolveInDir(CHUNKS_ROOT_DIR, assetId);
  if (fs.existsSync(chunkDir)) {
    fs.rmSync(chunkDir, { recursive: true, force: true });
  }

  // Optional auto-delete original after verified optimized MP4 + HLS exist
  let finalOriginalKey = row.original_file_key;
  if (row.keep_original === 0 && fs.existsSync(optimizedPath) && optStat.size > 0) {
    fs.unlinkSync(originalPath);
    finalOriginalKey = '';
  }

  // If attached to a Live TV channel, copy optimized MP4 into trailers dir (or link via stream URL)
  if (row.attached_channel_id) {
    const ch = db.prepare('SELECT id FROM live_channels WHERE id = ?').get(row.attached_channel_id) as
      | { id: string }
      | undefined;
    if (ch) {
      db.prepare(
        `UPDATE live_channels
         SET source_type = 'url', external_stream_url = ?, duration_seconds = ?, poster_url = ?, is_active = 1
         WHERE id = ?`
      ).run(
        `/api/media/assets/${encodeURIComponent(assetId)}/stream`,
        Math.max(10, Math.round(info.durationSeconds || 60)),
        `/api/media/assets/${encodeURIComponent(assetId)}/thumbnail`,
        ch.id
      );
    }
  }

  updateAsset(assetId, {
    status: 'completed',
    progress_percent: 100,
    processing_stage: 'Ready to stream',
    original_file_key: finalOriginalKey,
    hls_dir_key: hlsDirKey,
    hls_size_bytes: hlsSize,
    renditions_json: JSON.stringify(builtRenditions),
  });
}

export function resumePendingMediaJobs(): void {
  const pending = db
    .prepare("SELECT id FROM media_assets WHERE status IN ('pending', 'processing') AND original_file_key != ''")
    .all() as Array<{ id: string }>;
  for (const row of pending) {
    enqueueMediaJob(row.id);
  }
}
