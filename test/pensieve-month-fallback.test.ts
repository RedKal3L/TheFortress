import { afterEach, expect, test } from 'bun:test';
import { immichConfig } from '../server/modules/pensieve/immich.ts';
import { monthWindow, pullToday } from '../server/modules/pensieve/sync.ts';
import { at, fakeImmich, localToday, uid, ZONE, type FakeAsset } from './fixtures/pensieve-immich.ts';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const fn of cleanups.splice(0).reverse()) fn(); });

function connect(assets: FakeAsset[]) {
  const fake = fakeImmich({ key: 'K', assets });
  cleanups.push(fake.stop);
  const saved = { url: process.env.BURROW_IMMICH_URL, key: process.env.BURROW_IMMICH_KEY, tz: process.env.BURROW_TZ };
  Object.assign(process.env, { BURROW_IMMICH_URL: fake.url, BURROW_IMMICH_KEY: 'K', BURROW_TZ: ZONE });
  cleanups.push(() => {
    for (const [name, value] of [['BURROW_IMMICH_URL', saved.url], ['BURROW_IMMICH_KEY', saved.key], ['BURROW_TZ', saved.tz]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  return immichConfig()!;
}

/** A day of this month that is not today, in `year`. */
function otherDay(today: string, year: number): string {
  const day = today.slice(8, 10) === '10' ? '20' : '10';
  return `${year}-${today.slice(5, 7)}-${day}`;
}

test('a day with no photos falls back to this month, in every year that has some', async () => {
  const today = localToday();
  const thisYear = Number(today.slice(0, 4));
  const photo = (key: string): FakeAsset => ({ id: uid(), type: 'IMAGE', ...at(key, 10), exifInfo: { exifImageWidth: 4000, exifImageHeight: 3000 } });
  const cfg = connect([photo(otherDay(today, thisYear - 2)), photo(otherDay(today, thisYear - 2)), photo(otherDay(today, thisYear - 5))]);
  const payload = await pullToday(cfg, today);
  expect(payload.years).toEqual([]);
  expect(payload.total).toBe(0);
  expect(payload.month?.map((year) => [year.year, year.count])).toEqual([[thisYear - 2, 2], [thisYear - 5, 1]]);
});

test('a day with photos of its own keeps them and still reads the month, for the wall to rotate through', async () => {
  const today = localToday();
  const thisYear = Number(today.slice(0, 4));
  const cfg = connect([
    { id: uid(), type: 'IMAGE', ...at(`${thisYear - 3}${today.slice(4)}`, 9) },
    { id: uid(), type: 'IMAGE', ...at(otherDay(today, thisYear - 2), 9) },
  ]);
  const payload = await pullToday(cfg, today);
  expect(payload.years.map((year) => year.year)).toEqual([thisYear - 3]);
  expect(payload.month?.map((year) => year.year).sort()).toEqual([thisYear - 3, thisYear - 2]);
});

test('a month with nothing in it leaves the payload as it was', async () => {
  const today = localToday();
  const thisYear = Number(today.slice(0, 4));
  const otherMonth = String((Number(today.slice(5, 7)) % 12) + 1).padStart(2, '0');
  const cfg = connect([{ id: uid(), type: 'IMAGE', ...at(`${thisYear - 2}-${otherMonth}-10`, 9) }]);
  const payload = await pullToday(cfg, today);
  expect(payload.years).toEqual([]);
  expect(payload.month).toBeUndefined();
});

test('the month window runs from the first instant of the month to the last before the next', () => {
  expect(monthWindow(2026, '12', 'America/Chicago')).toEqual({ takenAfter: '2026-12-01T06:00:00.000Z', takenBefore: '2027-01-01T05:59:59.999Z' });
  expect(monthWindow(2026, '02', 'America/Chicago')).toEqual({ takenAfter: '2026-02-01T06:00:00.000Z', takenBefore: '2026-03-01T05:59:59.999Z' });
});
