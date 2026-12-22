import type { GroupNode, LayoutNode, NodeId } from '@screen-compiler/shared';
import type { Placement } from '../project/treeOps.ts';

/** One line of the outline: a node, how deep it sits and where it is among its siblings. */
export interface LayerRow {
  node: LayoutNode;
  id: NodeId;
  /** 1 for the screen's root. */
  depth: number;
  parentId: NodeId | null;
  /** Position among the parent's children, from 0. */
  index: number;
  siblings: number;
  /** True when other nodes can be dropped or added inside it. */
  canHold: boolean;
}

/** True for a group, or a component whose children are a list of nodes. */
export function canHoldNodes(node: LayoutNode): boolean {
  return node.type === 'group' || Array.isArray(node.children);
}

/** The tree in outline order: each node, then everything inside it. */
export function flattenTree(root: GroupNode): LayerRow[] {
  const rows: LayerRow[] = [];
  const walk = (
    node: LayoutNode,
    depth: number,
    parentId: NodeId | null,
    index: number,
    n: number,
  ) => {
    rows.push({
      node,
      id: node.id,
      depth,
      parentId,
      index,
      siblings: n,
      canHold: canHoldNodes(node),
    });
    if (Array.isArray(node.children)) {
      const children = node.children;
      children.forEach((child, i) => walk(child, depth + 1, node.id, i, children.length));
    }
  };
  walk(root, 1, null, 0, 1);
  return rows;
}

/** What a key press asks the layers panel to do. */
export type LayersAction =
  | { kind: 'select'; id: NodeId }
  | { kind: 'move'; id: NodeId; placement: Placement }
  | { kind: 'nest'; id: NodeId }
  | { kind: 'lift'; id: NodeId }
  | { kind: 'wrap' }
  | { kind: 'delete'; id: NodeId; next: NodeId | null };

export interface KeyInfo {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

function sibling(rows: LayerRow[], row: LayerRow, offset: number): LayerRow | undefined {
  return rows.find((r) => r.parentId === row.parentId && r.index === row.index + offset);
}

/** Where the selection goes once `row` is deleted: the next sibling, else the previous, else its parent. */
function afterDelete(rows: LayerRow[], row: LayerRow): NodeId | null {
  return (sibling(rows, row, 1) ?? sibling(rows, row, -1))?.id ?? row.parentId;
}

/**
 * The action for a key pressed on the node `currentId`, or null when the key isn't one of the
 * panel's. Arrows move the selection; Alt+Up/Down move the node among its siblings; Tab nests
 * it in the group above and Shift+Tab lifts it out; Ctrl+G wraps the selection; Delete removes it.
 */
export function actionForKey(
  event: KeyInfo,
  rows: LayerRow[],
  currentId: NodeId,
): LayersAction | null {
  const index = rows.findIndex((r) => r.id === currentId);
  const row = rows[index];
  if (!row) return null;
  const command = event.ctrlKey || event.metaKey;

  if (command && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'g') {
    return { kind: 'wrap' };
  }
  if (command) return null;

  if (event.altKey) {
    if (event.shiftKey) return null;
    if (event.key === 'ArrowUp') {
      const above = sibling(rows, row, -1);
      return above
        ? { kind: 'move', id: row.id, placement: { kind: 'before', target: above.id } }
        : null;
    }
    if (event.key === 'ArrowDown') {
      const below = sibling(rows, row, 1);
      return below
        ? { kind: 'move', id: row.id, placement: { kind: 'after', target: below.id } }
        : null;
    }
    return null;
  }

  if (event.key === 'Tab') {
    return { kind: event.shiftKey ? 'lift' : 'nest', id: row.id };
  }
  if (event.shiftKey) return null;

  switch (event.key) {
    case 'ArrowUp':
      return index > 0 ? { kind: 'select', id: rows[index - 1]!.id } : null;
    case 'ArrowDown':
      return index < rows.length - 1 ? { kind: 'select', id: rows[index + 1]!.id } : null;
    case 'ArrowLeft':
      return row.parentId ? { kind: 'select', id: row.parentId } : null;
    case 'ArrowRight': {
      const first = rows[index + 1];
      return first && first.parentId === row.id ? { kind: 'select', id: first.id } : null;
    }
    case 'Home':
      return index > 0 ? { kind: 'select', id: rows[0]!.id } : null;
    case 'End':
      return index < rows.length - 1 ? { kind: 'select', id: rows[rows.length - 1]!.id } : null;
    case 'Enter':
    case ' ':
      return { kind: 'select', id: row.id };
    case 'Delete':
      return { kind: 'delete', id: row.id, next: afterDelete(rows, row) };
    default:
      return null;
  }
}

/**
 * Where a drop lands on a row, from how far down the row the pointer is (0 to 1): the top edge is
 * before it, the bottom edge after it, and, where it can hold nodes, the middle is inside it.
 * The screen's root has no siblings, so everything on it is inside.
 */
export function dropPosition(
  fraction: number,
  row: Pick<LayerRow, 'canHold' | 'parentId'>,
): 'before' | 'after' | 'inside' {
  if (row.parentId === null) return 'inside';
  if (row.canHold) {
    if (fraction < 0.25) return 'before';
    if (fraction > 0.75) return 'after';
    return 'inside';
  }
  return fraction < 0.5 ? 'before' : 'after';
}

/** The placement a drop on `row` asks for. */
export function dropPlacement(position: 'before' | 'after' | 'inside', rowId: NodeId): Placement {
  return position === 'inside'
    ? { kind: 'inside', parent: rowId }
    : { kind: position, target: rowId };
}
