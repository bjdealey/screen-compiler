// @vitest-environment jsdom
import * as Sentry from '@sentry/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PREVIEW_PROTOCOL, type PreviewToEditor, type Screen } from '@screen-compiler/shared';
import {
  RESET_MESSAGE,
  createFrameController,
  type FrameController,
  type FrameControllerOptions,
  type LoadPayload,
} from './frameController.ts';

vi.mock('@sentry/react', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

const payload: LoadPayload = {
  modules: [{ path: 'src/A.tsx', code: 'exports.A = () => null;', imports: {} }],
  styles: [],
  globalStyles: ['src/app.css'],
  assets: { 'src/a.svg': 'data:image/svg+xml;base64,AAAA' },
  components: [{ ref: { file: 'src/A.tsx', exportName: 'A' }, name: 'A', unresolvedImports: [] }],
  tailwind: true,
};

const screen = (name = 'Home'): Screen => ({
  id: 's1',
  name,
  frame: { width: 390, height: 844 },
  root: {
    type: 'group',
    id: 'g1',
    direction: 'column',
    gap: 0,
    padding: 0,
    align: 'stretch',
    justify: 'start',
    wrap: false,
    grow: false,
    children: [],
  },
});

const ready: PreviewToEditor = { type: 'ready', protocol: PREVIEW_PROTOCOL };

let container: HTMLElement;
let controller: FrameController;
let spies: Map<HTMLIFrameElement, ReturnType<typeof vi.fn>>;

function setup(options: Partial<FrameControllerOptions> = {}) {
  controller = createFrameController({ container, ...options });
}

function frames(): HTMLIFrameElement[] {
  return [...container.querySelectorAll('iframe')];
}

function current(): HTMLIFrameElement {
  const all = frames();
  expect(all).toHaveLength(1);
  const frame = all[0] as HTMLIFrameElement;
  posts(frame); // listen before the frame is told anything
  return frame;
}

/** Records what is posted to the frame's window. */
function posts(frame: HTMLIFrameElement) {
  let spy = spies.get(frame);
  if (!spy) {
    spy = vi.fn();
    spies.set(frame, spy);
    vi.spyOn(frame.contentWindow as Window, 'postMessage').mockImplementation(spy as never);
  }
  return spy;
}

/** A page that has finished loading and says it's ready, in the order Chromium delivers them. */
function start(frame: HTMLIFrameElement) {
  frame.dispatchEvent(new Event('load'));
  say(frame, ready);
}

function sentTypes(frame: HTMLIFrameElement): string[] {
  return posts(frame).mock.calls.map((c) => (c[0] as { type: string }).type);
}

/** What the frame would send: a message event from its window, with the opaque origin. */
function say(frame: HTMLIFrameElement, data: unknown, init: { origin?: string } = {}) {
  window.dispatchEvent(
    new MessageEvent('message', {
      data,
      origin: init.origin ?? 'null',
      source: frame.contentWindow,
    }),
  );
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  spies = new Map();
});

afterEach(() => {
  controller?.dispose();
  container.remove();
  vi.restoreAllMocks();
});

describe('the frame', () => {
  test('is sandboxed to scripts only, without allow-same-origin', () => {
    setup();
    controller.load(payload);
    const frame = current();
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('src')).toBe('/preview.html');
  });

  test('is sized to the screen frame', () => {
    setup();
    controller.render(screen(), 'edit');
    controller.load(payload);
    expect(current().style.width).toBe('390px');
    expect(current().style.height).toBe('844px');
  });

  test('is replaced by a fresh one for every analysis', () => {
    const onFrame = vi.fn();
    setup({ onFrame });
    controller.load(payload);
    const first = current();
    controller.load(payload);
    const second = current();
    expect(second).not.toBe(first);
    expect(first.isConnected).toBe(false);
    expect(onFrame).toHaveBeenCalledTimes(2);
    expect(onFrame).toHaveBeenLastCalledWith('analysis');
  });

  test('is removed by clear and dispose', () => {
    setup();
    controller.load(payload);
    controller.clear();
    expect(frames()).toHaveLength(0);
    controller.load(payload);
    controller.dispose();
    expect(frames()).toHaveLength(0);
  });
});

