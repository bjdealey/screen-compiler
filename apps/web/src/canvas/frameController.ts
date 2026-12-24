import {
  PREVIEW_PROTOCOL,
  isPreviewPackage,
  parsePreviewToEditor,
  type PreviewPackage,
  type EditorToPreview,
  type PreviewToEditor,
  type Screen,
} from '@screen-compiler/shared';

// Owns the iframe that runs the owner's components. That code is untrusted: the sandbox
// attribute is what contains it, and everything it says is checked before it's believed.
// This file must never import Sentry: what uploaded code reports stays in the browser.

export type LoadPayload = Omit<Extract<EditorToPreview, { type: 'load' }>, 'type' | 'protocol'>;
export type ScreenMode = Extract<EditorToPreview, { type: 'render' }>['mode'];

export const PREVIEW_URL = '/preview.html';

/** Shown to the owner when a frame navigated itself and was replaced. */
export const RESET_MESSAGE = 'The preview was reset because a component tried to navigate away.';

export interface FrameControllerOptions {
  /** Where the iframe goes. */
  container: HTMLElement;
  /** Where `message` events arrive. Defaults to the container's window. */
  win?: Window;
  /** Called for each new frame: 'analysis' for a fresh analysis, 'reset' after a navigation. */
  onFrame?: (reason: 'analysis' | 'reset') => void;
  /** The frame navigated itself and was replaced. */
  onReset?: (message: string) => void;
  onRenderError?: (nodeId: string, message: string) => void;
  onLoadError?: (path: string, message: string) => void;
  /**
   * One of the preview's own packages couldn't be fetched (a `loadError` whose path is its
   * specifier). Once per frame and package, with the name only: the message came from the frame.
   */
  onPackageFailure?: (name: PreviewPackage) => void;
  /** A render was posted to the frame; errors from earlier renders no longer apply. */
  onRender?: (revision: number) => void;
  onRendered?: (message: Extract<PreviewToEditor, { type: 'rendered' }>) => void;
}

export interface FrameController {
  /** A new analysis: the old frame is removed and a fresh one made, which gets `payload`. */
  load(payload: LoadPayload): void;
  /** Posts the screen to the frame once it has loaded, and again for any frame made later. */
  render(screen: Screen, mode: ScreenMode): void;
  /** Tells the frame to scroll by this much. Posts nothing until the frame has loaded. */
  scrollBy(dx: number, dy: number): void;
  /**
   * Whether the pointer reaches the frame: false while the editor's overlay sits over it. Applies
   * to the current frame and to every one made later; true to begin with.
   */
  setInteractive(interactive: boolean): void;
  /** Forgets the screen: later frames get `load` but no `render`. Posts nothing. */
  clearScreen(): void;
  /** Removes the frame and forgets the analysis. */
  clear(): void;
  /** Removes the frame and stops listening. */
  dispose(): void;
}

interface Frame {
  element: HTMLIFrameElement;
  loadEvents: number;
  /** The frame said it's ready. */
  readySeen: boolean;
  /** `load` was posted: the frame is ready and its first load event has fired. */
  loaded: boolean;
  /** The packages this frame said it couldn't fetch, so each is passed on once. */
  failedPackages: Set<PreviewPackage>;
}

