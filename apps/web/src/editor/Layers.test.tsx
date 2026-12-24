// @vitest-environment jsdom
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  type ComponentSpec,
  type GroupNode,
  type InstanceNode,
  type LayoutNode,
  type Project,
} from '@screen-compiler/shared';
import { createEditorStore, type EditorStore } from '../project/store.ts';
import { EditorStoreProvider } from './EditorContext.tsx';
import { Inspector } from './Inspector.tsx';
import { Layers } from './Layers.tsx';
import { COMPONENT_DRAG_TYPE, NODE_DRAG_TYPE } from './dragPayload.ts';
import { actionForKey, dropPosition, flattenTree, type KeyInfo } from './layersKeys.ts';

afterEach(cleanup);

const group = (id: string, children: LayoutNode[] = [], extra: Partial<GroupNode> = {}) =>
  ({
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
    ...extra,
  }) as GroupNode;

const button = (id: string): InstanceNode => ({
  type: 'instance',
  id,
  component: { file: 'src/Button.tsx', exportName: 'Button' },
  props: {},
  children: null,
  grow: false,
});

const card = (id: string, children: LayoutNode[] | string | null = []): InstanceNode => ({
  type: 'instance',
  id,
  component: { file: 'src/Card.tsx', exportName: 'Card' },
  props: {},
  children,
  grow: false,
});

const spec = (name: string, children: ComponentSpec['children']): ComponentSpec => ({
  ref: { file: `src/${name}.tsx`, exportName: name },
  name,
  importKind: 'named',
  props: [],
  children,
  problems: [],
  unresolvedImports: [],
});

const project = (root: GroupNode): Project => ({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  name: 'Test',
  settings: defaultSettings(),
  files: [],
  screens: [{ id: 's1', name: 'Home', frame: { width: 390, height: 844 }, root }],
});

function setup(root: GroupNode, withInspector = false): EditorStore {
  let n = 0;
  const store = createEditorStore(project(root), { newId: () => `n${++n}` });
  store.setAnalysis({
    components: [spec('Button', 'none'), spec('Card', 'optional')],
    modules: [],
    styles: [],
    diagnostics: [],
  });
  render(
    <EditorStoreProvider store={store}>
      <Layers />
      {withInspector ? <Inspector /> : null}
    </EditorStoreProvider>,
  );
  return store;
}

const item = (id: string) =>
  document.querySelector<HTMLElement>(`[data-node-id="${id}"]`) as HTMLElement;
const key = (id: string, init: KeyboardEventInit & { key: string }) =>
  fireEvent.keyDown(item(id), init);
const rootOf = (store: EditorStore) => store.getState().project.screens[0]!.root;
const shape = (node: LayoutNode): unknown =>
  Array.isArray(node.children) ? [node.id, node.children.map(shape)] : node.id;

const tree = () => group('r', [button('a'), group('g', [button('b')]), button('c')]);

