import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { db, getConfig, setConfig } from './db.ts';
import { hashPassword } from './auth.ts';
import { mediaVault } from './mediaVault.ts';

function generateSampleMp4Buffer(label: string, colorHex: string, durationSec: number, freqHz: number): Buffer {
  const tmpFile = path.join(os.tmpdir(), `screen_seed_${crypto.randomBytes(6).toString('hex')}.mp4`);
  try {
    // Hardcoded constant ffmpeg pipeline for local demo media generation only (no user input)
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        `color=c=${colorHex}:s=640x360:d=${durationSec}:r=24`,
        '-f',
        'lavfi',
        '-i',
        `sine=frequency=${freqHz}:duration=${durationSec}`,
        '-vf',
        `drawbox=x=24:y=24:w=592:h=312:color=0x14b8a6@0.35:t=2,drawbox=x=40:y=290:w=180:h=28:color=0x0f1115@0.8:t=fill`,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-b:v',
        '220k',
        '-c:a',
        'aac',
        '-b:a',
        '48k',
        '-movflags',
        '+faststart',
        tmpFile,
      ],
      { stdio: 'ignore' }
    );
    return fs.readFileSync(tmpFile);
  } catch {
    // Minimal fallback bytes if ffmpeg is unavailable in a given environment
    return Buffer.from(`SCREEN_DEMO_STREAM_${label}`);
  } finally {
    if (fs.existsSync(tmpFile)) {
      fs.unlinkSync(tmpFile);
    }
  }
}

