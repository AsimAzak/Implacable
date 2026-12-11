import { IMPLACABLE_CHARACTER_INSTRUCTIONS } from './implacableProfile.js';

/** Stable character-only layer. Memory, live app state, and tool policy are
 * assembled separately in services/aiPrompt.js. */
export const IMPLACABLE_SYSTEM_PROMPT = IMPLACABLE_CHARACTER_INSTRUCTIONS;

export function createPersonalityInstructions() {
  return IMPLACABLE_SYSTEM_PROMPT;
}
