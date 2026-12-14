import { beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { shoppingBlock, syncShopping } from '../server/modules/grocery/shopping.ts';

const sql = readFileSync(join(import.meta.dir, '../server/modules/grocery/004_shopping.sql'), 'utf8');
let db: Database;
const snap = (lists: string[], items: [string, string][]) => ({ lists, items: items.map(([list, title]) => ({ list, title })) });
const titles = (list: string) => shoppingBlock(db as never).lists.find((l) => l.name === list)?.items.map((i) => i.title);

beforeEach(() => {
  db = new Database(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(sql);
});

describe('shopping mirror of Apple Reminders', () => {
  test('mirrors Reminders in Reminders order', () => {
    syncShopping(db as never, snap(['Aldi'], [['Aldi', 'Milk'], ['Aldi', 'Eggs'], ['Aldi', 'Butter']]));
    expect(titles('Aldi')).toEqual(['Milk', 'Eggs', 'Butter']);
  });

  test('an item ticked on the wall is hidden, handed back once, then forgotten', () => {
    const s = snap(['Aldi'], [['Aldi', 'Milk']]);
    syncShopping(db as never, s);
    db.query("UPDATE shopping_items SET sync = 'complete' WHERE norm_title = 'milk'").run();
    expect(titles('Aldi')).toEqual([]);
    expect(syncShopping(db as never, s).complete_keys).toEqual(['Aldi::Milk']);
    expect(titles('Aldi')).toEqual([]);
    const after = syncShopping(db as never, snap(['Aldi'], []));
    expect(after.complete_keys).toEqual([]);
    expect(db.query('SELECT COUNT(*) AS n FROM shopping_items').get()).toEqual({ n: 0 });
  });

  test('an item added on the wall is handed back until Reminders shows it', () => {
    syncShopping(db as never, snap(['Aldi'], []));
    db.query("INSERT INTO shopping_items (id, list_name, title, norm_title, sync, created_at, updated_at) VALUES ('a','Aldi','Soap','soap','create','t','t')").run();
    expect(syncShopping(db as never, snap(['Aldi'], [])).create).toEqual([{ list: 'Aldi', title: 'Soap' }]);
    expect(syncShopping(db as never, snap(['Aldi'], [['Aldi', 'soap']])).create).toEqual([]);
    expect(titles('Aldi')).toEqual(['soap']);
  });

  test('done in Reminders disappears; a removed list takes its items; lists follow the Shortcut order', () => {
    syncShopping(db as never, snap(['Aldi', 'Kroger'], [['Aldi', 'Milk'], ['Kroger', 'Bread']]));
    syncShopping(db as never, snap(['Kroger', 'Walmart'], [['Kroger', 'Bread']]));
    expect(shoppingBlock(db as never).lists.map((l) => l.name)).toEqual(['Kroger', 'Walmart']);
    expect(titles('Kroger')).toEqual(['Bread']);
  });

  test('spacing and case never make a duplicate', () => {
    syncShopping(db as never, snap(['Aldi'], [['Aldi', 'Milk']]));
    syncShopping(db as never, snap(['Aldi'], [['Aldi', '  milk ']]));
    expect(db.query('SELECT COUNT(*) AS n FROM shopping_items').get()).toEqual({ n: 1 });
  });
});
