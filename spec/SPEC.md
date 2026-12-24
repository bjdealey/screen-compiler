# Spec: Screen Compiler — V1

Approved at Gate 1 by merging the spec PR. Source: [INTENT.md](INTENT.md).

## Objective

Screen Compiler is a web tool for building app screens out of your own React components. The
owner uploads their `.tsx` components, arranges them into screens on a canvas, sets each
component's props, sees the screen live, and exports each screen as a `.tsx` file. The file
imports their components and drops into a React web app (Vite or Electron).

**User:** the owner, building screens for their own apps. There is one workspace, with no
accounts and no sign-in.

**Success:** the owner builds a real screen for one of their apps in a few minutes. The exported
file drops into the app, compiles, and looks the same as the preview, first time.

### User stories

1. **Bring components in.** I upload a folder or some files, or paste a file's source, and
   say which folder of my app they belong in. Screen Compiler lists every exported React
   component with its props, read from the TypeScript types. The components' `.ts` helpers,
   CSS, CSS modules, images and fonts come along in the same upload.
2. **Build a screen.** I drag components from the library onto the canvas. I arrange them in
   rows, columns and nested groups (flex layout, never free x/y), and drop components inside
   any component that takes `children`. The preview is a live render of my real components,
   at the size of the device I choose.
3. **Set props.** I select a component and edit its props in the inspector. Each prop gets a
   control that fits its type, and the preview updates as I type.
4. **Export.** I export a screen and get one formatted `.tsx` file. It imports each component
   from where that component lives in my app, with my props as literal values. Before I
   download, Screen Compiler type-checks the file against my components and shows any errors.
5. **Keep my work.** My project saves itself in the browser as I work. I can download it as a
   project file and open that file again later, on any machine. The server keeps nothing.

## How it works

### Project

One project is open at a time. A project holds:

- **Settings:**
  - _Components folder:_ the default folder for uploads. Default `src/components`.
  - _Screens folder:_ where exported screens go. Default `src/screens`.
  - _Path aliases:_ default `@/` → `src/`, so `@/components/Button` resolves.
  - _Tailwind:_ `auto`, `on` or `off`. `auto` turns it on when an uploaded CSS file contains
    `@import "tailwindcss"`.
  - _Global stylesheets:_ the CSS files applied to every screen, in order, before any
    component's own CSS. `auto` (the default) picks every uploaded CSS file that no uploaded
    file imports, sorted by path. The owner can also choose the files and their order.
