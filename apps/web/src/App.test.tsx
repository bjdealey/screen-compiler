// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  parseProjectFile,
  productName,
  serializeProject,
  type GroupNode,
  type Project,
} from '@screen-compiler/shared';
import { App } from './App.tsx';
import { fakePersistence } from './project/persistenceFakes.ts';
import {
  META_KEY,
  PROJECT_KEY,
  SAVE_FAILED_MESSAGE,
  UNAVAILABLE_MESSAGE,
} from './project/storage.ts';
import { READ_ONLY_REASON } from './project/tabLock.ts';

afterEach(cleanup);

test('shows the product name as the page heading and the document title', () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 500 })),
  );
  render(<App />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(productName);
  expect(document.title).toBe(productName);
  vi.unstubAllGlobals();
});

test('lays out the library, layers, canvas and inspector', () => {
  render(<App />);
  for (const name of ['Library', 'Layers', 'Canvas', 'Inspector']) {
    expect(screen.getByLabelText(name)).toBeTruthy();
  }
});

describe('with persistence', () => {
  const root = (id: string): GroupNode => ({
    type: 'group',
    id,
    direction: 'column',
    gap: 0,
    padding: 0,
    align: 'stretch',
    justify: 'start',
    wrap: false,
    grow: false,
    children: [],
  });
  const projectWith = (...names: string[]): Project => ({
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: 'Saved',
    settings: defaultSettings(),
    files: [],
    screens: names.map((name, i) => ({
      id: `s${i}`,
      name,
      frame: { width: 390, height: 844 },
      root: root(`r${i}`),
    })),
  });
  const saved = (data: Map<string, unknown>): Project | null => {
    const record = data.get(PROJECT_KEY);
    const parsed = typeof record === 'string' ? parseProjectFile(record) : null;
    return parsed?.ok ? parsed.project : null;
  };
  const screenNames = () =>
    [...document.querySelectorAll('.screens-name')].map((e) => e.textContent);

  test('opens the saved project instead of an empty one', async () => {
    const t = fakePersistence({
      initial: { [PROJECT_KEY]: serializeProject(projectWith('Home')) },
    });
    render(<App persistence={t.persistence} />);
    expect(screen.getByRole('status').textContent).toContain('Opening');
    await waitFor(() => expect(screenNames()).toEqual(['Home']));
    // Reading it back is not a change, so nothing is written.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(t.writes).toEqual([]);
  });

  test('saves a change, and the next visit finds it', async () => {
    const t = fakePersistence();
    const first = render(<App persistence={t.persistence} />);
    await screen.findByRole('button', { name: 'New screen' });
    fireEvent.click(screen.getByRole('button', { name: 'New screen' }));
    await waitFor(() => expect(saved(t.data)?.screens.map((s) => s.name)).toEqual(['Screen 1']));
    first.unmount();
    cleanup();

    const next = fakePersistence({ initial: { [PROJECT_KEY]: t.data.get(PROJECT_KEY) } });
    render(<App persistence={next.persistence} />);
    await waitFor(() => expect(screenNames()).toEqual(['Screen 1']));
  });

  test('saves a change made the moment the editor appears', async () => {
    const t = fakePersistence();
    // Click as soon as the button is on the page: before React has run the editor's effects.
    const observer = new MutationObserver(() => {
      const button = screen.queryByRole('button', { name: 'New screen' });
      if (!button) return;
      observer.disconnect();
      fireEvent.click(button);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    render(<App persistence={t.persistence} />);
    try {
      await waitFor(() => expect(saved(t.data)?.screens.map((s) => s.name)).toEqual(['Screen 1']));
    } finally {
      observer.disconnect();
    }
  });

  test('writes the last change as the page is hidden, without waiting for the timer', async () => {
    const t = fakePersistence({ setTimer: () => null });
    render(<App persistence={t.persistence} />);
    await screen.findByRole('button', { name: 'New screen' });
    fireEvent.click(screen.getByRole('button', { name: 'New screen' }));
    expect(t.writes).toEqual([]);
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await waitFor(() => expect(saved(t.data)?.screens).toHaveLength(1));
  });

  test('shows a warning while saving fails, until a save works', async () => {
    const t = fakePersistence();
    t.state.failWrites = true;
    render(<App persistence={t.persistence} />);
    await screen.findByRole('button', { name: 'New screen' });
    fireEvent.click(screen.getByRole('button', { name: 'New screen' }));
    const warning = await screen.findByRole('alert');
    expect(warning.textContent).toBe(SAVE_FAILED_MESSAGE);

    t.state.failWrites = false;
    fireEvent.click(screen.getByRole('button', { name: 'New screen' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(saved(t.data)?.screens).toHaveLength(2);
  });

  describe('a saved project that can’t be read', () => {
    const record = JSON.stringify({ format: PROJECT_FORMAT, version: 1, name: 'Broken' });
    const offered: Blob[] = [];
    beforeEach(() => {
      offered.length = 0;
      // Vitest's jsdom can't turn a Blob into a URL; what matters is the Blob it is given.
      URL.createObjectURL = (blob: Blob | MediaSource) => {
        offered.push(blob as Blob);
        return 'blob:saved-copy';
      };
      URL.revokeObjectURL = () => {};
    });

    test('is kept, offered as a download, and replaced only when the owner confirms', async () => {
      const t = fakePersistence({ initial: { [PROJECT_KEY]: record } });
      render(<App persistence={t.persistence} />);
      const download = await screen.findByRole('link', { name: /Download the saved copy/ });
      expect(download.getAttribute('download')).toMatch(/\.json$/);
      expect(download.getAttribute('href')).toBe('blob:saved-copy');
      expect(await offered[0]?.text()).toBe(record);
      expect(screen.getByRole('alert').textContent?.length).toBeGreaterThan(0);
      expect(screen.queryByLabelText('Canvas')).toBeNull();

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(t.writes).toEqual([]);
      expect(t.data.get(PROJECT_KEY)).toBe(record);

      fireEvent.click(screen.getByRole('button', { name: /new project/ }));
      await screen.findByLabelText('Canvas');
      expect(saved(t.data)?.name).toBe('Untitled');
      expect(screenNames()).toEqual([]);
    });

    test('replacing it forgets the download time, so the new project isn’t called downloaded', async () => {
      const t = fakePersistence({
        initial: {
          [PROJECT_KEY]: record,
          [META_KEY]: { lastDownloadedAt: '2026-01-02T03:04:05.000Z' },
        },
      });
      render(<App persistence={t.persistence} />);
      await screen.findByRole('link', { name: /Download the saved copy/ });
      fireEvent.click(screen.getByRole('button', { name: /new project/ }));
      await screen.findByLabelText('Canvas');
      expect(t.data.get(META_KEY)).toEqual({ lastDownloadedAt: null });
      expect(await screen.findByText(/Not downloaded yet/)).toBeTruthy();
      expect(screen.queryByText(/Last downloaded/)).toBeNull();
    });

    test('is not replaced by a change made while it is shown', async () => {
      const t = fakePersistence({ initial: { [PROJECT_KEY]: record } });
      render(<App persistence={t.persistence} />);
      await screen.findByRole('link', { name: /Download the saved copy/ });
      t.persistence.storage.save(projectWith('Fresh'));
      await t.persistence.storage.flush();
      expect(t.data.get(PROJECT_KEY)).toBe(record);
      expect(t.writes).toEqual([]);
    });

    test('can’t be replaced from a tab that is read-only', async () => {
      const t = fakePersistence({ initial: { [PROJECT_KEY]: record }, mode: 'read-only' });
      render(<App persistence={t.persistence} />);
      await screen.findByRole('link', { name: /Download the saved copy/ });
      const button = screen.getByRole('button', { name: /new project/ });
      expect((button as HTMLButtonElement).disabled).toBe(true);
      expect(screen.getByRole('status').textContent).toContain('another tab');
    });
  });

  test('a store that can’t be read opens an empty project, warns, and saves nothing', async () => {
    const t = fakePersistence({
      initial: { [PROJECT_KEY]: serializeProject(projectWith('Home')) },
    });
    t.state.failReads = true;
    render(<App persistence={t.persistence} />);
    const warning = await screen.findByRole('alert');
    expect(warning.textContent).toBe(UNAVAILABLE_MESSAGE);
    fireEvent.click(screen.getByRole('button', { name: 'New screen' }));
    await act(async () => {
      await t.persistence.storage.flush();
    });
    expect(t.writes).toEqual([]);
  });

  describe('a second tab', () => {
    test('opens read-only, says why, and writes nothing', async () => {
      const t = fakePersistence({
        initial: { [PROJECT_KEY]: serializeProject(projectWith('Home')) },
        mode: 'read-only',
      });
      render(<App persistence={t.persistence} />);
      await waitFor(() => expect(screenNames()).toEqual(['Home']));
      expect(screen.getByText(READ_ONLY_REASON)).toBeTruthy();
      expect(document.querySelector('.editor-body')?.hasAttribute('inert')).toBe(true);

      fireEvent.click(screen.getByRole('button', { name: 'New screen' }));
      await act(async () => {
        await t.persistence.storage.flush();
      });
      expect(t.writes).toEqual([]);
    });

    test('reads the project again when it takes over, and then saves', async () => {
      const t = fakePersistence({
        initial: { [PROJECT_KEY]: serializeProject(projectWith('Home')) },
        mode: 'read-only',
      });
      render(<App persistence={t.persistence} />);
      await waitFor(() => expect(screenNames()).toEqual(['Home']));

      // The other tab keeps working, then closes.
      t.data.set(PROJECT_KEY, serializeProject(projectWith('Home', 'Added elsewhere')));
      act(() => t.tab.set('editing'));
      await waitFor(() => expect(screenNames()).toEqual(['Home', 'Added elsewhere']));
      await waitFor(() =>
        expect(document.querySelector('.editor-body')?.hasAttribute('inert')).toBe(false),
      );
      expect(screen.queryByText(READ_ONLY_REASON)).toBeNull();
      // What it read back is not written again.
      expect(t.writes).toEqual([]);

      fireEvent.click(screen.getByRole('button', { name: 'New screen' }));
      await waitFor(() => expect(saved(t.data)?.screens).toHaveLength(3));
      expect(
        saved(t.data)
          ?.screens.map((s) => s.name)
          .slice(0, 2),
      ).toEqual(['Home', 'Added elsewhere']);
    });
  });
});
