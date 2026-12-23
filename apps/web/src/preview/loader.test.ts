import type { CompiledModule, CompiledStyle, PreviewToEditor } from '@screen-compiler/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import * as React from 'react';
import * as ReactDom from 'react-dom';
import * as JsxRuntime from 'react/jsx-runtime';
import { describe, expect, it, vi } from 'vitest';
import { createLoader, createMessageHandler, type Loader, type LoadMessage } from './loader.ts';
import type { LoadedPackages } from './packages.ts';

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

const mod = (
  path: string,
  code: string,
  imports: CompiledModule['imports'] = {},
): CompiledModule => ({ path, code, imports });

const style = (path: string, extra: Partial<CompiledStyle> = {}): CompiledStyle => ({
  path,
  css: '',
  urls: [],
  imports: [],
  tailwind: false,
  ...extra,
});

const ref = (file: string, exportName = 'default') => ({ file, exportName });

function setup(message: Partial<LoadMessage>, onStyleRequired = vi.fn()) {
  const posted: PreviewToEditor[] = [];
  const loader = createLoader(loadMessage(message), {
    post: (m) => posted.push(m),
    onStyleRequired,
  });
  return { loader, posted, onStyleRequired };
}

/** A module that exports whatever `require(specifier)` gives, as `value`. */
const probe = (path: string, specifier: string, imports: CompiledModule['imports']) =>
  mod(path, `exports.default = { value: require(${JSON.stringify(specifier)}) };`, imports);

function valueOf(loader: ReturnType<typeof setup>['loader'], file: string): unknown {
  const result = loader.component(ref(file));
  if (result.kind !== 'component') throw new Error(`not a component: ${result.kind}`);
  return (result.component as { value: unknown }).value;
}

const spec = (file: string, name: string, unresolvedImports: string[] = []) => ({
  ref: ref(file),
  name,
  unresolvedImports,
});

describe('require', () => {
  it("gives the preview's React for react, react/jsx-runtime and react-dom", () => {
    const { loader, posted } = setup({
      modules: [
        probe('a.tsx', 'react', { react: { kind: 'react', module: 'react' } }),
        probe('b.tsx', 'react/jsx-runtime', {
          'react/jsx-runtime': { kind: 'react', module: 'react/jsx-runtime' },
        }),
        probe('c.tsx', 'react-dom', { 'react-dom': { kind: 'react', module: 'react-dom' } }),
      ],
      components: [spec('a.tsx', 'A'), spec('b.tsx', 'B'), spec('c.tsx', 'C')],
    });
    expect(valueOf(loader, 'a.tsx')).toBe(React);
    expect(valueOf(loader, 'b.tsx')).toBe(JsxRuntime);
    expect(valueOf(loader, 'c.tsx')).toBe(ReactDom);
    expect(posted).toEqual([]);
  });

  it("gives a source file's exports, once, even across a cycle", () => {
    const counter = vi.fn();
    (globalThis as Record<string, unknown>).__counter = counter;
    const { loader } = setup({
      modules: [
        mod(
          'a.tsx',
          `exports.default = { value: require('./b').b, early: require('./b').seenA };`,
          { './b': { kind: 'file', path: 'b.tsx' } },
        ),
        mod(
          'b.tsx',
          `__counter(); exports.b = 'B'; exports.seenA = Object.keys(require('./a')).length;`,
          { './a': { kind: 'file', path: 'a.tsx' } },
        ),
      ],
      components: [
        spec('a.tsx', 'A'),
        { ref: ref('b.tsx', 'b'), name: 'b', unresolvedImports: [] },
      ],
    });
    delete (globalThis as Record<string, unknown>).__counter;
    expect(valueOf(loader, 'a.tsx')).toBe('B');
    expect(counter).toHaveBeenCalledTimes(1);
  });

  it('gives the classMap of a css module, {} for plain css, and applies each once', () => {
    const { loader, onStyleRequired } = setup({
      modules: [
        probe('a.tsx', './a.module.css', {
          './a.module.css': { kind: 'file', path: 'a.module.css' },
        }),
        probe('b.tsx', './b.css', { './b.css': { kind: 'file', path: 'b.css' } }),
        probe('c.tsx', './b.css', { './b.css': { kind: 'file', path: 'b.css' } }),
      ],
      styles: [style('a.module.css', { classMap: { box: 'box_x1' } }), style('b.css')],
      components: [spec('a.tsx', 'A'), spec('b.tsx', 'B'), spec('c.tsx', 'C')],
    });
    expect(valueOf(loader, 'a.tsx')).toEqual({ box: 'box_x1' });
    expect(valueOf(loader, 'b.tsx')).toEqual({});
    expect(valueOf(loader, 'c.tsx')).toEqual({});
    expect(onStyleRequired.mock.calls).toEqual([['a.module.css'], ['b.css']]);
  });

  it('gives the data URL of an asset', () => {
    const { loader } = setup({
      modules: [probe('a.tsx', './logo.png', { './logo.png': { kind: 'file', path: 'logo.png' } })],
      assets: { 'logo.png': 'data:image/png;base64,AAAA' },
      components: [spec('a.tsx', 'A')],
    });
    expect(valueOf(loader, 'a.tsx')).toBe('data:image/png;base64,AAAA');
  });

  it('throws for an external import, which is reported as a load error', () => {
    const { loader, posted } = setup({
      modules: [probe('a.tsx', 'lodash', { lodash: { kind: 'external', missing: 'package' } })],
      components: [spec('a.tsx', 'A')],
    });
    expect(loader.component(ref('a.tsx')).kind).toBe('error');
    expect(posted).toEqual([
      { type: 'loadError', protocol: 1, path: 'a.tsx', message: "Cannot find module 'lodash'" },
    ]);
  });

  it('throws for a specifier its module did not declare, or a file that is not there', () => {
    const { posted } = setup({
      modules: [
        probe('a.tsx', 'nope', {}),
        probe('b.tsx', './gone', { './gone': { kind: 'file', path: 'gone.png' } }),
      ],
      components: [spec('a.tsx', 'A'), spec('b.tsx', 'B')],
    });
    expect(posted.map((m) => m.type === 'loadError' && m.message)).toEqual([
      "Cannot find module 'nope'",
      "Cannot find module './gone'",
    ]);
  });
});

