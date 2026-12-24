import * as Sentry from '@sentry/node';
import { afterEach, describe, expect, test } from 'vitest';
import { CONTRACT_HEADER, CONTRACT_VERSION } from '@screen-compiler/shared';
import { ApiFailure } from './errors.ts';
import { createApp, type AppOptions } from './app.ts';
import {
  BUSY_ALERT_GAP_MS,
  BUSY_MESSAGE,
  BUSY_WINDOW_MS,
  hashClientKey,
  logPath,
  type RequestLogEntry,
} from './requestLog.ts';
import { DEBUG_SENTRY_MESSAGE } from './routes/debugSentry.ts';
import { NO_DATA_COLLECTION, reportError, scrubEvent, sentryOptions } from './sentry.ts';

type Integration = Extract<NonNullable<Sentry.NodeOptions['integrations']>, unknown[]>[number];

const MARKER = 'UPLOADED-MARKER-7391';
const dev = { sha: 'x', version: '0.0.0', environment: 'test' };
const HEADERS = {
  'Content-Type': 'application/json',
  [CONTRACT_HEADER]: String(CONTRACT_VERSION),
};

describe('Sentry never gets a request body', () => {
  afterEach(async () => {
    attached = undefined;
    await Sentry.close();
  });

  /** What the next event gets as its request, the way the HTTP integration would add it. */
  let attached: { data: string; cookies: Record<string, string> } | undefined;

  /** Starts the real SDK with the API's settings and a transport that keeps what it is handed. */
  function startSentry(override: Partial<Sentry.NodeOptions> = {}): string[] {
    const sent: string[] = [];
    Sentry.init({
      ...sentryOptions('https://key@example.test/1', dev),
      ...override,
      integrations: (defaults) => [
        ...(sentryOptions('d', dev).integrations as Integration[]),
        ...defaults.filter((integration) => integration.name === 'Dedupe'),
        {
          name: 'AttachRequest',
          processEvent: (event) =>
            attached
              ? { ...event, request: { url: 'https://example.test/api/boom', ...attached } }
              : event,
        },
      ],
      transport: () => ({
        send: (envelope) => {
          sent.push(JSON.stringify(envelope));
          return Promise.resolve({});
        },
        flush: () => Promise.resolve(true),
      }),
    });
    return sent;
  }

  /** A route that fails with the request's body and cookies waiting to go on the event. */
  async function force500() {
    const app = createApp({ release: dev, onError: reportError });
    app.post('/api/boom', (c) => {
      attached = { data: JSON.stringify(c.get('body')), cookies: { sid: MARKER } };
      throw new Error('boom');
    });
    const res = await app.request('/api/boom', {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({ files: [{ path: 'src/A.tsx', content: MARKER }] }),
    });
    await Sentry.flush(1000);
    return res;
  }

  test('a 500 whose request body holds a marker sends an event without it', async () => {
    const sent = startSentry();
    const res = await force500();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain(MARKER);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('boom');
    expect(sent[0]).not.toContain(MARKER);
  });

  test('the same test finds the marker when beforeSend is taken away', async () => {
    const sent = startSentry({ beforeSend: undefined });
    await force500();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain(MARKER);
  });

  test('the debug route’s event has a stack trace and the release, and no request body', async () => {
    const sent = startSentry();
    attached = { data: MARKER, cookies: { sid: MARKER } };
    const app = createApp({ release: dev, onError: reportError });
    const res = await app.request('/api/debug-sentry', { headers: HEADERS });
    await Sentry.flush(1000);
    expect(res.status).toBe(500);
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toContain(MARKER);
    const [, [[, event]]] = JSON.parse(sent[0]!) as [unknown, [[unknown, Sentry.ErrorEvent]]];
    expect(event.release).toBe(dev.sha);
    expect(event.request).not.toHaveProperty('data');
    const exception = event.exception?.values?.[0];
    expect(exception?.value).toBe(DEBUG_SENTRY_MESSAGE);
    expect(exception?.stacktrace?.frames).toContainEqual(
      expect.objectContaining({
        filename: expect.stringMatching(/debugSentry\.ts$/),
        lineno: expect.any(Number),
      }),
    );
  });

  test('the settings are the ones the spec fixes', () => {
    const options = sentryOptions('https://key@example.test/1', dev);
    expect(options).toMatchObject({ sendDefaultPii: false, dataCollection: NO_DATA_COLLECTION });
    expect(NO_DATA_COLLECTION).toMatchObject({ userInfo: false, cookies: false, httpBodies: [] });
    expect(options.beforeSend).toBe(scrubEvent);
    expect(options.integrations).toHaveLength(1);
  });

  test('beforeSend deletes request data and cookies, and copes with no request', () => {
    const event = {
      type: undefined,
      request: { url: 'https://example.test/', data: MARKER, cookies: { sid: MARKER } },
    } satisfies Sentry.ErrorEvent;
    expect(scrubEvent(event).request).toEqual({ url: 'https://example.test/' });
    expect(scrubEvent({ type: undefined, message: 'm' })).toEqual({
      type: undefined,
      message: 'm',
    });
  });
});

