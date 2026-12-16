/**
 * Apple / iCloud (and any other) published .ics feeds, as a second SOURCE for
 * the same two feeds Google fills — never a second mirror.
 *
 *   BURROW_CAL_FAMILY_ICS = one or more URLs, comma-separated → the 'family' feed
 *   BURROW_CAL_WORK_ICS   = one or more URLs, comma-separated → the 'work' feed
 *   BURROW_CAL_ICS_URLS   = older name, read as BURROW_CAL_FAMILY_ICS
 *
 * The background worker in `sync.ts` calls `icsRows` on its normal poll and
 * hands the rows to `replaceWindow`, so an ICS feed gets everything a Google
 * feed gets: one transaction per sync, the 30-back / 60-forward window, the
 * backoff on failure, and `connected` / `stale` on every surface. Nothing is
 * fetched on a page load.
 *
 * What the parser handles, because Apple's feeds need all of it:
 *   - folded lines (RFC 5545 §3.1) and escaped text
 *   - DTSTART;TZID=America/Chicago:… (wall-clock time in a named zone),
 *     …Z (UTC) and floating times (read in the house zone)
 *   - all-day events with an EXCLUSIVE end date, DURATION instead of DTEND
 *   - repeating events: RRULE FREQ=DAILY/WEEKLY/MONTHLY/YEARLY with
 *     INTERVAL, COUNT, UNTIL, BYDAY (incl. 2MO / -1FR), BYMONTHDAY, BYMONTH,
 *     plus EXDATE and RECURRENCE-ID overrides
 *   - STATUS:CANCELLED instances are left out
 */

import { createHash } from 'node:crypto';
import type { CalendarFeedId } from './types.ts';
import type { EventRow, SyncWindow } from './sync.ts';
import { instantOf, shiftDay, tz } from './time.ts';

// ---------------------------------------------------------------- config

function list(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** The .ics URLs configured for one feed. */
export function icsUrlsFor(feed: CalendarFeedId, env: Record<string, string | undefined> = process.env): string[] {
  if (feed === 'family') return [...list(env.BURROW_CAL_FAMILY_ICS), ...list(env.BURROW_CAL_ICS_URLS)];
  return list(env.BURROW_CAL_WORK_ICS);
}

/** The colours a calendar can be given, by name; the wall's design file holds each one's shade (`--cal-<name>`). */
export const CALENDAR_TONES = ['purple', 'orange', 'green', 'maroon', 'blue', 'red', 'teal', 'gold', 'gray'] as const;
export type CalendarTone = (typeof CALENDAR_TONES)[number];

/** One configured link, and the name and colour given to it: `Name|colour|link`, `Name|link` or just `link`. */
export type IcsSource = { url: string; label: string | null; tone: CalendarTone | null };

export function parseIcsSource(raw: string): IcsSource {
  const parts = raw.split('|').map((part) => part.trim());
  if (parts.length < 2) return { url: raw.trim(), label: null, tone: null };
  const word = parts.length >= 3 ? parts[1]!.toLowerCase() : '';
  return { url: parts[parts.length - 1]!, label: parts[0] || null, tone: CALENDAR_TONES.find((tone) => tone === word) ?? null };
}

/**
 * Which named calendar each synced event came from, and its colour: kept in memory and rebuilt on every sync (the
 * first one runs as the server starts), so the stored rows and their schema are untouched.
 */
const marks = new Map<string, { calendar: string; tone: CalendarTone | null }>();
/** The last good rows of each named calendar, kept so one that cannot be read does not take the others down. */
const lastGood = new Map<string, EventRow[]>();

export function calendarMark(eventId: string): { calendar: string; tone: CalendarTone | null } | null {
  return marks.get(eventId) ?? null;
}

/** webcal:// is just https:// with a different hat on. */
export function normalizeIcsUrl(raw: string): string {
  return raw.trim().replace(/^webcals?:\/\//i, 'https://');
}

// ---------------------------------------------------------------- parsing

type Prop = { name: string; params: Record<string, string>; value: string };

type Stamp =
  | { kind: 'date'; date: string } // YYYY-MM-DD
  | { kind: 'time'; date: string; time: string; zone: string | 'UTC' }; // wall clock in zone

type VEvent = {
  uid: string;
  summary: string;
  location: string | null;
  status: string;
  start: Stamp;
  end: Stamp | null;
  duration: number | null; // ms
  rrule: string | null;
  exdates: Stamp[];
  recurrenceId: Stamp | null;
};

/** RFC 5545 §3.1: a line starting with space or tab continues the one before. */
export function unfold(text: string): string[] {
  return text.replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

function parseLine(line: string): Prop | null {
  // The value starts at the first ':' that is not inside a quoted param.
  let inQuote = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuote = !inQuote;
    else if (c === ':' && !inQuote) { colon = i; break; }
  }
  if (colon < 0) return null;
  const head = line.slice(0, colon).split(';');
  const params: Record<string, string> = {};
  for (const p of head.slice(1)) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name: head[0]!.toUpperCase(), params, value: line.slice(colon + 1) };
}

function unescapeText(v: string): string {
  return v.replace(/\\([nN,;\\])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c)).trim();
}

