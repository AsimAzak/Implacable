import { escapeHtml, icon } from '../components/icons.js';
import { implacable } from '../character/implacable.js';
import { AI_MODELS } from '../services/aiSettings.js';

function renderSectionHeading(iconName, eyebrow, title, titleId) {
  return `
    <header class="settings-group-heading">
      <span class="settings-group-icon" aria-hidden="true">${icon(iconName, 18)}</span>
      <div>
        <p class="eyebrow">${escapeHtml(eyebrow)}</p>
        <h2 id="${titleId}">${escapeHtml(title)}</h2>
      </div>
    </header>
  `;
}

function renderAISettings(settings, message, messageType, isTesting) {
  const options = AI_MODELS.map(
    (model) => `
      <option value="${model.id}"${settings.model === model.id ? ' selected' : ''}>
        ${escapeHtml(model.label)}
      </option>
    `,
  ).join('');
  const keyStatus = !settings.supported
    ? 'Secure key entry is available in the Android app.'
    : settings.configured
      ? 'An API key is saved in Android Keystore. It is never displayed here.'
      : 'No API key is saved on this device.';

  return `
    <section class="settings-group panel" id="settings-ai" aria-labelledby="settings-ai-title">
      ${renderSectionHeading('shield', 'AI & API', 'Implacable intelligence', 'settings-ai-title')}
      <form class="settings-group-content" id="ai-settings-form">
        <label class="form-field">
          <span>OpenAI model</span>
          <select name="model">${options}</select>
        </label>
        <label class="form-field ai-temperature-field">
          <span>Creativity <strong>${Number(settings.temperature).toFixed(1)}</strong></span>
          <input name="temperature" type="range" min="0" max="1" step="0.1" value="${settings.temperature}" />
          <small>Lower is more predictable; higher is more varied.</small>
        </label>
        <p class="ai-privacy-note">Shipfu sends requests directly to OpenAI using the Responses API with response storage disabled. Relevant conversation context and, when enabled, selected memories are sent to answer your request.</p>
        <div class="ai-key-row">
          <p>${escapeHtml(keyStatus)}</p>
          <div class="ai-key-actions">
            <button class="secondary-button" type="button" data-ai-action="configure-key"${settings.supported ? '' : ' disabled'}>
              ${settings.configured ? 'Replace key' : 'Set API key'}
            </button>
            ${settings.configured ? '<button class="task-action task-action--danger" type="button" data-ai-action="remove-key">Remove key</button>' : ''}
          </div>
        </div>
        <div class="ai-settings-actions">
          <button class="primary-button" type="submit">Save AI settings</button>
          <button class="secondary-button" type="button" data-ai-action="test-connection"${!settings.supported || !settings.configured || isTesting ? ' disabled' : ''}>
            ${isTesting ? 'Testing…' : 'Test connection'}
          </button>
          <button class="text-button" type="button" data-ai-action="clear-history">Clear conversation</button>
        </div>
        ${message ? `<p class="screen-message screen-message--${messageType}" role="${messageType === 'error' ? 'alert' : 'status'}">${escapeHtml(message)}</p>` : ''}
      </form>
    </section>
  `;
}

function formatTime(value) {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value));
}

function renderMemories(memories) {
  return memories.length
    ? memories.map((memory) => `
        <article class="memory-row">
          <div>
            <span class="memory-category">${escapeHtml(memory.category)}</span>
            <p>${escapeHtml(memory.content)}</p>
            <time datetime="${escapeHtml(memory.updated_at)}">Updated ${formatTime(memory.updated_at)}</time>
          </div>
          <button class="task-action task-action--danger" type="button" data-memory-delete="${escapeHtml(memory.id)}" aria-label="Delete saved memory">Delete</button>
        </article>
      `).join('')
    : '<p class="conversation-empty">No saved memories yet.</p>';
}