describe('the outline', () => {
  test('mirrors the tree, one level deeper for each nesting', () => {
    setup(group('r', [button('a'), card('k', [button('b')]), card('t', 'text')]));
    const levels = screen
      .getAllByRole('treeitem')
      .map((el) => [el.dataset.nodeId, el.getAttribute('aria-level'), el.textContent]);
    expect(levels).toEqual([
      ['r', '1', 'Screen'],
      ['a', '2', 'Button'],
      ['k', '2', 'Card'],
      ['b', '3', 'Button'],
      ['t', '2', 'Card'],
    ]);
  });

  test('adds the file’s name where components share a name, in the outline and the picker', () => {
    const particle = (file: string): ComponentSpec => ({
      ...spec('Particle', 'none'),
      ref: { file: `src/components/${file}`, exportName: 'default' },
    });
    const one = particle('p-accordion-1.tsx');
    const store = setup(group('r', [{ ...button('p'), component: one.ref }, button('a')]));
    const show = (components: ComponentSpec[]) =>
      act(() => store.setAnalysis({ components, modules: [], styles: [], diagnostics: [] }));
    const options = () =>
      within(screen.getByLabelText('Component to add'))
        .getAllByRole('option')
        .map((option) => option.textContent);

    show([one, spec('Button', 'none')]);
    expect([item('p').textContent, ...options()]).toEqual(['Particle', 'Particle', 'Button']);

    show([one, particle('Untitled.tsx'), spec('Button', 'none')]);
    expect(item('p').textContent).toBe('Particle (p-accordion-1)');
    expect(item('a').textContent).toBe('Button');
    expect(options()).toEqual(['Particle (p-accordion-1)', 'Particle (Untitled)', 'Button']);

    // The file's name isn't enough here.
    const card = { ...spec('Card', 'none') };
    show([
      particle('a/index.tsx'),
      particle('b/index.tsx'),
      card,
      { ...card, ref: { ...card.ref, exportName: 'default' } },
    ]);
    expect(options()).toEqual([
      'Particle (src/components/a/index.tsx)',
      'Particle (src/components/b/index.tsx)',
      'Card (src/Card.tsx, Card)',
      'Card (src/Card.tsx, default)',
    ]);
  });

  test('names a group by its direction and flags a missing component', () => {
    setup(
      group('r', [
        group('g', [], { direction: 'row' }),
        { ...button('x'), component: { file: 'gone.tsx', exportName: 'Gone' } },
      ]),
    );
    expect(item('g').textContent).toBe('Group (row)');
    expect(item('x').textContent).toBe('Gone (missing)');
  });

  test('highlights the selection, and clicking selects, with Ctrl adding to it', () => {
    const store = setup(tree());
    fireEvent.click(item('b'));
    expect(store.getState().selection).toEqual(['b']);
    expect(item('b').getAttribute('aria-selected')).toBe('true');
    expect(item('a').getAttribute('aria-selected')).toBe('false');
    fireEvent.click(item('c'), { ctrlKey: true });
    expect(store.getState().selection).toEqual(['b', 'c']);
    fireEvent.click(item('b'), { ctrlKey: true });
    expect(store.getState().selection).toEqual(['c']);
  });

  test('follows a selection made elsewhere', () => {
    const store = setup(tree());
    act(() => store.select(['c']));
    expect(item('c').getAttribute('aria-selected')).toBe('true');
    expect(item('c').tabIndex).toBe(0);
    expect(item('a').tabIndex).toBe(-1);
  });
});

