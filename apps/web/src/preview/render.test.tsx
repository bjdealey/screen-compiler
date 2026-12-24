// @vitest-environment jsdom
import type {
  CompiledModule,
  EditorToPreview,
  GroupNode,
  InstanceNode,
  LayoutNode,
  PreviewToEditor,
  PropValue,
  Screen,
} from '@screen-compiler/shared';
import { groupStyle, growWrapperStyle } from '@screen-compiler/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLoader, type LoadMessage } from './loader.ts';
import { measureNodes } from './measure.ts';
import { createPreviewRuntime, createRenderer, type RenderView } from './render.tsx';

const ref = (file: string, exportName = 'default') => ({ file, exportName });

const mod = (path: string, code: string): CompiledModule => ({
  path,
  code,
  imports: { react: { kind: 'react', module: 'react' } },
});

function loadMessage(overrides: Partial<LoadMessage> = {}): LoadMessage {
  return {
    type: 'load',
    protocol: 1,
    modules: [],
    styles: [],
    globalStyles: [],
    assets: {},
    components: [],
    tailwind: false,
    ...overrides,
  };
}

/** A component file: `code` is the body of a module, which sets `exports.default`. */
const component = (file: string, name: string, code: string) => ({
  module: mod(file, code),
  spec: { ref: ref(file), name, unresolvedImports: [] as string[] },
});

const group = (
  id: string,
  children: LayoutNode[] = [],
  extra: Partial<GroupNode> = {},
): GroupNode => ({
  type: 'group',
  id,
  direction: 'column',
  gap: 4,
  padding: 8,
  align: 'stretch',
  justify: 'start',
  wrap: false,
  grow: false,
  children,
  ...extra,
});

const instance = (id: string, file: string, extra: Partial<InstanceNode> = {}): InstanceNode => ({
  type: 'instance',
  id,
  component: ref(file),
  props: {},
  children: null,
  grow: false,
  ...extra,
});

const screenOf = (root: GroupNode): Screen => ({
  id: 's1',
  name: 'Home',
  frame: { width: 390, height: 844 },
  root,
});

const renderMessage = (
  root: GroupNode,
  mode: 'edit' | 'clean' = 'edit',
  revision = 1,
): Extract<EditorToPreview, { type: 'render' }> => ({
  type: 'render',
  protocol: 1,
  revision,
  screen: screenOf(root),
  mode,
});

const str = (value: string): PropValue => ({ kind: 'string', value });

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  observed = new Set<Element>();
  readonly callback: () => void;
  constructor(callback: () => void) {
    this.callback = callback;
    FakeResizeObserver.instances.push(this);
  }
  observe(element: Element): void {
    this.observed.add(element);
  }
  disconnect(): void {
    this.observed.clear();
  }
  unobserve(): void {}
  fire(): void {
    this.callback();
  }
}

function fakeView() {
  const listeners = new Set<() => void>();
  const view = {
    scrollX: 0,
    scrollY: 0,
    document: { documentElement: { scrollWidth: 390, scrollHeight: 1200 } },
    scrollBy: vi.fn((options: { left: number; top: number }) => {
      view.scrollX += options.left;
      view.scrollY += options.top;
      for (const listener of [...listeners]) listener();
    }),
    addEventListener: (_type: 'scroll', listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: 'scroll', listener: () => void) => listeners.delete(listener),
  };
  return { view: view satisfies RenderView, listeners };
}

/** The markup of `element`, as the DOM serializes it, so style spelling is the same on both sides. */
function normalized(element: ReactElement): string {
  const holder = document.createElement('div');
  holder.innerHTML = renderToStaticMarkup(element);
  for (const styled of holder.querySelectorAll<HTMLElement>('[style]')) {
    styled.setAttribute('style', styled.style.cssText);
  }
  return holder.innerHTML;
}

let container: HTMLElement;

beforeEach(() => {
  FakeResizeObserver.instances = [];
  container = document.createElement('div');
  document.body.append(container);
});

afterEach(() => {
  container.remove();
  vi.restoreAllMocks();
});

function setup(load: Partial<LoadMessage>, view = fakeView().view) {
  const posted: PreviewToEditor[] = [];
  const post = (message: PreviewToEditor): void => void posted.push(message);
  const loader = createLoader(loadMessage(load), { post });
  const renderer = createRenderer({
    container,
    view,
    loader,
    post,
    ResizeObserver: FakeResizeObserver as unknown as typeof ResizeObserver,
  });
  return { renderer, posted, view };
}

