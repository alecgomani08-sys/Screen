import { useEffect, useState } from 'react';
import { Clapperboard, Download, LogOut, Shield, UserCheck } from 'lucide-react';
import { apiRequest } from '../api';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { PlayerPreferences, User } from '../types';
import { getLocalTimezone } from '../utils/schedule';

interface SettingsViewProps {
  user: User | null;
  preferences: PlayerPreferences;
  onPreferencesChange: (next: PlayerPreferences) => void;
  onAuthSuccess: (user: User, token: string) => void;
  onUserUpdated: (user: User, token?: string) => void;
  onLogout: () => void;
  onOpenDistributor: () => void;
  onOpenAdmin: () => void;
}

export function SettingsView({
  user,
  preferences,
  onPreferencesChange,
  onAuthSuccess,
  onUserUpdated,
  onLogout,
  onOpenDistributor,
  onOpenAdmin,
}: SettingsViewProps) {
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [roleChoice, setRoleChoice] = useState<'viewer' | 'distributor'>('viewer');
  const [companyName, setCompanyName] = useState('');
  const [distributorNote, setDistributorNote] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Profile editor state
  const [profileName, setProfileName] = useState(user?.displayName || '');
  const [profileEmail, setProfileEmail] = useState(user?.email || '');
  const [profileCompany, setProfileCompany] = useState(user?.companyName || '');
  const [profileBio, setProfileBio] = useState(user?.bio || '');
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [profileIsError, setProfileIsError] = useState(false);

  // Admin portal verification / first-run claim state
  const [adminStatus, setAdminStatus] = useState<{ configuredViaEnv: boolean; claimed: boolean } | null>(null);
  const [showAdminGate, setShowAdminGate] = useState(false);
  const [adminPasscode, setAdminPasscode] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminError, setAdminError] = useState<string | null>(null);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showInstallHelp, setShowInstallHelp] = useState(false);

  useEffect(() => {
    setProfileName(user?.displayName || '');
    setProfileEmail(user?.email || '');
    setProfileCompany(user?.companyName || '');
    setProfileBio(user?.bio || '');
  }, [user]);

  useEffect(() => {
    apiRequest<{ configuredViaEnv: boolean; claimed: boolean }>('/api/auth/admin-status')
      .then((status) => {
        setAdminStatus(status);
        if (!status.configuredViaEnv && !status.claimed) {
          setShowAdminGate(true);
        }
      })
      .catch(() => {});
  }, []);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setAuthError(null);
    try {
      if (authMode === 'login') {
        const res = await apiRequest<{ token: string; user: User }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        onAuthSuccess(res.user, res.token);
      } else {
        const res = await apiRequest<{ token: string; user: User }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            displayName,
            role: roleChoice,
            requestDistributor: roleChoice === 'distributor',
            companyName: roleChoice === 'distributor' ? companyName : undefined,
            distributorRequestNote: roleChoice === 'distributor' ? distributorNote : undefined,
          }),
        });
        onAuthSuccess(res.user, res.token);
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoLogin = async (demoEmail: string) => {
    setSubmitting(true);
    setAuthError(null);
    try {
      const res = await apiRequest<{ token: string; user: User }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: demoEmail, password: 'demo1234' }),
      });
      onAuthSuccess(res.user, res.token);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Demo login failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent, requestDistributor = false) => {
    e.preventDefault();
    setProfileMessage(null);
    setProfileIsError(false);
    try {
      const res = await apiRequest<{ user: User; token?: string }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: profileName,
          email: profileEmail,
          companyName: profileCompany,
          bio: profileBio,
          requestDistributor,
        }),
      });
      onUserUpdated(res.user, res.token);
      setProfileMessage(
        requestDistributor
          ? 'Distributor request submitted for admin approval.'
          : 'Profile saved.'
      );
    } catch (err) {
      setProfileIsError(true);
      setProfileMessage(err instanceof Error ? err.message : 'Failed to save profile.');
    }
  };

  const handleAdminAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminError(null);
    try {
      const needsClaim = adminStatus && !adminStatus.configuredViaEnv && !adminStatus.claimed;
      const endpoint = needsClaim ? '/api/auth/admin-claim' : '/api/auth/admin-login';
      const res = await apiRequest<{ token: string; user: User }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          passcode: adminPasscode,
          email: adminEmail || user?.email,
          displayName: user?.displayName || 'Platform Administrator',
        }),
      });
      onAuthSuccess(res.user, res.token);
      setShowAdminGate(false);
      setAdminPasscode('');
      onOpenAdmin();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Admin sign-in failed.');
    }
  };

  return (
    <div className="space-y-5 pb-6 max-w-2xl">
      <div>
        <h1 className="font-display text-lg sm:text-xl font-bold text-white">Settings & Account</h1>
        <p className="text-xs text-slate-400">
          Manage your screenit profile, filmmaker studio access, and platform controls.
        </p>
      </div>

      {!user ? (
        <section className="p-5 rounded-2xl bg-[#161920] border border-white/10 space-y-4">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0F1115] border border-white/8 w-fit">
            <button
              onClick={() => {
                setAuthMode('login');
                setAuthError(null);
              }}
              className={`min-h-[38px] px-4 rounded-lg text-xs font-semibold ${
                authMode === 'login' ? 'bg-teal-500 text-slate-950' : 'text-slate-300'
              }`}
            >
              Sign In
            </button>
            <button
              onClick={() => {
                setAuthMode('register');
                setAuthError(null);
              }}
              className={`min-h-[38px] px-4 rounded-lg text-xs font-semibold ${
                authMode === 'register' ? 'bg-teal-500 text-slate-950' : 'text-slate-300'
              }`}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-3">
            {authMode === 'register' && (
              <>
                <div className="space-y-1">
                  <label className="text-xs text-slate-300 block">Full Name</label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Kofi Mensah"
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-sm text-white focus:outline-none focus:border-teal-400"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setRoleChoice('viewer')}
                    className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold ${
                      roleChoice === 'viewer'
                        ? 'bg-teal-500/15 border-teal-400 text-teal-300'
                        : 'bg-[#0F1115] border-white/10 text-slate-300'
                    }`}
                  >
                    Viewer Account
                  </button>
                  <button
                    type="button"
                    onClick={() => setRoleChoice('distributor')}
                    className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold ${
                      roleChoice === 'distributor'
                        ? 'bg-teal-500/15 border-teal-400 text-teal-300'
                        : 'bg-[#0F1115] border-white/10 text-slate-300'
                    }`}
                  >
                    Apply as Distributor
                  </button>
                </div>

                {roleChoice === 'distributor' && (
                  <div className="space-y-2.5 p-3 rounded-xl bg-[#0F1115] border border-white/10">
                    <p className="text-[11px] text-amber-200 leading-relaxed">
                      New accounts start as Viewers. An administrator must approve your Distributor request before you can upload films or Live TV channels.
                    </p>
                    <div className="space-y-1">
                      <label className="text-xs text-slate-300 block">Studio / Collective Name</label>
                      <input
                        type="text"
                        value={companyName}
                        onChange={(e) => setCompanyName(e.target.value)}
                        placeholder="Savanna Frame Collective"
                        className="w-full min-h-[44px] px-3 rounded-xl bg-[#161920] border border-white/10 text-sm text-white focus:outline-none focus:border-teal-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs text-slate-300 block">Brief Application Note (Optional)</label>
                      <textarea
                        rows={2}
                        maxLength={400}
                        value={distributorNote}
                        onChange={(e) => setDistributorNote(e.target.value)}
                        placeholder="What films or live channels do you plan to distribute?"
                        className="w-full p-3 rounded-xl bg-[#161920] border border-white/10 text-xs text-white focus:outline-none focus:border-teal-400"
                      />
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="space-y-1">
              <label className="text-xs text-slate-300 block">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-sm text-white focus:outline-none focus:border-teal-400"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs text-slate-300 block">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-sm text-white focus:outline-none focus:border-teal-400"
              />
            </div>

            {authError && (
              <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 p-2.5 rounded-xl flex items-center justify-between gap-2">
                <span>{authError}</span>
                {authMode === 'login' && (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('register');
                      setAuthError(null);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white/10 text-white font-semibold whitespace-nowrap shrink-0"
                  >
                    Create Account
                  </button>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] rounded-xl bg-teal-500 hover:bg-teal-400 disabled:opacity-60 text-slate-950 font-bold text-xs transition-colors"
            >
              {submitting
                ? 'Please wait...'
                : authMode === 'login'
                ? 'Sign In to screenit'
                : 'Create screenit Account'}
            </button>
          </form>

          <div className="pt-3 border-t border-white/10 space-y-2">
            <p className="text-[11px] text-slate-400">Demo Accounts (Instant One-Tap Sign-In · Password: demo1234)</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleDemoLogin('viewer@screenit.demo')}
                className="min-h-[42px] px-3 rounded-xl bg-white/8 hover:bg-white/12 text-left text-xs text-white"
              >
                <span className="font-semibold block">Demo Viewer</span>
                <span className="text-[11px] text-slate-400">viewer@screenit.demo</span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleDemoLogin('creator@screenit.demo')}
                className="min-h-[42px] px-3 rounded-xl bg-white/8 hover:bg-white/12 text-left text-xs text-white"
              >
                <span className="font-semibold block">Demo Distributor</span>
                <span className="text-[11px] text-slate-400">creator@screenit.demo</span>
              </button>
            </div>
          </div>
        </section>
      ) : (
        <section className="p-5 rounded-2xl bg-[#161920] border border-white/10 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[11px] text-teal-400 font-medium capitalize">
                {user.role} Account · {user.email}
              </p>
              <h2 className="font-display text-lg font-bold text-white mt-0.5">{user.displayName}</h2>
            </div>
            <button
              onClick={onLogout}
              className="min-h-[40px] px-3 rounded-xl bg-white/8 hover:bg-white/15 text-xs font-semibold text-slate-200 flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>

          <form onSubmit={(e) => handleSaveProfile(e, false)} className="space-y-3 pt-2 border-t border-white/8">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-slate-300 block">Display Name</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white focus:outline-none focus:border-teal-400"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs text-slate-300 block">Email Address</label>
                <input
                  type="email"
                  required
                  value={profileEmail}
                  onChange={(e) => setProfileEmail(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white focus:outline-none focus:border-teal-400"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-slate-300 block">Studio / Company (Optional)</label>
              <input
                type="text"
                value={profileCompany}
                onChange={(e) => setProfileCompany(e.target.value)}
                placeholder="Production label"
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white focus:outline-none focus:border-teal-400"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs text-slate-300 block">Bio</label>
              <textarea
                rows={2}
                value={profileBio}
                onChange={(e) => setProfileBio(e.target.value)}
                className="w-full p-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white focus:outline-none focus:border-teal-400"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                className="min-h-[42px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center gap-1.5"
              >
                <UserCheck className="w-3.5 h-3.5" />
                Save Profile
              </button>

              {user.role === 'viewer' && user.distributorStatus === 'pending' && (
                <span className="min-h-[42px] px-3.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-200 font-semibold text-xs flex items-center gap-1.5">
                  <Clapperboard className="w-3.5 h-3.5" />
                  Distributor Approval Pending
                </span>
              )}

              {user.role === 'viewer' && user.distributorStatus !== 'pending' && (
                <button
                  type="button"
                  onClick={(e) => void handleSaveProfile(e, true)}
                  className="min-h-[42px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs flex items-center gap-1.5"
                >
                  <Clapperboard className="w-3.5 h-3.5 text-teal-400" />
                  {user.distributorStatus === 'rejected'
                    ? 'Re-apply for Distributor Access'
                    : 'Request Distributor Access'}
                </button>
              )}
            </div>

            {user.role === 'viewer' && user.distributorStatus === 'rejected' && (
              <p className="text-xs text-rose-300">
                Previous distributor request was not approved
                {user.distributorRejectionReason ? `: ${user.distributorRejectionReason}` : '.'}
              </p>
            )}

            {profileMessage && (
              <p className={`text-xs ${profileIsError ? 'text-rose-300' : 'text-teal-300'}`}>
                {profileMessage}
              </p>
            )}
          </form>
        </section>
      )}

      {/* Persistent Playback & Broadcast Preferences */}
      <section className="p-4 rounded-2xl bg-[#161920] border border-white/10 space-y-3">
        <div>
          <h2 className="font-display text-sm font-bold text-white">Playback & Broadcast Preferences</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Saved on this device for Live TV playback. Local schedule timezone: {getLocalTimezone()}.
          </p>
        </div>

        <div className="divide-y divide-white/8">
          <label className="py-2.5 flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <p className="text-xs font-semibold text-white">Start channels muted</p>
              <p className="text-[11px] text-slate-400">Prevents sudden audio when opening a live stream.</p>
            </div>
            <input
              type="checkbox"
              checked={preferences.startMuted}
              onChange={(e) => onPreferencesChange({ ...preferences, startMuted: e.target.checked })}
              className="accent-teal-400 w-4 h-4 shrink-0"
            />
          </label>

          <label className="py-2.5 flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <p className="text-xs font-semibold text-white">Auto-hide player controls (3s)</p>
              <p className="text-[11px] text-slate-400">Hides the channel header and buttons during playback.</p>
            </div>
            <input
              type="checkbox"
              checked={preferences.autoHideControls}
              onChange={(e) =>
                onPreferencesChange({ ...preferences, autoHideControls: e.target.checked })
              }
              className="accent-teal-400 w-4 h-4 shrink-0"
            />
          </label>

          <div className="py-2.5 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-white">Default video framing</p>
              <p className="text-[11px] text-slate-400">
                Fit preserves the full frame without cropping portrait or landscape videos.
              </p>
            </div>
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#0F1115] border border-white/10 shrink-0">
              <button
                type="button"
                onClick={() => onPreferencesChange({ ...preferences, fitMode: 'contain' })}
                className={`min-h-[34px] px-3 rounded-md text-[11px] font-semibold ${
                  preferences.fitMode === 'contain' ? 'bg-teal-500 text-slate-950' : 'text-slate-300'
                }`}
              >
                Fit
              </button>
              <button
                type="button"
                onClick={() => onPreferencesChange({ ...preferences, fitMode: 'cover' })}
                className={`min-h-[34px] px-3 rounded-md text-[11px] font-semibold ${
                  preferences.fitMode === 'cover' ? 'bg-teal-500 text-slate-950' : 'text-slate-300'
                }`}
              >
                Fill
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Install to Phone Home Screen (PWA) */}
      {!isInstalled && (
        <section className="p-4 rounded-2xl bg-[#161920] border border-white/10 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-bold text-white">Install screenit on Phone</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Add screenit to your Android or iPhone home screen to launch it like a native app.
              </p>
            </div>
            {isInstallable ? (
              <button
                onClick={() => void install()}
                className="min-h-[42px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-4 h-4" />
                Install App
              </button>
            ) : (
              <button
                onClick={() => setShowInstallHelp((v) => !v)}
                className="min-h-[42px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="w-4 h-4 text-teal-400" />
                How to Install
              </button>
            )}
          </div>

          {showInstallHelp && (
            <p className="text-xs text-slate-300 pt-2 border-t border-white/10 leading-relaxed">
              {isIOS
                ? 'In Safari, tap the Share button at the bottom and choose "Add to Home Screen".'
                : 'Open the live screenit app link directly in Android Chrome (not inside AI Studio), tap the top-right ⋮ menu, and tap "Add to Home screen" or "Install app".'}
            </p>
          )}
        </section>
      )}

      {/* Filmmaker & Distribution Section Entry */}
      <section className="p-4 rounded-2xl bg-[#161920] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-sm font-bold text-white">Film Distributor Studio</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Submit films, upload archives and posters, and connect Live TV broadcast channels.
          </p>
        </div>
        <button
          onClick={onOpenDistributor}
          className="min-h-[42px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Clapperboard className="w-4 h-4 text-teal-400" />
          Open Studio
        </button>
      </section>

      {/* Protected Administration Entry */}
      <section className="p-4 rounded-2xl bg-[#161920] border border-white/10 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-bold text-white">Platform Administration</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Restricted to authorized administrators for submission review, user management, and categories.
            </p>
          </div>
          {user?.role === 'admin' ? (
            <button
              onClick={onOpenAdmin}
              className="min-h-[42px] px-4 rounded-xl bg-teal-500 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Shield className="w-4 h-4" />
              Open Admin Console
            </button>
          ) : (
            <button
              onClick={() => setShowAdminGate((v) => !v)}
              className="min-h-[42px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Shield className="w-4 h-4 text-teal-400" />
              Admin Sign-In
            </button>
          )}
        </div>

        {showAdminGate && user?.role !== 'admin' && (
          <form onSubmit={handleAdminAuth} className="pt-3 border-t border-white/10 space-y-2.5">
            {adminStatus && !adminStatus.configuredViaEnv && !adminStatus.claimed ? (
              <p className="text-xs text-teal-300">
                First-run setup: Set an administrator passcode (min 8 chars) to claim the Admin Console.
              </p>
            ) : (
              <p className="text-xs text-slate-300">Enter the administrator passcode to unlock Admin Console.</p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="password"
                required
                minLength={8}
                value={adminPasscode}
                onChange={(e) => setAdminPasscode(e.target.value)}
                placeholder="Administrator passcode"
                className="min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
              />
              {adminStatus && !adminStatus.configuredViaEnv && !adminStatus.claimed && (
                <input
                  type="email"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="Admin email (optional)"
                  className="min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
                />
              )}
            </div>

            {adminError && <p className="text-xs text-rose-300">{adminError}</p>}

            <button
              type="submit"
              className="min-h-[40px] px-4 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs"
            >
              {adminStatus && !adminStatus.configuredViaEnv && !adminStatus.claimed
                ? 'Claim Admin Access'
                : 'Verify & Open Console'}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
