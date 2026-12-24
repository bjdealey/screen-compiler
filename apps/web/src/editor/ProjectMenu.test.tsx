// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  LIMITS,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  serializeProject,
  type Project,
} from '@screen-compiler/shared';
import { App } from '../App.tsx';
import type { AnalyzeInput, AnalyzeResult } from '../api/client.ts';
import { fakePersistence } from '../project/persistenceFakes.ts';
import { META_KEY, PROJECT_KEY } from '../project/storage.ts';
import { createEditorStore } from '../project/store.ts';
import { EditorStoreProvider, ReadOnlyProvider } from './EditorContext.tsx';
import { EditorShell } from './EditorShell.tsx';
import { ProjectMenu } from './ProjectMenu.tsx';

afterEach(cleanup);

const project = (name = 'My App'): Project => ({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  name,
  settings: defaultSettings(),
  files: [{ kind: 'source', path: 'src/A.tsx', content: 'export const A = 1;' }],
  screens: [],
});

function setup(
  options: {
    project?: Project;
    readOnly?: boolean;
    mode?: 'editing' | 'read-only';
    initial?: Record<string, unknown>;
  } = {},
) {
  const store = createEditorStore(options.project ?? project());
  const fake = fakePersistence({ initial: options.initial, mode: options.mode });
  const saveFile = vi.fn();
  const now = () => new Date('2026-03-04T05:06:07.000Z');
  const ui = (readOnly: boolean) => (
    <EditorStoreProvider store={store}>
      <ReadOnlyProvider readOnly={readOnly}>
        <ProjectMenu persistence={fake.persistence} saveFile={saveFile} now={now} />
      </ReadOnlyProvider>
    </EditorStoreProvider>
  );
  const view = render(ui(options.readOnly ?? false));
  return { store, fake, saveFile, rerender: (readOnly: boolean) => view.rerender(ui(readOnly)) };
}

const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'Project' }));
const fileInput = () => screen.getByLabelText('Project file') as HTMLInputElement;
const choose = (text: string, name = 'other.screens.json') =>
  fireEvent.change(fileInput(), { target: { files: [new File([text], name)] } });

describe('download', () => {
  test('saves the serialized project as <slug>.screens.json and records the time', async () => {
    const { store, fake, saveFile } = setup({ project: project('My Fine App!') });
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Download project' }));
    expect(saveFile).toHaveBeenCalledTimes(1);
    expect(saveFile).toHaveBeenCalledWith(
      'my-fine-app.screens.json',
      serializeProject(store.getState().project),
    );
    await waitFor(() =>
      expect(fake.data.get(META_KEY)).toEqual({ lastDownloadedAt: '2026-03-04T05:06:07.000Z' }),
    );
    expect(screen.getByText(/Last downloaded/).textContent).toContain(
      new Date('2026-03-04T05:06:07.000Z').toLocaleString(),
    );
  });

  test('shows when the project was last downloaded, from the saved record, and the data-loss note', async () => {
    setup({ initial: { [META_KEY]: { lastDownloadedAt: '2026-01-02T03:04:05.000Z' } } });
    expect(
      await screen.findByText(new Date('2026-01-02T03:04:05.000Z').toLocaleString()),
    ).toBeTruthy();
    expect(screen.getByText(/Clearing this site’s data/).textContent).toMatch(/deletes a project/);
  });

  test('says so when it has never been downloaded', () => {
    setup();
    expect(screen.getByText(/Not downloaded yet/)).toBeTruthy();
  });

  test('has the whole status in a title, since a narrow header cuts it short', () => {
    setup();
    const status = document.querySelector('[data-status="last-downloaded"]')!;
    expect(status.getAttribute('title')).toBe(status.textContent);
    expect(status.textContent).toMatch(/Clearing this site’s data .* hasn’t been downloaded\.$/);
  });

  test('says so when the browser refuses the file, and records nothing', async () => {
    const { fake, saveFile } = setup();
    saveFile.mockImplementation(() => {
      throw new Error('blocked');
    });
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Download project' }));
    expect((await screen.findByRole('alert')).textContent).toContain('could not be downloaded');
    expect(fake.data.has(META_KEY)).toBe(false);
  });
});

