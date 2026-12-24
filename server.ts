import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { db, setConfig } from './server/db.ts';
import {
  claimAdminPasscodeOnce,
  getAdminBootstrapStatus,
  hashPassword,
  loadUserById,
  optionalAuth,
  requireAuth,
  requireRole,
  signToken,
  verifyAdminPasscode,
  verifyPassword,
  verifyToken,
  type AuthenticatedRequest,
  type UserRole,
} from './server/auth.ts';
import { mediaVault, safeResolveInDir, streamVideoWithRange } from './server/mediaVault.ts';
import {
  CHUNKS_ROOT_DIR,
  HLS_ROOT_DIR,
  OPTIMIZED_DIR,
  ORIGINALS_DIR,
  THUMBS_DIR,
  computeFileSha256,
  enqueueMediaJob,
  getMediaGlobalSettings,
  resumePendingMediaJobs,
  safeResolveHlsFile,
  type CompressionPreset,
  type MediaRendition,
} from './server/mediaProcessor.ts';
import { paymentAdapter } from './server/paymentAdapter.ts';
import { seedDatabaseIfEmpty } from './server/seed.ts';
import { buildProjectZipBuffer } from './server/zipExport.ts';

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function parseEmbedUrl(raw: string): string | null {
  if (!isSafeHttpUrl(raw)) return null;
  try {
    const parsed = new URL(raw.trim());
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();

    if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (parsed.pathname.startsWith('/embed/')) {
        const vid = parsed.pathname.split('/embed/')[1]?.split('/')[0];
        if (vid && /^[a-zA-Z0-9_-]{6,20}$/.test(vid)) {
          return `https://www.youtube.com/embed/${vid}?autoplay=1&rel=0`;
        }
      }
      if (parsed.pathname.startsWith('/live/')) {
        const vid = parsed.pathname.split('/live/')[1]?.split('/')[0];
        if (vid && /^[a-zA-Z0-9_-]{6,20}$/.test(vid)) {
          return `https://www.youtube.com/embed/${vid}?autoplay=1&rel=0`;
        }
      }
      const vid = parsed.searchParams.get('v');
      if (vid && /^[a-zA-Z0-9_-]{6,20}$/.test(vid)) {
        return `https://www.youtube.com/embed/${vid}?autoplay=1&rel=0`;
      }
      return null;
    }

    if (host === 'youtu.be') {
      const vid = parsed.pathname.slice(1).split('/')[0];
      if (vid && /^[a-zA-Z0-9_-]{6,20}$/.test(vid)) {
        return `https://www.youtube.com/embed/${vid}?autoplay=1&rel=0`;
      }
      return null;
    }

    if (host === 'vimeo.com') {
      const vid = parsed.pathname.slice(1).split('/')[0];
      if (vid && /^\d{5,15}$/.test(vid)) {
        return `https://player.vimeo.com/video/${vid}?autoplay=1`;
      }
      return null;
    }

    if (host === 'player.vimeo.com' && parsed.pathname.startsWith('/video/')) {
      const vid = parsed.pathname.split('/video/')[1]?.split('/')[0];
      if (vid && /^\d{5,15}$/.test(vid)) {
        return `https://player.vimeo.com/video/${vid}?autoplay=1`;
      }
      return null;
    }

    return null;
  } catch {
    return null;
  }
}

interface LiveChannelRow {
  id: string;
  channel_number: number;
  name: string;
  category: string;
  tagline: string;
  now_playing_title: string;
  now_playing_desc: string;
  up_next_title: string;
  up_next_time: string;
  stream_file_key: string;
  source_type?: string;
  external_stream_url?: string;
  owner_user_id?: string | null;
  duration_seconds: number;
  poster_url: string;
  accent_color: string;
  is_ad_supported: number;
  is_active: number;
  created_at: string;
}

interface AdCampaignRow {
  id: string;
  sponsor_name: string;
  headline: string;
  description: string;
  cta_label: string;
  cta_url: string;
  placement: 'preroll' | 'midroll' | 'banner';
  video_file_key: string;
  duration_seconds: number;
  skip_after_seconds: number;
  accent_color: string;
  is_active: number;
  impressions_count: number;
  created_at: string;
}

interface ChannelScheduleRow {
  id: string;
  channel_id: string;
  title: string;
  description: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  day_of_week: string;
  created_at: string;
}

function serializeScheduleSlot(row: ChannelScheduleRow) {
  return {
    id: row.id,
    channelId: row.channel_id,
    title: row.title,
    description: row.description || '',
    startTime: row.start_time,
    endTime: row.end_time,
    durationMinutes: row.duration_minutes,
    dayOfWeek: row.day_of_week || 'daily',
    createdAt: row.created_at,
  };
}

function parseHHMM(hhmm: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return -1;
  const h = Number.parseInt(match[1], 10);
  const m = Number.parseInt(match[2], 10);
  if (h < 0 || h > 23 || m < 0 || m > 59) return -1;
  return h * 60 + m;
}

function calcDurationMinutes(startTime: string, endTime: string): number {
  const s = parseHHMM(startTime);
  const e = parseHHMM(endTime);
  if (s < 0 || e < 0) return 0;
  if (e > s) return e - s;
  if (e < s) return 1440 - s + e;
  return 1440;
}

function serializeChannel(row: LiveChannelRow) {
  const dur = Math.max(1, row.duration_seconds || 18);
  const liveOffsetSeconds = Math.floor(Date.now() / 1000) % dur;
  const sourceType: 'upload' | 'url' | 'embed' =
    row.source_type === 'url' || row.source_type === 'embed' ? row.source_type : 'upload';
  const externalStreamUrl = row.external_stream_url || '';
  const embedUrl = sourceType === 'embed' ? parseEmbedUrl(externalStreamUrl) : null;
  const isInternalMediaUrl =
    sourceType === 'url' && externalStreamUrl.startsWith('/api/media/assets/');
  const streamUrl =
    sourceType === 'url'
      ? isInternalMediaUrl || isSafeHttpUrl(externalStreamUrl)
        ? externalStreamUrl
        : ''
      : sourceType === 'embed'
      ? ''
      : `/api/live-channels/${encodeURIComponent(row.id)}/stream`;

  // Real check: never report a channel as LIVE when it has no valid playable source
  let hasStream = false;
  if (sourceType === 'embed') {
    hasStream = Boolean(embedUrl);
  } else if (sourceType === 'url') {
    hasStream = Boolean(streamUrl);
  } else {
    hasStream = Boolean(row.stream_file_key) && mediaVault.hasTrailer(row.stream_file_key);
  }

  const scheduleRows = db
    .prepare(
      'SELECT * FROM channel_schedules WHERE channel_id = ? ORDER BY start_time ASC, id ASC'
    )
    .all(row.id) as unknown as ChannelScheduleRow[];

  return {
    id: row.id,
    channelNumber: row.channel_number,
    name: row.name,
    category: row.category,
    tagline: row.tagline,
    nowPlayingTitle: row.now_playing_title,
    nowPlayingDesc: row.now_playing_desc,
    upNextTitle: row.up_next_title,
    upNextTime: row.up_next_time,
    sourceType,
    externalStreamUrl,
    embedUrl,
    ownerUserId: row.owner_user_id || null,
    streamUrl,
    hasStream,
    durationSeconds: dur,
    liveOffsetSeconds,
    posterUrl: row.poster_url || '',
    accentColor: row.accent_color || '#14b8a6',
    isAdSupported: row.is_ad_supported === 1,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    schedule: scheduleRows.map(serializeScheduleSlot),
  };
}

interface MediaAssetRow {
  id: string;
  owner_user_id: string;
  title: string;
  original_filename: string;
  mime_type: string;
  source_format: string;
  sha256_hash: string;
  preset: CompressionPreset;
  status: 'pending' | 'uploading' | 'processing' | 'completed' | 'failed';
  progress_percent: number;
  processing_stage: string;
  error_message: string;
  original_size_bytes: number;
  compressed_size_bytes: number;
  hls_size_bytes: number;
  width: number;
  height: number;
  duration_seconds: number;
  video_codec: string;
  audio_codec: string;
  original_file_key: string;
  optimized_file_key: string;
  hls_dir_key: string;
  thumbnail_key: string;
  renditions_json: string;
  keep_original: number;
  total_chunks: number;
  received_chunks: number;
  attached_channel_id: string | null;
  created_at: string;
  updated_at: string;
}

function serializeMediaAsset(row: MediaAssetRow) {
  let rawRenditions: MediaRendition[] = [];
  try {
    rawRenditions = JSON.parse(row.renditions_json || '[]') as MediaRendition[];
  } catch {
    rawRenditions = [];
  }
  const hasOriginal =
    Boolean(row.original_file_key) &&
    (() => {
      try {
        return fs.existsSync(safeResolveInDir(ORIGINALS_DIR, row.original_file_key));
      } catch {
        return false;
      }
    })();
  const hasOptimized =
    Boolean(row.optimized_file_key) &&
    (() => {
      try {
        return fs.existsSync(safeResolveInDir(OPTIMIZED_DIR, row.optimized_file_key));
      } catch {
        return false;
      }
    })();
  const hasHls =
    Boolean(row.hls_dir_key) &&
    (() => {
      try {
        return fs.existsSync(path.join(safeResolveInDir(HLS_ROOT_DIR, row.hls_dir_key), 'master.m3u8'));
      } catch {
        return false;
      }
    })();
  const hasThumb =
    Boolean(row.thumbnail_key) &&
    (() => {
      try {
        return fs.existsSync(safeResolveInDir(THUMBS_DIR, row.thumbnail_key));
      } catch {
        return false;
      }
    })();

  const origBytes = row.original_size_bytes || 0;
  const compBytes = row.compressed_size_bytes || 0;
  const savingsPercent =
    origBytes > 0 && compBytes > 0
      ? Math.max(0, Math.round((1 - compBytes / origBytes) * 100))
      : 0;

  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    title: row.title,
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    sourceFormat: row.source_format || '',
    sha256Hash: row.sha256_hash || '',
    preset: row.preset,
    status: row.status,
    progressPercent: row.progress_percent || 0,
    processingStage: row.processing_stage || '',
    errorMessage: row.error_message || '',
    originalSizeBytes: origBytes,
    compressedSizeBytes: compBytes,
    hlsSizeBytes: row.hls_size_bytes || 0,
    savingsPercent,
    width: row.width || 0,
    height: row.height || 0,
    durationSeconds: row.duration_seconds || 0,
    videoCodec: row.video_codec || '',
    audioCodec: row.audio_codec || '',
    hasOriginal,
    hasOptimized,
    hasHls,
    thumbnailUrl: hasThumb ? `/api/media/assets/${encodeURIComponent(row.id)}/thumbnail` : null,
    streamUrl: hasOptimized
      ? `/api/media/assets/${encodeURIComponent(row.id)}/stream`
      : hasOriginal
      ? `/api/media/assets/${encodeURIComponent(row.id)}/stream`
      : null,
    hlsMasterUrl: hasHls ? `/api/media/assets/${encodeURIComponent(row.id)}/hls/master.m3u8` : null,
    renditions: rawRenditions.map((r) => ({
      ...r,
      url: `/api/media/assets/${encodeURIComponent(row.id)}/hls/${r.playlistPath}`,
    })),
    keepOriginal: row.keep_original === 1,
    totalChunks: row.total_chunks || 0,
    receivedChunks: row.received_chunks || 0,
    attachedChannelId: row.attached_channel_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function serializeAd(row: AdCampaignRow) {
  return {
    id: row.id,
    sponsorName: row.sponsor_name,
    headline: row.headline,
    description: row.description,
    ctaLabel: row.cta_label,
    ctaUrl: row.cta_url,
    placement: row.placement,
    videoUrl: row.video_file_key ? `/api/ads/${encodeURIComponent(row.id)}/stream` : null,
    durationSeconds: row.duration_seconds || 8,
    skipAfterSeconds: row.skip_after_seconds || 5,
    accentColor: row.accent_color || '#14b8a6',
    isActive: row.is_active === 1,
    impressionsCount: row.impressions_count || 0,
    createdAt: row.created_at,
  };
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 80 * 1024 * 1024, // 80 MB cap per uploaded file in demo runtime
    files: 3,
  },
});