describe('load and render', () => {
  test('posts load after ready, with everything the frame needs', () => {
    setup();
    controller.load(payload);
    const frame = current();
    expect(sentTypes(frame)).toEqual([]);
    start(frame);
    expect(posts(frame)).toHaveBeenCalledTimes(1);
    expect(posts(frame)).toHaveBeenCalledWith(
      { type: 'load', protocol: PREVIEW_PROTOCOL, ...payload },
      '*',
    );
  });

  test('posts load only once per frame, however often it says ready', () => {
    const onReset = vi.fn();
    setup({ onReset });
    controller.load(payload);
    const frame = current();
    frame.dispatchEvent(new Event('load')); // one load event: the page itself
    say(frame, ready);
    say(frame, ready); // a page the frame navigated to, same window, says it's ready too
    expect(sentTypes(frame)).toEqual(['load']);
    expect(onReset).not.toHaveBeenCalled();
    expect(current()).toBe(frame);
  });

  test('posts the latest screen after load when it was edited before ready', () => {
    setup();
    controller.load(payload);
    const frame = current();
    controller.render(screen('One'), 'edit');
    controller.render(screen('Two'), 'clean');
    start(frame);
    expect(sentTypes(frame)).toEqual(['load', 'render']);
    expect(posts(frame).mock.calls[1]?.[0]).toMatchObject({
      type: 'render',
      mode: 'clean',
      screen: { name: 'Two' },
    });
  });

  test('posts a render for every edit, with a revision that goes up by one', () => {
    setup();
    controller.load(payload);
    const frame = current();
    start(frame);
    controller.render(screen('One'), 'edit');
    controller.render(screen('Two'), 'edit');
    controller.render(screen('Three'), 'edit');
    const revisions = posts(frame)
      .mock.calls.map((c) => c[0] as { type: string; revision?: number })
      .filter((m) => m.type === 'render')
      .map((m) => m.revision as number);
    expect(revisions).toHaveLength(3);
    expect(revisions[1]).toBe((revisions[0] as number) + 1);
    expect(revisions[2]).toBe((revisions[0] as number) + 2);
  });

  test('keeps the revision rising across frames', () => {
    setup();
    controller.load(payload);
    start(current());
    controller.render(screen(), 'edit');
    const first = (posts(current()).mock.calls.at(-1)?.[0] as { revision: number }).revision;
    controller.load(payload);
    start(current());
    const second = (posts(current()).mock.calls.at(-1)?.[0] as { revision: number }).revision;
    expect(second).toBeGreaterThan(first);
  });

  test('does not post load when the page has loaded but not said ready', () => {
    setup();
    controller.load(payload);
    controller.render(screen(), 'edit');
    const frame = current();
    frame.dispatchEvent(new Event('load'));
    expect(sentTypes(frame)).toEqual([]);
    say(frame, ready);
    expect(sentTypes(frame)).toEqual(['load', 'render']);
  });

  test('does not post an edit to a frame that is not ready', () => {
    setup();
    controller.load(payload);
    const frame = current();
    controller.render(screen(), 'edit');
    expect(sentTypes(frame)).toEqual([]);
  });
});

