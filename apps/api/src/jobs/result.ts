/** Thrown by a handler whose answer is larger than the server sends. */
export class ResultTooLarge extends Error {}

/**
 * A job's result as JSON of at most `maxBytes`. Workers serialize their own answer, so that an
 * oversized one is refused there and the main thread only ever copies a bounded string: a small
 * request can make a huge answer, by having one long text repeated by many components.
 */
export function serializeWithin(value: unknown, maxBytes: number): string {
  // A lower bound on the bytes written so far: it stops the serializing early, before the
  // repeated texts have been written out in full.
  let written = 0;
  const json = JSON.stringify(value, function (this: unknown, key: string, item: unknown) {
    if (!Array.isArray(this)) written += key.length;
    written += typeof item === 'string' ? item.length : 1;
    if (written > maxBytes) throw new ResultTooLarge();
    return item;
  });
  if (Buffer.byteLength(json) > maxBytes) throw new ResultTooLarge();
  return json;
}
