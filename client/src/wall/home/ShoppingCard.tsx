import { useEffect, useState } from 'react';
import { api, type GroceryShopping } from '../../api.ts';
import { ShoppingKeyboard } from './ShoppingKeyboard.tsx';
import { Icon } from '../../icons.tsx';

/** Lists that fit as tabs on the card; the card does not scroll (AGENTS.md § 3). */
export const SHOPPING_TABS = 9;
/** Items that fit under the tabs and above the Add button at a 64 px touch row; with more, one row gives way to the "+ N more" line. */
export const SHOPPING_ROWS = 4;

/**
 * SHOPPING on the home board: the store lists from Apple Reminders, one tab per
 * store, tap an item to tick it off (server/modules/grocery/shopping.ts). A tap
 * hides the item at once; the Shortcut ticks it in Reminders on its next run.
 * "Add" opens an on-screen keyboard (ShoppingKeyboard.tsx); the item shows at
 * once in italics and goes into Reminders on the Shortcut's next run.
 */
export function ShoppingCard({ shopping }: { shopping: GroceryShopping }) {
  const lists = shopping.lists.slice(0, SHOPPING_TABS);
  const [picked, setPicked] = useState<string | null>(null);
  // Items ticked here and not yet gone from the next panel read.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState(false);
  const [adding, setAdding] = useState(false);
  // Items added here and not yet in the next panel read.
  const [added, setAdded] = useState<{ id: string; list: string; title: string }[]>([]);

  // A tick the server has now applied no longer needs hiding locally.
  useEffect(() => {
    setTicked((held) => {
      const live = new Set(shopping.lists.flatMap((list) => list.items.map((item) => item.id)));
      const next = new Set([...held].filter((id) => live.has(id)));
      return next.size === held.size ? held : next;
    });
  }, [shopping]);

  const norm = (text: string) => text.toLowerCase().trim().replace(/\s+/g, ' ');
  type Row = GroceryShopping['lists'][number]['items'][number];
  /** A list's items: the house's, minus those ticked here, plus those added here that the house has not echoed yet. */
  const rowsOf = (name: string, items: Row[]): Row[] => {
    const have = new Set(items.map((item) => norm(item.title)));
    const mine = added
      .filter((item) => item.list === name && !have.has(norm(item.title)) && !ticked.has(item.id))
      .map((item) => ({ id: item.id, title: item.title, pending: true }));
    return [...items.filter((item) => !ticked.has(item.id)), ...mine];
  };
  const visible = rowsOf;
  const count = (name: string, items: Row[]) => rowsOf(name, items).length;

  const current =
    lists.find((list) => list.name === picked)
    ?? lists.find((list) => count(list.name, list.items) > 0)
    ?? lists[0];
  const items = current ? visible(current.name, current.items) : [];
  const shown = items.length > SHOPPING_ROWS ? SHOPPING_ROWS - 1 : SHOPPING_ROWS;
  const total = lists.reduce((sum, list) => sum + count(list.name, list.items), 0);

  const tick = (id: string) => {
    setProblem(false);
    setTicked((held) => new Set(held).add(id));
    api.panelShoppingDone(id).catch(() => {
      setProblem(true);
      setTicked((held) => {
        const next = new Set(held);
        next.delete(id);
        return next;
      });
    });
  };

  const add = async (title: string) => {
    if (!current) return;
    setAdding(false);
    setProblem(false);
    try {
      const { id } = await api.panelShoppingAdd(current.name, title);
      setAdded((held) => [...held, { id, list: current.name, title }]);
    } catch {
      setProblem(true);
    }
  };

  return (
    <section className="wall-card wall-shopping" data-wall-card="tasks" aria-label="Shopping">
      <h2 className="wall-label">Shopping <em>{total === 0 ? 'nothing needed' : `${total} to get`}</em></h2>
      <div className="wall-shop-tabs" role="tablist">
        {lists.map((list) => (
          <button
            key={list.name}
            type="button"
            role="tab"
            className="wall-shop-tab"
            aria-selected={list.name === current?.name}
            data-empty={count(list.name, list.items) === 0 ? 'true' : undefined}
            onClick={() => setPicked(list.name)}
          >
            <span>{list.name.replace(/\s+shopping(\s+list)?$/i, '')}</span>
            {count(list.name, list.items) > 0 ? <b>{count(list.name, list.items)}</b> : null}
          </button>
        ))}
      </div>
      <ul className="wall-shop-items">
        {items.slice(0, shown).map((item) => (
          <li key={item.id}>
            <button type="button" className="wall-shop-item" data-pending={item.pending ? 'true' : undefined} onClick={() => tick(item.id)} aria-label={`${item.title}: tap when you have it`}>
              <span className="wall-shop-box"><Icon name="check" /></span>
              <span className="wall-shop-title">{item.title}</span>
            </button>
          </li>
        ))}
      </ul>
      {items.length === 0 ? <p className="wall-shop-none">{current ? 'Nothing needed here' : 'No lists yet'}</p> : null}
      {items.length > shown ? <p className="wall-shop-more">+ {items.length - shown} more in Reminders</p> : null}
      {problem ? <p className="wall-shop-more" role="alert">That did not reach the house. Try again.</p> : null}
      {current ? (
        <button type="button" className="wall-shop-add" onClick={() => setAdding(true)}>
          <span aria-hidden="true">+</span> Add to {current.name.replace(/\s+shopping(\s+list)?$/i, '')}
        </button>
      ) : null}
      {adding && current ? (
        <ShoppingKeyboard list={current.name.replace(/\s+shopping(\s+list)?$/i, '')} onAdd={add} onCancel={() => setAdding(false)} />
      ) : null}
    </section>
  );
}
