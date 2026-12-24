import { describe, expect, it } from 'vitest';
import {
  analyzeRequestSchema,
  analyzeResponseSchema,
  apiErrorSchema,
  API_ERROR_CODES,
  componentProblemSchema,
  componentSpecSchema,
  compiledModuleSchema,
  compiledStyleSchema,
  CONTRACT_HEADER,
  CONTRACT_VERSION,
  defaultSettings,
  diagnosticSchema,
  exportRequestSchema,
  exportResponseSchema,
  propSpecSchema,
  resolvedImportSchema,
  type AnalyzeResponse,
  type ComponentSpec,
} from './index.ts';

const spec: ComponentSpec = {
  ref: { file: 'src/components/Button.tsx', exportName: 'Button' },
  name: 'Button',
  importKind: 'named',
  description: 'A button.',
  props: [
    {
      name: 'size',
      required: true,
      kind: 'enum',
      options: ['sm', 2],
      typeDefault: { kind: 'enum', value: 'sm' },
      typeText: "'sm' | 2",
    },
    {
      name: 'onClick',
      required: false,
      kind: 'function',
      default: { kind: 'function', isAsync: false },
      typeText: '() => void',
      description: 'Called on click.',
    },
  ],
  children: 'optional',
  problems: [{ code: 'UNRESOLVED_IMPORT', message: 'no lodash', specifier: 'lodash' }],
  unresolvedImports: ['lodash'],
};

const response: AnalyzeResponse = {
  components: [spec],
  modules: [
    {
      path: 'src/components/Button.tsx',
      code: 'exports.Button = 1;',
      imports: {
        react: { kind: 'react', module: 'react' },
        './Button.css': { kind: 'file', path: 'src/components/Button.css' },
        lodash: { kind: 'external', missing: 'package' },
      },
    },
  ],
  styles: [
    {
      path: 'src/components/Button.module.css',
      css: '.a_1 {}',
      classMap: { a: 'a_1' },
      urls: [
        { placeholder: '__URL_0__', path: 'src/logo.svg' },
        { placeholder: '__URL_1__', path: null },
      ],
      imports: [],
      tailwind: false,
    },
  ],
  diagnostics: [{ path: 'src/a.tsx', line: 1, column: 1, severity: 'warning', message: 'hmm' }],
};

describe('contract constants', () => {
  it('names the header and version', () => {
    expect(CONTRACT_HEADER).toBe('X-Screen-Compiler-Contract');
    expect(CONTRACT_VERSION).toBe(2);
  });
});

describe('analysis schemas', () => {
  it('accepts a full component spec and rejects stray keys', () => {
    expect(componentSpecSchema.safeParse(spec).success).toBe(true);
    expect(componentSpecSchema.safeParse({ ...spec, extra: 1 }).success).toBe(false);
  });

  it('rejects a prop with an unknown kind', () => {
    expect(propSpecSchema.safeParse({ ...spec.props[0], kind: 'date' }).success).toBe(false);
  });

  it('validates each component problem by its code', () => {
    expect(componentProblemSchema.safeParse({ code: 'NO_PROPS_TYPE', message: 'm' }).success).toBe(
      true,
    );
    expect(
      componentProblemSchema.safeParse({ code: 'REQUIRED_PROP_NEEDS_VALUE', message: 'm' }).success,
    ).toBe(false);
    expect(componentProblemSchema.safeParse({ code: 'SOURCE_ERROR', message: 'm' }).success).toBe(
      true,
    );
    expect(componentProblemSchema.safeParse({ code: 'OTHER', message: 'm' }).success).toBe(false);
  });

  it('validates resolved imports', () => {
    expect(resolvedImportSchema.safeParse({ kind: 'react', module: 'vue' }).success).toBe(false);
    expect(resolvedImportSchema.safeParse({ kind: 'file', path: '../x' }).success).toBe(false);
    expect(resolvedImportSchema.safeParse({ kind: 'external', missing: 'file' }).success).toBe(
      true,
    );
  });

  it('takes only the packages on the list', () => {
    const parse = (name: string) => resolvedImportSchema.safeParse({ kind: 'package', name });
    expect(parse('clsx').success).toBe(true);
    expect(parse('left-pad').success).toBe(false);
  });

  it('validates compiled modules and styles', () => {
    expect(compiledModuleSchema.safeParse(response.modules[0]).success).toBe(true);
    expect(compiledModuleSchema.safeParse({ ...response.modules[0], path: '/abs' }).success).toBe(
      false,
    );
    expect(compiledStyleSchema.safeParse(response.styles[0]).success).toBe(true);
    expect(compiledStyleSchema.safeParse({ ...response.styles[0], tailwind: 'yes' }).success).toBe(
      false,
    );
  });

  it('requires 1-based diagnostic positions', () => {
    const ok = response.diagnostics[0];
    expect(diagnosticSchema.safeParse(ok).success).toBe(true);
    expect(diagnosticSchema.safeParse({ ...ok, line: 0 }).success).toBe(false);
    expect(diagnosticSchema.safeParse({ ...ok, column: 1.5 }).success).toBe(false);
    expect(diagnosticSchema.safeParse({ ...ok, severity: 'info' }).success).toBe(false);
  });

  it('round-trips an analyze response', () => {
    expect(analyzeResponseSchema.parse(response)).toEqual(response);
    expect(analyzeResponseSchema.safeParse({ ...response, diagnostics: undefined }).success).toBe(
      false,
    );
  });
});

