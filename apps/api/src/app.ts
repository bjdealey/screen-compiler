import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { CONTRACT_HEADER, CONTRACT_VERSION } from '@screen-compiler/shared';
import type { Release } from '../../../scripts/release.ts';
import config from '../../../sentry.config.json' with { type: 'json' };
import { ApiFailure, internalError, validate, type BodySchema } from './errors.ts';
import { ASSET_CACHE_CONTROL, isSourceMapPath, securityHeaders } from './headers.ts';
import { readiness } from './health.ts';
import type { WorkerPool } from './jobs/pool.ts';
import { BusyMonitor, hashClientKey, logPath, type RequestLogEntry } from './requestLog.ts';
import {
  DEFAULT_LIMITS,
  RateLimiter,
  checkFileLimits,
  checkListLimits,
  clientKey,
  isJsonContentType,
  readBodyText,
  type RequestLimits,
} from './limits.ts';
import { analyzeRoute } from './routes/analyze.ts';
import { debugSentryRoute } from './routes/debugSentry.ts';
import { exportRoute } from './routes/export.ts';

/** What the app needs of the worker pool. */
export type AnalysisPool = Pick<WorkerPool, 'run' | 'warm'>;

export interface AppOptions {
  release: Release;
  /** The built SPA (apps/web/dist), relative to the working directory. Omit to serve no files. */
  webDist?: string;
  /** Runs the jobs. Without one there is no /api/analyze or /api/export, and /healthz is 503. */
  pool?: AnalysisPool;
  onError?: (error: unknown) => void;
  /** The Sentry DSN whose ingest origin the editor may connect to. Defaults to sentry.config.json. */
  sentryDsn?: string;
  /** Gets one entry per /api/* request. Left out, nothing is logged. */
  log?: (entry: RequestLogEntry) => void;
  /** Gets the fixed message sent when the API is answering 503 a lot. */
  onBusy?: (message: string) => void;
  /** Tests may inject smaller limits. */
  limits?: Partial<RequestLimits>;
  /** The clock the rate limit reads, in ms. Tests inject their own. */
  now?: () => number;
}

/** What the /api/* checks leave for a route: who is asking, and the body they sent, parsed. */
export type ApiEnv = {
  Variables: { clientKey: string; body: unknown; bodyBytes?: number; fileCount?: number };
};

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function isApiPath(path: string): boolean {
  return path === '/api' || path.startsWith('/api/');
}

function countFiles(body: unknown): number {
  const files = typeof body === 'object' && body !== null ? (body as { files?: unknown }).files : 0;
  return Array.isArray(files) ? files.length : 0;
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
  pool,
  onError,
  sentryDsn = config.dsn,
  log,
  onBusy,
  limits,
  now,
}: AppOptions) {
  const app = new Hono<ApiEnv>();
  const effective: RequestLimits = { ...DEFAULT_LIMITS, ...limits };
  const rateLimiter = new RateLimiter(effective.requestsPerMinute, now);
  const busy = new BusyMonitor((message) => onBusy?.(message), now);

  app.use('*', securityHeaders(sentryDsn));

  // Railway switches traffic to a new deploy only after this returns 2xx; the release smoke
  // check waits until it reports the SHA it just deployed.
  const checkReadiness = readiness({ webDist, pool });
  app.get('/healthz', (c) => {
    c.header('Cache-Control', 'no-store');
    const checks = checkReadiness();
    const ready = checks.webDist && checks.workers;
    return c.json(
      {
        status: ready ? 'ok' : 'starting',
        sha: release.sha,
        version: release.version,
        checks,
      },
      ready ? 200 : 503,
    );
  });

  // Every /api/* answer is private and same-origin only: no cache, and no CORS headers (nothing
  // here adds any). It's set after the route ran so errors get it too.
  const apiGuard = async (c: Context<ApiEnv>, next: () => Promise<void>) => {
    await next();
    c.res.headers.set('Cache-Control', 'no-store');
    c.res.headers.set('Content-Type', 'application/json; charset=utf-8');
  };

  // Runs outside everything else, so it sees the final status of answers the checks and the
  // error handler made too. It logs what the request was, never what it held.
  const requestLog = async (c: Context<ApiEnv>, next: () => Promise<void>) => {
    const started = performance.now();
    await next();
    const status = c.res.status;
    busy.record(status);
    if (!log) return;
    const declared = Number(c.req.header('content-length'));
    log({
      method: c.req.method,
      path: logPath(c.req.path),
      status,
      durationMs: Math.round(performance.now() - started),
      bodyBytes: c.get('bodyBytes') ?? (Number.isFinite(declared) ? declared : 0),
      fileCount: c.get('fileCount') ?? 0,
      client: hashClientKey(c.get('clientKey') ?? 'unknown'),
    });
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
      c.set('bodyBytes', Buffer.byteLength(text));
      c.set('fileCount', countFiles(body));
      checkFileLimits(body, effective);
      checkListLimits(body);
      c.set('body', body);
    }
    await next();
  };

  // '/api/*' also matches '/api' itself, so register once or the checks run twice.
  app.use('/api/*', requestLog);
  app.use('/api/*', apiGuard);
  app.use('/api/*', apiChecks);

  // Staging and local runs only: anyone could use it to fill production's Sentry quota.
  if (release.environment !== 'production') app.get('/api/debug-sentry', debugSentryRoute);

  if (pool) {
    app.post('/api/analyze', analyzeRoute(pool));
    app.post('/api/export', exportRoute(pool));
  }

  if (webDist) {
    const files = serveStatic({
      root: webDist,
      onFound: (_path, c) => {
        if (c.req.path.startsWith('/assets/')) c.header('Cache-Control', ASSET_CACHE_CONTROL);
      },
    });
    const index = serveStatic({ path: `${webDist}/index.html` });
    // The build keeps its source maps in dist for Sentry's upload; they're never served.
    app.use('/*', async (c, next) => {
      if (isApiPath(c.req.path)) return next();
      if (isSourceMapPath(c.req.path)) return c.notFound();
      return files(c, next);
    });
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
