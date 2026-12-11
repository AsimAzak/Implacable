import { escapeHtml, icon } from '../components/icons.js';
import { getHabitMonth, getHabitOverview } from '../services/habits.js';
import { WEEKDAY_LABELS } from '../services/habitStats.js';
import { localDateString } from '../services/validation.js';

const FREQUENCY_LABELS = {
  daily: 'Every day',
  selected_days: 'Selected days',
  weekly: 'Days per week',
};

function scheduleText(habit) {
  if (habit.frequency === 'daily') {
    return 'Every day';
  }
  if (habit.frequency === 'weekly') {
    return `${habit.weekly_target} ${habit.weekly_target === 1 ? 'day' : 'days'} each week`;
  }
  return habit.weekdayList.map((day) => WEEKDAY_LABELS[day - 1]).join(' · ');
}

function percent(rate) {
  return rate === null ? '—' : `${Math.round(rate * 100)}%`;
}

function weekDots(week) {
  return `
    <div class="habit-week" aria-label="This week">
      ${week.days.map((day, index) => `
        <span class="habit-dot${day.done ? ' is-done' : ''}${day.scheduled ? ' is-scheduled' : ''}${day.future ? ' is-future' : ''}" title="${escapeHtml(day.date)}">
          <small>${WEEKDAY_LABELS[index].charAt(0)}</small>
        </span>
      `).join('')}
    </div>
  `;
}

function todayRow(item) {
  const { habit } = item;
  return `
    <li class="habit-today-row${item.doneToday ? ' is-done' : ''}">
      <button class="habit-check" type="button" data-habit-action="toggle-today" data-habit-id="${escapeHtml(habit.id)}" aria-pressed="${item.doneToday}" aria-label="${item.doneToday ? 'Mark not done' : 'Mark done'}: ${escapeHtml(habit.name)}">
        ${icon('habit', 22)}
      </button>
      <div>
        <strong>${escapeHtml(habit.name)}</strong>
        <small>${escapeHtml(habit.target ? `${habit.target} · ` : '')}${item.week.done}/${item.week.target || '—'} this week</small>
      </div>
    </li>
  `;
}

function habitCard(item, selectedId) {
  const { habit } = item;
  const selected = habit.id === selectedId;
  return `
    <article class="habit-card panel${habit.active ? '' : ' is-inactive'}">
      <div class="task-card-title-row">
        <h3>${escapeHtml(habit.name)}</h3>
        <span class="priority-pill">${habit.active ? escapeHtml(FREQUENCY_LABELS[habit.frequency]) : 'Paused'}</span>
      </div>
      ${habit.description ? `<p class="task-description">${escapeHtml(habit.description)}</p>` : ''}
      <p class="habit-schedule">${escapeHtml(scheduleText(habit))}${habit.target ? ` · ${escapeHtml(habit.target)}` : ''}${habit.reminder_time ? ` · reminder ${escapeHtml(habit.reminder_time)}` : ''}</p>
      ${weekDots(item.week)}
      <div class="habit-stats">
        <span><strong>${item.streaks.current}</strong> current streak</span>
        <span><strong>${item.streaks.best}</strong> best streak</span>
        <span><strong>${percent(item.consistency.rate)}</strong> last 30 days</span>
        <span><strong>${item.streaks.total}</strong> total logged</span>
      </div>
      <div class="task-card-actions">
        <button class="task-action${selected ? ' task-action--schedule' : ''}" type="button" data-habit-action="month" data-habit-id="${escapeHtml(habit.id)}">${selected ? 'Hide month' : 'Month'}</button>
        <button class="task-action" type="button" data-habit-action="edit" data-habit-id="${escapeHtml(habit.id)}">Edit</button>
        <button class="task-action" type="button" data-habit-action="${habit.active ? 'pause' : 'resume'}" data-habit-id="${escapeHtml(habit.id)}">${habit.active ? 'Pause' : 'Resume'}</button>
        <button class="task-action task-action--danger" type="button" data-habit-action="delete" data-habit-id="${escapeHtml(habit.id)}" aria-label="Delete ${escapeHtml(habit.name)}">Delete</button>
      </div>
    </article>
  `;
}

function monthPanel(item, month, today) {
  const overview = getHabitMonth(item.habit, item.completed, month.year, month.month, today);
  const label = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
    .format(new Date(month.year, month.month - 1, 1));
  return `
    <section class="habit-month panel" aria-label="Monthly overview for ${escapeHtml(item.habit.name)}">
      <div class="section-title-row">
        <div>
          <p class="eyebrow">MONTHLY OVERVIEW</p>
          <h2>${escapeHtml(item.habit.name)}</h2>
        </div>
        <div class="habit-month-nav">
          <button class="text-button" type="button" data-habit-action="month-prev" aria-label="Previous month">‹</button>
          <span>${escapeHtml(label)}</span>
          <button class="text-button" type="button" data-habit-action="month-next" aria-label="Next month">›</button>
        </div>
      </div>
      <div class="habit-month-grid" role="grid">
        ${WEEKDAY_LABELS.map((day) => `<span class="habit-month-head">${day.charAt(0)}</span>`).join('')}
        ${overview.cells.map((cell) => cell === null
          ? '<span class="habit-month-blank"></span>'
          : `<button type="button" class="habit-month-cell${cell.done ? ' is-done' : ''}${cell.scheduled ? ' is-scheduled' : ''}${cell.future ? ' is-future' : ''}" data-habit-action="toggle-date" data-habit-id="${escapeHtml(item.habit.id)}" data-habit-date="${cell.date}"${cell.future ? ' disabled' : ''} aria-pressed="${cell.done}" aria-label="${cell.date}${cell.done ? ', done' : ''}">${cell.day}</button>`).join('')}
      </div>
      <p class="ai-privacy-note">${overview.doneCount} logged this month${overview.scheduledCount ? ` · ${overview.scheduledCount} scheduled so far` : ''}. Tap a day to log or clear it; missed days are simply left blank.</p>
    </section>
  `;
}

