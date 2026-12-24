import * as Sentry from '@sentry/react';
import { afterEach, describe, expect, test } from 'vitest';
import {
  NO_DATA_COLLECTION,
  dropInputBreadcrumbs,
  reportError,
  scrubEvent,
  sentryOptions,
} from './sentry.ts';
import { captureSentry } from './sentryFakes.ts';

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

  test('take element attributes, which can name uploaded files, out of click breadcrumbs', () => {
    const click = {
      category: 'ui.click',
      message: `li > button[aria-label="Delete src/${MARKER}.tsx"]`,
    };
    expect(dropInputBreadcrumbs(click)).toEqual({ category: 'ui.click', message: '(element)' });
    const fetched = { category: 'fetch', message: 'a="b"' };
    expect(dropInputBreadcrumbs(fetched)).toBe(fetched);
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

describe('reportError', () => {
  afterEach(async () => {
    await Sentry.close();
  });

  /** The frames the SDK read from the one error sent. */
  async function sentBy(cause: unknown) {
    const sentry = captureSentry();
    reportError('A fixed message.', cause);
    expect(await sentry.reports()).toEqual(['A fixed message.']);
    expect(sentry.wire()).not.toContain(MARKER);
    return sentry.wire();
  }

  test('sends the cause’s stack frames and name, but not its message', async () => {
    const cause = new TypeError(`line one ${MARKER}\n    at ${MARKER} (file.js:1:2)`);
    cause.stack = `TypeError: ${cause.message}\n    at readIt (https://example.test/a.js:3:14)`;
    const wire = await sentBy(cause);
    expect(wire).toContain('"type":"TypeError"');
    expect(wire).toContain('"function":"readIt"');
    expect(wire).toContain('"lineno":3');
  });

  test('reads the stacks Firefox and Safari write', async () => {
    const cause = new Error(MARKER);
    cause.stack = `readIt@https://example.test/a.js:3:14\n@https://example.test/a.js:9:1`;
    expect(await sentBy(cause)).toContain('"function":"readIt"');
  });

  test('leaves out a header that no longer matches the cause’s message', async () => {
    const cause = new Error('before');
    cause.stack = `Error: ${MARKER}@example.test:1:2\n    at readIt (https://example.test/a.js:3:14)`;
    cause.message = 'after';
    expect(await sentBy(cause)).toContain('"function":"readIt"');
  });

  test.each([
    ['a thrown string', MARKER],
    ['nothing', undefined],
    ['a name that isn’t an error’s', Object.assign(new Error('x'), { name: MARKER })],
  ])('sends the fixed message alone for %s', async (_what, cause) => {
    expect(await sentBy(cause)).toContain('"type":"Error"');
  });
});
