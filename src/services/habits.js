import { getDatabase } from '../database/database.js';
import {
  createId,
  localDateString,
  optionalText,
  requireText,
  validateDateOnly,
  ValidationError,
} from './validation.js';
import {
  consistency,
  isListedOn,
  isScheduledOn,
  monthOverview,
  parseWeekdays,
  streaks,
  weeklyProgress,
} from './habitStats.js';
import { addDays } from './dailyDigest.js';

export const HABIT_FREQUENCIES = ['daily', 'selected_days', 'weekly'];

const HABIT_INTENT = /\b(habits?|routines?|streaks?|consisten\w+|habit tracker)\b/i;

export function detectHabitIntent(message) {
  return HABIT_INTENT.test(String(message ?? ''));
}

export function normalizeHabitInput(input) {
  if (!input || typeof input !== 'object') {
    throw new ValidationError('Habit details are required.');
  }
  const frequency = input.frequency ?? 'daily';
  if (!HABIT_FREQUENCIES.includes(frequency)) {
    throw new ValidationError('Choose a valid habit frequency.');
  }
  const weekdays = parseWeekdays(input.weekdays);
  if (frequency === 'selected_days' && !weekdays.length) {
    throw new ValidationError('Choose at least one weekday for this habit.');
  }
  let weeklyTarget = null;
  if (frequency === 'weekly') {
    weeklyTarget = Number(input.weekly_target);
    if (!Number.isInteger(weeklyTarget) || weeklyTarget < 1 || weeklyTarget > 7) {
      throw new ValidationError('Choose a weekly target between 1 and 7 days.');
    }
  }
  const reminder = input.reminder_time ? String(input.reminder_time) : '';
  if (reminder && !/^([01]\d|2[0-3]):[0-5]\d$/.test(reminder)) {
    throw new ValidationError('Choose a valid reminder time.');
  }
  return {
    name: requireText(input.name, 'Habit name', 80),
    description: optionalText(input.description, 'Description', 500),
    frequency,
    weekdays: frequency === 'selected_days' ? weekdays.join(',') : '',
    weekly_target: weeklyTarget,
    target: optionalText(input.target, 'Target', 80),
    reminder_time: reminder || null,
    active: input.active === false || input.active === 0 || input.active === 'off' ? 0 : 1,
  };
}

function rowsFrom(result) {
  return result.values ?? [];
}

function presentHabit(row) {
  return {
    ...row,
    active: Number(row.active) === 1,
    weekdayList: parseWeekdays(row.weekdays),
  };
}

export async function listHabits({ activeOnly = false } = {}) {
  const result = await getDatabase().query(
    `SELECT * FROM habits ${activeOnly ? 'WHERE active = 1' : ''}
     ORDER BY active DESC, name COLLATE NOCASE ASC`,
  );
  return rowsFrom(result).map(presentHabit);
}

export async function getHabit(id) {
  const result = await getDatabase().query(
    'SELECT * FROM habits WHERE id = ?',
    [requireText(id, 'Habit ID', 80)],
  );
  const row = rowsFrom(result)[0];
  if (!row) {
    throw new Error('That habit no longer exists.');
  }
  return presentHabit(row);
}

