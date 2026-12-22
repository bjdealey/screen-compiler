// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  type AnalyzeResponse,
  type Project,
} from '@screen-compiler/shared';
import type { AnalyzeInput, AnalyzeResult } from '../api/client.ts';
import { createEditorStore, type EditorStore } from '../project/store.ts';
import { EditorStoreProvider } from './EditorContext.tsx';
import { EditorShell } from './EditorShell.tsx';
import { Settings } from './Settings.tsx';

afterEach(cleanup);

const project = (patch: Partial<Project> = {}): Project => ({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  name: 'Shop',
  settings: defaultSettings(),
  files: [],
  screens: [],
  ...patch,
});

function setup(initial: Project = project()): EditorStore {
  const store = createEditorStore(initial);
  render(
    <EditorStoreProvider store={store}>
      <Settings />
    </EditorStoreProvider>,
  );
  return store;
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('project name', () => {
  test('saves a valid name', () => {
    const store = setup();
    type('Project name', 'Checkout');
    expect(store.getState().project.name).toBe('Checkout');
  });

  test('shows an error inline and keeps the old name when it is empty or over 80 characters', () => {
    const store = setup();
    type('Project name', '');
    expect(screen.getByRole('alert').textContent).toMatch(/at least 1 character/);
    expect(screen.getByLabelText('Project name').getAttribute('aria-invalid')).toBe('true');
    expect(store.getState().project.name).toBe('Shop');
    type('Project name', 'x'.repeat(81));
    expect(screen.getByRole('alert').textContent).toMatch(/at most 80 characters/);
    expect(store.getState().project.name).toBe('Shop');
    type('Project name', 'x'.repeat(80));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(store.getState().project.name).toHaveLength(80);
  });

  test('leaving an invalid field puts the saved name back', () => {
    setup();
    type('Project name', '');
    fireEvent.blur(screen.getByLabelText('Project name'));
    expect((screen.getByLabelText('Project name') as HTMLInputElement).value).toBe('Shop');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('folders', () => {
  test('edits the components and screens folders and rejects bad paths', () => {
    const store = setup();
    type('Components folder', 'app/ui');
    type('Screens folder', 'app/pages');
    expect(store.getState().project.settings.componentsDir).toBe('app/ui');
    expect(store.getState().project.settings.screensDir).toBe('app/pages');

    type('Components folder', '/abs');
    expect(screen.getByRole('alert').textContent).toMatch(/relative path/);
    expect(store.getState().project.settings.componentsDir).toBe('app/ui');
    type('Screens folder', 'a/../b');
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    expect(store.getState().project.settings.screensDir).toBe('app/pages');
  });

  test("changing the components folder doesn't move files already uploaded", () => {
    const files: Project['files'] = [
      { kind: 'source', path: 'src/components/Button.tsx', content: 'export const a = 1;' },
    ];
    const store = setup(project({ files }));
    type('Components folder', 'app/ui');
    expect(store.getState().project.settings.componentsDir).toBe('app/ui');
    expect(store.getState().project.files).toBe(files);
  });
});

describe('aliases', () => {
  test('edits, adds and removes aliases', () => {
    const store = setup();
    type('Alias 1 prefix', '~/');
    expect(store.getState().project.settings.aliases).toEqual([{ prefix: '~/', target: 'src/' }]);

    fireEvent.click(screen.getByRole('button', { name: 'Add alias' }));
    expect(store.getState().project.settings.aliases).toHaveLength(1);
    type('Alias 2 prefix', '#/');
    type('Alias 2 folder', 'lib/');
    expect(store.getState().project.settings.aliases).toEqual([
      { prefix: '~/', target: 'src/' },
      { prefix: '#/', target: 'lib/' },
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Remove alias 1' }));
    expect(store.getState().project.settings.aliases).toEqual([{ prefix: '#/', target: 'lib/' }]);
  });

  test('shows an error for an alias that is invalid or repeated and does not save it', () => {
    const store = setup();
    type('Alias 1 prefix', '@');
    expect(screen.getByRole('alert').textContent).toMatch(/Alias 1/);
    expect(store.getState().project.settings.aliases).toEqual([{ prefix: '@/', target: 'src/' }]);
    fireEvent.blur(screen.getByLabelText('Alias 1 prefix'));
    expect(screen.queryByRole('alert')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Add alias' }));
    type('Alias 2 prefix', '@/');
    type('Alias 2 folder', 'lib/');
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(/Alias 2/);
    expect(alert.textContent).toMatch(/used twice/);
    expect(store.getState().project.settings.aliases).toHaveLength(1);
  });
});

describe('tailwind', () => {
  test('is auto, on or off', () => {
    const store = setup();
    const select = screen.getByLabelText('Tailwind') as HTMLSelectElement;
    expect(select.value).toBe('auto');
    expect([...select.options].map((o) => o.value)).toEqual(['auto', 'on', 'off']);
    fireEvent.change(select, { target: { value: 'on' } });
    expect(store.getState().project.settings.tailwind).toBe('on');
    fireEvent.change(select, { target: { value: 'off' } });
    expect(store.getState().project.settings.tailwind).toBe('off');
  });

  test('a change is one undo step', () => {
    const store = setup();
    fireEvent.change(screen.getByLabelText('Tailwind'), { target: { value: 'on' } });
    store.undo();
    expect(store.getState().project.settings.tailwind).toBe('auto');
  });
});

describe('global stylesheets', () => {
  const files: Project['files'] = [
    { kind: 'css', path: 'src/a.css', content: '' },
    { kind: 'css', path: 'src/b.css', content: '' },
    { kind: 'css', path: 'src/c.css', content: '' },
    { kind: 'source', path: 'src/x.tsx', content: '' },
  ];

  test('is auto by default and lists nothing to choose', () => {
    setup(project({ files }));
    expect((screen.getByLabelText('Auto') as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByRole('list', { name: /Global stylesheets/ })).toBeNull();
  });

  test('choosing files starts from what auto picks, then adds, reorders and removes', () => {
    const store = setup(project({ files }));
    act(() =>
      store.setAnalysis({
        components: [],
        modules: [],
        diagnostics: [],
        styles: files
          .filter((f) => f.kind === 'css')
          .map((f) => ({
            path: f.path,
            css: '',
            urls: [],
            imports: [],
            tailwind: false,
          })),
      }),
    );
    fireEvent.click(screen.getByLabelText('Choose files'));
    expect(store.getState().project.settings.globalStyles).toEqual([
      'src/a.css',
      'src/b.css',
      'src/c.css',
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Remove src/a.css' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move src/b.css down' }));
    expect(store.getState().project.settings.globalStyles).toEqual(['src/c.css', 'src/b.css']);
    fireEvent.click(screen.getByRole('button', { name: 'Move src/b.css up' }));
    expect(store.getState().project.settings.globalStyles).toEqual(['src/b.css', 'src/c.css']);

    fireEvent.change(screen.getByLabelText('Add a stylesheet'), {
      target: { value: 'src/a.css' },
    });
    const list = screen.getByRole('list', { name: /Global stylesheets/ });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      expect.stringContaining('src/b.css'),
      expect.stringContaining('src/c.css'),
      expect.stringContaining('src/a.css'),
    ]);
    expect(store.getState().project.settings.globalStyles).toEqual([
      'src/b.css',
      'src/c.css',
      'src/a.css',
    ]);
  });

  test('the first file cannot move up and the last cannot move down', () => {
    setup(
      project({
        files,
        settings: { ...defaultSettings(), globalStyles: ['src/a.css', 'src/b.css'] },
      }),
    );
    expect(
      (screen.getByRole('button', { name: 'Move src/a.css up' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Move src/b.css down' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  test('going back to auto keeps nothing of the list', () => {
    const store = setup(
      project({ files, settings: { ...defaultSettings(), globalStyles: ['src/a.css'] } }),
    );
    fireEvent.click(screen.getByLabelText('Auto'));
    expect(store.getState().project.settings.globalStyles).toBe('auto');
  });
});

describe('in the editor', () => {
  const ok = (): AnalyzeResponse => ({ components: [], modules: [], styles: [], diagnostics: [] });

  test('opens from the header, and changed aliases re-run the analysis', async () => {
    const analyze = vi.fn(
      async (_input: AnalyzeInput) => ({ status: 'ok', response: ok() }) as AnalyzeResult,
    );
    const store = createEditorStore(
      project({ files: [{ kind: 'source', path: 'src/A.tsx', content: '' }] }),
    );
    render(<EditorShell store={store} analyze={analyze} />);
    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('region', { name: 'Project settings' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    type('Alias 1 prefix', '~/');
    await waitFor(() => expect(analyze).toHaveBeenCalledTimes(2));
    expect(analyze.mock.calls[1]?.[0].settings.aliases).toEqual([{ prefix: '~/', target: 'src/' }]);

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.queryByRole('region', { name: 'Project settings' })).toBeNull();
  });

  test('a Tailwind change reaches the store for the preview to read', () => {
    const store = createEditorStore(project());
    const seen: string[] = [];
    store.subscribe((s) => seen.push(s.project.settings.tailwind));
    render(<EditorShell store={store} analyze={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.change(screen.getByLabelText('Tailwind'), { target: { value: 'on' } });
    expect(seen).toEqual(['on']);
  });
});
