# Interfaces: Screen Compiler — V1

The contracts between `apps/web`, `apps/api` and `packages/shared`. Every type here lives in
`packages/shared/src/` and is exported from `@screen-compiler/shared`. Each type that crosses a
boundary has a `zod` schema next to it, and the receiving side parses with that schema before
using the data. Behaviour comes from [SPEC.md](SPEC.md) and numbers from
[CONSTRAINTS.md](../CONSTRAINTS.md).

The editor and the API always ship together in one Railway service, so there is one version of
each contract at a time. Every `/api/*` request carries the header
`X-Screen-Compiler-Contract: 2`. A request with another value, or with none, gets
`409 CLIENT_OUTDATED`, and the editor asks the owner to reload. That's how a tab left open
across a release finds out.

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
  screens: Screen[]; // order shown in the editor; unique by screenComponentName(name)
}

export interface ProjectSettings {
  componentsDir: AppPath; // default upload folder; default "src/components"
  screensDir: AppPath; // default "src/screens"
  aliases: PathAlias[]; // default [{ prefix: "@/", target: "src/" }]
  tailwind: 'auto' | 'on' | 'off'; // default "auto": on when a CSS file has @import "tailwindcss"
  globalStyles: 'auto' | AppPath[]; // default "auto": CSS files no file imports, sorted by path
}

export interface PathAlias {
  prefix: string; // ends with "/", e.g. "@/" or "~/"
  target: AppPath; // ends with "/", e.g. "src/"
}

export type ProjectFile =
  | { kind: 'source'; path: AppPath; content: string } // .ts, .tsx, .d.ts
  | { kind: 'css'; path: AppPath; content: string } // .css, including .module.css
  | { kind: 'asset'; path: AppPath; dataUrl: string }; // .svg .png .jpg .jpeg .gif .webp .woff2 .woff .ttf .otf

export interface Screen {
  id: ScreenId;
  name: string; // 1–60 chars; letters, digits, spaces, "-" and "_"; must start with a letter
  frame: { width: number; height: number }; // each 240–2560; presets 390×844, 768×1024, 1280×800
  root: GroupNode; // at most 2,000 nodes in the tree, nested at most 64 deep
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
  /** Only when the component takes node-like children: nested nodes, or text. null = none given. */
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
export type PropKind =
  | 'string'
  | 'number'
  | 'boolean'
  | 'enum'
  | 'node'
  | 'element'
  | 'function'
  | 'json'
  | 'unsupported';

export type PropValue =
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: number } // finite only
  | { kind: 'boolean'; value: boolean }
  | { kind: 'enum'; value: string | number } // must be one of the PropSpec's options
  | { kind: 'node'; value: string } // text
  | { kind: 'element' } // <></>
  | { kind: 'function'; isAsync: boolean; returns?: JsonValue } // returns absent = () => {}
  | { kind: 'json'; value: JsonValue };

export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
```

`unsupported` props never hold a value. `children` is never in `props`: it lives in
`InstanceNode.children` when it's node-like, and is an ordinary prop otherwise.

### Paths (`paths.ts`)

An `AppPath`:

- is relative, with `/` separators;
- has no leading `/`, no `.` or `..` segments, no backslashes, and no empty segments;
- is at most 260 characters long.

Files keep the case they were uploaded with, and paths compare case-sensitively. The schema
refuses anything else.

```ts
/** Where uploaded files land. Folder uploads drop the selected folder's own name. */
export function uploadPaths(
  targetDir: AppPath,
  files: { name: string; relativePath?: string }[], // relativePath = webkitRelativePath
): {
  accepted: { index: number; path: AppPath }[];
  skipped: { index: number; reason: SkipReason }[];
};
export type SkipReason = 'EXTENSION' | 'TEST_OR_STORY' | 'IGNORED_FOLDER' | 'BAD_PATH';

/** Renames or moves a file, and updates every ComponentRef that points at it. */
export function renameFile(project: Project, from: AppPath, to: AppPath): Project;
```

## 2. Analysis (`api.ts`)

```ts
export interface ComponentSpec {
  ref: ComponentRef;
  name: string; // the export name, or the function's name for a default export, or the file's base name in PascalCase
  importKind: 'named' | 'default';
  description?: string; // the component's JSDoc
  props: PropSpec[]; // in declaration order; excludes node-like children
  children: 'none' | 'optional' | 'required'; // node-like children only
  problems: ComponentProblem[];
  /** Imports left after compiling that it can't resolve, directly or through uploaded files. Non-empty = placeholder. */
  unresolvedImports: string[];
}

