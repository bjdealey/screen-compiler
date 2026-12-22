import { describe, expect, test } from 'vitest';
import type { GroupNode, InstanceNode, LayoutNode } from '@screen-compiler/shared';
import { dropTarget } from './dropTarget.ts';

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

const instance = (id: string, children: LayoutNode[] | string | null = null): InstanceNode => ({
  type: 'instance',
  id,
  component: { file: 'src/X.tsx', exportName: 'X' },
  props: {},
  children,
  grow: false,
});

const rect = (id: string, x: number, y: number, width: number, height: number) => ({
  id,
  x,
  y,
  width,
  height,
});

// A column "root" holding a button, a card with a children zone (empty), and a row of two buttons.
const tree = group('root', [
  instance('btn'),
  instance('card', []),
  group('row', [instance('a'), instance('b')], 'row'),
]);
const rects = [
  rect('root', 0, 0, 400, 400),
  rect('btn', 0, 0, 400, 100),
  rect('card', 0, 100, 400, 100),
  rect('row', 0, 200, 400, 100),
  rect('a', 0, 200, 200, 100),
  rect('b', 200, 200, 200, 100),
];

const at = (x: number, y: number, scale = 1, dragged: string | null = null, root = tree) =>
  dropTarget({ x, y }, rects, scale, root, dragged);

describe('dropTarget', () => {
  test('the top half of a component is before it, the bottom half after it', () => {
    expect(at(200, 20)?.placement).toEqual({ kind: 'before', target: 'btn' });
    expect(at(200, 80)?.placement).toEqual({ kind: 'after', target: 'btn' });
  });

  test('inside a row, a component is split left and right', () => {
    expect(at(50, 250)?.placement).toEqual({ kind: 'before', target: 'a' });
    expect(at(150, 250)?.placement).toEqual({ kind: 'after', target: 'a' });
    expect(at(250, 250)?.placement).toEqual({ kind: 'before', target: 'b' });
    expect(at(390, 250)?.placement).toEqual({ kind: 'after', target: 'b' });
  });

  test('the middle of an empty children zone is inside it; its edges are beside it', () => {
    expect(at(200, 150)?.placement).toEqual({ kind: 'inside', parent: 'card', index: 0 });
    expect(at(200, 103)?.placement).toEqual({ kind: 'before', target: 'card' });
    expect(at(200, 197)?.placement).toEqual({ kind: 'after', target: 'card' });
  });

  test('the middle of a group with no room between its children is its own children', () => {
    const empty = group('root', [group('g', [])]);
    const found = dropTarget(
      { x: 50, y: 50 },
      [rect('root', 0, 0, 100, 100), rect('g', 0, 0, 100, 100)],
      1,
      empty,
    );
    expect(found?.placement).toEqual({ kind: 'inside', parent: 'g', index: 0 });
    expect(found?.indicator).toEqual({ kind: 'box', x: 0, y: 0, width: 100, height: 100 });
  });

  test('the root has no sides: a drop on its own space is inside it, at the pointer', () => {
    const spaced = group('root', [instance('a'), instance('b')]);
    const boxes = [
      rect('root', 0, 0, 100, 300),
      rect('a', 0, 0, 100, 50),
      rect('b', 0, 60, 100, 50),
    ];
    const at2 = (y: number) => dropTarget({ x: 50, y }, boxes, 1, spaced)?.placement;
    expect(at2(55)).toEqual({ kind: 'inside', parent: 'root', index: 1 });
    expect(at2(200)).toEqual({ kind: 'inside', parent: 'root', index: 2 });
  });

  test('inside a row group the index follows the pointer along the row', () => {
    const wide = group('root', [group('r', [instance('a'), instance('b')], 'row')]);
    const boxes = [
      rect('root', 0, 0, 300, 100),
      rect('r', 0, 0, 300, 100),
      rect('a', 0, 0, 50, 100),
      rect('b', 60, 0, 50, 100),
    ];
    const found = dropTarget({ x: 200, y: 50 }, boxes, 1, wide);
    expect(found?.placement).toEqual({ kind: 'inside', parent: 'r', index: 2 });
  });

  test('the indicator is a line on the edge the node lands beside', () => {
    expect(at(200, 20)?.indicator).toEqual({
      kind: 'line',
      x: 0,
      y: 0,
      width: 400,
      height: 0,
    });
    expect(at(200, 80)?.indicator).toEqual({ kind: 'line', x: 0, y: 100, width: 400, height: 0 });
    expect(at(150, 250)?.indicator).toEqual({
      kind: 'line',
      x: 200,
      y: 200,
      width: 0,
      height: 100,
    });
  });

  test('the pointer is in the overlay scaled pixels, and the rects are the frame', () => {
    expect(at(100, 20, 0.5)?.placement).toEqual({ kind: 'before', target: 'btn' });
    expect(at(100, 20, 0.5)?.indicator.width).toBe(400);
    expect(at(100, 40, 0.5)?.placement).toEqual({ kind: 'after', target: 'btn' });
  });

  test('a node is never dropped inside, or beside, itself or anything it holds', () => {
    // Over the row that is being dragged, the target is what lies behind it: the root.
    expect(at(50, 250, 1, 'row')?.placement).toEqual({ kind: 'inside', parent: 'root', index: 2 });
    // Over a child of the dragged node too.
    expect(at(250, 250, 1, 'row')?.placement).toEqual({ kind: 'inside', parent: 'root', index: 2 });
    // The dragged node doesn't count towards where a drop is among its siblings.
    expect(at(200, 399, 1, 'btn')?.placement).toEqual({ kind: 'inside', parent: 'root', index: 2 });
  });

  test('a point outside every box, or no rects, gives no target', () => {
    expect(at(500, 500)).toBeNull();
    expect(dropTarget({ x: 1, y: 1 }, [], 1, tree)).toBeNull();
    expect(at(10, 10, 0)).toBeNull();
  });

  test('an empty screen has no box to point at, so a drop anywhere on its frame is inside it', () => {
    // The frame reports a root with nothing in it as having no height.
    const found = dropTarget({ x: 100, y: 300 }, [rect('root', 0, 0, 390, 0)], 1, group('root'));
    expect(found?.placement).toEqual({ kind: 'inside', parent: 'root', index: 0 });
    expect(found?.indicator).toEqual({ kind: 'box', x: 0, y: 0, width: 390, height: 0 });
  });

  test('an empty screen that has not been drawn yet takes no drop', () => {
    expect(dropTarget({ x: 100, y: 300 }, [], 1, group('root'))).toBeNull();
  });

  test('a component with text or no children is only ever beside', () => {
    const text = group('root', [instance('t', 'hello')]);
    const boxes = [rect('root', 0, 0, 100, 100), rect('t', 0, 0, 100, 100)];
    expect(dropTarget({ x: 50, y: 50 }, boxes, 1, text)?.placement.kind).toBe('after');
    expect(dropTarget({ x: 50, y: 49 }, boxes, 1, text)?.placement.kind).toBe('before');
  });
});
