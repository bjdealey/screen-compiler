import type { ComponentSpec, PropSpec, PropValue, TextFile } from '@screen-compiler/shared';
import { describe, expect, it } from 'vitest';
import { findComponents } from './components.ts';
import { fixtureRequest } from './fixtureFiles.ts';

function analyze(source: string): ComponentSpec | undefined {
  const files: TextFile[] = [{ kind: 'source', path: 'src/a.tsx', content: source }];
  return findComponents({ files, assetPaths: [], aliases: [] }).components.find(
    (component) => component.name === 'C',
  );
}

/** The props of one component written as `export function C(props: <type>)`. */
function propsOf(type: string, declarations = ''): PropSpec[] {
  return (
    analyze(`${declarations}\nexport function C(props: ${type}) { return <p />; }`)?.props ?? []
  );
}

/** What a single required prop `p` of the given type is built as. */
function built(type: string, declarations = ''): PropValue | undefined {
  return propsOf(`{ p: ${type} }`, declarations)[0]?.typeDefault;
}

const json = (value: unknown): PropValue => ({ kind: 'json', value }) as PropValue;

describe('built defaults of the fixture components', () => {
  const { components } = findComponents(fixtureRequest());
  const typeDefaults = (name: string) =>
    Object.fromEntries(
      (components.find((component) => component.name === name)?.props ?? []).map((prop) => [
        prop.name,
        prop.typeDefault,
      ]),
    );

  it('builds what the fixtures README lists', () => {
    expect(typeDefaults('Button')).toEqual({
      label: { kind: 'string', value: 'label' },
      variant: { kind: 'enum', value: 'primary' },
      size: { kind: 'enum', value: 'sm' },
      disabled: { kind: 'boolean', value: false },
      badgeCount: { kind: 'number', value: 0 },
      onPress: { kind: 'function', isAsync: false },
    });
    expect(typeDefaults('Card').title).toEqual({ kind: 'string', value: 'title' });
    expect(typeDefaults('Counter')).toEqual({
      start: { kind: 'number', value: 0 },
      step: { kind: 'number', value: 0 },
      format: { kind: 'function', isAsync: false, returns: 'format' },
      label: { kind: 'string', value: 'label' },
    });
    expect(typeDefaults('Tag').text).toEqual({ kind: 'string', value: 'text' });
    expect(typeDefaults('Pill').text).toEqual({ kind: 'string', value: 'text' });
    expect(typeDefaults('Profile')).toEqual({
      user: json({ name: 'name', age: 0, address: { city: 'city', tags: [] } }),
      scores: json([]),
      badge: { kind: 'element' },
      onSelect: { kind: 'function', isAsync: true, returns: false },
      meta: json({}),
      summary: json(0),
    });
    expect(typeDefaults('RenderList')).toEqual({
      items: json([]),
      children: { kind: 'function', isAsync: false, returns: '' },
    });
  });

  it('builds nothing for the props of Schedule that need a value: status, start and window', () => {
    const schedule = components.find((component) => component.name === 'Schedule');
    for (const prop of schedule?.props ?? []) {
      if (['status', 'start', 'window'].includes(prop.name)) {
        expect(prop.typeDefault).toBeUndefined();
      }
    }
    expect(schedule?.props.find((prop) => prop.name === 'name')?.typeDefault).toEqual({
      kind: 'string',
      value: 'name',
    });
    expect(
      schedule?.problems.map((problem) =>
        problem.code === 'REQUIRED_PROP_NEEDS_VALUE' ? problem.prop : problem.code,
      ),
    ).toEqual(['status', 'start', 'window']);
  });

  it('names the prop in the message of a REQUIRED_PROP_NEEDS_VALUE problem', () => {
    const problem = components
      .find((component) => component.name === 'Schedule')
      ?.problems.find((p) => p.code === 'REQUIRED_PROP_NEEDS_VALUE' && p.prop === 'start');
    expect(problem?.message).toContain('start');
    expect(problem?.message).toContain('Schedule');
  });

  it('builds a default for an optional prop whose type can be built', () => {
    const optional = components
      .flatMap((component) => component.props)
      .filter((prop) => !prop.required && prop.kind !== 'unsupported');
    expect(optional.length).toBeGreaterThan(0);
    for (const prop of optional) expect(prop.typeDefault).toBeDefined();
  });
});

