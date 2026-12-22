import {
  parseEditorToPreview,
  PREVIEW_PROTOCOL,
  type EditorToPreview,
  type PreviewToEditor,
} from '@screen-compiler/shared';
import { createPreviewRuntime } from './render.tsx';
import { createStyleStarter } from './styles.ts';

// This is the entry of /preview.html, the sandboxed frame that runs the owner's components.
// It must never import Sentry: errors from uploaded code stay in the browser.

/** The parts of `window` the runtime uses, so a test can stand in for it. */
export interface PreviewWindow {
  parent: { postMessage(message: unknown, targetOrigin: string): void };
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

/**
 * Starts the runtime: tells the parent it's ready, then passes on each message that comes from
 * the parent, parses and carries this protocol. Everything else is ignored. Returns a function
 * that stops listening.
 */
export function startPreview(
  win: PreviewWindow,
  onMessage: (message: EditorToPreview) => void = () => {},
): () => void {
  const listener = (event: MessageEvent): void => {
    if (event.source !== win.parent) return;
    const message = parseEditorToPreview(event.data);
    if (message === null || message.protocol !== PREVIEW_PROTOCOL) return;
    onMessage(message);
  };
  win.addEventListener('message', listener);
  const ready: PreviewToEditor = { type: 'ready', protocol: PREVIEW_PROTOCOL };
  // The editor's origin can't be named from an opaque-origin frame, so the target is "*".
  win.parent.postMessage(ready, '*');
  return () => win.removeEventListener('message', listener);
}

// In a frame, `parent` is the editor. Opened on its own, `parent` is the window itself and there
// is nobody to talk to.
if (typeof window !== 'undefined' && window.parent !== window) {
  const parent = window.parent;
  const post = (message: PreviewToEditor): void => parent.postMessage(message, '*');
  const container = document.getElementById('root');
  if (container !== null) {
    const startStyles = createStyleStarter(document, {
      onTailwindError: (message) =>
        post({ type: 'loadError', protocol: PREVIEW_PROTOCOL, path: 'tailwindcss', message }),
      onStyleError: (path, message) =>
        post({ type: 'loadError', protocol: PREVIEW_PROTOCOL, path, message }),
    });
    startPreview(window, createPreviewRuntime({ container, view: window, post, startStyles }));
  }
}
