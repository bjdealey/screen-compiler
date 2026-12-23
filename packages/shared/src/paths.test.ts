import { describe, expect, it } from 'vitest';
import {
  defaultSettings,
  globalStylesheets,
  missingImports,
  relativeImportPath,
  renameFile,
  resolveImport,
  screenComponentName,
  screenFilePath,
  uploadPaths,
  type CompiledStyle,
  type GroupNode,
  type InstanceNode,
  type PathAlias,
  type Project,
  type Screen,
} from './index.ts';

describe('uploadPaths', () => {
  it('drops the selected folder name and keeps the rest', () => {
    const result = uploadPaths('src/components', [
      { name: 'Button.tsx', relativePath: 'components/Button.tsx' },
      { name: 'Input.tsx', relativePath: 'components/forms/Input.tsx' },
    ]);
    expect(result.accepted).toEqual([
      { index: 0, path: 'src/components/Button.tsx' },
      { index: 1, path: 'src/components/forms/Input.tsx' },
    ]);
    expect(result.skipped).toEqual([]);
  });

  it('puts picked files straight into the target folder', () => {
    const result = uploadPaths('src', [
      { name: 'index.css' },
      { name: 'theme.css', relativePath: '' },
    ]);
    expect(result.accepted).toEqual([
      { index: 0, path: 'src/index.css' },
      { index: 1, path: 'src/theme.css' },
    ]);
  });

  it('accepts sources, styles, assets and declaration files', () => {
    const names = [
      'a.ts',
      'a.tsx',
      'a.d.ts',
      'a.css',
      'a.module.css',
      'a.svg',
      'a.png',
      'a.jpg',
      'a.jpeg',
      'a.gif',
      'a.webp',
      'a.woff2',
      'a.woff',
      'a.ttf',
      'a.otf',
    ];
    const result = uploadPaths(
      'src',
      names.map((name) => ({ name })),
    );
    expect(result.accepted).toHaveLength(names.length);
  });

  it('skips other extensions', () => {
    const result = uploadPaths('src', [
      { name: 'a.js' },
      { name: 'README.md' },
      { name: 'Makefile' },
    ]);
    expect(result.accepted).toEqual([]);
    expect(result.skipped).toEqual([
      { index: 0, reason: 'EXTENSION' },
      { index: 1, reason: 'EXTENSION' },
      { index: 2, reason: 'EXTENSION' },
    ]);
  });

  it('skips test, spec and stories files', () => {
    const result = uploadPaths('src', [
      { name: 'Button.test.tsx' },
      { name: 'Button.spec.ts' },
      { name: 'Button.stories.tsx' },
      { name: 'Button.tsx' },
    ]);
    expect(result.skipped).toEqual([
      { index: 0, reason: 'TEST_OR_STORY' },
      { index: 1, reason: 'TEST_OR_STORY' },
      { index: 2, reason: 'TEST_OR_STORY' },
    ]);
    expect(result.accepted).toEqual([{ index: 3, path: 'src/Button.tsx' }]);
  });

  it('skips anything inside node_modules or __tests__', () => {
    const result = uploadPaths('src/components', [
      { name: 'x.ts', relativePath: 'components/node_modules/pkg/x.ts' },
      { name: 'y.tsx', relativePath: 'components/__tests__/y.tsx' },
      { name: 'z.tsx', relativePath: 'components/ok/z.tsx' },
    ]);
    expect(result.skipped).toEqual([
      { index: 0, reason: 'IGNORED_FOLDER' },
      { index: 1, reason: 'IGNORED_FOLDER' },
    ]);
    expect(result.accepted).toEqual([{ index: 2, path: 'src/components/ok/z.tsx' }]);
  });

  it('skips a selected folder that is itself node_modules', () => {
    const result = uploadPaths('src', [{ name: 'x.ts', relativePath: 'node_modules/x.ts' }]);
    expect(result.skipped).toEqual([{ index: 0, reason: 'IGNORED_FOLDER' }]);
  });

  it('reports BAD_PATH when the path would not be a valid app path', () => {
    const result = uploadPaths('src', [
      { name: 'a.tsx', relativePath: 'dir/../../a.tsx' },
      { name: 'b\\c.tsx' },
      { name: `${'x'.repeat(300)}.tsx` },
    ]);
    expect(result.skipped).toEqual([
      { index: 0, reason: 'BAD_PATH' },
      { index: 1, reason: 'BAD_PATH' },
      { index: 2, reason: 'BAD_PATH' },
    ]);
  });

  it('keeps the case of uploaded names', () => {
    const result = uploadPaths('src', [{ name: 'MyButton.TSX' }]);
    expect(result.accepted).toEqual([{ index: 0, path: 'src/MyButton.TSX' }]);
  });

  it('copes with a trailing slash or an empty target folder', () => {
    expect(uploadPaths('src/', [{ name: 'a.ts' }]).accepted).toEqual([
      { index: 0, path: 'src/a.ts' },
    ]);
    expect(uploadPaths('', [{ name: 'a.ts' }]).accepted).toEqual([{ index: 0, path: 'a.ts' }]);
  });
});

