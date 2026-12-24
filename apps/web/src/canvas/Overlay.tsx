import { useEffect, useRef } from 'react';
import type { NodeId } from '@screen-compiler/shared';
import type { FrameRect } from './PreviewFrame.tsx';

/** How far one wheel "line" scrolls, in pixels, for mice that report lines. */
const LINE_HEIGHT = 16;

export interface OverlayProps {
  /** The boxes the frame reported, in its own pixels. */
  rects: FrameRect[];
  /** The scale the frame is drawn at; the boxes are drawn at the same one. */
  scale: number;
  selection: NodeId[];
  onSelect: (id: NodeId) => void;
  /** Whether a node can be dragged to a new place; the screen's root can't. */
  canDrag?: (id: NodeId) => boolean;
  /** The wheel turned over the overlay, in the frame's own pixels. */
  onScroll: (dx: number, dy: number) => void;
}

/**
 * Sits over the frame in edit mode. The frame gets no pointer events, so clicks land here and
 * select the node whose box was clicked (later boxes are nested deeper, so they lie on top), and
 * the wheel is sent to the frame to scroll it.
 */
export function Overlay({ rects, scale, selection, onSelect, canDrag, onScroll }: OverlayProps) {
  const element = useRef<HTMLDivElement>(null);
  const scroll = useRef(onScroll);
  scroll.current = onScroll;
  const factor = useRef(scale);
  factor.current = scale;

  // A native listener, because React's wheel listener is passive and can't stop the canvas
  // behind the overlay from scrolling.
  useEffect(() => {
    const target = element.current;
    if (target === null) return;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? LINE_HEIGHT : 1;
      const per = factor.current > 0 ? factor.current : 1;
      scroll.current((event.deltaX * unit) / per, (event.deltaY * unit) / per);
    };
    target.addEventListener('wheel', onWheel, { passive: false });
    return () => target.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <div ref={element} className="canvas-overlay" data-testid="canvas-overlay">
      {rects.map((rect) => (
        <div
          key={rect.id}
          className="canvas-overlay-box"
          data-node-id={rect.id}
          data-selected={selection.includes(rect.id)}
          style={{
            left: rect.x * scale,
            top: rect.y * scale,
            width: rect.width * scale,
            height: rect.height * scale,
          }}
          draggable={canDrag?.(rect.id) ?? false}
          onClick={() => onSelect(rect.id)}
        />
      ))}
    </div>
  );
}
