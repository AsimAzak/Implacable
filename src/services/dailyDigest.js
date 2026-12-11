/** Pure builders for the morning briefing and evening review. They only reorganize
 * data that the caller read from SQLite and Google Calendar; nothing is invented. */

export function addDays(dateValue, days) {
  const [year, month, day] = dateValue.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

function localDayBounds(dateValue) {
  const [year, month, day] = dateValue.split('-').map(Number);
  return {
    start: new Date(year, month - 1, day),
    end: new Date(year, month - 1, day + 1),
  };
}

function eventBoundary(event, key) {
  const value = event?.[key];
  if (value?.date) {
    const [year, month, day] = value.date.split('-').map(Number);
    return new Date(year, month - 1, day);
  }
  const parsed = new Date(value?.dateTime);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function eventOccursOnDate(event, dateValue) {
  const start = eventBoundary(event, 'start');
  const end = eventBoundary(event, 'end');
  if (!start || !end) {
    return false;
  }
  const { start: dayStart, end: dayEnd } = localDayBounds(dateValue);
  return start < dayEnd && end > dayStart;
}

function formatClock(date) {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
}

export function describeEvent(event) {
  const start = eventBoundary(event, 'start');
  const end = eventBoundary(event, 'end');
  const allDay = Boolean(event?.start?.date);
  return {
    title: String(event?.summary || 'Untitled event').slice(0, 120),
    time: allDay || !start || !end ? 'All day' : `${formatClock(start)}–${formatClock(end)}`,
    allDay,
    sortKey: start ? start.getTime() : 0,
    endsAt: end ? end.getTime() : 0,
  };
}

export function eventsForDate(events, dateValue) {
  return (events ?? [])
    .filter((event) => event.status !== 'cancelled' && eventOccursOnDate(event, dateValue))
    .map(describeEvent)
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.sortKey - b.sortKey)
    .map(({ title, time, allDay }) => ({ title, time, allDay }));
}

const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };

const byPriorityThenDate = (a, b) =>
  (a.due_date ?? '9999-12-31').localeCompare(b.due_date ?? '9999-12-31') ||
  (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2) ||
  String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));

const briefTask = (task) => ({
  id: task.id,
  title: task.title,
  priority: task.priority,
  due_date: task.due_date ?? null,
});

const briefReminder = (entry) => ({
  id: entry.id,
  type: entry.entry_type,
  title: entry.title,
  due_date: entry.due_date ?? null,
  pinned: Boolean(entry.pinned),
});

function calendarSection(status, events, dateValue) {
  if (status !== 'connected') {
    return { status, events: [] };
  }
  return { status, events: eventsForDate(events, dateValue) };
}

function habitItems(habits) {
  return habits.map((item) => ({
    id: item.id,
    name: item.name,
    target: item.target || '',
    reminder_time: item.reminder_time || '',
    done: Boolean(item.doneToday),
  }));
}

export function buildMorningDigest({
  date,
  calendar = { status: 'not_connected', events: [] },
  pendingTasks = [],
  notebookDue = [],
  pinnedReminders = [],
  scheduledHabits = [],
  upcomingDays = 7,
}) {
  const horizon = addDays(date, upcomingDays);
  const open = pendingTasks.filter((task) => task.status !== 'completed');
  const overdue = open.filter((task) => task.due_date && task.due_date < date).sort(byPriorityThenDate);
  const dueToday = open.filter((task) => task.due_date === date).sort(byPriorityThenDate);
  const upcoming = open
    .filter((task) => task.due_date && task.due_date > date && task.due_date <= horizon)
    .sort(byPriorityThenDate);
  const unfinished = open
    .filter((task) =>
      !task.due_date ||
      (task.due_date > horizon && (task.priority === 'high' || task.priority === 'urgent')),
    )
    .sort(byPriorityThenDate);

  const seen = new Set();
  const reminders = [...notebookDue, ...pinnedReminders]
    .filter((entry) => (seen.has(entry.id) ? false : seen.add(entry.id)))
    .map(briefReminder);

  return {
    kind: 'morning',
    date,
    calendar: calendarSection(calendar.status, calendar.events, date),
    overdue: overdue.slice(0, 10).map(briefTask),
    dueToday: dueToday.slice(0, 10).map(briefTask),
    upcoming: upcoming.slice(0, 5).map(briefTask),
    unfinished: unfinished.slice(0, 5).map(briefTask),
    reminders: reminders.slice(0, 6),
    habits: { scheduled: habitItems(scheduledHabits) },
    counts: {
      overdue: overdue.length,
      dueToday: dueToday.length,
      pending: open.length,
    },
  };
}