describe('open', () => {
  test('asks first, and picks no file until the owner continues', () => {
    setup();
    const click = vi.spyOn(fileInput(), 'click');
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Open project…' }));
    expect(screen.getByRole('alertdialog', { name: 'Open project' })).toBeTruthy();
    expect(click).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Choose a file to open' }));
    expect(click).toHaveBeenCalledTimes(1);
  });

  test('cancelling leaves the project as it is', () => {
    const { store } = setup();
    const before = store.getState().project;
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Open project…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(store.getState().project).toBe(before);
  });

  test('replaces the project and drops the old analysis', async () => {
    const { store } = setup();
    store.setAnalysis({ components: [], modules: [], styles: [], diagnostics: [] });
    const other = project('Other');
    other.files = [{ kind: 'css', path: 'src/b.css', content: 'a{}' }];
    choose(serializeProject(other));
    await waitFor(() => expect(store.getState().project.name).toBe('Other'));
    expect(store.getState().project).toEqual(other);
    expect(store.getState().analysis).toBeNull();
    expect(store.getState().canUndo).toBe(false);
    expect((await screen.findByRole('status')).textContent).toContain('Opened other.screens.json');
  });

  test('forgets the download time, which belonged to the project that was replaced', async () => {
    const { store, fake } = setup({
      initial: { [META_KEY]: { lastDownloadedAt: '2026-01-02T03:04:05.000Z' } },
    });
    await screen.findByText(new Date('2026-01-02T03:04:05.000Z').toLocaleString());
    choose(serializeProject(project('Older')));
    await waitFor(() => expect(store.getState().project.name).toBe('Older'));
    expect(fake.data.get(META_KEY)).toEqual({ lastDownloadedAt: null });
    expect(await screen.findByText(/Not downloaded yet/)).toBeTruthy();
    expect(screen.queryByText(/Last downloaded/)).toBeNull();
  });

  test('keeps the download time when the file is refused', async () => {
    const { fake } = setup({
      initial: { [META_KEY]: { lastDownloadedAt: '2026-01-02T03:04:05.000Z' } },
    });
    await screen.findByText(new Date('2026-01-02T03:04:05.000Z').toLocaleString());
    choose('nope');
    await screen.findByRole('alert');
    expect(fake.data.get(META_KEY)).toEqual({ lastDownloadedAt: '2026-01-02T03:04:05.000Z' });
    expect(screen.getByText(/Last downloaded/)).toBeTruthy();
  });

  test.each([
    ['not JSON', 'nope', /not valid JSON/],
    ['not a project', '{"a":1}', /not a Screen Compiler project/],
    [
      'a newer version',
      JSON.stringify({ format: PROJECT_FORMAT, version: PROJECT_VERSION + 1 }),
      /newer version/,
    ],
    [
      'invalid content',
      JSON.stringify({ format: PROJECT_FORMAT, version: PROJECT_VERSION, name: 5 }),
      /invalid content/,
    ],
    ['too large', 'x'.repeat(LIMITS.maxProjectBytes + 1), /larger than the 10 MB/],
  ])(
    'refuses a file that is %s, showing why and changing nothing',
    async (_name, text, message) => {
      const { store } = setup();
      const before = store.getState().project;
      const listener = vi.fn();
      store.subscribe(listener);
      choose(text);
      const alert = (await screen.findByRole('alert')).textContent;
      expect(alert).toContain('other.screens.json');
      expect(alert).toMatch(message);
      expect(store.getState().project).toBe(before);
      expect(listener).not.toHaveBeenCalled();
    },
  );

  test('refuses a project that is over the limits, naming each problem', async () => {
    const { store } = setup();
    const before = store.getState().project;
    const big = project('Big');
    big.files = [
      { kind: 'source', path: 'src/A.tsx', content: 'x'.repeat(LIMITS.maxFileBytes + 1) },
    ];
    choose(serializeProject(big));
    const alert = (await screen.findByRole('alert')).textContent;
    expect(alert).toContain('other.screens.json');
    expect(alert).toContain('src/A.tsx');
    expect(store.getState().project).toBe(before);
  });
});