describe('components with unresolved imports', () => {
  it('get a labelled placeholder naming the import, and are never evaluated', () => {
    const evaluated = vi.fn();
    (globalThis as Record<string, unknown>).__evaluated = evaluated;
    const { loader, posted } = setup({
      modules: [
        mod('a.tsx', `__evaluated('a'); exports.default = () => null;`),
        mod('b.tsx', `__evaluated('b'); exports.default = () => null;`),
      ],
      components: [spec('a.tsx', 'Chart', ['recharts', 'dayjs']), spec('b.tsx', 'Other')],
    });
    delete (globalThis as Record<string, unknown>).__evaluated;
    const result = loader.component(ref('a.tsx'));
    if (result.kind !== 'placeholder') throw new Error('expected a placeholder');
    const html = renderToStaticMarkup(React.createElement(result.component));
    expect(html).toContain('data-placeholder="Chart"');
    expect(html).toContain('Chart');
    expect(html).toContain('&quot;recharts&quot;');
    expect(html).toContain('&quot;dayjs&quot;');
    expect(evaluated.mock.calls).toEqual([['b']]);
    expect(posted).toEqual([]);
  });

  it.each([
    [
      ['next/link'],
      'Page can’t be previewed: the preview doesn’t have the package "next/link". It still exports normally.',
    ],
    [
      ['next/link', 'zod'],
      'Page can’t be previewed: the preview doesn’t have the packages "next/link", "zod". It still exports normally.',
    ],
    [['@/a'], 'Page can’t be previewed: the file "@/a" isn’t in the project.'],
    [['@/a', './b'], 'Page can’t be previewed: the files "@/a", "./b" aren’t in the project.'],
    [
      ['zod', '@/a'],
      'Page can’t be previewed: the file "@/a" isn’t in the project, and the preview doesn’t have the package "zod".',
    ],
  ])('say whether a file or a package is missing: %j', (specifiers, text) => {
    const { loader } = setup({
      modules: [
        mod('page.tsx', '', {
          '@/a': { kind: 'external', missing: 'file' },
          './b': { kind: 'external', missing: 'file' },
          'next/link': { kind: 'external', missing: 'package' },
          zod: { kind: 'external', missing: 'package' },
        }),
      ],
      components: [spec('page.tsx', 'Page', specifiers)],
    });
    const result = loader.component(ref('page.tsx'));
    if (result.kind !== 'placeholder') throw new Error('expected a placeholder');
    const html = renderToStaticMarkup(React.createElement(result.component));
    const shown = html.replaceAll('&quot;', '"').replaceAll('&#x27;', '’');
    expect(shown).toContain(`>${text}</div>`);
  });

  it('never run the file when a previewable module requires it', () => {
    const evaluated = vi.fn();
    (globalThis as Record<string, unknown>).__evaluated = evaluated;
    const { loader, posted } = setup({
      modules: [
        mod('page.tsx', `exports.default = require('./chart');`, {
          './chart': { kind: 'file', path: 'chart.tsx' },
        }),
        mod('chart.tsx', `__evaluated('chart'); exports.default = () => null;`),
      ],
      components: [spec('page.tsx', 'Page'), spec('chart.tsx', 'Chart', ['recharts'])],
    });
    delete (globalThis as Record<string, unknown>).__evaluated;
    expect(evaluated).not.toHaveBeenCalled();
    expect(loader.component(ref('chart.tsx')).kind).toBe('placeholder');
    const page = loader.component(ref('page.tsx'));
    expect(page.kind).toBe('error');
    expect(page.kind === 'error' && page.message).toContain('"recharts"');
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ type: 'loadError', path: 'page.tsx' });
  });

  it('never run the file when a previewable sibling export lives in it', () => {
    const evaluated = vi.fn();
    (globalThis as Record<string, unknown>).__evaluated = evaluated;
    const { loader, posted } = setup({
      modules: [
        mod('a.tsx', `__evaluated('a'); exports.Chart = () => null; exports.Other = () => null;`),
      ],
      components: [
        { ref: ref('a.tsx', 'Chart'), name: 'Chart', unresolvedImports: ['recharts'] },
        { ref: ref('a.tsx', 'Other'), name: 'Other', unresolvedImports: [] },
        { ref: ref('a.tsx', 'Third'), name: 'Third', unresolvedImports: [] },
      ],
    });
    delete (globalThis as Record<string, unknown>).__evaluated;
    expect(evaluated).not.toHaveBeenCalled();
    expect(loader.component(ref('a.tsx', 'Chart')).kind).toBe('placeholder');
    expect(loader.component(ref('a.tsx', 'Other')).kind).toBe('error');
    expect(loader.component(ref('a.tsx', 'Third')).kind).toBe('error');
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ type: 'loadError', path: 'a.tsx' });
  });

  it('needs no module for the placeholder', () => {
    const { loader, posted } = setup({
      components: [spec('missing.tsx', 'Gone', ['x'])],
    });
    expect(loader.component(ref('missing.tsx')).kind).toBe('placeholder');
    expect(posted).toEqual([]);
  });
});

