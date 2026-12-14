/**
 * The shopping lists: Apple Reminders on the wall, both ways.
 *
 * Apple gives a server no way to read iCloud Reminders, so a Shortcut on an
 * iPhone does the carrying. Each run it POSTs what Reminders holds right now
 * (`/shopping/sync`) and is handed back what the wall changed since: items to
 * add and items to tick off. Reminders stays the record; the wall shows a copy
 * and its own taps are applied to Reminders on the next run.
 *
 * Reminders items have no stable id a Shortcut can read, so an item is known by
 * its list and its title (case and spacing ignored).
 *
 * Routes (the kitchen wall's networks only, `BURROW_WALL_NETS`):
 *   GET  /shopping                   the lists and their items, as the wall draws them
 *   POST /shopping/items             { list, title }   add on the wall
 *   POST /shopping/items/:id/done    tick off on the wall
 *   POST /shopping/sync              { lists: [name], items: [{ list, title }] }
 *                                    → { create: [{ list, title }], complete: [{ list, title }], complete_keys: ["list::title"] }
 */

import type { DB } from '../../db.ts';
import { badRequest, json, notFound } from '../../lib/http.ts';
import { now, rid } from '../../lib/ids.ts';
import { inNets, wallNets } from '../../lib/nets.ts';
import { audit } from '../../audit.ts';
import type { Actor } from '../../auth.ts';
import type { PanelApiCtx } from '../../module.ts';

export type ShoppingItem = { id: string; title: string; pending: boolean };
export type ShoppingList = { name: string; items: ShoppingItem[] };
export type ShoppingBlock = { lists: ShoppingList[] };
export type SyncActions = {
  create: { list: string; title: string }[];
  complete: { list: string; title: string }[];
  /** `"<list>::<title>"` for each item to tick in Reminders: a Shortcut can test a list for one text. */
  complete_keys: string[];
};

const MAX_LISTS = 30;
const MAX_ITEMS = 2000;
const MAX_TITLE = 120;

export const PANEL_ACTOR = { kind: 'agent', id: 'panel', name: 'Kitchen panel', scopes: [] } as const satisfies Actor;

export const normTitle = (title: string): string => title.toLowerCase().trim().replace(/\s+/g, ' ');
export const clean = (value: unknown, what: string): string => {
  if (typeof value !== 'string') throw badRequest(`${what} is required`);
  const text = value.trim().replace(/\s+/g, ' ');
  if (!text) throw badRequest(`${what} is required`);
  if (text.length > MAX_TITLE) throw badRequest(`${what} is too long`);
  return text;
};

/** The lists and their wall-visible items, in the order the Shortcut sent the lists. */
export function shoppingBlock(db: DB): ShoppingBlock {
  const lists = db.query<{ name: string }, []>('SELECT name FROM shopping_lists ORDER BY position, name').all();
  const items = db
    .query<{ id: string; list_name: string; title: string; sync: string }, []>(
      `SELECT id, list_name, title, sync FROM shopping_items
        WHERE sync <> 'complete' ORDER BY position, created_at, id`,
    )
    .all();
  return {
    lists: lists.map(({ name }) => ({
      name,
      items: items
        .filter((item) => item.list_name === name)
        .map((item) => ({ id: item.id, title: item.title, pending: item.sync === 'create' })),
    })),
  };
}

/** True once a Shortcut has ever sent a list: before that the wall says how to connect Reminders. */
export function shoppingConnected(db: DB): boolean {
  return db.query<{ one: number }, []>('SELECT 1 AS one FROM shopping_lists LIMIT 1').get() !== null;
}

type Snapshot = { lists: string[]; items: { list: string; title: string }[] };

/** Shortcuts is loose about JSON: a list may arrive as an array or as lines of text, a key may be capitalised. */
const asArray = (value: unknown): unknown[] | null => {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return null;
};
const pick = (obj: Record<string, unknown>, keys: string[]): unknown => {
  const lower = new Map(Object.entries(obj).map(([k, v]) => [k.toLowerCase().replace(/[\s_-]/g, ''), v]));
  for (const key of keys) if (lower.has(key)) return lower.get(key);
  return undefined;
};

