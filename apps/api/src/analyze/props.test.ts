import type { ComponentSpec, PropSpec, TextFile } from '@screen-compiler/shared';
import { describe, expect, it } from 'vitest';
import { findComponents } from './components.ts';
import { fixtureRequest } from './fixtureFiles.ts';

type Row = [name: string, required: boolean, kind: string];

const rows = (component: ComponentSpec | undefined): Row[] =>
  (component?.props ?? []).map((prop) => [prop.name, prop.required, prop.kind]);

function analyze(files: Record<string, string>): Map<string, ComponentSpec> {
  const textFiles: TextFile[] = Object.entries(files).map(([path, content]) => ({
    kind: 'source',
    path,
    content,
  }));
  const { components } = findComponents({ files: textFiles, assetPaths: [], aliases: [] });
  return new Map(components.map((component) => [component.name, component]));
}

/** The props of one component written as `export function C(props: <type>)`. */
function propsOf(type: string, declarations = ''): PropSpec[] {
  const found = analyze({
    'src/a.tsx': `${declarations}\nexport function C(props: ${type}) { return <p />; }`,
  }).get('C');
  return found?.props ?? [];
}

describe('props of the fixture components', () => {
  const { components } = findComponents(fixtureRequest());
  const byName = new Map(components.map((component) => [component.name, component]));

  it('gives every prop the kind the fixtures README lists', () => {
    const expected: Record<string, { children: string; props: Row[] }> = {
      Button: {
        children: 'none',
        props: [
          ['label', true, 'string'],
          ['variant', false, 'enum'],
          ['size', false, 'enum'],
          ['disabled', false, 'boolean'],
          ['badgeCount', false, 'number'],
          ['onPress', false, 'function'],
        ],
      },
      Card: {
        children: 'required',
        props: [
          ['title', true, 'string'],
          ['padded', false, 'boolean'],
          ['elevation', false, 'enum'],
          ['footer', false, 'node'],
        ],
      },
      Counter: {
        children: 'none',
        props: [
          ['start', true, 'number'],
          ['step', false, 'number'],
          ['format', true, 'function'],
          ['label', false, 'string'],
        ],
      },
      Tag: {
        children: 'none',
        props: [
          ['text', true, 'string'],
          ['tone', false, 'enum'],
          ['icon', false, 'element'],
        ],
      },
      Pill: { children: 'none', props: [['text', true, 'string']] },
      Profile: {
        children: 'none',
        props: [
          ['user', true, 'json'],
          ['scores', true, 'json'],
          ['badge', true, 'element'],
          ['onSelect', true, 'function'],
          ['meta', false, 'json'],
          ['summary', false, 'json'],
        ],
      },
      Schedule: {
        children: 'none',
        props: [
          ['status', true, 'unsupported'],
          ['start', true, 'unsupported'],
          ['window', true, 'unsupported'],
          ['end', false, 'unsupported'],
          ['name', false, 'string'],
        ],
      },
      Stack: { children: 'optional', props: [] },
      Frame: { children: 'required', props: [['title', false, 'string']] },
      Wrapper: { children: 'required', props: [] },
      RenderList: {
        children: 'none',
        props: [
          ['items', true, 'json'],
          ['children', true, 'function'],
        ],
      },
      Alpha: { children: 'none', props: [['text', true, 'string']] },
      Beta: { children: 'optional', props: [['note', false, 'string']] },
      Divider: { children: 'none', props: [] },
      Gamma: { children: 'none', props: [['count', true, 'number']] },
      Avatar: {
        children: 'none',
        props: [
          ['alt', true, 'string'],
          ['size', false, 'number'],
        ],
      },
      Heading: {
        children: 'none',
        props: [
          ['text', true, 'string'],
          ['level', false, 'enum'],
        ],
      },
      Banner: {
        children: 'none',
        props: [
          ['message', true, 'string'],
          ['tall', false, 'boolean'],
        ],
      },
      Greeting: { children: 'none', props: [['name', true, 'string']] },
      Chart: {
        children: 'none',
        props: [
          ['values', true, 'json'],
          ['active', false, 'boolean'],
        ],
      },
      TypeOnly: { children: 'none', props: [['text', true, 'string']] },
      Broken: { children: 'none', props: [] },
    };
    expect(Object.keys(expected).sort()).toEqual([...byName.keys()].sort());
    for (const [name, want] of Object.entries(expected)) {
      expect({ name, children: byName.get(name)?.children, props: rows(byName.get(name)) }).toEqual(
        { name, ...want },
      );
    }
  });

  it('keeps enum options in declaration order', () => {
    const options = (component: string, prop: string) =>
      byName.get(component)?.props.find((p) => p.name === prop)?.options;
    expect(options('Button', 'variant')).toEqual(['primary', 'secondary', 'danger']);
    expect(options('Button', 'size')).toEqual(['sm', 'md', 'lg']);
    expect(options('Card', 'elevation')).toEqual([0, 1, 2]);
    expect(options('Tag', 'tone')).toEqual(['neutral', 'info', 'warn']);
    expect(options('Heading', 'level')).toEqual([1, 2, 3]);
    expect(options('Button', 'label')).toBeUndefined();
  });

  it('reads parameter defaults into PropSpec.default', () => {
    const defaults = (name: string) =>
      Object.fromEntries(
        (byName.get(name)?.props ?? []).flatMap((prop) =>
          prop.default === undefined ? [] : [[prop.name, prop.default]],
        ),
      );
    expect(defaults('Button')).toEqual({
      variant: { kind: 'enum', value: 'primary' },
      size: { kind: 'enum', value: 'md' },
      disabled: { kind: 'boolean', value: false },
    });
    expect(defaults('Card')).toEqual({
      padded: { kind: 'boolean', value: true },
      elevation: { kind: 'enum', value: 1 },
    });
    expect(defaults('Counter')).toEqual({ step: { kind: 'number', value: 1 } });
    expect(defaults('Tag')).toEqual({ tone: { kind: 'enum', value: 'neutral' } });
    expect(defaults('Avatar')).toEqual({ size: { kind: 'number', value: 48 } });
    expect(defaults('Schedule')).toEqual({ name: { kind: 'string', value: 'Schedule' } });
    expect(defaults('Beta')).toEqual({ note: { kind: 'string', value: 'none' } });
    expect(defaults('Profile')).toEqual({});
  });

  it("carries a prop's JSDoc and its type as written", () => {
    const prop = (component: string, name: string) =>
      byName.get(component)?.props.find((p) => p.name === name);
    expect(prop('Button', 'label')).toMatchObject({
      description: 'The text on the button.',
      typeText: 'string',
    });
    expect(prop('Button', 'variant')?.typeText).toBe("'primary' | 'secondary' | 'danger'");
    expect(prop('Button', 'onPress')?.typeText).toBe('() => void');
    expect(prop('Profile', 'user')?.typeText).toBe(
      '{ name: string; age: number; address: { city: string; tags: string[] } }',
    );
    expect(prop('Tag', 'tone')?.typeText).toBe('Tone');
  });

  it('gives inline props, and the props of Pill, no description', () => {
    for (const name of ['Frame', 'RenderList', 'Alpha', 'Beta', 'Gamma', 'Pill']) {
      for (const p of byName.get(name)?.props ?? []) expect(p.description).toBeUndefined();
    }
    for (const name of ['Button', 'Card', 'Counter', 'Tag', 'Profile', 'Schedule']) {
      for (const p of byName.get(name)?.props ?? []) expect(p.description).toBeTruthy();
    }
  });

  it('sets typeDefault on every prop whose type can be built', () => {
    for (const component of components) {
      for (const p of component.props) {
        if (p.kind !== 'unsupported') expect(p.typeDefault).toBeDefined();
      }
    }
    expect(byName.get('Card')?.props.find((p) => p.name === 'title')?.typeDefault).toEqual({
      kind: 'string',
      value: 'title',
    });
  });
});

