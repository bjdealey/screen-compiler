// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, describe, expect, test } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  type Project,
} from '@screen-compiler/shared';
import { createEditorStore, type EditorStore } from '../project/store.ts';
import { EditorStoreProvider } from './EditorContext.tsx';
import { UploadDialog } from './UploadDialog.tsx';

afterEach(cleanup);

const project = (files: Project['files'] = []): Project => ({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  name: 'Test',
  settings: defaultSettings(),
  files,
  screens: [],
});

function setup(
  files: Project['files'] = [],
  limits?: Parameters<typeof createEditorStore>[1],
): EditorStore {
  const store = createEditorStore(project(files), limits);
  render(
    <EditorStoreProvider store={store}>
      <UploadDialog onClose={() => undefined} />
    </EditorStoreProvider>,
  );
  return store;
}

function folderFile(relativePath: string, body: string): File {
  const file = new File([body], relativePath.slice(relativePath.lastIndexOf('/') + 1));
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });
  return file;
}

const choose = (label: string, files: File[]) =>
  fireEvent.change(screen.getByLabelText(label), { target: { files } });

const paths = (store: EditorStore) => store.getState().project.files.map((f) => f.path);

describe('target folder', () => {
  test('defaults to the components folder', () => {
    setup();
    expect((screen.getByLabelText('Target folder') as HTMLInputElement).value).toBe(
      'src/components',
    );
  });

  test('a folder upload goes into the folder typed', async () => {
    const store = setup();
    fireEvent.change(screen.getByLabelText('Target folder'), { target: { value: 'src' } });
    choose('Upload a folder', [
      folderFile('kit/index.css', 'body{}'),
      folderFile('kit/lib/util.ts', 'export {}'),
      folderFile('kit/README.md', '#'),
    ]);
    await screen.findByRole('status');
    expect(paths(store)).toEqual(['src/index.css', 'src/lib/util.ts']);
    const skipped = within(screen.getByRole('list', { name: 'Skipped files' }));
    expect(skipped.getByText(/kit\/README\.md/)).toBeTruthy();
    expect(skipped.getByText(/not a source, CSS, image or font file/)).toBeTruthy();
  });

  test('picked files land straight in the default folder', async () => {
    const store = setup();
    choose('Upload files', [new File(['export const A = 1;'], 'A.tsx')]);
    await screen.findByRole('status');
    expect(paths(store)).toEqual(['src/components/A.tsx']);
  });

  test('an invalid target adds nothing', async () => {
    const store = setup();
    fireEvent.change(screen.getByLabelText('Target folder'), { target: { value: '../x' } });
    choose('Upload files', [new File(['x'], 'A.tsx')]);
    await screen.findByRole('alert');
    expect(paths(store)).toEqual([]);
  });
});

describe('limits', () => {
  test('a refused upload names the file and adds nothing', async () => {
    const store = setup([], { limits: { maxNodes: 100, maxDepth: 10, maxFileBytes: 10 } });
    choose('Upload files', [new File(['ok'], 'Small.tsx'), new File(['x'.repeat(11)], 'Big.tsx')]);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('src/components/Big.tsx');
    expect(alert.textContent).toContain('Nothing was added');
    expect(paths(store)).toEqual([]);
  });

  test('a file too big to read is named, and nothing else is added or announced', async () => {
    const store = setup();
    choose('Upload files', [
      new File(['ok'], 'Small.tsx'),
      new File(['x'.repeat(600 * 1024)], 'Huge.tsx'),
    ]);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('src/components/Huge.tsx');
    expect(alert.textContent).toContain('Nothing was added');
    expect(paths(store)).toEqual([]);
    expect(screen.queryByText(/Added/)).toBeNull();
  });
});

describe('limits that apply to the whole project', () => {
  test('an uploaded file that breaks the file count is named', async () => {
    const store = setup(
      [
        { kind: 'css', path: 'a.css', content: '' },
        { kind: 'css', path: 'b.css', content: '' },
      ],
      { limits: { maxNodes: 100, maxDepth: 10, maxTextFiles: 2 } },
    );
    choose('Upload files', [new File(['x'], 'C.tsx')]);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('src/components/C.tsx');
    expect(paths(store)).toEqual(['a.css', 'b.css']);
  });

  test('an uploaded file that breaks the project size is named', async () => {
    const store = setup([], { limits: { maxNodes: 100, maxDepth: 10, maxProjectBytes: 1000 } });
    choose('Upload files', [new File(['x'.repeat(2000)], 'Big.css')]);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('src/components/Big.css');
    expect(paths(store)).toEqual([]);
  });

  test('a pasted file that breaks a limit is named', () => {
    const store = setup([{ kind: 'css', path: 'a.css', content: '' }], {
      limits: { maxNodes: 100, maxDepth: 10, maxTextFiles: 1 },
    });
    fireEvent.change(screen.getByLabelText('Path for pasted source'), {
      target: { value: 'src/ui/Card.tsx' },
    });
    fireEvent.change(screen.getByLabelText('Pasted source'), { target: { value: 'export {}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add pasted file' }));
    expect(screen.getByRole('alert').textContent).toContain('src/ui/Card.tsx');
    expect(paths(store)).toEqual(['a.css']);
  });
});

