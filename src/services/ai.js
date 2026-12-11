import { getCalendarStatus } from './calendar.js';
import { createConversationInstructions } from './aiPrompt.js';
import { compactConversation, detectRequestIntent } from './aiContext.js';
import { executeAITool, getAITools, getNotebookAITools } from './aiTools.js';
import {
  getAISettings,
  getOpenAINativePlugin,
} from './aiSettings.js';
import { listMessages, updateConversationSummary } from './conversations.js';
import { searchMemories } from './memory.js';
import { findRelevantNotebookEntries } from './notebook.js';
import { detectHabitIntent, getHabitSummaryForAI } from './habits.js';
import { recordAPIUsage } from './usage.js';
import { localDateString } from './validation.js';
import {
  createExpressionStreamFilter,
  extractExpression,
} from '../character/expressions.js';

const OpenAI = getOpenAINativePlugin();
const MAX_TOOL_ROUNDS = 5;
const MAX_OUTPUT_TOKENS = 800;

function localTimeString() {
  return new Intl.DateTimeFormat(undefined, { timeStyle: 'long' }).format(new Date());
}

export class AIError extends Error {
  constructor(message, code = 'AI_ERROR', status = null, options = {}) {
    super(message, options);
    this.name = 'AIError';
    this.code = code;
    this.status = status;
  }
}

function apiErrorMessage(status) {
  if (status === 401) {
    return ['INVALID_API_KEY', 'OpenAI rejected the saved API key. Replace it in Implacable settings.'];
  }
  if (status === 403) {
    return ['ACCESS_DENIED', 'OpenAI denied access to this model or project. Check your account and model access.'];
  }
  if (status === 429) {
    return ['RATE_LIMITED', 'OpenAI is rate-limiting this account or its usage limit has been reached. Try again later.'];
  }
  if (status === 400) {
    return ['REQUEST_REJECTED', 'OpenAI could not accept this request. Check the selected model and settings.'];
  }
  if (status >= 500) {
    return ['SERVICE_UNAVAILABLE', 'OpenAI is temporarily unavailable. Try again shortly.'];
  }
  return ['API_ERROR', 'OpenAI could not complete the request. Check the AI settings and try again.'];
}

function parseResponse(result) {
  let response;
  try {
    response = JSON.parse(result.body);
  } catch (error) {
    throw new AIError('OpenAI returned an unreadable response.', 'INVALID_RESPONSE', result.status, { cause: error });
  }

  if (result.status < 200 || result.status >= 300) {
    const [code, message] = apiErrorMessage(result.status);
    throw new AIError(message, code, result.status);
  }
  if (response.status === 'failed') {
    const [code, message] = apiErrorMessage(
      Number(response.error?.code) || 0,
    );
    throw new AIError(message, code);
  }
  return response;
}

function normalizeNativeError(error) {
  if (error instanceof AIError) {
    return error;
  }

  const code = error?.code || 'REQUEST_FAILED';
  const messages = {
    API_KEY_MISSING: 'Add an OpenAI API key in Implacable settings to continue.',
    NETWORK_ERROR: 'Implacable could not reach OpenAI. Check your connection and try again.',
    SECURE_STORAGE_ERROR: 'The saved API key is unavailable. Re-enter it in Implacable settings.',
    INVALID_REQUEST: 'Implacable could not prepare that request. Try a shorter message.',
  };
  return new AIError(
    messages[code] || 'Implacable could not complete the AI request. Try again.',
    code,
    null,
    { cause: error },
  );
}

function outputText(response) {
  if (typeof response.output_text === 'string') {
    return response.output_text.trim();
  }
  const text = (response.output ?? [])
    .filter((item) => item.type === 'message')
    .flatMap((item) => item.content ?? [])
    .filter((item) => item.type === 'output_text')
    .map((item) => item.text)
    .join('')
    .trim();
  return text;
}