interface FilmRow {
  id: string;
  title: string;
  logline: string;
  synopsis: string;
  genre: string;
  category_slug: string;
  release_year: number;
  duration_seconds: number;
  director: string;
  country: string;
  price_credits: number;
  poster_url: string;
  banner_url: string | null;
  poster_theme: string;
  trailer_file_key: string;
  movie_compressed_key: string;
  original_size_bytes: number;
  compressed_size_bytes: number;
  compression_codec: string;
  checksum_sha256: string;
  is_featured_banner: number;
  is_popular_trailer: number;
  is_comedy_pick: number;
  status: 'pending' | 'approved' | 'rejected';
  rejection_reason: string;
  distributor_id: string;
  created_at: string;
  updated_at: string;
  distributor_name?: string;
  company_name?: string | null;
}

function serializeFilm(row: FilmRow, includeVaultDetails = false) {
  let posterTheme: Record<string, string> = {};
  try {
    posterTheme = JSON.parse(row.poster_theme || '{}') as Record<string, string>;
  } catch {
    posterTheme = {};
  }
  const base = {
    id: row.id,
    title: row.title,
    logline: row.logline,
    synopsis: row.synopsis,
    genre: row.genre,
    categorySlug: row.category_slug,
    releaseYear: row.release_year,
    durationSeconds: row.duration_seconds,
    director: row.director,
    country: row.country,
    priceCredits: row.price_credits,
    posterUrl: row.poster_url,
    bannerUrl: row.banner_url,
    posterTheme,
    trailerUrl: `/api/trailers/${encodeURIComponent(row.id)}/stream`,
    isFeaturedBanner: row.is_featured_banner === 1,
    isPopularTrailer: row.is_popular_trailer === 1,
    isComedyPick: row.is_comedy_pick === 1,
    status: row.status,
    rejectionReason: row.rejection_reason || '',
    distributorId: row.distributor_id,
    distributorName: row.company_name || row.distributor_name || 'Independent',
    createdAt: row.created_at,
    compressionSummary: {
      codec: row.compression_codec,
      originalSizeBytes: row.original_size_bytes,
      compressedSizeBytes: row.compressed_size_bytes,
      savingsPercent:
        row.original_size_bytes > 0
          ? Math.max(0, Math.round((1 - row.compressed_size_bytes / row.original_size_bytes) * 100))
          : 0,
    },
  };
  if (includeVaultDetails) {
    return {
      ...base,
      movieCompressedKey: row.movie_compressed_key,
      checksumSha256: row.checksum_sha256,
    };
  }
  return base;
}

// ---------- AUTH & ACCOUNT ROUTES ----------

app.get('/api/auth/me', optionalAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user || null });
});

app.get('/api/auth/admin-status', (_req, res) => {
  res.json(getAdminBootstrapStatus());
});

