import { expect, test } from 'bun:test';
import type { MapComingItem } from '../client/src/api.ts';
import { comingPages } from '../client/src/wall/front/coming-pages.ts';

const item = (key: string, kind: 'show' | 'movie', date: string, title = key): MapComingItem =>
  ({ key, kind, title, line: '', date, when: date, poster: null });

test('on one day a film comes before a show, and the day order is kept', () => {
  const [page] = comingPages([item('s1', 'show', '2026-12-16'), item('m1', 'movie', '2026-12-16'), item('s2', 'show', '2026-12-15')]);
  expect([...page!.shows, ...page!.movies].map((i) => i.key).sort()).toEqual(['m1', 's1', 's2']);
  expect(page!.shows.map((i) => i.key)).toEqual(['s2', 's1']);
  expect(page!.movies.map((i) => i.key)).toEqual(['m1']);
});

test('the first page always holds the next film, even when shows come sooner', () => {
  const shows = ['a', 'b', 'c', 'd'].map((k, i) => item(k, 'show', `2026-12-${String(15 + i).padStart(2, '0')}`));
  const pages = comingPages([...shows, item('m', 'movie', '2026-12-30')]);
  expect(pages[0]!.movies.map((i) => i.key)).toEqual(['m']);
  expect(pages[0]!.shows.length).toBe(3);
  // The show that made room is on the next page, not lost.
  expect(pages[1]!.shows.map((i) => i.key)).toEqual(['d']);
});

test('the split moves with what is releasing', () => {
  const split = (kinds: ('show' | 'movie')[]) => {
    const [page] = comingPages(kinds.map((k, i) => item(`${k}${i}`, k, `2026-12-${String(15 + i).padStart(2, '0')}`)));
    return [page!.shows.length, page!.movies.length];
  };
  expect(split(['show', 'show', 'show', 'movie'])).toEqual([3, 1]);
  expect(split(['movie', 'show', 'movie', 'show'])).toEqual([2, 2]);
  expect(split(['movie'])).toEqual([0, 1]);
  expect(split(['show', 'show'])).toEqual([2, 0]);
});

test('more than four releases make more pages, and none make none', () => {
  const many = Array.from({ length: 9 }, (_, i) => item(`s${i}`, 'show', `2026-12-${String(15 + i).padStart(2, '0')}`));
  expect(comingPages(many).map((p) => p.shows.length + p.movies.length)).toEqual([4, 4, 1]);
  expect(comingPages([])).toEqual([]);
});
