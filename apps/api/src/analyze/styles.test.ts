import { readFileSync } from 'node:fs';
import { compiledStyleSchema, type PathAlias, type TextFile } from '@screen-compiler/shared';
import { describe, expect, it } from 'vitest';
import { analyzeStyles } from './styles.ts';

const ALIASES: PathAlias[] = [{ prefix: '@/', target: 'src/' }];

function css(path: string, content: string): TextFile {
  return { kind: 'css', path, content };
}

function fixture(name: string): string {
  return readFileSync(new URL(`../../../../fixtures/components/${name}`, import.meta.url), 'utf8');
}

function only(files: TextFile[], assets: string[] = [], aliases = ALIASES) {
  const { styles, diagnostics } = analyzeStyles(files, assets, aliases);
  expect(diagnostics).toEqual([]);
  return styles;
}

describe('analyzeStyles: plain css', () => {
  it('keeps class names and gives no class map', () => {
    const [style] = only([css('src/a.css', '.fx-button { color: red; }')]);
    expect(style?.css).toContain('.fx-button');
    expect(style?.classMap).toBeUndefined();
    expect(style?.urls).toEqual([]);
    expect(style?.imports).toEqual([]);
    expect(style?.tailwind).toBe(false);
  });

  it('answers with one style for every css file and ignores source files', () => {
    const styles = only([
      css('src/a.css', '.a { color: red }'),
      { kind: 'source', path: 'src/x.ts', content: 'export {}' },
      css('src/b.css', '.b { color: blue }'),
    ]);
    expect(styles.map((style) => style.path)).toEqual(['src/a.css', 'src/b.css']);
  });

  it('gives styles the shared contract accepts', () => {
    const styles = only(
      [
        css('src/styles/global.css', fixture('styles/global.css')),
        css('src/Card.module.css', fixture('Card.module.css')),
        css('src/styles/tailwind.css', fixture('styles/tailwind.css')),
      ],
      ['src/assets/avatar.svg'],
    );
    for (const style of styles) {
      expect(compiledStyleSchema.safeParse(style).success).toBe(true);
    }
  });
});

describe('analyzeStyles: css modules', () => {
  const card = fixture('Card.module.css');

  it('scopes the classes and maps each local name to its scoped name', () => {
    const [style] = only([css('src/components/Card.module.css', card)]);
    const map = style?.classMap ?? {};
    expect(Object.keys(map).sort()).toEqual(
      ['card', 'elevation0', 'elevation1', 'elevation2', 'footer', 'padded', 'title'].sort(),
    );
    for (const [local, scoped] of Object.entries(map)) {
      expect(scoped).not.toBe(local);
      expect(scoped.endsWith(`_${local}`)).toBe(true);
      expect(style?.css).toContain(`.${scoped}`);
    }
    expect(style?.css).not.toMatch(/\.card\b/);
  });

  it('scopes the same names differently in different files and the same way every time', () => {
    const a1 = only([css('src/A.module.css', '.box { color: red }')])[0];
    const a2 = only([css('src/A.module.css', '.box { color: red }')])[0];
    const b = only([css('src/B.module.css', '.box { color: red }')])[0];
    expect(a1?.classMap).toEqual(a2?.classMap);
    expect(a1?.classMap?.box).not.toBe(b?.classMap?.box);
  });

  it('keeps :global classes as written', () => {
    const [style] = only([css('src/A.module.css', ':global(.keep) .own { color: red }')]);
    expect(style?.classMap).toHaveProperty('own');
    expect(style?.classMap).not.toHaveProperty('keep');
    expect(style?.css).toContain('.keep');
  });

  it('puts composed local classes in the scoped name list', () => {
    const [style] = only([
      css('src/A.module.css', '.base { color: red } .main { composes: base; margin: 0 }'),
    ]);
    const map = style?.classMap ?? {};
    expect(map.main?.split(' ')).toEqual([expect.stringMatching(/_main$/), map.base]);
  });

  it('gives a plain .css file no class map even when it looks like a module', () => {
    const [style] = only([css('src/modulecss.css', '.a { color: red }')]);
    expect(style?.classMap).toBeUndefined();
  });
});