describe('a tab that takes over editing', () => {
  const T0 = { lastDownloadedAt: '2026-01-02T03:04:05.000Z' };

  test('shows what the other tab recorded, not what it read when it opened', async () => {
    const { fake, rerender } = setup({
      readOnly: true,
      mode: 'read-only',
      initial: { [META_KEY]: T0 },
    });
    expect(await screen.findByText(new Date(T0.lastDownloadedAt).toLocaleString())).toBeTruthy();
    // The other tab starts a new project, which forgets the download, and lets go of the lock.
    fake.data.set(META_KEY, { lastDownloadedAt: null });
    act(() => fake.tab.set('editing'));
    act(() => rerender(false));
    expect(await screen.findByText(/Not downloaded yet/)).toBeTruthy();
    expect(screen.queryByText(/Last downloaded/)).toBeNull();
  });

  test('shows a download made in the other tab', async () => {
    const { fake, rerender } = setup({ readOnly: true, mode: 'read-only' });
    expect(await screen.findByText(/Not downloaded yet/)).toBeTruthy();
    fake.data.set(META_KEY, T0);
    act(() => fake.tab.set('editing'));
    act(() => rerender(false));
    expect(await screen.findByText(new Date(T0.lastDownloadedAt).toLocaleString())).toBeTruthy();
  });

  test('shows the new state when the lock changes alone', async () => {
    const { fake } = setup({ mode: 'read-only', initial: { [META_KEY]: T0 } });
    await screen.findByText(new Date(T0.lastDownloadedAt).toLocaleString());
    fake.data.set(META_KEY, { lastDownloadedAt: null });
    act(() => fake.tab.set('editing'));
    expect(await screen.findByText(/Not downloaded yet/)).toBeTruthy();
  });

  test('does not carry a notice from before over to the project it takes up', async () => {
    const { rerender, saveFile } = setup();
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Download project' }));
    expect(await screen.findByText('Downloaded my-app.screens.json.')).toBeTruthy();
    act(() => rerender(true));
    act(() => rerender(false));
    expect(screen.queryByText(/^Downloaded /)).toBeNull();
    expect(saveFile).toHaveBeenCalledTimes(1);
  });

  test('downloads the project it took up, under that project’s name', async () => {
    const { store, rerender, saveFile } = setup({ readOnly: true, mode: 'read-only' });
    act(() => {
      store.replaceProject(project('Taken Over'));
      rerender(false);
    });
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Download project' }));
    expect(saveFile).toHaveBeenCalledWith(
      'taken-over.screens.json',
      serializeProject(store.getState().project),
    );
  });

  const NEW_TIME = '2026-03-04T05:06:07.000Z';
  const shown = (iso: string) => new Date(iso).toLocaleString();
  const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  };

  test('a download made here is not undone by a read that began before it and ends after it', async () => {
    const { fake } = setup({ initial: { [META_KEY]: T0 } });
    await screen.findByText(shown(T0.lastDownloadedAt));
    const stale = deferred<string | null>();
    vi.spyOn(fake.persistence.meta, 'readLastDownloadedAt').mockReturnValueOnce(stale.promise);
    // The lock change starts a read; it is waiting on the old record.
    act(() => fake.tab.set('editing'));
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Download project' }));
    await waitFor(() => expect(fake.data.get(META_KEY)).toEqual({ lastDownloadedAt: NEW_TIME }));
    await act(async () => {});
    expect(screen.getByText(/Last downloaded/).textContent).toContain(shown(NEW_TIME));
    await act(async () => stale.resolve(T0.lastDownloadedAt));
    expect(screen.getByText(/Last downloaded/).textContent).toContain(shown(NEW_TIME));
    expect(screen.getByText(/Last downloaded/).textContent).not.toContain(
      shown(T0.lastDownloadedAt),
    );
  });

  test('a read that ends while the download is still being recorded does not undo it', async () => {
    const { fake } = setup({ initial: { [META_KEY]: T0 } });
    await screen.findByText(shown(T0.lastDownloadedAt));
    const writing = deferred<boolean>();
    vi.spyOn(fake.persistence.meta, 'writeLastDownloadedAt').mockReturnValueOnce(writing.promise);
    const stale = deferred<string | null>();
    vi.spyOn(fake.persistence.meta, 'readLastDownloadedAt').mockReturnValueOnce(stale.promise);
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Download project' }));
    // The read begins after the download was started, and ends while it is still being written.
    act(() => fake.tab.set('editing'));
    await act(async () => stale.resolve(T0.lastDownloadedAt));
    expect(screen.getByText(/Last downloaded/).textContent).toContain(shown(NEW_TIME));
    await act(async () => writing.resolve(true));
    expect(screen.getByText(/Last downloaded/).textContent).toContain(shown(NEW_TIME));
  });

  test('a read that began while the download was being recorded does not undo it once it is recorded', async () => {
    const { fake } = setup({ initial: { [META_KEY]: T0 } });
    await screen.findByText(shown(T0.lastDownloadedAt));
    const writing = deferred<boolean>();
    vi.spyOn(fake.persistence.meta, 'writeLastDownloadedAt').mockReturnValueOnce(writing.promise);
    const stale = deferred<string | null>();
    vi.spyOn(fake.persistence.meta, 'readLastDownloadedAt').mockReturnValueOnce(stale.promise);
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Download project' }));
    act(() => fake.tab.set('editing'));
    // The record is written, and only then does the read come back with what it found before.
    await act(async () => writing.resolve(true));
    await act(async () => stale.resolve(T0.lastDownloadedAt));
    expect(screen.getByText(/Last downloaded/).textContent).toContain(shown(NEW_TIME));
  });

  test('starting a new project is not undone by a read that began before it', async () => {
    const { fake, store } = setup({ initial: { [META_KEY]: T0 } });
    await screen.findByText(shown(T0.lastDownloadedAt));
    const stale = deferred<string | null>();
    vi.spyOn(fake.persistence.meta, 'readLastDownloadedAt').mockReturnValueOnce(stale.promise);
    act(() => fake.tab.set('editing'));
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'New project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start a new project' }));
    await waitFor(() => expect(store.getState().project.name).toBe('Untitled'));
    await act(async () => stale.resolve(T0.lastDownloadedAt));
    expect(screen.getByText(/Not downloaded yet/)).toBeTruthy();
  });

  test('a read that begins after the download was recorded is believed', async () => {
    const { fake } = setup({ initial: { [META_KEY]: T0 } });
    await screen.findByText(shown(T0.lastDownloadedAt));
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Download project' }));
    await waitFor(() => expect(fake.data.get(META_KEY)).toEqual({ lastDownloadedAt: NEW_TIME }));
    await act(async () => {});
    // The other tab recorded a later download, and this one takes over.
    const later = '2026-05-06T07:08:09.000Z';
    fake.data.set(META_KEY, { lastDownloadedAt: later });
    act(() => fake.tab.set('editing'));
    expect(await screen.findByText(shown(later))).toBeTruthy();
  });
});

