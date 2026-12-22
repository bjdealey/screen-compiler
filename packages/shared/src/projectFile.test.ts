import { describe, expect, it } from 'vitest';
import {
  checkLimits,
  defaultSettings,
  LIMITS,
  parseProjectFile,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  serializeProject,
  type GroupNode,
  type InstanceNode,
  type LayoutNode,
  type Project,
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

function instance(id: string): InstanceNode {
  return {
    type: 'instance',
    id,
    component: { file: 'src/components/Button.tsx', exportName: 'Button' },
    props: { label: { kind: 'string', value: 'Go' } },
    children: null,
    grow: false,
  };
}

function project(overrides: Partial<Project> = {}): Project {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: 'Demo',
    settings: defaultSettings(),
    files: [
      { kind: 'source', path: 'src/components/Button.tsx', content: 'export const Button = 1;' },
      { kind: 'css', path: 'src/index.css', content: 'body { margin: 0 }' },
      { kind: 'asset', path: 'src/logo.png', dataUrl: 'data:image/png;base64,AAAA' },
    ],
    screens: [
      {
        id: 's1',
        name: 'Sign in',
        frame: { width: 390, height: 844 },
        root: group([group([instance('i1')], 'inner'), instance('i2')]),
      },
    ],
    ...overrides,
  };
}

function chain(depth: number): GroupNode {
  let node = group([], 'leaf');
  for (let i = 1; i < depth; i += 1) node = group([node], `g${i}`);
  return node;
}

describe('serializeProject', () => {
  it('writes JSON with a 2-space indent', () => {
    const text = serializeProject(project());
    expect(text).toBe(JSON.stringify(project(), null, 2));
    expect(text.split('\n')[1]).toMatch(/^ {2}"format"/);
  });
});

describe('parseProjectFile', () => {
  it('round-trips a project with source, css, asset files and nested screens', () => {
    const p = project();
    expect(parseProjectFile(serializeProject(p))).toEqual({ ok: true, project: p });
  });

  it('refuses text that is not JSON', () => {
    const result = parseProjectFile('not json {');
    expect(result).toMatchObject({ ok: false, reason: 'NOT_JSON' });
    expect(result.ok === false && result.message.length).toBeGreaterThan(10);
  });

  it.each([
    ['another format', { format: 'something/else', version: 1 }],
    ['an array', []],
    ['null', null],
    ['a string', 'hello'],
    ['no format', { version: 1 }],
  ])('refuses %s as NOT_A_PROJECT', (_name, value) => {
    const result = parseProjectFile(JSON.stringify(value));
    expect(result).toMatchObject({ ok: false, reason: 'NOT_A_PROJECT' });
    expect(result.ok === false && result.message).toMatch(/not a Screen Compiler project/);
  });

  it('refuses a newer version', () => {
    const text = JSON.stringify({ ...project(), version: 2 });
    const result = parseProjectFile(text);
    expect(result).toMatchObject({ ok: false, reason: 'NEWER_VERSION' });
    expect(result.ok === false && result.message).toMatch(/newer version/);
  });

  it('refuses content that fails the schema', () => {
    const text = JSON.stringify({ ...project(), name: '' });
    const result = parseProjectFile(text);
    expect(result).toMatchObject({ ok: false, reason: 'INVALID' });
    expect(result.ok === false && result.message).toMatch(/invalid content/);
  });

  it('refuses a version that is not a version number as INVALID', () => {
    expect(parseProjectFile(JSON.stringify({ ...project(), version: 'x' }))).toMatchObject({
      ok: false,
      reason: 'INVALID',
    });
  });

  it('refuses a file over the project size as TOO_LARGE, before parsing it', () => {
    const text = 'x'.repeat(LIMITS.maxProjectBytes + 1);
    const result = parseProjectFile(text);
    expect(result).toMatchObject({ ok: false, reason: 'TOO_LARGE' });
    expect(result.ok === false && result.message).toMatch(/10 MB/);
  });

  it('counts bytes, not characters, for TOO_LARGE', () => {
    const text = JSON.stringify({ pad: 'é'.repeat(LIMITS.maxProjectBytes / 2) });
    expect(text.length).toBeLessThanOrEqual(LIMITS.maxProjectBytes);
    expect(parseProjectFile(text)).toMatchObject({ ok: false, reason: 'TOO_LARGE' });
  });

  it('refuses a screen over the node limit as INVALID', () => {
    const many = Array.from({ length: LIMITS.maxNodes }, (_, i) => instance(`n${i}`));
    const p = project();
    p.screens[0]!.root = group(many);
    expect(parseProjectFile(serializeProject(p))).toMatchObject({ ok: false, reason: 'INVALID' });
  });
});

