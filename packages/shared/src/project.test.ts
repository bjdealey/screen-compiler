import { describe, expect, it } from 'vitest';
import {
  defaultSettings,
  instanceNodeSchema,
  LIMITS,
  projectSchema,
  propValueSchema,
  jsonValueSchema,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  type GroupNode,
  type LayoutNode,
  type Project,
  type Screen,
} from './index.ts';

function group(children: LayoutNode[] = [], id = 'g'): GroupNode {
  return {
    type: 'group',
    id,
    direction: 'column',
    gap: 8,
    padding: 16,
    align: 'stretch',
    justify: 'start',
    wrap: false,
    grow: false,
    children,
  };
}

function screen(overrides: Partial<Screen> = {}): Screen {
  return {
    id: 's1',
    name: 'Sign in',
    frame: { width: 390, height: 844 },
    root: group(),
    ...overrides,
  };
}

function project(overrides: Partial<Project> = {}): Project {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: 'My app',
    settings: defaultSettings(),
    files: [{ kind: 'source', path: 'src/components/Button.tsx', content: 'export {}' }],
    screens: [screen()],
    ...overrides,
  };
}

const ok = (p: unknown) => projectSchema.safeParse(p).success;

describe('projectSchema', () => {
  it('accepts a valid project', () => {
    expect(ok(project())).toBe(true);
  });

  it('accepts every file kind and an instance node', () => {
    const p = project({
      files: [
        { kind: 'source', path: 'a.tsx', content: '' },
        { kind: 'css', path: 'a.css', content: '' },
        { kind: 'asset', path: 'logo.svg', dataUrl: 'data:image/svg+xml;base64,AAAA' },
      ],
      screens: [
        screen({
          root: group([
            {
              type: 'instance',
              id: 'i1',
              component: { file: 'a.tsx', exportName: 'default' },
              props: { label: { kind: 'string', value: 'Hi' } },
              children: 'text',
              grow: true,
            },
          ]),
        }),
      ],
    });
    expect(ok(p)).toBe(true);
  });

  it.each([
    ['a leading slash', '/src/a.tsx'],
    ['a .. segment', 'src/../a.tsx'],
    ['a . segment', 'src/./a.tsx'],
    ['a backslash', 'src\\a.tsx'],
    ['an empty segment', 'src//a.tsx'],
    ['a trailing slash', 'src/'],
    ['an empty path', ''],
    ['over 260 characters', `${'a'.repeat(258)}.ts`],
  ])('rejects an AppPath with %s', (_name, path) => {
    expect(ok(project({ files: [{ kind: 'source', path, content: '' }] }))).toBe(false);
  });

  it('accepts a 260 character path', () => {
    const path = `${'a'.repeat(256)}.tsx`;
    expect(path).toHaveLength(260);
    expect(ok(project({ files: [{ kind: 'source', path, content: '' }] }))).toBe(true);
  });

  it('rejects duplicate file paths', () => {
    const file = { kind: 'css', path: 'a.css', content: '' } as const;
    expect(ok(project({ files: [file, { ...file }] }))).toBe(false);
  });

  it('does not quote a duplicate path, however long, in its issue message', () => {
    const long = `${'a'.repeat(5000)}/../b.css`; // not an AppPath, so its own refine fails too
    const files = [
      { kind: 'css', path: long, content: '' },
      { kind: 'css', path: long, content: '' },
    ];
    const result = projectSchema.safeParse(project({ files: files as Project['files'] }));
    expect(result.success).toBe(false);
    const text = result.success ? '' : JSON.stringify(result.error.issues.map((i) => i.message));
    expect(text).not.toContain('aaaa');
    expect(text.length).toBeLessThan(500);
  });

  it('rejects a bad format, version or project name', () => {
    expect(ok({ ...project(), format: 'other' })).toBe(false);
    expect(ok({ ...project(), version: 2 })).toBe(false);
    expect(ok(project({ name: '' }))).toBe(false);
    expect(ok(project({ name: 'x'.repeat(81) }))).toBe(false);
  });

  it.each(['', '1st', ' lead', 'bad/name', 'dot.name', 'x'.repeat(61)])(
    'rejects the screen name %j',
    (name) => {
      expect(ok(project({ screens: [screen({ name })] }))).toBe(false);
    },
  );

  it.each(['A', 'Sign in', 'my-screen_2', 'x'.repeat(60)])('accepts the screen name %j', (name) => {
    expect(ok(project({ screens: [screen({ name })] }))).toBe(true);
  });

  it.each([
    [239, 844],
    [2561, 844],
    [390, 239],
    [390, 2561],
    [390.5, 844],
  ])('rejects the frame %i x %i', (width, height) => {
    expect(ok(project({ screens: [screen({ frame: { width, height } })] }))).toBe(false);
  });

  it('accepts frame sides at the bounds', () => {
    expect(ok(project({ screens: [screen({ frame: { width: 240, height: 2560 } })] }))).toBe(true);
  });

  it.each([
    ['gap', -1],
    ['gap', 257],
    ['gap', 1.5],
    ['padding', -1],
    ['padding', 257],
    ['padding', 0.5],
  ])('rejects %s = %d', (key, value) => {
    expect(ok(project({ screens: [screen({ root: { ...group(), [key]: value } })] }))).toBe(false);
  });

  it('accepts gap and padding at 0 and 256', () => {
    const root = { ...group(), gap: 256, padding: 0 };
    expect(ok(project({ screens: [screen({ root })] }))).toBe(true);
  });

  it('rejects a bad settings value', () => {
    const settings = { ...defaultSettings(), tailwind: 'maybe' };
    expect(ok({ ...project(), settings })).toBe(false);
    const aliases = { ...defaultSettings(), aliases: [{ prefix: '@', target: 'src/' }] };
    expect(ok({ ...project(), settings: aliases })).toBe(false);
  });

  it('accepts globalStyles as a list of paths', () => {
    const settings = { ...defaultSettings(), globalStyles: ['src/index.css'] };
    expect(ok({ ...project(), settings })).toBe(true);
    expect(ok({ ...project(), settings: { ...settings, globalStyles: ['/x.css'] } })).toBe(false);
  });

  describe('tree limits', () => {
    function flat(count: number): GroupNode {
      // root + (count - 1) children
      return group(Array.from({ length: count - 1 }, (_, i) => group([], `n${i}`)));
    }
    function nested(depth: number): GroupNode {
      let node = group([], 'leaf');
      for (let i = 1; i < depth; i++) node = group([node], `d${i}`);
      return node;
    }

    it('accepts exactly 2,000 nodes and rejects 2,001', () => {
      expect(ok(project({ screens: [screen({ root: flat(LIMITS.maxNodes) })] }))).toBe(true);
      expect(ok(project({ screens: [screen({ root: flat(LIMITS.maxNodes + 1) })] }))).toBe(false);
    });

    it('accepts 64 levels and rejects 65', () => {
      expect(ok(project({ screens: [screen({ root: nested(LIMITS.maxDepth) })] }))).toBe(true);
      expect(ok(project({ screens: [screen({ root: nested(LIMITS.maxDepth + 1) })] }))).toBe(false);
    });

    it('rejects an absurdly deep tree without overflowing the stack', () => {
      expect(ok(project({ screens: [screen({ root: nested(50_000) })] }))).toBe(false);
    });

    it('counts instance children toward the limit', () => {
      const instance = (i: number): LayoutNode => ({
        type: 'instance',
        id: `i${i}`,
        component: { file: 'a.tsx', exportName: 'A' },
        props: {},
        children: null,
        grow: false,
      });
      const root = group(Array.from({ length: LIMITS.maxNodes }, (_, i) => instance(i)));
      expect(ok(project({ screens: [screen({ root })] }))).toBe(false);
    });
  });
});

