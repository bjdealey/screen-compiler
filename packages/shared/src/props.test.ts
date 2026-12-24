import { isValidElement, Fragment } from 'react';
import { describe, expect, it } from 'vitest';
import {
  initialProps,
  propToLiteral,
  type ComponentSpec,
  type PropSpec,
  type PropValue,
} from './index.ts';

function prop(overrides: Partial<PropSpec> & { name: string }): PropSpec {
  return { required: false, kind: 'string', typeText: 'string', ...overrides };
}

function component(props: PropSpec[]): ComponentSpec {
  return {
    ref: { file: 'src/components/Thing.tsx', exportName: 'Thing' },
    name: 'Thing',
    importKind: 'named',
    props,
    children: 'none',
    problems: [],
    unresolvedImports: [],
  };
}

describe('initialProps', () => {
  it('uses the parameter default over the type default for a required prop', () => {
    const spec = component([
      prop({
        name: 'label',
        required: true,
        default: { kind: 'string', value: 'Hi' },
        typeDefault: { kind: 'string', value: 'label' },
      }),
    ]);
    expect(initialProps(spec)).toEqual({ label: { kind: 'string', value: 'Hi' } });
  });

  it('falls back to the type default when there is no parameter default', () => {
    const spec = component([
      prop({
        name: 'count',
        required: true,
        kind: 'number',
        typeDefault: { kind: 'number', value: 0 },
      }),
    ]);
    expect(initialProps(spec)).toEqual({ count: { kind: 'number', value: 0 } });
  });

  it('leaves optional props unset, even when they have defaults', () => {
    const spec = component([
      prop({ name: 'title', default: { kind: 'string', value: 'x' } }),
      prop({ name: 'other', typeDefault: { kind: 'string', value: 'other' } }),
    ]);
    expect(initialProps(spec)).toEqual({});
  });

  it('leaves out a required prop that has neither default', () => {
    const spec = component([prop({ name: 'data', required: true, kind: 'unsupported' })]);
    expect(initialProps(spec)).toEqual({});
  });

  it('returns an empty record for a component with no props', () => {
    expect(initialProps(component([]))).toEqual({});
  });
});

describe('propToLiteral', () => {
  it('passes string, number, boolean, enum and node values through', () => {
    expect(propToLiteral({ kind: 'string', value: 'a' })).toBe('a');
    expect(propToLiteral({ kind: 'number', value: 3 })).toBe(3);
    expect(propToLiteral({ kind: 'boolean', value: true })).toBe(true);
    expect(propToLiteral({ kind: 'enum', value: 'big' })).toBe('big');
    expect(propToLiteral({ kind: 'enum', value: 2 })).toBe(2);
    expect(propToLiteral({ kind: 'node', value: 'text' })).toBe('text');
  });

  it('passes json values through', () => {
    const value = { a: [1, 'b', null] };
    expect(propToLiteral({ kind: 'json', value })).toEqual(value);
  });

  it('turns an element into an empty fragment', () => {
    const literal = propToLiteral({ kind: 'element' });
    expect(isValidElement(literal)).toBe(true);
    expect((literal as { type: unknown }).type).toBe(Fragment);
    expect((literal as { props: unknown }).props).toEqual({});
  });

  it('turns a function into one that returns its built value', () => {
    const fn = propToLiteral({ kind: 'function', isAsync: false, returns: { ok: true } });
    expect(typeof fn).toBe('function');
    expect((fn as () => unknown)()).toEqual({ ok: true });
  });

  it('returns undefined from a function with no built value', () => {
    const fn = propToLiteral({ kind: 'function', isAsync: false }) as () => unknown;
    expect(fn()).toBeUndefined();
  });

  it('returns a Promise from an async function', async () => {
    const fn = propToLiteral({ kind: 'function', isAsync: true, returns: 5 }) as () => unknown;
    const result = fn();
    expect(result).toBeInstanceOf(Promise);
    await expect(result).resolves.toBe(5);
  });

  it('resolves undefined from an async function with no built value', async () => {
    const fn = propToLiteral({ kind: 'function', isAsync: true }) as () => Promise<unknown>;
    await expect(fn()).resolves.toBeUndefined();
  });

  it('ignores any function arguments', () => {
    const value: PropValue = { kind: 'function', isAsync: false, returns: 1 };
    const fn = propToLiteral(value) as (...args: unknown[]) => unknown;
    expect(fn('a', 2)).toBe(1);
  });
});
