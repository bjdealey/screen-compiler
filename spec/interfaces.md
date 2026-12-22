# Interfaces: Screen Compiler — V1

The contracts between `apps/web`, `apps/api` and `packages/shared`. Every type here lives in
`packages/shared/src/` and is exported from `@screen-compiler/shared`. Each type that crosses a
boundary has a `zod` schema next to it, and the receiving side parses with that schema before
using the data. Behaviour comes from [SPEC.md](SPEC.md) and numbers from
[CONSTRAINTS.md](../CONSTRAINTS.md).

The editor and the API always ship together in one Railway service, so there is one version of
each contract at a time. A tab left open across a release may send an old shape: it gets `422`,
and the editor asks the owner to reload.

## 1. Project model (`project.ts`)

```ts
export const PROJECT_FORMAT = 'screen-compiler/project';
export const PROJECT_VERSION = 1;

/** A POSIX path inside the owner's app, e.g. "src/components/Button.tsx". See "Paths". */
export type AppPath = string;
/** crypto.randomUUID() */
export type NodeId = string;
export type ScreenId = string;

export interface Project {
  format: typeof PROJECT_FORMAT;
  version: typeof PROJECT_VERSION;
  name: string; // 1–80 chars
  settings: ProjectSettings;
  files: ProjectFile[]; // unique by path
  screens: Screen[]; // order shown in the editor
}

export interface ProjectSettings {
  componentsDir: AppPath; // default "src/components"
  screensDir: AppPath; // default "src/screens"
  aliases: PathAlias[]; // default [{ prefix: "@/", target: "src/" }]
  tailwind: 'auto' | 'on' | 'off'; // default "auto": on when a CSS file has @import "tailwindcss"
}

export interface PathAlias {
  prefix: string; // ends with "/", e.g. "@/" or "~/"
  target: AppPath; // ends with "/", e.g. "src/"
}

export type ProjectFile =
  | { kind: 'source'; path: AppPath; content: string } // .ts, .tsx
  | { kind: 'css'; path: AppPath; content: string } // .css, including .module.css
  | { kind: 'image'; path: AppPath; dataUrl: string }; // .svg .png .jpg .jpeg .gif .webp

export interface Screen {
  id: ScreenId;
  name: string; // 1–60 chars; letters, digits, spaces, "-" and "_"; must start with a letter
  frameWidth: number; // 320–2560; presets 390, 768, 1280
  root: GroupNode;
}

export type LayoutNode = GroupNode | InstanceNode;

export interface GroupNode {
  type: 'group';
  id: NodeId;
  direction: 'row' | 'column';
  gap: number; // px, 0–256, integer
  padding: number; // px, 0–256, integer
  align: 'start' | 'center' | 'end' | 'stretch';
  justify: 'start' | 'center' | 'end' | 'space-between';
  wrap: boolean;
  grow: boolean;
  children: LayoutNode[];
}

export interface InstanceNode {
  type: 'instance';
  id: NodeId;
  component: ComponentRef;
  props: Record<string, PropValue>; // unset props are absent
  /** Only when the component accepts children: nested nodes, or text. null = none given. */
  children: LayoutNode[] | string | null;
  grow: boolean;
}

/** Identifies a component by the file that exports it and the export's name. */
export interface ComponentRef {
  file: AppPath;
  exportName: string; // "default" for a default export
}
```

### Prop values (`props.ts`)

```ts
export type PropKind = 'string' | 'number' | 'boolean' | 'enum' | 'node' | 'function' | 'json';

export type PropValue =
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: number } // finite only
  | { kind: 'boolean'; value: boolean }
  | { kind: 'enum'; value: string | number } // must be one of the PropSpec's options
  | { kind: 'node'; value: string } // text
  | { kind: 'function' } // a no-op, () => {}
  | { kind: 'json'; value: JsonValue };

export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
```

`children` is never in `props`. It lives in `InstanceNode.children`.

### Paths

An `AppPath`:

- is relative, with `/` separators;
- has no leading `/`, no `.` or `..` segments, no backslashes, and no empty segments;
- is at most 260 characters long.

Files keep the case they were uploaded with, and paths compare case-sensitively. The schema
refuses anything else.

## 2. Analysis (`api.ts`)