export interface PropSpec {
  name: string;
  required: boolean;
  kind: PropKind;
  options?: (string | number)[]; // enum only, in declaration order
  default?: PropValue; // from a default in the parameter list
  typeDefault?: PropValue; // a value of the prop's type built by the analyzer; absent when it can't build one
  description?: string; // the prop's JSDoc
  typeText: string; // the TypeScript type as written, shown in the inspector
}

export type ComponentProblem =
  | { code: 'NO_PROPS_TYPE'; message: string } // props couldn't be read; the component takes none
  | { code: 'UNRESOLVED_IMPORT'; message: string; specifier: string }
  | { code: 'REQUIRED_PROP_NEEDS_VALUE'; message: string; prop: string } // required, no default, no typeDefault
  | { code: 'SOURCE_ERROR'; message: string }; // its file has syntax errors

export interface CompiledModule {
  path: AppPath; // a source file
  code: string; // CommonJS, run as function (require, module, exports); type-only imports removed
  imports: Record<string, ResolvedImport>; // keyed by specifier, for every require left in code
}

export type ResolvedImport =
  | { kind: 'react'; module: 'react' | 'react/jsx-runtime' | 'react-dom' }
  | { kind: 'file'; path: AppPath } // a source, css or asset file
  | { kind: 'package'; name: PreviewPackage } // one of PREVIEW_PACKAGES: the preview has it
  | { kind: 'external'; missing: 'file' | 'package' }; // anything else

