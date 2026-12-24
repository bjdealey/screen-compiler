import './zodConfig.ts';
import { z } from 'zod';
import {
  appPathSchema,
  componentRefSchema,
  pathAliasSchema,
  projectSettingsSchema,
  screenSchema,
  type AppPath,
  type ComponentRef,
  type PathAlias,
  type ProjectFile,
  type ProjectSettings,
  type Screen,
} from './project.ts';
import { PREVIEW_PACKAGES, type PreviewPackage } from './previewPackages.ts';
import { propValueSchema, type PropKind, type PropValue } from './props.ts';

/** Every /api/* request carries this header with CONTRACT_VERSION as its value. */
export const CONTRACT_HEADER = 'X-Screen-Compiler-Contract';
export const CONTRACT_VERSION = 2;

// ---------------------------------------------------------------------------------------------
// Analysis

export type ComponentProblem =
  | { code: 'NO_PROPS_TYPE'; message: string } // props couldn't be read; the component takes none
  | { code: 'UNRESOLVED_IMPORT'; message: string; specifier: string }
  | { code: 'REQUIRED_PROP_NEEDS_VALUE'; message: string; prop: string } // required, no default, no typeDefault
  | { code: 'SOURCE_ERROR'; message: string }; // its file has syntax errors

export interface PropSpec {
  name: string;
  required: boolean;
  kind: PropKind;
  options?: (string | number)[]; // enum only, in declaration order
  default?: PropValue; // from a default in the parameter list
  typeDefault?: PropValue; // a value of the prop's type built by the analyzer; absent when it can't
  description?: string; // the prop's JSDoc
  typeText: string; // the TypeScript type as written, shown in the inspector
}

export interface ComponentSpec {
  ref: ComponentRef;
  name: string; // the export name, or the function's name for a default export, or the file's base name in PascalCase
  importKind: 'named' | 'default';
  description?: string; // the component's JSDoc
  props: PropSpec[]; // in declaration order; excludes node-like children
  children: 'none' | 'optional' | 'required'; // node-like children only
  problems: ComponentProblem[];
  /** Imports left after compiling that it can't resolve. Non-empty = placeholder. */
  unresolvedImports: string[];
}

/** What an import that doesn't resolve names: a file that isn't in the project, or a package. */
export type MissingImport = 'file' | 'package';

export type ResolvedImport =
  | { kind: 'react'; module: 'react' | 'react/jsx-runtime' | 'react-dom' }
  | { kind: 'file'; path: AppPath } // a source, css or asset file
  | { kind: 'package'; name: PreviewPackage } // one the preview has its own copy of
  | { kind: 'external'; missing: MissingImport }; // anything else

export interface CompiledModule {
  path: AppPath; // a source file
  code: string; // CommonJS, run as function (require, module, exports); type-only imports removed
  imports: Record<string, ResolvedImport>; // keyed by specifier, for every require left in code
}

export interface CompiledStyle {
  path: AppPath; // a css file
  css: string; // scoped already for .module.css; url() references replaced by placeholders
  classMap?: Record<string, string>; // .module.css only: local name -> scoped name
  urls: { placeholder: string; path: AppPath | null }[]; // null: not an uploaded asset
  imports: AppPath[]; // uploaded CSS files this one @imports, applied before it
  tailwind: boolean; // contains @import "tailwindcss"
}

export interface Diagnostic {
  path: AppPath;
  line: number; // 1-based
  column: number; // 1-based
  severity: 'error' | 'warning';
  message: string;
}

export const componentProblemSchema: z.ZodType<ComponentProblem> = z.discriminatedUnion('code', [
  z.strictObject({ code: z.literal('NO_PROPS_TYPE'), message: z.string() }),
  z.strictObject({
    code: z.literal('UNRESOLVED_IMPORT'),
    message: z.string(),
    specifier: z.string(),
  }),
  z.strictObject({
    code: z.literal('REQUIRED_PROP_NEEDS_VALUE'),
    message: z.string(),
    prop: z.string(),
  }),
  z.strictObject({ code: z.literal('SOURCE_ERROR'), message: z.string() }),
]);

export const propSpecSchema: z.ZodType<PropSpec> = z.strictObject({
  name: z.string().min(1),
  required: z.boolean(),
  kind: z.enum([
    'string',
    'number',
    'boolean',
    'enum',
    'node',
    'element',
    'function',
    'json',
    'unsupported',
  ]),
  options: z.array(z.union([z.string(), z.number()])).optional(),
  default: propValueSchema.optional(),
  typeDefault: propValueSchema.optional(),
  description: z.string().optional(),
  typeText: z.string(),
});