/** A usable IANA zone name, or null. Outlook-style names ("Central Standard Time") are not. */
function validZone(name: string | undefined): string | null {
  if (!name) return null;
  const clean = name.replace(/^\/+/, '');
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: clean });
    return clean;
  } catch {
    return null;
  }
}

function parseStamp(value: string, params: Record<string, string>): Stamp | null {
  const v = value.trim();
  const d = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (d || params.VALUE === 'DATE') {
    const m = d ?? /^(\d{4})(\d{2})(\d{2})/.exec(v);
    if (!m) return null;
    return { kind: 'date', date: `${m[1]}-${m[2]}-${m[3]}` };
  }
  const t = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(v);
  if (!t) return null;
  const zone = t[7] ? 'UTC' : validZone(params.TZID) ?? tz();
  return { kind: 'time', date: `${t[1]}-${t[2]}-${t[3]}`, time: `${t[4]}:${t[5]}:${t[6] ?? '00'}`, zone };
}

/** ISO 8601 duration (P1D, PT1H30M, P1W) → ms. */
function parseDuration(v: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  const [, sign, w, d, h, mi, s] = m;
  const ms = ((+(w ?? 0) * 7 + +(d ?? 0)) * 86_400 + +(h ?? 0) * 3600 + +(mi ?? 0) * 60 + +(s ?? 0)) * 1000;
  return sign === '-' ? -ms : ms;
}

export function parseIcs(text: string): VEvent[] {
  const out: VEvent[] = [];
  let cur: Partial<VEvent> & { exdates: Stamp[] } | null = null;
  let depth = 0; // ignore nested VALARM etc.
  for (const line of unfold(text)) {
    if (!line) continue;
    const upper = line.toUpperCase();
    if (upper === 'BEGIN:VEVENT') { cur = { exdates: [] }; depth = 0; continue; }
    if (!cur) continue;
    if (upper.startsWith('BEGIN:')) { depth++; continue; }
    if (upper.startsWith('END:') && depth > 0) { depth--; continue; }
    if (upper === 'END:VEVENT') {
      if (cur.uid && cur.start) {
        out.push({
          uid: cur.uid,
          summary: cur.summary || '(No title)',
          location: cur.location ?? null,
          status: cur.status ?? 'CONFIRMED',
          start: cur.start,
          end: cur.end ?? null,
          duration: cur.duration ?? null,
          rrule: cur.rrule ?? null,
          exdates: cur.exdates,
          recurrenceId: cur.recurrenceId ?? null,
        });
      }
      cur = null;
      continue;
    }
    if (depth > 0) continue;
    const p = parseLine(line);
    if (!p) continue;
    switch (p.name) {
      case 'UID': cur.uid = p.value.trim(); break;
      case 'SUMMARY': cur.summary = unescapeText(p.value); break;
      case 'LOCATION': cur.location = unescapeText(p.value) || null; break;
      case 'STATUS': cur.status = p.value.trim().toUpperCase(); break;
      case 'DTSTART': cur.start = parseStamp(p.value, p.params) ?? undefined; break;
      case 'DTEND': cur.end = parseStamp(p.value, p.params); break;
      case 'DURATION': cur.duration = parseDuration(p.value); break;
      case 'RRULE': cur.rrule = p.value.trim(); break;
      case 'RECURRENCE-ID': cur.recurrenceId = parseStamp(p.value, p.params); break;
      case 'EXDATE':
        for (const one of p.value.split(',')) {
          const s = parseStamp(one, p.params);
          if (s) cur.exdates.push(s);
        }
        break;
    }
  }
  return out;
}

// ---------------------------------------------------------------- time helpers

