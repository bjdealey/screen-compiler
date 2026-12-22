import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { comparePngs, MAX_DIFFERING_RATIO } from './pixels.ts';

/** A solid white PNG, with some pixels (by index) painted black. */
function image(width: number, height: number, black: number[] = []): Buffer {
  const png = new PNG({ width, height });
  png.data.fill(255);
  for (const pixel of black) png.data.fill(0, pixel * 4, pixel * 4 + 3);
  return PNG.sync.write(png);
}

describe('comparePngs', () => {
  it('finds identical images equal', () => {
    const result = comparePngs(image(10, 10), image(10, 10));
    expect(result).toMatchObject({ differing: 0, total: 100, ratio: 0, sameSize: true });
  });

  it('counts the pixels that differ', () => {
    const result = comparePngs(image(10, 10), image(10, 10, [0, 1, 2, 3, 4]));
    expect(result.differing).toBe(5);
    expect(result.ratio).toBeCloseTo(0.05);
  });

  it('is over the limit at one pixel in a thousand and under it at none', () => {
    expect(MAX_DIFFERING_RATIO).toBe(0.001);
    const over = comparePngs(
      image(100, 100),
      image(
        100,
        100,
        Array.from({ length: 11 }, (_, i) => i),
      ),
    );
    expect(over.ratio).toBeGreaterThan(MAX_DIFFERING_RATIO);
    const within = comparePngs(
      image(100, 100),
      image(
        100,
        100,
        Array.from({ length: 10 }, (_, i) => i),
      ),
    );
    expect(within.ratio).toBeLessThanOrEqual(MAX_DIFFERING_RATIO);
  });

  it('treats images of different sizes as entirely different', () => {
    const result = comparePngs(image(10, 10), image(10, 11));
    expect(result).toMatchObject({ sameSize: false, ratio: 1 });
  });

  it('draws the differences into a PNG', () => {
    const result = comparePngs(image(10, 10), image(10, 10, [0]));
    const diff = PNG.sync.read(result.diffPng);
    expect([diff.width, diff.height]).toEqual([10, 10]);
  });
});