describe('load errors', () => {
  it('posts loadError with the path and message of a module that throws', () => {
    const { loader, posted } = setup({
      modules: [mod('a.tsx', `throw new Error('boom');`), mod('ok.tsx', 'exports.default = 1;')],
      components: [spec('a.tsx', 'A'), spec('ok.tsx', 'Ok')],
    });
    expect(posted).toEqual([{ type: 'loadError', protocol: 1, path: 'a.tsx', message: 'boom' }]);
    expect(loader.component(ref('a.tsx'))).toEqual({ kind: 'error', message: 'boom' });
    expect(loader.component(ref('ok.tsx')).kind).toBe('component');
  });

  it('names the module that threw, once, when a required module fails', () => {
    const { posted } = setup({
      modules: [
        mod('a.tsx', `require('./b');`, { './b': { kind: 'file', path: 'b.tsx' } }),
        mod('b.tsx', `throw 'plain string';`),
      ],
      components: [spec('a.tsx', 'A')],
    });
    expect(posted).toEqual([
      { type: 'loadError', protocol: 1, path: 'b.tsx', message: 'plain string' },
    ]);
  });

  it('runs a module that throws a value with no string form once, under its own path', () => {
    const ran = vi.fn();
    (globalThis as Record<string, unknown>).__ran = ran;
    const { loader, posted } = setup({
      modules: [
        mod('a.tsx', `__ran(); throw Object.create(null);`),
        mod('b.tsx', `require('./a');`, { './a': { kind: 'file', path: 'a.tsx' } }),
      ],
      components: [
        { ref: ref('a.tsx', 'One'), name: 'One', unresolvedImports: [] },
        { ref: ref('a.tsx', 'Two'), name: 'Two', unresolvedImports: [] },
        spec('b.tsx', 'B'),
      ],
    });
    delete (globalThis as Record<string, unknown>).__ran;
    expect(ran).toHaveBeenCalledTimes(1);
    expect(posted).toEqual([
      {
        type: 'loadError',
        protocol: 1,
        path: 'a.tsx',
        message: "A module threw a value that can't be shown",
      },
    ]);
    expect(loader.component(ref('b.tsx')).kind).toBe('error');
  });

  it('posts a string message even when an Error has its message reassigned', () => {
    const { posted } = setup({
      modules: [mod('a.tsx', `const e = new Error('x'); e.message = 42; throw e;`)],
      components: [spec('a.tsx', 'A')],
    });
    expect(posted).toHaveLength(1);
    expect(typeof (posted[0] as { message: unknown }).message).toBe('string');
  });

  it('reports a syntax error in a module', () => {
    const { posted } = setup({
      modules: [mod('a.tsx', 'exports.default = (;')],
      components: [spec('a.tsx', 'A')],
    });
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ type: 'loadError', path: 'a.tsx' });
  });

  it('reports an export that is not there', () => {
    const { loader, posted } = setup({
      modules: [mod('a.tsx', 'exports.other = 1;')],
      components: [spec('a.tsx', 'A')],
    });
    expect(loader.component(ref('a.tsx')).kind).toBe('error');
    expect(posted).toEqual([
      {
        type: 'loadError',
        protocol: 1,
        path: 'a.tsx',
        message: 'a.tsx has no export named default',
      },
    ]);
  });

  it('gives an error for a component it was not told about', () => {
    const { loader } = setup({});
    expect(loader.component(ref('x.tsx')).kind).toBe('error');
  });
});

