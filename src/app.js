import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import { icon } from './components/icons.js';
import { homePage } from './pages/home.js';
import { chatPage } from './pages/chat.js';
import { tasksPage } from './pages/tasks.js';
import { calendarPage } from './pages/calendar.js';
import { settingsPage } from './pages/settings.js';
import { implacable } from './character/implacable.js';
import { initializeDatabase } from './database/database.js';
import {
  addMessage,
  clearConversation,
  ensureWelcomeMessage,
} from './services/conversations.js';
import { deleteMemory, listMemories } from './services/memory.js';
import {
  clearOpenAIKey,
  configureOpenAIKey,
  DEFAULT_AI_SETTINGS,
  getAISettings,
  saveAISettings,
} from './services/aiSettings.js';
import {
  getAIErrorMessage,
  respondToMessage,
  testOpenAIConnection,
} from './services/ai.js';
import { getDailyBriefing } from './services/briefing.js';
import { invalidateDailyBriefingCache } from './services/settings.js';
import {
  checkCalendarAvailability,
  connectCalendar,
  deleteCalendarEvent,
  disconnectCalendar,
  getCalendarRange,
  getCalendarStatus,
  listCalendarEvents,
  saveCalendarEvent,
} from './services/calendar.js';
import {
  DEFAULT_DEVICE_SETTINGS,
  getDeviceFeatureStatus,
  getDeviceSettings,
  getNativeFeatureSnapshot,
  getPendingWidgetRoute,
  listenForWidgetRoutes,
  openNotificationSettings,
  requestNotificationPermission,
  saveDeviceSettings,
  syncNativeFeatureSnapshot,
} from './services/deviceFeatures.js';
import {
  deleteTask,
  getTask,
  getDashboardSummary,
  listTaskReminders,
  listWidgetTasks,
  setTaskStatus,
  updateTask,
  createTask,
} from './services/tasks.js';
import { localDateString } from './services/validation.js';
import { getUsageSummary, saveModelPricing } from './services/usage.js';
import { createFeatureController, isFeatureRoute } from './features.js';
import { buildNotificationPayload } from './services/digestData.js';
import {
  applyExpressionToDocument,
  handleExpressionImageError,
  preloadExpressions,
  setCurrentExpression,
} from './character/expressions.js';

const navigationItems = [
  { id: 'home', label: 'Home', icon: 'home', render: homePage },
  { id: 'chat', label: 'Chat', icon: 'chat', render: chatPage },
  { id: 'tasks', label: 'Tasks', icon: 'tasks', render: tasksPage },
  { id: 'calendar', label: 'Calendar', icon: 'calendar', render: null },
  { id: 'more', label: 'More', icon: 'grid', render: null },
];

const state = {
  calendarMode: 'day',
  calendarDate: localDateString(),
  calendarSupported: true,
  calendarConnected: false,
  calendarStatus: 'idle',
  calendarLoading: false,
  calendarEvents: [],
  calendarStale: false,
  calendarUpdatedAt: '',
  calendarRange: '',
  calendarSnapshotInitialized: false,
  calendarError: '',
  calendarSelectedEventId: '',
  calendarFormMode: '',
  calendarFormDraft: null,
  calendarEditingEvent: null,
  calendarAvailability: null,
  calendarMutationInProgress: false,
  schedulingTask: null,
  characterSkin: 'default',
  databaseStatus: 'loading',
  databaseError: '',
  aiSettings: null,
  aiSettingsMessage: '',
  aiSettingsMessageType: 'success',
  memorySettingsMessage: '',
  memorySettingsMessageType: 'success',
  deviceSettings: { ...DEFAULT_DEVICE_SETTINGS },
  deviceFeatureStatus: {
    supported: false,
    notificationsGranted: false,
    notificationsEnabled: false,
  },
  deviceSettingsMessage: '',
  deviceSettingsMessageType: 'success',
  reminderSettingsMessage: '',
  reminderSettingsMessageType: 'success',
  aiTesting: false,
  memories: [],
  usage: null,
  aiRequestInProgress: false,
  aiStreamingText: '',
  aiError: '',
  aiExpression: undefined,
  retryMessageId: '',
  dailyBriefingText: '',
  dailyBriefingStatus: 'idle',
  taskFilter: 'pending',
  taskSort: 'due',
  editingTask: null,
  screenMessage: '',
  screenMessageType: 'success',
};

let renderGeneration = 0;

const features = createFeatureController({
  renderApp: () => renderApp(),
  getRoute: () => getRoute(),
  refreshSnapshot: () => syncDeviceSnapshotSafely(),
  getAISettings: () => state.aiSettings,
  getDeviceStatus: () => state.deviceFeatureStatus,
  updateDeviceStatus: (status) => {
    state.deviceFeatureStatus = status;
  },
  resetHomeBriefing: () => resetDailyBriefingState(),
});

function getRoute() {
  const route = window.location.hash.slice(1);
  return route === 'settings' || isFeatureRoute(route) || navigationItems.some((item) => item.id === route)
    ? route
    : 'home';
}

function renderLoading() {
  return `
    <section class="page loading-state" aria-live="polite">
      <span class="loading-mark">${icon('anchor', 24)}</span>
      <h1>Preparing your workspace</h1>
      <p>Opening your private on-device storage…</p>
    </section>
  `;
}