const label = component(
  'Label.tsx',
  'Label',
  `const React = require('react');
   exports.default = function Label(props) {
     return React.createElement('p', { className: 'label' }, props.text, props.children);
   };`,
);

const boom = component(
  'Boom.tsx',
  'Boom',
  `exports.default = function Boom() { throw new Error('kaboom'); };`,
);

describe('createRenderer: the tree', () => {
  it('renders groups with groupStyle and props through propToLiteral', () => {
    const root = group('root', [instance('a', 'Label.tsx', { props: { text: str('Hello') } })], {
      direction: 'row',
      justify: 'space-between',
    });
    const { renderer } = setup({ modules: [label.module], components: [label.spec] });
    renderer.render(renderMessage(root, 'clean'));
    const div = container.firstElementChild as HTMLElement;
    expect(div.tagName).toBe('DIV');
    expect(div.style.display).toBe('flex');
    expect(div.style.flexDirection).toBe('row');
    expect(div.style.justifyContent).toBe('space-between');
    expect(div.style.padding).toBe('8px');
    expect(div.querySelector('p.label')?.textContent).toBe('Hello');
  });

  it('wraps a growing instance in a div with growWrapperStyle', () => {
    const root = group('root', [instance('a', 'Label.tsx', { grow: true })]);
    const { renderer } = setup({ modules: [label.module], components: [label.spec] });
    renderer.render(renderMessage(root, 'clean'));
    const Label = () => createElement('p', { className: 'label' });
    expect(container.innerHTML).toBe(
      normalized(
        createElement(
          'div',
          { style: groupStyle(root) },
          createElement('div', { style: growWrapperStyle }, createElement(Label)),
        ),
      ),
    );
  });

  it('passes child nodes and text to an instance', () => {
    const root = group('root', [
      instance('a', 'Label.tsx', {
        children: [instance('b', 'Label.tsx', { children: 'inner' })],
      }),
    ]);
    const { renderer } = setup({ modules: [label.module], components: [label.spec] });
    renderer.render(renderMessage(root, 'clean'));
    expect(container.querySelectorAll('p')).toHaveLength(2);
    expect(container.querySelector('p p')?.textContent).toBe('inner');
  });

  it('edit mode wraps each instance in a display: contents span; clean mode does not', () => {
    const root = group('root', [instance('a', 'Label.tsx')]);
    const { renderer } = setup({ modules: [label.module], components: [label.spec] });
    renderer.render(renderMessage(root, 'edit'));
    const span = container.querySelector('span[data-node-id="a"]') as HTMLElement;
    expect(span.style.display).toBe('contents');
    expect(span.querySelector('p')).not.toBeNull();

    renderer.render(renderMessage(root, 'clean', 2));
    expect(container.querySelector('span')).toBeNull();
    expect(container.querySelector('[data-node-id]')).toBeNull();
  });

  it('clean mode renders the same markup as the shared layout code gives', () => {
    const root = group('root', [instance('a', 'Label.tsx', { props: { text: str('x') } })]);
    const { renderer } = setup({ modules: [label.module], components: [label.spec] });
    renderer.render(renderMessage(root, 'clean'));
    const Label = (props: { text: string }) =>
      createElement('p', { className: 'label' }, props.text);
    expect(container.innerHTML).toBe(
      normalized(
        createElement('div', { style: groupStyle(root) }, createElement(Label, { text: 'x' })),
      ),
    );
  });
});

