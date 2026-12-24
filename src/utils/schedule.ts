import type { LiveChannel, PlayerPreferences, ProgrammeSlot } from '../types';

export interface ActiveScheduleState {
  current: ProgrammeSlot | null;
  next: ProgrammeSlot | null;
  status: 'live' | 'scheduled' | 'off_air';
  progressPercent: number;
  elapsedMinutes: number;
  remainingMinutes: number;
  orderedSchedule: ProgrammeSlot[];
  localTimeLabel: string;
  timezone: string;
}

export const DEFAULT_PLAYER_PREFS: PlayerPreferences = {
  startMuted: true,
  fitMode: 'contain',
  autoHideControls: true,
};

const PREFS_KEY = 'screenit_player_prefs_v1';

export function loadPlayerPreferences(): PlayerPreferences {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PLAYER_PREFS;
    const parsed = JSON.parse(raw) as Partial<PlayerPreferences>;
    return {
      startMuted: typeof parsed.startMuted === 'boolean' ? parsed.startMuted : DEFAULT_PLAYER_PREFS.startMuted,
      fitMode: parsed.fitMode === 'cover' ? 'cover' : 'contain',
      autoHideControls:
        typeof parsed.autoHideControls === 'boolean'
          ? parsed.autoHideControls
          : DEFAULT_PLAYER_PREFS.autoHideControls,
    };
  } catch {
    return DEFAULT_PLAYER_PREFS;
  }
}

export function savePlayerPreferences(prefs: PlayerPreferences): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function getLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
  } catch {
    return 'Local';
  }
}

export function parseTimeToMinutes(hhmm: string): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return -1;
  const h = Number.parseInt(match[1], 10);
  const m = Number.parseInt(match[2], 10);
  if (h < 0 || h > 23 || m < 0 || m > 59) return -1;
  return h * 60 + m;
}

export function computeDurationMinutes(startTime: string, endTime: string): number {
  const start = parseTimeToMinutes(startTime);
  const end = parseTimeToMinutes(endTime);
  if (start < 0 || end < 0) return 0;
  if (end > start) return end - start;
  if (end < start) return 1440 - start + end; // Overnight wrap (e.g. 23:30 -> 00:30)
  return 1440; // Full 24h block
}

export function formatDurationLabel(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return 'Live';
  if (minutes < 60) return `${minutes} min`;
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return mins === 0 ? `${hrs} hr` : `${hrs}h ${mins}m`;
}

export function formatLocalClock(now: Date): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(now);
  } catch {
    const h = String(now.getHours()).padStart(2, '0');
    const m = String(now.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  }
}

function slotAppliesToday(slot: ProgrammeSlot, now: Date): boolean {
  const day = (slot.dayOfWeek || 'daily').trim().toLowerCase();
  if (day === 'daily' || day === '') return true;
  const todayIndex = String(now.getDay()); // 0 = Sun ... 6 = Sat
  const tokens = day.split(',').map((t) => t.trim());
  return tokens.includes(todayIndex);
}

/**
 * Evaluates a channel's real local-timezone schedule at `now`.
 * Handles overnight wrap slots (e.g. 23:00 -> 01:00) and automatically advances
 * from the current programme to the next scheduled programme when its start time arrives.
 */
export function resolveChannelSchedule(
  channel: Pick<LiveChannel, 'hasStream' | 'schedule'>,
  now: Date = new Date()
): ActiveScheduleState {
  const timezone = getLocalTimezone();
  const localTimeLabel = formatLocalClock(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;

  const validSlots = (channel.schedule || [])
    .filter((s) => parseTimeToMinutes(s.startTime) >= 0 && parseTimeToMinutes(s.endTime) >= 0)
    .filter((s) => slotAppliesToday(s, now))
    .sort((a, b) => parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime));

  if (validSlots.length === 0) {
    return {
      current: null,
      next: null,
      status: channel.hasStream ? 'live' : 'off_air',
      progressPercent: 0,
      elapsedMinutes: 0,
      remainingMinutes: 0,
      orderedSchedule: [],
      localTimeLabel,
      timezone,
    };
  }

  let currentIdx = -1;
  let elapsedMinutes = 0;
  let durationMinutes = 0;

  for (let i = 0; i < validSlots.length; i += 1) {
    const slot = validSlots[i];
    const start = parseTimeToMinutes(slot.startTime);
    const end = parseTimeToMinutes(slot.endTime);

    if (end > start) {
      if (nowMinutes >= start && nowMinutes < end) {
        currentIdx = i;
        elapsedMinutes = nowMinutes - start;
        durationMinutes = end - start;
        break;
      }
    } else if (end < start) {
      // Overnight programme crossing midnight
      if (nowMinutes >= start) {
        currentIdx = i;
        elapsedMinutes = nowMinutes - start;
        durationMinutes = 1440 - start + end;
        break;
      }
      if (nowMinutes < end) {
        currentIdx = i;
        elapsedMinutes = 1440 - start + nowMinutes;
        durationMinutes = 1440 - start + end;
        break;
      }
    } else {
      // 24-hour block
      currentIdx = i;
      elapsedMinutes = nowMinutes;
      durationMinutes = 1440;
      break;
    }
  }

  if (currentIdx >= 0) {
    const current = validSlots[currentIdx];
    const next = validSlots.length > 1 ? validSlots[(currentIdx + 1) % validSlots.length] : null;
    const progressPercent = durationMinutes > 0 ? Math.min(100, Math.max(0, (elapsedMinutes / durationMinutes) * 100)) : 0;
    const remainingMinutes = Math.max(0, Math.ceil(durationMinutes - elapsedMinutes));

    return {
      current,
      next,
      status: channel.hasStream ? 'live' : 'scheduled',
      progressPercent,
      elapsedMinutes: Math.floor(elapsedMinutes),
      remainingMinutes,
      orderedSchedule: validSlots,
      localTimeLabel,
      timezone,
    };
  }

  // Between scheduled slots: pick the next upcoming slot today (or first tomorrow)
  const upcoming = validSlots.find((s) => parseTimeToMinutes(s.startTime) > nowMinutes) || validSlots[0];
  return {
    current: null,
    next: upcoming,
    status: channel.hasStream ? 'live' : 'off_air',
    progressPercent: 0,
    elapsedMinutes: 0,
    remainingMinutes: 0,
    orderedSchedule: validSlots,
    localTimeLabel,
    timezone,
  };
}
