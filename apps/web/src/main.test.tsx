// @vitest-environment jsdom
import * as Sentry from '@sentry/react';
import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { captureSentry } from './sentryFakes.ts';

vi.mock('./App.tsx', () => ({
  App: () => {
    throw new Error('UPLOADED-MARKER-4821');
  },
}));
vi.mock('./project/persistence.ts', () => ({ createPersistence: () => ({}) }));
// No DSN: the entry's own initSentry would replace the fake transport with the real project.
vi.mock('../../../sentry.config.json', () => ({ default: { dsn: '' } }));

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Sentry.close();
});

describe('the editor’s entry point', () => {
  test('wraps the editor in the error boundary', async () => {
    const sentry = captureSentry();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('__RELEASE__', 'abc');
    document.body.innerHTML = '<div id="root"></div>';
    await act(async () => {
      await import('./main.tsx');
    });
    expect((await screen.findByRole('alert')).textContent).toMatch(/something went wrong/i);
    expect(await sentry.reports()).toEqual(['The editor could not be rendered.']);
    expect(sentry.wire()).not.toContain('UPLOADED-MARKER-4821');
  });
});
