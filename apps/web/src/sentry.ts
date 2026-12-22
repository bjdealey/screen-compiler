import * as Sentry from '@sentry/react';
import config from '../../../sentry.config.json';

/** Integrations that would record what the owner types or sees: console output, session replay. */
const LEFT_OUT = new Set(['Console', 'Replay', 'ReplayCanvas']);

/** Takes request data off an event before it leaves the browser. */
export function scrubEvent<T extends Sentry.ErrorEvent>(event: T): T {
  if (event.request) delete event.request.data;
  return event;
}

/** Drops the breadcrumbs that hold what was typed into a field. */
export function dropInputBreadcrumbs(breadcrumb: Sentry.Breadcrumb): Sentry.Breadcrumb | null {
  return breadcrumb.category === 'ui.input' ? null : breadcrumb;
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

/** Starts Sentry once sentry.config.json has a DSN (it isn't secret, so it's committed). */
export function initSentry(): void {
  if (!config.dsn) return;
  Sentry.init(sentryOptions(config.dsn, __RELEASE__, __ENVIRONMENT__));
}
