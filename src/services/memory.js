import { getDatabase } from '../database/database.js';
import {
  createId,
  requireText,
  ValidationError,
} from './validation.js';

function normalizeMemory(input) {
  if (!input || typeof input !== 'object') {
    throw new ValidationError('Memory details are required.');
  }

  return {
    category: requireText(input.category, 'Category', 80),
    content: requireText(input.content, 'Memory', 5000),
  };
}

export async function listMemories(category) {
  if (category !== undefined) {
    const normalizedCategory = requireText(category, 'Category', 80);
    const result = await getDatabase().query(
      'SELECT * FROM memories WHERE category = ? ORDER BY updated_at DESC',
      [normalizedCategory],
    );
    return result.values ?? [];
  }

  const result = await getDatabase().query(
    'SELECT * FROM memories ORDER BY category ASC, updated_at DESC',
  );
  return result.values ?? [];
}

function searchTerms(query) {
  return [...new Set(String(query).toLowerCase().match(/[a-z0-9]{2,}/g) ?? [])]
    .filter((term) => term.length > 2)
    .map((term) => `${term}*`)
    .join(' OR ');
}

/** Search the complete archive locally. The character budget bounds request
 * context, never the archive: every memory remains in SQLite and searchable. */
export async function searchMemories(query, { maxCharacters = 7000 } = {}) {
  const terms = searchTerms(query);
  if (!terms) return [];
  try {
    const result = await getDatabase().query(
      `SELECT m.* FROM memories_fts f
       JOIN memories m ON m.rowid = f.rowid
       WHERE memories_fts MATCH ?
       ORDER BY bm25(memories_fts), m.updated_at DESC`,
      [terms],
    );
    return selectWithinBudget(result.values ?? [], maxCharacters);
  } catch {
    // FTS5 is available on Android and current sql.js builds; this keeps old
    // web databases usable if an embedded SQLite build lacks the extension.
    const result = await getDatabase().query(
      'SELECT * FROM memories ORDER BY updated_at DESC',
    );
    const queryWords = new Set(terms.split(' OR ').map((term) => term.slice(0, -1)));
    const ranked = (result.values ?? []).map((memory) => ({
      memory,
      score: [...queryWords].filter((word) =>
        `${memory.category} ${memory.content}`.toLowerCase().includes(word),
      ).length,
    })).filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || b.memory.updated_at.localeCompare(a.memory.updated_at));
    return selectWithinBudget(ranked.map(({ memory }) => memory), maxCharacters);
  }
}

function selectWithinBudget(memories, maxCharacters) {
  const selected = [];
  let characters = 0;
  for (const memory of memories) {
    const size = memory.category.length + memory.content.length + 12;
    if (selected.length && characters + size > maxCharacters) break;
    selected.push(memory);
    characters += size;
  }
  return selected;
}

export async function getMemory(id) {
  const memoryId = requireText(id, 'Memory ID', 80);
  const result = await getDatabase().query(
    'SELECT * FROM memories WHERE id = ?',
    [memoryId],
  );
  const memory = result.values?.[0];

  if (!memory) {
    throw new Error('That memory no longer exists.');
  }

  return memory;
}

export async function createMemory(input, { id } = {}) {
  const memory = normalizeMemory(input);
  const now = new Date().toISOString();
  const row = {
    id: id === undefined ? createId() : requireText(id, 'Memory ID', 80),
    ...memory,
    created_at: now,
    updated_at: now,
  };

  if (id !== undefined) {
    const existing = await getDatabase().query(
      'SELECT * FROM memories WHERE id = ?',
      [row.id],
    );
    const current = existing.values?.[0];
    if (current) {
      if (current.category !== row.category || current.content !== row.content) {
        throw new Error('This memory suggestion conflicts with an existing memory.');
      }
      return current;
    }
  }

  await getDatabase().run(
    `INSERT INTO memories (id, category, content, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
    [row.id, row.category, row.content, row.created_at, row.updated_at],
  );

  return row;
}

export async function updateMemory(id, input) {
  const memory = normalizeMemory(input);
  const memoryId = requireText(id, 'Memory ID', 80);
  const result = await getDatabase().run(
    `UPDATE memories
     SET category = ?, content = ?, updated_at = ?
     WHERE id = ?`,
    [memory.category, memory.content, new Date().toISOString(), memoryId],
  );

  if (result.changes?.changes !== 1) {
    throw new Error('Memory could not be updated because it no longer exists.');
  }

  return getMemory(memoryId);
}

export async function deleteMemory(id) {
  const memoryId = requireText(id, 'Memory ID', 80);
  const result = await getDatabase().run(
    'DELETE FROM memories WHERE id = ?',
    [memoryId],
  );

  if (result.changes?.changes !== 1) {
    throw new Error('Memory could not be deleted because it no longer exists.');
  }
}