app.post('/api/auth/register', (req, res) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
    const wantsDistributor = req.body?.role === 'distributor' || req.body?.requestDistributor === true;
    const distributorStatus = wantsDistributor ? 'pending' : 'none';
    const distributorRequestNote =
      wantsDistributor && typeof req.body?.distributorRequestNote === 'string'
        ? req.body.distributorRequestNote.trim().slice(0, 400)
        : '';
    const companyName =
      typeof req.body?.companyName === 'string' && req.body.companyName.trim().length > 0
        ? req.body.companyName.trim().slice(0, 100)
        : null;

    if (!email || !email.includes('@') || email.length > 160) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    if (!displayName || displayName.length < 2 || displayName.length > 80) {
      res.status(400).json({ error: 'Display name must be between 2 and 80 characters.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const userId = `usr_${crypto.randomBytes(6).toString('hex')}`;
    const { hash, salt } = hashPassword(password);
    const now = new Date().toISOString();
    const welcomeCredits = 60;

    // All new accounts start as viewers; distributor access requires admin approval.
    db.exec('BEGIN');
    try {
      db.prepare(
        `INSERT INTO users
         (id, email, display_name, role, distributor_status, distributor_request_note, distributor_rejection_reason,
          company_name, bio, password_hash, password_salt, wallet_credits, is_active, created_at)
         VALUES (?, ?, ?, 'viewer', ?, ?, '', ?, '', ?, ?, ?, 1, ?)`
      ).run(
        userId,
        email,
        displayName,
        distributorStatus,
        distributorRequestNote,
        companyName,
        hash,
        salt,
        welcomeCredits,
        now
      );

      db.prepare(
        `INSERT INTO wallet_transactions
         (id, user_id, type, amount_credits, balance_after, description, provider, reference_code, film_id, created_at)
         VALUES (?, ?, 'signup_bonus', ?, ?, ?, 'demo_credit_adapter', ?, NULL, ?)`
      ).run(
        `tx_${crypto.randomBytes(6).toString('hex')}`,
        userId,
        welcomeCredits,
        welcomeCredits,
        'Welcome demo credits on registration',
        `WELCOME-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        now
      );
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const user = loadUserById(userId);
    const token = signToken(userId, 'viewer');
    res.status(201).json({ token, user });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Unable to create account right now.' });
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const row = db
      .prepare(
        `SELECT id, password_hash, password_salt, role, is_active
         FROM users WHERE email = ?`
      )
      .get(email) as
      | { id: string; password_hash: string; password_salt: string; role: UserRole; is_active: number }
      | undefined;

    if (!row || !verifyPassword(password, row.password_hash, row.password_salt)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (row.is_active !== 1) {
      res.status(403).json({ error: 'This account has been suspended by an administrator.' });
      return;
    }

    const user = loadUserById(row.id);
    const token = signToken(row.id, row.role);
    res.json({ token, user });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Sign in failed.' });
  }
});

app.post('/api/auth/admin-claim', (req, res) => {
  try {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const displayName =
      typeof req.body?.displayName === 'string' && req.body.displayName.trim()
        ? req.body.displayName.trim()
        : 'Platform Administrator';
    const emailInput =
      typeof req.body?.email === 'string' && req.body.email.trim().includes('@')
        ? req.body.email.trim().toLowerCase()
        : 'admin@screenit.local';

    if (passcode.length < 8 || passcode.length > 128) {
      res.status(400).json({ error: 'Admin passcode must be at least 8 characters.' });
      return;
    }

    const claimed = claimAdminPasscodeOnce(passcode);
    if (!claimed) {
      res.status(409).json({ error: 'Admin access is already configured. Please sign in with the admin passcode.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(emailInput) as
      | { id: string }
      | undefined;
    const now = new Date().toISOString();
    const { hash, salt } = hashPassword(passcode);

    let adminId: string;
    if (existing) {
      adminId = existing.id;
      db.prepare("UPDATE users SET role = 'admin', password_hash = ?, password_salt = ? WHERE id = ?").run(
        hash,
        salt,
        adminId
      );
    } else {
      adminId = `usr_admin_${crypto.randomBytes(4).toString('hex')}`;
      db.prepare(
        `INSERT INTO users
         (id, email, display_name, role, company_name, bio, password_hash, password_salt, wallet_credits, is_active, created_at)
         VALUES (?, ?, ?, 'admin', 'screenit Operations', 'Platform Administrator', ?, ?, 500, 1, ?)`
      ).run(adminId, emailInput, displayName, hash, salt, now);
    }

    const user = loadUserById(adminId);
    const token = signToken(adminId, 'admin');
    res.status(201).json({ token, user });
  } catch (err) {
    console.error('Admin claim error:', err);
    res.status(500).json({ error: 'Failed to claim admin console.' });
  }
});

app.post('/api/auth/admin-login', (req, res) => {
  try {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const status = getAdminBootstrapStatus();
    if (!status.configuredViaEnv && !status.claimed) {
      res.status(400).json({ error: 'Admin console is not claimed yet. Use first-run setup.' });
      return;
    }
    if (!verifyAdminPasscode(passcode)) {
      res.status(401).json({ error: 'Incorrect administrator passcode.' });
      return;
    }

    let adminRow = db.prepare("SELECT id FROM users WHERE role = 'admin' AND is_active = 1 LIMIT 1").get() as
      | { id: string }
      | undefined;

    if (!adminRow) {
      const now = new Date().toISOString();
      const { hash, salt } = hashPassword(passcode);
      const adminId = `usr_admin_${crypto.randomBytes(4).toString('hex')}`;
      db.prepare(
        `INSERT INTO users
         (id, email, display_name, role, company_name, bio, password_hash, password_salt, wallet_credits, is_active, created_at)
         VALUES (?, 'admin@screenit.local', 'Platform Administrator', 'admin', 'screenit Operations', 'Platform Administrator', ?, ?, 500, 1, ?)`
      ).run(adminId, hash, salt, now);
      adminRow = { id: adminId };
    }

    const user = loadUserById(adminRow.id);
    const token = signToken(adminRow.id, 'admin');
    res.json({ token, user });
  } catch (err) {
    console.error('Admin login error:', err);
    res.status(500).json({ error: 'Admin verification failed.' });
  }
});

app.patch('/api/profile', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    let nextEmail = user.email;
    if (req.body?.email !== undefined) {
      if (typeof req.body.email !== 'string') {
        res.status(400).json({ error: 'Please provide a valid email address.' });
        return;
      }
      const normalized = req.body.email.trim().toLowerCase();
      const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!normalized || normalized.length > 160 || !emailPattern.test(normalized)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (normalized !== user.email.toLowerCase()) {
        const existing = db
          .prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id != ?')
          .get(normalized, user.id) as { id: string } | undefined;
        if (existing) {
          res.status(409).json({ error: 'An account with this email already exists.' });
          return;
        }
      }
      nextEmail = normalized;
    }

    const displayName =
      typeof req.body?.displayName === 'string' && req.body.displayName.trim().length >= 2
        ? req.body.displayName.trim().slice(0, 80)
        : user.displayName;
    const bio =
      typeof req.body?.bio === 'string' ? req.body.bio.trim().slice(0, 280) : user.bio;
    const companyName =
      typeof req.body?.companyName === 'string'
        ? req.body.companyName.trim().slice(0, 100) || null
        : user.companyName;

    // Viewers cannot self-elevate to distributor; requests are queued for admin approval.
    let nextDistributorStatus = user.distributorStatus;
    let nextRequestNote = user.distributorRequestNote;
    let nextRejectionReason = user.distributorRejectionReason;
    const requestedDistributor =
      req.body?.requestDistributor === true || req.body?.enableDistributor === true;
    if (requestedDistributor && user.role === 'viewer') {
      nextDistributorStatus = 'pending';
      nextRejectionReason = '';
      if (typeof req.body?.distributorRequestNote === 'string') {
        nextRequestNote = req.body.distributorRequestNote.trim().slice(0, 400);
      }
    }

    db.prepare(
      `UPDATE users
       SET email = ?, display_name = ?, bio = ?, company_name = ?,
           distributor_status = ?, distributor_request_note = ?, distributor_rejection_reason = ?
       WHERE id = ?`
    ).run(
      nextEmail,
      displayName,
      bio,
      companyName,
      nextDistributorStatus,
      nextRequestNote,
      nextRejectionReason,
      user.id
    );

    const updated = loadUserById(user.id);
    res.json({ user: updated });
  } catch (err) {
    console.error('Profile update error:', err);
    res.status(500).json({ error: 'Unable to update profile.' });
  }
});

// ---------- PUBLIC CATALOG & MEDIA ROUTES ----------

app.get('/api/catalog', optionalAuth, (req: AuthenticatedRequest, res) => {
  try {
    const films = db
      .prepare(
        `SELECT f.*, u.display_name as distributor_name, u.company_name
         FROM films f
         JOIN users u ON u.id = f.distributor_id
         WHERE f.status = 'approved'
         ORDER BY f.is_featured_banner DESC, f.created_at DESC`
      )
      .all() as unknown as FilmRow[];

    const categories = db
      .prepare('SELECT id, slug, name, description, sort_order FROM categories ORDER BY sort_order ASC, name ASC')
      .all();

    let ownedFilmIds: string[] = [];
    const progressMap: Record<string, { progressSeconds: number; durationSeconds: number; completed: boolean }> = {};

    if (req.user) {
      const purchases = db
        .prepare('SELECT film_id FROM purchases WHERE user_id = ?')
        .all(req.user.id) as { film_id: string }[];
      ownedFilmIds = purchases.map((p) => p.film_id);

      const progRows = db
        .prepare('SELECT film_id, progress_seconds, duration_seconds, completed FROM playback_progress WHERE user_id = ?')
        .all(req.user.id) as {
        film_id: string;
        progress_seconds: number;
        duration_seconds: number;
        completed: number;
      }[];
      for (const p of progRows) {
        progressMap[p.film_id] = {
          progressSeconds: p.progress_seconds,
          durationSeconds: p.duration_seconds,
          completed: p.completed === 1,
        };
      }
    }

    const serialized = films.map((f) => serializeFilm(f, false));
    const featuredBanners = serialized.filter((f) => f.isFeaturedBanner);
    const popularTrailers = serialized.filter((f) => f.isPopularTrailer);
    const comedyPicks = serialized.filter((f) => f.isComedyPick);

    res.json({
      films: serialized,
      featuredBanners: featuredBanners.length > 0 ? featuredBanners : serialized.slice(0, 3),
      popularTrailers: popularTrailers.length > 0 ? popularTrailers : serialized.slice(0, 4),
      comedyPicks: comedyPicks.length > 0 ? comedyPicks : serialized.filter((f) => f.categorySlug === 'comedy'),
      categories,
      ownedFilmIds,
      progressMap,
    });
  } catch (err) {
    console.error('Catalog error:', err);
    res.status(500).json({ error: 'Unable to load film catalog.' });
  }
});

app.get('/api/media/posters/:key', (req, res) => {
  try {
    const filePath = mediaVault.getPosterFilePath(req.params.key);
    if (!fs.existsSync(filePath)) {
      res.status(404).end();
      return;
    }
    res.sendFile(filePath);
  } catch {
    res.status(400).end();
  }
});

// ---------- LIVE TV CHANNELS ----------

app.get('/api/live-channels', (_req, res) => {
  try {
    const rows = db
      .prepare('SELECT * FROM live_channels WHERE is_active = 1 ORDER BY channel_number ASC, name ASC')
      .all() as unknown as LiveChannelRow[];
    res.json({ channels: rows.map(serializeChannel) });
  } catch (err) {
    console.error('Live channels error:', err);
    res.status(500).json({ error: 'Unable to load live TV channels.' });
  }
});

app.get('/api/live-channels/:id/stream', async (req, res) => {
  try {
    const row = db
      .prepare('SELECT stream_file_key, source_type FROM live_channels WHERE id = ? AND is_active = 1')
      .get(req.params.id) as { stream_file_key: string; source_type?: string } | undefined;
    if (!row || (row.source_type && row.source_type !== 'upload') || !mediaVault.hasTrailer(row.stream_file_key)) {
      res.status(404).json({ error: 'Live channel stream not available.' });
      return;
    }
    const streamPath = mediaVault.getTrailerFilePath(row.stream_file_key);
    await streamVideoWithRange(req, res, streamPath);
  } catch (err) {
    console.error('Live stream error:', err);
    res.status(500).json({ error: 'Failed to stream live channel.' });
  }
});

// Connect or upload a new Live TV channel (Distributors & Admins)
function handleSaveLiveChannel(req: AuthenticatedRequest, res: express.Response, existingId?: string) {
  try {
    const user = req.user!;
    const existing = existingId
      ? (db.prepare('SELECT * FROM live_channels WHERE id = ?').get(existingId) as LiveChannelRow | undefined)
      : undefined;

    if (existingId && !existing) {
      res.status(404).json({ error: 'Channel not found.' });
      return;
    }
    if (existing && user.role !== 'admin' && existing.owner_user_id !== user.id) {
      res.status(403).json({ error: 'You do not have permission to edit this channel.' });
      return;
    }

    const body = req.body || {};
    const name =
      typeof body.name === 'string' && body.name.trim()
        ? body.name.trim().slice(0, 80)
        : existing?.name || '';
    const category =
      typeof body.category === 'string' && body.category.trim()
        ? body.category.trim().slice(0, 40)
        : existing?.category || 'Movies';
    const tagline =
      typeof body.tagline === 'string' && body.tagline.trim()
        ? body.tagline.trim().slice(0, 140)
        : existing?.tagline || 'Live broadcast channel';
    const nowPlayingTitle =
      typeof body.nowPlayingTitle === 'string' && body.nowPlayingTitle.trim()
        ? body.nowPlayingTitle.trim().slice(0, 100)
        : existing?.now_playing_title || 'Live Broadcast';
    const nowPlayingDesc =
      typeof body.nowPlayingDesc === 'string' && body.nowPlayingDesc.trim()
        ? body.nowPlayingDesc.trim().slice(0, 220)
        : existing?.now_playing_desc || tagline;
    const upNextTitle =
      typeof body.upNextTitle === 'string' && body.upNextTitle.trim()
        ? body.upNextTitle.trim().slice(0, 100)
        : existing?.up_next_title || 'Up Next Feature';
    const upNextTime =
      typeof body.upNextTime === 'string' && body.upNextTime.trim()
        ? body.upNextTime.trim().slice(0, 30)
        : existing?.up_next_time || 'Next · 30m';
    const channelNumber =
      body.channelNumber !== undefined && body.channelNumber !== ''
        ? Math.max(1, Math.min(9999, Number.parseInt(String(body.channelNumber), 10) || existing?.channel_number || 107))
        : existing?.channel_number || 107;
    const isAdSupported =
      body.isAdSupported === undefined
        ? existing
          ? existing.is_ad_supported
          : 1
        : body.isAdSupported === false || body.isAdSupported === 'false' || body.isAdSupported === '0'
        ? 0
        : 1;

    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Channel name is required (at least 2 characters).' });
      return;
    }

    const rawSourceType =
      body.sourceType === 'url' || body.sourceType === 'embed' || body.sourceType === 'upload'
        ? body.sourceType
        : existing?.source_type === 'url' || existing?.source_type === 'embed'
        ? existing.source_type
        : 'upload';
    const uploadedFile = req.file;
    const rawExternalUrl = typeof body.externalStreamUrl === 'string' ? body.externalStreamUrl.trim() : '';

    let finalSourceType: 'upload' | 'url' | 'embed' = rawSourceType;
    let finalExternalUrl = existing?.external_stream_url || '';
    let finalStreamKey = existing?.stream_file_key || '';
    let durationSeconds = existing?.duration_seconds || 20;

    if (finalSourceType === 'url') {
      const targetUrl = rawExternalUrl || finalExternalUrl;
      if (!targetUrl || !isSafeHttpUrl(targetUrl)) {
        res.status(400).json({ error: 'Please enter a valid http:// or https:// stream URL (.mp4, .webm, or .m3u8).' });
        return;
      }
      finalExternalUrl = targetUrl.slice(0, 500);
    } else if (finalSourceType === 'embed') {
      const targetUrl = rawExternalUrl || finalExternalUrl;
      const normalizedEmbed = parseEmbedUrl(targetUrl);
      if (!normalizedEmbed) {
        res.status(400).json({
          error: 'Please enter a valid YouTube (watch, live, or youtu.be) or Vimeo live link.',
        });
        return;
      }
      finalExternalUrl = targetUrl.slice(0, 500);
    } else {
      // Upload mode
      if (uploadedFile) {
        const mime = (uploadedFile.mimetype || '').toLowerCase();
        const origLower = (uploadedFile.originalname || '').toLowerCase();
        const isWebm = mime === 'video/webm' || origLower.endsWith('.webm');
        const isMp4 = mime === 'video/mp4' || mime === 'video/quicktime' || origLower.endsWith('.mp4') || origLower.endsWith('.mov');
        if (!isMp4 && !isWebm) {
          res.status(400).json({ error: 'Live channel upload must be an MP4, MOV, or WebM video file.' });
          return;
        }
        const ext = isWebm ? '.webm' : '.mp4';
        const channelSlug = existing?.id || `ch_${crypto.randomBytes(4).toString('hex')}`;
        finalStreamKey = mediaVault.saveTrailerBuffer(uploadedFile.buffer, `live_${channelSlug}`, ext);
        durationSeconds = Math.max(10, Number.parseInt(String(body.durationSeconds || '60'), 10) || 60);
        finalExternalUrl = '';
      } else if (!existing) {
        const sampleCh = db.prepare("SELECT stream_file_key, duration_seconds FROM live_channels WHERE stream_file_key != '' LIMIT 1").get() as
          | { stream_file_key: string; duration_seconds: number }
          | undefined;
        if (!sampleCh) {
          res.status(400).json({ error: 'Please upload an MP4/WebM video file for this channel.' });
          return;
        }
        finalStreamKey = sampleCh.stream_file_key;
        durationSeconds = sampleCh.duration_seconds || 18;
        finalExternalUrl = '';
      }
    }

    if (existing) {
      db.prepare(
        `UPDATE live_channels
         SET channel_number = ?, name = ?, category = ?, tagline = ?, now_playing_title = ?, now_playing_desc = ?,
             up_next_title = ?, up_next_time = ?, stream_file_key = ?, source_type = ?, external_stream_url = ?,
             duration_seconds = ?, is_ad_supported = ?
         WHERE id = ?`
      ).run(
        channelNumber,
        name,
        category,
        tagline,
        nowPlayingTitle,
        nowPlayingDesc,
        upNextTitle,
        upNextTime,
        finalStreamKey,
        finalSourceType,
        finalExternalUrl,
        durationSeconds,
        isAdSupported,
        existing.id
      );
      const updated = db.prepare('SELECT * FROM live_channels WHERE id = ?').get(existing.id) as unknown as LiveChannelRow;
      res.json({ channel: serializeChannel(updated) });
    } else {
      const id = `ch_${crypto.randomBytes(4).toString('hex')}`;
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO live_channels
         (id, channel_number, name, category, tagline, now_playing_title, now_playing_desc, up_next_title, up_next_time,
          stream_file_key, source_type, external_stream_url, owner_user_id, duration_seconds, poster_url, accent_color,
          is_ad_supported, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '#14b8a6', ?, 1, ?)`
      ).run(
        id,
        channelNumber,
        name,
        category,
        tagline,
        nowPlayingTitle,
        nowPlayingDesc,
        upNextTitle,
        upNextTime,
        finalStreamKey,
        finalSourceType,
        finalExternalUrl,
        user.id,
        durationSeconds,
        isAdSupported,
        now
      );
      const row = db.prepare('SELECT * FROM live_channels WHERE id = ?').get(id) as unknown as LiveChannelRow;
      res.status(201).json({ channel: serializeChannel(row) });
    }
  } catch (err) {
    console.error('Save live channel error:', err);
    res.status(500).json({ error: 'Unable to save live TV channel.' });
  }
}

app.post(
  '/api/live-channels/connect',
  requireRole('distributor', 'admin'),
  upload.single('videoFile'),
  (req: AuthenticatedRequest, res) => handleSaveLiveChannel(req, res)
);

app.patch(
  '/api/live-channels/:id/source',
  requireRole('distributor', 'admin'),
  upload.single('videoFile'),
  (req: AuthenticatedRequest, res) => handleSaveLiveChannel(req, res, req.params.id)
);

app.delete('/api/live-channels/:id', requireRole('distributor', 'admin'), (req: AuthenticatedRequest, res) => {
  try {
    const existing = db.prepare('SELECT owner_user_id FROM live_channels WHERE id = ?').get(req.params.id) as
      | { owner_user_id?: string | null }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Channel not found.' });
      return;
    }
    if (req.user!.role !== 'admin' && existing.owner_user_id !== req.user!.id) {
      res.status(403).json({ error: 'Only the channel owner or admin can remove this channel.' });
      return;
    }
    db.prepare('DELETE FROM live_channels WHERE id = ?').run(req.params.id);
    res.json({ deleted: true });
  } catch (err) {
    console.error('Delete live channel error:', err);
    res.status(500).json({ error: 'Unable to delete live channel.' });
  }
});

// ---------- CHANNEL PROGRAMME SCHEDULES (EPG) ----------

app.get('/api/live-channels/:id/schedule', (req, res) => {
  try {
    const rows = db
      .prepare('SELECT * FROM channel_schedules WHERE channel_id = ? ORDER BY start_time ASC, id ASC')
      .all(req.params.id) as unknown as ChannelScheduleRow[];
    res.json({ schedule: rows.map(serializeScheduleSlot) });
  } catch (err) {
    console.error('Get schedule error:', err);
    res.status(500).json({ error: 'Unable to load channel schedule.' });
  }
});

app.post('/api/live-channels/:id/schedule', requireRole('distributor', 'admin'), (req: AuthenticatedRequest, res) => {
  try {
    const channelId = req.params.id;
    const channel = db
      .prepare('SELECT id, owner_user_id FROM live_channels WHERE id = ?')
      .get(channelId) as { id: string; owner_user_id?: string | null } | undefined;
    if (!channel) {
      res.status(404).json({ error: 'Channel not found.' });
      return;
    }
    if (req.user!.role !== 'admin' && channel.owner_user_id !== req.user!.id) {
      res.status(403).json({ error: 'Only the channel owner or administrator can edit this schedule.' });
      return;
    }

    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 280) : '';
    const startTime = typeof req.body?.startTime === 'string' ? req.body.startTime.trim() : '';
    const endTime = typeof req.body?.endTime === 'string' ? req.body.endTime.trim() : '';
    const dayOfWeek = typeof req.body?.dayOfWeek === 'string' && req.body.dayOfWeek.trim()
      ? req.body.dayOfWeek.trim().slice(0, 32)
      : 'daily';

    if (!title || title.length < 2) {
      res.status(400).json({ error: 'Programme title is required (at least 2 characters).' });
      return;
    }
    if (parseHHMM(startTime) < 0 || parseHHMM(endTime) < 0) {
      res.status(400).json({ error: 'Start and end times must use HH:MM 24-hour format (e.g. 18:00).' });
      return;
    }
    const padHHMM = (t: string) => {
      const [h, m] = t.split(':');
      return `${String(Number(h)).padStart(2, '0')}:${String(Number(m)).padStart(2, '0')}`;
    };
    const normStart = padHHMM(startTime);
    const normEnd = padHHMM(endTime);
    const durationMinutes = calcDurationMinutes(normStart, normEnd);
    const id = `sch_${crypto.randomBytes(5).toString('hex')}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO channel_schedules
       (id, channel_id, title, description, start_time, end_time, duration_minutes, day_of_week, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, channelId, title, description, normStart, normEnd, durationMinutes, dayOfWeek, now);

    const row = db.prepare('SELECT * FROM channel_schedules WHERE id = ?').get(id) as unknown as ChannelScheduleRow;
    res.status(201).json({ slot: serializeScheduleSlot(row) });
  } catch (err) {
    console.error('Create schedule slot error:', err);
    res.status(500).json({ error: 'Unable to save scheduled programme.' });
  }
});

app.delete(
  '/api/live-channels/:id/schedule/:slotId',
  requireRole('distributor', 'admin'),
  (req: AuthenticatedRequest, res) => {
    try {
      const channel = db
        .prepare('SELECT id, owner_user_id FROM live_channels WHERE id = ?')
        .get(req.params.id) as { id: string; owner_user_id?: string | null } | undefined;
      if (!channel) {
        res.status(404).json({ error: 'Channel not found.' });
        return;
      }
      if (req.user!.role !== 'admin' && channel.owner_user_id !== req.user!.id) {
        res.status(403).json({ error: 'Only the channel owner or administrator can remove scheduled items.' });
        return;
      }
      db.prepare('DELETE FROM channel_schedules WHERE id = ? AND channel_id = ?').run(
        req.params.slotId,
        req.params.id
      );
      res.json({ deleted: true });
    } catch (err) {
      console.error('Delete schedule slot error:', err);
      res.status(500).json({ error: 'Unable to remove scheduled programme.' });
    }
  }
);

// ---------- MEDIA COMPRESSION, RESUMABLE UPLOADS & ADAPTIVE HLS ----------

app.get('/api/media/settings', requireRole('distributor', 'admin'), (_req, res) => {
  res.json({ settings: getMediaGlobalSettings() });
});

app.patch('/api/media/settings', requireRole('admin'), (req, res) => {
  try {
    const current = getMediaGlobalSettings();
    const keepOriginalFiles =
      typeof req.body?.keepOriginalFiles === 'boolean'
        ? req.body.keepOriginalFiles
        : current.keepOriginalFiles;
    const defaultPreset: CompressionPreset =
      req.body?.defaultPreset === 'data_saver' ||
      req.body?.defaultPreset === 'standard_hd' ||
      req.body?.defaultPreset === 'high_quality' ||
      req.body?.defaultPreset === 'original'
        ? req.body.defaultPreset
        : current.defaultPreset;
    setConfig('media_keep_original_files', keepOriginalFiles ? '1' : '0');
    setConfig('media_default_preset', defaultPreset);
    res.json({ settings: { keepOriginalFiles, defaultPreset } });
  } catch (err) {
    console.error('Media settings update error:', err);
    res.status(500).json({ error: 'Unable to save media settings.' });
  }
});

app.get('/api/media/assets', requireRole('distributor', 'admin'), (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const rows = (
      user.role === 'admin'
        ? db.prepare('SELECT * FROM media_assets ORDER BY created_at DESC').all()
        : db.prepare('SELECT * FROM media_assets WHERE owner_user_id = ? ORDER BY created_at DESC').all(user.id)
    ) as unknown as MediaAssetRow[];

    const assets = rows.map(serializeMediaAsset);
    let pendingCount = 0;
    let uploadingCount = 0;
    let processingCount = 0;
    let completedCount = 0;
    let failedCount = 0;
    let totalOriginalBytes = 0;
    let totalCompressedBytes = 0;
    let totalHlsBytes = 0;

    for (const a of assets) {
      if (a.status === 'pending') pendingCount += 1;
      else if (a.status === 'uploading') uploadingCount += 1;
      else if (a.status === 'processing') processingCount += 1;
      else if (a.status === 'completed') completedCount += 1;
      else if (a.status === 'failed') failedCount += 1;
      totalOriginalBytes += a.originalSizeBytes;
      totalCompressedBytes += a.compressedSizeBytes || (a.status === 'completed' ? a.originalSizeBytes : 0);
      totalHlsBytes += a.hlsSizeBytes;
    }

    const totalSavingsBytes = Math.max(0, totalOriginalBytes - totalCompressedBytes);
    const totalSavingsPercent =
      totalOriginalBytes > 0 && totalCompressedBytes > 0
        ? Math.max(0, Math.round((1 - totalCompressedBytes / totalOriginalBytes) * 100))
        : 0;

    res.json({
      assets,
      settings: getMediaGlobalSettings(),
      stats: {
        pendingCount,
        uploadingCount,
        processingCount,
        completedCount,
        failedCount,
        totalOriginalBytes,
        totalCompressedBytes,
        totalHlsBytes,
        totalSavingsBytes,
        totalSavingsPercent,
      },
    });
  } catch (err) {
    console.error('List media assets error:', err);
    res.status(500).json({ error: 'Unable to load media library.' });
  }
});

app.post('/api/media/uploads/init', requireRole('distributor', 'admin'), (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const filename = typeof req.body?.filename === 'string' ? req.body.filename.trim().slice(0, 180) : '';
    const title = typeof req.body?.title === 'string' && req.body.title.trim()
      ? req.body.title.trim().slice(0, 120)
      : filename.replace(/\.[^.]+$/, '') || 'Untitled Video';
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().slice(0, 64) : 'video/mp4';
    const originalSizeBytes = Math.max(0, Number.parseInt(String(req.body?.fileSize || '0'), 10) || 0);
    const totalChunks = Math.max(1, Math.min(2000, Number.parseInt(String(req.body?.totalChunks || '1'), 10) || 1));
    const sha256Hash =
      typeof req.body?.sha256Hash === 'string' && /^[a-f0-9]{64}$/i.test(req.body.sha256Hash.trim())
        ? req.body.sha256Hash.trim().toLowerCase()
        : '';
    const settings = getMediaGlobalSettings();
    const preset: CompressionPreset =
      req.body?.preset === 'data_saver' ||
      req.body?.preset === 'standard_hd' ||
      req.body?.preset === 'high_quality' ||
      req.body?.preset === 'original'
        ? req.body.preset
        : settings.defaultPreset;
    const keepOriginal =
      typeof req.body?.keepOriginal === 'boolean'
        ? req.body.keepOriginal
          ? 1
          : 0
        : settings.keepOriginalFiles
        ? 1
        : 0;
    const attachedChannelId =
      typeof req.body?.attachChannelId === 'string' && req.body.attachChannelId.trim()
        ? req.body.attachChannelId.trim()
        : null;

    if (!filename) {
      res.status(400).json({ error: 'Filename is required.' });
      return;
    }
    if (originalSizeBytes > 500 * 1024 * 1024) {
      res.status(400).json({ error: 'Maximum file size is 500 MB per upload.' });
      return;
    }
    const lower = filename.toLowerCase();
    const validExt =
      lower.endsWith('.mp4') ||
      lower.endsWith('.mov') ||
      lower.endsWith('.webm') ||
      lower.endsWith('.m4v') ||
      lower.endsWith('.mkv');
    if (!validExt && !mimeType.startsWith('video/')) {
      res.status(400).json({ error: 'Unsupported format. Please select an MP4, MOV, WebM, or M4V video.' });
      return;
    }

    // Deduplicate against already completed identical file (by SHA-256)
    if (sha256Hash) {
      const existingDup = db
        .prepare("SELECT * FROM media_assets WHERE sha256_hash = ? AND status = 'completed' LIMIT 1")
        .get(sha256Hash) as unknown as MediaAssetRow | undefined;
      if (existingDup) {
        res.json({
          duplicate: true,
          uploadId: existingDup.id,
          asset: serializeMediaAsset(existingDup),
          receivedChunks: [],
        });
        return;
      }
    }

    const id = `med_${crypto.randomBytes(6).toString('hex')}`;
    const chunkDir = safeResolveInDir(CHUNKS_ROOT_DIR, id);
    fs.mkdirSync(chunkDir, { recursive: true });
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO media_assets
       (id, owner_user_id, title, original_filename, mime_type, source_format, sha256_hash, preset,
        status, progress_percent, processing_stage, error_message, original_size_bytes, compressed_size_bytes,
        hls_size_bytes, width, height, duration_seconds, video_codec, audio_codec, original_file_key,
        optimized_file_key, hls_dir_key, thumbnail_key, renditions_json, keep_original, total_chunks,
        received_chunks, attached_channel_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'uploading', 0, 'Waiting for upload chunks', '', ?, 0, 0, 0, 0, 0, '', '', '', '', '', '', '[]', ?, ?, 0, ?, ?, ?)`
    ).run(
      id,
      user.id,
      title,
      filename,
      mimeType,
      path.extname(lower).replace('.', ''),
      sha256Hash,
      preset,
      originalSizeBytes,
      keepOriginal,
      totalChunks,
      attachedChannelId,
      now,
      now
    );

    const row = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(id) as unknown as MediaAssetRow;
    res.status(201).json({
      duplicate: false,
      uploadId: id,
      asset: serializeMediaAsset(row),
      receivedChunks: [],
    });
  } catch (err) {
    console.error('Upload init error:', err);
    res.status(500).json({ error: 'Unable to start upload session.' });
  }
});

