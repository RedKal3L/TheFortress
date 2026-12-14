/**
 * RECIPES on the kitchen wall. The recipes are plain Markdown files in one
 * folder, so there is nothing to export or restore and nothing to type twice:
 * a note written in Obsidian (copied into this folder by livesync-bridge, or by
 * hand) shows on the wall, and a recipe typed on the wall is written back as a
 * note the same way.
 *
 * The folder is `BURROW_RECIPES_DIR`, else `var/recipes` beside the database.
 *
 * A recipe file reads like this; the reader is forgiving about the rest:
 *
 *     # Chicken Tortilla Soup
 *
 *     serves: 6
 *     time: 45 min
 *     tags: dinner, soup
 *
 *     ## Ingredients
 *     - 2 lb chicken breast
 *     - 1 onion, diced
 *
 *     ## Steps
 *     1. Soften the onion.
 *     2. Add the rest and simmer.
 *
 * Routes (the wall's networks only, `BURROW_WALL_NETS`, like the shopping routes):
 *   GET  /recipes                    the recipes, without their text
 *   GET  /recipes/:id                one recipe
 *   POST /recipes                    { title, ingredients: [..], steps: [..], serves?, time?, tags? }   write a new note
 *   POST /recipes/:id/update         the same body as a new recipe; rewrites that note
 *   POST /recipes/:id/delete         moves that note into the folder's `.trash`
 *   POST /recipes/:id/to-list        { list, items?: [..] }   put ingredients on a shopping list
 *
 * Editing and deleting never destroy anything: the old note is first copied (edit)
 * or moved (delete) into `.trash` inside the recipe folder, which the reader skips.
 */

import { accessSync, constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { audit } from '../../audit.ts';
import { badRequest, HttpError, json, notFound } from '../../lib/http.ts';
import { inNets, wallNets } from '../../lib/nets.ts';
import type { PanelApiCtx } from '../../module.ts';
import { addShoppingItem, PANEL_ACTOR } from './shopping.ts';

export type Recipe = {
  id: string;
  title: string;
  serves: string;
  time: string;
  tags: string[];
  ingredients: string[];
  steps: string[];
};
export type RecipeSummary = Pick<Recipe, 'id' | 'title' | 'serves' | 'time' | 'tags'>;

const MAX_FILES = 500;
const MAX_DEPTH = 3;
const MAX_BYTES = 100_000;
const MAX_INGREDIENTS = 60;
const MAX_STEPS = 40;
const MAX_LINE = 400;
const MAX_TITLE = 80;

export function recipesDir(env: NodeJS.ProcessEnv = process.env): string {
  const set = env.BURROW_RECIPES_DIR?.trim();
  if (set) return set;
  const varDir = env.BURROW_DB ? dirname(env.BURROW_DB) : join(import.meta.dir, '..', '..', '..', 'var');
  return join(varDir, 'recipes');
}

// ── reading one note ─────────────────────────────────────────────────────────

/** Markdown noise out of one line: emphasis, links, wiki-links, code ticks. */
function plain(line: string): string {
  return line
    .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LINE);
}

const BULLET = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/;
const KEY = /^([A-Za-z][A-Za-z _-]{0,20}):\s*(.*)$/;
const INGREDIENTS = /ingredient/i;
const STEPS = /^(steps?|directions?|instructions?|method|preparation|procedure)\b/i;

function metaKey(key: string): 'serves' | 'time' | 'tags' | 'title' | null {
  const k = key.toLowerCase().replace(/[\s_-]+/g, '');
  if (['serves', 'servings', 'yield', 'makes'].includes(k)) return 'serves';
  if (['time', 'totaltime', 'preptime', 'cooktime'].includes(k)) return 'time';
  if (['tags', 'tag', 'category', 'categories'].includes(k)) return 'tags';
  if (k === 'title') return 'title';
  return null;
}