function renderDatabaseError() {
  return `
    <section class="page error-state" role="alert">
      <p class="eyebrow">LOCAL STORAGE UNAVAILABLE</p>
      <h1>We couldn't open your workspace</h1>
      <p>${escapeHtml(state.databaseError)}</p>
      <button class="primary-button" type="button" data-db-retry>Try again</button>
    </section>
  `;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function handleCharacterBannerError(event) {
  const image = event.target;
  if (handleExpressionImageError(image)) {
    return;
  }
  if (
    !(image instanceof HTMLImageElement) ||
    !image.matches('.character-art') ||
    image.dataset.fallbackApplied
  ) {
    return;
  }

  image.dataset.fallbackApplied = 'true';
  image.src = image.dataset.defaultBanner;
}

function resetDailyBriefingState() {
  state.dailyBriefingText = '';
  state.dailyBriefingStatus = 'idle';
}

function scrollConversationToBottom() {
  requestAnimationFrame(() => {
    const composer = document.querySelector('.chat-composer');
    if (composer) {
      composer.scrollIntoView({ block: 'end', behavior: 'smooth' });
    }
  });
}

async function refreshDailyBriefing() {
  if (
    state.dailyBriefingStatus !== 'idle' ||
    state.databaseStatus !== 'ready' ||
    !state.aiSettings?.configured
  ) {
    return;
  }

  state.dailyBriefingStatus = 'loading';
  const badge = document.querySelector('.briefing-card .status-badge');
  if (badge) {
    badge.textContent = 'PREPARING';
  }

  try {
    const result = await getDailyBriefing({ aiSettings: state.aiSettings });
    state.dailyBriefingStatus = result.status;
    state.dailyBriefingText = result.text || '';
  } catch (error) {
    state.dailyBriefingStatus = 'error';
    state.dailyBriefingText = '';
    console.error('The AI daily briefing could not be refreshed.');
  }

  if (getRoute() === 'home') {
    const briefing = document.querySelector('[data-daily-briefing]');
    if (briefing && state.dailyBriefingText) {
      briefing.textContent = state.dailyBriefingText;
    }
    const currentBadge = document.querySelector('.briefing-card .status-badge');
    if (currentBadge) {
      currentBadge.textContent = state.dailyBriefingStatus === 'generated' ||
        state.dailyBriefingStatus === 'cached'
        ? 'IMPY BRIEFING'
        : 'LOCAL SUMMARY';
    }
  }
}

function calendarErrorMessage(error) {
  if (error?.code === 'NETWORK_ERROR' || navigator.onLine === false) {
    return 'Calendar is offline. Check your connection; your events have not been changed.';
  }
  if (error?.code === 'AUTH_CANCELLED') {
    return 'Google Calendar access was not granted. Connect again when you are ready.';
  }
  if (error?.code === 'AUTH_REQUIRED') {
    state.calendarConnected = false;
    return 'Google Calendar could not authorize access. Check the Android OAuth setup or reconnect your account.';
  }
  if (error?.status === 403) {
    return 'Google denied this Calendar request. Check that the Calendar API is enabled and the requested permissions were granted.';
  }
  return error instanceof Error ? error.message : 'Google Calendar could not complete that request.';
}

function addLocalDays(dateValue, days) {
  const date = new Date(`${dateValue}T00:00:00`);
  date.setDate(date.getDate() + days);
  return localDateString(date);
}

function eventStartDate(event) {
  if (event.start?.date) {
    return new Date(`${event.start.date}T09:00:00`);
  }
  const value = new Date(event.start?.dateTime);
  return Number.isNaN(value.getTime()) ? null : value;
}

function calendarWidgetSummary(events) {
  const now = new Date();
  const today = localDateString(now);
  const candidates = events
    .map((event) => ({ event, start: eventStartDate(event) }))
    .filter(({ event, start }) =>
      start &&
      (start.getTime() >= now.getTime() || event.start?.date === today),
    )
    .sort((left, right) => left.start - right.start);
  const next = candidates[0];
  if (!next) {
    return {
      title: 'No upcoming event cached',
      time: !state.calendarConnected
        ? 'Connect Google Calendar to see events'
        : state.calendarStale
          ? 'Cached; may be out of date'
          : 'Open Calendar to refresh',
    };
  }

  const title = String(next.event.summary || 'Untitled event').slice(0, 100);
  const time = next.event.start?.date
    ? `All day · ${new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(next.start)}`
    : new Intl.DateTimeFormat(undefined, {
        weekday: 'short',
        hour: 'numeric',
        minute: '2-digit',
      }).format(next.start);
  return {
    title,
    time: state.calendarStale ? `${time} · cached` : time,
  };
}

function calendarRangeCoversToday(range) {
  const [date, mode] = String(range || '').split(':');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !['day', 'week'].includes(mode)) {
    return false;
  }
  const { start, end } = getCalendarRange(date, 'week');
  const today = new Date(`${localDateString()}T00:00:00`);
  return start <= today && today < end;
}

function calendarCacheMatchesRange(range, date, mode) {
  const [cachedDate, cachedMode] = String(range || '').split(':');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(cachedDate) ||
    !['day', 'week'].includes(cachedMode) ||
    !['day', 'week'].includes(mode)
  ) {
    return false;
  }
  const cachedWeek = getCalendarRange(cachedDate, 'week');
  const requestedWeek = getCalendarRange(date, 'week');
  return cachedWeek.start.getTime() === requestedWeek.start.getTime();
}

async function syncDeviceSnapshot(eventsOverride) {
  if (Capacitor.getPlatform() !== 'android' || state.databaseStatus !== 'ready') {
    return;
  }

  const previous = await getNativeFeatureSnapshot();
  const events = eventsOverride === undefined
    ? state.calendarSnapshotInitialized
      ? state.calendarEvents
      : previous?.events ?? []
    : eventsOverride;
  const today = localDateString();
  const [summary, tasks, widgetTasks] = await Promise.all([
    getDashboardSummary(today),
    listTaskReminders(today, addLocalDays(today, 30)),
    listWidgetTasks(today),
  ]);
  const widgetSummary = calendarWidgetSummary(events);
  const effectiveRange = state.calendarSnapshotInitialized
    ? state.calendarRange
    : previous?.calendarRange || '';
  const calendarFor = (date) => {
    if (!state.calendarConnected) {
      return { status: 'not_connected', events: [] };
    }
    return calendarCacheMatchesRange(effectiveRange, date, 'day')
      ? { status: 'connected', events }
      : { status: 'unavailable', events: [] };
  };
  let briefing = previous?.briefing;
  if (features.briefingSettings) {
    try {
      briefing = await buildNotificationPayload({
        briefingSettings: features.briefingSettings,
        characterStyle: state.deviceSettings.characterStyle,
        calendarFor,
      });
    } catch (error) {
      console.error('Briefing notifications could not be prepared; keeping the previous schedule.', error);
    }
  }
  const selectedSkin = implacable.skins.some((skin) => skin.id === state.characterSkin)
    ? state.characterSkin
    : 'default';
  const snapshot = {
    date: today,
    displayDate: new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(new Date()),
    pendingCount: summary.pendingCount,
    completedCount: summary.completedCount,
    overdueCount: summary.overdueTasks.length,
    overdueTasks: summary.overdueTasks.slice(0, 5).map(({ id, title, due_date }) => ({
      id,
      title,
      due_date,
    })),
    todayTasks: summary.todayTasks.slice(0, 3).map((task) => task.title.slice(0, 100)),
    widgetTasks: widgetTasks.map(({ id, title, priority, due_date }) => ({
      id,
      title: title.slice(0, 100),
      priority,
      due_date,
    })),
    tasks,
    events: events.slice(0, 100).map((event) => ({
      id: event.id,
      summary: String(event.summary || 'Untitled event').slice(0, 120),
      description: String(event.description || '').slice(0, 800),
      location: String(event.location || '').slice(0, 200),
      start: event.start,
      end: event.end,
      reminders: event.reminders,
      recurringEventId: event.recurringEventId,
      recurrence: Array.isArray(event.recurrence) ? event.recurrence.slice(0, 5) : undefined,
    })),
    calendarUpdatedAt: state.calendarSnapshotInitialized
      ? state.calendarUpdatedAt
      : previous?.calendarUpdatedAt || '',
    calendarRange: state.calendarSnapshotInitialized
      ? state.calendarRange
      : previous?.calendarRange || '',
    calendarConnected: state.calendarConnected,
    calendarCoversToday: state.calendarConnected && calendarRangeCoversToday(
      state.calendarSnapshotInitialized ? state.calendarRange : previous?.calendarRange || '',
    ),
    nextEvent: widgetSummary.title,
    nextEventTime: widgetSummary.time,
    skin: selectedSkin,
    // Morning briefing replaces the earlier single "daily briefing" reminder.
    notificationSettings: { ...state.deviceSettings, dailyBriefing: false },
    briefing,
  };
  state.deviceFeatureStatus = await syncNativeFeatureSnapshot(snapshot);
}

