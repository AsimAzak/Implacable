import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createExpressionInstructions,
  createExpressionStreamFilter,
  DEFAULT_EXPRESSION,
  expressionSource,
  extractExpression,
  getExpressionIds,
  isExpressionAvailable,
  markExpressionMissing,
  normalizeExpression,
  portraitImage,
  EXPRESSIONS,
} from '../src/character/expressions.js';
import { implacable } from '../src/character/implacable.js';
import { createConversationInstructions } from '../src/services/aiPrompt.js';

test('the registry covers exactly the eight requested expressions and file names', () => {
  assert.deepEqual(getExpressionIds(), [
    'neutral', 'happy', 'embarrassed', 'concerned', 'playful', 'displeased', 'thinking', 'surprised',
  ]);
  for (const id of getExpressionIds()) {
    assert.equal(EXPRESSIONS[id].file, `${id}.png`);
  }
  assert.equal(expressionSource('happy').src, '/assets/implacable/expressions/happy.png');
});

test('missing or invalid expressions fall back to neutral', () => {
  assert.equal(normalizeExpression(undefined), DEFAULT_EXPRESSION);
  assert.equal(normalizeExpression(null), DEFAULT_EXPRESSION);
  assert.equal(normalizeExpression('ecstatic'), DEFAULT_EXPRESSION);
  assert.equal(normalizeExpression('Concerned'), 'concerned');
  assert.deepEqual(extractExpression('Plain reply with no tag.'), { text: 'Plain reply with no tag.', expression: 'neutral' });
  assert.deepEqual(extractExpression('[[expression:bogus]] Hello.'), { text: 'Hello.', expression: 'neutral' });
  assert.deepEqual(
    extractExpression('[[expression:concerned]]\nYou really should get some rest, Commander.'),
    { text: 'You really should get some rest, Commander.', expression: 'concerned' },
  );
  assert.equal(extractExpression('Fine. [[expression:happy]]').text, 'Fine.');
});

test('streaming never shows a partial tag and reports the expression once', () => {
  const shown = [];
  const seen = [];
  const filter = createExpressionStreamFilter({ onText: (text) => shown.push(text), onExpression: (id) => seen.push(id) });
  for (const chunk of ['[[expr', 'ession:play', 'ful]] ', 'Oh, ', 'really?']) {
    filter.push(chunk);
  }
  filter.finish();
  assert.equal(shown.join(''), 'Oh, really?');
  assert.deepEqual(seen, ['playful']);

  const plain = [];
  const plainFilter = createExpressionStreamFilter({ onText: (text) => plain.push(text), onExpression: () => assert.fail('no tag') });
  plainFilter.push('[Note] ');
  plainFilter.push('A reply that merely starts with a bracket.');
  plainFilter.finish();
  assert.equal(plain.join(''), '[Note] A reply that merely starts with a bracket.');

  const short = [];
  const shortFilter = createExpressionStreamFilter({ onText: (text) => short.push(text) });
  shortFilter.push('[[exp');
  shortFilter.finish();
  assert.equal(short.join(''), '[[exp', 'unfinished text is released, not lost');
});

test('a missing image is remembered and replaced by the existing default banner', () => {
  assert.equal(isExpressionAvailable('surprised'), false);
  markExpressionMissing('surprised');
  const source = expressionSource('surprised');
  assert.equal(source.usingFallback, true);
  assert.equal(source.src, implacable.imageReferences.default);
  assert.equal(expressionSource('happy').usingFallback, false, 'one missing file does not affect others');

  const html = portraitImage('concerned', { primary: true });
  assert.match(html, /data-expression="concerned"/);
  assert.match(html, /data-expression-portrait/);
  assert.match(html, new RegExp(`data-fallback-src="${implacable.imageReferences.default.replaceAll('/', '\\/')}"`));
  assert.match(portraitImage(null), new RegExp(implacable.imageReferences.default.replaceAll('/', '\\/')), 'older messages keep the original banner');
});

test('the prompt asks for a tone-based tag without changing personality instructions', () => {
  const instructions = createConversationInstructions({ includeExpression: true });
  assert.match(instructions, /\[\[expression:NAME\]\]/);
  assert.match(instructions, /never changes your personality/);
  for (const id of getExpressionIds()) {
    assert.match(createExpressionInstructions(), new RegExp(id));
  }
  assert.doesNotMatch(createConversationInstructions(), /\[\[expression:/);
  assert.ok(instructions.startsWith(createConversationInstructions().split('\n\n')[0]));
});
