import { useState } from 'react';
import { api, type Recipe } from '../../api.ts';
import {
  EDIT_LIMIT, EDIT_PER_PAGE, changed, draftOf, moveLine, pageCount, pageOf, problemWith, removeLine, setLine, tidy,
  type EditDraft, type EditField,
} from './recipe-edit.ts';

const ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'] as const;
const MARKS = ",./():'-";
const WORDS: Record<EditField, string> = { title: 'Name', serves: 'Serves', time: 'Time', ingredients: 'Ingredient', steps: 'Step' };

/** What the keyboard is changing: a part, and which line of it (null is a new line at the end). */
type Typing = { field: EditField; at: number | null };

/**
 * The wall's recipe editor, for a new recipe or a saved one (`initial`): the whole recipe on one screen,
 * ingredients and steps as lists. Tap a line to change it on the on-screen keyboard; + adds a line; the arrows
 * move one and the cross drops it; Save writes everything at once (the server keeps the old note in `.trash`).
 * Long recipes are easier on a phone: the same recipe opens at /recipes-edit.
 */
export function RecipeEditor({ initial, onCancel, onSaved }: { initial?: Recipe; onCancel: () => void; onSaved: (id: string) => void }) {
  const start = draftOf(initial);
  const [draft, setDraft] = useState<EditDraft>(start);
  const [typing, setTyping] = useState<Typing | null>(null);
  const [text, setText] = useState('');
  const [pages, setPages] = useState({ ingredients: 0, steps: 0 });
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);

  const open = (field: EditField, at: number | null) => {
    setProblem('');
    setSure(false);
    const now = field === 'ingredients' || field === 'steps' ? (at === null ? '' : draft[field][at] ?? '') : draft[field];
    setText(now);
    setTyping({ field, at });
  };
  const done = () => {
    if (!typing) return;
    const { field, at } = typing;
    if (field === 'ingredients' || field === 'steps') {
      const next = setLine(draft[field], at, text);
      setDraft({ ...draft, [field]: next });
      // A new line lands on the last page, so it is seen where it was added.
      if (at === null) setPages({ ...pages, [field]: pageOf(Math.max(0, next.length - 1), EDIT_PER_PAGE[field]) });
    } else if (field === 'title') {
      if (tidy(text)) setDraft({ ...draft, title: tidy(text) });
    } else {
      setDraft({ ...draft, [field]: tidy(text) });
    }
    setTyping(null);
  };
  const press = (key: string) => setText((held) => {
    if (!typing || held.length >= EDIT_LIMIT[typing.field]) return held;
    const up = typing.field === 'title' ? held === '' || held.endsWith(' ') : held === '';
    return held + (up ? key.toUpperCase() : key);
  });

  const change = (field: 'ingredients' | 'steps', list: string[]) => {
    setDraft({ ...draft, [field]: list });
    setPages((p) => ({ ...p, [field]: Math.min(p[field], pageCount(list.length, EDIT_PER_PAGE[field]) - 1) }));
  };
  const turn = (field: 'ingredients' | 'steps', by: -1 | 1) =>
    setPages((p) => ({ ...p, [field]: Math.max(0, Math.min(pageCount(draft[field].length, EDIT_PER_PAGE[field]) - 1, p[field] + by)) }));

  const save = async () => {
    const why = problemWith(draft);
    if (why) { setProblem(why); return; }
    if (busy) return;
    setBusy(true);
    try {
      const body = { title: tidy(draft.title), serves: draft.serves, time: draft.time, ingredients: draft.ingredients, steps: draft.steps };
      const r = initial ? await api.panelRecipeUpdate(initial.id, { ...body, tags: initial.tags }) : await api.panelRecipeAdd(body);
      onSaved(r.id);
    } catch (err) {
      setProblem(err instanceof Error && err.message ? err.message : 'The recipe was not saved. Try again.');
      setBusy(false);
    }
  };
  const cancel = () => {
    if (changed(start, draft) && !sure) { setSure(true); return; }
    onCancel();
  };

  if (typing) {
    const limit = EDIT_LIMIT[typing.field];
    const tail = text.length > 150 ? `…${text.slice(-150)}` : text;
    const which = typing.at === null ? 'new' : `${typing.at + 1}`;
    const list = typing.field === 'ingredients' || typing.field === 'steps';
    return (
      <div className="wall-kb-backdrop" role="dialog" aria-modal="true" aria-label={`Edit ${WORDS[typing.field]}`}>
        <div className="wall-kb wall-kb-recipe">
          <p className="wall-kb-title">{initial ? 'Edit recipe' : 'Add a recipe'} · {WORDS[typing.field]}{list ? ` ${which}` : ''}</p>
          <p className="wall-kb-text" aria-live="polite">{tail || <span>{WORDS[typing.field]}</span>}<i aria-hidden="true" /></p>
          <p className="wall-kb-hist">{text.length}/{limit}</p>
          <div className="wall-kb-keys">
            {ROWS.map((row) => (
              <div className="wall-kb-row" key={row}>
                {[...row].map((key) => <button key={key} type="button" className="wall-kb-key" onClick={() => press(key)}>{key}</button>)}
                {row === ROWS[ROWS.length - 1] ? <button type="button" className="wall-kb-key wall-kb-wide" onClick={() => setText((held) => held.slice(0, -1))} aria-label="Delete">⌫</button> : null}
              </div>
            ))}
            <div className="wall-kb-row">
              {[...MARKS].map((key) => <button key={key} type="button" className="wall-kb-key" onClick={() => press(key)}>{key}</button>)}
            </div>
            <div className="wall-kb-row">
              <button type="button" className="wall-kb-key wall-kb-act" onClick={() => setTyping(null)}>Back</button>
              <button type="button" className="wall-kb-key wall-kb-space2" onClick={() => setText((held) => (held === '' || held.endsWith(' ') || held.length >= limit ? held : `${held} `))} aria-label="Space">space</button>
              <button type="button" className="wall-kb-key wall-kb-act wall-kb-go" disabled={typing.field === 'title' && tidy(text) === ''} onClick={done}>Done ✓</button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const part = (field: 'ingredients' | 'steps', label: string, add: string) => {
    const per = EDIT_PER_PAGE[field];
    const list = draft[field];
    const count = pageCount(list.length, per);
    const first = pages[field] * per;
    return (
      <section className="wall-ed-part" data-ed-part={field} aria-label={label}>
        <div className="wall-ed-head">
          <h3>{label}</h3>
          {count > 1 ? (
            <div className="wall-ed-pager">
              <button type="button" aria-label={`Earlier ${label.toLowerCase()}`} disabled={pages[field] === 0} onClick={() => turn(field, -1)}>‹</button>
              <span>{pages[field] + 1} of {count}</span>
              <button type="button" aria-label={`Later ${label.toLowerCase()}`} disabled={pages[field] >= count - 1} onClick={() => turn(field, 1)}>›</button>
            </div>
          ) : null}
        </div>
        <ol className="wall-ed-lines" start={first + 1}>
          {list.slice(first, first + per).map((line, offset) => {
            const at = first + offset;
            return (
              <li key={`${at}:${line}`} data-ed-line={field}>
                <button type="button" className="wall-ed-text" onClick={() => open(field, at)}><b>{at + 1}</b><span>{line}</span></button>
                <button type="button" className="wall-ed-tool" aria-label={`Move ${at + 1} up`} disabled={at === 0} onClick={() => change(field, moveLine(list, at, -1))}>↑</button>
                <button type="button" className="wall-ed-tool" aria-label={`Move ${at + 1} down`} disabled={at === list.length - 1} onClick={() => change(field, moveLine(list, at, 1))}>↓</button>
                <button type="button" className="wall-ed-tool wall-ed-drop" aria-label={`Remove ${at + 1}`} onClick={() => change(field, removeLine(list, at))}>✕</button>
              </li>
            );
          })}
          {list.length === 0 ? <li className="wall-ed-none">None yet</li> : null}
        </ol>
        <button type="button" className="wall-ed-add" onClick={() => open(field, null)}><span aria-hidden="true">+</span> {add}</button>
      </section>
    );
  };

  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return (
    <div className="wall-kb-backdrop" role="dialog" aria-modal="true" aria-label={initial ? 'Edit recipe' : 'Add a recipe'}>
      <div className="wall-ed">
        <div className="wall-ed-top">
          <button type="button" className="wall-ed-name" onClick={() => open('title', null)}>{draft.title || 'Tap to name the recipe'}</button>
          <button type="button" className="wall-ed-meta" onClick={() => open('serves', null)}><small>Serves</small>{draft.serves || '—'}</button>
          <button type="button" className="wall-ed-meta" onClick={() => open('time', null)}><small>Time</small>{draft.time || '—'}</button>
        </div>
        <div className="wall-ed-cols">
          {part('ingredients', 'Ingredients', 'Add ingredient')}
          {part('steps', 'Steps', 'Add step')}
        </div>
        <div className="wall-ed-foot">
          <p className="wall-ed-hint">{problem ? <b role="alert">{problem}</b> : origin ? `Long recipe? Open ${origin}/recipes-edit on a phone.` : ' '}</p>
          <button type="button" className="wall-kb-key wall-kb-act" onClick={cancel}>{sure ? 'Discard changes' : 'Cancel'}</button>
          <button type="button" className="wall-kb-key wall-kb-act wall-kb-go" disabled={busy} onClick={() => { void save(); }}>{busy ? 'Saving…' : 'Save ✓'}</button>
        </div>
      </div>
    </div>
  );
}