describe('the simple kinds', () => {
  it('builds a string as the prop name', () => {
    expect(built('string')).toEqual({ kind: 'string', value: 'p' });
  });

  it('builds a number as 0 and a boolean as false', () => {
    expect(propsOf('{ n: number; b: boolean; t: true | false }').map((x) => x.typeDefault)).toEqual(
      [
        { kind: 'number', value: 0 },
        { kind: 'boolean', value: false },
        { kind: 'boolean', value: false },
      ],
    );
  });

  it('builds an enum as its first option, in the order written', () => {
    expect(built(`'sm' | 'md' | 'lg'`)).toEqual({ kind: 'enum', value: 'sm' });
    expect(built('Size', `type Size = 'xl' | 'a' | 'b';`)).toEqual({ kind: 'enum', value: 'xl' });
    expect(built('2 | 1 | 0')).toEqual({ kind: 'enum', value: 2 });
  });

  it('builds a node as empty text and an element as an empty fragment', () => {
    const imports = `import type { ReactNode, ReactElement, JSX } from 'react';`;
    const props = propsOf('{ n: ReactNode; e: ReactElement; j: JSX.Element }', imports);
    expect(props.map((x) => x.typeDefault)).toEqual([
      { kind: 'node', value: '' },
      { kind: 'element' },
      { kind: 'element' },
    ]);
  });

  it('builds a value for an optional prop too', () => {
    expect(propsOf('{ a?: string; b?: number; c?: string[] }').map((x) => x.typeDefault)).toEqual([
      { kind: 'string', value: 'a' },
      { kind: 'number', value: 0 },
      json([]),
    ]);
  });

  it('builds nothing for an optional prop that cannot be built', () => {
    expect(propsOf('{ when?: Date }').map((x) => x.typeDefault)).toEqual([undefined]);
  });

  it('builds a value for a required prop that has a parameter default, which wins later', () => {
    const component = analyze(
      `export function C({ p = 'x' }: { p: string }) { return <p>{p}</p>; }`,
    );
    expect(component?.props[0]).toMatchObject({
      default: { kind: 'string', value: 'x' },
      typeDefault: { kind: 'string', value: 'p' },
    });
    expect(component?.problems).toEqual([]);
  });
});

describe('json values', () => {
  it('builds an array as []', () => {
    expect(built('string[]')).toEqual(json([]));
    expect(built('readonly number[]')).toEqual(json([]));
    expect(built('Array<{ a: string }>')).toEqual(json([]));
  });

  it('builds an object with its required keys and leaves optional ones out', () => {
    expect(built('{ a: string; b: number; c: boolean; d?: string; e: string[] }')).toEqual(
      json({ a: 'a', b: 0, c: false, e: [] }),
    );
  });

  it('builds an interface and a type alias of one', () => {
    expect(built('Box', 'interface Box { size: number; label: string }')).toEqual(
      json({ size: 0, label: 'label' }),
    );
    expect(built('Box', 'type Box = { size: number } & { label: string };')).toEqual(
      json({ size: 0, label: 'label' }),
    );
  });

  it('builds a Record as an empty object', () => {
    expect(built('Record<string, string>')).toEqual(json({}));
    expect(built(`Record<'a' | 'b', number>`)).toEqual(json({ a: 0, b: 0 }));
  });

  it('builds a tuple from its required elements', () => {
    expect(built('[string, number]')).toEqual(json(['p', 0]));
    expect(built('[string, number?]')).toEqual(json(['p']));
  });

  it('builds literal types as themselves', () => {
    expect(built('{ kind: "box"; n: 3; ok: true }')).toEqual(json({ kind: 'box', n: 3, ok: true }));
  });

  it('builds objects down to a depth of 4 and no further', () => {
    expect(built('{ a: { b: { c: { d: string } } } }')).toEqual(
      json({ a: { b: { c: { d: 'd' } } } }),
    );
    expect(built('{ a: { b: { c: { d: { e: string } } } } }')).toBeUndefined();
    expect(built('{ a: { b: { c: { d?: { e: string } } } } }')).toEqual(
      json({ a: { b: { c: {} } } }),
    );
  });

  it('stops at a type that refers to itself through a required key', () => {
    expect(built('Node', 'interface Node { next: Node }')).toBeUndefined();
    expect(built('Node', 'interface Node { next?: Node; kids: Node[] }')).toEqual(
      json({ kids: [] }),
    );
  });

  it('stops at a tuple that refers to itself, and flags the required prop', () => {
    expect(built('T', 'type T = [T];')).toBeUndefined();
    expect(built('T', 'type T = { a: T }[];')).toEqual(json([]));
    const problems = analyze(
      `type T = [T];\nexport function C(props: { p: T }) { return <p />; }`,
    )?.problems;
    expect(problems?.map((p) => [p.code, 'prop' in p ? p.prop : ''])).toContainEqual([
      'REQUIRED_PROP_NEEDS_VALUE',
      'p',
    ]);
  });

  it('builds a union as its first member that can be built, in the order written', () => {
    expect(built('string[] | number')).toEqual(json([]));
    expect(built('number | string[]')).toEqual(json(0));
    expect(built('{ a: string } | null')).toEqual(json({ a: 'a' }));
    expect(built('Date | string', '')).toBeUndefined();
  });

  it('builds a union past the members that cannot be built', () => {
    const imports = `import type { ReactElement } from 'react';`;
    expect(built('{ x: ReactElement | string }', imports)).toEqual(json({ x: '' }));
    expect(built('{ x: (() => void) | number }')).toEqual(json({ x: 0 }));
  });

  it('builds null only where the type allows it', () => {
    expect(built('{ a: null }')).toEqual(json({ a: null }));
    expect(built('{ a: null | string }')).toEqual(json({ a: null }));
    expect(built('{ a: string | null }')).toEqual(json({ a: 'a' }));
    // A prop's own null and undefined are stripped before its value is built.
    expect(built('string[] | null')).toEqual(json([]));
  });

  it('builds nothing for any or unknown, or for an object with a function in it', () => {
    expect(built('{ a: unknown }')).toBeUndefined();
    expect(built('{ a: any }')).toBeUndefined();
    expect(built('{ onClick: () => void }')).toBeUndefined();
  });
});

