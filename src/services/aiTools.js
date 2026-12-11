import { getCalendarEvent, listCalendarEvents, saveCalendarEvent, deleteCalendarEvent, checkCalendarAvailability } from './calendar.js';
import { listTasks, getTask, createTask, updateTask, setTaskStatus, deleteTask, TASK_PRIORITIES, TASK_STATUSES, TASK_SORTS } from './tasks.js';
import { createMemory, deleteMemory, getMemory, searchMemories, updateMemory } from './memory.js';
import {
  createNotebookEntry,
  NOTEBOOK_TYPES,
  searchNotebookForAI,
} from './notebook.js';
import { requireText, validateDateOnly, ValidationError } from './validation.js';
import { stableResourceId } from './aiContext.js';

const MEMORY_CATEGORIES = [
  'preference',
  'objective',
  'commitment',
  'project',
  'responsibility',
  'context',
];

const string = (description, values) => ({
  type: 'string',
  description,
  ...(values ? { enum: values } : {}),
});

const nullableString = (description) => ({
  type: ['string', 'null'],
  description,
});

const tool = (name, description, properties) => ({
  type: 'function',
  name,
  description,
  strict: true,
  parameters: {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  },
});

const taskTools = [
  tool(
    'create_task',
    'Create a local task. This does not schedule a calendar event.',
    {
      title: string('A concise task title.'),
      description: string('Task details, or an empty string.'),
      priority: string('Task priority.', TASK_PRIORITIES),
      due_date: nullableString('Due date in YYYY-MM-DD format, or null.'),
    },
  ),
  tool('get_tasks', 'Retrieve actual local tasks.', {
    status: string('Which task status to retrieve.', ['pending', 'completed', 'all']),
    sort: string('Task ordering.', TASK_SORTS),
  }),
  tool(
    'update_task',
    'Edit an existing task. Retrieve tasks first and preserve fields not being changed.',
    {
      task_id: string('The exact local task ID returned by get_tasks.'),
      title: string('The task title.'),
      description: string('Task details, or an empty string.'),
      priority: string('Task priority.', TASK_PRIORITIES),
      due_date: nullableString('Due date in YYYY-MM-DD format, or null.'),
    },
  ),
  tool('complete_task', 'Mark an existing local task completed.', {
    task_id: string('The exact local task ID returned by get_tasks.'),
  }),
  tool('delete_task', 'Delete a local task after Commander confirmation.', {
    task_id: string('The exact local task ID returned by get_tasks.'),
  }),
];

const calendarTools = [
  tool('get_calendar_events', 'Retrieve events from the connected primary Google Calendar.', {
    date: string('Local date in YYYY-MM-DD format.'),
    mode: string('Calendar range to retrieve.', ['day', 'week']),
  }),
  tool('create_calendar_event', 'Propose a new event on the primary Google Calendar. Always confirm with Commander before creating it.', {
    title: string('Event title.'),
    description: string('Event details, or an empty string.'),
    location: string('Event location, or an empty string.'),
    start: string('Local YYYY-MM-DDTHH:mm for a timed event, or YYYY-MM-DD for an all-day event.'),
    end: string('Local YYYY-MM-DDTHH:mm for a timed event, or YYYY-MM-DD for an all-day event.'),
    all_day: { type: 'boolean', description: 'Whether this is an all-day event.' },
    reminder_minutes: { type: ['integer', 'null'], description: 'Reminder minutes (5, 10, 15, 30, or 60), or null.' },
  }),
  tool('update_calendar_event', 'Propose changes to an existing event. Always confirm with Commander before changing it.', {
    event_id: string('The exact primary-calendar event ID returned by get_calendar_events.'),
    title: string('Event title.'),
    description: string('Event details, or an empty string.'),
    location: string('Event location, or an empty string.'),
    start: string('Local YYYY-MM-DDTHH:mm for a timed event, or YYYY-MM-DD for an all-day event.'),
    end: string('Local YYYY-MM-DDTHH:mm for a timed event, or YYYY-MM-DD for an all-day event.'),
    all_day: { type: 'boolean', description: 'Whether this is an all-day event.' },
    reminder_minutes: { type: ['integer', 'null'], description: 'Reminder minutes (5, 10, 15, 30, or 60), or null.' },
  }),
  tool('delete_calendar_event', 'Delete an event from the primary Google Calendar after Commander confirmation.', {
    event_id: string('The exact event ID returned by get_calendar_events.'),
  }),
  tool('check_calendar_availability', 'Check busy intervals on the primary calendar without changing it.', {
    start: string('Local YYYY-MM-DDTHH:mm for a timed interval, or YYYY-MM-DD for an all-day interval.'),
    end: string('Local YYYY-MM-DDTHH:mm for a timed interval, or YYYY-MM-DD for an all-day interval.'),
    all_day: { type: 'boolean', description: 'Whether the interval is all-day.' },
  }),
];

