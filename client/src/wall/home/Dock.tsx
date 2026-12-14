import type { ReactNode } from 'react';
import { WALL_DOCK, type WallDoor } from '../contract.ts';

const ICONS: Record<WallDoor, ReactNode> = {
  day: <svg viewBox="0 0 48 48" aria-hidden="true"><rect x="7" y="10" width="34" height="31" rx="4" /><path d="M7 19h34M16 6v8M32 6v8M15 27h6M27 27h6M15 34h6" /></svg>,
  family: <svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 40S7 30 7 18a9 9 0 0 1 17-4 9 9 0 0 1 17 4c0 12-17 22-17 22z" /><path d="M17 22l5 5 9-10" /></svg>,
  recipes: <svg viewBox="0 0 48 48" aria-hidden="true"><path d="M5 11h14c2.5 0 4 1.5 5 3 1-1.5 2.5-3 5-3h14v26H29c-2.5 0-4 1-5 3-1-2-2.5-3-5-3H5z" /><path d="M24 14v26" /><path d="M9 29v-3a3.3 3.3 0 0 1 1.4-6 3.8 3.8 0 0 1 6.6 0 3.3 3.3 0 0 1 1.4 6v3zM9 33h9.4" /><path d="M28 34l9-10M28 24l9 10" /><path d="M30 17c-1-1.5 1-2 0-3.5M34 17c-1-1.5 1-2 0-3.5" /></svg>,
  weather: <svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="17" cy="16" r="6" /><path d="M17 4v3M6 16H3M8 7l-2-2M26 7l2-2" /><path d="M15 40a8 8 0 0 1-1-16 11 11 0 0 1 21 3 6.5 6.5 0 0 1-1 13z" /></svg>,
  house: <svg viewBox="0 0 48 48" aria-hidden="true"><path d="M6 23L24 8l18 15M11 20v20h26V20M20 40V29h8v11" /><path d="M33 12V8" /></svg>,
};

/**
 * The dock: four big doors, left to right, each with a word label (ISC-28),
 * sharing the row equally.
 */
export function Dock({ onDoor }: { onDoor: (door: WallDoor) => void; pat?: ReactNode }) {
  return (
    <nav className="wall-dock" data-wall-card="dock" aria-label="The wall's doors">
      {WALL_DOCK.map((door) => (
        <div key={door.id} className="wall-door-slot">
          <button type="button" className="wall-door" data-wall-door={door.id} onClick={() => onDoor(door.id)}>
            {ICONS[door.id]}
            <span className="wall-door-words"><b>{door.label}</b><span>{door.sub}</span></span>
          </button>
        </div>
      ))}
    </nav>
  );
}