describe('keys', () => {
  test('arrows move the selection and focus', () => {
    const store = setup(tree());
    key('r', { key: 'Enter' });
    expect(store.getState().selection).toEqual(['r']);
    key('r', { key: 'ArrowDown' });
    expect(store.getState().selection).toEqual(['a']);
    expect(document.activeElement).toBe(item('a'));
    key('a', { key: 'ArrowDown' });
    key('g', { key: 'ArrowRight' });
    expect(store.getState().selection).toEqual(['b']);
    key('b', { key: 'ArrowLeft' });
    expect(store.getState().selection).toEqual(['g']);
    key('g', { key: 'End' });
    expect(store.getState().selection).toEqual(['c']);
    key('c', { key: 'Home' });
    expect(store.getState().selection).toEqual(['r']);
  });

  test('Alt+Up and Alt+Down move the node among its siblings, keeping focus on it', () => {
    const store = setup(tree());
    act(() => store.select(['c']));
    item('c').focus();
    key('c', { key: 'ArrowUp', altKey: true });
    expect(rootOf(store).children.map((n) => n.id)).toEqual(['a', 'c', 'g']);
    expect(document.activeElement).toBe(item('c'));
    key('c', { key: 'ArrowDown', altKey: true });
    expect(rootOf(store).children.map((n) => n.id)).toEqual(['a', 'g', 'c']);
    key('c', { key: 'ArrowDown', altKey: true });
    expect(rootOf(store).children.map((n) => n.id)).toEqual(['a', 'g', 'c']);
  });

  test('Tab nests in the group above and Shift+Tab lifts out', () => {
    const store = setup(tree());
    act(() => store.select(['c']));
    key('c', { key: 'Tab' });
    expect(shape(rootOf(store))).toEqual(['r', ['a', ['g', ['b', 'c']]]]);
    expect(item('c').getAttribute('aria-level')).toBe('3');
    key('c', { key: 'Tab', shiftKey: true });
    expect(shape(rootOf(store))).toEqual(['r', ['a', ['g', ['b']], 'c']]);
  });

  test('Tab nests into a component with a children slot', () => {
    const store = setup(group('r', [card('k'), button('a')]));
    key('a', { key: 'Tab' });
    expect(shape(rootOf(store))).toEqual(['r', [['k', ['a']]]]);
  });

  test('Tab that cannot nest is left to the browser, so focus is not trapped', () => {
    setup(tree());
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    item('a').dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    const lifted = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    item('b').dispatchEvent(lifted);
    expect(lifted.defaultPrevented).toBe(true);
  });

  test('Ctrl+G wraps the selection in a group and selects it', () => {
    const store = setup(tree());
    fireEvent.click(item('a'));
    fireEvent.click(item('g'), { ctrlKey: true });
    key('g', { key: 'g', ctrlKey: true });
    expect(shape(rootOf(store))).toEqual(['r', [['n1', ['a', ['g', ['b']]]], 'c']]);
    expect(store.getState().selection).toEqual(['n1']);
    expect(document.activeElement).toBe(item('n1'));
  });

  test('Ctrl+G tells why a selection cannot be wrapped', () => {
    const store = setup(tree());
    fireEvent.click(item('a'));
    fireEvent.click(item('b'), { ctrlKey: true });
    key('a', { key: 'g', ctrlKey: true });
    expect(screen.getByRole('alert').textContent).toMatch(/same parent/);
    expect(shape(rootOf(store))).toEqual(shape(tree()));
  });

  test('Delete removes the node and its subtree, and selects the next one', () => {
    const store = setup(tree());
    act(() => store.select(['g']));
    key('g', { key: 'Delete' });
    expect(shape(rootOf(store))).toEqual(['r', ['a', 'c']]);
    expect(store.getState().selection).toEqual(['c']);
    expect(document.activeElement).toBe(item('c'));
    key('c', { key: 'Delete' });
    expect(store.getState().selection).toEqual(['a']);
  });

  test('the root cannot be deleted, and says so', () => {
    const store = setup(tree());
    key('r', { key: 'Delete' });
    expect(screen.getByRole('alert').textContent).toMatch(/root/);
    expect(rootOf(store).children).toHaveLength(3);
  });

  test('Escape goes back to the add buttons', () => {
    setup(tree());
    key('a', { key: 'Escape' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add group' }));
  });
});

describe('building from the keyboard alone', () => {
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const pick = (name: string) =>
    fireEvent.change(screen.getByLabelText('Component to add'), {
      target: { value: `src/${name}.tsx#${name}` },
    });

  test('a column holding a row of three components', () => {
    const store = setup(group('r'), true);
    key('r', { key: 'Enter' });
    press('Add group'); // the column, inside the screen
    press('Add group'); // the row, inside the column
    fireEvent.change(screen.getByLabelText('Direction'), { target: { value: 'row' } });
    pick('Button');
    press('Add component');
    press('Add component');
    press('Add component');
    expect(shape(rootOf(store))).toEqual(['r', [['n1', [['n2', ['n3', 'n4', 'n5']]]]]]);
    const column = rootOf(store).children[0] as GroupNode;
    expect(column.direction).toBe('column');
    expect((column.children[0] as GroupNode).direction).toBe('row');
  });

  test('one component in a children slot', () => {
    const store = setup(group('r'));
    key('r', { key: 'Enter' });
    pick('Card');
    press('Add component');
    pick('Button');
    press('Add component');
    expect(shape(rootOf(store))).toEqual(['r', [['n1', ['n2']]]]);
    expect((rootOf(store).children[0] as InstanceNode).component.exportName).toBe('Card');
  });

  test('a component that takes no children is followed by the next, not filled', () => {
    const store = setup(group('r'));
    pick('Button');
    press('Add component');
    press('Add component');
    expect(shape(rootOf(store))).toEqual(['r', ['n1', 'n2']]);
  });

  test('the add controls are off while there is nothing to add', () => {
    const store = createEditorStore(project(group('r')));
    render(
      <EditorStoreProvider store={store}>
        <Layers />
      </EditorStoreProvider>,
    );
    expect(
      (screen.getByRole('button', { name: 'Add component' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((screen.getByLabelText('Component to add') as HTMLSelectElement).disabled).toBe(true);
  });
});

describe('dragging', () => {
  const dt = (type: string, data: string) => {
    const store = new Map([[type, data]]);
    return {
      types: [type],
      getData: (t: string) => store.get(t) ?? '',
      setData: (t: string, v: string) => store.set(t, v),
      effectAllowed: '',
      dropEffect: '',
    };
  };
  /** Fires a drag event the way a browser does, with the pointer at `clientY`. */
  const dragEvent = (
    type: 'dragOver' | 'drop',
    el: HTMLElement,
    dataTransfer: ReturnType<typeof dt>,
    clientY: number,
  ) => {
    const event = createEvent[type](el, { dataTransfer });
    Object.defineProperty(event, 'clientY', { value: clientY });
    fireEvent(el, event);
  };
  /** Drops on a row with the pointer at `fraction` of the row's height. */
  const dropOn = (id: string, fraction: number, dataTransfer: ReturnType<typeof dt>) => {
    const el = item(id);
    el.getBoundingClientRect = () => ({ top: 0, height: 100 }) as DOMRect;
    dragEvent('dragOver', el, dataTransfer, fraction * 100);
    dragEvent('drop', el, dataTransfer, fraction * 100);
  };

  test('a row drags as a node, but the root does not', () => {
    setup(tree());
    expect(item('a').draggable).toBe(true);
    expect(item('r').draggable).toBe(false);
    const data = dt('x', '');
    fireEvent.dragStart(item('a'), { dataTransfer: data });
    expect(data.getData(NODE_DRAG_TYPE)).toBe('a');
    expect(data.effectAllowed).toBe('move');
  });

  test('dropping a node on the top, bottom or middle of a group puts it before, after or inside', () => {
    const store = setup(tree());
    dropOn('g', 0.1, dt(NODE_DRAG_TYPE, 'c'));
    expect(shape(rootOf(store))).toEqual(['r', ['a', 'c', ['g', ['b']]]]);
    dropOn('g', 0.9, dt(NODE_DRAG_TYPE, 'a'));
    expect(shape(rootOf(store))).toEqual(['r', ['c', ['g', ['b']], 'a']]);
    dropOn('g', 0.5, dt(NODE_DRAG_TYPE, 'a'));
    expect(shape(rootOf(store))).toEqual(['r', ['c', ['g', ['b', 'a']]]]);
  });

  test('shows where the drop will land, and stops showing it after', () => {
    setup(tree());
    const el = item('a');
    el.getBoundingClientRect = () => ({ top: 0, height: 100 }) as DOMRect;
    dragEvent('dragOver', el, dt(NODE_DRAG_TYPE, 'c'), 80);
    expect(el.dataset.drop).toBe('after');
    dragEvent('drop', el, dt(NODE_DRAG_TYPE, 'c'), 80);
    expect(el.dataset.drop).toBeUndefined();
  });

  test('a node cannot be dropped into itself', () => {
    const store = setup(tree());
    dropOn('g', 0.5, dt(NODE_DRAG_TYPE, 'g'));
    expect(screen.getByRole('alert').textContent).toMatch(/outside itself/);
    expect(shape(rootOf(store))).toEqual(shape(tree()));
  });

  test('a library component dropped on a row is added there and selected', () => {
    const store = setup(tree());
    const ref = JSON.stringify({ file: 'src/Card.tsx', exportName: 'Card' });
    dropOn('a', 0.1, dt(COMPONENT_DRAG_TYPE, ref));
    expect(shape(rootOf(store))).toEqual(['r', [['n1', []], 'a', ['g', ['b']], 'c']]);
    expect(store.getState().selection).toEqual(['n1']);
  });

  test('a library component dropped on the empty outline lands inside the screen', () => {
    const store = setup(tree());
    const ref = JSON.stringify({ file: 'src/Button.tsx', exportName: 'Button' });
    fireEvent.drop(screen.getByRole('tree'), { dataTransfer: dt(COMPONENT_DRAG_TYPE, ref) });
    expect(rootOf(store).children.map((n) => n.id)).toEqual(['a', 'g', 'c', 'n1']);
  });

  test('a component that is not in the library is refused', () => {
    const store = setup(tree());
    const ref = JSON.stringify({ file: 'src/Nope.tsx', exportName: 'Nope' });
    dropOn('a', 0.1, dt(COMPONENT_DRAG_TYPE, ref));
    expect(screen.getByRole('alert').textContent).toMatch(/Nope/);
    expect(rootOf(store).children).toHaveLength(3);
  });

  test('ignores drags that are neither', () => {
    const store = setup(tree());
    dropOn('a', 0.1, dt('text/plain', 'hello'));
    expect(shape(rootOf(store))).toEqual(shape(tree()));
  });

  test('the outline lists no rows without a screen', () => {
    const store = createEditorStore({ ...project(group('r')), screens: [] });
    render(
      <EditorStoreProvider store={store}>
        <Layers />
      </EditorStoreProvider>,
    );
    expect(screen.queryByRole('tree')).toBeNull();
    expect(within(document.body).getByText('There is no screen open.')).toBeTruthy();
    expect(screen.getByText(/Create a screen, or pick one/)).toBeTruthy();
  });
});

describe('layersKeys', () => {
  const info = (k: string, extra: Partial<KeyInfo> = {}): KeyInfo => ({
    key: k,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...extra,
  });
  const rows = flattenTree(tree());

  test('flattens in outline order with depth and place', () => {
    expect(rows.map((r) => [r.id, r.depth, r.parentId, r.index, r.siblings, r.canHold])).toEqual([
      ['r', 1, null, 0, 1, true],
      ['a', 2, 'r', 0, 3, false],
      ['g', 2, 'r', 1, 3, true],
      ['b', 3, 'g', 0, 1, false],
      ['c', 2, 'r', 2, 3, false],
    ]);
  });

  test("ignores keys that are not the panel's, and unknown nodes", () => {
    expect(actionForKey(info('x'), rows, 'a')).toBeNull();
    expect(actionForKey(info('ArrowUp'), rows, 'nope')).toBeNull();
    expect(actionForKey(info('ArrowUp', { ctrlKey: true }), rows, 'a')).toBeNull();
    expect(actionForKey(info('ArrowUp', { shiftKey: true }), rows, 'a')).toBeNull();
    expect(actionForKey(info('ArrowUp', { altKey: true, shiftKey: true }), rows, 'c')).toBeNull();
    expect(actionForKey(info('ArrowLeft', { altKey: true }), rows, 'c')).toBeNull();
  });

  test('stops at the ends of the outline', () => {
    expect(actionForKey(info('ArrowUp'), rows, 'r')).toBeNull();
    expect(actionForKey(info('ArrowDown'), rows, 'c')).toBeNull();
    expect(actionForKey(info('ArrowLeft'), rows, 'r')).toBeNull();
    expect(actionForKey(info('ArrowRight'), rows, 'a')).toBeNull();
    expect(actionForKey(info('Home'), rows, 'r')).toBeNull();
    expect(actionForKey(info('End'), rows, 'c')).toBeNull();
    expect(actionForKey(info('ArrowUp', { altKey: true }), rows, 'a')).toBeNull();
    expect(actionForKey(info('ArrowDown', { altKey: true }), rows, 'c')).toBeNull();
  });

  test('delete picks the next sibling, else the previous, else the parent', () => {
    const next = (id: string) => (actionForKey(info('Delete'), rows, id) as { next: string }).next;
    expect(next('a')).toBe('g');
    expect(next('c')).toBe('g');
    expect(next('b')).toBe('g');
  });

  test('drop position by pointer height', () => {
    expect(dropPosition(0.5, { canHold: true, parentId: null })).toBe('inside');
    expect(dropPosition(0.1, { canHold: true, parentId: 'r' })).toBe('before');
    expect(dropPosition(0.9, { canHold: true, parentId: 'r' })).toBe('after');
    expect(dropPosition(0.5, { canHold: true, parentId: 'r' })).toBe('inside');
    expect(dropPosition(0.4, { canHold: false, parentId: 'r' })).toBe('before');
    expect(dropPosition(0.6, { canHold: false, parentId: 'r' })).toBe('after');
  });
});
