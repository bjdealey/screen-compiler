import { LIMITS, type GroupNode, type LayoutNode, type NodeId } from '@screen-compiler/shared';

/** Where a node goes: next to another node, or inside a group or node-like children list. */
export type Placement =
  | { kind: 'before'; target: NodeId }
  | { kind: 'after'; target: NodeId }
  /** `index` counts the parent's children after any removal; it defaults to the end. */
  | { kind: 'inside'; parent: NodeId; index?: number };

export type TreeResult = { ok: true; root: GroupNode } | { ok: false; error: string };

export interface TreeLimits {
  maxNodes: number;
  maxDepth: number;
}

const fail = (error: string): TreeResult => ({ ok: false, error });

/** The children list of a node that can hold nodes, or null (text, no children, or none yet). */
function childList(node: LayoutNode): LayoutNode[] | null {
  if (node.type === 'group') return node.children;
  return Array.isArray(node.children) ? node.children : null;
}

function withChildren(node: LayoutNode, children: LayoutNode[]): LayoutNode {
  return { ...node, children } as LayoutNode;
}

/** Index path from the root to the node with `id` (empty for the root), or null. */
function findPath(root: LayoutNode, id: NodeId): number[] | null {
  const stack: { node: LayoutNode; path: number[] }[] = [{ node: root, path: [] }];
  while (stack.length > 0) {
    const { node, path } = stack.pop()!;
    if (node.id === id) return path;
    const children = childList(node);
    if (children) children.forEach((child, i) => stack.push({ node: child, path: [...path, i] }));
  }
  return null;
}

function nodeAt(root: LayoutNode, path: number[]): LayoutNode {
  let node = root;
  for (const index of path) node = childList(node)![index]!;
  return node;
}

/** Copies the nodes along `path`, replacing the one at its end with `replace(node)`. */
function updateAt(
  root: GroupNode,
  path: number[],
  replace: (node: LayoutNode) => LayoutNode,
): GroupNode {
  const chain: LayoutNode[] = [root];
  for (const index of path) chain.push(childList(chain[chain.length - 1]!)![index]!);
  let updated = replace(chain[chain.length - 1]!);
  for (let depth = path.length - 1; depth >= 0; depth -= 1) {
    const parent = chain[depth]!;
    const children = childList(parent)!.slice();
    children[path[depth]!] = updated;
    updated = withChildren(parent, children);
  }
  return updated as GroupNode;
}

function idsIn(node: LayoutNode): Set<NodeId> {
  const ids = new Set<NodeId>();
  const stack = [node];
  while (stack.length > 0) {
    const current = stack.pop()!;
    ids.add(current.id);
    const children = childList(current);
    if (children) stack.push(...children);
  }
  return ids;
}

/** Null when the tree is within the limits, else why not. */
function limitProblem(root: LayoutNode, limits: TreeLimits): string | null {
  let count = 0;
  const stack: { node: LayoutNode; depth: number }[] = [{ node: root, depth: 1 }];
  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;
    count += 1;
    if (count > limits.maxNodes) return `a screen holds at most ${limits.maxNodes} nodes`;
    if (depth > limits.maxDepth) return `a screen nests at most ${limits.maxDepth} deep`;
    const children = childList(node);
    if (children) for (const child of children) stack.push({ node: child, depth: depth + 1 });
  }
  return null;
}

function finish(root: GroupNode, limits: TreeLimits): TreeResult {
  const problem = limitProblem(root, limits);
  return problem === null ? { ok: true, root } : fail(problem);
}

/** Puts `node` at `placement`. Fails when the target is missing or can't hold children. */
function place(root: GroupNode, node: LayoutNode, placement: Placement): TreeResult {
  if (placement.kind === 'inside') {
    const parentPath = findPath(root, placement.parent);
    if (!parentPath) return fail(`no node "${placement.parent}"`);
    if (!childList(nodeAt(root, parentPath))) {
      return fail(`node "${placement.parent}" can't hold other nodes`);
    }
    return {
      ok: true,
      root: updateAt(root, parentPath, (parent) => {
        const children = childList(parent)!.slice();
        const at = placement.index ?? children.length;
        children.splice(Math.min(Math.max(at, 0), children.length), 0, node);
        return withChildren(parent, children);
      }),
    };
  }
  const targetPath = findPath(root, placement.target);
  if (!targetPath) return fail(`no node "${placement.target}"`);
  if (targetPath.length === 0) return fail("the screen's root has no siblings");
  const index = targetPath[targetPath.length - 1]! + (placement.kind === 'after' ? 1 : 0);
  return {
    ok: true,
    root: updateAt(root, targetPath.slice(0, -1), (parent) => {
      const children = childList(parent)!.slice();
      children.splice(index, 0, node);
      return withChildren(parent, children);
    }),
  };
}

/** Takes the node at `path` (not the root) out of the tree. */
function take(root: GroupNode, path: number[]): GroupNode {
  return updateAt(root, path.slice(0, -1), (parent) => {
    const children = childList(parent)!.slice();
    children.splice(path[path.length - 1]!, 1);
    return withChildren(parent, children);
  });
}

function placementTarget(placement: Placement): NodeId {
  return placement.kind === 'inside' ? placement.parent : placement.target;
}

