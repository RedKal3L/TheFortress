import { useCallback, useEffect, useState } from 'react';
import { api, type RecipeSummary } from '../api.ts';
import { Masthead } from '../ui.tsx';
import { NEW_RECIPE_TEXT, recipeToText, textToRecipe } from './recipes-edit/recipe-text.ts';

type Open = { id: string | null; text: string; tags: string[] };

/**
 * The phone's recipe editor: the whole recipe as one block of text, on the phone's own keyboard, so a long
 * recipe can be typed or pasted at once. It writes through the same wall routes as the wall's editor
 * (home network only; the old note is kept in the recipe folder's `.trash`).
 */
export function RecipesEdit() {
  const [list, setList] = useState<RecipeSummary[] | null>(null);
  const [writable, setWritable] = useState(true);
  const [open, setOpen] = useState<Open | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.panelRecipes().then((r) => { setList(r.recipes); setWritable(r.writable); }).catch(() => { setList([]); setNote('The recipes could not be read. Are you on the home network?'); });
  }, []);
  useEffect(load, [load]);

  const pick = async (id: string) => {
    setNote('');
    try {
      const r = await api.panelRecipe(id);
      setOpen({ id, text: recipeToText(r), tags: r.tags });
    } catch { setNote('That recipe could not be opened.'); }
  };

  const save = async () => {
    if (!open || busy) return;
    const r = textToRecipe(open.text);
    if (!r.title) { setNote('The first line should be “# Name of the recipe”.'); return; }
    if (!r.ingredients.length && !r.steps.length) { setNote('Add at least one ingredient or step.'); return; }
    setBusy(true);
    try {
      const body = { title: r.title, serves: r.serves, time: r.time, ingredients: r.ingredients, steps: r.steps };
      if (open.id) await api.panelRecipeUpdate(open.id, { ...body, tags: r.tags.length ? r.tags : open.tags });
      else await api.panelRecipeAdd(body);
      setNote(`Saved “${r.title}”. ${open.id ? 'The old version is kept in the folder’s .trash.' : ''}`.trim());
      setOpen(null);
      load();
    } catch (err) {
      setNote(err instanceof Error && err.message ? err.message : 'The recipe was not saved. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const parsed = open ? textToRecipe(open.text) : null;
  return (
    <section className="recipes-edit" aria-label="Edit recipes">
      <Masthead title="Recipes" sub="Edit on your phone" />
      {note ? <p role="status" className="recipes-edit-note">{note}</p> : null}
      {open && parsed ? (
        <>
          <p className="recipes-edit-help">First line “# Name”, then <b>serves:</b> and <b>time:</b>, then <b>## Ingredients</b> and <b>## Steps</b> with one line each. Pasted text works too.</p>
          <textarea
            className="recipes-edit-box"
            aria-label="The recipe"
            value={open.text}
            rows={22}
            spellCheck
            onChange={(event) => setOpen({ ...open, text: event.target.value })}
          />
          <p className="recipes-edit-count">{parsed.ingredients.length} ingredients · {parsed.steps.length} steps</p>
          <div className="recipes-edit-actions">
            <button type="button" className="cta" disabled={busy} onClick={() => { void save(); }}>{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" className="cta quiet" disabled={busy} onClick={() => { setOpen(null); setNote(''); }}>Cancel</button>
          </div>
        </>
      ) : (
        <>
          {writable ? <button type="button" className="cta" onClick={() => { setNote(''); setOpen({ id: null, text: NEW_RECIPE_TEXT, tags: [] }); }}>New recipe</button> : <p className="recipes-edit-note">The recipe folder cannot be written to.</p>}
          <ul className="recipes-edit-list">
            {(list ?? []).map((r) => (
              <li key={r.id}><button type="button" className="recipes-edit-pick" onClick={() => { void pick(r.id); }}>{r.title}</button></li>
            ))}
          </ul>
          {list === null ? <p className="recipes-edit-note">Reading the recipes…</p> : null}
        </>
      )}
    </section>
  );
}
