/**
 * iCal (.ics) feed reader for The Burrow calendar.
 *
 * When BURROW_CAL_ICS_URLS is set (comma-separated https or webcal URLs),
 * this replaces the Google Calendar mirror for the 'family' and 'work' feeds.
 *
 * Drop this file into server/modules/calendar/ical.ts and wire it from index.ts
 * (see the accompanying README).
 */
import type { DB } from '../../db.ts';

export type IcsEvent = {
  uid: string;
  title: string;
  location?: string;
  allDay: boolean;
  start: Date | string; // Date for timed, YYYY-MM-DD for all-day
  end: Date | string;
};

/** Convert webcal:// to https:// */
export function normalizeIcsUrl(raw: string): string {
  return raw.trim().replace(/^webcal:\/\//i, 'https://');
}

/** Very small ICS parser sufficient for Apple Calendar published feeds. */
export function parseIcs(text: string): IcsEvent[] {
  const events: IcsEvent[] = [];
  const blocks = text.split(/BEGIN:VEVENT/i).slice(1);
  for (const block of blocks) {
    const end = block.split(/END:VEVENT/i)[0] ?? '';
    const get = (key: string) => {
      const m = end.match(new RegExp(`^${key}[^:]*:(.+)$`, 'im'));
      return m ? m[1].trim().replace(/\\n/g, '\n').replace(/\\,/g, ',') : '';
    };
    const uid = get('UID') || crypto.randomUUID();
    const title = get('SUMMARY') || '(no title)';
    const location = get('LOCATION') || undefined;
    const dtstart = get('DTSTART');
    const dtend = get('DTEND');
    if (!dtstart) continue;

    const allDay = /^\d{8}$/.test(dtstart);
    let start: Date | string;
    let endVal: Date | string;
    if (allDay) {
      start = `${dtstart.slice(0, 4)}-${dtstart.slice(4, 6)}-${dtstart.slice(6, 8)}`;
      endVal = dtend && /^\d{8}$/.test(dtend)
        ? `${dtend.slice(0, 4)}-${dtend.slice(4, 6)}-${dtend.slice(6, 8)}`
        : start;
    } else {
      start = parseIcsDate(dtstart);
      endVal = dtend ? parseIcsDate(dtend) : new Date(start.getTime() + 60 * 60 * 1000);
    }
    events.push({ uid, title, location, allDay, start, end: endVal });
  }
  return events;
}

function parseIcsDate(s: string): Date {
  // Basic ISO-like or YYYYMMDDTHHMMSSZ
  if (s.includes('T')) {
    const iso = s.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?/, '$1-$2-$3T$4:$5:$6Z');
    return new Date(iso);
  }
  return new Date(s);
}

/** Fetch and parse one or more ICS URLs. */
export async function fetchIcsFeeds(urls: string[]): Promise<IcsEvent[]> {
  const all: IcsEvent[] = [];
  for (const raw of urls) {
    const url = normalizeIcsUrl(raw);
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) continue;
      const text = await res.text();
      all.push(...parseIcs(text));
    } catch {
      // skip failed feed
    }
  }
  return all;
}

/**
 * Replace the events for a feed with the parsed ICS events.
 * Uses the existing calendar_events table (feed_id must be 'family' or 'work').
 */
export function replaceFeedEvents(db: DB, feedId: 'family' | 'work', events: IcsEvent[], nowIso: string): void {
  db.run('DELETE FROM calendar_events WHERE feed_id = ?', [feedId]);
  const stmt = db.prepare(`
    INSERT INTO calendar_events
      (id, feed_id, title, location, all_day, start_at, end_at, start_date, end_date, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const ev of events) {
    const id = `${feedId}:${ev.uid}`;
    if (ev.allDay) {
      stmt.run(id, feedId, ev.title, ev.location ?? null, 1, null, null, ev.start, ev.end, nowIso);
    } else {
      const startMs = (ev.start as Date).getTime();
      const endMs = (ev.end as Date).getTime();
      stmt.run(id, feedId, ev.title, ev.location ?? null, 0, startMs, endMs, null, null, nowIso);
    }
  }
  stmt.finalize();
}

/** Read BURROW_CAL_ICS_URLS (comma-separated) and sync into family + work feeds. */
export async function syncIcsIfConfigured(db: DB): Promise<boolean> {
  const raw = process.env.BURROW_CAL_ICS_URLS?.trim();
  if (!raw) return false;
  const urls = raw.split(',').map((s) => s.trim()).filter(Boolean);
  if (urls.length === 0) return false;

  const events = await fetchIcsFeeds(urls);
  const nowIso = new Date().toISOString();
  // First URL → family, second → work (or all into family if only one)
  const family = urls.length > 1 ? events.slice(0, Math.ceil(events.length / 2)) : events;
  const work = urls.length > 1 ? events.slice(Math.ceil(events.length / 2)) : [];
  replaceFeedEvents(db, 'family', family, nowIso);
  if (work.length) replaceFeedEvents(db, 'work', work, nowIso);
  return true;
}