describe('new project', () => {
  test('asks first and changes nothing until the owner confirms', () => {
    const { store, fake } = setup();
    const before = store.getState().project;
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'New project' }));
    expect(screen.getByRole('alertdialog', { name: 'New project' })).toBeTruthy();
    expect(store.getState().project).toBe(before);
    expect(fake.writes).toEqual([]);
  });

  test('clears the browser’s copy, starts from defaults and forgets the download time', async () => {
    const { store, fake } = setup({
      initial: {
        [PROJECT_KEY]: serializeProject(project('Old')),
        [META_KEY]: { lastDownloadedAt: '2026-01-02T03:04:05.000Z' },
      },
    });
    await fake.persistence.storage.load();
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'New project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start a new project' }));
    await waitFor(() => expect(store.getState().project.name).toBe('Untitled'));
    const saved = JSON.parse(String(fake.data.get(PROJECT_KEY))) as Project;
    expect(saved).toMatchObject({ name: 'Untitled', files: [], screens: [] });
    expect(saved.settings).toEqual(defaultSettings());
    expect(store.getState().project.files).toEqual([]);
    expect(fake.data.get(META_KEY)).toEqual({ lastDownloadedAt: null });
    expect(await screen.findByText(/Not downloaded yet/)).toBeTruthy();
  });
});

