// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  type AnalyzeResponse,
  type ComponentSpec,
  type GroupNode,
  type Project,
} from '@screen-compiler/shared';
import { createEditorStore, type EditorStore } from '../project/store.ts';
import { EditorStoreProvider } from './EditorContext.tsx';
import { Library } from './Library.tsx';
import { COMPONENT_DRAG_TYPE, isComponentDrag, readDraggedComponent } from './dragPayload.ts';

afterEach(cleanup);

const root = (id: string, children: GroupNode['children'] = []): GroupNode => ({
  type: 'group',
  id,
  direction: 'column',
  gap: 0,
  padding: 0,
  align: 'stretch',
  justify: 'start',
  wrap: false,
  grow: false,
  children,
});

const project = (): Project => ({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  name: 'Test',
  settings: defaultSettings(),
  files: [
    { kind: 'source', path: 'src/components/Button.tsx', content: 'export const Button = 1;' },
    { kind: 'source', path: 'src/components/Card.tsx', content: 'export const Card = 1;' },
    { kind: 'css', path: 'src/index.css', content: 'body{}' },
  ],
  screens: [
    {
      id: 's1',
      name: 'Home',
      frame: { width: 390, height: 844 },
      root: root('r', [
        {
          type: 'instance',
          id: 'i1',
          component: { file: 'src/components/Button.tsx', exportName: 'Button' },
          props: {},
          children: null,
          grow: false,
        },
      ]),
    },
  ],
});

const component = (
  name: string,
  file: string,
  extra: Partial<ComponentSpec> = {},
): ComponentSpec => ({
  ref: { file, exportName: name },
  name,
  importKind: 'named',
  props: [],
  children: 'none',
  problems: [],
  unresolvedImports: [],
  ...extra,
});

const analysis = (): AnalyzeResponse => ({
  components: [
    component('Button', 'src/components/Button.tsx', {
      props: [
        { name: 'label', required: true, kind: 'string', typeText: 'string' },
        { name: 'size', required: false, kind: 'enum', typeText: "'sm' | 'lg'" },
      ],
      problems: [
        {
          code: 'REQUIRED_PROP_NEEDS_VALUE',
          message: 'label is required and has no default',
          prop: 'label',
        },
      ],
    }),
    component('Card', 'src/components/Card.tsx', {
      problems: [{ code: 'NO_PROPS_TYPE', message: "Card's props couldn't be read" }],
    }),
    component('Icon', 'src/icons/Icon.tsx', {
      problems: [
        { code: 'UNRESOLVED_IMPORT', message: 'Cannot find "lucide"', specifier: 'lucide' },
      ],
      unresolvedImports: ['lucide'],
    }),
  ],
  modules: [],
  styles: [],
  diagnostics: [],
});

function setup(withAnalysis = true): EditorStore {
  const store = createEditorStore(project());
  if (withAnalysis) store.setAnalysis(analysis());
  render(
    <EditorStoreProvider store={store}>
      <Library />
    </EditorStoreProvider>,
  );
  return store;
}

const paths = () =>
  within(screen.getByRole('list', { name: 'Files' }))
    .getAllByRole('listitem')
    .map((li) => li.querySelector('.library-path')?.textContent);

