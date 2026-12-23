# Implementation plan: the editor's visual design

Source: [spec/SPEC-editor-design.md](../spec/SPEC-editor-design.md) and
[ADR-0009](../docs/adr/0009-coss-ui.md), for issue #91. The tickets are in
[plan-editor-design.json](plan-editor-design.json), ready for the factory's `create-issues.mjs`.

## Tasks

1. #115: Add coss ui tokens and Button to the editor build (medium)
2. #116: Add the shared coss fields, Alert and Empty (medium); after #115
3. #117: Style the header, banners and page layout (low); after #116
4. #118: Style the inspector's fields (medium); after #116
5. #119: Style the library's files and components (low); after #116
6. #120: Style the screens list and the layer outline (low); after #116
7. #121: Style the canvas toolbar and overlay (low); after #116
8. #122: Style the Export and Upload dialogs (low); after #116
9. #123: Style Settings and the error screens (low); after #117, #119, #120, #121, #122, #118
10. #124: Check the finished design for accessibility and narrow windows (low); after #123

## Checkpoints

- After #115: the preview isolation and 215 kB tests pass.
- After #123: no colour literal is left outside `theme.css`.
- After #124: every success criterion in the spec is met.

## Risks

| Risk                                                                | Impact | Mitigation                                                                               |
| ------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------------------- |
| coss components push the editor over its JS budget                  | High   | The component list was chosen from measured sizes; a test holds it to 215 kB on every PR |
| Tailwind's reset or theme reaches the preview                       | High   | Only `src/main.tsx` imports the theme; the first task adds a build test                  |
| Most tasks edit `editor.css`, so parallel PRs conflict              | Medium | Each task owns its own panel's rules in that file                                        |
| `editor.css` silently overrides coss classes during the migration   | Medium | The first task puts it in a lower cascade layer                                          |
| Base UI's checkbox isn't an `<input>` to tests that read `.checked` | Low    | Those tests check `aria-checked` instead; names don't change                             |
