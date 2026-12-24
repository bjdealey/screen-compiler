// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  type AnalyzeResponse,
  type Project,
} from '@screen-compiler/shared';
import { EditorStoreProvider } from '../editor/EditorContext.tsx';
import { createEditorStore } from '../project/store.ts';
import { reportError } from '../sentry.ts';
import { PreviewFrame, loadPayload, PACKAGE_FAILURE } from './PreviewFrame.tsx';

vi.mock('../sentry.ts', () => ({ reportError: vi.fn() }));

afterEach(cleanup);

const project = (): Project => ({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  name: 'Test',
  settings: defaultSettings(),
  files: [
    { kind: 'source', path: 'src/A.tsx', content: 'export const A = () => null;' },
    { kind: 'css', path: 'src/app.css', content: 'a{}' },
    { kind: 'css', path: 'src/theme.css', content: 'b{}' },
    { kind: 'asset', path: 'src/a.svg', dataUrl: 'data:image/svg+xml;base64,AAAA' },
  ],
  screens: [],
});

const analysis = (tailwind = false): AnalyzeResponse => ({
  components: [
    {
      ref: { file: 'src/A.tsx', exportName: 'A' },
      name: 'A',
      props: [],
      children: 'none',
      unresolvedImports: [],
      problems: [],
    } as unknown as AnalyzeResponse['components'][number],
  ],
  modules: [{ path: 'src/A.tsx', code: 'exports.A = () => null;', imports: {} }],
  styles: [{ path: 'src/app.css', css: 'a{}', urls: [], imports: [], tailwind }],
  diagnostics: [],
});

function setup() {
  const store = createEditorStore(project());
  store.createScreen('Home');
  render(
    <EditorStoreProvider store={store}>
      <PreviewFrame />
    </EditorStoreProvider>,
  );
  return store;
}

function frame(): HTMLIFrameElement {
  return document.querySelector('iframe') as HTMLIFrameElement;
}

function tell(target: HTMLIFrameElement, data: unknown) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', { data, origin: 'null', source: target.contentWindow }),
    );
  });
}

describe('loadPayload', () => {
  test('carries the analysis, the global styles, the assets and Tailwind', () => {
    const result = loadPayload(project(), analysis(true));
    expect(result.globalStyles).toEqual(['src/app.css']);
    expect(result.assets).toEqual({ 'src/a.svg': 'data:image/svg+xml;base64,AAAA' });
    expect(result.components).toEqual([
      { ref: { file: 'src/A.tsx', exportName: 'A' }, name: 'A', unresolvedImports: [] },
    ]);
    expect(result.modules).toHaveLength(1);
    expect(result.tailwind).toBe(true);
  });

  test('follows the tailwind setting when it is not auto', () => {
    const on = { ...project(), settings: { ...defaultSettings(), tailwind: 'on' as const } };
    const off = { ...project(), settings: { ...defaultSettings(), tailwind: 'off' as const } };
    expect(loadPayload(on, analysis(false)).tailwind).toBe(true);
    expect(loadPayload(off, analysis(true)).tailwind).toBe(false);
  });
});

