import { describe, expect, test } from 'vitest';
import { FRAME_PRESETS, clampZoom, frameScale, isValidSide, sideProblem } from './scale.ts';

describe('FRAME_PRESETS', () => {
  test('are the phone, tablet and desktop sizes', () => {
    expect(FRAME_PRESETS.map((p) => p.frame)).toEqual([
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1280, height: 800 },
    ]);
  });
});

describe('isValidSide', () => {
  test.each([240, 241, 1280, 2560])('accepts %d', (n) => expect(isValidSide(n)).toBe(true));
  test.each([239, 2561, 0, -300, 300.5, Number.NaN, Infinity])('rejects %d', (n) =>
    expect(isValidSide(n)).toBe(false),
  );
});

describe('sideProblem', () => {
  test('is null for a valid side, with or without spaces', () => {
    expect(sideProblem('390')).toBeNull();
    expect(sideProblem(' 2560 ')).toBeNull();
  });
  test.each(['', '  ', 'abc', '239', '2561', '300.5'])('names the range for "%s"', (text) =>
    expect(sideProblem(text)).toContain('240 to 2560'),
  );
});

describe('clampZoom', () => {
  test('keeps the zoom between 50 and 100', () => {
    expect(clampZoom(20)).toBe(50);
    expect(clampZoom(75)).toBe(75);
    expect(clampZoom(150)).toBe(100);
    expect(clampZoom(Number.NaN)).toBe(100);
  });
});

describe('frameScale', () => {
  test('is 1 for a frame that fits at 100%', () => {
    expect(frameScale(390, 800, 100)).toBe(1);
  });
  test('scales a frame wider than the canvas to fit', () => {
    expect(frameScale(1280, 640, 100)).toBe(0.5);
    expect(frameScale(1000, 800, 100)).toBe(0.8);
  });
  test('the zoom sets the scale between 50 and 100%', () => {
    expect(frameScale(390, 800, 50)).toBe(0.5);
    expect(frameScale(390, 800, 75)).toBe(0.75);
    expect(frameScale(390, 800, 10)).toBe(0.5);
  });
  test('never exceeds either the fit or the zoom', () => {
    expect(frameScale(1000, 800, 50)).toBe(0.5);
    expect(frameScale(1280, 640, 100)).toBe(0.5);
    expect(frameScale(2560, 640, 100)).toBe(0.25);
  });
  test('uses the zoom alone while the canvas has no known width', () => {
    expect(frameScale(1280, 0, 80)).toBe(0.8);
  });
});
