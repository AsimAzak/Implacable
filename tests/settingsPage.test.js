import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_DEVICE_SETTINGS } from '../src/services/deviceFeatures.js';
import { implacable } from '../src/character/implacable.js';
import { settingsPage } from '../src/pages/settings.js';

test('settings page groups existing configuration controls by responsibility', () => {
  const html = settingsPage({
    aiSettings: {
      supported: true,
      configured: true,
      model: 'gpt-4.1-mini',
      temperature: 0.7,
      memoryEnabled: true,
    },
    deviceSettings: { ...DEFAULT_DEVICE_SETTINGS },
    deviceFeatureStatus: {
      supported: true,
      notificationsGranted: true,
      notificationsEnabled: true,
    },
    memories: [
      {
        id: 'memory-1',
        category: 'preference',
        content: 'Prefers concise briefings.',
        updated_at: '2025-01-01T10:00:00.000Z',
      },
    ],
    characterSkin: 'default',
  });

  for (const section of [
    'settings-ai',
    'settings-memory',
    'settings-device',
    'settings-reminders',
    'settings-widget',
    'settings-appearance',
  ]) {
    assert.ok(html.includes(`id="${section}"`), `missing ${section} group`);
  }
  assert.ok(html.includes('id="ai-settings-form"'));
  assert.ok(html.includes('id="memory-settings-form"'));
  assert.ok(html.includes('id="device-settings-form"'));
  assert.ok(html.includes('id="reminder-settings-form"'));
  assert.ok(html.includes('data-ai-action="configure-key"'));
  assert.ok(html.includes('data-memory-delete="memory-1"'));
  assert.ok(html.includes('name="calendar_resume_sync"'));
  assert.ok(html.includes('name="reminder_minutes"'));
  assert.equal((html.match(/data-character-skin=/g) || []).length, implacable.skins.length);

  const aiForm = html.slice(
    html.indexOf('id="ai-settings-form"'),
    html.indexOf('</form>', html.indexOf('id="ai-settings-form"')),
  );
  assert.ok(!aiForm.includes('name="memory_enabled"'));
});