describe('typeDefault on a read prop', () => {
  it('is present for a required and for an optional string prop', () => {
    const [required, optional] = propsOf('{ label: string; hint?: string }');
    expect(required?.typeDefault).toEqual({ kind: 'string', value: 'label' });
    expect(optional?.typeDefault).toEqual({ kind: 'string', value: 'hint' });
  });

  it('is absent for a required prop that cannot be built', () => {
    const [unsupported] = propsOf('{ when: Date }');
    expect(unsupported?.kind).toBe('unsupported');
    expect(unsupported?.typeDefault).toBeUndefined();
  });
});

describe('the ten rules', () => {
  const kinds = (type: string, declarations = '') =>
    propsOf(type, declarations).map((prop) => prop.kind);

  it('strips undefined and null before choosing the kind', () => {
    expect(
      kinds('{ a: string | null; b?: number | undefined; c: boolean | null | undefined }'),
    ).toEqual(['string', 'number', 'boolean']);
  });

  it('marks a prop required unless it is optional', () => {
    expect(propsOf('{ a: string | undefined; b?: string }').map((p) => p.required)).toEqual([
      true,
      false,
    ]);
  });

  it('takes a call signature as a function first, even in a union or an intersection', () => {
    expect(
      kinds(`{
        a: () => void;
        b: (() => void) | undefined;
        c: { (x: number): string; label: string };
        d: ((x: number) => string) | ((y: string) => string);
        e: { (): void } & { x: number };
      }`),
    ).toEqual(['function', 'function', 'function', 'function', 'function']);
  });

  it('reads string, number and boolean, including true | false', () => {
    expect(kinds('{ a: string; b: number; c: boolean; d: true | false; e: true }')).toEqual([
      'string',
      'number',
      'boolean',
      'boolean',
      'boolean',
    ]);
  });

  it('reads a union of string or number literals as an enum, in the order written', () => {
    // 'c' and 3 are seen by the compiler before the unions below, so its own order differs.
    const props = propsOf(
      `{ first: 'c'; a: 'b' | 'c' | 'a'; n: 3 | 1 | 2; mixed: 'x' | 2 | 'y'; t: Tone; o?: Tone | undefined }`,
      "type Tone = 'warm' | 'cold' | 'c';",
    );
    expect(props.map((prop) => [prop.kind, prop.options])).toEqual([
      ['enum', ['c']],
      ['enum', ['b', 'c', 'a']],
      ['enum', [3, 1, 2]],
      ['enum', ['x', 2, 'y']],
      ['enum', ['warm', 'cold', 'c']],
      ['enum', ['warm', 'cold', 'c']],
    ]);
  });

  it('reads aliases and nested unions of literals in the order written', () => {
    const [prop] = propsOf(
      '{ v: Outer }',
      "type Inner = 'z' | 'y';\ntype Outer = 'b' | Inner | 'a';",
    );
    expect(prop?.options).toEqual(['b', 'z', 'y', 'a']);
  });

  it('reads ReactNode as node, and ReactElement and JSX.Element as element', () => {
    expect(
      kinds(
        '{ a: ReactNode; b: ReactElement; c: JSX.Element; d?: ReactNode; e: ReactElement | null }',
        "import type { JSX, ReactElement, ReactNode } from 'react';",
      ),
    ).toEqual(['node', 'element', 'element', 'node', 'element']);
  });

  it('reads a TS enum, Date, Map, Set, symbol, bigint and class instance as unsupported', () => {
    expect(
      kinds(
        `{ a: Color; b: Date; c: Map<string, string>; d: Set<number>; e: symbol; f: bigint; g: Thing; h: Str }`,
        `enum Color { Red, Green }
         enum Str { A = 'a' }
         class Thing { x = 1; }`,
      ),
    ).toEqual([
      'unsupported',
      'unsupported',
      'unsupported',
      'unsupported',
      'unsupported',
      'unsupported',
      'unsupported',
      'unsupported',
    ]);
  });

  it('reads an object or array holding an unsupported value as unsupported', () => {
    expect(
      kinds(
        `{
          a: { when: Date };
          b: Date[];
          c: { deep: { deeper: { big: bigint } } };
          d: Record<string, Map<string, string>>;
          e: [string, Set<number>];
          f: { a: string } | { b: Thing };
          g: { n: number } & { s: symbol };
          h: { color: Color }[];
        }`,
        `enum Color { Red }
         class Thing { x = 1; }`,
      ),
    ).toEqual(Array<string>(8).fill('unsupported'));
  });

  it('reads anything else as json', () => {
    expect(
      kinds(
        `{
          a: string[];
          b: { x: number; y: { z: string } };
          c: Record<string, string>;
          d: string | number;
          e: number | string[];
          f: any;
          g: unknown;
          h: [string, number];
          i: 'a' | true;
          j: \`a\${string}\`;
        }`,
      ),
    ).toEqual(Array<string>(10).fill('json'));
  });

  it('does not search standard library objects such as the DOM for unsupported values', () => {
    expect(kinds('{ a: HTMLElement; b: Promise<string> }')).toEqual(['json', 'json']);
  });

  it('leaves ref and key out of a forwardRef component, and reads the props of memo', () => {
    const components = analyze({
      'src/a.tsx': `import { forwardRef, memo } from 'react';
export const Fwd = forwardRef<HTMLDivElement, { a: string; b?: number }>(function Fwd({ a, b = 3 }, ref) {
  return <div ref={ref}>{a}{b}</div>;
});
export const Memo = memo(({ a = 'x' }: { a?: string }) => <p>{a}</p>);`,
    });
    expect(rows(components.get('Fwd'))).toEqual([
      ['a', true, 'string'],
      ['b', false, 'number'],
    ]);
    expect(components.get('Fwd')?.props[1]?.default).toEqual({ kind: 'number', value: 3 });
    expect(components.get('Memo')?.props[0]?.default).toEqual({ kind: 'string', value: 'x' });
  });
});

