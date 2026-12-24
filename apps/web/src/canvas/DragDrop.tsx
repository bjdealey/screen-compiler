import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import type { GroupNode } from '@screen-compiler/shared';
import { useEditorState, useEditorStore, useReadOnly } from '../editor/EditorContext.tsx';
import {
  currentDraggedNode,
  endNodeDrag,
  isComponentDrag,
  isNodeDrag,
  readDraggedComponent,
  readDraggedNode,
  setDraggedNode,
} from '../editor/dragPayload.ts';
import type { EditorState } from '../project/store.ts';
import { dropTarget, type DropIndicator, type DropTarget } from './dropTarget.ts';
import type { FrameRect } from './PreviewFrame.tsx';

/** How thick the drop indicator's line is, in screen pixels. */
const LINE = 2;

export interface DragDropProps {
  /** The boxes the frame reported, in its own pixels. */
  rects: FrameRect[];
  /** The scale the frame is drawn at; the boxes and the indicator are drawn at the same one. */
  scale: number;
  /** A drop that can't land says why here; a drop that lands clears it. */
  onProblem?: (message: string | null) => void;
  /** The overlay the drag travels over. */
  children: ReactNode;
}

const currentRoot = (state: EditorState): GroupNode | null =>
  state.project.screens.find((s) => s.id === state.currentScreenId)?.root ?? null;

function indicatorStyle(indicator: DropIndicator, scale: number) {
  const box = {
    left: indicator.x * scale,
    top: indicator.y * scale,
    width: indicator.width * scale,
    height: indicator.height * scale,
  };
  if (indicator.kind === 'box') return box;
  // A line is centred on the edge it sits on.
  return box.height === 0
    ? { ...box, top: box.top - LINE / 2, height: LINE }
    : { ...box, left: box.left - LINE / 2, width: LINE };
}

/**
 * Wraps the overlay to make the canvas a drop target. A component dragged from the library or a
 * node dragged from the canvas or the layers panel lands before, after or inside the node under
 * the pointer, and an indicator shows where while it is over. A drop is one change to the
 * project, so one undo step.
 */
export function DragDrop({ rects, scale, onProblem, children }: DragDropProps) {
  const store = useEditorStore();
  const root = useEditorState(currentRoot);
  const analysis = useEditorState((s) => s.analysis);
  const readOnly = useReadOnly();
  const element = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<DropTarget | null>(null);

  const accepts = (event: DragEvent) =>
    !readOnly &&
    root !== null &&
    (isComponentDrag(event.dataTransfer) || isNodeDrag(event.dataTransfer));

  const targetAt = (event: DragEvent): DropTarget | null => {
    if (!root || !element.current) return null;
    const bounds = element.current.getBoundingClientRect();
    const point = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    const dragged = isNodeDrag(event.dataTransfer) ? currentDraggedNode() : null;
    return dropTarget(point, rects, scale, root, dragged);
  };

  const onDragStart = (event: DragEvent<HTMLDivElement>) => {
    const box = (event.target as HTMLElement).closest<HTMLElement>('[data-node-id]');
    if (box?.dataset.nodeId) setDraggedNode(event.dataTransfer, box.dataset.nodeId);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!accepts(event)) return;
    const found = targetAt(event);
    if (!found) {
      setTarget(null);
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = isNodeDrag(event.dataTransfer) ? 'move' : 'copy';
    setTarget(found);
  };

  const finish = () => {
    endNodeDrag();
    setTarget(null);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!accepts(event)) return;
    event.preventDefault();
    const found = targetAt(event);
    const data = event.dataTransfer;
    const nodeId = readDraggedNode(data);
    const ref = readDraggedComponent(data);
    finish();
    if (!found) return;
    if (nodeId !== null) {
      const result = store.moveNode(nodeId, found.placement);
      onProblem?.(result.ok ? null : result.error);
      return;
    }
    if (!ref) return;
    const spec = analysis?.components.find(
      (c) => c.ref.file === ref.file && c.ref.exportName === ref.exportName,
    );
    if (!spec) {
      onProblem?.(`${ref.exportName} isn't in the library`);
      return;
    }
    const result = store.insertInstance(spec, found.placement);
    onProblem?.(result.ok ? null : result.error);
  };

  return (
    <div
      ref={element}
      className="canvas-drop"
      data-testid="canvas-drop"
      onDragStart={onDragStart}
      onDragEnd={finish}
      onDragOver={onDragOver}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTarget(null);
      }}
      onDrop={onDrop}
    >
      {children}
      {target ? (
        <div
          className="canvas-drop-indicator"
          data-testid="drop-indicator"
          data-kind={target.indicator.kind}
          data-placement={target.placement.kind}
          style={indicatorStyle(target.indicator, scale)}
        />
      ) : null}
    </div>
  );
}
