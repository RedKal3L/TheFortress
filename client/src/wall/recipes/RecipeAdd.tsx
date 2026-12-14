import { useState } from 'react';
import { api, type Recipe } from '../../api.ts';

const ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'] as const;
const MARKS = ",./():'-";

type Phase = 'title' | 'ingredients' | 'steps';
const LIMIT: Record<Phase, number> = { title: 80, ingredients: 120, steps: 300 };
const WORDS: Record<Phase, string> = { title: 'Name', ingredients: 'Ingredients', steps: 'Steps' };
const ASK: Record<Phase, string> = { title: 'What is it called?', ingredients: 'One ingredient, like “2 cups flour”', steps: 'One step at a time' };

/**
 * Typing a recipe on the wall's on-screen keyboard (the same keys as the shopping
 * keyboard), in three short stages: its name, its ingredients one line at a time,
 * its steps one line at a time. ‹ › walk through the lines already entered so one
 * can be fixed (Update) or dropped (Remove); with `initial` the same keyboard edits
 * a recipe that is already saved. Long recipes are better pasted into the recipe
 * folder from a phone or Obsidian; this is for short ones and ones in someone's head.
 */
export function RecipeAdd({ initial, onCancel, onSaved }: { initial?: Recipe; onCancel: () => void; onSaved: (id: string) => void }) {
  const [phase, setPhase] = useState<Phase>('title');
  const [text, setText] = useState(initial?.title ?? '');
  const [title, setTitle] = useState(initial?.title ?? '');
  const [ingredients, setIngredients] = useState<string[]>(initial?.ingredients ?? []);
  const [steps, setSteps] = useState<string[]>(initial?.steps ?? []);
  // Which line the keyboard is changing: a number is a saved line, null is a new one.
  const [at, setAt] = useState<number | null>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  const limit = LIMIT[phase];
  const clean = text.trim().replace(/\s+/g, ' ');
  const press = (key: string) => setText((held) => {
    if (held.length >= limit) return held;
    // A name is capitalised by the word; a line, only at its start.
    const up = phase === 'title' ? held === '' || held.endsWith(' ') : held === '';
    return held + (up ? key.toUpperCase() : key);
  });
  const space = () => setText((held) => (held === '' || held.endsWith(' ') || held.length >= limit ? held : `${held} `));
  const back = () => setText((held) => held.slice(0, -1));

  const entries = phase === 'ingredients' ? ingredients : phase === 'steps' ? steps : [];
  const setEntries = phase === 'ingredients' ? setIngredients : setSteps;
  const editing = at !== null && at < entries.length;

  // Enter the line in the field: a changed saved line, or a new one at the end.
  const primary = () => {
    if (!clean) return;
    setProblem('');
    if (phase === 'title') { setTitle(clean); setPhase('ingredients'); setText(''); return; }
    if (editing) setEntries(entries.map((line, n) => (n === at ? clean : line)));
    else setEntries([...entries, clean]);
    setAt(null);
    setText('');
  };
  const remove = () => {
    if (!editing) return;
    setEntries(entries.filter((_, n) => n !== at));
    setAt(null);
    setText('');
  };
  // ‹ and › walk the saved lines; past the last is the empty line for a new one.
  const walk = (step: -1 | 1) => {
    setProblem('');
    let list = entries;
    if (clean && !editing) { list = [...entries, clean]; setEntries(list); } // a half-typed new line is kept, not lost
    else if (clean && editing) { list = entries.map((line, n) => (n === at ? clean : line)); setEntries(list); }
    const here = at ?? (clean && !editing ? list.length - 1 : list.length);
    // Before the first line, ‹ goes back a stage: steps to ingredients, ingredients to the name.
    if (step === -1 && (list.length === 0 || here <= 0)) { goTo(phase === 'steps' ? 'ingredients' : 'title'); return; }
    const next = Math.min(list.length, here + step);
    setAt(next < list.length ? next : null);
    setText(next < list.length ? list[next]! : '');
  };
  const undo = () => {
    setProblem('');
    if (text) { setText(''); setAt(null); return; }
    if (phase === 'steps' && steps.length === 0) { setPhase('ingredients'); return; }
    if (phase === 'steps') setSteps(steps.slice(0, -1));
    else if (phase === 'ingredients' && ingredients.length > 0) setIngredients(ingredients.slice(0, -1));
    else if (phase === 'ingredients') { setPhase('title'); setText(title); }
  };
  const goTo = (to: Phase) => { setProblem(''); setAt(null); setText(to === 'title' ? title : ''); setPhase(to); };
  const ingNow = phase === 'ingredients' && clean && !editing ? [...ingredients, clean] : phase === 'ingredients' && editing ? ingredients.map((l, n) => (n === at ? clean || l : l)) : ingredients;
  const stepsNow = phase === 'steps' && clean && !editing ? [...steps, clean] : phase === 'steps' && editing ? steps.map((l, n) => (n === at ? clean || l : l)) : steps;
  const second = async () => {
    setProblem('');
    if (phase === 'ingredients') { setIngredients(ingNow); setAt(null); setText(''); setPhase('steps'); return; }
    if (phase !== 'steps' || busy) return;
    setBusy(true);
    try {
      const body = { title, ingredients: ingNow, steps: stepsNow };
      const r = initial
        ? await api.panelRecipeUpdate(initial.id, { ...body, serves: initial.serves, time: initial.time, tags: initial.tags })
        : await api.panelRecipeAdd(body);
      onSaved(r.id);
    } catch (err) {
      setProblem(err instanceof Error && err.message ? err.message : 'The recipe was not saved. Try again.');
      setBusy(false);
    }
  };

  const tail = text.length > 150 ? `…${text.slice(-150)}` : text;
  const last = entries.slice(-2).join('  ·  ');
  const place = editing ? ` · line ${(at ?? 0) + 1} of ${entries.length}` : phase === 'title' ? '' : ` · ${entries.length} so far`;
  const lead = initial ? 'Edit recipe' : 'Add a recipe';
  return (
    <div className="wall-kb-backdrop" role="dialog" aria-modal="true" aria-label={lead}>
      <div className="wall-kb wall-kb-recipe">
        <p className="wall-kb-title">{lead} · {WORDS[phase]}{place}{title && phase !== 'title' ? ` · ${title}` : ''}</p>
        <p className="wall-kb-text" aria-live="polite">{tail || <span>{ASK[phase]}</span>}<i aria-hidden="true" /></p>
        <p className="wall-kb-hist">{problem ? <b role="alert">{problem}</b> : editing ? 'Change the line, then Update. Remove drops it.' : last || ' '}</p>
        <div className="wall-kb-keys">
          {ROWS.map((row) => (
            <div className="wall-kb-row" key={row}>
              {[...row].map((key) => <button key={key} type="button" className="wall-kb-key" onClick={() => press(key)}>{key}</button>)}
              {row === ROWS[ROWS.length - 1] ? <button type="button" className="wall-kb-key wall-kb-wide" onClick={back} aria-label="Delete">⌫</button> : null}
            </div>
          ))}
          <div className="wall-kb-row">
            {[...MARKS].map((key) => <button key={key} type="button" className="wall-kb-key" onClick={() => press(key)}>{key}</button>)}
          </div>
          <div className="wall-kb-row">
            <button type="button" className="wall-kb-key wall-kb-act" onClick={onCancel}>Cancel</button>
            {phase === 'title' ? (
              <button type="button" className="wall-kb-key wall-kb-act" onClick={undo} disabled={!text}>Undo</button>
            ) : (
              <>
                <button type="button" className="wall-kb-key wall-kb-act" aria-label="Earlier line" onClick={() => walk(-1)}>‹</button>
                <button type="button" className="wall-kb-key wall-kb-act" aria-label="Later line" onClick={() => walk(1)} disabled={at === null}>›</button>
              </>
            )}
            <button type="button" className="wall-kb-key wall-kb-space2" onClick={space} aria-label="Space">space</button>
            {editing ? <button type="button" className="wall-kb-key wall-kb-act" onClick={remove}>Remove</button> : null}
            <button type="button" className="wall-kb-key wall-kb-act" disabled={clean === ''} onClick={primary}>{phase === 'title' ? 'Next' : editing ? 'Update' : 'Add line'}</button>
            {phase === 'title' ? null : (
              <button type="button" className="wall-kb-key wall-kb-act wall-kb-go" disabled={busy || (phase === 'ingredients' ? ingNow.length === 0 : ingNow.length === 0 && stepsNow.length === 0)} onClick={() => { void second(); }}>
                {phase === 'ingredients' ? 'Steps ›' : busy ? 'Saving…' : 'Save ✓'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
