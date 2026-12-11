import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDatabase } from './helpers/testDatabase.js';
import {
  buildEveningDigest,
  buildMorningDigest,
  digestFingerprint,
  eventsForDate,
  eveningNotification,
  morningNotification,
} from '../src/services/dailyDigest.js';
import { gatherEveningDigest, gatherMorningDigest, buildNotificationPayload } from '../src/services/digestData.js';
import {
  getBriefingSettings,
  getDailyReview,
  recordRescheduleDecision,
  saveBriefingSettings,
  saveReviewCommentary,
} from '../src/services/reviews.js';
import { createTask, getTask, listTasks, setTaskStatus } from '../src/services/tasks.js';
import { createNotebookEntry } from '../src/services/notebook.js';
import { createHabit, setHabitCompletion } from '../src/services/habits.js';
import { startFocusSession, finalizeDueFocusSession } from '../src/services/focus.js';
import { setSetting } from '../src/services/settings.js';

const TODAY = '2026-12-04';

const timed = (summary, startHour, endHour) => ({
  summary,
  start: { dateTime: new Date(2026, 11, 4, startHour, 0).toISOString() },
  end: { dateTime: new Date(2026, 11, 4, endHour, 0).toISOString() },
});

test('only events that actually occur on the requested day are reported', () => {
  const events = [
    timed('Dentist', 9, 10),
    { summary: 'Tomorrow lunch', start: { dateTime: new Date(2026, 11, 5, 12, 0).toISOString() }, end: { dateTime: new Date(2026, 11, 5, 13, 0).toISOString() } },
    { summary: 'Conference', start: { date: '2026-12-03' }, end: { date: '2026-12-06' } },
    { summary: 'Ended yesterday', start: { date: '2026-12-02' }, end: { date: '2026-12-04' } },
  ];
  assert.deepEqual(eventsForDate(events, TODAY).map((event) => event.title), ['Conference', 'Dentist']);
  assert.equal(eventsForDate(events, TODAY)[0].time, 'All day');
});

test('morning briefing separates overdue, due today, upcoming, and reminders without inventing items', async () => {
  await createTestDatabase();
  await createTask({ title: 'Overdue report', priority: 'high', due_date: '2026-12-01' });
  await createTask({ title: 'Due today', due_date: TODAY });
  await createTask({ title: 'Next week deadline', due_date: '2026-12-09' });
  await createTask({ title: 'Far future', due_date: '2027-02-01' });
  await createTask({ title: 'Undated chore' });
  const done = await createTask({ title: 'Already done', due_date: TODAY });
  await setTaskStatus(done.id, 'completed');
  await createNotebookEntry({ entry_type: 'reminder', title: 'Call the bank', due_date: TODAY });
  await createNotebookEntry({ entry_type: 'note', title: 'Just a note', due_date: TODAY });
  const habit = await createHabit({ name: 'Exercise', frequency: 'daily' }, { today: '2026-12-01' });

  const digest = await gatherMorningDigest(TODAY, {
    calendar: { status: 'connected', events: [timed('Dentist', 9, 10)] },
  });
  assert.deepEqual(digest.overdue.map((task) => task.title), ['Overdue report']);
  assert.deepEqual(digest.dueToday.map((task) => task.title), ['Due today']);
  assert.deepEqual(digest.upcoming.map((task) => task.title), ['Next week deadline']);
  assert.deepEqual(digest.unfinished.map((task) => task.title), ['Undated chore']);
  assert.deepEqual(digest.reminders.map((entry) => entry.title), ['Call the bank']);
  assert.deepEqual(digest.calendar.events.map((event) => event.title), ['Dentist']);
  assert.deepEqual(digest.habits.scheduled.map((item) => item.name), ['Exercise']);
  assert.equal(digest.habits.scheduled[0].id, habit.id);
  assert.equal(digest.counts.pending, 5);

  const text = morningNotification(digest);
  assert.match(text.body, /1 calendar event/);
  assert.match(text.body, /1 due today, 1 overdue/);
  assert.match(text.body, /1 notebook reminder/);
  assert.doesNotMatch(text.body, /Far future/);
});

