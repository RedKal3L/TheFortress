import { describe, expect, test } from 'bun:test';
import type { CalendarDayView, CalendarEvent, CalendarFeed } from '../client/src/api.ts';
import { dayAhead, laterHeadline } from '../client/src/wall/front/front.ts';
import { todayCard } from '../client/src/wall/home/today.ts';

const NOW = new Date('2026-11-21T02:30:00Z'); // 8:30 PM on the 20th in the house's zone
const FEED: CalendarFeed = { id: 'family', label: 'Family', person: null, state: 'connected', account_email: null, last_synced_at: '2026-11-21T02:20:00Z', last_error: null, stale: false };
const ev = (id: string, title: string, start: string, end: string, day: string, label: string): CalendarEvent => ({
  id: `family:${id}`, feed: 'family', title, location: null, all_day: false, start, end, start_date: null, end_date: null, days: [day], start_label: label, end_label: null,
});
const DONE = ev('a', 'Practice', '2026-11-20T23:00:00Z', '2026-11-21T00:00:00Z', '2026-11-20', '5:00 PM');
const TOMORROW = ev('b', 'Church', '2026-11-21T15:00:00Z', '2026-11-21T16:00:00Z', '2026-11-21', '9:00 AM');
const view = (events: CalendarEvent[], upcoming?: CalendarDayView['upcoming']): CalendarDayView => ({
  date: '2026-11-20', events, stale: false, feeds: [FEED], synced_at: FEED.last_synced_at,
  pill: { kind: 'unknown', label: 'Dad', until: null, until_label: null, text: 'x' }, ...(upcoming ? { upcoming } : {}),
});

describe('nothing left today shows the next day', () => {
  test('the Today card keeps the finished event and adds Tomorrow', () => {
    const card = todayCard(view([DONE], { date: '2026-11-21', events: [TOMORROW] }), NOW);
    expect(card.rows.map((row) => [row.title, row.kind])).toEqual([['Practice', 'past']]);
    expect(card.ahead?.when).toBe('Tomorrow');
    expect(card.ahead?.rows.map((row) => row.title)).toEqual(['Church']);
  });
  test('an event still to come means no later day', () => {
    const later = ev('c', 'Supper', '2026-11-21T03:30:00Z', '2026-11-21T04:30:00Z', '2026-11-20', '9:30 PM');
    expect(todayCard(view([DONE, later], { date: '2026-11-21', events: [TOMORROW] }), NOW).ahead).toBeNull();
    expect(dayAhead(view([DONE, later], { date: '2026-11-21', events: [TOMORROW] }), NOW).later).toBeNull();
  });
  test('the Daily Planet prints the later day when none is left, and not otherwise', () => {
    const got = dayAhead(view([DONE], { date: '2026-11-21', events: [TOMORROW] }), NOW);
    expect(got.rows).toEqual([]);
    expect(got.later?.rows.map((row) => [row.title, row.time])).toEqual([['Church', '9:00 AM']]);
    expect(laterHeadline(got.later!)).toBe('Next Up: Tomorrow');
    expect(dayAhead(view([DONE]), NOW).later).toBeNull();
  });
});
