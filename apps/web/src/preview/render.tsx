import {
  groupStyle,
  growWrapperStyle,
  PREVIEW_PROTOCOL,
  propToLiteral,
  type EditorToPreview,
  type GroupNode,
  type InstanceNode,
  type LayoutNode,
  type NodeId,
  type PreviewToEditor,
} from '@screen-compiler/shared';
import { Component, createElement, Fragment, type ElementType, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { messageOf } from './errors.ts';
import { createMessageHandler, type Loader } from './loader.ts';
import type { StyleStarter } from './styles.ts';
import { measureNodes, observedElements } from './measure.ts';

// Renders a screen's layout tree in the preview frame and reports where its nodes ended up. It
// runs the owner's components, which is untrusted code: each instance sits in an error boundary.

export type RenderMessage = Extract<EditorToPreview, { type: 'render' }>;
type RenderedMessage = Extract<PreviewToEditor, { type: 'rendered' }>;

interface Context {
  loader: Loader;
  mode: RenderMessage['mode'];
  revision: number;
  onError(nodeId: NodeId, message: string): void;
}

const errorBoxStyle = {
  padding: 8,
  border: '1px solid #b91c1c',
  background: '#fef2f2',
  color: '#7f1d1d',
  font: '12px/1.4 system-ui, sans-serif',
} as const;

function ErrorBox({ message }: { message: string }): ReactNode {
  return (
    <div role="alert" data-render-error="" style={errorBoxStyle}>
      {message}
    </div>
  );
}

function MissingComponent({ node }: { node: InstanceNode }): ReactNode {
  const { file, exportName } = node.component;
  return (
    <div data-missing-component="" style={{ ...errorBoxStyle, borderStyle: 'dashed' }}>
      Missing component: {exportName} from {file} isn't in the analysis.
    </div>
  );
}

/** Fails like a component that throws: a component that couldn't be loaded shows the same box. */
function Failed({ message }: { message: string }): ReactNode {
  throw new Error(message);
}

interface BoundaryProps {
  nodeId: NodeId;
  revision: number;
  onError(nodeId: NodeId, message: string): void;
  children: ReactNode;
}

interface BoundaryState {
  message: string | null;
  revision: number;
}

/** Catches what one instance throws, so the rest of the screen keeps rendering. */
class InstanceBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { message: null, revision: this.props.revision };

  static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
    return { message: messageOf(error) };
  }

  // Every render message tries the instance again: its props may be the fix.
  static getDerivedStateFromProps(
    props: BoundaryProps,
    state: BoundaryState,
  ): Partial<BoundaryState> | null {
    return props.revision === state.revision ? null : { message: null, revision: props.revision };
  }

  override componentDidCatch(error: unknown): void {
    this.props.onError(this.props.nodeId, messageOf(error));
  }

  override render(): ReactNode {
    return this.state.message === null ? (
      this.props.children
    ) : (
      <ErrorBox message={this.state.message} />
    );
  }
}

function childNodes(nodes: LayoutNode[], context: Context): ReactNode[] {
  return nodes.map((child) => nodeElement(child, context));
}

function groupElement(node: GroupNode, context: Context): ReactNode {
  const marker = context.mode === 'edit' ? { 'data-node-id': node.id } : {};
  return (
    <div key={node.id} style={groupStyle(node)} {...marker}>
      {childNodes(node.children, context)}
    </div>
  );
}

function instanceElement(node: InstanceNode, context: Context): ReactNode {
  let inner: ReactNode;
  if (!context.loader.has(node.component)) {
    inner = <MissingComponent node={node} />;
  } else {
    const loaded = context.loader.component(node.component);
    let content: ReactNode;
    if (loaded.kind === 'error') {
      content = <Failed message={loaded.message} />;
    } else {
      const props = Object.fromEntries(
        Object.entries(node.props).map(([name, value]) => [name, propToLiteral(value)]),
      );
      const { children } = node;
      const kids = Array.isArray(children) ? childNodes(children, context) : [children];
      content = createElement(
        loaded.component as ElementType,
        props,
        ...(children === null ? [] : kids),
      );
    }
    inner = (
      <InstanceBoundary nodeId={node.id} revision={context.revision} onError={context.onError}>
        {content}
      </InstanceBoundary>
    );
  }
  if (node.grow) inner = <div style={growWrapperStyle}>{inner}</div>;
  // Clean mode renders what the export renders, so there is no wrapper to add.
  if (context.mode === 'clean') return <Fragment key={node.id}>{inner}</Fragment>;
  return (
    <span key={node.id} data-node-id={node.id} style={{ display: 'contents' }}>
      {inner}
    </span>
  );
}

