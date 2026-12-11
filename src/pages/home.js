import { escapeHtml, icon } from '../components/icons.js';
import { implacable } from '../character/implacable.js';
import { getDashboardSummary } from '../services/tasks.js';
import { localDateString } from '../services/validation.js';

function getGreeting(date) {
  const hour = date.getHours();

  if (hour < 12) {
    return implacable.greetings.morning;
  }

  if (hour < 18) {
    return implacable.greetings.afternoon;
  }

  return implacable.greetings.evening;
}

function formatDueDate(value) {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
  }).format(new Date(`${value}T00:00:00`));
}

function taskRows(tasks, emptyMessage) {
  if (!tasks.length) {
    return `<p class="dashboard-empty">${escapeHtml(emptyMessage)}</p>`;
  }

  return `
    <ul class="dashboard-task-list">
      ${tasks
        .map(
          (task) => `
            <li>
              <span class="dashboard-task-priority priority-${task.priority}"></span>
              <span class="dashboard-task-title">${escapeHtml(task.title)}</span>
              ${task.due_date ? `<time datetime="${task.due_date}">${formatDueDate(task.due_date)}</time>` : ''}
            </li>
          `,
        )
        .join('')}
    </ul>
  `;
}

export async function homePage(activeSkinId, briefingState = {}) {
  const now = new Date();
  const activeSkin = implacable.skins.find((skin) => skin.id === activeSkinId);

  if (!activeSkin) {
    throw new Error(`Unknown Implacable appearance "${activeSkinId}".`);
  }

  const summary = await getDashboardSummary(localDateString(now));
  const date = new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(now);
  const localBriefing =
    summary.overdueTasks.length > 0
      ? `There ${summary.overdueTasks.length === 1 ? 'is' : 'are'} ${summary.overdueTasks.length} overdue ${summary.overdueTasks.length === 1 ? 'task' : 'tasks'} to review, and ${summary.todayTasks.length} due today.`
      : summary.todayTasks.length > 0
        ? `You have ${summary.todayTasks.length} ${summary.todayTasks.length === 1 ? 'task' : 'tasks'} due today. Take them one at a time.`
        : 'Nothing is due today. A good moment to choose what deserves your attention.';
  const briefing = briefingState.text || localBriefing;
  const briefingBadge = {
    generated: 'IMPY BRIEFING',
    cached: 'IMPY BRIEFING',
    loading: 'PREPARING',
    error: 'LOCAL SUMMARY',
  }[briefingState.status] || 'ON DEVICE';

  return `
    <section class="page home-page" aria-labelledby="home-title">
      <header class="page-heading">
        <p class="eyebrow">PERSONAL OPERATIONS</p>
        <h1 id="home-title">${getGreeting(now)}</h1>
        <p class="date-line">${date}</p>
      </header>

      <article class="character-card panel character-card--${activeSkin.layout}">
        <div class="character-art-frame character-art-frame--${activeSkin.layout}">
          <img
            class="character-art character-art--${activeSkin.layout}"
            src="${activeSkin.banner}"
            data-default-banner="${implacable.imageReferences.default}"
            alt="${escapeHtml(implacable.name)} ${escapeHtml(activeSkin.label)} character banner"
            fetchpriority="high"
            decoding="async"
          />
        </div>
        <div class="character-copy">
          <p class="eyebrow">AT YOUR SERVICE</p>
          <h2>${escapeHtml(implacable.name)}</h2>
          <p class="character-quote">${escapeHtml(implacable.dialogue.login)}</p>
          <span class="availability"><span></span> Ready when you are</span>
        </div>
        <span class="character-index" aria-hidden="true">01</span>
      </article>

      <article class="briefing-card panel">
        <div class="section-title-row">
          <div class="title-with-icon">
            <span class="icon-tile">${icon('sparkle', 17)}</span>
            <div>
              <p class="eyebrow">DAILY BRIEFING</p>
              <h2>Your daily briefing</h2>
            </div>
          </div>
          <span class="status-badge">${briefingBadge}</span>
        </div>
        <p class="briefing-copy" data-daily-briefing>${escapeHtml(briefing)}</p>
        <div class="briefing-foot">
          <span>${icon('shield', 15)} Tasks stay on this device</span>
          <span class="briefing-dot"></span>
          <span>Calendar stays in Google</span>
        </div>
      </article>

      <div class="overview-grid">
        <article class="overview-card panel">
          <span class="overview-icon">${icon('tasks', 18)}</span>
          <p class="eyebrow">PENDING TASKS</p>
          <strong class="overview-value">${summary.pendingCount}</strong>
          <span class="overview-note">Across your task list</span>
        </article>
        <article class="overview-card panel">
          <span class="overview-icon">${icon('sparkle', 18)}</span>
          <p class="eyebrow">COMPLETED</p>
          <strong class="overview-value">${summary.completedCount}</strong>
          <span class="overview-note">Tasks finished</span>
        </article>
      </div>

      <article class="dashboard-list-card panel">
        <div class="section-title-row">
          <div>
            <p class="eyebrow">DUE TODAY</p>
            <h2>${summary.todayTasks.length} ${summary.todayTasks.length === 1 ? 'priority' : 'priorities'}</h2>
          </div>
          <button type="button" class="text-button" data-route="tasks">View tasks</button>
        </div>
        ${taskRows(summary.todayTasks, 'No tasks are due today.')}
      </article>

      <article class="dashboard-list-card panel">
        <div class="section-title-row">
          <div>
            <p class="eyebrow">OVERDUE</p>
            <h2>${summary.overdueTasks.length} to review</h2>
          </div>
          <button type="button" class="text-button" data-route="tasks">Review list</button>
        </div>
        ${taskRows(summary.overdueTasks, 'Nothing overdue. Keep that steady course.')}
      </article>

      <article class="dashboard-list-card panel">
        <div class="section-title-row">
          <div>
            <p class="eyebrow">UPCOMING</p>
            <h2>Next due tasks</h2>
          </div>
          <button type="button" class="text-button" data-route="tasks">All tasks</button>
        </div>
        ${taskRows(summary.upcomingTasks, 'No later due dates yet.')}
      </article>

      <article class="next-step-card panel">
        <div class="next-step-copy">
          <p class="eyebrow">CALENDAR</p>
          <h2>Your schedule stays yours</h2>
          <p>Calendar events stay in Google; tasks stay on this device.</p>
        </div>
        <span class="next-step-icon" aria-hidden="true">${icon('chevron', 21)}</span>
      </article>
    </section>
  `;
}