export interface CompiledStyle {
  path: AppPath; // a css file
  css: string; // scoped already for .module.css; url() references replaced by placeholders
  classMap?: Record<string, string>; // .module.css only: local name -> scoped name
  urls: { placeholder: string; path: AppPath | null }[]; // null: not an uploaded asset, left as written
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
```

### What counts as a component, and each prop's kind

These rules are the ones in SPEC.md, under "Components and props". The analyzer decides each
prop's kind from its declared type, after removing `undefined` and `null` and resolving
aliases. It applies the first rule that matches:

1. A prop named `children` whose type is node-like (`ReactNode`, `ReactElement`,
   `JSX.Element`) sets `ComponentSpec.children`. Any other `children` goes through the rules
   below like any prop.
2. Any type that includes a call signature is `function`.
3. `string` is `string`.
4. `number` is `number`.
5. `boolean`, including `true | false`, is `boolean`.
6. A union of string or number literals is `enum`, with the literals as its `options`.
7. `ReactNode` is `node`.
8. `ReactElement` and `JSX.Element` are `element`.
9. A TypeScript `enum`, a class instance, `Date`, `Map`, `Set`, `symbol` or `bigint`, or an
   object or array containing any of these, is `unsupported`.
10. Anything else is `json`.

**Built defaults (`typeDefault`).**

- A `string` gets the prop's name, a `number` 0, a `boolean` `false`, an `enum` its first
  option, `node` empty text, and `element` `{ kind: 'element' }`.
- A `json` value is built from the type:
  - an array is `[]`;
  - an object gets its required properties built recursively, to a depth of 4;
  - a union gets its first member that can be built;
  - `null` is used only where the type allows it.
- A `function` gets `returns` built from its return type in the same way. A `void` or `never`
  return leaves `returns` out, and a `Promise<T>` return sets `isAsync`.
- Anything that can't be built leaves `typeDefault` out. A required prop without one, and
  without a parameter default, adds `REQUIRED_PROP_NEEDS_VALUE`.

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
  assetPaths: AppPath[]; // so imports and url() of images and fonts resolve; their data never goes to the API
  aliases: PathAlias[];
}
export type TextFile = Extract<ProjectFile, { kind: 'source' | 'css' }>;

export interface AnalyzeResponse {
  components: ComponentSpec[]; // sorted by name, then by file
  modules: CompiledModule[]; // one for every source file except .d.ts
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
```

The API analyses the files again rather than trusting component specs from the client.

- An instance whose `ComponentRef` names a component that doesn't exist gets `422`
  `UNKNOWN_COMPONENT`, with `details.nodeIds`.
- A prop that doesn't exist on its component, or whose kind doesn't match, is left out of the
  export and reported as a `warning` diagnostic on line 1.

**Type-check settings.** `EXPORT_COMPILER_OPTIONS` and `ambientDeclarations()` in
`apps/api/src/export/compilerOptions.ts` are used by both the API's check and the compile
test. The options are:

```ts
{
  strict: true,
  jsx: 'react-jsx',
  module: 'ESNext',
  moduleResolution: 'Bundler',
  target: 'ES2022',
  noEmit: true,
  skipLibCheck: true,
  allowImportingTsExtensions: true,
  paths: /* from the project's aliases */,
}
```

The declarations cover:

- `*.css`: side effect only;
- `*.module.css`: `Record<string, string>`;
- each image and font extension: a `string`;
- `declare module '<specifier>'` for every external specifier, typed `any`.

### Errors

Every non-2xx response from `/api/*` has this body. `message` is plain English, safe to show,
and never holds uploaded content.

```ts
export interface ApiError {
  error: { code: ApiErrorCode; message: string; details?: Record<string, unknown> };
}
```

| Status | `code`                   | When                                                                                                | `details`                                   |
| ------ | ------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| 400    | `INVALID_JSON`           | The body isn't JSON                                                                                 | —                                           |
| 404    | `NOT_FOUND`              | No such `/api/*` route                                                                              | —                                           |
| 409    | `CLIENT_OUTDATED`        | `X-Screen-Compiler-Contract` is missing or isn't `2`                                                | `{ expected }`                              |
| 413    | `PAYLOAD_TOO_LARGE`      | Body over 5 MB, more than 300 text files, or one file over 512 kB                                   | `{ limit, path? }`                          |
| 415    | `UNSUPPORTED_MEDIA_TYPE` | `Content-Type` isn't `application/json`                                                             | —                                           |
| 422    | `VALIDATION_ERROR`       | The body doesn't match the schema, including a bad `AppPath`, or a tree over 2,000 nodes or 64 deep | `{ issues: [{ path, message }] }`           |
| 422    | `UNKNOWN_COMPONENT`      | Export only: see above                                                                              | `{ nodeIds }`                               |
| 429    | `RATE_LIMITED`           | Over 60 requests a minute from this client; `Retry-After` header in seconds                         | `{ retryAfter }`                            |
| 429    | `CLIENT_BUSY`            | This client already has a job running or waiting; `Retry-After: 2`                                  | —                                           |
| 503    | `SERVER_BUSY`            | Two jobs running and eight waiting already; `Retry-After: 5`                                        | —                                           |
| 503    | `WORK_LIMIT_EXCEEDED`    | The job's worker hit its time or memory limit, or crashed, and was replaced                         | `{ reason: 'time' \| 'memory' \| 'crash' }` |
| 500    | `INTERNAL_ERROR`         | Anything unexpected; reported to Sentry without the request body                                    | —                                           |

This replaces the template's `{ error: "not found" }` and `{ error: "internal error" }` bodies.

### `GET /healthz`

The template's body (`status`, `sha`, `version`), plus `checks: { webDist, workers }`.

- It answers `200` with `status: "ok"` only when both of these are true:
  - `apps/web/dist/index.html` and `apps/web/dist/preview.html` exist;
  - the worker pool has finished a warm-up analysis of a one-file project since startup.
- Until then it answers `503` with `status: "starting"`, still within 100 ms, still reporting
  `sha` and `version`.

### How the work runs

- **Workers:** analysis and export run in `worker_threads` workers, at most 2 at once.
  - Each worker has `resourceLimits.maxOldGenerationSizeMb: 160`, so two workers and the main
    thread fit in 512 MB.
  - A job running over 10 s is stopped by terminating its worker. A worker that exits or runs
    out of memory fails its job the same way (`503 WORK_LIMIT_EXCEEDED`, with the reason). The
    worker is then replaced.
  - A worker that dies after it was ready (an uncaught error or an exit), with or without a
    job, sends the fixed Sentry message `A job worker stopped unexpectedly.`, never what it
    threw.
  - Each worker runs one job and is then replaced. A replacement loads TypeScript's libs and
    React's types before it takes a job. Once no job has been running or waiting for 250 ms,
    each ready worker with no job warms up with an export of a built-in one-file screen, and
    stops at its next step when a job arrives. The warm-up never sees client input.
- **Queue:** at most 8 jobs wait across all clients, and each client has at most one job
  running or waiting.
- **Isolation:** each worker loads React's types once and builds an in-memory compiler host
  per request. It keeps nothing from one request to the next.
- **Client key:** used for the rate limit and the one-job rule. It's the right-most entry of
  `X-Forwarded-For`, which Railway's edge appends, then `X-Real-IP`, then the socket address.
  An IPv6 address counts as its /64 (`2001:db8:1:2::/64`), the block one line or phone is
  usually given, so a client can't reset its count by moving within it. An IPv4-mapped address
  counts as its IPv4 address.
  Verify checks on staging that a client-sent header can't change it. Counters live in memory,
  in a fixed one-minute window.
- **Logs:** each request log holds the method, path, status, duration, body size, file count
  and a SHA-256 hash of the client key. It never holds the body. Each `429` and `503` is
  logged. When there are more than 20 `503`s in 5 minutes, a Sentry message goes out, at most
  one an hour.

## 4. Shared functions (`packages/shared`)

These are pure, with no DOM and no Node APIs, so both apps and the tests use the same code.

```ts
// layout.ts: the preview and the export both use these, which is what keeps them alike
export function groupStyle(group: GroupNode): CSSProperties;
export const growWrapperStyle: CSSProperties; // { flex: 1, minWidth: 0 }

// props.ts
export function initialProps(component: ComponentSpec): Record<string, PropValue>; // required props: default ?? typeDefault
export function propToLiteral(value: PropValue): unknown; // the JS value rendered for a prop in the preview

// paths.ts (also uploadPaths and renameFile, above)
export function resolveImport(
  specifier: string,
  from: AppPath,
  filePaths: ReadonlySet<AppPath>,
  aliases: PathAlias[],
): ResolvedImport;
export function relativeImportPath(fromFile: AppPath, toFile: AppPath): string; // "../components/Button"
export function screenComponentName(screenName: string): string; // "sign in" -> "SignInScreen"
export function screenFilePath(settings: ProjectSettings, screen: Screen): AppPath;
export function globalStylesheets(project: Project, styles: CompiledStyle[]): AppPath[]; // resolves 'auto'

// projectFile.ts
export function serializeProject(project: Project): string; // JSON, 2-space indent
export function parseProjectFile(text: string): ParseResult; // also used for the IndexedDB copy
export type ParseResult =
  | { ok: true; project: Project }
  | {
      ok: false;
      reason: 'NOT_JSON' | 'NOT_A_PROJECT' | 'NEWER_VERSION' | 'INVALID' | 'TOO_LARGE';
      message: string;
    };
export function checkLimits(project: Project): LimitProblem[]; // empty when within LIMITS

// limits.ts
export const LIMITS = {
  maxBodyBytes: 5 * 1024 * 1024,
  maxTextFiles: 300, // source and css files; assets don't count
  maxFileBytes: 512 * 1024, // each text file
  maxProjectBytes: 10 * 1024 * 1024, // the serialized project, assets included
  maxNodes: 2_000, // per screen
  maxDepth: 64,
  workLimitMs: 10_000,
  workerHeapMb: 160,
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
5. A specifier that is exactly one of `PREVIEW_PACKAGES` is `package`.
6. Anything else is `external`. Its `missing` is `file` for a relative specifier or one that starts
   with an alias prefix, and `package` for the rest.

`PREVIEW_PACKAGES` is a constant list of specifiers in `packages/shared`, and `PreviewPackage` is
their union type (SPEC-coss-preview.md). A `package` import is never in `unresolvedImports`. In the
export's type check it's declared as `any`, like every other outside package.

## 5. Editor ↔ preview frame (`messages.ts`)

The canvas holds `<iframe src="/preview.html" sandbox="allow-scripts">`, sized to the screen's
frame and scaled with a CSS transform when it's wider than the canvas. Its origin is opaque
(`"null"`).

- **Accepting messages:**
  - The editor accepts a message only when `event.source` is the current iframe's
    `contentWindow` and `event.origin` is `"null"`.
  - The preview accepts a message only when `event.source === window.parent`.
- **Sending:** the editor posts with target origin `"*"`, because an opaque origin can't be
  named.
- **Frames:**
  - The editor creates a fresh iframe for every analysis, and the old frame is removed with
    everything it ran.
  - The editor expects exactly one `load` event per frame. A second `load` means the frame
    navigated itself. The editor then stops posting to it, removes it, creates a new one, and
    shows "The preview was reset because a component tried to navigate away."
- **Parsing:** both sides parse every message with the schema below, and drop anything that
  doesn't parse or carries another `protocol`.

```ts
export const PREVIEW_PROTOCOL = 1;

export type EditorToPreview =
  | {
      type: 'load'; // once per frame, after 'ready'
      protocol: 1;
      modules: CompiledModule[];
      styles: CompiledStyle[];
      globalStyles: AppPath[]; // applied first, in this order
      assets: Record<AppPath, string>; // data URLs for images and fonts
      components: Pick<ComponentSpec, 'ref' | 'name' | 'unresolvedImports'>[];
      tailwind: boolean; // if true, styles with tailwind: true go to the Tailwind runtime
    }
  | {
      type: 'render'; // after every edit; cheap, never reloads modules
      protocol: 1;
      revision: number; // increases by one with each render message
      screen: Screen;
      mode: 'edit' | 'clean';
    }
  | { type: 'scrollBy'; protocol: 1; dx: number; dy: number }; // wheel over the edit overlay

export type PreviewToEditor =
  | { type: 'ready'; protocol: 1 } // sent once, on start
  | {
      type: 'rendered';
      protocol: 1;
      revision: number; // the render it reflects
      scroll: { x: number; y: number; width: number; height: number }; // scroll position and size
      rects: { id: NodeId; x: number; y: number; width: number; height: number }[]; // edit mode only; relative to the frame's viewport
    }
  | { type: 'renderError'; protocol: 1; nodeId: NodeId; message: string }
  | { type: 'loadError'; protocol: 1; path: AppPath; message: string };
```

How the frame and the editor work together:

- **The frame is the screen's viewport.** Its size is `screen.frame`, so `100vh` is the frame
  height. Content taller than the frame scrolls inside it.
- **`rendered`** is sent after each `render` commits, on every scroll, and whenever a
  `ResizeObserver` sees a node's box change (for example, when an image or a font loads).
- **Selecting and dragging happen in the editor,** in an overlay on top of the iframe, using
  `rects` multiplied by the canvas scale.
  - In edit mode the iframe never receives pointer events. Wheel events over the overlay are
    forwarded as `scrollBy`.
  - In clean mode there is no overlay, and the iframe receives every event.
- **Edit mode** wraps each instance in `<span data-node-id style="display: contents">`. This
  leaves layout alone, and the frame measures each node from its wrapper's child elements.
  Clean mode renders without the wrappers.
- **Styles:**
  1. Global stylesheets are applied first, in order.
  2. Each component's CSS is applied once, the first time a module requires it. A file's
     `imports` are applied before the file itself.
  3. `url()` placeholders are replaced with the assets' data URLs. One whose path is `null`
     gets back the original reference, which won't load.
  4. When `tailwind` is true, the styles marked `tailwind` go to `@tailwindcss/browser` as
     Tailwind CSS, and nowhere else.
- **Module loader:**
  - A component with a non-empty `unresolvedImports` renders as a placeholder, and its modules
    are never evaluated. Its text comes from the `missing` of those imports in the `modules`.
  - `require` looks the specifier up in its module's `imports`:
    - React specifiers give the preview's own React.
    - A `package` specifier gives the preview's own copy, marked as an ES module so that default
      imports work. The frame fetches every package named in the `load` message's modules before it
      evaluates any of them. A `render` that arrives meanwhile waits, and only the latest is kept.
    - A package that couldn't be fetched throws when required. It's also reported once with
      `loadError`, whose `path` is the package's specifier (as `tailwindcss` is today). That is
      the app's own chunk failing, not uploaded code, so the editor sends Sentry
      `A preview package couldn't be loaded: <specifier>`, once per frame and package, and
      nothing the frame said. Only a specifier in `PREVIEW_PACKAGES` counts.
    - A source file gives that module's exports.
    - A css file gives its `classMap`, or `{}` for plain CSS.
    - An asset gives its data URL.
- **Errors:**
  - A render error in one instance is caught by an error boundary around that instance, which
    shows the message in its place.
  - Errors from uploaded code are never sent to Sentry. The preview runtime doesn't load the
    Sentry SDK.

## 6. Storage (`apps/web`)

- **IndexedDB:** database `screen-compiler`, version 1, object store `kv`.
  - Key `project`: the serialized `Project`, read back with `parseProjectFile`. If that fails,
    the stored record is kept untouched, and the editor offers it as a download and starts a
    new project only when the owner confirms.
  - Key `analysis`: `{ key: string; response: AnalyzeResponse }`. `key` is a SHA-256 of these:
    - the app's release SHA;
    - the sorted text files;
    - the asset paths;
    - the aliases.

