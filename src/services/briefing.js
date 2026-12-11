import { getAISettings } from './aiSettings.js';
import { generateBriefingText, generateReviewText } from './ai.js';
import { gatherMorningDigest } from './digestData.js';
import { digestFingerprint } from './dailyDigest.js';
import { getDailyReview, saveReviewCommentary } from './reviews.js';
import { getSetting, setSetting } from './settings.js';
import { localDateString, validateDateOnly } from './validation.js';

function briefingKey(date) {
  return `ai.briefing.${date}`;
}

async function readCachedBriefing(date, model) {
  const saved = await getSetting(briefingKey(date));
  if (saved === null) {
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(saved);
  } catch (error) {
    throw new Error('The saved daily briefing could not be read.', { cause: error });
  }
  if (
    parsed.date !== date ||
    parsed.model !== model ||
    typeof parsed.text !== 'string' ||
    !parsed.text.trim()
  ) {
    return null;
  }
  return parsed.text;
}

async function cacheBriefing(date, model, text) {
  await setSetting(
    briefingKey(date),
    JSON.stringify({ date, model, text, created_at: new Date().toISOString() }),
  );
}

/** Returns today's saved briefing text without ever making a network request. */
export async function peekDailyBriefing({ today = localDateString(), aiSettings } = {}) {
  const date = validateDateOnly(today, 'Briefing date');
  const settings = aiSettings ?? await getAISettings();
  return (date && settings.configured) ? readCachedBriefing(date, settings.model) : null;
}

export async function getDailyBriefing({
  today = localDateString(),
  aiSettings,
} = {}) {
  const date = validateDateOnly(today, 'Briefing date');
  if (!date) {
    throw new TypeError('A briefing date is required.');
  }

  const settings = aiSettings ?? await getAISettings();
  if (!settings.supported) {
    return { status: 'unsupported', text: null };
  }
  if (!settings.configured) {
    return { status: 'unconfigured', text: null };
  }

  const cached = await readCachedBriefing(date, settings.model);
  if (cached) {
    return { status: 'cached', text: cached };
  }

  const digest = await gatherMorningDigest(date);
  const fingerprint = digestFingerprint({ digest, model: settings.model });
  const previous = await getDailyReview(date, 'morning');
  if (previous?.fingerprint === fingerprint && previous.ai_commentary) {
    await cacheBriefing(date, settings.model, previous.ai_commentary);
    return { status: 'cached', text: previous.ai_commentary };
  }

  const text = await generateBriefingText({
    ...digest,
    local_date_label: new Intl.DateTimeFormat(undefined, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(`${date}T12:00:00`)),
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  }, settings);
  await cacheBriefing(date, settings.model, text);
  await saveReviewCommentary(date, 'morning', text, fingerprint);
  return { status: 'generated', text };
}

export async function peekEveningCommentary(digest, { aiSettings } = {}) {
  const settings = aiSettings ?? await getAISettings();
  if (!settings.configured) {
    return null;
  }
  const previous = await getDailyReview(digest.date, 'evening');
  const fingerprint = digestFingerprint({ digest, model: settings.model });
  return previous?.fingerprint === fingerprint && previous.ai_commentary ? previous.ai_commentary : null;
}

/** Evening commentary is requested explicitly and reused until the day's data changes. */
export async function getEveningCommentary(digest, { aiSettings } = {}) {
  const settings = aiSettings ?? await getAISettings();
  if (!settings.supported || !settings.configured) {
    return { status: settings.supported ? 'unconfigured' : 'unsupported', text: null };
  }
  const fingerprint = digestFingerprint({ digest, model: settings.model });
  const previous = await getDailyReview(digest.date, 'evening');
  if (previous?.fingerprint === fingerprint && previous.ai_commentary) {
    return { status: 'cached', text: previous.ai_commentary };
  }
  const text = await generateReviewText(digest, settings);
  await saveReviewCommentary(digest.date, 'evening', text, fingerprint);
  return { status: 'generated', text };
}
