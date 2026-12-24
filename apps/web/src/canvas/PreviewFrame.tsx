import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import {
  globalStylesheets,
  type AnalyzeResponse,
  type AppPath,
  type PreviewToEditor,
  type Project,
} from '@screen-compiler/shared';
import { useEditorState, useEditorStore } from '../editor/EditorContext.tsx';
import { reportError } from '../sentry.ts';
import { Alert } from '../ui/alert.tsx';
import {
  createFrameController,
  type FrameController,
  type LoadPayload,
  type ScreenMode,
} from './frameController.ts';

/**
 * Sent to Sentry, with the package's name, when one of the preview's own packages can't be
 * fetched: that's the app's bundle failing, not the owner's code. The name is one of
 * PREVIEW_PACKAGES (the controller checks), and nothing the frame said goes with it.
 */
export const PACKAGE_FAILURE = "A preview package couldn't be loaded:";

/** What the frame is told once per analysis. */
export function loadPayload(project: Project, analysis: AnalyzeResponse): LoadPayload {
  const assets: Record<AppPath, string> = {};
  for (const file of project.files) {
    if (file.kind === 'asset') assets[file.path] = file.dataUrl;
  }
  const { tailwind } = project.settings;
  return {
    modules: analysis.modules,
    styles: analysis.styles,
    globalStyles: globalStylesheets(project, analysis.styles),
    assets,
    components: analysis.components.map(({ ref, name, unresolvedImports }) => ({
      ref,
      name,
      unresolvedImports,
    })),
    tailwind: tailwind === 'auto' ? analysis.styles.some((s) => s.tailwind) : tailwind === 'on',
  };
}

interface Problems {
  /** Why the frame was replaced, or null. */
  reset: string | null;
  renderErrors: Record<string, string>;
  loadErrors: Record<string, string>;
}

const isEmpty = (record: Record<string, string>) => Object.keys(record).length === 0;

const NO_PROBLEMS: Problems = { reset: null, renderErrors: {}, loadErrors: {} };

/** A node's box, relative to the frame's viewport, as the frame reports it. */
export type FrameRect = Extract<PreviewToEditor, { type: 'rendered' }>['rects'][number];

export interface PreviewFrameProps {
  mode?: ScreenMode;
  /** How large the frame is drawn: 1 is the screen's frame size. */
  scale?: number;
  /** False while an overlay covers the frame, so the pointer never reaches it. */
  interactive?: boolean;
  /** The boxes the frame reported for its latest render; empty for a new frame. */
  onRects?: (rects: FrameRect[]) => void;
  /** Receives the frame's controller, for what the overlay sends it. */
  controllerRef?: MutableRefObject<FrameController | null>;
  /** Drawn over the frame, in a box the size of the scaled frame. */
  children?: ReactNode;
}

/**
 * The canvas's preview: a sandboxed frame made fresh for every analysis, with the current
 * screen posted to it after each edit. Errors from the owner's components show beside it and
 * go nowhere else.
 */
export function PreviewFrame({
  mode = 'edit',
  scale = 1,
  interactive = true,
  onRects,
  controllerRef,
  children,
}: PreviewFrameProps) {
  const store = useEditorStore();
  const analysis = useEditorState((s) => s.analysis);
  // What the load payload takes from the settings, which change without a new analysis. The
  // stylesheet list can be an array, so it is compared by value.
  const tailwind = useEditorState((s) => s.project.settings.tailwind);
  const globalStylesKey = useEditorState((s) => JSON.stringify(s.project.settings.globalStyles));
  const screen = useEditorState((s) => s.project.screens.find((x) => x.id === s.currentScreenId));
  const host = useRef<HTMLDivElement>(null);
  const controller = useRef<FrameController | null>(null);
  const [problems, setProblems] = useState<Problems>(NO_PROBLEMS);
  const rectsHandler = useRef(onRects);
  rectsHandler.current = onRects;

  useEffect(() => {
    if (host.current === null) return;
    const made = createFrameController({
      container: host.current,
      onFrame: (reason) => {
        rectsHandler.current?.([]);
        setProblems((p) =>
          reason === 'analysis' ? NO_PROBLEMS : { ...NO_PROBLEMS, reset: p.reset },
        );
      },
      onRendered: (message) => rectsHandler.current?.(message.rects),
      onReset: (message) => setProblems((p) => ({ ...p, reset: message })),
      // Each render reports its own errors, so the last render's no longer apply.
      onRender: () =>
        setProblems((p) => (isEmpty(p.renderErrors) ? p : { ...p, renderErrors: {} })),
      onRenderError: (nodeId, message) =>
        setProblems((p) => ({ ...p, renderErrors: { ...p.renderErrors, [nodeId]: message } })),
      onLoadError: (path, message) =>
        setProblems((p) => ({ ...p, loadErrors: { ...p.loadErrors, [path]: message } })),
      onPackageFailure: (name) => reportError(`${PACKAGE_FAILURE} ${name}`),
    });
    controller.current = made;
    if (controllerRef) controllerRef.current = made;
    return () => {
      made.dispose();
      controller.current = null;
      if (controllerRef) controllerRef.current = null;
    };
  }, [controllerRef]);

  useEffect(() => {
    controller.current?.setInteractive(interactive);
  }, [interactive]);

  useEffect(() => {
    if (analysis === null) controller.current?.clear();
    else controller.current?.load(loadPayload(store.getState().project, analysis));
  }, [store, analysis, tailwind, globalStylesKey]);

  useEffect(() => {
    if (screen) controller.current?.render(screen, mode);
    else controller.current?.clearScreen();
  }, [screen, mode]);

  const messages = [
    ...(problems.reset === null ? [] : [{ key: 'reset', text: problems.reset }]),
    ...Object.entries(problems.loadErrors).map(([path, text]) => ({
      key: `load:${path}`,
      text: `${path} didn't load: ${text}`,
    })),
    ...Object.entries(problems.renderErrors).map(([id, text]) => ({ key: `render:${id}`, text })),
  ];

  return (
    <div className="preview">
      {messages.length > 0 ? (
        <Alert variant="warning" role="status" className="preview-problems">
          <ul>
            {messages.map((m) => (
              <li key={m.key}>{m.text}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <div
        className="preview-stage"
        style={{
          width: screen ? screen.frame.width * scale : 0,
          height: screen ? screen.frame.height * scale : 0,
        }}
      >
        <div
          ref={host}
          className="preview-host"
          style={{
            width: screen?.frame.width,
            height: screen?.frame.height,
            transform: `scale(${scale})`,
            transformOrigin: '0 0',
          }}
        />
        {children}
      </div>
    </div>
  );
}
