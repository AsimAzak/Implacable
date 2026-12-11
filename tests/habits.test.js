import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDatabase } from './helpers/testDatabase.js';
import {
  createHabit,
  deleteHabit,
  getHabitOverview,
  getHabitSummaryForAI,
  listHabitsForDate,
  setHabitCompletion,
  toggleHabitCompletion,
  updateHabit,
} from '../src/services/habits.js';
import {
  consistency,
  habitReminderInstants,
  isScheduledOn,
  monthOverview,
  streaks,
  weeklyProgress,
  weekStart,
} from '../src/services/habitStats.js';

// 2026-12-04 is a Friday.
const TODAY = '2026-12-04';

const daily = (start) => ({ frequency: 'daily', weekdays: '', start_date: start, weekly_target: null });
const dates = (...values) => new Set(values);

test('habit creation records history and leaves missed days neutral', async () => {
  await createTestDatabase();
  const habit = await createHabit(
    { name: 'Study programming', frequency: 'daily', target: '30 minutes', reminder_time: '19:30' },
    { today: '2026-12-01' },
  );
  assert.equal(habit.start_date, '2026-12-01');
  assert.equal(habit.reminder_time, '19:30');

  await setHabitCompletion(habit.id, '2026-12-01', true, { today: TODAY });
  await setHabitCompletion(habit.id, '2026-12-03', true, { today: TODAY });
  await setHabitCompletion(habit.id, '2026-12-03', true, { today: TODAY });
  await assert.rejects(setHabitCompletion(habit.id, '2026-12-05', true, { today: TODAY }), /today or earlier/);

  const [overview] = await getHabitOverview(TODAY);
  assert.equal(overview.completed.size, 2);
  assert.equal(overview.streaks.total, 2);
  assert.equal(overview.streaks.best, 1);
  // Today is still open, so the streak that ended yesterday remains visible.
  assert.equal(overview.streaks.current, 1);
  assert.equal(overview.week.done, 2);
  assert.equal(overview.doneToday, false);

  assert.equal(await toggleHabitCompletion(habit.id, TODAY, { today: TODAY }), true);
  assert.equal(await toggleHabitCompletion(habit.id, TODAY, { today: TODAY }), false);
});

test('editing keeps history; deleting removes the habit and its completions', async () => {
  await createTestDatabase();
  const habit = await createHabit({ name: 'Read', frequency: 'daily' }, { today: '2026-12-01' });
  await setHabitCompletion(habit.id, '2026-12-02', true, { today: TODAY });
  const edited = await updateHabit(habit.id, { name: 'Read fiction', frequency: 'selected_days', weekdays: ['1', '3', '5'] });
  assert.equal(edited.name, 'Read fiction');
  assert.deepEqual(edited.weekdayList, [1, 3, 5]);
  assert.equal((await getHabitOverview(TODAY))[0].completed.size, 1);

  await assert.rejects(updateHabit(habit.id, { name: 'x', frequency: 'selected_days', weekdays: [] }), /at least one weekday/);
  await deleteHabit(habit.id);
  assert.deepEqual(await getHabitOverview(TODAY), []);
});

test('weekly progress, month overview, and consistency are calculated locally', () => {
  const habit = { ...daily('2026-12-01'), frequency: 'selected_days', weekdays: '1,3,5' };
  const completed = dates('2026-12-02', '2026-12-04'); // Wed and Fri
  assert.equal(weekStart(TODAY), '2026-11-30');

  const week = weeklyProgress(habit, completed, TODAY, TODAY);
  assert.equal(week.target, 2, 'Wed and Fri are scheduled; Mon predates the habit');
  assert.equal(week.done, 2);
  assert.deepEqual(week.days.map((day) => day.scheduled), [false, false, true, false, true, false, false]);

  const month = monthOverview(habit, completed, 2026, 12, TODAY);
  assert.equal(month.cells.filter(Boolean).length, 31);
  assert.equal(month.cells.filter((cell) => cell === null).length, 1, 'Dec 1 is a Tuesday');
  assert.equal(month.doneCount, 2);
  assert.equal(month.scheduledCount, 2, 'Dec 2 and Dec 4 are the scheduled days so far');

  // Dec 2 (done) and Dec 4 (done) → only days since the habit began count.
  const rate = consistency(habit, completed, TODAY);
  assert.deepEqual({ done: rate.done, expected: rate.expected }, { done: 2, expected: 2 });
  assert.equal(isScheduledOn(habit, '2026-11-30'), false, 'days before creation are never scheduled');
});

test('missed days never reset history or total progress', () => {
  const habit = daily('2026-11-01');
  const completed = dates('2026-11-01', '2026-11-02', '2026-11-03', '2026-11-10');
  const result = streaks(habit, completed, TODAY);
  assert.equal(result.best, 3);
  assert.equal(result.current, 0);
  assert.equal(result.total, 4);
  assert.equal(consistency(habit, completed, TODAY).done, 1, 'only the last 30 days are scored');

  const withToday = streaks(habit, dates(...completed, TODAY, '2026-12-03'), TODAY);
  assert.equal(withToday.current, 2);
});

test('weekly-target habits count days per week and consistency ignores an unfinished week', () => {
  const habit = { frequency: 'weekly', weekdays: '', weekly_target: 2, start_date: '2026-11-16' };
  const completed = dates('2026-11-17', '2026-11-19', '2026-11-24', '2026-12-01');
  const week = weeklyProgress(habit, completed, TODAY, TODAY);
  assert.deepEqual({ done: week.done, target: week.target }, { done: 1, target: 2 });
  const rate = consistency(habit, completed, TODAY);
  // Current week is not yet met so it is skipped; prior weeks: 2/2, 1/2, 0/2... only weeks since start.
  assert.ok(rate.rate !== null && rate.rate > 0 && rate.rate < 1);
  assert.equal(streaks(habit, completed, TODAY).current, 0);
});

test('habit reminder instants skip finished, unscheduled, and past occasions', () => {
  const habit = { id: 'h1', name: 'Read', active: true, reminder_time: '20:00', ...daily('2026-12-01') };
  const now = new Date(2026, 11, 4, 12, 0);
  const instants = habitReminderInstants([habit], new Map([['h1', dates('2026-12-05')]]), { now, today: TODAY, horizonDays: 4 });
  assert.deepEqual(instants.map((item) => item.date), ['2026-12-04', '2026-12-06', '2026-12-07']);
  assert.deepEqual(
    habitReminderInstants([{ ...habit, reminder_time: '08:00' }], new Map(), { now, today: TODAY, horizonDays: 2 }).map((item) => item.date),
    ['2026-12-05'],
  );
  assert.deepEqual(habitReminderInstants([{ ...habit, active: false }], new Map(), { now, today: TODAY }), []);
});

test('habit information is available to Impy and daily reviews without any AI call', async () => {
  await createTestDatabase();
  const habit = await createHabit({ name: 'Exercise', frequency: 'daily' }, { today: '2026-12-01' });
  await setHabitCompletion(habit.id, TODAY, true, { today: TODAY });
  const summary = await getHabitSummaryForAI(TODAY);
  assert.equal(summary[0].name, 'Exercise');
  assert.equal(summary[0].done_today, true);
  assert.equal(summary[0].this_week, '1/6');
  const forDate = await listHabitsForDate(TODAY);
  assert.deepEqual(forDate.map((item) => [item.name, item.doneToday]), [['Exercise', true]]);
});