app.post(
  '/api/media/uploads/:id/chunk',
  requireRole('distributor', 'admin'),
  express.raw({ type: 'application/octet-stream', limit: '8mb' }),
  (req: AuthenticatedRequest, res) => {
    try {
      const assetId = req.params.id;
      const row = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(assetId) as
        | MediaAssetRow
        | undefined;
      if (!row) {
        res.status(404).json({ error: 'Upload session not found.' });
        return;
      }
      if (req.user!.role !== 'admin' && row.owner_user_id !== req.user!.id) {
        res.status(403).json({ error: 'You do not have permission to upload to this session.' });
        return;
      }

      const chunkIndex = Number.parseInt(String(req.headers['x-chunk-index'] || '-1'), 10);
      const totalChunks = Math.max(1, Number.parseInt(String(req.headers['x-chunk-total'] || row.total_chunks), 10) || row.total_chunks);
      if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= totalChunks) {
        res.status(400).json({ error: 'Invalid chunk index.' });
        return;
      }
      const chunkBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (chunkBuffer.length === 0) {
        res.status(400).json({ error: 'Empty chunk payload.' });
        return;
      }

      const chunkDir = safeResolveInDir(CHUNKS_ROOT_DIR, assetId);
      if (!fs.existsSync(chunkDir)) fs.mkdirSync(chunkDir, { recursive: true });
      const chunkPath = safeResolveInDir(chunkDir, `chunk_${String(chunkIndex).padStart(5, '0')}.part`);
      fs.writeFileSync(chunkPath, chunkBuffer);

      const receivedFiles = fs.readdirSync(chunkDir).filter((f) => f.endsWith('.part')).length;
      const pct = Math.min(99, Math.round((receivedFiles / totalChunks) * 100));
      db.prepare(
        `UPDATE media_assets
         SET status = 'uploading', received_chunks = ?, total_chunks = ?, progress_percent = ?,
             processing_stage = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        receivedFiles,
        totalChunks,
        pct,
        `Uploading chunk ${receivedFiles}/${totalChunks}`,
        new Date().toISOString(),
        assetId
      );

      res.json({ ok: true, chunkIndex, receivedChunks: receivedFiles, totalChunks, progressPercent: pct });
    } catch (err) {
      console.error('Upload chunk error:', err);
      res.status(500).json({ error: 'Failed to store upload chunk.' });
    }
  }
);

app.post('/api/media/uploads/:id/complete', requireRole('distributor', 'admin'), async (req: AuthenticatedRequest, res) => {
  try {
    const assetId = req.params.id;
    const row = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(assetId) as
      | MediaAssetRow
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Upload session not found.' });
      return;
    }
    if (req.user!.role !== 'admin' && row.owner_user_id !== req.user!.id) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }

    const chunkDir = safeResolveInDir(CHUNKS_ROOT_DIR, assetId);
    if (!fs.existsSync(chunkDir)) {
      res.status(400).json({ error: 'Uploaded chunks are missing. Please retry upload.' });
      return;
    }

    const extMatch = path.extname(row.original_filename.toLowerCase());
    const safeExt = ['.mp4', '.mov', '.webm', '.m4v', '.mkv'].includes(extMatch) ? extMatch : '.mp4';
    const originalKey = `${assetId}_orig${safeExt}`;
    const originalPath = safeResolveInDir(ORIGINALS_DIR, originalKey);

    const writeStream = fs.createWriteStream(originalPath);
    for (let i = 0; i < row.total_chunks; i += 1) {
      const partPath = safeResolveInDir(chunkDir, `chunk_${String(i).padStart(5, '0')}.part`);
      if (!fs.existsSync(partPath)) {
        writeStream.destroy();
        res.status(400).json({ error: `Missing chunk ${i + 1} of ${row.total_chunks}. Resume upload to finish.` });
        return;
      }
      const data = await fs.promises.readFile(partPath);
      await new Promise<void>((resolve, reject) => {
        writeStream.write(data, (err) => (err ? reject(err) : resolve()));
      });
    }
    await new Promise<void>((resolve, reject) => {
      writeStream.end((err?: Error | null) => (err ? reject(err) : resolve()));
    });

    const stat = await fs.promises.stat(originalPath);
    const sha256Hash = await computeFileSha256(originalPath);

    // Check duplicate against completed assets before running expensive FFmpeg transcode
    const dup = db
      .prepare("SELECT * FROM media_assets WHERE sha256_hash = ? AND status = 'completed' AND id != ? LIMIT 1")
      .get(sha256Hash, assetId) as unknown as MediaAssetRow | undefined;
    if (dup) {
      if (fs.existsSync(originalPath)) fs.unlinkSync(originalPath);
      if (fs.existsSync(chunkDir)) fs.rmSync(chunkDir, { recursive: true, force: true });
      db.prepare('DELETE FROM media_assets WHERE id = ?').run(assetId);
      res.json({ duplicate: true, asset: serializeMediaAsset(dup) });
      return;
    }

    if (fs.existsSync(chunkDir)) fs.rmSync(chunkDir, { recursive: true, force: true });

    db.prepare(
      `UPDATE media_assets
       SET status = 'pending', original_file_key = ?, original_size_bytes = ?, sha256_hash = ?,
           progress_percent = 5, processing_stage = 'Queued for FFmpeg processing', error_message = '',
           updated_at = ?
       WHERE id = ?`
    ).run(originalKey, stat.size, sha256Hash, new Date().toISOString(), assetId);

    enqueueMediaJob(assetId);
    const updated = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(assetId) as unknown as MediaAssetRow;
    res.status(202).json({ duplicate: false, asset: serializeMediaAsset(updated) });
  } catch (err) {
    console.error('Upload complete error:', err);
    res.status(500).json({ error: 'Failed to finalize upload.' });
  }
});

app.post('/api/media/uploads/:id/retry', requireRole('distributor', 'admin'), (req: AuthenticatedRequest, res) => {
  try {
    const row = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(req.params.id) as
      | MediaAssetRow
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Media asset not found.' });
      return;
    }
    if (req.user!.role !== 'admin' && row.owner_user_id !== req.user!.id) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    if (!row.original_file_key || !fs.existsSync(safeResolveInDir(ORIGINALS_DIR, row.original_file_key))) {
      res.status(400).json({ error: 'Original file is no longer on disk. Please upload the video again.' });
      return;
    }
    db.prepare(
      `UPDATE media_assets
       SET status = 'pending', progress_percent = 5, processing_stage = 'Re-queued for processing',
           error_message = '', updated_at = ?
       WHERE id = ?`
    ).run(new Date().toISOString(), row.id);
    enqueueMediaJob(row.id);
    const updated = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(row.id) as unknown as MediaAssetRow;
    res.json({ asset: serializeMediaAsset(updated) });
  } catch (err) {
    console.error('Retry media error:', err);
    res.status(500).json({ error: 'Unable to retry processing.' });
  }
});

app.post('/api/media/assets/:id/attach-channel', requireRole('distributor', 'admin'), (req: AuthenticatedRequest, res) => {
  try {
    const asset = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(req.params.id) as
      | MediaAssetRow
      | undefined;
    if (!asset || asset.status !== 'completed') {
      res.status(400).json({ error: 'Only completed processed videos can be attached to a Live TV channel.' });
      return;
    }
    if (req.user!.role !== 'admin' && asset.owner_user_id !== req.user!.id) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }
    const channelId = typeof req.body?.channelId === 'string' ? req.body.channelId.trim() : '';
    const ch = db.prepare('SELECT id, owner_user_id FROM live_channels WHERE id = ?').get(channelId) as
      | { id: string; owner_user_id?: string | null }
      | undefined;
    if (!ch) {
      res.status(404).json({ error: 'Target Live TV channel not found.' });
      return;
    }
    if (req.user!.role !== 'admin' && ch.owner_user_id !== req.user!.id) {
      res.status(403).json({ error: 'You do not own this Live TV channel.' });
      return;
    }

    const streamUrl = `/api/media/assets/${encodeURIComponent(asset.id)}/stream`;
    const thumbUrl = asset.thumbnail_key
      ? `/api/media/assets/${encodeURIComponent(asset.id)}/thumbnail`
      : '';
    db.prepare(
      `UPDATE live_channels
       SET source_type = 'url', external_stream_url = ?, duration_seconds = ?, poster_url = ?, is_active = 1
       WHERE id = ?`
    ).run(streamUrl, Math.max(10, Math.round(asset.duration_seconds || 60)), thumbUrl, ch.id);

    db.prepare('UPDATE media_assets SET attached_channel_id = ?, updated_at = ? WHERE id = ?').run(
      ch.id,
      new Date().toISOString(),
      asset.id
    );

    const updatedCh = db.prepare('SELECT * FROM live_channels WHERE id = ?').get(ch.id) as unknown as LiveChannelRow;
    res.json({ channel: serializeChannel(updatedCh) });
  } catch (err) {
    console.error('Attach asset error:', err);
    res.status(500).json({ error: 'Unable to attach media to channel.' });
  }
});

app.delete('/api/media/assets/:id/original', requireRole('admin'), (req, res) => {
  try {
    const row = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(req.params.id) as
      | MediaAssetRow
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Media asset not found.' });
      return;
    }
    // Never delete the only valid playback copy!
    const hasOpt =
      Boolean(row.optimized_file_key) &&
      fs.existsSync(safeResolveInDir(OPTIMIZED_DIR, row.optimized_file_key));
    const hasHls =
      Boolean(row.hls_dir_key) &&
      fs.existsSync(path.join(safeResolveInDir(HLS_ROOT_DIR, row.hls_dir_key), 'master.m3u8'));
    if (row.status !== 'completed' || (!hasOpt && !hasHls)) {
      res.status(400).json({
        error: 'Cannot delete the original file because no validated optimized playback copy exists yet.',
      });
      return;
    }
    if (row.original_file_key) {
      const origPath = safeResolveInDir(ORIGINALS_DIR, row.original_file_key);
      if (fs.existsSync(origPath)) fs.unlinkSync(origPath);
    }
    db.prepare("UPDATE media_assets SET original_file_key = '', updated_at = ? WHERE id = ?").run(
      new Date().toISOString(),
      row.id
    );
    const updated = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(row.id) as unknown as MediaAssetRow;
    res.json({ asset: serializeMediaAsset(updated) });
  } catch (err) {
    console.error('Delete original error:', err);
    res.status(500).json({ error: 'Unable to delete original file.' });
  }
});

app.delete('/api/media/assets/:id', requireRole('distributor', 'admin'), (req: AuthenticatedRequest, res) => {
  try {
    const row = db.prepare('SELECT * FROM media_assets WHERE id = ?').get(req.params.id) as
      | MediaAssetRow
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Media asset not found.' });
      return;
    }
    if (req.user!.role !== 'admin' && row.owner_user_id !== req.user!.id) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }

    const safeUnlink = (dir: string, key: string) => {
      if (!key) return;
      try {
        const p = safeResolveInDir(dir, key);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore
      }
    };
    safeUnlink(ORIGINALS_DIR, row.original_file_key);
    safeUnlink(OPTIMIZED_DIR, row.optimized_file_key);
    safeUnlink(THUMBS_DIR, row.thumbnail_key);
    if (row.hls_dir_key) {
      try {
        const hlsDir = safeResolveInDir(HLS_ROOT_DIR, row.hls_dir_key);
        if (fs.existsSync(hlsDir)) fs.rmSync(hlsDir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
    try {
      const chunkDir = safeResolveInDir(CHUNKS_ROOT_DIR, row.id);
      if (fs.existsSync(chunkDir)) fs.rmSync(chunkDir, { recursive: true, force: true });
    } catch {
      // ignore
    }

    db.prepare('DELETE FROM media_assets WHERE id = ?').run(row.id);
    res.json({ deleted: true });
  } catch (err) {
    console.error('Delete media asset error:', err);
    res.status(500).json({ error: 'Unable to delete media asset.' });
  }
});

app.get('/api/media/assets/:id/thumbnail', (req, res) => {
  try {
    const row = db.prepare('SELECT thumbnail_key FROM media_assets WHERE id = ?').get(req.params.id) as
      | { thumbnail_key: string }
      | undefined;
    if (!row || !row.thumbnail_key) {
      res.status(404).end();
      return;
    }
    const thumbPath = safeResolveInDir(THUMBS_DIR, row.thumbnail_key);
    if (!fs.existsSync(thumbPath)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(thumbPath);
  } catch {
    res.status(400).end();
  }
});

app.get('/api/media/assets/:id/stream', async (req, res) => {
  try {
    const row = db
      .prepare('SELECT optimized_file_key, original_file_key FROM media_assets WHERE id = ?')
      .get(req.params.id) as { optimized_file_key: string; original_file_key: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Media stream not found.' });
      return;
    }
    let filePath = '';
    if (row.optimized_file_key) {
      const candidate = safeResolveInDir(OPTIMIZED_DIR, row.optimized_file_key);
      if (fs.existsSync(candidate)) filePath = candidate;
    }
    if (!filePath && row.original_file_key) {
      const candidate = safeResolveInDir(ORIGINALS_DIR, row.original_file_key);
      if (fs.existsSync(candidate)) filePath = candidate;
    }
    if (!filePath) {
      res.status(404).json({ error: 'Media playback file unavailable.' });
      return;
    }
    await streamVideoWithRange(req, res, filePath);
  } catch (err) {
    console.error('Media stream error:', err);
    res.status(500).json({ error: 'Failed to stream media asset.' });
  }
});

app.get('/api/media/assets/:id/hls/*', (req, res) => {
  try {
    const row = db.prepare('SELECT hls_dir_key FROM media_assets WHERE id = ?').get(req.params.id) as
      | { hls_dir_key: string }
      | undefined;
    if (!row || !row.hls_dir_key) {
      res.status(404).end();
      return;
    }
    const subpath = (req.params as Record<string, string>)[0] || 'master.m3u8';
    const filePath = safeResolveHlsFile(row.hls_dir_key, subpath);
    if (!fs.existsSync(filePath)) {
      res.status(404).end();
      return;
    }
    if (filePath.endsWith('.m3u8')) {
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
      res.setHeader('Cache-Control', 'no-cache');
    } else if (filePath.endsWith('.ts')) {
      res.setHeader('Content-Type', 'video/mp2t');
      res.setHeader('Cache-Control', 'public, max-age=86400');
    }
    res.sendFile(filePath);
  } catch {
    res.status(400).end();
  }
});

// ---------- AD-SUPPORTED ENGINE (AVOD) ----------

app.get('/api/ads/serve', (req, res) => {
  try {
    const placement = typeof req.query.placement === 'string' ? req.query.placement : 'preroll';
    if (!['preroll', 'midroll', 'banner'].includes(placement)) {
      res.status(400).json({ error: 'Invalid ad placement.' });
      return;
    }
    const rows = db
      .prepare('SELECT * FROM ad_campaigns WHERE placement = ? AND is_active = 1 ORDER BY impressions_count ASC, created_at DESC')
      .all(placement) as unknown as AdCampaignRow[];

    if (placement === 'banner') {
      res.json({ ads: rows.map(serializeAd) });
      return;
    }

    // Fallback to any active video ad if requested placement has none
    let pool = rows.filter((r) => r.video_file_key && mediaVault.hasTrailer(r.video_file_key));
    if (pool.length === 0) {
      const fallbackRows = db
        .prepare("SELECT * FROM ad_campaigns WHERE placement IN ('preroll', 'midroll') AND is_active = 1")
        .all() as unknown as AdCampaignRow[];
      pool = fallbackRows.filter((r) => r.video_file_key && mediaVault.hasTrailer(r.video_file_key));
    }

    res.json({ ad: pool[0] ? serializeAd(pool[0]) : null });
  } catch (err) {
    console.error('Ad serve error:', err);
    res.status(500).json({ error: 'Unable to load sponsor ad.' });
  }
});

app.get('/api/ads/:id/stream', async (req, res) => {
  try {
    const row = db
      .prepare('SELECT video_file_key FROM ad_campaigns WHERE id = ?')
      .get(req.params.id) as { video_file_key: string } | undefined;
    if (!row || !row.video_file_key || !mediaVault.hasTrailer(row.video_file_key)) {
      res.status(404).json({ error: 'Ad video unavailable.' });
      return;
    }
    const filePath = mediaVault.getTrailerFilePath(row.video_file_key);
    await streamVideoWithRange(req, res, filePath);
  } catch (err) {
    console.error('Ad stream error:', err);
    res.status(500).json({ error: 'Failed to stream ad.' });
  }
});

app.post('/api/ads/:id/impression', (req, res) => {
  try {
    const adId = req.params.id;
    const exists = db.prepare('SELECT id FROM ad_campaigns WHERE id = ?').get(adId);
    if (!exists) {
      res.status(404).json({ error: 'Ad campaign not found.' });
      return;
    }
    const surface = typeof req.body?.surface === 'string' ? req.body.surface.slice(0, 40) : 'web';
    const targetId = typeof req.body?.targetId === 'string' ? req.body.targetId.slice(0, 80) : null;
    const completed = req.body?.completed === true ? 1 : 0;
    const now = new Date().toISOString();

    db.prepare(
      'INSERT INTO ad_impressions (id, ad_id, surface, target_id, completed, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(`imp_${crypto.randomBytes(6).toString('hex')}`, adId, surface, targetId, completed, now);
    db.prepare('UPDATE ad_campaigns SET impressions_count = impressions_count + 1 WHERE id = ?').run(adId);

    res.json({ recorded: true });
  } catch (err) {
    console.error('Impression error:', err);
    res.status(500).json({ error: 'Could not record impression.' });
  }
});

// ---------- WALLET & PURCHASES ----------

app.get('/api/wallet', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const transactions = db
      .prepare(
        `SELECT id, type, amount_credits, balance_after, description, provider, reference_code, film_id, created_at
         FROM wallet_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`
      )
      .all(user.id);

    const purchases = db
      .prepare(
        `SELECT p.id, p.film_id, p.credits_paid, p.restored_at, p.created_at,
                f.title, f.poster_url, f.poster_theme, f.genre
         FROM purchases p
         JOIN films f ON f.id = p.film_id
         WHERE p.user_id = ?
         ORDER BY p.created_at DESC`
      )
      .all(user.id);

    res.json({
      balance: user.walletCredits,
      paymentMode: 'demo',
      providerName: paymentAdapter.providerId,
      isLiveGateway: paymentAdapter.isLiveGateway,
      transactions,
      purchases,
    });
  } catch (err) {
    console.error('Wallet load error:', err);
    res.status(500).json({ error: 'Unable to load wallet.' });
  }
});

app.post('/api/wallet/recharge', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const credits = Number(req.body?.credits);
    const methodLabel =
      typeof req.body?.methodLabel === 'string' && req.body.methodLabel.trim()
        ? req.body.methodLabel.trim().slice(0, 40)
        : 'Demo Credit Voucher';

    if (!Number.isInteger(credits) || credits < 10 || credits > 5000) {
      res.status(400).json({ error: 'Select a credit amount between 10 and 5,000 credits.' });
      return;
    }

    const receipt = await paymentAdapter.processCreditRecharge({
      userId: user.id,
      credits,
      methodLabel,
    });

    const now = new Date().toISOString();
    let newBalance = user.walletCredits;

    db.exec('BEGIN');
    try {
      const current = db.prepare('SELECT wallet_credits FROM users WHERE id = ?').get(user.id) as {
        wallet_credits: number;
      };
      newBalance = current.wallet_credits + receipt.creditsAdded;
      db.prepare('UPDATE users SET wallet_credits = ? WHERE id = ?').run(newBalance, user.id);

      db.prepare(
        `INSERT INTO wallet_transactions
         (id, user_id, type, amount_credits, balance_after, description, provider, reference_code, film_id, created_at)
         VALUES (?, ?, 'demo_recharge', ?, ?, ?, ?, ?, NULL, ?)`
      ).run(
        `tx_${crypto.randomBytes(6).toString('hex')}`,
        user.id,
        receipt.creditsAdded,
        newBalance,
        `Demo recharge (${methodLabel})`,
        receipt.provider,
        receipt.referenceCode,
        now
      );
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    res.json({
      balance: newBalance,
      receipt,
    });
  } catch (err) {
    console.error('Wallet recharge error:', err);
    res.status(500).json({ error: 'Demo credit recharge failed.' });
  }
});

app.post('/api/films/:id/purchase', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const filmId = req.params.id;

    const film = db
      .prepare('SELECT * FROM films WHERE id = ? AND status = ?')
      .get(filmId, 'approved') as unknown as FilmRow | undefined;

    if (!film) {
      res.status(404).json({ error: 'Film not found or not currently available for purchase.' });
      return;
    }

    const existingPurchase = db
      .prepare('SELECT id FROM purchases WHERE user_id = ? AND film_id = ?')
      .get(user.id, filmId);
    if (existingPurchase) {
      res.status(409).json({ error: 'You already own this film in My Movies.' });
      return;
    }

    const now = new Date().toISOString();
    const txId = `tx_free_${crypto.randomBytes(6).toString('hex')}`;
    const purchaseId = `pur_${crypto.randomBytes(6).toString('hex')}`;

    // Restore playable film from compressed vault archive when added to My Movies
    await mediaVault.restoreMovieForPlayback(film.movie_compressed_key);
    const restoredAt = new Date().toISOString();

    db.prepare(
      `INSERT INTO purchases (id, user_id, film_id, credits_paid, transaction_id, restored_at, created_at)
       VALUES (?, ?, ?, 0, ?, ?, ?)`
    ).run(purchaseId, user.id, film.id, txId, restoredAt, now);

    res.status(201).json({
      purchaseId,
      filmId: film.id,
      balance: 0,
      restoredAt,
      message: `"${film.title}" saved to My Movies for free.`,
    });
  } catch (err) {
    console.error('Save movie error:', err);
    res.status(500).json({ error: 'Could not save this movie to your library.' });
  }
});

// ---------- MY MOVIES LIBRARY & SECURE STREAMING ----------

app.get('/api/library', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const user = req.user!;
    const rows = db
      .prepare(
        `SELECT f.*, u.display_name as distributor_name, u.company_name,
                p.created_at as purchased_at, p.credits_paid, p.restored_at,
                COALESCE(pp.progress_seconds, 0) as progress_seconds,
                COALESCE(pp.duration_seconds, f.duration_seconds) as tracked_duration_seconds,
                COALESCE(pp.completed, 0) as completed,
                pp.last_watched_at
         FROM purchases p
         JOIN films f ON f.id = p.film_id
         JOIN users u ON u.id = f.distributor_id
         LEFT JOIN playback_progress pp ON pp.film_id = f.id AND pp.user_id = p.user_id
         WHERE p.user_id = ?
         ORDER BY COALESCE(pp.last_watched_at, p.created_at) DESC`
      )
      .all(user.id) as unknown as (FilmRow & {
      purchased_at: string;
      credits_paid: number;
      restored_at: string | null;
      progress_seconds: number;
      tracked_duration_seconds: number;
      completed: number;
      last_watched_at: string | null;
    })[];

    const items = rows.map((row) => ({
      ...serializeFilm(row, true),
      purchasedAt: row.purchased_at,
      creditsPaid: row.credits_paid,
      restoredAt: row.restored_at,
      progressSeconds: row.progress_seconds,
      trackedDurationSeconds: row.tracked_duration_seconds || row.duration_seconds,
      completed: row.completed === 1,
      lastWatchedAt: row.last_watched_at,
    }));

    res.json({ items });
  } catch (err) {
    console.error('Library error:', err);
    res.status(500).json({ error: 'Failed to load My Movies.' });
  }
});

// ---------- DISTRIBUTOR STUDIO ROUTES ----------

app.get(
  '/api/distributor/submissions',
  requireRole('distributor', 'admin'),
  (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const rows = db
        .prepare(
          `SELECT f.*, u.display_name as distributor_name, u.company_name
           FROM films f
           JOIN users u ON u.id = f.distributor_id
           WHERE f.distributor_id = ?
           ORDER BY f.created_at DESC`
        )
        .all(user.id) as unknown as FilmRow[];

      const salesSummary = db
        .prepare(
          `SELECT f.id as film_id, COUNT(p.id) as sales_count, COALESCE(SUM(p.credits_paid), 0) as credits_earned
           FROM films f
           LEFT JOIN purchases p ON p.film_id = f.id
           WHERE f.distributor_id = ?
           GROUP BY f.id`
        )
        .all(user.id) as { film_id: string; sales_count: number; credits_earned: number }[];

      const salesMap = new Map(salesSummary.map((s) => [s.film_id, s]));

      res.json({
        submissions: rows.map((r) => ({
          ...serializeFilm(r, true),
          salesCount: salesMap.get(r.id)?.sales_count || 0,
          creditsEarned: salesMap.get(r.id)?.credits_earned || 0,
        })),
      });
    } catch (err) {
      console.error('Distributor submissions error:', err);
      res.status(500).json({ error: 'Unable to load submissions.' });
    }
  }
);

app.post(
  '/api/distributor/films',
  requireRole('distributor', 'admin'),
  upload.fields([
    { name: 'poster', maxCount: 1 },
    { name: 'trailer', maxCount: 1 },
    { name: 'movieFile', maxCount: 1 },
  ]),
  async (req: AuthenticatedRequest, res) => {
    try {
      const user = req.user!;
      const files = (req.files || {}) as Record<string, Express.Multer.File[]>;

      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const logline = typeof req.body?.logline === 'string' ? req.body.logline.trim() : '';
      const synopsis = typeof req.body?.synopsis === 'string' ? req.body.synopsis.trim() : '';
      const genre = typeof req.body?.genre === 'string' ? req.body.genre.trim() : '';
      const categorySlug = typeof req.body?.categorySlug === 'string' ? req.body.categorySlug.trim() : 'independent';
      const director = typeof req.body?.director === 'string' ? req.body.director.trim() : user.displayName;
      const country = typeof req.body?.country === 'string' ? req.body.country.trim() : 'International';
      const releaseYear = Number.parseInt(String(req.body?.releaseYear || '2026'), 10) || 2026;
      const priceCredits = 0;

      if (!title || title.length < 2 || title.length > 100) {
        res.status(400).json({ error: 'Film title must be between 2 and 100 characters.' });
        return;
      }
      if (!logline || logline.length < 10) {
        res.status(400).json({ error: 'Please include a short logline (at least 10 characters).' });
        return;
      }
      if (!synopsis || synopsis.length < 20) {
        res.status(400).json({ error: 'Please include a synopsis (at least 20 characters).' });
        return;
      }
      if (!genre) {
        res.status(400).json({ error: 'Please select or enter a genre.' });
        return;
      }

      const filmId = `film_${crypto.randomBytes(6).toString('hex')}`;
      const posterFile = files.poster?.[0];
      const trailerFile = files.trailer?.[0];
      const movieFile = files.movieFile?.[0];

      // Handle poster upload or fallback SVG poster theme
      let posterUrl = `svg:submission_${filmId}`;
      if (posterFile) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(posterFile.mimetype)) {
          res.status(400).json({ error: 'Poster must be JPG, PNG, or WebP.' });
          return;
        }
        const posterKey = mediaVault.savePosterBuffer(posterFile.buffer, filmId, posterFile.mimetype);
        posterUrl = `/api/media/posters/${encodeURIComponent(posterKey)}`;
      }

      // Handle trailer upload (or reuse seeded demo trailer stream if omitted in quick test)
      let trailerKey: string;
      if (trailerFile) {
        const ext = trailerFile.mimetype === 'video/webm' ? '.webm' : '.mp4';
        trailerKey = mediaVault.saveTrailerBuffer(trailerFile.buffer, `${filmId}_trailer`, ext);
      } else {
        const sampleRow = db.prepare('SELECT trailer_file_key FROM films LIMIT 1').get() as
          | { trailer_file_key: string }
          | undefined;
        if (sampleRow && mediaVault.hasTrailer(sampleRow.trailer_file_key)) {
          const sampleBuf = fs.readFileSync(mediaVault.getTrailerFilePath(sampleRow.trailer_file_key));
          trailerKey = mediaVault.saveTrailerBuffer(sampleBuf, `${filmId}_trailer`, '.mp4');
        } else {
          res.status(400).json({ error: 'Please attach a trailer video file.' });
          return;
        }
      }

      // Handle compressed movie file upload (supports raw MP4/WebM or pre-gzipped .gz archive)
      let compressedResult;
      if (movieFile) {
        const isGz =
          movieFile.originalname.toLowerCase().endsWith('.gz') ||
          movieFile.mimetype === 'application/gzip' ||
          movieFile.mimetype === 'application/x-gzip';
        compressedResult = await mediaVault.saveCompressedMovie(movieFile.buffer, filmId, isGz);
      } else {
        res.status(400).json({ error: 'Please attach a movie file (MP4, WebM, or compressed .gz archive).' });
        return;
      }

      const now = new Date().toISOString();
      const theme = {
        bg: '#141a21',
        accent: '#14b8a6',
        subtitle: (user.companyName || 'INDEPENDENT RELEASE').toUpperCase(),
        code: title.slice(0, 2).toUpperCase() + '-' + String(releaseYear).slice(-2),
      };

      db.prepare(
        `INSERT INTO films (
          id, title, logline, synopsis, genre, category_slug, release_year, duration_seconds,
          director, country, price_credits, poster_url, banner_url, poster_theme,
          trailer_file_key, movie_compressed_key, original_size_bytes, compressed_size_bytes,
          compression_codec, checksum_sha256, is_featured_banner, is_popular_trailer, is_comedy_pick,
          status, rejection_reason, distributor_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 16, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'gzip-vault-v1', ?, 0, 0, 0, 'pending', '', ?, ?, ?)`
      ).run(
        filmId,
        title,
        logline,
        synopsis,
        genre,
        categorySlug,
        releaseYear,
        director,
        country,
        priceCredits,
        posterUrl,
        JSON.stringify(theme),
        trailerKey,
        compressedResult.key,
        compressedResult.originalSizeBytes,
        compressedResult.compressedSizeBytes,
        compressedResult.checksumSha256,
        user.id,
        now,
        now
      );

      const created = db
        .prepare(
          `SELECT f.*, u.display_name as distributor_name, u.company_name
           FROM films f JOIN users u ON u.id = f.distributor_id WHERE f.id = ?`
        )
        .get(filmId) as unknown as FilmRow;

      res.status(201).json({ film: serializeFilm(created, true) });
    } catch (err) {
      console.error('Distributor submit error:', err);
      res.status(500).json({ error: 'Failed to process film submission.' });
    }
  }
);

// ---------- ADMIN CONSOLE ROUTES (PROTECTED) ----------

app.get('/api/admin/overview', requireRole('admin'), (_req, res) => {
  try {
    const films = db
      .prepare(
        `SELECT f.*, u.display_name as distributor_name, u.company_name
         FROM films f
         JOIN users u ON u.id = f.distributor_id
         ORDER BY CASE f.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, f.created_at DESC`
      )
      .all() as unknown as FilmRow[];

    const users = db
      .prepare(
        `SELECT id, email, display_name, role, distributor_status, distributor_request_note,
                distributor_rejection_reason, company_name, wallet_credits, is_active, created_at
         FROM users
         ORDER BY CASE WHEN distributor_status = 'pending' THEN 0 ELSE 1 END, created_at DESC`
      )
      .all();

    const purchases = db
      .prepare(
        `SELECT p.id, p.credits_paid, p.restored_at, p.created_at,
                u.email as buyer_email, u.display_name as buyer_name,
                f.title as film_title
         FROM purchases p
         JOIN users u ON u.id = p.user_id
         JOIN films f ON f.id = p.film_id
         ORDER BY p.created_at DESC LIMIT 60`
      )
      .all();

    const categories = db
      .prepare('SELECT id, slug, name, description, sort_order FROM categories ORDER BY sort_order ASC, name ASC')
      .all();

    const storageStats = db
      .prepare(
        `SELECT COUNT(*) as total_films,
                COALESCE(SUM(original_size_bytes), 0) as total_original_bytes,
                COALESCE(SUM(compressed_size_bytes), 0) as total_compressed_bytes
         FROM films`
      )
      .get();

    const channels = db
      .prepare('SELECT * FROM live_channels ORDER BY channel_number ASC, name ASC')
      .all() as unknown as LiveChannelRow[];

    const ads = db
      .prepare('SELECT * FROM ad_campaigns ORDER BY created_at DESC')
      .all() as unknown as AdCampaignRow[];

    res.json({
      films: films.map((f) => serializeFilm(f, true)),
      users,
      purchases,
      categories,
      channels: channels.map(serializeChannel),
      ads: ads.map(serializeAd),
      storageStats,
    });
  } catch (err) {
    console.error('Admin overview error:', err);
    res.status(500).json({ error: 'Failed to load admin overview.' });
  }
});

app.patch('/api/admin/films/:id/review', requireRole('admin'), (req, res) => {
  try {
    const filmId = req.params.id;
    const status = req.body?.status;
    if (!['pending', 'approved', 'rejected'].includes(status)) {
      res.status(400).json({ error: 'Invalid film status.' });
      return;
    }

    const existing = db.prepare('SELECT * FROM films WHERE id = ?').get(filmId) as unknown as FilmRow | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Film not found.' });
      return;
    }

    const rejectionReason =
      status === 'rejected' && typeof req.body?.rejectionReason === 'string'
        ? req.body.rejectionReason.trim().slice(0, 300)
        : '';
    const isFeaturedBanner =
      typeof req.body?.isFeaturedBanner === 'boolean'
        ? req.body.isFeaturedBanner
          ? 1
          : 0
        : existing.is_featured_banner;
    const isPopularTrailer =
      typeof req.body?.isPopularTrailer === 'boolean'
        ? req.body.isPopularTrailer
          ? 1
          : 0
        : existing.is_popular_trailer;
    const isComedyPick =
      typeof req.body?.isComedyPick === 'boolean'
        ? req.body.isComedyPick
          ? 1
          : 0
        : existing.is_comedy_pick;
    const priceCredits =
      typeof req.body?.priceCredits === 'number' && Number.isInteger(req.body.priceCredits) && req.body.priceCredits >= 5
        ? req.body.priceCredits
        : existing.price_credits;

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE films
       SET status = ?, rejection_reason = ?, is_featured_banner = ?, is_popular_trailer = ?,
           is_comedy_pick = ?, price_credits = ?, updated_at = ?
       WHERE id = ?`
    ).run(status, rejectionReason, isFeaturedBanner, isPopularTrailer, isComedyPick, priceCredits, now, filmId);

    const updated = db
      .prepare(
        `SELECT f.*, u.display_name as distributor_name, u.company_name
         FROM films f JOIN users u ON u.id = f.distributor_id WHERE f.id = ?`
      )
      .get(filmId) as unknown as FilmRow;

    res.json({ film: serializeFilm(updated, true) });
  } catch (err) {
    console.error('Admin review error:', err);
    res.status(500).json({ error: 'Unable to update film listing.' });
  }
});

