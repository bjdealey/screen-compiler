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

1. **Bring components in.** I upload a folder of `.tsx` files, pick some files, or paste a
   file's source. Screen Compiler lists every exported React component with its props, read
   from the TypeScript types. The components' CSS, CSS modules, images and other `.ts` files
   come along in the same upload.
2. **Build a screen.** I drag components from the library onto the canvas. I arrange them in
   rows, columns and nested groups (flex layout, never free x/y), and drop components inside
   any component that takes `children`. The preview is a live render of my real components.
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
  - _Components folder:_ where the uploaded files live in the app. Default `src/components`.
  - _Screens folder:_ where exported screens go. Default `src/screens`.
  - _Path aliases:_ default `@/` → `src/`, so `@/components/Button` resolves.
  - _Tailwind:_ on or off. It turns on automatically when an uploaded CSS file contains
    `@import "tailwindcss"`.
- **Files:** every uploaded file with its app path (the components folder plus its path within
  the upload) and its content. Text for `.ts`, `.tsx` and `.css`; a data URL for images
  (`.svg`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`).
- **Analysis:** the components found, their props, and the files compiled for the preview.
  This comes from the API and is rebuilt whenever files change.
- **Screens:** each has a name, a frame width, and a layout tree.

### Components and props

- A **component** is an exported function or `const` whose name starts with a capital letter
  and which returns JSX, or which is typed as a React component (`FC`, `forwardRef`, `memo`).
  Named and default exports are both found.
- **Props** are read from the type of the component's first parameter. Each prop has a name,
  whether it's required, its JSDoc description, any default it's given in the parameter list
  (`{ size = 'md' }`), and one kind:

  | Kind       | TypeScript                               | Control                               |
  | ---------- | ---------------------------------------- | ------------------------------------- |
  | `string`   | `string`                                 | text field                            |
  | `number`   | `number`                                 | number field                          |
  | `boolean`  | `boolean`                                | checkbox                              |
  | `enum`     | a union of string or number literals     | select                                |
  | `children` | `children` typed `ReactNode` and similar | drop zone on the canvas, or text      |
  | `node`     | other props typed `ReactNode`            | text                                  |
  | `function` | any function type                        | none: it's a no-op                    |
  | `json`     | anything else (objects, arrays, unions)  | JSON editor, which must parse as JSON |

- A new instance starts with every required prop set, so a screen always renders and exports:
  `string` gets the prop's name, `number` 0, `boolean` false, `enum` its first member, `node`
  and `children` empty text, `function` a no-op, `json` `null`. A default in the parameter
  list wins over these.
- Optional props start unset, and an unset prop doesn't appear in the export.

### Files the components may import

The preview resolves each import of an uploaded file:

- `react`, `react/jsx-runtime` and `react-dom` come from the preview's own React 19.
- Relative paths and alias paths resolve to the uploaded files. `.ts` and `.tsx` files are
  compiled. A plain `.css` file is added to the preview's styles. A `.module.css` file is scoped,
  and its import gives the map of class names. An image gives its data URL.
- **Anything else** is an outside package, or a file that wasn't uploaded. Every component
  that imports one, directly or through another uploaded file, is shown as a labelled
  placeholder box with the missing import's name. It still exports normally, because the
  import works in the real app.

Tailwind (version 4) runs in the preview when the project has it on. The project's CSS (with
any `@theme` it holds) is given to Tailwind, so the theme matches the app. Tailwind 3
`tailwind.config.js` files aren't read: those projects get Tailwind's default theme.

### Layout

A screen is a tree. Its root is a group.

- **Group:** direction (row or column), gap, padding (px), align (start, center, end,
  stretch), justify (start, center, end, space-between), and wrap (on or off). Groups nest.
- **Component instance:** a component and its prop values. When the component takes
  `children`, the instance holds an ordered list of child nodes, or text.
- Every node can be set to **grow** (`flex: 1`). A growing component instance is wrapped in a
  `<div>` that grows, because a component may not take a `style` prop.

A group exports as a `<div>` with inline flex styles. The editor's preview builds those styles
with the same function the export uses (in `packages/shared`).

### The editor

- **Library (left):** the uploaded components, with search. Each one shows its props and any
  problem: no props type found, or an unresolved import (placeholder).
- **Canvas (centre):** the screen at its frame width (presets 390, 768, 1280 px, or a custom
  width), rendered live inside a sandboxed frame.
  - Click a component to select it.
  - Drag from the library, or drag an existing node, to place it before, after or inside a
    group or `children` drop zone. A drop indicator shows where it will land.
  - **Clean preview** hides the editor's outlines and wrappers. It shows exactly what the
    export renders.
- **Layers (left, under the library):** the same tree as an outline, which you can also drag
  in. It's fully keyboard operable:
  - arrows move the selection;
  - Alt+↑/↓ move the node;
  - Tab and Shift+Tab nest it in the group above, or lift it out;
  - Ctrl+G wraps the selection in a group;
  - Delete removes it.
- **Inspector (right):** props of the selected instance, or the settings of the selected group.
- **Screens:** create, rename, duplicate, delete, and switch between them.
- **Undo and redo:** Ctrl+Z and Ctrl+Shift+Z, keeping at least the last 100 changes.
- **Re-uploading** a file with the same app path replaces it and runs the analysis again.
  Instances keep the props that still exist and drop the rest. The editor lists what was
  dropped. A component that disappeared leaves a "missing component" placeholder until it's
  deleted or the file comes back.
- A component that throws while rendering shows an error box in its place. The rest of the
  screen keeps rendering.

### Export

- One screen exports as `<screens folder>/<ScreenName>.tsx`, holding
  `export function <ScreenName>()`. `ScreenName` is the screen's name in PascalCase, ending in
  `Screen` if it doesn't already.
- **Imports:**
  - Each component is imported from the relative path, without an extension, from the screen
    file to the component's file.
  - Named exports are imported as named imports, and default exports as default imports.
  - Two components with the same name are imported under distinct aliases.
- **Props:**
  - Props are written as literals. Strings are quoted and escaped correctly.
  - A required `function` prop is written as `() => {}`. An optional one is left out.
  - `children` becomes nested JSX or text.
- The file is formatted with Prettier and its default options.
- The API type-checks the file against the project's uploaded files and React's types before
  returning it.
  - Errors in the screen file are listed in the export dialog. The owner can still download
    or copy the file.
  - Imports of outside packages are typed `any`, so they don't count as errors.
- The export dialog offers **Download** and **Copy**.

### Storage

- The project saves to the browser's IndexedDB within a second of each change, and reopens on
  the next visit.
- **Download project** saves one JSON file, `<project-name>.screens.json`. It holds the
  settings, files and screens, plus a format name and version. The analysis is left out and
  rebuilt when the file is opened.
- **Open project** replaces the current project, after a confirmation. A file with an unknown
  format or a newer version is refused, with a message, and nothing is changed.
- **New project** clears the browser's copy, after a confirmation.
- The API stores nothing: no database, no files, no cache of anything uploaded. Request
  bodies are never logged.

### Pages and API

One Railway service serves everything: the template's `apps/api` serves the built `apps/web`.

- `/`: the editor.
- `/preview.html`: the preview runtime, loaded only inside the editor's sandboxed frame.
- `GET /healthz`: unchanged from the template.
- `POST /api/analyze`: takes the project's text files and the list of image paths. Returns:
  - the components and their props;
  - each module compiled to JavaScript for the preview;
  - the CSS, with CSS modules scoped;
  - each file's unresolved imports;
  - diagnostics.
- `POST /api/export`: takes the project's text files, settings and one screen. Returns the
  file's path, its formatted code, and its type-check diagnostics.

`spec/interfaces.md` defines the request and response types, the limits and the errors.

### Security

- Uploaded code runs only in the owner's browser, inside an `<iframe sandbox="allow-scripts">`
  without `allow-same-origin`.
  - The frame can't read the editor's storage or cookies, or the editor's DOM.
  - It talks to the editor only by `postMessage`. Each side checks every message's shape and
    source.
  - Only `/preview.html` may evaluate code (`unsafe-eval` in its Content Security Policy).
    The editor's policy forbids it.
- The API parses, compiles and type-checks uploaded code in worker threads, so a job can be
  stopped at its time limit. It never runs the code. Request sizes and
  rates are limited (see `CONSTRAINTS.md`), because the address is public and there's no
  sign-in.
- Sentry gets the editor's and the API's own errors. Errors thrown by uploaded components
  inside the preview frame are shown to the owner and never sent to Sentry.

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
- **`lightningcss`** in `apps/api`, to scope CSS modules.
- **`prettier`** at runtime in `apps/api`, to format exports.
- **`@tailwindcss/browser`** in `apps/web`, self-hosted, loaded into the preview frame only
  when the project uses Tailwind.
- **`zod`** in `packages/shared`: a schema for every request body, project file and
  `postMessage`.
- **`idb`** in `apps/web`, a small wrapper around IndexedDB, for storage.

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
  canvas/        the canvas: frame, overlay, selection, drag and drop
  preview/       preview.html's runtime: module loader, styles, Tailwind, error boxes
  project/       the project store, undo/redo, IndexedDB, project files
  api/           typed client for /api/analyze and /api/export
apps/web/preview.html   second Vite entry, for the preview frame
apps/api/src/
  analyze/       compiler host, component and prop extraction, module compilation, CSS
  export/        JSX generation, imports, Prettier, type-check
  limits.ts      body size, file count, rate limit, time limit
packages/shared/src/
  project.ts     project, file, screen and node types; project file format and version
  props.ts       prop specs and default values
  layout.ts      group style builder, shared by preview and export
  messages.ts    the postMessage protocol between the editor and the preview frame
  api.ts         request and response types for /api/*
fixtures/        sample component folders used by unit and end-to-end tests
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
  - **Analyzer:** prop extraction for every prop kind, against `fixtures/`.
  - **Export:** JSX generation, import paths and aliases, literal escaping, and name clashes.
  - **Shared:** the layout style builder, project file parsing and versioning, and default
    props.
  - **Editor:** store operations (insert, move, nest, wrap, delete, undo).
  - **Preview loader:** resolution and placeholders.
- **Compile test:** for each fixture screen, the generated `.tsx` is written next to the
  fixture components, and `tsc --noEmit` passes with no errors.
- **Parity test:** for each fixture screen, `renderToStaticMarkup` of the compiled export
  equals `renderToStaticMarkup` of the clean preview render.
- **API tests:** `app.request` against `/api/analyze` and `/api/export`, covering limits,
  malformed bodies and the error shape.
- **End-to-end (Playwright):** upload the fixture folder, then build a screen by dragging on
  the canvas. Set props, export, reload, then download the project and open it again. One
  `@smoke` spec loads the editor and runs an analysis of one small file against the live
  service.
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

1. Uploading `fixtures/` lists every exported component in it with the right props and kinds.
   The fixtures include named and default exports, `FC`, `forwardRef` and `memo`, every prop
   kind, defaults and JSDoc.
2. A component that imports a package outside the upload renders as a labelled placeholder
   and exports normally. Every other fixture component renders. That includes the ones using
   plain CSS, CSS modules, Tailwind classes with an `@theme` colour, an image, and an `@/`
   alias import.
3. On the canvas, a screen can be built entirely by dragging:
   - a column holding a row of three components, and one component inside a `children` slot;
   - the same arrangement made using only the keyboard in the layers panel.
4. Changing a text prop updates the preview within 100 ms of the keystroke.
5. Every fixture screen's export passes `tsc --noEmit` against the fixture components with
   zero errors.
6. Every fixture screen's export renders the same static markup as its clean preview.
7. Reloading the page restores the project exactly. A downloaded project file opened in a
   fresh browser profile restores it exactly too.
8. `POST /api/analyze` and `POST /api/export` write nothing to disk or any store, and the
   service has no database. Requests over the limits get `413` or `429` with the documented
   error body.
9. The owner builds a screen for one of their own apps and drops the export in, as the
   release acceptance check: it compiles and matches the preview.

## Assumptions

Each was decided without asking, under the factory's rule that Define asks only what it must.

- Screens are static. Props are literal values, and callbacks are no-ops; the owner wires up
  state and data in the app afterwards.
- Desktop browsers only (the current Chrome, Edge, Firefox and Safari), at 1024 px wide and
  up.
- Exports are named function components, import paths have no extension, and group layout is
  written as inline styles, which work in every app whatever its styling.
- `ReactNode` props other than `children` take text in V1.
- Uploaded components may import React, each other, their own `.ts` helpers, CSS, CSS modules
  and images. They may also use Tailwind classes.

## Out of Scope (Deferred)

- React Native or Expo export, and mobile or desktop apps: later milestones.
- Accounts, sign-in and server storage: the project file covers moving work around.
- Importing components from GitHub: V2 candidate.
- Describing a screen in words (AI): later.
- Free x/y positioning: it exports messy code.
- Groups exported as Tailwind classes instead of inline styles: V2 candidate.
- `ReactNode` props other than `children` holding components (named slots): V2 candidate.
- Wiring state, data or event handlers into exported screens.
- Tailwind 3 `tailwind.config.js` themes, Sass, Less and other CSS preprocessors.
- Outside npm packages rendering in the preview: they show placeholders.
- Exporting all screens as one zip, and several projects open at once.
- Responsive breakpoints per screen, beyond choosing the frame width.
- Sharing links and collaboration.

## Open Questions

None block V1. The owner can change any assumption above by commenting on the spec PR.
