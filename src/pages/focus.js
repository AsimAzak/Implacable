import { escapeHtml, icon } from '../components/icons.js';
import { listTasks } from '../services/tasks.js';
import {
  countCompletedFocusSessions,
  getFocusStats,
  listFocusSessions,
} from '../services/focus.js';
import {
  FOCUS_PRESETS,
  formatClock,
  formatDuration,
  remainingMs,
  suggestBreak,
} from '../services/focusTimer.js';
import { localDateString } from '../services/validation.js';

const PHASE_LABELS = {
  focus: 'Focus',
  short_break: 'Short break',
  long_break: 'Long break',
};

const STATE_LABELS = { completed: 'Completed', ended: 'Ended early' };

export function focusClockState(session, nowMs) {
  const remaining = remainingMs(session, nowMs);
  const total = session.planned_seconds * 1000;
  const progress = total ? Math.min(100, Math.round(((total - remaining) / total) * 1000) / 10) : 0;
  return { text: formatClock(remaining), progress };
}

function activeCard(session, nowMs) {
  const { text, progress } = focusClockState(session, nowMs);
  const paused = session.state === 'paused';
  const link = session.task_title
    ? `Task: ${session.task_title}`
    : session.project
      ? `Project: ${session.project}`
      : '';
  return `
    <article class="focus-timer panel is-${paused ? 'paused' : 'running'}" data-focus-card>
      <p class="eyebrow">${escapeHtml(PHASE_LABELS[session.phase].toUpperCase())}${paused ? ' · PAUSED' : ''}</p>
      <div class="focus-clock" data-focus-clock role="timer" aria-live="off">${text}</div>
      <div class="focus-progress" aria-hidden="true"><span data-focus-progress style="width:${progress}%"></span></div>
      <h2>${escapeHtml(session.label || PHASE_LABELS[session.phase])}</h2>
      ${link ? `<p class="focus-link">${escapeHtml(link)}</p>` : ''}
      <div class="focus-controls">
        <button class="primary-button" type="button" data-focus-action="${paused ? 'resume' : 'pause'}">${paused ? 'Resume' : 'Pause'}</button>
        <button class="secondary-button" type="button" data-focus-action="end">End session</button>
      </div>
      <p class="ai-privacy-note">The timer is calculated from saved timestamps, so it stays correct when Shipfu is in the background, closed, or the phone restarts.</p>
    </article>
  `;
}

function startCard(settings, tasks, completedToday, breakSuggestion) {
  const presetSelected = FOCUS_PRESETS.includes(settings.focusMinutes) ? String(settings.focusMinutes) : 'custom';
  return `
    ${breakSuggestion ? `
      <article class="focus-break panel">
        <p class="eyebrow">WELL DONE</p>
        <h2>${completedToday} ${completedToday === 1 ? 'session' : 'sessions'} completed today</h2>
        <p>${breakSuggestion.phase === 'long_break' ? 'A longer rest is due.' : 'A short rest keeps the next one sharp.'}</p>
        <div class="focus-controls">
          <button class="primary-button" type="button" data-focus-action="start-break" data-break-phase="${breakSuggestion.phase}" data-break-minutes="${breakSuggestion.minutes}">Start ${breakSuggestion.phase === 'long_break' ? 'long' : 'short'} break · ${breakSuggestion.minutes} min</button>
          <button class="secondary-button" type="button" data-focus-action="dismiss-break">Skip break</button>
        </div>
      </article>
    ` : ''}
    <form class="focus-start panel" id="focus-start-form" autocomplete="off">
      <div class="section-title-row">
        <div>
          <p class="eyebrow">NEW SESSION</p>
          <h2>Begin a focus session</h2>
        </div>
        <span class="icon-tile">${icon('timer', 17)}</span>
      </div>
      <div class="focus-presets" role="radiogroup" aria-label="Session length">
        ${[...FOCUS_PRESETS.map(String), 'custom'].map((value) => `
          <label class="focus-preset">
            <input type="radio" name="preset" value="${value}"${presetSelected === value ? ' checked' : ''} />
            <span>${value === 'custom' ? 'Custom' : `${value} min`}</span>
          </label>
        `).join('')}
      </div>
      <label class="form-field" data-focus-custom${presetSelected === 'custom' ? '' : ' hidden'}>
        <span>Custom length (minutes)</span>
        <input name="custom_minutes" type="number" inputmode="numeric" min="1" max="480" value="${settings.focusMinutes}" />
      </label>
      <label class="form-field">
        <span>Session label <small>Optional</small></span>
        <input name="label" type="text" maxlength="100" placeholder="Study programming" />
      </label>
      <div class="task-editor-row">
        <label class="form-field">
          <span>Link a task <small>Optional</small></span>
          <select name="task_id">
            <option value="">No task</option>
            ${tasks.map((task) => `<option value="${escapeHtml(task.id)}">${escapeHtml(task.title.slice(0, 60))}</option>`).join('')}
          </select>
        </label>
        <label class="form-field">
          <span>Project <small>Optional</small></span>
          <input name="project" type="text" maxlength="100" placeholder="ESP32 build" />
        </label>
      </div>
      <button class="primary-button" type="submit">Start focus session</button>
    </form>
  `;
}

