import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { pictureType, radarNow, radarPanelApi, radarUrl, radarWideUrl, refreshRadar, resetRadar, RADAR_EVERY_MS, RADAR_KEEP_MS, RADAR_RETRY_MS } from '../server/modules/map/radar.ts';
import { agoWords, dayLabels, gridShape } from '../client/src/wall/weather/view-words.ts';

const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0, 0]);
const reply = (bytes: Uint8Array, status = 200) => async () => new Response(bytes as unknown as BodyInit, { status });

describe('which radar', () => {
  test('a station code becomes NOAA\'s loop; no code is no radar; junk is no radar', () => {
    expect(radarUrl({ BURROW_RADAR_STATION: ' kgwx ' })).toBe('https://radar.weather.gov/ridge/standard/KGWX_loop.gif');
    expect(radarUrl({})).toBeNull();
    expect(radarUrl({ BURROW_RADAR_STATION: 'KGWX/../x' })).toBeNull();
    expect(radarUrl({ BURROW_RADAR_STATION: 'GWX' })).toBeNull();
  });
  test('a full address must be https and replaces the station', () => {
    expect(radarUrl({ BURROW_RADAR_URL: 'https://example.org/r.png', BURROW_RADAR_STATION: 'KGWX' })).toBe('https://example.org/r.png');
    expect(radarUrl({ BURROW_RADAR_URL: 'http://example.org/r.png' })).toBeNull();
    expect(radarUrl({ BURROW_RADAR_URL: 'not a url' })).toBeNull();
  });
  test('the wide picture is a NOAA sector name or an https address, else none', () => {
    expect(radarWideUrl({ BURROW_RADAR_WIDE: 'southmissvly' })).toBe('https://radar.weather.gov/ridge/standard/SOUTHMISSVLY_loop.gif');
    expect(radarWideUrl({ BURROW_RADAR_WIDE_URL: 'https://example.org/w.gif', BURROW_RADAR_WIDE: 'SOUTHEAST' })).toBe('https://example.org/w.gif');
    expect(radarWideUrl({ BURROW_RADAR_WIDE: '../x' })).toBeNull();
    expect(radarWideUrl({ BURROW_RADAR_WIDE_URL: 'http://example.org/w.gif' })).toBeNull();
    expect(radarWideUrl({})).toBeNull();
  });
  test('the picture is told by its first bytes, never its name or header', () => {
    expect(pictureType(GIF)).toBe('image/gif');
    expect(pictureType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0]))).toBe('image/png');
    expect(pictureType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe('image/jpeg');
    expect(pictureType(new TextEncoder().encode('<html>not a picture</html>'))).toBeNull();
  });
});

describe('keeping the picture', () => {
  beforeEach(() => resetRadar());
  afterEach(() => resetRadar());
  test('it is read once, kept five minutes, and read again after', async () => {
    let calls = 0; let clock = 1_000_000;
    const fetcher = async () => { calls++; return new Response(GIF); };
    await refreshRadar('https://x.test/r.gif', fetcher, () => clock);
    await refreshRadar('https://x.test/r.gif', fetcher, () => clock + 60_000);
    expect(calls).toBe(1);
    expect(radarNow('https://x.test/r.gif', clock)?.type).toBe('image/gif');
    clock += RADAR_EVERY_MS + 1;
    await refreshRadar('https://x.test/r.gif', fetcher, () => clock);
    expect(calls).toBe(2);
  });
  test('a failure keeps the last picture, tries again after a minute, and a picture ages out', async () => {
    let clock = 5_000_000; let calls = 0;
    await refreshRadar('https://x.test/r.gif', reply(GIF), () => clock);
    clock += RADAR_EVERY_MS + 1;
    const failing = async () => { calls++; return new Response('no', { status: 503 }); };
    await refreshRadar('https://x.test/r.gif', failing, () => clock);
    expect(calls).toBe(1);
    expect(radarNow('https://x.test/r.gif', clock)).not.toBeNull();
    await refreshRadar('https://x.test/r.gif', failing, () => clock + 10_000);
    expect(calls).toBe(1);
    await refreshRadar('https://x.test/r.gif', failing, () => clock + RADAR_RETRY_MS + 1);
    expect(calls).toBe(2);
    expect(radarNow('https://x.test/r.gif', clock + RADAR_KEEP_MS + 5 * 60_000)).toBeNull();
  });
  test('something that is not a picture is never kept', async () => {
    await refreshRadar('https://x.test/r.gif', reply(new TextEncoder().encode('<html>blocked</html>')), () => 1);
    expect(radarNow('https://x.test/r.gif', 2)).toBeNull();
  });
});