function msOf(s: Stamp): number {
  if (s.kind === 'date') return instantOf(s.date, '00:00:00', tz());
  if (s.zone === 'UTC') return Date.parse(`${s.date}T${s.time}Z`);
  return instantOf(s.date, s.time, s.zone);
}

/** The same wall-clock time on another date (keeps DST right for repeats). */
function onDate(s: Stamp, date: string): Stamp {
  return s.kind === 'date' ? { kind: 'date', date } : { ...s, date };
}

function ymd(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y!, m!, d!];
}

function fmt(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function weekday(date: string): number {
  const [y, m, d] = ymd(date);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
}

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/** Every date in month y/m matching one BYDAY entry like "MO", "2MO" or "-1FR". */
function byDayInMonth(y: number, m: number, entry: string): string[] {
  const match = /^([+-]?\d+)?([A-Z]{2})$/.exec(entry);
  if (!match) return [];
  const want = DAY_CODES.indexOf(match[2]!);
  if (want < 0) return [];
  const all: string[] = [];
  for (let d = 1; d <= daysInMonth(y, m); d++) {
    const date = fmt(y, m, d);
    if (weekday(date) === want) all.push(date);
  }
  if (!match[1]) return all;
  const n = Number(match[1]);
  const pick = n > 0 ? all[n - 1] : all[all.length + n];
  return pick ? [pick] : [];
}

// ---------------------------------------------------------------- recurrence

const MAX_INSTANCES = 1500;

/**
 * The start DATES of a repeating event, in order, up to `untilDate`
 * (inclusive). Works on calendar dates in the event's own zone, so a 9 AM
 * weekly meeting stays at 9 AM across daylight-saving changes.
 */
export function expandDates(startDate: string, rrule: string, untilDate: string, startStamp: Stamp, fromDate = startDate): string[] {
  const rule: Record<string, string> = {};
  for (const part of rrule.split(';')) {
    const [k, v] = part.split('=');
    if (k && v) rule[k.toUpperCase()] = v.toUpperCase();
  }
  const freq = rule.FREQ;
  const interval = Math.max(1, Number(rule.INTERVAL ?? 1) || 1);
  const count = rule.COUNT ? Number(rule.COUNT) : null;
  let limit = untilDate;
  let untilMs: number | null = null;
  if (rule.UNTIL) {
    const u = parseStamp(rule.UNTIL, {});
    if (u) {
      if (u.kind === 'date') { if (u.date < limit) limit = u.date; }
      else { untilMs = msOf(u); }
    }
  }
  const byDay = rule.BYDAY ? rule.BYDAY.split(',') : null;
  const byMonthDay = rule.BYMONTHDAY ? rule.BYMONTHDAY.split(',').map(Number) : null;
  const byMonth = rule.BYMONTH ? rule.BYMONTH.split(',').map(Number) : null;

  const out: string[] = [];
  let produced = 0;
  const accept = (date: string): boolean => {
    // false = stop expanding
    if (date < startDate) return true;
    if (date > limit) return false;
    if (untilMs !== null && msOf(onDate(startStamp, date)) > untilMs) return false;
    if (count !== null && produced >= count) return false;
    produced++;
    // Instances before the window still count toward COUNT, but are not kept,
    // so a daily event that started years ago never hits the cap early.
    if (date >= fromDate) out.push(date);
    return out.length < MAX_INSTANCES;
  };

  const [sy, sm, sd] = ymd(startDate);

  if (freq === 'DAILY') {
    for (let date = startDate; ; date = shiftDay(date, interval)) {
      if (byMonth && !byMonth.includes(ymd(date)[1])) { if (date > limit) break; continue; }
      if (!accept(date)) break;
    }
  } else if (freq === 'WEEKLY') {
    const days = (byDay ?? [DAY_CODES[weekday(startDate)]!]).map((c) => DAY_CODES.indexOf(c.slice(-2))).filter((n) => n >= 0).sort();
    // Weeks start on Monday by default (WKST=MO); find that week's Monday.
    const wkst = DAY_CODES.indexOf(rule.WKST ?? 'MO');
    let weekStart = shiftDay(startDate, -((weekday(startDate) - wkst + 7) % 7));
    outer: for (;;) {
      const inWeek = days
        .map((wd) => shiftDay(weekStart, (wd - wkst + 7) % 7))
        .sort();
      for (const date of inWeek) if (!accept(date)) break outer;
      weekStart = shiftDay(weekStart, 7 * interval);
      if (weekStart > limit) break;
    }
  } else if (freq === 'MONTHLY') {
    let y = sy, m = sm;
    outer: for (;;) {
      let dates: string[];
      if (byDay) dates = byDay.flatMap((e) => byDayInMonth(y, m, e));
      else {
        const wanted = byMonthDay ?? [sd];
        dates = wanted
          .map((d) => (d < 0 ? daysInMonth(y, m) + d + 1 : d))
          .filter((d) => d >= 1 && d <= daysInMonth(y, m))
          .map((d) => fmt(y, m, d));
      }
      for (const date of [...new Set(dates)].sort()) if (!accept(date)) break outer;
      m += interval;
      while (m > 12) { m -= 12; y++; }
      if (fmt(y, m, 1) > limit) break;
    }
  } else if (freq === 'YEARLY') {
    let y = sy;
    outer: for (;;) {
      const months = byMonth ?? [sm];
      const dates: string[] = [];
      for (const m of months) {
        if (byDay) dates.push(...byDay.flatMap((e) => byDayInMonth(y, m, e)));
        else {
          const days = byMonthDay ?? [sd];
          for (const d of days) if (d >= 1 && d <= daysInMonth(y, m)) dates.push(fmt(y, m, d));
        }
      }
      for (const date of [...new Set(dates)].sort()) if (!accept(date)) break outer;
      y += interval;
      if (fmt(y, 1, 1) > limit) break;
    }
  } else {
    accept(startDate); // unknown FREQ: show the first one, at least
  }
  return out;
}

// ---------------------------------------------------------------- rows

const shortHash = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 8);