describe('resolveImport', () => {
  const aliases: PathAlias[] = [{ prefix: '@/', target: 'src/' }];
  const files = new Set([
    'src/screens/Home.tsx',
    'src/components/Button.tsx',
    'src/components/Card/index.tsx',
    'src/components/Tabs/index.ts',
    'src/components/Both.ts',
    'src/components/Both.tsx',
    'src/components/Both/index.tsx',
    'src/components/Button.module.css',
    'src/components/Style.css',
    'src/components/Style.tsx',
    'src/lib/util.ts',
    'src/assets/logo.svg',
  ]);
  const from = 'src/components/Button.tsx';

  it('resolves react modules first', () => {
    expect(resolveImport('react', from, files, aliases)).toEqual({
      kind: 'react',
      module: 'react',
    });
    expect(resolveImport('react/jsx-runtime', from, files, aliases)).toEqual({
      kind: 'react',
      module: 'react/jsx-runtime',
    });
    expect(resolveImport('react-dom', from, files, aliases)).toEqual({
      kind: 'react',
      module: 'react-dom',
    });
  });

  it('prefers React over an uploaded file of the same name', () => {
    const withReact = new Set([...files, 'react']);
    expect(resolveImport('react', from, withReact, aliases)).toEqual({
      kind: 'react',
      module: 'react',
    });
  });

  it('resolves relative paths from the importing file', () => {
    expect(resolveImport('./Button.module.css', from, files, aliases)).toEqual({
      kind: 'file',
      path: 'src/components/Button.module.css',
    });
    expect(resolveImport('../lib/util', from, files, aliases)).toEqual({
      kind: 'file',
      path: 'src/lib/util.ts',
    });
    expect(resolveImport('../assets/logo.svg', from, files, aliases)).toEqual({
      kind: 'file',
      path: 'src/assets/logo.svg',
    });
  });

  it('resolves alias paths', () => {
    expect(resolveImport('@/components/Button', 'src/screens/Home.tsx', files, aliases)).toEqual({
      kind: 'file',
      path: 'src/components/Button.tsx',
    });
    expect(
      resolveImport('~/lib/util', 'src/screens/Home.tsx', files, [
        { prefix: '~/', target: 'src/' },
      ]),
    ).toEqual({ kind: 'file', path: 'src/lib/util.ts' });
  });

  it('tries the exact path, then .tsx, .ts, .css, then /index.tsx and /index.ts', () => {
    expect(resolveImport('./Both', from, files, aliases)).toEqual({
      kind: 'file',
      path: 'src/components/Both.tsx',
    });
    expect(resolveImport('./Style', from, files, aliases)).toEqual({
      kind: 'file',
      path: 'src/components/Style.tsx',
    });
    expect(resolveImport('./Card', from, files, aliases)).toEqual({
      kind: 'file',
      path: 'src/components/Card/index.tsx',
    });
    expect(resolveImport('./Tabs', from, files, aliases)).toEqual({
      kind: 'file',
      path: 'src/components/Tabs/index.ts',
    });
    const exactFirst = new Set(['a/x', 'a/x.tsx']);
    expect(resolveImport('./x', 'a/y.tsx', exactFirst, aliases)).toEqual({
      kind: 'file',
      path: 'a/x',
    });
    const cssOnly = new Set(['a/x.css', 'a/x/index.tsx']);
    expect(resolveImport('./x', 'a/y.tsx', cssOnly, aliases)).toEqual({
      kind: 'file',
      path: 'a/x.css',
    });
  });

  it('is case-sensitive', () => {
    expect(resolveImport('./button', from, files, aliases)).toEqual({
      kind: 'external',
      missing: 'file',
    });
    expect(resolveImport('@/components/BUTTON', from, files, aliases)).toEqual({
      kind: 'external',
      missing: 'file',
    });
  });

  it('treats everything else as external', () => {
    expect(resolveImport('lodash', from, files, aliases)).toEqual({
      kind: 'external',
      missing: 'package',
    });
    expect(resolveImport('@scope/pkg', from, files, aliases)).toEqual({
      kind: 'external',
      missing: 'package',
    });
    expect(resolveImport('./Missing', from, files, aliases)).toEqual({
      kind: 'external',
      missing: 'file',
    });
    expect(resolveImport('@/nope', from, files, aliases)).toEqual({
      kind: 'external',
      missing: 'file',
    });
    expect(resolveImport('../../../../out', from, files, aliases)).toEqual({
      kind: 'external',
      missing: 'file',
    });
  });

  it('finds a package the preview has, by its exact specifier', () => {
    for (const name of ['clsx', 'lucide-react', '@base-ui/react/accordion']) {
      expect(resolveImport(name, from, files, aliases)).toEqual({ kind: 'package', name });
    }
    for (const name of ['@base-ui/react', '@base-ui/react/nope', 'clsx/lite', 'Clsx']) {
      expect(resolveImport(name, from, files, aliases)).toEqual({
        kind: 'external',
        missing: 'package',
      });
    }
  });

  it('prefers an uploaded file to a package of the same name', () => {
    const own: PathAlias[] = [{ prefix: '@base-ui/', target: 'src/base/' }];
    expect(
      resolveImport(
        '@base-ui/react/accordion',
        from,
        new Set(['src/base/react/accordion.ts']),
        own,
      ),
    ).toEqual({ kind: 'file', path: 'src/base/react/accordion.ts' });
  });

  it('does not treat a directory as a file', () => {
    expect(resolveImport('./Card/', from, files, aliases)).toEqual({
      kind: 'external',
      missing: 'file',
    });
  });
});

