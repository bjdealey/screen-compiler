import {
  PREVIEW_PROTOCOL,
  parsePreviewToEditor,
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
  onRendered?: (message: Extract<PreviewToEditor, { type: 'rendered' }>) => void;
}

export interface FrameController {
  /** A new analysis: the old frame is removed and a fresh one made, which gets `payload`. */
  load(payload: LoadPayload): void;
  /** Posts the screen to the frame once it has loaded, and again for any frame made later. */
  render(screen: Screen, mode: ScreenMode): void;
  /** Removes the frame and forgets the analysis. */
  clear(): void;
  /** Removes the frame and stops listening. */
  dispose(): void;
}

interface Frame {
  element: HTMLIFrameElement;
  loadEvents: number;
  /** The frame said it's ready, so `load` was posted. */
  loaded: boolean;
}

export function createFrameController(options: FrameControllerOptions): FrameController {
  const { container } = options;
  const win = options.win ?? container.ownerDocument.defaultView ?? window;

  let frame: Frame | null = null;
  let payload: LoadPayload | null = null;
  let latest: { screen: Screen; mode: ScreenMode } | null = null;
  let revision = 0;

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
    const created: Frame = { element, loadEvents: 0, loaded: false };
    element.setAttribute('sandbox', 'allow-scripts'); // never allow-same-origin
    element.setAttribute('title', 'Screen preview');
    element.style.border = '0';
    element.addEventListener('load', () => {
      if (frame !== created) return;
      created.loadEvents += 1;
      // One load is the page. A second one means the frame navigated itself.
      if (created.loadEvents > 1) reset();
    });
    element.setAttribute('src', PREVIEW_URL);
    frame = created;
    size();
    container.appendChild(element);
    options.onFrame?.(reason);
  }

  function reset(): void {
    create('reset');
    options.onReset?.(RESET_MESSAGE);
  }

  function postRender(target: Frame): void {
    if (latest === null) return;
    revision += 1;
    post(target, {
      type: 'render',
      protocol: PREVIEW_PROTOCOL,
      revision,
      screen: latest.screen,
      mode: latest.mode,
    });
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
        if (current.loaded || payload === null) return;
        current.loaded = true;
        post(current, { type: 'load', protocol: PREVIEW_PROTOCOL, ...payload });
        postRender(current);
        return;
      case 'rendered':
        options.onRendered?.(message);
        return;
      case 'renderError':
        options.onRenderError?.(message.nodeId, message.message);
        return;
      case 'loadError':
        options.onLoadError?.(message.path, message.message);
        return;
    }
  }

  win.addEventListener('message', onMessage);

  return {
    load(next) {
      payload = next;
      create('analysis');
    },
    render(screen, mode) {
      latest = { screen, mode };
      size();
      if (frame !== null && frame.loaded) postRender(frame);
    },
    clear() {
      payload = null;
      removeFrame();
    },
    dispose() {
      win.removeEventListener('message', onMessage);
      payload = null;
      removeFrame();
    },
  };
}
