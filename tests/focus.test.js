import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDatabase } from './helpers/testDatabase.js';
import {
  endFocusSession,
  finalizeDueFocusSession,
  getActiveFocusSession,
  getFocusSettings,
  getFocusStats,
  getFocusTotalsForDate,
  listFocusSessions,
  pauseFocusSession,
  resumeFocusSession,
  saveFocusSettings,
  startFocusSession,
} from '../src/services/focus.js';
import {
  aggregateFocusStats,
  DEFAULT_FOCUS_SETTINGS,
  elapsedMs,
  formatClock,
  isDue,
  plannedEndMs,
  remainingMs,
  suggestBreak,
  validateFocusSettings,
} from '../src/services/focusTimer.js';
import { createTask, deleteTask } from '../src/services/tasks.js';
import { localDateString } from '../src/services/validation.js';

const MINUTE = 60_000;

test('remaining time is derived from timestamps, not from ticks', () => {
  const started = Date.parse('2026-12-04T10:00:00.000Z');
  const session = {
    state: 'running',
    planned_seconds: 25 * 60,
    accumulated_ms: 0,
    segment_started_at: new Date(started).toISOString(),
  };
  assert.equal(remainingMs(session, started), 25 * MINUTE);
  assert.equal(remainingMs(session, started + 10 * MINUTE), 15 * MINUTE);
  // A long gap with the app backgrounded still yields the right answer.
  assert.equal(remainingMs(session, started + 3 * 60 * MINUTE), 0);
  assert.equal(isDue(session, started + 25 * MINUTE), true);
  assert.equal(isDue(session, started + 25 * MINUTE - 1), false);
  assert.equal(plannedEndMs(session), started + 25 * MINUTE);
  assert.equal(formatClock(remainingMs(session, started + 10 * MINUTE)), '15:00');
  assert.equal(formatClock(90 * MINUTE), '1:30:00');
  assert.equal(formatClock(0), '00:00');

  const paused = { ...session, state: 'paused', accumulated_ms: 10 * MINUTE, segment_started_at: null };
  assert.equal(remainingMs(paused, started + 999 * MINUTE), 15 * MINUTE, 'a paused timer does not advance');
  assert.equal(elapsedMs(paused, started), 10 * MINUTE);
});

test('start, pause, resume, and end keep one active session and exact elapsed time', async () => {
  await createTestDatabase();
  const task = await createTask({ title: 'Write report' });
  const session = await startFocusSession({ minutes: 50, label: 'Report', taskId: task.id, project: 'Q4' });
  assert.equal(session.task_title, 'Write report');
  assert.equal(session.planned_seconds, 3000);
  await assert.rejects(startFocusSession({ minutes: 25 }), /already in progress/);

  const t0 = Date.parse(session.segment_started_at);
  const paused = await pauseFocusSession(session.id, t0 + 12 * MINUTE);
  assert.equal(paused.state, 'paused');
  assert.equal(paused.accumulated_ms, 12 * MINUTE);
  assert.equal(remainingMs(paused, t0 + 500 * MINUTE), 38 * MINUTE);

  const resumed = await resumeFocusSession(session.id, t0 + 20 * MINUTE);
  assert.equal(resumed.state, 'running');
  assert.equal(remainingMs(resumed, t0 + 30 * MINUTE), 28 * MINUTE);
  assert.equal(plannedEndMs(resumed), t0 + 20 * MINUTE + 38 * MINUTE);

  const ended = await endFocusSession(session.id, t0 + 30 * MINUTE);
  assert.equal(ended.state, 'ended');
  assert.equal(ended.actual_seconds, 22 * 60);
  assert.equal(await getActiveFocusSession(), null);
  assert.equal((await listFocusSessions())[0].label, 'Report');

  await deleteTask(task.id);
  assert.equal((await listFocusSessions())[0].task_title, null, 'deleting a task keeps the history row');
});

test('a running session is recovered and completed after the app was closed or the phone restarted', async () => {
  const first = await createTestDatabase();
  const session = await startFocusSession({ minutes: 25, label: 'Deep work' });
  const started = Date.parse(session.segment_started_at);
  const bytes = first.export();

  // "Restart": a brand-new connection reads only what was persisted.
  await createTestDatabase({ bytes });
  const recovered = await getActiveFocusSession();
  assert.equal(recovered.state, 'running');
  assert.equal(await finalizeDueFocusSession(started + 10 * MINUTE), null, 'not finished yet');
  assert.equal(remainingMs(recovered, started + 10 * MINUTE), 15 * MINUTE);

  const completed = await finalizeDueFocusSession(started + 90 * MINUTE);
  assert.equal(completed.state, 'completed');
  assert.equal(completed.actual_seconds, 25 * 60);
  assert.equal(completed.ended_at, new Date(started + 25 * MINUTE).toISOString(), 'ends at the planned time, not at reopen time');
  assert.equal(await getActiveFocusSession(), null);
});

test('daily and weekly statistics count focus time and completed sessions only', async () => {
  await createTestDatabase();
  const today = localDateString();
  const first = await startFocusSession({ minutes: 25 });
  await finalizeDueFocusSession(Date.parse(first.segment_started_at) + 30 * MINUTE);
  const second = await startFocusSession({ minutes: 50 });
  await endFocusSession(second.id, Date.parse(second.segment_started_at) + 10 * MINUTE);
  const breakSession = await startFocusSession({ phase: 'short_break', minutes: 5 });
  await endFocusSession(breakSession.id, Date.parse(breakSession.segment_started_at) + 5 * MINUTE);

  const stats = await getFocusStats(today);
  assert.equal(stats.todayMinutes, 35, 'breaks are excluded');
  assert.equal(stats.todaySessions, 1, 'an early-ended session is not a completed one');
  assert.equal(stats.weekMinutes, 35);
  assert.deepEqual(await getFocusTotalsForDate(today), { sessions: 1, minutes: 35 });

  const rows = [
    { local_date: '2026-12-01', phase: 'focus', state: 'completed', actual_seconds: 1500 },
    { local_date: '2026-12-02', phase: 'focus', state: 'completed', actual_seconds: 3000 },
    { local_date: '2026-11-29', phase: 'focus', state: 'completed', actual_seconds: 9999 },
  ];
  const week = aggregateFocusStats(rows, '2026-12-04');
  assert.equal(week.weekMinutes, 75);
  assert.equal(week.weekSessions, 2);
  assert.equal(week.perDay[1].minutes, 25);
});

test('focus settings are validated and break suggestions follow the long-break interval', async () => {
  await createTestDatabase();
  assert.deepEqual(await getFocusSettings(), DEFAULT_FOCUS_SETTINGS);
  const saved = await saveFocusSettings({ ...DEFAULT_FOCUS_SETTINGS, focusMinutes: 90, notificationMode: 'shipfu' });
  assert.equal((await getFocusSettings()).focusMinutes, 90);
  assert.equal(saved.notificationMode, 'shipfu');
  assert.throws(() => validateFocusSettings({ ...DEFAULT_FOCUS_SETTINGS, focusMinutes: 0 }), /Focus length/);
  assert.throws(() => validateFocusSettings({ ...DEFAULT_FOCUS_SETTINGS, notificationMode: 'silence-everything' }), /notification mode/);

  assert.deepEqual(suggestBreak(DEFAULT_FOCUS_SETTINGS, 1), { phase: 'short_break', minutes: 5 });
  assert.deepEqual(suggestBreak(DEFAULT_FOCUS_SETTINGS, 4), { phase: 'long_break', minutes: 15 });
  await assert.rejects(startFocusSession({ minutes: 0 }), /session length/);
});
