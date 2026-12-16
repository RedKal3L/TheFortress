/**
 * RECIPES (the dock's second door): the recipes in the wall's recipe folder, one
 * screen that never scrolls. Browse on the left (tags, six to a page), read on the
 * right (ingredients you can tick, steps), and put what is missing on a store's
 * shopping list in one tap. "+ Add recipe" opens the on-screen keyboard.
 *
 * Ticking an ingredient says "I have this"; it is a note for this visit only and
 * is never saved. Edit and Delete work on the note in the folder; the old note is kept in the folder's `.trash`. The recipes themselves are Markdown notes in a folder
 * (`server/modules/grocery/recipes.ts`), so Obsidian can write them too.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type Recipe, type RecipeList } from '../../api.ts';
import { WallViewBar } from '../views/WallViewBar.tsx';
import { RecipeEditor } from './RecipeEditor.tsx';
import { pageBy, RECIPE_INGREDIENT_ROWS, RECIPE_LIST_PAGE, RECIPE_STEP_LINES, stepCost, storeLabel } from './recipe-pages.ts';
import '../wall-recipes.css';

const POLL_MS = 60_000;
const cap = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export function WallRecipes({ onHome }: { onHome: () => void }) {
  const [data, setData] = useState<RecipeList | null>(null);
  const [failed, setFailed] = useState(false);
  const [tag, setTag] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [done, setDone] = useState<ReadonlySet<number>>(new Set());
  const [ingPage, setIngPage] = useState(0);
  const [stepPage, setStepPage] = useState(0);
  const [stores, setStores] = useState<string[]>([]);
  const [store, setStore] = useState(0);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [sure, setSure] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api.panelRecipes().then((next) => { setData(next); setFailed(false); }).catch(() => setFailed(true));
  }, []);
  // The folder is read again every minute, so a note synced from Obsidian shows without a tap.
  useEffect(() => {
    load();
    const id = setInterval(load, POLL_MS);
    return () => clearInterval(id);
  }, [load]);
  useEffect(() => {
    api.panelShopping().then((s) => setStores(s.lists.map((l) => l.name))).catch(() => setStores([]));
  }, []);

  const everything = data?.recipes ?? [];
  const shown = useMemo(() => everything.filter((r) => !tag || r.tags.includes(tag)), [everything, tag]);
  const pages = Math.max(1, Math.ceil(shown.length / RECIPE_LIST_PAGE));
  const pageNow = Math.min(page, pages - 1);
  const rows = shown.slice(pageNow * RECIPE_LIST_PAGE, (pageNow + 1) * RECIPE_LIST_PAGE);
  const shownId = pickedId && everything.some((r) => r.id === pickedId) ? pickedId : everything[0]?.id ?? null;

  useEffect(() => {
    if (!shownId) { setRecipe(null); return; }
    let live = true;
    api.panelRecipe(shownId)
      .then((r) => { if (live) { setRecipe(r); setDone(new Set()); setIngPage(0); setStepPage(0); } })
      .catch(() => { if (live) setRecipe(null); });
    return () => { live = false; };
  }, [shownId]);

  // "Delete" asks once more; it forgets the question after a few seconds or when another recipe is chosen.
  useEffect(() => {
    if (!sure) return;
    const id = setTimeout(() => setSure(false), 5000);
    return () => clearTimeout(id);
  }, [sure]);
  useEffect(() => { setSure(false); }, [shownId]);

  useEffect(() => {
    if (!note) return;
    const id = setTimeout(() => setNote(''), 5000);
    return () => clearTimeout(id);
  }, [note]);

  const ingredients = useMemo(() => pageBy((recipe?.ingredients ?? []).map((text, index) => ({ text, index })), () => 1, RECIPE_INGREDIENT_ROWS), [recipe]);
  const steps = useMemo(() => pageBy((recipe?.steps ?? []).map((text, index) => ({ text, index })), (s) => stepCost(s.text), RECIPE_STEP_LINES), [recipe]);
  const ingNow = Math.min(ingPage, Math.max(0, ingredients.length - 1));
  const stepNow = Math.min(stepPage, Math.max(0, steps.length - 1));
  const missing = recipe ? recipe.ingredients.filter((_, i) => !done.has(i)) : [];
  const storeName = stores[store % Math.max(1, stores.length)] ?? null;

  const tick = (index: number) => setDone((held) => {
    const next = new Set(held);
    if (next.has(index)) next.delete(index); else next.add(index);
    return next;
  });
  const addToList = async () => {
    if (!recipe || !storeName || missing.length === 0 || busy) return;
    setBusy(true);
    try {
      const r = await api.panelRecipeToList(recipe.id, storeName, missing);
      setNote(r.added ? `Added ${r.added} to ${storeLabel(storeName)}${r.already ? ` · ${r.already} already there` : ''}` : `Already on the ${storeLabel(storeName)} list`);
    } catch {
      setNote('The list did not take that. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!recipe || busy) return;
    if (!sure) { setSure(true); return; }
    setBusy(true);
    try {
      await api.panelRecipeDelete(recipe.id);
      setSure(false);
      setPickedId(null);
      setRecipe(null);
      setNote(`Deleted “${recipe.title}”. It is kept in the folder’s .trash.`);
      load();
    } catch {
      setNote('That recipe could not be deleted. Try again in a moment.');
    } finally {
      setBusy(false);
    }
  };

  const chips = data ? ['All', ...data.tags.slice(0, 3)] : ['All'];
  return (
    <div className="wall-recipes">
      <WallViewBar door="recipes" onHome={onHome} />
      <div className="wall-view-body wall-recipes-body">
        <section className="wall-rec-list" aria-label="Recipes">
          <div className="wall-rec-chips">
            {chips.map((chip) => {
              const on = chip === 'All' ? tag === null : tag === chip;
              return <button key={chip} type="button" className="wall-rec-chip" aria-pressed={on} onClick={() => { setTag(chip === 'All' ? null : chip); setPage(0); }}>{cap(chip)}</button>;
            })}
          </div>
          {rows.map((r) => (
            <button key={r.id} type="button" className="wall-rec-row" aria-current={r.id === shownId ? 'true' : undefined} onClick={() => setPickedId(r.id)}>
              <b>{r.title}</b>
              <small>{[r.time, r.serves ? `serves ${r.serves}` : ''].filter(Boolean).join(' · ') || ' '}</small>
            </button>
          ))}
          {data && everything.length === 0 ? (
            <p className="wall-rec-empty">No recipes yet. Tap “Add recipe”, or put notes in the recipe folder.</p>
          ) : data && shown.length === 0 ? (
            <p className="wall-rec-empty">Nothing is tagged “{tag}”.</p>
          ) : null}
          {failed && !data ? <p className="wall-rec-empty">The recipes are not answering.</p> : null}
          <div className="wall-rec-foot">
            <button type="button" className="wall-rec-pager" aria-label="Previous page" disabled={pageNow === 0} onClick={() => setPage(pageNow - 1)}>‹</button>
            <span>{pages > 1 ? `Page ${pageNow + 1} of ${pages}` : `${shown.length} ${shown.length === 1 ? 'recipe' : 'recipes'}`}</span>
            <button type="button" className="wall-rec-pager" aria-label="Next page" disabled={pageNow >= pages - 1} onClick={() => setPage(pageNow + 1)}>›</button>
            <button type="button" className="wall-rec-add" onClick={() => setAdding(true)}><span aria-hidden="true">+</span> Add recipe</button>
          </div>
        </section>

        <section className="wall-rec-detail" aria-label={recipe?.title ?? 'Recipe'}>
          {recipe ? (
            <>
              <div className="wall-rec-head">
                <h2>{recipe.title}</h2>
                <span>{[recipe.time, recipe.serves ? `serves ${recipe.serves}` : ''].filter(Boolean).join(' · ')}</span>
              </div>
              <div className="wall-rec-cols">
                <div className="wall-rec-col">
                  <div className="wall-rec-colhead">
                    <h3>INGREDIENTS <em>tap what you have</em></h3>
                    {ingredients.length > 1 ? (
                      <button type="button" className="wall-rec-more" onClick={() => setIngPage((ingNow + 1) % ingredients.length)}>{ingNow + 1} / {ingredients.length} ›</button>
                    ) : null}
                  </div>
                  <ul className="wall-rec-ing">
                    {(ingredients[ingNow] ?? []).map(({ text, index }) => (
                      <li key={index}>
                        <button type="button" aria-pressed={done.has(index)} onClick={() => tick(index)}>
                          <i aria-hidden="true">{done.has(index) ? '✓' : ''}</i>
                          <span>{text}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="wall-rec-col">
                  <div className="wall-rec-colhead">
                    <h3>STEPS</h3>
                    {steps.length > 1 ? (
                      <button type="button" className="wall-rec-more" onClick={() => setStepPage((stepNow + 1) % steps.length)}>{stepNow + 1} / {steps.length} ›</button>
                    ) : null}
                  </div>
                  <ol className="wall-rec-steps">
                    {(steps[stepNow] ?? []).map(({ text, index }) => <li key={index} value={index + 1}>{text}</li>)}
                  </ol>
                </div>
              </div>
              <div className="wall-rec-act">
                <button type="button" className="wall-rec-go" disabled={!storeName || missing.length === 0 || busy} aria-busy={busy} onClick={() => { void addToList(); }}>
                  {!storeName ? 'No shopping lists yet' : `Add ${missing.length === recipe.ingredients.length ? 'all' : 'what’s missing'} to ${storeLabel(storeName)}`}
                </button>
                {stores.length > 1 ? (
                  <button type="button" className="wall-rec-store" onClick={() => setStore((store + 1) % stores.length)}>Store: {storeName ? storeLabel(storeName) : ''} ›</button>
                ) : null}
                <span className="wall-rec-manage">
                  <button type="button" className="wall-rec-edit" disabled={busy || !data?.writable} onClick={() => setEditing(true)}>Edit</button>
                  <button type="button" className="wall-rec-edit wall-rec-del" aria-pressed={sure} disabled={busy || !data?.writable} onClick={() => { void remove(); }}>{sure ? 'Really?' : 'Delete'}</button>
                </span>
                {note ? <p className="wall-rec-note" role="status">{note}</p> : null}
              </div>
            </>
          ) : (
            <>
              <p className="wall-rec-empty">{everything.length ? 'Choose a recipe.' : 'Your recipes show here.'}</p>
              {note ? <p className="wall-rec-note" role="status">{note}</p> : null}
            </>
          )}
        </section>
      </div>
      {editing && recipe ? (
        <RecipeEditor
          initial={recipe}
          onCancel={() => setEditing(false)}
          onSaved={(id) => { setEditing(false); setPickedId(id); setRecipe(null); load(); setNote('Saved. The old version is kept in the folder’s .trash.'); }}
        />
      ) : null}
      {adding ? (
        <RecipeEditor
          onCancel={() => setAdding(false)}
          onSaved={(id) => { setAdding(false); setTag(null); setPage(0); setPickedId(id); load(); }}
        />
      ) : null}
    </div>
  );
}
