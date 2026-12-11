import { getDatabase } from '../database/database.js';
import { createId, localDateString, optionalText, requireText, ValidationError } from './validation.js';
import { getSetting, setSetting } from './settings.js';
import {
  aggregateFocusStats,
  DEFAULT_FOCUS_SETTINGS,
  elapsedMs,
  isDue,
  plannedEndMs,
  validateFocusSettings,
} from './focusTimer.js';
import { weekStart } from './habitStats.js';

const SETTINGS_KEY = 'focus.settings';
const PHASES = ['focus', 'short_break', 'long_break'];

function rowsFrom(result) {
  return result.values ?? [];
}

export async function getFocusSettings() {
  const saved = await getSetting(SETTINGS_KEY);
  if (saved === null) {
    return { ...DEFAULT_FOCUS_SETTINGS };
  }
  try {
    return validateFocusSettings(JSON.parse(saved));
  } catch {
    return { ...DEFAULT_FOCUS_SETTINGS };
  }
}

export async function saveFocusSettings(input) {
  const settings = validateFocusSettings(input);
  await setSetting(SETTINGS_KEY, JSON.stringify(settings));
  return settings;
}

const SESSION_SELECT = `SELECT s.*, t.title AS task_title
  FROM focus_sessions s LEFT JOIN tasks t ON t.id = s.task_id`;

export async function getFocusSession(id) {
  const result = await getDatabase().query(
    `${SESSION_SELECT} WHERE s.id = ?`,
    [requireText(id, 'Focus session ID', 80)],
  );
  const row = rowsFrom(result)[0];
  if (!row) {
    throw new Error('That focus session no longer exists.');
  }
  return row;
}

export async function getActiveFocusSession() {
  const result = await getDatabase().query(
    `${SESSION_SELECT} WHERE s.state IN ('running', 'paused')
     ORDER BY s.started_at DESC LIMIT 1`,
  );
  return rowsFrom(result)[0] ?? null;
}

export async function startFocusSession({
  phase = 'focus',
  minutes,
  label = '',
  taskId = null,
  project = '',
} = {}) {
  if (!PHASES.includes(phase)) {
    throw new ValidationError('Choose a valid focus phase.');
  }
  const length = Number(minutes);
  if (!Number.isInteger(length) || length < 1 || length > 480) {
    throw new ValidationError('Choose a session length from 1 to 480 minutes.');
  }
  if (await getActiveFocusSession()) {
    throw new ValidationError('A focus session is already in progress.');
  }
  const cleanLabel = optionalText(label, 'Session label', 100);
  const cleanProject = optionalText(project, 'Project', 100);
  const linkedTask = taskId ? requireText(taskId, 'Task', 80) : null;
  const now = new Date();
  const id = createId();
  await getDatabase().run(
    `INSERT INTO focus_sessions (
      id, phase, label, task_id, project, planned_seconds, state, started_at,
      segment_started_at, accumulated_ms, local_date
    ) VALUES (?, ?, ?, ?, ?, ?, 'running', ?, ?, 0, ?)`,
    [
      id, phase, cleanLabel, linkedTask, cleanProject, length * 60,
      now.toISOString(), now.toISOString(), localDateString(now),
    ],
  );
  return getFocusSession(id);
}

export async function pauseFocusSession(id, nowMs = Date.now()) {
  const session = await getFocusSession(id);
  if (session.state !== 'running') {
    return session;
  }
  await getDatabase().run(
    `UPDATE focus_sessions SET state = 'paused', accumulated_ms = ?, segment_started_at = NULL
     WHERE id = ? AND state = 'running'`,
    [Math.min(session.planned_seconds * 1000, elapsedMs(session, nowMs)), session.id],
  );
  return getFocusSession(session.id);
}

export async function resumeFocusSession(id, nowMs = Date.now()) {
  const session = await getFocusSession(id);
  if (session.state !== 'paused') {
    return session;
  }
  await getDatabase().run(
    `UPDATE focus_sessions SET state = 'running', segment_started_at = ?
     WHERE id = ? AND state = 'paused'`,
    [new Date(nowMs).toISOString(), session.id],
  );
  return getFocusSession(session.id);
}

export async function endFocusSession(id, nowMs = Date.now()) {
  const session = await getFocusSession(id);
  if (!['running', 'paused'].includes(session.state)) {
    return session;
  }
  const seconds = Math.min(session.planned_seconds, Math.round(elapsedMs(session, nowMs) / 1000));
  await getDatabase().run(
    `UPDATE focus_sessions SET state = 'ended', ended_at = ?, actual_seconds = ?, segment_started_at = NULL
     WHERE id = ? AND state IN ('running', 'paused')`,
    [new Date(nowMs).toISOString(), seconds, session.id],
  );
  return getFocusSession(session.id);
}

/** Completes a running session whose planned end has passed, even if the app was
 * closed or the device restarted meanwhile. Returns the completed row, or null. */
export async function finalizeDueFocusSession(nowMs = Date.now()) {
  const session = await getActiveFocusSession();
  if (!session || !isDue(session, nowMs)) {
    return null;
  }
  await getDatabase().run(
    `UPDATE focus_sessions SET state = 'completed', ended_at = ?, actual_seconds = planned_seconds,
       accumulated_ms = planned_seconds * 1000, segment_started_at = NULL
     WHERE id = ? AND state = 'running'`,
    [new Date(plannedEndMs(session)).toISOString(), session.id],
  );
  return getFocusSession(session.id);
}

export async function listFocusSessions({ limit = 20 } = {}) {
  const result = await getDatabase().query(
    `${SESSION_SELECT} WHERE s.state IN ('completed', 'ended')
     ORDER BY s.started_at DESC LIMIT ?`,
    [limit],
  );
  return rowsFrom(result);
}

export async function getFocusStats(today = localDateString()) {
  const result = await getDatabase().query(
    `SELECT local_date, phase, state, actual_seconds FROM focus_sessions
     WHERE local_date >= ? AND state IN ('completed', 'ended')`,
    [weekStart(today)],
  );
  return aggregateFocusStats(rowsFrom(result), today);
}

export async function getFocusTotalsForDate(dateValue) {
  const result = await getDatabase().query(
    `SELECT COALESCE(SUM(CASE WHEN state = 'completed' THEN 1 ELSE 0 END), 0) AS sessions,
       COALESCE(SUM(actual_seconds), 0) AS seconds
     FROM focus_sessions
     WHERE local_date = ? AND phase = 'focus' AND state IN ('completed', 'ended')`,
    [dateValue],
  );
  const row = rowsFrom(result)[0] ?? { sessions: 0, seconds: 0 };
  return { sessions: Number(row.sessions), minutes: Math.round(Number(row.seconds) / 60) };
}

export async function countCompletedFocusSessions(dateValue) {
  const result = await getDatabase().query(
    `SELECT COUNT(*) AS completed FROM focus_sessions
     WHERE local_date = ? AND phase = 'focus' AND state = 'completed'`,
    [dateValue],
  );
  return Number(rowsFrom(result)[0]?.completed ?? 0);
}
