import { describe, expect, test } from 'vitest';
import type { GroupNode, InstanceNode, LayoutNode } from '@screen-compiler/shared';
import {
  deleteNode,
  insertNode,
  liftNode,
  moveNode,
  nestNode,
  updateNode,
  wrapNodes,
  type TreeResult,
} from './treeOps.ts';

function group(id: string, children: LayoutNode[] = []): GroupNode {
  return {
    type: 'group',
    id,
    direction: 'row',
    gap: 4,
    padding: 8,
    align: 'start',
    justify: 'start',
    wrap: false,
    grow: false,
    children,
  };
}

function inst(id: string, children: InstanceNode['children'] = null): InstanceNode {
  return {
    type: 'instance',
    id,
    component: { file: 'src/components/Card.tsx', exportName: 'Card' },
    props: {},
    children,
    grow: false,
  };
}

/** A readable outline: "root(a,g(b,c),card(d))". */
function outline(node: LayoutNode): string {
  const kids = Array.isArray(node.children) ? node.children.map(outline) : [];
  return kids.length > 0 ? `${node.id}(${kids.join(',')})` : node.id;
}

function ok(result: TreeResult): GroupNode {
  if (!result.ok) throw new Error(result.error);
  return result.root;
}

function sample(): GroupNode {
  return group('root', [inst('a'), group('g', [inst('b'), inst('c')]), inst('card', [inst('d')])]);
}

describe('insertNode', () => {
  test('places before, after and inside', () => {
    const root = sample();
    expect(outline(ok(insertNode(root, inst('x'), { kind: 'before', target: 'a' })))).toBe(
      'root(x,a,g(b,c),card(d))',
    );
    expect(outline(ok(insertNode(root, inst('x'), { kind: 'after', target: 'g' })))).toBe(
      'root(a,g(b,c),x,card(d))',
    );
    expect(outline(ok(insertNode(root, inst('x'), { kind: 'inside', parent: 'g' })))).toBe(
      'root(a,g(b,c,x),card(d))',
    );
    expect(
      outline(ok(insertNode(root, inst('x'), { kind: 'inside', parent: 'g', index: 1 }))),
    ).toBe('root(a,g(b,x,c),card(d))');
  });

  test('drops into a node-like children list', () => {
    expect(outline(ok(insertNode(sample(), inst('x'), { kind: 'inside', parent: 'card' })))).toBe(
      'root(a,g(b,c),card(d,x))',
    );
  });

  test('refuses text, empty children, missing targets and the root as a sibling', () => {
    const root = group('root', [inst('t', 'hello'), inst('n')]);
    expect(insertNode(root, inst('x'), { kind: 'inside', parent: 't' }).ok).toBe(false);
    expect(insertNode(root, inst('x'), { kind: 'inside', parent: 'n' }).ok).toBe(false);
    expect(insertNode(root, inst('x'), { kind: 'before', target: 'nope' }).ok).toBe(false);
    expect(insertNode(root, inst('x'), { kind: 'after', target: 'root' }).ok).toBe(false);
  });

  test('refuses an id that is already used', () => {
    expect(insertNode(sample(), inst('a'), { kind: 'inside', parent: 'g' }).ok).toBe(false);
  });
});

describe('moveNode', () => {
  test('moves before, after and inside, also within one parent', () => {
    const root = sample();
    expect(outline(ok(moveNode(root, 'a', { kind: 'after', target: 'g' })))).toBe(
      'root(g(b,c),a,card(d))',
    );
    expect(outline(ok(moveNode(root, 'c', { kind: 'before', target: 'b' })))).toBe(
      'root(a,g(c,b),card(d))',
    );
    expect(outline(ok(moveNode(root, 'a', { kind: 'inside', parent: 'card', index: 0 })))).toBe(
      'root(g(b,c),card(a,d))',
    );
    expect(outline(ok(moveNode(root, 'b', { kind: 'inside', parent: 'g', index: 1 })))).toBe(
      'root(a,g(c,b),card(d))',
    );
  });

  test('never moves a node into itself or its descendants', () => {
    const root = sample();
    expect(moveNode(root, 'g', { kind: 'inside', parent: 'g' }).ok).toBe(false);
    expect(moveNode(root, 'card', { kind: 'before', target: 'd' }).ok).toBe(false);
    expect(moveNode(root, 'g', { kind: 'after', target: 'g' }).ok).toBe(false);
    const deep = group('root', [group('g', [group('h', [inst('i')])])]);
    expect(moveNode(deep, 'g', { kind: 'inside', parent: 'h' }).ok).toBe(false);
    expect(moveNode(deep, 'g', { kind: 'after', target: 'i' }).ok).toBe(false);
  });

  test('refuses the root and missing nodes', () => {
    expect(moveNode(sample(), 'root', { kind: 'inside', parent: 'g' }).ok).toBe(false);
    expect(moveNode(sample(), 'nope', { kind: 'inside', parent: 'g' }).ok).toBe(false);
    expect(moveNode(sample(), 'a', { kind: 'inside', parent: 'nope' }).ok).toBe(false);
  });
});

