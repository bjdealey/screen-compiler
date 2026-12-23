import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { useEditorState, useEditorStore } from '../editor/EditorContext.tsx';
import { Alert } from '../ui/alert.tsx';
import { Button } from '../ui/button.tsx';
import { Input, Range } from '../ui/fields.tsx';
import { DragDrop } from './DragDrop.tsx';
import type { FrameController } from './frameController.ts';
import { Overlay } from './Overlay.tsx';
import { PreviewFrame, type FrameRect } from './PreviewFrame.tsx';
import {
  FRAME_PRESETS,
  MAX_ZOOM,
  MIN_ZOOM,
  clampZoom,
  frameScale,
  sideProblem,
  type FrameSize,
} from './scale.ts';

/** The width of `target`'s content box, kept up to date; 0 while it isn't known. */
function useContentWidth(target: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = target.current;
    if (element === null || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [target]);
  return width;
}

/** On a button with `aria-pressed`: blue means selected. */
const PRESSED =
  'aria-pressed:border-selection aria-pressed:bg-selection-muted aria-pressed:text-selection-foreground';

const sameFrame = (a: FrameSize, b: FrameSize) => a.width === b.width && a.height === b.height;

/** The width and height fields, which set a custom frame size when submitted. */
function FrameSizeForm({ screenId, frame }: { screenId: string; frame: FrameSize }) {
  const store = useEditorStore();
  const key = `${screenId}:${frame.width}x${frame.height}`;
  const [seen, setSeen] = useState(key);
  const [width, setWidth] = useState(String(frame.width));
  const [height, setHeight] = useState(String(frame.height));
  const [problem, setProblem] = useState<string | null>(null);
  // The frame changed some other way (a preset, undo, another screen): show it.
  if (seen !== key) {
    setSeen(key);
    setWidth(String(frame.width));
    setHeight(String(frame.height));
    setProblem(null);
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = sideProblem(width) ?? sideProblem(height);
    if (found !== null) {
      setProblem(found);
      return;
    }
    const result = store.setScreenFrame(screenId, { width: Number(width), height: Number(height) });
    setProblem(result.ok ? null : result.error);
  };

  return (
    <>
      <form onSubmit={submit} aria-label="Custom frame size">
        <label>
          Width
          <Input
            className="w-18"
            type="number"
            inputMode="numeric"
            value={width}
            onChange={(e) => setWidth(e.target.value)}
          />
        </label>
        <label>
          Height
          <Input
            className="w-18"
            type="number"
            inputMode="numeric"
            value={height}
            onChange={(e) => setHeight(e.target.value)}
          />
        </label>
        <Button type="submit" size="sm">
          Set size
        </Button>
      </form>
      {problem ? (
        <Alert variant="error" className="canvas-problem">
          {problem}
        </Alert>
      ) : null}
    </>
  );
}

/**
 * The canvas: the screen's frame at its size, scaled to fit and by the zoom, with the overlay
 * that selects nodes over it, or the clean preview in its place.
 */
export function Canvas() {
  const store = useEditorStore();
  const screen = useEditorState((s) => s.project.screens.find((x) => x.id === s.currentScreenId));
  const selection = useEditorState((s) => s.selection);
  const [zoom, setZoom] = useState(MAX_ZOOM);
  const [clean, setClean] = useState(false);
  const [rects, setRects] = useState<FrameRect[]>([]);
  const [dropProblem, setDropProblem] = useState<string | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const controller = useRef<FrameController | null>(null);
  const available = useContentWidth(area);
  const scale = screen ? frameScale(screen.frame.width, available, zoom) : 1;

  return (
    <div className="canvas">
      <div className="canvas-toolbar" role="toolbar" aria-label="Canvas controls">
        <div className="canvas-presets" role="group" aria-label="Frame size">
          {FRAME_PRESETS.map((preset) => (
            <Button
              key={preset.name}
              variant="outline"
              size="sm"
              className={PRESSED}
              disabled={!screen}
              aria-pressed={screen ? sameFrame(screen.frame, preset.frame) : false}
              onClick={() => {
                if (screen) store.setScreenFrame(screen.id, preset.frame);
              }}
            >
              {preset.name} {preset.frame.width} × {preset.frame.height}
            </Button>
          ))}
        </div>
        {screen ? <FrameSizeForm screenId={screen.id} frame={screen.frame} /> : null}
        <label>
          Zoom
          <Range
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step={5}
            aria-label="Zoom"
            aria-valuetext={`${zoom}%`}
            value={zoom}
            onChange={(e) => setZoom(clampZoom(Number(e.target.value)))}
          />
          <span className="w-9 tabular-nums">{zoom}%</span>
        </label>
        <Button
          variant="outline"
          size="sm"
          className={PRESSED}
          aria-pressed={clean}
          onClick={() => setClean((on) => !on)}
        >
          Clean preview
        </Button>
      </div>
      {dropProblem ? (
        <Alert variant="error" className="canvas-problem w-auto">
          {dropProblem}
        </Alert>
      ) : null}
      {/* A tab stop, so that the arrow keys can scroll it. */}
      <div ref={area} className="canvas-area" role="region" aria-label="Screen frame" tabIndex={0}>
        <PreviewFrame
          mode={clean ? 'clean' : 'edit'}
          scale={scale}
          interactive={clean}
          onRects={setRects}
          controllerRef={controller}
        >
          {clean ? null : (
            <DragDrop rects={rects} scale={scale} onProblem={setDropProblem}>
              <Overlay
                rects={rects}
                scale={scale}
                selection={selection}
                onSelect={(id) => store.select([id])}
                canDrag={(id) => id !== screen?.root.id}
                onScroll={(dx, dy) => controller.current?.scrollBy(dx, dy)}
              />
            </DragDrop>
          )}
        </PreviewFrame>
      </div>
    </div>
  );
}
