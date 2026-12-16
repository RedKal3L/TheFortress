import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  comingBlock, comingPanelApi, comingSources, movieItems, posterPath, refreshComing, resetComing, showItems, whenLabel,
  COMING_EVERY_MS, COMING_KEEP_MS, COMING_RETRY_MS,
} from '../server/modules/map/coming.ts';

const ZONE = 'America/Chicago';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0, 0]);
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
/** Noon in Chicago on 2026-12-15. */
const NOON = Date.UTC(2026, 11, 15, 18, 0, 0);

const SONARR_CAL = [
  { seriesId: 7, title: 'The Pilot', seasonNumber: 2, episodeNumber: 5, airDateUtc: '2026-12-18T03:00:00Z',
    series: { id: 7, title: 'Some Show', images: [{ coverType: 'banner', url: '/MediaCover/7/banner.jpg' }, { coverType: 'poster', url: '/MediaCover/7/poster.jpg?lastWrite=1' }] } },
  { seriesId: 7, title: 'Next', seasonNumber: 2, episodeNumber: 6, airDateUtc: '2026-12-18T04:00:00Z', series: { id: 7, title: 'Some Show', images: [] } },
  { seriesId: 9, title: 'Too far', seasonNumber: 1, episodeNumber: 1, airDate: '2027-03-01', series: { id: 9, title: 'Far Show' } },
];
const RADARR_CAL = [
  { id: 3, title: 'A Film', inCinemas: '2026-12-01T00:00:00Z', digitalRelease: '2026-12-20T00:00:00Z', physicalRelease: '2026-12-30T00:00:00Z',
    images: [{ coverType: 'poster', url: '/MediaCover/3/poster.jpg' }] },
  { id: 4, title: 'Long Gone', inCinemas: '2026-10-01T00:00:00Z' },
];

describe('which apps are set', () => {
  test('each needs its address and its key; neither set is off', () => {
    expect(comingSources({})).toEqual([]);
    expect(comingSources({ BURROW_SONARR_URL: 'http://192.168.1.17:8989/' })).toEqual([]);
    expect(comingSources({ BURROW_SONARR_URL: 'http://192.168.1.17:8989/', BURROW_SONARR_KEY: ' k1 ', BURROW_RADARR_URL: 'http://192.168.1.17:7878/api/v3', BURROW_RADARR_KEY: 'k2' }))
      .toEqual([{ kind: 'show', base: 'http://192.168.1.17:8989', key: 'k1' }, { kind: 'movie', base: 'http://192.168.1.17:7878', key: 'k2' }]);
  });
  test('an address with a login in it, or a strange scheme, is refused', () => {
    expect(comingSources({ BURROW_RADARR_URL: 'http://u:p@host:7878', BURROW_RADARR_KEY: 'k' })).toEqual([]);
    expect(comingSources({ BURROW_RADARR_URL: 'file:///etc/passwd', BURROW_RADARR_KEY: 'k' })).toEqual([]);
  });
});

describe('what the calendars become', () => {
  test('only a cover inside the app counts as a poster', () => {
    expect(posterPath([{ coverType: 'poster', url: '/MediaCover/7/poster.jpg?lastWrite=1' }])).toBe('/MediaCover/7/poster.jpg');
    expect(posterPath([{ coverType: 'poster', url: 'https://evil.example/poster.jpg' }])).toBeNull();
    expect(posterPath([{ coverType: 'poster', url: '/MediaCover/7/../../etc/passwd' }])).toBeNull();
    expect(posterPath([{ coverType: 'banner', url: '/MediaCover/7/banner.jpg' }])).toBeNull();
    expect(posterPath(undefined)).toBeNull();
  });
  test('episodes of one series on one day are one item, counted; the house day is Chicago\'s', () => {
    const { items } = showItems(SONARR_CAL, '2026-12-15', '2027-01-14', ZONE);
    // 03:00Z on the 18th is 9 pm Chicago on the 17th.
    expect(items).toEqual([{ key: 's7', kind: 'show', title: 'Some Show', line: 'S02E05 +1 more', date: '2026-12-17', poster: 's7' }]);
  });
  test('a film shows on its earliest release that is today or later', () => {
    const { items } = movieItems(RADARR_CAL, '2026-12-15', '2027-01-14');
    expect(items).toEqual([{ key: 'm3', kind: 'movie', title: 'A Film', line: 'Digital release', date: '2026-12-20', poster: 'm3' }]);
  });
  test('the day is worded for the wall', () => {
    expect(whenLabel('2026-12-15', '2026-12-15')).toBe('Today');
    expect(whenLabel('2026-12-16', '2026-12-15')).toBe('Tomorrow');
    expect(whenLabel('2026-12-20', '2026-12-15')).toBe('Sun 20');
  });
});