const notebookTools = [
  tool(
    'save_notebook_entry',
    'Save an entry in the Commander\'s local Notebook. Saving never creates a calendar event, a Tasks-screen task, or a memory. Use entry_type "task" or "reminder" only when the Commander explicitly asks for a notebook task or reminder.',
    {
      entry_type: string('Kind of entry.', NOTEBOOK_TYPES),
      title: string('A short descriptive title.'),
      content: string('The details to keep, in the Commander\'s own meaning, or an empty string.'),
      category: string('A short category such as General, Projects, Vehicle, Study, Home, or Personal.'),
      tags: { type: 'array', items: { type: 'string' }, description: 'Up to five short lowercase tags, or an empty array.' },
      due_date: nullableString('Due date in YYYY-MM-DD format only when the Commander stated one, otherwise null.'),
    },
  ),
  tool('search_notebook', 'Search the Commander\'s saved Notebook entries.', {
    query: string('Words describing the note, idea, reference, or observation to find.'),
  }),
];

const memoryTools = [
  tool('retrieve_memories', 'Retrieve relevant Commander-approved memory notes.', {
    query: string('Words describing the preference, objective, commitment, or context to find.'),
  }),
  tool('suggest_memory_update', 'Suggest one durable memory for explicit Commander approval. Never save a detail without confirmation.', {
    memory_id: nullableString('Existing memory ID to update, or null to suggest a new memory.'),
    category: string('Memory category.', MEMORY_CATEGORIES),
    content: string('One concise, durable memory.'),
    reason: string('Why this is useful to remember.'),
  }),
];

function keysMatch(value, requiredKeys) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === requiredKeys.length &&
    requiredKeys.every((key) => Object.hasOwn(value, key))
  );
}

function parseArguments(raw, requiredKeys) {
  let value;
  try {
    value = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    throw new ValidationError('The requested action had invalid arguments.');
  }
  if (!keysMatch(value, requiredKeys)) {
    throw new ValidationError('The requested action had missing or unexpected fields.');
  }
  return value;
}

function text(value, label, maximumLength) {
  return requireText(value, label, maximumLength);
}

function optionalString(value, label, maximumLength) {
  if (typeof value !== 'string') {
    throw new ValidationError(`${label} must be text.`);
  }
  if (value.length > maximumLength) {
    throw new ValidationError(`${label} must be ${maximumLength} characters or fewer.`);
  }
  return value.trim();
}

function nullableDate(value, label) {
  if (value === null) {
    return null;
  }
  const date = validateDateOnly(value, label);
  if (!date) {
    throw new ValidationError(`${label} must be a date or null.`);
  }
  return date;
}

function validateCalendarInput(args) {
  if (typeof args.all_day !== 'boolean') {
    throw new ValidationError('Choose whether the event is all-day.');
  }
  const start = text(args.start, 'Start time', 32);
  const end = text(args.end, 'End time', 32);
  if (args.all_day) {
    validateDateOnly(start, 'Start date');
    validateDateOnly(end, 'End date');
  } else {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(start) ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(end)) {
      throw new ValidationError('Timed events need local dates in YYYY-MM-DDTHH:mm format.');
    }
  }
  const reminder = args.reminder_minutes;
  if (reminder !== null && ![5, 10, 15, 30, 60].includes(reminder)) {
    throw new ValidationError('Choose a supported reminder interval.');
  }
  return {
    summary: text(args.title, 'Title', 1024),
    description: optionalString(args.description, 'Description', 8192),
    location: optionalString(args.location, 'Location', 1024),
    start,
    end,
    all_day: args.all_day,
    reminder_minutes: reminder === null ? '' : reminder,
  };
}

function taskInput(args) {
  return {
    title: text(args.title, 'Title', 160),
    description: optionalString(args.description, 'Description', 1000),
    priority: TASK_PRIORITIES.includes(args.priority)
      ? args.priority
      : (() => { throw new ValidationError('Choose a supported task priority.'); })(),
    due_date: nullableDate(args.due_date, 'Due date'),
  };
}

function requireConfirmation(context, message) {
  if (typeof context.confirm !== 'function') {
    throw new Error('Confirmation is unavailable; no change was made.');
  }
  return context.confirm(message);
}

function safeEvent(event) {
  return {
    id: event.id,
    title: event.summary || 'Untitled event',
    description: String(event.description || '').slice(0, 1000),
    location: event.location || '',
    start: event.start,
    end: event.end,
    recurring: Boolean(event.recurringEventId || event.recurrence?.length),
  };
}

