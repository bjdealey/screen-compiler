# ADR-0009: coss ui for the editor's controls

## Status

Accepted (spec PR #125 merged on 2026-12-23)

## Date

2026-12-23

## Context

The editor uses unstyled browser controls (#91). The owner wants a prebuilt component library and
prefers coss ui. ADR-0001 requires an ADR for any new runtime dependency. The editor's initial JS
must stay under 250 kB gzipped, and nothing may reach the sandboxed preview.

## Decision

- Copy the coss ui components we use into `apps/web/src/ui/`, from `cosscom/ui` at commit
  `30e2d2bc4fdfa71087dd9d14cb309323023e7fd2`, with its MIT licence beside them. coss is
  distributed as source to copy, not as an npm package.
- Add to `apps/web` at runtime: `@base-ui/react`, `class-variance-authority`, `clsx` and
  `tailwind-merge`. Add for the build: `tailwindcss` and `@tailwindcss/vite`.
- Leave out Button's `loading` state and Spinner, so `lucide-react` isn't needed. (ADR-0010
  later adds `lucide-react` to `apps/web`, for the preview only.)
- Keep native `<select>`, radio and range inputs, styled to match, and keep the existing dialog and project-list
  behaviour. Don't add coss Select, Menu, Dialog or Alert Dialog.
- Override the coss tokens and states that miss WCAG 2.2 AA (`spec/SPEC-editor-design.md`).
- Put `editor.css` in a cascade layer below Tailwind's utilities, so coss classes win over it.
- Import the theme only from the editor's entry, `src/main.tsx`.

## Alternatives Considered

### All of coss ui, including Select and Menu

- Rejected: 264 kB gzipped in a spike, over the 250 kB budget. A custom Select would also change
  the inspector's keyboard behaviour, which #91 says must stay.

### Our own CSS on the existing elements

- Pros: almost no extra JavaScript.
- Rejected: the owner prefers a prebuilt library.

### Copying components with the shadcn CLI

- Rejected as a build step: it fetches from coss.com, so the result depends on the day it runs.
  Copying from a pinned commit is repeatable.

## Consequences

- The editor's JS grows by about 50 kB gzipped, leaving about 45 kB of the budget.
- The copied files are ours to maintain. An update is a deliberate copy from a newer commit.
- Tailwind now has two uses that must stay apart: compiled at build time for the editor, and the
  browser runtime in the preview (ADR-0008).

## Amendments

- 2026-12-27: Pointed the `lucide-react` bullet at ADR-0010, which adds `lucide-react` to `apps/web` for the preview. The editor still doesn't use it, so this decision stands.
