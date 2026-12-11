import { getCalendarStatus, listCalendarEvents } from './calendar.js';
import { listTasks, listTasksCompletedOn } from './tasks.js';
import { listDueNotebookEntries, listPinnedReminders } from './notebook.js';
import { getCompletionMap, listHabits, listHabitsForDate } from './habits.js';
import { getFocusTotalsForDate } from './focus.js';
import {
  addDays,
  buildEveningDigest,
  buildMorningDigest,
  eveningNotification,
  morningNotification,
} from './dailyDigest.js';
import { habitReminderInstants } from './habitStats.js';
import { localDateString } from './validation.js';

/** Live calendar read (Google Calendar is never copied into SQLite). */
export async function loadCalendarForDate(dateValue) {
  try {
    const connection = await getCalendarStatus();
    if (!connection.connected) {
      return { status: 'not_connected', events: [] };
    }
    return { status: 'connected', events: await listCalendarEvents(dateValue, 'day') };
  } catch {
    return { status: 'unavailable', events: [] };
  }
}

export async function gatherMorningDigest(date = localDateString(), { calendar } = {}) {
  const [pendingTasks, notebookDue, pinnedReminders, scheduledHabits, calendarSection] = await Promise.all([
    listTasks({ status: 'pending', sort: 'due' }),
    listDueNotebookEntries(date),
    listPinnedReminders(),
    listHabitsForDate(date),
    calendar ?? loadCalendarForDate(date),
  ]);
  return buildMorningDigest({
    date,
    calendar: calendarSection,
    pendingTasks,
    notebookDue,
    pinnedReminders,
    scheduledHabits,
  });
}

export async function gatherEveningDigest(date = localDateString(), { calendar, tomorrowCalendar } = {}) {
  const tomorrow = addDays(date, 1);
  const [
    pendingTasks, completedToday, scheduledHabits, tomorrowHabits, focus, notebookDue,
    calendarSection, tomorrowSection,
  ] = await Promise.all([
    listTasks({ status: 'pending', sort: 'due' }),
    listTasksCompletedOn(date),
    listHabitsForDate(date),
    listHabitsForDate(tomorrow),
    getFocusTotalsForDate(date),
    listDueNotebookEntries(tomorrow),
    calendar ?? loadCalendarForDate(date),
    tomorrowCalendar ?? loadCalendarForDate(tomorrow),
  ]);
  return buildEveningDigest({
    date,
    calendar: calendarSection,
    tomorrowCalendar: tomorrowSection,
    completedToday,
    pendingTasks,
    scheduledHabits,
    tomorrowHabits,
    focus,
    notebookDueTomorrow: notebookDue.filter((entry) => entry.due_date === tomorrow),
  });
}

function nextOccurrence(timeValue, now) {
  const [hour, minute] = timeValue.split(':').map(Number);
  const today = localDateString(now);
  const [year, month, day] = today.split('-').map(Number);
  const todayAt = new Date(year, month - 1, day, hour, minute);
  return todayAt.getTime() > now.getTime()
    ? { date: today, atMs: todayAt.getTime() }
    : { date: addDays(today, 1), atMs: new Date(year, month - 1, day + 1, hour, minute).getTime() };
}

/** Everything Android needs to post briefing, review, and habit notifications
 * without opening the app. `calendarFor(date)` supplies cached calendar data only. */
export async function buildNotificationPayload({
  briefingSettings,
  characterStyle = true,
  calendarFor,
  now = new Date(),
}) {
  const today = localDateString(now);
  const payload = {
    morning: { enabled: briefingSettings.morningEnabled, time: briefingSettings.morningTime, forDate: '', title: '', body: '' },
    evening: { enabled: briefingSettings.eveningEnabled, time: briefingSettings.eveningTime, forDate: '', title: '', body: '' },
    habitReminders: [],
  };

  if (briefingSettings.morningEnabled) {
    const next = nextOccurrence(briefingSettings.morningTime, now);
    const digest = await gatherMorningDigest(next.date, { calendar: calendarFor(next.date) });
    const text = morningNotification(digest, { characterStyle });
    payload.morning = { ...payload.morning, forDate: next.date, ...text };
  }

  if (briefingSettings.eveningEnabled) {
    const next = nextOccurrence(briefingSettings.eveningTime, now);
    payload.evening.forDate = next.date;
    // A future evening cannot be summarized yet; Android shows a neutral prompt instead.
    if (next.date === today) {
      const digest = await gatherEveningDigest(next.date, {
        calendar: calendarFor(next.date),
        tomorrowCalendar: calendarFor(addDays(next.date, 1)),
      });
      payload.evening = { ...payload.evening, ...eveningNotification(digest, { characterStyle }) };
    }
  }

  const [habits, completions] = await Promise.all([listHabits(), getCompletionMap()]);
  payload.habitReminders = habitReminderInstants(habits, completions, { now, today }).slice(0, 40);
  return payload;
}