export async function seedDatabaseIfEmpty(): Promise<void> {
  const catCountRow = db.prepare('SELECT COUNT(*) as cnt FROM categories').get() as { cnt: number };
  if (catCountRow.cnt === 0) {
    const categories = [
      { id: 'cat_independent', slug: 'independent', name: 'Independent', description: 'Creator-owned cinema and festival debuts', sortOrder: 1 },
      { id: 'cat_african', slug: 'african', name: 'African', description: 'Contemporary stories across the continent', sortOrder: 2 },
      { id: 'cat_international', slug: 'international', name: 'International', description: 'Acclaimed world cinema selections', sortOrder: 3 },
      { id: 'cat_short', slug: 'short-films', name: 'Short Films', description: 'Focused narratives under 30 minutes', sortOrder: 4 },
      { id: 'cat_docs', slug: 'documentaries', name: 'Documentaries', description: 'Non-fiction portraits and investigations', sortOrder: 5 },
      { id: 'cat_comedy', slug: 'comedy', name: 'Comedy', description: 'Deadpan satire, ensemble, and indie humor', sortOrder: 6 },
      { id: 'cat_drama', slug: 'drama', name: 'Drama', description: 'Character-driven features', sortOrder: 7 },
      { id: 'cat_action', slug: 'action', name: 'Action', description: 'Noir thrillers and kinetic cinema', sortOrder: 8 },
      { id: 'cat_festival', slug: 'festival-selections', name: 'Festival Selections', description: 'Official jury & audience picks', sortOrder: 9 },
    ];
    const insertCat = db.prepare(
      'INSERT INTO categories (id, slug, name, description, sort_order) VALUES (?, ?, ?, ?, ?)'
    );
    for (const c of categories) {
      insertCat.run(c.id, c.slug, c.name, c.description, c.sortOrder);
    }
  }

  const filmCountRow = db.prepare('SELECT COUNT(*) as cnt FROM films').get() as { cnt: number };
  if (filmCountRow.cnt > 0) {
    // Ensure demo accounts reflect screenit.demo branding on existing databases
    const hasNewViewer = db.prepare("SELECT id FROM users WHERE email = 'viewer@screenit.demo'").get();
    if (!hasNewViewer) {
      db.prepare("UPDATE users SET email = 'viewer@screenit.demo' WHERE email = 'viewer@screen.demo'").run();
    }
    const hasNewCreator = db.prepare("SELECT id FROM users WHERE email = 'creator@screenit.demo'").get();
    if (!hasNewCreator) {
      db.prepare("UPDATE users SET email = 'creator@screenit.demo' WHERE email = 'creator@screen.demo'").run();
    }
    await seedLiveAndAdsIfEmpty();
    return;
  }

  const now = new Date().toISOString();

  // Seed Demo Viewer & Demo Distributor accounts (Admin uses env passcode or first-run claim)
  const viewerCreds = hashPassword('demo1234');
  const distributorCreds = hashPassword('demo1234');

  const viewerId = 'usr_demo_viewer';
  const distributorId = 'usr_demo_distributor';

  db.prepare(
    `INSERT OR IGNORE INTO users
     (id, email, display_name, role, company_name, bio, password_hash, password_salt, wallet_credits, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(
    viewerId,
    'viewer@screenit.demo',
    'Tariq Mensah',
    'viewer',
    null,
    'Independent film collector & weekend festival viewer.',
    viewerCreds.hash,
    viewerCreds.salt,
    180,
    now
  );

  db.prepare(
    `INSERT OR IGNORE INTO users
     (id, email, display_name, role, distributor_status, company_name, bio, password_hash, password_salt, wallet_credits, is_active, created_at)
     VALUES (?, ?, ?, ?, 'approved', ?, ?, ?, ?, ?, 1, ?)`
  ).run(
    distributorId,
    'creator@screenit.demo',
    'Amara Okafor',
    'distributor',
    'Savanna Frame Collective',
    'Independent pan-African distribution collective and studio.',
    distributorCreds.hash,
    distributorCreds.salt,
    95,
    now
  );

  // Generate compact reusable sample video clips (2 trailers + 2 feature masters) compressed into Vault
  const trailerTealBuf = generateSampleMp4Buffer('TRAILER_TEAL', '0x112228', 7, 220);
  const trailerAmberBuf = generateSampleMp4Buffer('TRAILER_AMBER', '0x231b16', 7, 262);
  const featureTealBuf = generateSampleMp4Buffer('FEATURE_TEAL', '0x0f171e', 16, 196);
  const featureWarmBuf = generateSampleMp4Buffer('FEATURE_WARM', '0x1c1718', 16, 247);

  const catalogSpecs = [
    {
      id: 'film_horizon_protocol',
      title: 'Horizon Protocol',
      logline: 'A rogue orbital signal analyst uncovers a blackout grid spanning three coastal megacities.',
      synopsis:
        'Set in a rain-soaked 2034 metropolis, former telemetry engineer Kofi Dlamini intercepts an encrypted relay hidden inside municipal power lines. With 14 hours before the grid locks down, he must outrun private contractors and broadcast the unedited archive.',
      genre: 'Sci-Fi · Action',
      categorySlug: 'action',
      releaseYear: 2026,
      durationSeconds: 16,
      director: 'Zainab Bello',
      country: 'South Africa / Nigeria',
      priceCredits: 45,
      posterUrl: '/src/assets/images/banner_horizon_protocol_1797359701343.jpg',
      bannerUrl: '/src/assets/images/banner_horizon_protocol_1797359701343.jpg',
      posterTheme: { bg: '#0d1b22', accent: '#14b8a6', code: 'HP-26' },
      isFeaturedBanner: 1,
      isPopularTrailer: 1,
      isComedyPick: 0,
      status: 'approved',
      variant: 'teal',
    },
    {
      id: 'film_kalahari_echo',
      title: 'Echoes of Kalahari',
      logline: 'Two field recordists cross 900 kilometers of salt pan to archive vanishing desert acoustics.',
      synopsis:
        'Armed with analog tape decks and a rebuilt expedition rover, sound archivist Lerato Molefe and cinematographer Hendrik Vos spend four seasons capturing the wind harps, night storms, and oral histories of the southern basin.',
      genre: 'Documentary · Festival',
      categorySlug: 'documentaries',
      releaseYear: 2025,
      durationSeconds: 16,
      director: 'Lerato Molefe',
      country: 'Botswana',
      priceCredits: 35,
      posterUrl: '/src/assets/images/banner_kalahari_echo_1797359701485.jpg',
      bannerUrl: '/src/assets/images/banner_kalahari_echo_1797359701485.jpg',
      posterTheme: { bg: '#221a14', accent: '#f59e0b', code: 'EK-25' },
      isFeaturedBanner: 1,
      isPopularTrailer: 1,
      isComedyPick: 0,
      status: 'approved',
      variant: 'warm',
    },
    {
      id: 'film_last_frequency',
      title: 'The Last Frequency',
      logline: 'On a fog-bound Atlantic headland, a lighthouse keeper receives transmissions from a ship missing since 1998.',
      synopsis:
        'Isolated for winter maintenance on St. Jude Point, acoustic technician Claire Moreau logs a rhythmic Morse anomaly echoing through the foghorn tower. As the tide cuts off the causeway, memory and signal begin to blur.',
      genre: 'Independent · Drama',
      categorySlug: 'independent',
      releaseYear: 2026,
      durationSeconds: 16,
      director: 'Tomasz Kowalski',
      country: 'Ireland / Poland',
      priceCredits: 40,
      posterUrl: '/src/assets/images/poster_last_frequency_1797359701740.jpg',
      bannerUrl: '/src/assets/images/poster_last_frequency_1797359701740.jpg',
      posterTheme: { bg: '#0f1c1e', accent: '#2dd4bf', code: 'LF-26' },
      isFeaturedBanner: 1,
      isPopularTrailer: 1,
      isComedyPick: 0,
      status: 'approved',
      variant: 'teal',
    },
    {
      id: 'film_lagos_midnight',
      title: 'Lagos Midnight',
      logline: 'A courier with one damaged reel of evidence has until first ferry across Third Mainland Bridge.',
      synopsis:
        'Shot on location between midnight and 5 a.m., Lagos Midnight tracks a dispatch rider who accepts an unmarked aluminum canister only to discover every traffic camera on the island has been rerouted to find him.',
      genre: 'African · Action',
      categorySlug: 'african',
      releaseYear: 2026,
      durationSeconds: 16,
      director: 'Tunde Adebayo',
      country: 'Nigeria',
      priceCredits: 50,
      posterUrl: '/src/assets/images/poster_lagos_midnight_1797359702386.jpg',
      bannerUrl: null,
      posterTheme: { bg: '#0d161f', accent: '#14b8a6', code: 'LM-26' },
      isFeaturedBanner: 0,
      isPopularTrailer: 1,
      isComedyPick: 0,
      status: 'approved',
      variant: 'teal',
    },
    {
      id: 'film_extra_credit',
      title: 'Extra Credit',
      logline: 'An underpaid arthouse projectionist accidentally splices his landlord’s tax audit into opening night.',
      synopsis:
        'Leo has kept the two-screen Rialto cinema running on duct tape and stale butter for six years. When an eccentric festival jury arrives the same night as a surprise municipal inspection, nothing stays on the right reel.',
      genre: 'Comedy · Independent',
      categorySlug: 'comedy',
      releaseYear: 2025,
      durationSeconds: 16,
      director: 'Maya Lin-Vega',
      country: 'Canada',
      priceCredits: 30,
      posterUrl: '/src/assets/images/poster_extra_credit_1797359703404.jpg',
      bannerUrl: null,
      posterTheme: { bg: '#1e1915', accent: '#fbbf24', code: 'EC-25' },
      isFeaturedBanner: 0,
      isPopularTrailer: 0,
      isComedyPick: 1,
      status: 'approved',
      variant: 'warm',
    },
    {
      id: 'film_three_flights_up',
      title: 'Three Flights Up',
      logline: 'Two estranged brothers try to move a six-foot potted palm before the wedding guests arrive.',
      synopsis:
        'What begins as a ten-minute favor in a narrow walk-up apartment turns into a four-hour diplomatic standoff involving six vintage suitcases, an allergic best man, and a stubborn building superintendent.',
      genre: 'Comedy · International',
      categorySlug: 'comedy',
      releaseYear: 2026,
      durationSeconds: 16,
      director: 'Jonas Lindholm',
      country: 'Denmark / UK',
      priceCredits: 30,
      posterUrl: '/src/assets/images/poster_three_flights_up_1797359703213.jpg',
      bannerUrl: null,
      posterTheme: { bg: '#211c14', accent: '#eab308', code: 'TF-26' },
      isFeaturedBanner: 0,
      isPopularTrailer: 0,
      isComedyPick: 1,
      status: 'approved',
      variant: 'warm',
    },
    {
      id: 'film_subtitles_breakfast',
      title: 'Subtitles for Breakfast',
      logline: 'A chaotic translation agency hires an overly literal novelist to dub a romantic sitcom overnight.',
      synopsis:
        'In a single bustling Lisbon studio, four voice actors and one sleepless translator rewrite every melodramatic line into deadpan philosophical observations, accidentally creating a cult hit.',
      genre: 'Comedy · Short Film',
      categorySlug: 'short-films',
      releaseYear: 2025,
      durationSeconds: 16,
      director: 'Inês Ferreira',
      country: 'Portugal',
      priceCredits: 20,
      posterUrl: 'svg:subtitles',
      bannerUrl: null,
      posterTheme: { bg: '#161f24', accent: '#2dd4bf', subtitle: 'LISBON STUDIO CUT', code: 'SB-25' },
      isFeaturedBanner: 0,
      isPopularTrailer: 0,
      isComedyPick: 1,
      status: 'approved',
      variant: 'teal',
    },
    {
      id: 'film_parking_meter_blues',
      title: 'Parking Meter Blues',
      logline: 'A neighborhood jazz trio stages an elaborate street performance to stall a tow truck for twenty minutes.',
      synopsis:
        'When their van breaks down in a loading zone outside their first big audition, three musicians turn a municipal citation dispute into an impromptu block party.',
      genre: 'Comedy · Short Film',
      categorySlug: 'comedy',
      releaseYear: 2025,
      durationSeconds: 16,
      director: 'Devon Brooks',
      country: 'United States',
      priceCredits: 20,
      posterUrl: 'svg:parking',
      bannerUrl: null,
      posterTheme: { bg: '#1b1924', accent: '#38bdf8', subtitle: 'SHORT JURY WINNER', code: 'PM-25' },
      isFeaturedBanner: 0,
      isPopularTrailer: 0,
      isComedyPick: 1,
      status: 'approved',
      variant: 'warm',
    },
    {
      id: 'film_nairobi_soundcheck',
      title: 'Nairobi Soundcheck',
      logline: 'Inside the 72 hours leading up to an independent rooftop vinyl session in Westlands.',
      synopsis:
        'An intimate portrait of producers, crate diggers, and session brass players rebuilding an analog mastering rig for one live sunset broadcast.',
      genre: 'African · Documentary',
      categorySlug: 'african',
      releaseYear: 2026,
      durationSeconds: 16,
      director: 'Wanjiku Mwangi',
      country: 'Kenya',
      priceCredits: 35,
      posterUrl: 'svg:nairobi',
      bannerUrl: null,
      posterTheme: { bg: '#111d1c', accent: '#14b8a6', subtitle: 'ANALOG SESSIONS', code: 'NS-26' },
      isFeaturedBanner: 0,
      isPopularTrailer: 1,
      isComedyPick: 0,
      status: 'approved',
      variant: 'teal',
    },
    {
      id: 'film_glass_harbour',
      title: 'Glass Harbour',
      logline: 'A marine surveyor returning to her hometown shipyard confronts the blueprints her father left behind.',
      synopsis:
        'Winner of the Nordic Coastal Selection, Glass Harbour is a quiet architectural drama about heritage craft, tide tables, and second chances.',
      genre: 'International · Festival',
      categorySlug: 'festival-selections',
      releaseYear: 2025,
      durationSeconds: 16,
      director: 'Freja Holm',
      country: 'Norway',
      priceCredits: 40,
      posterUrl: 'svg:harbour',
      bannerUrl: null,
      posterTheme: { bg: '#131820', accent: '#5eead4', subtitle: 'OFFICIAL SELECTION', code: 'GH-25' },
      isFeaturedBanner: 0,
      isPopularTrailer: 0,
      isComedyPick: 0,
      status: 'approved',
      variant: 'teal',
    },
    {
      id: 'film_monsoon_postcard',
      title: 'Monsoon Postcard',
      logline: 'A coastal postmaster sorts decades of undelivered letters during the final week before automation.',
      synopsis:
        'Submitted by Savanna Frame Collective for review. A quiet cross-continental short drama filmed on 16mm about memory, ink, and coastal rail routes.',
      genre: 'International · Drama',
      categorySlug: 'international',
      releaseYear: 2026,
      durationSeconds: 16,
      director: 'Rohan Deshmukh',
      country: 'India / Kenya',
      priceCredits: 25,
      posterUrl: 'svg:monsoon',
      bannerUrl: null,
      posterTheme: { bg: '#1a1a22', accent: '#2dd4bf', subtitle: 'REVIEW SUBMISSION', code: 'MP-26' },
      isFeaturedBanner: 0,
      isPopularTrailer: 0,
      isComedyPick: 0,
      status: 'pending',
      variant: 'warm',
    },
  ];

  const insertFilm = db.prepare(
    `INSERT INTO films (
      id, title, logline, synopsis, genre, category_slug, release_year, duration_seconds,
      director, country, price_credits, poster_url, banner_url, poster_theme,
      trailer_file_key, movie_compressed_key, original_size_bytes, compressed_size_bytes,
      compression_codec, checksum_sha256, is_featured_banner, is_popular_trailer, is_comedy_pick,
      status, rejection_reason, distributor_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)`
  );

  for (const spec of catalogSpecs) {
    const trailerBuf = spec.variant === 'teal' ? trailerTealBuf : trailerAmberBuf;
    const featureBuf = spec.variant === 'teal' ? featureTealBuf : featureWarmBuf;
    const trailerKey = mediaVault.saveTrailerBuffer(trailerBuf, spec.id, '.mp4');
    const compressed = await mediaVault.saveCompressedMovie(featureBuf, spec.id, false);

    insertFilm.run(
      spec.id,
      spec.title,
      spec.logline,
      spec.synopsis,
      spec.genre,
      spec.categorySlug,
      spec.releaseYear,
      spec.durationSeconds,
      spec.director,
      spec.country,
      spec.priceCredits,
      spec.posterUrl,
      spec.bannerUrl,
      JSON.stringify(spec.posterTheme),
      trailerKey,
      compressed.key,
      compressed.originalSizeBytes,
      compressed.compressedSizeBytes,
      'gzip-vault-v1',
      compressed.checksumSha256,
      spec.isFeaturedBanner,
      spec.isPopularTrailer,
      spec.isComedyPick,
      spec.status,
      distributorId,
      now,
      now
    );
  }

  // Seed initial demo wallet history + 1 owned film for viewer@screen.demo so My Movies works out of the box
  const txIdBonus = 'tx_demo_bonus';
  const txIdPurchase = 'tx_demo_purchase_1';
  db.prepare(
    `INSERT INTO wallet_transactions
     (id, user_id, type, amount_credits, balance_after, description, provider, reference_code, film_id, created_at)
     VALUES (?, ?, 'demo_recharge', 220, 220, ?, 'demo_credit_adapter', 'DEMO-INIT-220', NULL, ?)`
  ).run(txIdBonus, viewerId, 'Initial demo wallet credit pack', now);

  db.prepare(
    `INSERT INTO wallet_transactions
     (id, user_id, type, amount_credits, balance_after, description, provider, reference_code, film_id, created_at)
     VALUES (?, ?, 'purchase', -40, 180, ?, 'demo_credit_adapter', 'PUR-LF-001', 'film_last_frequency', ?)`
  ).run(txIdPurchase, viewerId, 'Purchased "The Last Frequency"', now);

  const lfRow = db
    .prepare('SELECT movie_compressed_key FROM films WHERE id = ?')
    .get('film_last_frequency') as { movie_compressed_key: string } | undefined;
  if (lfRow) {
    await mediaVault.restoreMovieForPlayback(lfRow.movie_compressed_key);
  }

  db.prepare(
    `INSERT INTO purchases (id, user_id, film_id, credits_paid, transaction_id, restored_at, created_at)
     VALUES ('pur_demo_1', ?, 'film_last_frequency', 40, ?, ?, ?)`
  ).run(viewerId, txIdPurchase, now, now);

  db.prepare(
    `INSERT INTO playback_progress (id, user_id, film_id, progress_seconds, duration_seconds, completed, last_watched_at)
     VALUES ('prog_demo_1', ?, 'film_last_frequency', 6.4, 16, 0, ?)`
  ).run(viewerId, now);

  await seedLiveAndAdsIfEmpty();
}

async function seedLiveAndAdsIfEmpty(): Promise<void> {
  const now = new Date().toISOString();

  const adCount = db.prepare('SELECT COUNT(*) as cnt FROM ad_campaigns').get() as { cnt: number };
  if (adCount.cnt === 0) {
    const adTealBuf = generateSampleMp4Buffer('AD_TEAL', '0x0f2529', 8, 330);
    const adAmberBuf = generateSampleMp4Buffer('AD_AMBER', '0x261a0e', 8, 294);
    const adTealKey = mediaVault.saveTrailerBuffer(adTealBuf, 'ad_spot_teal', '.mp4');
    const adAmberKey = mediaVault.saveTrailerBuffer(adAmberBuf, 'ad_spot_amber', '.mp4');

    const insertAd = db.prepare(
      `INSERT INTO ad_campaigns
       (id, sponsor_name, headline, description, cta_label, cta_url, placement, video_file_key, duration_seconds, skip_after_seconds, accent_color, is_active, impressions_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`
    );

    insertAd.run(
      'ad_solaris_audio',
      'Solaris Audio',
      'Studio Headphones Built for Night Sessions',
      'Reference-grade wireless monitoring crafted for editors, filmmakers, and late-night cinema watchers.',
      'Explore Gear',
      'https://example.com/solaris-audio',
      'preroll',
      adTealKey,
      8,
      5,
      '#14b8a6',
      now
    );

    insertAd.run(
      'ad_savanna_fiber',
      'Savanna Fiber',
      'Stream Live TV Without Buffering',
      'Low-latency home broadband engineered for 4K indie cinema and uninterrupted live broadcast channels.',
      'View Plans',
      'https://example.com/savanna-fiber',
      'midroll',
      adAmberKey,
      8,
      5,
      '#f59e0b',
      now
    );

    insertAd.run(
      'ad_kalahari_fest',
      'Kalahari Film Week',
      '2026 Official Selection — Now Streaming Free',
      'Catch jury winners, director Q&As, and curated African premieres on screenit Live TV this weekend.',
      'Open Live TV',
      'https://example.com/kalahari-fest',
      'banner',
      '',
      8,
      5,
      '#2dd4bf',
      now
    );

    insertAd.run(
      'ad_frame_pass',
      'screenit Creators',
      'Submit Your Film & Earn From Every Ad Break',
      'Independent filmmakers reach global viewers via free ad-supported streaming and direct credit purchases.',
      'Submit Film',
      'https://example.com/creators',
      'banner',
      '',
      8,
      5,
      '#38bdf8',
      now
    );
  }

  const channelsAlreadySeeded = getConfig('live_channels_seeded') === '1';
  const chCount = db.prepare('SELECT COUNT(*) as cnt FROM live_channels').get() as { cnt: number };
  if (!channelsAlreadySeeded && chCount.cnt === 0) {
    const chMoviesBuf = generateSampleMp4Buffer('LIVE_MOVIES', '0x0d1b22', 18, 220);
    const chNewsBuf = generateSampleMp4Buffer('LIVE_NEWS', '0x111a26', 18, 262);
    const chSportsBuf = generateSampleMp4Buffer('LIVE_SPORTS', '0x14221b', 18, 196);
    const chMusicBuf = generateSampleMp4Buffer('LIVE_MUSIC', '0x211521', 18, 311);
    const chDocsBuf = generateSampleMp4Buffer('LIVE_DOCS', '0x221b14', 18, 247);

    const kMovies = mediaVault.saveTrailerBuffer(chMoviesBuf, 'live_ch_movies', '.mp4');
    const kNews = mediaVault.saveTrailerBuffer(chNewsBuf, 'live_ch_news', '.mp4');
    const kSports = mediaVault.saveTrailerBuffer(chSportsBuf, 'live_ch_sports', '.mp4');
    const kMusic = mediaVault.saveTrailerBuffer(chMusicBuf, 'live_ch_music', '.mp4');
    const kDocs = mediaVault.saveTrailerBuffer(chDocsBuf, 'live_ch_docs', '.mp4');

    const insertCh = db.prepare(
      `INSERT INTO live_channels
       (id, channel_number, name, category, tagline, now_playing_title, now_playing_desc, up_next_title, up_next_time, stream_file_key, duration_seconds, poster_url, accent_color, is_ad_supported, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 18, ?, ?, ?, 1, ?)`
    );

    insertCh.run(
      'ch_screenit_cinema',
      101,
      'screenit Cinema HD',
      'Movies',
      '24/7 independent, African & festival premieres',
      'Horizon Protocol — Live Broadcast Cut',
      'Non-stop feature screenings with director intros between acts.',
      'Lagos Midnight',
      'Next · 30m',
      kMovies,
      '/src/assets/images/banner_horizon_protocol_1797359701343.jpg',
      '#14b8a6',
      1,
      now
    );

    insertCh.run(
      'ch_pulse_news',
      102,
      'Pulse World News',
      'News',
      'Global headlines, cinema industry & tech briefs',
      'Global Evening Desk Live',
      'Hourly world news updates, market flashes, and live reporter dispatches.',
      'Africa Tech Report',
      'Next · 15m',
      kNews,
      '/src/assets/images/poster_last_frequency_1797359701740.jpg',
      '#38bdf8',
      1,
      now
    );

    insertCh.run(
      'ch_arena_sports',
      103,
      'Arena Sports Live',
      'Sports',
      'Match analysis, highlights & motorsport replays',
      'Continental Highlights Hour',
      'Tactical breakdowns, goals of the week, and post-match studio debate.',
      'Midnight Motorsport',
      'Next · 45m',
      kSports,
      '/src/assets/images/poster_lagos_midnight_1797359702386.jpg',
      '#10b981',
      1,
      now
    );

    insertCh.run(
      'ch_comedy_central_indie',
      104,
      'Laugh Track TV',
      'Comedy',
      'Stand-up specials, sitcom shorts & indie laughs',
      'Extra Credit — Marathon Block',
      'Back-to-back deadpan comedies, festival shorts, and sketch showcases.',
      'Three Flights Up',
      'Next · 20m',
      kMusic,
      '/src/assets/images/poster_extra_credit_1797359703404.jpg',
      '#f59e0b',
      1,
      now
    );

    insertCh.run(
      'ch_atlas_docs',
      105,
      'Atlas Documentary',
      'Documentary',
      'Nature acoustics, history & culture features',
      'Echoes of Kalahari — Live Feature',
      'Field recording expeditions and observational portraits from around the world.',
      'Nairobi Soundcheck',
      'Next · 40m',
      kDocs,
      '/src/assets/images/banner_kalahari_echo_1797359701485.jpg',
      '#eab308',
      1,
      now
    );

    insertCh.run(
      'ch_soundstage_live',
      106,
      'Soundstage Music',
      'Music',
      'Rooftop vinyl sets, live jazz & acoustic sessions',
      'Westlands Rooftop Vinyl Live',
      'Continuous analog sessions curated by independent producers and DJs.',
      'Late Night Brass',
      'Next · 25m',
      kMusic,
      '/src/assets/images/poster_three_flights_up_1797359703213.jpg',
      '#a855f7',
      1,
      now
    );
    setConfig('live_channels_seeded', '1');
  } else if (!channelsAlreadySeeded && chCount.cnt > 0) {
    setConfig('live_channels_seeded', '1');
  }

  // Seed real 24-hour daily EPG programme schedules once when empty so every channel has exact start/end times
  const schedulesAlreadySeeded = getConfig('channel_schedules_seeded') === '1';
  const schedCount = db.prepare('SELECT COUNT(*) as cnt FROM channel_schedules').get() as { cnt: number };
  if (!schedulesAlreadySeeded && schedCount.cnt === 0) {
    const channelRows = db.prepare('SELECT id, category FROM live_channels').all() as Array<{
      id: string;
      category: string;
    }>;

    const lineups: Record<string, Array<[string, string, string, string, number]>> = {
      Movies: [
        ['00:00', '02:00', 'Midnight Director Cut', 'Late-night festival thriller & restored archive feature.', 120],
        ['02:00', '04:00', 'World Cinema Encore', 'International independent selections from the vault.', 120],
        ['04:00', '06:00', 'Dawn Short Films', 'Award-winning short dramas and visual essays.', 120],
        ['06:00', '08:00', 'Morning Classics', 'Timeless cinema restores and filmmaker spotlights.', 120],
        ['08:00', '10:00', 'Matinee Showcase', 'Contemporary dramas curated for daytime viewing.', 120],
        ['10:00', '12:00', 'Studio Portraits', 'Behind-the-scenes interviews and featurettes.', 120],
        ['12:00', '14:00', 'Midday Feature', 'Full-length independent cinema presentation.', 120],
        ['14:00', '16:00', 'Festival Selects', 'Official selection highlights from regional festivals.', 120],
        ['16:00', '18:00', 'Lagos Midnight', 'Atmospheric thriller set along coastal night roads.', 120],
        ['18:00', '20:00', 'Horizon Protocol — Live Broadcast Cut', 'Prime-time sci-fi premiere with director commentary.', 120],
        ['20:00', '22:00', 'Prime Cinema Double Bill', 'Back-to-back acclaimed African & world cinema features.', 120],
        ['22:00', '00:00', 'After Hours Noir', 'Atmospheric mystery and neo-noir independent films.', 120],
      ],
      News: [
        ['00:00', '03:00', 'Overnight World Briefing', 'Rolling international headlines and market checks.', 180],
        ['03:00', '06:00', 'Early Edition Wire', 'Regional updates and breaking dispatches.', 180],
        ['06:00', '08:30', 'Morning News Desk', 'Live headlines, weather outlook, and commute briefs.', 150],
        ['08:30', '10:00', 'Business & Markets Open', 'Currency moves, commodities, and tech listings.', 90],
        ['10:00', '12:00', 'Mid-Morning Report', 'In-depth interviews and correspondent live hits.', 120],
        ['12:00', '13:00', 'Midday Headlines', 'Top stories from across Africa and the globe.', 60],
        ['13:00', '15:00', 'Africa Tech Report', 'Startups, broadband expansion, and media innovation.', 120],
        ['15:00', '17:00', 'Afternoon Live Wire', 'Policy briefings, culture news, and field reports.', 120],
        ['17:00', '18:00', 'Global Evening Preview', 'Countdown to the evening flagship news broadcast.', 60],
        ['18:00', '18:30', 'Evening News', 'Flagship evening bulletin covering top world stories.', 30],
        ['18:30', '19:30', 'Sports & Business Recap', 'Results, analysis, and market closing numbers.', 60],
        ['19:30', '21:00', 'Prime Time Debate', 'Panel discussion on policy, science, and cinema.', 90],
        ['21:00', '22:00', 'Global Evening Desk Live', 'Late evening update and live bureau connections.', 60],
        ['22:00', '00:00', 'Nightline Digest', 'Summary of the day’s defining stories and tomorrow’s lookahead.', 120],
      ],
      Sports: [
        ['00:00', '03:00', 'Midnight Motorsport', 'Classic rally replays and circuit highlights.', 180],
        ['03:00', '06:00', 'Overnight Replay Vault', 'Full match replays from continental leagues.', 180],
        ['06:00', '08:00', 'Morning Sports Flash', 'Scores, tables, and fixture previews for today.', 120],
        ['08:00', '10:00', 'Training Ground Live', 'Team news, press conferences, and injury updates.', 120],
        ['10:00', '12:00', 'Tactical Chalkboard', 'Detailed match breakdowns and player tracking.', 120],
        ['12:00', '14:00', 'Midday Highlights', 'Top goals, saves, and finishes from the week.', 120],
        ['14:00', '16:00', 'Track & Field Focus', 'Athletics previews and championship archives.', 120],
        ['16:00', '18:00', 'Pre-Match Studio', 'Lineups, form guide, and expert predictions.', 120],
        ['18:00', '19:00', 'Continental Highlights Hour', 'Fast-paced recap of major fixtures and goals.', 60],
        ['19:00', '21:00', 'Prime Matchday Live', 'Feature match coverage and post-game reaction.', 120],
        ['21:00', '22:30', 'Post-Match Debate', 'Live studio analysis and fan talking points.', 90],
        ['22:30', '00:00', 'Late Night Sports Wrap', 'Final results across football, basketball, and motorsport.', 90],
      ],
      Comedy: [
        ['00:00', '03:00', 'Late Night Stand-Up', 'Uncut club sets and festival comedy showcases.', 180],
        ['03:00', '06:00', 'Insomniac Sketches', 'Short-form satire and deadpan sitcom marathons.', 180],
        ['06:00', '09:00', 'Breakfast Chuckles', 'Lighthearted shorts to start the morning.', 180],
        ['09:00', '12:00', 'Indie Sitcom Block', 'Back-to-back episodes of independent series.', 180],
        ['12:00', '14:00', 'Lunchtime Laughs', 'Quick 10-minute comedy shorts and improv reels.', 120],
        ['14:00', '17:00', 'Extra Credit — Marathon Block', 'Campus comedy specials and ensemble sketches.', 180],
        ['17:00', '19:00', 'Three Flights Up', 'Urban apartment comedy showcase and bloopers.', 120],
        ['19:00', '21:00', 'Prime Comedy Specials', 'Headliner stand-up sets from across the continent.', 120],
        ['21:00', '22:30', 'Roast & Panel Hour', 'Quick-wit panel games and guest comedians.', 90],
        ['22:30', '00:00', 'Midnight Comedy Club', 'Fresh voices and underground open-mic highlights.', 90],
      ],
      Documentary: [
        ['00:00', '03:00', 'Planet After Dark', 'Nocturnal wildlife expeditions and ambient soundscapes.', 180],
        ['03:00', '06:00', 'Archive Histories', 'Restored historical reels and oral histories.', 180],
        ['06:00', '09:00', 'Morning Field Notes', 'Short observational docs on craft and nature.', 180],
        ['09:00', '12:00', 'Science & Earth', 'Climate systems, oceans, and engineering marvels.', 180],
        ['12:00', '15:00', 'Architecture & Cities', 'Urban design portraits from Lagos, Nairobi, and Cape Town.', 180],
        ['15:00', '18:00', 'Nairobi Soundcheck', 'Cultural portrait following independent recording studios.', 180],
        ['18:00', '20:00', 'Echoes of Kalahari — Live Feature', 'Acoustic field recording documentary feature.', 120],
        ['20:00', '22:00', 'Longform Investigations', 'Feature-length journalism and social portraits.', 120],
        ['22:00', '00:00', 'Quiet Horizons', 'Slow cinema landscapes and natural sound journeys.', 120],
      ],
      Music: [
        ['00:00', '03:00', 'Late Night Brass', 'Deep jazz, soul vinyl sets, and acoustic grooves.', 180],
        ['03:00', '06:00', 'Ambient Frequencies', 'Analog synth sessions and sunrise instrumentals.', 180],
        ['06:00', '09:00', 'Morning Coffee Acoustic', 'Stripped-back live studio performances.', 180],
        ['09:00', '12:00', 'Global Beat Curations', 'Handpicked indie music videos and session clips.', 180],
        ['12:00', '15:00', 'Midday Studio Live', 'Live band rehearsals and producer breakdowns.', 180],
        ['15:00', '18:00', 'Sunset Groove Sessions', 'Afrobeats, amapiano, and nu-jazz rooftop sets.', 180],
        ['18:00', '20:00', 'Westlands Rooftop Vinyl Live', 'Continuous analog turntablism and live percussion.', 120],
        ['20:00', '22:00', 'Headline Concert Film', 'Full-length live concert recording in HD.', 120],
        ['22:00', '00:00', 'Afterparty Electronic', 'Underground DJ streams and visual projections.', 120],
      ],
    };

    const insertSlot = db.prepare(
      `INSERT INTO channel_schedules
       (id, channel_id, title, description, start_time, end_time, duration_minutes, day_of_week, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'daily', ?)`
    );

    for (const ch of channelRows) {
      const blocks = lineups[ch.category] || lineups.Movies;
      blocks.forEach(([start, end, title, desc, dur], idx) => {
        insertSlot.run(`sch_${ch.id}_${idx}`, ch.id, title, desc, start, end, dur, now);
      });
    }
    setConfig('channel_schedules_seeded', '1');
  } else if (!schedulesAlreadySeeded && schedCount.cnt > 0) {
    setConfig('channel_schedules_seeded', '1');
  }
}
