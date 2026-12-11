import { getDatabase } from '../database/database.js';
import {
  createId,
  optionalText,
  requireText,
  validateDateOnly,
  ValidationError,
} from './validation.js';

export const NOTEBOOK_TYPES = ['note', 'idea', 'task', 'reminder', 'reference', 'observation'];
export const NOTEBOOK_TYPE_LABELS = {
  note: 'Note',
  idea: 'Idea',
  task: 'Task',
  reminder: 'Reminder',
  reference: 'Reference',
  observation: 'Observation',
};
export const COMPLETABLE_TYPES = ['task', 'reminder'];
export const DEFAULT_NOTEBOOK_CATEGORY = 'General';
export const SUGGESTED_CATEGORIES = [
  'General',
  'Personal',
  'Projects',
  'Study',
  'Home',
  'Vehicle',
  'Health',
  'Work',
];

const MAX_TAGS = 8;
const RELEVANCE_STOP_WORDS = new Set([
  'about', 'after', 'also', 'commander', 'could', 'from', 'have', 'into', 'just',
  'more', 'that', 'them', 'there', 'these', 'this', 'with', 'would', 'what', 'when',
  'where', 'which', 'your', 'you', 'the', 'and', 'for', 'was', 'are', 'did', 'does',
  'note', 'notes', 'idea', 'ideas', 'remember', 'save', 'saved', 'notebook',
]);

export function parseTags(value) {
  const list = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[,\n]/)
      : [];
  const tags = [];
  for (const raw of list) {
    const tag = String(raw).trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-');
    if (!tag) {
      continue;
    }
    if (tag.length > 30) {
      throw new ValidationError('Each tag must be 30 characters or fewer.');
    }
    if (!tags.includes(tag)) {
      tags.push(tag);
    }
  }
  if (tags.length > MAX_TAGS) {
    throw new ValidationError(`Use at most ${MAX_TAGS} tags.`);
  }
  return tags;
}

export function normalizeNotebookInput(input) {
  if (!input || typeof input !== 'object') {
    throw new ValidationError('Notebook entry details are required.');
  }
  const entryType = input.entry_type ?? 'note';
  if (!NOTEBOOK_TYPES.includes(entryType)) {
    throw new ValidationError('Choose a valid notebook entry type.');
  }
  const category = optionalText(input.category, 'Category', 60) || DEFAULT_NOTEBOOK_CATEGORY;
  return {
    entry_type: entryType,
    title: requireText(input.title, 'Title', 160),
    content: optionalText(input.content, 'Content', 5000),
    category,
    tags: parseTags(input.tags).join(','),
    due_date: validateDateOnly(input.due_date ?? null, 'Due date'),
    pinned: input.pinned === true || input.pinned === 1 || input.pinned === 'on' ? 1 : 0,
  };
}

export function presentEntry(row) {
  return {
    ...row,
    pinned: Number(row.pinned) === 1,
    completed: Number(row.completed) === 1,
    tagList: row.tags ? row.tags.split(',').filter(Boolean) : [],
  };
}

function rowsFrom(result) {
  return result.values ?? [];
}

function escapeLike(term) {
  return term.replace(/[\\%_]/g, (character) => `\\${character}`);
}

export function searchTerms(query) {
  return [...new Set(String(query ?? '').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])].slice(0, 8);
}

