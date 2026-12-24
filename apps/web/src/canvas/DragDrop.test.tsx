// @vitest-environment jsdom
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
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
import { EditorStoreProvider, ReadOnlyProvider } from '../editor/EditorContext.tsx';
import { useEditorState } from '../editor/EditorContext.tsx';
import {
  COMPONENT_DRAG_TYPE,
  NODE_DRAG_TYPE,
  endNodeDrag,
  setDraggedNode,
} from '../editor/dragPayload.ts';
import { createEditorStore, type EditorStore } from '../project/store.ts';
import { DragDrop } from './DragDrop.tsx';
import { Overlay } from './Overlay.tsx';
import type { FrameRect } from './PreviewFrame.tsx';

afterEach(() => {
  cleanup();
  endNodeDrag();
});

const WIDTH = 400;
const CELL = 100;

/** A stand-in for the frame's layout: leaves are 100 high, a column stacks, a row shares width. */
function layout(root: GroupNode): FrameRect[] {
  const rects: FrameRect[] = [];
  const height = (node: LayoutNode): number => {
    const kids = Array.isArray(node.children) ? node.children : [];
    if (kids.length === 0) return CELL;
    const sizes = kids.map(height);
    return node.type === 'group' && node.direction === 'row'
      ? Math.max(...sizes)
      : sizes.reduce((a, b) => a + b, 0);
  };
  const place = (node: LayoutNode, x: number, y: number, w: number) => {
    rects.push({ id: node.id, x, y, width: w, height: height(node) });
    const kids = Array.isArray(node.children) ? node.children : [];
    if (node.type === 'group' && node.direction === 'row') {
      kids.forEach((kid, i) => place(kid, x + (i * w) / kids.length, y, w / kids.length));
    } else {
      let top = y;
      for (const kid of kids) {
        place(kid, x, top, w);
        top += height(kid);
      }
    }
  };
  place(root, 0, 0, WIDTH);
  return rects;
}

const group = (id: string, children: LayoutNode[] = [], direction: 'row' | 'column' = 'column') =>
  ({
    type: 'group',
    id,
    direction,
    gap: 0,
    padding: 0,
    align: 'stretch',
    justify: 'start',
    wrap: false,
    grow: false,
    children,
  }) as GroupNode;

const card = (id: string): InstanceNode => ({
  type: 'instance',
  id,
  component: { file: 'src/Card.tsx', exportName: 'Card' },
  props: {},
  children: [],
  grow: false,
});

const spec = (name: string, children: ComponentSpec['children']): ComponentSpec => ({
  ref: { file: `src/${name}.tsx`, exportName: name },
  name,
  importKind: 'named',
  props: [
    {
      name: 'label',
      required: true,
      kind: 'string',
      typeText: 'string',
      typeDefault: { kind: 'string', value: 'label' },
    },
  ],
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
  screens: [{ id: 's1', name: 'Home', frame: { width: WIDTH, height: 600 }, root }],
});

/** The canvas's drag and drop, over an overlay of boxes laid out from the tree. */
function Harness({ scale }: { scale: number }) {
  const root = useEditorState((s) => s.project.screens[0]!.root);
  const rects = layout(root);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <DragDrop rects={rects} scale={scale} onProblem={setProblem}>
      {problem ? <p role="alert">{problem}</p> : null}
      <Overlay
        rects={rects}
        scale={scale}
        selection={[]}
        onSelect={() => {}}
        canDrag={(id) => id !== root.id}
        onScroll={() => {}}
      />
    </DragDrop>
  );
}

function setup(root: GroupNode, options: { scale?: number; readOnly?: boolean } = {}): EditorStore {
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
      <ReadOnlyProvider readOnly={options.readOnly ?? false}>
        <Harness scale={options.scale ?? 1} />
      </ReadOnlyProvider>
    </EditorStoreProvider>,
  );
  return store;
}

const dt = (type?: string, data = '') => {
  const values = new Map<string, string>(type ? [[type, data]] : []);
  return {
    get types() {
      return [...values.keys()];
    },
    getData: (t: string) => values.get(t) ?? '',
    setData: (t: string, v: string) => values.set(t, v),
    effectAllowed: '',
    dropEffect: '',
  };
};

const libraryDrag = (name: string) =>
  dt(COMPONENT_DRAG_TYPE, JSON.stringify({ file: `src/${name}.tsx`, exportName: name }));