- **Files:** every uploaded file, with its **app path** (where it lives in the owner's app,
  such as `src/components/Button.tsx`) and its content:
  - text for `.ts`, `.tsx` (including `.d.ts`) and `.css`;
  - a data URL for images (`.svg`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`) and fonts
    (`.woff2`, `.woff`, `.ttf`, `.otf`).
- **Analysis:** the components found, their props, and the files compiled for the preview.
  This comes from the API and is rebuilt whenever files change.
- **Screens:** each has a name, a frame size (width and height), and a layout tree.

### Bringing files in

Each upload goes into a **target folder**. It defaults to the components folder, and the
owner can type another, such as `src` for `src/index.css` or `src/lib` for helpers.

- **A folder upload** drops the selected folder's own name and keeps the rest. Uploading a
  folder `components` that holds `Button.tsx` and `forms/Input.tsx` into `src/components`
  gives `src/components/Button.tsx` and `src/components/forms/Input.tsx`.
- **Picked files** go straight into the target folder.
- **A pasted file** asks for its full app path, prefilled with
  `<components folder>/Untitled.tsx`.
- **Skipped:**
  - files with any other extension;
  - `*.test.*`, `*.spec.*` and `*.stories.*` files;
  - anything inside `node_modules` or `__tests__`.

  The upload lists what it skipped.

- **Limits** (`CONSTRAINTS.md`) are checked before anything is added. A file that's too big,
  or an upload that would take the project past a limit, is refused with the file's name and
  the reason, and nothing from that upload is added. The same checks apply when opening a
  project file.
- **The library lists every file** with its app path. The owner can rename or move a file,
  which updates every instance that uses its components. It can also delete a file.
- Changing the components folder setting doesn't move files already uploaded.
- **Uploading a file to an app path that's already taken** replaces that file and runs the
  analysis again. Instances keep the props that still exist and drop the rest, and the editor
  lists what was dropped. A component that disappeared leaves a "missing component"
  placeholder until it's deleted or the file comes back.

### Components and props

- A **component** is an exported function or `const` whose name starts with a capital letter
  and which returns JSX, or which is typed as a React component (`FC`, `forwardRef`, `memo`).
  Named and default exports are both found.
- **Props** are read from the type of the component's first parameter. Each prop has a name,
  whether it's required, its JSDoc description, any default it's given in the parameter list
  (`{ size = 'md' }`), and one kind:

  | Kind          | TypeScript                                                                                             | Control                               |
  | ------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------- |
  | `string`      | `string`                                                                                               | text field                            |
  | `number`      | `number`                                                                                               | number field                          |
  | `boolean`     | `boolean`                                                                                              | checkbox                              |
  | `enum`        | a union of string or number literals                                                                   | select                                |
  | `node`        | `ReactNode`, which also accepts text                                                                   | text                                  |
  | `element`     | `ReactElement` or `JSX.Element`                                                                        | none in V1                            |
  | `function`    | any function type                                                                                      | none                                  |
  | `json`        | objects, arrays, and other unions of the kinds above                                                   | JSON editor, which must parse as JSON |
  | `unsupported` | anything that can't be written as a literal, such as a TypeScript `enum`, a `Date` or a class instance | none                                  |

- **`children`** is a drop zone on the canvas, or text, when its type is node-like
  (`ReactNode`, `ReactElement`, `JSX.Element`). Any other `children` type, such as a render
  function, is treated as an ordinary prop of its kind.
- **A new instance starts with every required prop set to a value of its type,** built from
  the type by the analyzer:
  - a string gets the prop's name, a number 0, a boolean `false`, an enum its first member;
  - `node` gets empty text, and `element` an empty fragment `<></>`;
  - an array gets `[]`;
  - an object gets its required keys, filled in the same way, to a depth of 4;
  - a union gets its first member that can be built;
  - a function gets `() => {}`, or `() => <a value of its return type>` when it returns
    something, with `async` when it returns a `Promise`.

  A default in the parameter list wins over these.

- **A required prop that has no buildable value** is shown on the component as a problem,
  "needs a value". Examples are an `unsupported` prop, or an object holding a `Date`. Such a
  prop is left out of the export, so the export dialog shows the type error.
- Optional props start unset, and an unset prop doesn't appear in the export.

### Files the components may import

The preview resolves each import that's left after compiling. Type-only imports
(`import type`, and imports used only as types) are removed by the compiler, so they never
count.

- `react`, `react/jsx-runtime` and `react-dom` come from the preview's own React 19.
- **A fixed list of packages** that coss ui uses, such as `@base-ui/react/accordion` and
  `lucide-react`, comes from the preview's own copies ([SPEC-coss-preview.md](SPEC-coss-preview.md)).
- **Relative paths and alias paths** resolve to the uploaded files:
  - `.ts` and `.tsx` files are compiled;
  - a plain `.css` file is added to the preview's styles;
  - a `.module.css` file is scoped, and its import gives the map of class names;
  - an image or a font gives its data URL.
- **Anything else** is an outside package, or a file that wasn't uploaded. A component that
  imports one, directly or through another uploaded file, shows as a labelled placeholder box
  naming the missing import. It still exports normally, because the import works in the real
  app.
- **Inside uploaded CSS:**
  - `url(...)` references to uploaded images and fonts are replaced with their data URLs.
  - `@import` of another uploaded CSS file is applied, ahead of the importing file.
  - References to anything else are left as they are, and they won't load in the preview.

**Global stylesheets** are applied first, in their set order. Then each component's CSS is
applied once, the first time a module requires it.

**Tailwind 4** runs in the preview when the project has it on. The CSS files that contain
`@import "tailwindcss"` are given to Tailwind, with any `@theme` they hold, so the theme
matches the app. Those files aren't also added as plain CSS. Tailwind 3 `tailwind.config.js`
files aren't read: those projects get Tailwind's default theme.

### Layout

A screen is a tree. Its root is a group.

- **Group:** direction (row or column), gap, padding (px), align (start, center, end,
  stretch), justify (start, center, end, space-between), and wrap (on or off). Groups nest.
- **Component instance:** a component and its prop values. When the component takes
  node-like `children`, the instance holds an ordered list of child nodes, or text.
- Every node can be set to **grow** (`flex: 1`). A growing component instance is wrapped in a
  `<div>` that grows, because a component may not take a `style` prop.
- A screen holds at most 2,000 nodes, nested at most 64 deep.

A group exports as a `<div>` with inline flex styles. The editor's preview builds those styles
with the same function the export uses (in `packages/shared`).

### The editor

- **Library (left):** the uploaded files and the components in them, with search. Each
  component shows its props and any problem: no props type found, an unresolved import
  (placeholder), or a required prop that needs a value.
- **Canvas (centre):** the screen inside a sandboxed frame of the screen's frame size.
  - Presets: phone 390 × 844, tablet 768 × 1024, desktop 1280 × 800, or a custom size.
  - The frame is the screen's viewport, so `100vh` and `h-screen` mean the frame's height, as
    on a device. Content taller than the frame scrolls inside it.
  - A frame wider than the canvas is scaled down to fit, and a zoom control sets 50–100%. The
    selection overlay uses the same scale.
  - Click a component to select it.
  - Drag from the library, or drag an existing node, to place it before, after or inside a
    group or `children` drop zone. A drop indicator shows where it will land.
  - **Clean preview** hides the editor's outlines and wrappers. It shows exactly what the
    export renders, and the components respond to the pointer as they would in the app.
- **Layers (left, under the library):** the same tree as an outline, which you can also drag
  in. It's fully keyboard operable:
  - arrows move the selection;
  - Alt+↑/↓ move the node;
  - Tab and Shift+Tab nest it in the group above, or lift it out;
  - Ctrl+G wraps the selection in a group;
  - Delete removes it.
- **Inspector (right):** props of the selected instance, or the settings of the selected group.
- **Screens:**
  - Create, rename, duplicate, delete, and switch between them.
  - Two screens can't share a name once it's in PascalCase. `Sign in` and `sign-in` are the
    same name.
- **Undo and redo:** Ctrl+Z and Ctrl+Shift+Z, keeping at least the last 100 changes.
- A component that throws while rendering shows an error box in its place. The rest of the
  screen keeps rendering.
- **Talking to the API:**
  - Changes to files send one analysis at a time. While one is running, only the latest change
    waits behind it, and a reply to an older request is ignored.
  - On `429` or `503`, the editor waits for `Retry-After` and tries once more, then shows the
    message.
  - On `409 CLIENT_OUTDATED`, it asks the owner to reload.

### Export

- One screen exports as `<screens folder>/<ScreenName>.tsx`, holding
  `export function <ScreenName>()`. `ScreenName` is the screen's name in PascalCase, ending in
  `Screen` if it doesn't already.
- **Imports:**
  - Each component is imported from the relative path, without an extension, from the screen
    file to the component's file.
  - Named exports are imported as named imports, and default exports as default imports.
  - Two components with the same name, or a component with the screen's own name, are imported
    under distinct aliases.
- **Props and children:**
  - Props are written as literals.
  - Strings and text children are written as JavaScript string expressions (`{"..."}`), so
    whitespace, quotes, braces and angle brackets survive exactly.
  - `element` props are written as `<></>`. Function props are written as described above.
  - Node-like `children` become nested JSX or a string expression.
- The file is formatted with Prettier and its default options.
- **Type-check:** the API checks the file against the project's uploaded files and React's
  types before returning it. It uses fixed compiler settings, Vite's defaults for a React app:
  - `strict`;
  - `jsx: react-jsx`;
  - `moduleResolution: bundler`;
  - `paths` built from the project's aliases;
  - declarations for CSS, CSS module, image and font imports.

  Imports of outside packages are declared as `any`. Errors in the screen file are listed in
  the export dialog. The owner can still download or copy the file.

- The export dialog offers **Download** and **Copy**.

### Storage

- The project saves to the browser's IndexedDB within a second of each change, and reopens on
  the next visit.
- **Saving and loading:**
  - The saved project is read back through the same parser and checks as a project file. If it
    fails them, the editor keeps the stored copy untouched and offers to download it.
  - A failed save (storage full, private browsing) shows a warning that stays until a save
    succeeds.
  - The editor asks the browser for persistent storage, and shows when the project was last
    downloaded.
- **Only one tab edits at a time.** A second tab opens read-only and says why.
- **Download project** saves one JSON file, `<project-name>.screens.json`. It holds the
  settings, files and screens, plus a format name and version. The analysis is left out and
  rebuilt when the file is opened.
- **Open project** replaces the current project, after a confirmation. A file with an unknown
  format or a newer version, or one over the limits, is refused with a message, and nothing is
  changed.
- **New project** clears the browser's copy, after a confirmation.
- The API stores nothing: no database, no files, no cache of anything uploaded. Request
  bodies are never logged.

### Pages and API

One Railway service serves everything: the template's `apps/api` serves the built `apps/web`.

- `/`: the editor.
- `/preview.html`: the preview runtime, loaded only inside the editor's sandboxed frame.
- `GET /healthz`: the template's response, plus two readiness checks. It answers `503` until
  the editor's build is present and the worker pool has finished a warm-up job.
- `POST /api/analyze`: takes the project's text files, plus the paths of its images and fonts.
  Returns:
  - the components and their props;
  - each module compiled to JavaScript for the preview;
  - the CSS, with CSS modules scoped and `url()` references marked;
  - each file's unresolved imports;
  - diagnostics.
- `POST /api/export`: takes the project's text files, settings and one screen. Returns the
  file's path, its formatted code, and its type-check diagnostics.

`spec/interfaces.md` defines the request and response types, the limits and the errors.

### Security

- **Uploaded code runs only in the owner's browser,** inside an
  `<iframe sandbox="allow-scripts">` without `allow-same-origin`.
  - The frame can't read the editor's storage or cookies, or the editor's DOM.
  - `/preview.html` is also served with a `sandbox` policy header, so it's sandboxed however
    it's loaded.
  - It talks to the editor only by `postMessage`. Each side checks every message's shape and
    source.
  - The editor watches the frame's loads. If the frame navigates anywhere the editor didn't
    send it, the editor stops sending to it, replaces the frame, and tells the owner.
  - Only `/preview.html` may evaluate code (`unsafe-eval` in its Content Security Policy).
    The editor's policy forbids it.
- **The API never runs uploaded code.** It parses, compiles and type-checks that code in
  worker threads, each with a time and memory limit, so a job can be stopped. Request sizes
  and rates are limited (`CONSTRAINTS.md`), because the address is public and there's no
  sign-in.
- **Sentry** gets the editor's and the API's own errors, with the settings fixed so that
  uploaded content can't reach it:
  - no request bodies;
  - no Session Replay;
  - no console breadcrumbs;
  - a `beforeSend` hook that strips request data.

  Errors thrown by uploaded components inside the preview frame are shown to the owner and
  never sent to Sentry.

## Tech Stack

The template's, unchanged:

- Node 22+, TypeScript (strict) and pnpm workspaces.
- **`apps/web`:** React 19 and Vite.
- **`apps/api`:** Hono on `@hono/node-server`.
- **`packages/shared`:** types and pure functions both apps use.
- Railway hosting, one service. Sentry for errors.
- Vitest for unit tests, Playwright for end-to-end tests.

Added for this product, each recorded in an ADR:

- **`typescript` at runtime** in `apps/api`: the compiler API reads the props, type-checks
  exports, and compiles modules for the preview.
- **`@types/react`** in `apps/api`, loaded into the in-memory compiler.
- **`lightningcss`** in `apps/api`, to scope CSS modules and find `url()` and `@import`
  references.
- **`prettier`** at runtime in `apps/api`, to format exports.
- **`@tailwindcss/browser`** in `apps/web`, self-hosted, loaded into the preview frame only
  when the project uses Tailwind.
- **`zod`** in `packages/shared`: a schema for every request body, project file and
  `postMessage`.
- **`idb`** in `apps/web`, a small wrapper around IndexedDB, for storage.
- **Dev only:** `@vitest/coverage-v8` for coverage, `@axe-core/playwright` for accessibility,
  and `pixelmatch` with `pngjs` for the visual parity check.

## Commands

```
pnpm install                                   install everything
pnpm --filter @screen-compiler/api dev         API on :3000 (serves /api and /healthz)
pnpm --filter @screen-compiler/web dev         editor on Vite's port, proxying /api to :3000
pnpm factory:check                             typecheck, lint, format check, changed tests
pnpm typecheck | pnpm lint | pnpm test         one check at a time
pnpm e2e                                       Playwright, against E2E_BASE_URL or :3000
pnpm build                                     builds apps/web into apps/web/dist
node apps/api/src/index.ts                     production start: API + built editor on $PORT
```

## Project Structure

```
apps/web/src/
  editor/        the editor shell, library, layers, inspector, screens, export dialog
  canvas/        the canvas: frame, overlay, scale, selection, drag and drop
  preview/       preview.html's runtime: module loader, styles, Tailwind, error boxes
  project/       the project store, undo/redo, IndexedDB, tab lock, project files, uploads
  api/           typed client for /api/analyze and /api/export
apps/web/preview.html   second Vite entry, for the preview frame
apps/api/src/
  analyze/       compiler host, component and prop extraction, module compilation, CSS
  export/        JSX generation, imports, Prettier, type-check, compiler settings
  jobs/          the worker pool: time, memory and queue limits
  limits.ts      body size, file count, rate limit
packages/shared/src/
  project.ts     project, file, screen and node types; project file format and version
  props.ts       prop specs, values and defaults
  layout.ts      group style builder, shared by preview and export
  paths.ts       app paths, upload paths, import resolution, export names
  messages.ts    the postMessage protocol between the editor and the preview frame
  api.ts         request and response types for /api/*
  limits.ts      every limit, used by both apps
fixtures/
  components/    sample components: every prop kind, styling approach and import case
  screens/       sample screens built from them, for the compile, parity and visual checks
  app/           a minimal Vite app that renders exported fixture screens, for the visual check
e2e/             Playwright specs
docs/adr/        architecture decisions
```

Tests sit next to the code as `*.test.ts(x)`, as `vitest.config.ts` expects.

## Code Style

The template's ESLint and Prettier settings. TypeScript strict with `noUncheckedIndexedAccess`.

- Named exports.
- Pure functions in `packages/shared` wherever the logic doesn't need the DOM or Node.
- No `any` outside the preview's module loader.

```ts
// packages/shared/src/layout.ts
import type { CSSProperties } from 'react';
import type { GroupNode } from './project.ts';

/** The inline style a group renders with, in the preview and in the export alike. */
export function groupStyle(group: GroupNode): CSSProperties {
  return {
    display: 'flex',
    flexDirection: group.direction,
    gap: group.gap,
    padding: group.padding,
    alignItems: alignMap[group.align],
    justifyContent: justifyMap[group.justify],
    flexWrap: group.wrap ? 'wrap' : 'nowrap',
    ...(group.grow ? { flex: 1 } : {}),
  };
}
```

## Testing Strategy

- **Unit tests (Vitest),** next to the code:
  - **Analyzer:** prop extraction and built defaults for every prop kind, against
    `fixtures/components`.
  - **Export:** JSX generation, import paths and aliases, name clashes, and string and text
    escaping, including whitespace, quotes, braces and `<`.
  - **Shared:** the layout style builder, upload paths, import resolution, project file
    parsing and versioning, and tree limits.
  - **Editor:** store operations (insert, move, nest, wrap, delete, undo, rename a file),
    upload checks, and the analysis queue.
  - **Preview loader:** resolution, placeholders and CSS order.
- **Compile test:** for each fixture screen, the generated `.tsx` is written next to the
  fixture components and type-checked. It uses the same compiler settings and declarations as
  the API (one constant in `apps/api/src/export/`), and must have zero errors. This includes
  the fixture that imports an outside package.
- **Markup parity test:** for each fixture screen, `renderToStaticMarkup` of the compiled
  export equals `renderToStaticMarkup` of the clean preview render. Both sides load the
  components through the analyzer's compiled modules and CSS-module class maps, so the class
  names match.
- **Visual parity check (Playwright):** each fixture export is built into `fixtures/app` with
  Vite. Its screenshot is compared with the clean preview's at the same frame size, and they
  must match to within 0.1% of pixels. This covers global CSS, CSS modules, Tailwind, images,
  fonts and `100vh`.
- **API tests:** `app.request` against `/api/analyze`, `/api/export` and `/healthz`. They
  cover:
  - limits at and over the edge, malformed bodies and the error shape;
  - the worker time and memory limits;
  - a forced `500` carrying a marker string, whose Sentry event must not contain it.
- **End-to-end (Playwright):** upload the fixture folder, then build a screen by dragging on
  the canvas. Set props, export, reload, then download the project and open it again. A second
  tab must open read-only. One `@smoke` spec loads the editor and runs an analysis of one
  small file against the live service.
- **Coverage:** `packages/shared` and `apps/api` at 80% lines or more. `apps/web` is covered
  by its store tests and the end-to-end tests.

## Boundaries

- **Always:**
  - Write tests first.
  - Keep the preview and the export on the same shared layout code.
  - Validate every request body and every `postMessage`.
  - Keep uploaded content out of logs and Sentry.
- **Ask first:** not applicable after Gate 1. A change that needs a new runtime dependency
  beyond the ones listed under Tech Stack, or that breaks the project file format, is recorded
  as blocked with the factory ledger.
- **Never:**
  - Store uploaded content on the server.
  - Run uploaded code on the server, or outside the sandboxed frame.
  - Add accounts or sign-in.
  - Write a Railway URL into the repo, an issue or a PR.

## Success Criteria

1. Uploading `fixtures/components` gives every file the right app path, and lists every
   exported component in it with the right props, kinds and built defaults. The fixtures
   include:
   - named and default exports, `FC`, `forwardRef` and `memo`;
   - every prop kind, required and optional, with parameter defaults and JSDoc;
   - a required object, array, `element` and value-returning function prop.
2. These fixture components render:
   - one that imports a package outside the upload renders as a labelled placeholder, and one
     that only `import type`s it renders normally;
   - every other one renders, including those using global CSS, a CSS module, Tailwind
     classes with an `@theme` colour, an image, a font, and an `@/` alias import.
3. On the canvas, a screen can be built entirely by dragging:
   - a column holding a row of three components, and one component inside a `children` slot;
   - the same arrangement made using only the keyboard in the layers panel.
4. Changing a text prop updates the preview within 100 ms of the keystroke.
5. Every fixture screen's export type-checks with zero errors under the shared compiler
   settings.
6. Every fixture screen's export renders the same static markup as its clean preview, and
   matches its screenshot within 0.1% of pixels.
7. Reloading the page restores the project exactly. A downloaded project file opened in a
   fresh browser profile restores it exactly too. A second tab can't overwrite the first.
8. `POST /api/analyze` and `POST /api/export` write nothing to disk or any store, and the
   service has no database. Requests over the limits get the documented status and error body.
9. The owner builds a screen for one of their own apps and drops the export in, as the
   release acceptance check: it compiles and matches the preview.

## Assumptions

Each was decided without asking, under the factory's rule that Define asks only what it must.

- Screens are static. Props are literal values, and callbacks do nothing; the owner wires up
  state and data in the app afterwards.
- Desktop browsers only (the current Chrome, Edge, Firefox and Safari), at 1024 px wide and
  up.
- Exports are named function components, import paths have no extension, and group layout is
  written as inline styles, which work in every app whatever its styling.
- The owner's app uses Vite's defaults for React: the automatic JSX runtime, `bundler` module
  resolution, and strict TypeScript. The export's type-check assumes the same.
- `ReactNode` props other than `children` take text in V1, and `element` props export as an
  empty fragment.

## Out of Scope (Deferred)

- React Native or Expo export, and mobile or desktop apps: later milestones.
- Accounts, sign-in and server storage: the project file covers moving work around.
- Importing components from GitHub: V2 candidate.
- Describing a screen in words (AI): later.
- Free x/y positioning: it exports messy code.
- Groups exported as Tailwind classes instead of inline styles: V2 candidate.
- `ReactNode` and `element` props other than `children` holding components (named slots): V2
  candidate.
- Controls for `unsupported` props (TypeScript `enum`s, `Date`s, class instances): V2
  candidate.
- App-level providers and context in the preview (theme, i18n, router). Components render
  with their contexts' default values. V2 candidate: a wrapper component setting.
- Wiring state, data or event handlers into exported screens.
- Tailwind 3 `tailwind.config.js` themes, Sass, Less and other CSS preprocessors.
- Outside npm packages rendering in the preview, other than the fixed list in
  [SPEC-coss-preview.md](SPEC-coss-preview.md): they show placeholders.
- Exporting all screens as one zip, and several projects open at once.
- Responsive breakpoints per screen, beyond choosing the frame size.
- Sharing links and collaboration.

## Open Questions

None block V1. The owner can change any assumption above by commenting on the spec PR.