async function syncDeviceSnapshotSafely(eventsOverride) {
  try {
    await syncDeviceSnapshot(eventsOverride);
  } catch (error) {
    console.error('Android reminders and widget could not be refreshed.', error);
    state.deviceSettingsMessage =
      'Local changes were saved, but reminders or the widget could not be refreshed.';
    state.deviceSettingsMessageType = 'error';
  }
}

async function refreshCalendarEvents(force = false) {
  if (!state.calendarConnected) {
    return;
  }

  if (force) {
    resetDailyBriefingState();
  }
  state.calendarLoading = true;
  state.calendarError = '';
  await renderApp();
  try {
    const events = await listCalendarEvents(
      state.calendarDate,
      state.calendarMode,
      { force },
    );
    state.calendarEvents = events;
    state.calendarSnapshotInitialized = true;
    state.calendarUpdatedAt = new Date().toISOString();
    state.calendarRange = `${state.calendarDate}:${state.calendarMode}`;
    state.calendarStale = false;
    await syncDeviceSnapshotSafely(state.calendarEvents);
  } catch (error) {
    console.error('Unable to synchronize Google Calendar events.', error);
    state.calendarError = calendarErrorMessage(error);
    if (!state.calendarConnected) {
      state.calendarEvents = [];
      state.calendarUpdatedAt = '';
      state.calendarRange = '';
      state.calendarSnapshotInitialized = true;
      state.calendarStale = false;
      await syncDeviceSnapshotSafely([]);
    }
    try {
      const cached = await getNativeFeatureSnapshot();
      if (
        state.calendarConnected &&
        calendarCacheMatchesRange(cached?.calendarRange, state.calendarDate, state.calendarMode) &&
        Array.isArray(cached.events) &&
        cached.calendarUpdatedAt
      ) {
        state.calendarEvents = cached.events;
        state.calendarUpdatedAt = cached.calendarUpdatedAt;
        state.calendarRange = cached.calendarRange;
        state.calendarSnapshotInitialized = true;
        state.calendarStale = true;
        await syncDeviceSnapshotSafely(cached.events);
      }
    } catch (cacheError) {
      console.error('The cached Calendar snapshot could not be restored.', cacheError);
    }
  } finally {
    state.calendarLoading = false;
    await renderApp();
  }
}

async function initializeCalendarScreen() {
  if (state.databaseStatus !== 'ready') {
    return;
  }

  if (state.calendarStatus === 'idle' || state.calendarStatus === 'error') {
    state.calendarStatus = 'loading';
    state.calendarError = '';
    await renderApp();
    try {
      const connection = await getCalendarStatus();
      state.calendarSupported = connection.supported;
      state.calendarConnected = connection.connected;
      state.calendarStatus = 'ready';
      if (!connection.connected) {
        state.calendarEvents = [];
        state.calendarUpdatedAt = '';
        state.calendarRange = '';
        state.calendarSnapshotInitialized = true;
        state.calendarStale = false;
        await syncDeviceSnapshotSafely([]);
      }
    } catch (error) {
      console.error('Unable to check Google Calendar authorization.', error);
      state.calendarStatus = 'error';
      state.calendarError = calendarErrorMessage(error);
    }
    await renderApp();
  }

  if (state.calendarConnected) {
    await refreshCalendarEvents(false);
  }
}

function moveCalendarDate(direction) {
  const date = new Date(`${state.calendarDate}T00:00:00`);
  date.setDate(
    date.getDate() + direction * (state.calendarMode === 'week' ? 7 : 1),
  );
  state.calendarDate = localDateString(date);
  state.calendarSelectedEventId = '';
  state.calendarAvailability = null;
}

async function saveCalendarForm(form) {
  if (state.calendarMutationInProgress) {
    return;
  }
  state.calendarMutationInProgress = true;
  const values = new FormData(form);
  const input = {
    summary: values.get('summary'),
    description: values.get('description'),
    location: values.get('location'),
    start: values.get('start'),
    end: values.get('end'),
    all_day: values.get('all_day') === 'on',
    reminder_minutes: values.get('reminder_minutes'),
  };
  const mode = state.calendarFormMode;

  state.calendarLoading = true;
  state.calendarError = '';
  await renderApp();
  try {
    const savedEvent = await saveCalendarEvent(input, {
      eventId: mode === 'edit' ? state.calendarEditingEvent?.id : undefined,
      taskId: mode === 'schedule' ? state.schedulingTask?.id : undefined,
    });
    resetDailyBriefingState();
    state.calendarSelectedEventId = savedEvent?.id ?? '';
    state.calendarFormMode = '';
    state.calendarFormDraft = null;
    state.calendarEditingEvent = null;
    state.schedulingTask = null;
    state.calendarAvailability = null;
  } catch (error) {
    console.error('Unable to save a Google Calendar event.', error);
    state.calendarError = calendarErrorMessage(error);
  } finally {
    state.calendarLoading = false;
    state.calendarMutationInProgress = false;
    await renderApp();
  }

  if (!state.calendarError) {
    await refreshCalendarEvents(true);
  }
}

async function checkAvailabilityFromForm() {
  const form = document.querySelector('#calendar-event-form');
  if (!(form instanceof HTMLFormElement)) {
    return;
  }
  const values = new FormData(form);
  state.calendarLoading = true;
  state.calendarError = '';
  await renderApp();
  try {
    const busy = await checkCalendarAvailability(
      values.get('start'),
      values.get('end'),
      values.get('all_day') === 'on',
    );
    state.calendarAvailability = { busy };
  } catch (error) {
    console.error('Unable to check Google Calendar availability.', error);
    state.calendarAvailability = { error: calendarErrorMessage(error) };
  } finally {
    state.calendarLoading = false;
    await renderApp();
  }
}

