import assert from 'node:assert/strict';
import test from 'node:test';
import { getCalendarFetchRange } from '../src/services/calendar.js';

test('day and week calendar requests share the containing week for reminder snapshots', () => {
  const day = getCalendarFetchRange('2026-03-18', 'day');
  const week = getCalendarFetchRange('2026-03-18', 'week');

  assert.equal(day.start.getTime(), week.start.getTime());
  assert.equal(day.end.getTime(), week.end.getTime());
  assert.equal(day.start.getDay(), 1);
  const lastDay = new Date(day.end);
  lastDay.setDate(lastDay.getDate() - 1);
  assert.equal(lastDay.getDay(), 0);
});
