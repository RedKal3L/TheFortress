import { describe, expect, test } from 'bun:test';
import { recipeToText, textToRecipe } from '../client/src/screens/recipes-edit/recipe-text.ts';

const R = { title: 'Pancakes', serves: '4', time: '20 min', tags: ['breakfast'], ingredients: ['2 cups flour', '3 eggs'], steps: ['Mix.', 'Cook.'] };

describe('phone recipe text', () => {
  test('a recipe survives text and back', () => {
    expect(textToRecipe(recipeToText(R))).toEqual(R);
  });
  test('pasted text with other headings, bullets and numbers is read', () => {
    const got = textToRecipe('# Soup\n\nServings: 6\n\n## Ingredient\n* 1 onion\n• 2 carrots\n\n## Directions\n1) Chop.\nSimmer for an hour.\n');
    expect(got.title).toBe('Soup');
    expect(got.serves).toBe('6');
    expect(got.ingredients).toEqual(['1 onion', '2 carrots']);
    expect(got.steps).toEqual(['Chop.', 'Simmer for an hour.']);
  });
  test('blank items and the empty template give nothing to save', () => {
    const got = textToRecipe('# \n\nserves: \ntime: \n\n## Ingredients\n\n- \n\n## Steps\n\n1. \n');
    expect(got.title).toBe('');
    expect(got.ingredients).toEqual([]);
    expect(got.steps).toEqual([]);
  });
});