export function createFrameController(options: FrameControllerOptions): FrameController {
  const { container } = options;
  const win = options.win ?? container.ownerDocument.defaultView ?? window;

  let frame: Frame | null = null;
  let payload: LoadPayload | null = null;
  let latest: { screen: Screen; mode: ScreenMode } | null = null;
  let revision = 0;
  let interactive = true;
  // Set when a frame was replaced after navigating, until the owner next edits or a new analysis
  // arrives. If the replacement navigates too, it isn't replaced again, or a component that
  // navigates on mount would reload the preview forever.
  let replaced = false;
  // The frame was removed because its replacement navigated as well.
  let stopped = false;

  function post(target: Frame, message: EditorToPreview): void {
    target.element.contentWindow?.postMessage(message, '*');
  }

  function removeFrame(): void {
    if (frame === null) return;
    frame.element.remove();
    frame = null;
  }

  function size(): void {
    if (frame === null || latest === null) return;
    frame.element.style.width = `${latest.screen.frame.width}px`;
    frame.element.style.height = `${latest.screen.frame.height}px`;
  }

  function create(reason: 'analysis' | 'reset'): void {
    removeFrame();
    const element = container.ownerDocument.createElement('iframe');
    const created: Frame = {
      element,
      loadEvents: 0,
      readySeen: false,
      loaded: false,
      failedPackages: new Set(),
    };
    element.setAttribute('sandbox', 'allow-scripts'); // never allow-same-origin
    element.setAttribute('title', 'Screen preview');
    element.style.border = '0';
    element.style.pointerEvents = interactive ? 'auto' : 'none';
    element.addEventListener('load', () => {
      if (frame !== created) return;
      created.loadEvents += 1;
      // One load is the page. A second one means the frame navigated itself.
      if (created.loadEvents > 1) {
        if (replaced) stop();
        else reset();
        return;
      }
      maybeStart(created);
    });
    element.setAttribute('src', PREVIEW_URL);
    frame = created;
    size();
    container.appendChild(element);
    options.onFrame?.(reason);
  }

  function reset(): void {
    replaced = true;
    create('reset');
    options.onReset?.(RESET_MESSAGE);
  }

  function stop(): void {
    stopped = true;
    removeFrame();
    options.onReset?.(RESET_MESSAGE);
  }

  function postRender(target: Frame): void {
    if (latest === null) return;
    revision += 1;
    options.onRender?.(revision);
    post(target, {
      type: 'render',
      protocol: PREVIEW_PROTOCOL,
      revision,
      screen: latest.screen,
      mode: latest.mode,
    });
  }

  // Nothing is posted until the page's own load event has fired as well as its `ready`. The
  // page can say `ready` while it is still loading, and if the owner's code navigates before that
  // first load event, the frame fires only one load and the navigation would go unnoticed.
  function maybeStart(target: Frame): void {
    if (target.loadEvents !== 1 || !target.readySeen || target.loaded || payload === null) return;
    target.loaded = true;
    post(target, { type: 'load', protocol: PREVIEW_PROTOCOL, ...payload });
    postRender(target);
  }

  function onMessage(event: MessageEvent): void {
    const current = frame;
    if (current === null) return;
    if (event.source === null || event.source !== current.element.contentWindow) return;
    if (event.origin !== 'null') return;
    const message = parsePreviewToEditor(event.data);
    if (message === null) return;

    switch (message.type) {
      case 'ready':
        current.readySeen = true;
        maybeStart(current);
        return;
      case 'rendered':
        options.onRendered?.(message);
        return;
      case 'renderError':
        options.onRenderError?.(message.nodeId, message.message);
        return;
      case 'loadError':
        if (isPreviewPackage(message.path) && !current.failedPackages.has(message.path)) {
          current.failedPackages.add(message.path);
          options.onPackageFailure?.(message.path);
        }
        options.onLoadError?.(message.path, message.message);
        return;
    }
  }

  win.addEventListener('message', onMessage);

  return {
    load(next) {
      payload = next;
      replaced = false;
      stopped = false;
      create('analysis');
    },
    render(screen, mode) {
      latest = { screen, mode };
      replaced = false;
      if (stopped && payload !== null) {
        // An edit may have removed what navigated: try once more, and give up again if it does.
        stopped = false;
        replaced = true;
        create('reset');
        return;
      }
      size();
      if (frame !== null && frame.loaded) postRender(frame);
    },
    scrollBy(dx, dy) {
      if (frame === null || !frame.loaded) return;
      post(frame, { type: 'scrollBy', protocol: PREVIEW_PROTOCOL, dx, dy });
    },
    setInteractive(next) {
      interactive = next;
      if (frame !== null) frame.element.style.pointerEvents = next ? 'auto' : 'none';
    },
    clearScreen() {
      latest = null;
    },
    clear() {
      payload = null;
      replaced = false;
      stopped = false;
      removeFrame();
    },
    dispose() {
      win.removeEventListener('message', onMessage);
      payload = null;
      stopped = false;
      removeFrame();
    },
  };
}
