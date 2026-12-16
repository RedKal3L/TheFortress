import { describe, expect, test } from 'bun:test';
import { photoFit } from '../client/src/wall/photo-fit.ts';

describe('photo fit', () => {
  test('a photo near the frame shape fills it', () => {
    expect(photoFit(1920, 1080, 1700, 1000)).toBe('fill');
    expect(photoFit(4000, 3000, 1500, 1000)).toBe('fill');
  });
  test('a portrait in a wide frame is shown whole', () => {
    expect(photoFit(3000, 4000, 1700, 1000)).toBe('whole');
    expect(photoFit(3000, 4000, 508, 292)).toBe('whole');
  });
  test('a 4:3 photo in the wide tile is shown whole, in a 3:2 page it fills', () => {
    expect(photoFit(4000, 3000, 508, 292)).toBe('whole');
    expect(photoFit(4000, 3000, 1500, 1000)).toBe('fill');
  });
  test('unknown sizes fill', () => {
    expect(photoFit(0, 0, 500, 300)).toBe('fill');
    expect(photoFit(4000, 3000, 0, 0)).toBe('fill');
  });
});
