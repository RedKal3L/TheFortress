import { describe, expect, test } from 'bun:test';
import { changed, draftOf, moveLine, pageCount, pageOf, problemWith, removeLine, setLine } from '../client/src/wall/recipes/recipe-edit.ts';

describe('recipe editor list rules', () => {
  test('a line is added at the end, changed in place, or dropped when blanked', () => {
    expect(setLine(['a', 'b'], null, '  c  d ')).toEqual(['a', 'b', 'c d']);
    expect(setLine(['a', 'b'], 0, 'z')).toEqual(['z', 'b']);
    expect(setLine(['a', 'b'], 1, '   ')).toEqual(['a']);
    expect(setLine(['a'], null, '')).toEqual(['a']);
  });
  test('lines move up and down and stop at the ends; the cross drops one', () => {
    expect(moveLine(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
    expect(moveLine(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'c', 'b']);
    expect(moveLine(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(moveLine(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
    expect(removeLine(['a', 'b', 'c'], 1)).toEqual(['a', 'c']);
  });
  test('pages: at least one, and a new last line lands on the last page', () => {
    expect(pageCount(0, 5)).toBe(1);
    expect(pageCount(5, 5)).toBe(1);
    expect(pageCount(6, 5)).toBe(2);
    expect(pageOf(5, 5)).toBe(1);
  });
  test('a recipe can be saved with a name and one ingredient or step, and not before', () => {
    expect(problemWith(draftOf())).toBe('Give the recipe a name first.');
    expect(problemWith({ ...draftOf(), title: 'Soup' })).toBe('Add at least one ingredient or step.');
    expect(problemWith({ ...draftOf(), title: 'Soup', steps: ['Boil.'] })).toBeNull();
  });
  test('changed is false for an untouched draft and true after a line moves', () => {
    const start = draftOf({ title: 'Soup', ingredients: ['a', 'b'], steps: [] });
    expect(changed(start, draftOf({ title: 'Soup', ingredients: ['a', 'b'], steps: [] }))).toBe(false);
    expect(changed(start, { ...start, ingredients: moveLine(start.ingredients, 0, 1) })).toBe(true);
  });
});
