# Implementation plan: the editor's visual design

Source: [spec/SPEC-editor-design.md](../spec/SPEC-editor-design.md) and
[ADR-0009](../docs/adr/0009-coss-ui.md), for issue #91. The tickets are in
[plan-editor-design.json](plan-editor-design.json), ready for the factory's `create-issues.mjs`.
Keys below become issue numbers once the issues exist.

## Tasks

1. `design-foundation`: Add coss ui tokens and Button to the editor build (medium)
2. `design-primitives`: Add the shared coss fields, Alert and Empty (medium); after `design-foundation`
3. `design-header`: Style the header, banners and page layout (low); after `design-primitives`
4. `design-inspector`: Style the inspector's fields (medium); after `design-primitives`
5. `design-library`: Style the library's files and components (low); after `design-primitives`
6. `design-screens-layers`: Style the screens list and the layer outline (low); after `design-primitives`
7. `design-canvas`: Style the canvas toolbar and overlay (low); after `design-primitives`
8. `design-dialogs`: Style the Export and Upload dialogs (low); after `design-primitives`
9. `design-settings`: Style Settings and the error screens (low); after `design-header`, `design-library`, `design-screens-layers`, `design-canvas`, `design-dialogs`, `design-inspector`
10. `design-checks`: Check the finished design for accessibility and narrow windows (low); after `design-settings`

## Checkpoints

- After `design-foundation`: the preview isolation and 215 kB tests pass.
- After `design-settings`: no colour literal is left outside `theme.css`.
- After `design-checks`: every success criterion in the spec is met.

## Risks

| Risk                                                                | Impact | Mitigation                                                                               |
| ------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------- |
| coss components push the editor over its JS budget                  | High   | The component list was chosen from measured sizes; a test holds it to 215 kB on every PR |
| Tailwind's reset or theme reaches the preview                       | High   | Only `src/main.tsx` imports the theme; the first task adds a build test                  |
| Most tasks edit `editor.css`, so parallel PRs conflict              | Medium | Each task owns its own panel's rules in that file                                        |
| `editor.css` silently overrides coss classes during the migration   | Medium | The first task puts it in a lower cascade layer                                          |
| Base UI's checkbox isn't an `<input>` to tests that read `.checked` | Low    | Those tests check `aria-checked` instead; names don't change                             |