test('briefings state calendar problems plainly instead of guessing', () => {
  const base = { date: TODAY, pendingTasks: [] };
  const unavailable = morningNotification(buildMorningDigest({ ...base, calendar: { status: 'unavailable', events: [] } }));
  assert.match(unavailable.body, /could not be checked/);
  const disconnected = morningNotification(buildMorningDigest({ ...base, calendar: { status: 'not_connected', events: [] } }));
  assert.match(disconnected.body, /not connected/);
  const empty = morningNotification(buildMorningDigest({ ...base, calendar: { status: 'connected', events: [] } }));
  assert.match(empty.body, /no calendar events/);
  assert.match(empty.body, /nothing due or overdue/);
  assert.equal(morningNotification(buildMorningDigest(base), { characterStyle: false }).title, 'Morning briefing');
});

test('evening review reports completed and unfinished work, habits, focus, and tomorrow', async () => {
  await createTestDatabase();
  const finished = await createTask({ title: 'Finished today', due_date: TODAY });
  await setTaskStatus(finished.id, 'completed');
  await createTask({ title: 'Still open', due_date: TODAY });
  await createTask({ title: 'Long overdue', due_date: '2026-11-20' });
  await createTask({ title: 'Tomorrow task', due_date: '2026-12-05' });
  await createNotebookEntry({ entry_type: 'reminder', title: 'Tomorrow reminder', due_date: '2026-12-05' });
  const read = await createHabit({ name: 'Read', frequency: 'daily' }, { today: '2026-12-01' });
  await createHabit({ name: 'Exercise', frequency: 'daily' }, { today: '2026-12-01' });
  await setHabitCompletion(read.id, TODAY, true, { today: TODAY });
  const session = await startFocusSession({ minutes: 25 });
  await finalizeDueFocusSession(Date.parse(session.segment_started_at) + 30 * 60_000);

  // The review date is the real local day because completion timestamps are real.
  const realToday = new Date();
  const date = `${realToday.getFullYear()}-${String(realToday.getMonth() + 1).padStart(2, '0')}-${String(realToday.getDate()).padStart(2, '0')}`;
  const digest = await gatherEveningDigest(date, {
    calendar: { status: 'connected', events: [] },
    tomorrowCalendar: { status: 'connected', events: [] },
  });
  assert.deepEqual(digest.completedTasks.map((task) => task.title), ['Finished today']);
  assert.equal(digest.focus.sessions, 1);
  assert.equal(digest.focus.minutes, 25);
  assert.equal(digest.habits.total, 2);

  const handBuilt = buildEveningDigest({
    date: TODAY,
    calendar: { status: 'connected', events: [timed('Dentist', 9, 10)] },
    tomorrowCalendar: { status: 'connected', events: [] },
    completedToday: [{ id: 'a', title: 'Finished today' }],
    pendingTasks: [
      { id: 'b', title: 'Still open', due_date: TODAY, priority: 'normal', status: 'pending' },
      { id: 'c', title: 'Long overdue', due_date: '2026-11-20', priority: 'high', status: 'pending' },
      { id: 'd', title: 'Tomorrow task', due_date: '2026-12-05', priority: 'normal', status: 'pending' },
    ],
    scheduledHabits: [{ id: 'h1', name: 'Read', doneToday: true }, { id: 'h2', name: 'Exercise', doneToday: false }],
    tomorrowHabits: [{ id: 'h1', name: 'Read' }],
    focus: { sessions: 2, minutes: 75 },
    notebookDueTomorrow: [{ id: 'n', entry_type: 'reminder', title: 'Tomorrow reminder', due_date: '2026-12-05' }],
  });
  assert.deepEqual(handBuilt.unfinishedTasks.map((task) => task.title), ['Long overdue', 'Still open']);
  assert.deepEqual(handBuilt.tomorrowPreview.tasks.map((task) => task.title), ['Tomorrow task']);
  assert.equal(handBuilt.habits.completed, 1);
  assert.equal(handBuilt.calendarToday.events[0].title, 'Dentist');

  const text = eveningNotification(handBuilt);
  assert.match(text.body, /Completed 1 task; 2 unfinished/);
  assert.match(text.body, /Habits: 1 of 2 done/);
  assert.match(text.body, /Focus: 2 sessions, 75 min/);
  assert.match(text.body, /1 task due tomorrow/);
});