describe('nestNode and liftNode', () => {
  test('nest moves a node to the end of the group above it', () => {
    expect(outline(ok(nestNode(sample(), 'card')))).toBe('root(a,g(b,c,card(d)))');
  });

  test('nest also enters a node-like children list above', () => {
    const root = group('root', [inst('card', [inst('d')]), inst('e')]);
    expect(outline(ok(nestNode(root, 'e')))).toBe('root(card(d,e))');
  });

  test('nest fails with nothing nestable above', () => {
    expect(nestNode(sample(), 'a').ok).toBe(false);
    expect(nestNode(sample(), 'g').ok).toBe(false);
    expect(nestNode(sample(), 'root').ok).toBe(false);
    expect(nestNode(sample(), 'nope').ok).toBe(false);
  });

  test('lift moves a node out of its parent, just after it', () => {
    expect(outline(ok(liftNode(sample(), 'b')))).toBe('root(a,g(c),b,card(d))');
    expect(outline(ok(liftNode(sample(), 'd')))).toBe('root(a,g(b,c),card,d)');
  });

  test('lift fails at the top level', () => {
    expect(liftNode(sample(), 'a').ok).toBe(false);
    expect(liftNode(sample(), 'root').ok).toBe(false);
    expect(liftNode(sample(), 'nope').ok).toBe(false);
  });
});

describe('wrapNodes', () => {
  test('wraps one node in a new column group in its place', () => {
    const wrapped = ok(wrapNodes(sample(), ['g'], 'w'));
    expect(outline(wrapped)).toBe('root(a,w(g(b,c)),card(d))');
    const created = wrapped.children[1] as GroupNode;
    expect(created.type).toBe('group');
    expect(created.direction).toBe('column');
  });

  test('wraps several siblings in their original order', () => {
    expect(outline(ok(wrapNodes(sample(), ['card', 'a'], 'w')))).toBe('root(w(a,card(d)),g(b,c))');
  });

  test('wraps inside a nested parent', () => {
    expect(outline(ok(wrapNodes(sample(), ['c'], 'w')))).toBe('root(a,g(b,w(c)),card(d))');
  });

  test('refuses the root, strangers, nothing, missing nodes and a taken id', () => {
    expect(wrapNodes(sample(), ['root'], 'w').ok).toBe(false);
    expect(wrapNodes(sample(), ['a', 'b'], 'w').ok).toBe(false);
    expect(wrapNodes(sample(), [], 'w').ok).toBe(false);
    expect(wrapNodes(sample(), ['nope'], 'w').ok).toBe(false);
    expect(wrapNodes(sample(), ['a'], 'b').ok).toBe(false);
  });
});

describe('deleteNode', () => {
  test('removes a node with its subtree', () => {
    expect(outline(ok(deleteNode(sample(), 'g')))).toBe('root(a,card(d))');
    expect(outline(ok(deleteNode(sample(), 'd')))).toBe('root(a,g(b,c),card)');
  });

  test('refuses the root and missing nodes', () => {
    expect(deleteNode(sample(), 'root').ok).toBe(false);
    expect(deleteNode(sample(), 'nope').ok).toBe(false);
  });
});

