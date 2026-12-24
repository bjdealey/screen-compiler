import * as Sentry from '@sentry/node';
import config from '../../../sentry.config.json' with { type: 'json' };
import type { Release } from '../../../scripts/release.ts';

/**
 * Takes what can hold uploaded content off an event before it leaves the process. The HTTP
 * integration is also told to attach no request body (`maxRequestBodySize: 'none'`), so this is
 * the second lock on the same door.
 */
export function scrubEvent<T extends Sentry.ErrorEvent>(event: T): T {
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
  }
  return event;
}

/**
 * What the SDK may collect: none of it. `@sentry/node` 11 replaced `sendDefaultPii` with these
 * per-category settings, so they are what keeps the request, its headers and cookies, the query
 * string and the local variables of stack frames (which could hold uploaded code) out of events.
 */
export const NO_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
} satisfies Sentry.NodeOptions['dataCollection'];

/**
 * The spec's `sendDefaultPii: false`. Version 11's option types no longer list it, so it goes in
 * by spread; it is `false` for any SDK that still reads it.
 */
const SEND_DEFAULT_PII = { sendDefaultPii: false };

/**
 * The settings from spec/interfaces.md section 7. `maxRequestBodySize` is what `@sentry/node`
 * 11 calls the spec's `maxIncomingRequestBodySize`.
 */
export function sentryOptions(dsn: string, release: Release): Sentry.NodeOptions {
  return {
    dsn,
    release: release.sha,
    environment: release.environment,
    ...SEND_DEFAULT_PII,
    dataCollection: NO_DATA_COLLECTION,
    integrations: [Sentry.httpIntegration({ maxRequestBodySize: 'none' })],
    beforeSend: scrubEvent,
  };
}

/**
 * Starts Sentry with sentry.config.json's DSN. A `SENTRY_DSN` variable replaces it, and set but
 * empty turns Sentry off: tests that start the server use that to stay out of the real project.
 * Returns whether it started.
 */
export function initSentry(release: Release): boolean {
  const dsn = process.env.SENTRY_DSN ?? config.dsn;
  if (!dsn) return false;
  Sentry.init(sentryOptions(dsn, release));
  return true;
}

export function reportError(error: unknown): void {
  Sentry.captureException(error);
}

/** Sends a fixed message (never anything a client sent) as a Sentry warning. */
export function reportMessage(message: string): void {
  Sentry.captureMessage(message, 'warning');
}