describe('children', () => {
  const children = (type: string) =>
    analyze({
      'src/a.tsx': `import type { JSX, ReactElement, ReactNode } from 'react';
export function C(props: ${type}) { return <p />; }`,
    }).get('C');

  it('sets optional or required for node-like children and leaves them out of the props', () => {
    for (const [type, setting] of [
      ['{ children: ReactNode }', 'required'],
      ['{ children?: ReactNode }', 'optional'],
      ['{ children: ReactElement }', 'required'],
      ['{ children?: JSX.Element }', 'optional'],
      ['{ children: ReactNode | undefined }', 'required'],
      ['{ title: string; children: ReactNode }', 'required'],
    ] as const) {
      const component = children(type);
      expect([type, component?.children]).toEqual([type, setting]);
      expect(component?.props.some((prop) => prop.name === 'children')).toBe(false);
    }
  });

  it('is none without children, and treats other children as ordinary props', () => {
    expect(children('{ a: string }')?.children).toBe('none');
    for (const [type, kind] of [
      ['{ children: (item: string) => ReactNode }', 'function'],
      ['{ children: string }', 'string'],
      ['{ children?: string[] }', 'json'],
      ['{ children: number }', 'number'],
    ] as const) {
      const component = children(type);
      expect(component?.children).toBe('none');
      expect(rows(component)).toEqual([['children', !type.includes('?'), kind]]);
    }
  });
});