async function createResponse(
  input,
  instructions,
  settings,
  tools = [],
  onTextDelta,
  requestType = 'conversation',
) {
  if (!settings.supported) {
    throw new AIError('OpenAI chat is available in the Android app.', 'PLATFORM_UNSUPPORTED');
  }
  if (!settings.configured) {
    throw new AIError('Add an OpenAI API key in Implacable settings to continue.', 'API_KEY_MISSING');
  }

  const requestId = globalThis.crypto.randomUUID().replace(/-/g, '');
  let listener;
  try {
    if (typeof onTextDelta === 'function') {
      listener = await OpenAI.addListener('responseDelta', (event) => {
        if (event.requestId === requestId && typeof event.delta === 'string') {
          onTextDelta(event.delta);
        }
      });
    }

    const body = {
      model: settings.model,
      instructions,
      input,
      store: false,
      stream: true,
      max_output_tokens: MAX_OUTPUT_TOKENS,
      temperature: settings.temperature,
    };
    if (tools.length) {
      body.tools = tools;
      body.tool_choice = 'auto';
    }

    const result = await OpenAI.createResponse({
      body: JSON.stringify(body),
      requestId,
    });
    const response = parseResponse(result);
    await recordAPIUsage({
      model: settings.model,
      usage: response.usage,
      requestType,
      toolUsage: tools.map((tool) => tool.name),
    });
    return response;
  } catch (error) {
    throw normalizeNativeError(error);
  } finally {
    if (listener) {
      await listener.remove();
    }
  }
}

export async function testOpenAIConnection(settings) {
  const activeSettings = settings ?? await getAISettings();
  if (!activeSettings.configured) {
    throw new AIError('Save an OpenAI API key before testing the connection.', 'API_KEY_MISSING');
  }
  const response = await createResponse(
    [{ role: 'user', content: 'Reply with a brief connection confirmation.' }],
    'You are testing the OpenAI connection. Reply with only a short confirmation.',
    activeSettings,
  );
  if (!outputText(response)) {
    throw new AIError('OpenAI connected but returned no text. Try the test again.', 'EMPTY_RESPONSE');
  }
  return true;
}

export async function generateBriefingText(data, settings) {
  const response = await createResponse(
    [{ role: 'user', content: JSON.stringify(data) }],
    [
      createConversationInstructions({
        calendarStatus: data.calendar?.status || 'unavailable',
        localDate: data.date,
        localTime: localTimeString(),
        timeZone: data.time_zone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      }),
      'Prepare a concise morning briefing: a short, personal introduction in your own voice, then the practical points in a readable list. Cover only what the data contains: today’s calendar events, overdue tasks, tasks due today, upcoming deadlines, other unfinished tasks worth attention, notebook reminders, and scheduled habits. Never mention a category that is empty (do not say that nothing exists in it), except to say plainly that no events are scheduled when the calendar is connected and empty.',
      'Use only the supplied JSON data. Never invent events, deadlines, task status, habits, or user details.',
      'If calendar.status is not "connected", say plainly that the calendar could not be checked or is not connected. If events is an empty array while connected, say no events are scheduled today. Never scold the Commander about habits or unfinished items. Keep the whole briefing under 180 words.',
    ].join('\n\n'),
    settings,
    [],
    undefined,
    'briefing',
  );
  const text = outputText(response);
  if (!text) {
    throw new AIError('Implacable could not produce a briefing. The local summary remains available.', 'EMPTY_RESPONSE');
  }
  return text;
}