export const componentSpecSchema: z.ZodType<ComponentSpec> = z.strictObject({
  ref: componentRefSchema,
  name: z.string().min(1),
  importKind: z.enum(['named', 'default']),
  description: z.string().optional(),
  props: z.array(propSpecSchema),
  children: z.enum(['none', 'optional', 'required']),
  problems: z.array(componentProblemSchema),
  unresolvedImports: z.array(z.string()),
});

export const resolvedImportSchema: z.ZodType<ResolvedImport> = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('react'),
    module: z.enum(['react', 'react/jsx-runtime', 'react-dom']),
  }),
  z.strictObject({ kind: z.literal('file'), path: appPathSchema }),
  z.strictObject({ kind: z.literal('package'), name: z.enum(PREVIEW_PACKAGES) }),
  z.strictObject({ kind: z.literal('external'), missing: z.enum(['file', 'package']) }),
]);

export const compiledModuleSchema: z.ZodType<CompiledModule> = z.strictObject({
  path: appPathSchema,
  code: z.string(),
  imports: z.record(z.string(), resolvedImportSchema),
});

export const compiledStyleSchema: z.ZodType<CompiledStyle> = z.strictObject({
  path: appPathSchema,
  css: z.string(),
  classMap: z.record(z.string(), z.string()).optional(),
  urls: z.array(z.strictObject({ placeholder: z.string(), path: appPathSchema.nullable() })),
  imports: z.array(appPathSchema),
  tailwind: z.boolean(),
});

export const diagnosticSchema: z.ZodType<Diagnostic> = z.strictObject({
  path: appPathSchema,
  line: z.number().int().min(1),
  column: z.number().int().min(1),
  severity: z.enum(['error', 'warning']),
  message: z.string(),
});

// ---------------------------------------------------------------------------------------------
// POST /api/analyze

export type TextFile = Extract<ProjectFile, { kind: 'source' | 'css' }>;

export interface AnalyzeRequest {
  files: TextFile[]; // every source and css file in the project
  assetPaths: AppPath[]; // their data never goes to the API
  aliases: PathAlias[];
}

export interface AnalyzeResponse {
  components: ComponentSpec[]; // sorted by name, then by file
  modules: CompiledModule[]; // one for every source file except .d.ts
  styles: CompiledStyle[]; // one for every css file
  diagnostics: Diagnostic[];
}

export const textFileSchema: z.ZodType<TextFile> = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('source'), path: appPathSchema, content: z.string() }),
  z.strictObject({ kind: z.literal('css'), path: appPathSchema, content: z.string() }),
]);

export const analyzeRequestSchema: z.ZodType<AnalyzeRequest> = z.strictObject({
  files: z.array(textFileSchema),
  assetPaths: z.array(appPathSchema),
  aliases: z.array(pathAliasSchema),
});

export const analyzeResponseSchema: z.ZodType<AnalyzeResponse> = z.strictObject({
  components: z.array(componentSpecSchema),
  modules: z.array(compiledModuleSchema),
  styles: z.array(compiledStyleSchema),
  diagnostics: z.array(diagnosticSchema),
});

// ---------------------------------------------------------------------------------------------
// POST /api/export

export interface ExportRequest {
  files: TextFile[];
  assetPaths: AppPath[];
  settings: ProjectSettings;
  screen: Screen;
}

export interface ExportResponse {
  path: AppPath; // <screensDir>/<ComponentName>.tsx
  componentName: string; // e.g. "SignInScreen"
  code: string; // Prettier-formatted, ends with "\n"
  diagnostics: Diagnostic[]; // the type-check of this file only, path = the file's path
}

export const exportRequestSchema: z.ZodType<ExportRequest> = z.strictObject({
  files: z.array(textFileSchema),
  assetPaths: z.array(appPathSchema),
  settings: projectSettingsSchema,
  screen: screenSchema,
});

export const exportResponseSchema: z.ZodType<ExportResponse> = z.strictObject({
  path: appPathSchema,
  componentName: z.string().min(1),
  code: z.string().endsWith('\n'),
  diagnostics: z.array(diagnosticSchema),
});

// ---------------------------------------------------------------------------------------------
// Errors

export const API_ERROR_CODES = [
  'INVALID_JSON',
  'NOT_FOUND',
  'CLIENT_OUTDATED',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'VALIDATION_ERROR',
  'UNKNOWN_COMPONENT',
  'RATE_LIMITED',
  'CLIENT_BUSY',
  'SERVER_BUSY',
  'WORK_LIMIT_EXCEEDED',
  'INTERNAL_ERROR',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** Every non-2xx response from /api/*. `message` is safe to show and never holds uploaded content. */
export interface ApiError {
  error: { code: ApiErrorCode; message: string; details?: Record<string, unknown> };
}

export const apiErrorSchema: z.ZodType<ApiError> = z.strictObject({
  error: z.strictObject({
    code: z.enum(API_ERROR_CODES),
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
