import type { Context } from 'hono';

/** The origin Sentry's SDK posts events to, taken from the DSN. Empty when there's no usable DSN. */
export function sentryIngestOrigin(dsn: string | undefined): string {
  if (!dsn) return '';
  try {
    const url = new URL(dsn);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : '';
  } catch {
    return '';
  }
}

/** The editor's policy (interfaces.md section 8): no unsafe-eval, and no framing by anyone. */
export function editorCsp(sentryOrigin: string): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "frame-src 'self'",
    `connect-src ${["'self'", sentryOrigin].filter(Boolean).join(' ')}`,
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * The preview frame's policy: an opaque-origin sandbox that may run uploaded components
 * (unsafe-eval) but can't reach the network.
 */
export const PREVIEW_CSP = [
  'sandbox allow-scripts',
  "default-src 'none'",
  "script-src 'self' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data:',
  "connect-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ');

/**
 * For files found in /assets/: Vite names each by its content hash, so a new build never reuses a
 * name and a browser may keep one for a year. Pages never get it, and nor does a missing asset,
 * which the editor page answers.
 */
export const ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/**
 * Browsers that have seen this use HTTPS for the host for a year. No includeSubDomains or
 * preload: a custom domain added later shouldn't force HTTPS on its owner's other hosts.
 * Browsers ignore it over plain HTTP, so local runs are unaffected.
 */
export const HSTS = 'max-age=31536000';

/** A source map: Sentry gets them at release time, and nothing else should. */
export function isSourceMapPath(path: string): boolean {
  return path.endsWith('.map');
}

function isApiPath(path: string): boolean {
  return path === '/api' || path.startsWith('/api/');
}

/**
 * Sets the section 8 headers on every response, after the route ran so errors and 404s get them
 * too. /api/* never gets CORS or a page policy: it's same-origin JSON.
 */
export function securityHeaders(sentryDsn: string | undefined) {
  const editor = editorCsp(sentryIngestOrigin(sentryDsn));
  return async (c: Context, next: () => Promise<void>) => {
    await next();
    const path = c.req.path;
    const headers = c.res.headers;
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('Strict-Transport-Security', HSTS);
    if (isApiPath(path)) return;
    headers.set('Content-Security-Policy', path === '/preview.html' ? PREVIEW_CSP : editor);
    // The preview frame's opaque origin loads Vite's `crossorigin` module scripts from here.
    if (path.startsWith('/assets/')) headers.set('Access-Control-Allow-Origin', '*');
  };
}