describe('createRenderer: errors and missing components', () => {
  it('shows an error box for an instance that throws, posts renderError and renders the rest', () => {
    const root = group('root', [instance('bad', 'Boom.tsx'), instance('ok', 'Label.tsx')]);
    const { renderer, posted } = setup({
      modules: [boom.module, label.module],
      components: [boom.spec, label.spec],
    });
    renderer.render(renderMessage(root));
    const box = container.querySelector('[data-node-id="bad"] [role="alert"]');
    expect(box?.textContent).toBe('kaboom');
    expect(container.querySelector('[data-node-id="ok"] p')).not.toBeNull();
    expect(posted).toContainEqual({
      type: 'renderError',
      protocol: 1,
      nodeId: 'bad',
      message: 'kaboom',
    });
  });

  it('shows a thrown non-Error value, and tries the instance again on the next render', () => {
    const flaky = component(
      'Flaky.tsx',
      'Flaky',
      `exports.default = function Flaky(props) {
         if (props.fail) throw 'plain text';
         return require('react').createElement('i', null, 'fine');
       };`,
    );
    const flakyRoot = (fail: boolean) =>
      group('root', [
        instance('f', 'Flaky.tsx', { props: { fail: { kind: 'boolean', value: fail } } }),
      ]);
    const { renderer, posted } = setup({ modules: [flaky.module], components: [flaky.spec] });
    renderer.render(renderMessage(flakyRoot(true), 'edit', 1));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('plain text');
    renderer.render(renderMessage(flakyRoot(false), 'edit', 2));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector('i')?.textContent).toBe('fine');
    expect(posted.filter((m) => m.type === 'renderError')).toHaveLength(1);
  });

  it('shows an error box for a component whose module failed to load', () => {
    const broken = component('Broken.tsx', 'Broken', `throw new Error('module down');`);
    const root = group('root', [instance('b', 'Broken.tsx')]);
    const { renderer, posted } = setup({ modules: [broken.module], components: [broken.spec] });
    renderer.render(renderMessage(root));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('module down');
    expect(posted).toContainEqual({
      type: 'renderError',
      protocol: 1,
      nodeId: 'b',
      message: 'module down',
    });
  });

  it('renders a placeholder for a component that is not in the analysis', () => {
    const root = group('root', [instance('m', 'Gone.tsx', { component: ref('Gone.tsx', 'Gone') })]);
    const { renderer, posted } = setup({});
    renderer.render(renderMessage(root));
    const placeholder = container.querySelector('[data-node-id="m"] [data-missing-component]');
    expect(placeholder?.textContent).toContain('Missing component');
    expect(placeholder?.textContent).toContain('Gone');
    expect(posted.some((m) => m.type === 'renderError')).toBe(false);
  });

  it('renders the placeholder of a component with unresolved imports', () => {
    const root = group('root', [instance('p', 'Chart.tsx')]);
    const { renderer } = setup({
      components: [{ ref: ref('Chart.tsx'), name: 'Chart', unresolvedImports: ['recharts'] }],
    });
    renderer.render(renderMessage(root));
    expect(container.querySelector('[data-placeholder="Chart"]')?.textContent).toContain(
      'recharts',
    );
  });
});

describe('createRenderer: rendered', () => {
  function stubBoxes(boxes: Record<string, [number, number, number, number]>) {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      const key = this.getAttribute('data-box') ?? this.getAttribute('data-node-id') ?? '';
      const [left, top, width, height] = boxes[key] ?? [0, 0, 0, 0];
      return {
        left,
        top,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
        width,
        height,
        toJSON: () => ({}),
      };
    });
  }

  const boxed = component(
    'Boxed.tsx',
    'Boxed',
    `const React = require('react');
     exports.default = function Boxed(props) {
       return React.createElement(React.Fragment, null,
         React.createElement('i', { 'data-box': props.a }),
         React.createElement('b', { 'data-box': props.b }));
     };`,
  );

  it('posts rendered after each commit with the revision, scroll and rects', () => {
    stubBoxes({
      root: [0, 0, 390, 844],
      n: [0, 0, 0, 0],
      one: [10, 20, 30, 40],
      two: [50, 30, 20, 100],
    });
    const root = group('root', [
      instance('n', 'Boxed.tsx', { props: { a: str('one'), b: str('two') } }),
    ]);
    const { renderer, posted, view } = setup({ modules: [boxed.module], components: [boxed.spec] });
    view.scrollY = 7;
    renderer.render(renderMessage(root, 'edit', 5));
    const rendered = posted.filter((m) => m.type === 'rendered');
    expect(rendered).toEqual([
      {
        type: 'rendered',
        protocol: 1,
        revision: 5,
        scroll: { x: 0, y: 7, width: 390, height: 1200 },
        rects: [
          { id: 'root', x: 0, y: 0, width: 390, height: 844 },
          // the union of the wrapper's child elements
          { id: 'n', x: 10, y: 20, width: 60, height: 110 },
        ],
      },
    ]);
  });

  it('sends no rects in clean mode, and leaves out a node that renders no element', () => {
    const empty = component(
      'Empty.tsx',
      'Empty',
      `exports.default = function Empty() { return null; };`,
    );
    const root = group('root', [instance('e', 'Empty.tsx')]);
    const { renderer, posted } = setup({ modules: [empty.module], components: [empty.spec] });
    renderer.render(renderMessage(root, 'edit', 1));
    expect(measureNodes(container).map((r) => r.id)).toEqual(['root']);
    renderer.render(renderMessage(root, 'clean', 2));
    const last = posted.at(-1);
    expect(last).toMatchObject({ type: 'rendered', revision: 2, rects: [] });
  });

  it('posts again on scroll, and not when nothing changed', () => {
    const { view, listeners } = fakeView();
    const { renderer, posted } = setup({ modules: [label.module], components: [label.spec] }, view);
    renderer.render(renderMessage(group('root', [instance('a', 'Label.tsx')])));
    expect(posted).toHaveLength(1);
    for (const listener of listeners) listener();
    expect(posted).toHaveLength(1);
    view.scrollY = 30;
    for (const listener of listeners) listener();
    expect(posted).toHaveLength(2);
    expect(posted[1]).toMatchObject({ type: 'rendered', revision: 1, scroll: { y: 30 } });
  });

  it('posts again when a ResizeObserver reports a change, observing each node box', () => {
    stubBoxes({ root: [0, 0, 100, 100], a: [0, 0, 10, 10] });
    const Img = component(
      'Img.tsx',
      'Img',
      `exports.default = function Img() { return require('react').createElement('img', { 'data-node': 'x', 'data-box': 'a' }); };`,
    );
    const root = group('root', [instance('a', 'Img.tsx')]);
    const { renderer, posted } = setup({ modules: [Img.module], components: [Img.spec] });
    renderer.render(renderMessage(root));
    const [observer] = FakeResizeObserver.instances;
    const observed = [...(observer?.observed ?? [])];
    expect(observed).toContain(container.querySelector('img'));
    expect(observed).toContain(container.querySelector('[data-node-id="root"]'));
    expect(observed).not.toContain(container.querySelector('span'));

    observer?.fire();
    expect(posted).toHaveLength(1);
    stubBoxes({ root: [0, 0, 100, 100], a: [0, 0, 10, 50] });
    observer?.fire();
    expect(posted).toHaveLength(2);
    expect(posted[1]).toMatchObject({ rects: [{ id: 'root' }, { id: 'a', height: 50 }] });
  });

  it('stops reporting once disposed', () => {
    const { view, listeners } = fakeView();
    const { renderer } = setup({}, view);
    renderer.dispose();
    expect(listeners.size).toBe(0);
  });
});