describe('analyzeStyles: url()', () => {
  it('replaces an uploaded asset with a placeholder and lists its path', () => {
    const [style] = only(
      [css('src/components/styles/global.css', fixture('styles/global.css'))],
      ['src/components/assets/avatar.svg', 'src/components/assets/fixture-sans.woff2'],
    );
    expect(style?.urls).toHaveLength(2);
    const paths = style?.urls.map((url) => url.path);
    expect(paths).toEqual([
      'src/components/assets/fixture-sans.woff2',
      'src/components/assets/avatar.svg',
    ]);
    for (const { placeholder } of style?.urls ?? []) {
      expect(style?.css).toContain(placeholder);
    }
    expect(style?.css).not.toContain('fixture-sans.woff2');
    expect(style?.css).not.toContain('avatar.svg');
  });

  it('lists null for a reference that is not an uploaded asset and leaves it as written', () => {
    const [style] = only(
      [
        css(
          'src/a.css',
          [
            '.a { background: url(https://example.com/x.png) }',
            '.b { background: url("./missing.png") }',
            '.c { background: url(data:image/png;base64,AA==) }',
            '.d { background: url(#fragment) }',
          ].join('\n'),
        ),
      ],
      ['src/other.png'],
    );
    expect(style?.urls.map((url) => url.path)).toEqual([null, null, null, null]);
    expect(style?.css).toContain('https://example.com/x.png');
    expect(style?.css).toContain('./missing.png');
    expect(style?.css).toContain('data:image/png;base64,AA==');
    expect(style?.css).toContain('#fragment');
    for (const { placeholder } of style?.urls ?? []) {
      expect(style?.css).toContain(placeholder);
    }
  });

  it('resolves through aliases, bare names and parent folders, ignoring query and fragment', () => {
    const [style] = only(
      [
        css(
          'src/ui/a.css',
          [
            '.a { background: url(@/img/one.png) }',
            '.b { background: url(two.png) }',
            '.c { background: url("../img/three.png?v=2#x") }',
          ].join('\n'),
        ),
      ],
      ['src/img/one.png', 'src/ui/two.png', 'src/img/three.png'],
    );
    expect(style?.urls.map((url) => url.path)).toEqual([
      'src/img/one.png',
      'src/ui/two.png',
      'src/img/three.png',
    ]);
  });

  it('uses one placeholder for an asset used twice', () => {
    const [style] = only(
      [css('src/a.css', '.a { background: url(x.png) } .b { background: url("./x.png") }')],
      ['src/x.png'],
    );
    expect(style?.urls).toHaveLength(1);
    const placeholder = style?.urls[0]?.placeholder ?? '';
    expect(style?.css.split(placeholder)).toHaveLength(2); // lightningcss merges the two rules
  });

  it('numbers placeholders so that none is the prefix of another', () => {
    const rules = Array.from({ length: 12 }, (_, i) => `.a${i} { background: url(i${i}.png) }`);
    const [style] = only(
      [css('src/a.css', rules.join('\n'))],
      Array.from({ length: 12 }, (_, i) => `src/i${i}.png`),
    );
    const placeholders = style?.urls.map((url) => url.placeholder) ?? [];
    expect(new Set(placeholders).size).toBe(12);
    for (const a of placeholders) {
      for (const b of placeholders) {
        if (a !== b) expect(a.startsWith(b)).toBe(false);
      }
    }
  });

  it('handles url() inside a css module', () => {
    const [style] = only([css('src/A.module.css', '.a { background: url(x.png) }')], ['src/x.png']);
    expect(style?.urls).toEqual([{ placeholder: expect.any(String), path: 'src/x.png' }]);
    expect(style?.classMap).toHaveProperty('a');
  });
});

