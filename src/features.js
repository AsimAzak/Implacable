import { Capacitor } from '@capacitor/core';
import { notebookPage, notebookResultsHtml } from './pages/notebook.js';
import { habitsPage } from './pages/habits.js';
import { focusPage, focusClockState } from './pages/focus.js';
import { reviewPage } from './pages/review.js';
import { morePage } from './pages/more.js';
import {
  createNotebookEntry,
  deleteNotebookEntry,
  getNotebookEntry,
  listNotebookEntries,
  setNotebookCompleted,
  setNotebookPinned,
  updateNotebookEntry,
} from './services/notebook.js';
import {
  createHabit,
  deleteHabit,
  getHabit,
  setHabitActive,
  toggleHabitCompletion,
  updateHabit,
} from './services/habits.js';
import {
  endFocusSession,
  finalizeDueFocusSession,
  getActiveFocusSession,
  getFocusSettings,
  pauseFocusSession,
  resumeFocusSession,
  saveFocusSettings,
  startFocusSession,
} from './services/focus.js';
import { isDue, plannedEndMs, remainingMs } from './services/focusTimer.js';
import {
  acknowledgeReview,
  getBriefingSettings,
  recordRescheduleDecision,
  saveBriefingSettings,
} from './services/reviews.js';
import { getDailyBriefing, getEveningCommentary, peekDailyBriefing, peekEveningCommentary } from './services/briefing.js';
import { gatherEveningDigest } from './services/digestData.js';
import { addDays } from './services/dailyDigest.js';
import { getTask, updateTask } from './services/tasks.js';
import { localDateString } from './services/validation.js';
import { getAIErrorMessage } from './services/ai.js';
import {
  getFocusNativeStatus,
  openDndAccessSettings,
  requestNotificationPermission,
  syncFocusTimerNative,
} from './services/deviceFeatures.js';

const FEATURE_ROUTES = ['more', 'notebook', 'focus', 'habits', 'review'];

export const isFeatureRoute = (route) => FEATURE_ROUTES.includes(route);

/** Owns state, rendering, and event handling for the Notebook, Habits, Focus Mode,
 * and Briefing & Review screens so the main app module stays focused. */
