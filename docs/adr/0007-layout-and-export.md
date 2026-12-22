# ADR-0007: A flex layout tree, exported as JSX with inline styles, sharing code with the preview

## Status

Accepted (at Gate 1)

## Date

2026-12-22

## Context

The promise is that exported files compile and look the same as the preview, first time. The
intent rules out free x/y positioning, because it exports messy code. The owner's apps style
components in several ways: plain CSS, CSS modules, Tailwind and inline styles.

## Decision

- A screen is a tree of **groups** and **component instances**:
  - A group has a direction, gap, padding, align, justify and wrap.
  - Any node can grow.
  - An instance holds children when its component takes `children`.
- A group renders as `<div style={groupStyle(group)}>`. `groupStyle` and `growWrapperStyle`
  live in `packages/shared/src/layout.ts`, and both the preview and the export call them.
- An export is one `.tsx` file per screen, holding a named function component. It imports
  each component by the relative path from the screen file, without an extension, matching
  its named or default export. Prop values are written as literals, and the file is formatted
  with Prettier.
- Before returning a file, the API type-checks it against the uploaded files. Imports of
  outside packages are typed `any`.
- **Required props always get a value of their type,** built from the type by the analyzer:
  `[]`, objects with their required keys, `<></>` for elements, and functions returning a
  value of their return type. Where no value can be built, the component is flagged, and the
  export's type-check names the prop.
- **Three checks hold the promise:**
  - each fixture screen's export type-checks with zero errors, under the same compiler
    settings the API uses;
  - it renders the same static markup as the clean preview;
  - built with Vite in `fixtures/app`, its screenshot matches the clean preview's within 0.1%
    of pixels. Markup alone can't see CSS.

## Alternatives Considered

### Absolute positioning

- Rejected in the intent.

### Groups as Tailwind classes, or a generated CSS file

- Pros: closer to how some of the owner's apps are written.
- Cons: Tailwind classes only work in Tailwind apps, and a CSS file is one more thing to copy
  across.
- Deferred: a "Tailwind classes" output option is a V2 candidate. Inline styles work in every
  app.

### The preview renders the generated export code itself

- Pros: parity by construction.
- Cons: every keystroke would need a server round trip to generate and compile code, which
  breaks the 100 ms preview budget.
- Rejected: shared layout code plus the parity checks give the same guarantee, checked in
  CI.

## Consequences

- Inline layout styles are plain to read and to change by hand afterwards.
- Screens are static: callbacks export as `() => {}` and data is literal. The owner wires up
  behaviour afterwards. This is listed under "Out of scope".