describe('analyzeStyles: @import', () => {
  it('lists the uploaded css files it imports and takes the rule out', () => {
    const [, , style] = only([
      css('src/base/reset.css', 'body { margin: 0 }'),
      css('src/theme.css', ':root { --a: 1 }'),
      css(
        'src/base/main.css',
        '@import "./reset.css";\n@import url("../theme.css");\n.main { color: red }',
      ),
    ]);
    expect(style?.imports).toEqual(['src/base/reset.css', 'src/theme.css']);
    expect(style?.css).not.toContain('@import');
    expect(style?.css).toContain('.main');
  });

  it('resolves through aliases and bare names, and lists a file once', () => {
    const style = only([
      css('src/a/vars.css', ':root { --a: 1 }'),
      css('src/b/more.css', '.m { color: red }'),
      css('src/main.css', '@import "@/a/vars"; @import "@/a/vars.css"; @import "b/more.css";'),
    ])[2];
    expect(style?.imports).toEqual(['src/a/vars.css', 'src/b/more.css']);
  });

  it('leaves an import of something that was not uploaded as written', () => {
    const [style] = only([
      css(
        'src/a.css',
        '@import "https://fonts.example.com/f.css";\n@import "./missing.css";\n.a { color: red }',
      ),
    ]);
    expect(style?.imports).toEqual([]);
    expect(style?.css).toContain('@import "https://fonts.example.com/f.css"');
    expect(style?.css).toContain('@import "./missing.css"');
  });

  it('does not list a file as importing itself', () => {
    const [style] = only([css('src/a.css', '@import "./a.css"; .a { color: red }')]);
    expect(style?.imports).toEqual([]);
  });

  it('does not take the url() of an @import for an asset', () => {
    const [style] = only(
      [css('src/b.css', '.b { color: red }'), css('src/a.css', '@import url(./b.css);')],
      ['src/b.css'],
    );
    expect(style).toBeDefined();
    const a = analyzeStyles(
      [css('src/b.css', '.b { color: red }'), css('src/a.css', '@import url(./b.css);')],
      ['src/b.css'],
      ALIASES,
    ).styles[1];
    expect(a?.urls).toEqual([]);
    expect(a?.imports).toEqual(['src/b.css']);
  });
});

describe('analyzeStyles: tailwind', () => {
  it('is true only for files with @import "tailwindcss"', () => {
    const styles = only([
      css('src/styles/tailwind.css', fixture('styles/tailwind.css')),
      css('src/a.css', '.a { color: red }'),
      css('src/b.css', '@import "tailwindcss/theme.css"; .b { color: red }'),
      css('src/c.css', "/* @import 'tailwindcss'; */ .c { color: red }"),
      css('src/d.css', '.d::after { content: \'@import "tailwindcss"\' }'),
      css('src/e.css', "@import 'tailwindcss';\n@import url(tailwindcss);"),
    ]);
    expect(styles.map((style) => style.tailwind)).toEqual([true, false, false, false, false, true]);
  });

  it('keeps the import and the @theme block for Tailwind, and does not list it as an import', () => {
    const [style] = only([css('src/styles/tailwind.css', fixture('styles/tailwind.css'))]);
    expect(style?.css).toContain('@import "tailwindcss"');
    expect(style?.css).toContain('@theme');
    expect(style?.css).toContain('--color-brand');
    expect(style?.imports).toEqual([]);
  });

  it('keeps Tailwind at-rules that lightningcss does not know', () => {
    const [style] = only([
      css(
        'src/t.css',
        '@import "tailwindcss";\n@custom-variant dark (&:where(.dark, .dark *));\n@utility tab-4 { tab-size: 4; }\n.a { @apply p-4; }',
      ),
    ]);
    expect(style?.tailwind).toBe(true);
    expect(style?.css).toContain('@custom-variant');
    expect(style?.css).toContain('@utility');
  });
});

describe('analyzeStyles: broken css', () => {
  it('reports a diagnostic at the error and leaves the file as written', () => {
    const content = '.a { color: red }\n.b { color: }}}';
    const { styles, diagnostics } = analyzeStyles([css('src/a.css', content)], [], ALIASES);
    expect(styles).toEqual([
      { path: 'src/a.css', css: content, urls: [], imports: [], tailwind: false },
    ]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ path: 'src/a.css', line: 2, severity: 'error' });
    expect(diagnostics[0]?.column).toBeGreaterThanOrEqual(1);
    expect(diagnostics[0]?.message).not.toBe('');
  });

  it('does not stop the other files', () => {
    const { styles, diagnostics } = analyzeStyles(
      [css('src/bad.css', '.b { color: }}}'), css('src/ok.css', '.ok { color: red }')],
      [],
      ALIASES,
    );
    expect(diagnostics).toHaveLength(1);
    expect(styles[1]?.css).toContain('.ok');
  });
});
