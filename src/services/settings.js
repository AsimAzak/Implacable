import { getDatabase } from '../database/database.js';
import { requireText, ValidationError } from './validation.js';

export async function getSetting(key) {
  const settingKey = requireText(key, 'Setting key', 100);
  const result = await getDatabase().query(
    'SELECT value FROM settings WHERE key = ?',
    [settingKey],
  );

  return result.values?.[0]?.value ?? null;
}

export async function setSetting(key, value) {
  const settingKey = requireText(key, 'Setting key', 100);
  if (typeof value !== 'string' || value.length > 5000) {
    throw new ValidationError('Setting value must be text of 5000 characters or fewer.');
  }

  await getDatabase().run(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [settingKey, value],
  );
}

export async function listSettings() {
  const result = await getDatabase().query(
    'SELECT key, value FROM settings ORDER BY key ASC',
  );
  return result.values ?? [];
}

export async function deleteSetting(key) {
  const settingKey = requireText(key, 'Setting key', 100);
  await getDatabase().run('DELETE FROM settings WHERE key = ?', [settingKey]);
}

export async function invalidateDailyBriefingCache() {
  await getDatabase().run(
    "DELETE FROM settings WHERE key LIKE 'ai.briefing.%'",
  );
}
