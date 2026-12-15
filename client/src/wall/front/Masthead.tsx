/**
 * The Daily Planet masthead.
 * Uses the provided logo image. Falls back to text if the image fails to load.
 *
 * Place the image at: client/public/wall/daily-planet-masthead.png
 * (or adjust the src path below to match your public folder layout)
 */
import { useState } from 'react';
import type { KitLists } from '../kit/kit.ts';

export const MASTHEAD_PX = { width: 1400, height: 194 } as const;

const MASTHEAD_SRC = '/wall/daily-planet-masthead.png';

/** `kit` is accepted because the front page passes it; the Fortress's own logo image is used instead. */
export function Masthead(_props: { kit?: KitLists }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <h1 className="wall-front-title">The Daily Planet</h1>;
  }
  return (
    <h1 className="wall-front-title">
      <img
        className="wall-front-masthead"
        src={MASTHEAD_SRC}
        alt="The Daily Planet"
        width={MASTHEAD_PX.width}
        height={MASTHEAD_PX.height}
        draggable={false}
        onError={() => setFailed(true)}
      />
    </h1>
  );
}
