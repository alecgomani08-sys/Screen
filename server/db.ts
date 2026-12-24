import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'screen.sqlite');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('viewer', 'distributor', 'admin')),
    distributor_status TEXT NOT NULL DEFAULT 'none' CHECK (distributor_status IN ('none', 'pending', 'approved', 'rejected')),
    distributor_request_note TEXT DEFAULT '',
    distributor_rejection_reason TEXT DEFAULT '',
    company_name TEXT,
    bio TEXT DEFAULT '',
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    wallet_credits INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS films (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    logline TEXT NOT NULL,
    synopsis TEXT NOT NULL,
    genre TEXT NOT NULL,
    category_slug TEXT NOT NULL,
    release_year INTEGER NOT NULL,
    duration_seconds INTEGER NOT NULL DEFAULT 300,
    director TEXT NOT NULL,
    country TEXT NOT NULL,
    price_credits INTEGER NOT NULL DEFAULT 25,
    poster_url TEXT NOT NULL,
    banner_url TEXT,
    poster_theme TEXT NOT NULL DEFAULT '{}',
    trailer_file_key TEXT NOT NULL,
    movie_compressed_key TEXT NOT NULL,
    original_size_bytes INTEGER NOT NULL DEFAULT 0,
    compressed_size_bytes INTEGER NOT NULL DEFAULT 0,
    compression_codec TEXT NOT NULL DEFAULT 'gzip-vault-v1',
    checksum_sha256 TEXT NOT NULL DEFAULT '',
    is_featured_banner INTEGER NOT NULL DEFAULT 0,
    is_popular_trailer INTEGER NOT NULL DEFAULT 0,
    is_comedy_pick INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    rejection_reason TEXT DEFAULT '',
    distributor_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (distributor_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS wallet_transactions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('demo_recharge', 'purchase', 'refund', 'signup_bonus')),
    amount_credits INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    description TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'demo_credit_adapter',
    reference_code TEXT NOT NULL,
    film_id TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS purchases (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    film_id TEXT NOT NULL,
    credits_paid INTEGER NOT NULL,
    transaction_id TEXT NOT NULL,
    restored_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (user_id, film_id),
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (film_id) REFERENCES films(id)
  );

  CREATE TABLE IF NOT EXISTS playback_progress (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    film_id TEXT NOT NULL,
    progress_seconds REAL NOT NULL DEFAULT 0,
    duration_seconds REAL NOT NULL DEFAULT 0,
    completed INTEGER NOT NULL DEFAULT 0,
    last_watched_at TEXT NOT NULL,
    UNIQUE (user_id, film_id),
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (film_id) REFERENCES films(id)
  );

  CREATE TABLE IF NOT EXISTS system_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS live_channels (
    id TEXT PRIMARY KEY,
    channel_number INTEGER NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    tagline TEXT NOT NULL,
    now_playing_title TEXT NOT NULL,
    now_playing_desc TEXT NOT NULL,
    up_next_title TEXT NOT NULL,
    up_next_time TEXT NOT NULL,
    stream_file_key TEXT NOT NULL,
    source_type TEXT NOT NULL DEFAULT 'upload',
    external_stream_url TEXT DEFAULT '',
    owner_user_id TEXT DEFAULT NULL,
    duration_seconds INTEGER NOT NULL DEFAULT 20,
    poster_url TEXT DEFAULT '',
    accent_color TEXT NOT NULL DEFAULT '#14b8a6',
    is_ad_supported INTEGER NOT NULL DEFAULT 1,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ad_campaigns (
    id TEXT PRIMARY KEY,
    sponsor_name TEXT NOT NULL,
    headline TEXT NOT NULL,
    description TEXT NOT NULL,
    cta_label TEXT NOT NULL DEFAULT 'Learn More',
    cta_url TEXT NOT NULL DEFAULT 'https://screenit.tv',
    placement TEXT NOT NULL CHECK (placement IN ('preroll', 'midroll', 'banner')),
    video_file_key TEXT DEFAULT '',
    duration_seconds INTEGER NOT NULL DEFAULT 8,
    skip_after_seconds INTEGER NOT NULL DEFAULT 5,
    accent_color TEXT NOT NULL DEFAULT '#14b8a6',
    is_active INTEGER NOT NULL DEFAULT 1,
    impressions_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ad_impressions (
    id TEXT PRIMARY KEY,
    ad_id TEXT NOT NULL,
    surface TEXT NOT NULL,
    target_id TEXT,
    completed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (ad_id) REFERENCES ad_campaigns(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS channel_schedules (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    duration_minutes INTEGER NOT NULL,
    day_of_week TEXT NOT NULL DEFAULT 'daily',
    created_at TEXT NOT NULL,
    FOREIGN KEY (channel_id) REFERENCES live_channels(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_channel_schedules_channel ON channel_schedules(channel_id, start_time);

  CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    mime_type TEXT NOT NULL DEFAULT 'video/mp4',
    source_format TEXT DEFAULT '',
    sha256_hash TEXT DEFAULT '',
    preset TEXT NOT NULL DEFAULT 'standard_hd' CHECK (preset IN ('data_saver', 'standard_hd', 'high_quality', 'original')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'uploading', 'processing', 'completed', 'failed')),
    progress_percent INTEGER NOT NULL DEFAULT 0,
    processing_stage TEXT DEFAULT '',
    error_message TEXT DEFAULT '',
    original_size_bytes INTEGER NOT NULL DEFAULT 0,
    compressed_size_bytes INTEGER NOT NULL DEFAULT 0,
    hls_size_bytes INTEGER NOT NULL DEFAULT 0,
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    duration_seconds REAL NOT NULL DEFAULT 0,
    video_codec TEXT DEFAULT '',
    audio_codec TEXT DEFAULT '',
    original_file_key TEXT DEFAULT '',
    optimized_file_key TEXT DEFAULT '',
    hls_dir_key TEXT DEFAULT '',
    thumbnail_key TEXT DEFAULT '',
    renditions_json TEXT DEFAULT '[]',
    keep_original INTEGER NOT NULL DEFAULT 1,
    total_chunks INTEGER NOT NULL DEFAULT 0,
    received_chunks INTEGER NOT NULL DEFAULT 0,
    attached_channel_id TEXT DEFAULT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_media_assets_status ON media_assets(status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_media_assets_hash ON media_assets(sha256_hash);
`);

// Safe migrations for existing databases created before Live TV upload/connect fields
const liveColRows = db.prepare('PRAGMA table_info(live_channels)').all() as Array<{ name: string }>;
const liveCols = new Set(liveColRows.map((c) => c.name));
if (!liveCols.has('source_type')) {
  db.exec("ALTER TABLE live_channels ADD COLUMN source_type TEXT NOT NULL DEFAULT 'upload'");
}
if (!liveCols.has('external_stream_url')) {
  db.exec("ALTER TABLE live_channels ADD COLUMN external_stream_url TEXT DEFAULT ''");
}
if (!liveCols.has('owner_user_id')) {
  db.exec('ALTER TABLE live_channels ADD COLUMN owner_user_id TEXT DEFAULT NULL');
}

// Safe migrations for distributor approval workflow on users table
const userColRows = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
const userCols = new Set(userColRows.map((c) => c.name));
if (!userCols.has('distributor_status')) {
  db.exec(
    "ALTER TABLE users ADD COLUMN distributor_status TEXT NOT NULL DEFAULT 'none'"
  );
  // Preserve access for existing distributor accounts
  db.exec(
    "UPDATE users SET distributor_status = 'approved' WHERE role = 'distributor'"
  );
}
if (!userCols.has('distributor_request_note')) {
  db.exec("ALTER TABLE users ADD COLUMN distributor_request_note TEXT DEFAULT ''");
}
if (!userCols.has('distributor_rejection_reason')) {
  db.exec("ALTER TABLE users ADD COLUMN distributor_rejection_reason TEXT DEFAULT ''");
}

export function getConfig(key: string): string | null {
  const row = db.prepare('SELECT value FROM system_config WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export function setConfig(key: string, value: string): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO system_config (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, value, now);
}