export function buildEveningDigest({
  date,
  calendar = { status: 'not_connected', events: [] },
  tomorrowCalendar = { status: 'not_connected', events: [] },
  completedToday = [],
  pendingTasks = [],
  scheduledHabits = [],
  tomorrowHabits = [],
  focus = { sessions: 0, minutes: 0 },
  notebookDueTomorrow = [],
}) {
  const tomorrow = addDays(date, 1);
  const open = pendingTasks.filter((task) => task.status !== 'completed');
  const unfinishedToday = open
    .filter((task) => task.due_date && task.due_date <= date)
    .sort(byPriorityThenDate);
  const tomorrowTasks = open.filter((task) => task.due_date === tomorrow).sort(byPriorityThenDate);
  const doneHabits = scheduledHabits.filter((item) => item.doneToday).length;

  return {
    kind: 'evening',
    date,
    tomorrow,
    completedTasks: completedToday.map((task) => ({ id: task.id, title: task.title })),
    unfinishedTasks: unfinishedToday.slice(0, 15).map(briefTask),
    calendarToday: calendarSection(calendar.status, calendar.events, date),
    habits: {
      scheduled: habitItems(scheduledHabits),
      completed: doneHabits,
      total: scheduledHabits.length,
    },
    focus: { sessions: focus.sessions, minutes: focus.minutes },
    tomorrowPreview: {
      calendar: calendarSection(tomorrowCalendar.status, tomorrowCalendar.events, tomorrow),
      tasks: tomorrowTasks.slice(0, 8).map(briefTask),
      reminders: notebookDueTomorrow.slice(0, 5).map(briefReminder),
      habits: habitItems(tomorrowHabits).map(({ id, name }) => ({ id, name })),
    },
    counts: {
      completed: completedToday.length,
      unfinished: unfinishedToday.length,
    },
  };
}

function plural(count, singular, pluralForm = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function stableIndex(seed, length) {
  let hash = 0;
  for (const character of String(seed)) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return hash % length;
}

const MORNING_INTROS = {
  calm: [
    'A quiet morning, Commander. Nothing presses on you yet, so choose what deserves your attention.',
    'The day is mercifully uncluttered. Take your tea slowly and decide how to spend it.',
  ],
  busy: [
    'Good morning, Commander. The day has a few demands, but nothing we cannot meet in order.',
    'There is a full course ahead today. One thing at a time, and it will go well enough.',
  ],
  overdue: [
    'Good morning, Commander. A few matters have waited past their time, so let us deal with them first.',
    'Some things slipped past their date. No drama over it; shall we begin with those?',
  ],
};

const EVENING_INTROS = {
  productive: [
    'You accomplished something today, Commander. Let me set it down properly before the evening slips away.',
    'A respectable day. Here is how it went.',
  ],
  quiet: [
    'Not every day is a campaign, Commander. Here is where things stand.',
    'The day is nearly done. Here is the honest account of it.',
  ],
};

export function morningIntro(digest) {
  const pool = digest.counts.overdue > 0
    ? MORNING_INTROS.overdue
    : digest.counts.dueToday + digest.calendar.events.length + digest.reminders.length > 0
      ? MORNING_INTROS.busy
      : MORNING_INTROS.calm;
  return pool[stableIndex(digest.date, pool.length)];
}

export function eveningIntro(digest) {
  const pool = digest.counts.completed > 0 || digest.focus.minutes > 0 || digest.habits.completed > 0
    ? EVENING_INTROS.productive
    : EVENING_INTROS.quiet;
  return pool[stableIndex(digest.date, pool.length)];
}

function calendarSentence(section, label) {
  if (section.status === 'connected') {
    const count = section.events.length;
    if (!count) {
      return `${label}: no calendar events.`;
    }
    const first = section.events.find((event) => !event.allDay) ?? section.events[0];
    return `${label}: ${plural(count, 'calendar event')}${first ? ` (${first.allDay ? '' : `${first.time.split('–')[0]} `}${first.title})` : ''}.`;
  }
  if (section.status === 'unavailable') {
    return `${label}: the calendar could not be checked.`;
  }
  return `${label}: Google Calendar is not connected.`;
}

/** Compact notification text built purely from the digest. */
export function morningNotification(digest, { characterStyle = true } = {}) {
  const parts = [calendarSentence(digest.calendar, 'Today')];
  const taskBits = [];
  if (digest.counts.dueToday) taskBits.push(`${digest.counts.dueToday} due today`);
  if (digest.counts.overdue) taskBits.push(`${digest.counts.overdue} overdue`);
  parts.push(taskBits.length ? `Tasks: ${taskBits.join(', ')}.` : 'Tasks: nothing due or overdue.');
  if (digest.reminders.length) parts.push(`${plural(digest.reminders.length, 'notebook reminder')}.`);
  if (digest.habits.scheduled.length) parts.push(`${plural(digest.habits.scheduled.length, 'habit')} scheduled.`);
  return {
    title: characterStyle ? 'Your morning briefing, Commander' : 'Morning briefing',
    body: `${characterStyle ? `${morningIntro(digest)} ` : ''}${parts.join(' ')}`.slice(0, 900),
  };
}

export function eveningNotification(digest, { characterStyle = true } = {}) {
  const parts = [
    `Completed ${plural(digest.counts.completed, 'task')}; ${digest.counts.unfinished} unfinished.`,
  ];
  if (digest.habits.total) parts.push(`Habits: ${digest.habits.completed} of ${digest.habits.total} done.`);
  if (digest.focus.sessions) parts.push(`Focus: ${plural(digest.focus.sessions, 'session')}, ${digest.focus.minutes} min.`);
  parts.push(calendarSentence(digest.tomorrowPreview.calendar, 'Tomorrow'));
  if (digest.tomorrowPreview.tasks.length) parts.push(`${plural(digest.tomorrowPreview.tasks.length, 'task')} due tomorrow.`);
  return {
    title: characterStyle ? 'Your evening review, Commander' : 'Evening review',
    body: `${characterStyle ? `${eveningIntro(digest)} ` : ''}${parts.join(' ')}`.slice(0, 900),
  };
}

/** Small stable hash used to avoid regenerating commentary for unchanged data. */
export function digestFingerprint(digest) {
  const text = JSON.stringify(digest);
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
}
