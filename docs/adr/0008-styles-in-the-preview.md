# ADR-0008: Plain CSS, CSS modules and Tailwind 4 in the preview

## Status

Accepted (at Gate 1)

## Date

2026-12-22

## Context

At Define, the owner said their components use plain `.css` imports, CSS modules, Tailwind
classes and inline styles (INTENT.md, answer 8). The preview has to look like the app, or the product fails its
success test.

## Decision

- **Global stylesheets:** CSS files that no uploaded file imports, such as the app's
  `index.css` with its resets, fonts and `:root` variables, are applied first. The owner can
  change which files and their order.
- **Plain CSS:** a component's `.css` files are applied once, when first required, in module
  evaluation order.
- **References inside CSS:** `lightningcss` finds `url()` and `@import` references. The
  preview swaps uploaded images and fonts for their data URLs, and applies imported uploaded
  CSS first.
- **CSS modules:** `lightningcss` on the server scopes each `.module.css` file and returns its
  class map. Requiring the file in the preview gives that map.
- **Tailwind 4:** when the project's Tailwind setting is on, or on `auto` with a CSS file
  containing `@import "tailwindcss"`, the frame loads the self-hosted `@tailwindcss/browser`
  runtime. The files that contain `@import "tailwindcss"` go to it, with any `@theme`, and
  aren't also applied as plain CSS.
- **Images and fonts** are uploaded with the components. The preview resolves them to data
  URLs.
- None of this changes the export: the components keep their own imports in the app.

## Alternatives Considered

### Compile Tailwind on the server with `@tailwindcss/node` and `oxide`

- Pros: the same output as the app's build.
- Cons: a native dependency on the server, and a round trip whenever a class changes. Props
  can change classes at runtime, which the server can't see.
- Rejected: the browser runtime sees the classes that are actually rendered.

### Support Tailwind 3 configs (`tailwind.config.js`)

- Rejected: reading a JS config means running uploaded code. Tailwind 3 projects get the
  default theme and arbitrary values. This is listed in "Out of scope".

## Consequences

- The Tailwind runtime loads only for projects that use it, so it doesn't count against the
  preview's 150 kB budget.
- Sass, Less and PostCSS plugins aren't supported in V1.