async function handleCalendarAction(action) {
  if (state.calendarMutationInProgress) {
    return;
  }

  if (action === 'connect') {
    state.calendarMutationInProgress = true;
    state.calendarStatus = 'loading';
    state.calendarError = '';
    await renderApp();
    try {
      await connectCalendar();
      state.calendarConnected = true;
      state.calendarStatus = 'ready';
      state.calendarError = '';
      resetDailyBriefingState();
    } catch (error) {
      console.error('Google Calendar authorization was not completed.', error);
      state.calendarConnected = false;
      state.calendarStatus = 'ready';
      state.calendarError = calendarErrorMessage(error);
      state.calendarMutationInProgress = false;
      await renderApp();
      return;
    }
    state.calendarMutationInProgress = false;
    await renderApp();
    await refreshCalendarEvents(true);
    return;
  }

  if (action === 'disconnect') {
    if (!window.confirm('Disconnect Google Calendar from Shipfu?')) {
      return;
    }
    state.calendarMutationInProgress = true;
    state.calendarLoading = true;
    state.calendarError = '';
    await renderApp();
    try {
      await disconnectCalendar();
      state.calendarConnected = false;
      resetDailyBriefingState();
      state.calendarEvents = [];
      state.calendarSelectedEventId = '';
      state.calendarFormMode = '';
      state.schedulingTask = null;
    } catch (error) {
      console.error('Google Calendar could not be disconnected cleanly.', error);
      state.calendarConnected = false;
      state.calendarError = calendarErrorMessage(error);
    } finally {
      state.calendarLoading = false;
      state.calendarMutationInProgress = false;
      state.calendarStatus = 'ready';
      await renderApp();
    }
    return;
  }

  if (action === 'retry-status') {
    state.calendarStatus = 'idle';
    await initializeCalendarScreen();
    return;
  }

  if (action === 'new-event') {
    state.calendarFormMode = 'create';
    state.calendarFormDraft = null;
    state.calendarEditingEvent = null;
    state.calendarAvailability = null;
    state.calendarSelectedEventId = '';
    await renderApp();
    return;
  }

  if (action === 'cancel-form') {
    state.calendarFormMode = '';
    state.calendarFormDraft = null;
    state.calendarEditingEvent = null;
    state.calendarAvailability = null;
    state.schedulingTask = null;
    state.calendarError = '';
    await renderApp();
    return;
  }

  if (action === 'close-event') {
    state.calendarSelectedEventId = '';
    await renderApp();
    return;
  }

  if (action === 'edit-event') {
    state.calendarEditingEvent = state.calendarEvents.find(
      (event) => event.id === state.calendarSelectedEventId,
    );
    if (state.calendarEditingEvent) {
      state.calendarFormMode = 'edit';
      state.calendarFormDraft = null;
      state.calendarAvailability = null;
      await renderApp();
    }
    return;
  }

  if (action === 'delete-event') {
    const event = state.calendarEvents.find(
      (item) => item.id === state.calendarSelectedEventId,
    );
    if (!event || !window.confirm(`Delete "${event.summary || 'this event'}" from Google Calendar?`)) {
      return;
    }
    state.calendarMutationInProgress = true;
    state.calendarLoading = true;
    state.calendarError = '';
    await renderApp();
    let deleted = false;
    try {
      await deleteCalendarEvent(event.id);
      state.calendarSelectedEventId = '';
      resetDailyBriefingState();
      deleted = true;
    } catch (error) {
      console.error('Unable to delete a Google Calendar event.', error);
      state.calendarError = calendarErrorMessage(error);
    } finally {
      state.calendarLoading = false;
      state.calendarMutationInProgress = false;
      await renderApp();
    }
    if (deleted) {
      await refreshCalendarEvents(true);
    }
    return;
  }

  if (action === 'availability') {
    await checkAvailabilityFromForm();
    return;
  }

  if (action === 'previous' || action === 'next') {
    moveCalendarDate(action === 'previous' ? -1 : 1);
    await renderApp();
    await refreshCalendarEvents(false);
    return;
  }

  if (action === 'today') {
    state.calendarDate = localDateString();
    state.calendarSelectedEventId = '';
    state.calendarAvailability = null;
    await renderApp();
    await refreshCalendarEvents(false);
    return;
  }

  if (action === 'refresh') {
    await refreshCalendarEvents(true);
  }
}

async function renderPage(route) {
  if (state.databaseStatus === 'loading') {
    return renderLoading();
  }
  if (state.databaseStatus === 'error') {
    return renderDatabaseError();
  }

  if (route === 'calendar') {
    return calendarPage(state);
  }
  if (route === 'home') {
    return homePage(state.characterSkin, {
      text: state.dailyBriefingText,
      status: state.dailyBriefingStatus,
    });
  }
  if (route === 'chat') {
    return chatPage({
      message: state.screenMessage,
      messageType: state.screenMessageType,
      isReplying: state.aiRequestInProgress,
      streamingText: state.aiStreamingText,
      aiError: state.aiError,
      canRetry: Boolean(state.retryMessageId) && !state.aiRequestInProgress,
      expression: state.aiRequestInProgress ? state.aiExpression : undefined,
    });
  }
  if (isFeatureRoute(route)) {
    return features.renderRoute(route);
  }
  if (route === 'settings') {
    state.memories = await listMemories();
    state.usage = await getUsageSummary();
    return settingsPage({
      aiSettings: state.aiSettings,
      aiSettingsMessage: state.aiSettingsMessage,
      aiSettingsMessageType: state.aiSettingsMessageType,
      isTesting: state.aiTesting,
      memories: state.memories,
      memorySettingsMessage: state.memorySettingsMessage,
      memorySettingsMessageType: state.memorySettingsMessageType,
      deviceSettings: state.deviceSettings,
      deviceFeatureStatus: state.deviceFeatureStatus,
      deviceSettingsMessage: state.deviceSettingsMessage,
      deviceSettingsMessageType: state.deviceSettingsMessageType,
      reminderSettingsMessage: state.reminderSettingsMessage,
      reminderSettingsMessageType: state.reminderSettingsMessageType,
      characterSkin: state.characterSkin,
      usage: state.usage,
    });
  }
  if (route === 'tasks') {
    return tasksPage({
      filter: state.taskFilter,
      sort: state.taskSort,
      editingTask: state.editingTask,
      message: state.screenMessage,
      messageType: state.screenMessageType,
    });
  }

  return '';
}

