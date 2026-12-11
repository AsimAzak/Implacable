import { escapeHtml, icon } from '../components/icons.js';
import { getCalendarRange } from '../services/calendar.js';

function localDateString(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseLocalDate(value) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function formatHeaderDate(dateValue, mode) {
  const { start, end } = getCalendarRange(dateValue, mode);
  if (mode === 'day') {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(start);
  }

  const lastDay = new Date(end);
  lastDay.setDate(lastDay.getDate() - 1);
  const firstText = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
  }).format(start);
  const lastText = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: start.getFullYear() === lastDay.getFullYear() ? undefined : 'numeric',
  }).format(lastDay);
  return `${firstText} – ${lastText}`;
}

function eventDateTime(event, endpoint) {
  const value = event[endpoint];
  if (value?.date) {
    return parseLocalDate(value.date);
  }
  return new Date(value.dateTime);
}

function eventTimeLabel(event) {
  if (event.start?.date) {
    return 'All day';
  }

  const formatter = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${formatter.format(eventDateTime(event, 'start'))} – ${formatter.format(eventDateTime(event, 'end'))}`;
}

function eventDateLabel(event) {
  const start = eventDateTime(event, 'start');
  const end = eventDateTime(event, 'end');
  const options = { month: 'short', day: 'numeric' };
  const first = new Intl.DateTimeFormat(undefined, options).format(start);

  if (event.start?.date && event.end?.date) {
    const lastInclusive = new Date(end);
    lastInclusive.setDate(lastInclusive.getDate() - 1);
    if (lastInclusive.toDateString() === start.toDateString()) {
      return first;
    }
    return `${first} – ${new Intl.DateTimeFormat(undefined, options).format(lastInclusive)}`;
  }

  if (start.toDateString() === end.toDateString()) {
    return first;
  }
  return `${first} – ${new Intl.DateTimeFormat(undefined, options).format(end)}`;
}

function eventOccursOnDate(event, date) {
  const start = eventDateTime(event, 'start');
  const end = eventDateTime(event, 'end');
  const dayStart = parseLocalDate(date);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);
  return start < dayEnd && end > dayStart;
}

function dateStrip(dateValue, events) {
  const { start } = getCalendarRange(dateValue, 'week');
  return `
    <div class="week-strip" aria-label="Days this week">
      ${Array.from({ length: 7 }, (_, index) => {
        const date = new Date(start);
        date.setDate(start.getDate() + index);
        const value = localDateString(date);
        const count = events.filter((event) => eventOccursOnDate(event, value)).length;
        const isSelected = value === dateValue;
        const isToday = value === localDateString(new Date());
        return `
          <button
            class="week-day${isSelected ? ' is-selected' : ''}${isToday ? ' is-today' : ''}"
            type="button"
            data-calendar-select-date="${value}"
            aria-pressed="${isSelected}"
          >
            <span>${new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(date)}</span>
            <strong>${date.getDate()}</strong>
            <small>${count || ''}</small>
          </button>
        `;
      }).join('')}
    </div>
  `;
}

function eventCard(event) {
  const title = event.summary || 'Untitled event';
  const recurring = event.recurringEventId || event.recurrence?.length;
  return `
    <button
      class="calendar-event"
      type="button"
      data-calendar-select-event="${escapeHtml(event.id)}"
      aria-label="View ${escapeHtml(title)}, ${escapeHtml(eventTimeLabel(event))}"
    >
      <span class="calendar-event-marker" aria-hidden="true"></span>
      <span class="calendar-event-copy">
        <strong>${escapeHtml(title)}</strong>
        <span>${escapeHtml(eventTimeLabel(event))}${recurring ? ' · Repeats' : ''}</span>
      </span>
      <span class="calendar-event-chevron" aria-hidden="true">${icon('chevron', 17)}</span>
    </button>
  `;
}

function dayEvents(dateValue, events) {
  const matches = events.filter((event) => eventOccursOnDate(event, dateValue));
  if (!matches.length) {
    return `
      <div class="agenda-empty">
        <span class="agenda-line" aria-hidden="true"></span>
        <div class="empty-state-mark" aria-hidden="true">${icon('calendar', 25)}</div>
        <h2>No events to show</h2>
        <p>Your Google Calendar is clear for this day.</p>
      </div>
    `;
  }
  return `<div class="calendar-event-list">${matches.map(eventCard).join('')}</div>`;
}

function weekEvents(dateValue, events) {
  const { start } = getCalendarRange(dateValue, 'week');
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return localDateString(date);
  });

  if (!events.length) {
    return `
      <div class="week-empty">
        <div class="empty-state-mark" aria-hidden="true">${icon('calendar', 27)}</div>
        <h2>Your week, at a glance</h2>
        <p>No events are scheduled in Google Calendar this week.</p>
      </div>
    `;
  }

  return `
    <div class="week-agenda">
      ${days.map((date) => {
        const day = parseLocalDate(date);
        const eventsForDay = events.filter((event) => eventOccursOnDate(event, date));
        return `
          <section class="week-agenda-day">
            <h3>
              <span>${new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(day)}</span>
              <small>${eventsForDay.length || '—'}</small>
            </h3>
            ${eventsForDay.length ? eventsForDay.map(eventCard).join('') : '<p class="week-agenda-empty">No events</p>'}
          </section>
        `;
      }).join('')}
    </div>
  `;
}

function formatDateTimeInput(value, fallback) {
  if (!value) {
    return `${fallback}T09:00`;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return `${fallback}T09:00`;
  }
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formValues(mode, event, task, dateValue, draft) {
  if (draft) {
    return draft;
  }

  if (!event) {
    const taskDate = task?.due_date || dateValue;
    return {
      title: task?.title ?? '',
      description: task?.description ?? '',
      location: '',
      start: `${taskDate}T09:00`,
      end: `${taskDate}T10:00`,
      allDay: false,
      reminder: '',
    };
  }

  const allDay = Boolean(event.start?.date);
  let start;
  let end;
  if (allDay) {
    start = `${event.start.date}T00:00`;
    const lastDay = new Date(`${event.end.date}T00:00:00`);
    lastDay.setDate(lastDay.getDate() - 1);
    end = `${localDateString(lastDay)}T00:00`;
  } else {
    start = formatDateTimeInput(event.start?.dateTime, dateValue);
    end = formatDateTimeInput(event.end?.dateTime, dateValue);
  }

  return {
    title: event.summary ?? '',
    description: event.description ?? '',
    location: event.location ?? '',
    start,
    end,
    allDay,
    reminder: event.reminders?.overrides?.find((item) => item.method === 'popup')?.minutes ?? '',
  };
}

function calendarEventForm(mode, event, task, dateValue, draft) {
  const values = formValues(mode, event, task, dateValue, draft);
  const editing = mode === 'edit';
  const scheduling = mode === 'schedule';
  return `
    <form class="calendar-event-form panel" id="calendar-event-form">
      <div class="section-title-row">
        <div>
          <p class="eyebrow">${scheduling ? 'SCHEDULE A TASK' : editing ? 'UPDATE YOUR CALENDAR' : 'ADD TO GOOGLE CALENDAR'}</p>
          <h2>${scheduling ? 'Schedule task' : editing ? 'Edit event' : 'New event'}</h2>
        </div>
        <button class="text-button" type="button" data-calendar-action="cancel-form">Cancel</button>
      </div>
      ${scheduling ? `<p class="calendar-linked-task">${escapeHtml(task.title)} will remain in your local task list.</p>` : ''}
      <label class="form-field">
        <span>Title</span>
        <input name="summary" type="text" maxlength="1024" required value="${escapeHtml(values.title)}" placeholder="What is happening?" />
      </label>
      <label class="form-field">
        <span>Description <small>Optional</small></span>
        <textarea name="description" rows="2" maxlength="8192" placeholder="Add event details">${escapeHtml(values.description)}</textarea>
      </label>
      <label class="form-field">
        <span>Location <small>Optional</small></span>
        <input name="location" type="text" maxlength="1024" value="${escapeHtml(values.location)}" placeholder="Add a place" />
      </label>
      <label class="calendar-all-day">
        <input name="all_day" type="checkbox"${values.allDay ? ' checked' : ''} />
        <span>All-day event</span>
      </label>
      <div class="calendar-event-time-fields">
        <label class="form-field">
          <span>${values.allDay ? 'Start date' : 'Starts'}</span>
          <input name="start" type="${values.allDay ? 'date' : 'datetime-local'}" required value="${escapeHtml(values.allDay ? values.start.slice(0, 10) : values.start)}" />
        </label>
        <label class="form-field">
          <span>${values.allDay ? 'End date (inclusive)' : 'Ends'}</span>
          <input name="end" type="${values.allDay ? 'date' : 'datetime-local'}" required value="${escapeHtml(values.allDay ? values.end.slice(0, 10) : values.end)}" />
        </label>
      </div>
      <label class="form-field">
        <span>Reminder <small>Optional</small></span>
        <select name="reminder_minutes">
          <option value="">Use Google Calendar default</option>
          ${[5, 10, 15, 30, 60].map((minutes) => `<option value="${minutes}"${Number(values.reminder) === minutes ? ' selected' : ''}>${minutes} minutes before</option>`).join('')}
        </select>
      </label>
      <div class="calendar-form-actions">
        <button class="secondary-button" type="button" data-calendar-action="availability">Check availability</button>
        <button class="primary-button" type="submit">${scheduling ? 'Schedule task' : editing ? 'Save event' : 'Create event'}</button>
      </div>
    </form>
  `;
}

function selectedEventDetails(event) {
  if (!event) {
    return '';
  }
  const title = event.summary || 'Untitled event';
  const recurring = event.recurringEventId || event.recurrence?.length;
  return `
    <article class="calendar-event-details panel">
      <div class="section-title-row">
        <div>
          <p class="eyebrow">EVENT DETAILS</p>
          <h2>${escapeHtml(title)}</h2>
        </div>
        <button class="text-button" type="button" data-calendar-action="close-event">Close</button>
      </div>
      <p class="calendar-event-detail-line">${icon('clock', 15)} ${escapeHtml(eventDateLabel(event))} · ${escapeHtml(eventTimeLabel(event))}</p>
      ${event.location ? `<p class="calendar-event-detail-line">${icon('anchor', 15)} ${escapeHtml(event.location)}</p>` : ''}
      ${event.description ? `<p class="calendar-event-description">${escapeHtml(event.description)}</p>` : ''}
      ${recurring ? '<span class="calendar-repeat-label">Recurring event</span>' : ''}
      <div class="calendar-form-actions">
        <button class="secondary-button" type="button" data-calendar-action="edit-event">Edit event</button>
        <button class="task-action task-action--danger" type="button" data-calendar-action="delete-event">Delete event</button>
      </div>
    </article>
  `;
}

function availabilityResult(result) {
  if (!result) {
    return '';
  }
  if (result.error) {
    return `<p class="screen-message screen-message--error" role="alert">${escapeHtml(result.error)}</p>`;
  }
  if (!result.busy.length) {
    return '<p class="calendar-availability calendar-availability--free" role="status">No busy time found for this interval.</p>';
  }
  return `
    <div class="calendar-availability" role="status">
      <strong>${result.busy.length} busy ${result.busy.length === 1 ? 'period' : 'periods'}:</strong>
      ${result.busy.map((interval) => `<span>${escapeHtml(new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(interval.start)))} – ${escapeHtml(new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(interval.end)))}</span>`).join('')}
    </div>
  `;
}

function accountCard(state) {
  const statusText = !state.calendarSupported
    ? 'Available in the Android app'
    : state.calendarStatus === 'loading'
      ? 'Checking connection…'
      : state.calendarConnected
        ? 'Connected to your Google account'
        : state.calendarStatus === 'error'
          ? 'Connection status unavailable'
          : 'Not connected';

  let action;
  if (!state.calendarSupported) {
    action = '<button class="secondary-button" type="button" disabled>Android only</button>';
  } else if (state.calendarConnected) {
    action = '<button class="secondary-button" type="button" data-calendar-action="disconnect">Disconnect</button>';
  } else {
    action = `<button class="primary-button" type="button" data-calendar-action="${state.calendarStatus === 'error' ? 'retry-status' : 'connect'}"${state.calendarStatus === 'loading' ? ' disabled' : ''}>${state.calendarStatus === 'error' ? 'Retry' : 'Connect'}</button>`;
  }

  return `
    <div class="calendar-account panel">
      <span class="calendar-account-icon">${icon('calendar', 18)}</span>
      <div>
        <h2>Google Calendar</h2>
        <p>${statusText}</p>
      </div>
      ${action}
    </div>
  `;
}

export function calendarPage(state) {
  const {
    calendarMode: mode,
    calendarDate: dateValue,
    calendarEvents: events,
    calendarLoading,
    calendarError,
    calendarSelectedEventId,
    calendarFormMode,
    calendarEditingEvent,
    schedulingTask,
    calendarAvailability,
    calendarFormDraft,
  } = state;
  const selectedEvent = events.find((event) => event.id === calendarSelectedEventId);
  const viewLabel = formatHeaderDate(dateValue, mode);

  return `
    <section class="page calendar-page" aria-labelledby="calendar-title">
      <header class="page-heading">
        <p class="eyebrow">YOUR SCHEDULE</p>
        <h1 id="calendar-title">Calendar</h1>
        <p class="date-line">Your Google Calendar, in step with your day.</p>
      </header>

      ${accountCard(state)}

      <div class="calendar-controls" role="group" aria-label="Calendar view">
        <button class="view-switch${mode === 'day' ? ' is-active' : ''}" type="button" data-calendar-mode="day" aria-pressed="${mode === 'day'}">Day</button>
        <button class="view-switch${mode === 'week' ? ' is-active' : ''}" type="button" data-calendar-mode="week" aria-pressed="${mode === 'week'}">Week</button>
        <span class="calendar-view-caption">${mode === 'day' ? 'DAY VIEW' : 'WEEK VIEW'}</span>
      </div>

      <div class="calendar-date-navigation">
        <button class="calendar-icon-button" type="button" data-calendar-action="previous" aria-label="Previous ${mode}">${icon('chevron', 18)}</button>
        <div class="calendar-date-heading">
          <p class="eyebrow">${dateValue === localDateString(new Date()) ? 'TODAY' : mode === 'day' ? 'SELECTED DAY' : 'SELECTED WEEK'}</p>
          <h2>${escapeHtml(viewLabel)}</h2>
        </div>
        <button class="calendar-icon-button calendar-icon-button--next" type="button" data-calendar-action="next" aria-label="Next ${mode}">${icon('chevron', 18)}</button>
        <button class="text-button calendar-today-button" type="button" data-calendar-action="today">Today</button>
      </div>

      ${state.calendarStatus === 'error' && !state.calendarSupported ? '<p class="screen-message screen-message--error" role="alert">Google Calendar integration requires the Android app.</p>' : ''}
      ${calendarError ? `<p class="screen-message screen-message--error" role="alert">${escapeHtml(calendarError)}</p>` : ''}
      ${state.calendarStale && state.calendarUpdatedAt ? `<p class="calendar-cache-notice" role="status">Showing cached Calendar data from ${escapeHtml(new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(state.calendarUpdatedAt)))}. Google Calendar may have changed since then.</p>` : ''}
      ${calendarLoading ? '<p class="calendar-loading" role="status"><span class="loading-mark"></span>Syncing with Google Calendar…</p>' : ''}

      ${state.calendarConnected ? `
        <article class="calendar-view panel">
          ${mode === 'week' ? dateStrip(dateValue, events) : ''}
          ${mode === 'day' ? dayEvents(dateValue, events) : weekEvents(dateValue, events)}
        </article>
        <div class="calendar-primary-actions">
          <button class="primary-button" type="button" data-calendar-action="new-event">${icon('calendar', 16)} Create event</button>
          <button class="secondary-button" type="button" data-calendar-action="refresh">${icon('anchor', 15)} Refresh</button>
        </div>
        ${selectedEventDetails(selectedEvent)}
        ${calendarFormMode ? calendarEventForm(calendarFormMode, calendarEditingEvent, schedulingTask, dateValue, calendarFormDraft) : ''}
        ${availabilityResult(calendarAvailability)}
      ` : state.calendarSupported ? `
        <article class="calendar-view calendar-connect-panel panel">
          <div class="empty-state-mark" aria-hidden="true">${icon('calendar', 27)}</div>
          <h2>Connect your schedule</h2>
          <p>Shipfu reads and changes events only after you grant Google Calendar access. Your events remain in Google Calendar.</p>
        </article>
      ` : `
        <article class="calendar-view calendar-connect-panel panel">
          <div class="empty-state-mark" aria-hidden="true">${icon('calendar', 27)}</div>
          <h2>Calendar needs Android</h2>
          <p>Native Google account authorization and Calendar access are available in the installed Android app.</p>
        </article>
      `}
      <p class="calendar-privacy">${icon('shield', 14)} Google Calendar remains the source of truth. A temporary on-device snapshot supports offline widget and reminder display; it may be out of date.</p>
    </section>
  `;
}
