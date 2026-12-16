/**
 * How a photograph sits in a frame that is not its shape. A photo near the frame's shape fills it (the crop
 * is small); one far from it, a portrait in a wide frame above all, is shown whole over a soft blurred copy
 * of itself, so nothing of the picture is cut off. One rule for the Daily Planet's lead and the
 * "on this day" tile; each measures its own frame.
 */

/** The share of the photograph that fill keeps below which the whole photograph is shown instead. */
export const FILL_KEEPS_AT_LEAST = 0.78;

export type PhotoFit = 'fill' | 'whole';

/** Fill keeps min(r, f) / max(r, f) of the photo's area, r the photo's width over height and f the frame's. */
export function photoFit(photoW: number, photoH: number, frameW: number, frameH: number): PhotoFit {
  const ok = [photoW, photoH, frameW, frameH].every((n) => Number.isFinite(n) && n > 0);
  if (!ok) return 'fill';
  const r = photoW / photoH;
  const f = frameW / frameH;
  return Math.min(r, f) / Math.max(r, f) >= FILL_KEEPS_AT_LEAST ? 'fill' : 'whole';
}

/** The fit of a loaded image in the box it sits in; fill until both are known. */
export function fitOfImage(img: HTMLImageElement | null): PhotoFit {
  const box = img?.parentElement;
  if (!img || !box) return 'fill';
  return photoFit(img.naturalWidth, img.naturalHeight, box.clientWidth, box.clientHeight);
}