describe('createMessageHandler', () => {
  const baseline = (code: string) =>
    loadMessage({ modules: [mod('a.tsx', code)], components: [spec('a.tsx', 'A')] });

  it('accepts the load message once and drops a second one', () => {
    const evaluated = vi.fn();
    (globalThis as Record<string, unknown>).__evaluated = evaluated;
    const onLoaded = vi.fn();
    const handle = createMessageHandler({ post: vi.fn() }, onLoaded);
    handle(baseline(`__evaluated(1); exports.default = 1;`));
    handle(baseline(`__evaluated(2); exports.default = 2;`));
    delete (globalThis as Record<string, unknown>).__evaluated;
    expect(onLoaded).toHaveBeenCalledTimes(1);
    expect(evaluated.mock.calls).toEqual([[1]]);
  });

  it('ignores messages that are not load', () => {
    const onLoaded = vi.fn();
    const handle = createMessageHandler({ post: vi.fn() }, onLoaded);
    handle({ type: 'scrollBy', protocol: 1, dx: 1, dy: 1 });
    expect(onLoaded).not.toHaveBeenCalled();
    handle(baseline('exports.default = 1;'));
    expect(onLoaded).toHaveBeenCalledTimes(1);
  });

  it('uses the first load even when its modules fail', () => {
    const post = vi.fn();
    const onLoaded = vi.fn();
    const handle = createMessageHandler({ post }, onLoaded);
    handle(baseline(`throw new Error('x');`));
    handle(baseline('exports.default = 1;'));
    expect(onLoaded).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('preview packages', () => {
  const usesClsx = mod('a.tsx', `exports.default = require('clsx').clsx;`, {
    clsx: { kind: 'package', name: 'clsx' },
  });
  const plain = mod('b.tsx', `exports.default = 'b';`);
  const message = loadMessage({
    modules: [usesClsx, plain],
    components: [spec('a.tsx', 'A'), spec('b.tsx', 'B')],
  });
  const clsx = () => 'joined';

  it('are fetched before any module runs, and only the ones a module imports', async () => {
    const onLoaded = vi.fn<(loader: Loader) => void>();
    const fetched: string[][] = [];
    let arrive = (_: LoadedPackages): void => {};
    const handle = createMessageHandler({ post: vi.fn() }, onLoaded, undefined, (names) => {
      fetched.push([...names]);
      return new Promise((resolve) => (arrive = resolve));
    });
    handle(message);
    handle(message);
    await Promise.resolve();
    expect(fetched).toEqual([['clsx']]);
    expect(onLoaded).not.toHaveBeenCalled();

    arrive(new Map([['clsx', { exports: { clsx } }]]));
    await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
    expect(onLoaded.mock.calls[0]![0].component(ref('a.tsx'))).toEqual({
      kind: 'component',
      component: clsx,
    });
  });

  it('apply the global styles at once, without waiting', () => {
    const startStyles = vi.fn(() => () => {});
    createMessageHandler(
      { post: vi.fn() },
      vi.fn(),
      startStyles,
      () => new Promise(() => {}),
    )(message);
    expect(startStyles).toHaveBeenCalledTimes(1);
  });

  it('that fail are reported once by name, and stop only what needs them', () => {
    const posted: PreviewToEditor[] = [];
    const loader = createLoader(
      message,
      { post: (m) => posted.push(m) },
      new Map([['clsx', { error: "The package 'clsx' couldn't be loaded: offline" }]]),
    );
    expect(loader.component(ref('b.tsx'))).toEqual({ kind: 'component', component: 'b' });
    expect(loader.component(ref('a.tsx'))).toEqual({
      kind: 'error',
      message: "The package 'clsx' couldn't be loaded: offline",
    });
    expect(posted.filter((m) => m.type === 'loadError' && m.path === 'clsx')).toHaveLength(1);
  });
});

describe('has', () => {
  it('is true for a component of the analysis and false for any other', () => {
    const { loader } = setup({
      modules: [mod('a.tsx', 'exports.default = () => null;')],
      components: [spec('a.tsx', 'A')],
    });
    expect(loader.has(ref('a.tsx'))).toBe(true);
    expect(loader.has(ref('a.tsx', 'Other'))).toBe(false);
    expect(loader.has(ref('x.tsx'))).toBe(false);
  });
});
