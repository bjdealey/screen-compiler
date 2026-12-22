import * as Sentry from '@sentry/react';
import { afterEach, describe, expect, test } from 'vitest';
import { NO_DATA_COLLECTION, dropInputBreadcrumbs, scrubEvent, sentryOptions } from './sentry.ts';

type Integration = Extract<NonNullable<Sentry.BrowserOptions['integrations']>, unknown[]>[number];

const MARKER = 'UPLOADED-MARKER-4821';

function integrationsOf(names: string[]) {
  const options = sentryOptions('https://key@example.test/1', 'abc', 'test');
  const pick = options.integrations as (defaults: Integration[]) => Integration[];
  return pick(names.map((name) => ({ name }))).map((integration) => integration.name);
}

describe('the editor’s Sentry settings', () => {
  test('send no personal data and carry the release and environment', () => {
    expect(sentryOptions('https://key@example.test/1', 'abc', 'test')).toMatchObject({
      dsn: 'https://key@example.test/1',
      release: 'abc',
      environment: 'test',
      sendDefaultPii: false,
      dataCollection: NO_DATA_COLLECTION,
    });
    expect(NO_DATA_COLLECTION).toMatchObject({ userInfo: false, cookies: false, httpBodies: [] });
  });

  test('turn console breadcrumbs off and leave session replay out, keeping the rest', () => {
    expect(
      integrationsOf(['Console', 'Replay', 'ReplayCanvas', 'Breadcrumbs', 'GlobalHandlers']),
    ).toEqual(['Breadcrumbs', 'GlobalHandlers']);
  });

  test('drop ui.input breadcrumbs and keep the others', () => {
    expect(dropInputBreadcrumbs({ category: 'ui.input', message: MARKER })).toBeNull();
    const click = { category: 'ui.click', message: 'button' };
    expect(dropInputBreadcrumbs(click)).toBe(click);
    expect(sentryOptions('d', 'r', 'e').beforeBreadcrumb).toBe(dropInputBreadcrumbs);
  });

  test('beforeSend deletes request data and keeps the rest of the event', () => {
    const event = {
      type: undefined,
      message: 'boom',
      request: { url: 'https://example.test/', data: { files: [MARKER] } },
    } satisfies Sentry.ErrorEvent;
    const scrubbed = scrubEvent(event);
    expect(JSON.stringify(scrubbed)).not.toContain(MARKER);
    expect(scrubbed.request).toEqual({ url: 'https://example.test/' });
    expect(scrubbed.message).toBe('boom');
    expect(sentryOptions('d', 'r', 'e').beforeSend).toBe(scrubEvent);
  });

  test('beforeSend copes with an event that has no request', () => {
    expect(scrubEvent({ type: undefined, message: 'boom' })).toEqual({
      type: undefined,
      message: 'boom',
    });
  });
});

describe('with the real SDK', () => {
  afterEach(async () => {
    await Sentry.close();
  });

  test('no event reaches the transport with request data, an input breadcrumb or a console one', async () => {
    const sent: string[] = [];
    Sentry.init({
      ...sentryOptions('https://key@example.test/1', 'abc', 'test'),
      transport: () => ({
        send: (envelope) => {
          sent.push(JSON.stringify(envelope));
          return Promise.resolve({});
        },
        flush: () => Promise.resolve(true),
      }),
    });
    Sentry.addBreadcrumb({ category: 'ui.input', message: MARKER });
    console.log(MARKER);
    Sentry.getCurrentScope().addEventProcessor((event) => ({
      ...event,
      request: { url: 'https://example.test/', data: MARKER },
    }));
    Sentry.captureException(new Error('boom'));
    await Sentry.flush(1000);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('boom');
    expect(sent[0]).not.toContain(MARKER);
  });
});
