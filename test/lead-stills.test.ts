import { expect, test } from 'bun:test';
import type { PensieveSlide } from '../client/src/api.ts';
import { leadCaption, leadHeadline, withStills } from '../client/src/wall/front/front.ts';
import { photoCard } from '../client/src/wall/home/photo.ts';

const slide = (n: number, extra: Partial<PensieveSlide> = {}): PensieveSlide =>
  ({ year: 2019, ago: 'seven years ago', people: [], place: null, src: `/api/panel/m/pensieve/asset/${n}/preview`, ...extra });
const NOW = new Date('2026-12-15T18:00:00Z');

test('the Live Photos lead, then every other slide as a still; a refused clip leaves its photo on as a still', () => {
  const a = slide(1); const b = slide(2); const c = slide(3);
  const order = withStills([{ slide: b, motion: '/api/panel/m/pensieve/motion/b' }], [a, b, c]);
  expect(order.map((e) => [e.slide.src, e.motion])).toEqual([[b.src, '/api/panel/m/pensieve/motion/b'], [a.src, null], [c.src, null]]);
  expect(withStills([], [a]).map((e) => e.motion)).toEqual([null]);
  expect(withStills([], [])).toEqual([]);
});

test('only the wall\'s own Pensieve addresses lead', () => {
  expect(withStills([], [slide(1, { src: 'https://example.com/x.jpg' })])).toEqual([]);
});

test('a photo from the month is worded as the month\'s, never as today\'s', () => {
  expect(leadHeadline(2019, NOW)).toBe('Seven Years Ago Today');
  expect(leadHeadline(2019, NOW, 'month')).toBe('Seven Years Ago This Month');
  expect(leadHeadline(2026, NOW, 'month')).toBe('Earlier This Month');
  expect(leadCaption(slide(1), NOW).when).toContain('December 15, 2019');
  const month = leadCaption(slide(1, { from: 'month' }), NOW).when;
  expect(month).toContain('December 2019');
  expect(month).not.toContain('15');
});

test('the home card names the month for a month photo', () => {
  const block = { status: 'ok' as const, asOf: null, slides: [slide(1, { from: 'month' })] };
  expect(photoCard(block, 0)).toMatchObject({ kind: 'photo', caption: 'This month, 2019' });
  expect(photoCard({ ...block, slides: [slide(1)] }, 0)).toMatchObject({ caption: 'On this day, 2019' });
});
