/** The Weather door's small wordings, apart from the page so they can be tested alone. */

/** "TODAY" for the house day, else the short weekday; and the date under it, from a YYYY-MM-DD day. */
export function dayLabels(day: string, today: string): { name: string; date: string } {
  const at = new Date(`${day}T12:00:00Z`);
  const date = at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return { name: day === today ? 'TODAY' : at.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }), date };
}

/** How long ago, in words, for a radar picture or a reading: "4 minutes ago", "2 hours ago". */
export function agoWords(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
}

/**
 * The forecast grid's shape for however many days the house has (Tempest gives about
 * six, others ten): one row up to three days, else two rows of half the days, so the
 * tiles fill the card and a smaller forecast gets bigger tiles. `big` says the tiles
 * are roomy enough for the larger mark.
 */
export function gridShape(days: number): { cols: number; rows: number; big: boolean } {
  const n = Math.max(1, Math.min(10, Math.floor(days)));
  if (n <= 3) return { cols: n, rows: 1, big: true };
  return { cols: Math.ceil(n / 2), rows: 2, big: n <= 6 };
}