app.delete('/api/admin/films/:id', requireRole('admin'), (req, res) => {
  try {
    const filmId = req.params.id;
    const purchaseCount = db
      .prepare('SELECT COUNT(*) as cnt FROM purchases WHERE film_id = ?')
      .get(filmId) as { cnt: number };
    if (purchaseCount.cnt > 0) {
      // Preserve library integrity by rejecting/archiving rather than breaking purchased libraries
      db.prepare("UPDATE films SET status = 'rejected', rejection_reason = 'Archived by administrator' WHERE id = ?").run(
        filmId
      );
      res.json({ archived: true, message: 'Film had existing purchases so listing was archived from Store.' });
      return;
    }
    db.prepare('DELETE FROM films WHERE id = ?').run(filmId);
    res.json({ deleted: true });
  } catch (err) {
    console.error('Admin delete film error:', err);
    res.status(500).json({ error: 'Unable to remove film.' });
  }
});

app.patch('/api/admin/users/:id/distributor-review', requireRole('admin'), (req, res) => {
  try {
    const targetId = req.params.id;
    const decision = req.body?.decision;
    if (decision !== 'approve' && decision !== 'reject') {
      res.status(400).json({ error: 'Decision must be approve or reject.' });
      return;
    }

    const existing = db.prepare('SELECT id, role FROM users WHERE id = ?').get(targetId) as
      | { id: string; role: UserRole }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    if (decision === 'approve') {
      const nextRole: UserRole = existing.role === 'admin' ? 'admin' : 'distributor';
      db.prepare(
        `UPDATE users
         SET role = ?, distributor_status = 'approved', distributor_rejection_reason = ''
         WHERE id = ?`
      ).run(nextRole, targetId);
    } else {
      const nextRole: UserRole = existing.role === 'admin' ? 'admin' : 'viewer';
      const rejectionReason =
        typeof req.body?.rejectionReason === 'string'
          ? req.body.rejectionReason.trim().slice(0, 300)
          : '';
      db.prepare(
        `UPDATE users
         SET role = ?, distributor_status = 'rejected', distributor_rejection_reason = ?
         WHERE id = ?`
      ).run(nextRole, rejectionReason, targetId);
    }

    const updated = db
      .prepare(
        `SELECT id, email, display_name, role, distributor_status, distributor_request_note,
                distributor_rejection_reason, company_name, wallet_credits, is_active, created_at
         FROM users WHERE id = ?`
      )
      .get(targetId);
    res.json({ user: updated });
  } catch (err) {
    console.error('Admin distributor review error:', err);
    res.status(500).json({ error: 'Failed to review distributor application.' });
  }
});