describe('reading and keeping', () => {
  beforeEach(() => resetComing());
  afterEach(() => resetComing());
  const sources = comingSources({ BURROW_SONARR_URL: 'http://s:8989', BURROW_SONARR_KEY: 'sk', BURROW_RADARR_URL: 'http://r:7878', BURROW_RADARR_KEY: 'rk' });

  test('both calendars are read with their own key in the header, never in the address, and merged by day', async () => {
    const seen: { url: string; key: string | undefined }[] = [];
    const fetcher = async (url: string, init: { headers: Record<string, string> }) => {
      seen.push({ url, key: init.headers['x-api-key'] });
      return url.startsWith('http://s:8989') ? json(SONARR_CAL) : json(RADARR_CAL);
    };
    await refreshComing(sources, fetcher as never, () => NOON, ZONE);
    expect(seen.map((s) => s.key).sort()).toEqual(['rk', 'sk']);
    expect(seen.every((s) => !s.url.includes('sk') && !s.url.includes('rk'))).toBe(true);
    expect(seen.find((s) => s.url.startsWith('http://s:8989'))!.url).toContain('/api/v3/calendar?start=2026-12-15&end=2027-01-14&unmonitored=false&includeSeries=true');
    const block = comingBlock(new Date(NOON), sources, ZONE);
    expect(block.on).toBe(true);
    expect(block.ok).toBe(true);
    expect(block.items.map((i) => `${i.when}|${i.title}|${i.line}`)).toEqual(['Thu 17|Some Show|S02E05 +1 more', 'Sun 20|A Film|Digital release']);
    expect(block.items[0]!.poster).toBe('/api/panel/m/map/coming/poster/s7');
    expect(JSON.stringify(block)).not.toContain('sk');
  });

  test('it reads once, waits half an hour, and one app down still shows the other', async () => {
    let calls = 0; let clock = NOON;
    const fetcher = async (url: string) => { calls += 1; return url.startsWith('http://s:8989') ? new Response('no', { status: 500 }) : json(RADARR_CAL); };
    await refreshComing(sources, fetcher as never, () => clock, ZONE);
    expect(calls).toBe(2);
    const block = comingBlock(new Date(clock), sources, ZONE);
    expect(block.ok).toBe(false);
    expect(block.items.map((i) => i.title)).toEqual(['A Film']);
    clock += COMING_RETRY_MS - 1; await refreshComing(sources, fetcher as never, () => clock, ZONE);
    expect(calls).toBe(2);
    clock += 2; await refreshComing(sources, fetcher as never, () => clock, ZONE);
    expect(calls).toBe(4);
    expect(COMING_EVERY_MS).toBeGreaterThan(COMING_RETRY_MS);
  });

  test('a failed read keeps what was held, and it ages out', async () => {
    let clock = NOON; let up = true;
    const fetcher = async (url: string) => (up ? (url.startsWith('http://s:8989') ? json(SONARR_CAL) : json(RADARR_CAL)) : new Response('', { status: 503 }));
    await refreshComing(sources, fetcher as never, () => clock, ZONE);
    up = false; clock += COMING_EVERY_MS + 1;
    await refreshComing(sources, fetcher as never, () => clock, ZONE);
    expect(comingBlock(new Date(clock), sources, ZONE).items.length).toBe(2);
    expect(comingBlock(new Date(NOON + COMING_KEEP_MS + 1), sources, ZONE).items).toEqual([]);
  });

  test('no apps set is off and reads nothing', async () => {
    let calls = 0;
    await refreshComing([], (async () => { calls += 1; return json([]); }) as never, () => NOON, ZONE);
    expect(calls).toBe(0);
    expect(comingBlock(new Date(NOON), [], ZONE)).toEqual({ on: false, ok: false, at: null, items: [] });
  });
});

