const BASE32_ALPHABET = 'abcdefghijklmnopqrstuv0123456789';

export const MAX_CONTEXT_MESSAGES = 24;
export const MAX_CONTEXT_CHARACTERS = 12000;

const TASK_INTENT = /\b(task|tasks|todo|to-do|remind|reminder|deadline|complete|finish|delete|update)\b/i;
const CALENDAR_INTENT = /\b(calendar|event|events|schedule|scheduled|meeting|appointment|busy|availability)\b/i;
const MEMORY_INTENT = /\b(remember|memory|memories|forget|save this|keep in mind)\b/i;
const NOTEBOOK_INTENT = /\b(notes?|notebook|ideas?|remember|save|saved|jot|write (?:this|that|it) down|write down|reference|bookmark|observation|keep track|look up later|investigate later|for later|what did i)\b/i;

export function detectRequestIntent(message) {
  const text = String(message || '');
  return {
    task: TASK_INTENT.test(text),
    calendar: CALENDAR_INTENT.test(text),
    memory: MEMORY_INTENT.test(text),
    notebook: NOTEBOOK_INTENT.test(text),
  };
}

export function compactConversation(
  messages,
  { maxMessages = MAX_CONTEXT_MESSAGES, maxCharacters = MAX_CONTEXT_CHARACTERS } = {},
) {
  if (!Array.isArray(messages) || maxMessages < 1 || maxCharacters < 1) {
    throw new TypeError('Conversation context limits must be positive.');
  }

  const normalized = messages
    .filter(
      (message) =>
        (message.role === 'user' || message.role === 'assistant') &&
        typeof message.content === 'string',
    )
    .slice(-maxMessages);
  const selected = [];
  let characters = 0;

  for (let index = normalized.length - 1; index >= 0; index -= 1) {
    const message = normalized[index];
    if (characters + message.content.length > maxCharacters) {
      if (!selected.length) {
        selected.push({
          role: message.role,
          content: message.content.slice(-maxCharacters),
        });
      }
      break;
    }

    selected.push({ role: message.role, content: message.content });
    characters += message.content.length;
  }

  return selected.reverse();
}

function canonicalize(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function toBase32(bytes) {
  let buffer = 0;
  let bits = 0;
  let encoded = '';

  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      encoded += BASE32_ALPHABET[(buffer >> bits) & 31];
    }
  }

  if (bits > 0) {
    encoded += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  }
  return encoded;
}

export async function stableResourceId(messageId, operation, argumentsValue, kind) {
  const prefixes = { task: 't', event: 'e', memory: 'm', notebook: 'n' };
  const prefix = prefixes[kind];
  if (!prefix || typeof messageId !== 'string' || typeof operation !== 'string') {
    throw new TypeError('A valid conversation operation is required.');
  }

  if (!globalThis.crypto?.subtle || typeof TextEncoder === 'undefined') {
    throw new Error('Secure request de-duplication is unavailable on this device.');
  }

  const material = JSON.stringify([
    messageId,
    operation,
    canonicalize(argumentsValue),
  ]);
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(material),
  );
  return `${prefix}${toBase32(new Uint8Array(digest))}`;
}

const COMMON_WORDS = new Set([
  'about',
  'after',
  'also',
  'commander',
  'could',
  'from',
  'have',
  'into',
  'just',
  'more',
  'that',
  'them',
  'there',
  'these',
  'this',
  'with',
  'would',
]);

function words(value) {
  return new Set(
    String(value)
      .toLowerCase()
      .match(/[a-z0-9]{3,}/g)
      ?.filter((word) => !COMMON_WORDS.has(word)) ?? [],
  );
}

export function selectRelevantMemories(memories, query, limit = 5) {
  if (!Array.isArray(memories) || !Number.isInteger(limit) || limit < 1) {
    throw new TypeError('Memory retrieval options are invalid.');
  }

  const queryWords = words(query);
  const ranked = memories
    .map((memory, index) => {
      const memoryWords = words(`${memory.category} ${memory.content}`);
      let score = 0;
      for (const word of queryWords) {
        if (memoryWords.has(word)) {
          score += 1;
        }
      }
      return { memory, index, score };
    })
    .sort(
      (left, right) =>
        right.score - left.score ||
        String(right.memory.updated_at).localeCompare(String(left.memory.updated_at)) ||
        left.index - right.index,
    );

  const matching = ranked.filter((item) => item.score > 0);
  const selected = matching.length ? matching : ranked;
  return selected.slice(0, limit).map(({ memory }) => memory);
}
