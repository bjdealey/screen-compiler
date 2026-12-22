import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

/** The most pixels that may differ between an export and its clean preview: 0.1%. */
export const MAX_DIFFERING_RATIO = 0.001;

export interface PixelComparison {
  /** Pixels pixelmatch found different, not counting anti-aliasing. */
  differing: number;
  total: number;
  /** `differing` as a share of `total`; 1 when the images aren't the same size. */
  ratio: number;
  sameSize: boolean;
  /** A PNG showing where the images differ. Empty (1 x 1) when their sizes differ. */
  diffPng: Buffer;
}

/** Compares two PNG screenshots pixel by pixel. */
export function comparePngs(expected: Buffer, actual: Buffer): PixelComparison {
  const a = PNG.sync.read(expected);
  const b = PNG.sync.read(actual);
  if (a.width !== b.width || a.height !== b.height) {
    return {
      differing: Math.max(a.width * a.height, b.width * b.height),
      total: Math.max(a.width * a.height, b.width * b.height),
      ratio: 1,
      sameSize: false,
      diffPng: PNG.sync.write(new PNG({ width: 1, height: 1 })),
    };
  }
  const { width, height } = a;
  const diff = new PNG({ width, height });
  const differing = pixelmatch(a.data, b.data, diff.data, width, height);
  const total = width * height;
  return {
    differing,
    total,
    ratio: differing / total,
    sameSize: true,
    diffPng: PNG.sync.write(diff),
  };
}
