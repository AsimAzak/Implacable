import { escapeHtml, icon } from '../components/icons.js';
import { gatherEveningDigest, gatherMorningDigest } from '../services/digestData.js';
import { addDays, eveningIntro, morningIntro } from '../services/dailyDigest.js';
import { getDailyReview } from '../services/reviews.js';
import { localDateString } from '../services/validation.js';

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
    .format(new Date(`${value}T00:00:00`));
}

function itemList(items, render, emptyText) {
  return items.length
    ? `<ul class="dashboard-task-list review-list">${items.map(render).join('')}</ul>`
    : `<p class="dashboard-empty">${escapeHtml(emptyText)}</p>`;
}

function block(eyebrow, title, body) {
  return `
    <article class="dashboard-list-card panel review-block">
      <div class="section-title-row">
        <div>
          <p class="eyebrow">${escapeHtml(eyebrow)}</p>
          <h2>${escapeHtml(title)}</h2>
        </div>
      </div>
      ${body}
    </article>
  `;
}

const taskRow = (task) => `
  <li>
    <span class="dashboard-task-priority priority-${escapeHtml(task.priority)}"></span>
    <span class="dashboard-task-title">${escapeHtml(task.title)}</span>
    ${task.due_date ? `<time datetime="${escapeHtml(task.due_date)}">${escapeHtml(formatDate(task.due_date))}</time>` : ''}
  </li>
`;

const reminderRow = (entry) => `
  <li>
    <span class="dashboard-task-priority"></span>
    <span class="dashboard-task-title">${escapeHtml(entry.title)}</span>
    ${entry.due_date ? `<time datetime="${escapeHtml(entry.due_date)}">${escapeHtml(formatDate(entry.due_date))}</time>` : ''}
  </li>
`;

const eventRow = (event) => `
  <li>
    <span class="dashboard-task-priority priority-low"></span>
    <span class="dashboard-task-title">${escapeHtml(event.title)}</span>
    <time>${escapeHtml(event.time)}</time>
  </li>
`;

function calendarBlock(eyebrow, title, section) {
  if (section.status === 'not_connected') {
    return block(eyebrow, title, '<p class="dashboard-empty">Google Calendar is not connected, so no events can be shown.</p>');
  }
  if (section.status === 'unavailable') {
    return block(eyebrow, title, '<p class="dashboard-empty">The calendar could not be checked just now.</p>');
  }
  return block(eyebrow, title, itemList(section.events, eventRow, 'No calendar events.'));
}

function habitRows(habits) {
  return itemList(
    habits,
    (habit) => `
      <li>
        <span class="dashboard-task-priority ${habit.done ? 'priority-low' : ''}"></span>
        <span class="dashboard-task-title">${escapeHtml(habit.name)}${habit.target ? ` · ${escapeHtml(habit.target)}` : ''}</span>
        <time>${habit.done ? 'Done' : habit.reminder_time ? escapeHtml(habit.reminder_time) : ''}</time>
      </li>`,
    'No habits scheduled.',
  );
}

function aiNote({ text, available, action, label, status }) {
  if (text) {
    return `
      <article class="briefing-card panel">
        <div class="section-title-row">
          <div class="title-with-icon">
            <span class="icon-tile">${icon('sparkle', 17)}</span>
            <div><p class="eyebrow">IMPY'S NOTE</p><h2>In her own words</h2></div>
          </div>
        </div>
        <p class="briefing-copy review-ai-copy">${escapeHtml(text)}</p>
      </article>
    `;
  }
  if (!available) {
    return '';
  }
  return `
    <article class="panel review-ai-prompt">
      <p class="ai-privacy-note">${status === 'loading' ? 'Impy is preparing her note…' : 'Optional: Impy can add a short personal note. It uses one AI request and is reused until your data changes.'}</p>
      <button class="secondary-button" type="button" data-review-action="${action}"${status === 'loading' ? ' disabled' : ''}>${escapeHtml(label)}</button>
    </article>
  `;
}

