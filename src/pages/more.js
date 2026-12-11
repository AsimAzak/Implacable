import { escapeHtml, icon } from '../components/icons.js';
import { listNotebookCategories } from '../services/notebook.js';
import { getHabitOverview } from '../services/habits.js';
import { getActiveFocusSession, getFocusStats } from '../services/focus.js';
import { getBriefingSettings } from '../services/reviews.js';
import { localDateString } from '../services/validation.js';

function tile(route, iconName, eyebrow, title, note) {
  return `
    <button class="more-tile panel" type="button" data-route="${route}">
      <span class="icon-tile">${icon(iconName, 19)}</span>
      <span class="more-tile-copy">
        <small>${escapeHtml(eyebrow)}</small>
        <strong>${escapeHtml(title)}</strong>
        <em>${escapeHtml(note)}</em>
      </span>
      <span class="more-tile-chevron" aria-hidden="true">${icon('chevron', 18)}</span>
    </button>
  `;
}

export async function morePage() {
  const today = localDateString();
  const [categories, habits, stats, active, briefing] = await Promise.all([
    listNotebookCategories(),
    getHabitOverview(today),
    getFocusStats(today),
    getActiveFocusSession(),
    getBriefingSettings(),
  ]);
  const entries = categories.reduce((sum, item) => sum + item.count, 0);
  const listed = habits.filter((item) => item.listedToday);
  const done = listed.filter((item) => item.doneToday).length;
  const rhythm = [
    briefing.morningEnabled ? `Morning ${briefing.morningTime}` : null,
    briefing.eveningEnabled ? `Evening ${briefing.eveningTime}` : null,
  ].filter(Boolean).join(' · ') || 'Notifications off';

  return `
    <section class="page more-page" aria-labelledby="more-title">
      <header class="page-heading">
        <p class="eyebrow">YOUR TOOLKIT</p>
        <h1 id="more-title">More</h1>
        <p class="date-line">Capture, focus, and keep your routines in order.</p>
      </header>
      <div class="more-grid">
        ${tile('notebook', 'notebook', 'NOTEBOOK', 'Notes & ideas', `${entries} ${entries === 1 ? 'entry' : 'entries'} saved`)}
        ${tile('focus', 'timer', 'FOCUS MODE', active ? 'Session in progress' : 'Focus timer', active ? 'Tap to return to the timer' : `${stats.todayMinutes} min focused today`)}
        ${tile('habits', 'habit', 'HABITS', 'Daily routines', listed.length ? `${done} of ${listed.length} logged today` : 'No habits scheduled today')}
        ${tile('review', 'sun', 'BRIEFING & REVIEW', 'Morning and evening', rhythm)}
      </div>
    </section>
  `;
}
