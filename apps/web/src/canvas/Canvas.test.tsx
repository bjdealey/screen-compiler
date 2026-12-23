// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen as page } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  PROJECT_FORMAT,
  PROJECT_VERSION,
  defaultSettings,
  type AnalyzeResponse,
  type Project,
} from '@screen-compiler/shared';
import { EditorStoreProvider } from '../editor/EditorContext.tsx';
import { createEditorStore } from '../project/store.ts';
import { Canvas } from './Canvas.tsx';

const project = (): Project => ({
  format: PROJECT_FORMAT,
  version: PROJECT_VERSION,
  name: 'Test',
  settings: defaultSettings(),
  files: [{ kind: 'source', path: 'src/A.tsx', content: 'export const A = () => null;' }],
  screens: [],
});

const analysis: AnalyzeResponse = {
  components: [],
  modules: [],
  styles: [],
  diagnostics: [],
};

let observed: { callback: ResizeObserverCallback; element: Element }[] = [];

class FakeResizeObserver {
  private callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }
  observe(element: Element) {
    observed.push({ callback: this.callback, element });
  }
  unobserve() {}
  disconnect() {}
}

/** The canvas area is `width` pixels wide. */
function resizeCanvas(width: number) {
  act(() => {
    for (const { callback, element } of observed) {
      callback(
        [{ target: element, contentRect: { width } } as unknown as ResizeObserverEntry],
        {} as ResizeObserver,
      );
    }
  });
}

beforeEach(() => {
  observed = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setup() {
  const store = createEditorStore(project());
  store.createScreen('Home');
  store.setAnalysis(analysis);
  render(
    <EditorStoreProvider store={store}>
      <Canvas />
    </EditorStoreProvider>,
  );
  return store;
}

function frame(): HTMLIFrameElement {
  return document.querySelector('iframe') as HTMLIFrameElement;
}

/** Records what is posted to the frame, and starts it: loaded and ready. */
function startFrame() {
  const target = frame();
  const post = vi.fn();
  vi.spyOn(target.contentWindow as Window, 'postMessage').mockImplementation(post as never);
  act(() => {
    target.dispatchEvent(new Event('load'));
  });
  tell({ type: 'ready', protocol: 1 });
  return post;
}

function tell(data: unknown) {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', { data, origin: 'null', source: frame().contentWindow }),
    );
  });
}

function reportRects(rects: { id: string; x: number; y: number; width: number; height: number }[]) {
  tell({
    type: 'rendered',
    protocol: 1,
    revision: 1,
    scroll: { x: 0, y: 0, width: 390, height: 844 },
    rects,
  });
}

const boxes = () => [...document.querySelectorAll<HTMLElement>('.canvas-overlay-box')];
const stage = () => document.querySelector('.preview-stage') as HTMLElement;
const host = () => document.querySelector('.preview-host') as HTMLElement;
const currentFrame = (store: ReturnType<typeof setup>) =>
  store.getState().project.screens[0]!.frame;