function renderShell(content, route) {
  const app = document.querySelector('#app');
  const navRoute = isFeatureRoute(route) ? 'more' : route;
  app.innerHTML = `
    <div class="app-shell">
      <header class="top-bar">
        <a class="brand-lockup" href="#home" aria-label="Shipfu home">
          <span class="brand-mark">${icon('anchor', 18)}</span>
          <span>SHIPFU</span>
        </a>
        <div class="top-bar-meta">
          <span class="top-bar-dot"></span>
          YOUR PERSONAL OPERATIONS DESK
        </div>
        <button class="top-bar-settings${route === 'settings' ? ' is-active' : ''}" type="button" data-route="settings"${route === 'settings' ? ' aria-current="page"' : ''}>
          ${icon('settings', 17)}
          <span>Settings</span>
        </button>
      </header>
      <main id="main-content" class="main-content" tabindex="-1">
        ${content}
      </main>
      <nav class="bottom-nav" aria-label="Main navigation">
        ${navigationItems
          .map(
            (item) => `
              <button
                class="nav-item${item.id === navRoute ? ' is-active' : ''}"
                type="button"
                data-route="${item.id}"
                ${item.id === navRoute ? 'aria-current="page"' : ''}
              >
                <span class="nav-icon">${icon(item.icon, 20)}</span>
                <span>${item.label}</span>
              </button>
            `,
          )
          .join('')}
      </nav>
    </div>
  `;
}

async function renderApp() {
  const generation = ++renderGeneration;
  const route = getRoute();
  let content;

  try {
    content = await renderPage(route);
  } catch (error) {
    console.error('Unable to render the current screen.', error);
    const reason =
      error instanceof Error
        ? error.message
        : 'An unexpected local storage error occurred.';
    content = `
      <section class="page error-state" role="alert">
        <p class="eyebrow">SOMETHING WENT WRONG</p>
        <h1>This screen could not be loaded</h1>
        <p>${escapeHtml(reason)}</p>
        <button class="primary-button" type="button" data-page-retry>Try again</button>
      </section>
    `;
  }

  if (generation === renderGeneration) {
    renderShell(content, route);
    features.afterRender();
    if (route === 'home') {
      refreshDailyBriefing();
    } else if (route === 'chat') {
      scrollConversationToBottom();
    }
  }
}

function setScreenMessage(message, type = 'success') {
  state.screenMessage = message;
  state.screenMessageType = type;
}

function updatePendingAssistantText(delta) {
  const pendingBubble = document.querySelector('.chat-pending-message .message-bubble');
  if (!pendingBubble) {
    return;
  }

  let streamingNode = pendingBubble.querySelector('[data-streaming-text]');
  if (!streamingNode) {
    pendingBubble.querySelector('.typing-indicator')?.remove();
    streamingNode = document.createElement('p');
    streamingNode.className = 'chat-streaming';
    streamingNode.dataset.streamingText = 'true';
    pendingBubble.append(streamingNode);
  }

  if (state.aiStreamingText === delta) {
    streamingNode.textContent = delta;
  } else {
    if (streamingNode.textContent === 'Checking the details…') {
      streamingNode.textContent = '';
    }
    streamingNode.textContent += delta;
  }
  scrollConversationToBottom();
}

async function runAssistantReply(messageId, lockAlreadyHeld = false) {
  if (!lockAlreadyHeld && state.aiRequestInProgress) {
    return;
  }

  state.aiRequestInProgress = true;
  state.aiError = '';
  state.aiStreamingText = '';
  state.aiExpression = undefined;
  state.retryMessageId = messageId;
  await renderApp();

  try {
    const result = await respondToMessage(messageId, {
      onTextDelta(delta) {
        state.aiStreamingText += delta;
        updatePendingAssistantText(delta);
      },
      onToolStage() {
        state.aiStreamingText = '';
        const streamingNode = document.querySelector('[data-streaming-text]');
        if (streamingNode) {
          streamingNode.textContent = 'Checking the details…';
        }
      },
      onExpression(expression) {
        state.aiExpression = expression;
        setCurrentExpression(expression);
        applyExpressionToDocument(document, expression);
      },
    });

    if (result.dataChanged) {
      await invalidateDailyBriefingCache();
      resetDailyBriefingState();
      await syncDeviceSnapshotSafely();
    } else if (result.notebookChanged) {
      await syncDeviceSnapshotSafely();
    }
    await addMessage('assistant', result.text, { expression: result.expression });
    setCurrentExpression(result.expression);
    state.retryMessageId = '';
  } catch (error) {
    state.aiError = getAIErrorMessage(error);
    console.error('Implacable could not complete the response.', error?.code || 'AI_ERROR');
  } finally {
    state.aiRequestInProgress = false;
    state.aiStreamingText = '';
    state.aiExpression = undefined;
    await renderApp();
    scrollConversationToBottom();
  }
}

async function handleAIAction(action) {
  if (state.aiRequestInProgress || state.aiTesting) {
    return;
  }

  if (action === 'configure-key') {
    try {
      state.aiSettings = await configureOpenAIKey();
      state.aiSettingsMessage = 'The API key is secured on this device.';
      state.aiSettingsMessageType = 'success';
      resetDailyBriefingState();
    } catch (error) {
      state.aiSettingsMessage = error.message || 'The API key could not be configured.';
      state.aiSettingsMessageType = 'error';
    }
    await renderApp();
    return;
  }

  if (action === 'remove-key') {
    if (!window.confirm('Remove the saved OpenAI API key from this device?')) {
      return;
    }
    try {
      state.aiSettings = await clearOpenAIKey();
      state.aiSettingsMessage = 'The saved API key was removed.';
      state.aiSettingsMessageType = 'success';
      resetDailyBriefingState();
    } catch (error) {
      state.aiSettingsMessage = error.message || 'The API key could not be removed.';
      state.aiSettingsMessageType = 'error';
    }
    await renderApp();
    return;
  }

  if (action === 'test-connection') {
    state.aiTesting = true;
    state.aiSettingsMessage = 'Checking the OpenAI connection…';
    state.aiSettingsMessageType = 'success';
    await renderApp();
    try {
      await testOpenAIConnection(state.aiSettings);
      state.aiSettingsMessage = 'OpenAI connection succeeded.';
      state.aiSettingsMessageType = 'success';
    } catch (error) {
      state.aiSettingsMessage = getAIErrorMessage(error);
      state.aiSettingsMessageType = 'error';
    } finally {
      state.aiTesting = false;
      await renderApp();
    }
    return;
  }

  if (action === 'clear-history') {
    if (!window.confirm('Clear the saved conversation from this device? This cannot be undone.')) {
      return;
    }
    try {
      await clearConversation();
      await ensureWelcomeMessage(implacable.dialogue.welcome);
      state.retryMessageId = '';
      state.aiError = '';
      state.aiSettingsMessage = 'Conversation history cleared.';
      state.aiSettingsMessageType = 'success';
    } catch (error) {
      state.aiSettingsMessage = error.message || 'Conversation history could not be cleared.';
      state.aiSettingsMessageType = 'error';
    }
    await renderApp();
    return;
  }

  if (action === 'retry' && state.retryMessageId) {
    await runAssistantReply(state.retryMessageId);
  }
}

