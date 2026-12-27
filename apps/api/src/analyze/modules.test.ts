import type { CompiledModule, TextFile } from '@screen-compiler/shared';
import { describe, expect, it } from 'vitest';
import { findComponents } from './components.ts';
import { fixtureRequest } from './fixtureFiles.ts';
import { compileModules, unresolvedImportProblems, unresolvedImportsOf } from './modules.ts';

const DIR = 'src/components';

function modulesOf(files: Record<string, string>, assetPaths: string[] = []): CompiledModule[] {
  const textFiles: TextFile[] = Object.entries(files).map(([path, content]) => ({
    kind: path.endsWith('.css') ? 'css' : 'source',
    path,
    content,
  }));
  return compileModules({
    files: textFiles,
    assetPaths,
    aliases: [{ prefix: '@/', target: 'src/' }],
  });
}

/** Runs compiled code the way the preview does, with a map of what each specifier gives. */
function run(code: string, requires: Record<string, unknown>): Record<string, unknown> {
  const module = { exports: {} as Record<string, unknown> };
  const require = (specifier: string): unknown => {
    if (!(specifier in requires)) throw new Error(`unexpected require of ${specifier}`);
    return requires[specifier];
  };
  new Function('require', 'module', 'exports', code)(require, module, module.exports);
  return module.exports;
}