function renderMemorySettings(settings, memories, message, messageType) {
  return `
    <section class="settings-group panel" id="settings-memory" aria-labelledby="settings-memory-title">
      ${renderSectionHeading('sparkle', 'MEMORY', 'What Implacable remembers', 'settings-memory-title')}
      <div class="settings-group-content">
        <form id="memory-settings-form" class="settings-inline-form">
          <label class="ai-memory-toggle">
            <input name="memory_enabled" type="checkbox"${settings.memoryEnabled ? ' checked' : ''} />
            <span>Use relevant saved memories in conversations</span>
          </label>
          <p class="ai-privacy-note">${settings.memoryEnabled
            ? 'Selected notes may be sent to OpenAI with a request. Implacable asks before saving or changing a memory.'
            : 'Memory is off for AI requests. Existing notes remain here until you delete them.'}</p>
          <button class="primary-button" type="submit">Save memory preference</button>
          ${message ? `<p class="screen-message screen-message--${messageType}" role="${messageType === 'error' ? 'alert' : 'status'}">${escapeHtml(message)}</p>` : ''}
        </form>
        <div class="memory-list">
          <div class="settings-subheading">
            <h3>Saved memories</h3>
            <span>${memories.length}</span>
          </div>
          ${renderMemories(memories)}
        </div>
      </div>
    </section>
  `;
}

function renderUsage(usage, model) {
  const total = usage?.total ?? { requests: 0, input: 0, cached: 0, output: 0, cost: 0 };
  const cost = Number(total.cost) ? `$${Number(total.cost).toFixed(4)}` : 'Not available (configure model pricing locally)';
  const pricing = usage?.pricing?.[model] ?? {};
  return `
    <section class="settings-group panel" id="settings-usage" aria-labelledby="settings-usage-title">
      ${renderSectionHeading('shield', 'USAGE', 'API cost visibility', 'settings-usage-title')}
      <div class="settings-group-content">
        <div class="usage-grid">
          <span>Requests <strong>${total.requests}</strong></span>
          <span>Input tokens <strong>${total.input.toLocaleString()}</strong></span>
          <span>Cached tokens <strong>${total.cached.toLocaleString()}</strong></span>
          <span>Output tokens <strong>${total.output.toLocaleString()}</strong></span>
          <span>Estimated cost <strong>${escapeHtml(cost)}</strong></span>
        </div>
        <p class="ai-privacy-note">Usage is read from OpenAI response metadata and stored locally without keys or message content. Cost is shown only when pricing has been configured for the model.</p>
        <form id="pricing-settings-form" class="settings-inline-form">
          <strong>Pricing for ${escapeHtml(model || 'selected model')} (USD per million tokens)</strong>
          <div class="usage-pricing-grid">
            <input name="pricing_input" type="number" min="0" step="0.000001" placeholder="Input" value="${pricing.input ?? ''}" required />
            <input name="pricing_cached" type="number" min="0" step="0.000001" placeholder="Cached input" value="${pricing.cached ?? ''}" required />
            <input name="pricing_output" type="number" min="0" step="0.000001" placeholder="Output" value="${pricing.output ?? ''}" required />
            <button class="secondary-button" type="submit">Save pricing</button>
          </div>
        </form>
        ${usage?.byModel?.length ? `<div class="usage-breakdown"><h3>By model</h3>${usage.byModel.map((row) => `<p><span>${escapeHtml(row.key)}</span><span>${row.requests} requests · ${row.input.toLocaleString()} in · ${row.output.toLocaleString()} out</span></p>`).join('')}</div>` : ''}
      </div>
    </section>
  `;
}

