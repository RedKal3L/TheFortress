import { useState } from 'react';

const ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl', "zxcvbnm'-"] as const;
const MAX = 60;

/**
 * An on-screen keyboard for the wall: a full-stage sheet with big keys (every
 * key is at least 64 px, AGENTS.md § 3), because the wall is a touch screen
 * with no keyboard. The first letter of each word is capitalised as you type.
 */
export function ShoppingKeyboard({ list, onAdd, onCancel }: {
  list: string;
  onAdd: (title: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState('');

  const press = (key: string) => {
    setText((held) => {
      if (held.length >= MAX) return held;
      const start = held === '' || held.endsWith(' ');
      return held + (start ? key.toUpperCase() : key);
    });
  };
  const space = () => setText((held) => (held === '' || held.endsWith(' ') || held.length >= MAX ? held : `${held} `));
  const back = () => setText((held) => held.slice(0, -1));
  const clean = text.trim().replace(/\s+/g, ' ');

  return (
    <div className="wall-kb-backdrop" role="dialog" aria-modal="true" aria-label={`Add to ${list}`}>
      <div className="wall-kb">
        <p className="wall-kb-title">Add to {list}</p>
        <p className="wall-kb-text" aria-live="polite">{text || <span>What do we need?</span>}<i aria-hidden="true" /></p>
        <div className="wall-kb-keys">
          {ROWS.map((row) => (
            <div className="wall-kb-row" key={row}>
              {[...row].map((key) => (
                <button key={key} type="button" className="wall-kb-key" onClick={() => press(key)}>{key}</button>
              ))}
              {row === ROWS[ROWS.length - 1] ? <button type="button" className="wall-kb-key wall-kb-wide" onClick={back} aria-label="Delete">⌫</button> : null}
            </div>
          ))}
          <div className="wall-kb-row">
            <button type="button" className="wall-kb-key wall-kb-act" onClick={onCancel}>Cancel</button>
            <button type="button" className="wall-kb-key wall-kb-space" onClick={space} aria-label="Space">space</button>
            <button type="button" className="wall-kb-key wall-kb-act wall-kb-go" disabled={clean === ''} onClick={() => onAdd(clean)}>Add</button>
          </div>
        </div>
      </div>
    </div>
  );
}
