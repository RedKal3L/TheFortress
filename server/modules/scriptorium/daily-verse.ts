/**
 * THE WALL'S VERSE OF THE DAY.
 *
 * One verse per house day, picked as if from a shuffled deck: the verses are
 * put in a random order, one is shown each day, and only when every verse has
 * had its day is the deck shuffled again. So the pick looks random, never
 * repeats until the whole list has been shown, and never repeats back to back
 * across a reshuffle.
 *
 * Nothing is stored. The order comes from a seeded shuffle, so it is the same
 * on every read all day, after a restart, and on every device. Editing the list
 * changes its length and so reshuffles the order, which may change today's
 * verse once; the next day onwards it is steady again.
 */

import { dayOf, tz } from '../calendar/time.ts';

const DAY_MS = 86_400_000;

/** A small seeded generator (mulberry32): the same seed always gives the same run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The order of `count` positions for one cycle of the deck. */
function order(count: number, cycle: number): number[] {
  const rand = seeded(Math.imul(cycle + 1, 2654435761) ^ Math.imul(count, 40503));
  const list = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}

/**
 * One cycle's order, adjusted so it never opens with the verse the cycle before
 * it closed on. For three verses or more the adjustment only touches the first
 * two places, so the previous cycle's last place is the same either way.
 */
function cycleOrder(count: number, cycle: number): number[] {
  const list = order(count, cycle);
  if (cycle > 0 && list[0] === order(count, cycle - 1)[count - 1]) [list[0], list[1]] = [list[1]!, list[0]!];
  return list;
}

/** Whole days since 1970-01-01 of the house's calendar day (America/Chicago by default), so the pick turns at local midnight. */
export function houseDayNumber(at: Date, zone = tz()): number {
  const [y, m, d] = dayOf(at.getTime(), zone).split('-').map(Number);
  return Math.round(Date.UTC(y!, m! - 1, d!) / DAY_MS);
}

/** Which of `count` verses is today's. `count` of 0 has none: -1. */
export function verseIndexForDay(count: number, at: Date, zone = tz()): number {
  if (count <= 0) return -1;
  if (count === 1) return 0;
  const day = houseDayNumber(at, zone);
  // Two verses can only take turns.
  if (count === 2) return ((day % 2) + 2) % 2;
  const cycle = Math.floor(day / count);
  return cycleOrder(count, cycle)[day - cycle * count]!;
}

/** Today's verse out of a list, or null for an empty list. */
export function pickVerseOfTheDay<T>(verses: readonly T[], at: Date, zone = tz()): T | null {
  const index = verseIndexForDay(verses.length, at, zone);
  return index < 0 ? null : verses[index]!;
}
