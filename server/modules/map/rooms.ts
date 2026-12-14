import { MAP_PLAN } from './plan.ts';

export type MapRoom = {
  id: string;
  label: string;
  floor: 1 | 2;
  cx: number;
  cy: number;
};

const ROOM_LABELS = [
  ['patio', 'Patio'],
  ['kitchen', 'Kitchen'],
  ['kitchen2', 'Second Kitchen'],
  ['garage', 'Garage'],
  ['sunroom', 'Sunroom'],
  ['utilities', 'Utilities'],
  ['passage', 'Back Hall'],
  ['office', 'Office'],
  ['living', 'Living Room'],
  ['toy', 'Toy Room'],
  ['closets', 'Closets'],
  ['bedroom', 'Bedroom'],
  ['foyer', 'Foyer'],
  ['closet', 'Closet'],
  ['hallway', 'Hallway'],
  ['hallbath', 'Hall Bath'],
  ['masterbath', 'Master Bath'],
  ['master', 'Master Bedroom'],
  ['porch', 'Front Porch'],
  ['pool', 'Pool'],
] as const;

export const ROOMS: readonly MapRoom[] = ROOM_LABELS.map(([id, label]) => {
  const geometry = MAP_PLAN.rooms[id as keyof typeof MAP_PLAN.rooms];
  if (!geometry) throw new Error(`No generated Map room: ${id}`);
  return { id, label, floor: geometry.floor,
    cx: geometry.center.x / MAP_PLAN.canvas.width * 100,
    cy: geometry.center.y / MAP_PLAN.canvas.height * 100 };
});

export const ROOM_BY_ID: ReadonlyMap<string, MapRoom> = new Map(
  ROOMS.map((room) => [room.id, room]),
);

export type MapArea = {
  id: string;
  label: string;
};

// Zones a spell can apply to that are bigger than one room but smaller than
// the whole house. Ids share a namespace with ROOMS ids and must not collide.
export const AREAS = [
  { id: 'downstairs', label: 'Downstairs' },
  { id: 'upstairs', label: 'Upstairs' },
  { id: 'outside', label: 'Outside' },
] as const satisfies readonly MapArea[];