describe('function props', () => {
  it('leaves returns out for a function that returns void, never, undefined or unknown', () => {
    const props = propsOf(
      '{ a: () => void; b: () => never; c: () => undefined; d: () => unknown; e: (x: number) => void | undefined }',
    );
    for (const prop of props) {
      expect(prop.typeDefault).toEqual({ kind: 'function', isAsync: false });
    }
  });

  it('builds returns from the return type', () => {
    expect(
      propsOf('{ a: () => string; b: () => number; c: () => boolean }').map((x) => x.typeDefault),
    ).toEqual([
      { kind: 'function', isAsync: false, returns: 'a' },
      { kind: 'function', isAsync: false, returns: 0 },
      { kind: 'function', isAsync: false, returns: false },
    ]);
    expect(built('() => string[]')).toEqual({ kind: 'function', isAsync: false, returns: [] });
    expect(built('() => { id: string; n: number }')).toEqual({
      kind: 'function',
      isAsync: false,
      returns: { id: 'id', n: 0 },
    });
    expect(built('() => string | undefined')).toEqual({
      kind: 'function',
      isAsync: false,
      returns: 'p',
    });
  });

  it('builds an empty text for a function that returns a node', () => {
    const imports = `import type { ReactNode } from 'react';`;
    expect(built('(item: string) => ReactNode', imports)).toEqual({
      kind: 'function',
      isAsync: false,
      returns: '',
    });
  });

  it('sets isAsync for Promise<T> and builds T', () => {
    expect(built('() => Promise<string>')).toEqual({
      kind: 'function',
      isAsync: true,
      returns: 'p',
    });
    expect(built('() => Promise<void>')).toEqual({ kind: 'function', isAsync: true });
    expect(built('() => Promise<number[]>')).toEqual({
      kind: 'function',
      isAsync: true,
      returns: [],
    });
  });

  it('reads a function written as an alias or an overloaded type', () => {
    expect(built('OnPick', 'type OnPick = (id: string) => boolean;')).toEqual({
      kind: 'function',
      isAsync: false,
      returns: false,
    });
    expect(built('{ (): number; (x: string): string }')).toEqual({
      kind: 'function',
      isAsync: false,
      returns: 0,
    });
  });

  it('builds nothing for a function that returns an element or a Date', () => {
    const imports = `import type { ReactElement } from 'react';`;
    expect(built('() => ReactElement', imports)).toBeUndefined();
    expect(built('() => Date')).toBeUndefined();
  });
});

describe('REQUIRED_PROP_NEEDS_VALUE', () => {
  const codes = (type: string, declarations = '') =>
    (
      analyze(`${declarations}\nexport function C(props: ${type}) { return <p />; }`)?.problems ??
      []
    )
      .filter((problem) => problem.code === 'REQUIRED_PROP_NEEDS_VALUE')
      .map((problem) => ('prop' in problem ? problem.prop : ''));

  it('names each required unsupported prop', () => {
    expect(codes('{ when: Date; ok: string; set: Set<string> }')).toEqual(['when', 'set']);
  });

  it('flags an object that holds a Date', () => {
    expect(codes('{ range: { from: Date; to: Date } }')).toEqual(['range']);
  });

  it('flags a TypeScript enum, a class instance, a symbol and a bigint', () => {
    expect(
      codes(
        '{ a: Mode; b: Thing; c: symbol; d: bigint }',
        'enum Mode { On } class Thing { x = 1 }',
      ),
    ).toEqual(['a', 'b', 'c', 'd']);
  });

  it('does not flag an optional prop that cannot be built', () => {
    expect(codes('{ when?: Date }')).toEqual([]);
  });

  it('does not flag a required prop that has a parameter default', () => {
    const component = analyze(
      `export function C({ when = new Date() }: { when: Date }) { return <p>{String(when)}</p>; }`,
    );
    // new Date() is not a literal, so it is not a parameter default and the prop needs a value.
    expect(component?.problems.map((p) => p.code)).toEqual(['REQUIRED_PROP_NEEDS_VALUE']);
    const withDefault = analyze(
      `export function C({ o = {} }: { o: { f: () => void } }) { return <p>{typeof o}</p>; }`,
    );
    expect(withDefault?.props[0]).toMatchObject({ default: { kind: 'json', value: {} } });
    expect(withDefault?.props[0]?.typeDefault).toBeUndefined();
    expect(withDefault?.problems).toEqual([]);
  });

  it('flags a required prop whose nested object is too deep', () => {
    expect(codes('{ a: { b: { c: { d: { e: { f: string } } } } } }')).toEqual(['a']);
  });

  it('does not flag a prop with a built value', () => {
    expect(codes('{ a: string; b: string[]; c: () => void }')).toEqual([]);
  });
});
