import type { NodeId } from '@screen-compiler/shared';

// Measuring the nodes of a rendered screen, in the preview frame.

export interface NodeRect {
  id: NodeId;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The attribute that marks a node's element. Edit mode puts it on groups and on instance wrappers. */
export const NODE_ATTRIBUTE = 'data-node-id';

/** True for an instance wrapper: it has no box of its own, so its children are the node's boxes. */
function isContentsWrapper(element: Element): boolean {
  return element instanceof HTMLElement && element.style.display === 'contents';
}

/** The elements whose boxes make up the box of the node `element` marks. */
function boxesOf(element: Element): Element[] {
  return isContentsWrapper(element) ? [...element.children] : [element];
}

/** Every element to watch for a size change: the boxes of all nodes under `container`. */
export function observedElements(container: ParentNode): Element[] {
  return [...container.querySelectorAll(`[${NODE_ATTRIBUTE}]`)].flatMap(boxesOf);
}

/**
 * The box of each node under `container`, relative to the frame's viewport. A node whose wrapper
 * has no child element (its component renders nothing, or only text) has no box and is left out.
 */
export function measureNodes(container: ParentNode): NodeRect[] {
  const rects: NodeRect[] = [];
  for (const element of container.querySelectorAll(`[${NODE_ATTRIBUTE}]`)) {
    const id = element.getAttribute(NODE_ATTRIBUTE);
    const boxes = boxesOf(element).map((box) => box.getBoundingClientRect());
    if (id === null || boxes.length === 0) continue;
    const left = Math.min(...boxes.map((box) => box.left));
    const top = Math.min(...boxes.map((box) => box.top));
    const right = Math.max(...boxes.map((box) => box.right));
    const bottom = Math.max(...boxes.map((box) => box.bottom));
    rects.push({ id, x: left, y: top, width: right - left, height: bottom - top });
  }
  return rects;
}
