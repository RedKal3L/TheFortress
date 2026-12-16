/**
 * COMING ATTRACTIONS on the Daily Planet: what the house's own Sonarr and
 * Radarr say is on its way. A series or film is "followed" by being monitored
 * there, so there is no second list to keep: add or un-monitor it in Sonarr or
 * Radarr and the wall follows.
 *
 * The wall never calls Sonarr or Radarr, and never holds their keys. This
 * server reads their calendars, keeps the answer in memory, and serves the
 * posters to the wall on the house network (the radar's pattern, `radar.ts`).
 *
 * - `BURROW_SONARR_URL` / `BURROW_SONARR_KEY`   e.g. http://192.168.1.17:8989 and the key from Settings > General
 * - `BURROW_RADARR_URL` / `BURROW_RADARR_KEY`   e.g. http://192.168.1.17:7878
 *   Either one alone works. With neither set the strip is off. The keys travel
 *   in the `X-Api-Key` header and nowhere else, and are never sent to the wall.
 *
 * Route (the wall's networks only, like the rest of the wall's reads):
 *   GET /coming/poster/<key>   one poster (JPEG or PNG, checked by its first bytes); the key is
 *                              `s<series id>` or `m<movie id>`, and only a key the calendar named is served
 *
 * No table and nothing to export: it is a copy of what Sonarr and Radarr say, read again within minutes of a restart.
 */

import { notFound } from '../../lib/http.ts';
import { inNets, wallNets } from '../../lib/nets.ts';
import type { PanelApiCtx } from '../../module.ts';
import { dayOf, tz } from '../calendar/time.ts';
import { pictureType } from './radar.ts';

export const COMING_EVERY_MS = 30 * 60_000;
export const COMING_RETRY_MS = 2 * 60_000;
/** What was read stays on the wall this long when the apps cannot be reached. */
export const COMING_KEEP_MS = 12 * 3_600_000;
/** How far ahead the calendars are asked, in days. */
export const COMING_DAYS = 30;
/** Three pages of four posters; the wall turns the pages (`ComingStrip.tsx`). */
export const COMING_MAX_ITEMS = 12;
const TIMEOUT_MS = 10_000;
const MAX_JSON_BYTES = 5_000_000;
const MAX_POSTER_BYTES = 3_000_000;
const MAX_POSTERS = 24;
const POSTER_KEEP_MS = 6 * 3_600_000;
const DAY_MS = 86_400_000;

export type ComingSource = { kind: 'show' | 'movie'; base: string; key: string };

export type ComingItem = {
  key: string;
  kind: 'show' | 'movie';
  title: string;
  /** The second line: an episode ("S02E05") or the kind of release ("Digital release"). */
  line: string;
  /** The house day it comes, `YYYY-MM-DD`. */
  date: string;
  /** Where the poster is, on this server, or null when the app has none. */
  poster: string | null;
};

/** What the wall is sent. `when` is worded fresh on every read, so "Tomorrow" is right at midnight. */
export type ComingBlock = {
  on: boolean;
  ok: boolean;
  at: string | null;
  items: (ComingItem & { when: string })[];
};

function cleanBase(value: string | undefined): string | null {
  const text = value?.trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return null;
    return url.origin + url.pathname.replace(/\/+$/, '').replace(/\/api(\/v\d+)?$/i, '');
  } catch { return null; }
}

/** The apps that are set: each needs both its address and its key. */
export function comingSources(env: Record<string, string | undefined> = process.env): ComingSource[] {
  const out: ComingSource[] = [];
  const sonarr = cleanBase(env.BURROW_SONARR_URL);
  const sonarrKey = env.BURROW_SONARR_KEY?.trim();
  if (sonarr && sonarrKey) out.push({ kind: 'show', base: sonarr, key: sonarrKey });
  const radarr = cleanBase(env.BURROW_RADARR_URL);
  const radarrKey = env.BURROW_RADARR_KEY?.trim();
  if (radarr && radarrKey) out.push({ kind: 'movie', base: radarr, key: radarrKey });
  return out;
}

type Image = { coverType?: unknown; url?: unknown };
const POSTER_PATH = /^\/(?:api\/v\d+\/)?mediacover\/\d{1,9}\/poster(?:-\d{2,4})?\.(?:jpg|jpeg|png)$/i;