describe('purity', () => {
  test('every operation leaves its input unchanged', () => {
    const root = sample();
    const before = JSON.stringify(root);
    insertNode(root, inst('x'), { kind: 'inside', parent: 'g' });
    moveNode(root, 'a', { kind: 'inside', parent: 'g' });
    nestNode(root, 'card');
    liftNode(root, 'b');
    wrapNodes(root, ['a'], 'w');
    deleteNode(root, 'g');
    expect(JSON.stringify(root)).toBe(before);
  });

  test('untouched branches are shared with the input', () => {
    const root = sample();
    const result = ok(deleteNode(root, 'a'));
    expect(result.children[0]).toBe(root.children[1]);
    expect(result).not.toBe(root);
  });
});

describe('limits', () => {
  test('refuses an insert past the node limit and a wrap past the depth limit', () => {
    const root = group('root', [inst('a'), inst('b')]);
    const limits = { maxNodes: 3, maxDepth: 64 };
    expect(insertNode(root, inst('x'), { kind: 'inside', parent: 'root' }, limits).ok).toBe(false);
    expect(
      ok(insertNode(group('r', [inst('a')]), inst('x'), { kind: 'inside', parent: 'r' }, limits)),
    ).toBeDefined();
    expect(wrapNodes(root, ['a'], 'w', limits).ok).toBe(false);
    expect(wrapNodes(root, ['a'], 'w', { maxNodes: 4, maxDepth: 64 }).ok).toBe(true);
  });

  test('refuses nesting that would go too deep', () => {
    const root = group('root', [group('g', [inst('a')]), inst('b')]);
    expect(nestNode(root, 'b', { maxNodes: 2000, maxDepth: 3 }).ok).toBe(true);
    expect(wrapNodes(root, ['a'], 'w', { maxNodes: 2000, maxDepth: 3 }).ok).toBe(false);
  });

  test('enforces 2,000 nodes and 64 levels by default', () => {
    const wide = group(
      'root',
      Array.from({ length: 1998 }, (_, i) => inst(`n${i}`)),
    );
    const full = insertNode(wide, inst('last'), { kind: 'inside', parent: 'root' });
    expect(ok(full).children).toHaveLength(1999);
    expect(insertNode(ok(full), inst('over'), { kind: 'inside', parent: 'root' }).ok).toBe(false);

    let chain: GroupNode = group('g64');
    for (let i = 63; i >= 1; i -= 1) chain = group(`g${i}`, [chain]);
    expect(chain.id).toBe('g1');
    expect(insertNode(chain, inst('x'), { kind: 'inside', parent: 'g64' }).ok).toBe(false);
    expect(insertNode(chain, inst('x'), { kind: 'inside', parent: 'g63' }).ok).toBe(true);
  });

  test('a refused operation returns an error and no tree', () => {
    const result = insertNode(
      group('r', [inst('a')]),
      inst('x'),
      { kind: 'inside', parent: 'r' },
      { maxNodes: 2, maxDepth: 64 },
    );
    expect(result).toEqual({ ok: false, error: expect.stringContaining('at most 2 nodes') });
  });
});

describe('updateNode', () => {
  test('replaces one node and keeps the rest shared', () => {
    const a = inst('a');
    const b = inst('b');
    const tree = group('root', [a, b]);
    const result = updateNode(tree, 'b', (n) => ({ ...n, grow: true }));
    if (!result.ok) throw new Error(result.error);
    expect(result.root.children[0]).toBe(a);
    expect((result.root.children[1] as InstanceNode).grow).toBe(true);
    expect(tree.children[1]).toBe(b);
  });

  test('returns the same root when nothing changes, and refuses a missing node', () => {
    const tree = group('root', [inst('a')]);
    const same = updateNode(tree, 'a', (n) => n);
    expect(same.ok && same.root).toBe(tree);
    expect(updateNode(tree, 'zzz', (n) => n)).toEqual({ ok: false, error: 'no node "zzz"' });
  });

  test("refuses a replacement that changes the node's id or type", () => {
    const tree = group('root', [inst('a')]);
    expect(updateNode(tree, 'a', (n) => ({ ...n, id: 'x' })).ok).toBe(false);
    expect(updateNode(tree, 'a', () => group('a')).ok).toBe(false);
  });
});