export async function listNotebookEntries({ type = 'all', category = 'all', search = '', limit = 300 } = {}) {
  if (type !== 'all' && !NOTEBOOK_TYPES.includes(type)) {
    throw new ValidationError('Choose a valid notebook entry type.');
  }
  const clauses = [];
  const values = [];
  if (type !== 'all') {
    clauses.push('entry_type = ?');
    values.push(type);
  }
  if (category !== 'all') {
    clauses.push('category = ?');
    values.push(requireText(category, 'Category', 60));
  }
  for (const term of searchTerms(search)) {
    const pattern = `%${escapeLike(term)}%`;
    clauses.push(
      "(lower(title) LIKE ? ESCAPE '\\' OR lower(content) LIKE ? ESCAPE '\\' OR lower(tags) LIKE ? ESCAPE '\\' OR lower(category) LIKE ? ESCAPE '\\')",
    );
    values.push(pattern, pattern, pattern, pattern);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const result = await getDatabase().query(
    `SELECT * FROM notebook_entries ${where}
     ORDER BY pinned DESC, updated_at DESC, id DESC LIMIT ?`,
    [...values, limit],
  );
  return rowsFrom(result).map(presentEntry);
}

export async function listNotebookCategories() {
  const result = await getDatabase().query(
    `SELECT category, COUNT(*) AS entry_count FROM notebook_entries
     GROUP BY category ORDER BY category COLLATE NOCASE ASC`,
  );
  return rowsFrom(result).map((row) => ({
    category: row.category,
    count: Number(row.entry_count),
  }));
}

export async function getNotebookEntry(id) {
  const entryId = requireText(id, 'Notebook entry ID', 80);
  const result = await getDatabase().query(
    'SELECT * FROM notebook_entries WHERE id = ?',
    [entryId],
  );
  const row = rowsFrom(result)[0];
  if (!row) {
    throw new Error('That notebook entry no longer exists.');
  }
  return presentEntry(row);
}

export async function createNotebookEntry(input, { id, source = 'manual' } = {}) {
  const entry = normalizeNotebookInput(input);
  const entryId = id === undefined ? createId() : requireText(id, 'Notebook entry ID', 80);
  if (!['manual', 'chat'].includes(source)) {
    throw new ValidationError('Choose a valid notebook source.');
  }

  if (id !== undefined) {
    const existing = await getDatabase().query(
      'SELECT * FROM notebook_entries WHERE id = ?',
      [entryId],
    );
    if (rowsFrom(existing)[0]) {
      return presentEntry(rowsFrom(existing)[0]);
    }
  }

  const now = new Date().toISOString();
  await getDatabase().run(
    `INSERT INTO notebook_entries (
      id, entry_type, title, content, category, tags, due_date, pinned,
      completed, completed_at, source, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?)`,
    [
      entryId, entry.entry_type, entry.title, entry.content, entry.category,
      entry.tags, entry.due_date, entry.pinned, source, now, now,
    ],
  );
  return getNotebookEntry(entryId);
}

export async function updateNotebookEntry(id, input) {
  const current = await getNotebookEntry(id);
  const entry = normalizeNotebookInput(input);
  const completable = COMPLETABLE_TYPES.includes(entry.entry_type);
  const now = new Date().toISOString();
  await getDatabase().run(
    `UPDATE notebook_entries
     SET entry_type = ?, title = ?, content = ?, category = ?, tags = ?, due_date = ?,
         pinned = ?, completed = ?, completed_at = ?, updated_at = ?
     WHERE id = ?`,
    [
      entry.entry_type, entry.title, entry.content, entry.category, entry.tags,
      entry.due_date, entry.pinned,
      completable && current.completed ? 1 : 0,
      completable && current.completed ? current.completed_at : null,
      now, current.id,
    ],
  );
  return getNotebookEntry(current.id);
}

export async function setNotebookPinned(id, pinned) {
  const entry = await getNotebookEntry(id);
  await getDatabase().run(
    'UPDATE notebook_entries SET pinned = ?, updated_at = ? WHERE id = ?',
    [pinned ? 1 : 0, new Date().toISOString(), entry.id],
  );
  return getNotebookEntry(entry.id);
}

export async function setNotebookCompleted(id, completed) {
  const entry = await getNotebookEntry(id);
  if (!COMPLETABLE_TYPES.includes(entry.entry_type)) {
    throw new ValidationError('Only tasks and reminders can be marked complete.');
  }
  const now = new Date().toISOString();
  await getDatabase().run(
    'UPDATE notebook_entries SET completed = ?, completed_at = ?, updated_at = ? WHERE id = ?',
    [completed ? 1 : 0, completed ? now : null, now, entry.id],
  );
  return getNotebookEntry(entry.id);
}

export async function deleteNotebookEntry(id) {
  const result = await getDatabase().run(
    'DELETE FROM notebook_entries WHERE id = ?',
    [requireText(id, 'Notebook entry ID', 80)],
  );
  if (result.changes?.changes !== 1) {
    throw new Error('That notebook entry no longer exists.');
  }
}

/** Open notebook tasks and reminders that are due on or before `throughDate`. */
export async function listDueNotebookEntries(throughDate, { limit = 20 } = {}) {
  const date = validateDateOnly(throughDate, 'Notebook due date');
  const result = await getDatabase().query(
    `SELECT * FROM notebook_entries
     WHERE entry_type IN ('task', 'reminder') AND completed = 0
       AND due_date IS NOT NULL AND due_date <= ?
     ORDER BY due_date ASC, pinned DESC, updated_at DESC LIMIT ?`,
    [date, limit],
  );
  return rowsFrom(result).map(presentEntry);
}

export async function listPinnedReminders({ limit = 5 } = {}) {
  const result = await getDatabase().query(
    `SELECT * FROM notebook_entries
     WHERE entry_type IN ('task', 'reminder') AND completed = 0 AND pinned = 1
     ORDER BY updated_at DESC LIMIT ?`,
    [limit],
  );
  return rowsFrom(result).map(presentEntry);
}

function relevanceWords(value) {
  return new Set(
    (String(value ?? '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])
      .filter((word) => !RELEVANCE_STOP_WORDS.has(word)),
  );
}

/** Pure ranking helper: an entry qualifies when at least `minMatches` distinct
 * meaningful words from the query appear in its title, content, tags, or category. */
export function rankNotebookEntries(entries, query, { limit = 3, minMatches = 2 } = {}) {
  const queryWords = relevanceWords(query);
  if (!queryWords.size) {
    return [];
  }
  return entries
    .map((entry, index) => {
      const entryWords = relevanceWords(
        `${entry.title} ${entry.content} ${entry.tags} ${entry.category}`,
      );
      const matches = [...queryWords].filter((word) =>
        entryWords.has(word) || [...entryWords].some((candidate) =>
          candidate.length > 4 && word.length > 4 &&
          (candidate.startsWith(word.slice(0, 5)) && word.startsWith(candidate.slice(0, 5))),
        ),
      ).length;
      return { entry, index, matches };
    })
    .filter((item) => item.matches >= minMatches)
    .sort((a, b) => b.matches - a.matches || a.index - b.index)
    .slice(0, limit)
    .map((item) => item.entry);
}

/** Local-only retrieval for conversation context; never calls the network. */
export async function findRelevantNotebookEntries(query, { limit = 3, minMatches = 2 } = {}) {
  if (!searchTerms(query).length) {
    return [];
  }
  const result = await getDatabase().query(
    'SELECT * FROM notebook_entries ORDER BY updated_at DESC LIMIT 500',
  );
  return rankNotebookEntries(rowsFrom(result).map(presentEntry), query, { limit, minMatches });
}

export async function searchNotebookForAI(query, limit = 8) {
  const terms = searchTerms(query);
  if (!terms.length) {
    return [];
  }
  let matches = await listNotebookEntries({ search: query, limit });
  if (!matches.length) {
    const all = await listNotebookEntries({ limit: 500 });
    matches = rankNotebookEntries(all, query, { limit, minMatches: 1 });
  }
  return matches;
}