describe('keyboard', () => {
  test('focus starts on the target folder', () => {
    setup();
    expect(document.activeElement).toBe(screen.getByLabelText('Target folder'));
  });

  test('Escape closes the dialog', () => {
    const store = createEditorStore(project());
    let closed = 0;
    render(
      <EditorStoreProvider store={store}>
        <UploadDialog onClose={() => (closed += 1)} />
      </EditorStoreProvider>,
    );
    fireEvent.keyDown(screen.getByLabelText('Target folder'), { key: 'Escape' });
    expect(closed).toBe(1);
    fireEvent.keyDown(screen.getByLabelText('Target folder'), { key: 'a' });
    expect(closed).toBe(1);
  });
});

describe('focus after an upload', () => {
  // Focus moves in an effect, which can run just after the result's text appears.
  const focusOnResult = () =>
    waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText('Upload result'));
    });

  test('moves into the dialog on the result, and Escape still closes it', async () => {
    const store = createEditorStore(project());
    let closed = 0;
    render(
      <EditorStoreProvider store={store}>
        <UploadDialog onClose={() => (closed += 1)} />
      </EditorStoreProvider>,
    );
    const input = screen.getByLabelText('Upload files') as HTMLInputElement;
    input.focus();
    choose('Upload files', [new File(['x'], 'A.tsx')]);
    await screen.findByText('Added 1 file.');
    expect(input.disabled).toBe(false);
    await focusOnResult();
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(closed).toBe(1);
  });

  test('a refused upload also moves focus to the result', async () => {
    setup();
    choose('Upload files', [new File(['x'], 'A.tsx')]);
    await screen.findByText('Added 1 file.');
    fireEvent.change(screen.getByLabelText('Target folder'), { target: { value: '../x' } });
    choose('Upload files', [new File(['x'], 'B.tsx')]);
    await screen.findByRole('alert');
    await focusOnResult();
  });

  test('the status paragraph stays mounted between results', async () => {
    setup();
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('');
    choose('Upload files', [new File(['x'], 'A.tsx')]);
    await screen.findByText('Added 1 file.');
    expect(screen.getByRole('status')).toBe(status);
  });
});

describe('a second pick while an upload runs', () => {
  test('is ignored', async () => {
    const store = setup();
    choose('Upload files', [new File(['x'], 'A.tsx')]);
    choose('Upload files', [new File(['x'], 'B.tsx')]);
    await screen.findByText('Added 1 file.');
    expect(paths(store)).toEqual(['src/components/A.tsx']);
  });
});

describe('replacing', () => {
  test('a file at a taken path replaces it', async () => {
    const store = setup([{ kind: 'source', path: 'src/components/A.tsx', content: 'old' }]);
    choose('Upload files', [new File(['new'], 'A.tsx')]);
    await waitFor(() => {
      expect(store.getState().project.files).toEqual([
        { kind: 'source', path: 'src/components/A.tsx', content: 'new' },
      ]);
    });
  });
});

describe('replacing in a project near its size limit', () => {
  const folderOf = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      folderFile(`components/C${i}.tsx`, 'x'.repeat(500 * 1024)),
    );

  test('a components folder can be uploaded again over itself', async () => {
    const store = setup(
      Array.from({ length: 12 }, (_, i) => ({
        kind: 'source' as const,
        path: `src/components/C${i}.tsx`,
        content: 'y'.repeat(500 * 1024),
      })),
    );
    choose('Upload a folder', folderOf(12));
    const status = await screen.findByRole('status', {}, { timeout: 5000 });
    await waitFor(() => expect(status.textContent).toBe('Added 12 files.'));
    expect(screen.queryByRole('alert')).toBeNull();
    const files = store.getState().project.files;
    expect(files).toHaveLength(12);
    expect(files.every((f) => f.kind === 'source' && f.content.startsWith('x'))).toBe(true);
  });

  test('new files that would not fit are still refused', async () => {
    const store = setup(
      Array.from({ length: 12 }, (_, i) => ({
        kind: 'source' as const,
        path: `src/components/C${i}.tsx`,
        content: 'y'.repeat(500 * 1024),
      })),
    );
    choose(
      'Upload a folder',
      folderOf(12).map((f, i) => folderFile(`components/New${i}.tsx`, 'x'.repeat(500 * 1024))),
    );
    const alert = await screen.findByRole('alert', {}, { timeout: 5000 });
    expect(alert.textContent).toContain('Nothing was added');
    expect(paths(store)).toHaveLength(12);
    expect(paths(store)[0]).toBe('src/components/C0.tsx');
  });
});