describe('request schemas', () => {
  const request = {
    files: [
      { kind: 'source', path: 'src/a.tsx', content: 'export {}' },
      { kind: 'css', path: 'src/a.css', content: 'a{}' },
    ],
    assetPaths: ['src/logo.svg'],
    aliases: defaultSettings().aliases,
  };

  it('accepts an analyze request', () => {
    expect(analyzeRequestSchema.safeParse(request).success).toBe(true);
  });

  it('refuses an asset among the text files, a bad path and a bad alias', () => {
    const asset = { kind: 'asset', path: 'a.png', dataUrl: 'data:image/png;base64,AA' };
    expect(analyzeRequestSchema.safeParse({ ...request, files: [asset] }).success).toBe(false);
    expect(analyzeRequestSchema.safeParse({ ...request, assetPaths: ['../x.png'] }).success).toBe(
      false,
    );
    expect(
      analyzeRequestSchema.safeParse({ ...request, aliases: [{ prefix: '@', target: 'src/' }] })
        .success,
    ).toBe(false);
  });

  it('accepts an export request and refuses a missing screen', () => {
    const screen = {
      id: 's1',
      name: 'Sign in',
      frame: { width: 390, height: 844 },
      root: {
        type: 'group',
        id: 'g',
        direction: 'column',
        gap: 0,
        padding: 0,
        align: 'stretch',
        justify: 'start',
        wrap: false,
        grow: false,
        children: [],
      },
    };
    const body = {
      files: request.files,
      assetPaths: request.assetPaths,
      settings: defaultSettings(),
      screen,
    };
    expect(exportRequestSchema.safeParse(body).success).toBe(true);
    expect(exportRequestSchema.safeParse({ ...body, screen: undefined }).success).toBe(false);
  });

  it('requires export code to end with a newline', () => {
    const ok = {
      path: 'src/screens/SignInScreen.tsx',
      componentName: 'SignInScreen',
      code: 'export {};\n',
      diagnostics: [],
    };
    expect(exportResponseSchema.safeParse(ok).success).toBe(true);
    expect(exportResponseSchema.safeParse({ ...ok, code: 'export {};' }).success).toBe(false);
  });
});

describe('ApiError', () => {
  it('lists the twelve documented codes', () => {
    expect(API_ERROR_CODES).toHaveLength(12);
  });

  it('accepts every code, with or without details', () => {
    for (const code of API_ERROR_CODES) {
      expect(apiErrorSchema.safeParse({ error: { code, message: 'm' } }).success).toBe(true);
    }
    expect(
      apiErrorSchema.safeParse({
        error: { code: 'CLIENT_OUTDATED', message: 'm', details: { expected: 1 } },
      }).success,
    ).toBe(true);
  });

  it('refuses an unknown code and a bare string error', () => {
    expect(apiErrorSchema.safeParse({ error: { code: 'NOPE', message: 'm' } }).success).toBe(false);
    expect(apiErrorSchema.safeParse({ error: 'not found' }).success).toBe(false);
  });
});
