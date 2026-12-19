import { useCallback, useEffect, useState } from 'react';
import { Clapperboard, Home, Radio, Settings } from 'lucide-react';
import { apiRequest, setAuthToken } from './api';
import { AdminView } from './components/AdminView';
import { DistributorView } from './components/DistributorView';
import { FilmDetailSheet } from './components/FilmDetailSheet';
import { HomeView } from './components/HomeView';
import { LibraryView } from './components/LibraryView';
import { LiveTVView } from './components/LiveTVView';
import { ScreenWordmark } from './components/ScreenBrand';
import { SettingsView } from './components/SettingsView';
import { StoreView } from './components/StoreView';
import { WalletView } from './components/WalletView';
import type {
  AdCampaign,
  AppTab,
  CatalogResponse,
  Film,
  LibraryItem,
  LiveChannel,
  User,
  WalletData,
} from './types';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [storeCategory, setStoreCategory] = useState<string>('all');
  const [initialLiveChannelId, setInitialLiveChannelId] = useState<string | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [liveChannels, setLiveChannels] = useState<LiveChannel[]>([]);
  const [bannerAds, setBannerAds] = useState<AdCampaign[]>([]);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [walletData, setWalletData] = useState<WalletData | null>(null);

  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [loadingLive, setLoadingLive] = useState(true);
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [loadingWallet, setLoadingWallet] = useState(false);

  const [selectedFilm, setSelectedFilm] = useState<Film | null>(null);
  const [returnTabAfterAuth, setReturnTabAfterAuth] = useState<AppTab | null>(null);
  const [pendingFilmAfterAuth, setPendingFilmAfterAuth] = useState<Film | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 4000);
  };

  const fetchCatalog = useCallback(async () => {
    try {
      const [data, liveRes, bannerRes] = await Promise.all([
        apiRequest<CatalogResponse>('/api/catalog'),
        apiRequest<{ channels: LiveChannel[] }>('/api/live-channels').catch(() => ({ channels: [] })),
        apiRequest<{ ads: AdCampaign[] }>('/api/ads/serve?placement=banner').catch(() => ({ ads: [] })),
      ]);
      setCatalog(data);
      setLiveChannels(liveRes.channels || []);
      setBannerAds(bannerRes.ads || []);
    } catch {
      // Keep previous catalog if refresh fails
    } finally {
      setLoadingCatalog(false);
      setLoadingLive(false);
    }
  }, []);

  const fetchUserData = useCallback(async (currentUser: User | null) => {
    if (!currentUser) {
      setLibraryItems([]);
      setWalletData(null);
      return;
    }
    setLoadingLibrary(true);
    setLoadingWallet(true);
    try {
      const [libRes, walRes] = await Promise.all([
        apiRequest<{ items: LibraryItem[] }>('/api/library'),
        apiRequest<WalletData>('/api/wallet'),
      ]);
      setLibraryItems(libRes.items);
      setWalletData(walRes);
      setUser((prev) => (prev ? { ...prev, walletCredits: walRes.balance } : prev));
    } catch {
      // ignore
    } finally {
      setLoadingLibrary(false);
      setLoadingWallet(false);
    }
  }, []);

  useEffect(() => {
    void fetchCatalog();
  }, [fetchCatalog]);

  const handleAuthSuccess = (nextUser: User, token: string) => {
    setAuthToken(token);
    setUser(nextUser);
    void fetchCatalog();
    void fetchUserData(nextUser);
    if (returnTabAfterAuth) {
      setActiveTab(returnTabAfterAuth);
      setReturnTabAfterAuth(null);
    }
    if (pendingFilmAfterAuth) {
      setSelectedFilm(pendingFilmAfterAuth);
      setPendingFilmAfterAuth(null);
    }
    showToast(`Signed in as ${nextUser.displayName}`);
  };

  const handleUserUpdated = (nextUser: User, token?: string) => {
    if (token) setAuthToken(token);
    setUser(nextUser);
    void fetchUserData(nextUser);
  };

  const handleLogout = () => {
    setAuthToken(null);
    setUser(null);
    setLibraryItems([]);
    setWalletData(null);
    if (activeTab === 'admin' || activeTab === 'distributor') {
      setActiveTab('home');
    }
    void fetchCatalog();
    showToast('Signed out');
  };

  const handlePurchaseFilm = async (film: Film) => {
    const res = await apiRequest<{
      balance: number;
      message: string;
    }>(`/api/films/${encodeURIComponent(film.id)}/purchase`, {
      method: 'POST',
    });
    setUser((prev) => (prev ? { ...prev, walletCredits: res.balance } : prev));
    await Promise.all([fetchCatalog(), fetchUserData(user)]);
    setSelectedFilm(null);
    showToast(res.message);
  };

  const openStore = (cat = 'all') => {
    setStoreCategory(cat);
    setActiveTab('store');
  };

  const openLiveTV = (channelId?: string) => {
    setInitialLiveChannelId(channelId || null);
    setActiveTab('live');
  };

  const ownedFilmIds = catalog?.ownedFilmIds || [];

  return (
    <div className="min-h-screen bg-[#0F1115] text-[#F8FAFC] flex flex-col">
      {/* Compact Sticky Top Header (<= 52px) */}
      <header className="sticky top-0 z-30 h-[52px] bg-[#0F1115]/90 backdrop-blur-md border-b border-white/8">
        <div className="max-w-7xl mx-auto h-full px-4 flex items-center justify-between gap-4 sm:gap-8">
          <button
            onClick={() => setActiveTab('home')}
            className="min-h-[40px] flex items-center shrink-0"
            aria-label="screenit Home"
          >
            <ScreenWordmark compact />
          </button>

          {/* Compact Navigation Area */}
          <nav className="flex items-center gap-3 sm:gap-5 overflow-x-auto no-scrollbar" aria-label="Primary navigation">
            <button
              onClick={() => setActiveTab('home')}
              className={`hidden md:inline-flex items-center text-xs font-medium whitespace-nowrap shrink-0 min-h-[36px] transition-colors ${
                activeTab === 'home' ? 'text-teal-400' : 'text-slate-300 hover:text-white'
              }`}
            >
              Home
            </button>
            <button
              onClick={() => openLiveTV()}
              className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap shrink-0 min-h-[36px] transition-colors ${
                activeTab === 'live' ? 'text-teal-400' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Radio className="w-3.5 h-3.5 text-rose-500" />
              Live TV
            </button>
            <button
              onClick={() => openStore('all')}
              className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap shrink-0 min-h-[36px] transition-colors ${
                activeTab === 'store' ? 'text-teal-400' : 'text-slate-300 hover:text-white'
              }`}
            >
              Movies
            </button>
            <button
              onClick={() => setActiveTab('distributor')}
              className={`hidden sm:inline-flex items-center text-xs font-medium whitespace-nowrap shrink-0 min-h-[36px] transition-colors ${
                activeTab === 'distributor' ? 'text-teal-400' : 'text-slate-300 hover:text-white'
              }`}
            >
              Distribute
            </button>
            {user?.role === 'admin' && (
              <button
                onClick={() => setActiveTab('admin')}
                className={`inline-flex items-center text-xs font-medium whitespace-nowrap shrink-0 min-h-[36px] transition-colors ${
                  activeTab === 'admin' ? 'text-teal-400' : 'text-slate-300 hover:text-white'
                }`}
              >
                Admin
              </button>
            )}
          </nav>

          {/* Single Primary Header Action */}
          <div className="shrink-0">
            {user ? (
              <button
                onClick={() => setActiveTab('wallet')}
                className="min-h-[36px] px-3 rounded-lg bg-[#161920] hover:bg-[#1E232D] border border-white/10 text-xs font-mono font-semibold text-teal-400 tabular-nums whitespace-nowrap"
              >
                {user.walletCredits} cr
              </button>
            ) : (
              <button
                onClick={() => setActiveTab('settings')}
                className="min-h-[36px] px-3 rounded-lg bg-teal-500 hover:bg-teal-400 text-slate-950 text-xs font-bold whitespace-nowrap"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 pt-4 pb-20 md:pb-8">
        {toast && (
          <div
            role="status"
            className="mb-4 px-4 py-2.5 rounded-xl bg-teal-500/15 border border-teal-500/30 text-xs text-teal-200 flex items-center justify-between"
          >
            <span>{toast}</span>
            <button onClick={() => setToast(null)} className="text-teal-300 font-semibold ml-3">
              Dismiss
            </button>
          </div>
        )}

        {loadingCatalog && !catalog ? (
          <div className="py-16 text-center text-xs text-slate-400">Loading screenit cinema catalog...</div>
        ) : activeTab === 'home' && catalog ? (
          <HomeView
            featuredBanners={catalog.featuredBanners}
            popularTrailers={catalog.popularTrailers}
            comedyPicks={catalog.comedyPicks}
            liveChannels={liveChannels}
            bannerAd={bannerAds[0] || null}
            ownedFilmIds={ownedFilmIds}
            onSelectFilm={setSelectedFilm}
            onOpenStore={openStore}
            onOpenLiveTV={openLiveTV}
          />
        ) : activeTab === 'live' ? (
          <LiveTVView
            user={user}
            channels={liveChannels}
            loading={loadingLive}
            bannerAd={bannerAds[1] || bannerAds[0] || null}
            initialChannelId={initialLiveChannelId}
            onChannelsChanged={fetchCatalog}
            onOpenAuth={() => {
              setReturnTabAfterAuth('live');
              setActiveTab('settings');
            }}
            onUserUpdated={handleUserUpdated}
          />
        ) : activeTab === 'store' && catalog ? (
          <StoreView
            films={catalog.films}
            categories={catalog.categories}
            initialCategory={storeCategory}
            ownedFilmIds={ownedFilmIds}
            bannerAd={bannerAds[0] || null}
            onSelectFilm={setSelectedFilm}
          />
        ) : activeTab === 'library' ? (
          <LibraryView
            user={user}
            items={libraryItems}
            loading={loadingLibrary}
            onOpenStore={() => openStore('all')}
            onOpenLiveTV={() => openLiveTV()}
            onOpenAuth={() => {
              setReturnTabAfterAuth('library');
              setActiveTab('settings');
            }}
          />
        ) : activeTab === 'wallet' ? (
          <WalletView
            user={user}
            wallet={walletData}
            loading={loadingWallet}
            onWalletUpdated={() => fetchUserData(user)}
            onOpenAuth={() => {
              setReturnTabAfterAuth('wallet');
              setActiveTab('settings');
            }}
          />
        ) : activeTab === 'distributor' ? (
          <DistributorView
            user={user}
            categories={catalog?.categories || []}
            onOpenAuth={() => {
              setReturnTabAfterAuth('distributor');
              setActiveTab('settings');
            }}
            onUserUpdated={handleUserUpdated}
            onSubmitted={fetchCatalog}
            onOpenLiveTV={() => openLiveTV()}
          />
        ) : activeTab === 'admin' ? (
          <AdminView
            user={user}
            onCatalogChanged={fetchCatalog}
            onGoToSettings={() => setActiveTab('settings')}
            onUserUpdated={handleUserUpdated}
          />
        ) : (
          <SettingsView
            user={user}
            onAuthSuccess={handleAuthSuccess}
            onUserUpdated={handleUserUpdated}
            onLogout={handleLogout}
            onOpenDistributor={() => setActiveTab('distributor')}
            onOpenAdmin={() => setActiveTab('admin')}
          />
        )}

        <footer className="mt-8 pt-4 border-t border-white/6 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>© 2026 screenit · Alec Gomani</span>
          <button
            onClick={() => openStore('all')}
            className="hover:text-slate-300 transition-colors"
          >
            Film Store
          </button>
        </footer>
      </main>

      {/* Fixed 4-Tab Bottom Navigation (Mobile-First) */}
      <nav
        aria-label="Bottom navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-[60px] bg-[#0F1115]/95 backdrop-blur-md border-t border-white/10 pb-safe"
      >
        <div className="grid grid-cols-4 h-full max-w-lg mx-auto">
          {(
            [
              { id: 'home', label: 'Home', Icon: Home },
              { id: 'live', label: 'Live TV', Icon: Radio },
              { id: 'store', label: 'Movies', Icon: Clapperboard },
              { id: 'settings', label: 'Settings', Icon: Settings },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                onClick={() => (id === 'live' ? openLiveTV() : setActiveTab(id))}
                className={`flex flex-col items-center justify-center min-h-[44px] transition-colors ${
                  active ? 'text-teal-400' : 'text-slate-400 hover:text-slate-200'
                }`}
                aria-current={active ? 'page' : undefined}
              >
                <Icon className="w-5 h-5" strokeWidth={active ? 2.4 : 1.8} />
                <span className="text-[10px] font-medium tracking-tight mt-0.5">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Film Detail / Purchase Modal */}
      {selectedFilm && (
        <FilmDetailSheet
          film={selectedFilm}
          user={user}
          isOwned={ownedFilmIds.includes(selectedFilm.id)}
          onClose={() => setSelectedFilm(null)}
          onPurchase={handlePurchaseFilm}
          onGoToAuth={() => {
            setPendingFilmAfterAuth(selectedFilm);
            setReturnTabAfterAuth(activeTab);
            setSelectedFilm(null);
            setActiveTab('settings');
          }}
          onGoToWallet={() => {
            setSelectedFilm(null);
            setActiveTab('wallet');
          }}
        />
      )}
    </div>
  );
}