async function deleteSavedMemory(memoryId) {
  const memory = state.memories.find((item) => item.id === memoryId);
  if (!memory || !window.confirm(`Delete this saved ${memory.category} memory?`)) {
    return;
  }

  try {
    await deleteMemory(memoryId);
    state.memories = await listMemories();
    state.memorySettingsMessage = 'Saved memory deleted.';
    state.memorySettingsMessageType = 'success';
  } catch (error) {
    state.memorySettingsMessage = error.message || 'The saved memory could not be deleted.';
    state.memorySettingsMessageType = 'error';
  }
  await renderApp();
}

async function handleTaskAction(action, taskId) {
  if (action === 'cancel-edit') {
    state.editingTask = null;
    setScreenMessage('');
    await renderApp();
    return;
  }

  if (action === 'schedule') {
    try {
      state.schedulingTask = await getTask(taskId);
      state.calendarDate = state.schedulingTask.due_date || localDateString();
      state.calendarFormMode = 'schedule';
      state.calendarFormDraft = null;
      state.calendarEditingEvent = null;
      state.calendarSelectedEventId = '';
      state.calendarAvailability = null;
      state.screenMessage = '';
      window.location.hash = 'calendar';
      if (getRoute() === 'calendar') {
        await renderApp();
        await initializeCalendarScreen();
      }
    } catch (error) {
      setScreenMessage(error.message || 'This task could not be scheduled.', 'error');
      await renderApp();
    }
    return;
  }

  try {
    if (action === 'edit') {
      state.editingTask = await getTask(taskId);
      setScreenMessage('');
    } else if (action === 'complete') {
      await setTaskStatus(taskId, 'completed');
      resetDailyBriefingState();
      setScreenMessage('Task marked complete.');
    } else if (action === 'reopen') {
      await setTaskStatus(taskId, 'pending');
      resetDailyBriefingState();
      state.taskFilter = 'pending';
      setScreenMessage('Task reopened.');
    } else if (action === 'delete') {
      if (!window.confirm('Delete this task? This cannot be undone.')) {
        return;
      }
      await deleteTask(taskId);
      resetDailyBriefingState();
      if (state.editingTask?.id === taskId) {
        state.editingTask = null;
      }
      setScreenMessage('Task deleted.');
    }
    if (['complete', 'reopen', 'delete'].includes(action)) {
      await syncDeviceSnapshotSafely();
    }
  } catch (error) {
    setScreenMessage(error.message || 'The task could not be updated.', 'error');
  }

  await renderApp();
}

async function handleSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) {
    return;
  }

  if (features.ownsForm(form.id)) {
    event.preventDefault();
    await features.handleSubmit(form);
    return;
  }

  if (form.id === 'task-form') {
    event.preventDefault();
    const formData = new FormData(form);
    const task = {
      title: formData.get('title'),
      description: formData.get('description'),
      priority: formData.get('priority'),
      due_date: formData.get('due_date'),
    };

    try {
      if (state.editingTask) {
        await updateTask(state.editingTask.id, task);
        state.editingTask = null;
        resetDailyBriefingState();
        setScreenMessage('Task changes saved.');
      } else {
        await createTask(task);
        resetDailyBriefingState();
        setScreenMessage('Task added to your list.');
      }
      await syncDeviceSnapshotSafely();
    } catch (error) {
      setScreenMessage(error.message || 'The task could not be saved.', 'error');
    }

    await renderApp();
    return;
  }

  if (form.id === 'calendar-event-form') {
    event.preventDefault();
    await saveCalendarForm(form);
    return;
  }

  if (form.id === 'chat-form') {
    event.preventDefault();
    if (state.aiRequestInProgress) {
      return;
    }
    const formData = new FormData(form);
    state.aiError = '';
    state.aiStreamingText = '';
    let userMessage;

    try {
      userMessage = await addMessage('user', formData.get('content'));
    } catch (error) {
      state.aiError = error.message || 'Your message could not be saved on this device.';
      await renderApp();
      return;
    }

    document.activeElement?.blur();
    state.retryMessageId = userMessage.id;
    state.aiRequestInProgress = true;
    await runAssistantReply(userMessage.id, true);
    return;
  }

  if (form.id === 'ai-settings-form') {
    event.preventDefault();
    if (state.aiRequestInProgress || state.aiTesting) {
      return;
    }
    const formData = new FormData(form);
    try {
      await saveAISettings({
        model: formData.get('model'),
        temperature: formData.get('temperature'),
        memoryEnabled: state.aiSettings?.memoryEnabled === true,
      });
      state.aiSettings = await getAISettings();
      state.aiSettingsMessage = 'Implacable settings saved on this device.';
      state.aiSettingsMessageType = 'success';
      resetDailyBriefingState();
    } catch (error) {
      state.aiSettingsMessage = error.message || 'AI settings could not be saved.';
      state.aiSettingsMessageType = 'error';
    }
    await renderApp();
    return;
  }

  if (form.id === 'memory-settings-form') {
    event.preventDefault();
    if (state.aiRequestInProgress || state.aiTesting) {
      return;
    }
    const formData = new FormData(form);
    try {
      await saveAISettings({
        ...state.aiSettings,
        memoryEnabled: formData.get('memory_enabled') === 'on',
      });
      state.aiSettings = await getAISettings();
      state.memorySettingsMessage = 'Memory preference saved on this device.';
      state.memorySettingsMessageType = 'success';
      resetDailyBriefingState();
    } catch (error) {
      state.memorySettingsMessage =
        error.message || 'Memory preference could not be saved.';
      state.memorySettingsMessageType = 'error';
    }
    await renderApp();
    return;
  }

  if (form.id === 'pricing-settings-form') {
    event.preventDefault();
    const formData = new FormData(form);
    try {
      await saveModelPricing(
        state.aiSettings.model,
        formData.get('pricing_input'),
        formData.get('pricing_cached'),
        formData.get('pricing_output'),
      );
      state.screenMessage = 'Model pricing saved locally.';
      state.screenMessageType = 'success';
    } catch (error) {
      state.screenMessage = error.message || 'Model pricing could not be saved.';
      state.screenMessageType = 'error';
    }
    await renderApp();
    return;
  }

  if (form.id === 'device-settings-form') {
    event.preventDefault();
    const formData = new FormData(form);
    state.deviceSettingsMessage = '';
    state.deviceSettingsMessageType = 'success';
    try {
      state.deviceSettings = await saveDeviceSettings({
        ...state.deviceSettings,
        calendarResumeSync: formData.get('calendar_resume_sync') === 'on',
      });
      state.deviceSettingsMessage = 'Device preferences saved on this device.';
    } catch (error) {
      state.deviceSettingsMessage =
        error.message || 'Device preferences could not be saved.';
      state.deviceSettingsMessageType = 'error';
    }
    await renderApp();
    return;
  }

  if (form.id === 'reminder-settings-form') {
    event.preventDefault();
    const formData = new FormData(form);
    state.reminderSettingsMessage = '';
    state.reminderSettingsMessageType = 'success';
    try {
      const readHour = (name) => {
        const value = String(formData.get(name) || '');
        const hour = Number(value.slice(0, 2));
        if (!/^\d{2}:\d{2}$/.test(value) || !Number.isInteger(hour) || hour < 0 || hour > 23) {
          throw new Error('Choose a valid local reminder time.');
        }
        return hour;
      };
      const next = {
        ...state.deviceSettings,
        enabled: formData.get('enabled') === 'on',
        taskReminders: formData.get('task_reminders') === 'on',
        calendarReminders: formData.get('calendar_reminders') === 'on',
        overdueReminders: formData.get('overdue_reminders') === 'on',
        dailyBriefing: state.deviceSettings.dailyBriefing,
        reminderMinutes: Number(formData.get('reminder_minutes')),
        deadlineHour: readHour('deadline_time'),
        overdueHour: readHour('overdue_time'),
        briefingHour: state.deviceSettings.briefingHour,
        characterStyle: formData.get('character_style') === 'on',
      };
      if (next.enabled) {
        state.deviceFeatureStatus = await requestNotificationPermission();
        if (
          !state.deviceFeatureStatus.notificationsGranted ||
          !state.deviceFeatureStatus.notificationsEnabled
        ) {
          next.enabled = false;
          state.reminderSettingsMessage =
            'Android notifications are not allowed, so Shipfu reminders remain off. Enable them in Android notification settings and save again.';
          state.reminderSettingsMessageType = 'error';
        }
      }
      state.deviceSettings = await saveDeviceSettings(next);
      await syncDeviceSnapshotSafely();
      if (!state.reminderSettingsMessage) {
        state.reminderSettingsMessage = state.deviceSettings.enabled
          ? 'Reminder preferences saved on this device.'
          : 'Reminder preferences saved; notifications are off.';
        state.reminderSettingsMessageType = 'success';
      }
    } catch (error) {
      state.reminderSettingsMessage =
        error.message || 'Reminder preferences could not be saved.';
      state.reminderSettingsMessageType = 'error';
    }
    await renderApp();
  }
}