describe('the poster route', () => {
  beforeEach(() => resetComing());
  afterEach(() => resetComing());
  const sources = comingSources({ BURROW_SONARR_URL: 'http://s:8989', BURROW_SONARR_KEY: 'sk' });
  const ctx = (subPath: string, ip = '127.0.0.1') => ({ db: null as never, req: new Request(`http://wall${subPath}`), ip, method: 'GET', subPath, body: null as never });

  test('only a key the calendar named is served, from the app, with the key in the header', async () => {
    const urls: string[] = [];
    const fetcher = async (url: string, init?: { headers?: Record<string, string> }) => {
      urls.push(`${url}|${init?.headers?.['x-api-key'] ?? ''}`);
      return url.includes('/api/v3/calendar') ? json(SONARR_CAL) : new Response(JPEG as unknown as BodyInit);
    };
    await refreshComing(sources, fetcher as never, () => NOON, ZONE);
    const ok = await comingPanelApi(ctx('/coming/poster/s7'), fetcher as never, () => NOON);
    expect(ok?.status).toBe(200);
    expect(ok?.headers.get('content-type')).toBe('image/jpeg');
    expect(urls.some((u) => u === 'http://s:8989/MediaCover/7/poster-250.jpg|sk')).toBe(true);
    const unknown = await comingPanelApi(ctx('/coming/poster/s999'), fetcher as never, () => NOON);
    expect(unknown?.status).toBe(404);
    expect(await comingPanelApi(ctx('/coming/poster/../../x'), fetcher as never, () => NOON)).toBeNull();
  });

  test('something that is not a picture is not served', async () => {
    const fetcher = async (url: string) => (url.includes('/api/v3/calendar') ? json(SONARR_CAL) : new Response('<html>login</html>'));
    await refreshComing(sources, fetcher as never, () => NOON, ZONE);
    expect((await comingPanelApi(ctx('/coming/poster/s7'), fetcher as never, () => NOON))?.status).toBe(404);
  });
});

test('a cover is found even when the calendar names none, by trying where the apps keep them', async () => {
  resetComing();
  const sources = comingSources({ BURROW_RADARR_URL: 'http://r:7878', BURROW_RADARR_KEY: 'rk' });
  const asked: string[] = [];
  const fetcher = async (url: string) => {
    asked.push(url);
    if (url.includes('/api/v3/calendar')) return json([{ id: 3, title: 'A Film', digitalRelease: '2026-12-20T00:00:00Z' }]);
    return url === 'http://r:7878/api/v3/mediacover/3/poster-250.jpg' ? new Response(JPEG as unknown as BodyInit) : new Response('', { status: 404 });
  };
  await refreshComing(sources, fetcher as never, () => NOON, ZONE);
  expect(comingBlock(new Date(NOON), sources, ZONE).items[0]!.poster).toBe('/api/panel/m/map/coming/poster/m3');
  const res = await comingPanelApi({ db: null as never, req: new Request('http://wall/x'), ip: '127.0.0.1', method: 'GET', subPath: '/coming/poster/m3', body: null as never } as never, fetcher as never, () => NOON);
  expect(res?.status).toBe(200);
  expect(asked.filter((u) => /mediacover/i.test(u)).slice(0, 2)).toEqual(['http://r:7878/MediaCover/3/poster-250.jpg', 'http://r:7878/api/v3/mediacover/3/poster-250.jpg']);
  resetComing();
});
