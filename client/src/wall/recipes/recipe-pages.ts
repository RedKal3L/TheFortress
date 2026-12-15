/**
 * The recipes door never scrolls (AGENTS.md § 3): what does not fit one screen is
 * paged. Pure, so it is tested on its own.
 */

/** How many ingredient rows one page of the detail holds (each row is a 64 px touch target). */
export const RECIPE_INGREDIENT_ROWS = 8;
/** How many lines of steps one page holds, at the wall's 28 px type; each step's gap counts as part of a line (STEP_GAP_LINES). */
export const RECIPE_STEP_LINES = 11;
/** The 12 px gap under every step, in lines of 37.8 px: a recipe of many short steps used to run off the page. */
export const STEP_GAP_LINES = 0.32;
/** How many recipes one page of the list holds. */
export const RECIPE_LIST_PAGE = 6;
/** About how many characters of a step fit on one line of the steps column. */
const CHARS_PER_LINE = 50;

/** Split `items` into pages whose summed `cost` stays within `budget`; a page always holds at least one item. */
export function pageBy<T>(items: readonly T[], cost: (item: T) => number, budget: number): T[][] {
  const pages: T[][] = [];
  let page: T[] = [];
  let used = 0;
  for (const item of items) {
    const c = Math.max(1, cost(item));
    if (page.length > 0 && used + c > budget) {
      pages.push(page);
      page = [];
      used = 0;
    }
    page.push(item);
    used += c;
  }
  if (page.length > 0) pages.push(page);
  return pages;
}

/** Lines a step takes: its words wrapped at the column's width, plus nothing for the gap. */
export const stepLines = (text: string): number => Math.max(1, Math.ceil(text.length / CHARS_PER_LINE));

/** What a step costs a page: its lines and the gap under it. */
export const stepCost = (text: string): number => stepLines(text) + STEP_GAP_LINES;

/** The store label on the add-to-list button: "Aldi" for "Aldi", "Kroger" for "Kroger Shopping List". */
export const storeLabel = (name: string): string => name.replace(/\s*shopping list$/i, '').trim() || name;
