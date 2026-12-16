/** The recipe editor's list rules, apart from the screen, so they can be tested. */

export type EditDraft = { title: string; serves: string; time: string; ingredients: string[]; steps: string[] };
export type EditField = 'title' | 'serves' | 'time' | 'ingredients' | 'steps';

/** The longest a line of each part may be (the server's limits are the same or larger). */
export const EDIT_LIMIT: Record<EditField, number> = { title: 80, serves: 40, time: 40, ingredients: 120, steps: 300 };
/** The lines of each list shown at once on the wall (no scrolling on the wall). */
export const EDIT_PER_PAGE = { ingredients: 5, steps: 5 } as const;

export const tidy = (text: string): string => text.trim().replace(/\s+/g, ' ');

/** The list with line `at` set to `text`, or one more line at the end when `at` is null. A blank line drops the line. */
export function setLine(list: readonly string[], at: number | null, text: string): string[] {
  const line = tidy(text);
  if (at === null) return line ? [...list, line] : [...list];
  if (!line) return list.filter((_, n) => n !== at);
  return list.map((old, n) => (n === at ? line : old));
}

export function removeLine(list: readonly string[], at: number): string[] {
  return list.filter((_, n) => n !== at);
}

/** Swap line `at` with its neighbour above (-1) or below (1); the list is unchanged at either end. */
export function moveLine(list: readonly string[], at: number, by: -1 | 1): string[] {
  const to = at + by;
  if (at < 0 || at >= list.length || to < 0 || to >= list.length) return [...list];
  const out = [...list];
  [out[at], out[to]] = [out[to]!, out[at]!];
  return out;
}

/** The page (from 0) a line is on, and how many pages the list has (at least one). */
export function pageOf(at: number, per: number): number {
  return Math.floor(at / per);
}
export function pageCount(length: number, per: number): number {
  return Math.max(1, Math.ceil(length / per));
}

export function draftOf(recipe?: { title: string; serves?: string; time?: string; ingredients: string[]; steps: string[] }): EditDraft {
  return {
    title: recipe?.title ?? '',
    serves: recipe?.serves ?? '',
    time: recipe?.time ?? '',
    ingredients: recipe?.ingredients ?? [],
    steps: recipe?.steps ?? [],
  };
}

export const changed = (a: EditDraft, b: EditDraft): boolean => JSON.stringify(a) !== JSON.stringify(b);

/** Why the draft cannot be saved yet, or null. */
export function problemWith(draft: EditDraft): string | null {
  if (!tidy(draft.title)) return 'Give the recipe a name first.';
  if (draft.ingredients.length === 0 && draft.steps.length === 0) return 'Add at least one ingredient or step.';
  return null;
}