describe('messages from the frame', () => {
  const rendered = {
    type: 'rendered',
    protocol: PREVIEW_PROTOCOL,
    revision: 1,
    scroll: { x: 0, y: 0, width: 10, height: 10 },
    rects: [],
  };

  test('are accepted from the current frame with origin "null"', () => {
    const onRendered = vi.fn();
    setup({ onRendered });
    controller.load(payload);
    say(current(), rendered);
    expect(onRendered).toHaveBeenCalledWith(rendered);
  });

  test('are dropped when the origin is not "null"', () => {
    const onRendered = vi.fn();
    setup({ onRendered });
    controller.load(payload);
    say(current(), rendered, { origin: 'https://example.com' });
    say(current(), rendered, { origin: '' });
    expect(onRendered).not.toHaveBeenCalled();
  });

  test('are dropped when they come from another window', () => {
    const onRendered = vi.fn();
    const stranger = document.createElement('iframe');
    document.body.appendChild(stranger);
    setup({ onRendered });
    controller.load(payload);
    say(stranger, rendered);
    window.dispatchEvent(new MessageEvent('message', { data: rendered, origin: 'null' }));
    stranger.remove();
    expect(onRendered).not.toHaveBeenCalled();
  });

  test('are dropped when they have no source, even if the frame has no window either', () => {
    const onRendered = vi.fn();
    setup({ onRendered });
    controller.load(payload);
    container.remove(); // a frame outside the document has no contentWindow: null === null
    expect(frames()[0]?.contentWindow).toBeNull();
    window.dispatchEvent(new MessageEvent('message', { data: rendered, origin: 'null' }));
    expect(onRendered).not.toHaveBeenCalled();
  });

  test('from a controller with no frame are ignored without throwing', () => {
    const onRendered = vi.fn();
    const errors: unknown[] = [];
    const listen = (e: ErrorEvent) => errors.push(e.error);
    window.addEventListener('error', listen);
    setup({ onRendered });
    controller.load(payload);
    const frame = current();
    controller.clear();
    say(frame, rendered);
    say(frame, ready);
    // From a window that is not the removed frame's: it must still be dropped without a throw.
    window.dispatchEvent(
      new MessageEvent('message', { data: rendered, origin: 'null', source: window }),
    );
    window.removeEventListener('error', listen);
    expect(errors).toEqual([]);
    expect(onRendered).not.toHaveBeenCalled();
  });

  test('are dropped when they come from a frame that was replaced', () => {
    const onRendered = vi.fn();
    setup({ onRendered });
    controller.load(payload);
    const old = current();
    const oldWindow = old.contentWindow;
    controller.load(payload);
    window.dispatchEvent(
      new MessageEvent('message', { data: rendered, origin: 'null', source: oldWindow }),
    );
    expect(onRendered).not.toHaveBeenCalled();
  });

  test('are dropped when they do not parse or carry another protocol', () => {
    const onRendered = vi.fn();
    const onRenderError = vi.fn();
    setup({ onRendered, onRenderError });
    controller.load(payload);
    const frame = current();
    say(frame, { ...rendered, extra: 1 });
    say(frame, { ...rendered, protocol: 2 });
    say(frame, { type: 'renderError', protocol: 1 });
    say(frame, 'ready');
    say(frame, null);
    expect(onRendered).not.toHaveBeenCalled();
    expect(onRenderError).not.toHaveBeenCalled();
    // A bad ready does not start the frame either.
    say(frame, { type: 'ready', protocol: 2 });
    expect(sentTypes(frame)).toEqual([]);
  });

  test('stop being listened for after dispose', () => {
    setup();
    const remove = vi.spyOn(window, 'removeEventListener');
    controller.dispose();
    expect(remove).toHaveBeenCalledWith('message', expect.any(Function));
  });

  test('stop being heard after dispose', () => {
    const onRendered = vi.fn();
    setup({ onRendered });
    controller.load(payload);
    const frame = current();
    controller.dispose();
    say(frame, rendered);
    expect(onRendered).not.toHaveBeenCalled();
  });
});