function group(children: GroupNode['children'] = []): GroupNode {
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
    children,
  };
}

function instance(
  file: string,
  id: string,
  children: InstanceNode['children'] = null,
): InstanceNode {
  return {
    type: 'instance',
    id,
    component: { file, exportName: 'Button' },
    props: {},
    children,
    grow: false,
  };
}

function screen(id: string, name: string, root: GroupNode): Screen {
  return { id, name, frame: { width: 390, height: 844 }, root };
}

function project(overrides: Partial<Project> = {}): Project {
  return {
    format: 'screen-compiler/project',
    version: 1,
    name: 'Test',
    settings: defaultSettings(),
    files: [],
    screens: [],
    ...overrides,
  };
}

describe('missingImports', () => {
  it('says whether each unresolved specifier names a file or a package, and skips the rest', () => {
    const missing = missingImports([
      {
        path: 'src/a.tsx',
        code: '',
        imports: {
          react: { kind: 'react', module: 'react' },
          './b': { kind: 'file', path: 'src/b.ts' },
          '@/gone': { kind: 'external', missing: 'file' },
        },
      },
      {
        path: 'src/b.ts',
        code: '',
        imports: { 'next/link': { kind: 'external', missing: 'package' } },
      },
    ]);
    expect([...missing]).toEqual([
      ['@/gone', 'file'],
      ['next/link', 'package'],
    ]);
  });
});