```ts
export interface ComponentSpec {
  ref: ComponentRef;
  name: string; // the export name, or the function's name for a default export, or the file's base name in PascalCase
  importKind: 'named' | 'default';
  description?: string; // the component's JSDoc
  props: PropSpec[]; // in declaration order; never includes children
  children: 'none' | 'optional' | 'required';
  problems: ComponentProblem[];
  /** Imports this component can't resolve, directly or through other uploaded files. Non-empty = placeholder. */
  unresolvedImports: string[];
}

export interface PropSpec {
  name: string;
  required: boolean;
  kind: PropKind;
  options?: (string | number)[]; // enum only, in declaration order
  default?: PropValue; // from a default in the parameter list
  description?: string; // the prop's JSDoc
  typeText: string; // the TypeScript type as written, shown in the inspector
}

export type ComponentProblem =
  | { code: 'NO_PROPS_TYPE'; message: string } // props couldn't be read; the component takes none
  | { code: 'UNRESOLVED_IMPORT'; message: string; specifier: string }
  | { code: 'SOURCE_ERROR'; message: string }; // its file has syntax errors

export interface CompiledModule {
  path: AppPath; // a source file
  code: string; // CommonJS, run as function (require, module, exports)
  imports: Record<string, ResolvedImport>; // keyed by specifier, exactly as written in the file
}

export type ResolvedImport =
  | { kind: 'react'; module: 'react' | 'react/jsx-runtime' | 'react-dom' }
  | { kind: 'file'; path: AppPath } // a source, css or image file
  | { kind: 'external' }; // anything else

export interface CompiledStyle {
  path: AppPath; // a css file
  css: string; // scoped already for .module.css
  classMap?: Record<string, string>; // .module.css only: local name -> scoped name
}

export interface Diagnostic {
  path: AppPath;
  line: number; // 1-based
  column: number; // 1-based
  severity: 'error' | 'warning';
  message: string;
}
```

### What counts as a component, and each prop's kind

These rules are the ones in SPEC.md, under "Components and props". The analyzer decides each
prop's kind from its declared type, after removing `undefined` and `null` and resolving aliases,
in this order:

1. A prop named `children` sets `ComponentSpec.children`.
2. Any type that includes a call signature is `function`.
3. `string` is `string`.
4. `number` is `number`.
5. `boolean`, including `true | false`, is `boolean`.
6. A union of string or number literals is `enum`, with the literals as its `options`.
7. `ReactNode`, `ReactElement` or `JSX.Element` is `node`.
8. Anything else is `json`.

## 3. HTTP API (`apps/api`)

Both endpoints are stateless pure functions of their request body. They change nothing, so a
client may retry them freely; that's why they're named as actions, not resources.

All `/api/*` routes:

- take and return `application/json; charset=utf-8`;
- are same-origin only (no CORS headers);
- send `Cache-Control: no-store`.

### `POST /api/analyze`

```ts
export interface AnalyzeRequest {
  files: TextFile[]; // every source and css file in the project
  imagePaths: AppPath[]; // so imports of images resolve; image data never goes to the API
  aliases: PathAlias[];
}
export type TextFile = Extract<ProjectFile, { kind: 'source' | 'css' }>;

export interface AnalyzeResponse {
  components: ComponentSpec[]; // sorted by name, then by file
  modules: CompiledModule[]; // one for every source file
  styles: CompiledStyle[]; // one for every css file
  diagnostics: Diagnostic[];
}
```

`200` whenever the body is valid. Syntax and type problems in the uploaded files are
`diagnostics` and `problems`, never an error status.

### `POST /api/export`

```ts
export interface ExportRequest {
  files: TextFile[];
  imagePaths: AppPath[];
  settings: ProjectSettings;
  screen: Screen;
}

export interface ExportResponse {
  path: AppPath; // <screensDir>/<ComponentName>.tsx
  componentName: string; // e.g. "SignInScreen"
  code: string; // Prettier-formatted, ends with "\n"
  diagnostics: Diagnostic[]; // the type-check of this file only, path = the file's path
}
```

The API analyses the files again rather than trusting component specs from the client.

- An instance whose `ComponentRef` names a component that doesn't exist gets `422`
  `UNKNOWN_COMPONENT`, with `details.nodeIds`.
- A prop that doesn't exist on its component, or whose kind doesn't match, is left out of the
  export and reported as a `warning` diagnostic on line 1.

### Errors

Every non-2xx response from `/api/*` has this body. `message` is plain English, safe to show,
and never holds uploaded content.

```ts
export interface ApiError {
  error: { code: ApiErrorCode; message: string; details?: Record<string, unknown> };
}
```

