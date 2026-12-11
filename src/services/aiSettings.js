import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  getSetting,
  invalidateDailyBriefingCache,
  setSetting,
} from './settings.js';

const OpenAI = registerPlugin('OpenAI');
const PREFERENCES_KEY = 'ai.preferences';

export const AI_MODELS = [
  { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini · balanced and efficient' },
  { id: 'gpt-4.1', label: 'GPT-4.1 · strongest general reasoning' },
  { id: 'gpt-4o-mini', label: 'GPT-4o mini · fast and efficient' },
];

export const DEFAULT_AI_SETTINGS = Object.freeze({
  model: 'gpt-4.1-mini',
  temperature: 0.7,
  memoryEnabled: true,
});

function parsePreferences(value) {
  if (value === null) {
    return { ...DEFAULT_AI_SETTINGS };
  }

  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error('Saved AI preferences could not be read.', { cause: error });
  }

  if (
    !AI_MODELS.some((model) => model.id === parsed.model) ||
    !Number.isFinite(parsed.temperature) ||
    parsed.temperature < 0 ||
    parsed.temperature > 1 ||
    typeof parsed.memoryEnabled !== 'boolean'
  ) {
    throw new Error('Saved AI preferences are invalid. Review the AI settings.');
  }
  return parsed;
}

export async function getAISettings() {
  const preferences = parsePreferences(await getSetting(PREFERENCES_KEY));
  const supported = Capacitor.getPlatform() === 'android';
  if (!supported) {
    return { ...preferences, supported: false, configured: false };
  }

  let status;
  try {
    status = await OpenAI.getStatus();
  } catch (error) {
    throw new Error(
      'Secure AI settings are unavailable. Rebuild and install the Android app.',
      { cause: error },
    );
  }

  return {
    ...preferences,
    supported: true,
    configured: Boolean(status.configured),
  };
}

export async function saveAISettings(input) {
  if (!input || typeof input !== 'object') {
    throw new TypeError('AI settings are required.');
  }

  const next = {
    model: input.model,
    temperature: Number(input.temperature),
    memoryEnabled: input.memoryEnabled === true,
  };
  if (!AI_MODELS.some((model) => model.id === next.model)) {
    throw new TypeError('Choose a supported OpenAI model.');
  }
  if (
    !Number.isFinite(next.temperature) ||
    next.temperature < 0 ||
    next.temperature > 1
  ) {
    throw new TypeError('Temperature must be between 0 and 1.');
  }

  await invalidateDailyBriefingCache();
  await setSetting(PREFERENCES_KEY, JSON.stringify(next));
  return { ...next };
}

export async function configureOpenAIKey() {
  if (Capacitor.getPlatform() !== 'android') {
    throw new Error('Secure API key setup is available in the Android app.');
  }
  try {
    await OpenAI.configureApiKey();
    return getAISettings();
  } catch (error) {
    if (error?.code === 'CANCELLED') {
      throw new Error('API key setup was cancelled.', { cause: error });
    }
    throw new Error(
      error?.message || 'The API key could not be secured on this device.',
      { cause: error },
    );
  }
}

export async function clearOpenAIKey() {
  if (Capacitor.getPlatform() !== 'android') {
    throw new Error('Secure API key settings are available in the Android app.');
  }
  try {
    await OpenAI.clearApiKey();
  } catch (error) {
    throw new Error('The saved API key could not be removed.', { cause: error });
  }
  return getAISettings();
}

export function getOpenAINativePlugin() {
  return OpenAI;
}