app.patch('/api/admin/users/:id', requireRole('admin'), (req: AuthenticatedRequest, res) => {
  try {
    const targetId = req.params.id;
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as
      | {
          id: string;
          role: UserRole;
          distributor_status: string;
          distributor_rejection_reason: string;
          is_active: number;
          wallet_credits: number;
        }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const nextRole = ['viewer', 'distributor', 'admin'].includes(req.body?.role)
      ? (req.body.role as UserRole)
      : existing.role;
    const nextActive =
      typeof req.body?.isActive === 'boolean' ? (req.body.isActive ? 1 : 0) : existing.is_active;

    if (targetId === req.user!.id && nextActive === 0) {
      res.status(400).json({ error: 'You cannot suspend your own active admin account.' });
      return;
    }

    let nextDistributorStatus = existing.distributor_status || 'none';
    let nextRejectionReason = existing.distributor_rejection_reason || '';
    if (nextRole === 'distributor') {
      nextDistributorStatus = 'approved';
      nextRejectionReason = '';
    } else if (nextRole === 'viewer' && existing.role === 'distributor') {
      nextDistributorStatus = 'none';
    }

    db.prepare(
      'UPDATE users SET role = ?, distributor_status = ?, distributor_rejection_reason = ?, is_active = ? WHERE id = ?'
    ).run(nextRole, nextDistributorStatus, nextRejectionReason, nextActive, targetId);
    const updated = db
      .prepare(
        `SELECT id, email, display_name, role, distributor_status, distributor_request_note,
                distributor_rejection_reason, company_name, wallet_credits, is_active, created_at
         FROM users WHERE id = ?`
      )
      .get(targetId);
    res.json({ user: updated });
  } catch (err) {
    console.error('Admin user update error:', err);
    res.status(500).json({ error: 'Failed to update user.' });
  }
});

