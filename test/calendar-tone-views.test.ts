import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// The views are drawn by react (not installed in every checkout), so the wiring is checked in the source: each
// place an event row is drawn passes the calendar's colour on as data-tone, and its stylesheet uses --tone.
const src = (path: string) => readFileSync(new URL(`../client/src/wall/${path}`, import.meta.url), 'utf8');

describe('calendar colours reach every wall view', () => {
  test('the month, the week, the Today card and the Daily Planet draw data-tone', () => {
    expect(src('views/WallMonth.tsx').match(/data-tone=/g)?.length).toBe(4);
    expect(src('views/week/WallWeek.tsx').match(/data-tone=/g)?.length).toBe(3);
    expect(src('home/TodayCard.tsx').match(/data-tone=/g)?.length).toBe(2);
    expect(src('front/FrontPageView.tsx')).toContain('data-tone={row.tone}');
  });
  test('each stylesheet that paints an event uses --tone, and every colour name has a shade', () => {
    for (const css of ['wall-month.css', 'views/week/wall-week.css', 'wall.css', 'front/wall-front.css']) expect(src(css)).toContain('var(--tone)');
    const tokens = readFileSync(new URL('../design/tokens.css', import.meta.url), 'utf8');
    for (const name of ['purple', 'orange', 'green', 'maroon', 'blue', 'red', 'teal', 'gold', 'gray']) {
      expect(tokens).toContain(`--cal-${name}:`);
      expect(src('wall.css')).toContain(`[data-tone="${name}"] { --tone: var(--cal-${name}); }`);
    }
  });
});

describe('the month legend and the month route keep the calendar colours', () => {
  test('namedCalendars lists each coloured, named calendar once, in the order met', async () => {
    const { namedCalendars } = await import('../client/src/wall/views/month.ts');
    expect(namedCalendars([
      { calendar: 'Travel', tone: 'orange' }, { calendar: 'Family', tone: 'purple' }, { calendar: 'Travel', tone: 'orange' }, {}, { calendar: 'Plain' },
    ])).toEqual([{ name: 'Travel', tone: 'orange' }, { name: 'Family', tone: 'purple' }]);
  });

  test('the wall month route copies the calendar and tone onto its events', async () => {
    const source = await Bun.file(new URL('../server/modules/calendar/wall.ts', import.meta.url)).text();
    expect(source).toContain('calendar: event.calendar');
    expect(source).toContain('tone: event.tone');
  });
});