describe('renameFile', () => {
  const base = project({
    files: [
      { kind: 'source', path: 'src/components/Button.tsx', content: 'a' },
      { kind: 'source', path: 'src/components/Card.tsx', content: 'b' },
    ],
    screens: [
      screen('1', 'One', group([instance('src/components/Button.tsx', 'a')])),
      screen(
        '2',
        'Two',
        group([
          group([
            instance('src/components/Card.tsx', 'b', [instance('src/components/Button.tsx', 'c')]),
          ]),
        ]),
      ),
    ],
  });

  it('moves the file and keeps its content and kind', () => {
    const next = renameFile(base, 'src/components/Button.tsx', 'src/ui/Button.tsx');
    expect(next.files).toEqual([
      { kind: 'source', path: 'src/ui/Button.tsx', content: 'a' },
      { kind: 'source', path: 'src/components/Card.tsx', content: 'b' },
    ]);
  });

  it('rewrites every ComponentRef in every screen, including nested children', () => {
    const next = renameFile(base, 'src/components/Button.tsx', 'src/ui/Button.tsx');
    expect(JSON.stringify(next.screens)).not.toContain('src/components/Button.tsx');
    const first = next.screens[0]!.root.children[0] as InstanceNode;
    expect(first.component).toEqual({ file: 'src/ui/Button.tsx', exportName: 'Button' });
    const card = (next.screens[1]!.root.children[0] as GroupNode).children[0] as InstanceNode;
    expect(card.component.file).toBe('src/components/Card.tsx');
    expect((card.children as InstanceNode[])[0]!.component.file).toBe('src/ui/Button.tsx');
  });

  it('does not change the project it was given', () => {
    const before = JSON.stringify(base);
    renameFile(base, 'src/components/Button.tsx', 'src/ui/Button.tsx');
    expect(JSON.stringify(base)).toBe(before);
  });

  it('follows an explicit global stylesheet that was renamed', () => {
    const withStyles = project({
      settings: { ...defaultSettings(), globalStyles: ['src/a.css', 'src/b.css'] },
      files: [{ kind: 'css', path: 'src/a.css', content: '' }],
    });
    const next = renameFile(withStyles, 'src/a.css', 'src/z.css');
    expect(next.settings.globalStyles).toEqual(['src/z.css', 'src/b.css']);
  });

  it('returns the project unchanged when the file is missing, the target is taken or invalid', () => {
    expect(renameFile(base, 'src/nope.tsx', 'src/x.tsx')).toBe(base);
    expect(renameFile(base, 'src/components/Button.tsx', 'src/components/Card.tsx')).toBe(base);
    expect(renameFile(base, 'src/components/Button.tsx', '../Button.tsx')).toBe(base);
    expect(renameFile(base, 'src/components/Button.tsx', 'src/components/Button.tsx')).toBe(base);
  });
});

describe('screenComponentName', () => {
  it('turns names into PascalCase ending in Screen', () => {
    expect(screenComponentName('sign in')).toBe('SignInScreen');
    expect(screenComponentName('sign-in')).toBe('SignInScreen');
    expect(screenComponentName('Sign_in')).toBe('SignInScreen');
    expect(screenComponentName('Home')).toBe('HomeScreen');
    expect(screenComponentName('page 2')).toBe('Page2Screen');
  });

  it("doesn't double a name that already ends in Screen", () => {
    expect(screenComponentName('Home Screen')).toBe('HomeScreen');
    expect(screenComponentName('home-screen')).toBe('HomeScreen');
    expect(screenComponentName('HomeScreen')).toBe('HomeScreen');
  });
});

