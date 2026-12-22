// @vitest-environment jsdom
import type { CompiledModule, CompiledStyle } from '@screen-compiler/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMessageHandler, type LoadMessage } from './loader.ts';
import { createStyleStarter, resolveUrls, stripUnsupportedTailwind } from './styles.ts';

const style = (path: string, css: string, extra: Partial<CompiledStyle> = {}): CompiledStyle => ({
  path,
  css,
  urls: [],
  imports: [],
  tailwind: false,
  ...extra,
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

/** The css the document holds, in order, and whether each went to Tailwind. */
function applied(): { css: string; tailwind: boolean }[] {
  return [...document.head.querySelectorAll('style[data-path]')].map((el) => ({
    css: el.textContent ?? '',
    tailwind: el.getAttribute('type') === 'text/tailwindcss',
  }));
}

beforeEach(() => {
  document.head.replaceChildren();
});
afterEach(() => {
  document.head.replaceChildren();
});

describe('global and component styles', () => {
  it('applies the global stylesheets first, in their set order', () => {
    const start = createStyleStarter(document);
    start(
      loadMessage({
        styles: [style('a.css', 'a{}'), style('b.css', 'b{}'), style('c.css', 'c{}')],
        globalStyles: ['c.css', 'a.css'],
      }),
    );
    expect(applied().map((s) => s.css)).toEqual(['c{}', 'a{}']);
  });

  it('applies a component css file once, when first required', () => {
    const start = createStyleStarter(document);
    const require = start(
      loadMessage({ styles: [style('a.css', 'a{}'), style('b.css', 'b{}')], globalStyles: [] }),
    );
    expect(applied()).toEqual([]);
    require('b.css');
    require('a.css');
    require('b.css');
    expect(applied().map((s) => s.css)).toEqual(['b{}', 'a{}']);
  });

  it('does not apply a global stylesheet again when a module requires it', () => {
    const start = createStyleStarter(document);
    const require = start(
      loadMessage({ styles: [style('g.css', 'g{}')], globalStyles: ['g.css'] }),
    );
    require('g.css');
    expect(applied().map((s) => s.css)).toEqual(['g{}']);
  });

  it('applies the files a style imports first, and each of them once', () => {
    const start = createStyleStarter(document);
    const require = start(
      loadMessage({
        styles: [
          style('a.css', 'a{}', { imports: ['base.css', 'theme.css'] }),
          style('b.css', 'b{}', { imports: ['base.css'] }),
          style('base.css', 'base{}'),
          style('theme.css', 'theme{}', { imports: ['base.css'] }),
        ],
      }),
    );
    require('a.css');
    require('b.css');
    expect(applied().map((s) => s.css)).toEqual(['base{}', 'theme{}', 'a{}', 'b{}']);
  });

  it('survives an @import cycle', () => {
    const start = createStyleStarter(document);
    const require = start(
      loadMessage({
        styles: [
          style('a.css', 'a{}', { imports: ['b.css'] }),
          style('b.css', 'b{}', { imports: ['a.css'] }),
        ],
      }),
    );
    require('a.css');
    expect(applied().map((s) => s.css)).toEqual(['b{}', 'a{}']);
  });

  it('ignores a path that is not a style', () => {
    const start = createStyleStarter(document);
    const require = start(loadMessage({ globalStyles: ['gone.css'] }));
    require('nope.css');
    expect(applied()).toEqual([]);
  });
});

describe('url() placeholders', () => {
  const urls = [
    { placeholder: '__SC_URL_0__', path: 'img/a.png' },
    { placeholder: 'https://cdn.example/x.png', path: null },
  ];

  it('become the data URL of the asset', () => {
    const css = resolveUrls(
      style('a.css', '.a{background:url(__SC_URL_0__)} .b{background:url("__SC_URL_0__")}', {
        urls,
      }),
      { 'img/a.png': 'data:image/png;base64,AAAA' },
    );
    expect(css).toBe(
      '.a{background:url("data:image/png;base64,AAAA")} .b{background:url("data:image/png;base64,AAAA")}',
    );
  });

  it('leave the original reference when the path is null', () => {
    const css =
      '.a{background:url(https://cdn.example/x.png)} .b{background:url("https://cdn.example/x.png")}';
    expect(resolveUrls(style('a.css', css, { urls }), { 'img/a.png': 'data:x' })).toBe(css);
  });

  it('are left alone when the asset is missing, and a data URL cannot break out of its string', () => {
    const css = '.a{background:url(__SC_URL_0__)}';
    expect(resolveUrls(style('a.css', css, { urls }), {})).toBe(css);
    const tricky = resolveUrls(style('a.css', css, { urls }), { 'img/a.png': 'data:a"b\\c\nd' });
    expect(tricky).toBe('.a{background:url("data:a\\"b\\\\c\\a d")}');
  });

  it('are applied to the style that goes into the document', () => {
    const start = createStyleStarter(document);
    start(
      loadMessage({
        styles: [style('a.css', '.a{background:url(__SC_URL_0__)}', { urls })],
        globalStyles: ['a.css'],
        assets: { 'img/a.png': 'data:image/png;base64,AAAA' },
      }),
    );
    expect(applied()[0]?.css).toBe('.a{background:url("data:image/png;base64,AAAA")}');
  });
});

/**
 * A fake runtime that, like the real one, writes its sheet to the end of the head only when it
 * has loaded: `finish()` appends the sheet and resolves, so it comes after whatever the project
 * put in the head before then.
 */
function slowRuntime() {
  const sheet = document.createElement('style');
  let finish: () => void = () => {};
  const loadTailwind = vi.fn(
    () =>
      new Promise<Element | null>((resolve) => {
        finish = () => {
          document.head.append(sheet);
          resolve(sheet);
        };
      }),
  );
  return { sheet, loadTailwind, finish: () => finish() };
}

describe('Tailwind', () => {
  const tw = style('app.css', '@import "tailwindcss"; @theme { --color-brand: red; }', {
    tailwind: true,
  });

  it('gives the tailwind styles to the runtime with their @theme, not as plain css', async () => {
    const loadTailwind = vi.fn(() => Promise.resolve(null));
    const start = createStyleStarter(document, { loadTailwind });
    const require = start(
      loadMessage({
        tailwind: true,
        styles: [style('g.css', 'g{}'), tw, style('b.css', 'b{}')],
        globalStyles: ['g.css', 'app.css'],
      }),
    );
    require('b.css');
    expect(applied()).toEqual([
      { css: 'g{}', tailwind: false },
      { css: tw.css, tailwind: true },
      { css: 'b{}', tailwind: false },
    ]);
    expect(
      applied()
        .filter((s) => !s.tailwind)
        .map((s) => s.css),
    ).not.toContain(tw.css);
    expect(loadTailwind).toHaveBeenCalledTimes(1);
  });

  it('loads the runtime once for any number of tailwind styles', () => {
    const loadTailwind = vi.fn(() => Promise.resolve(null));
    const start = createStyleStarter(document, { loadTailwind });
    const require = start(
      loadMessage({
        tailwind: true,
        styles: [tw, style('two.css', '@import "tailwindcss";', { tailwind: true })],
        globalStyles: ['app.css'],
      }),
    );
    require('two.css');
    expect(loadTailwind).toHaveBeenCalledTimes(1);
  });

  it('never loads the runtime when tailwind is off', () => {
    const loadTailwind = vi.fn(() => Promise.resolve(null));
    const start = createStyleStarter(document, { loadTailwind });
    start(loadMessage({ tailwind: false, styles: [tw], globalStyles: ['app.css'] }));
    expect(loadTailwind).not.toHaveBeenCalled();
    expect(applied().every((s) => !s.tailwind)).toBe(true);
  });

  it('loads the runtime once when tailwind is on, even if no style is marked', () => {
    const loadTailwind = vi.fn(() => Promise.resolve(null));
    const start = createStyleStarter(document, { loadTailwind });
    start(
      loadMessage({ tailwind: true, styles: [style('a.css', 'a{}')], globalStyles: ['a.css'] }),
    );
    expect(loadTailwind).toHaveBeenCalledTimes(1);
  });

  it('drops the at-rules the browser build rejects, and reports the file', () => {
    const onStyleError = vi.fn();
    const start = createStyleStarter(document, {
      loadTailwind: () => Promise.resolve(null),
      onStyleError,
    });
    const css = [
      '@import "tailwindcss";',
      '@import "tw-animate-css";',
      "@plugin '@tailwindcss/typography';",
      '@config "./tailwind.config.js";',
      '@theme { --color-brand: red; }',
    ].join('\n');
    start(
      loadMessage({
        tailwind: true,
        styles: [style('app.css', css, { tailwind: true })],
        globalStyles: ['app.css'],
      }),
    );
    const [only] = applied();
    expect(only?.tailwind).toBe(true);
    expect(only?.css).toContain('@import "tailwindcss";');
    expect(only?.css).toContain('@theme { --color-brand: red; }');
    expect(only?.css).not.toContain('tw-animate-css');
    expect(only?.css).not.toContain('@plugin');
    expect(only?.css).not.toContain('@config');
    expect(onStyleError).toHaveBeenCalledTimes(1);
    expect(onStyleError.mock.calls[0]?.[0]).toBe('app.css');
    expect(onStyleError.mock.calls[0]?.[1]).toContain('tw-animate-css');
  });

  it('keeps the imports the browser build handles and reports nothing', () => {
    const onStyleError = vi.fn();
    const start = createStyleStarter(document, {
      loadTailwind: () => Promise.resolve(null),
      onStyleError,
    });
    const css = [
      '@import "tailwindcss/theme.css" layer(theme);',
      "@import 'tailwindcss/preflight' layer(base);",
      '@import "tailwindcss/utilities";',
      '/* @import "x"; */ a { content: "@plugin x;" }',
    ].join('\n');
    start(
      loadMessage({
        tailwind: true,
        styles: [style('app.css', css, { tailwind: true })],
        globalStyles: ['app.css'],
      }),
    );
    expect(applied()[0]?.css).toBe(css);
    expect(onStyleError).not.toHaveBeenCalled();
  });

  it('drops an @plugin with a block and a lookalike tailwind import', () => {
    const { css, removed } = stripUnsupportedTailwind(
      '@plugin "x" { opt: 1; }\n@import "tailwindcss-extra";\n@import url(foo.css);\na{}',
    );
    expect(css).not.toContain('@');
    expect(css).toContain('a{}');
    expect(removed).toHaveLength(3);
  });

  it('does not report or strip css that is not tailwind', () => {
    const onStyleError = vi.fn();
    const start = createStyleStarter(document, { onStyleError });
    start(
      loadMessage({
        tailwind: true,
        styles: [style('a.css', '@import "x";')],
        globalStyles: ['a.css'],
      }),
    );
    expect(applied()[0]?.css).toBe('@import "x";');
    expect(onStyleError).not.toHaveBeenCalled();
  });

  it('holds the place of the runtime sheet right after the entry, then fills it', async () => {
    const { sheet, loadTailwind, finish } = slowRuntime();
    const start = createStyleStarter(document, { loadTailwind });
    const require = start(
      loadMessage({
        tailwind: true,
        styles: [style('g.css', 'g{}'), tw, style('b.css', 'b{}')],
        globalStyles: ['g.css', 'app.css'],
      }),
    );
    require('b.css');
    finish();
    await vi.waitFor(() => expect(sheet.parentElement).toBe(document.head));
    expect([...document.head.children].map((el) => el.getAttribute('data-path') ?? el)).toEqual([
      'g.css',
      'app.css',
      sheet,
      'b.css',
    ]);
    expect(document.head.querySelector('[data-tailwind-output]')).toBeNull();
  });

  it('puts the anchor after the globals when no style is marked tailwind', async () => {
    const { sheet, loadTailwind, finish } = slowRuntime();
    const start = createStyleStarter(document, { loadTailwind });
    const require = start(
      loadMessage({
        tailwind: true,
        styles: [style('g.css', 'g{}'), style('b.css', 'b{}')],
        globalStyles: ['g.css'],
      }),
    );
    require('b.css');
    finish();
    await vi.waitFor(() => expect(sheet.parentElement).toBe(document.head));
    expect([...document.head.children].map((el) => el.getAttribute('data-path') ?? el)).toEqual([
      'g.css',
      sheet,
      'b.css',
    ]);
  });

  it('puts the sheet right after the entry when another global follows it', async () => {
    const { sheet, loadTailwind, finish } = slowRuntime();
    const start = createStyleStarter(document, { loadTailwind });
    start(
      loadMessage({
        tailwind: true,
        styles: [tw, style('reset.css', 'r{}')],
        globalStyles: ['app.css', 'reset.css'],
      }),
    );
    finish();
    await vi.waitFor(() => expect(sheet.parentElement).toBe(document.head));
    expect([...document.head.children].map((el) => el.getAttribute('data-path') ?? el)).toEqual([
      'app.css',
      sheet,
      'reset.css',
    ]);
  });

  it('puts the sheet right after an entry that a module requires after other css', async () => {
    const { sheet, loadTailwind, finish } = slowRuntime();
    const start = createStyleStarter(document, { loadTailwind });
    const require = start(
      loadMessage({
        tailwind: true,
        styles: [style('g.css', 'g{}'), style('card.css', 'c{}'), tw, style('later.css', 'l{}')],
        globalStyles: ['g.css'],
      }),
    );
    require('card.css');
    require('app.css');
    require('later.css');
    finish();
    await vi.waitFor(() => expect(sheet.parentElement).toBe(document.head));
    expect([...document.head.children].map((el) => el.getAttribute('data-path') ?? el)).toEqual([
      'g.css',
      'card.css',
      'app.css',
      sheet,
      'later.css',
    ]);
  });

  it('moves only the sheet the runtime reports, not another style that arrived first', async () => {
    const hoisted = document.createElement('style');
    hoisted.setAttribute('data-hoisted', '');
    const own = document.createElement('style');
    own.setAttribute('data-own', '');
    const sheet = document.createElement('style');
    let finish: () => void = () => {};
    const start = createStyleStarter(document, {
      loadTailwind: () =>
        new Promise<Element | null>((resolve) => {
          finish = () => {
            document.head.append(sheet);
            resolve(sheet);
          };
        }),
    });
    const require = start(
      loadMessage({
        tailwind: true,
        styles: [tw, style('card.css', 'c{}')],
        globalStyles: ['app.css'],
      }),
    );
    // A React 19 hoisted style goes first in the head; a module appends its own when it runs.
    document.head.prepend(hoisted);
    require('card.css');
    document.head.append(own);
    finish();
    await vi.waitFor(() => expect(sheet.parentElement).toBe(document.head));
    expect(
      [...document.head.children].map(
        (el) => el.getAttribute('data-path') ?? el.getAttributeNames()[0] ?? 'runtime',
      ),
    ).toEqual(['data-hoisted', 'app.css', 'runtime', 'card.css', 'data-own']);
    expect(document.head.contains(hoisted)).toBe(true);
    expect(document.head.contains(own)).toBe(true);
  });

  it('leaves the anchor in place when the runtime adds no sheet', async () => {
    const start = createStyleStarter(document, { loadTailwind: () => Promise.resolve(null) });
    start(loadMessage({ tailwind: true, styles: [tw], globalStyles: ['app.css'] }));
    await Promise.resolve();
    expect(document.head.querySelectorAll('[data-tailwind-output]')).toHaveLength(1);
  });

  // The real runtime starts when it is first imported and the module is cached after that, so
  // this is the one test that loads it: a second load would write no sheet.
  it('writes the css the real runtime generates between the entry and a component css file', async () => {
    const entry = style('app.css', '@import "tailwindcss"; .card{color:red}', { tailwind: true });
    const handle = createMessageHandler({ post: vi.fn() }, () => {}, createStyleStarter(document));
    handle(
      loadMessage({
        tailwind: true,
        modules: [
          {
            path: 'card.tsx',
            code: `require('./card.css');
              const own = document.createElement('style');
              own.setAttribute('data-own', '');
              document.head.append(own);
              exports.default = 1;`,
            imports: { './card.css': { kind: 'file', path: 'card.css' } },
          },
        ],
        styles: [entry, style('card.css', '.card{color:blue}')],
        globalStyles: ['app.css'],
        components: [
          { ref: { file: 'card.tsx', exportName: 'default' }, name: 'Card', unresolvedImports: [] },
        ],
      }),
    );
    // A React 19 hoisted style goes first in the head, while the runtime is still loading.
    const hoisted = document.createElement('style');
    hoisted.setAttribute('data-hoisted', '');
    document.head.prepend(hoisted);
    // The runtime's own sheet is the one style that isn't a file of the project, nor either of the
    // two above, nor the anchor that held its place.
    const isRuntime = (el: Element) =>
      !el.hasAttribute('data-path') &&
      !el.hasAttribute('data-own') &&
      !el.hasAttribute('data-hoisted');
    await vi.waitFor(() => {
      const runtime = [...document.head.children].filter(isRuntime);
      expect(runtime).toHaveLength(1);
      expect(runtime[0]?.hasAttribute('data-tailwind-output')).toBe(false);
      expect(runtime[0]?.textContent).toContain('color: red');
    });
    const order = [...document.head.children].map(
      (el) =>
        el.getAttribute('data-path') ??
        (el.hasAttribute('data-hoisted')
          ? 'hoisted'
          : el.hasAttribute('data-own')
            ? 'own'
            : 'runtime'),
    );
    expect(order).toEqual(['hoisted', 'app.css', 'runtime', 'card.css', 'own']);
  });

  it('moves nothing when the runtime adds no sheet of its own', async () => {
    // Already loaded, so importing it again runs nothing and writes no sheet.
    await import('@tailwindcss/browser');
    document.head.replaceChildren();
    const start = createStyleStarter(document);
    const require = start(
      loadMessage({
        tailwind: true,
        styles: [
          style('app.css', '@import "tailwindcss";', { tailwind: true }),
          style('c.css', 'c{}'),
        ],
        globalStyles: ['app.css'],
      }),
    );
    const link = document.createElement('link');
    link.setAttribute('rel', 'stylesheet');
    document.head.append(link);
    require('c.css');
    await new Promise((resolve) => setTimeout(resolve, 20));
    const order = [...document.head.children].map(
      (el) => el.getAttribute('data-path') ?? (el === link ? 'link' : 'anchor'),
    );
    expect(order).toEqual(['app.css', 'anchor', 'link', 'c.css']);
  });

  it('reports a runtime that fails to load', async () => {
    const onTailwindError = vi.fn();
    const start = createStyleStarter(document, {
      loadTailwind: () => Promise.reject(new Error('chunk gone')),
      onTailwindError,
    });
    start(loadMessage({ tailwind: true, styles: [tw], globalStyles: ['app.css'] }));
    await vi.waitFor(() => expect(onTailwindError).toHaveBeenCalledWith('chunk gone'));
  });

  it('reports a runtime that fails with something that is not an Error', async () => {
    const onTailwindError = vi.fn();
    const start = createStyleStarter(document, {
      loadTailwind: () => Promise.reject('nope'),
      onTailwindError,
    });
    start(loadMessage({ tailwind: true, styles: [tw], globalStyles: ['app.css'] }));
    await vi.waitFor(() => expect(onTailwindError).toHaveBeenCalledWith('nope'));
  });
});

describe('with the loader', () => {
  const mod = (path: string, code: string, imports: CompiledModule['imports']): CompiledModule => ({
    path,
    code,
    imports,
  });

  it('applies the globals before a module runs, and a component css when it is required', () => {
    const seen: string[] = [];
    (globalThis as Record<string, unknown>).__seen = () =>
      seen.push(
        applied()
          .map((s) => s.css)
          .join('|'),
      );
    const handle = createMessageHandler({ post: vi.fn() }, () => {}, createStyleStarter(document));
    handle(
      loadMessage({
        modules: [
          mod('a.tsx', `__seen(); require('./a.css'); __seen(); exports.default = 1;`, {
            './a.css': { kind: 'file', path: 'a.css' },
          }),
        ],
        styles: [
          style('g.css', 'g{}'),
          style('a.css', 'a{}', { imports: ['base.css'] }),
          style('base.css', 'base{}'),
        ],
        globalStyles: ['g.css'],
        components: [
          { ref: { file: 'a.tsx', exportName: 'default' }, name: 'A', unresolvedImports: [] },
        ],
      }),
    );
    delete (globalThis as Record<string, unknown>).__seen;
    expect(seen).toEqual(['g{}', 'g{}|base{}|a{}']);
  });

  it('keeps the hook given to the handler when no style starter is', () => {
    const onStyleRequired = vi.fn();
    const handle = createMessageHandler({ post: vi.fn(), onStyleRequired });
    handle(
      loadMessage({
        modules: [
          mod('a.tsx', `require('./a.css'); exports.default = 1;`, {
            './a.css': { kind: 'file', path: 'a.css' },
          }),
        ],
        styles: [style('a.css', 'a{}')],
        components: [
          { ref: { file: 'a.tsx', exportName: 'default' }, name: 'A', unresolvedImports: [] },
        ],
      }),
    );
    expect(onStyleRequired).toHaveBeenCalledWith('a.css');
  });
});
