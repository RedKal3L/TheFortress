import { useEffect, useRef, useState } from 'react';
import type { DevotionsPanelBlock } from '../../api.ts';
import { useFitText, VERSE_SHEET_MS, VERSE_SHEET_SIZES, VERSE_TILE_SIZES } from './fit.ts';

/** The read tick, drawn: the Pi's P052 face has no check-mark glyph. */
const TICK = <svg className="wall-tick" data-tick="" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;

/**
 * What of Today's Bread changes the verse box's height. The Bread row shares
 * the card with the verse, so when it appears, goes or changes, the verse is
 * fitted again (ISC-25).
 */
export function breadLayoutKey(bread: DevotionsPanelBlock | null | undefined): string {
  return bread ? `${bread.paused ? 'paused' : bread.display}|${bread.faces.length}` : '';
}

/**
 * TODAY on the home board: the day's verse in full, its type
 * stepping down to a 20 px floor before anything is cut (ISC-25), and under it
 * Today's Bread: one marker per reader with her name, read told by a tick as
 * well as the fill (ISC-26). The wall has no login, so nothing here marks
 * anything.
 */
export function VerseCard({
  verse,
  bread,
}: {
  verse: { reference: string; text: string } | null | undefined;
  bread: DevotionsPanelBlock | null | undefined;
}) {
  const text = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  useFitText(text, VERSE_TILE_SIZES, verse?.text ?? '', breadLayoutKey(bread));
  // useFitText marks a verse that did not fit at the smallest comfortable size (the tile ends it with an ellipsis).
  useEffect(() => {
    const element = text.current;
    if (!element) return;
    const look = () => setCut(element.getAttribute('data-cut') === 'true');
    look();
    void document.fonts?.ready.then(look);
    const watch = new MutationObserver(look);
    watch.observe(element, { attributes: true, attributeFilter: ['data-cut'] });
    return () => watch.disconnect();
  }, [verse?.text, breadLayoutKey(bread)]);
  const long = cut && !!verse;
  return (
    <>
    <section
      className="wall-card wall-verse"
      data-wall-card="verse"
      data-bread={bread ? 'true' : 'false'}
      data-verse-long={long ? 'true' : undefined}
      role={long ? 'button' : undefined}
      tabIndex={long ? 0 : undefined}
      aria-label={long ? 'Verse of the day: read all' : 'Verse of the day'}
      onClick={long ? () => setOpen(true) : undefined}
    >
      <h2 className="wall-label">Today {long ? <span className="wall-verse-cue" aria-hidden="true">Read all ›</span> : null}{verse?.reference ? <em>{verse.reference}</em> : null}</h2>
      {verse
        ? <p ref={text} className="wall-v">{verse.text}</p>
        // The house sends null when no verse is set; a block the wall does not hold is not that.
        : <p ref={text} className="wall-v wall-v-none">{verse === null ? 'No verse set for today' : 'The verse is not on the wall'}</p>}
      {bread ? (
        <div className="wall-bread" aria-label="Today's Bread" data-paused={bread.paused ? 'true' : 'false'}>
          {/* Its name and the day's reading on one line of their own, the reading whole (never cut to
              "Acts 1…"); a page that has stopped turning must not read as a page nobody has read (ISC-514). */}
          <p className="wall-bread-head"><b>Today&apos;s Bread</b>{bread.paused
            ? <span>Paused<span className="wall-hidden">: the Keeper will turn the page again</span></span>
            : bread.display ? <span>{bread.display}</span> : null}</p>
          {/* A paused page has no day's reading to have read, so it marks nobody, read or not. */}
          {bread.paused ? null : (
            <div className="wall-faces">
              {bread.faces.map((face) => (
                <span key={face.id} className="wall-face" data-bread-face={face.id} data-read={face.read ? 'true' : 'false'}><span className="wall-face-mark" aria-hidden="true">{face.read ? TICK : (Array.from(face.name.trim())[0] ?? '?').toUpperCase()}</span><span className="wall-face-name">{face.name}</span><span className="wall-hidden">{face.read ? 'has read today' : 'has not read yet'}</span></span>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </section>
    {/* Beside the card, never inside it: the card is a button that presses and shifts under a finger, and a Close tap must not land on it. */}
    {open && verse ? <VerseSheet reference={verse.reference} text={verse.text} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** The whole verse, large, over the board; closed by its button, a tap outside it, or a minute untouched. */
function VerseSheet({ reference, text, onClose }: { reference: string; text: string; onClose: () => void }) {
  const body = useRef<HTMLParagraphElement>(null);
  useFitText(body, VERSE_SHEET_SIZES, text);
  const [touched, setTouched] = useState(0);
  // The wall re-renders every second with a fresh onClose; the timer must restart only on a touch, so it reads the latest through a ref.
  const closer = useRef(onClose);
  closer.current = onClose;
  useEffect(() => {
    const timer = window.setTimeout(() => closer.current(), VERSE_SHEET_MS);
    return () => window.clearTimeout(timer);
  }, [touched]);
  return (
    <div
      className="wall-kb-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={reference || 'Verse of the day'}
      onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) onClose(); }}
      onPointerDown={() => setTouched((n) => n + 1)}
    >
      <div className="wall-verse-sheet" data-verse-sheet="">
        <div className="wall-verse-sheet-head">
          <h2>Today <em>{reference}</em></h2>
          <button type="button" className="wall-verse-close" onClick={(event) => { event.stopPropagation(); onClose(); }}>Close ✕</button>
        </div>
        <p ref={body} className="wall-verse-sheet-text">{text}</p>
      </div>
    </div>
  );
}
