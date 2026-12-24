import * as Sentry from '@sentry/node';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('@sentry/node', () => ({
  init: vi.fn(),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  httpIntegration: vi.fn((options: unknown) => ({ name: 'Http', options })),
}));

const release = { sha: 'abc123', version: '1.0.0', environment: 'test' };

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  // Whatever the shell running the tests has set, each one starts from the config alone.
  vi.stubEnv('SENTRY_DSN', undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const committed = () =>
  vi.doMock('../../../sentry.config.json', () => ({
    default: { dsn: 'https://key@example.test/1' },
  }));

describe('initSentry', () => {
  test('stays off while sentry.config.json has no DSN', async () => {
    vi.doMock('../../../sentry.config.json', () => ({ default: { dsn: '' } }));
    const { initSentry } = await import('./sentry.ts');
    expect(initSentry(release)).toBe(false);
    expect(Sentry.init).not.toHaveBeenCalled();
  });

  test('starts with the release and environment once there is a DSN', async () => {
    committed();
    const { initSentry, scrubEvent, NO_DATA_COLLECTION } = await import('./sentry.ts');
    expect(initSentry(release)).toBe(true);
    expect(Sentry.init).toHaveBeenCalledWith({
      dsn: 'https://key@example.test/1',
      release: 'abc123',
      environment: 'test',
      sendDefaultPii: false,
      dataCollection: NO_DATA_COLLECTION,
      integrations: [{ name: 'Http', options: { maxRequestBodySize: 'none' } }],
      beforeSend: scrubEvent,
    });
  });

  // How the tests that start the real server keep their events out of the real project.
  test('stays off when SENTRY_DSN is set and empty', async () => {
    committed();
    vi.stubEnv('SENTRY_DSN', '');
    const { initSentry } = await import('./sentry.ts');
    expect(initSentry(release)).toBe(false);
    expect(Sentry.init).not.toHaveBeenCalled();
  });

  test('sends to SENTRY_DSN instead of the committed DSN when it is set', async () => {
    committed();
    vi.stubEnv('SENTRY_DSN', 'http://key@127.0.0.1:9/2');
    const { initSentry } = await import('./sentry.ts');
    expect(initSentry(release)).toBe(true);
    expect(Sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({ dsn: 'http://key@127.0.0.1:9/2' }),
    );
  });
});

describe('reportError', () => {
  test('hands the error to Sentry', async () => {
    const { reportError } = await import('./sentry.ts');
    const error = new Error('boom');
    reportError(error);
    expect(Sentry.captureException).toHaveBeenCalledWith(error);
  });
});

describe('reportMessage', () => {
  test('sends the message as a warning', async () => {
    const { reportMessage } = await import('./sentry.ts');
    reportMessage('busy');
    expect(Sentry.captureMessage).toHaveBeenCalledWith('busy', 'warning');
  });
});