const area = () => screen.getByTestId('canvas-drop');
const indicator = () => screen.queryByTestId('drop-indicator');
const boxFor = (id: string) =>
  document.querySelector<HTMLElement>(`.canvas-overlay-box[data-node-id="${id}"]`) as HTMLElement;

function pointer(type: 'dragOver' | 'drop', data: ReturnType<typeof dt>, x: number, y: number) {
  const event = createEvent[type](area(), { dataTransfer: data });
  Object.defineProperty(event, 'clientX', { value: x });
  Object.defineProperty(event, 'clientY', { value: y });
  act(() => {
    fireEvent(area(), event);
  });
  return event;
}

const over = (data: ReturnType<typeof dt>, x: number, y: number) => pointer('dragOver', data, x, y);
const drop = (data: ReturnType<typeof dt>, x: number, y: number) => {
  over(data, x, y);
  return pointer('drop', data, x, y);
};

const rootOf = (store: EditorStore) => store.getState().project.screens[0]!.root;
const shape = (node: LayoutNode): unknown =>
  Array.isArray(node.children) ? [node.id, node.children.map(shape)] : node.id;

describe('the drop indicator', () => {
  test('shows a line beside a node, and a box for a group or children zone', () => {
    setup(group('root', [instance(), card('card')]));
    expect(indicator()).toBeNull();
    over(libraryDrag('Button'), 200, 20);
    expect(indicator()?.dataset.kind).toBe('line');
    expect(indicator()?.dataset.placement).toBe('before');
    over(libraryDrag('Button'), 200, 150);
    expect(indicator()?.dataset.kind).toBe('box');
    expect(indicator()?.dataset.placement).toBe('inside');
  });

  test('is drawn at the scale of the frame and goes when the pointer leaves or the drop lands', () => {
    setup(group('root', [instance()]), { scale: 0.5 });
    over(libraryDrag('Button'), 100, 10);
    expect(indicator()?.style.top).toBe('-1px');
    expect(indicator()?.style.width).toBe('200px');
    fireEvent.dragLeave(area(), { relatedTarget: document.body });
    expect(indicator()).toBeNull();
    drop(libraryDrag('Button'), 100, 10);
    expect(indicator()).toBeNull();
  });

  test('is not shown, and the drop is not allowed, for a drag of something else', () => {
    setup(group('root', [instance()]));
    const event = over(dt('text/plain', 'hi'), 200, 20);
    expect(indicator()).toBeNull();
    expect(event.defaultPrevented).toBe(false);
  });

  test('is not shown, and the drop is not allowed, where there is no target', () => {
    setup(group('root', [instance()]));
    const event = over(libraryDrag('Button'), 200, 500);
    expect(indicator()).toBeNull();
    expect(event.defaultPrevented).toBe(false);
  });

  test('allows the drop where there is a target', () => {
    setup(group('root', [instance()]));
    expect(over(libraryDrag('Button'), 200, 20).defaultPrevented).toBe(true);
  });
});

function instance(id = 'btn'): InstanceNode {
  return {
    type: 'instance',
    id,
    component: { file: 'src/Button.tsx', exportName: 'Button' },
    props: {},
    children: null,
    grow: false,
  };
}

