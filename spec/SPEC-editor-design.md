# Spec: the editor's visual design (delta)

Issue #91. This adds to [SPEC.md](SPEC.md), which says what the editor does; this says how it
looks. Where they overlap, SPEC.md wins on behaviour and this file wins on appearance.
[CONSTRAINTS.md](../CONSTRAINTS.md) is unchanged and still applies in full.

## Objective

Replace the editor's unstyled browser controls with one consistent design, built from
[coss ui](https://github.com/cosscom/ui) (the owner's choice), without changing what the editor
does, what the preview shows or what the export writes.

## Direction

- **Look:** coss ui's neutral theme, light only. White panels, a near-white canvas surround, thin
  dividers, 10 px corners, and near-black primary buttons.
- **Colour:** blue means "selected" everywhere: the layers row, the frame-size button that
  matches, Clean preview when on, and the canvas outline. Red is only for errors and deleting,
  amber only for warnings.
- **Density:** compact. 13 px body text, 12 px help text and metadata, 14 px product name, 15 px
  inspector title. Controls are 28 px high (coss `sm`), and 24 px (coss `xs`) inside list rows.
- **Type:** the system font, and the system monospace font for file paths, prop types and code.
  No web font is downloaded.

## Components

coss ui is copied in as source, under `apps/web/src/ui/` ([ADR-0009](../docs/adr/0009-coss-ui.md)).

| Editor control                                    | Built with                                                                     |
| ------------------------------------------------- | ------------------------------------------------------------------------------ |
| Buttons                                           | coss Button, without its `loading` state                                       |
| Text, number, search and file inputs              | coss Input with `nativeInput`; the search box keeps the browser's clear button |
| Text areas                                        | coss Textarea                                                                  |
| Checkboxes                                        | coss Checkbox                                                                  |
| Radio buttons and the zoom slider                 | the browser's own inputs, styled to match coss                                 |
| Selects                                           | the browser's own `<select>`, styled to match coss (`NativeSelect`)            |
| Banners and error messages                        | coss Alert                                                                     |
| Empty states                                      | coss Empty                                                                     |
| Export dialog, project list, inline confirmations | the existing markup and focus handling, with coss tokens and buttons           |

Button variants:

- **Primary** (`default`): Export, and the confirming button of a form or dialog.
- **Secondary** (`outline`): every other standalone button.
- **Quiet** (`ghost`): actions in a list row, such as Rename and Duplicate.
- **Destructive** (`destructive`): the button that confirms a delete or a replaced project.
  Buttons that only open a confirmation are quiet.

## Tokens

Every colour, radius and font size used by the editor comes from `apps/web/src/ui/theme.css`.
No file in
`src/editor` or `src/canvas` contains a colour literal: a hex, `rgb()`, `hsl()` or `oklch()` value,
or a Tailwind palette class such as `bg-red-600`. `src/ui` (coss's own source) and `src/preview`
(whose error boxes must not change) are outside this rule.

coss's stock theme misses WCAG 2.2 AA in three places, measured on white. The theme overrides
them:

| Token           | Stock contrast | Needs                | Override      | Contrast |
| --------------- | -------------- | -------------------- | ------------- | -------- |
| `--input`       | 1.25:1         | 3:1, control borders | `neutral-500` | 4.74:1   |
| `--ring`        | 2.58:1         | 3:1, focus ring      | `blue-600`    | 5.25:1   |
| `--destructive` | 3.81:1         | 4.5:1, white text    | `red-600`     | 4.77:1   |

coss also makes some states translucent, which breaks them even with those overrides. Our copies
change these:

| State                     | coss today           | Ours                                   |
| ------------------------- | -------------------- | -------------------------------------- |
| Input and text area focus | `ring` at 24%        | solid `--ring`                         |
| Invalid field border      | `destructive` at 36% | solid `--destructive`                  |
| Placeholder text          | `muted` text at 72%  | solid `--muted-foreground`             |
| Error text, tinted or not | `red-600` on a tint  | `--destructive-foreground` (`red-700`) |

The contrast test covers these final values, and text on the tinted Alert backgrounds.

## Layout

- The header is one row: product name, Project, its status text, Settings, and Export at the
  right edge. The status text truncates before the row wraps, with its full text in a `title`.
- The columns are 17.5 rem, flexible and 18.5 rem. At 1024 px wide nothing overlaps or is cut
  off, and the page has no horizontal scrollbar.
- Panels have 12 px padding and a divider between them. The canvas toolbar spans the canvas
  column's full width.
- File rows stay on one line. A long path truncates, with the full path in a `title`.
- Screen rows stay on one line. The name truncates, with the full name in a `title`, and always
  keeps at least 6 rem; if the actions don't fit beside it, they wrap to a second line.
- In the layers toolbar, the component picker is wide enough to read the chosen name.

## States

- Every control has a hover, active, focus-visible, disabled and, where it applies, selected
  style. Selected is never shown by colour alone: it also has `aria-*` state and a heavier weight
  or a fill.
- Empty states keep today's sentence as their title, then say what to do next: no files (upload some), no components (upload a `.tsx` file),
  no screen open (create or pick one), nothing selected (pick a layer).
- Motion is limited to coss's own short transitions. A rule in `theme.css` turns them off under
  `prefers-reduced-motion`.

## What must not change

1. **Preview isolation.** `/preview.html` loads no editor stylesheet, and its JavaScript contains
   no code from `src/ui`, Base UI or coss.
2. **Export.** `apps/api` and `packages/shared` aren't touched.
3. **Keyboard behaviour** of the layers panel, the inspector and the undo shortcuts, including
   typing a letter to pick an option in a select.
4. **Accessible names and roles.** The existing unit and e2e tests find controls by them. A test
   changes only when a control's element type changes (the checkbox), never its name.
5. **Security headers.** The Content Security Policy isn't loosened.

## Success criteria

1. No control in the editor has the browser's default look, other than the open list of a
   `<select>` and the file picker.
2. `e2e/a11y.spec.ts` finds zero critical or serious axe violations in each of these states: a
   node selected, the Export dialog open, Settings open, Upload open, and an empty project. These
   checks run in CI on every PR, so they aren't tagged `@verify`.
3. A unit test computes the contrast of every token pair and state above, and fails below AA.
4. A build test proves preview isolation (item 1 above), and `e2e/parity.spec.ts` passes
   unchanged.
5. The editor's initial JS stays at or under 215 kB gzipped (the hard budget is 250 kB). A
   test checks the 215 kB. The PR that adds the library states the reason for the growth, as
   CONSTRAINTS.md asks when it passes 10 kB.
6. An e2e check at 1024 × 768 finds no horizontal page scroll.

## Evidence

A throwaway spike of coss ui in the real editor on 23 December 2026 measured the editor's initial
JS, gzipped:

| Build                                                   | Size   |
| ------------------------------------------------------- | ------ |
| `develop` today                                         | 156 kB |
| Buttons, inputs, checkbox, slider, native selects       | 186 kB |
| The same, plus coss Toggle Group, Alert and Empty       | 206 kB |
| Everything above, plus coss Dialog and Alert Dialog     | 219 kB |
| Everything, plus coss Select, Menu and other candidates | 264 kB |

The last row fails the 250 kB budget, which is why selects stay native and coss Menu isn't used.
The spike's preview frame contained none of the coss styles.

## Assumptions

- Light theme only. The tokens allow a dark theme later.
- Existing behaviour stays where a coss component would bring its own, as with dialogs and menus.
- The work lands on `develop`. Whether it ships in V1 or after depends only on when the owner
  opens the release (Gate 2).

## Out of scope

- Dark mode and theme switching.
- Collapsible or resizable panels, icons in place of button text, and new keyboard shortcuts.
- Any style for the preview or the exported files.
