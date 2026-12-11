import { escapeHtml } from '../components/icons.js';
import { implacable } from '../character/implacable.js';
import { portraitImage } from '../character/expressions.js';
import { listMessages } from '../services/conversations.js';

function formatTime(value) {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value));
}

function renderMessage(message) {
  const isUser = message.role === 'user';
  const name = isUser ? 'Commander' : implacable.name;

  return `
    <div class="message-row${isUser ? ' is-user' : ''}">
      ${isUser ? '' : `
        <span class="message-avatar" aria-hidden="true">
          ${portraitImage(message.expression ?? null)}
        </span>
      `}
      <article class="message-bubble">
        <span class="message-name">${escapeHtml(name)}</span>
        <p>${escapeHtml(message.content)}</p>
        <time datetime="${escapeHtml(message.created_at)}">${formatTime(message.created_at)}</time>
      </article>
    </div>
  `;
}

export async function chatPage({
  message = '',
  messageType = 'success',
  isReplying = false,
  streamingText = '',
  aiError = '',
  canRetry = false,
  expression = undefined,
} = {}) {
  const messages = await listMessages();
  const lastAssistant = [...messages].reverse().find((item) => item.role === 'assistant');
  const portraitExpression = isReplying && expression === undefined
    ? 'thinking'
    : expression ?? lastAssistant?.expression ?? null;

  return `
    <section class="page chat-page" aria-labelledby="chat-title">
      <header class="page-heading">
        <p class="eyebrow">YOUR PRIVATE SPACE</p>
        <h1 id="chat-title">Conversation</h1>
        <p class="date-line">A thoughtful partner for your day.</p>
      </header>

      <div class="chat-status panel">
        <span class="chat-avatar" aria-hidden="true">
          ${portraitImage(portraitExpression, { primary: true })}
        </span>
        <div>
          <h2>${escapeHtml(implacable.name)}</h2>
          <p>Ready to help, Commander.</p>
        </div>
      </div>

      ${message ? `<p class="screen-message screen-message--${messageType}" role="${messageType === 'error' ? 'alert' : 'status'}">${escapeHtml(message)}</p>` : ''}
      ${aiError ? `
        <div class="screen-message screen-message--error chat-error" role="alert">
          <p>${escapeHtml(aiError)}</p>
          ${canRetry ? '<button class="secondary-button" type="button" data-chat-action="retry">Retry saved message</button>' : ''}
        </div>
      ` : ''}

      <div class="conversation" aria-live="polite">
        <p class="conversation-date">SAVED ON THIS DEVICE</p>
        ${messages.length ? messages.map(renderMessage).join('') : `
          <p class="conversation-empty">Your conversation will appear here.</p>
        `}
        ${isReplying ? `
          <div class="message-row chat-pending-message">
            <span class="message-avatar" aria-hidden="true">
              ${portraitImage(portraitExpression, { primary: true })}
            </span>
            <article class="message-bubble">
              <span class="message-name">${escapeHtml(implacable.name)}</span>
              ${streamingText
                ? `<p class="chat-streaming" data-streaming-text>${escapeHtml(streamingText)}</p>`
                : '<div class="typing-indicator" role="status" aria-label="Implacable is thinking"><span></span><span></span><span></span></div>'}
            </article>
          </div>
        ` : ''}
      </div>

      <form class="chat-composer panel" id="chat-form">
        <label class="visually-hidden" for="chat-message">Write to Implacable</label>
        <textarea id="chat-message" name="content" rows="2" maxlength="4000" required placeholder="Write to Implacable…"${isReplying ? ' disabled' : ''}></textarea>
        <button type="submit"${isReplying ? ' disabled' : ''}>${isReplying ? 'Thinking…' : 'Send'}</button>
      </form>
    </section>
  `;
}