    On load, the response is reused only when the key matches and the response parses with
    the `AnalyzeResponse` schema. Anything else calls `/api/analyze`.

  - Key `meta`: `{ lastDownloadedAt: string | null }`.
- **Writes** are debounced to at most one every 500 ms, so a change is saved within a second.
  A failed write shows a lasting warning, and the next change tries again.
- **Persistence:** on first save, the editor calls `navigator.storage.persist()`.
- **One editing tab:** the editor holds the Web Lock `screen-compiler-project` while it's
  open. A tab that can't get the lock opens read-only. It takes over when the lock frees.
- **Project file:**
  - Its name is `<slug of project name>.screens.json`, and its content is
    `serializeProject(project)`.
  - Opening one uses `parseProjectFile`, then `checkLimits`. Any failure shows its message and
    changes nothing.
  - A version above `PROJECT_VERSION` is `NEWER_VERSION`.
  - A file over `maxProjectBytes` is `TOO_LARGE`.
- **Uploads** use `uploadPaths`, then `checkLimits` on the project as it would be after the
  upload. If any check fails, nothing from that upload is added.

## 7. Sentry settings

- **API (`@sentry/node`):**
  - `sendDefaultPii: false`;
  - the HTTP integration's `maxIncomingRequestBodySize: 'none'`;
  - `beforeSend` deletes `event.request.data` and `event.request.cookies`.
- **Editor (`@sentry/react`):**
  - `sendDefaultPii: false`, and no Replay integration;
  - the Breadcrumbs integration with `console: false`;
  - `beforeBreadcrumb` drops `ui.input` breadcrumbs;
  - `beforeSend` deletes `event.request.data`.
- **Preview frame:** no Sentry at all.
- **Test:** an API test forces a `500` whose request body holds a marker string. The event
  passed to Sentry's transport must not contain the marker.

## 8. HTTP headers (`apps/api` serving `apps/web/dist`)

| Path                                | Header                                                                                                                                                                                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/` and other editor pages          | `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self'; connect-src 'self' <Sentry ingest origin>; object-src 'none'; base-uri 'none'; frame-ancestors 'none'` |
| `/preview.html`                     | `Content-Security-Policy: sandbox allow-scripts; default-src 'none'; script-src 'self' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; frame-ancestors 'self'`               |
| `/assets/*` used by `/preview.html` | `Access-Control-Allow-Origin: *`: the frame's opaque origin loads Vite's `crossorigin` module scripts                                                                                                                                                   |
| everything                          | `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Strict-Transport-Security: max-age=31536000`                                                                                                                                        |

A file found in `/assets/` also gets `Cache-Control: public, max-age=31536000, immutable`: Vite
names each by its content hash, so a new build never reuses a name. Pages, and a missing asset
(which the editor page answers), get no `Cache-Control`.

HSTS has no `includeSubDomains` or `preload`, so a custom domain added later doesn't force HTTPS
on its owner's other hosts. Browsers ignore it over plain HTTP, so local runs are unaffected.

A path ending in `.map` answers `404`, even when the file is in `apps/web/dist`. The build
keeps its source maps there (`sourcemap: 'hidden'`, so no script points at them) only for the
Sentry upload at release time.

The Sentry ingest origin comes from the DSN in `sentry.config.json`.

`connect-src 'none'` in the preview stops uploaded components making network requests, which
is right for static screens. It doesn't stop a component navigating its own frame, which is
why the editor watches the frame's `load` events (section 5).
