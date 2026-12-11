import { getDatabase } from '../database/database.js';
import { createId, requireText, ValidationError } from './validation.js';
import { normalizeExpression } from '../character/expressions.js';

const roles = ['user', 'assistant', 'system'];

export async function listMessages(limit = 200) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
    throw new ValidationError('Message limit must be between 1 and 500.');
  }

  const result = await getDatabase().query(
    `SELECT id, role, content, created_at, expression FROM (
      SELECT rowid AS sequence, id, role, content, created_at, expression
      FROM conversations
      ORDER BY created_at DESC, rowid DESC
      LIMIT ?
    ) ORDER BY created_at ASC, sequence ASC`,
    [limit],
  );

  return result.values ?? [];
}

export async function getConversationSummary() {
  const result = await getDatabase().query(
    'SELECT summary, covered_through FROM conversation_context WHERE id = 1',
  );
  return result.values?.[0] ?? { summary: '', covered_through: null };
}

/** Incremental local compaction. The full archive is never changed or deleted. */
export async function updateConversationSummary(messages, keepRecent = 16) {
  if (!Array.isArray(messages) || messages.length <= keepRecent) {
    return getConversationSummary();
  }
  const older = messages.slice(0, -keepRecent);
  const current = await getConversationSummary();
  const covered = current.covered_through;
  const newMessages = older.filter((message) => !covered || message.created_at > covered);
  if (!newMessages.length) return current;
  const additions = newMessages.map((message) =>
    `${message.role === 'user' ? 'Commander' : 'Implacable'}: ${message.content}`,
  ).join('\n');
  const summary = [current.summary, additions].filter(Boolean).join('\n').slice(-7000);
  const coveredThrough = newMessages.at(-1).created_at;
  await getDatabase().run(
    `INSERT INTO conversation_context (id, summary, covered_through, updated_at)
     VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET summary = excluded.summary,
       covered_through = excluded.covered_through, updated_at = excluded.updated_at`,
    [summary, coveredThrough, new Date().toISOString()],
  );
  return { summary, covered_through: coveredThrough };
}

export async function addMessage(role, content, { expression } = {}) {
  if (!roles.includes(role)) {
    throw new ValidationError('Choose a valid conversation role.');
  }

  const message = requireText(content, 'Message', 4000);
  const row = {
    id: createId(),
    role,
    content: message,
    created_at: new Date().toISOString(),
    expression: role === 'assistant' && expression ? normalizeExpression(expression) : null,
  };

  await getDatabase().run(
    'INSERT INTO conversations (id, role, content, created_at, expression) VALUES (?, ?, ?, ?, ?)',
    [row.id, row.role, row.content, row.created_at, row.expression],
  );

  return row;
}

export async function ensureWelcomeMessage(content) {
  const result = await getDatabase().query(
    'SELECT COUNT(*) AS message_count FROM conversations',
  );
  const count = Number(result.values?.[0]?.message_count ?? 0);

  if (count === 0) {
    await addMessage('assistant', content);
  }
}

export async function clearConversation() {
  await getDatabase().run('DELETE FROM conversations');
  await getDatabase().run('DELETE FROM conversation_context');
}