export async function generateReviewText(data, settings) {
  const response = await createResponse(
    [{ role: 'user', content: JSON.stringify(data) }],
    [
      createConversationInstructions({
        calendarStatus: data.calendarToday?.status || 'unavailable',
        localDate: data.date,
        localTime: localTimeString(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      }),
      'Write a brief evening review commentary in your own voice about the supplied day: what was completed, what remains, habits, focus time, and tomorrow’s commitments. Two short paragraphs at most, under 120 words.',
      'Use only the supplied JSON data and invent nothing. Do not reschedule or promise to reschedule anything; the Commander decides that. Be honest and steady; never shame missed habits or unfinished tasks.',
    ].join('\n\n'),
    settings,
    [],
    undefined,
    'review',
  );
  const text = outputText(response);
  if (!text) {
    throw new AIError('Implacable could not produce review commentary. The summary above remains accurate.', 'EMPTY_RESPONSE');
  }
  return text;
}

export async function respondToMessage(userMessageId, { onTextDelta, onToolStage, onExpression } = {}) {
  const settings = await getAISettings();
  if (!settings.configured) {
    throw new AIError('Add an OpenAI API key in Implacable settings to continue.', 'API_KEY_MISSING');
  }

  const messages = await listMessages(200);
  const currentMessage = messages.find(
    (message) => message.id === userMessageId && message.role === 'user',
  );
  if (!currentMessage) {
    throw new AIError('That saved Commander message could not be found.', 'MESSAGE_MISSING');
  }

  let calendarStatus = 'not_connected';
  if (settings.supported) {
    try {
      calendarStatus = (await getCalendarStatus()).connected
        ? 'connected'
        : 'not_connected';
    } catch {
      calendarStatus = 'unavailable';
    }
  }
  const calendarAvailable = calendarStatus === 'connected';
  const intent = detectRequestIntent(currentMessage.content);
  const relevantMemories = settings.memoryEnabled
    ? await searchMemories(currentMessage.content)
    : [];
  // Local-only lookups: they add context but never trigger a network request.
  const notebookEntries = await findRelevantNotebookEntries(currentMessage.content, {
    minMatches: intent.notebook ? 1 : 2,
  }).catch(() => []);
  const habits = detectHabitIntent(currentMessage.content)
    ? await getHabitSummaryForAI().catch(() => [])
    : [];
  const conversationSummary = await updateConversationSummary(messages);
  const history = compactConversation(messages);
  const instructions = createConversationInstructions({
    memories: relevantMemories,
    calendarStatus,
    localDate: localDateString(),
    localTime: localTimeString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    conversationSummary: conversationSummary.summary,
    notebookEntries,
    habits,
    includeExpression: true,
  });
  const tools = [
    ...getAITools({
      calendarAvailable,
      memoryEnabled: settings.memoryEnabled,
      intent,
    }),
    ...(intent.notebook ? getNotebookAITools() : []),
  ];
  let input = history;
  let dataChanged = false;
  let notebookChanged = false;
  const executedCalls = new Map();
  let totalCalls = 0;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const streamFilter = createExpressionStreamFilter({
      onText: onTextDelta,
      onExpression,
    });
    const response = await createResponse(
      input,
      instructions,
      settings,
      tools,
      typeof onTextDelta === 'function' ? (delta) => streamFilter.push(delta) : undefined,
      intent.task || intent.calendar || intent.memory || intent.notebook ? 'tool_request' : 'conversation',
    );
    streamFilter.finish();
    const calls = (response.output ?? []).filter(
      (item) => item.type === 'function_call',
    );

    if (!calls.length) {
      const { text, expression } = extractExpression(outputText(response));
      if (!text) {
        throw new AIError('Implacable received no reply text. Please retry.', 'EMPTY_RESPONSE');
      }
      return { text, expression, dataChanged, notebookChanged };
    }

    if (typeof onToolStage === 'function') {
      onToolStage();
    }
    input = [...input, ...(response.output ?? [])];

    for (const call of calls) {
      totalCalls += 1;
      if (totalCalls > 12 || typeof call.call_id !== 'string') {
        throw new AIError(
          'Implacable could not safely finish the requested actions. Please try a simpler request.',
          'TOOL_LIMIT',
        );
      }

      let result = executedCalls.get(call.call_id);
      if (!result) {
        result = await executeAITool(call.name, call.arguments, {
          calendarAvailable,
          memoryEnabled: settings.memoryEnabled,
          userMessageId,
          confirm: (message) => window.confirm(message),
        });
        executedCalls.set(call.call_id, result);
      }
      dataChanged ||= result.changed === true;
      notebookChanged ||= result.notebookChanged === true;
      input.push({
        type: 'function_call_output',
        call_id: call.call_id,
        output: JSON.stringify(result),
      });
    }
  }

  throw new AIError(
    'Implacable could not finish that request in one pass. Check any confirmed changes and try again.',
    'TOOL_LIMIT',
  );
}

export function getAIErrorMessage(error) {
  return normalizeNativeError(error).message;
}
