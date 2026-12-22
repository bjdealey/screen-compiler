// Frame sizes and the scale the canvas draws the frame at. Pure, so the rules are testable
// without a browser.

export interface FrameSize {
  width: number;
  height: number;
}

export const MIN_SIDE = 240;
export const MAX_SIDE = 2560;
export const MIN_ZOOM = 50;
export const MAX_ZOOM = 100;

export const FRAME_PRESETS: readonly { name: string; frame: FrameSize }[] = [
  { name: 'Phone', frame: { width: 390, height: 844 } },
  { name: 'Tablet', frame: { width: 768, height: 1024 } },
  { name: 'Desktop', frame: { width: 1280, height: 800 } },
];

/** True for a whole number a frame side can be. */
export function isValidSide(side: number): boolean {
  return Number.isInteger(side) && side >= MIN_SIDE && side <= MAX_SIDE;
}

/** Why `text` isn't a frame side, or null if it is one. */
export function sideProblem(text: string): string | null {
  const side = text.trim() === '' ? Number.NaN : Number(text);
  return isValidSide(side) ? null : `a side is a whole number from ${MIN_SIDE} to ${MAX_SIDE}`;
}

/** Keeps a zoom percentage between 50 and 100; anything that isn't a number is 100. */
export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MAX_ZOOM;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(zoom)));
}

/**
 * The scale to draw a frame at. A frame wider than the space it has is scaled down to fit it,
 * and the zoom (a percentage) never lets it be larger than that. When the space isn't known
 * (0 or less) only the zoom applies.
 */
export function frameScale(frameWidth: number, availableWidth: number, zoom: number): number {
  const fit = availableWidth > 0 && frameWidth > availableWidth ? availableWidth / frameWidth : 1;
  return Math.min(fit, clampZoom(zoom) / 100);
}