function habitForm(habit) {
  const editing = Boolean(habit);
  const value = habit ?? {
    name: '',
    description: '',
    frequency: 'daily',
    weekdayList: [1, 2, 3, 4, 5],
    weekly_target: 3,
    target: '',
    reminder_time: '',
    active: true,
  };
  return `
    <form class="habit-form panel" id="habit-form" autocomplete="off">
      <div class="section-title-row">
        <div>
          <p class="eyebrow">${editing ? 'EDIT HABIT' : 'NEW HABIT'}</p>
          <h2>${editing ? 'Update this habit' : 'Build a routine'}</h2>
        </div>
        <button class="text-button" type="button" data-habit-action="cancel-form">Cancel</button>
      </div>
      <label class="form-field">
        <span>Name</span>
        <input name="name" type="text" maxlength="80" required placeholder="Study programming" value="${escapeHtml(value.name)}" />
      </label>
      <label class="form-field">
        <span>Description <small>Optional</small></span>
        <textarea name="description" rows="2" maxlength="500">${escapeHtml(value.description)}</textarea>
      </label>
      <label class="form-field">
        <span>Frequency</span>
        <select name="frequency" data-habit-frequency>
          ${Object.entries(FREQUENCY_LABELS).map(([key, label]) => `<option value="${key}"${value.frequency === key ? ' selected' : ''}>${label}</option>`).join('')}
        </select>
      </label>
      <fieldset class="habit-weekdays" data-habit-weekdays${value.frequency === 'selected_days' ? '' : ' hidden'}>
        <legend>Weekdays</legend>
        ${WEEKDAY_LABELS.map((label, index) => `
          <label class="habit-weekday"><input type="checkbox" name="weekdays" value="${index + 1}"${value.weekdayList.includes(index + 1) ? ' checked' : ''} /><span>${label}</span></label>
        `).join('')}
      </fieldset>
      <label class="form-field" data-habit-weekly${value.frequency === 'weekly' ? '' : ' hidden'}>
        <span>Days per week</span>
        <input name="weekly_target" type="number" min="1" max="7" value="${value.weekly_target ?? 3}" />
      </label>
      <div class="task-editor-row">
        <label class="form-field">
          <span>Target <small>Optional</small></span>
          <input name="target" type="text" maxlength="80" placeholder="30 minutes" value="${escapeHtml(value.target)}" />
        </label>
        <label class="form-field">
          <span>Reminder time <small>Optional</small></span>
          <input name="reminder_time" type="time" value="${escapeHtml(value.reminder_time ?? '')}" />
        </label>
      </div>
      <label class="ai-memory-toggle">
        <input name="active" type="checkbox"${value.active ? ' checked' : ''} />
        <span>Active</span>
      </label>
      <button class="primary-button" type="submit">${editing ? 'Save habit' : 'Create habit'}</button>
    </form>
  `;
}

export async function habitsPage({
  creating = false,
  editingHabit = null,
  selectedHabitId = '',
  month,
  message = '',
  messageType = 'success',
} = {}) {
  const today = localDateString();
  const overview = await getHabitOverview(today);
  const activeToday = overview.filter((item) => item.listedToday);
  const doneToday = activeToday.filter((item) => item.doneToday).length;
  const selected = overview.find((item) => item.habit.id === selectedHabitId);
  const monthState = month ?? { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };

  return `
    <section class="page habits-page" aria-labelledby="habits-title">
      <header class="page-heading">
        <a class="back-link" href="#more">${icon('back', 14)} More</a>
        <p class="eyebrow">STEADY PROGRESS</p>
        <h1 id="habits-title">Habits</h1>
        <p class="date-line">Quietly tracked on this device. Missed days never erase what you have done.</p>
      </header>

      ${message ? `<p class="screen-message screen-message--${messageType}" role="${messageType === 'error' ? 'alert' : 'status'}">${escapeHtml(message)}</p>` : ''}

      ${creating || editingHabit ? habitForm(editingHabit) : `
        <button class="primary-button habit-new" type="button" data-habit-action="new">+ New habit</button>
      `}

      <article class="habit-today panel">
        <div class="section-title-row">
          <div>
            <p class="eyebrow">TODAY</p>
            <h2>${activeToday.length ? `${doneToday} of ${activeToday.length} logged` : 'Nothing scheduled today'}</h2>
          </div>
          <span class="icon-tile">${icon('habit', 17)}</span>
        </div>
        ${activeToday.length
          ? `<ul class="habit-today-list">${activeToday.map(todayRow).join('')}</ul>`
          : `<p class="dashboard-empty">${overview.length ? 'No habit is scheduled for today.' : 'Create a habit to start a gentle routine.'}</p>`}
      </article>

      ${selected ? monthPanel(selected, monthState, today) : ''}

      <section class="habit-list" aria-label="All habits">
        ${overview.map((item) => habitCard(item, selectedHabitId)).join('')}
      </section>
    </section>
  `;
}
