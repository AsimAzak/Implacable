import assert from 'node:assert/strict';
import test from 'node:test';
import { applyMigrations, createTestDatabase } from './helpers/testDatabase.js';
import {
  createNotebookEntry,
  deleteNotebookEntry,
  findRelevantNotebookEntries,
  getNotebookEntry,
  listDueNotebookEntries,
  listNotebookCategories,
  listNotebookEntries,
  rankNotebookEntries,
  setNotebookCompleted,
  setNotebookPinned,
  updateNotebookEntry,
} from '../src/services/notebook.js';
import { executeAITool, getAITools, getNotebookAITools } from '../src/services/aiTools.js';
import { detectRequestIntent } from '../src/services/aiContext.js';
import { createConversationInstructions } from '../src/services/aiPrompt.js';
import { listTasks } from '../src/services/tasks.js';
import { addMessage, listMessages } from '../src/services/conversations.js';
import { listMemories } from '../src/services/memory.js';
import { getSetting } from '../src/services/settings.js';

test('notebook supports create, edit, search, pin, complete, and delete', async () => {
  await createTestDatabase();
  const idea = await createNotebookEntry({
    entry_type: 'idea',
    title: 'Investigate ESP32 projects',
    content: 'Look at sensor boards and Wi-Fi mesh options',
    category: 'Projects',
    tags: '#ESP32, electronics, esp32',
  });
  const note = await createNotebookEntry({ title: 'Check car tires', category: 'Vehicle' });
  const reminder = await createNotebookEntry({
    entry_type: 'reminder',
    title: 'Renew registration',
    due_date: '2026-12-10',
  });

  assert.deepEqual(idea.tagList, ['esp32', 'electronics']);
  assert.equal(note.entry_type, 'note');
  assert.equal(note.pinned, false);

  assert.deepEqual((await listNotebookEntries({ search: 'esp32' })).map((e) => e.id), [idea.id]);
  assert.deepEqual((await listNotebookEntries({ search: 'wifi mesh' })).map((e) => e.id), []);
  assert.deepEqual((await listNotebookEntries({ search: 'sensor mesh' })).map((e) => e.id), [idea.id]);
  assert.deepEqual((await listNotebookEntries({ category: 'Vehicle' })).map((e) => e.id), [note.id]);
  assert.deepEqual((await listNotebookEntries({ type: 'reminder' })).map((e) => e.id), [reminder.id]);
  assert.deepEqual(await listNotebookCategories(), [
    { category: 'General', count: 1 },
    { category: 'Projects', count: 1 },
    { category: 'Vehicle', count: 1 },
  ]);

  const pinned = await setNotebookPinned(note.id, true);
  assert.equal(pinned.pinned, true);
  assert.equal((await listNotebookEntries())[0].id, note.id);

  const edited = await updateNotebookEntry(idea.id, {
    entry_type: 'idea',
    title: 'Investigate ESP32 and RP2040',
    content: '',
    category: 'Projects',
    tags: 'mcu',
  });
  assert.equal(edited.title, 'Investigate ESP32 and RP2040');
  assert.ok(edited.updated_at >= idea.updated_at);
  assert.equal(edited.created_at, idea.created_at);

  await assert.rejects(setNotebookCompleted(note.id, true), /Only tasks and reminders/);
  const done = await setNotebookCompleted(reminder.id, true);
  assert.equal(done.completed, true);
  assert.ok(done.completed_at);
  assert.deepEqual(await listDueNotebookEntries('2026-12-31'), []);

  await deleteNotebookEntry(note.id);
  await assert.rejects(getNotebookEntry(note.id), /no longer exists/);
  await assert.rejects(createNotebookEntry({ title: '  ' }), /Title is required/);
  await assert.rejects(createNotebookEntry({ title: 'x', entry_type: 'diary' }), /valid notebook entry type/);
});

test('notebook entries persist after the database is closed and reopened', async () => {
  const first = await createTestDatabase();
  const entry = await createNotebookEntry({ title: 'Survives restart', entry_type: 'reference', tags: 'a,b' });
  const bytes = first.export();

  await createTestDatabase({ bytes });
  const restored = await getNotebookEntry(entry.id);
  assert.equal(restored.title, 'Survives restart');
  assert.deepEqual(restored.tagList, ['a', 'b']);
});

test('only open notebook tasks and reminders that are due appear as due entries', async () => {
  await createTestDatabase();
  await createNotebookEntry({ entry_type: 'reminder', title: 'Past', due_date: '2026-12-01' });
  await createNotebookEntry({ entry_type: 'task', title: 'Today', due_date: '2026-12-04' });
  await createNotebookEntry({ entry_type: 'reminder', title: 'Later', due_date: '2026-12-20' });
  await createNotebookEntry({ entry_type: 'note', title: 'Dated note', due_date: '2026-12-02' });

  const due = await listDueNotebookEntries('2026-12-04');
  assert.deepEqual(due.map((entry) => entry.title), ['Past', 'Today']);
});

