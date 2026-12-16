import { useEffect, useState, type CSSProperties } from 'react';
import type { MapComing, MapComingItem } from '../../api.ts';
import { comingPages, PAGE_TURN_MS } from './coming-pages.ts';

/**
 * NOW PLAYING: the foot of the Daily Planet's news. A row of posters for what
 * the house's own Sonarr and Radarr say is on its way, each with its title
 * under it and the episode (or the kind of release) under that; the day it
 * comes is a band across the poster's foot.
 *
 * The shows stand on the left and the films on the right, with a rule between
 * them that moves with what is releasing (coming-pages.ts). When there is more
 * than one page of releases the pages turn by themselves, and the count says
 * which page this is; a touch is not used, because a touch on the page opens
 * the board.
 *
 * The posters come from this house's server, never from the internet. A poster
 * that is missing or will not load leaves the title's first letter on a paper
 * tile, so a row is never left with a hole in it.
 */

const NONE_ON = 'Sonarr and Radarr are not connected';
const NONE_YET = 'Sonarr and Radarr have not answered yet';
const NONE_COMING = 'Nothing is coming in the next 30 days';

/** What to say when there is nothing to show. */
export function comingEmpty(coming: MapComing | undefined): string {
  if (!coming || !coming.on) return NONE_ON;
  return coming.ok || coming.at ? NONE_COMING : NONE_YET;
}

const initialOf = (title: string) => (Array.from(title.trim())[0] ?? '?').toUpperCase();

function Feature({ item, divide }: { item: MapComingItem; divide: boolean }) {
  return (
    <div className="wall-front-feature" data-front-coming={item.kind} data-front-divide={divide ? '' : undefined}>
      <span className="wall-front-poster">
        <b aria-hidden="true">{initialOf(item.title)}</b>
        {item.poster ? <img src={item.poster} alt="" onError={(e) => { e.currentTarget.hidden = true; }} /> : null}
        <span className="wall-front-ribbon">{item.when}</span>
      </span>
      <b className="wall-front-ftitle">{item.title}</b>
      <span className="wall-front-fline">{item.line}</span>
    </div>
  );
}

export function ComingStrip({ coming }: { coming: MapComing | undefined }) {
  const items = coming?.on ? coming.items : [];
  const pages = comingPages(items);
  const [turned, setTurned] = useState(0);
  const count = pages.length;
  useEffect(() => {
    if (count < 2) return undefined;
    const timer = setInterval(() => setTurned((n) => n + 1), PAGE_TURN_MS);
    return () => clearInterval(timer);
  }, [count]);
  const page = pages[count ? turned % count : 0];
  const across = page ? page.shows.length + page.movies.length : 0;
  return (
    <div className="wall-front-chores wall-front-coming" data-front-item="coming">
      <div className="wall-front-kick">Now playing {count > 1 ? <em>{`${(turned % count) + 1} of ${count}`}</em> : null}</div>
      {page ? (
        <div key={turned % count} className="wall-front-posters" data-count={across} style={{ '--n': across } as CSSProperties}>
          {page.shows.map((item) => <Feature key={item.key} item={item} divide={false} />)}
          {page.movies.map((item, i) => <Feature key={item.key} item={item} divide={i === 0 && page.shows.length > 0} />)}
        </div>
      ) : <div className="wall-front-sub">{comingEmpty(coming)}</div>}
    </div>
  );
}