describe('the frame size', () => {
  test.each([
    ['Phone 390 × 844', { width: 390, height: 844 }],
    ['Tablet 768 × 1024', { width: 768, height: 1024 }],
    ['Desktop 1280 × 800', { width: 1280, height: 800 }],
  ])('the %s preset sets the screen frame', (name, expected) => {
    const store = setup();
    fireEvent.click(page.getByRole('button', { name }));
    expect(currentFrame(store)).toEqual(expected);
    expect(page.getByRole('button', { name }).getAttribute('aria-pressed')).toBe('true');
    expect(frame().style.width).toBe(`${expected.width}px`);
    expect(frame().style.height).toBe(`${expected.height}px`);
  });

  test('a custom size sets the frame, and the fields show it again after undo', () => {
    const store = setup();
    fireEvent.change(page.getByLabelText('Width'), { target: { value: '240' } });
    fireEvent.change(page.getByLabelText('Height'), { target: { value: '2560' } });
    fireEvent.click(page.getByRole('button', { name: 'Set size' }));
    expect(currentFrame(store)).toEqual({ width: 240, height: 2560 });
    act(() => store.undo());
    expect((page.getByLabelText('Width') as HTMLInputElement).value).toBe('390');
    expect((page.getByLabelText('Height') as HTMLInputElement).value).toBe('844');
  });

  test.each([
    ['239', '844'],
    ['390', '2561'],
    ['390.5', '844'],
    ['', '844'],
  ])('a custom size of %s by %s is refused', (width, height) => {
    const store = setup();
    fireEvent.change(page.getByLabelText('Width'), { target: { value: width } });
    fireEvent.change(page.getByLabelText('Height'), { target: { value: height } });
    fireEvent.click(page.getByRole('button', { name: 'Set size' }));
    expect(page.getByRole('alert').textContent).toContain('240 to 2560');
    expect(currentFrame(store)).toEqual({ width: 390, height: 844 });
  });
});

describe('the selected style', () => {
  const button = (name: string | RegExp) => page.getByRole('button', { name });

  test('goes with aria-pressed, on the matching size and on Clean preview', () => {
    setup();
    const pressed = () =>
      page
        .getAllByRole('button')
        .filter((b) => b.getAttribute('aria-pressed') === 'true')
        .map((b) => b.textContent);
    expect(pressed()).toEqual(['Phone 390 × 844']);
    fireEvent.click(button(/^Tablet/));
    fireEvent.click(button('Clean preview'));
    expect(pressed()).toEqual(['Tablet 768 × 1024', 'Clean preview']);
    for (const name of [/^Phone/, /^Tablet/, /^Desktop/, 'Clean preview']) {
      expect(button(name).classList).toContain('aria-pressed:bg-selection-muted');
    }
  });

  test('the zoom slider keeps its name, its 5% step and its spoken value', () => {
    setup();
    const zoom = page.getByRole<HTMLInputElement>('slider', { name: 'Zoom' });
    expect(zoom.step).toBe('5');
    expect(zoom.getAttribute('aria-valuetext')).toBe('100%');
  });
});

test('the scrolling part of the canvas can be reached with the keyboard', () => {
  setup();
  expect(page.getByRole('region', { name: 'Screen frame' }).tabIndex).toBe(0);
});

describe('the scale', () => {
  test('a frame wider than the canvas is scaled to fit, and the overlay uses the same scale', () => {
    const store = setup();
    fireEvent.click(page.getByRole('button', { name: 'Desktop 1280 × 800' }));
    resizeCanvas(640);
    expect(host().style.transform).toBe('scale(0.5)');
    expect(stage().style.width).toBe('640px');
    expect(stage().style.height).toBe('400px');
    reportRects([{ id: 'n1', x: 100, y: 40, width: 200, height: 60 }]);
    const box = boxes()[0]!;
    expect([box.style.left, box.style.top, box.style.width, box.style.height]).toEqual([
      '50px',
      '20px',
      '100px',
      '30px',
    ]);
    expect(currentFrame(store).width).toBe(1280);
  });

  test('a frame that fits is drawn at its size', () => {
    setup();
    resizeCanvas(1000);
    expect(host().style.transform).toBe('scale(1)');
    expect(stage().style.width).toBe('390px');
  });

  test('the zoom control sets 50 to 100%, for the frame and the overlay alike', () => {
    setup();
    resizeCanvas(1000);
    reportRects([{ id: 'n1', x: 100, y: 40, width: 200, height: 60 }]);
    const zoom = page.getByLabelText('Zoom') as HTMLInputElement;
    expect([zoom.min, zoom.max]).toEqual(['50', '100']);
    fireEvent.change(zoom, { target: { value: '50' } });
    expect(host().style.transform).toBe('scale(0.5)');
    expect(boxes()[0]!.style.left).toBe('50px');
    fireEvent.change(zoom, { target: { value: '10' } });
    expect(host().style.transform).toBe('scale(0.5)');
    fireEvent.change(zoom, { target: { value: '75' } });
    expect(host().style.transform).toBe('scale(0.75)');
    expect(boxes()[0]!.style.left).toBe('75px');
    expect(page.getByText('75%')).toBeTruthy();
  });
});