function renderDeviceSettings(settings, status, message, messageType) {
  const permissionLabel = !status.supported
    ? 'Device permissions are available in the Android app.'
    : !status.notificationsGranted
      ? 'Android notification permission has not been granted.'
      : !status.notificationsEnabled
        ? 'Notifications are disabled in Android settings.'
        : 'Android notifications are allowed.';

  return `
    <section class="settings-group panel" id="settings-device" aria-labelledby="settings-device-title">
      ${renderSectionHeading('anchor', 'DEVICE', 'On-device behavior', 'settings-device-title')}
      <div class="settings-group-content">
        <p class="ai-privacy-note">${escapeHtml(permissionLabel)} Scheduled reminders use Android WorkManager and may be delayed by battery or Do Not Disturb settings.</p>
        <form id="device-settings-form" class="settings-inline-form">
          <label class="ai-memory-toggle">
            <input name="calendar_resume_sync" type="checkbox"${settings.calendarResumeSync ? ' checked' : ''} />
            <span>Refresh Calendar when the app returns while Calendar is open</span>
          </label>
          <button class="primary-button" type="submit">Save device settings</button>
          ${status.supported ? '<button class="secondary-button" type="button" data-device-action="open-notification-settings">Android notification settings</button>' : ''}
          ${message ? `<p class="screen-message screen-message--${messageType}" role="${messageType === 'error' ? 'alert' : 'status'}">${escapeHtml(message)}</p>` : ''}
        </form>
      </div>
    </section>
  `;
}

function timeValue(hour) {
  return `${String(hour).padStart(2, '0')}:00`;
}

function renderReminderSettings(settings, status, message, messageType) {
  return `
    <section class="settings-group panel" id="settings-reminders" aria-labelledby="settings-reminders-title">
      ${renderSectionHeading('clock', 'REMINDERS & NOTIFICATIONS', 'A timely nudge', 'settings-reminders-title')}
      <form class="settings-group-content" id="reminder-settings-form">
        <label class="ai-memory-toggle">
          <input name="enabled" type="checkbox"${settings.enabled ? ' checked' : ''}${status.supported ? '' : ' disabled'} />
          <span>Enable Shipfu notifications</span>
        </label>
        <div class="device-notification-options">
          <label class="ai-memory-toggle">
            <input name="task_reminders" type="checkbox"${settings.taskReminders ? ' checked' : ''} />
            <span>Task deadline reminders</span>
          </label>
          <label class="ai-memory-toggle">
            <input name="calendar_reminders" type="checkbox"${settings.calendarReminders ? ' checked' : ''} />
            <span>Cached Google Calendar event reminders</span>
          </label>
          <label class="ai-memory-toggle">
            <input name="overdue_reminders" type="checkbox"${settings.overdueReminders ? ' checked' : ''} />
            <span>Daily overdue-task reminder</span>
          </label>
          <label class="ai-memory-toggle">
            <input name="character_style" type="checkbox"${settings.characterStyle ? ' checked' : ''} />
            <span>Use concise Implacable-style notification text</span>
          </label>
          <p class="ai-privacy-note">Morning briefing and evening review times are set under <a href="#review">More → Briefing &amp; Review</a>.</p>
        </div>
        <div class="device-settings-grid">
          <label class="form-field">
            <span>Task and event reminder lead time</span>
            <select name="reminder_minutes">
              <option value="15"${settings.reminderMinutes === 15 ? ' selected' : ''}>15 minutes</option>
              <option value="60"${settings.reminderMinutes === 60 ? ' selected' : ''}>1 hour</option>
              <option value="1440"${settings.reminderMinutes === 1440 ? ' selected' : ''}>1 day</option>
            </select>
          </label>
          <label class="form-field">
            <span>Task deadline / all-day reminder time</span>
            <input name="deadline_time" type="time" value="${timeValue(settings.deadlineHour)}" required />
          </label>
          <label class="form-field">
            <span>Overdue reminder time</span>
            <input name="overdue_time" type="time" value="${timeValue(settings.overdueHour)}" required />
          </label>
        </div>
        <p class="ai-privacy-note">Calendar reminders use the last fetched Google event snapshot. Shipfu does not poll Google in the background; open Calendar to refresh it. Notification channels and importance can be adjusted in Android settings.</p>
        <div class="ai-settings-actions">
          <button class="primary-button" type="submit"${status.supported ? '' : ' disabled'}>Save reminder settings</button>
        </div>
        ${message ? `<p class="screen-message screen-message--${messageType}" role="${messageType === 'error' ? 'alert' : 'status'}">${escapeHtml(message)}</p>` : ''}
      </form>
    </section>
  `;
}

