import type { MapComingItem } from '../../api.ts';

/** How many posters one page of NOW PLAYING holds. */
export const POSTERS_PER_PAGE = 4;
/** How long a page stays up before the next turns in, in milliseconds. */
export const PAGE_TURN_MS = 12_000;

export type ComingPage = { shows: MapComingItem[]; movies: MapComingItem[] };

const kindRank = (item: MapComingItem) => (item.kind === 'movie' ? 0 : 1);

/** Soonest first; on one day a film comes before a show; then by title. */
function inOrder(items: readonly MapComingItem[]): MapComingItem[] {
  return [...items].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : kindRank(a) - kindRank(b) || a.title.localeCompare(b.title)));
}

/**
 * The pages of NOW PLAYING. Films get the preference: on one day they come
 * before shows, and the first page always holds the next film when there is
 * one, even if shows come sooner. Each page is split into its shows (left) and
 * its films (right), each in date order, so the rule between them moves with
 * what is releasing: three shows and a film, two and two, a film alone.
 */
export function comingPages(items: readonly MapComingItem[], perPage: number = POSTERS_PER_PAGE): ComingPage[] {
  const rest = inOrder(items);
  const pages: MapComingItem[][] = [];
  let first = true;
  while (rest.length) {
    const page = rest.splice(0, perPage);
    if (first && !page.some((item) => item.kind === 'movie')) {
      const at = rest.findIndex((item) => item.kind === 'movie');
      if (at >= 0) {
        // The film takes the last place; the show it displaces leads the next page.
        rest.unshift(page[page.length - 1]!);
        page[page.length - 1] = rest.splice(at + 1, 1)[0]!;
      }
    }
    first = false;
    pages.push(page);
  }
  return pages.map((page) => ({
    shows: page.filter((item) => item.kind === 'show'),
    movies: page.filter((item) => item.kind === 'movie'),
  }));
}
