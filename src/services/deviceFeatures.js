import { Capacitor, registerPlugin } from '@capacitor/core';
import { getSetting, setSetting } from './settings.js';

const ShipfuNative = registerPlugin('ShipfuNative');
const PREFERENCES_KEY = 'device.notifications';

export const DEFAULT_DEVICE_SETTINGS = Object.freeze({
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
});

function parseSettings(value) {
  if (value === null) {
    return { ...DEFAULT_DEVICE_SETTINGS };
  }

  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error('Saved notification preferences could not be read.', {
      cause: error,
    });
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Saved notification preferences are invalid. Review Device settings.');
  }

  const valid =
    typeof parsed.enabled === 'boolean' &&
    typeof parsed.taskReminders === 'boolean' &&
    typeof parsed.calendarReminders === 'boolean' &&
    typeof parsed.overdueReminders === 'boolean' &&
    typeof parsed.dailyBriefing === 'boolean' &&
    typeof parsed.characterStyle === 'boolean' &&
    typeof parsed.calendarResumeSync === 'boolean' &&
    [15, 60, 1440].includes(parsed.reminderMinutes) &&
    Number.isInteger(parsed.deadlineHour) &&
    parsed.deadlineHour >= 0 &&
    parsed.deadlineHour <= 23 &&
    Number.isInteger(parsed.overdueHour) &&
    parsed.overdueHour >= 0 &&
    parsed.overdueHour <= 23 &&
    Number.isInteger(parsed.briefingHour) &&
    parsed.briefingHour >= 0 &&
    parsed.briefingHour <= 23;

  if (!valid) {
    throw new Error('Saved notification preferences are invalid. Review Device settings.');
  }
  return parsed;
}

export async function getDeviceSettings() {
  return parseSettings(await getSetting(PREFERENCES_KEY));
}

export function validateDeviceSettings(input) {
  if (!input || typeof input !== 'object') {
    throw new TypeError('Device preferences are required.');
  }
  const next = {
    enabled: input.enabled === true,
    taskReminders: input.taskReminders === true,
    calendarReminders: input.calendarReminders === true,
    overdueReminders: input.overdueReminders === true,
    dailyBriefing: input.dailyBriefing === true,
    reminderMinutes: Number(input.reminderMinutes),
    deadlineHour: Number(input.deadlineHour),
    overdueHour: Number(input.overdueHour),
    briefingHour: Number(input.briefingHour),
    characterStyle: input.characterStyle === true,
    calendarResumeSync: input.calendarResumeSync === true,
  };
  return parseSettings(JSON.stringify(next));
}

export async function saveDeviceSettings(input) {
  const next = validateDeviceSettings(input);
  await setSetting(PREFERENCES_KEY, JSON.stringify(next));
  return next;
}

export async function getDeviceFeatureStatus() {
  if (Capacitor.getPlatform() !== 'android') {
    return {
      supported: false,
      notificationsGranted: false,
      notificationsEnabled: false,
    };
  }
  return ShipfuNative.getStatus();
}

export async function requestNotificationPermission() {
  if (Capacitor.getPlatform() !== 'android') {
    throw new Error('Android notification permissions are available in the installed app.');
  }
  return ShipfuNative.requestNotificationPermission();
}

export async function openNotificationSettings() {
  if (Capacitor.getPlatform() !== 'android') {
    throw new Error('Android notification settings are available in the installed app.');
  }
  return ShipfuNative.openNotificationSettings();
}

export async function getNativeFeatureSnapshot() {
  if (Capacitor.getPlatform() !== 'android') {
    return null;
  }
  const result = await ShipfuNative.getSnapshot();
  try {
    return JSON.parse(result.snapshot || '{}');
  } catch (error) {
    throw new Error('The saved widget snapshot could not be read.', { cause: error });
  }
}

export async function syncNativeFeatureSnapshot(snapshot) {
  if (Capacitor.getPlatform() !== 'android') {
    return null;
  }
  if (!snapshot || typeof snapshot !== 'object') {
    throw new TypeError('A current task and calendar snapshot is required.');
  }
  return ShipfuNative.syncSnapshot({ snapshot: JSON.stringify(snapshot) });
}

const WIDGET_ROUTES = ['home', 'tasks', 'calendar', 'chat', 'review', 'focus', 'habits', 'notebook'];

export async function getPendingWidgetRoute() {
  if (Capacitor.getPlatform() !== 'android') {
    return null;
  }
  const result = await ShipfuNative.getPendingWidgetRoute();
  return WIDGET_ROUTES.includes(result.route) ? result.route : null;
}

export function listenForWidgetRoutes(listener) {
  if (Capacitor.getPlatform() !== 'android') {
    return null;
  }
  return ShipfuNative.addListener('widgetRoute', ({ route }) => {
    if (WIDGET_ROUTES.includes(route)) {
      listener(route);
    }
  });
}

/** Mirrors the persisted focus session to Android: completion alarm, countdown
 * notification, and optional Do Not Disturb. The database stays the source of truth. */
export async function syncFocusTimerNative(payload) {
  if (Capacitor.getPlatform() !== 'android') {
    return null;
  }
  return ShipfuNative.syncFocusTimer(payload);
}

export async function getFocusNativeStatus() {
  if (Capacitor.getPlatform() !== 'android') {
    return { supported: false, dndAccessGranted: false, exactAlarmsAllowed: false };
  }
  return ShipfuNative.getFocusStatus();
}

export async function openDndAccessSettings() {
  if (Capacitor.getPlatform() !== 'android') {
    throw new Error('Do Not Disturb access is managed in Android settings.');
  }
  return ShipfuNative.openDndAccessSettings();
}
