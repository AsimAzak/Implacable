import { escapeHtml, icon } from '../components/icons.js';
import {
  listNotebookCategories,
  listNotebookEntries,
  NOTEBOOK_TYPE_LABELS,
  NOTEBOOK_TYPES,
  SUGGESTED_CATEGORIES,
} from '../services/notebook.js';
import { localDateString } from '../services/validation.js';

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    .format(new Date(`${value}T00:00:00`));
}

function formatStamp(value) {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    .format(new Date(value));
}

function entryCard(entry, today) {
  const completable = entry.entry_type === 'task' || entry.entry_type === 'reminder';
  const overdue = completable && !entry.completed && entry.due_date && entry.due_date < today;
  const content = entry.content.length > 400 ? `${entry.content.slice(0, 400)}…` : entry.content;
  return `
    <article class="nb-card panel${entry.completed ? ' is-completed' : ''}${entry.pinned ? ' is-pinned' : ''}" data-notebook-entry="${escapeHtml(entry.id)}">
      <div class="nb-card-head">
        <span class="nb-type nb-type--${escapeHtml(entry.entry_type)}">${escapeHtml(NOTEBOOK_TYPE_LABELS[entry.entry_type])}</span>
        ${entry.pinned ? `<span class="nb-pin" title="Pinned">${icon('pin', 14)}</span>` : ''}
        <span class="nb-category">${escapeHtml(entry.category)}</span>
      </div>
      <h3>${escapeHtml(entry.title)}</h3>
      ${content ? `<p class="nb-content">${escapeHtml(content)}</p>` : ''}
      ${entry.tagList.length ? `<p class="nb-tags">${entry.tagList.map((tag) => `<span>#${escapeHtml(tag)}</span>`).join('')}</p>` : ''}
      <div class="nb-meta">
        ${entry.due_date ? `<span class="${overdue ? 'is-overdue' : ''}">${icon('clock', 13)} Due ${escapeHtml(formatDate(entry.due_date))}</span>` : ''}
        ${entry.completed ? '<span>Completed</span>' : ''}
        <span>Updated ${escapeHtml(formatStamp(entry.updated_at))}</span>
      </div>
      <div class="task-card-actions">
        ${completable ? `<button class="task-action" type="button" data-notebook-action="${entry.completed ? 'reopen' : 'complete'}" data-notebook-id="${escapeHtml(entry.id)}">${entry.completed ? 'Reopen' : 'Complete'}</button>` : ''}
        <button class="task-action" type="button" data-notebook-action="${entry.pinned ? 'unpin' : 'pin'}" data-notebook-id="${escapeHtml(entry.id)}">${entry.pinned ? 'Unpin' : 'Pin'}</button>
        <button class="task-action" type="button" data-notebook-action="edit" data-notebook-id="${escapeHtml(entry.id)}">Edit</button>
        <button class="task-action task-action--danger" type="button" data-notebook-action="delete" data-notebook-id="${escapeHtml(entry.id)}" aria-label="Delete ${escapeHtml(entry.title)}">Delete</button>
      </div>
    </article>
  `;
}

export function notebookResultsHtml(entries, { filtered = false, today = localDateString() } = {}) {
  if (!entries.length) {
    return `
      <article class="empty-state panel nb-empty">
        <div class="empty-state-mark" aria-hidden="true">${icon('notebook', 27)}</div>
        <p class="eyebrow">${filtered ? 'NOTHING MATCHES' : 'AN EMPTY NOTEBOOK'}</p>
        <h2>${filtered ? 'No entries found' : 'Nothing saved yet'}</h2>
        <p>${filtered
          ? 'Try a different search or clear the filters.'
          : 'Capture a note or idea above, or simply tell Implacable to remember something in chat.'}</p>
      </article>
    `;
  }
  return entries.map((entry) => entryCard(entry, today)).join('');
}

