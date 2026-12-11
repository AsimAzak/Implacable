import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  optionalText,
  requireText,
  validateDateOnly,
  ValidationError,
} from './validation.js';
import { invalidateDailyBriefingCache } from './settings.js';

const GoogleCalendar = registerPlugin('GoogleCalendar');
const EVENT_PATH = '/calendar/v3/calendars/primary/events';
const CACHE_DURATION_MS = 60_000;
const eventCache = new Map();

export class CalendarError extends Error {
  constructor(message, code = 'CALENDAR_ERROR', status = null) {
    super(message);
    this.name = 'CalendarError';
    this.code = code;
    this.status = status;
  }
}

function isAndroid() {
  return Capacitor.getPlatform() === 'android';
}

function requireAndroid() {
  if (!isAndroid()) {
    throw new CalendarError(
      'Google Calendar integration is available in the Android app.',
      'PLATFORM_UNSUPPORTED',
    );
  }
}

function parseResponse(result, allowStatuses = []) {
  const status = Number(result.status);
  let body = null;
  if (result.body) {
    try {
      body = JSON.parse(result.body);
    } catch (error) {
      throw new CalendarError(
        'Google Calendar returned an unreadable response.',
        'INVALID_RESPONSE',
        status,
      );
    }
  }

  if ((status < 200 || status >= 300) && !allowStatuses.includes(status)) {
    const message =
      body?.error?.message ||
      `Google Calendar request failed with status ${status}.`;
    const code = status === 401 ? 'AUTH_REQUIRED' : 'API_ERROR';
    throw new CalendarError(message, code, status);
  }

  return { status, body };
}

async function requestCalendar(path, { method = 'GET', body, allowStatuses = [] } = {}) {
  requireAndroid();

  let result;
  try {
    result = await GoogleCalendar.request({
      path,
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    const code = error?.code || 'REQUEST_FAILED';
    throw new CalendarError(
      error?.message || 'Google Calendar request failed.',
      code,
      null,
    );
  }

  return parseResponse(result, allowStatuses);
}

export async function getCalendarStatus() {
  if (!isAndroid()) {
    return { supported: false, connected: false };
  }

  try {
    const result = await GoogleCalendar.getStatus();
    return { supported: true, connected: Boolean(result.connected) };
  } catch (error) {
    throw new CalendarError(
      error?.message || 'Calendar connection status could not be checked.',
      error?.code || 'STATUS_FAILED',
    );
  }
}

export async function connectCalendar() {
  requireAndroid();
  try {
    const result = await GoogleCalendar.connect();
    return { connected: Boolean(result.connected) };
  } catch (error) {
    const code = error?.code || 'AUTH_REQUIRED';
    throw new CalendarError(
      error?.message || 'Google Calendar access was not granted.',
      code,
    );
  }
}

export async function disconnectCalendar() {
  requireAndroid();
  try {
    await GoogleCalendar.disconnect();
  } catch (error) {
    throw new CalendarError(
      error?.message || 'Google Calendar could not be disconnected.',
      error?.code || 'REVOCATION_FAILED',
    );
  }
  eventCache.clear();
}

function parseCalendarDate(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new ValidationError('Choose a valid calendar date.');
    }
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }

  const date = validateDateOnly(value, 'Calendar date');
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function getCalendarRange(dateValue, mode) {
  if (!['day', 'week'].includes(mode)) {
    throw new ValidationError('Choose a valid calendar view.');
  }

  const start = parseCalendarDate(dateValue);
  if (mode === 'week') {
    const weekday = start.getDay();
    start.setDate(start.getDate() + (weekday === 0 ? -6 : 1 - weekday));
  }

  const end = new Date(start);
  end.setDate(end.getDate() + (mode === 'week' ? 7 : 1));
  return { start, end };
}

function rangeKey(start, end) {
  return `${start.toISOString()}|${end.toISOString()}`;
}

export function getCalendarFetchRange(dateValue, mode) {
  const selectedRange = getCalendarRange(dateValue, mode);
  return mode === 'day'
    ? getCalendarRange(dateValue, 'week')
    : selectedRange;
}

export async function listCalendarEvents(dateValue, mode, { force = false } = {}) {
  if (force) {
    await invalidateDailyBriefingCache();
  }
  const { start, end } = getCalendarFetchRange(dateValue, mode);
  const key = rangeKey(start, end);
  const cached = eventCache.get(key);
  if (!force && cached && Date.now() - cached.savedAt < CACHE_DURATION_MS) {
    return cached.events;
  }

  const query = new URLSearchParams({
    timeMin: start.toISOString(),
    timeMax: end.toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '2500',
  });
  const events = [];
  let pageToken = '';

  do {
    const pageQuery = new URLSearchParams(query);
    if (pageToken) {
      pageQuery.set('pageToken', pageToken);
    }
    const { body } = await requestCalendar(`${EVENT_PATH}?${pageQuery}`);
    events.push(...(body?.items ?? []));
    pageToken = body?.nextPageToken ?? '';
  } while (pageToken);

  eventCache.set(key, { events, savedAt: Date.now() });
  return events;
}

function validateDateTimeLocal(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    throw new ValidationError(`${label} is required.`);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError(`${label} must be a valid date and time.`);
  }
  return date;
}

