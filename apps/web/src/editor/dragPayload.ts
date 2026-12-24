import { componentRefSchema, type ComponentRef } from '@screen-compiler/shared';

/** The drag data type the library sets and the canvas and layers panel accept. */
export const COMPONENT_DRAG_TYPE = 'application/x-screen-compiler-component';

/** Marks a drag as "this component", carrying the ref of the file and export it comes from. */
export function setDraggedComponent(data: DataTransfer, ref: ComponentRef): void {
  draggedNodeId = null;
  data.setData(COMPONENT_DRAG_TYPE, JSON.stringify(ref));
  data.effectAllowed = 'copy';
}

/** True while a library component is being dragged. Works during dragover, when data is hidden. */
export function isComponentDrag(data: DataTransfer): boolean {
  return Array.from(data.types).includes(COMPONENT_DRAG_TYPE);
}

/** The component being dropped, or null when the drag isn't one from the library. */
export function readDraggedComponent(data: DataTransfer): ComponentRef | null {
  const text = data.getData(COMPONENT_DRAG_TYPE);
  if (text === '') return null;
  try {
    const parsed = componentRefSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The drag data type of a node already in the tree, set by the layers panel. */
export const NODE_DRAG_TYPE = 'application/x-screen-compiler-node';

// The browser hides a drag's data until the drop, so the id of the node being dragged is kept
// here for the panels it passes over, which must not offer to drop it inside itself.
let draggedNodeId: string | null = null;

/** The node being dragged right now, or null when none is (or the drag is of a component). */
export function currentDraggedNode(): string | null {
  return draggedNodeId;
}

/** Forgets the node being dragged: call when a drag ends or lands. */
export function endNodeDrag(): void {
  draggedNodeId = null;
}

/** Marks a drag as "this node of the tree". */
export function setDraggedNode(data: DataTransfer, id: string): void {
  draggedNodeId = id;
  data.setData(NODE_DRAG_TYPE, id);
  data.effectAllowed = 'move';
}

/** True while a node of the tree is being dragged. Works during dragover, when data is hidden. */
export function isNodeDrag(data: DataTransfer): boolean {
  return Array.from(data.types).includes(NODE_DRAG_TYPE);
}

/** The id of the node being dropped, or null when the drag isn't one from the tree. */
export function readDraggedNode(data: DataTransfer): string | null {
  const id = data.getData(NODE_DRAG_TYPE);
  return id === '' ? null : id;
}