/** An app with a log that keeps its entries and a /api/work route that answers as told. */
function loggedApp(options: Partial<AppOptions> = {}) {
  const entries: RequestLogEntry[] = [];
  const messages: string[] = [];
  const app = createApp({
    release: dev,
    log: (entry) => entries.push(entry),
    onBusy: (message) => messages.push(message),
    ...options,
  });
  app.post('/api/work', (c) => {
    const status = Number(c.req.query('status') ?? 200);
    if (status === 503) throw new ApiFailure('SERVER_BUSY', 'The service is busy.');
    if (status === 500) throw new Error('boom');
    return c.json({ ok: true });
  });
  return { app, entries, messages };
}

function work(app: ReturnType<typeof createApp>, status = 200, body = '{}', headers = {}) {
  return app.request(`/api/work?status=${status}&secret=${MARKER}`, {
    method: 'POST',
    headers: { ...HEADERS, ...headers },
    body,
  });
}

describe('the request log', () => {
  test('holds the method, path, status, duration, body size, file count and a hashed client key', async () => {
    const { app, entries } = loggedApp();
    const body = JSON.stringify({
      files: [
        { path: 'a.tsx', content: MARKER },
        { path: 'b.tsx', content: MARKER },
      ],
    });
    await work(app, 200, body, { 'X-Forwarded-For': '1.1.1.1, 203.0.113.9' });
    expect(entries).toEqual([
      {
        method: 'POST',
        path: '/api/work',
        status: 200,
        durationMs: expect.any(Number),
        bodyBytes: Buffer.byteLength(body),
        fileCount: 2,
        client: hashClientKey('203.0.113.9'),
      },
    ]);
    expect(entries[0]!.client).toMatch(/^[0-9a-f]{64}$/);
    const line = JSON.stringify(entries);
    expect(line).not.toContain(MARKER);
    expect(line).not.toContain('203.0.113.9');
  });

  test('never holds the body or the query string, even when the request fails', async () => {
    const { app, entries } = loggedApp();
    const body = JSON.stringify({ files: [{ path: 'a.tsx', content: MARKER }] });
    await work(app, 500, body);
    await work(app, 200, `{"x": ${MARKER}`);
    expect(entries.map((e) => e.status)).toEqual([500, 400]);
    expect(JSON.stringify(entries)).not.toContain(MARKER);
  });

  test('logs every 429 with a body size taken from the header when the body was never read', async () => {
    let clock = 0;
    const { app, entries } = loggedApp({ limits: { requestsPerMinute: 1 }, now: () => clock });
    await work(app);
    clock += 1;
    await work(app, 200, '{}', { 'Content-Length': '2' });
    expect(entries.map((e) => e.status)).toEqual([200, 429]);
    expect(entries[1]).toMatchObject({ method: 'POST', bodyBytes: 2, fileCount: 0 });
  });

  test('logs a 503', async () => {
    const { app, entries } = loggedApp();
    await work(app, 503);
    expect(entries[0]).toMatchObject({ status: 503, path: '/api/work' });
  });

  test('logs unknown API paths, with a long path cut short', async () => {
    const { app, entries } = loggedApp();
    await app.request(`/api/${'x'.repeat(500)}`, { headers: HEADERS });
    expect(entries).toHaveLength(1);
    expect(entries[0]!.status).toBe(404);
    expect(entries[0]!.path.length).toBeLessThanOrEqual(201);
    expect(logPath('/api/ok')).toBe('/api/ok');
  });

  test('does not log /healthz', async () => {
    const { app, entries } = loggedApp();
    await app.request('/healthz');
    expect(entries).toEqual([]);
  });

  test('is quiet unless asked: an app made with no log option still works', async () => {
    const app = createApp({ release: dev });
    app.post('/api/work', (c) => c.json({ ok: true }));
    const res = await app.request('/api/work', { method: 'POST', headers: HEADERS, body: '{}' });
    expect(res.status).toBe(200);
  });
});

describe('the busy message', () => {
  async function fail503s(app: ReturnType<typeof createApp>, count: number) {
    for (let i = 0; i < count; i++) await work(app, 503);
  }

  function busyApp() {
    const state = { clock: 1_000_000 };
    const made = loggedApp({ limits: { requestsPerMinute: 10_000 }, now: () => state.clock });
    return { ...made, state };
  }

  test('is not sent for 20 503s', async () => {
    const { app, messages } = busyApp();
    await fail503s(app, 20);
    expect(messages).toEqual([]);
  });

  test('is sent once for more than 20 in 5 minutes, with a fixed text', async () => {
    const { app, messages } = busyApp();
    await fail503s(app, 25);
    expect(messages).toEqual([BUSY_MESSAGE]);
    expect(BUSY_MESSAGE).not.toContain(MARKER);
  });

  test('is not sent when the 503s are spread over more than 5 minutes', async () => {
    const { app, messages, state } = busyApp();
    for (let i = 0; i < 30; i++) {
      await work(app, 503);
      state.clock += BUSY_WINDOW_MS / 10;
    }
    expect(messages).toEqual([]);
  });

  test('ignores other statuses, and is sent again only an hour after the last one', async () => {
    const { app, messages, state } = busyApp();
    for (let i = 0; i < 30; i++) await work(app, 200);
    await fail503s(app, 21);
    expect(messages).toHaveLength(1);
    state.clock += BUSY_ALERT_GAP_MS - 1;
    await fail503s(app, 21);
    expect(messages).toHaveLength(1);
    state.clock += 2;
    await fail503s(app, 21);
    expect(messages).toHaveLength(2);
  });
});