export async function createHabit(input, { today = localDateString() } = {}) {
  const habit = normalizeHabitInput(input);
  const id = createId();
  const now = new Date().toISOString();
  await getDatabase().run(
    `INSERT INTO habits (
      id, name, description, frequency, weekdays, weekly_target, target,
      reminder_time, active, start_date, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id, habit.name, habit.description, habit.frequency, habit.weekdays, habit.weekly_target,
      habit.target, habit.reminder_time, habit.active, today, now, now,
    ],
  );
  return getHabit(id);
}

export async function updateHabit(id, input) {
  const current = await getHabit(id);
  const habit = normalizeHabitInput(input);
  await getDatabase().run(
    `UPDATE habits SET name = ?, description = ?, frequency = ?, weekdays = ?,
       weekly_target = ?, target = ?, reminder_time = ?, active = ?, updated_at = ?
     WHERE id = ?`,
    [
      habit.name, habit.description, habit.frequency, habit.weekdays, habit.weekly_target,
      habit.target, habit.reminder_time, habit.active, new Date().toISOString(), current.id,
    ],
  );
  return getHabit(current.id);
}

export async function setHabitActive(id, active) {
  const habit = await getHabit(id);
  await getDatabase().run(
    'UPDATE habits SET active = ?, updated_at = ? WHERE id = ?',
    [active ? 1 : 0, new Date().toISOString(), habit.id],
  );
  return getHabit(habit.id);
}

export async function deleteHabit(id) {
  const habit = await getHabit(id);
  await getDatabase().run('DELETE FROM habit_completions WHERE habit_id = ?', [habit.id]);
  await getDatabase().run('DELETE FROM habits WHERE id = ?', [habit.id]);
}

/** Completion dates for every habit as Map<habitId, Set<date>>. */
export async function getCompletionMap({ from, to } = {}) {
  const clauses = [];
  const values = [];
  if (from) {
    clauses.push('completed_date >= ?');
    values.push(validateDateOnly(from, 'Start date'));
  }
  if (to) {
    clauses.push('completed_date <= ?');
    values.push(validateDateOnly(to, 'End date'));
  }
  const result = await getDatabase().query(
    `SELECT habit_id, completed_date FROM habit_completions
     ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}`,
    values,
  );
  const map = new Map();
  for (const row of rowsFrom(result)) {
    if (!map.has(row.habit_id)) {
      map.set(row.habit_id, new Set());
    }
    map.get(row.habit_id).add(row.completed_date);
  }
  return map;
}

export async function setHabitCompletion(habitId, dateValue, done, { today = localDateString() } = {}) {
  const habit = await getHabit(habitId);
  const date = validateDateOnly(dateValue, 'Completion date');
  if (!date || date > today) {
    throw new ValidationError('Habits can only be logged for today or earlier.');
  }
  if (done) {
    await getDatabase().run(
      `INSERT INTO habit_completions (id, habit_id, completed_date, created_at)
       VALUES (?, ?, ?, ?) ON CONFLICT(habit_id, completed_date) DO NOTHING`,
      [createId(), habit.id, date, new Date().toISOString()],
    );
  } else {
    await getDatabase().run(
      'DELETE FROM habit_completions WHERE habit_id = ? AND completed_date = ?',
      [habit.id, date],
    );
  }
}

export async function toggleHabitCompletion(habitId, dateValue, options = {}) {
  const completions = await getCompletionMap({ from: dateValue, to: dateValue });
  const done = completions.get(habitId)?.has(dateValue) === true;
  await setHabitCompletion(habitId, dateValue, !done, options);
  return !done;
}

export async function getHabitOverview(today = localDateString()) {
  const [habits, completions] = await Promise.all([listHabits(), getCompletionMap()]);
  return habits.map((habit) => {
    const completed = completions.get(habit.id) ?? new Set();
    return {
      habit,
      completed,
      doneToday: completed.has(today),
      listedToday: habit.active && isListedOn(habit, today),
      week: weeklyProgress(habit, completed, today, today),
      consistency: consistency(habit, completed, today),
      streaks: streaks(habit, completed, today),
    };
  });
}

export function getHabitMonth(habit, completed, year, month, today) {
  return monthOverview(habit, completed, year, month, today);
}

/** Habits that apply on a date, for briefings and reviews (no AI, no network). */
export async function listHabitsForDate(dateValue, { completions } = {}) {
  const [habits, map] = await Promise.all([
    listHabits({ activeOnly: true }),
    completions ?? getCompletionMap({ from: addDays(dateValue, -7), to: dateValue }),
  ]);
  return habits
    .filter((habit) => isListedOn(habit, dateValue))
    .map((habit) => ({
      id: habit.id,
      name: habit.name,
      target: habit.target,
      reminder_time: habit.reminder_time,
      doneToday: map.get(habit.id)?.has(dateValue) === true,
    }));
}

/** Compact local facts that Implacable may mention when habits are discussed. */
export async function getHabitSummaryForAI(today = localDateString()) {
  const overview = await getHabitOverview(today);
  return overview
    .filter((item) => item.habit.active)
    .slice(0, 12)
    .map((item) => ({
      name: item.habit.name,
      schedule: item.habit.frequency === 'weekly'
        ? `${item.habit.weekly_target} days per week`
        : item.habit.frequency === 'daily'
          ? 'daily'
          : `weekdays ${item.habit.weekdayList.join(',')} (1=Mon)`,
      done_today: item.doneToday,
      this_week: `${item.week.done}/${item.week.target}`,
      current_streak: item.streaks.current,
      consistency_30_days: item.consistency.rate === null ? null : Math.round(item.consistency.rate * 100),
    }));
}
