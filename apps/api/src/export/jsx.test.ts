import type { GroupNode, InstanceNode, LayoutNode, PropValue } from '@screen-compiler/shared';
import { groupStyle } from '@screen-compiler/shared';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { layoutToJsx } from './jsx.ts';

function group(overrides: Partial<GroupNode> = {}): GroupNode {
  return {
    type: 'group',
    id: 'g',
    direction: 'column',
    gap: 0,
    padding: 0,
    align: 'start',
    justify: 'start',
    wrap: false,
    grow: false,
    children: [],
    ...overrides,
  };
}

function instance(
  props: Record<string, PropValue> = {},
  overrides: Partial<InstanceNode> = {},
): InstanceNode {
  return {
    type: 'instance',
    id: 'i',
    component: { file: 'src/components/Card.tsx', exportName: 'Card' },
    props,
    children: null,
    grow: false,
    ...overrides,
  };
}

const nameOf = (): string => 'Card';

interface Element {
  type: unknown;
  props: Record<string, unknown> | null;
  children: unknown[];
}

/** Compiles the generated JSX and evaluates it with a stub createElement. */
function evaluate(root: LayoutNode): Element {
  const jsx = layoutToJsx(root as GroupNode, nameOf);
  const source = `const element = ${jsx};\nreturn element;`;
  const { outputText, diagnostics } = ts.transpileModule(source, {
    reportDiagnostics: true,
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
    fileName: 'screen.tsx',
  });
  expect(diagnostics).toEqual([]);
  const createElement = (type: unknown, props: Element['props'], ...children: unknown[]) => ({
    type,
    props,
    children,
  });
  const run = new Function('React', 'Card', outputText) as (
    react: { createElement: typeof createElement; Fragment: string },
    card: string,
  ) => Element;
  return run({ createElement, Fragment: 'Fragment' }, 'Card');
}

describe('layoutToJsx: groups', () => {
  it('writes a group as a div with groupStyle values, children nested', () => {
    const root = group({
      direction: 'row',
      gap: 8,
      padding: 4,
      align: 'center',
      justify: 'space-between',
      wrap: true,
      children: [group({ id: 'inner', grow: true }), instance()],
    });
    const out = evaluate(root);
    expect(out.type).toBe('div');
    expect(out.props).toEqual({ style: groupStyle(root) });
    expect(out.children).toHaveLength(2);
    const [inner, card] = out.children as Element[];
    expect(inner?.props).toEqual({ style: groupStyle(group({ grow: true })) });
    expect(card?.type).toBe('Card');
  });

  it('self-closes an empty group', () => {
    expect(layoutToJsx(group(), nameOf)).toMatch(/^<div style=\{\{.*\}\} \/>$/);
  });
});

describe('layoutToJsx: grow', () => {
  it('wraps a growing instance in a div with growWrapperStyle', () => {
    const out = evaluate(group({ children: [instance({}, { grow: true })] }));
    const [wrapper] = out.children as Element[];
    expect(wrapper?.type).toBe('div');
    expect(wrapper?.props).toEqual({ style: { flex: 1, minWidth: 0 } });
    expect((wrapper?.children[0] as Element).type).toBe('Card');
  });

  it('does not wrap an instance that does not grow', () => {
    const out = evaluate(group({ children: [instance()] }));
    expect((out.children[0] as Element).type).toBe('Card');
  });
});

