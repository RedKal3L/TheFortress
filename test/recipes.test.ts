import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRecipes, parseRecipe, renderRecipe } from '../server/modules/grocery/recipes.ts';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'recipes-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('reading a note as a recipe', () => {
  test('the shape the wall writes', () => {
    const r = parseRecipe('# Soup\n\nserves: 6\ntime: 45 min\ntags: dinner, soup\n\n## Ingredients\n\n- 2 lb chicken\n- 1 onion\n\n## Steps\n\n1. Chop.\n2. Simmer.\n', 'x');
    expect(r).toEqual({ title: 'Soup', serves: '6', time: '45 min', tags: ['dinner', 'soup'], ingredients: ['2 lb chicken', '1 onion'], steps: ['Chop.', 'Simmer.'] });
  });
  test('Obsidian front matter, checkboxes, wiki-links and sub-headings', () => {
    const note = '---\ntags:\n  - dinner\n  - Quick\nservings: 4\n---\n# Fajitas\n## Ingredients\n### For the meat\n- [ ] **1 lb** [[Chicken]] strips\n### For the rest\n* 2 peppers\n![[photo.png]]\n## Directions\n1) Slice.\n2) Cook.\n## Notes\nKids like it.\n';
    const r = parseRecipe(note, 'x')!;
    expect(r.title).toBe('Fajitas');
    expect(r.serves).toBe('4');
    expect(r.tags).toEqual(['dinner', 'quick']);
    expect(r.ingredients).toEqual(['1 lb Chicken strips', '2 peppers']);
    expect(r.steps).toEqual(['Slice.', 'Cook.']);
  });
  test('the title falls back to the file name, and a note with no headings shows its lines as steps', () => {
    expect(parseRecipe('Mix it.\nBake it.\n', 'Banana Bread')).toMatchObject({ title: 'Banana Bread', steps: ['Mix it.', 'Bake it.'], ingredients: [] });
    expect(parseRecipe('just one line', 'x')).toBeNull();
  });
  test('writing and reading agree', () => {
    const recipe = { title: 'Pancakes', serves: '4', time: '20 min', tags: ['breakfast'], ingredients: ['2 cups flour', '2 eggs'], steps: ['Mix.', 'Fry.'] };
    expect(parseRecipe(renderRecipe(recipe), 'x')).toEqual(recipe);
  });
});

describe('the folder', () => {
  test('lists notes by title, skips dot folders and non-notes, and picks up changes', () => {
    mkdirSync(join(dir, 'Dinner'));
    mkdirSync(join(dir, '.obsidian'));
    writeFileSync(join(dir, 'Dinner', 'Chili.md'), '# Chili\n## Ingredients\n- beans\n## Steps\n1. Cook.\n');
    writeFileSync(join(dir, 'Banana Bread.md'), '## Ingredients\n- bananas\n');
    writeFileSync(join(dir, '.obsidian', 'x.md'), '# Hidden\n## Ingredients\n- no\n');
    writeFileSync(join(dir, 'notes.txt'), 'not a note');
    const first = loadRecipes(dir);
    expect(first.map((r) => [r.id, r.title])).toEqual([['banana-bread', 'Banana Bread'], ['dinner-chili', 'Chili']]);
    writeFileSync(join(dir, 'Banana Bread.md'), '## Ingredients\n- bananas\n- flour\n');
    expect(loadRecipes(dir).find((r) => r.id === 'banana-bread')!.ingredients).toEqual(['bananas', 'flour']);
  });
  test('a folder that does not exist is simply empty', () => {
    expect(loadRecipes(join(dir, 'nope'))).toEqual([]);
  });
});