test('only the buttons that replace the project look destructive', () => {
  setup();
  openMenu();
  const destructive = () =>
    screen
      .getAllByRole('button')
      .filter((button) => button.classList.contains('bg-destructive'))
      .map((button) => button.textContent);
  expect(destructive()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'New project' }));
  expect(destructive()).toEqual(['Start a new project']);
  fireEvent.click(screen.getByRole('button', { name: 'Open project…' }));
  expect(destructive()).toEqual(['Choose a file to open']);
});

describe('read-only tab', () => {
  test('disables the menu', () => {
    setup({ readOnly: true });
    expect((screen.getByRole('button', { name: 'Project' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  test('closes an open menu when the tab stops editing', () => {
    const { rerender } = setup();
    openMenu();
    expect(screen.getByRole('button', { name: 'Download project' })).toBeTruthy();
    act(() => rerender(true));
    expect(screen.queryByRole('button', { name: 'Download project' })).toBeNull();
  });

  test('ignores a file chosen after the tab stopped editing', async () => {
    const { store, rerender } = setup();
    const before = store.getState().project;
    act(() => rerender(true));
    choose(serializeProject(project('Late')));
    await act(async () => {});
    expect(store.getState().project).toBe(before);
  });
});

const projectButton = () => screen.getByRole('button', { name: 'Project' });

describe('keyboard', () => {
  test('Escape closes the menu and puts focus back on the Project button', () => {
    setup();
    openMenu();
    screen.getByRole('button', { name: 'Download project' }).focus();
    fireEvent.keyDown(screen.getByRole('group', { name: 'Project' }), { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Project' })).toBeNull();
    expect(document.activeElement).toBe(projectButton());
  });

  test('downloading puts focus back on the Project button', () => {
    setup();
    openMenu();
    const download = screen.getByRole('button', { name: 'Download project' });
    download.focus();
    fireEvent.click(download);
    expect(document.activeElement).toBe(projectButton());
  });

  test('opening a file puts focus back on the Project button', async () => {
    const { store } = setup();
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Open project…' }));
    choose(serializeProject(project('Other')));
    await waitFor(() => expect(store.getState().project.name).toBe('Other'));
    expect(document.activeElement).toBe(projectButton());
  });

  test('starting a new project puts focus back on the Project button', async () => {
    const { store } = setup();
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'New project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start a new project' }));
    await waitFor(() => expect(store.getState().project.name).toBe('Untitled'));
    expect(document.activeElement).toBe(projectButton());
  });

  test.each([
    ['Open project…', 'Open project', /replaces the project/],
    ['New project', 'New project', /clears the copy/],
  ])(
    'the %s confirmation takes focus on Cancel, is described by its warning, and Cancel returns focus',
    (buttonName, dialogName, warning) => {
      setup();
      openMenu();
      const invoker = screen.getByRole('button', { name: buttonName });
      fireEvent.click(invoker);
      const dialog = screen.getByRole('alertdialog', { name: dialogName });
      const cancel = screen.getByRole('button', { name: 'Cancel' });
      expect(document.activeElement).toBe(cancel);
      const describedBy = dialog.getAttribute('aria-describedby');
      expect(describedBy).toBeTruthy();
      expect(document.getElementById(describedBy ?? '')?.textContent).toMatch(warning);
      fireEvent.click(cancel);
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(document.activeElement).toBe(invoker);
    },
  );

  test('Escape in a confirmation closes the menu and returns focus to the Project button', () => {
    setup();
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'New project' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Cancel' }), { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(projectButton());
  });

  test('choosing a file keeps focus in the menu rather than dropping it', () => {
    setup();
    openMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Open project…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Choose a file to open' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open project…' }));
  });
});

describe('through the editor', () => {
  const files = (content: string) => [{ kind: 'source', path: 'src/B.tsx', content }] as const;
  const analysisOk = (): AnalyzeResult => ({
    status: 'ok',
    response: { components: [], modules: [], styles: [], diagnostics: [] },
  });

  test('opening a file asks for a new analysis of the opened files', async () => {
    const analyze = vi.fn(async (_input: AnalyzeInput) => analysisOk());
    const store = createEditorStore(project());
    render(
      <EditorShell store={store} analyze={analyze} persistence={fakePersistence().persistence} />,
    );
    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));
    expect(analyze.mock.calls[0]?.[0].files).toEqual(project().files);

    const other = { ...project('Other'), files: [...files('export const B = 2;')] };
    choose(serializeProject(other));
    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(2));
    expect(analyze.mock.calls[1]?.[0].files).toEqual(other.files);
    await waitFor(() => expect(store.getState().analysis).not.toBeNull());
  });

  test('starting a new project asks for a new analysis of the empty project', async () => {
    const analyze = vi.fn(async (_input: AnalyzeInput) => analysisOk());
    const store = createEditorStore(project());
    render(
      <EditorShell store={store} analyze={analyze} persistence={fakePersistence().persistence} />,
    );
    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: 'Project' }));
    fireEvent.click(screen.getByRole('button', { name: 'New project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start a new project' }));
    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(2));
    expect(analyze.mock.calls[1]?.[0].files).toEqual([]);
  });

  describe('in the app', () => {
    const savedProject = (data: Map<string, unknown>) => {
      const record = data.get(PROJECT_KEY);
      return typeof record === 'string' ? (JSON.parse(record) as Project) : null;
    };

    test('opening a file saves the opened project', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('{}', { status: 500 })),
      );
      try {
        const t = fakePersistence({ initial: { [PROJECT_KEY]: serializeProject(project('Old')) } });
        render(<App persistence={t.persistence} />);
        await screen.findByRole('button', { name: 'Project' });
        const other = { ...project('Opened'), files: [...files('export const B = 2;')] };
        choose(serializeProject(other));
        await waitFor(() => expect(savedProject(t.data)?.name).toBe('Opened'));
        expect(savedProject(t.data)).toEqual(other);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    test('a tab that takes over shows the other tab’s new project and no download time', async () => {
      const t = fakePersistence({
        initial: {
          [PROJECT_KEY]: serializeProject(project('Old')),
          [META_KEY]: { lastDownloadedAt: '2026-01-02T03:04:05.000Z' },
        },
        mode: 'read-only',
      });
      render(<App persistence={t.persistence} />);
      expect(
        await screen.findByText(new Date('2026-01-02T03:04:05.000Z').toLocaleString()),
      ).toBeTruthy();
      // The other tab starts a new project, then lets go of the lock.
      t.data.set(PROJECT_KEY, serializeProject({ ...project('Untitled'), files: [] }));
      t.data.set(META_KEY, { lastDownloadedAt: null });
      act(() => t.tab.set('editing'));
      expect(await screen.findByText(/Not downloaded yet/)).toBeTruthy();
      await waitFor(() =>
        expect(
          (screen.getByRole('button', { name: 'Project' }) as HTMLButtonElement).disabled,
        ).toBe(false),
      );
      expect(screen.queryByText(/Last downloaded/)).toBeNull();
    });

    test('starting a new project saves the empty project and forgets the download time', async () => {
      const t = fakePersistence({
        initial: {
          [PROJECT_KEY]: serializeProject(project('Old')),
          [META_KEY]: { lastDownloadedAt: '2026-01-02T03:04:05.000Z' },
        },
      });
      render(<App persistence={t.persistence} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Project' }));
      fireEvent.click(screen.getByRole('button', { name: 'New project' }));
      fireEvent.click(screen.getByRole('button', { name: 'Start a new project' }));
      await waitFor(() => expect(savedProject(t.data)?.name).toBe('Untitled'));
      expect(savedProject(t.data)).toMatchObject({ files: [], screens: [] });
      expect(t.data.get(META_KEY)).toEqual({ lastDownloadedAt: null });
    });
  });
});
