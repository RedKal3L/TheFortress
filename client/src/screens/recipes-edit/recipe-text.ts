/** A recipe as one block of text for the phone's edit page, and back. The same note format the recipe folder holds. */

export type RecipeFields = { title: string; serves: string; time: string; tags: string[]; ingredients: string[]; steps: string[] };

export function recipeToText(r: RecipeFields): string {
  const head = [`# ${r.title}`, ''];
  if (r.serves) head.push(`serves: ${r.serves}`);
  if (r.time) head.push(`time: ${r.time}`);
  if (r.tags.length) head.push(`tags: ${r.tags.join(', ')}`);
  if (head.length > 2) head.push('');
  return [...head, '## Ingredients', '', ...r.ingredients.map((l) => `- ${l}`), '', '## Steps', '', ...r.steps.map((l, n) => `${n + 1}. ${l}`), ''].join('\n');
}

export const NEW_RECIPE_TEXT = '# \n\nserves: \ntime: \n\n## Ingredients\n\n- \n\n## Steps\n\n1. \n';

const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+/;
const clean = (line: string): string => line.replace(BULLET, '').replace(/\s+/g, ' ').trim();

/**
 * Read the text back. Forgiving, because it is often pasted: the first `# ` line is the name; `serves:`, `time:` and
 * `tags:` lines before the lists; lines under an Ingredients heading are ingredients and under a Steps (or Method,
 * Directions, Instructions) heading are steps, each with or without a bullet or number. Blank lines are skipped.
 */
export function textToRecipe(text: string): RecipeFields {
  const out: RecipeFields = { title: '', serves: '', time: '', tags: [], ingredients: [], steps: [] };
  let part: 'head' | 'ingredients' | 'steps' = 'head';
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^#{1,6}\s*(.*)$/.exec(line);
    if (heading) {
      const name = heading[1]!.trim().replace(/:$/, '').toLowerCase();
      if (/^ingredients?$/.test(name)) { part = 'ingredients'; continue; }
      if (/^(steps?|method|directions?|instructions?|preparation)$/.test(name)) { part = 'steps'; continue; }
      if (!out.title && /^#\s/.test(line)) { out.title = heading[1]!.trim(); continue; }
      continue;
    }
    const meta = /^(serves|servings|time|tags)\s*:\s*(.*)$/i.exec(line);
    if (meta && part === 'head') {
      const key = meta[1]!.toLowerCase();
      const value = meta[2]!.trim();
      if (key === 'time') out.time = value;
      else if (key === 'tags') out.tags = value.split(',').map((t) => t.trim().replace(/^#/, '').toLowerCase()).filter(Boolean);
      else out.serves = value;
      continue;
    }
    if (part === 'head') { if (!out.title) out.title = clean(line); continue; }
    if (/^(?:[-*•]|\d+[.)])$/.test(line)) continue; // a bullet with nothing after it
    const item = clean(line);
    if (item) out[part].push(item);
  }
  return out;
}