function statsCard(stats) {
  const peak = Math.max(1, ...stats.perDay.map((day) => day.minutes));
  const names = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  return `
    <article class="focus-stats panel">
      <div class="section-title-row">
        <div>
          <p class="eyebrow">FOCUS STATISTICS</p>
          <h2>Today and this week</h2>
        </div>
      </div>
      <div class="usage-grid focus-grid">
        <span>Today <strong>${formatDuration(stats.todayMinutes * 60)}</strong></span>
        <span>Sessions today <strong>${stats.todaySessions}</strong></span>
        <span>This week <strong>${formatDuration(stats.weekMinutes * 60)}</strong></span>
        <span>Sessions this week <strong>${stats.weekSessions}</strong></span>
      </div>
      <div class="focus-bars" aria-label="Minutes focused each day this week">
        ${stats.perDay.map((day, index) => `
          <div class="focus-bar${day.date === localDateString() ? ' is-today' : ''}">
            <span style="height:${Math.round((day.minutes / peak) * 100)}%" title="${day.minutes} min"></span>
            <small>${names[index]}</small>
          </div>
        `).join('')}
      </div>
    </article>
  `;
}

function historyCard(sessions) {
  const formatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return `
    <article class="focus-history panel">
      <div class="section-title-row">
        <div>
          <p class="eyebrow">SESSION HISTORY</p>
          <h2>Recent sessions</h2>
        </div>
      </div>
      ${sessions.length ? `<ul class="focus-history-list">
        ${sessions.map((session) => `
          <li>
            <div>
              <strong>${escapeHtml(session.label || session.task_title || PHASE_LABELS[session.phase])}</strong>
              <small>${escapeHtml(PHASE_LABELS[session.phase])} · ${escapeHtml(formatter.format(new Date(session.started_at)))}</small>
            </div>
            <span>${escapeHtml(formatDuration(session.actual_seconds ?? 0))}<small>${escapeHtml(STATE_LABELS[session.state] ?? session.state)}</small></span>
          </li>
        `).join('')}
      </ul>` : '<p class="dashboard-empty">Finished sessions will appear here.</p>'}
    </article>
  `;
}

