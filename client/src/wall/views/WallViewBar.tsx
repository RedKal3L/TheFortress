/**
 * The bar across the top of every door (ISC-30): one Home control that goes
 * back to the board in one tap, the door's name in the board's lettering, and,
 * when a door holds more than one page, one button per page. Every control here
 * is at least 96 px tall and 64 px wide (ISC-4), and the page shown is told by
 * a word mark ("showing") and a shape (the underline), never by colour alone.
 */
import type { ReactNode } from 'react';
import type { WallDoor } from '../contract.ts';

export const WALL_VIEW_TITLE: Record<WallDoor, { title: string; sub: string }> = {
  day: { title: 'THE DAY', sub: 'calendar · photos · the house list' },
  family: { title: 'FAMILY', sub: 'tasks · verses' },
  recipes: { title: 'RECIPES', sub: 'meals · prep' },
  weather: { title: 'WEATHER', sub: 'now · forecast · radar' },
  house: { title: 'THE HOUSE', sub: 'the Map · lights · spells' },
};

export function WallDoorIcon({ door }: { door: WallDoor | 'home' }) {
  return (
    <svg className="wall-door-icon" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      {door === 'day' ? <><rect x="7" y="10" width="34" height="31" rx="4" /><path d="M7 19h34M16 6v8M32 6v8M15 27h6M27 27h6M15 34h6" /></>
        : door === 'family' ? <><path d="M24 40S7 30 7 18a9 9 0 0 1 17-4 9 9 0 0 1 17 4c0 12-17 22-17 22z" /><path d="M17 22l5 5 9-10" /></>
        : door === 'recipes' ? <><path d="M5 11h14c2.5 0 4 1.5 5 3 1-1.5 2.5-3 5-3h14v26H29c-2.5 0-4 1-5 3-1-2-2.5-3-5-3H5z" /><path d="M24 14v26" /><path d="M9 29v-3a3.3 3.3 0 0 1 1.4-6 3.8 3.8 0 0 1 6.6 0 3.3 3.3 0 0 1 1.4 6v3zM9 33h9.4" /><path d="M28 34l9-10M28 24l9 10" /><path d="M30 17c-1-1.5 1-2 0-3.5M34 17c-1-1.5 1-2 0-3.5" /></>
        : door === 'weather' ? <><circle cx="17" cy="16" r="6" /><path d="M17 4v3M6 16H3M8 7l-2-2M26 7l2-2" /><path d="M15 40a8 8 0 0 1-1-16 11 11 0 0 1 21 3 6.5 6.5 0 0 1-1 13z" /></>
        : door === 'house' ? <><path d="M6 23L24 8l18 15M11 20v20h26V20M20 40V29h8v11" /><path d="M33 12V8" /></>
        : <><path d="M30 10L16 24l14 14" /><path d="M17 24h24" /></>}
    </svg>
  );
}

export type WallPage = { id: string; label: string };

export function WallViewBar({
  door,
  onHome,
  pages = [],
  page,
  onPage,
  extra,
}: {
  door: WallDoor;
  onHome: () => void;
  pages?: readonly WallPage[];
  page?: string;
  onPage?: (id: string) => void;
  /** Controls a page puts in the bar between the door's name and its pages (THE DAY's months). */
  extra?: ReactNode;
}) {
  const { title, sub } = WALL_VIEW_TITLE[door];
  return (
    <header className={extra ? 'wall-view-bar has-extra' : 'wall-view-bar'}>
      <button type="button" className="wall-home-btn" data-wall-home="" aria-label="Home: back to the board" onClick={onHome}>
        <WallDoorIcon door="home" />
        <span>HOME</span>
      </button>
      <div className="wall-view-name">
        <WallDoorIcon door={door} />
        <div>
          <h1>{title}</h1>
          <p>{sub}</p>
        </div>
      </div>
      {extra ?? null}
      {pages.length > 1 ? (
        <nav className="wall-view-pages" aria-label={`${title} pages`}>
          {pages.map((one) => {
            const on = one.id === page;
            return (
              <button
                key={one.id}
                type="button"
                className={`wall-page-btn${on ? ' is-on' : ''}`}
                aria-pressed={on}
                data-wall-page={one.id}
                onClick={() => onPage?.(one.id)}
              >
                <span>{one.label}</span>
                <small>{on ? 'showing' : 'tap to show'}</small>
              </button>
            );
          })}
        </nav>
      ) : null}
    </header>
  );
}
