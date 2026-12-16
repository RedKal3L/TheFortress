import { expect, test } from 'bun:test';
import { houseDayNumber, pickVerseOfTheDay, verseIndexForDay } from '../server/modules/scriptorium/daily-verse.ts';

const ZONE = 'America/Chicago';
/** Noon in Chicago, `n` days after 2026-12-01. */
const noon = (n: number) => new Date(Date.UTC(2026, 11, 1 + n, 18, 0, 0));

test('the same day always gives the same verse', () => {
  expect(verseIndexForDay(12, noon(3), ZONE)).toBe(verseIndexForDay(12, new Date(noon(3).getTime() + 3 * 3_600_000), ZONE));
});

test('every verse is shown once before any is shown again', () => {
  for (const count of [3, 5, 12, 51]) {
    const first = houseDayNumber(noon(0), ZONE);
    // Start the run on a cycle boundary so the span is one whole cycle.
    const start = Math.ceil(first / count) * count - first;
    const seen = new Set<number>();
    for (let i = 0; i < count; i += 1) seen.add(verseIndexForDay(count, noon(start + i), ZONE));
    expect(seen.size).toBe(count);
  }
});

test('no verse repeats on consecutive days, across a reshuffle too', () => {
  for (const count of [2, 3, 4, 12, 50]) {
    let last = -1;
    for (let i = 0; i < count * 6; i += 1) {
      const index = verseIndexForDay(count, noon(i), ZONE);
      expect(index).not.toBe(last);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(count);
      last = index;
    }
  }
});

test('the order is not simply the list in order', () => {
  const picks = Array.from({ length: 12 }, (_, i) => verseIndexForDay(12, noon(i), ZONE));
  expect(picks.join()).not.toBe(Array.from({ length: 12 }, (_, i) => i).join());
});

test('the verse turns at local midnight, not at UTC midnight', () => {
  // 11 pm Chicago on Dec 1 is already Dec 2 in UTC.
  const lateDec1 = new Date('2026-12-02T05:00:00Z');
  const earlyDec2 = new Date('2026-12-02T07:00:00Z');
  expect(houseDayNumber(lateDec1, ZONE) + 1).toBe(houseDayNumber(earlyDec2, ZONE));
});

test('an empty list has no verse and one verse is always that verse', () => {
  expect(pickVerseOfTheDay([], noon(0), ZONE)).toBeNull();
  expect(pickVerseOfTheDay(['only'], noon(9), ZONE)).toBe('only');
});
