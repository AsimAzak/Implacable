import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_DEVICE_SETTINGS,
  validateDeviceSettings,
} from '../src/services/deviceFeatures.js';

test('device settings accept valid local reminder preferences', () => {
  const settings = validateDeviceSettings({
    ...DEFAULT_DEVICE_SETTINGS,
    enabled: true,
    reminderMinutes: '60',
    briefingHour: 7,
  });

  assert.equal(settings.enabled, true);
  assert.equal(settings.reminderMinutes, 60);
  assert.equal(settings.briefingHour, 7);
});

test('device settings reject unsupported reminder delays and invalid hours', () => {
  assert.throws(
    () => validateDeviceSettings({
      ...DEFAULT_DEVICE_SETTINGS,
      reminderMinutes: 30,
    }),
    /invalid/i,
  );
  assert.throws(
    () => validateDeviceSettings({
      ...DEFAULT_DEVICE_SETTINGS,
      deadlineHour: 24,
    }),
    /invalid/i,
  );
});