export function createFeatureController(context) {
  const feedback = () => ({ message: '', messageType: 'success' });
  const fs = {
    notebook: { type: 'all', category: 'all', search: '', editing: null, ...feedback() },
    habits: { creating: false, editing: null, selectedId: '', month: null, ...feedback() },
    focus: {
      settings: null,
      active: null,
      justCompleted: null,
      native: { supported: false, dndAccessGranted: false },
      ...feedback(),
    },
    review: {
      tab: 'morning',
      settings: null,
      morningText: '',
      eveningText: '',
      aiStatus: 'idle',
      rescheduleDate: '',
      ...feedback(),
    },
  };
  let ticker = null;
  let searchTimer = null;

  const say = (section, message, type = 'success') => {
    fs[section].message = message;
    fs[section].messageType = type;
  };

  const failure = (section, error, fallback) => {
    console.error(fallback, error);
    say(section, error instanceof Error && error.message ? error.message : fallback, 'error');
  };

  async function ensureNotificationPermission() {
    if (Capacitor.getPlatform() !== 'android') {
      return false;
    }
    const status = await requestNotificationPermission();
    context.updateDeviceStatus(status);
    return status.notificationsGranted && status.notificationsEnabled;
  }

  /* ---------------- Focus ---------------- */

  const sessionLabel = (session) => session.label || session.task_title || session.project || '';

  async function syncFocusNative(session) {
    try {
      if (!session) {
        await syncFocusTimerNative({ state: 'idle' });
        return;
      }
      const now = Date.now();
      await syncFocusTimerNative({
        state: session.state,
        endAtMs: session.state === 'running' ? plannedEndMs(session) : 0,
        remainingMs: remainingMs(session, now),
        label: sessionLabel(session),
        phase: session.phase,
        mode: session.phase === 'focus' ? fs.focus.settings.notificationMode : 'off',
      });
    } catch (error) {
      console.error('Android could not mirror the focus timer.', error);
      say('focus', 'The timer is saved, but Android could not schedule its completion alert.', 'error');
    }
  }

  async function loadFocusState() {
    const completed = await finalizeDueFocusSession();
    if (completed) {
      fs.focus.justCompleted = completed;
      fs.focus.active = null;
      await syncFocusNative(null);
      await context.refreshSnapshot();
    }
    fs.focus.active = await getActiveFocusSession();
  }

  function stopTicker() {
    if (ticker) {
      clearInterval(ticker);
      ticker = null;
    }
  }

  async function tick() {
    const session = fs.focus.active;
    if (!session || context.getRoute() !== 'focus') {
      stopTicker();
      return;
    }
    const now = Date.now();
    if (session.state === 'running' && isDue(session, now)) {
      stopTicker();
      await loadFocusState();
      say('focus', 'Focus session complete. Well done, Commander.');
      navigator.vibrate?.([220, 120, 220]);
      await context.renderApp();
      return;
    }
    const { text, progress } = focusClockState(session, now);
    const clock = document.querySelector('[data-focus-clock]');
    if (clock && clock.textContent !== text) {
      clock.textContent = text;
    }
    const bar = document.querySelector('[data-focus-progress]');
    if (bar) {
      bar.style.width = `${progress}%`;
    }
  }

  function syncTicker() {
    const shouldRun = context.getRoute() === 'focus' && fs.focus.active?.state === 'running';
    if (shouldRun && !ticker) {
      // Repaint only: the remaining time is always recalculated from saved timestamps.
      ticker = setInterval(() => { tick(); }, 1000);
    } else if (!shouldRun) {
      stopTicker();
    }
  }

  async function startSession(options) {
    if (Capacitor.getPlatform() === 'android') {
      await ensureNotificationPermission().catch(() => false);
    }
    fs.focus.active = await startFocusSession(options);
    fs.focus.justCompleted = null;
    await syncFocusNative(fs.focus.active);
  }

  async function handleFocusAction(button) {
    const action = button.dataset.focusAction;
    try {
      if (action === 'pause' && fs.focus.active) {
        fs.focus.active = await pauseFocusSession(fs.focus.active.id);
        await syncFocusNative(fs.focus.active);
      } else if (action === 'resume' && fs.focus.active) {
        fs.focus.active = await resumeFocusSession(fs.focus.active.id);
        await syncFocusNative(fs.focus.active);
      } else if (action === 'end' && fs.focus.active) {
        if (!window.confirm('End this session now? The time already spent is still recorded.')) {
          return true;
        }
        await endFocusSession(fs.focus.active.id);
        fs.focus.active = null;
        await syncFocusNative(null);
        say('focus', 'Session ended and saved to your history.');
        await context.refreshSnapshot();
      } else if (action === 'start-break') {
        await startSession({
          phase: button.dataset.breakPhase,
          minutes: Number(button.dataset.breakMinutes),
          label: button.dataset.breakPhase === 'long_break' ? 'Long break' : 'Short break',
        });
      } else if (action === 'dismiss-break') {
        fs.focus.justCompleted = null;
      } else if (action === 'open-dnd-settings') {
        await openDndAccessSettings();
        return true;
      }
    } catch (error) {
      failure('focus', error, 'That focus action could not be completed.');
    }
    await context.renderApp();
    return true;
  }

  async function submitFocusStart(form) {
    const values = new FormData(form);
    const preset = String(values.get('preset'));
    const minutes = preset === 'custom' ? Number(values.get('custom_minutes')) : Number(preset);
    try {
      await startSession({
        phase: 'focus',
        minutes,
        label: values.get('label'),
        taskId: values.get('task_id') || null,
        project: values.get('project'),
      });
      say('focus', '');
    } catch (error) {
      failure('focus', error, 'The focus session could not be started.');
    }
    await context.renderApp();
  }

  async function submitFocusSettings(form) {
    const values = new FormData(form);
    try {
      fs.focus.settings = await saveFocusSettings({
        focusMinutes: values.get('focusMinutes'),
        shortBreakMinutes: values.get('shortBreakMinutes'),
        longBreakMinutes: values.get('longBreakMinutes'),
        longBreakEvery: values.get('longBreakEvery'),
        notificationMode: values.get('notificationMode'),
      });
      fs.focus.native = await getFocusNativeStatus().catch(() => fs.focus.native);
      if (fs.focus.active) {
        await syncFocusNative(fs.focus.active);
      }
      say(
        'focus',
        fs.focus.settings.notificationMode === 'dnd' && !fs.focus.native.dndAccessGranted
          ? 'Saved. Grant Do Not Disturb access in Android settings for silencing to take effect.'
          : 'Focus settings saved.',
      );
    } catch (error) {
      failure('focus', error, 'Focus settings could not be saved.');
    }
    await context.renderApp();
  }

  /* ---------------- Notebook ---------------- */

  async function refreshNotebookResults() {
    const container = document.querySelector('[data-notebook-results]');
    if (!container) {
      return;
    }
    const { type, category, search } = fs.notebook;
    const entries = await listNotebookEntries({ type, category, search });
    container.innerHTML = notebookResultsHtml(entries, {
      filtered: type !== 'all' || category !== 'all' || Boolean(search.trim()),
    });
  }

  async function handleNotebookAction(button) {
    const id = button.dataset.notebookId;
    const action = button.dataset.notebookAction;
    const section = fs.notebook;
    try {
      if (action === 'cancel-edit') {
        section.editing = null;
      } else if (action === 'edit') {
        section.editing = await getNotebookEntry(id);
        say('notebook', '');
      } else if (action === 'pin' || action === 'unpin') {
        await setNotebookPinned(id, action === 'pin');
        await context.refreshSnapshot();
      } else if (action === 'complete' || action === 'reopen') {
        await setNotebookCompleted(id, action === 'complete');
        await context.refreshSnapshot();
      } else if (action === 'delete') {
        const entry = await getNotebookEntry(id);
        if (!window.confirm(`Delete "${entry.title}"? This cannot be undone.`)) {
          return true;
        }
        await deleteNotebookEntry(id);
        if (section.editing?.id === id) {
          section.editing = null;
        }
        say('notebook', 'Entry deleted.');
        await context.refreshSnapshot();
      }
    } catch (error) {
      failure('notebook', error, 'The notebook entry could not be updated.');
    }
    await context.renderApp();
    return true;
  }

  async function submitNotebook(form) {
    const values = new FormData(form);
    const input = {
      entry_type: values.get('entry_type'),
      title: values.get('title'),
      content: values.get('content'),
      category: values.get('category'),
      tags: values.get('tags'),
      due_date: values.get('due_date'),
      pinned: values.get('pinned') === 'on',
    };
    try {
      if (fs.notebook.editing) {
        await updateNotebookEntry(fs.notebook.editing.id, input);
        fs.notebook.editing = null;
        say('notebook', 'Entry updated.');
      } else {
        await createNotebookEntry(input);
        say('notebook', 'Saved to your notebook.');
      }
      await context.refreshSnapshot();
    } catch (error) {
      failure('notebook', error, 'The entry could not be saved.');
    }
    await context.renderApp();
  }

  /* ---------------- Habits ---------------- */

  function shiftMonth(direction) {
    const today = localDateString();
    const current = fs.habits.month ?? { year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) };
    const date = new Date(current.year, current.month - 1 + direction, 1);
    fs.habits.month = { year: date.getFullYear(), month: date.getMonth() + 1 };
  }

  async function handleHabitAction(button) {
    const id = button.dataset.habitId;
    const action = button.dataset.habitAction;
    const section = fs.habits;
    try {
      if (action === 'new') {
        section.creating = true;
        section.editing = null;
      } else if (action === 'cancel-form') {
        section.creating = false;
        section.editing = null;
      } else if (action === 'edit') {
        section.editing = await getHabit(id);
        section.creating = false;
      } else if (action === 'pause' || action === 'resume') {
        await setHabitActive(id, action === 'resume');
        await context.refreshSnapshot();
      } else if (action === 'delete') {
        const habit = await getHabit(id);
        if (!window.confirm(`Delete "${habit.name}" and its completion history? This cannot be undone.`)) {
          return true;
        }
        await deleteHabit(id);
        if (section.selectedId === id) {
          section.selectedId = '';
        }
        say('habits', 'Habit deleted.');
        await context.refreshSnapshot();
      } else if (action === 'month') {
        section.selectedId = section.selectedId === id ? '' : id;
        section.month = null;
      } else if (action === 'month-prev' || action === 'month-next') {
        shiftMonth(action === 'month-prev' ? -1 : 1);
      } else if (action === 'toggle-today') {
        await toggleHabitCompletion(id, localDateString());
        say('habits', '');
        await context.refreshSnapshot();
      } else if (action === 'toggle-date') {
        await toggleHabitCompletion(id, button.dataset.habitDate);
        await context.refreshSnapshot();
      }
    } catch (error) {
      failure('habits', error, 'The habit could not be updated.');
    }
    await context.renderApp();
    return true;
  }

  async function submitHabit(form) {
    const values = new FormData(form);
    const input = {
      name: values.get('name'),
      description: values.get('description'),
      frequency: values.get('frequency'),
      weekdays: values.getAll('weekdays'),
      weekly_target: values.get('weekly_target'),
      target: values.get('target'),
      reminder_time: values.get('reminder_time'),
      active: values.get('active') === 'on',
    };
    try {
      if (fs.habits.editing) {
        await updateHabit(fs.habits.editing.id, input);
        say('habits', 'Habit updated.');
      } else {
        await createHabit(input);
        say('habits', 'Habit created.');
      }
      fs.habits.creating = false;
      fs.habits.editing = null;
      if (input.reminder_time) {
        const allowed = await ensureNotificationPermission().catch(() => false);
        if (!allowed && Capacitor.getPlatform() === 'android') {
          say('habits', 'Habit saved, but Android notifications are not allowed, so its reminder will not appear.', 'error');
        }
      }
      await context.refreshSnapshot();
    } catch (error) {
      failure('habits', error, 'The habit could not be saved.');
    }
    await context.renderApp();
  }

  /* ---------------- Briefing & review ---------------- */

  async function prepareReview() {
    const aiSettings = context.getAISettings();
    const section = fs.review;
    section.aiAvailable = Boolean(aiSettings?.supported && aiSettings?.configured);
    if (!section.aiAvailable) {
      return;
    }
    if (section.tab === 'morning' && !section.morningText) {
      section.morningText = (await peekDailyBriefing({ aiSettings })) ?? '';
    } else if (section.tab === 'evening') {
      const digest = await gatherEveningDigest(localDateString());
      section.eveningText = (await peekEveningCommentary(digest, { aiSettings })) ?? '';
    }
  }

  async function requestNote(kind) {
    const aiSettings = context.getAISettings();
    const section = fs.review;
    section.aiStatus = 'loading';
    await context.renderApp();
    try {
      if (kind === 'morning-note') {
        section.morningText = (await getDailyBriefing({ aiSettings })).text ?? '';
      } else {
        const digest = await gatherEveningDigest(localDateString());
        section.eveningText = (await getEveningCommentary(digest, { aiSettings })).text ?? '';
      }
      say('review', '');
    } catch (error) {
      say('review', getAIErrorMessage(error), 'error');
    } finally {
      section.aiStatus = 'idle';
    }
    await context.renderApp();
  }

  async function submitReschedule(form) {
    const values = new FormData(form);
    const ids = values.getAll('task_ids');
    const date = String(values.get('new_date') || '');
    const today = localDateString();
    try {
      if (!ids.length) {
        throw new Error('Select at least one task to reschedule, or choose to keep them as they are.');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date <= today) {
        throw new Error('Choose a due date after today.');
      }
      for (const id of ids) {
        const task = await getTask(id);
        await updateTask(id, {
          title: task.title,
          description: task.description,
          priority: task.priority,
          due_date: date,
        });
      }
      await recordRescheduleDecision(today, 'rescheduled', ids.length);
      fs.review.morningText = '';
      context.resetHomeBriefing();
      say('review', `${ids.length} ${ids.length === 1 ? 'task' : 'tasks'} moved to ${date}. Calendar events were not changed.`);
      await context.refreshSnapshot();
    } catch (error) {
      failure('review', error, 'The tasks could not be rescheduled.');
    }
    await context.renderApp();
  }

  async function submitBriefingSettings(form) {
    const values = new FormData(form);
    const next = {
      morningEnabled: values.get('morning_enabled') === 'on',
      morningTime: values.get('morning_time'),
      eveningEnabled: values.get('evening_enabled') === 'on',
      eveningTime: values.get('evening_time'),
      reschedulePolicy: values.get('reschedule_policy'),
    };
    let notice = 'Briefing settings saved.';
    let type = 'success';
    try {
      if ((next.morningEnabled || next.eveningEnabled) && Capacitor.getPlatform() === 'android') {
        const allowed = await ensureNotificationPermission();
        if (!allowed) {
          next.morningEnabled = false;
          next.eveningEnabled = false;
          notice = 'Android notifications are not allowed, so both notifications stay off. Allow them in Android settings and save again.';
          type = 'error';
        }
      }
      fs.review.settings = await saveBriefingSettings(next);
      await context.refreshSnapshot();
    } catch (error) {
      failure('review', error, 'Briefing settings could not be saved.');
      await context.renderApp();
      return;
    }
    say('review', notice, type);
    await context.renderApp();
  }

  /* ---------------- Public surface ---------------- */

  const handlers = {
    'notebook-form': submitNotebook,
    'habit-form': submitHabit,
    'focus-start-form': submitFocusStart,
    'focus-settings-form': submitFocusSettings,
    'briefing-settings-form': submitBriefingSettings,
    'reschedule-form': submitReschedule,
  };

  return {
    get briefingSettings() {
      return fs.review.settings;
    },

    ownsForm(id) {
      return Object.hasOwn(handlers, id);
    },

    async initialize() {
      try {
        fs.review.settings = await getBriefingSettings();
        fs.focus.settings = await getFocusSettings();
        fs.focus.native = await getFocusNativeStatus().catch(() => fs.focus.native);
        await loadFocusState();
        await syncFocusNative(fs.focus.active);
      } catch (error) {
        console.error('The new feature state could not be restored.', error);
      }
    },

    async refreshOnResume() {
      if (!fs.focus.settings) {
        return;
      }
      await loadFocusState();
      await syncFocusNative(fs.focus.active);
      if (context.getRoute() === 'focus') {
        await context.renderApp();
      }
    },

    onRouteChange() {
      for (const section of Object.values(fs)) {
        section.message = '';
        section.messageType = 'success';
      }
      fs.notebook.editing = null;
      fs.habits.creating = false;
      fs.habits.editing = null;
    },

    afterRender() {
      syncTicker();
    },

    async renderRoute(route) {
      if (route === 'more') {
        return morePage();
      }
      if (route === 'notebook') {
        const section = fs.notebook;
        return notebookPage({
          type: section.type,
          category: section.category,
          search: section.search,
          editingEntry: section.editing,
          message: section.message,
          messageType: section.messageType,
        });
      }
      if (route === 'habits') {
        const section = fs.habits;
        return habitsPage({
          creating: section.creating,
          editingHabit: section.editing,
          selectedHabitId: section.selectedId,
          month: section.month ?? undefined,
          message: section.message,
          messageType: section.messageType,
        });
      }
      if (route === 'focus') {
        await loadFocusState();
        fs.focus.native = await getFocusNativeStatus().catch(() => fs.focus.native);
        return focusPage({
          settings: fs.focus.settings,
          active: fs.focus.active,
          nativeStatus: fs.focus.native,
          justCompleted: fs.focus.justCompleted,
          message: fs.focus.message,
          messageType: fs.focus.messageType,
        });
      }
      if (route === 'review') {
        await prepareReview();
        const section = fs.review;
        return reviewPage({
          tab: section.tab,
          briefingSettings: section.settings,
          deviceFeatureStatus: context.getDeviceStatus(),
          aiAvailable: section.aiAvailable,
          morningText: section.morningText,
          eveningText: section.eveningText,
          aiStatus: section.aiStatus,
          rescheduleDate: addDays(localDateString(), 1),
          message: section.message,
          messageType: section.messageType,
        });
      }
      return null;
    },

    /** Returns true when the click belonged to one of these screens. */
    async handleClick(target) {
      const notebookType = target.closest('[data-notebook-type]');
      if (notebookType) {
        fs.notebook.type = notebookType.dataset.notebookType;
        await context.renderApp();
        return true;
      }
      const notebookCategory = target.closest('[data-notebook-category]');
      if (notebookCategory) {
        fs.notebook.category = notebookCategory.dataset.notebookCategory;
        await context.renderApp();
        return true;
      }
      const notebookAction = target.closest('[data-notebook-action]');
      if (notebookAction) {
        return handleNotebookAction(notebookAction);
      }
      const habitAction = target.closest('[data-habit-action]');
      if (habitAction) {
        return handleHabitAction(habitAction);
      }
      const focusAction = target.closest('[data-focus-action]');
      if (focusAction) {
        return handleFocusAction(focusAction);
      }
      const reviewTab = target.closest('[data-review-tab]');
      if (reviewTab) {
        fs.review.tab = reviewTab.dataset.reviewTab;
        say('review', '');
        await context.renderApp();
        return true;
      }
      const reviewAction = target.closest('[data-review-action]');
      if (reviewAction) {
        const action = reviewAction.dataset.reviewAction;
        if (action === 'keep-tasks') {
          try {
            await recordRescheduleDecision(localDateString(), 'kept', 0);
            await acknowledgeReview(localDateString(), 'evening');
            say('review', 'Understood. The unfinished tasks stay exactly as they are.');
          } catch (error) {
            failure('review', error, 'That choice could not be saved.');
          }
          await context.renderApp();
        } else {
          await requestNote(action);
        }
        return true;
      }
      return false;
    },

    async handleSubmit(form) {
      const handler = handlers[form.id];
      if (!handler) {
        return false;
      }
      await handler(form);
      return true;
    },

    handleChange(target) {
      if (target.matches('[data-habit-frequency]')) {
        const form = target.closest('form');
        form.querySelector('[data-habit-weekdays]').hidden = target.value !== 'selected_days';
        form.querySelector('[data-habit-weekly]').hidden = target.value !== 'weekly';
        return true;
      }
      if (target.matches('input[name="preset"]')) {
        target.closest('form').querySelector('[data-focus-custom]').hidden = target.value !== 'custom';
        return true;
      }
      return false;
    },

    handleInput(target) {
      if (!target.matches('[data-notebook-search]')) {
        return false;
      }
      clearTimeout(searchTimer);
      searchTimer = setTimeout(async () => {
        fs.notebook.search = target.value;
        try {
          await refreshNotebookResults();
        } catch (error) {
          console.error('The notebook search could not be completed.', error);
        }
      }, 220);
      return true;
    },
  };
}