function handleChange(event) {
  const target = event.target;
  if (features.handleChange(target)) {
    return;
  }
  if (target.matches('[name="all_day"]')) {
    const timeInputs = document.querySelectorAll(
      '.calendar-event-time-fields input[name="start"], .calendar-event-time-fields input[name="end"]',
    );
    timeInputs.forEach((input, index) => {
      const date = input.value.slice(0, 10);
      if (target.checked) {
        input.type = 'date';
        input.value = date;
      } else {
        input.type = 'datetime-local';
        input.value = `${date}T${index === 0 ? '09:00' : '10:00'}`;
      }
    });
    const labels = document.querySelectorAll(
      '.calendar-event-time-fields .form-field > span',
    );
    if (labels.length === 2) {
      labels[0].textContent = target.checked ? 'Start date' : 'Starts';
      labels[1].textContent = target.checked
        ? 'End date (inclusive)'
        : 'Ends';
    }
  }

  const calendarForm = target.closest('#calendar-event-form');
  if (calendarForm instanceof HTMLFormElement) {
    captureCalendarFormDraft(calendarForm);
  }

  if (target.matches('[data-task-sort]')) {
    state.taskSort = target.value;
    renderApp();
  }
}

function captureCalendarFormDraft(form) {
  const values = new FormData(form);
  state.calendarFormDraft = {
    title: values.get('summary') ?? '',
    description: values.get('description') ?? '',
    location: values.get('location') ?? '',
    start: values.get('start') ?? '',
    end: values.get('end') ?? '',
    allDay: values.get('all_day') === 'on',
    reminder: values.get('reminder_minutes') ?? '',
  };
}

function handleInput(event) {
  const target = event.target;
  if (features.handleInput(target)) {
    return;
  }
  if (target.matches('[name="temperature"]')) {
    const output = target.closest('.form-field')?.querySelector('strong');
    if (output) {
      output.textContent = Number(target.value).toFixed(1);
    }
  }

  const form = target.closest('#calendar-event-form');
  if (form instanceof HTMLFormElement) {
    captureCalendarFormDraft(form);
  }
}