describe('files', () => {
  test('lists every file by app path', () => {
    setup();
    expect(paths()).toEqual([
      'src/components/Button.tsx',
      'src/components/Card.tsx',
      'src/index.css',
    ]);
  });

  test('renaming a file moves it and every instance follows', () => {
    const store = setup();
    fireEvent.click(
      screen.getByRole('button', { name: 'Rename or move src/components/Button.tsx' }),
    );
    fireEvent.change(screen.getByLabelText('New path for src/components/Button.tsx'), {
      target: { value: 'src/ui/Button.tsx' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(paths()).toContain('src/ui/Button.tsx');
    const node = store.getState().project.screens[0]?.root.children[0];
    expect(node?.type === 'instance' && node.component.file).toBe('src/ui/Button.tsx');
  });

  test('shows why a rename is refused and keeps the file', () => {
    const store = setup();
    fireEvent.click(
      screen.getByRole('button', { name: 'Rename or move src/components/Button.tsx' }),
    );
    fireEvent.change(screen.getByLabelText('New path for src/components/Button.tsx'), {
      target: { value: 'src/components/Card.tsx' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toContain('already exists');
    expect(store.getState().project.files.map((f) => f.path)).toContain(
      'src/components/Button.tsx',
    );
  });

  test('cancel and an unchanged path leave the file alone', () => {
    const store = setup();
    const before = store.getState().project;
    fireEvent.click(screen.getByRole('button', { name: 'Rename or move src/index.css' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rename or move src/index.css' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(store.getState().project).toBe(before);
    expect(screen.queryByRole('textbox', { name: /New path/ })).toBeNull();
  });

  test('deleting asks first, and can be undone', () => {
    const store = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Delete src/index.css' }));
    expect(store.getState().project.files).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(store.getState().project.files).toHaveLength(3);

    fireEvent.click(screen.getByRole('button', { name: 'Delete src/index.css' }));
    const confirm = screen.getByRole('group', { name: 'Confirm delete of src/index.css' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    expect(store.getState().project.files).toHaveLength(2);
    expect(paths()).not.toContain('src/index.css');

    act(() => store.undo());
    expect(paths()).toContain('src/index.css');
  });
});

describe('components', () => {
  test('shows each component with its props', () => {
    setup();
    const props = screen.getByRole('list', { name: 'Props of Button' });
    expect(
      within(props)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['label (required): string', "size: 'sm' | 'lg'"]);
  });

  test('shows a required prop that needs a value', () => {
    setup();
    const problems = screen.getByRole('list', { name: 'Problems with Button' });
    expect(problems.textContent).toContain('Required prop needs a value');
    expect(problems.textContent).toContain('label is required');
  });

  test('shows a missing props type and an unresolved import', () => {
    setup();
    expect(screen.getByRole('list', { name: 'Problems with Card' }).textContent).toContain(
      'No props type',
    );
    expect(screen.getByRole('list', { name: 'Problems with Icon' }).textContent).toContain(
      'Unresolved import',
    );
  });

  test('shows no problems for a clean component', () => {
    const store = createEditorStore(project());
    store.setAnalysis({ ...analysis(), components: [component('Clean', 'src/Clean.tsx')] });
    render(
      <EditorStoreProvider store={store}>
        <Library />
      </EditorStoreProvider>,
    );
    expect(screen.queryByRole('list', { name: 'Problems with Clean' })).toBeNull();
    expect(screen.getByText('No props')).toBeTruthy();
  });

  test('lists no components before the first analysis', () => {
    setup(false);
    expect(screen.getByText('No components.')).toBeTruthy();
  });

  test('updates when a new analysis arrives', () => {
    const store = setup(false);
    act(() => store.setAnalysis(analysis()));
    expect(screen.getByText('Icon')).toBeTruthy();
  });
});

describe('the look of the lists', () => {
  test('a path that is cut short is whole in its title', () => {
    setup();
    for (const row of within(screen.getByRole('list', { name: 'Files' })).getAllByRole(
      'listitem',
    )) {
      const path = row.querySelector('.library-path')!;
      expect(path.getAttribute('title')).toBe(path.textContent);
    }
  });

  test('only the button that confirms a delete looks destructive', () => {
    setup();
    const destructive = () =>
      screen.getAllByRole('button').filter((b) => b.classList.contains('bg-destructive'));
    expect(destructive()).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete src/index.css' }));
    expect(destructive().map((b) => b.textContent)).toEqual(['Delete']);
  });

  test('an empty list says what to do next, which differs during a search', () => {
    const store = createEditorStore({ ...project(), files: [] });
    render(
      <EditorStoreProvider store={store}>
        <Library />
      </EditorStoreProvider>,
    );
    expect(screen.getByText('Upload your components to start.')).toBeTruthy();
    expect(screen.getByText(/Upload a .tsx file/)).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
    expect(screen.getAllByText('Try another search.')).toHaveLength(2);
  });
});

describe('search', () => {
  const search = (value: string) =>
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the library' }), {
      target: { value },
    });

  test('filters components by name, ignoring case', () => {
    setup();
    search('car');
    expect(screen.queryByText('Button')).toBeNull();
    expect(screen.getByText('Card')).toBeTruthy();
  });

  test('filters files and components by path', () => {
    setup();
    search('icons/');
    expect(screen.getByText('Icon')).toBeTruthy();
    expect(screen.queryByText('Card')).toBeNull();
    expect(screen.getByText('No files.')).toBeTruthy();
    search('index.css');
    expect(paths()).toEqual(['src/index.css']);
    expect(screen.getByText('No components.')).toBeTruthy();
  });

  test('an empty search shows everything again', () => {
    setup();
    search('zzz');
    search('  ');
    expect(paths()).toHaveLength(3);
  });
});

describe('drag source', () => {
  function drag(name: string) {
    const store = new Map<string, string>();
    const dataTransfer = {
      setData: (type: string, value: string) => store.set(type, value),
      getData: (type: string) => store.get(type) ?? '',
      get types() {
        return [...store.keys()];
      },
      effectAllowed: 'none',
    };
    const item = document.querySelector(`[data-component="${name}"]`) as HTMLElement;
    fireEvent.dragStart(item, { dataTransfer });
    return { item, dataTransfer: dataTransfer as unknown as DataTransfer };
  }

  test('components are draggable and carry their ref', () => {
    setup();
    const { item, dataTransfer } = drag('Button');
    expect(item.getAttribute('draggable')).toBe('true');
    expect(isComponentDrag(dataTransfer)).toBe(true);
    expect(readDraggedComponent(dataTransfer)).toEqual({
      file: 'src/components/Button.tsx',
      exportName: 'Button',
    });
    expect(dataTransfer.effectAllowed).toBe('copy');
  });

  test('files are not draggable', () => {
    setup();
    expect(document.querySelectorAll('[aria-label="Files"] [draggable="true"]')).toHaveLength(0);
  });

  test('a drag that is not a component reads as null', () => {
    const empty = { types: [], getData: () => '' } as unknown as DataTransfer;
    expect(isComponentDrag(empty)).toBe(false);
    expect(readDraggedComponent(empty)).toBeNull();
    const bad = (text: string) =>
      ({ types: [COMPONENT_DRAG_TYPE], getData: () => text }) as unknown as DataTransfer;
    expect(readDraggedComponent(bad('not json'))).toBeNull();
    expect(readDraggedComponent(bad('{"file":1}'))).toBeNull();
  });
});

describe('upload', () => {
  test('opens the upload dialog and closes it again', () => {
    setup();
    const upload = screen.getByRole('button', { name: 'Upload' });
    expect(upload.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(upload);
    const dialog = screen.getByRole('dialog', { name: 'Add files to the project' });
    expect(upload.getAttribute('aria-expanded')).toBe('true');
    expect(upload.getAttribute('aria-controls')).toBe(dialog.id);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(upload.getAttribute('aria-expanded')).toBe('false');
  });

  test('focus moves into the dialog and back to Upload on Close', () => {
    setup();
    const upload = screen.getByRole('button', { name: 'Upload' });
    upload.focus();
    fireEvent.click(upload);
    expect(document.activeElement).toBe(screen.getByLabelText('Target folder'));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(document.activeElement).toBe(upload);
  });

  test('Escape closes the dialog and returns focus to Upload', () => {
    setup();
    const upload = screen.getByRole('button', { name: 'Upload' });
    fireEvent.click(upload);
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(upload);
  });
});