function settingsCard(settings, nativeStatus) {
  const modeNote = settings.notificationMode === 'dnd'
    ? nativeStatus.dndAccessGranted
      ? 'Do Not Disturb access is granted. Shipfu sets Priority-only mode only while a session runs, then restores your previous setting.'
      : 'Do Not Disturb access has not been granted, so nothing will be silenced until you allow it in Android settings.'
    : settings.notificationMode === 'shipfu'
      ? 'Shipfu holds its own reminders until the session ends. Other apps are not affected.'
      : 'Notifications are left exactly as they are.';
  return `
    <section class="settings-group panel focus-settings" id="focus-settings" aria-labelledby="focus-settings-title">
      <header class="settings-group-heading">
        <span class="settings-group-icon" aria-hidden="true">${icon('settings', 18)}</span>
        <div>
          <p class="eyebrow">FOCUS SETTINGS</p>
          <h2 id="focus-settings-title">Lengths and notifications</h2>
        </div>
      </header>
      <form class="settings-group-content" id="focus-settings-form">
        <div class="device-settings-grid">
          <label class="form-field"><span>Default focus (min)</span><input name="focusMinutes" type="number" inputmode="numeric" min="1" max="480" value="${settings.focusMinutes}" required /></label>
          <label class="form-field"><span>Short break (min)</span><input name="shortBreakMinutes" type="number" inputmode="numeric" min="1" max="60" value="${settings.shortBreakMinutes}" required /></label>
          <label class="form-field"><span>Long break (min)</span><input name="longBreakMinutes" type="number" inputmode="numeric" min="1" max="120" value="${settings.longBreakMinutes}" required /></label>
          <label class="form-field"><span>Long break every</span><input name="longBreakEvery" type="number" inputmode="numeric" min="2" max="10" value="${settings.longBreakEvery}" required /></label>
        </div>
        <fieldset class="focus-mode-options">
          <legend>While a focus session is running</legend>
          <label class="ai-memory-toggle"><input type="radio" name="notificationMode" value="off"${settings.notificationMode === 'off' ? ' checked' : ''} /><span>Leave notifications alone</span></label>
          <label class="ai-memory-toggle"><input type="radio" name="notificationMode" value="shipfu"${settings.notificationMode === 'shipfu' ? ' checked' : ''} /><span>Hold Shipfu reminders until it ends</span></label>
          <label class="ai-memory-toggle"><input type="radio" name="notificationMode" value="dnd"${settings.notificationMode === 'dnd' ? ' checked' : ''} /><span>Use Android Do Not Disturb (needs your permission)</span></label>
        </fieldset>
        <p class="ai-privacy-note">${escapeHtml(modeNote)} Shipfu never changes Do Not Disturb without this explicit choice and Android's own access grant.</p>
        <div class="ai-settings-actions">
          <button class="primary-button" type="submit">Save focus settings</button>
          ${nativeStatus.supported ? '<button class="secondary-button" type="button" data-focus-action="open-dnd-settings">Do Not Disturb access</button>' : ''}
        </div>
      </form>
    </section>
  `;
}

export async function focusPage({
  settings,
  active,
  nativeStatus = { supported: false, dndAccessGranted: false },
  justCompleted = null,
  message = '',
  messageType = 'success',
} = {}) {
  const today = localDateString();
  const [stats, history, tasks, completedToday] = await Promise.all([
    getFocusStats(today),
    listFocusSessions({ limit: 10 }),
    active ? Promise.resolve([]) : listTasks({ status: 'pending', sort: 'due' }),
    countCompletedFocusSessions(today),
  ]);
  const breakSuggestion = !active && justCompleted?.phase === 'focus'
    ? suggestBreak(settings, completedToday)
    : null;

  return `
    <section class="page focus-page" aria-labelledby="focus-title">
      <header class="page-heading">
        <a class="back-link" href="#more">${icon('back', 14)} More</a>
        <p class="eyebrow">DEEP WORK</p>
        <h1 id="focus-title">Focus Mode</h1>
        <p class="date-line">Quiet, timed stretches of work.</p>
      </header>
      ${message ? `<p class="screen-message screen-message--${messageType}" role="${messageType === 'error' ? 'alert' : 'status'}">${escapeHtml(message)}</p>` : ''}
      ${active ? activeCard(active, Date.now()) : startCard(settings, tasks, completedToday, breakSuggestion)}
      ${statsCard(stats)}
      ${historyCard(history)}
      ${settingsCard(settings, nativeStatus)}
    </section>
  `;
}