| Status | `code`                   | When                                                                        | `details`                         |
| ------ | ------------------------ | --------------------------------------------------------------------------- | --------------------------------- |
| 400    | `INVALID_JSON`           | The body isn't JSON                                                         | —                                 |
| 404    | `NOT_FOUND`              | No such `/api/*` route                                                      | —                                 |
| 413    | `PAYLOAD_TOO_LARGE`      | Body over 5 MB, more than 300 files, or one file over 512 kB                | `{ limit, path? }`                |
| 415    | `UNSUPPORTED_MEDIA_TYPE` | `Content-Type` isn't `application/json`                                     | —                                 |
| 422    | `VALIDATION_ERROR`       | The body doesn't match the schema (including a bad `AppPath`)               | `{ issues: [{ path, message }] }` |
| 422    | `UNKNOWN_COMPONENT`      | Export only: see above                                                      | `{ nodeIds }`                     |
| 429    | `RATE_LIMITED`           | Over 60 requests a minute from this client; `Retry-After` header in seconds | `{ retryAfter }`                  |
| 503    | `SERVER_BUSY`            | Two jobs running and eight queued already; `Retry-After: 5`                 | —                                 |
| 503    | `WORK_LIMIT_EXCEEDED`    | The job ran over 10 s and was stopped                                       | `{ limitMs }`                     |
| 500    | `INTERNAL_ERROR`         | Anything unexpected; reported to Sentry without the request body            | —                                 |

This replaces the template's `{ error: "not found" }` and `{ error: "internal error" }` bodies.
`/healthz` is unchanged.

### How the work runs

- Analysis and export run in `worker_threads` workers: at most 2 at once, and at most 8
  requests waiting. The TypeScript compiler is synchronous, so the only way to enforce the
  10 s limit is to terminate the worker. A stopped worker is replaced.
- Each worker loads React's types once and builds an in-memory compiler host per request. It
  keeps nothing from one request to the next.
- The client key for rate limiting is the `X-Real-IP` header Railway's edge sets. If it's
  missing, the socket address is used. Counters live in memory, in a fixed one-minute window.
- Request logs hold the method, path, status, duration, body size and file count. They never
  hold the body.

## 4. Shared functions (`packages/shared`)

These are pure, with no DOM and no Node APIs, so both apps and the tests use the same code.

```ts
// layout.ts: the preview and the export both use these, which is what keeps them alike
export function groupStyle(group: GroupNode): CSSProperties;
export const growWrapperStyle: CSSProperties; // { flex: 1, minWidth: 0 }

// props.ts
export function defaultPropValue(prop: PropSpec): PropValue | undefined; // undefined when optional
export function initialProps(component: ComponentSpec): Record<string, PropValue>;
export function propToLiteral(value: PropValue): unknown; // the JS value rendered for a prop

// paths.ts
export function resolveImport(
  specifier: string,
  from: AppPath,
  filePaths: ReadonlySet<AppPath>,
  aliases: PathAlias[],
): ResolvedImport;
export function relativeImportPath(fromFile: AppPath, toFile: AppPath): string; // "../components/Button"
export function screenComponentName(screenName: string): string; // "sign in" -> "SignInScreen"
export function screenFilePath(settings: ProjectSettings, screen: Screen): AppPath;

// projectFile.ts
export function serializeProject(project: Project): string; // JSON, 2-space indent
export function parseProjectFile(text: string): ParseResult;
export type ParseResult =
  | { ok: true; project: Project }
  | {
      ok: false;
      reason: 'NOT_JSON' | 'NOT_A_PROJECT' | 'NEWER_VERSION' | 'INVALID' | 'TOO_LARGE';
      message: string;
    };

// limits.ts
export const LIMITS = {
  maxBodyBytes: 5 * 1024 * 1024,
  maxFiles: 300,
  maxFileBytes: 512 * 1024,
  maxProjectBytes: 10 * 1024 * 1024,
  workLimitMs: 10_000,
  requestsPerMinute: 60,
  maxRunningJobs: 2,
  maxQueuedJobs: 8,
} as const;
```

**Grow.** A group with `grow` gets `flex: 1` in its own style. An instance with `grow` is
wrapped in `<div style={growWrapperStyle}>`. The preview and the export both do this, because a
component may not accept a `style` prop.

**Resolving imports.** `resolveImport` tries these in order:

1. `react`, `react/jsx-runtime` and `react-dom` resolve to React.
2. A relative specifier is resolved against the importing file.
3. A specifier starting with an alias prefix has the prefix replaced by its target.
4. A specifier that resolved to a path looks for that exact path first. Then it tries the
   path with `.tsx`, `.ts`, `.css` added, then `/index.tsx` and `/index.ts`.
5. Anything not found is `external`.

## 5. Editor ↔ preview frame (`messages.ts`)