describe('createPreviewRuntime', () => {
  function runtime() {
    const posted: PreviewToEditor[] = [];
    const { view } = fakeView();
    const handle = createPreviewRuntime({
      container,
      view,
      post: (message) => void posted.push(message),
      ResizeObserver: FakeResizeObserver as unknown as typeof ResizeObserver,
    });
    return { handle, posted, view };
  }

  it('renders after the load, and holds a render that comes first', () => {
    const { handle, posted } = runtime();
    handle(renderMessage(group('root', [instance('a', 'Label.tsx')]), 'edit', 3));
    expect(container.innerHTML).toBe('');
    handle(loadMessage({ modules: [label.module], components: [label.spec] }));
    expect(container.querySelector('p')).not.toBeNull();
    expect(posted).toContainEqual(expect.objectContaining({ type: 'rendered', revision: 3 }));
  });

  it('renders each later message, with the latest revision', () => {
    const { handle, posted } = runtime();
    handle(loadMessage({ modules: [label.module], components: [label.spec] }));
    handle(renderMessage(group('root'), 'edit', 1));
    handle(renderMessage(group('root', [instance('a', 'Label.tsx')]), 'edit', 2));
    expect(container.querySelectorAll('p')).toHaveLength(1);
    expect(posted.filter((m) => m.type === 'rendered').map((m) => m.revision)).toEqual([1, 2]);
  });

  it('scrolls the frame on scrollBy, and reports the new scroll', () => {
    const { handle, posted, view } = runtime();
    handle(loadMessage({}));
    handle(renderMessage(group('root'), 'clean', 1));
    handle({ type: 'scrollBy', protocol: 1, dx: 5, dy: 40 });
    expect(view.scrollBy).toHaveBeenCalledWith({ left: 5, top: 40 });
    expect(posted.at(-1)).toMatchObject({ type: 'rendered', scroll: { x: 5, y: 40 } });
  });

  it('starts the styles on the load, before the render', () => {
    const calls: string[] = [];
    const { view } = fakeView();
    const handle = createPreviewRuntime({
      container,
      view,
      post: () => {},
      ResizeObserver: FakeResizeObserver as unknown as typeof ResizeObserver,
      startStyles: () => {
        calls.push('styles');
        return () => {};
      },
    });
    handle(loadMessage({ modules: [label.module], components: [label.spec] }));
    expect(calls).toEqual(['styles']);
  });

  it('scrolls even before the load', () => {
    const { handle, view } = runtime();
    handle({ type: 'scrollBy', protocol: 1, dx: 0, dy: 9 });
    expect(view.scrollBy).toHaveBeenCalledWith({ left: 0, top: 9 });
  });
});