function rowFor(
  feed: CalendarFeedId,
  idBase: string,
  ev: VEvent,
  start: Stamp,
  lengthMs: number,
  allDayDays: number,
  updatedAt: string,
): EventRow {
  const base = { id: `${feed}:${idBase}`, feed_id: feed, title: ev.summary, location: ev.location, updated_at: updatedAt };
  if (start.kind === 'date') {
    return { ...base, all_day: 1, start_at: null, end_at: null, start_date: start.date, end_date: shiftDay(start.date, Math.max(1, allDayDays)) };
  }
  const startAt = msOf(start);
  return { ...base, all_day: 0, start_at: startAt, end_at: startAt + Math.max(0, lengthMs), start_date: null, end_date: null };
}

function stampKey(s: Stamp): string {
  return s.kind === 'date' ? s.date : String(msOf(s));
}

/** Every instance of every event in one calendar's text that touches the window. */
export function rowsFromIcs(feed: CalendarFeedId, sourceUrl: string, text: string, window: SyncWindow, at: number): EventRow[] {
  const events = parseIcs(text);
  const src = shortHash(sourceUrl);
  const updatedAt = new Date(at).toISOString();

  // RECURRENCE-ID overrides, by UID and the instance they replace.
  const overrides = new Map<string, Map<string, VEvent>>();
  for (const ev of events) {
    if (!ev.recurrenceId) continue;
    const byUid = overrides.get(ev.uid) ?? new Map<string, VEvent>();
    byUid.set(stampKey(ev.recurrenceId), ev);
    overrides.set(ev.uid, byUid);
  }

  const rows: EventRow[] = [];
  const inWindow = (r: EventRow) =>
    r.all_day === 1
      ? r.end_date! > window.fromDay && r.start_date! <= window.toDay
      : r.end_at! >= Date.parse(window.timeMin) && r.start_at! < Date.parse(window.timeMax);

  for (const ev of events) {
    if (ev.recurrenceId) continue; // handled with its master
    const startMs = msOf(ev.start);
    let lengthMs = ev.end ? msOf(ev.end) - startMs : ev.duration ?? (ev.start.kind === 'date' ? 86_400_000 : 0);
    if (lengthMs < 0) lengthMs = 0;
    const allDayDays =
      ev.start.kind === 'date'
        ? ev.end && ev.end.kind === 'date'
          ? Math.round((Date.parse(`${ev.end.date}T00:00:00Z`) - Date.parse(`${ev.start.date}T00:00:00Z`)) / 86_400_000)
          : Math.max(1, Math.round(lengthMs / 86_400_000))
        : 0;

    // Look back a little before the window so a long multi-day instance that started earlier still shows.
    const lookBack = shiftDay(window.fromDay, -Math.max(1, Math.ceil(Math.max(allDayDays, lengthMs / 86_400_000))) - 1);
    const starts = ev.rrule ? expandDates(ev.start.date, ev.rrule, window.toDay, ev.start, lookBack) : [ev.start.date];
    const excluded = new Set(ev.exdates.map(stampKey));
    // An EXDATE given as a plain date removes that day's instance of a timed event too.
    const excludedDates = new Set(ev.exdates.filter((s) => s.kind === 'date').map((s) => s.date));
    const own = overrides.get(ev.uid);

    for (const date of starts) {
      const start = onDate(ev.start, date);
      const key = stampKey(start);
      if (excluded.has(key) || excludedDates.has(date)) continue;
      const replaced = own?.get(key);
      const idBase = `${src}:${ev.uid}${ev.rrule ? `:${key}` : ''}`;
      if (replaced) {
        own!.delete(key);
        if (replaced.status === 'CANCELLED') continue;
        const rStart = msOf(replaced.start);
        const rLen = replaced.end ? msOf(replaced.end) - rStart : replaced.duration ?? lengthMs;
        const row = rowFor(feed, idBase, replaced, replaced.start, rLen, allDayDays, updatedAt);
        if (inWindow(row)) rows.push(row);
        continue;
      }
      if (ev.status === 'CANCELLED') continue;
      const row = rowFor(feed, idBase, ev, start, lengthMs, allDayDays, updatedAt);
      if (inWindow(row)) rows.push(row);
    }

    // An override that moved an instance onto a day the rule never produced.
    for (const [key, replaced] of own ?? []) {
      if (replaced.status === 'CANCELLED') continue;
      const rStart = msOf(replaced.start);
      const rLen = replaced.end ? msOf(replaced.end) - rStart : replaced.duration ?? lengthMs;
      const row = rowFor(feed, `${src}:${ev.uid}:${key}`, replaced, replaced.start, rLen, allDayDays, updatedAt);
      if (inWindow(row)) rows.push(row);
    }
  }
  return rows;
}