describe('the routes', () => {
  const call = async (subPath: string, ip = '192.168.1.90', query = '') => {
    process.env.BURROW_WALL_NETS = '127.0.0.1,::1,private';
    try { return await radarPanelApi({ method: 'GET', subPath, ip, req: new Request(`http://wall.local/api/panel/m/map${subPath}${query}`), db: new Database(':memory:'), body: async () => ({}) } as never); }
    catch (err) { return { status: (err as { status?: number }).status ?? 500 } as Response; }
  };
  afterEach(() => { delete process.env.BURROW_RADAR_STATION; resetRadar(); });
  test('with no station the status says off and there is no picture', async () => {
    delete process.env.BURROW_RADAR_STATION;
    expect(await (await call('/radar/status'))!.json()).toEqual({ on: false, at: null, ok: false, wide: false });
    expect((await call('/radar'))!.status).toBe(404);
  });
  test('the wide picture is served only when asked for and held; otherwise the station\'s', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0]);
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request) => new Response(String(url).includes('WIDE1') ? png : GIF)) as typeof fetch;
    try {
      process.env.BURROW_RADAR_STATION = 'KGWX';
      process.env.BURROW_RADAR_WIDE = 'WIDE1';
      expect(await (await call('/radar/status'))!.json()).toMatchObject({ on: true, ok: true, wide: true });
      expect((await call('/radar', '192.168.1.90', '?size=wide'))!.headers.get('content-type')).toBe('image/png');
      expect((await call('/radar'))!.headers.get('content-type')).toBe('image/gif');
      delete process.env.BURROW_RADAR_WIDE;
      expect(await (await call('/radar/status'))!.json()).toMatchObject({ wide: false });
      expect((await call('/radar', '192.168.1.90', '?size=wide'))!.headers.get('content-type')).toBe('image/gif');
    } finally {
      globalThis.fetch = real;
      delete process.env.BURROW_RADAR_WIDE;
    }
  });
  test('outside the wall networks the routes do not exist', async () => {
    process.env.BURROW_RADAR_STATION = 'KGWX';
    expect((await call('/radar/status', '203.0.113.9'))!.status).toBe(404);
  });
  test('other paths and methods are not the radar\'s', async () => {
    expect(await call('/state')).toBeNull();
    expect(await radarPanelApi({ method: 'POST', subPath: '/radar', ip: '127.0.0.1' } as never)).toBeNull();
  });
});

describe('the Weather door\'s words', () => {
  test('today is TODAY; other days are the weekday; the date is the month and day', () => {
    expect(dayLabels('2026-12-14', '2026-12-14')).toEqual({ name: 'TODAY', date: 'Dec 14' });
    expect(dayLabels('2026-12-15', '2026-12-14')).toEqual({ name: 'Tue', date: 'Dec 15' });
  });
  test('the grid fits however many days the house has', () => {
    expect(gridShape(10)).toEqual({ cols: 5, rows: 2, big: false });
    expect(gridShape(6)).toEqual({ cols: 3, rows: 2, big: true });
    expect(gridShape(7)).toEqual({ cols: 4, rows: 2, big: false });
    expect(gridShape(4)).toEqual({ cols: 2, rows: 2, big: true });
    expect(gridShape(2)).toEqual({ cols: 2, rows: 1, big: true });
    expect(gridShape(0)).toEqual({ cols: 1, rows: 1, big: true });
    expect(gridShape(40)).toEqual({ cols: 5, rows: 2, big: false });
  });
  test('how long ago', () => {
    expect(agoWords(10_000)).toBe('1 minute ago');
    expect(agoWords(4 * 60_000)).toBe('4 minutes ago');
    expect(agoWords(2 * 3_600_000)).toBe('2 hours ago');
  });
});
