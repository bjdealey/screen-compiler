import { componentRefSchema, type ComponentRef } from '@screen-compiler/shared';

/** The drag data type the library sets and the canvas and layers panel accept. */
export const COMPONENT_DRAG_TYPE = 'application/x-screen-compiler-component';

/** Marks a drag as "this component", carrying the ref of the file and export it comes from. */
export function setDraggedComponent(data: DataTransfer, ref: ComponentRef): void {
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
