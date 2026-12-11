import { addDays } from './dailyDigest.js';
import { weekStart } from './habitStats.js';

/** Pure, timestamp-based timer math. The persisted session row is the single
 * source of truth; screens only repaint from these functions. */

export const FOCUS_PRESETS = [25, 50, 90];

export const DEFAULT_FOCUS_SETTINGS = Object.freeze({
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  longBreakEvery: 4,
  notificationMode: 'off',
});

export const FOCUS_NOTIFICATION_MODES = ['off', 'shipfu', 'dnd'];

export function validateFocusSettings(input) {
  const read = (value, fallback, min, max, label) => {
    const number = value === undefined || value === '' ? fallback : Number(value);
    if (!Number.isInteger(number) || number < min || number > max) {
      throw new RangeError(`${label} must be a whole number from ${min} to ${max}.`);
    }
    return number;
  };
  const notificationMode = input?.notificationMode ?? DEFAULT_FOCUS_SETTINGS.notificationMode;
  if (!FOCUS_NOTIFICATION_MODES.includes(notificationMode)) {
    throw new RangeError('Choose a valid focus notification mode.');
  }
  return {
    focusMinutes: read(input?.focusMinutes, DEFAULT_FOCUS_SETTINGS.focusMinutes, 1, 480, 'Focus length'),
    shortBreakMinutes: read(input?.shortBreakMinutes, DEFAULT_FOCUS_SETTINGS.shortBreakMinutes, 1, 60, 'Short break'),
    longBreakMinutes: read(input?.longBreakMinutes, DEFAULT_FOCUS_SETTINGS.longBreakMinutes, 1, 120, 'Long break'),
    longBreakEvery: read(input?.longBreakEvery, DEFAULT_FOCUS_SETTINGS.longBreakEvery, 2, 10, 'Long-break interval'),
    notificationMode,
  };
}

export function elapsedMs(session, nowMs) {
  const base = Number(session.accumulated_ms) || 0;
  if (session.state !== 'running' || !session.segment_started_at) {
    return base;
  }
  const started = Date.parse(session.segment_started_at);
  return base + (Number.isNaN(started) ? 0 : Math.max(0, nowMs - started));
}

export function remainingMs(session, nowMs) {
  return Math.max(0, session.planned_seconds * 1000 - elapsedMs(session, nowMs));
}

export function isDue(session, nowMs) {
  return session.state === 'running' && remainingMs(session, nowMs) === 0;
}

/** Wall-clock instant at which a running session finishes. */
export function plannedEndMs(session) {
  const started = Date.parse(session.segment_started_at);
  return started + session.planned_seconds * 1000 - (Number(session.accumulated_ms) || 0);
}

export function formatClock(ms) {
  const totalSeconds = Math.ceil(Math.max(0, ms) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

export function formatDuration(totalSeconds) {
  const minutes = Math.round(totalSeconds / 60);
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`;
}

export function suggestBreak(settings, completedFocusToday) {
  const long = completedFocusToday > 0 && completedFocusToday % settings.longBreakEvery === 0;
  return long
    ? { phase: 'long_break', minutes: settings.longBreakMinutes }
    : { phase: 'short_break', minutes: settings.shortBreakMinutes };
}

/** Totals from finished focus-phase rows; early-ended sessions count the time actually focused. */
export function aggregateFocusStats(rows, today) {
  const start = weekStart(today);
  const days = Array.from({ length: 7 }, (_, index) => addDays(start, index));
  const perDay = days.map((date) => ({ date, seconds: 0, sessions: 0 }));
  for (const row of rows) {
    const day = perDay.find((item) => item.date === row.local_date);
    if (!day || row.phase !== 'focus' || !['completed', 'ended'].includes(row.state)) {
      continue;
    }
    day.seconds += Number(row.actual_seconds) || 0;
    day.sessions += row.state === 'completed' ? 1 : 0;
  }
  const todayStats = perDay.find((item) => item.date === today) ?? { seconds: 0, sessions: 0 };
  return {
    perDay: perDay.map((day) => ({ ...day, minutes: Math.round(day.seconds / 60) })),
    todayMinutes: Math.round(todayStats.seconds / 60),
    todaySessions: todayStats.sessions,
    weekMinutes: Math.round(perDay.reduce((sum, day) => sum + day.seconds, 0) / 60),
    weekSessions: perDay.reduce((sum, day) => sum + day.sessions, 0),
  };
}