export function readSnapshot(input: Record<string, unknown>): Snapshot {
  const rawLists = asArray(pick(input, ['lists', 'list', 'listnames']));
  const rawItems = asArray(pick(input, ['items', 'reminders', 'item'])) ?? [];
  if (!rawLists) throw badRequest('lists is required (an array of list names)');
  if (rawLists.length === 0) {
    // A run that found no lists is a broken Shortcut, not an empty house: never wipe the wall for it.
    throw badRequest('no lists were sent');
  }
  if (rawLists.length > MAX_LISTS || rawItems.length > MAX_ITEMS) throw badRequest('too much was sent');
  const lists: string[] = [];
  for (const raw of rawLists) {
    const name = clean(raw && typeof raw === 'object' ? pick(raw as Record<string, unknown>, ['name', 'list', 'title']) : raw, 'list name');
    if (!lists.includes(name)) lists.push(name);
  }
  const items = rawItems.map((raw: unknown) => {
    if (typeof raw === 'string' && raw.trim().startsWith('{')) {
      // A Shortcut turns a Dictionary into a line of JSON text when it joins them.
      try {
        raw = JSON.parse(raw);
      } catch {
        throw badRequest('an item looked like JSON but could not be read');
      }
    }
    if (typeof raw === 'string') {
      // "List: title" or "List::title"
      const m = raw.match(/^(.*?)\s*(?:::|:)\s*(.+)$/);
      if (!m) throw badRequest('each item needs a list and a title');
      return { list: clean(m[1], 'item list'), title: clean(m[2], 'item title') };
    }
    if (!raw || typeof raw !== 'object') throw badRequest('each item needs a list and a title');
    const obj = raw as Record<string, unknown>;
    return {
      list: clean(pick(obj, ['list', 'listname', 'reminderlist']), 'item list'),
      title: clean(pick(obj, ['title', 'name', 'item', 'reminder']), 'item title'),
    };
  });
  for (const item of items) if (!lists.includes(item.list)) throw badRequest(`item list "${item.list}" is not in lists`);
  return { lists, items };
}

/**
 * Apply one Shortcut run: replace the lists, bring the items in line with what
 * Reminders holds, and say what the wall changed that Reminders has not seen.
 */
export function syncShopping(db: DB, snapshot: Snapshot, at = now()): SyncActions {
  return db.transaction(() => {
    snapshot.lists.forEach((name, position) => {
      db.query(
        `INSERT INTO shopping_lists (name, position, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET position = excluded.position, updated_at = excluded.updated_at`,
      ).run(name, position, at);
    });
    // A list gone from Reminders takes its items with it (ON DELETE CASCADE).
    const keep = snapshot.lists.map(() => '?').join(',');
    db.query(`DELETE FROM shopping_lists WHERE name NOT IN (${keep})`).run(...snapshot.lists);

    const seen = new Set<string>();
    snapshot.items.forEach((raw, position) => {
      const item = { list: raw.list, title: raw.title.trim().replace(/\s+/g, ' ') };
      const norm = normTitle(item.title);
      seen.add(`${item.list}\u0000${norm}`);
      const existing = db
        .query<{ id: string; sync: string }, [string, string]>('SELECT id, sync FROM shopping_items WHERE list_name = ? AND norm_title = ?')
        .get(item.list, norm);
      if (!existing) {
        db.query(
          `INSERT INTO shopping_items (id, list_name, title, norm_title, sync, position, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'synced', ?, ?, ?)`,
        ).run(rid('shp'), item.list, item.title, norm, position, at, at);
      } else if (existing.sync === 'complete') {
        // Ticked on the wall and still open in Reminders: it stays hidden and is handed back below.
      } else {
        db.query("UPDATE shopping_items SET title = ?, sync = 'synced', position = ?, updated_at = ? WHERE id = ?").run(item.title, position, at, existing.id);
      }
    });

    const create: SyncActions['create'] = [];
    const complete: SyncActions['complete'] = [];
    const rows = db
      .query<{ id: string; list_name: string; title: string; norm_title: string; sync: string }, []>(
        'SELECT id, list_name, title, norm_title, sync FROM shopping_items ORDER BY created_at, id',
      )
      .all();
    for (const row of rows) {
      const inReminders = seen.has(`${row.list_name}\u0000${row.norm_title}`);
      if (row.sync === 'create' && !inReminders) create.push({ list: row.list_name, title: row.title });
      else if (row.sync === 'complete' && inReminders) complete.push({ list: row.list_name, title: row.title });
      else if (!inReminders) {
        // Done or deleted in Reminders (or a tick that has now landed): the wall lets it go.
        db.query('DELETE FROM shopping_items WHERE id = ?').run(row.id);
      }
    }
    return { create, complete, complete_keys: complete.map((c) => `${c.list}::${c.title}`) };
  }).immediate();
}

function body(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw badRequest('a JSON object is required');
  return value as Record<string, unknown>;
}