describe('a frame that navigates itself', () => {
  test('is replaced on its second load, and the owner is told', () => {
    const onReset = vi.fn();
    const onFrame = vi.fn();
    setup({ onReset, onFrame });
    controller.load(payload);
    const first = current();
    first.dispatchEvent(new Event('load')); // the page itself
    say(first, ready);
    expect(onReset).not.toHaveBeenCalled();
    expect(posts(first)).toHaveBeenCalledTimes(1);

    first.dispatchEvent(new Event('load')); // it navigated
    expect(onReset).toHaveBeenCalledWith(
      'The preview was reset because a component tried to navigate away.',
    );
    expect(RESET_MESSAGE).toBe('The preview was reset because a component tried to navigate away.');
    expect(first.isConnected).toBe(false);
    expect(onFrame).toHaveBeenLastCalledWith('reset');
    const second = current();
    expect(second).not.toBe(first);
    expect(second.getAttribute('sandbox')).toBe('allow-scripts');
  });

  test('waits for the first load event when ready arrives before it', () => {
    const onReset = vi.fn();
    setup({ onReset });
    controller.load(payload);
    controller.render(screen('Latest'), 'edit');
    const first = current();
    say(first, ready); // the page said ready while it was still loading
    expect(sentTypes(first)).toEqual([]);
    first.dispatchEvent(new Event('load')); // the page finished loading
    expect(sentTypes(first)).toEqual(['load', 'render']);
    first.dispatchEvent(new Event('load')); // it navigated
    expect(onReset).toHaveBeenCalledWith(RESET_MESSAGE);
    expect(first.isConnected).toBe(false);
  });

  // jsdom can't reproduce a frame that navigates before its first load event: the controller
  // would hear one load event either way. The ready-plus-first-load gate in maybeStart is what
  // stops that case (see the test above); this one covers the usual order, ready first.
  test('posts load and render once, then resets on the second load, when ready came first', () => {
    const onReset = vi.fn();
    setup({ onReset });
    controller.load(payload);
    controller.render(screen(), 'edit');
    const first = current();
    say(first, ready);
    first.dispatchEvent(new Event('load'));
    first.dispatchEvent(new Event('load'));
    expect(sentTypes(first)).toEqual(['load', 'render']);
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  test('stops getting messages, and ignores what it says', () => {
    const onRendered = vi.fn();
    setup({ onRendered });
    controller.load(payload);
    const first = current();
    first.dispatchEvent(new Event('load'));
    say(first, ready);
    first.dispatchEvent(new Event('load'));
    controller.render(screen(), 'edit');
    expect(posts(first)).toHaveBeenCalledTimes(1); // only the load
    say(first, {
      type: 'rendered',
      protocol: 1,
      revision: 1,
      scroll: { x: 0, y: 0, width: 1, height: 1 },
      rects: [],
    });
    expect(onRendered).not.toHaveBeenCalled();
  });

  test('gets the same analysis and the latest screen in its replacement', () => {
    setup();
    controller.load(payload);
    const first = current();
    controller.render(screen('Latest'), 'edit');
    first.dispatchEvent(new Event('load'));
    say(first, ready);
    first.dispatchEvent(new Event('load'));
    const second = current();
    start(second);
    expect(posts(second).mock.calls.map((c) => (c[0] as { type: string }).type)).toEqual([
      'load',
      'render',
    ]);
    expect(posts(second).mock.calls[0]?.[0]).toMatchObject({ globalStyles: ['src/app.css'] });
    expect(posts(second).mock.calls[1]?.[0]).toMatchObject({ screen: { name: 'Latest' } });
  });

  test('is not replaced again when its replacement navigates after its automatic render', () => {
    const onReset = vi.fn();
    setup({ onReset });
    controller.load(payload);
    controller.render(screen(), 'edit');
    const first = current();
    first.dispatchEvent(new Event('load'));
    say(first, ready);
    first.dispatchEvent(new Event('load')); // navigated: replaced
    const second = current();
    start(second);
    expect(sentTypes(second)).toEqual(['load', 'render']);
    second.dispatchEvent(new Event('load')); // navigated again, with nothing edited
    expect(frames()).toHaveLength(0);
    expect(onReset).toHaveBeenCalledTimes(2);
    expect(onReset).toHaveBeenLastCalledWith(RESET_MESSAGE);
  });

  test('is tried again after an edit, and once more after a new analysis', () => {
    setup();
    controller.load(payload);
    controller.render(screen(), 'edit');
    const first = current();
    first.dispatchEvent(new Event('load'));
    first.dispatchEvent(new Event('load'));
    current().dispatchEvent(new Event('load'));
    current().dispatchEvent(new Event('load'));
    expect(frames()).toHaveLength(0);

    controller.render(screen('Edited'), 'edit'); // the owner edited
    const third = current();
    third.dispatchEvent(new Event('load'));
    third.dispatchEvent(new Event('load'));
    expect(frames()).toHaveLength(0); // gave up again without a loop

    controller.load(payload); // a new analysis starts afresh
    const fresh = current();
    fresh.dispatchEvent(new Event('load'));
    fresh.dispatchEvent(new Event('load'));
    expect(current()).not.toBe(fresh); // replaced once more
  });

  test('is tried again after an edit when it had been replaced once', () => {
    const onReset = vi.fn();
    setup({ onReset });
    controller.load(payload);
    controller.render(screen(), 'edit');
    const first = current();
    first.dispatchEvent(new Event('load'));
    first.dispatchEvent(new Event('load')); // replaced
    const second = current();
    second.dispatchEvent(new Event('load'));
    controller.render(screen('Edited'), 'edit'); // the owner edited: a new chance
    second.dispatchEvent(new Event('load')); // navigated
    expect(frames()).toHaveLength(1);
    expect(current()).not.toBe(second);
    expect(onReset).toHaveBeenCalledTimes(2);
  });

  test('is not made again by an edit after clear or dispose, even when it had given up', () => {
    setup();
    const giveUp = () => {
      controller.load(payload);
      controller.render(screen(), 'edit');
      current().dispatchEvent(new Event('load'));
      current().dispatchEvent(new Event('load'));
      current().dispatchEvent(new Event('load'));
      current().dispatchEvent(new Event('load'));
      expect(frames()).toHaveLength(0);
    };
    giveUp();
    controller.clear();
    controller.render(screen('Edited'), 'edit');
    expect(frames()).toHaveLength(0);
    giveUp();
    controller.dispose();
    controller.render(screen('Edited'), 'edit');
    expect(frames()).toHaveLength(0);
  });

  test('forgets the screen on clearScreen, so a later frame gets load and no render', () => {
    setup();
    controller.load(payload);
    controller.render(screen(), 'edit');
    controller.clearScreen();
    controller.load(payload);
    const frame = current();
    start(frame);
    expect(sentTypes(frame)).toEqual(['load']);
  });

  test('is not counted from the load events of an earlier frame', () => {
    const onReset = vi.fn();
    setup({ onReset });
    controller.load(payload);
    const first = current();
    first.dispatchEvent(new Event('load'));
    controller.load(payload);
    const second = current();
    second.dispatchEvent(new Event('load'));
    first.dispatchEvent(new Event('load')); // removed: nothing happens
    expect(onReset).not.toHaveBeenCalled();
    expect(current()).toBe(second);
  });
});

describe('renders', () => {
  test('are reported as they are posted, with their revision', () => {
    const onRender = vi.fn();
    setup({ onRender });
    controller.load(payload);
    const frame = current();
    controller.render(screen(), 'edit');
    expect(onRender).not.toHaveBeenCalled(); // not ready yet
    start(frame);
    controller.render(screen('Two'), 'edit');
    expect(onRender).toHaveBeenCalledTimes(2);
    const revisions = onRender.mock.calls.map((c) => c[0] as number) as [number, number];
    expect(revisions[1]).toBe(revisions[0] + 1);
  });
});

describe('scrolling and the pointer', () => {
  test('scrollBy posts to a loaded frame and to no other', () => {
    setup();
    controller.load(payload);
    const frame = current();
    controller.scrollBy(1, 2);
    expect(sentTypes(frame)).toEqual([]);
    controller.render(screen(), 'edit');
    start(frame);
    controller.scrollBy(3, 40);
    expect(posts(frame)).toHaveBeenLastCalledWith(
      { type: 'scrollBy', protocol: PREVIEW_PROTOCOL, dx: 3, dy: 40 },
      '*',
    );
  });

  test('setInteractive turns pointer events off for this frame and the next', () => {
    setup();
    controller.load(payload);
    expect(current().style.pointerEvents).toBe('auto');
    controller.setInteractive(false);
    expect(current().style.pointerEvents).toBe('none');
    controller.load(payload);
    expect(current().style.pointerEvents).toBe('none');
    controller.setInteractive(true);
    expect(current().style.pointerEvents).toBe('auto');
  });
});

describe("errors from the owner's components", () => {
  test('go to the owner and never to Sentry', () => {
    const capture = vi.mocked(Sentry.captureException);
    const captureMessage = vi.mocked(Sentry.captureMessage);
    const onRenderError = vi.fn();
    const onLoadError = vi.fn();
    setup({ onRenderError, onLoadError });
    controller.load(payload);
    const frame = current();
    say(frame, { type: 'renderError', protocol: 1, nodeId: 'n1', message: 'boom' });
    say(frame, { type: 'loadError', protocol: 1, path: 'src/A.tsx', message: 'bad' });
    expect(onRenderError).toHaveBeenCalledWith('n1', 'boom');
    expect(onLoadError).toHaveBeenCalledWith('src/A.tsx', 'bad');
    expect(capture).not.toHaveBeenCalled();
    expect(captureMessage).not.toHaveBeenCalled();
  });

  test("don't count as a preview package failing", () => {
    const onPackageFailure = vi.fn();
    setup({ onPackageFailure });
    controller.load(payload);
    const frame = current();
    say(frame, { type: 'loadError', protocol: 1, path: 'src/A.tsx', message: 'bad' });
    say(frame, { type: 'loadError', protocol: 1, path: 'tailwindcss', message: 'offline' });
    say(frame, { type: 'renderError', protocol: 1, nodeId: 'n1', message: 'clsx' });
    expect(onPackageFailure).not.toHaveBeenCalled();
  });
});

describe('a preview package that fails to load', () => {
  test('is passed on by name, once per frame, and never with its message', () => {
    const onPackageFailure = vi.fn();
    const onLoadError = vi.fn();
    setup({ onPackageFailure, onLoadError });
    controller.load(payload);
    const frame = current();
    const message = "The package 'clsx' couldn't be loaded: offline";
    say(frame, { type: 'loadError', protocol: 1, path: 'clsx', message });
    say(frame, { type: 'loadError', protocol: 1, path: 'clsx', message });
    expect(onPackageFailure.mock.calls).toEqual([['clsx']]);
    // The owner still sees it on the canvas, each time it's said.
    expect(onLoadError).toHaveBeenCalledTimes(2);
    expect(onLoadError).toHaveBeenCalledWith('clsx', message);
    // This file never reports to Sentry itself: the editor decides what goes there.
    expect(vi.mocked(Sentry.captureException)).not.toHaveBeenCalled();
    expect(vi.mocked(Sentry.captureMessage)).not.toHaveBeenCalled();
  });

  test('is passed on again by the frame of the next analysis', () => {
    const onPackageFailure = vi.fn();
    setup({ onPackageFailure });
    controller.load(payload);
    say(current(), { type: 'loadError', protocol: 1, path: '@base-ui/react/button', message: 'x' });
    controller.load(payload);
    say(current(), { type: 'loadError', protocol: 1, path: '@base-ui/react/button', message: 'x' });
    expect(onPackageFailure.mock.calls).toEqual([
      ['@base-ui/react/button'],
      ['@base-ui/react/button'],
    ]);
  });
});