function composer(entry) {
  const editing = Boolean(entry);
  const value = entry ?? {
    entry_type: 'note',
    title: '',
    content: '',
    category: '',
    tagList: [],
    due_date: '',
    pinned: false,
  };
  return `
    <form class="nb-composer panel" id="notebook-form" autocomplete="off">
      <div class="section-title-row">
        <div>
          <p class="eyebrow">${editing ? 'EDIT ENTRY' : 'QUICK CAPTURE'}</p>
          <h2>${editing ? 'Update this entry' : 'Save something for later'}</h2>
        </div>
        ${editing ? '<button class="text-button" type="button" data-notebook-action="cancel-edit">Cancel</button>' : ''}
      </div>
      <div class="nb-composer-row">
        <label class="form-field nb-type-field">
          <span>Type</span>
          <select name="entry_type">
            ${NOTEBOOK_TYPES.map((type) => `<option value="${type}"${value.entry_type === type ? ' selected' : ''}>${escapeHtml(NOTEBOOK_TYPE_LABELS[type])}</option>`).join('')}
          </select>
        </label>
        <label class="form-field nb-title-field">
          <span>Title</span>
          <input name="title" type="text" maxlength="160" required placeholder="What should be remembered?" value="${escapeHtml(value.title)}" />
        </label>
      </div>
      <label class="form-field">
        <span>Content <small>Optional</small></span>
        <textarea name="content" rows="3" maxlength="5000" placeholder="Details, links, or thoughts">${escapeHtml(value.content)}</textarea>
      </label>
      <details class="nb-more"${editing ? ' open' : ''}>
        <summary>Category, tags, due date, pin</summary>
        <div class="nb-more-grid">
          <label class="form-field">
            <span>Category</span>
            <input name="category" type="text" maxlength="60" list="notebook-categories" placeholder="General" value="${escapeHtml(value.category)}" />
          </label>
          <label class="form-field">
            <span>Tags <small>Comma separated</small></span>
            <input name="tags" type="text" maxlength="200" placeholder="esp32, electronics" value="${escapeHtml(value.tagList.join(', '))}" />
          </label>
          <label class="form-field">
            <span>Due date <small>Optional</small></span>
            <input name="due_date" type="date" value="${escapeHtml(value.due_date ?? '')}" />
          </label>
          <label class="ai-memory-toggle nb-pin-toggle">
            <input name="pinned" type="checkbox"${value.pinned ? ' checked' : ''} />
            <span>Pin to the top</span>
          </label>
        </div>
      </details>
      <datalist id="notebook-categories">
        ${SUGGESTED_CATEGORIES.map((category) => `<option value="${escapeHtml(category)}"></option>`).join('')}
      </datalist>
      <button class="primary-button" type="submit">${editing ? 'Save changes' : 'Save to notebook'}</button>
    </form>
  `;
}

export async function notebookPage({
  type = 'all',
  category = 'all',
  search = '',
  editingEntry = null,
  message = '',
  messageType = 'success',
} = {}) {
  const [entries, categories] = await Promise.all([
    listNotebookEntries({ type, category, search }),
    listNotebookCategories(),
  ]);
  const total = categories.reduce((sum, item) => sum + item.count, 0);
  const filtered = type !== 'all' || category !== 'all' || Boolean(search.trim());

  return `
    <section class="page notebook-page" aria-labelledby="notebook-title">
      <header class="page-heading">
        <a class="back-link" href="#more">${icon('back', 14)} More</a>
        <p class="eyebrow">QUICK CAPTURE</p>
        <h1 id="notebook-title">Notebook</h1>
        <p class="date-line">${total} ${total === 1 ? 'entry' : 'entries'} kept on this device.</p>
      </header>

      ${message ? `<p class="screen-message screen-message--${messageType}" role="${messageType === 'error' ? 'alert' : 'status'}">${escapeHtml(message)}</p>` : ''}

      ${composer(editingEntry)}

      <div class="nb-search panel">
        <label class="visually-hidden" for="notebook-search">Search the notebook</label>
        <input id="notebook-search" data-notebook-search type="search" placeholder="Search notes, ideas, tags…" value="${escapeHtml(search)}" autocomplete="off" />
      </div>

      <div class="chip-row" role="group" aria-label="Entry type filters">
        <button class="task-tab${type === 'all' ? ' is-active' : ''}" type="button" data-notebook-type="all" aria-pressed="${type === 'all'}">All</button>
        ${NOTEBOOK_TYPES.map((item) => `<button class="task-tab${type === item ? ' is-active' : ''}" type="button" data-notebook-type="${item}" aria-pressed="${type === item}">${escapeHtml(NOTEBOOK_TYPE_LABELS[item])}</button>`).join('')}
      </div>
      ${categories.length ? `
        <div class="chip-row" role="group" aria-label="Category filters">
          <button class="task-tab${category === 'all' ? ' is-active' : ''}" type="button" data-notebook-category="all" aria-pressed="${category === 'all'}">All categories</button>
          ${categories.map((item) => `<button class="task-tab${category === item.category ? ' is-active' : ''}" type="button" data-notebook-category="${escapeHtml(item.category)}" aria-pressed="${category === item.category}">${escapeHtml(item.category)} <span>${item.count}</span></button>`).join('')}
        </div>
      ` : ''}

      <section class="nb-list" data-notebook-results aria-label="Notebook entries">
        ${notebookResultsHtml(entries, { filtered })}
      </section>
    </section>
  `;
}