describe('dropping', () => {
  test('a library component is inserted as a new instance with its initial props', () => {
    const store = setup(group('root', [instance()]));
    drop(libraryDrag('Card'), 200, 20);
    const [added, existing] = rootOf(store).children as InstanceNode[];
    expect(existing!.id).toBe('btn');
    expect(added).toMatchObject({
      type: 'instance',
      id: 'n1',
      component: { file: 'src/Card.tsx', exportName: 'Card' },
      props: { label: { kind: 'string', value: 'label' } },
      children: [],
    });
  });

  test('a drop is one undo step', () => {
    const store = setup(group('root', [instance()]));
    drop(libraryDrag('Button'), 200, 80);
    expect(rootOf(store).children).toHaveLength(2);
    act(() => store.undo());
    expect(rootOf(store).children).toHaveLength(1);
    expect(store.getState().canUndo).toBe(false);
  });

  test('a component that is not in the library is refused and nothing changes', () => {
    const store = setup(group('root', [instance()]));
    drop(libraryDrag('Ghost'), 200, 80);
    expect(rootOf(store).children).toHaveLength(1);
    expect(store.getState().canUndo).toBe(false);
  });

  test('nothing lands while the tab is read-only', () => {
    const store = setup(group('root', [instance()]), { readOnly: true });
    const event = drop(libraryDrag('Button'), 200, 80);
    expect(event.defaultPrevented).toBe(false);
    expect(rootOf(store).children).toHaveLength(1);
  });

  test('an existing node is moved by dragging its box, in one undo step', () => {
    const store = setup(group('root', [instance('a'), instance('b'), instance('c')]));
    const data = dt();
    fireEvent.dragStart(boxFor('a'), { dataTransfer: data });
    expect(data.effectAllowed).toBe('move');
    drop(data, 200, 280);
    expect(shape(rootOf(store))).toEqual(['root', ['b', 'c', 'a']]);
    act(() => store.undo());
    expect(shape(rootOf(store))).toEqual(['root', ['a', 'b', 'c']]);
    expect(store.getState().canUndo).toBe(false);
  });

  test('the root cannot be dragged, and a node dropped on itself or inside itself stays put', () => {
    const store = setup(group('root', [group('g', [instance('a')])]));
    expect(boxFor('root').draggable).toBe(false);
    expect(boxFor('g').draggable).toBe(true);
    const data = dt();
    fireEvent.dragStart(boxFor('g'), { dataTransfer: data });
    // Over the group itself and over its child, the target is the root, behind them.
    drop(data, 200, 50);
    expect(shape(rootOf(store))).toEqual(['root', [['g', ['a']]]]);
    expect(indicator()).toBeNull();
  });

  test('a node dragged from the layers panel is not offered a drop inside itself either', () => {
    setup(group('root', [group('g', [instance('a')])]));
    const data = dt();
    setDraggedNode(data as unknown as DataTransfer, 'g');
    over(data, 200, 50);
    expect(indicator()?.dataset.placement).toBe('inside');
    expect(indicator()?.style.height).toBe(`${CELL}px`);
    fireEvent.dragEnd(boxFor('g'));
    expect(indicator()).toBeNull();
  });

  test('a move that cannot land says why and changes nothing', () => {
    const store = setup(group('root', [instance('a')]));
    drop(dt(NODE_DRAG_TYPE, 'missing'), 200, 80);
    expect(screen.getByRole('alert').textContent).toContain('missing');
    expect(shape(rootOf(store))).toEqual(['root', ['a']]);
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('building a screen by dragging', () => {
  test('a column holding a row of three components, and one component in a children slot', () => {
    const store = setup(group('root', [group('row', [], 'row'), card('slot')]));
    // Three buttons into the row: inside it, then after each.
    drop(libraryDrag('Button'), 200, 50);
    drop(libraryDrag('Button'), 390, 50);
    drop(libraryDrag('Button'), 390, 50);
    // One component into the card's children slot.
    drop(libraryDrag('Button'), 200, 150);
    expect(shape(rootOf(store))).toEqual([
      'root',
      [
        ['row', ['n1', 'n2', 'n3']],
        ['slot', ['n4']],
      ],
    ]);
    const row = rootOf(store).children[0] as GroupNode;
    expect(row.children.map((c) => (c as InstanceNode).component.exportName)).toEqual([
      'Button',
      'Button',
      'Button',
    ]);
    // Each drop is one undo step.
    for (let i = 0; i < 4; i += 1) act(() => store.undo());
    expect(shape(rootOf(store))).toEqual([
      'root',
      [
        ['row', []],
        ['slot', []],
      ],
    ]);
    expect(store.getState().canUndo).toBe(false);
  });

  test('a node in the row moves out beside the slot, and into it', () => {
    const store = setup(
      group('root', [group('row', [instance('a'), instance('b')], 'row'), card('slot')]),
    );
    // Drag "a" to the top edge of the slot: before it.
    let data = dt();
    fireEvent.dragStart(boxFor('a'), { dataTransfer: data });
    drop(data, 200, 105);
    expect(shape(rootOf(store))).toEqual(['root', [['row', ['b']], 'a', ['slot', []]]]);
    // Drag "b" into the slot's middle: inside.
    data = dt();
    fireEvent.dragStart(boxFor('b'), { dataTransfer: data });
    drop(data, 200, 250);
    expect(shape(rootOf(store))).toEqual(['root', [['row', []], 'a', ['slot', ['b']]]]);
  });
});
