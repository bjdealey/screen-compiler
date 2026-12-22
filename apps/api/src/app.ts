import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { CONTRACT_HEADER, CONTRACT_VERSION } from '@screen-compiler/shared';
import type { Release } from '../../../scripts/release.ts';
import config from '../../../sentry.config.json' with { type: 'json' };
import { ApiFailure, internalError, validate, type BodySchema } from './errors.ts';
import { securityHeaders } from './headers.ts';
import {
  DEFAULT_LIMITS,
  RateLimiter,
  checkFileLimits,
  clientKey,
  isJsonContentType,
  readBodyText,
  type RequestLimits,
} from './limits.ts';

export interface AppOptions {
  release: Release;
  /** The built SPA (apps/web/dist), relative to the working directory. Omit to serve no files. */
  webDist?: string;
  onError?: (error: unknown) => void;
  /** The Sentry DSN whose ingest origin the editor may connect to. Defaults to sentry.config.json. */
  sentryDsn?: string;
  /** Tests may inject smaller limits. */
  limits?: Partial<RequestLimits>;
  /** The clock the rate limit reads, in ms. Tests inject their own. */
  now?: () => number;
}

/** What the /api/* checks leave for a route: who is asking, and the body they sent, parsed. */
export type ApiEnv = { Variables: { clientKey: string; body: unknown } };

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isApiPath(path: string): boolean {
  return path === '/api' || path.startsWith('/api/');
}

function socketAddress(c: Context): string | undefined {
  const env = c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined;
  return env?.incoming?.socket?.remoteAddress;
}

function failureResponse(c: Context, failure: ApiFailure): Response {
  return c.json(failure.body(), failure.status, failure.headers);
}

/** A route's request body, once the /api/* checks have read it, checked against its schema. */
export function requestBody<T>(c: Context<ApiEnv>, schema: BodySchema<T>): T {
  return validate(schema, c.get('body'));
}

/** The whole product behind one Railway service: /healthz, /api/* and the SPA. */
export function createApp({
  release,
  webDist,
  onError,
  sentryDsn = config.dsn,
  limits,
  now,
}: AppOptions) {
  const app = new Hono<ApiEnv>();
  const effective: RequestLimits = { ...DEFAULT_LIMITS, ...limits };
  const rateLimiter = new RateLimiter(effective.requestsPerMinute, now);

  app.use('*', securityHeaders(sentryDsn));

  // Railway switches traffic to a new deploy only after this returns 2xx; the release smoke
  // check waits until it reports the SHA it just deployed.
  app.get('/healthz', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json({ status: 'ok', sha: release.sha, version: release.version });
  });

  // Every /api/* answer is private and same-origin only: no cache, and no CORS headers (nothing
  // here adds any). It's set after the route ran so errors get it too.
  const apiGuard = async (c: Context<ApiEnv>, next: () => Promise<void>) => {
    await next();
    c.res.headers.set('Cache-Control', 'no-store');
  };

  const apiChecks = async (c: Context<ApiEnv>, next: () => Promise<void>) => {
    const key = clientKey(c.req.raw.headers, socketAddress(c));
    c.set('clientKey', key);

    const limited = rateLimiter.hit(key);
    if (limited) {
      throw new ApiFailure(
        'RATE_LIMITED',
        'Too many requests from this client. Please wait a moment and try again.',
        { retryAfter: limited.retryAfter },
        { 'Retry-After': String(limited.retryAfter) },
      );
    }

    if (c.req.header(CONTRACT_HEADER) !== String(CONTRACT_VERSION)) {
      throw new ApiFailure(
        'CLIENT_OUTDATED',
        'This copy of the editor is out of date. Reload the page to get the current one.',
        { expected: CONTRACT_VERSION },
      );
    }

    if (BODY_METHODS.has(c.req.method)) {
      if (!isJsonContentType(c.req.header('content-type'))) {
        throw new ApiFailure('UNSUPPORTED_MEDIA_TYPE', 'The request must be application/json.');
      }
      const text = await readBodyText(c.req.raw, effective.maxBodyBytes);
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        throw new ApiFailure('INVALID_JSON', 'The request body isn’t valid JSON.');
      }
      checkFileLimits(body, effective);
      c.set('body', body);
    }
    await next();
  };

  // '/api/*' also matches '/api' itself, so register once or the checks run twice.
  app.use('/api/*', apiGuard);
  app.use('/api/*', apiChecks);

  if (webDist) {
    const files = serveStatic({ root: webDist });
    const index = serveStatic({ path: `${webDist}/index.html` });
    app.use('/*', (c, next) => (isApiPath(c.req.path) ? next() : files(c, next)));
    app.get('*', (c, next) => (isApiPath(c.req.path) ? next() : index(c, next)));
  }

  app.notFound((c) => {
    if (isApiPath(c.req.path)) {
      return failureResponse(c, new ApiFailure('NOT_FOUND', 'There is no such API route.'));
    }
    return c.text('404 Not Found', 404);
  });

  app.onError((error, c) => {
    const response = (() => {
      if (error instanceof ApiFailure) return failureResponse(c, error);
      onError?.(error);
      return failureResponse(c, internalError());
    })();
    if (isApiPath(c.req.path)) response.headers.set('Cache-Control', 'no-store');
    return response;
  });
  return app;
}