/** The poster's path inside the app (never a full address, never anything but a cover), or null. */
export function posterPath(images: unknown): string | null {
  if (!Array.isArray(images)) return null;
  for (const raw of images as Image[]) {
    if (!raw || raw.coverType !== 'poster' || typeof raw.url !== 'string') continue;
    const path = raw.url.split('?')[0]!;
    if (POSTER_PATH.test(path)) return path;
  }
  return null;
}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' ? v as Record<string, unknown> : null);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** A film's release date. Radarr sends a date at midnight UTC (the date is the date, not an instant), so its own day is used, not the house's. */
function releaseDay(value: unknown): string | null {
  const s = text(value);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

/** A date string from an app as a house day, or null. A bare date is taken as it is; a full instant is read in the house's zone. */
function houseDay(value: unknown, zone: string): string | null {
  const s = text(value);
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? dayOf(ms, zone) : null;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Sonarr's calendar as items: one per series per day, the first episode named and the rest counted. */
export function showItems(raw: unknown, from: string, to: string, zone: string): { items: ComingItem[]; paths: Map<string, string> } {
  const paths = new Map<string, string>();
  const byKey = new Map<string, { item: ComingItem; extra: number }>();
  for (const entry of Array.isArray(raw) ? raw : []) {
    const e = obj(entry);
    const series = obj(e?.series);
    const seriesId = num(e?.seriesId) ?? num(series?.id);
    const title = text(series?.title);
    if (!e || !series || seriesId === null || !title) continue;
    const date = houseDay(e.airDateUtc, zone) ?? houseDay(e.airDate, zone);
    if (!date || date < from || date > to) continue;
    const season = num(e.seasonNumber);
    const episode = num(e.episodeNumber);
    const line = season !== null && episode !== null ? `S${pad(season)}E${pad(episode)}` : text(e.title) || 'New episode';
    const key = `s${seriesId}`;
    paths.set(key, posterPath(series.images) ?? '');
    const slot = `${key}|${date}`;
    const held = byKey.get(slot);
    if (held) { held.extra += 1; continue; }
    byKey.set(slot, { item: { key, kind: 'show', title, line, date, poster: key }, extra: 0 });
  }
  const items = [...byKey.values()].map(({ item, extra }) => (extra ? { ...item, line: `${item.line} +${extra} more` } : item));
  return { items, paths };
}

/** Radarr's calendar as items: each film on its earliest release that is today or later and inside the window. */
export function movieItems(raw: unknown, from: string, to: string): { items: ComingItem[]; paths: Map<string, string> } {
  const paths = new Map<string, string>();
  const items: ComingItem[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    const e = obj(entry);
    const id = num(e?.id);
    const title = text(e?.title);
    if (!e || id === null || !title) continue;
    const releases: [string, string | null][] = [
      ['In theaters', releaseDay(e.inCinemas)],
      ['Digital release', releaseDay(e.digitalRelease)],
      ['On disc', releaseDay(e.physicalRelease)],
    ];
    const next = releases
      .filter((r): r is [string, string] => r[1] !== null && r[1] >= from && r[1] <= to)
      .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))[0];
    if (!next) continue;
    const key = `m${id}`;
    paths.set(key, posterPath(e.images) ?? '');
    items.push({ key, kind: 'movie', title, line: next[0], date: next[1], poster: key });
  }
  return { items, paths };
}

type Poster = { bytes: Uint8Array; type: 'image/png' | 'image/jpeg'; at: number };
type Held = {
  items: ComingItem[];
  paths: Map<string, { base: string; apiKey: string; path: string }>;
  at: number | null;
  triedAt: number | null;
  ok: boolean;
  reading?: Promise<void>;
};
const held: Held = { items: [], paths: new Map(), at: null, triedAt: null, ok: false };
const posters = new Map<string, Poster>();

/** Forget everything held (a test's own start). */
export function resetComing(): void {
  held.items = []; held.paths = new Map(); held.at = null; held.triedAt = null; held.ok = false; held.reading = undefined;
  posters.clear();
}

type Fetcher = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<Response>;

async function readJson(base: string, apiKey: string, path: string, fetcher: Fetcher): Promise<unknown> {
  const res = await fetcher(base + path, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'x-api-key': apiKey, accept: 'application/json' } });
  if (!res.ok) throw new Error(`answered ${res.status}`);
  const body = new Uint8Array(await res.arrayBuffer());
  if (body.length > MAX_JSON_BYTES) throw new Error('answer too large');
  return JSON.parse(new TextDecoder().decode(body));
}

/** `YYYY-MM-DD` of the house day `days` after `from`. */
function addDays(from: string, days: number): string {
  const [y, m, d] = from.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

/**
 * Keep the list current: read it when none is held, when it is older than
 * COMING_EVERY_MS, or COMING_RETRY_MS after a failure. One read at a time.
 * Never throws; a read that fails leaves what is held, which ages out.
 */
export function refreshComing(
  sources: ComingSource[] = comingSources(),
  fetcher: Fetcher = fetch as Fetcher,
  now: () => number = Date.now,
  zone: string = tz(),
): Promise<void> {
  if (sources.length === 0) return Promise.resolve();
  if (held.reading) return held.reading;
  const due = held.triedAt === null || now() - held.triedAt >= (held.ok ? COMING_EVERY_MS : COMING_RETRY_MS);
  if (!due) return Promise.resolve();
  held.triedAt = now();
  held.reading = (async () => {
    const from = dayOf(now(), zone);
    const to = addDays(from, COMING_DAYS);
    type Read = { source: ComingSource; items: ComingItem[]; paths: Map<string, string> };
    const results = await Promise.allSettled(sources.map(async (source): Promise<Read> => {
      const query = `start=${from}&end=${to}&unmonitored=false`;
      if (source.kind === 'show') {
        const raw = await readJson(source.base, source.key, `/api/v3/calendar?${query}&includeSeries=true`, fetcher);
        return { source, ...showItems(raw, from, to, zone) };
      }
      const raw = await readJson(source.base, source.key, `/api/v3/calendar?${query}`, fetcher);
      return { source, ...movieItems(raw, from, to) };
    }));
    const good: Read[] = [];
    for (const r of results) if (r.status === 'fulfilled') good.push(r.value);
    if (good.length === 0) { held.ok = false; return; }
    const items: ComingItem[] = [];
    const paths: Held['paths'] = new Map();
    for (const read of good) {
      items.push(...read.items);
      for (const [key, path] of read.paths) paths.set(key, { base: read.source.base, apiKey: read.source.key, path });
    }
    items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.title.localeCompare(b.title)));
    held.items = items;
    held.paths = paths;
    held.at = now();
    held.ok = good.length === sources.length;
  })().catch(() => { held.ok = false; }).finally(() => { held.reading = undefined; });
  return held.reading;
}

