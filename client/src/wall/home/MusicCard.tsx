import { useEffect, useState } from 'react';
import { api, type MapPanelBlock, type WallMusicList } from '../../api.ts';
import { musicCard } from './music.ts';
import { WALL_MUSIC_FADE_MS, WALL_MUSIC_ROTATE_MS, wallKeepRoom, wallMusicChips, wallNowPlayingAll, wallPlayRooms } from './music-live.ts';
import { useWallMusic, type WallMusic } from './useWallMusic.ts';
import { MusicAsk, MusicSheet } from './MusicSheet.tsx';

const BACK = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h2.5v14H6zM20 5v14L9.5 12z" /></svg>;
const NEXT = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.5 5H18v14h-2.5zM4 5l10.5 7L4 19z" /></svg>;
const PAUSE = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4.5v14H6zM13.5 5H18v14h-4.5z" /></svg>;
const PLAY = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7z" /></svg>;

/**
 * MUSIC on the home board. Pass 2 (run ISA burrow-wall-command-center F5):
 * the card reads the speakers itself every 4 s (useWallMusic) and offers back,
 * play or pause, next, everyone's hearted lists and the Rooms sheet, where each
 * room is chosen and its volume set. Until that first read answers it shows
 * pass 1: what the Map block's media players report, with play or pause
 * through the Map media route (music.ts). Playing is told by the word, the
 * turning record and the button's own label, never by colour alone (ISC-9).
 */