describe('checkLimits', () => {
  it('is empty for a project within the limits', () => {
    expect(checkLimits(project())).toEqual([]);
  });

  it('reports more than 300 text files but not assets', () => {
    const files = Array.from({ length: LIMITS.maxTextFiles + 1 }, (_, i) => ({
      kind: 'source' as const,
      path: `src/f${i}.ts`,
      content: '',
    }));
    const problems = checkLimits(project({ files }));
    expect(problems.map((p) => p.kind)).toEqual(['TOO_MANY_FILES']);
    expect(problems[0]!.message).toMatch(/301/);

    const exact = files.slice(0, LIMITS.maxTextFiles);
    const assets = Array.from({ length: 50 }, (_, i) => ({
      kind: 'asset' as const,
      path: `src/a${i}.png`,
      dataUrl: 'data:image/png;base64,AA',
    }));
    expect(checkLimits(project({ files: [...exact, ...assets] }))).toEqual([]);
  });

  it('reports a text file over 512 kB by name', () => {
    const files = [
      { kind: 'css' as const, path: 'src/big.css', content: 'a'.repeat(LIMITS.maxFileBytes + 1) },
      { kind: 'css' as const, path: 'src/ok.css', content: 'a'.repeat(LIMITS.maxFileBytes) },
    ];
    const problems = checkLimits(project({ files }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kind: 'FILE_TOO_LARGE', target: 'src/big.css' });
    expect(problems[0]!.message).toContain('src/big.css');
  });

  it('counts a text file in bytes', () => {
    const files = [
      {
        kind: 'source' as const,
        path: 'src/utf.ts',
        content: 'é'.repeat(LIMITS.maxFileBytes / 2 + 1),
      },
    ];
    expect(checkLimits(project({ files })).map((p) => p.kind)).toContain('FILE_TOO_LARGE');
  });

  it('reports a project over 10 MB serialized', () => {
    const dataUrl = `data:image/png;base64,${'A'.repeat(LIMITS.maxProjectBytes)}`;
    const files = [{ kind: 'asset' as const, path: 'src/big.png', dataUrl }];
    const problems = checkLimits(project({ files }));
    expect(problems.map((p) => p.kind)).toEqual(['PROJECT_TOO_LARGE']);
  });

  it('reports a screen over 2,000 nodes, naming the screen', () => {
    const many = Array.from({ length: LIMITS.maxNodes }, (_, i) => instance(`n${i}`));
    const p = project();
    p.screens[0]!.root = group(many); // 2,001 nodes with the root
    const problems = checkLimits(p);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kind: 'TOO_MANY_NODES', target: 'Sign in' });
    expect(problems[0]!.message).toContain('Sign in');
  });

  it('accepts exactly 2,000 nodes and exactly 64 deep', () => {
    const p = project();
    p.screens[0]!.root = group(
      Array.from({ length: LIMITS.maxNodes - 1 }, (_, i) => instance(`n${i}`)),
    );
    p.screens.push({
      id: 's2',
      name: 'Deep',
      frame: { width: 390, height: 844 },
      root: chain(LIMITS.maxDepth),
    });
    expect(checkLimits(p)).toEqual([]);
  });

  it('reports a screen nested over 64 deep, naming the screen', () => {
    const p = project();
    p.screens.push({
      id: 's2',
      name: 'Deep',
      frame: { width: 390, height: 844 },
      root: chain(LIMITS.maxDepth + 1),
    });
    const problems = checkLimits(p);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kind: 'TOO_DEEP', target: 'Deep' });
    expect(problems[0]!.message).toContain('Deep');
  });

  it('takes injected limits', () => {
    const problems = checkLimits(project(), { ...LIMITS, maxTextFiles: 1 });
    expect(problems.map((p) => p.kind)).toEqual(['TOO_MANY_FILES']);
  });
});