/** "Today", "Tomorrow", or "Thu 18": short enough to sit across a small poster. */
export function whenLabel(date: string, today: string): string {
  if (date === today) return 'Today';
  if (date === addDays(today, 1)) return 'Tomorrow';
  const [y, m, d] = date.split('-').map(Number);
  return `${new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(y!, m! - 1, d!)))} ${d}`;
}

/** Start a read behind the panel when one is due; the answer never waits for it. */
export function warmComing(): void {
  void refreshComing();
}

/** The wall's block. Off (no apps set) is said, so the page can say so too. */
export function comingBlock(at: Date = new Date(), sources: ComingSource[] = comingSources(), zone: string = tz()): ComingBlock {
  if (sources.length === 0) return { on: false, ok: false, at: null, items: [] };
  const fresh = held.at !== null && at.getTime() - held.at <= COMING_KEEP_MS;
  const today = dayOf(at.getTime(), zone);
  const items = fresh ? held.items.filter((item) => item.date >= today).slice(0, COMING_MAX_ITEMS) : [];
  return {
    on: true,
    ok: fresh && held.ok,
    at: fresh && held.at !== null ? new Date(held.at).toISOString() : null,
    items: items.map((item) => ({ ...item, when: whenLabel(item.date, today), poster: item.poster ? `/api/panel/m/map/coming/poster/${item.key}` : null })),
  };
}

async function loadPoster(key: string, fetcher: Fetcher, now: () => number): Promise<Poster | null> {
  const kept = posters.get(key);
  if (kept && now() - kept.at <= POSTER_KEEP_MS) return kept;
  const entry = held.paths.get(key);
  if (!entry) return null;
  // The poster is looked for where the app keeps it, whichever version it is: the path the calendar named (small copy first),
  // then the two places Sonarr and Radarr serve a cover from. The first one that answers with a real picture wins.
  const id = key.slice(1);
  const smallOf = (path: string) => path.replace(/(?:-\d{2,4})?(\.[a-z]+)$/i, '-250$1');
  const candidates = [...new Set([
    ...(entry.path ? [smallOf(entry.path), entry.path] : []),
    `/MediaCover/${id}/poster-250.jpg`, `/api/v3/mediacover/${id}/poster-250.jpg`,
    `/MediaCover/${id}/poster.jpg`, `/api/v3/mediacover/${id}/poster.jpg`,
  ])];
  for (const path of candidates) {
    try {
      const res = await fetcher(entry.base + path, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'x-api-key': entry.apiKey } });
      if (!res.ok) { await res.body?.cancel().catch(() => {}); continue; }
      const bytes = new Uint8Array(await res.arrayBuffer());
      const type = bytes.length <= MAX_POSTER_BYTES ? pictureType(bytes) : null;
      if (type !== 'image/png' && type !== 'image/jpeg') continue;
      const poster: Poster = { bytes, type, at: now() };
      posters.set(key, poster);
      while (posters.size > MAX_POSTERS) posters.delete(posters.keys().next().value as string);
      return poster;
    } catch { /* try the next path */ }
  }
  return kept ?? null;
}

/** The poster route, or null when the path is not one of ours. */
export async function comingPanelApi(ctx: PanelApiCtx, fetcher: Fetcher = fetch as Fetcher, now: () => number = Date.now): Promise<Response | null> {
  const match = /^\/coming\/poster\/([sm]\d{1,9})$/.exec(ctx.subPath);
  if (ctx.method !== 'GET' || !match) return null;
  if (!inNets(ctx.ip || '127.0.0.1', wallNets() ?? '127.0.0.1,::1')) throw notFound();
  const poster = await loadPoster(match[1]!, fetcher, now);
  if (!poster) return new Response('no poster', { status: 404, headers: { 'content-type': 'text/plain' } });
  return new Response(poster.bytes as unknown as BodyInit, {
    headers: { 'content-type': poster.type, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' },
  });
}
