// @vitest-environment jsdom
import * as Sentry from '@sentry/react';
import { cleanup, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { captureSentry } from '../sentryFakes.ts';
import { EditorErrorBoundary } from './EditorErrorBoundary.tsx';

const MARKER = 'UPLOADED-MARKER-4821';

function Broken(): never {
  throw new Error(`could not render ${MARKER}`);
}

let sentry: ReturnType<typeof captureSentry>;

beforeEach(() => {
  sentry = captureSentry();
  // React writes what a boundary caught to the console.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await Sentry.close();
});

describe('EditorErrorBoundary', () => {
  test('shows the editor while nothing is wrong', async () => {
    render(
      <EditorErrorBoundary>
        <p>editor</p>
      </EditorErrorBoundary>,
    );
    expect(screen.getByText('editor')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(await sentry.reports()).toEqual([]);
  });

  test('reports a render error with a stack and no content, and says how to recover', async () => {
    const { container } = render(
      <EditorErrorBoundary>
        <Broken />
      </EditorErrorBoundary>,
    );
    expect(screen.getByRole('alert').textContent).toMatch(/something went wrong.*reload/i);
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(await sentry.reports()).toEqual(['The editor could not be rendered.']);
    expect(sentry.wire()).toContain('"function":"Broken"');
    expect(sentry.wire()).not.toContain(MARKER);
    expect((await axe.run(container)).violations).toEqual([]);
  });
});
