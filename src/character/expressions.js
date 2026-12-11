import { implacable } from './implacable.js';

export const EXPRESSION_DIRECTORY = '/assets/implacable/expressions/';
export const DEFAULT_EXPRESSION = 'neutral';

/** Central registry. To add an expression, drop `<file>` into
 * public/assets/implacable/expressions/ and add one entry here; the AI prompt
 * and the portrait manager both read this table. */
export const EXPRESSIONS = Object.freeze({
  neutral: { file: 'neutral.png', hint: 'calm, composed, ordinary conversation' },
  happy: { file: 'happy.png', hint: 'warm pleasure, pride in the Commander, good news' },
  embarrassed: { file: 'embarrassed.png', hint: 'flustered by a compliment or teasing turned back on her' },
  concerned: { file: 'concerned.png', hint: 'worry for the Commander\'s rest, health, or a risky choice' },
  playful: { file: 'playful.png', hint: 'teasing, mischief, light banter' },
  displeased: { file: 'displeased.png', hint: 'mild vexation or disapproval, never anger' },
  thinking: { file: 'thinking.png', hint: 'weighing a question or choice carefully' },
  surprised: { file: 'surprised.png', hint: 'genuine astonishment at something unexpected' },
});

const EXPRESSION_TAG = /^\s*\[\[expression:\s*([A-Za-z_-]*)\s*\]\]\s*/;
const ANY_EXPRESSION_TAG = /\[\[expression:[^\]]*\]\]/gi;
const OPEN_TAG = '[[expression:';

const missing = new Set();
const loaded = new Set();
const listeners = new Set();
let currentExpression = DEFAULT_EXPRESSION;
let preloadPromise = null;

export function getExpressionIds() {
  return Object.keys(EXPRESSIONS);
}

export function isValidExpression(value) {
  return typeof value === 'string' && Object.hasOwn(EXPRESSIONS, value.toLowerCase());
}

/** Missing or unknown values always resolve to neutral. */
export function normalizeExpression(value) {
  return isValidExpression(value) ? value.toLowerCase() : DEFAULT_EXPRESSION;
}

export function createExpressionInstructions() {
  const list = getExpressionIds()
    .map((id) => `${id} (${EXPRESSIONS[id].hint})`)
    .join('; ');
  return [
    'Portrait expression: begin every reply with exactly one tag in this form: [[expression:NAME]]. NAME is the single expression that best matches the emotional tone of the reply you are about to write, judged from the whole conversation and not from isolated words.',
    `Available expressions: ${list}.`,
    'Use neutral for ordinary replies and whenever no other expression clearly fits; vary expressions only when the moment truly calls for it. The tag is a hidden presentation cue: it never changes your personality, wording, or what you do, and it must not be mentioned or repeated in the reply text.',
  ].join('\n');
}

/** Remove the expression tag from finished text and report the chosen expression. */
export function extractExpression(text) {
  const value = String(text ?? '');
  const match = value.match(EXPRESSION_TAG);
  const expression = normalizeExpression(match?.[1]);
  const cleaned = value.replace(EXPRESSION_TAG, '').replace(ANY_EXPRESSION_TAG, '').trim();
  return { text: cleaned, expression };
}

/** Streaming helper: holds back a possible leading tag so it never flashes in the UI. */
export function createExpressionStreamFilter({ onText, onExpression } = {}) {
  let buffer = '';
  let resolved = false;

  const release = (value) => {
    if (value && typeof onText === 'function') {
      onText(value);
    }
  };

  return {
    push(delta) {
      if (resolved) {
        release(String(delta).replace(ANY_EXPRESSION_TAG, ''));
        return;
      }
      buffer += delta;
      const match = buffer.match(EXPRESSION_TAG);
      if (match) {
        resolved = true;
        if (typeof onExpression === 'function') {
          onExpression(normalizeExpression(match[1]));
        }
        release(buffer.slice(match[0].length));
        buffer = '';
        return;
      }
      const lead = buffer.trimStart().toLowerCase();
      const mayBecomeTag =
        lead === '' ||
        OPEN_TAG.startsWith(lead) ||
        (lead.startsWith(OPEN_TAG) && !lead.includes(']]') && lead.length < OPEN_TAG.length + 40);
      if (!mayBecomeTag) {
        resolved = true;
        release(buffer);
        buffer = '';
      }
    },
    finish() {
      if (!resolved && buffer) {
        resolved = true;
        release(buffer.replace(ANY_EXPRESSION_TAG, ''));
        buffer = '';
      }
    },
  };
}

export function expressionSource(expression) {
  const id = normalizeExpression(expression);
  const fallback = implacable.imageReferences.default;
  if (missing.has(id)) {
    return { id, src: fallback, usingFallback: true };
  }
  return { id, src: `${EXPRESSION_DIRECTORY}${EXPRESSIONS[id].file}`, usingFallback: false };
}

export function markExpressionMissing(expression) {
  missing.add(normalizeExpression(expression));
}

export function isExpressionAvailable(expression) {
  return loaded.has(normalizeExpression(expression));
}

export function portraitImage(expression, { className = '', alt = '', primary = false } = {}) {
  const fallback = implacable.imageReferences.default;
  const { id, src } = expression === null || expression === undefined
    ? { id: 'default', src: fallback }
    : expressionSource(expression);
  const attributes = primary ? ' data-expression-portrait' : '';
  return `<img${className ? ` class="${className}"` : ''} src="${src}" alt="${alt}" data-expression="${id}" data-fallback-src="${fallback}"${attributes} decoding="async" />`;
}

/** Image `error` handler: remember the absent file and show the default banner. */
export function handleExpressionImageError(image) {
  if (
    typeof HTMLImageElement === 'undefined' ||
    !(image instanceof HTMLImageElement) ||
    !image.dataset.expression ||
    image.dataset.expression === 'default' ||
    image.dataset.expressionFallback
  ) {
    return false;
  }
  markExpressionMissing(image.dataset.expression);
  image.dataset.expressionFallback = 'true';
  image.src = image.dataset.fallbackSrc;
  return true;
}

export function getCurrentExpression() {
  return currentExpression;
}

export function setCurrentExpression(expression) {
  const next = normalizeExpression(expression);
  if (next === currentExpression) {
    return false;
  }
  currentExpression = next;
  listeners.forEach((listener) => listener(next));
  return true;
}

export function subscribeToExpression(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Update primary portraits in place, touching the DOM only when the image changes. */
export function applyExpressionToDocument(root, expression) {
  if (!root?.querySelectorAll) {
    return;
  }
  const { id, src } = expressionSource(expression);
  root.querySelectorAll('img[data-expression-portrait]').forEach((image) => {
    if (image.dataset.expression === id && image.dataset.expressionApplied === src) {
      return;
    }
    image.dataset.expression = id;
    image.dataset.expressionApplied = src;
    delete image.dataset.expressionFallback;
    if (image.getAttribute('src') !== src) {
      image.src = src;
    }
  });
}

/** Warm the WebView cache once so later expression switches do not flicker or reload. */
export function preloadExpressions() {
  if (preloadPromise || typeof Image === 'undefined') {
    return preloadPromise ?? Promise.resolve();
  }
  preloadPromise = Promise.all(
    getExpressionIds().map((id) => new Promise((resolve) => {
      const probe = new Image();
      probe.onload = () => {
        loaded.add(id);
        resolve();
      };
      probe.onerror = () => {
        missing.add(id);
        resolve();
      };
      probe.src = `${EXPRESSION_DIRECTORY}${EXPRESSIONS[id].file}`;
    })),
  );
  return preloadPromise;
}
