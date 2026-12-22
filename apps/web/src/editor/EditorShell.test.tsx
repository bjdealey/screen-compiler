// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  type AnalyzeResponse,
  type Project,
} from '@screen-compiler/shared';
import type { AnalyzeInput, AnalyzeResult } from '../api/client.ts';
import { createEditorStore } from '../project/store.ts';
import { EditorShell } from './EditorShell.tsx';

afterEach(cleanup);

const project = (): Project => ({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  name: 'Test',
  settings: defaultSettings(),
  files: [],
  screens: [],
});

const response = (name: string): AnalyzeResponse => ({
  components: [],
  modules: [],
  styles: [],
  diagnostics: [{ path: name, line: 1, column: 1, severity: 'warning', message: name }],
});

const file = (content: string) => ({ kind: 'source', path: 'src/A.tsx', content }) as const;

function setup(analyze: (input: AnalyzeInput) => Promise<AnalyzeResult>) {
  const store = createEditorStore(project());
  render(<EditorShell store={store} analyze={analyze} />);
  return store;
}

describe('layout', () => {
  test('puts library and layers left of the canvas, and the inspector after it', () => {
    setup(
      vi.fn(
        async (_input: AnalyzeInput) =>
          ({ status: 'ok', response: response('x') }) as AnalyzeResult,
      ),
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Screen Compiler');
    expect(document.title).toBe('Screen Compiler');
    const order = [...document.querySelectorAll('[data-region]')].map((e) =>
      e.getAttribute('data-region'),
    );
    expect(order).toEqual(['library', 'layers', 'canvas', 'inspector']);
  });
});

describe('analysis', () => {
  test('does not analyse an empty project', () => {
    const analyze = vi.fn(
      async (_input: AnalyzeInput) => ({ status: 'ok', response: response('x') }) as AnalyzeResult,
    );
    setup(analyze);
    expect(analyze).not.toHaveBeenCalled();
  });

  test('a change to the files queues an analysis and stores the result', async () => {
    const analyze = vi.fn(
      async (_input: AnalyzeInput) =>
        ({ status: 'ok', response: response('first') }) as AnalyzeResult,
    );
    const store = setup(analyze);
    act(() => {
      store.putFile(file('export const A = () => null;'));
    });
    await waitFor(() => expect(store.getState().analysis).toEqual(response('first')));
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(analyze.mock.calls[0]?.[0].files).toHaveLength(1);
  });

  test('a change to the aliases queues an analysis', async () => {
    const analyze = vi.fn(
      async (_input: AnalyzeInput) => ({ status: 'ok', response: response('a') }) as AnalyzeResult,
    );
    const store = setup(analyze);
    act(() => {
      store.updateSettings({ aliases: [{ prefix: '~/', target: 'src/' }] });
    });
    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));
    expect(analyze.mock.calls[0]?.[0].settings.aliases).toEqual([{ prefix: '~/', target: 'src/' }]);
  });

  test('a change to other settings queues nothing', async () => {
    const analyze = vi.fn(
      async (_input: AnalyzeInput) => ({ status: 'ok', response: response('a') }) as AnalyzeResult,
    );
    const store = setup(analyze);
    act(() => {
      store.updateSettings({ tailwind: 'on' });
    });
    await Promise.resolve();
    expect(analyze).not.toHaveBeenCalled();
  });

  test('analyses a project that already has files when the editor opens', async () => {
    const analyze = vi.fn(
      async (_input: AnalyzeInput) => ({ status: 'ok', response: response('a') }) as AnalyzeResult,
    );
    const store = createEditorStore({ ...project(), files: [file('x')] });
    render(<EditorShell store={store} analyze={analyze} />);
    await waitFor(() => expect(store.getState().analysis).not.toBeNull());
  });

  test('runs one analysis at a time and keeps only the latest result', async () => {
    const resolvers: ((r: AnalyzeResult) => void)[] = [];
    const analyze = vi.fn(
      (_input: AnalyzeInput) =>
        new Promise<AnalyzeResult>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const store = setup(analyze);
    act(() => {
      store.putFile(file('1'));
      store.putFile(file('2'));
      store.putFile(file('3'));
    });
    expect(analyze).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolvers[0]?.({ status: 'ok', response: response('old') });
    });
    expect(store.getState().analysis).toBeNull();
    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(2));
    expect(analyze.mock.calls[1]?.[0].files[0]).toMatchObject({ content: '3' });
    await act(async () => {
      resolvers[1]?.({ status: 'ok', response: response('new') });
    });
    expect(store.getState().analysis).toEqual(response('new'));
  });

  test('shows the message when an analysis fails, and clears it on the next success', async () => {
    const results: AnalyzeResult[] = [
      { status: 'error', message: 'The server is busy.' },
      { status: 'ok', response: response('ok') },
    ];
    const store = setup(vi.fn(async () => results.shift() as AnalyzeResult));
    act(() => {
      store.putFile(file('1'));
    });
    expect((await screen.findByRole('status')).textContent).toBe('The server is busy.');
    act(() => {
      store.putFile(file('2'));
    });
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  test('shows a message when the analysis throws', async () => {
    const store = setup(
      vi.fn(async () => {
        throw new Error('boom');
      }),
    );
    act(() => {
      store.putFile(file('1'));
    });
    expect((await screen.findByRole('status')).textContent).toBe('boom');
  });
});

