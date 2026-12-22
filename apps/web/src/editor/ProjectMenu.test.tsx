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
import { fakePersistence } from '../project/persistenceFakes.ts';
import { META_KEY, PROJECT_KEY } from '../project/storage.ts';
import { createEditorStore } from '../project/store.ts';
import { EditorStoreProvider, ReadOnlyProvider } from './EditorContext.tsx';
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
    initial?: Record<string, unknown>;
  } = {},
) {
  const store = createEditorStore(options.project ?? project());
  const fake = fakePersistence({ initial: options.initial });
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

  test('replaces the project and drops the old analysis so it is made again', async () => {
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

  test('saves the opened project', async () => {
    const { store, fake } = setup();
    // The shell saves what the store holds; here the menu's change reaches the store.
    store.subscribe((state) => fake.persistence.storage.save(state.project));
    await fake.persistence.storage.load();
    choose(serializeProject(project('Saved')));
    await waitFor(() => expect(String(fake.data.get(PROJECT_KEY))).toContain('"name": "Saved"'));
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
      expect((await screen.findByRole('alert')).textContent).toMatch(message);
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
    expect((await screen.findByRole('alert')).textContent).toContain('src/A.tsx');
    expect(store.getState().project).toBe(before);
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

describe('keyboard', () => {
  test('Escape closes the menu', () => {
    setup();
    openMenu();
    fireEvent.keyDown(screen.getByRole('group', { name: 'Project' }), { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Project' })).toBeNull();
  });
});