test('relevance ranking needs genuine word overlap and runs without any network', async () => {
  const entries = [
    { title: 'Investigate ESP32 projects', content: 'sensor boards', tags: 'esp32', category: 'Projects' },
    { title: 'Check car tires', content: '', tags: '', category: 'Vehicle' },
  ];
  assert.deepEqual(rankNotebookEntries(entries, 'What was that ESP32 project idea?', { minMatches: 1 }), [entries[0]]);
  assert.deepEqual(rankNotebookEntries(entries, 'How was your day?', { minMatches: 1 }), []);
  assert.deepEqual(rankNotebookEntries(entries, 'tell me about my car tires', { minMatches: 2 }), [entries[1]]);

  await createTestDatabase();
  await createNotebookEntry({ title: 'Investigate ESP32 projects', content: 'sensor boards' });
  const found = await findRelevantNotebookEntries('did I note something about esp32 sensor boards');
  assert.equal(found.length, 1);
  assert.deepEqual(await findRelevantNotebookEntries('good morning'), []);
});

test('chat notebook tool saves an entry without creating tasks, events, or memories, and is retry-safe', async () => {
  await createTestDatabase();
  const context = { userMessageId: 'message-1', calendarAvailable: false, memoryEnabled: true };
  const args = JSON.stringify({
    entry_type: 'idea',
    title: 'Investigate ESP32 projects',
    content: '',
    category: 'Projects',
    tags: ['esp32'],
    due_date: null,
  });

  const first = await executeAITool('save_notebook_entry', args, context);
  const retry = await executeAITool('save_notebook_entry', args, context);
  assert.equal(first.ok, true);
  assert.equal(first.changed, false, 'an undated idea must not invalidate task-based briefings');
  assert.equal(first.entry.id, retry.entry.id);

  assert.equal((await listNotebookEntries()).length, 1);
  assert.equal((await listTasks({ status: 'all' })).length, 0);
  assert.equal((await listMemories()).length, 0);

  const found = await executeAITool('search_notebook', JSON.stringify({ query: 'esp32' }), context);
  assert.equal(found.entries[0].title, 'Investigate ESP32 projects');

  const invalid = await executeAITool(
    'save_notebook_entry',
    JSON.stringify({ entry_type: 'idea', title: 'x', content: '', category: '', tags: [], due_date: 'tomorrow' }),
    { userMessageId: 'message-2' },
  );
  assert.equal(invalid.ok, false);
});

test('notebook tools are offered only for notebook-style requests and stay strict', () => {
  assert.equal(detectRequestIntent('Remember that I want to investigate ESP32 projects.').notebook, true);
  assert.equal(detectRequestIntent('Save this idea for later.').notebook, true);
  assert.equal(detectRequestIntent('Make a note that I need to check my car tires.').notebook, true);
  assert.equal(detectRequestIntent('It was a long day at work.').notebook, false);

  const tools = getNotebookAITools();
  assert.deepEqual(tools.map((tool) => tool.name), ['save_notebook_entry', 'search_notebook']);
  assert.ok(tools.every((tool) =>
    tool.strict &&
    tool.parameters.additionalProperties === false &&
    tool.parameters.required.length === Object.keys(tool.parameters.properties).length));
  // Existing selection logic is unchanged: notebook tools are added separately.
  assert.ok(!getAITools({ calendarAvailable: true, memoryEnabled: true }).some((tool) => tool.name.includes('notebook')));

  const instructions = createConversationInstructions({
    notebookEntries: [{ entry_type: 'idea', title: 'ESP32', content: 'boards', category: 'Projects' }],
  });
  assert.match(instructions, /save_notebook_entry/);
  assert.match(instructions, /never creates a calendar event/);
  assert.match(instructions, /Possibly relevant Notebook entries/);
});

test('version 2 data is preserved by the version 3 migration', async () => {
  const connection = await createTestDatabase({ upToVersion: 2 });
  const now = '2026-12-01T10:00:00.000Z';
  await connection.run(
    "INSERT INTO tasks (id, title, description, priority, status, due_date, created_at, updated_at) VALUES ('t1', 'Existing task', '', 'high', 'pending', '2026-12-05', ?, ?)",
    [now, now],
  );
  await connection.run(
    "INSERT INTO conversations (id, role, content, created_at) VALUES ('c1', 'user', 'Hello before upgrade', ?)",
    [now],
  );
  await connection.run(
    "INSERT INTO memories (id, category, content, created_at, updated_at) VALUES ('m1', 'preference', 'Likes tea', ?, ?)",
    [now, now],
  );
  await connection.run("INSERT INTO settings (key, value) VALUES ('device.notifications', '{\"enabled\":true}')");

  applyMigrations(connection, { from: 2 });

  const tasks = await listTasks({ status: 'all' });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].id, 't1');
  const messages = await listMessages();
  assert.equal(messages.length, 1);
  assert.equal(messages[0].content, 'Hello before upgrade');
  assert.equal(messages[0].expression, null);
  assert.equal((await listMemories())[0].content, 'Likes tea');
  assert.equal(await getSetting('device.notifications'), '{"enabled":true}');

  const reply = await addMessage('assistant', 'After upgrade', { expression: 'concerned' });
  assert.equal(reply.expression, 'concerned');
  assert.equal((await listMessages()).at(-1).expression, 'concerned');

  const tables = (await connection.query("SELECT name FROM sqlite_master WHERE type = 'table'")).values.map((row) => row.name);
  for (const name of ['notebook_entries', 'habits', 'habit_completions', 'focus_sessions', 'briefing_settings', 'daily_reviews']) {
    assert.ok(tables.includes(name), `${name} table missing`);
  }
});
