// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  defaultSettings,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  type AnalyzeResponse,
  type Project,
  type ProjectFile,
} from '@screen-compiler/shared';
import type { CossRegistry, RegistryResult } from '../coss/registry.ts';
import { createEditorStore, type EditorStoreOptions } from '../project/store.ts';
import { CossNotice } from './CossNotice.tsx';
import { EditorStoreProvider } from './EditorContext.tsx';

afterEach(cleanup);

const registry: CossRegistry = {
  commit: 'c',
  theme: '@import "tailwindcss";\n',
  files: {
    'ui/accordion.tsx': { content: 'accordion', imports: ['lib/utils.ts'] },
    'ui/button.tsx': { content: 'button', imports: ['lib/utils.ts'] },
    'lib/utils.ts': { content: 'utils', imports: [] },
  },
};
const source = (path: string, content = ''): ProjectFile => ({ kind: 'source', path, content });

const project = (files: ProjectFile[] = []): Project => ({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  name: 'Test',
  settings: defaultSettings(),
  files: [source('src/components/Untitled.tsx'), ...files],
  screens: [],
});

const analysisOf = (specifiers: string[]): AnalyzeResponse => ({
  components: [],
  modules: [
    {
      path: 'src/components/Untitled.tsx',
      code: '',
      imports: Object.fromEntries(
        specifiers.map((s) => [
          s,
          { kind: 'external', missing: s.startsWith('@/') ? 'file' : 'package' } as const,
        ]),
      ),
    },
  ],
  styles: [],
  diagnostics: [],
});

const ACCORDION = '@/components/ui/accordion';

function setup({
  specifiers = [ACCORDION],
  files = [],
  options = {},
  load = vi.fn(() => Promise.resolve<RegistryResult>({ ok: true, registry })),
}: {
  specifiers?: string[];
  files?: ProjectFile[];
  options?: EditorStoreOptions;
  load?: ReturnType<typeof vi.fn<() => Promise<RegistryResult>>>;
} = {}) {
  const store = createEditorStore(project(files), options);
  store.setAnalysis(analysisOf(specifiers));
  render(
    <EditorStoreProvider store={store}>
      <CossNotice load={load} />
    </EditorStoreProvider>,
  );
  const paths = () => store.getState().project.files.map((file) => file.path);
  return { store, load, paths };
}

const addButton = (name = 'Add 2 coss files') => screen.findByRole('button', { name });

describe('the offer', () => {
  test('names what is missing and counts every file it will add', async () => {
    setup({ specifiers: [ACCORDION, '@/components/ui/button'] });
    await addButton('Add 3 coss files');
    expect(screen.getByRole('status').textContent).toContain(
      'accordion and button aren’t in the project. Your app needs these files too.',
    );
  });

  test('shows nothing, and fetches nothing, when no alias import is missing', async () => {
    const { load } = setup({ specifiers: ['zod', './gone'] });
    await act(async () => {});
    expect(load).not.toHaveBeenCalled();
    expect(screen.queryByRole('group')).toBeNull();
  });

  test('shows nothing when coss has no such file', async () => {
    const { load } = setup({ specifiers: ['@/widgets/chart'] });
    await act(async () => {});
    expect(load).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('group')).toBeNull();
  });
});

describe('adding', () => {
  test('adds the files and what they import, as one undo step', async () => {
    const { store, paths } = setup();
    fireEvent.click(await addButton());
    expect(paths()).toEqual([
      'src/components/Untitled.tsx',
      'src/components/ui/accordion.tsx',
      'src/lib/utils.ts',
    ]);
    act(() => store.undo());
    expect(paths()).toEqual(['src/components/Untitled.tsx']);
    expect(await addButton()).toBeDefined();
    expect(screen.queryByText(/^Added/)).toBeNull();
  });

  test('keeps a file the project has', async () => {
    const own = source('src/lib/utils.ts', 'my own');
    const { store } = setup({ files: [own] });
    fireEvent.click(await addButton('Add 1 coss file'));
    expect(store.getState().project.files).toContainEqual(own);
  });

  test('says what was added, takes focus, and gives the command for the app', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    setup();
    fireEvent.click(await addButton());
    const group = screen.getByRole('group', { name: 'coss ui files' });
    expect(document.activeElement).toBe(group);
    expect(group.textContent).toContain('Added 2 coss files:');
    expect(group.textContent).toContain('src/lib/utils.ts');

    const command = 'npx shadcn@latest add @coss/accordion';
    fireEvent.click(screen.getByRole('button', { name: `Copy ${command}` }));
    await screen.findByText('Copied.');
    expect(writeText).toHaveBeenCalledWith(command);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('group')).toBeNull();
  });

  test('keeps the first command when more files are added after it', async () => {
    const { store } = setup();
    fireEvent.click(await addButton());
    act(() => store.setAnalysis(analysisOf(['@/components/ui/button'])));
    fireEvent.click(await addButton('Add 1 coss file'));
    expect(screen.getByText('npx shadcn@latest add @coss/accordion @coss/button')).toBeDefined();
  });

  test('adds nothing when a limit refuses it, and says why', async () => {
    const { paths } = setup({ options: { limits: { maxNodes: 9, maxDepth: 9, maxTextFiles: 2 } } });
    fireEvent.click(await addButton());
    expect(screen.getByRole('alert').textContent).toMatch(/^Nothing was added\..*2/);
    expect(paths()).toHaveLength(1);
    expect(await addButton()).toBeDefined();
  });
});

describe('when the copy does not arrive', () => {
  test('offers to try again', async () => {
    const load = vi
      .fn<() => Promise<RegistryResult>>()
      .mockResolvedValueOnce({ ok: false, reason: 'failed' })
      .mockResolvedValue({ ok: true, registry });
    setup({ load });
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await addButton()).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  test('asks for a reload in a tab that is out of date', async () => {
    setup({ load: vi.fn(() => Promise.resolve({ ok: false, reason: 'outdated' } as const)) });
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('Reload the page'),
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
});