function renderWidgetInfo() {
  return `
    <section class="settings-group panel" id="settings-widget" aria-labelledby="settings-widget-title">
      ${renderSectionHeading('calendar', 'WIDGET', 'Your home-screen companion', 'settings-widget-title')}
      <div class="settings-group-content">
        <div class="widget-help">
          <strong>Adding or resizing the widget</strong>
          <p>Long-press an empty area on your Android home screen, choose Widgets, then add or resize Shipfu. It shows the latest local task counts and cached Calendar information; tap its sections to open Home, Tasks, or Calendar. Its character banner follows the appearance selected below. Task completion is not offered directly from the widget.</p>
        </div>
      </div>
    </section>
  `;
}

function renderAppearance(activeSkinId) {
  return `
    <section class="settings-group panel" id="settings-appearance" aria-labelledby="settings-appearance-title">
      ${renderSectionHeading('sparkle', 'APPEARANCE', 'Implacable’s presentation', 'settings-appearance-title')}
      <div class="settings-group-content">
        <p class="ai-privacy-note">Choose the banner used on Home and the Android widget.</p>
        <div class="settings-appearance-picker" role="group" aria-label="Implacable appearance">
          ${implacable.skins.map((skin) => `
            <button
              class="skin-option${skin.id === activeSkinId ? ' is-active' : ''}"
              type="button"
              data-character-skin="${escapeHtml(skin.id)}"
              aria-pressed="${skin.id === activeSkinId}"
            >${escapeHtml(skin.label)}</button>
          `).join('')}
        </div>
      </div>
    </section>
  `;
}

export function settingsPage({
  aiSettings,
  aiSettingsMessage = '',
  aiSettingsMessageType = 'success',
  isTesting = false,
  memories = [],
  memorySettingsMessage = '',
  memorySettingsMessageType = 'success',
  deviceSettings,
  deviceFeatureStatus,
  deviceSettingsMessage = '',
  deviceSettingsMessageType = 'success',
  reminderSettingsMessage = '',
  reminderSettingsMessageType = 'success',
  characterSkin = 'default',
  usage,
} = {}) {
  const settings = aiSettings ?? {
    supported: false,
    configured: false,
    model: AI_MODELS[0].id,
    temperature: 0.7,
    memoryEnabled: true,
  };
  const savedDeviceSettings = deviceSettings ?? {
    enabled: false,
    taskReminders: true,
    calendarReminders: true,
    overdueReminders: true,
    dailyBriefing: false,
    reminderMinutes: 15,
    deadlineHour: 9,
    overdueHour: 18,
    briefingHour: 8,
    characterStyle: true,
    calendarResumeSync: true,
  };
  const savedDeviceStatus = deviceFeatureStatus ?? {
    supported: false,
    notificationsGranted: false,
    notificationsEnabled: false,
  };

  return `
    <section class="page settings-page" aria-labelledby="settings-title">
      <header class="page-heading">
        <p class="eyebrow">SHIPFU CONFIGURATION</p>
        <h1 id="settings-title">Settings</h1>
        <p class="date-line">A clear course for your assistant and device.</p>
      </header>
      ${renderAISettings(settings, aiSettingsMessage, aiSettingsMessageType, isTesting)}
      ${renderMemorySettings(
        settings,
        memories,
        memorySettingsMessage,
        memorySettingsMessageType,
      )}
      ${renderUsage(usage, settings.model)}
      ${renderDeviceSettings(
        savedDeviceSettings,
        savedDeviceStatus,
        deviceSettingsMessage,
        deviceSettingsMessageType,
      )}
      ${renderReminderSettings(
        savedDeviceSettings,
        savedDeviceStatus,
        reminderSettingsMessage,
        reminderSettingsMessageType,
      )}
      ${renderWidgetInfo()}
      ${renderAppearance(characterSkin)}
    </section>
  `;
}