describe('pasted source', () => {
  test('asks for a full path prefilled with Untitled.tsx', () => {
    setup();
    expect((screen.getByLabelText('Path for pasted source') as HTMLInputElement).value).toBe(
      'src/components/Untitled.tsx',
    );
  });

  test('adds the source at the path typed', () => {
    const store = setup();
    fireEvent.change(screen.getByLabelText('Path for pasted source'), {
      target: { value: 'src/ui/Card.tsx' },
    });
    fireEvent.change(screen.getByLabelText('Pasted source'), {
      target: { value: 'export const Card = () => null;' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add pasted file' }));
    expect(store.getState().project.files).toEqual([
      { kind: 'source', path: 'src/ui/Card.tsx', content: 'export const Card = () => null;' },
    ]);
  });

  const paste = (text: string, button = 'Add pasted file') => {
    fireEvent.change(screen.getByLabelText('Pasted source'), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: button }));
  };
  const pathField = () => screen.getByLabelText<HTMLInputElement>('Path for pasted source');

  test('pasting twice keeps both', () => {
    const store = setup();
    paste('first');
    expect(pathField().value).toBe('src/components/Untitled-2.tsx');
    expect(screen.getByLabelText<HTMLTextAreaElement>('Pasted source').value).toBe('');
    paste('second');
    expect(store.getState().project.files).toEqual([
      { kind: 'source', path: 'src/components/Untitled.tsx', content: 'first' },
      { kind: 'source', path: 'src/components/Untitled-2.tsx', content: 'second' },
    ]);
  });

  test('starts at a free path when the dialog opens', () => {
    setup([{ kind: 'source', path: 'src/components/Untitled.tsx', content: '' }]);
    expect(pathField().value).toBe('src/components/Untitled-2.tsx');
  });

  test('at a taken path, the button and the result say it replaces the file', () => {
    const store = setup([{ kind: 'source', path: 'src/ui/Card.tsx', content: 'old' }]);
    fireEvent.change(pathField(), { target: { value: ' src/ui/Card.tsx' } });
    expect(screen.queryByRole('button', { name: 'Add pasted file' })).toBeNull();
    paste('new', 'Replace file');
    expect(screen.getByRole('status').textContent).toBe('Replaced src/ui/Card.tsx.');
    expect(store.getState().project.files).toEqual([
      { kind: 'source', path: 'src/ui/Card.tsx', content: 'new' },
    ]);
    expect(screen.getByRole('button', { name: 'Add pasted file' })).toBeTruthy();
  });

  test('a path that is not valid adds nothing', () => {
    const store = setup();
    fireEvent.change(screen.getByLabelText('Path for pasted source'), {
      target: { value: '/etc/a.tsx' },
    });
    fireEvent.change(screen.getByLabelText('Pasted source'), { target: { value: 'export {}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add pasted file' }));
    expect(screen.getByRole('alert').textContent).toContain('/etc/a.tsx');
    expect(paths(store)).toEqual([]);
  });
});

describe('accessibility', () => {
  // The dialog is rendered into a bare jsdom document, so the page-level rules don't apply.
  const violations = async () => {
    const results = await axe.run(screen.getByRole('dialog'), {
      rules: { region: { enabled: false } },
    });
    return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  };

  test('the dialog has no serious or critical violations when it opens', async () => {
    setup();
    expect(await violations()).toEqual([]);
  });

  test('the result container has a role that can carry its name', () => {
    setup();
    expect(screen.getByRole('group', { name: 'Upload result' })).toBe(
      screen.getByLabelText('Upload result'),
    );
  });

  test('none after an upload that added files and skipped some', async () => {
    setup();
    choose('Upload a folder', [
      folderFile('kit/A.tsx', 'export const A = 1;'),
      folderFile('kit/README.md', '#'),
    ]);
    await screen.findByText('Added 1 file.');
    expect(screen.getByRole('list', { name: 'Skipped files' })).toBeTruthy();
    expect(await violations()).toEqual([]);
  });

  test('none after a refusal', async () => {
    setup([], { limits: { maxNodes: 100, maxDepth: 10, maxFileBytes: 10 } });
    choose('Upload files', [new File(['x'.repeat(11)], 'Big.tsx')]);
    await screen.findByRole('alert');
    expect(await violations()).toEqual([]);
  });

  test('none after a refused pasted file', async () => {
    setup();
    fireEvent.change(screen.getByLabelText('Path for pasted source'), {
      target: { value: '/etc/a.tsx' },
    });
    fireEvent.change(screen.getByLabelText('Pasted source'), { target: { value: 'export {}' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add pasted file' }));
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(await violations()).toEqual([]);
  });
});