function nodeElement(node: LayoutNode, context: Context): ReactNode {
  return node.type === 'group' ? groupElement(node, context) : instanceElement(node, context);
}

/**
 * The element a `render` message draws, without a root to draw it into, so a test can serialize
 * it. `onError` hears each instance that throws.
 */
export function screenElement(
  message: RenderMessage,
  loader: Loader,
  onError: (nodeId: NodeId, message: string) => void = () => {},
): ReactNode {
  const { mode, revision } = message;
  return nodeElement(message.screen.root, { loader, mode, revision, onError });
}

/** The parts of `window` the renderer uses, so a test can stand in for it. */
export interface RenderView {
  readonly scrollX: number;
  readonly scrollY: number;
  readonly document: {
    readonly documentElement: { readonly scrollWidth: number; readonly scrollHeight: number };
  };
  scrollBy(options: { left: number; top: number }): void;
  addEventListener(type: 'scroll', listener: () => void): void;
  removeEventListener(type: 'scroll', listener: () => void): void;
}

export interface RendererOptions {
  container: HTMLElement;
  view: RenderView;
  loader: Loader;
  post(message: PreviewToEditor): void;
  ResizeObserver?: typeof ResizeObserver;
}

export interface Renderer {
  render(message: RenderMessage): void;
  dispose(): void;
}

/**
 * Renders each `render` message into `container`, then posts `rendered`: after the commit, after
 * every scroll, and after a node's box changes size. A component that throws is reported with
 * `renderError` and shows an error box in its place.
 */
export function createRenderer(options: RendererOptions): Renderer {
  const { container, view, loader, post } = options;
  const Observer = options.ResizeObserver ?? globalThis.ResizeObserver;
  const root = createRoot(container, {
    // Reported through the boundary's `renderError`, so React's own report is a duplicate.
    onCaughtError: () => {},
  });
  let revision: number | null = null;
  let mode: RenderMessage['mode'] = 'edit';
  let lastKey = '';

  function report(always: boolean): void {
    if (revision === null) return;
    const { scrollWidth, scrollHeight } = view.document.documentElement;
    const message: RenderedMessage = {
      type: 'rendered',
      protocol: PREVIEW_PROTOCOL,
      revision,
      scroll: { x: view.scrollX, y: view.scrollY, width: scrollWidth, height: scrollHeight },
      rects: mode === 'edit' ? measureNodes(container) : [],
    };
    // A scroll or resize that changes nothing isn't worth a message.
    const key = JSON.stringify(message);
    if (!always && key === lastKey) return;
    lastKey = key;
    post(message);
  }

  const observer = new Observer(() => report(false));
  const onScroll = (): void => report(false);
  view.addEventListener('scroll', onScroll);

  return {
    render(message) {
      revision = message.revision;
      mode = message.mode;
      const onError = (nodeId: NodeId, text: string): void =>
        post({ type: 'renderError', protocol: PREVIEW_PROTOCOL, nodeId, message: text });
      flushSync(() => root.render(screenElement(message, loader, onError)));
      observer.disconnect();
      observer.observe(container);
      if (mode === 'edit')
        for (const element of observedElements(container)) observer.observe(element);
      report(true);
    },
    dispose() {
      view.removeEventListener('scroll', onScroll);
      observer.disconnect();
      root.unmount();
    },
  };
}

export interface RuntimeOptions {
  container: HTMLElement;
  view: RenderView;
  post(message: PreviewToEditor): void;
  ResizeObserver?: typeof ResizeObserver;
  /** Applies the owner's CSS when a `load` arrives. */
  startStyles?: StyleStarter;
}

/**
 * What the frame does with each message from the editor: `load` builds the loader, `render`
 * draws (the latest one waits for the load if it comes first), `scrollBy` scrolls the frame.
 */
export function createPreviewRuntime(options: RuntimeOptions): (message: EditorToPreview) => void {
  const { container, view, post } = options;
  let renderer: Renderer | null = null;
  let waiting: RenderMessage | null = null;
  const onLoad = createMessageHandler(
    { post },
    (loader) => {
      renderer = createRenderer({
        container,
        view,
        loader,
        post,
        ResizeObserver: options.ResizeObserver,
      });
      if (waiting !== null) renderer.render(waiting);
      waiting = null;
    },
    options.startStyles,
  );
  return (message) => {
    switch (message.type) {
      case 'load':
        onLoad(message);
        return;
      case 'render':
        if (renderer === null) waiting = message;
        else renderer.render(message);
        return;
      case 'scrollBy':
        view.scrollBy({ left: message.dx, top: message.dy });
        return;
    }
  };
}
