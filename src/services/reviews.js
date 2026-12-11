import { getDatabase } from '../database/database.js';
import { createId, validateDateOnly, ValidationError } from './validation.js';
import { getSetting } from './settings.js';

export const DEFAULT_BRIEFING_SETTINGS = Object.freeze({
  morningEnabled: false,
  morningTime: '08:00',
  eveningEnabled: false,
  eveningTime: '20:30',
  reschedulePolicy: 'ask',
});

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export function validateBriefingSettings(input) {
  if (!input || typeof input !== 'object') {
    throw new ValidationError('Briefing settings are required.');
  }
  if (!TIME_PATTERN.test(String(input.morningTime)) || !TIME_PATTERN.test(String(input.eveningTime))) {
    throw new ValidationError('Choose valid briefing and review times.');
  }
  if (!['ask', 'never'].includes(input.reschedulePolicy)) {
    throw new ValidationError('Choose a valid rescheduling preference.');
  }
  return {
    morningEnabled: input.morningEnabled === true,
    morningTime: String(input.morningTime),
    eveningEnabled: input.eveningEnabled === true,
    eveningTime: String(input.eveningTime),
    reschedulePolicy: input.reschedulePolicy,
  };
}

function presentSettings(row) {
  return {
    morningEnabled: Number(row.morning_enabled) === 1,
    morningTime: row.morning_time,
    eveningEnabled: Number(row.evening_enabled) === 1,
    eveningTime: row.evening_time,
    reschedulePolicy: row.reschedule_policy,
  };
}

async function writeSettings(settings) {
  await getDatabase().run(
    `INSERT INTO briefing_settings (
      id, morning_enabled, morning_time, evening_enabled, evening_time, reschedule_policy, updated_at
    ) VALUES (1, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET morning_enabled = excluded.morning_enabled,
      morning_time = excluded.morning_time, evening_enabled = excluded.evening_enabled,
      evening_time = excluded.evening_time, reschedule_policy = excluded.reschedule_policy,
      updated_at = excluded.updated_at`,
    [
      settings.morningEnabled ? 1 : 0,
      settings.morningTime,
      settings.eveningEnabled ? 1 : 0,
      settings.eveningTime,
      settings.reschedulePolicy,
      new Date().toISOString(),
    ],
  );
}

/** First read seeds the morning briefing from the earlier "daily briefing" reminder
 * preference so an existing configuration keeps working. */
export async function getBriefingSettings() {
  const result = await getDatabase().query('SELECT * FROM briefing_settings WHERE id = 1');
  const row = result.values?.[0];
  if (row) {
    return presentSettings(row);
  }

  const seeded = { ...DEFAULT_BRIEFING_SETTINGS };
  try {
    const legacy = JSON.parse((await getSetting('device.notifications')) ?? 'null');
    if (legacy?.enabled === true && legacy.dailyBriefing === true && Number.isInteger(legacy.briefingHour)) {
      seeded.morningEnabled = true;
      seeded.morningTime = `${String(legacy.briefingHour).padStart(2, '0')}:00`;
    }
  } catch {
    // An unreadable legacy preference simply leaves the defaults in place.
  }
  await writeSettings(seeded);
  return seeded;
}

export async function saveBriefingSettings(input) {
  const settings = validateBriefingSettings(input);
  await writeSettings(settings);
  return settings;
}

export async function getDailyReview(reviewDate, kind) {
  const date = validateDateOnly(reviewDate, 'Review date');
  const result = await getDatabase().query(
    'SELECT * FROM daily_reviews WHERE review_date = ? AND kind = ?',
    [date, kind],
  );
  return result.values?.[0] ?? null;
}

async function upsertReview(reviewDate, kind, fields) {
  const date = validateDateOnly(reviewDate, 'Review date');
  const existing = await getDailyReview(date, kind);
  const now = new Date().toISOString();
  if (!existing) {
    await getDatabase().run(
      `INSERT INTO daily_reviews (
        id, review_date, kind, ai_commentary, fingerprint, reschedule_decision,
        rescheduled_count, acknowledged, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        createId(), date, kind, fields.ai_commentary ?? '', fields.fingerprint ?? '',
        fields.reschedule_decision ?? 'none', fields.rescheduled_count ?? 0,
        fields.acknowledged ?? 0, now, now,
      ],
    );
  } else {
    const next = { ...existing, ...fields };
    await getDatabase().run(
      `UPDATE daily_reviews SET ai_commentary = ?, fingerprint = ?, reschedule_decision = ?,
         rescheduled_count = ?, acknowledged = ?, updated_at = ? WHERE id = ?`,
      [
        next.ai_commentary, next.fingerprint, next.reschedule_decision,
        next.rescheduled_count, next.acknowledged, now, existing.id,
      ],
    );
  }
  return getDailyReview(date, kind);
}

export function saveReviewCommentary(reviewDate, kind, commentary, fingerprint) {
  return upsertReview(reviewDate, kind, { ai_commentary: commentary, fingerprint });
}

export function recordRescheduleDecision(reviewDate, decision, count = 0) {
  if (!['none', 'rescheduled', 'kept'].includes(decision)) {
    throw new ValidationError('Choose a valid rescheduling decision.');
  }
  return upsertReview(reviewDate, 'evening', {
    reschedule_decision: decision,
    rescheduled_count: count,
  });
}

export function acknowledgeReview(reviewDate, kind) {
  return upsertReview(reviewDate, kind, { acknowledged: 1 });
}