describe('PreviewFrame', () => {
  test('has no frame until there is an analysis, then a new one for each analysis', () => {
    const store = setup();
    expect(frame()).toBeNull();
    act(() => store.setAnalysis(analysis()));
    const first = frame();
    expect(first.getAttribute('sandbox')).toBe('allow-scripts');
    act(() => store.setAnalysis(analysis()));
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(frame()).not.toBe(first);
  });

  test('removes the frame when the analysis is dropped', () => {
    const store = setup();
    act(() => store.setAnalysis(analysis()));
    expect(frame()).not.toBeNull();
    act(() => store.setAnalysis(null));
    expect(frame()).toBeNull();
  });

  test('posts a render in the new mode when the mode changes', () => {
    const store = createEditorStore(project());
    store.createScreen('Home');
    const ui = (mode: 'edit' | 'clean') => (
      <EditorStoreProvider store={store}>
        <PreviewFrame mode={mode} />
      </EditorStoreProvider>
    );
    const view = render(ui('edit'));
    act(() => store.setAnalysis(analysis()));
    const target = frame();
    const post = vi
      .spyOn(target.contentWindow as Window, 'postMessage')
      .mockImplementation(() => {});
    target.dispatchEvent(new Event('load'));
    tell(target, { type: 'ready', protocol: 1 });
    view.rerender(ui('clean'));
    const renders = post.mock.calls
      .map((c) => c[0] as { type: string; mode?: string })
      .filter((m) => m.type === 'render');
    expect(renders.map((m) => m.mode)).toEqual(['edit', 'clean']);
  });

  test('stops listening for the frame when it is removed', () => {
    setup();
    const remove = vi.spyOn(window, 'removeEventListener');
    cleanup();
    expect(remove).toHaveBeenCalledWith('message', expect.any(Function));
  });

  test('posts load after ready and a render after each edit', () => {
    const store = setup();
    act(() => store.setAnalysis(analysis()));
    const target = frame();
    const post = vi
      .spyOn(target.contentWindow as Window, 'postMessage')
      .mockImplementation(() => {});
    target.dispatchEvent(new Event('load'));
    tell(target, { type: 'ready', protocol: 1 });
    const types = () => post.mock.calls.map((c) => (c[0] as { type: string }).type);
    expect(types()).toEqual(['load', 'render']);
    act(() => void store.createScreen('Other'));
    expect(types()).toEqual(['load', 'render', 'render']);
    const revisions = post.mock.calls
      .map((c) => c[0] as { type: string; revision: number })
      .filter((m) => m.type === 'render')
      .map((m) => m.revision);
    expect(revisions[1]).toBe((revisions[0] as number) + 1);
  });

  test('reports a preview package that fails to load to Sentry, by name only', () => {
    const report = vi.mocked(reportError);
    report.mockClear();
    const store = setup();
    act(() => store.setAnalysis(analysis()));
    const target = frame();
    tell(target, {
      type: 'loadError',
      protocol: 1,
      path: 'clsx',
      message: "The package 'clsx' couldn't be loaded: what the frame said",
    });
    expect(report.mock.calls).toEqual([[`${PACKAGE_FAILURE} clsx`]]);
    expect(PACKAGE_FAILURE).toBe("A preview package couldn't be loaded:");
    // The owner sees it too.
    expect(screen.getByText(/clsx didn't load/)).toBeTruthy();
  });

  test("doesn't report the owner's own load errors to Sentry", () => {
    const report = vi.mocked(reportError);
    report.mockClear();
    const store = setup();
    act(() => store.setAnalysis(analysis()));
    tell(frame(), { type: 'loadError', protocol: 1, path: 'src/A.tsx', message: 'bad import' });
    expect(report).not.toHaveBeenCalled();
  });

  test('shows render and load errors to the owner', () => {
    const store = setup();
    act(() => store.setAnalysis(analysis()));
    const target = frame();
    tell(target, { type: 'renderError', protocol: 1, nodeId: 'n1', message: 'boom' });
    tell(target, { type: 'loadError', protocol: 1, path: 'src/A.tsx', message: 'bad import' });
    expect(screen.getByText('boom')).toBeTruthy();
    expect(screen.getByText("src/A.tsx didn't load: bad import")).toBeTruthy();
    // They are in a warning banner that doesn't interrupt.
    const banner = screen.getByRole('status');
    expect(banner.dataset.slot).toBe('alert');
    expect(banner.classList).toContain('text-warning-foreground');
    expect(banner.textContent).toContain('boom');
    act(() => store.setAnalysis(analysis()));
    expect(screen.queryByText('boom')).toBeNull();
  });

  test('drops a render error once the next render is posted', () => {
    const store = setup();
    act(() => store.setAnalysis(analysis()));
    const target = frame();
    vi.spyOn(target.contentWindow as Window, 'postMessage').mockImplementation(() => {});
    target.dispatchEvent(new Event('load'));
    tell(target, { type: 'ready', protocol: 1 });
    tell(target, { type: 'renderError', protocol: 1, nodeId: 'n1', message: 'boom' });
    expect(screen.getByText('boom')).toBeTruthy();
    act(() => void store.createScreen('Other'));
    tell(target, {
      type: 'rendered',
      protocol: 1,
      revision: 2,
      scroll: { x: 0, y: 0, width: 1, height: 1 },
      rects: [],
    });
    expect(screen.queryByText('boom')).toBeNull();
  });

  test('forgets the screen when the last one is deleted', () => {
    const store = setup();
    const id = store.getState().currentScreenId as string;
    act(() => store.setAnalysis(analysis()));
    act(() => store.deleteScreen(id));
    expect(store.getState().project.screens).toHaveLength(0);
    act(() => store.setAnalysis(analysis()));
    const target = frame();
    const post = vi
      .spyOn(target.contentWindow as Window, 'postMessage')
      .mockImplementation(() => {});
    target.dispatchEvent(new Event('load'));
    tell(target, { type: 'ready', protocol: 1 });
    expect(post.mock.calls.map((c) => (c[0] as { type: string }).type)).toEqual(['load']);
  });

  test('replaces a frame that navigates and says so until the next analysis', () => {
    const store = setup();
    act(() => store.setAnalysis(analysis()));
    const first = frame();
    act(() => void first.dispatchEvent(new Event('load')));
    act(() => void first.dispatchEvent(new Event('load')));
    expect(frame()).not.toBe(first);
    expect(
      screen.getByText('The preview was reset because a component tried to navigate away.'),
    ).toBeTruthy();
    act(() => store.setAnalysis(analysis()));
    expect(screen.queryByText(/was reset/)).toBeNull();
  });
});

describe('PreviewFrame and the settings', () => {
  /** Makes the frame ready and returns the `load` posted to it. */
  function loadPostedTo(target: HTMLIFrameElement) {
    const post = vi
      .spyOn(target.contentWindow as Window, 'postMessage')
      .mockImplementation(() => {});
    target.dispatchEvent(new Event('load'));
    tell(target, { type: 'ready', protocol: 1 });
    const loads = post.mock.calls
      .map((c) => c[0] as { type: string })
      .filter((m) => m.type === 'load');
    expect(loads).toHaveLength(1);
    return loads[0] as unknown as { tailwind: boolean; globalStyles: string[] };
  }

  test('makes a new frame, told Tailwind is on, when the Tailwind setting changes', () => {
    const store = setup();
    act(() => store.setAnalysis(analysis(false)));
    const first = frame();
    expect(loadPostedTo(first).tailwind).toBe(false);
    act(() => void store.updateSettings({ tailwind: 'on' }));
    const second = frame();
    expect(second).not.toBe(first);
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(loadPostedTo(second).tailwind).toBe(true);
    act(() => void store.updateSettings({ tailwind: 'off' }));
    expect(loadPostedTo(frame()).tailwind).toBe(false);
  });

  test('makes a new frame with the new stylesheets, in order, when the global styles change', () => {
    const store = setup();
    act(() => store.setAnalysis(analysis()));
    const first = frame();
    expect(loadPostedTo(first).globalStyles).toEqual(['src/app.css']);
    act(() => void store.updateSettings({ globalStyles: ['src/app.css', 'src/theme.css'] }));
    const second = frame();
    expect(second).not.toBe(first);
    expect(loadPostedTo(second).globalStyles).toEqual(['src/app.css', 'src/theme.css']);
    act(() => void store.updateSettings({ globalStyles: ['src/theme.css', 'src/app.css'] }));
    const third = frame();
    expect(third).not.toBe(second);
    expect(loadPostedTo(third).globalStyles).toEqual(['src/theme.css', 'src/app.css']);
  });

  test('keeps the frame when a setting the preview does not use changes', () => {
    const store = setup();
    act(() => store.setAnalysis(analysis()));
    const first = frame();
    act(() => void store.updateSettings({ componentsDir: 'src/ui/' }));
    act(() => void store.renameProject('Other'));
    expect(frame()).toBe(first);
  });
});