function tagList(value: string): string[] {
  return value
    .replace(/^\[|\]$/g, '')
    .split(/[,;]/)
    .map((t) => t.trim().replace(/^#/, '').toLowerCase())
    .filter((t) => t && t.length <= 24);
}

/** Read one note as a recipe, or null when it holds nothing to cook from. */
export function parseRecipe(text: string, fallbackTitle: string): Omit<Recipe, 'id'> | null {
  const lines = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  const meta: { serves: string; time: string; tags: string[]; title: string } = { serves: '', time: '', tags: [], title: '' };
  let i = 0;

  // Front matter between two --- lines: `key: value`, and `- item` lines under a key.
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, n) => n > 0 && l.trim() === '---');
    if (end > 0) {
      let current: ReturnType<typeof metaKey> = null;
      for (const raw of lines.slice(1, end)) {
        const kv = KEY.exec(raw);
        if (kv) {
          current = metaKey(kv[1]!);
          const value = kv[2]!.trim();
          if (current === 'tags') meta.tags.push(...tagList(value));
          else if (current) meta[current] = plain(value);
        } else if (current === 'tags' && /^\s*-\s+/.test(raw)) {
          meta.tags.push(...tagList(raw.replace(/^\s*-\s+/, '')));
        }
      }
      i = end + 1;
    }
  }

  let title = meta.title;
  const ingredients: string[] = [];
  const steps: string[] = [];
  const other: string[] = [];
  let section: 'ingredients' | 'steps' | 'other' | null = null;

  for (; i < lines.length; i++) {
    const raw = lines[i]!;
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(raw);
    if (heading) {
      const level = heading[1]!.length;
      const name = plain(heading[2]!).replace(/:$/, '');
      if (level === 1 && !title) { title = name; continue; }
      if (INGREDIENTS.test(name)) { section = 'ingredients'; continue; }
      if (STEPS.test(name)) { section = 'steps'; continue; }
      if (level <= 2) { section = 'other'; continue; }
      continue; // a sub-heading ("For the sauce") stays inside its section
    }
    const trimmed = raw.trim();
    if (!trimmed) continue;

    if (section === null) {
      // Before the first section: `serves: 6` style lines, a tag line, then free text.
      const kv = KEY.exec(trimmed);
      const key = kv ? metaKey(kv[1]!) : null;
      if (kv && key === 'tags') { meta.tags.push(...tagList(kv[2]!)); continue; }
      if (kv && (key === 'serves' || key === 'time')) { meta[key] = plain(kv[2]!); continue; }
      if (/^(#[\w-]+\s*)+$/.test(trimmed)) { meta.tags.push(...tagList(trimmed.replace(/\s+/g, ','))); continue; }
      other.push(trimmed);
      continue;
    }
    const item = plain(raw.replace(BULLET, ''));
    if (!item || /^---+$/.test(item)) continue;
    if (section === 'ingredients') ingredients.push(item);
    else if (section === 'steps') steps.push(item);
  }

  // A note with no headings at all is still a recipe if it has lines: show them as the steps.
  if (!ingredients.length && !steps.length) {
    const body = other.map((l) => plain(l.replace(BULLET, ''))).filter(Boolean);
    if (body.length < 2) return null;
    steps.push(...body);
  }
  return {
    title: (title || fallbackTitle).slice(0, MAX_TITLE),
    serves: meta.serves.slice(0, 40),
    time: meta.time.slice(0, 40),
    tags: [...new Set(meta.tags)].slice(0, 8),
    ingredients: ingredients.slice(0, MAX_INGREDIENTS),
    steps: steps.slice(0, MAX_STEPS),
  };
}

// ── the folder ───────────────────────────────────────────────────────────────

type Cached = { mtime: number; size: number; recipe: Omit<Recipe, 'id'> | null };
const cache = new Map<string, Cached>();

const slug = (text: string): string => text.toLowerCase().replace(/\.md$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'recipe';

function walk(dir: string, depth: number, out: string[]): void {
  let entries: string[];
  try { entries = readdirSync(dir).sort(); } catch { return; }
  for (const name of entries) {
    if (out.length >= MAX_FILES) return;
    if (name.startsWith('.') || name === 'node_modules') continue; // .obsidian, .trash, .git
    const path = join(dir, name);
    let stat;
    try { stat = statSync(path); } catch { continue; }
    if (stat.isDirectory()) { if (depth < MAX_DEPTH) walk(path, depth + 1, out); }
    else if (stat.isFile() && name.toLowerCase().endsWith('.md')) out.push(path);
  }
}

/** Every recipe in the folder with the note it came from. Notes are read again only when they change. */
function scan(dir: string): { recipe: Recipe; path: string }[] {
  const files: string[] = [];
  if (existsSync(dir)) walk(dir, 0, files);
  const seen = new Set<string>();
  const ids = new Set<string>();
  const recipes: { recipe: Recipe; path: string }[] = [];
  for (const path of files) {
    seen.add(path);
    let stat;
    try { stat = statSync(path); } catch { continue; }
    if (stat.size > MAX_BYTES) continue;
    let held = cache.get(path);
    if (!held || held.mtime !== stat.mtimeMs || held.size !== stat.size) {
      let text = '';
      try { text = readFileSync(path, 'utf8'); } catch { continue; }
      const base = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
      held = { mtime: stat.mtimeMs, size: stat.size, recipe: parseRecipe(text, base) };
      cache.set(path, held);
    }
    if (!held.recipe) continue;
    let id = slug(relative(dir, path));
    for (let n = 2; ids.has(id); n++) id = `${slug(relative(dir, path))}-${n}`;
    ids.add(id);
    recipes.push({ recipe: { id, ...held.recipe }, path });
  }
  for (const path of [...cache.keys()]) if (!seen.has(path)) cache.delete(path);
  return recipes.sort((a, b) => a.recipe.title.localeCompare(b.recipe.title));
}

/** Every recipe in the folder, by title. */
export function loadRecipes(dir = recipesDir()): Recipe[] {
  return scan(dir).map((entry) => entry.recipe);
}

const summary = ({ id, title, serves, time, tags }: Recipe): RecipeSummary => ({ id, title, serves, time, tags });

function writable(dir: string): boolean {
  try { accessSync(existsSync(dir) ? dir : dirname(dir), constants.W_OK); return true; } catch { return false; }
}

// ── writing one note ─────────────────────────────────────────────────────────

/** Lines from an array or from text, one per line, cleaned, each of a size the wall can show. */
function lines(value: unknown, what: string, max: number): string[] {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/\r?\n/) : value === undefined ? [] : null;
  if (!raw) throw badRequest(`${what} must be a list of lines`);
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') throw badRequest(`${what} must be a list of lines`);
    // Never let a typed line turn into Markdown structure: no leading # > - * +.
    const line = entry.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[#>*+-]+\s*/, '');
    if (!line) continue;
    if (line.length > MAX_LINE) throw badRequest(`a line of ${what} is too long`);
    out.push(line);
  }
  if (out.length > max) throw badRequest(`too many lines of ${what}`);
  return out;
}

export function renderRecipe(r: Pick<Recipe, 'title' | 'serves' | 'time' | 'tags' | 'ingredients' | 'steps'>): string {
  const head = [`# ${r.title}`, ''];
  if (r.serves) head.push(`serves: ${r.serves}`);
  if (r.time) head.push(`time: ${r.time}`);
  if (r.tags.length) head.push(`tags: ${r.tags.join(', ')}`);
  if (head.length > 2) head.push('');
  const out = [...head, '## Ingredients', '', ...r.ingredients.map((l) => `- ${l}`), '', '## Steps', '', ...r.steps.map((l, n) => `${n + 1}. ${l}`), ''];
  return out.join('\n');
}

/** A file name Obsidian and the QNAP both accept, from the title. */
function fileName(title: string): string {
  return title.replace(/[\\/:*?"<>|#^[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE) || 'Recipe';
}

function textField(value: unknown, what: string, max: number): string {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string') throw badRequest(`${what} must be text`);
  const text = value.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (text.length > max) throw badRequest(`${what} is too long`);
  return text;
}

function bodyOf(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw badRequest('a JSON object is required');
  return value as Record<string, unknown>;
}

type RecipeInput = Pick<Recipe, 'title' | 'serves' | 'time' | 'tags' | 'ingredients' | 'steps'>;

function readInput(value: unknown): RecipeInput {
  const input = bodyOf(value);
  const title = textField(input.title, 'title', MAX_TITLE);
  if (!title) throw badRequest('title is required');
  const ingredients = lines(input.ingredients, 'ingredients', MAX_INGREDIENTS);
  const steps = lines(input.steps, 'steps', MAX_STEPS);
  if (!ingredients.length && !steps.length) throw badRequest('a recipe needs ingredients or steps');
  const tags = Array.isArray(input.tags) ? tagList(input.tags.filter((t): t is string => typeof t === 'string').join(',')) : tagList(textField(input.tags, 'tags', 120));
  return { title, serves: textField(input.serves, 'serves', 40), time: textField(input.time, 'time', 40), tags, ingredients, steps };
}

/** A place in `.trash` for the note, named so nothing in there is ever overwritten. */
function trashPath(dir: string, path: string, why: string): string {
  const trash = join(dir, '.trash');
  mkdirSync(trash, { recursive: true });
  const base = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');
  let target = join(trash, `${base} (${why} ${stamp}).md`);
  for (let n = 2; existsSync(target); n++) target = join(trash, `${base} (${why} ${stamp} ${n}).md`);
  return target;
}

/** The recipe routes, or null when the path is not one of them. */
export async function recipesPanelApi(ctx: PanelApiCtx): Promise<Response | null> {
  if (!ctx.subPath.startsWith('/recipes')) return null;
  // Login-free like the rest of the wall, so only the wall's own networks (the house LAN) may use it.
  if (!inNets(ctx.ip, wallNets() ?? '127.0.0.1,::1')) throw notFound();
  const dir = recipesDir();

  if (ctx.method === 'GET' && ctx.subPath === '/recipes') {
    const recipes = loadRecipes(dir);
    const counts = new Map<string, number>();
    for (const r of recipes) for (const t of r.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    const tags = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
    return json({ recipes: recipes.map(summary), tags, writable: writable(dir) });
  }

  const one = /^\/recipes\/([^/]+)$/.exec(ctx.subPath);
  if (ctx.method === 'GET' && one) {
    const found = loadRecipes(dir).find((r) => r.id === decodeURIComponent(one[1]!));
    if (!found) throw notFound('no such recipe');
    return json(found);
  }

  if (ctx.method === 'POST' && ctx.subPath === '/recipes') {
    const recipe = readInput(await ctx.body());
    const text = renderRecipe(recipe);
    try {
      mkdirSync(dir, { recursive: true });
      const base = fileName(recipe.title);
      let path = join(dir, `${base}.md`);
      for (let n = 2; existsSync(path); n++) path = join(dir, `${base} ${n}.md`);
      writeFileSync(path, text, { flag: 'wx' });
    } catch {
      throw new HttpError(503, 'The recipe folder cannot be written to. Ask a parent to check it.');
    }
    const id = loadRecipes(dir).find((r) => r.title === recipe.title)?.id ?? slug(recipe.title);
    audit(ctx.db, PANEL_ACTOR, 'grocery.recipe.add', id, { ingredients: recipe.ingredients.length, steps: recipe.steps.length });
    return json({ id });
  }

  const change = /^\/recipes\/([^/]+)\/(update|delete)$/.exec(ctx.subPath);
  if (ctx.method === 'POST' && change) {
    const wanted = decodeURIComponent(change[1]!);
    const found = scan(dir).find((entry) => entry.recipe.id === wanted);
    if (!found) throw notFound('no such recipe');
    try {
      if (change[2] === 'delete') {
        await ctx.body({ optional: true });
        renameSync(found.path, trashPath(dir, found.path, 'deleted'));
        audit(ctx.db, PANEL_ACTOR, 'grocery.recipe.delete', wanted, { title: found.recipe.title });
        return json({ deleted: true });
      }
      const recipe = readInput(await ctx.body());
      // Keep the old note: the wall rewrites only what it shows, so anything else in it (photos, notes) stays in `.trash`.
      copyFileSync(found.path, trashPath(dir, found.path, 'before edit'));
      writeFileSync(found.path, renderRecipe(recipe));
      audit(ctx.db, PANEL_ACTOR, 'grocery.recipe.update', wanted, { ingredients: recipe.ingredients.length, steps: recipe.steps.length });
      return json({ id: loadRecipes(dir).find((r) => r.title === recipe.title)?.id ?? wanted });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(503, 'The recipe folder cannot be written to. Ask a parent to check it.');
    }
  }

  const toList = /^\/recipes\/([^/]+)\/to-list$/.exec(ctx.subPath);
  if (ctx.method === 'POST' && toList) {
    const found = loadRecipes(dir).find((r) => r.id === decodeURIComponent(toList[1]!));
    if (!found) throw notFound('no such recipe');
    const input = bodyOf(await ctx.body());
    const list = textField(input.list, 'list', 120);
    if (!list) throw badRequest('list is required');
    const chosen = input.items === undefined ? found.ingredients : lines(input.items, 'items', MAX_INGREDIENTS);
    const result = ctx.db.transaction(() => {
      let added = 0;
      let already = 0;
      for (const item of chosen) {
        if (addShoppingItem(ctx.db, list, item.slice(0, 120)).added) added++;
        else already++;
      }
      return { added, already };
    }).immediate();
    audit(ctx.db, PANEL_ACTOR, 'grocery.recipe.to_list', found.id, { list, added: result.added, already: result.already });
    return json(result);
  }

  return null;
}
