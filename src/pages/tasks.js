import { escapeHtml, icon } from '../components/icons.js';
import { implacable } from '../character/implacable.js';
import {
  getDashboardSummary,
  listTasks,
  TASK_PRIORITIES,
} from '../services/tasks.js';
import { localDateString } from '../services/validation.js';

function formatDueDate(value) {
  if (!value) {
    return 'No due date';
  }

  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(`${value}T00:00:00`));
}

function taskCard(task) {
  const completed = task.status === 'completed';

  return `
    <article class="task-card panel${completed ? ' is-completed' : ''}">
      <div class="task-card-main">
        <div class="task-card-title-row">
          <h3>${escapeHtml(task.title)}</h3>
          <span class="priority-pill priority-${task.priority}">${escapeHtml(task.priority)}</span>
        </div>
        ${task.description ? `<p class="task-description">${escapeHtml(task.description)}</p>` : ''}
        <div class="task-card-meta">
          <span class="${task.due_date && task.status === 'pending' && task.due_date < localDateString() ? 'is-overdue' : ''}">
            ${icon('clock', 14)} ${formatDueDate(task.due_date)}
          </span>
          ${completed ? `<span class="completed-date">Completed ${formatDueDate(task.completed_at?.slice(0, 10))}</span>` : ''}
        </div>
      </div>
      <div class="task-card-actions" aria-label="Actions for ${escapeHtml(task.title)}">
        <button class="task-action" type="button" data-task-action="${completed ? 'reopen' : 'complete'}" data-task-id="${escapeHtml(task.id)}">
          ${completed ? 'Reopen' : 'Complete'}
        </button>
        ${completed ? '' : `<button class="task-action task-action--schedule" type="button" data-task-action="schedule" data-task-id="${escapeHtml(task.id)}">Schedule</button>`}
        <button class="task-action" type="button" data-task-action="edit" data-task-id="${escapeHtml(task.id)}">Edit</button>
        <button class="task-action task-action--danger" type="button" data-task-action="delete" data-task-id="${escapeHtml(task.id)}" aria-label="Delete ${escapeHtml(task.title)}">Delete</button>
      </div>
    </article>
  `;
}

function taskEditor(editingTask) {
  const task = editingTask ?? {
    title: '',
    description: '',
    priority: 'normal',
    due_date: '',
  };
  const isEditing = Boolean(editingTask);

  return `
    <form class="task-editor panel" id="task-form">
      <div class="section-title-row">
        <div>
          <p class="eyebrow">${isEditing ? 'UPDATE YOUR LIST' : 'ADD TO YOUR LIST'}</p>
          <h2>${isEditing ? 'Edit task' : 'New task'}</h2>
        </div>
        ${isEditing ? '<button class="text-button" type="button" data-task-action="cancel-edit">Cancel</button>' : ''}
      </div>
      <label class="form-field">
        <span>Task title</span>
        <input name="title" type="text" maxlength="160" required autocomplete="off" placeholder="What needs doing?" value="${escapeHtml(task.title)}" />
      </label>
      <label class="form-field">
        <span>Description <small>Optional</small></span>
        <textarea name="description" rows="2" maxlength="1000" placeholder="Add a little context">${escapeHtml(task.description)}</textarea>
      </label>
      <div class="task-editor-row">
        <label class="form-field">
          <span>Priority</span>
          <select name="priority">
            ${TASK_PRIORITIES.map((priority) => `<option value="${priority}"${task.priority === priority ? ' selected' : ''}>${priority.charAt(0).toUpperCase()}${priority.slice(1)}</option>`).join('')}
          </select>
        </label>
        <label class="form-field">
          <span>Due date <small>Optional</small></span>
          <input name="due_date" type="date" value="${escapeHtml(task.due_date ?? '')}" />
        </label>
      </div>
      <button class="primary-button" type="submit">${isEditing ? 'Save changes' : 'Add task'}</button>
    </form>
  `;
}

export async function tasksPage({
  filter = 'pending',
  sort = 'due',
  editingTask = null,
  message = '',
  messageType = 'success',
} = {}) {
  const [tasks, summary] = await Promise.all([
    listTasks({ status: filter, sort }),
    getDashboardSummary(localDateString()),
  ]);
  const count = filter === 'completed' ? summary.completedCount : summary.pendingCount;
  const emptyTitle =
    filter === 'completed' ? 'No completed tasks yet' : 'A clean slate';
  const emptyCopy =
    filter === 'completed'
      ? 'Completed tasks will be kept here for your records.'
      : 'Add your first task above and set a course for the day.';

  return `
    <section class="page tasks-page" aria-labelledby="tasks-title">
      <header class="page-heading">
        <p class="eyebrow">YOUR PERSONAL LIST</p>
        <h1 id="tasks-title">Tasks</h1>
        <p class="date-line">A steady course, at your pace.</p>
      </header>

      <div class="task-summary panel">
        <div>
          <p class="eyebrow">${filter === 'completed' ? 'COMPLETED TASKS' : 'PENDING TASKS'}</p>
          <strong>${count} ${count === 1 ? 'task' : 'tasks'}</strong>
        </div>
        <span class="task-summary-icon">${icon('tasks', 21)}</span>
      </div>

      <div class="task-tabs" role="group" aria-label="Task status filters">
        <button class="task-tab${filter === 'pending' ? ' is-active' : ''}" type="button" data-task-filter="pending" aria-pressed="${filter === 'pending'}">To do <span>${summary.pendingCount}</span></button>
        <button class="task-tab${filter === 'completed' ? ' is-active' : ''}" type="button" data-task-filter="completed" aria-pressed="${filter === 'completed'}">Completed <span>${summary.completedCount}</span></button>
        <label class="task-sort">
          <span>Sort</span>
          <select data-task-sort aria-label="Sort tasks">
            <option value="due"${sort === 'due' ? ' selected' : ''}>Due date</option>
            <option value="priority"${sort === 'priority' ? ' selected' : ''}>Priority</option>
            <option value="newest"${sort === 'newest' ? ' selected' : ''}>Newest</option>
            <option value="oldest"${sort === 'oldest' ? ' selected' : ''}>Oldest</option>
          </select>
        </label>
      </div>

      ${message ? `<p class="screen-message screen-message--${messageType}" role="${messageType === 'error' ? 'alert' : 'status'}">${escapeHtml(message)}</p>` : ''}

      ${taskEditor(editingTask)}

      <aside class="task-voice-line panel">
        <span class="task-voice-avatar" aria-hidden="true">
          <img src="${implacable.imageReferences.portrait}" alt="" />
        </span>
        <div>
          <p class="eyebrow">A WORD FROM IMPLACABLE</p>
          <p>${escapeHtml(implacable.dialogue.task)}</p>
        </div>
      </aside>

      <section class="task-list" aria-label="${filter === 'completed' ? 'Completed tasks' : 'Pending tasks'}">
        ${tasks.length ? tasks.map(taskCard).join('') : `
          <article class="empty-state panel">
            <div class="empty-state-mark" aria-hidden="true">${icon('tasks', 27)}</div>
            <p class="eyebrow">${filter === 'completed' ? 'FINISHED' : 'READY WHEN YOU ARE'}</p>
            <h2>${emptyTitle}</h2>
            <p>${emptyCopy}</p>
          </article>
        `}
      </section>
    </section>
  `;
}
