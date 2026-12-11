import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compactConversation,
  detectRequestIntent,
  selectRelevantMemories,
  stableResourceId,
} from '../src/services/aiContext.js';
import {
  createConversationInstructions,
  createLiveApplicationContext,
  createMemoryContext,
} from '../src/services/aiPrompt.js';
import { IMPLACABLE_SYSTEM_PROMPT } from '../src/character/personality.js';
import { executeAITool, getAITools } from '../src/services/aiTools.js';

test('conversation context retains recent messages within both limits', () => {
  const messages = Array.from({ length: 30 }, (_, index) => ({
    role: index % 2 ? 'assistant' : 'user',
    content: `message-${index}`,
  }));
  const context = compactConversation(messages, {
    maxMessages: 4,
    maxCharacters: 32,
  });

  assert.deepEqual(context, messages.slice(-3));
});

test('conversation context truncates a single oversized newest message', () => {
  const context = compactConversation(
    [{ role: 'user', content: 'a'.repeat(20) }],
    { maxMessages: 2, maxCharacters: 5 },
  );

  assert.deepEqual(context, [{ role: 'user', content: 'a'.repeat(5) }]);
});

test('Implacable personality is stable and separate from memory and live context', () => {
  const instructions = createConversationInstructions({
    memories: [{ category: 'preference', content: 'Prefers concise replies' }],
    calendarStatus: 'connected',
    localDate: '2026-12-01',
    localTime: '12:34:56 AM CST',
    timeZone: 'America/Chicago',
  });

  assert.ok(createConversationInstructions().startsWith(`${IMPLACABLE_SYSTEM_PROMPT}\n\n`));
  assert.match(instructions, /only character in Shipfu/);
  assert.match(instructions, /Prefers concise replies/);
  assert.match(instructions, /2026-12-01/);
  assert.match(instructions, /12:34:56 AM CST/);
  assert.match(instructions, /America\/Chicago/);
  assert.doesNotMatch(IMPLACABLE_SYSTEM_PROMPT, /\{name\}|\{personality\}/);
  assert.match(createMemoryContext([]), /No relevant persistent memory/);
  assert.match(createLiveApplicationContext({ calendarStatus: 'unavailable' }), /could not be checked/);
});

test('memory retrieval prioritizes matching relevant words', () => {
  const memories = [
    { category: 'project', content: 'Preparing a biology exam', updated_at: '2025-01-02' },
    { category: 'preference', content: 'Prefers short answers', updated_at: '2025-01-03' },
  ];

  assert.deepEqual(
    selectRelevantMemories(memories, 'biology exam schedule'),
    [memories[0]],
  );
});

test('retry resource identifiers are stable and argument-sensitive', async () => {
  const first = await stableResourceId(
    'message-1',
    'create_task',
    { title: 'Review notes', priority: 'high' },
    'task',
  );
  const reordered = await stableResourceId(
    'message-1',
    'create_task',
    { priority: 'high', title: 'Review notes' },
    'task',
  );
  const changed = await stableResourceId(
    'message-1',
    'create_task',
    { title: 'Review chapter', priority: 'high' },
    'task',
  );

  assert.equal(first, reordered);
  assert.notEqual(first, changed);
  assert.match(first, /^t[a-v0-9]{52}$/);
});

test('calendar and memory tools are excluded unless enabled', () => {
  const names = getAITools({
    calendarAvailable: false,
    memoryEnabled: false,
  }).map((item) => item.name);

  assert.deepEqual(names, [
    'create_task',
    'get_tasks',
    'update_task',
    'complete_task',
    'delete_task',
  ]);

  const enabledNames = getAITools({
    calendarAvailable: true,
    memoryEnabled: true,
  }).map((item) => item.name);
  assert.ok(enabledNames.includes('create_calendar_event'));
  assert.ok(enabledNames.includes('suggest_memory_update'));
});

test('casual conversation does not receive productivity tool schemas', () => {
  const intent = detectRequestIntent('Work was exhausting today, and I am going to make tea.');
  assert.deepEqual(intent, { task: false, calendar: false, memory: false, notebook: false });
  assert.deepEqual(getAITools({ calendarAvailable: true, memoryEnabled: true, intent }), []);
  const request = detectRequestIntent('Remind me to submit the assignment tomorrow.');
  assert.equal(request.task, true);
});

test('tool schemas are strict and reject extra arguments before dispatch', async () => {
  const tools = getAITools({
    calendarAvailable: true,
    memoryEnabled: true,
  });
  assert.ok(tools.every((item) =>
    item.strict &&
    item.parameters.additionalProperties === false &&
    item.parameters.required.length === Object.keys(item.parameters.properties).length,
  ));

  const result = await executeAITool(
    'create_task',
    JSON.stringify({
      title: 'Review notes',
      description: '',
      priority: 'normal',
      due_date: null,
      unexpected: 'do not execute',
    }),
    { userMessageId: 'message-1' },
  );

  assert.equal(result.ok, false);
  assert.match(result.error, /missing or unexpected fields/);
});