function eventInput(args) {
  return validateCalendarInput(args);
}

export function getAITools({ calendarAvailable, memoryEnabled, intent = {
  task: true,
  calendar: calendarAvailable,
  memory: memoryEnabled,
} }) {
  return [
    ...(intent.task ? taskTools : []),
    ...(calendarAvailable && intent.calendar ? calendarTools : []),
    ...(memoryEnabled && intent.memory ? memoryTools : []),
  ];
}

export function getNotebookAITools() {
  return notebookTools;
}

export async function executeAITool(name, rawArguments, context) {
  const toolDefinitions = [...getAITools(context), ...notebookTools];
  const definition = toolDefinitions.find((item) => item.name === name);
  if (!definition) {
    return { ok: false, error: 'That operation is unavailable in this app state.' };
  }

  const keys = Object.keys(definition.parameters.properties);
  try {
    const args = parseArguments(rawArguments, keys);
    const messageId = text(context.userMessageId, 'Conversation message ID', 80);

    switch (name) {
      case 'create_task': {
        const input = taskInput(args);
        const id = await stableResourceId(messageId, name, input, 'task');
        const task = await createTask(input, { id });
        return { ok: true, changed: true, task };
      }
      case 'get_tasks': {
        if (!['all', ...TASK_STATUSES].includes(args.status) || !TASK_SORTS.includes(args.sort)) {
          throw new ValidationError('Choose a valid task filter.');
        }
        const tasks = await listTasks({ status: args.status, sort: args.sort });
        return {
          ok: true,
          tasks: tasks.slice(0, 100),
          total: tasks.length,
          truncated: tasks.length > 100,
        };
      }
      case 'update_task': {
        const id = text(args.task_id, 'Task ID', 80);
        const current = await getTask(id);
        const input = taskInput(args);
        if (input.due_date !== current.due_date &&
            !requireConfirmation(
              context,
              `Change "${current.title}" due date from ${current.due_date || 'none'} to ${input.due_date || 'none'}?`,
            )) {
          return { ok: false, cancelled: true, error: 'Commander declined the due-date change.' };
        }
        const task = await updateTask(id, input);
        return { ok: true, changed: true, task };
      }
      case 'complete_task': {
        const task = await setTaskStatus(text(args.task_id, 'Task ID', 80), 'completed');
        return { ok: true, changed: true, task };
      }
      case 'delete_task': {
        const task = await getTask(text(args.task_id, 'Task ID', 80));
        if (!requireConfirmation(context, `Delete the task "${task.title}"? This cannot be undone.`)) {
          return { ok: false, cancelled: true, error: 'Commander declined the task deletion.' };
        }
        await deleteTask(task.id);
        return { ok: true, changed: true, deleted: task.title };
      }
      case 'get_calendar_events': {
        if (context.calendarAvailable !== true) {
          throw new Error('Connect Google Calendar before requesting events.');
        }
        const date = validateDateOnly(args.date, 'Calendar date');
        if (!date || !['day', 'week'].includes(args.mode)) {
          throw new ValidationError('Choose a valid date and calendar view.');
        }
        const events = await listCalendarEvents(date, args.mode);
        return {
          ok: true,
          date,
          mode: args.mode,
          events: events.slice(0, 100).map(safeEvent),
          total: events.length,
          truncated: events.length > 100,
        };
      }
      case 'create_calendar_event': {
        if (context.calendarAvailable !== true) {
          throw new Error('Connect Google Calendar before creating an event.');
        }
        const input = eventInput(args);
        const id = await stableResourceId(messageId, name, input, 'event');
        if (!requireConfirmation(
          context,
          `Create "${input.summary}" on Google Calendar for ${input.start}–${input.end}?`,
        )) {
          return { ok: false, cancelled: true, error: 'Commander declined the event creation.' };
        }
        const event = await saveCalendarEvent(input, { eventId: id });
        return { ok: true, changed: true, event: safeEvent(event) };
      }
      case 'update_calendar_event': {
        if (context.calendarAvailable !== true) {
          throw new Error('Connect Google Calendar before editing an event.');
        }
        const id = text(args.event_id, 'Event ID', 1024);
        const current = await getCalendarEvent(id);
        const input = eventInput(args);
        if (!requireConfirmation(
          context,
          `Update "${current.summary || 'Untitled event'}" to "${input.summary}" at ${input.start}–${input.end}?`,
        )) {
          return { ok: false, cancelled: true, error: 'Commander declined the calendar change.' };
        }
        const event = await saveCalendarEvent(input, { eventId: id });
        return { ok: true, changed: true, event: safeEvent(event) };
      }
      case 'delete_calendar_event': {
        if (context.calendarAvailable !== true) {
          throw new Error('Connect Google Calendar before deleting an event.');
        }
        const event = await getCalendarEvent(text(args.event_id, 'Event ID', 1024));
        if (!requireConfirmation(
          context,
          `Delete "${event.summary || 'Untitled event'}" from Google Calendar?`,
        )) {
          return { ok: false, cancelled: true, error: 'Commander declined the event deletion.' };
        }
        await deleteCalendarEvent(event.id);
        return { ok: true, changed: true, deleted: event.summary || 'Untitled event' };
      }
      case 'check_calendar_availability': {
        if (context.calendarAvailable !== true) {
          throw new Error('Connect Google Calendar before checking availability.');
        }
        if (typeof args.all_day !== 'boolean') {
          throw new ValidationError('Choose whether the interval is all-day.');
        }
        const busy = await checkCalendarAvailability(args.start, args.end, args.all_day);
        return { ok: true, busy };
      }
      case 'save_notebook_entry': {
        if (!Array.isArray(args.tags) || args.tags.some((tag) => typeof tag !== 'string')) {
          throw new ValidationError('Tags must be a list of text values.');
        }
        const input = {
          entry_type: args.entry_type,
          title: text(args.title, 'Title', 160),
          content: optionalString(args.content, 'Content', 5000),
          category: optionalString(args.category, 'Category', 60),
          tags: args.tags.slice(0, 8),
          due_date: nullableDate(args.due_date, 'Due date'),
        };
        const id = await stableResourceId(messageId, name, input, 'notebook');
        const entry = await createNotebookEntry(input, { id, source: 'chat' });
        return {
          ok: true,
          changed: ['task', 'reminder'].includes(entry.entry_type) && entry.due_date !== null,
          notebookChanged: true,
          entry: {
            id: entry.id,
            entry_type: entry.entry_type,
            title: entry.title,
            category: entry.category,
            due_date: entry.due_date,
          },
        };
      }
      case 'search_notebook': {
        const entries = await searchNotebookForAI(text(args.query, 'Notebook search', 300));
        return {
          ok: true,
          entries: entries.map(({ id, entry_type, title, content, category, tagList, due_date, completed }) => ({
            id,
            entry_type,
            title,
            content: content.slice(0, 600),
            category,
            tags: tagList,
            due_date,
            completed,
          })),
        };
      }
      case 'retrieve_memories': {
        if (context.memoryEnabled !== true) {
          throw new Error('Persistent memory is disabled in Implacable settings.');
        }
        const query = text(args.query, 'Memory search', 500);
        const memories = await searchMemories(query);
        return {
          ok: true,
          memories: memories.map(
            ({ id, category, content, updated_at }) => ({ id, category, content, updated_at }),
          ),
        };
      }
      case 'suggest_memory_update': {
        if (context.memoryEnabled !== true) {
          throw new Error('Persistent memory is disabled in Implacable settings.');
        }
        const category = MEMORY_CATEGORIES.includes(args.category)
          ? args.category
          : (() => { throw new ValidationError('Choose a supported memory category.'); })();
        const content = text(args.content, 'Memory', 1000);
        const reason = text(args.reason, 'Reason', 500);
        const memoryId = args.memory_id === null
          ? null
          : text(args.memory_id, 'Memory ID', 80);
        const current = memoryId ? await getMemory(memoryId) : null;
        if (current?.category === category && current.content === content) {
          return { ok: true, unchanged: true, memory: current };
        }

        const approved = requireConfirmation(
          context,
          current
            ? `Update this saved memory?\n\n${current.category}: ${current.content}\n\nNew: ${category}: ${content}\n\nReason: ${reason}`
            : `Save this memory?\n\n${category}: ${content}\n\nReason: ${reason}`,
        );
        if (!approved) {
          return { ok: false, cancelled: true, error: 'Commander declined to save the memory.' };
        }

        const memory = current
          ? await updateMemory(current.id, { category, content })
          : await createMemory(
            { category, content },
            { id: await stableResourceId(messageId, name, { category, content }, 'memory') },
          );
        return { ok: true, changed: true, memory };
      }
      default:
        return { ok: false, error: 'That operation is not available.' };
    }
  } catch (error) {
    const safeMessage =
      error instanceof ValidationError
        ? error.message
        : error?.message?.includes('no longer exists')
          ? error.message
          : error?.code === 'NETWORK_ERROR'
            ? 'Calendar is offline. No calendar change was confirmed.'
            : 'The requested operation could not be completed. No success is confirmed.';
    return { ok: false, error: safeMessage };
  }
}