app.post('/api/admin/categories', requireRole('admin'), (req, res) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Category name is required.' });
      return;
    }
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const id = `cat_${crypto.randomBytes(4).toString('hex')}`;
    const maxOrderRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM categories').get() as { m: number };
    db.prepare('INSERT INTO categories (id, slug, name, description, sort_order) VALUES (?, ?, ?, ?, ?)').run(
      id,
      slug,
      name,
      description,
      maxOrderRow.m + 1
    );
    res.status(201).json({ category: { id, slug, name, description, sort_order: maxOrderRow.m + 1 } });
  } catch (err) {
    console.error('Add category error:', err);
    res.status(409).json({ error: 'Category already exists or invalid.' });
  }
});

app.delete('/api/admin/categories/:id', requireRole('admin'), (req, res) => {
  try {
    db.prepare('DELETE FROM categories WHERE id = ?').run(req.params.id);
    res.json({ deleted: true });
  } catch (err) {
    console.error('Delete category error:', err);
    res.status(500).json({ error: 'Unable to delete category.' });
  }
});

// Admin Live TV Channel Management (supports JSON or multipart upload)
app.post('/api/admin/channels', requireRole('admin'), upload.single('videoFile'), (req: AuthenticatedRequest, res) =>
  handleSaveLiveChannel(req, res)
);