async function navigateToRoute(event) {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }

  if (await features.handleClick(target)) {
    return;
  }

  const aiAction = target.closest('[data-ai-action]');
  if (aiAction) {
    await handleAIAction(aiAction.dataset.aiAction);
    return;
  }

  const deviceAction = target.closest('[data-device-action]');
  if (deviceAction?.dataset.deviceAction === 'open-notification-settings') {
    try {
      await openNotificationSettings();
    } catch (error) {
      state.deviceSettingsMessage = error.message || 'Android settings could not be opened.';
      state.deviceSettingsMessageType = 'error';
      await renderApp();
    }
    return;
  }

  const chatAction = target.closest('[data-chat-action]');
  if (chatAction) {
    await handleAIAction(chatAction.dataset.chatAction);
    return;
  }

  const memoryDelete = target.closest('[data-memory-delete]');
  if (memoryDelete) {
    await deleteSavedMemory(memoryDelete.dataset.memoryDelete);
    return;
  }

  const navigationButton = target.closest('[data-route]');
  if (navigationButton) {
    const route = navigationButton.dataset.route;
    state.screenMessage = '';
    state.editingTask = null;
    if (route !== getRoute()) {
      window.location.hash = route;
    } else {
      await renderApp();
      if (route === 'calendar') {
        await initializeCalendarScreen();
      }
    }
    return;
  }

  const skinButton = target.closest('[data-character-skin]');
  if (skinButton && skinButton.dataset.characterSkin !== state.characterSkin) {
    state.characterSkin = skinButton.dataset.characterSkin;
    await syncDeviceSnapshotSafely();
    await renderApp();
    document.querySelector('.skin-option.is-active')?.focus();
    return;
  }

  const calendarButton = target.closest('[data-calendar-mode]');
  if (calendarButton && calendarButton.dataset.calendarMode !== state.calendarMode) {
    state.calendarMode = calendarButton.dataset.calendarMode;
    state.calendarSelectedEventId = '';
    state.calendarAvailability = null;
    await renderApp();
    await refreshCalendarEvents(false);
    document.querySelector('.view-switch.is-active')?.focus();
    return;
  }

  const calendarDateButton = target.closest('[data-calendar-select-date]');
  if (calendarDateButton) {
    state.calendarDate = calendarDateButton.dataset.calendarSelectDate;
    state.calendarMode = 'day';
    state.calendarSelectedEventId = '';
    await renderApp();
    await refreshCalendarEvents(false);
    return;
  }

  const eventButton = target.closest('[data-calendar-select-event]');
  if (eventButton) {
    state.calendarSelectedEventId = eventButton.dataset.calendarSelectEvent;
    state.calendarFormMode = '';
    state.calendarAvailability = null;
    await renderApp();
    return;
  }

  const calendarAction = target.closest('[data-calendar-action]');
  if (calendarAction) {
    await handleCalendarAction(calendarAction.dataset.calendarAction);
    return;
  }

  const filterButton = target.closest('[data-task-filter]');
  if (filterButton && filterButton.dataset.taskFilter !== state.taskFilter) {
    state.taskFilter = filterButton.dataset.taskFilter;
    state.editingTask = null;
    setScreenMessage('');
    await renderApp();
    return;
  }

  const taskAction = target.closest('[data-task-action]');
  if (taskAction) {
    await handleTaskAction(taskAction.dataset.taskAction, taskAction.dataset.taskId);
    return;
  }

  if (target.closest('[data-db-retry]')) {
    await initializeLocalStore();
    return;
  }

  if (target.closest('[data-page-retry]')) {
    await renderApp();
    if (state.databaseStatus === 'ready' && getRoute() === 'calendar') {
      await initializeCalendarScreen();
    }
  }
}

async function initializeLocalStore() {
  state.databaseStatus = 'loading';
  state.databaseError = '';
  await renderApp();

  try {
    await initializeDatabase();
    await ensureWelcomeMessage(implacable.dialogue.welcome);
    try {
      state.aiSettings = await getAISettings();
      state.aiSettingsMessage = '';
    } catch (error) {
      state.aiSettings = {
        ...DEFAULT_AI_SETTINGS,
        supported: Capacitor.getPlatform() === 'android',
        configured: false,
      };
      state.aiSettingsMessage =
        error.message || 'Secure AI settings could not be loaded.';
      state.aiSettingsMessageType = 'error';
    }
    try {
      state.deviceSettings = await getDeviceSettings();
    } catch (error) {
      state.deviceSettingsMessage =
        error.message || 'Android reminder settings could not be loaded.';
      state.deviceSettingsMessageType = 'error';
    }
    try {
      state.deviceFeatureStatus = await getDeviceFeatureStatus();
    } catch (error) {
      state.deviceSettingsMessage =
        error.message || 'Android notification status could not be checked.';
      state.deviceSettingsMessageType = 'error';
    }
    try {
      const connection = await getCalendarStatus();
      state.calendarSupported = connection.supported;
      state.calendarConnected = connection.connected;
    } catch (error) {
      console.error('Google Calendar connection status could not be restored.', error);
    }
    try {
      const nativeSnapshot = await getNativeFeatureSnapshot();
      if (Capacitor.getPlatform() === 'android') {
        state.calendarSnapshotInitialized = true;
      }
      if (state.calendarConnected && Array.isArray(nativeSnapshot?.events)) {
        state.calendarEvents = nativeSnapshot.events;
        state.calendarUpdatedAt = nativeSnapshot.calendarUpdatedAt || '';
        state.calendarRange = nativeSnapshot.calendarRange || '';
        state.calendarSnapshotInitialized = true;
        state.calendarStale = Boolean(state.calendarUpdatedAt);
      } else if (Capacitor.getPlatform() === 'android') {
        state.calendarEvents = [];
        state.calendarUpdatedAt = '';
        state.calendarRange = '';
        state.calendarStale = false;
      }
    } catch (error) {
      state.deviceSettingsMessage =
        error.message || 'The cached Calendar snapshot could not be loaded.';
      state.deviceSettingsMessageType = 'error';
    }
    await features.initialize();
    preloadExpressions();
    state.databaseStatus = 'ready';
  } catch (error) {
    console.error('Unable to initialize the local workspace.', error);
    state.databaseStatus = 'error';
    state.databaseError =
      error instanceof Error
        ? error.message
        : 'An unexpected storage error occurred.';
  }

  if (state.databaseStatus === 'ready') {
    await syncDeviceSnapshotSafely();
  }
  await renderApp();
  if (state.databaseStatus === 'ready' && getRoute() === 'calendar') {
    await initializeCalendarScreen();
  }
}

async function configureNativeStatusBar() {
  if (!Capacitor.isNativePlatform()) {
    return;
  }

  await StatusBar.setOverlaysWebView({ overlay: false });
  await StatusBar.setBackgroundColor({ color: '#0b1020' });
  await StatusBar.setStyle({ style: Style.Dark });
}

export function startApp() {
  if (!window.location.hash) {
    window.history.replaceState(null, '', '#home');
  }

  document.addEventListener('click', navigateToRoute);
  document.addEventListener('submit', handleSubmit);
  document.addEventListener('change', handleChange);
  document.addEventListener('input', handleInput);
  document.addEventListener('error', handleCharacterBannerError, true);
  const widgetRouteListener = listenForWidgetRoutes((route) => {
    window.location.hash = route;
  });
  widgetRouteListener?.catch((error) => {
    console.error('Shipfu could not listen for widget navigation.', error);
  });
  getPendingWidgetRoute()
    .then((route) => {
      if (route) {
        window.location.hash = route;
      }
    })
    .catch((error) => {
      console.error('A Shipfu widget route could not be opened.', error);
    });
  window.addEventListener('hashchange', () => {
    state.screenMessage = '';
    features.onRouteChange();
    renderApp();
    if (getRoute() === 'calendar') {
      initializeCalendarScreen();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && getRoute() === 'calendar' && state.calendarConnected && state.deviceSettings.calendarResumeSync) {
      refreshCalendarEvents(true);
    }
    if (!document.hidden && state.databaseStatus === 'ready') {
      features.refreshOnResume().catch((error) => {
        console.error('The focus timer could not be refreshed on resume.', error);
      });
      syncDeviceSnapshotSafely();
    }
  });
  renderApp();
  initializeLocalStore();
  configureNativeStatusBar().catch((error) => {
    console.error('Unable to configure the native status bar.', error);
  });
}
