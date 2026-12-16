import { afterAll, describe, expect, test } from 'bun:test';
import { calendarMark, icsRows, parseIcsSource, tidySportsTitle } from '../server/modules/calendar/ical.ts';
import { syncWindow } from '../server/modules/calendar/sync.ts';

const NOW = Date.parse('2026-12-16T16:00:00Z');
const ics = (uid: string, title: string, day: string) =>
  `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nDTSTAMP:20261201T000000Z\r\nDTSTART;VALUE=DATE:${day}\r\nSUMMARY:${title}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;

let work = true;
const server = Bun.serve({
  port: 0,
  fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === '/family') return new Response(ics('fam1', 'Dinner at Mom', '20261218'));
    if (path === '/work') return work ? new Response(ics('wrk1', 'Sprint review', '20261218')) : new Response('down', { status: 503 });
    return new Response('no', { status: 404 });
  },
});
afterAll(() => server.stop(true));
const base = `http://127.0.0.1:${server.port}`;

describe('named, coloured calendar links', () => {
  test('Name|colour|link, Name|link and a bare link are all read', () => {
    expect(parseIcsSource('Family|purple|webcal://x/y')).toEqual({ url: 'webcal://x/y', label: 'Family', tone: 'purple' });
    expect(parseIcsSource(' Hail State | Maroon | https://h/a?type=ics&sportId=3 ')).toEqual({ url: 'https://h/a?type=ics&sportId=3', label: 'Hail State', tone: 'maroon' });
    expect(parseIcsSource('Travel|https://t/c')).toEqual({ url: 'https://t/c', label: 'Travel', tone: null });
    expect(parseIcsSource('Work|chartreuse|https://w/c').tone).toBeNull();
    expect(parseIcsSource('webcal://x/y')).toEqual({ url: 'webcal://x/y', label: null, tone: null });
  });

  test('a sports title loses its result tag and promo text', () => {
    expect(tidySportsTitle('[W] Mississippi State University Football vs ULM- First Saturday in StarkVegas - Wear Maroon or White')).toBe('MSU Football vs ULM');
    expect(tidySportsTitle('[L] Mississippi State University Football vs Alabama- Stripe Out')).toBe('MSU Football vs Alabama');
    expect(tidySportsTitle('[W] Mississippi State University Football at Minnesota')).toBe('MSU Football at Minnesota');
    expect(tidySportsTitle('Soccer vs Louisiana-Monroe')).toBe('Soccer vs Louisiana-Monroe');
  });

  test('each event remembers its calendar and colour; a named calendar that goes down keeps its last events', async () => {
    const urls = [`Family|purple|${base}/family`, `Work|green|${base}/work`];
    const first = await icsRows('family', urls, syncWindow(NOW), NOW);
    expect(first.map((row) => row.title).sort()).toEqual(['Dinner at Mom', 'Sprint review']);
    const fam = first.find((row) => row.title === 'Dinner at Mom')!;
    const wrk = first.find((row) => row.title === 'Sprint review')!;
    expect(calendarMark(fam.id)).toEqual({ calendar: 'Family', tone: 'purple' });
    expect(calendarMark(wrk.id)).toEqual({ calendar: 'Work', tone: 'green' });

    work = false;
    const second = await icsRows('family', urls, syncWindow(NOW), NOW);
    expect(second.map((row) => row.title).sort()).toEqual(['Dinner at Mom', 'Sprint review']);
    expect(calendarMark(wrk.id)?.tone).toBe('green');
  });

  test('an unnamed link that goes down still fails the sync, as before', async () => {
    await expect(icsRows('work', [`${base}/work`], syncWindow(NOW), NOW)).rejects.toThrow('HTTP 503');
  });
});
