import { useMemo, useState } from 'react';
import { CalendarClock, Plus, Trash2, X } from 'lucide-react';
import { apiRequest } from '../api';
import type { LiveChannel } from '../types';
import {
  computeDurationMinutes,
  formatDurationLabel,
  resolveChannelSchedule,
} from '../utils/schedule';

interface ChannelScheduleModalProps {
  channel: LiveChannel;
  canEdit: boolean;
  now: Date;
  onClose: () => void;
  onScheduleChanged: () => Promise<void>;
}

export function ChannelScheduleModal({
  channel,
  canEdit,
  now,
  onClose,
  onScheduleChanged,
}: ChannelScheduleModalProps) {
  const [title, setTitle] = useState('');
  const [startTime, setStartTime] = useState('18:00');
  const [endTime, setEndTime] = useState('18:30');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const scheduleState = useMemo(() => resolveChannelSchedule(channel, now), [channel, now]);
  const previewDuration = useMemo(
    () => computeDurationMinutes(startTime, endTime),
    [startTime, endTime]
  );

  const handleAddSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/live-channels/${encodeURIComponent(channel.id)}/schedule`, {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          startTime,
          endTime,
          description: description.trim(),
          dayOfWeek: 'daily',
        }),
      });
      setTitle('');
      setDescription('');
      await onScheduleChanged();
      setFeedback({ type: 'ok', text: 'Programme slot added to daily schedule.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not add programme slot.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSlot = async (slotId: string) => {
    setDeletingId(slotId);
    setFeedback(null);
    try {
      await apiRequest(
        `/api/live-channels/${encodeURIComponent(channel.id)}/schedule/${encodeURIComponent(slotId)}`,
        { method: 'DELETE' }
      );
      await onScheduleChanged();
      setFeedback({ type: 'ok', text: 'Programme slot removed.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not remove slot.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="schedule-modal-title"
    >
      <div className="w-full sm:max-w-xl max-h-[90vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#161920] border border-white/10 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-mono text-teal-400 tabular-nums">
              <CalendarClock className="w-3.5 h-3.5" />
              <span>CH {channel.channelNumber}</span>
              <span>· {scheduleState.localTimeLabel} ({scheduleState.timezone})</span>
            </div>
            <h2
              id="schedule-modal-title"
              className="font-display text-base font-bold text-white truncate mt-0.5"
            >
              {channel.name} — Broadcast Schedule
            </h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Close schedule"
            className="min-h-[40px] min-w-[40px] rounded-xl bg-white/8 hover:bg-white/15 text-slate-200 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 overflow-y-auto space-y-4">
          {feedback && (
            <div
              className={`p-2.5 rounded-xl text-xs border ${
                feedback.type === 'ok'
                  ? 'bg-teal-500/10 border-teal-500/25 text-teal-200'
                  : 'bg-rose-500/10 border-rose-500/25 text-rose-200'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Add Programme Form (Owner / Admin) */}
          {canEdit && (
            <form
              onSubmit={handleAddSlot}
              className="p-3.5 rounded-xl bg-[#0F1115] border border-white/10 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-white">Add Programme Slot</h3>
                <span className="text-[11px] font-mono text-teal-400 tabular-nums">
                  {formatDurationLabel(previewDuration)}
                </span>
              </div>

              <input
                type="text"
                required
                minLength={2}
                maxLength={100}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Programme title (e.g. Evening News)"
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#161920] border border-white/10 text-xs text-white focus:outline-none focus:border-teal-400"
              />

              <div className="grid grid-cols-2 gap-2.5">
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">Start Time</span>
                  <input
                    type="time"
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#161920] border border-white/10 text-xs font-mono text-white tabular-nums focus:outline-none focus:border-teal-400"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-slate-400 block">End Time</span>
                  <input
                    type="time"
                    required
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#161920] border border-white/10 text-xs font-mono text-white tabular-nums focus:outline-none focus:border-teal-400"
                  />
                </label>
              </div>

              <input
                type="text"
                maxLength={240}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional short description"
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#161920] border border-white/10 text-xs text-white focus:outline-none focus:border-teal-400"
              />

              <button
                type="submit"
                disabled={saving}
                className="w-full min-h-[42px] rounded-xl bg-teal-500 hover:bg-teal-400 disabled:opacity-60 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                {saving ? 'Saving Programme...' : 'Add to Daily Schedule'}
              </button>
            </form>
          )}

          {/* Full Daily Programme List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-slate-300">Today&apos;s Lineup (Local Time)</h3>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                {scheduleState.orderedSchedule.length} programmes
              </span>
            </div>

            {scheduleState.orderedSchedule.length === 0 ? (
              <div className="p-5 rounded-xl bg-[#0F1115] border border-white/8 text-center text-xs text-slate-400">
                No scheduled programmes yet for this channel.
              </div>
            ) : (
              <div className="rounded-xl bg-[#0F1115] border border-white/10 divide-y divide-white/8">
                {scheduleState.orderedSchedule.map((slot) => {
                  const isCurrent = scheduleState.current?.id === slot.id;
                  const isNext = scheduleState.next?.id === slot.id;
                  return (
                    <div
                      key={slot.id}
                      className={`p-3 flex items-start justify-between gap-3 ${
                        isCurrent ? 'bg-teal-500/10' : ''
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums">
                          <span className={isCurrent ? 'text-teal-300 font-bold' : 'text-slate-300'}>
                            {slot.startTime} – {slot.endTime}
                          </span>
                          <span className="text-slate-500">
                            {formatDurationLabel(slot.durationMinutes)}
                          </span>
                          {isCurrent && (
                            <span className="text-teal-400 font-sans font-bold">On Now</span>
                          )}
                          {!isCurrent && isNext && (
                            <span className="text-amber-300 font-sans font-semibold">Up Next</span>
                          )}
                        </div>
                        <p className="text-xs font-bold text-white">{slot.title}</p>
                        {slot.description && (
                          <p className="text-[11px] text-slate-400 leading-snug">
                            {slot.description}
                          </p>
                        )}
                        {isCurrent && (
                          <div className="pt-1 space-y-0.5">
                            <div className="h-1 w-full rounded-full bg-white/10 overflow-hidden">
                              <div
                                className="h-full bg-teal-400"
                                style={{ width: `${scheduleState.progressPercent}%` }}
                              />
                            </div>
                            <span className="text-[10px] text-slate-400 tabular-nums">
                              {scheduleState.remainingMinutes} min remaining
                            </span>
                          </div>
                        )}
                      </div>

                      {canEdit && (
                        <button
                          onClick={() => void handleDeleteSlot(slot.id)}
                          disabled={deletingId === slot.id}
                          aria-label={`Remove ${slot.title}`}
                          className="min-h-[38px] min-w-[38px] rounded-lg bg-white/6 hover:bg-rose-500/20 text-slate-400 hover:text-rose-200 flex items-center justify-center shrink-0 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
