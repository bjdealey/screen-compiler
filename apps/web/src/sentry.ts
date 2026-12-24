import * as Sentry from '@sentry/react';
import config from '../../../sentry.config.json';

/** Integrations that would record what the owner types or sees: console output, session replay. */
const LEFT_OUT = new Set(['Console', 'Replay', 'ReplayCanvas']);

/** Takes request data off an event before it leaves the browser. */
export function scrubEvent<T extends Sentry.ErrorEvent>(event: T): T {
  if (event.request) delete event.request.data;
  return event;
}

/**
 * Drops the breadcrumbs that hold what was typed into a field. In the others about the page, an
 * element's attributes go: labels there name uploaded files and components.
 */
export function dropInputBreadcrumbs(breadcrumb: Sentry.Breadcrumb): Sentry.Breadcrumb | null {
  if (breadcrumb.category === 'ui.input') return null;
  const namesAttributes =
    breadcrumb.category?.startsWith('ui.') && breadcrumb.message?.includes('="');
  return namesAttributes ? { ...breadcrumb, message: '(element)' } : breadcrumb;
}

/** What the SDK may collect: none of it (see apps/api/src/sentry.ts for why these keys). */
export const NO_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  stackFrameVariables: false,
} satisfies Sentry.BrowserOptions['dataCollection'];

/** The spec's `sendDefaultPii: false`, in by spread because version 11 dropped the option. */
const SEND_DEFAULT_PII = { sendDefaultPii: false };

/**
 * The settings from spec/interfaces.md section 7. In `@sentry/react` 11 console breadcrumbs come
 * from the Console integration, not an option of the Breadcrumbs one, so the default Console
 * integration is removed. There is no Replay integration to add.
 */
export function sentryOptions(
  dsn: string,
  release: string,
  environment: string,
): Sentry.BrowserOptions {
  return {
    dsn,
    release,
    environment,
    ...SEND_DEFAULT_PII,
    dataCollection: NO_DATA_COLLECTION,
    integrations: (defaults) => defaults.filter((integration) => !LEFT_OUT.has(integration.name)),
    beforeBreadcrumb: dropInputBreadcrumbs,
    beforeSend: scrubEvent,
  };
}

/** A stack frame as V8 (`    at fn (url:1:2)`) or Firefox and Safari (`fn@url:1:2`) write it. */
const FRAME = /^(?: {4}at .*:\d+:\d+\)?|[^@]*@(?:https?|file|blob):.*:\d+:\d+)$/;

/** An error's name and stack frames, without its message, which may quote uploaded content. */
function withoutMessage(cause: unknown): { name: string; frames: string[] } {
  const { name, message, stack } = (cause ?? {}) as Partial<Error>;
  const text = typeof stack === 'string' ? stack : '';
  const rest = message ? text.split(message).join('') : text;
  return {
    name: typeof name === 'string' && /^[A-Za-z]*Error$/.test(name) ? name : 'Error',
    frames: rest.split('\n').filter((line) => FRAME.test(line)),
  };
}

/**
 * Reports an unexpected failure. `message` must be fixed text, never built from the project or
 * from an error. Of `cause` only the name and the stack frames are sent. The preview frame must
 * not use this: errors from uploaded code stay in the browser.
 */
export function reportError(message: string, cause?: unknown): void {
  const report = new Error(message);
  const { name, frames } = withoutMessage(cause);
  report.name = name;
  if (frames.length > 0) report.stack = [`${name}: ${message}`, ...frames].join('\n');
  Sentry.captureException(report);
}

/** Starts Sentry once sentry.config.json has a DSN (it isn't secret, so it's committed). */
export function initSentry(): void {
  if (!config.dsn) return;
  Sentry.init(sentryOptions(config.dsn, __RELEASE__, __ENVIRONMENT__));
}
