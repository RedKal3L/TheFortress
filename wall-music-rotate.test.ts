import { describe, expect, test } from 'bun:test';
import type { WallMusicRoom, WallMusicState } from '../client/src/api.ts';
import { wallNowPlaying, wallNowPlayingAll } from '../client/src/wall/home/music-live.ts';

const room = (id: string, name: string, extra: Partial<WallMusicRoom> = {}): WallMusicRoom => ({
  id, name, state: 'Idle', playable: true, reason: null, title: '', artist: '', volume: 0.3, members: [id], group_names: [name], ...extra,
});
const house = (rooms: WallMusicRoom[]): WallMusicState => ({ connected: true, rooms, lists: [], home: rooms[0]!.id });

describe('the media card turns through everything that plays', () => {
  const state = house([
    room('a', 'Kitchen', { state: 'Playing', title: 'One' }),
    room('b', 'Office', { state: 'Playing', title: 'Two', playable: false }),
    room('c', 'Sunroom', { state: 'Paused', title: 'Three' }),
    room('d', 'Study', { state: 'Offline', playable: false }),
  ]);

  test('lists each playing room once, in house order, and leaves paused and offline out', () => {
    expect(wallNowPlayingAll(state).map((n) => n.room)).toEqual(['a', 'b']);
  });
  test('a device the wall cannot drive says so', () => {
    expect(wallNowPlayingAll(state).map((n) => n.playable)).toEqual([true, false]);
  });
  test('the room the wall paused stays in the turn, first', () => {
    expect(wallNowPlayingAll(state, 'c', 'c').map((n) => n.room)).toEqual(['c', 'a', 'b']);
  });
  test('with nothing playing it falls back to the one paused room, as before', () => {
    const quiet = house([room('a', 'Kitchen'), room('c', 'Sunroom', { state: 'Paused', title: 'Three' })]);
    expect(wallNowPlayingAll(quiet).map((n) => n.room)).toEqual(['c']);
    expect(wallNowPlaying(quiet)).toMatchObject({ room: 'c', state: 'paused' });
    expect(wallNowPlayingAll(house([room('a', 'Kitchen')]))).toEqual([]);
  });
  test('a group plays once, by its leader', () => {
    const group = house([
      room('a', 'Kitchen', { state: 'Playing', title: 'One', members: ['a', 'b'] }),
      room('b', 'Office', { state: 'Playing', title: 'One', members: ['a', 'b'] }),
    ]);
    expect(wallNowPlayingAll(group)).toHaveLength(1);
    expect(wallNowPlayingAll(group)[0]).toMatchObject({ room: 'a', rooms: 'Kitchen + 1 room' });
  });
});
