/**
 * THE RADAR on the wall's Weather page: one small picture of the sky over the
 * house, from the National Weather Service's own free radar loops
 * (`https://radar.weather.gov/ridge/standard/<STATION>_loop.gif`, no key).
 *
 * The wall never calls the internet. This server fetches the picture, keeps it
 * in memory and serves it to the wall on the house network, so the Pi stays
 * light, one reader at a time asks NOAA, and a lost connection shows the last
 * picture with its age instead of a hole.
 *
 * - `BURROW_RADAR_STATION`  a radar's four-letter code, such as KGWX. Unset: the radar is off.
 * - `BURROW_RADAR_URL`      optional: a full https address for any other picture
 *                           (it replaces the station's address).
 * - `BURROW_RADAR_WIDE`     optional: a wider regional picture for the enlarged view, by NOAA's sector
 *                           name (e.g. SOUTHMISSVLY), or `BURROW_RADAR_WIDE_URL` for a full https address.
 *                           Without one the enlarged view uses the station's picture.
 *
 * Routes (the wall's networks only, like the rest of the wall's reads):
 *   GET /radar/status        { on, at, ok, wide }   whether a radar is set, when the picture was taken,
 *                            and whether the wide picture is ready (`wide`)
 *   GET /radar               the station's picture (GIF, PNG or JPEG, checked by its first bytes)
 *   GET /radar?size=wide     the wide regional picture, when it is set and held
 *
 * No table and nothing to export: the picture is a copy of NOAA's, fetched again within minutes of a restart.
 */

import { json, notFound } from '../../lib/http.ts';
import { inNets, wallNets } from '../../lib/nets.ts';
import type { PanelApiCtx } from '../../module.ts';

/** How long a picture is good for before the next read. */
export const RADAR_EVERY_MS = 5 * 60 * 1_000;
/** After a failed read, the next try waits this long. */
export const RADAR_RETRY_MS = 60 * 1_000;
/** A picture older than this is no longer shown. */
export const RADAR_KEEP_MS = 3 * 60 * 60 * 1_000;
const MAX_BYTES = 3_000_000;
const TIMEOUT_MS = 10_000;

export type RadarPicture = { bytes: Uint8Array; type: 'image/gif' | 'image/png' | 'image/jpeg'; at: number };

/** The address to read, or null when the radar is off. */
export function radarUrl(env: Record<string, string | undefined> = process.env): string | null {
  const full = env.BURROW_RADAR_URL?.trim();
  if (full) {
    try {
      const url = new URL(full);
      return url.protocol === 'https:' ? url.toString() : null;
    } catch { return null; }
  }
  const station = env.BURROW_RADAR_STATION?.trim().toUpperCase();
  return station && /^[A-Z]{4}$/.test(station) ? `https://radar.weather.gov/ridge/standard/${station}_loop.gif` : null;
}

/** The picture's type from its first bytes, never from a header or a name; null for anything else. */
export function pictureType(bytes: Uint8Array): RadarPicture['type'] | null {
  if (bytes.length > 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return null;
}

/** The wide regional picture's address, or null when none is set. */
export function radarWideUrl(env: Record<string, string | undefined> = process.env): string | null {
  const full = env.BURROW_RADAR_WIDE_URL?.trim();
  if (full) {
    try {
      const url = new URL(full);
      return url.protocol === 'https:' ? url.toString() : null;
    } catch { return null; }
  }
  const sector = env.BURROW_RADAR_WIDE?.trim().toUpperCase();
  return sector && /^[A-Z0-9]{3,24}$/.test(sector) ? `https://radar.weather.gov/ridge/standard/${sector}_loop.gif` : null;
}

type Held = { url: string; picture: RadarPicture | null; triedAt: number | null; ok: boolean; reading?: Promise<void> };
const held = new Map<string, Held>();

/** Forget what is held (a test's own start). */
export function resetRadar(): void { held.clear(); }

type Fetcher = (url: string, init: { signal: AbortSignal; headers: Record<string, string> }) => Promise<Response>;

/**
 * Keep the picture current: read it when none is held, when it is older than
 * RADAR_EVERY_MS, or RADAR_RETRY_MS after a failure. One read at a time. Never throws.
 */
export function refreshRadar(url: string, fetcher: Fetcher = fetch as Fetcher, at: () => number = Date.now): Promise<void> {
  let entry = held.get(url);
  if (!entry) { entry = { url, picture: null, triedAt: null, ok: false }; held.set(url, entry); }
  if (entry.reading) return entry.reading;
  const due = entry.triedAt === null || at() - entry.triedAt >= (entry.ok ? RADAR_EVERY_MS : RADAR_RETRY_MS);
  if (!due) return Promise.resolve();
  entry.triedAt = at();
  entry.reading = (async () => {
    try {
      const res = await fetcher(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'user-agent': 'The Fortress wall (family dashboard)' } });
      if (!res.ok) throw new Error(`radar answered ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const type = bytes.length <= MAX_BYTES ? pictureType(bytes) : null;
      if (!type) throw new Error('radar answered with something that is not a picture');
      entry.picture = { bytes, type, at: at() };
      entry.ok = true;
    } catch {
      entry.ok = false; // what is held stays, and ages out
    }
  })().finally(() => { entry.reading = undefined; });
  return entry.reading;
}

/** The picture held for this address now, or null when none is or it is over RADAR_KEEP_MS old. */
export function radarNow(url: string, at: number = Date.now()): RadarPicture | null {
  const picture = held.get(url)?.picture ?? null;
  return picture && at - picture.at <= RADAR_KEEP_MS ? picture : null;
}

/** The radar routes, or null when the path is not one of them. */
export async function radarPanelApi(ctx: PanelApiCtx): Promise<Response | null> {
  if (ctx.method !== 'GET' || (ctx.subPath !== '/radar' && ctx.subPath !== '/radar/status')) return null;
  if (!inNets(ctx.ip || '127.0.0.1', wallNets() ?? '127.0.0.1,::1')) throw notFound();
  const url = radarUrl();
  if (!url) return ctx.subPath === '/radar/status' ? json({ on: false, at: null, ok: false, wide: false }) : notFoundImage();
  const wideUrl = radarWideUrl();
  // The first look waits for the picture; after that a read happens behind the answer.
  const reads = [url, ...(wideUrl ? [wideUrl] : [])].map((u) => ({ u, first: held.get(u)?.picture == null, reading: refreshRadar(u) }));
  await Promise.all(reads.filter((r) => r.first).map((r) => r.reading));
  const picture = radarNow(url);
  const wide = wideUrl ? radarNow(wideUrl) : null;
  if (ctx.subPath === '/radar/status') {
    return json({ on: true, at: picture ? new Date(picture.at).toISOString() : null, ok: picture !== null, wide: wide !== null });
  }
  const wanted = new URL(ctx.req.url).searchParams.get('size') === 'wide' ? (wide ?? picture) : picture;
  if (!wanted) return notFoundImage();
  return new Response(wanted.bytes as unknown as BodyInit, { headers: { 'content-type': wanted.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}

function notFoundImage(): Response {
  return new Response('no radar picture', { status: 404, headers: { 'content-type': 'text/plain' } });
}
