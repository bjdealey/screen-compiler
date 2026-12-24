/** What the test error says. Fixed, so its Sentry event is easy to find. */
export const DEBUG_SENTRY_MESSAGE = 'debug-sentry: a test error thrown on purpose';

/**
 * GET /api/debug-sentry: fails the way an unexpected bug would, to show that the API's errors
 * reach Sentry with a readable stack trace. The app mounts it outside production only.
 */
export function debugSentryRoute(): never {
  throw new Error(DEBUG_SENTRY_MESSAGE);
}