describe('relativeImportPath', () => {
  it('has no extension and goes up and down the tree', () => {
    expect(relativeImportPath('src/screens/Home.tsx', 'src/components/Button.tsx')).toBe(
      '../components/Button',
    );
    expect(relativeImportPath('src/screens/Home.tsx', 'src/components/forms/Input.ts')).toBe(
      '../components/forms/Input',
    );
  });

  it('starts with ./ for the same or a deeper folder', () => {
    expect(relativeImportPath('src/screens/Home.tsx', 'src/screens/Button.tsx')).toBe('./Button');
    expect(relativeImportPath('src/screens/Home.tsx', 'src/screens/ui/Button.tsx')).toBe(
      './ui/Button',
    );
  });

  it('works from the root and across top-level folders', () => {
    expect(relativeImportPath('Home.tsx', 'src/Button.tsx')).toBe('./src/Button');
    expect(relativeImportPath('a/b/Home.tsx', 'c/Button.tsx')).toBe('../../c/Button');
  });
});

describe('screenFilePath', () => {
  it('puts the screen in the screens folder under its component name', () => {
    const settings = defaultSettings();
    expect(screenFilePath(settings, screen('1', 'sign in', group()))).toBe(
      'src/screens/SignInScreen.tsx',
    );
    expect(screenFilePath({ ...settings, screensDir: 'app/' }, screen('1', 'Home', group()))).toBe(
      'app/HomeScreen.tsx',
    );
  });
});

describe('globalStylesheets', () => {
  function style(path: string, imports: string[] = []): CompiledStyle {
    return { path, css: '', urls: [], imports, tailwind: false };
  }

  it('resolves auto to the css files no other style imports, sorted by path', () => {
    const styles = [
      style('src/z.css'),
      style('src/components/Button.css', ['src/base.css']),
      style('src/base.css'),
      style('src/a.css', ['src/base.css']),
    ];
    expect(globalStylesheets(project(), styles)).toEqual([
      'src/a.css',
      'src/components/Button.css',
      'src/z.css',
    ]);
  });

  it('leaves out css files that an uploaded source file imports', () => {
    const p = project({
      files: [
        {
          kind: 'source',
          path: 'src/components/Button.tsx',
          content:
            "import styles from './Button.module.css';\nimport '@/components/Card.css';\nimport type { X } from './types.css';\nexport const Button = () => null;",
        },
        { kind: 'css', path: 'src/components/Button.module.css', content: '' },
        { kind: 'css', path: 'src/components/Card.css', content: '' },
        { kind: 'css', path: 'src/index.css', content: '' },
      ],
    });
    const styles = [
      style('src/components/Button.module.css'),
      style('src/components/Card.css'),
      style('src/index.css'),
    ];
    expect(globalStylesheets(p, styles)).toEqual(['src/index.css']);
  });

  it('reads export-from, multi-line and side-effect imports, and skips type-only ones', () => {
    const p = project({
      files: [
        {
          kind: 'source',
          path: 'src/a.tsx',
          content:
            "import {\n  a,\n  b,\n} from './one.css';\nexport * from './two.css';\nexport { x } from './three.css';\nimport('./four.css');\nimport type { T } from './five.css';\nexport type { U } from './six.css';",
        },
        ...['one', 'two', 'three', 'four', 'five', 'six'].map((name) => ({
          kind: 'css' as const,
          path: `src/${name}.css`,
          content: '',
        })),
      ],
    });
    const styles = ['one', 'two', 'three', 'four', 'five', 'six'].map((n) => style(`src/${n}.css`));
    expect(globalStylesheets(p, styles)).toEqual(['src/five.css', 'src/six.css']);
  });

  it('scans hostile source files in linear time', () => {
    const hostile = [
      `import${' '.repeat(100_000)}`,
      `import${'\n'.repeat(100_000)}x`,
      'import '.repeat(50_000),
      `export ${'{ a, '.repeat(30_000)}`,
    ];
    const p = project({
      files: hostile.map((content, i) => ({
        kind: 'source' as const,
        path: `src/h${i}.tsx`,
        content,
      })),
    });
    const started = performance.now();
    expect(globalStylesheets(p, [style('src/index.css')])).toEqual(['src/index.css']);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('returns an explicit list unchanged', () => {
    const list = ['src/z.css', 'src/a.css'];
    const p = project({ settings: { ...defaultSettings(), globalStyles: list } });
    expect(globalStylesheets(p, [style('src/other.css')])).toEqual(['src/z.css', 'src/a.css']);
  });
});