describe('CLIENT_OUTDATED', () => {
  test('shows a banner that stays, even after later analyses', async () => {
    const results: AnalyzeResult[] = [
      { status: 'outdated' },
      { status: 'ok', response: response('later') },
    ];
    const store = setup(vi.fn(async () => results.shift() as AnalyzeResult));
    act(() => {
      store.putFile(file('1'));
    });
    const banner = await screen.findByRole('alert');
    expect(banner.textContent).toContain('Reload');
    act(() => {
      store.putFile(file('2'));
    });
    await waitFor(() => expect(store.getState().analysis).not.toBeNull());
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  test('has no banner before that', () => {
    setup(
      vi.fn(
        async (_input: AnalyzeInput) =>
          ({ status: 'ok', response: response('x') }) as AnalyzeResult,
      ),
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('undo shortcuts', () => {
  function withChange() {
    const store = setup(
      vi.fn(
        async (_input: AnalyzeInput) =>
          ({ status: 'ok', response: response('x') }) as AnalyzeResult,
      ),
    );
    act(() => {
      store.updateSettings({ tailwind: 'on' });
    });
    return store;
  }

  test('Ctrl+Z undoes and Ctrl+Shift+Z redoes', () => {
    const store = withChange();
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    expect(store.getState().project.settings.tailwind).toBe('auto');
    fireEvent.keyDown(document.body, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(store.getState().project.settings.tailwind).toBe('on');
  });

  test('Cmd+Z works too', () => {
    const store = withChange();
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    expect(store.getState().project.settings.tailwind).toBe('auto');
  });

  test('leaves Ctrl+Z to text fields', () => {
    const store = withChange();
    render(<input aria-label="name" />);
    render(<textarea aria-label="notes" />);
    fireEvent.keyDown(screen.getByLabelText('name'), { key: 'z', ctrlKey: true });
    fireEvent.keyDown(screen.getByLabelText('notes'), { key: 'z', ctrlKey: true });
    expect(store.getState().project.settings.tailwind).toBe('on');
  });

  test('still undoes when a checkbox has focus', () => {
    const store = withChange();
    render(<input type="checkbox" aria-label="flag" />);
    fireEvent.keyDown(screen.getByLabelText('flag'), { key: 'z', ctrlKey: true });
    expect(store.getState().project.settings.tailwind).toBe('auto');
  });

  test('ignores z without Ctrl', () => {
    const store = withChange();
    fireEvent.keyDown(document.body, { key: 'z' });
    expect(store.getState().project.settings.tailwind).toBe('on');
  });

  test('stops listening when the editor goes away', () => {
    const store = withChange();
    cleanup();
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    expect(store.getState().project.settings.tailwind).toBe('on');
  });
});
