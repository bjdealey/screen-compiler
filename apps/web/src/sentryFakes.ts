import * as Sentry from '@sentry/react';
import { sentryOptions } from './sentry.ts';

interface SentEvent {
  exception?: { values?: { type?: string; value?: string }[] };
}

/**
 * Starts the real SDK with the editor's settings and a transport that keeps what would have been
 * sent, so a test sees exactly what would leave the browser. Call `Sentry.close()` after it.
 */
export function captureSentry() {
  const envelopes: unknown[] = [];
  Sentry.init({
    ...sentryOptions('https://key@example.test/1', 'abc', 'test'),
    transport: () => ({
      send: (envelope) => {
        envelopes.push(envelope);
        return Promise.resolve({});
      },
      flush: () => Promise.resolve(true),
    }),
  });
  return {
    /** Everything sent so far, as text: what a test searches for uploaded content. */
    wire: () => JSON.stringify(envelopes),
    /** The message of each error sent so far. */
    async reports(): Promise<string[]> {
      await Sentry.flush(1000);
      return (envelopes as [unknown, [{ type: string }, SentEvent][]][])
        .flatMap(([, items]) => items)
        .filter(([header]) => header.type === 'event')
        .map(([, event]) => event.exception?.values?.[0]?.value ?? '');
    },
  };
}