describe('propValueSchema', () => {
  it.each([
    { kind: 'string', value: 'a' },
    { kind: 'number', value: 3.5 },
    { kind: 'boolean', value: false },
    { kind: 'enum', value: 'primary' },
    { kind: 'enum', value: 2 },
    { kind: 'node', value: 'text' },
    { kind: 'element' },
    { kind: 'function', isAsync: false },
    { kind: 'function', isAsync: true, returns: { ok: [1, null] } },
    { kind: 'json', value: { a: [1, 'b', null, { c: true }] } },
  ])('accepts %j', (value) => {
    expect(propValueSchema.safeParse(value).success).toBe(true);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'rejects the non-finite number %d',
    (value) => {
      expect(propValueSchema.safeParse({ kind: 'number', value }).success).toBe(false);
      expect(propValueSchema.safeParse({ kind: 'enum', value }).success).toBe(false);
      expect(propValueSchema.safeParse({ kind: 'json', value: [value] }).success).toBe(false);
    },
  );

  it('rejects unknown kinds, including unsupported', () => {
    expect(propValueSchema.safeParse({ kind: 'unsupported' }).success).toBe(false);
    expect(propValueSchema.safeParse({ kind: 'string', value: 1 }).success).toBe(false);
  });
});

describe('jsonValueSchema', () => {
  it('is recursive', () => {
    expect(jsonValueSchema.safeParse({ a: { b: { c: [[[1]]] } } }).success).toBe(true);
    expect(jsonValueSchema.safeParse({ a: { b: { c: [[[undefined]]] } } }).success).toBe(false);
  });
});

describe('defaultSettings', () => {
  it('returns the documented defaults', () => {
    expect(defaultSettings()).toEqual({
      componentsDir: 'src/components',
      screensDir: 'src/screens',
      aliases: [{ prefix: '@/', target: 'src/' }],
      tailwind: 'auto',
      globalStyles: 'auto',
    });
  });

  it('returns a fresh object each time', () => {
    const a = defaultSettings();
    a.aliases.push({ prefix: '~/', target: 'lib/' });
    expect(defaultSettings().aliases).toHaveLength(1);
  });
});

describe('LIMITS', () => {
  it('matches the interface contract', () => {
    expect(LIMITS.maxNodes).toBe(2000);
    expect(LIMITS.maxDepth).toBe(64);
  });
});

describe('instance prop names', () => {
  const withProp = (key: string) =>
    instanceNodeSchema.safeParse({
      type: 'instance',
      id: 'i',
      component: { file: 'a.tsx', exportName: 'A' },
      props: { [key]: { kind: 'string', value: 'x' } },
      children: null,
      grow: false,
    }).success;

  it('accepts JSX attribute names', () => {
    expect(withProp('label')).toBe(true);
    expect(withProp('aria-label')).toBe(true);
  });

  it.each(['a={evil()} b', 'a>b', 'a/b', 'a b', '', '1a'])('rejects the key %j', (key) => {
    expect(withProp(key)).toBe(false);
  });
});