app.patch('/api/admin/channels/:id', requireRole('admin'), (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM live_channels WHERE id = ?').get(req.params.id) as
      | LiveChannelRow
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Channel not found.' });
      return;
    }
    const isActive = typeof req.body?.isActive === 'boolean' ? (req.body.isActive ? 1 : 0) : existing.is_active;
    const isAdSupported =
      typeof req.body?.isAdSupported === 'boolean' ? (req.body.isAdSupported ? 1 : 0) : existing.is_ad_supported;
    const nowPlayingTitle =
      typeof req.body?.nowPlayingTitle === 'string' && req.body.nowPlayingTitle.trim()
        ? req.body.nowPlayingTitle.trim().slice(0, 100)
        : existing.now_playing_title;

    db.prepare(
      'UPDATE live_channels SET is_active = ?, is_ad_supported = ?, now_playing_title = ? WHERE id = ?'
    ).run(isActive, isAdSupported, nowPlayingTitle, req.params.id);

    const updated = db.prepare('SELECT * FROM live_channels WHERE id = ?').get(req.params.id) as unknown as LiveChannelRow;
    res.json({ channel: serializeChannel(updated) });
  } catch (err) {
    console.error('Update channel error:', err);
    res.status(500).json({ error: 'Unable to update live channel.' });
  }
});

app.delete('/api/admin/channels/:id', requireRole('admin'), (req, res) => {
  try {
    db.prepare('DELETE FROM channel_schedules WHERE channel_id = ?').run(req.params.id);
    db.prepare('DELETE FROM live_channels WHERE id = ?').run(req.params.id);
    setConfig('live_channels_seeded', '1');
    setConfig('channel_schedules_seeded', '1');
    res.json({ deleted: true });
  } catch (err) {
    console.error('Delete channel error:', err);
    res.status(500).json({ error: 'Unable to delete live channel.' });
  }
});

app.delete('/api/admin/channels-samples', requireRole('admin'), (_req, res) => {
  try {
    const sampleIds = [
      'ch_screenit_cinema',
      'ch_pulse_news',
      'ch_arena_sports',
      'ch_comedy_central_indie',
      'ch_atlas_docs',
      'ch_soundstage_live',
    ];
    let removed = 0;
    const delSched = db.prepare('DELETE FROM channel_schedules WHERE channel_id = ?');
    const delCh = db.prepare('DELETE FROM live_channels WHERE id = ?');
    for (const id of sampleIds) {
      delSched.run(id);
      const info = delCh.run(id);
      removed += Number(info.changes);
    }
    setConfig('live_channels_seeded', '1');
    setConfig('channel_schedules_seeded', '1');
    res.json({ deleted: true, removed });
  } catch (err) {
    console.error('Remove sample channels error:', err);
    res.status(500).json({ error: 'Unable to remove sample channels.' });
  }
});

// Admin Ad Campaigns Management
app.post('/api/admin/ads', requireRole('admin'), (req, res) => {
  try {
    const sponsorName = typeof req.body?.sponsorName === 'string' ? req.body.sponsorName.trim().slice(0, 80) : '';
    const headline = typeof req.body?.headline === 'string' ? req.body.headline.trim().slice(0, 120) : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 240) : '';
    const ctaLabel = typeof req.body?.ctaLabel === 'string' ? req.body.ctaLabel.trim().slice(0, 32) : 'Learn More';
    const rawUrl = typeof req.body?.ctaUrl === 'string' ? req.body.ctaUrl.trim() : 'https://screenit.tv';
    const ctaUrl = isSafeHttpUrl(rawUrl) ? rawUrl : 'https://screenit.tv';
    const placement = ['preroll', 'midroll', 'banner'].includes(req.body?.placement) ? req.body.placement : 'banner';
    const skipAfter = Math.max(0, Math.min(15, Number.parseInt(String(req.body?.skipAfterSeconds || '5'), 10) || 5));

    if (!sponsorName || !headline) {
      res.status(400).json({ error: 'Sponsor name and headline are required.' });
      return;
    }

    let videoKey = '';
    if (placement === 'preroll' || placement === 'midroll') {
      const sampleAd = db
        .prepare("SELECT video_file_key FROM ad_campaigns WHERE video_file_key != '' LIMIT 1")
        .get() as { video_file_key: string } | undefined;
      videoKey = sampleAd?.video_file_key || '';
    }

    const id = `ad_${crypto.randomBytes(4).toString('hex')}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO ad_campaigns
       (id, sponsor_name, headline, description, cta_label, cta_url, placement, video_file_key, duration_seconds, skip_after_seconds, accent_color, is_active, impressions_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 8, ?, '#14b8a6', 1, 0, ?)`
    ).run(id, sponsorName, headline, description, ctaLabel, ctaUrl, placement, videoKey, skipAfter, now);

    const row = db.prepare('SELECT * FROM ad_campaigns WHERE id = ?').get(id) as unknown as AdCampaignRow;
    res.status(201).json({ ad: serializeAd(row) });
  } catch (err) {
    console.error('Create ad error:', err);
    res.status(500).json({ error: 'Unable to create ad campaign.' });
  }
});

app.patch('/api/admin/ads/:id', requireRole('admin'), (req, res) => {
  try {
    const existing = db.prepare('SELECT * FROM ad_campaigns WHERE id = ?').get(req.params.id) as
      | AdCampaignRow
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Ad campaign not found.' });
      return;
    }
    const isActive = typeof req.body?.isActive === 'boolean' ? (req.body.isActive ? 1 : 0) : existing.is_active;
    db.prepare('UPDATE ad_campaigns SET is_active = ? WHERE id = ?').run(isActive, req.params.id);
    const updated = db.prepare('SELECT * FROM ad_campaigns WHERE id = ?').get(req.params.id) as unknown as AdCampaignRow;
    res.json({ ad: serializeAd(updated) });
  } catch (err) {
    console.error('Update ad error:', err);
    res.status(500).json({ error: 'Unable to update ad campaign.' });
  }
});

app.delete('/api/admin/ads/:id', requireRole('admin'), (req, res) => {
  try {
    db.prepare('DELETE FROM ad_campaigns WHERE id = ?').run(req.params.id);
    res.json({ deleted: true });
  } catch (err) {
    console.error('Delete ad error:', err);
    res.status(500).json({ error: 'Unable to delete ad campaign.' });
  }
});

app.get('/api/admin/export-zip', requireRole('admin'), (_req, res) => {
  try {
    const zipBuffer = buildProjectZipBuffer(process.cwd());
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="screenit-app.zip"');
    res.setHeader('Content-Length', String(zipBuffer.length));
    res.send(zipBuffer);
  } catch (err) {
    console.error('Export zip error:', err);
    res.status(500).json({ error: 'Could not generate project archive.' });
  }
});

// ---------- VITE / STATIC HOSTING ----------

async function startServer(): Promise<void> {
  await seedDatabaseIfEmpty();
  resumePendingMediaJobs();

  const publicDir = path.resolve(process.cwd(), 'public');
  app.use(
    express.static(publicDir, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.webmanifest')) {
          res.setHeader('Content-Type', 'application/manifest+json');
        }
      },
    })
  );

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`screenit platform running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start screenit server:', err);
  process.exit(1);
});
