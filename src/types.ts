export type UserRole = 'viewer' | 'distributor' | 'admin';
export type DistributorStatus = 'none' | 'pending' | 'approved' | 'rejected';

export type AppTab =
  | 'home'
  | 'live'
  | 'library'
  | 'wallet'
  | 'settings'
  | 'store'
  | 'distributor'
  | 'admin';

export interface User {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  distributorStatus: DistributorStatus;
  distributorRequestNote: string;
  distributorRejectionReason: string;
  companyName: string | null;
  bio: string;
  walletCredits: number;
  isActive: boolean;
}

export interface PosterTheme {
  bg?: string;
  accent?: string;
  subtitle?: string;
  code?: string;
}

export interface CompressionSummary {
  codec: string;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  savingsPercent: number;
}

export interface Film {
  id: string;
  title: string;
  logline: string;
  synopsis: string;
  genre: string;
  categorySlug: string;
  releaseYear: number;
  durationSeconds: number;
  director: string;
  country: string;
  priceCredits: number;
  posterUrl: string;
  bannerUrl: string | null;
  posterTheme: PosterTheme;
  trailerUrl: string;
  isFeaturedBanner: boolean;
  isPopularTrailer: boolean;
  isComedyPick: boolean;
  status: 'pending' | 'approved' | 'rejected';
  rejectionReason: string;
  distributorId: string;
  distributorName: string;
  createdAt: string;
  compressionSummary: CompressionSummary;
  movieCompressedKey?: string;
  checksumSha256?: string;
  salesCount?: number;
  creditsEarned?: number;
}

export interface Category {
  id: string;
  slug: string;
  name: string;
  description: string;
  sort_order: number;
}

export interface ProgressEntry {
  progressSeconds: number;
  durationSeconds: number;
  completed: boolean;
}

export interface LibraryItem extends Film {
  purchasedAt: string;
  creditsPaid: number;
  restoredAt: string | null;
  progressSeconds: number;
  trackedDurationSeconds: number;
  completed: boolean;
  lastWatchedAt: string | null;
}

export interface WalletTransaction {
  id: string;
  type: 'demo_recharge' | 'purchase' | 'refund' | 'signup_bonus';
  amount_credits: number;
  balance_after: number;
  description: string;
  provider: string;
  reference_code: string;
  film_id: string | null;
  created_at: string;
}

export interface PurchaseHistoryItem {
  id: string;
  film_id: string;
  credits_paid: number;
  restored_at: string | null;
  created_at: string;
  title: string;
  poster_url: string;
  genre: string;
}

export interface WalletData {
  balance: number;
  paymentMode: 'demo';
  providerName: string;
  isLiveGateway: boolean;
  transactions: WalletTransaction[];
  purchases: PurchaseHistoryItem[];
}

export interface CatalogResponse {
  films: Film[];
  featuredBanners: Film[];
  popularTrailers: Film[];
  comedyPicks: Film[];
  categories: Category[];
  ownedFilmIds: string[];
  progressMap: Record<string, ProgressEntry>;
}

export interface AdminUserRow {
  id: string;
  email: string;
  display_name: string;
  role: UserRole;
  distributor_status: DistributorStatus;
  distributor_request_note: string;
  distributor_rejection_reason: string;
  company_name: string | null;
  wallet_credits: number;
  is_active: number;
  created_at: string;
}

export interface AdminPurchaseRow {
  id: string;
  credits_paid: number;
  restored_at: string | null;
  created_at: string;
  buyer_email: string;
  buyer_name: string;
  film_title: string;
}

export type LiveSourceType = 'upload' | 'url' | 'embed';

export interface ProgrammeSlot {
  id: string;
  channelId: string;
  title: string;
  description: string;
  startTime: string; // HH:MM (24-hour local broadcast time)
  endTime: string; // HH:MM (24-hour local broadcast time; supports overnight wrap)
  durationMinutes: number;
  dayOfWeek: string; // 'daily' or comma-separated 0..6
  createdAt: string;
}

export interface LiveChannel {
  id: string;
  channelNumber: number;
  name: string;
  category: string;
  tagline: string;
  nowPlayingTitle: string;
  nowPlayingDesc: string;
  upNextTitle: string;
  upNextTime: string;
  sourceType: LiveSourceType;
  externalStreamUrl: string;
  embedUrl: string | null;
  ownerUserId: string | null;
  streamUrl: string;
  hasStream: boolean;
  durationSeconds: number;
  liveOffsetSeconds: number;
  posterUrl: string;
  accentColor: string;
  isAdSupported: boolean;
  isActive: boolean;
  createdAt: string;
  schedule: ProgrammeSlot[];
}

export interface PlayerPreferences {
  startMuted: boolean;
  fitMode: 'contain' | 'cover';
  autoHideControls: boolean;
}

export type AdPlacement = 'preroll' | 'midroll' | 'banner';

export interface AdCampaign {
  id: string;
  sponsorName: string;
  headline: string;
  description: string;
  ctaLabel: string;
  ctaUrl: string;
  placement: AdPlacement;
  videoUrl: string | null;
  durationSeconds: number;
  skipAfterSeconds: number;
  accentColor: string;
  isActive: boolean;
  impressionsCount: number;
  createdAt: string;
}

export interface AdminOverview {
  films: Film[];
  users: AdminUserRow[];
  purchases: AdminPurchaseRow[];
  categories: Category[];
  channels: LiveChannel[];
  ads: AdCampaign[];
  storageStats: {
    total_films: number;
    total_original_bytes: number;
    total_compressed_bytes: number;
  };
}

export type CompressionPreset = 'data_saver' | 'standard_hd' | 'high_quality' | 'original';
export type MediaAssetStatus = 'pending' | 'uploading' | 'processing' | 'completed' | 'failed';

export interface MediaRendition {
  label: string;
  height: number;
  width: number;
  bandwidth: number;
  playlistPath: string;
  url: string;
}

export interface MediaAsset {
  id: string;
  ownerUserId: string;
  title: string;
  originalFilename: string;
  mimeType: string;
  sourceFormat: string;
  sha256Hash: string;
  preset: CompressionPreset;
  status: MediaAssetStatus;
  progressPercent: number;
  processingStage: string;
  errorMessage: string;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  hlsSizeBytes: number;
  savingsPercent: number;
  width: number;
  height: number;
  durationSeconds: number;
  videoCodec: string;
  audioCodec: string;
  hasOriginal: boolean;
  hasOptimized: boolean;
  hasHls: boolean;
  thumbnailUrl: string | null;
  streamUrl: string | null;
  hlsMasterUrl: string | null;
  renditions: MediaRendition[];
  keepOriginal: boolean;
  totalChunks: number;
  receivedChunks: number;
  attachedChannelId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MediaSettings {
  keepOriginalFiles: boolean;
  defaultPreset: CompressionPreset;
}

export interface MediaDashboardResponse {
  assets: MediaAsset[];
  settings: MediaSettings;
  stats: {
    pendingCount: number;
    uploadingCount: number;
    processingCount: number;
    completedCount: number;
    failedCount: number;
    totalOriginalBytes: number;
    totalCompressedBytes: number;
    totalHlsBytes: number;
    totalSavingsBytes: number;
    totalSavingsPercent: number;
  };
}