async function morningTab({ aiText, aiAvailable, aiStatus }) {
  const digest = await gatherMorningDigest(localDateString());
  const upcomingEmpty = 'No deadlines in the next week.';
  return `
    <article class="panel review-intro">
      <p class="eyebrow">GOOD MORNING</p>
      <p class="review-intro-copy">${escapeHtml(morningIntro(digest))}</p>
    </article>
    ${aiNote({ text: aiText, available: aiAvailable, action: 'morning-note', label: 'Ask Impy for her briefing', status: aiStatus })}
    ${calendarBlock('TODAY', 'Calendar', digest.calendar)}
    ${block('OVERDUE', `${digest.counts.overdue} to review`, itemList(digest.overdue, taskRow, 'Nothing overdue.'))}
    ${block('DUE TODAY', `${digest.counts.dueToday} ${digest.counts.dueToday === 1 ? 'task' : 'tasks'}`, itemList(digest.dueToday, taskRow, 'No tasks are due today.'))}
    ${block('COMING UP', 'Deadlines this week', itemList(digest.upcoming, taskRow, upcomingEmpty))}
    ${digest.unfinished.length ? block('STILL OPEN', 'Other unfinished tasks', itemList(digest.unfinished, taskRow, '')) : ''}
    ${block('REMINDERS', 'From your notebook', itemList(digest.reminders, reminderRow, 'No notebook reminders are due.'))}
    ${block('HABITS', 'Scheduled today', habitRows(digest.habits.scheduled))}
  `;
}

async function eveningTab({ aiText, aiAvailable, aiStatus, reschedulePolicy, rescheduleDate }) {
  const today = localDateString();
  const digest = await gatherEveningDigest(today);
  const review = await getDailyReview(today, 'evening');
  const tomorrow = addDays(today, 1);
  const decision = review?.reschedule_decision ?? 'none';

  const reschedule = digest.unfinishedTasks.length
    ? reschedulePolicy === 'never'
      ? '<p class="ai-privacy-note">Rescheduling is turned off in Briefing settings. Nothing will be moved.</p>'
      : `
        <form id="reschedule-form" class="reschedule-form">
          <p class="ai-privacy-note">Nothing moves unless you choose it. Select tasks to give a new due date; calendar events are never changed here.</p>
          ${digest.unfinishedTasks.map((task) => `
            <label class="ai-memory-toggle reschedule-row">
              <input type="checkbox" name="task_ids" value="${escapeHtml(task.id)}" />
              <span>${escapeHtml(task.title)}<small> · due ${escapeHtml(formatDate(task.due_date))}</small></span>
            </label>
          `).join('')}
          <label class="form-field">
            <span>New due date</span>
            <input name="new_date" type="date" min="${tomorrow}" value="${escapeHtml(rescheduleDate || tomorrow)}" required />
          </label>
          <div class="ai-settings-actions">
            <button class="primary-button" type="submit">Reschedule selected</button>
            <button class="secondary-button" type="button" data-review-action="keep-tasks">Keep them as they are</button>
          </div>
          ${decision === 'rescheduled' ? `<p class="screen-message screen-message--success">Earlier today you rescheduled ${review.rescheduled_count} ${review.rescheduled_count === 1 ? 'task' : 'tasks'}.</p>` : ''}
          ${decision === 'kept' ? '<p class="ai-privacy-note">You chose to keep the unfinished tasks unchanged.</p>' : ''}
        </form>
      `
    : '';

  return `
    <article class="panel review-intro">
      <p class="eyebrow">THE DAY IN REVIEW</p>
      <p class="review-intro-copy">${escapeHtml(eveningIntro(digest))}</p>
    </article>
    <div class="usage-grid review-summary">
      <span>Tasks completed <strong>${digest.counts.completed}</strong></span>
      <span>Still open <strong>${digest.counts.unfinished}</strong></span>
      <span>Habits <strong>${digest.habits.total ? `${digest.habits.completed}/${digest.habits.total}` : '—'}</strong></span>
      <span>Focus sessions <strong>${digest.focus.sessions} · ${digest.focus.minutes} min</strong></span>
    </div>
    ${aiNote({ text: aiText, available: aiAvailable, action: 'evening-note', label: 'Ask Impy for her thoughts', status: aiStatus })}
    ${block('DONE', 'Completed today', itemList(digest.completedTasks, (task) => `<li><span class="dashboard-task-priority priority-low"></span><span class="dashboard-task-title">${escapeHtml(task.title)}</span></li>`, 'No tasks were completed today.'))}
    ${block('UNFINISHED', 'Tasks still open', itemList(digest.unfinishedTasks, taskRow, 'Nothing is outstanding.') + reschedule)}
    ${calendarBlock('TODAY', 'Calendar activities', digest.calendarToday)}
    ${block('HABITS', 'Today’s habits', habitRows(digest.habits.scheduled))}
    ${calendarBlock('TOMORROW', 'Calendar', digest.tomorrowPreview.calendar)}
    ${block('TOMORROW', 'Tasks and reminders', itemList(
      [...digest.tomorrowPreview.tasks, ...digest.tomorrowPreview.reminders.map((entry) => ({ ...entry, priority: 'normal' }))],
      taskRow,
      'Nothing is due tomorrow.',
    ))}
  `;
}