The canvas holds `<iframe src="/preview.html" sandbox="allow-scripts">`. Its origin is opaque
(`"null"`).

- The editor posts with target origin `"*"`. It accepts a message only when `event.source` is
  that iframe's `contentWindow`.
- The preview accepts a message only when `event.source === window.parent`.
- Both sides parse every message with the schema below, and drop anything that doesn't parse
  or carries another `protocol`.

```ts
export const PREVIEW_PROTOCOL = 1;

export type EditorToPreview =
  | {
      type: 'load'; // after every analysis; the preview discards everything it had loaded
      protocol: 1;
      modules: CompiledModule[];
      styles: CompiledStyle[];
      images: Record<AppPath, string>; // data URLs
      components: Pick<ComponentSpec, 'ref' | 'name' | 'unresolvedImports'>[];
      tailwind: { enabled: boolean; css: string }; // css = the project's CSS, given to Tailwind
    }
  | {
      type: 'render'; // after every edit; cheap, never reloads modules
      protocol: 1;
      revision: number; // increases by one with each render message
      screen: Screen;
      mode: 'edit' | 'clean';
    };

export type PreviewToEditor =
  | { type: 'ready'; protocol: 1 } // sent once, on start; the editor then sends load and render
  | {
      type: 'rendered';
      protocol: 1;
      revision: number; // the render it reflects
      height: number; // content height in px; the editor sizes the iframe to it, so the frame never scrolls
      rects: { id: NodeId; x: number; y: number; width: number; height: number }[]; // edit mode only
    }
  | { type: 'renderError'; protocol: 1; nodeId: NodeId; message: string }
  | { type: 'loadError'; protocol: 1; path: AppPath; message: string };
```

How the frame and the editor work together:

- **`rendered`** is sent after each `render` commits. It's sent again whenever a
  `ResizeObserver` sees a node's box change, for example when an image or a font loads.
- **Selecting and dragging happen in the editor**, in an overlay on top of the iframe, using
  `rects`. The iframe itself never receives pointer events in edit mode, and in clean mode it
  receives them all.
- **Edit mode** wraps each instance in `<span data-node-id style="display: contents">`. This
  leaves layout alone, and the frame measures each node from its wrapper's child elements.
  Clean mode renders without the wrappers.
- **Module loader:**
  - A component with a non-empty `unresolvedImports` renders as a placeholder, and its modules
    are never evaluated.
  - `require` looks the specifier up in its module's `imports`:
    - React specifiers give the preview's own React.
    - A source file gives that module's exports.
    - A css file injects its `<style>` once and gives its `classMap`, or `{}` for plain CSS.
    - An image gives its data URL.
- **Errors:**
  - A render error in one instance is caught by an error boundary around that instance, which
    shows the message in its place.
  - Errors from uploaded code are never sent to Sentry. The preview runtime doesn't load the
    Sentry SDK.

## 6. Storage (`apps/web`)

- **IndexedDB:** database `screen-compiler`, version 1, object store `kv`.
  - Key `project`: the `Project`.
  - Key `analysis`: `{ filesHash: string; response: AnalyzeResponse }`. `filesHash` is a SHA-256
    of the sorted text files, the image paths and the aliases. On load, a matching hash reuses
    the stored analysis, and anything else calls `/api/analyze`.
- **Writes** are debounced to at most one every 500 ms, so a change is saved within a second.
- **Project file:**
  - Its name is `<slug of project name>.screens.json`, and its content is
    `serializeProject(project)`.
  - Opening one uses `parseProjectFile`. Any `ok: false` shows its `message` and changes
    nothing.
  - A version above `PROJECT_VERSION` is `NEWER_VERSION`.
  - A file over `maxProjectBytes` is `TOO_LARGE`.

## 7. HTTP headers (`apps/api` serving `apps/web/dist`)

| Path                                | Header                                                                                                                                                                                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/` and other editor pages          | `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; connect-src 'self' <Sentry ingest origin>; object-src 'none'; base-uri 'none'; frame-ancestors 'none'` |
| `/preview.html`                     | `Content-Security-Policy: default-src 'none'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; frame-ancestors 'self'`                                      |
| `/assets/*` used by `/preview.html` | `Access-Control-Allow-Origin: *`: the frame's opaque origin loads Vite's `crossorigin` module scripts                                                                                                                                                   |
| everything                          | `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`                                                                                                                                                                                       |

The Sentry ingest origin comes from the DSN in `sentry.config.json`.

`connect-src 'none'` in the preview means uploaded components can't make network requests,
which is right for static screens.
