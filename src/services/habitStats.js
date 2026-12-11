import { addDays } from './dailyDigest.js';

/** Pure habit calculations. Dates are local YYYY-MM-DD strings. Missed days are
 * simply days without a record: nothing here subtracts progress or zeroes history. */

export const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function isoWeekday(dateValue) {
  const [year, month, day] = dateValue.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

export function weekStart(dateValue) {
  return addDays(dateValue, 1 - isoWeekday(dateValue));
}

export function parseWeekdays(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(',');
  return [...new Set(list.map(Number).filter((day) => Number.isInteger(day) && day >= 1 && day <= 7))]
    .sort((a, b) => a - b);
}

/** A fixed day on which the habit is expected (daily and selected-day habits). */
export function isScheduledOn(habit, dateValue) {
  if (dateValue < habit.start_date) {
    return false;
  }
  if (habit.frequency === 'daily') {
    return true;
  }
  if (habit.frequency === 'selected_days') {
    return parseWeekdays(habit.weekdays).includes(isoWeekday(dateValue));
  }
  return false;
}

/** Whether the habit should be offered for logging on a date (weekly habits: any day). */
export function isListedOn(habit, dateValue) {
  return dateValue >= habit.start_date && (habit.frequency === 'weekly' || isScheduledOn(habit, dateValue));
}

function weekDates(dateValue) {
  const start = weekStart(dateValue);
  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

export function weeklyProgress(habit, completed, dateValue, today) {
  const days = weekDates(dateValue).map((date) => ({
    date,
    scheduled: isScheduledOn(habit, date),
    done: completed.has(date),
    future: date > today,
  }));
  const done = days.filter((day) => day.done).length;
  const target = habit.frequency === 'weekly'
    ? habit.weekly_target ?? 1
    : days.filter((day) => day.scheduled).length;
  return { days, done, target };
}

export function monthOverview(habit, completed, year, month, today) {
  const first = `${year}-${String(month).padStart(2, '0')}-01`;
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells = [];
  for (let blank = 1; blank < isoWeekday(first); blank += 1) {
    cells.push(null);
  }
  let doneCount = 0;
  let scheduledCount = 0;
  for (let day = 1; day <= length; day += 1) {
    const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const done = completed.has(date);
    const scheduled = isScheduledOn(habit, date);
    doneCount += done ? 1 : 0;
    scheduledCount += scheduled && date <= today ? 1 : 0;
    cells.push({ date, day, done, scheduled, future: date > today });
  }
  return { cells, doneCount, scheduledCount };
}

/** Share of scheduled days completed in the window. Today only counts once done,
 * because the day is not over yet; days before the habit existed never count. */
export function consistency(habit, completed, today, windowDays = 30) {
  if (habit.frequency === 'weekly') {
    const target = habit.weekly_target ?? 1;
    const currentWeek = weekStart(today);
    const ratios = [];
    for (let offset = 0; offset < 5; offset += 1) {
      const start = addDays(currentWeek, -7 * offset);
      const end = addDays(start, 6);
      if (end < habit.start_date) {
        break;
      }
      const done = weekDates(start).filter((date) => completed.has(date)).length;
      if (offset === 0 && done < target) {
        continue;
      }
      ratios.push(Math.min(done, target) / target);
    }
    return {
      rate: ratios.length ? ratios.reduce((sum, ratio) => sum + ratio, 0) / ratios.length : null,
      done: ratios.length,
      expected: ratios.length,
    };
  }

  let expected = 0;
  let done = 0;
  for (let offset = 0; offset < windowDays; offset += 1) {
    const date = addDays(today, -offset);
    if (date < habit.start_date) {
      break;
    }
    if (!isScheduledOn(habit, date)) {
      continue;
    }
    if (completed.has(date)) {
      done += 1;
      expected += 1;
    } else if (date < today) {
      expected += 1;
    }
  }
  return { rate: expected ? done / expected : null, done, expected };
}

/** Current and best streaks. A pending today never breaks a streak, and skipped
 * (unscheduled) days are neutral. The all-time total is always reported as well. */
export function streaks(habit, completed, today) {
  const total = completed.size;
  if (habit.frequency === 'weekly') {
    const target = habit.weekly_target ?? 1;
    const firstWeek = weekStart(habit.start_date);
    const currentWeek = weekStart(today);
    const met = (start) => weekDates(start).filter((date) => completed.has(date)).length >= target;
    let best = 0;
    let run = 0;
    for (let start = firstWeek; start <= currentWeek; start = addDays(start, 7)) {
      if (met(start)) {
        run += 1;
        best = Math.max(best, run);
      } else if (start < currentWeek) {
        run = 0;
      }
    }
    let current = 0;
    for (let start = currentWeek; start >= firstWeek; start = addDays(start, -7)) {
      if (met(start)) {
        current += 1;
      } else if (start !== currentWeek) {
        break;
      }
    }
    return { current, best, total };
  }

  let best = 0;
  let run = 0;
  for (let date = habit.start_date, guard = 0; date <= today && guard < 2000; date = addDays(date, 1), guard += 1) {
    if (!isScheduledOn(habit, date)) {
      continue;
    }
    if (completed.has(date)) {
      run += 1;
      best = Math.max(best, run);
    } else if (date < today) {
      run = 0;
    }
  }
  let current = 0;
  for (let date = today, guard = 0; date >= habit.start_date && guard < 2000; date = addDays(date, -1), guard += 1) {
    if (!isScheduledOn(habit, date)) {
      continue;
    }
    if (completed.has(date)) {
      current += 1;
    } else if (date !== today) {
      break;
    }
  }
  return { current, best, total };
}

/** Upcoming reminder instants (epoch ms) for Android to schedule. */
export function habitReminderInstants(habits, completionsByHabit, { now = new Date(), today, horizonDays = 14 } = {}) {
  const result = [];
  for (const habit of habits) {
    if (!habit.active || !/^\d{2}:\d{2}$/.test(habit.reminder_time ?? '')) {
      continue;
    }
    const completed = completionsByHabit.get(habit.id) ?? new Set();
    const [hour, minute] = habit.reminder_time.split(':').map(Number);
    for (let offset = 0; offset < horizonDays; offset += 1) {
      const date = addDays(today, offset);
      if (!isListedOn(habit, date) || completed.has(date)) {
        continue;
      }
      if (habit.frequency === 'weekly') {
        const done = weekDates(date).filter((day) => completed.has(day)).length;
        if (done >= (habit.weekly_target ?? 1)) {
          continue;
        }
      }
      const [year, month, day] = date.split('-').map(Number);
      const atMs = new Date(year, month - 1, day, hour, minute).getTime();
      if (atMs > now.getTime()) {
        result.push({ id: habit.id, name: habit.name, date, atMs });
      }
    }
  }
  return result;
}
