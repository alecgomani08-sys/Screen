import { useEffect, useState } from 'react';
import { Link2, Radio, Upload, Video, X } from 'lucide-react';
import { apiRequest } from '../api';
import type { LiveChannel, LiveSourceType, User } from '../types';

interface ConnectLiveChannelModalProps {
  user: User | null;
  editingChannel?: LiveChannel | null;
  suggestedChannelNumber?: number;
  onClose: () => void;
  onSaved: (channel: LiveChannel) => Promise<void>;
  onOpenAuth: () => void;
  onUserUpdated: (user: User, token?: string) => void;
}

const CATEGORIES = ['Movies', 'News', 'Sports', 'Comedy', 'Documentary', 'Music'];

export function ConnectLiveChannelModal({
  user,
  editingChannel,
  suggestedChannelNumber = 107,
  onClose,
  onSaved,
  onOpenAuth,
  onUserUpdated,
}: ConnectLiveChannelModalProps) {
  const isAllowed =
    user && (user.role === 'admin' || (user.role === 'distributor' && user.distributorStatus === 'approved'));

  const [sourceType, setSourceType] = useState<LiveSourceType>(editingChannel?.sourceType || 'upload');
  const [channelNumber, setChannelNumber] = useState(
    String(editingChannel?.channelNumber || suggestedChannelNumber)
  );
  const [name, setName] = useState(editingChannel?.name || '');
  const [category, setCategory] = useState(editingChannel?.category || 'Movies');
  const [nowPlayingTitle, setNowPlayingTitle] = useState(editingChannel?.nowPlayingTitle || '');
  const [nowPlayingDesc, setNowPlayingDesc] = useState(editingChannel?.nowPlayingDesc || '');
  const [upNextTitle, setUpNextTitle] = useState(editingChannel?.upNextTitle || '');
  const [upNextTime, setUpNextTime] = useState(editingChannel?.upNextTime || 'Next · 30m');
  const [isAdSupported, setIsAdSupported] = useState(editingChannel ? editingChannel.isAdSupported : true);
  const [externalStreamUrl, setExternalStreamUrl] = useState(editingChannel?.externalStreamUrl || '');
  const [videoFile, setVideoFile] = useState<File | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [activating, setActivating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [nextChannelNum, setNextChannelNum] = useState(suggestedChannelNumber);

  useEffect(() => {
    setNextChannelNum(suggestedChannelNumber);
    if (!editingChannel) {
      setChannelNumber(String(suggestedChannelNumber));
    }
  }, [suggestedChannelNumber, editingChannel]);

  useEffect(() => {
    if (editingChannel) {
      setSourceType(editingChannel.sourceType || 'upload');
      setChannelNumber(String(editingChannel.channelNumber));
      setName(editingChannel.name);
      setCategory(editingChannel.category);
      setNowPlayingTitle(editingChannel.nowPlayingTitle);
      setNowPlayingDesc(editingChannel.nowPlayingDesc);
      setUpNextTitle(editingChannel.upNextTitle);
      setUpNextTime(editingChannel.upNextTime);
      setIsAdSupported(editingChannel.isAdSupported);
      setExternalStreamUrl(editingChannel.externalStreamUrl || '');
      setVideoFile(null);
    }
  }, [editingChannel]);

  const handleRequestDistributor = async () => {
    setActivating(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiRequest<{ user: User; token?: string }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ requestDistributor: true }),
      });
      onUserUpdated(res.user, res.token);
      setSuccessMsg('Request submitted. An administrator must approve your account before you can add channels.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit distributor request.');
    } finally {
      setActivating(false);
    }
  };

  const saveChannel = async (addAnother: boolean) => {
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!name.trim() || name.trim().length < 2) {
      setErrorMsg('Please enter a channel name.');
      return;
    }
    if (sourceType === 'upload' && !editingChannel && !videoFile) {
      setErrorMsg('Please select an MP4, MOV, or WebM video file to broadcast.');
      return;
    }
    if ((sourceType === 'url' || sourceType === 'embed') && !externalStreamUrl.trim()) {
      setErrorMsg(
        sourceType === 'embed'
          ? 'Please paste a YouTube Live, youtu.be, or Vimeo link.'
          : 'Please paste an http:// or https:// stream URL (.m3u8, .mp4, or .webm).'
      );
      return;
    }

    setSubmitting(true);
    try {
      const form = new FormData();
      form.append('sourceType', sourceType);
      form.append('channelNumber', channelNumber);
      form.append('name', name.trim());
      form.append('category', category);
      form.append('nowPlayingTitle', nowPlayingTitle.trim() || 'Live Broadcast');
      form.append('nowPlayingDesc', nowPlayingDesc.trim() || `${name.trim()} streaming live on screenit`);
      form.append('upNextTitle', upNextTitle.trim() || 'Up Next Showcase');
      form.append('upNextTime', upNextTime.trim() || 'Next · 30m');
      form.append('isAdSupported', String(isAdSupported));

      if (sourceType === 'upload' && videoFile) {
        form.append('videoFile', videoFile);
      } else if (sourceType === 'url' || sourceType === 'embed') {
        form.append('externalStreamUrl', externalStreamUrl.trim());
      }

      const endpoint = editingChannel
        ? `/api/live-channels/${encodeURIComponent(editingChannel.id)}/source`
        : '/api/live-channels/connect';
      const method = editingChannel ? 'PATCH' : 'POST';

      const res = await apiRequest<{ channel: LiveChannel }>(endpoint, {
        method,
        body: form,
      });
      await onSaved(res.channel);

      if (addAnother && !editingChannel) {
        const bumped = Math.max(nextChannelNum + 1, res.channel.channelNumber + 1);
        setNextChannelNum(bumped);
        setChannelNumber(String(bumped));
        setName('');
        setNowPlayingTitle('');
        setNowPlayingDesc('');
        setUpNextTitle('');
        setExternalStreamUrl('');
        setVideoFile(null);
        setSuccessMsg(`Added CH ${res.channel.channelNumber} (${res.channel.name})! Ready for your next channel.`);
      } else {
        onClose();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save live channel.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void saveChannel(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={editingChannel ? `Connect source for ${editingChannel.name}` : 'Connect or upload Live TV channel'}
    >
      <div className="w-full sm:max-w-xl bg-[#161920] border-t sm:border border-white/10 rounded-t-3xl sm:rounded-2xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0">
            <Radio className="w-4 h-4 text-rose-500 shrink-0" />
            <h2 className="font-display text-base font-bold text-white truncate">
              {editingChannel ? `Update CH ${editingChannel.channelNumber}: ${editingChannel.name}` : 'Connect or Upload Live TV'}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-white/10"
            aria-label="Close Live TV modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {!user ? (
          <div className="p-6 text-center space-y-3">
            <p className="font-display text-base font-bold text-white">Sign in to broadcast</p>
            <p className="text-xs text-slate-400 max-w-sm mx-auto">
              Create an account or sign in via Settings to upload your own looping Live TV video or connect a YouTube Live, Vimeo, or stream URL.
            </p>
            <button
              onClick={() => {
                onClose();
                onOpenAuth();
              }}
              className="min-h-[44px] px-5 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-xs"
            >
              Sign In / Create Account
            </button>
          </div>
        ) : !isAllowed ? (
          <div className="p-6 text-center space-y-3">
            <p className="font-display text-base font-bold text-white">
              {user.distributorStatus === 'pending'
                ? 'Distributor Approval Pending'
                : 'Approved Distributor Required'}
            </p>
            <p className="text-xs text-slate-400 max-w-sm mx-auto leading-relaxed">
              {user.distributorStatus === 'pending'
                ? 'Your distributor application is waiting for administrator approval. Once approved, you can upload and connect Live TV channels here.'
                : user.distributorStatus === 'rejected'
                ? `Your previous request was not approved${
                    user.distributorRejectionReason ? `: ${user.distributorRejectionReason}` : '.'
                  } You can submit a new request for review.`
                : 'Only approved distributors and administrators can upload or connect Live TV channels.'}
            </p>
            {errorMsg && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-xl p-2.5">
                {errorMsg}
              </p>
            )}
            {successMsg && (
              <p className="text-xs text-teal-300 bg-teal-500/10 border border-teal-500/20 rounded-xl p-2.5">
                {successMsg}
              </p>
            )}
            {user.distributorStatus !== 'pending' && (
              <button
                onClick={handleRequestDistributor}
                disabled={activating}
                className="min-h-[44px] px-5 rounded-xl bg-teal-500 hover:bg-teal-400 disabled:opacity-60 text-slate-950 font-bold text-xs"
              >
                {activating ? 'Submitting...' : 'Request Distributor Approval'}
              </button>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-4 space-y-4 overflow-y-auto">
            {/* Source Type Picker */}
            <div className="grid grid-cols-3 gap-2" role="tablist" aria-label="Broadcast source type">
              {(
                [
                  { id: 'upload', label: 'Upload Video', sub: 'MP4 / WebM', Icon: Upload },
                  { id: 'url', label: 'Stream URL', sub: '.m3u8 / MP4', Icon: Link2 },
                  { id: 'embed', label: 'Live Embed', sub: 'YouTube / Vimeo', Icon: Video },
                ] as const
              ).map(({ id, label, sub, Icon }) => {
                const active = sourceType === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setSourceType(id);
                      setErrorMsg(null);
                    }}
                    className={`p-2.5 rounded-xl border text-left transition-colors ${
                      active
                        ? 'bg-teal-500/15 border-teal-400 text-teal-200'
                        : 'bg-[#0F1115] border-white/10 text-slate-300 hover:border-white/20'
                    }`}
                  >
                    <Icon className="w-4 h-4 mb-1" />
                    <p className="text-xs font-bold leading-tight">{label}</p>
                    <p className="text-[10px] text-slate-400">{sub}</p>
                  </button>
                );
              })}
            </div>

            {/* Source Input */}
            {sourceType === 'upload' ? (
              <label className="block p-4 rounded-xl border border-dashed border-white/20 hover:border-teal-400/60 bg-[#0F1115] cursor-pointer transition-colors">
                <span className="text-xs font-semibold text-white block">
                  {videoFile
                    ? `Selected: ${videoFile.name} (${(videoFile.size / (1024 * 1024)).toFixed(1)} MB)`
                    : editingChannel
                    ? 'Choose a new MP4, MOV, or WebM file to replace current broadcast (optional)'
                    : 'Choose MP4, MOV, or WebM broadcast file (up to 80 MB)'}
                </span>
                <span className="text-[11px] text-slate-400 block mt-1">
                  Uploaded videos are stored in screenit and loop 24/7 with instant HTTP Range streaming.
                </span>
                <input
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                  onChange={(e) => setVideoFile(e.target.files?.[0] || null)}
                  className="sr-only"
                />
              </label>
            ) : sourceType === 'url' ? (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-200 block">
                  Direct Stream URL (https:// or http://)
                </label>
                <input
                  type="url"
                  required
                  value={externalStreamUrl}
                  onChange={(e) => setExternalStreamUrl(e.target.value)}
                  placeholder="https://example.com/live/stream.m3u8 or .mp4"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-400"
                />
                <p className="text-[11px] text-slate-400">
                  Direct MP4/WebM URLs play in all browsers; HLS (.m3u8) plays natively in Safari, iOS, and Android Chrome.
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-200 block">
                  YouTube Live or Vimeo URL
                </label>
                <input
                  type="url"
                  required
                  value={externalStreamUrl}
                  onChange={(e) => setExternalStreamUrl(e.target.value)}
                  placeholder="https://www.youtube.com/live/... or https://youtu.be/..."
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-400"
                />
                <p className="text-[11px] text-slate-400">
                  Accepts YouTube watch, live, youtu.be, or Vimeo links and safely embeds the live player inside screenit.
                </p>
              </div>
            )}

            {/* Channel Metadata */}
            <div className="grid grid-cols-1 sm:grid-cols-6 gap-2.5">
              <div className="sm:col-span-2">
                <label className="text-[11px] text-slate-400 block mb-1">Channel #</label>
                <input
                  type="number"
                  min={1}
                  max={9999}
                  required
                  value={channelNumber}
                  onChange={(e) => setChannelNumber(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white font-mono"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="text-[11px] text-slate-400 block mb-1">Channel Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Lusaka News Live"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="text-[11px] text-slate-400 block mb-1">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="text-[11px] text-slate-400 block mb-1">On Now Title</label>
                <input
                  type="text"
                  value={nowPlayingTitle}
                  onChange={(e) => setNowPlayingTitle(e.target.value)}
                  placeholder="Evening Broadcast"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="text-[11px] text-slate-400 block mb-1">Up Next Title</label>
                <input
                  type="text"
                  value={upNextTitle}
                  onChange={(e) => setUpNextTitle(e.target.value)}
                  placeholder="Late Night Cinema"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="text-[11px] text-slate-400 block mb-1">Next Time</label>
                <input
                  type="text"
                  value={upNextTime}
                  onChange={(e) => setUpNextTime(e.target.value)}
                  placeholder="21:00"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
                />
              </div>
              <div className="sm:col-span-6">
                <label className="text-[11px] text-slate-400 block mb-1">Short Description</label>
                <input
                  type="text"
                  value={nowPlayingDesc}
                  onChange={(e) => setNowPlayingDesc(e.target.value)}
                  placeholder="What viewers are watching right now..."
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0F1115] border border-white/10 text-xs text-white"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={isAdSupported}
                onChange={(e) => setIsAdSupported(e.target.checked)}
                className="accent-teal-400"
              />
              Run pre-roll sponsor ads on this channel
            </label>

            {successMsg && (
              <p className="text-xs text-teal-200 bg-teal-500/15 border border-teal-500/30 rounded-xl p-3">
                {successMsg}
              </p>
            )}

            {errorMsg && (
              <p className="text-xs text-rose-200 bg-rose-500/10 border border-rose-500/20 rounded-xl p-3">
                {errorMsg}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold"
              >
                {successMsg ? 'Done' : 'Cancel'}
              </button>
              {!editingChannel && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void saveChannel(true)}
                  className="min-h-[42px] px-4 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-60 text-teal-300 border border-teal-500/30 text-xs font-semibold whitespace-nowrap"
                >
                  Save & Add Another
                </button>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[42px] px-5 rounded-xl bg-teal-500 hover:bg-teal-400 disabled:opacity-60 text-slate-950 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
              >
                <Radio className="w-3.5 h-3.5" />
                {submitting
                  ? 'Saving & Connecting...'
                  : editingChannel
                  ? 'Save Channel'
                  : sourceType === 'upload'
                  ? 'Upload & Go Live'
                  : 'Connect Live Channel'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