describe('layoutToJsx: props', () => {
  const awkward = ' a  "quoted" \'single\' {brace} <tag> \\ \n\t  `tick` ${x} ';

  function propsOf(props: Record<string, PropValue>): Record<string, unknown> {
    const out = evaluate(group({ children: [instance(props)] }));
    return (out.children[0] as Element).props ?? {};
  }

  it('writes strings and node text as exact string expressions', () => {
    expect(
      layoutToJsx(group({ children: [instance({ a: { kind: 'string', value: 'hi' } })] }), nameOf),
    ).toContain('<Card a={"hi"} />');
    expect(
      propsOf({
        s: { kind: 'string', value: awkward },
        n: { kind: 'node', value: awkward },
        e: { kind: 'enum', value: awkward },
      }),
    ).toEqual({ s: awkward, n: awkward, e: awkward });
  });

  it('escapes line and paragraph separators in the source', () => {
    const jsx = layoutToJsx(
      group({
        children: [instance({ a: { kind: 'string', value: String.fromCharCode(0x2028, 0x2029) } })],
      }),
      nameOf,
    );
    expect(jsx).toContain('a={"\\u2028\\u2029"}');
  });

  it('writes numbers, booleans and numeric enums as expressions', () => {
    expect(
      propsOf({
        n: { kind: 'number', value: -1.5 },
        z: { kind: 'number', value: -0 },
        t: { kind: 'boolean', value: true },
        f: { kind: 'boolean', value: false },
        e: { kind: 'enum', value: 3 },
      }),
    ).toEqual({ n: -1.5, z: -0, t: true, f: false, e: 3 });
  });

  it('writes json values as literals, keeping odd keys as own properties', () => {
    const value = JSON.parse(
      '{"a":[1,"x",null,{"b":false}],"__proto__":{"p":1},"k y":"<v>"}',
    ) as never;
    const actual = propsOf({ j: { kind: 'json', value } }).j as Record<string, unknown>;
    expect(Object.keys(actual)).toEqual(['a', '__proto__', 'k y']);
    expect(Object.getPrototypeOf(actual)).toBe(Object.prototype);
    expect(JSON.stringify(actual)).toBe(JSON.stringify(value));
  });

  it('writes an element prop as an empty fragment', () => {
    const el = propsOf({ icon: { kind: 'element' } }).icon as Element;
    expect(el.type).toBe('Fragment');
    expect(el.children).toEqual([]);
    expect(
      layoutToJsx(group({ children: [instance({ icon: { kind: 'element' } })] }), nameOf),
    ).toContain('icon={<></>}');
  });

  it('writes function props as () => {} or () => value, async when isAsync', () => {
    const jsx = layoutToJsx(
      group({
        children: [
          instance({
            a: { kind: 'function', isAsync: false },
            b: { kind: 'function', isAsync: true },
            c: { kind: 'function', isAsync: false, returns: 'x' },
            d: { kind: 'function', isAsync: true, returns: { k: 1 } },
            e: { kind: 'function', isAsync: false, returns: null },
          }),
        ],
      }),
      nameOf,
    );
    expect(jsx).toContain('a={() => {}}');
    expect(jsx).toContain('b={async () => {}}');
    expect(jsx).toContain('c={() => "x"}');
    expect(jsx).toContain('d={async () => ({"k":1})}');
    expect(jsx).toContain('e={() => null}');
    const props = propsOf({
      a: { kind: 'function', isAsync: false },
      c: { kind: 'function', isAsync: false, returns: 'x' },
      d: { kind: 'function', isAsync: false, returns: { k: 1 } },
    }) as Record<string, () => unknown>;
    expect(props.a?.()).toBeUndefined();
    expect(props.c?.()).toBe('x');
    expect(props.d?.()).toEqual({ k: 1 });
  });

  it('leaves unset props out', () => {
    const jsx = layoutToJsx(group({ children: [instance({})] }), nameOf);
    expect(jsx).toContain('<Card />');
  });
});

describe('layoutToJsx: children', () => {
  it('writes text children as a string expression', () => {
    const text = '  <b>"hi"</b> {x}\n  ';
    const out = evaluate(group({ children: [instance({}, { children: text })] }));
    expect((out.children[0] as Element).children).toEqual([text]);
  });

  it('nests node children as JSX', () => {
    const out = evaluate(
      group({
        children: [
          instance({}, { children: [instance({ a: { kind: 'string', value: 'in' } }), group()] }),
        ],
      }),
    );
    const card = out.children[0] as Element;
    expect(card.children).toHaveLength(2);
    expect((card.children[0] as Element).props).toEqual({ a: 'in' });
    expect((card.children[1] as Element).type).toBe('div');
  });

  it('self-closes an instance with no children or an empty list', () => {
    expect(layoutToJsx(group({ children: [instance({}, { children: [] })] }), nameOf)).toContain(
      '<Card />',
    );
  });

  it('uses the name the caller chose for each component', () => {
    const jsx = layoutToJsx(group({ children: [instance()] }), (ref) => `${ref.exportName}2`);
    expect(jsx).toContain('<Card2 />');
  });
});

describe('layoutToJsx: untrusted names', () => {
  const value: PropValue = { kind: 'string', value: 'x' };

  it.each(['a={evil()} b', 'a>b', 'a/b', 'a b', '', '1a', 'a"b', '{...x}'])(
    'throws on the prop name %j',
    (key) => {
      expect(() => layoutToJsx(group({ children: [instance({ [key]: value })] }), nameOf)).toThrow(
        /prop name/i,
      );
    },
  );

  it('accepts identifier and hyphenated prop names', () => {
    const out = evaluate(
      group({ children: [instance({ $a: value, _b2: value, 'aria-label': value })] }),
    );
    expect((out.children[0] as Element).props).toEqual({ $a: 'x', _b2: 'x', 'aria-label': 'x' });
  });

  it.each(['Card x={evil()}', 'A.B', 'a>b', '', '1A'])(
    'throws on the component name %j',
    (name) => {
      expect(() => layoutToJsx(group({ children: [instance()] }), () => name)).toThrow(
        /component name/i,
      );
    },
  );
});