test('reviewing never reschedules tasks on its own', async () => {
  await createTestDatabase();
  const task = await createTask({ title: 'Unfinished', due_date: '2026-12-03' });
  await gatherEveningDigest('2026-12-04', { calendar: { status: 'not_connected', events: [] }, tomorrowCalendar: { status: 'not_connected', events: [] } });
  await buildNotificationPayload({
    briefingSettings: { morningEnabled: true, morningTime: '08:00', eveningEnabled: true, eveningTime: '20:30', reschedulePolicy: 'ask' },
    calendarFor: () => ({ status: 'not_connected', events: [] }),
    now: new Date(2026, 11, 4, 9, 0),
  });
  assert.equal((await getTask(task.id)).due_date, '2026-12-03');

  const review = await recordRescheduleDecision('2026-12-04', 'kept', 0);
  assert.equal(review.reschedule_decision, 'kept');
  assert.equal((await getTask(task.id)).due_date, '2026-12-03');
});

test('briefing settings persist, validate, and seed from the older daily-briefing reminder', async () => {
  await createTestDatabase();
  await setSetting('device.notifications', JSON.stringify({ enabled: true, dailyBriefing: true, briefingHour: 7 }));
  assert.deepEqual(await getBriefingSettings(), {
    morningEnabled: true,
    morningTime: '07:00',
    eveningEnabled: false,
    eveningTime: '20:30',
    reschedulePolicy: 'ask',
  });

  const saved = await saveBriefingSettings({
    morningEnabled: false,
    morningTime: '06:45',
    eveningEnabled: true,
    eveningTime: '21:15',
    reschedulePolicy: 'never',
  });
  assert.deepEqual(await getBriefingSettings(), saved);
  await assert.rejects(saveBriefingSettings({ ...saved, eveningTime: '25:00' }), /valid briefing and review times/);

  await createTestDatabase();
  const fresh = await getBriefingSettings();
  assert.equal(fresh.morningEnabled, false);
  assert.equal(fresh.eveningEnabled, false);
});

test('notification payload is built locally: independent toggles, accurate evening only when it is today', async () => {
  await createTestDatabase();
  await createTask({ title: 'Due today', due_date: TODAY });
  const habit = await createHabit({ name: 'Read', frequency: 'daily', reminder_time: '19:00' }, { today: '2026-12-01' });
  const calendarFor = () => ({ status: 'connected', events: [timed('Dentist', 9, 10)] });

  const morningOnly = await buildNotificationPayload({
    briefingSettings: { morningEnabled: true, morningTime: '08:00', eveningEnabled: false, eveningTime: '20:30', reschedulePolicy: 'ask' },
    calendarFor,
    now: new Date(2026, 11, 4, 6, 0),
  });
  assert.equal(morningOnly.morning.enabled, true);
  assert.equal(morningOnly.morning.forDate, TODAY);
  assert.match(morningOnly.morning.body, /1 calendar event/);
  assert.equal(morningOnly.evening.enabled, false);
  assert.equal(morningOnly.evening.body, '');
  assert.equal(morningOnly.habitReminders[0].id, habit.id);

  const lateEvening = await buildNotificationPayload({
    briefingSettings: { morningEnabled: false, morningTime: '08:00', eveningEnabled: true, eveningTime: '20:30', reschedulePolicy: 'ask' },
    calendarFor,
    now: new Date(2026, 11, 4, 22, 0),
  });
  assert.equal(lateEvening.evening.forDate, '2026-12-05');
  assert.equal(lateEvening.evening.body, '', 'tomorrow evening cannot be summarized yet');
});

test('AI commentary is cached by data fingerprint so unchanged days are not regenerated', async () => {
  await createTestDatabase();
  const digest = buildMorningDigest({ date: TODAY, pendingTasks: [] });
  const fingerprint = digestFingerprint({ digest, model: 'gpt-test' });
  await saveReviewCommentary(TODAY, 'evening', 'A calm day.', fingerprint);
  const stored = await getDailyReview(TODAY, 'evening');
  assert.equal(stored.ai_commentary, 'A calm day.');
  assert.equal(stored.fingerprint, fingerprint);
  assert.equal(digestFingerprint({ digest, model: 'gpt-test' }), fingerprint);
  assert.notEqual(
    digestFingerprint({ digest: buildMorningDigest({ date: TODAY, pendingTasks: [{ id: 'x', title: 'New', status: 'pending', priority: 'normal', due_date: TODAY }] }), model: 'gpt-test' }),
    fingerprint,
  );
});
