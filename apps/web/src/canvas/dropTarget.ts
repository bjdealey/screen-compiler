// Where a drag lands on the canvas. Pure, so the rules are testable without a browser.
import type { GroupNode, NodeId } from '@screen-compiler/shared';
import { flattenTree, type LayerRow } from '../editor/layersKeys.ts';
import type { Placement } from '../project/treeOps.ts';
import type { FrameRect } from './PreviewFrame.tsx';

/** A box in the frame's own pixels. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * What the drop indicator draws, in the frame's own pixels: a line on the edge a node would land
 * beside (zero wide or high), or the outline of the group or children zone it would land inside.
 */
export interface DropIndicator extends Box {
  kind: 'line' | 'box';
}

export interface DropTarget {
  placement: Placement;
  indicator: DropIndicator;
}

/** How deep, at most, the edge of a node that can hold others counts as "beside it", in pixels. */
const EDGE = 12;

const contains = (box: Box, x: number, y: number) =>
  x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;

/** True when the node lays its children out in a row, as a group does when told to. */
const isRow = (row: LayerRow | undefined): boolean =>
  row !== undefined && row.node.type === 'group' && row.node.direction === 'row';

/**
 * Where dropping at `point` would place a node: before or after the node under the pointer, or
 * inside it when it is a group or a node-like children zone and the pointer is clear of its
 * edges. `point` is in overlay pixels, so the rects (in the frame's pixels) are scaled by
 * `scale` to meet it. `dragged` is the node being moved, if any: neither it nor anything inside
 * it is ever a target, so the pointer over it lands on what lies behind. Returns null where no
 * drop is possible.
 */
export function dropTarget(
  point: { x: number; y: number },
  rects: readonly FrameRect[],
  scale: number,
  root: GroupNode,
  dragged: NodeId | null = null,
): DropTarget | null {
  if (!(scale > 0)) return null;
  const x = point.x / scale;
  const y = point.y / scale;
  const rows = flattenTree(root);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const boxOf = new Map(rects.map((rect) => [rect.id, rect as Box]));

  // Rows come parents first, so a row is out when it is the dragged node or its parent is out.
  const out = new Set<NodeId>();
  for (const row of rows) {
    if (row.id === dragged || (row.parentId !== null && out.has(row.parentId))) out.add(row.id);
  }

  // The deepest node under the pointer; of two at one depth, the one drawn later.
  let hit: LayerRow | null = null;
  let hitDepth = 0;
  for (const row of rows) {
    const box = boxOf.get(row.id);
    if (out.has(row.id) || !box || !contains(box, x, y)) continue;
    if (row.depth >= hitDepth) {
      hit = row;
      hitDepth = row.depth;
    }
  }
  // An empty screen's root has no height, so there is nothing to point at: its whole frame is it.
  if (!hit && root.children.length === 0 && boxOf.has(root.id)) hit = rows[0]!;
  if (!hit) return null;
  const box = boxOf.get(hit.id)!;

  const inside = (): DropTarget => {
    // The index counts the children that stay, so it is right for a node moved within its parent.
    const along = isRow(hit) ? 'x' : 'y';
    const size = along === 'x' ? 'width' : 'height';
    const pointer = along === 'x' ? x : y;
    let index = 0;
    for (const child of rows) {
      const childBox = boxOf.get(child.id);
      if (child.parentId !== hit.id || out.has(child.id) || !childBox) continue;
      if (childBox[along] + childBox[size] / 2 < pointer) index += 1;
    }
    return {
      placement: { kind: 'inside', parent: hit.id, index },
      indicator: { kind: 'box', x: box.x, y: box.y, width: box.width, height: box.height },
    };
  };

  if (hit.parentId === null) return inside();

  const horizontal = isRow(byId.get(hit.parentId));
  const length = horizontal ? box.width : box.height;
  const offset = horizontal ? x - box.x : y - box.y;
  const band = hit.canHold ? Math.min(length / 4, EDGE) : length / 2;
  const side = offset < band ? 'before' : offset > length - band || !hit.canHold ? 'after' : null;
  if (side === null) return inside();

  const atEnd = side === 'after';
  const line: DropIndicator = horizontal
    ? { kind: 'line', x: atEnd ? box.x + box.width : box.x, y: box.y, width: 0, height: box.height }
    : {
        kind: 'line',
        x: box.x,
        y: atEnd ? box.y + box.height : box.y,
        width: box.width,
        height: 0,
      };
  return { placement: { kind: side, target: hit.id }, indicator: line };
}