// ---------------------------------------------------------------- fetching

export class IcsError extends Error {}

/** Fetch every URL for a feed. Any one failing fails the sync, so a flaky feed never blanks the calendar. */
export async function icsRows(feed: CalendarFeedId, urls: string[], window: SyncWindow, at: number): Promise<EventRow[]> {
  const rows: EventRow[] = [];
  const named = new Map<string, { calendar: string; tone: CalendarTone | null }>();
  for (const raw of urls) {
    const source = parseIcsSource(raw);
    const url = normalizeIcsUrl(source.url);
    let mine: EventRow[];
    try {
      mine = await readIcs(feed, url, window, at);
      if (source.label) lastGood.set(`${feed}|${source.label}`, mine);
    } catch (error) {
      // A named calendar that cannot be read keeps what it last gave; an unnamed one fails the sync, as it always did.
      const kept = source.label ? lastGood.get(`${feed}|${source.label}`) : undefined;
      if (!kept) throw error;
      mine = kept;
    }
    if (source.label) for (const row of mine) named.set(row.id, { calendar: source.label, tone: source.tone });
    rows.push(...mine);
  }
  for (const [id] of marks) if (id.startsWith(`${feed}:`)) marks.delete(id);
  for (const [id, mark] of named) marks.set(id, mark);
  return rows;
}

async function readIcs(feed: CalendarFeedId, url: string, window: SyncWindow, at: number): Promise<EventRow[]> {
  let text: string;
  try {
    const res = await fetch(url, {
      headers: { accept: 'text/calendar, */*', 'user-agent': 'TheFortress/1.0 (+calendar)' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new IcsError(`calendar feed answered HTTP ${res.status}`);
    text = await res.text();
  } catch (error) {
    if (error instanceof IcsError) throw error;
    throw new IcsError(`calendar feed could not be reached (${(error as Error).name})`);
  }
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new IcsError('calendar feed did not return iCalendar data');
  const rows = rowsFromIcs(feed, url, text, window, at);
  return SIDEARM_FEED.test(url) ? rows.map((row) => ({ ...row, title: tidySportsTitle(row.title) })) : rows;
}

/** A school's athletics calendar (Sidearm Sports, such as hailstate.com): long titles with result tags and promo text. */
const SIDEARM_FEED = /\/api\/v2\/Calendar\/subscribe/i;

/** "[W] Mississippi State University Football vs ULM- First Saturday in StarkVegas - Wear Maroon" → "MSU Football vs ULM". */
export function tidySportsTitle(title: string): string {
  const short = title
    .replace(/^\s*\[[A-Za-z]\]\s*/, '')
    .replace(/Mississippi State University/g, 'MSU')
    .replace(/\s*-\s.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return short || title;
}
