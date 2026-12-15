import { describe, expect, test } from 'bun:test';
import { pageBy, stepCost, stepLines, storeLabel, RECIPE_STEP_LINES } from '../client/src/wall/recipes/recipe-pages.ts';

describe('recipe paging', () => {
  test('pages stay within the budget and never drop an item', () => {
    const items = Array.from({ length: 19 }, (_, i) => i);
    const pages = pageBy(items, () => 1, 8);
    expect(pages.map((p) => p.length)).toEqual([8, 8, 3]);
    expect(pages.flat()).toEqual(items);
  });
  test('long steps take more of a page, and one step too long for a page still gets its own', () => {
    const steps = ['a'.repeat(120), 'b'.repeat(120), 'c'.repeat(300), 'd'.repeat(2000)];
    const pages = pageBy(steps, (s) => stepCost(s), RECIPE_STEP_LINES);
    expect(pages.flat()).toEqual(steps);
    expect(pages[pages.length - 1]).toEqual(['d'.repeat(2000)]);
    expect(stepLines('short')).toBe(1);
    expect(stepLines('x'.repeat(101))).toBe(3);
  });
  test('many short steps page by their gaps too: ten one-line steps are two pages, not one', () => {
    const steps = Array.from({ length: 10 }, (_, i) => `step ${i + 1}`);
    expect(pageBy(steps, stepCost, RECIPE_STEP_LINES).map((p) => p.length)).toEqual([8, 2]);
  });
  test('nothing makes no pages; the store label drops "Shopping List"', () => {
    expect(pageBy([], () => 1, 8)).toEqual([]);
    expect(storeLabel('Kroger Shopping List')).toBe('Kroger');
    expect(storeLabel('Aldi')).toBe('Aldi');
  });
});
