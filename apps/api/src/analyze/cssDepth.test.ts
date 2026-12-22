import { describe, expect, test } from 'vitest';
import { MAX_CSS_DEPTH, nestsTooDeeply } from './cssDepth.ts';
import { analyzeStyles } from './styles.ts';

const deep = (opener: string, times = MAX_CSS_DEPTH + 1) => opener.repeat(times);

describe('nestsTooDeeply', () => {
  test.each(['{', '(', '['])('counts open %s blocks', (opener) => {
    expect(nestsTooDeeply(deep(opener, MAX_CSS_DEPTH))).toBe(false);
    expect(nestsTooDeeply(deep(opener))).toBe(true);
  });

  test('a closed block no longer counts', () => {
    expect(nestsTooDeeply('a { b: c(d[e]) }\n'.repeat(1_000))).toBe(false);
  });

  // lightningcss ignores a closer that doesn't match the open block, so it can't be used to
  // hide how deep the nesting is.
  test.each(['{)', '{]', '({}', '(}'])(
    'a closer that matches no open block closes nothing: %s',
    (part) => {
      expect(nestsTooDeeply(deep(part))).toBe(true);
    },
  );

  // Each of these hides its closing bracket from a plain bracket count.
  test.each([
    ['a comment', '{/*}*/'],
    ['a double-quoted string', '{"}"'],
    ['a single-quoted string', "{'}'"],
    ['a string with an escaped quote', '{"\\"}"'],
    ['a string continued over a line', '{"\\\n}"'],
    ['an escape', '{\\}'],
    ['an unquoted url', '{url(})'],
    ['a url written with escapes', '{u\\72 l(})'],
    ['a url after a sign', '{+url(})'],
  ])('a closer inside %s closes nothing', (_name, part) => {
    expect(nestsTooDeeply(deep(part))).toBe(true);
  });

  // And these look like the start of a comment or string, which would hide the openers after it.
  test.each([
    ['an unquoted url', 'url(/*)'],
    ['an escaped url', '\\75rl(x")'],
    ['a url after <!--', '<!--url(/*)'],
  ])('an opener after %s still counts', (_name, start) => {
    expect(nestsTooDeeply(start + deep('{'))).toBe(true);
  });

  // Here "url(" is no url token, so what follows it is read as ordinary CSS.
  test.each([
    ['a hash', '#url('],
    ['an at-rule', '@url('],
    ['a unit', '1url('],
    ['a unit of a number with an exponent', '1e+5url('],
    ['the end of a longer name', 'myurl('],
  ])('"url(" after %s opens an ordinary block', (_name, start) => {
    expect(nestsTooDeeply(`{${start}/*)}*/`.repeat(MAX_CSS_DEPTH))).toBe(true);
  });

  test('brackets inside comments, strings and urls don’t count', () => {
    const open = deep('{(', 200);
    expect(nestsTooDeeply(`/* ${open} */ a { content: "${open}"; src: url(x${open}) }`)).toBe(
      false,
    );
  });

  test('a string cut off by a line end stops there', () => {
    expect(nestsTooDeeply(`a { content: "oops\n}${deep('{')}`)).toBe(true);
  });
});

describe('analyzeStyles on deeply nested CSS', () => {
  // Without the check, each of these ends the whole process: lightningcss recurses on the native
  // stack, which no worker limit or try/catch can contain.
  test.each(['.a{', '@media all{', ':not(', 'a{width:calc('])(
    'reports %s nested past the limit instead of parsing it',
    (opener) => {
      const content = opener.repeat(20_000);

      const result = analyzeStyles([{ kind: 'css', path: 'src/deep.css', content }], [], []);

      expect(result.diagnostics).toEqual([
        {
          path: 'src/deep.css',
          line: 1,
          column: 1,
          severity: 'error',
          message: `The CSS nests more than ${MAX_CSS_DEPTH} blocks deep, so it wasn’t processed.`,
        },
      ]);
      expect(result.styles).toEqual([
        { path: 'src/deep.css', css: content, urls: [], imports: [], tailwind: false },
      ]);
    },
  );

  test.each(['src/a.css', 'src/a.module.css'])(
    'still processes %s nested right up to the limit',
    (path) => {
      for (const [open, close] of [
        ['.a{', '}'],
        ['@media all{', '}'],
      ] as const) {
        const content = `${open.repeat(MAX_CSS_DEPTH - 1)}.b{color:red}${close.repeat(MAX_CSS_DEPTH - 1)}`;
        const result = analyzeStyles([{ kind: 'css', path, content }], [], []);
        expect(result.diagnostics).toEqual([]);
      }
    },
  );
});