describe('compileModules on fixtures/components', () => {
  const request = fixtureRequest();
  const modules = compileModules(request);
  const find = (file: string): CompiledModule => {
    const module = modules.find((m) => m.path === `${DIR}/${file}`);
    if (module === undefined) throw new Error(`no module for ${file}`);
    return module;
  };

  it('gives one module for each source file, in order', () => {
    const sources = request.files.filter((file) => file.kind === 'source').map((f) => f.path);
    expect(modules.map((module) => module.path)).toEqual(sources);
    expect(modules.map((module) => module.path)).toContain(`${DIR}/Button.tsx`);
    expect(modules.map((module) => module.path)).not.toContain(`${DIR}/Button.css`);
  });

  it('resolves react, css, css modules, assets, aliases and outside packages', () => {
    expect(find('Button.tsx').imports).toEqual({
      'react/jsx-runtime': { kind: 'react', module: 'react/jsx-runtime' },
      './Button.css': { kind: 'file', path: `${DIR}/Button.css` },
    });
    expect(find('Card.tsx').imports['./Card.module.css']).toEqual({
      kind: 'file',
      path: `${DIR}/Card.module.css`,
    });
    expect(find('Avatar.tsx').imports['./assets/avatar.svg']).toEqual({
      kind: 'file',
      path: `${DIR}/assets/avatar.svg`,
    });
    expect(find('Greeting.tsx').imports['@/components/lib/greet']).toEqual({
      kind: 'file',
      path: `${DIR}/lib/greet.ts`,
    });
    expect(find('Counter.tsx').imports['react']).toEqual({ kind: 'react', module: 'react' });
    expect(find('Chart.tsx').imports['date-fns']).toEqual({
      kind: 'external',
      missing: 'package',
    });
  });

  it('removes type-only imports, so TypeOnly requires nothing outside', () => {
    const { code, imports } = find('TypeOnly.tsx');
    expect(code).not.toMatch(/require\(["']date-fns["']\)/);
    expect(Object.keys(imports)).toEqual(['react/jsx-runtime']);
    expect(Object.keys(find('Profile.tsx').imports)).toEqual(['react/jsx-runtime']);
  });

  it('has an entry in imports for every require left in the code, and no others', () => {
    for (const module of modules) {
      const required = [...module.code.matchAll(/require\(["']([^"']+)["']\)/g)].map((m) => m[1]);
      expect(Object.keys(module.imports).sort()).toEqual([...new Set(required)].sort());
    }
  });

  it('lists the outside imports of Chart, and none for TypeOnly or the rest', () => {
    const { components } = findComponents(request);
    for (const component of components) {
      if (component.name === 'Chart') {
        expect(component.unresolvedImports).toEqual(['date-fns']);
        expect(component.problems).toContainEqual({
          code: 'UNRESOLVED_IMPORT',
          message: expect.stringContaining('date-fns') as string,
          specifier: 'date-fns',
        });
      } else {
        expect(component.unresolvedImports).toEqual([]);
        expect(component.problems.map((problem) => problem.code)).not.toContain(
          'UNRESOLVED_IMPORT',
        );
      }
    }
    // The file's first full analysis, cold: it took 4.9 s in CI, next to the 5 s default.
  }, 20_000);
});

describe('compileModules output', () => {
  it('is CommonJS that runs as function (require, module, exports)', () => {
    const [module] = modulesOf({
      'src/a.tsx': `import { helper } from './b';
import Default, { named } from './c';
export const A = () => <p>{helper}{Default}{named}</p>;
export default A;`,
    });
    const exports = run(module?.code ?? '', {
      './b': { helper: 'h' },
      './c': { __esModule: true, default: 'd', named: 'n' },
      'react/jsx-runtime': { jsx: (type: unknown, props: unknown) => ({ type, props }) },
    });
    expect(exports['default']).toBe(exports['A']);
    expect(typeof exports['A']).toBe('function');
    expect(exports['__esModule']).toBe(true);
  });

  it('gives a default import of an asset or a css module the value the loader returns', () => {
    const [module] = modulesOf({
      'src/a.ts': `import url from './logo.svg';
import styles from './a.module.css';
export const both = [url, styles.x];`,
    });
    const exports = run(module?.code ?? '', {
      './logo.svg': 'data:image/svg+xml;base64,AAAA',
      './a.module.css': { x: 'a_x' },
    });
    expect(exports['both']).toEqual(['data:image/svg+xml;base64,AAAA', 'a_x']);
  });

  it('keeps a side-effect import and a re-export as requires', () => {
    const [module] = modulesOf({
      'src/a.ts': "import './a.css';\nexport * from './b';\nexport { x } from './c';",
    });
    expect(Object.keys(module?.imports ?? {})).toEqual(['./a.css', './b', './c']);
  });

  it('removes imports used only as types, and import type', () => {
    const [module] = modulesOf({
      'src/a.ts': `import type { A } from 'a-package';
import { B } from 'b-package';
import { C, type D } from 'c-package';
const b: B = 1 as unknown as B;
export const c: D = C;
export const x: A = b as unknown as A;`,
    });
    expect(Object.keys(module?.imports ?? {})).toEqual(['c-package']);
  });

  it('skips .d.ts files and css files', () => {
    expect(
      modulesOf({
        'src/types.d.ts': 'export interface A { x: string }',
        'src/a.css': '.a{}',
        'src/b.ts': 'export const b = 1;',
      }).map((module) => module.path),
    ).toEqual(['src/b.ts']);
  });

  it('compiles a file with a syntax error without throwing', () => {
    const modules = modulesOf({ 'src/bad.ts': 'export const = ;' });
    expect(modules.map((module) => module.path)).toEqual(['src/bad.ts']);
  });

  it('resolves index files and relative paths from the importing file', () => {
    const modules = modulesOf({
      'src/ui/a.ts':
        "import { b } from '../lib';\nimport { c } from './missing';\nexport const a = [b, c];",
      'src/lib/index.ts': 'export const b = 1;',
    });
    expect(modules[0]?.imports).toEqual({
      '../lib': { kind: 'file', path: 'src/lib/index.ts' },
      './missing': { kind: 'external', missing: 'file' },
    });
  });
});

describe('never runs uploaded code', () => {
  it('leaves a top-level side effect unrun while compiling and analyzing', () => {
    const marker = '__screenCompilerSideEffect';
    const files: Record<string, string> = {
      'src/Evil.tsx': `(globalThis as Record<string, unknown>).${marker} = true;
throw new Error('ran on the server');
export const Evil = () => <p />;`,
    };
    const textFiles: TextFile[] = [
      { kind: 'source', path: 'src/Evil.tsx', content: files['src/Evil.tsx'] ?? '' },
    ];
    const input = { files: textFiles, assetPaths: [], aliases: [] };
    expect(() => compileModules(input)).not.toThrow();
    expect(() => findComponents(input)).not.toThrow();
    expect((globalThis as Record<string, unknown>)[marker]).toBeUndefined();
  });
});

describe('unresolvedImportsOf', () => {
  const files = {
    'src/A.tsx': "import { b } from './b';\nexport const A = () => <p>{b}</p>;",
    'src/b.ts': "import { c } from './c';\nexport const b = c;",
    'src/c.ts':
      "import pad from 'left-pad';\nimport { a } from './b';\nexport const c = pad('x') + a;",
    'src/Plain.tsx': "import './s.css';\nexport const Plain = () => <p />;",
  };
  const modules = modulesOf(files, ['src/logo.svg']).map((module) => module);

  it('finds an outside package imported through another uploaded file, even in a cycle', () => {
    expect(unresolvedImportsOf('src/A.tsx', modules)).toEqual(['left-pad']);
    expect(unresolvedImportsOf('src/b.ts', modules)).toEqual(['left-pad']);
  });

  it('says whether a file or a package is missing in each problem', () => {
    const missing = new Map([
      ['@/gone', 'file' as const],
      ['left-pad', 'package' as const],
    ]);
    const [file, pkg] = unresolvedImportProblems(['@/gone', 'left-pad'], missing);
    expect(file?.message).toBe(
      'The file "@/gone" isn\'t in the project, so the preview shows a placeholder.',
    );
    expect(pkg?.message).toContain('The preview doesn\'t have the package "left-pad"');
  });

  it('is empty for a module whose imports all resolve', () => {
    const resolved = modulesOf({ ...files, 'src/s.css': '.a{}' });
    expect(unresolvedImportsOf('src/Plain.tsx', resolved)).toEqual([]);
  });

  it('counts an import of a file that was not uploaded', () => {
    expect(
      unresolvedImportsOf(
        'src/a.ts',
        modulesOf({ 'src/a.ts': "import { x } from './nope';\nexport const a = x;" }),
      ),
    ).toEqual(['./nope']);
  });

  it('lists each specifier once, in the order met', () => {
    const many = modulesOf({
      'src/a.ts': "import 'z-pkg';\nimport './b';\nimport 'a-pkg';",
      'src/b.ts': "import 'a-pkg';\nimport 'm-pkg';",
    });
    expect(unresolvedImportsOf('src/a.ts', many)).toEqual(['z-pkg', 'a-pkg', 'm-pkg']);
  });

  it('gives a component an UNRESOLVED_IMPORT through another file', () => {
    const { components } = findComponents({
      files: [
        ...Object.entries(files).map(([path, content]) => ({
          kind: 'source' as const,
          path,
          content,
        })),
        { kind: 'css' as const, path: 'src/s.css', content: '.a{}' },
      ],
      assetPaths: [],
      aliases: [],
    });
    const a = components.find((component) => component.name === 'A');
    expect(a?.unresolvedImports).toEqual(['left-pad']);
    expect(a?.problems.map((problem) => problem.code)).toEqual(['UNRESOLVED_IMPORT']);
    expect(components.find((c) => c.name === 'Plain')?.unresolvedImports).toEqual([]);
  });
});