/**
 * Put `title` on `list` for the Shortcut to create in Reminders. One row per list and title, so
 * asking twice (or after a tick) never doubles it. Call inside a transaction.
 */
export function addShoppingItem(db: DB, list: string, title: string): { id: string; added: boolean } {
  const norm = normTitle(title);
  const at = now();
  if (!db.query('SELECT 1 FROM shopping_lists WHERE name = ?').get(list)) throw notFound('no such list');
  const existing = db
    .query<{ id: string; sync: string }, [string, string]>('SELECT id, sync FROM shopping_items WHERE list_name = ? AND norm_title = ?')
    .get(list, norm);
  if (existing) {
    // Already there (or just ticked): asking again puts it back on the list.
    if (existing.sync === 'complete') db.query("UPDATE shopping_items SET sync = 'synced', updated_at = ? WHERE id = ?").run(at, existing.id);
    return { id: existing.id, added: false };
  }
  const id = rid('shp');
  db.query("INSERT INTO shopping_items (id, list_name, title, norm_title, sync, created_at, updated_at) VALUES (?, ?, ?, ?, 'create', ?, ?)")
    .run(id, list, title, norm, at, at);
  audit(db, PANEL_ACTOR, 'grocery.shopping.add', id, { list });
  return { id, added: true };
}

/** The shopping routes, or null when the path is not one of them. */
export async function shoppingPanelApi(ctx: PanelApiCtx): Promise<Response | null> {
  if (!ctx.subPath.startsWith('/shopping')) return null;
  // Login-free like the rest of the wall, so only the wall's own networks (the house LAN) may use it.
  if (!inNets(ctx.ip, wallNets() ?? '127.0.0.1,::1')) {
    console.warn(`[shopping] ${ctx.method} ${ctx.subPath} from ${ctx.ip} refused: not on BURROW_WALL_NETS`);
    throw notFound();
  }

  if (ctx.method === 'GET' && ctx.subPath === '/shopping') return json(shoppingBlock(ctx.db));

  if (ctx.method === 'POST' && ctx.subPath === '/shopping/sync') {
    console.log(`[shopping] sync request from ${ctx.ip}`);
    let snapshot: Snapshot;
    try {
      const raw = await ctx.body<unknown>();
      try {
        snapshot = readSnapshot(body(raw));
      } catch (err) {
        // The Shortcut is the only caller; say what it sent so a bad shape can be fixed from the log.
        console.warn('[shopping] sync rejected:', err instanceof Error ? err.message : err, JSON.stringify(raw)?.slice(0, 400));
        throw err;
      }
    } catch (err) {
      if (!(err instanceof Response)) console.warn('[shopping] sync body unreadable:', err instanceof Error ? err.message : err);
      throw err;
    }
    const actions = syncShopping(ctx.db, snapshot);
    audit(ctx.db, PANEL_ACTOR, 'grocery.shopping.sync', null, {
      lists: snapshot.lists.length, items: snapshot.items.length, create: actions.create.length, complete: actions.complete.length,
    });
    console.log(`[shopping] sync ok: ${snapshot.lists.length} lists, ${snapshot.items.length} items, ${actions.create.length} to create, ${actions.complete.length} to complete`);
    return json(actions);
  }

  if (ctx.method === 'POST' && ctx.subPath === '/shopping/items') {
    const input = body(await ctx.body());
    const list = clean(input.list, 'list');
    const title = clean(input.title, 'title');
    const result = ctx.db.transaction(() => addShoppingItem(ctx.db, list, title).id).immediate();
    return json({ id: result });
  }

  const done = /^\/shopping\/items\/([^/]+)\/done$/.exec(ctx.subPath);
  if (ctx.method === 'POST' && done) {
    const id = decodeURIComponent(done[1]!);
    ctx.db.transaction(() => {
      const row = ctx.db.query<{ sync: string }, [string]>("SELECT sync FROM shopping_items WHERE id = ? AND sync <> 'complete'").get(id);
      if (!row) throw notFound('no such item');
      // Never in Reminders yet: just drop it. Otherwise hide it until the Shortcut has ticked it there.
      if (row.sync === 'create') ctx.db.query('DELETE FROM shopping_items WHERE id = ?').run(id);
      else ctx.db.query("UPDATE shopping_items SET sync = 'complete', updated_at = ? WHERE id = ?").run(now(), id);
      audit(ctx.db, PANEL_ACTOR, 'grocery.shopping.done', id, {});
    }).immediate();
    return json({ ok: true });
  }

  return null;
}