/** Inserts a new node (and its subtree). Fails if any of its ids is already in the tree. */
export function insertNode(
  root: GroupNode,
  node: LayoutNode,
  placement: Placement,
  limits: TreeLimits = LIMITS,
): TreeResult {
  const taken = idsIn(root);
  for (const id of idsIn(node)) if (taken.has(id)) return fail(`id "${id}" is already in use`);
  const placed = place(root, node, placement);
  return placed.ok ? finish(placed.root, limits) : placed;
}

/** Moves a node. Fails when the placement is the node itself or inside its subtree. */
export function moveNode(
  root: GroupNode,
  id: NodeId,
  placement: Placement,
  limits: TreeLimits = LIMITS,
): TreeResult {
  const path = findPath(root, id);
  if (!path) return fail(`no node "${id}"`);
  if (path.length === 0) return fail("the screen's root can't move");
  const node = nodeAt(root, path);
  if (idsIn(node).has(placementTarget(placement))) {
    return fail('a node can only move outside itself and its descendants');
  }
  const placed = place(take(root, path), node, placement);
  return placed.ok ? finish(placed.root, limits) : placed;
}

/** Moves a node into the group (or node-like children list) just above it, as its last child. */
export function nestNode(root: GroupNode, id: NodeId, limits: TreeLimits = LIMITS): TreeResult {
  const path = findPath(root, id);
  if (!path) return fail(`no node "${id}"`);
  const index = path[path.length - 1];
  if (index === undefined) return fail("the screen's root can't move");
  const above = nodeAt(root, path.slice(0, -1));
  const sibling = index > 0 ? childList(above)![index - 1]! : undefined;
  if (!sibling || !childList(sibling)) return fail('there is no group above it to nest into');
  return moveNode(root, id, { kind: 'inside', parent: sibling.id }, limits);
}

/** Moves a node out of its parent, to sit just after it. */
export function liftNode(root: GroupNode, id: NodeId, limits: TreeLimits = LIMITS): TreeResult {
  const path = findPath(root, id);
  if (!path) return fail(`no node "${id}"`);
  if (path.length === 0) return fail("the screen's root can't move");
  if (path.length === 1) return fail("it's already at the top of the screen");
  const parent = nodeAt(root, path.slice(0, -1));
  return moveNode(root, id, { kind: 'after', target: parent.id }, limits);
}

/**
 * Replaces the nodes `ids` with one new column group, holding them in their original order, at
 * the place of the first. They must share a parent, and none may be the root.
 */
export function wrapNodes(
  root: GroupNode,
  ids: NodeId[],
  groupId: NodeId,
  limits: TreeLimits = LIMITS,
): TreeResult {
  if (ids.length === 0) return fail('nothing is selected');
  if (idsIn(root).has(groupId)) return fail(`id "${groupId}" is already in use`);
  const paths: number[][] = [];
  for (const id of new Set(ids)) {
    const path = findPath(root, id);
    if (!path) return fail(`no node "${id}"`);
    if (path.length === 0) return fail("the screen's root can't be wrapped");
    paths.push(path);
  }
  const parentPath = paths[0]!.slice(0, -1);
  if (
    paths.some(
      (p) => p.length !== paths[0]!.length || p.slice(0, -1).some((v, i) => v !== parentPath[i]),
    )
  ) {
    return fail('only nodes in the same parent can be wrapped together');
  }
  const picked = new Set(paths.map((p) => p[p.length - 1]!));
  const group: GroupNode = {
    type: 'group',
    id: groupId,
    direction: 'column',
    gap: 0,
    padding: 0,
    align: 'stretch',
    justify: 'start',
    wrap: false,
    grow: false,
    children: [],
  };
  const wrapped = updateAt(root, parentPath, (parent) => {
    const siblings = childList(parent)!;
    const first = Math.min(...picked);
    const children: LayoutNode[] = [];
    siblings.forEach((child, i) => {
      if (i === first)
        children.push({ ...group, children: siblings.filter((_, j) => picked.has(j)) });
      else if (!picked.has(i)) children.push(child);
    });
    return withChildren(parent, children);
  });
  return finish(wrapped, limits);
}

/** Removes a node and everything under it. */
export function deleteNode(root: GroupNode, id: NodeId, limits: TreeLimits = LIMITS): TreeResult {
  const path = findPath(root, id);
  if (!path) return fail(`no node "${id}"`);
  if (path.length === 0) return fail("the screen's root can't be deleted");
  return finish(take(root, path), limits);
}

/**
 * Replaces one node with `replace(node)`, keeping its place in the tree. Returns the root
 * unchanged (same reference) when `replace` hands back the node it was given.
 */
export function updateNode(
  root: GroupNode,
  id: NodeId,
  replace: (node: LayoutNode) => LayoutNode,
): TreeResult {
  const path = findPath(root, id);
  if (!path) return fail(`no node "${id}"`);
  const before = nodeAt(root, path);
  const after = replace(before);
  if (after === before) return { ok: true, root };
  if (after.id !== id || after.type !== before.type)
    return fail("a node's id and type can't change");
  return { ok: true, root: updateAt(root, path, () => after) };
}
