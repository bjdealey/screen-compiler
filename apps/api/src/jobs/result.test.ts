import { describe, expect, test } from 'vitest';
import { ResultTooLarge, serializeWithin } from './result.ts';

describe('serializeWithin', () => {
  test('gives the JSON of a result within the limit, at the limit too', () => {
    const result = { a: ['b', 1, null], c: { d: true } };
    const json = JSON.stringify(result);

    expect(serializeWithin(result, json.length)).toBe(json);
    expect(() => serializeWithin(result, json.length - 1)).toThrow(ResultTooLarge);
  });

  test('counts bytes, not characters', () => {
    // Three characters of JSON, five bytes of UTF-8.
    expect(serializeWithin('€', 5)).toBe('"€"');
    expect(() => serializeWithin('€', 4)).toThrow(ResultTooLarge);
  });

  test('counts a string every time it is repeated, and stops before writing them all', () => {
    const text = 'x'.repeat(1_000);
    let read = 0;
    const items = Array.from({ length: 1_000 }, () => ({
      get text() {
        read += 1;
        return text;
      },
    }));

    expect(() => serializeWithin(items, 10_000)).toThrow(ResultTooLarge);
    expect(read).toBeLessThan(20);
  });
});