describe('parameter defaults', () => {
  const defaults = (parameter: string, type: string) =>
    Object.fromEntries(
      (
        analyze({ 'src/a.tsx': `export function C(${parameter}: ${type}) { return <p />; }` }).get(
          'C',
        )?.props ?? []
      ).map((prop) => [prop.name, prop.default]),
    );

  it('reads literal defaults for each kind, through a renamed binding', () => {
    expect(
      defaults(
        `{ s = 'a', n = -2, b = true, e: renamed = 'y', j = { k: [1, 'two', null] }, f = () => {}, g = async () => {} }`,
        `{ s?: string; n?: number; b?: boolean; e?: 'x' | 'y'; j?: { k: unknown[] }; f?: () => void; g?: () => Promise<void> }`,
      ),
    ).toEqual({
      s: { kind: 'string', value: 'a' },
      n: { kind: 'number', value: -2 },
      b: { kind: 'boolean', value: true },
      e: { kind: 'enum', value: 'y' },
      j: { kind: 'json', value: { k: [1, 'two', null] } },
      f: { kind: 'function', isAsync: false },
      g: { kind: 'function', isAsync: true },
    });
  });

  it('leaves out a default that is not a literal of the prop type', () => {
    expect(
      defaults(
        `{ s = String(1), n = NaN, e = 'q', j = { ...other }, p = new Date(), x }`,
        `{ s?: string; n?: number; e?: 'a' | 'b'; j?: object; p?: Date; x?: string }`,
      ),
    ).toEqual({
      s: undefined,
      n: undefined,
      e: undefined,
      j: undefined,
      p: undefined,
      x: undefined,
    });
  });
});

// Components that share a props type each repeat its texts, so long ones are cut short.
describe('very long texts', () => {
  const long = 'x'.repeat(5_000);
  const component = analyze({
    'src/Long.tsx': [
      `/** ${long} */`,
      'export function Long(props: {',
      `  /** ${long} */`,
      `  mode?: '${long}' | 'short';`,
      '}) {',
      '  return <div />;',
      '}',
      '',
    ].join('\n'),
  }).get('Long');

  it('cuts the component’s and the prop’s descriptions at 2,000 characters', () => {
    const cut = `${'x'.repeat(2_000)}…`;
    expect(component?.description).toBe(cut);
    expect(component?.props[0]?.description).toBe(cut);
  });

  it('cuts the type text at 1,000 characters, and leaves the options whole', () => {
    expect(component?.props[0]?.typeText).toBe(`'${'x'.repeat(999)}…`);
    expect(component?.props[0]?.options).toEqual([long, 'short']);
  });
});
