import { useEffect, useRef, useState } from 'react';
import {
  globalStylesheets,
  type AnalyzeResponse,
  type AppPath,
  type Project,
} from '@screen-compiler/shared';
import { useEditorState, useEditorStore } from '../editor/EditorContext.tsx';
import {
  createFrameController,
  type FrameController,
  type LoadPayload,
  type ScreenMode,
} from './frameController.ts';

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

/**
 * The canvas's preview: a sandboxed frame made fresh for every analysis, with the current
 * screen posted to it after each edit. Errors from the owner's components show beside it and
 * go nowhere else.
 */
export function PreviewFrame({ mode = 'edit' }: { mode?: ScreenMode }) {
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

  useEffect(() => {
    if (host.current === null) return;
    const made = createFrameController({
      container: host.current,
      onFrame: (reason) =>
        setProblems((p) =>
          reason === 'analysis' ? NO_PROBLEMS : { ...NO_PROBLEMS, reset: p.reset },
        ),
      onReset: (message) => setProblems((p) => ({ ...p, reset: message })),
      // Each render reports its own errors, so the last render's no longer apply.
      onRender: () =>
        setProblems((p) => (isEmpty(p.renderErrors) ? p : { ...p, renderErrors: {} })),
      onRenderError: (nodeId, message) =>
        setProblems((p) => ({ ...p, renderErrors: { ...p.renderErrors, [nodeId]: message } })),
      onLoadError: (path, message) =>
        setProblems((p) => ({ ...p, loadErrors: { ...p.loadErrors, [path]: message } })),
    });
    controller.current = made;
    return () => {
      made.dispose();
      controller.current = null;
    };
  }, []);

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
        <div role="status" className="editor-banner editor-banner-warning">
          <ul>
            {messages.map((m) => (
              <li key={m.key}>{m.text}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <div ref={host} className="preview-host" />
    </div>
  );
}