export function MusicCard({
  map,
  busy,
  problem,
  onMedia,
  music,
}: {
  map: MapPanelBlock | null | undefined;
  busy: boolean;
  problem: string;
  onMedia: (entityId: string, action: 'play' | 'pause') => void;
  /** A test hands in the speakers as read; the wall reads them itself. */
  music?: WallMusic;
}) {
  // The player this card showed last: after Pause the card stays on the speaker it paused (music.ts).
  const [last, setLast] = useState<string | null>(null);
  const own = useWallMusic();
  const live = music ?? own;
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const view = musicCard(map, last);
  // The room the wall itself paused, and when: the card keeps it until it is played again or a while passes.
  const [pausedHere, setPausedHere] = useState<{ room: string; at: number } | null>(null);
  // Everything playing, not only the first: the card turns to the next one every few seconds, or on a tap.
  // The turn keeps the playing rooms in a fixed order: the room being shown is NOT moved to the front
  // (that reorder was what made the card flash back and forth). Only a room the wall paused is kept first.
  const kept = live.state ? wallKeepRoom(live.state, last, pausedHere, Date.now()) : null;
  const keep = live.state && kept && live.state.rooms.find((r) => r.id === kept)?.state !== 'Playing' ? kept : null;
  const all = live.state ? wallNowPlayingAll(live.state, null, keep) : [];
  const [turn, setTurn] = useState(0);
  const [taps, setTaps] = useState(0);
  const ids = all.map((n) => n.room).join('|');
  useEffect(() => {
    if (all.length < 2) return;
    const id = setInterval(() => setTurn((n) => n + 1), WALL_MUSIC_ROTATE_MS);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, taps]);
  // The turn asks for a room; the card fades out, swaps and fades in, so two rooms never flash over one another.
  // The shown room is held by its id, so a changing list never moves the card to a different room.
  const target = all.length ? all[turn % all.length]!.room : null;
  const [shownRoom, setShownRoom] = useState<string | null>(null);
  const [fading, setFading] = useState(false);
  const shownHere = shownRoom !== null && all.some((n) => n.room === shownRoom);
  useEffect(() => {
    if (target === null) return;
    if (!shownHere) { setShownRoom(target); setFading(false); return; }
    if (target === shownRoom) return;
    setFading(true);
    const id = setTimeout(() => { setShownRoom(target); setFading(false); }, WALL_MUSIC_FADE_MS);
    return () => clearTimeout(id);
  }, [target, shownRoom, shownHere]);
  const slot = Math.max(0, all.findIndex((n) => n.room === (shownHere ? shownRoom : target)));
  const np = all[slot] ?? null;
  const showing = live.state ? np?.room ?? null : view.kind === 'player' ? view.entityId : null;
  useEffect(() => {
    if (showing) setLast(showing);
  }, [showing]);

  if (!live.state) {
    return (
      <section className="wall-card wall-music" data-wall-card="music" data-playing={view.kind === 'player' && view.state === 'playing' ? 'true' : 'false'} aria-label="Media">
        <h2 className="wall-label">Media {view.kind === 'player' ? <em>{view.rooms} · {view.state === 'playing' ? 'Playing' : 'Paused'}</em> : null}</h2>
        {view.kind === 'unknown' ? (
          <div className="wall-np wall-np-idle">
            <div className="wall-disc" aria-hidden="true" />
            <div><b>Not sure what is playing</b><span>The speakers are not on the wall yet</span></div>
          </div>
        ) : view.kind === 'idle' ? (
          <div className="wall-np wall-np-idle">
            <div className="wall-disc" aria-hidden="true" />
            <div><b>Nothing playing</b><span>Music on the house speakers shows here</span></div>
          </div>
        ) : (
          <div className="wall-np">
            <div className="wall-disc" aria-hidden="true" />
            <div className="wall-np-words"><b>{view.title}</b><span>{view.by}</span></div>
            <div className="wall-ctl">
              <button
                type="button"
                className="wall-ctl-big"
                aria-label={view.state === 'playing' ? 'Pause' : 'Play'}
                aria-busy={busy}
                disabled={busy}
                onClick={() => onMedia(view.entityId, view.state === 'playing' ? 'pause' : 'play')}
              >
                {view.state === 'playing' ? PAUSE : PLAY}
              </button>
            </div>
          </div>
        )}
        {problem ? <p className="wall-music-line" role="alert">{problem}</p> : null}
      </section>
    );
  }

  const state = live.state;
  const { chips, more } = wallMusicChips(state.lists);
  const chosenNames = state.rooms.filter((r) => chosen.includes(r.id) && r.playable).map((r) => r.name);
  const where = chosenNames.length ? chosenNames.join(' + ') : state.rooms.find((r) => r.id === state.home)?.name ?? 'the Kitchen';
  const play = (list: WallMusicList) => {
    const rooms = wallPlayRooms(state, chosen);
    live.run((confirmation) => api.panelMusicPlay(list.id, rooms, confirmation));
  };
  const control = (action: 'play' | 'pause' | 'next' | 'back') => {
    if (!np) return;
    if (action === 'pause') setPausedHere({ room: np.room, at: Date.now() });
    live.run(() => api.panelMusicControl(np.room, action));
  };
  const lost = !state.connected && !np;
  return (
    <>
      <section className="wall-card wall-music" data-wall-card="music" data-music="live" data-rotating={all.length > 1 ? 'true' : undefined} data-fading={fading ? 'true' : undefined} data-playing={np?.state === 'playing' ? 'true' : 'false'} aria-label="Media">
        <h2 className="wall-label">Media {np ? <em>{np.rooms} · {np.state === 'playing' ? 'Playing' : 'Paused'}{np.playable ? '' : ' · view only'}</em> : null}</h2>
        {all.length > 1 ? (
          <button type="button" className="wall-np-count" data-music="rotate" aria-label={`Showing ${slot + 1} of ${all.length} playing. Show the next`}
            onClick={() => { setTurn(slot + 1); setTaps((n) => n + 1); }}>{slot + 1} / {all.length}</button>
        ) : null}
        {np ? (
          <div className="wall-np">
            <div className="wall-disc" aria-hidden="true" />
            <div className="wall-np-words"><b>{np.title}</b><span>{np.by}</span></div>
            {np.playable ? <div className="wall-ctl">
              <button type="button" className="wall-ctl-small" aria-label="Back" data-music="back" disabled={live.busy} onClick={() => control('back')}>{BACK}</button>
              <button
                type="button"
                className="wall-ctl-big"
                data-music="toggle"
                aria-label={np.state === 'playing' ? 'Pause' : 'Play'}
                aria-busy={live.busy}
                disabled={live.busy}
                onClick={() => control(np.state === 'playing' ? 'pause' : 'play')}
              >
                {np.state === 'playing' ? PAUSE : PLAY}
              </button>
              <button type="button" className="wall-ctl-small" aria-label="Next" data-music="next" disabled={live.busy} onClick={() => control('next')}>{NEXT}</button>
            </div> : null}
          </div>
        ) : (
          <div className="wall-np wall-np-idle">
            <div className="wall-disc" aria-hidden="true" />
            <div>
              <b>{lost ? 'Not sure what is playing' : 'Nothing playing'}</b>
              <span>{lost ? 'The speakers are not answering' : state.lists.length ? `Tap a list to play it in ${where}` : 'Heart a playlist in Music to play it here'}</span>
            </div>
          </div>
        )}
        <div className="wall-chips">
          {chips.map((list) => (
            <button key={list.id} type="button" className="wall-chip" data-music="list" disabled={live.busy} onClick={() => play(list)}>{list.title}</button>
          ))}
          {more ? <button type="button" className="wall-chip wall-chip-more" data-music="more" aria-label={`${more} more lists`} onClick={() => setOpen(true)}>More</button> : null}
          <button type="button" className="wall-chip wall-chip-rooms" data-music="rooms" onClick={() => setOpen(true)}>
            {chosenNames.length ? `Rooms · ${chosenNames.length}` : 'Rooms'}
          </button>
        </div>
        {live.problem ? <p className="wall-music-line" role="alert">{live.problem}</p> : null}
      </section>
      {open ? (
        <MusicSheet
          state={state}
          live={live}
          nowPlaying={np}
          chosen={chosen}
          onChosen={setChosen}
          onPlay={(list) => { play(list); setOpen(false); }}
          onClose={() => setOpen(false)}
        />
      ) : null}
      {live.question ? <MusicAsk question={live.question} /> : null}
    </>
  );
}
