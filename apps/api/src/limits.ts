import { LIMITS, appPathSchema, type Limits } from '@screen-compiler/shared';
import { ApiFailure, invalidBody } from './errors.ts';

export type RequestLimits = Pick<
  Limits,
  'maxBodyBytes' | 'maxTextFiles' | 'maxFileBytes' | 'requestsPerMinute'
>;

export const WINDOW_MS = 60_000;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

/**
 * Who a request is from, for the rate limit. Railway's edge appends the real address to
 * X-Forwarded-For, so the right-most entry is the one a client can't choose.
 */
export function clientKey(headers: Headers, socketAddress?: string): string {
  const forwarded = headers.get('x-forwarded-for')?.split(',').at(-1)?.trim();
  if (forwarded) return forwarded;
  const real = headers.get('x-real-ip')?.trim();
  if (real) return real;
  return socketAddress || 'unknown';
}

/** A fixed one-minute window per client, counted in memory. */
export class RateLimiter {
  private windowStart = 0;
  private counts = new Map<string, number>();

  private readonly perMinute: number;
  private readonly now: () => number;

  constructor(perMinute: number, now: () => number = Date.now) {
    this.perMinute = perMinute;
    this.now = now;
  }

  /** Counts a request. Returns the seconds to wait when this one is over the limit. */
  hit(key: string): { retryAfter: number } | null {
    const now = this.now();
    const start = now - (now % WINDOW_MS);
    if (start !== this.windowStart) {
      this.windowStart = start;
      this.counts.clear(); // the old window is over, so its counters can go
    }
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    if (count <= this.perMinute) return null;
    return { retryAfter: Math.max(1, Math.ceil((start + WINDOW_MS - now) / 1000)) };
  }
}

/** Whether a Content-Type header names application/json, in UTF-8 if it names a charset. */
export function isJsonContentType(header: string | undefined | null): boolean {
  if (!header) return false;
  const [type, ...params] = header.split(';').map((part) => part.trim().toLowerCase());
  if (type !== 'application/json') return false;
  return params.every(
    (param) => !param.startsWith('charset=') || /^charset="?utf-8"?$/.test(param),
  );
}

function tooLarge(limit: number, path?: string): ApiFailure {
  return new ApiFailure(
    'PAYLOAD_TOO_LARGE',
    'This request is larger than the API accepts.',
    path === undefined ? { limit } : { limit, path },
  );
}

/** Far past any real screen: 64 nodes deep is about 130 levels of JSON. */
const MAX_NESTING = 256;
/** Far past any real export: 2,000 nodes and 5,000 asset paths are about 60,000 values. */
export const MAX_EXPORT_VALUES = 200_000;

/**
 * Throws 422 when the parsed body holds more values, or nests deeper, than anything real does.
 * An export's body is copied to a worker and checked there, so this bounds what is copied: a
 * 5 MB list of millions of entries takes hundreds of MB to copy and check, and a body of
 * brackets overflows the stack.
 */
export function checkExportSize(body: unknown): void {
  let values = 0;
  // This recursion stops at MAX_NESTING, so it can't overflow.
  const walk = (value: unknown, depth: number): void => {
    values += 1;
    if (values > MAX_EXPORT_VALUES) throw invalidBody('holds too many values');
    if (typeof value !== 'object' || value === null) return;
    if (depth > MAX_NESTING) throw invalidBody('is nested too deeply');
    for (const inner of Object.values(value)) walk(inner, depth + 1);
  };
  walk(body, 1);
}

/**
 * Throws 413 when the parsed body's `assetPaths`, `aliases` or settings list is over its cap. This has to run
 * before the schema, which visits every entry of a list and reports each bad one however long the
 * list is: a 5 MB list of them runs the server out of memory. `files` is capped by
 * checkFileLimits.
 */
export function checkListLimits(body: unknown): void {
  if (typeof body !== 'object' || body === null) return;
  const { assetPaths, aliases, settings } = body as {
    assetPaths?: unknown;
    aliases?: unknown;
    settings?: { aliases?: unknown; globalStyles?: unknown } | null;
  };
  for (const [list, limit] of [
    [assetPaths, LIMITS.maxAssetPaths],
    [aliases, LIMITS.maxAliases],
    // An export's lists are inside its settings. A global stylesheet is one of the text files.
    [settings?.aliases, LIMITS.maxAliases],
    [settings?.globalStyles, LIMITS.maxTextFiles],
  ] as const) {
    if (Array.isArray(list) && list.length > limit) throw tooLarge(limit);
  }
}

/** Reads a request body as text, stopping as soon as it passes `maxBytes`. */
export async function readBodyText(request: Request, maxBytes: number): Promise<string> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge(maxBytes);
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw tooLarge(maxBytes);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return decoder.decode(bytes);
}

/** Throws 413 when the parsed body holds too many text files, or one that is too large. */
export function checkFileLimits(body: unknown, limits: RequestLimits): void {
  if (typeof body !== 'object' || body === null) return;
  const files = (body as { files?: unknown }).files;
  if (!Array.isArray(files)) return;
  if (files.length > limits.maxTextFiles) throw tooLarge(limits.maxTextFiles);
  for (const file of files) {
    if (typeof file !== 'object' || file === null) continue;
    const { path, content } = file as { path?: unknown; content?: unknown };
    if (typeof content !== 'string') continue;
    // A string with more UTF-16 units than the limit has at least as many bytes.
    if (
      content.length > limits.maxFileBytes ||
      encoder.encode(content).length > limits.maxFileBytes
    ) {
      // The path is the client's string and isn't validated yet, so name the file only when it is
      // a real AppPath (at most 260 characters); anything else is left out, never echoed.
      const named = appPathSchema.safeParse(path);
      throw tooLarge(limits.maxFileBytes, named.success ? named.data : undefined);
    }
  }
}

export const DEFAULT_LIMITS: RequestLimits = LIMITS;