describe('edit mode', () => {
  test('clicking an overlay box selects that node', () => {
    const store = setup();
    reportRects([
      { id: 'n1', x: 0, y: 0, width: 390, height: 844 },
      { id: 'n2', x: 10, y: 10, width: 100, height: 40 },
    ]);
    expect(boxes()).toHaveLength(2);
    fireEvent.click(boxes()[1]!);
    expect(store.getState().selection).toEqual([]); // n2 isn't in the screen's tree
  });

  test('a node in the tree is selected and its box marked', () => {
    const store = setup();
    const id = store.getState().project.screens[0]!.root.id;
    reportRects([{ id, x: 0, y: 0, width: 390, height: 844 }]);
    expect(boxes()[0]!.dataset.selected).toBe('false');
    fireEvent.click(boxes()[0]!);
    expect(store.getState().selection).toEqual([id]);
    expect(boxes()[0]!.dataset.selected).toBe('true');
  });

  test('the frame gets no pointer events', () => {
    setup();
    expect(frame().style.pointerEvents).toBe('none');
  });

  test('the wheel over the overlay posts scrollBy to the frame', () => {
    setup();
    const post = startFrame();
    const overlay = page.getByTestId('canvas-overlay');
    const event = fireEvent.wheel(overlay, { deltaX: 5, deltaY: 120 });
    expect(post).toHaveBeenLastCalledWith({ type: 'scrollBy', protocol: 1, dx: 5, dy: 120 }, '*');
    expect(event).toBe(false); // the canvas behind it doesn't scroll as well
  });

  test('the wheel is scaled to the frame: at 50% a turn scrolls twice as far', () => {
    setup();
    const post = startFrame();
    fireEvent.change(page.getByLabelText('Zoom'), { target: { value: '50' } });
    fireEvent.wheel(page.getByTestId('canvas-overlay'), { deltaY: 30 });
    expect(post).toHaveBeenLastCalledWith({ type: 'scrollBy', protocol: 1, dx: 0, dy: 60 }, '*');
  });

  test('renders in edit mode', () => {
    setup();
    const post = startFrame();
    const render = post.mock.calls.map((c) => c[0] as { type: string; mode?: string });
    expect(render.find((m) => m.type === 'render')?.mode).toBe('edit');
  });
});

describe('clean preview', () => {
  test('hides the overlay, renders clean and passes every pointer event to the frame', () => {
    setup();
    const post = startFrame();
    reportRects([{ id: 'n1', x: 0, y: 0, width: 100, height: 100 }]);
    expect(boxes()).toHaveLength(1);
    const toggle = page.getByRole('button', { name: 'Clean preview' });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(page.queryByTestId('canvas-overlay')).toBeNull();
    expect(boxes()).toHaveLength(0);
    expect(frame().style.pointerEvents).toBe('auto');
    const modes = post.mock.calls
      .map((c) => c[0] as { type: string; mode?: string })
      .filter((m) => m.type === 'render')
      .map((m) => m.mode);
    expect(modes.at(-1)).toBe('clean');
  });

  test('turning it off brings the overlay and the edit render back', () => {
    setup();
    const post = startFrame();
    const toggle = page.getByRole('button', { name: 'Clean preview' });
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    expect(page.getByTestId('canvas-overlay')).toBeTruthy();
    expect(frame().style.pointerEvents).toBe('none');
    const modes = post.mock.calls
      .map((c) => c[0] as { type: string; mode?: string })
      .filter((m) => m.type === 'render')
      .map((m) => m.mode);
    expect(modes.at(-1)).toBe('edit');
  });
});
