import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The contrast of the editor's tokens (spec/SPEC-editor-design.md, "Tokens"), worked out from
// theme.css and Tailwind's own palette. axe doesn't check borders or focus rings, so this does.

type Rgba = [r: number, g: number, b: number, a: number];

const theme = readFileSync(join(import.meta.dirname, 'theme.css'), 'utf8');
const palette = readFileSync(
  join(dirname(createRequire(import.meta.url).resolve('tailwindcss/package.json')), 'theme.css'),
  'utf8',
);
const variables = new Map<string, string>();
const root = /:root \{([\s\S]*?)\n\}/.exec(theme)?.[1] ?? '';
for (const source of [palette, root]) {
  for (const [, name, value] of source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    variables.set(name!, value!.replace(/\s+/g, ' ').trim());
  }
}

/** oklch to sRGB, each channel 0 to 1 and clipped to the gamut. */
function oklch(l: number, c: number, h: number): Rgba {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const gamma = (x: number) => {
    const v = Math.min(1, Math.max(0, x));
    return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  };
  return [
    gamma(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S),
    gamma(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S),
    gamma(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S),
    1,
  ];
}

/** A colour written in one of the ways theme.css and Tailwind's palette use. */
function parse(value: string): Rgba {
  const variable = /^var\((--[\w-]+)\)$/.exec(value);
  if (variable) return token(variable[1]!);
  if (value === '#fff') return [1, 1, 1, 1];
  if (value === '#000') return [0, 0, 0, 1];
  const lch = /^oklch\(([\d.]+)% ([\d.]+) ([\d.]+|none)\)$/.exec(value);
  if (lch)
    return oklch(Number(lch[1]) / 100, Number(lch[2]), lch[3] === 'none' ? 0 : Number(lch[3]));
  const alpha = /^--alpha\((.+) \/ ([\d.]+)%\)$/.exec(value);
  if (alpha) {
    const [r, g, b] = parse(alpha[1]!);
    return [r, g, b, Number(alpha[2]) / 100];
  }
  const mix = /^color-mix\( ?in srgb, (var\(.+?\)) ([\d.]+)%, (var\(.+?\)) ?\)$/.exec(value);
  if (mix) return over(fade(parse(mix[1]!), Number(mix[2]) / 100), parse(mix[3]!));
  throw new Error(`theme.test.ts can't read the colour "${value}"`);
}

function token(name: string): Rgba {
  const value = variables.get(name);
  if (value === undefined) throw new Error(`${name} isn't defined`);
  return parse(value);
}

const fade = ([r, g, b]: Rgba, a: number): Rgba => [r, g, b, a];
const over = ([r, g, b, a]: Rgba, [R, G, B]: Rgba): Rgba => [
  r * a + R * (1 - a),
  g * a + G * (1 - a),
  b * a + B * (1 - a),
  1,
];

function luminance([r, g, b]: Rgba): number {
  const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrast(front: Rgba, back: Rgba): number {
  const a = luminance(over(front, back));
  const b = luminance(back);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const TEXT = 4.5;
const SHAPE = 3;
const white = token('--background');
const tint = (name: string, percent: number) => over(fade(token(name), percent / 100), white);

const PAIRS: [what: string, front: Rgba, back: Rgba, needs: number][] = [
  ['a control’s border', token('--input'), white, SHAPE],
  ['a control’s border on the canvas surround', token('--input'), token('--sidebar'), SHAPE],
  ['the focus ring', token('--ring'), white, SHAPE],
  ['the focus ring on the canvas surround', token('--ring'), token('--sidebar'), SHAPE],
  ['an invalid field’s border', token('--destructive'), white, SHAPE],
  ['the selection outline', token('--selection'), white, SHAPE],
  ['body text', token('--foreground'), white, TEXT],
  ['help and placeholder text', token('--muted-foreground'), white, TEXT],
  ['help text on a hovered row', token('--muted-foreground'), over(token('--accent'), white), TEXT],
  ['help text on the canvas surround', token('--muted-foreground'), token('--sidebar'), TEXT],
  ['a primary button', token('--primary-foreground'), token('--primary'), TEXT],
  ['a hovered primary button', token('--primary-foreground'), tint('--primary', 90), TEXT],
  ['a destructive button', [1, 1, 1, 1], token('--destructive'), TEXT],
  ['a hovered destructive button', [1, 1, 1, 1], tint('--destructive', 90), TEXT],
  ['error text', token('--destructive-foreground'), white, TEXT],
  ['error text in an Alert', token('--destructive-foreground'), tint('--destructive', 4), TEXT],
  ['warning text', token('--warning-foreground'), white, TEXT],
  [
    'warning text on a hovered row',
    token('--warning-foreground'),
    over(token('--accent'), white),
    TEXT,
  ],
  ['warning text in an Alert', token('--warning-foreground'), tint('--warning', 4), TEXT],
  ['selected text', token('--selection-foreground'), token('--selection-muted'), TEXT],
];

describe('the editor’s tokens meet WCAG 2.2 AA', () => {
  it.each(PAIRS)('%s', (_what, front, back, needs) => {
    expect(contrast(front, back)).toBeGreaterThanOrEqual(needs);
  });

  it('works out contrast correctly, and sees coss’s own values fail', () => {
    expect(contrast([0, 0, 0, 1], white)).toBeCloseTo(21, 5);
    // The stock tokens the theme overrides, with the ratios the spec gives.
    expect(contrast(parse('--alpha(var(--color-black) / 10%)'), white)).toBeCloseTo(1.25, 1);
    expect(contrast(parse('var(--color-neutral-400)'), white)).toBeCloseTo(2.58, 1);
    expect(contrast([1, 1, 1, 1], parse('var(--color-red-500)'))).toBeCloseTo(3.81, 1);
  });
});

/** The editor's and the canvas's own code: not src/ui, not src/preview, not the tests. */
const sources = ['editor', 'canvas'].flatMap((folder) => {
  const dir = join(import.meta.dirname, '..', folder);
  return readdirSync(dir)
    .filter((file) => /\.(tsx?|css)$/.test(file) && !/\.test\./.test(file))
    .map((file) => ({ file: `${folder}/${file}`, text: readFileSync(join(dir, file), 'utf8') }));
});

const HUES =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
/** A hex, rgb(), hsl() or oklch() colour, or one of Tailwind's palette (`bg-red-600`). */
const COLOUR = new RegExp(
  `#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\\b|\\b(?:rgb|hsl|oklch)a?\\(|-(?:${HUES})-\\d{2,3}\\b`,
  'gi',
);

const found = (pattern: RegExp) =>
  sources.flatMap(({ file, text }) => (text.match(pattern) ?? []).map((m) => `${file}: ${m}`));

describe('the editor and the canvas take their look from src/ui', () => {
  it('has no colour literal', () => {
    expect(sources.length).toBeGreaterThan(10);
    expect('color: #fff; rgba(0, 0, 0, 0.5); bg-red-600; var(--color-blue-100)').toMatch(COLOUR);
    expect(found(COLOUR)).toEqual([]);
  });

  it('has no control with the browser’s default look', () => {
    expect(found(/<(?:button|select|textarea)\b/g)).toEqual([]);
    // The project menu's file input, which is never shown.
    expect(found(/<input\b/g)).toEqual(['editor/ProjectMenu.tsx: <input']);
  });
});