function addCalendarDays(value, days) {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

function eventFieldsFromForm(input) {
  const summary = requireText(input.summary, 'Title', 1024);
  const description = optionalText(input.description, 'Description', 8192);
  const location = optionalText(input.location, 'Location', 1024);
  const allDay = input.all_day === true || input.all_day === 'on';
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  let start;
  let end;

  if (allDay) {
    const startDate = validateDateOnly(input.start?.slice(0, 10), 'Start date');
    const inclusiveEndDate = validateDateOnly(input.end?.slice(0, 10), 'End date');
    if (inclusiveEndDate < startDate) {
      throw new ValidationError('The end date must not be before the start date.');
    }
    start = { date: startDate };
    end = { date: addCalendarDays(inclusiveEndDate, 1) };
  } else {
    const startDate = validateDateTimeLocal(input.start, 'Start date and time');
    const endDate = validateDateTimeLocal(input.end, 'End date and time');
    if (endDate <= startDate) {
      throw new ValidationError('The end time must be after the start time.');
    }
    start = { dateTime: startDate.toISOString(), timeZone };
    end = { dateTime: endDate.toISOString(), timeZone };
  }

  const event = { summary, description, location, start, end };
  const reminder = input.reminder_minutes;
  if (reminder !== undefined && reminder !== null && reminder !== '') {
    const minutes = Number(reminder);
    if (![5, 10, 15, 30, 60].includes(minutes)) {
      throw new ValidationError('Choose a valid event reminder.');
    }
    event.reminders = {
      useDefault: false,
      overrides: [{ method: 'popup', minutes }],
    };
  }

  return event;
}

function eventIdForTask(taskId) {
  const eventId = String(taskId).toLowerCase().replace(/-/g, '');
  if (!/^[0-9a-v]{5,1024}$/.test(eventId)) {
    throw new ValidationError('This task cannot be linked to a calendar event.');
  }
  return eventId;
}

function invalidateEventCache() {
  eventCache.clear();
}

export async function saveCalendarEvent(input, { eventId, taskId } = {}) {
  const event = eventFieldsFromForm(input);
  const stableId = eventId || (taskId ? eventIdForTask(taskId) : null);

  if (!stableId) {
    await invalidateDailyBriefingCache();
    const { body } = await requestCalendar(EVENT_PATH, {
      method: 'POST',
      body: event,
    });
    invalidateEventCache();
    return body;
  }

  if (taskId) {
    event.extendedProperties = {
      private: { shipfuTaskId: String(taskId) },
    };
  }

  const path = `${EVENT_PATH}/${encodeURIComponent(stableId)}`;
  const existing = await requestCalendar(path, {
    allowStatuses: [404],
  });

  if (existing.status === 200) {
    await invalidateDailyBriefingCache();
    const { body } = await requestCalendar(path, {
      method: 'PATCH',
      body: event,
    });
    invalidateEventCache();
    return body;
  }

  event.id = stableId;
  try {
    await invalidateDailyBriefingCache();
    const { body } = await requestCalendar(EVENT_PATH, {
      method: 'POST',
      body: event,
    });
    invalidateEventCache();
    return body;
  } catch (error) {
    if (!(error instanceof CalendarError) || error.status !== 409) {
      throw error;
    }
    await invalidateDailyBriefingCache();
    const { body } = await requestCalendar(path, {
      method: 'PATCH',
      body: event,
    });
    invalidateEventCache();
    return body;
  }
}

export async function getCalendarEvent(eventId) {
  const id = requireText(eventId, 'Event ID', 1024);
  if (!/^[a-v0-9]{5,1024}$/.test(id)) {
    throw new ValidationError('Choose a valid Google Calendar event.');
  }

  const { body } = await requestCalendar(
    `${EVENT_PATH}/${encodeURIComponent(id)}`,
  );
  return body;
}

export async function deleteCalendarEvent(eventId) {
  const id = requireText(eventId, 'Event ID', 1024);
  if (!/^[a-v0-9]{5,1024}$/.test(id)) {
    throw new ValidationError('Choose a valid Google Calendar event.');
  }
  await invalidateDailyBriefingCache();
  await requestCalendar(`${EVENT_PATH}/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  invalidateEventCache();
}

export async function checkCalendarAvailability(startValue, endValue, allDay = false) {
  let start;
  let end;

  if (allDay) {
    const startDate = validateDateOnly(startValue?.slice(0, 10), 'Start date');
    const inclusiveEndDate = validateDateOnly(endValue?.slice(0, 10), 'End date');
    if (inclusiveEndDate < startDate) {
      throw new ValidationError('The end date must not be before the start date.');
    }
    const [startYear, startMonth, startDay] = startDate.split('-').map(Number);
    const [endYear, endMonth, endDay] = addCalendarDays(inclusiveEndDate, 1)
      .split('-')
      .map(Number);
    start = new Date(startYear, startMonth - 1, startDay);
    end = new Date(endYear, endMonth - 1, endDay);
  } else {
    start = validateDateTimeLocal(startValue, 'Start date and time');
    end = validateDateTimeLocal(endValue, 'End date and time');
    if (end <= start) {
      throw new ValidationError('The end time must be after the start time.');
    }
  }

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const { body } = await requestCalendar('/calendar/v3/freeBusy', {
    method: 'POST',
    body: {
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      timeZone,
      items: [{ id: 'primary' }],
    },
  });
  return body?.calendars?.primary?.busy ?? [];
}