function settingsTab({ settings, status, message, messageType }) {
  const permission = !status.supported
    ? 'Briefing notifications are available in the Android app.'
    : !status.notificationsGranted
      ? 'Android notification permission has not been granted yet; saving will ask for it.'
      : !status.notificationsEnabled
        ? 'Notifications are disabled for Shipfu in Android settings.'
        : 'Android notifications are allowed.';
  return `
    <section class="settings-group panel" id="settings-briefing" aria-labelledby="settings-briefing-title">
      <header class="settings-group-heading">
        <span class="settings-group-icon" aria-hidden="true">${icon('clock', 18)}</span>
        <div>
          <p class="eyebrow">BRIEFING & REVIEW</p>
          <h2 id="settings-briefing-title">When Impy checks in</h2>
        </div>
      </header>
      <form class="settings-group-content" id="briefing-settings-form">
        <div class="review-setting-row">
          <label class="ai-memory-toggle"><input name="morning_enabled" type="checkbox"${settings.morningEnabled ? ' checked' : ''} /><span>${icon('sun', 14)} Morning briefing notification</span></label>
          <label class="form-field"><span>Time</span><input name="morning_time" type="time" value="${escapeHtml(settings.morningTime)}" required /></label>
        </div>
        <div class="review-setting-row">
          <label class="ai-memory-toggle"><input name="evening_enabled" type="checkbox"${settings.eveningEnabled ? ' checked' : ''} /><span>${icon('moon', 14)} Evening review notification</span></label>
          <label class="form-field"><span>Time</span><input name="evening_time" type="time" value="${escapeHtml(settings.eveningTime)}" required /></label>
        </div>
        <label class="form-field">
          <span>Unfinished tasks in the evening review</span>
          <select name="reschedule_policy">
            <option value="ask"${settings.reschedulePolicy === 'ask' ? ' selected' : ''}>Let me choose what to reschedule</option>
            <option value="never"${settings.reschedulePolicy === 'never' ? ' selected' : ''}>Never offer rescheduling</option>
          </select>
        </label>
        <p class="ai-privacy-note">${escapeHtml(permission)} Each notification is built on your device from your tasks, notebook, habits, focus sessions, and the last Google Calendar data Shipfu fetched; no AI request is made for it. Tasks are never rescheduled automatically.</p>
        <div class="ai-settings-actions">
          <button class="primary-button" type="submit">Save briefing settings</button>
        </div>
        ${message ? `<p class="screen-message screen-message--${messageType}" role="${messageType === 'error' ? 'alert' : 'status'}">${escapeHtml(message)}</p>` : ''}
      </form>
    </section>
  `;
}

export async function reviewPage({
  tab = 'morning',
  briefingSettings,
  deviceFeatureStatus,
  aiAvailable = false,
  morningText = '',
  eveningText = '',
  aiStatus = 'idle',
  rescheduleDate = '',
  message = '',
  messageType = 'success',
} = {}) {
  const tabs = [
    ['morning', 'Morning'],
    ['evening', 'Evening'],
    ['settings', 'Settings'],
  ];
  let body;
  if (tab === 'evening') {
    body = await eveningTab({
      aiText: eveningText,
      aiAvailable,
      aiStatus,
      reschedulePolicy: briefingSettings.reschedulePolicy,
      rescheduleDate,
    });
  } else if (tab === 'settings') {
    body = settingsTab({ settings: briefingSettings, status: deviceFeatureStatus, message, messageType });
  } else {
    body = await morningTab({ aiText: morningText, aiAvailable, aiStatus });
  }

  return `
    <section class="page review-page" aria-labelledby="review-title">
      <header class="page-heading">
        <a class="back-link" href="#more">${icon('back', 14)} More</a>
        <p class="eyebrow">DAILY RHYTHM</p>
        <h1 id="review-title">Briefing & Review</h1>
        <p class="date-line">Built from your real tasks, calendar, habits, and focus time.</p>
      </header>
      <div class="chip-row" role="tablist" aria-label="Briefing views">
        ${tabs.map(([id, label]) => `<button class="task-tab${tab === id ? ' is-active' : ''}" type="button" role="tab" aria-selected="${tab === id}" data-review-tab="${id}">${label}</button>`).join('')}
      </div>
      ${message && tab !== 'settings' ? `<p class="screen-message screen-message--${messageType}" role="${messageType === 'error' ? 'alert' : 'status'}">${escapeHtml(message)}</p>` : ''}
      ${body}
    </section>
  `;
}