describe('the routes', () => {
  const shoppingSql = readFileSync(join(import.meta.dir, '../server/modules/grocery/004_shopping.sql'), 'utf8');
  const call = async (method: string, subPath: string, body?: unknown, db = new Database(':memory:')) => {
    const { recipesPanelApi } = await import('../server/modules/grocery/recipes.ts');
    process.env.BURROW_RECIPES_DIR = dir;
    process.env.BURROW_WALL_NETS = '127.0.0.1,::1,private';
    const ctx = { method, subPath, ip: '192.168.1.90', db, body: async () => body } as never;
    try { const res = await recipesPanelApi(ctx); return { status: res?.status ?? 0, data: res ? await res.json() : null }; }
    catch (err) { return { status: (err as { status?: number }).status ?? 500, data: null }; }
  };
  const shoppingDb = () => {
    const db = new Database(':memory:');
    db.run('CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, actor TEXT, action TEXT, target TEXT, meta TEXT, via TEXT)');
    db.run(shoppingSql);
    db.run("INSERT INTO shopping_lists (name, position, updated_at) VALUES ('Aldi', 0, 'now')");
    return db;
  };

  test('add writes a note the list then shows; a second add never overwrites', async () => {
    const db = shoppingDb();
    const add = { title: 'Chicken Soup', ingredients: ['2 lb chicken', '1 onion'], steps: ['Chop.', 'Simmer.'], tags: ['Dinner'] };
    const first = await call('POST', '/recipes', add, db);
    expect(first.status).toBe(200);
    await call('POST', '/recipes', add, db);
    expect(readdirSync(dir).sort()).toEqual(['Chicken Soup 2.md', 'Chicken Soup.md']);
    const list = await call('GET', '/recipes', undefined, db);
    expect(list.data.recipes).toHaveLength(2);
    expect(list.data.tags).toEqual(['dinner']);
    expect((await call('GET', `/recipes/${first.data.id}`, undefined, db)).data.ingredients).toEqual(['2 lb chicken', '1 onion']);
  });
  test('typed lines cannot become Markdown structure; empty or oversized recipes are refused', async () => {
    const db = shoppingDb();
    await call('POST', '/recipes', { title: 'Odd', ingredients: ['## sneaky', '- 2 eggs'], steps: [] }, db);
    expect(readFileSync(join(dir, 'Odd.md'), 'utf8')).toContain('- sneaky\n- 2 eggs');
    expect((await call('POST', '/recipes', { title: 'Empty', ingredients: [], steps: [] }, db)).status).toBe(400);
    expect((await call('POST', '/recipes', { title: '', ingredients: ['a'] }, db)).status).toBe(400);
    expect((await call('POST', '/recipes', { title: 'Long', ingredients: ['x'.repeat(401)] }, db)).status).toBe(400);
  });
  test('to-list puts the chosen ingredients on the shopping list once', async () => {
    const db = shoppingDb();
    writeFileSync(join(dir, 'Soup.md'), '# Soup\n## Ingredients\n- 2 lb chicken\n- 1 onion\n');
    const one = await call('POST', '/recipes/soup/to-list', { list: 'Aldi', items: ['1 onion'] }, db);
    expect(one.data).toEqual({ added: 1, already: 0 });
    const all = await call('POST', '/recipes/soup/to-list', { list: 'Aldi' }, db);
    expect(all.data).toEqual({ added: 1, already: 1 });
    expect(db.query("SELECT title FROM shopping_items WHERE sync = 'create' ORDER BY title").all().map((r: any) => r.title)).toEqual(['1 onion', '2 lb chicken']);
    expect((await call('POST', '/recipes/soup/to-list', { list: 'Nowhere' }, db)).status).toBe(404);
    expect((await call('POST', '/recipes/missing/to-list', { list: 'Aldi' }, db)).status).toBe(404);
  });
  test('update rewrites the note and keeps the old one in .trash; delete moves it there', async () => {
    const db = shoppingDb();
    const original = '# Soup\nserves: 4\n## Ingredients\n- 2 lb chicken\n## Steps\n1. Cook.\n\n## Notes\nGrandma liked it.\n';
    writeFileSync(join(dir, 'Soup.md'), original);
    const up = await call('POST', '/recipes/soup/update', { title: 'Soup', serves: '6', ingredients: ['2 lb chicken', '1 onion'], steps: ['Cook.'], tags: ['dinner'] }, db);
    expect(up.status).toBe(200);
    const now = (await call('GET', '/recipes/soup', undefined, db)).data;
    expect(now).toMatchObject({ serves: '6', ingredients: ['2 lb chicken', '1 onion'], tags: ['dinner'] });
    const kept = readdirSync(join(dir, '.trash'));
    expect(kept).toHaveLength(1);
    expect(readFileSync(join(dir, '.trash', kept[0]!), 'utf8')).toBe(original);
    expect((await call('POST', '/recipes/soup/update', { title: 'Soup', ingredients: [], steps: [] }, db)).status).toBe(400);
    expect((await call('POST', '/recipes/missing/update', { title: 'x', ingredients: ['a'] }, db)).status).toBe(404);

    expect((await call('POST', '/recipes/soup/delete', {}, db)).data).toEqual({ deleted: true });
    expect((await call('GET', '/recipes', undefined, db)).data.recipes).toEqual([]);
    expect(readdirSync(dir).filter((n) => n.endsWith('.md'))).toEqual([]);
    expect(readdirSync(join(dir, '.trash'))).toHaveLength(2);
    expect((await call('POST', '/recipes/soup/delete', {}, db)).status).toBe(404);
    const actions = db.query('SELECT action FROM audit_log ORDER BY id').all().map((r: any) => r.action);
    expect(actions).toEqual(['grocery.recipe.update', 'grocery.recipe.delete']);
  });
  test('outside the wall networks the routes do not exist', async () => {
    process.env.BURROW_WALL_NETS = '127.0.0.1,::1';
    const { recipesPanelApi } = await import('../server/modules/grocery/recipes.ts');
    process.env.BURROW_RECIPES_DIR = dir;
    const ctx = { method: 'GET', subPath: '/recipes', ip: '203.0.113.9', db: new Database(':memory:'), body: async () => ({}) } as never;
    await expect(recipesPanelApi(ctx)).rejects.toMatchObject({ status: 404 });
  });
});
