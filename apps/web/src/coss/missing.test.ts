import type { CompiledModule, PathAlias } from '@screen-compiler/shared';
import { describe, expect, it } from 'vitest';
import { missingAliasImports, missingCossFiles } from './missing.ts';
import type { CossRegistry } from './registry.ts';

const registry: CossRegistry = {
  commit: 'c',
  theme: '',
  files: {
    'ui/accordion.tsx': { content: 'accordion', imports: ['lib/utils.ts'] },
    'ui/group.tsx': { content: 'group', imports: ['lib/utils.ts', 'ui/separator.tsx'] },
    'ui/separator.tsx': { content: 'separator', imports: ['lib/utils.ts'] },
    'lib/utils.ts': { content: 'utils', imports: [] },
    'lib/a.ts': { content: 'a', imports: ['lib/b.ts'] },
    'lib/c.ts': { content: 'import "./utils"', imports: ['lib/utils.ts'] },
    'lib/b.ts': { content: 'b', imports: ['lib/a.ts'] },
    'hooks/use-media-query.ts': { content: 'hook', imports: [] },
  },
};
const at: PathAlias[] = [{ prefix: '@/', target: 'src/' }];

const missing = (...specifiers: string[]): CompiledModule[] => [
  {
    path: 'src/components/Untitled.tsx',
    code: '',
    imports: Object.fromEntries(
      specifiers.map((s) => [
        s,
        { kind: 'external', missing: /^[@~]\/|^\./.test(s) ? 'file' : 'package' },
      ]),
    ),
  },
];

const find = (specifiers: string[], paths: string[] = [], aliases = at) => {
  const files = paths.map((path) => ({ path }));
  const result = missingCossFiles({ files, aliases }, missing(...specifiers), registry);
  return { asked: result.asked, paths: result.files.map((file) => file.path) };
};

describe('missingCossFiles', () => {
  it('finds the file an import names and everything it imports, each once', () => {
    expect(find(['@/components/ui/accordion', '@/components/ui/group'])).toEqual({
      asked: ['ui/accordion.tsx', 'ui/group.tsx'],
      paths: [
        'src/components/ui/accordion.tsx',
        'src/lib/utils.ts',
        'src/components/ui/group.tsx',
        'src/components/ui/separator.tsx',
      ],
    });
  });

  it('gives source files with coss’s own content', () => {
    const { files } = missingCossFiles(
      { files: [], aliases: at },
      missing('@/hooks/use-media-query'),
      registry,
    );
    expect(files).toEqual([
      { kind: 'source', path: 'src/hooks/use-media-query.ts', content: 'hook' },
    ]);
  });

  it('never returns a path the project has, nor another version of a file it has', () => {
    expect(find(['@/components/ui/group'], ['src/lib/utils.ts']).paths).toEqual([
      'src/components/ui/group.tsx',
      'src/components/ui/separator.tsx',
    ]);
    // `@/lib/utils` resolves to the owner's index file, so coss's utils.ts isn't needed.
    expect(find(['@/components/ui/accordion'], ['src/lib/utils/index.ts']).paths).toEqual([
      'src/components/ui/accordion.tsx',
    ]);
    // An out-of-date analysis: the file has arrived since.
    expect(find(['@/components/ui/accordion'], ['src/components/ui/accordion.tsx']).paths).toEqual(
      [],
    );
  });

  it('ends when files import each other', () => {
    expect(find(['@/lib/a']).paths).toEqual(['src/lib/a.ts', 'src/lib/b.ts']);
  });

  it('puts the asked file where its own alias points, and the rest where @/ does', () => {
    const aliases = [{ prefix: '~/', target: 'packages/kit/' }, ...at];
    expect(find(['~/components/ui/accordion'], [], aliases).paths).toEqual([
      'packages/kit/components/ui/accordion.tsx',
      'src/lib/utils.ts',
    ]);
  });

  it('puts a file that is imported relatively beside the one that imports it', () => {
    const aliases = [{ prefix: '~/', target: 'kit/' }, ...at];
    expect(find(['~/lib/c'], [], aliases).paths).toEqual(['kit/lib/c.ts', 'kit/lib/utils.ts']);
  });

  it.each([
    ['a file coss doesn’t have', ['@/components/ui/carousel']],
    ['a coss name in another folder', ['@/widgets/accordion', '@/lib/accordion']],
    ['a relative import', ['./components/ui/accordion']],
    ['a package', ['next/link']],
    ['a name from Object', ['@/lib/constructor']],
  ])('offers nothing for %s', (_name, specifiers) => {
    expect(find(specifiers)).toEqual({ asked: [], paths: [] });
  });

  it('offers nothing without an @/ alias, which coss’s own imports need', () => {
    expect(find(['~/components/ui/accordion'], [], [{ prefix: '~/', target: 'src/' }])).toEqual({
      asked: [],
      paths: [],
    });
  });
});

describe('missingAliasImports', () => {
  it('lists only missing files named through an alias', () => {
    expect(missingAliasImports(missing('@/a', './b', 'zod'), at)).toEqual(['@/a']);
  });
});
